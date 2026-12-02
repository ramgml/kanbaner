import {
  createPluginError,
  toErrorResult,
  toSuccessResult,
  type PluginErrorCode,
} from "@kanbaner/plugin-sdk";
import {
  ATTACHMENT_LIMITS,
  ensureOpenCodeGateway,
  getTurnRunner,
  isOpenCodeAdmittedTurnID,
  isOpenCodeGatewayError,
  isOpenCodeTurnID,
  isRecord,
  isTurnRunnerConflictError,
  OPENCODE_AGENT_ID,
  toPublicOpenCodeGatewayError,
  TURN_RUNNER_CONFLICT_MESSAGE,
  type OpenCodeGateway,
  type OpenCodeModelRefView,
  type OpenCodePromptAttachment,
  type OpenCodeSessionRename,
  type TurnHandle,
} from "@kanbaner/opencode";

import { parsePromptAttachments } from "./opencode-attachments.ts";

let gatewayPromise: Promise<OpenCodeGateway> | undefined;

export function getOpenCodeGateway(): Promise<OpenCodeGateway> {
  const current = gatewayPromise;
  if (current !== undefined) return current;

  const promise = ensureOpenCodeGateway();
  gatewayPromise = promise;
  promise.catch(() => {
    if (gatewayPromise === promise) gatewayPromise = undefined;
  });
  return promise;
}

class PublicHttpError extends Error {
  constructor(
    readonly code: PluginErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PublicHttpError";
  }
}

function httpStatus(code: PluginErrorCode): number {
  switch (code) {
    case "VALIDATION_ERROR":
      return 400;
    case "PERMISSION_DENIED":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "VERSION_CONFLICT":
    case "IDEMPOTENCY_CONFLICT":
      return 409;
    case "CANCELLED":
    case "TIMEOUT":
      return 408;
    case "DEPENDENCY_UNAVAILABLE":
    case "PLUGIN_UNAVAILABLE":
      return 503;
    default:
      return 500;
  }
}

function failure(code: PluginErrorCode, message: string): Response {
  return Response.json(toErrorResult(createPluginError(code, message)), {
    status: httpStatus(code),
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

function internalError(error: unknown): Response {
  if (error instanceof PublicHttpError) return failure(error.code, error.message);
  if (isOpenCodeGatewayError(error)) {
    // Structural cross-bundle объект может нести произвольный upstream
    // message; наружу отдаём только фиксированный публичный текст по code.
    const safe = toPublicOpenCodeGatewayError(error);
    if (safe.code === "DEPENDENCY_UNAVAILABLE") gatewayPromise = undefined;
    return failure(safe.code, safe.message);
  }
  gatewayPromise = undefined;
  return failure("DEPENDENCY_UNAVAILABLE", "OpenCode Service недоступен");
}

function uiGuard(request: Request): Response | null {
  const client = request.headers.get("x-kanbaner-client");
  const fetchSite = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  const host = request.headers.get("host");
  const expectedOrigin = host === null ? url.origin : new URL(`${url.protocol}//${host}`).origin;

  if (
    client !== "ui" ||
    (fetchSite !== null && fetchSite !== "same-origin") ||
    (origin !== null && origin !== expectedOrigin)
  ) {
    return failure("PERMISSION_DENIED", "Запрос разрешён только из интерфейса Kanbaner");
  }
  return null;
}

function success(data: unknown): Response {
  return Response.json(toSuccessResult(data), {
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

function attachmentIndex(value: string): number | undefined {
  if (!/^(?:0|[1-9]\d{0,8})$/u.test(value)) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || String(parsed) !== value) return undefined;
  return parsed;
}

export async function handleOpenCodeStatus(request: Request): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  try {
    const gateway = await getOpenCodeGateway();
    return success(await gateway.status());
  } catch (error) {
    return internalError(error);
  }
}

export async function handleOpenCodeCatalog(request: Request): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  try {
    const gateway = await getOpenCodeGateway();
    return success(await gateway.catalog());
  } catch (error) {
    return internalError(error);
  }
}

function modelInput(value: unknown): OpenCodeModelRefView | undefined {
  if (!isRecord(value)) return undefined;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  const providerID = typeof value.providerID === "string" ? value.providerID.trim() : "";
  const variant = typeof value.variant === "string" ? value.variant.trim() : value.variant;
  if (id.length === 0 || providerID.length === 0) return undefined;
  if (variant !== undefined && (typeof variant !== "string" || variant.length === 0)) {
    return undefined;
  }
  return {
    id,
    providerID,
    ...(typeof variant === "string" ? { variant } : {}),
  };
}

async function jsonBody(request: Request, maxBytes = 120_000): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new PublicHttpError("VALIDATION_ERROR", "Тело запроса слишком большое");
  }
  const text = await request.text();
  if (text.trim().length === 0) return {};
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new PublicHttpError("VALIDATION_ERROR", "Тело запроса слишком большое");
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new PublicHttpError("VALIDATION_ERROR", "Ожидается Content-Type application/json");
  }
  try {
    const body: unknown = JSON.parse(text);
    if (!isRecord(body)) {
      throw new PublicHttpError("VALIDATION_ERROR", "Тело запроса должно быть JSON-объектом");
    }
    return body;
  } catch (error) {
    if (error instanceof PublicHttpError) throw error;
    throw new PublicHttpError("VALIDATION_ERROR", "Тело запроса должно содержать корректный JSON");
  }
}

export async function handleOpenCodeSessionCreate(request: Request): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  try {
    const input = await jsonBody(request);
    if (
      input.agent !== undefined &&
      (typeof input.agent !== "string" || input.agent !== OPENCODE_AGENT_ID)
    ) {
      throw new PublicHttpError("VALIDATION_ERROR", "Разрешён только агент kanbaner");
    }
    if ("model" in input && modelInput(input.model) === undefined) {
      throw new PublicHttpError("VALIDATION_ERROR", "Некорректная модель");
    }
    const model = modelInput(input.model);
    const gateway = await getOpenCodeGateway();
    const session = await gateway.createSession({
      agent: OPENCODE_AGENT_ID,
      ...(model === undefined ? {} : { model }),
    });
    return success(session);
  } catch (error) {
    return internalError(error);
  }
}

export async function handleOpenCodeSessionGet(
  sessionID: string,
  request: Request,
): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  try {
    const turnID = new URL(request.url).searchParams.get("turnID");
    const gateway = await getOpenCodeGateway();
    if (turnID !== null) {
      if (!isOpenCodeAdmittedTurnID(turnID)) {
        return failure("VALIDATION_ERROR", "Некорректный идентификатор хода");
      }
      return success(await gateway.getTurnStatus(sessionID, turnID));
    }
    return success(await gateway.getSession(sessionID));
  } catch (error) {
    return internalError(error);
  }
}

/** Cursor, directory, project и limit не принимаются от браузера. */
export async function handleOpenCodeSessionList(request: Request): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  if (new URL(request.url).search.length > 0) {
    return failure("VALIDATION_ERROR", "Параметры списка сессий не поддерживаются");
  }
  try {
    const gateway = await getOpenCodeGateway();
    return success(await gateway.listSessions());
  } catch (error) {
    return internalError(error);
  }
}

/** Rename — только текущая сессия и только поле title в строгом JSON body. */
export async function handleOpenCodeSessionRename(
  sessionID: string,
  request: Request,
): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  try {
    const body = await jsonBody(request, 4 * 1024);
    const keys = Object.keys(body);
    if (keys.length !== 1 || keys[0] !== "title" || typeof body.title !== "string") {
      throw new PublicHttpError("VALIDATION_ERROR", "Тело запроса должно содержать только title");
    }
    const gateway = await getOpenCodeGateway();
    const renamed: OpenCodeSessionRename = await gateway.renameSession(sessionID, body.title);
    return success(renamed);
  } catch (error) {
    return internalError(error);
  }
}

/**
 * UI-only binary preview вложения canonical history. Ответ не является JSON
 * envelope и не содержит Base64: только image bytes с явным Content-Type.
 */
export async function handleOpenCodeAttachmentPreview(
  sessionID: string,
  messageID: string,
  rawAttachmentIndex: string,
  request: Request,
): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  const index = attachmentIndex(rawAttachmentIndex);
  if (index === undefined) {
    return failure("VALIDATION_ERROR", "Некорректный индекс вложения");
  }
  try {
    const gateway = await getOpenCodeGateway();
    const preview = await gateway.getAttachmentPreview(sessionID, messageID, index);
    const bytes = new Uint8Array(preview.bytes.byteLength);
    bytes.set(preview.bytes);
    return new Response(bytes, {
      headers: {
        "cache-control": "no-store",
        "content-type": preview.mime,
        "content-length": String(bytes.byteLength),
        "content-disposition": "inline",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return internalError(error);
  }
}

export async function handleOpenCodeModelSwitch(
  sessionID: string,
  request: Request,
): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  try {
    const body = await jsonBody(request);
    const model = modelInput(body.model);
    if (model === undefined) {
      throw new PublicHttpError("VALIDATION_ERROR", "Требуется корректная модель");
    }
    const gateway = await getOpenCodeGateway();
    await gateway.switchModel(sessionID, model);
    return success({ switched: true });
  } catch (error) {
    return internalError(error);
  }
}

function ndjson(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value)}\n`);
}

const TITLE_TEXT_MAX_POINTS = 2_000;
const TITLE_TEXT_MAX_UNITS = 8_192;
/** Байтовый backpressure для NDJSON: медленный consumer не раздувает память. */
const NDJSON_HIGH_WATER_MARK = 64 * 1024;
const NDJSON_MAX_OVERFLOW_BYTES = 512 * 1024;

/**
 * Необязательный источник автоназвания: только bounded display text запроса.
 * Невалидное/пустое/слишком длинное поле не ломает prompt; длинное значение
 * безопасно обрезается по code points.
 */
function titleTextInput(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const points = Array.from(
    value.length > TITLE_TEXT_MAX_UNITS ? value.slice(0, TITLE_TEXT_MAX_UNITS) : value,
  );
  if (points.length === 0) return undefined;
  return points.slice(0, TITLE_TEXT_MAX_POINTS).join("");
}

export async function handleOpenCodePrompt(sessionID: string, request: Request): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  let text: string;
  let turnID: string | undefined;
  let titleText: string | undefined;
  let attachments: readonly OpenCodePromptAttachment[] = [];
  let gateway: OpenCodeGateway;
  let turn: TurnHandle;
  try {
    // Request signal влияет только на чтение/валидацию body. После успешной
    // валидации prompt принадлежит TurnRunner и не зависит от HTTP.
    if (request.signal.aborted) throw new PublicHttpError("CANCELLED", "Запрос OpenCode отменён");
    const body = await jsonBody(request, ATTACHMENT_LIMITS.maxRequestBytes);
    text = typeof body.text === "string" ? body.text.trim() : "";
    titleText = titleTextInput(body.titleText);
    attachments = parsePromptAttachments(body.files);
    if (text.length === 0) {
      throw new PublicHttpError("VALIDATION_ERROR", "Текст запроса не должен быть пустым");
    }
    if (text.length > 100_000) {
      throw new PublicHttpError("VALIDATION_ERROR", "Текст запроса слишком большой");
    }
    if (body.turnID !== undefined) {
      const candidate = body.turnID;
      if (!isOpenCodeTurnID(candidate)) {
        throw new PublicHttpError("VALIDATION_ERROR", "Некорректный идентификатор хода");
      }
      turnID = candidate;
    }
    if (request.signal.aborted) throw new PublicHttpError("CANCELLED", "Запрос OpenCode отменён");
    gateway = await getOpenCodeGateway();
    if (request.signal.aborted) throw new PublicHttpError("CANCELLED", "Запрос OpenCode отменён");
    turn = getTurnRunner().open({
      gateway,
      sessionID,
      text,
      ...(titleText === undefined ? {} : { titleText }),
      attachments,
      ...(turnID === undefined ? {} : { turnID }),
    });
  } catch (error) {
    if (isTurnRunnerConflictError(error)) {
      // Structural conflict не должен передавать произвольный message.
      return failure("IDEMPOTENCY_CONFLICT", TURN_RUNNER_CONFLICT_MESSAGE);
    }
    if (
      request.signal.aborted &&
      !(error instanceof PublicHttpError && error.code === "VALIDATION_ERROR")
    ) {
      return failure("CANCELLED", "Запрос OpenCode отменён");
    }
    return internalError(error);
  }

  const sessionTitle = await turn.prepareTitle();
  let closed = false;
  let unsubscribe: (() => void) | undefined;
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const close = (): void => {
          if (closed) return;
          closed = true;
          unsubscribe?.();
          unsubscribe = undefined;
          try {
            controller.close();
          } catch {
            // Поток мог быть уже закрыт отменой.
          }
        };
        const emit = (value: unknown): void => {
          if (closed) return;
          const chunk = ndjson(value);
          try {
            controller.enqueue(chunk);
          } catch {
            // Ошибка записи в браузер отсоединяет только NDJSON; execution
            // продолжается без подписчика.
            close();
            return;
          }
          const desired = controller.desiredSize;
          // desiredSize отражает байтовую очередь (size ниже). Overflow
          // означает медленного/нечитающего consumer: закрываем только NDJSON,
          // не abort-я execution.
          if (desired !== null && desired <= -NDJSON_MAX_OVERFLOW_BYTES) {
            close();
          }
        };
        unsubscribe = turn.subscribe({
          onEvent: emit,
          onEnd: close,
        });
        turn.start();
      },
      cancel() {
        // Отмена NDJSON не является execution abort.
        closed = true;
        unsubscribe?.();
        unsubscribe = undefined;
      },
    },
    {
      highWaterMark: NDJSON_HIGH_WATER_MARK,
      size: (chunk) => chunk.byteLength,
    },
  );

  return new Response(stream, {
    headers: {
      "cache-control": "no-store",
      "content-type": "application/x-ndjson; charset=utf-8",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
      ...(sessionTitle === null
        ? {}
        : { "x-kanbaner-session-title": encodeURIComponent(sessionTitle) }),
    },
  });
}

/**
 * Явный Stop: строгий `{turnID}` и только для known активного/terminal turn.
 * Unknown/foreign turn не трогает upstream; повторный cancel идемпотентен.
 */
export async function handleOpenCodeSessionCancel(
  sessionID: string,
  request: Request,
): Promise<Response> {
  const denied = uiGuard(request);
  if (denied !== null) return denied;
  try {
    const body = await jsonBody(request, 4 * 1024);
    const keys = Object.keys(body);
    if (keys.length !== 1 || keys[0] !== "turnID" || typeof body.turnID !== "string") {
      throw new PublicHttpError("VALIDATION_ERROR", "Тело запроса должно содержать только turnID");
    }
    const turnID = body.turnID;
    if (!isOpenCodeTurnID(turnID) && !isOpenCodeAdmittedTurnID(turnID)) {
      throw new PublicHttpError("VALIDATION_ERROR", "Некорректный идентификатор хода");
    }
    const result = getTurnRunner().cancel(sessionID, turnID);
    if (!result.accepted) {
      return failure("NOT_FOUND", "Ход OpenCode не найден");
    }
    return success({ accepted: true, turnID });
  } catch (error) {
    return internalError(error);
  }
}

export function setOpenCodeGatewayForTests(gateway: OpenCodeGateway | undefined): void {
  gatewayPromise = gateway === undefined ? undefined : Promise.resolve(gateway);
}

export function resetOpenCodeGatewayForTests(): void {
  gatewayPromise = undefined;
}
