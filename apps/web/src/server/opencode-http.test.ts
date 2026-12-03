// @vitest-environment node

import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ATTACHMENT_LIMITS,
  createOpenCodeGateway,
  OpenCodeGatewayError,
  OPENCODE_MCP_TOOLS,
  resetTurnRunnerForTests,
  TURN_RUNNER_CONFLICT_MESSAGE,
  type OpenCodeCatalog,
  type OpenCodeEvent,
  type OpenCodeGateway,
  type OpenCodePromptAttachment,
  type OpenCodeSessionView,
} from "@kanbaner/opencode";

import { parsePromptAttachments } from "./opencode-attachments.ts";
import {
  handleOpenCodeAttachmentPreview,
  handleOpenCodeCatalog,
  handleOpenCodePrompt,
  handleOpenCodeSessionCancel,
  handleOpenCodeSessionCreate,
  handleOpenCodeSessionGet,
  handleOpenCodeSessionList,
  handleOpenCodeSessionRename,
  resetOpenCodeGatewayForTests,
  setOpenCodeGatewayForTests,
} from "./opencode-http.ts";

const session: OpenCodeSessionView = {
  id: "ses-1",
  title: "Kanbaner chat",
  agent: "kanbaner",
  model: { id: "model-1", providerID: "provider-1" },
  messages: [],
};

const catalog: OpenCodeCatalog = {
  providers: [{ id: "provider-1", name: "Provider", activation: "enabled" }],
  models: [{ id: "model-1", providerID: "provider-1", name: "Model", type: "chat", variants: [] }],
  agents: [{ id: "kanbaner", name: "Kanbaner", description: null }],
  tools: OPENCODE_MCP_TOOLS,
  defaultModel: { id: "model-1", providerID: "provider-1" },
};

function event(type: string, data: Record<string, unknown> = {}): OpenCodeEvent {
  return { id: type, created: 1, type, data } as OpenCodeEvent;
}

type GatewayClient = Parameters<typeof createOpenCodeGateway>[0];

function asClient(value: unknown): GatewayClient {
  return value as GatewayClient;
}

function gateway(overrides: Partial<OpenCodeGateway> = {}): OpenCodeGateway {
  return {
    status: vi.fn(async () => ({ available: true as const, version: "2.2.5" })),
    catalog: vi.fn(async () => catalog),
    createSession: vi.fn(async () => session),
    listSessions: vi.fn(async () => [
      { id: "ses-2", title: "Предыдущая", updatedAt: 2_000 },
      { id: "ses-1", title: null, updatedAt: 1_000 },
    ]),
    renameSession: vi.fn(async (_sessionID: string, title: string) => ({
      id: "ses-1",
      title: title.trim(),
    })),
    ensureSessionTitle: vi.fn(async () => null),
    getSession: vi.fn(async () => session),
    getTurnStatus: vi.fn(async () => ({ session, outcome: "done" as const })),
    getAttachmentPreview: vi.fn(async () => ({
      name: "pixel.png",
      mime: "image/png",
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    })),
    switchModel: vi.fn(async () => undefined),
    prompt: vi.fn(async function* () {
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    }),
    ...overrides,
  };
}

function request(url: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${url}`, {
    ...init,
    headers: {
      "x-kanbaner-client": "ui",
      "sec-fetch-site": "same-origin",
      origin: "http://localhost",
      ...init.headers,
    },
  });
}

async function body(response: Response): Promise<unknown> {
  return (await response.json()) as unknown;
}

/** Тот же project directory, что вычисляет gateway при запуске из apps/web. */
function projectDirectory(): string {
  const cwd = process.cwd();
  return path.basename(cwd) === "web" && path.basename(path.dirname(cwd)) === "apps"
    ? path.resolve(cwd, "../..")
    : cwd;
}

function ownedSessionFixture() {
  return {
    id: "ses-1",
    parentID: null,
    projectID: "project-1",
    title: "Kanbaner chat",
    agent: "kanbaner",
    model: { id: "model-1", providerID: "provider-1" },
    metadata: { source: "kanbaner" },
    location: { directory: projectDirectory() },
    time: { created: 1_000, updated: 2_000 },
  };
}

afterEach(() => {
  resetOpenCodeGatewayForTests();
  resetTurnRunnerForTests();
});

describe("OpenCode UI HTTP transport", () => {
  it("отклоняет не-UI и cross-origin запросы до обращения к Service", async () => {
    const mock = gateway();
    setOpenCodeGatewayForTests(mock);

    const missing = await handleOpenCodeCatalog(
      new Request("http://localhost/api/opencode/catalog"),
    );
    const crossOrigin = await handleOpenCodeCatalog(
      new Request("http://localhost/api/opencode/catalog", {
        headers: {
          "x-kanbaner-client": "ui",
          "sec-fetch-site": "cross-site",
          origin: "https://attacker.invalid",
        },
      }),
    );

    expect(missing.status).toBe(403);
    expect(crossOrigin.status).toBe(403);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect(mock.catalog).not.toHaveBeenCalled();
  });

  it("сравнивает Origin с фактическим Host при внутреннем URL Next", async () => {
    const mock = gateway();
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodeSessionCreate(
      new Request("http://internal.invalid/api/opencode/session", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3000",
          origin: "http://127.0.0.1:3000",
          "x-kanbaner-client": "ui",
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );

    expect(response.status).toBe(200);
    expect(mock.createSession).toHaveBeenCalledOnce();
  });

  it("валидирует JSON, модель и фиксированного агента без запуска Service", async () => {
    const mock = gateway();
    setOpenCodeGatewayForTests(mock);
    const malformed = await handleOpenCodeSessionCreate(
      request("/api/opencode/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{broken",
      }),
    );
    const wrongAgent = await handleOpenCodeSessionCreate(
      request("/api/opencode/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent: "build" }),
      }),
    );
    const wrongModel = await handleOpenCodeSessionCreate(
      request("/api/opencode/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: { id: "", providerID: "provider-1" } }),
      }),
    );

    expect(malformed.status).toBe(400);
    expect(wrongAgent.status).toBe(400);
    expect(wrongModel.status).toBe(400);
    expect(mock.createSession).not.toHaveBeenCalled();
  });

  it("создаёт только сессию kanbaner и возвращает no-store envelope", async () => {
    const mock = gateway();
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodeSessionCreate(
      request("/api/opencode/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agent: "kanbaner",
          model: { id: " model-1 ", providerID: " provider-1 " },
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mock.createSession).toHaveBeenCalledWith({
      agent: "kanbaner",
      model: { id: "model-1", providerID: "provider-1" },
    });
    expect(await body(response)).toEqual({ ok: true, data: session });
  });

  it("маппит NOT_FOUND и скрывает произвольные upstream ошибки", async () => {
    const missing = gateway({
      getSession: vi.fn(async () => {
        throw new OpenCodeGatewayError("NOT_FOUND", "Сессия OpenCode не найдена");
      }),
    });
    setOpenCodeGatewayForTests(missing);
    const notFound = await handleOpenCodeSessionGet(
      "missing",
      request("/api/opencode/session/missing"),
    );
    expect(notFound.status).toBe(404);

    const failed = gateway({
      getSession: vi.fn(async () => {
        throw new Error("secret provider response and headers");
      }),
    });
    setOpenCodeGatewayForTests(failed);
    const unavailable = await handleOpenCodeSessionGet(
      "ses-1",
      request("/api/opencode/session/ses-1"),
    );
    expect(unavailable.status).toBe(503);
    expect(JSON.stringify(await body(unavailable))).not.toContain("secret provider");
  });

  it("не раскрывает message structural gateway error на HTTP-границе", async () => {
    const secret = "secret upstream response and headers";
    const forged = gateway({
      getSession: vi.fn(async () => {
        throw {
          name: "OpenCodeGatewayError",
          code: "DEPENDENCY_UNAVAILABLE",
          message: secret,
        };
      }),
    });
    setOpenCodeGatewayForTests(forged);
    const response = await handleOpenCodeSessionGet(
      "ses-1",
      request("/api/opencode/session/ses-1"),
    );
    expect(response.status).toBe(503);
    const payload = await body(response);
    expect(JSON.stringify(payload)).not.toContain("secret");
    expect(payload).toMatchObject({
      ok: false,
      error: { code: "DEPENDENCY_UNAVAILABLE", message: "OpenCode Service недоступен" },
    });
  });

  it("возвращает binary image preview без JSON envelope и Base64", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    const preview = vi.fn(async () => ({ name: "pixel.png", mime: "image/png", bytes: png }));
    const mock = gateway({ getAttachmentPreview: preview });
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodeAttachmentPreview(
      "ses-1",
      "user-1",
      "0",
      request("/api/opencode/session/ses-1/messages/user-1/attachments/0"),
    );
    const received = new Uint8Array(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(received).toEqual(png);
    expect(new TextDecoder().decode(received).startsWith("{")).toBe(false);
    expect(preview).toHaveBeenCalledWith("ses-1", "user-1", 0);
  });

  it("требует uiGuard и валидный safe index до обращения к gateway", async () => {
    const preview = vi.fn();
    const mock = gateway({ getAttachmentPreview: preview });
    setOpenCodeGatewayForTests(mock);

    const missing = await handleOpenCodeAttachmentPreview(
      "ses-1",
      "user-1",
      "0",
      new Request("http://localhost/api/opencode/session/ses-1/messages/user-1/attachments/0"),
    );
    const crossOrigin = await handleOpenCodeAttachmentPreview(
      "ses-1",
      "user-1",
      "0",
      new Request("http://localhost/api/opencode/session/ses-1/messages/user-1/attachments/0", {
        headers: {
          "x-kanbaner-client": "ui",
          "sec-fetch-site": "cross-site",
          origin: "https://attacker.invalid",
        },
      }),
    );

    expect(missing.status).toBe(403);
    expect(crossOrigin.status).toBe(403);
    for (const index of ["-1", "1.5", "abc", "01", "1e2", "99999999999", "0\n"]) {
      const response = await handleOpenCodeAttachmentPreview(
        "ses-1",
        "user-1",
        index,
        request(
          `/api/opencode/session/ses-1/messages/user-1/attachments/${encodeURIComponent(index)}`,
        ),
      );
      expect(response.status).toBe(400);
      expect(JSON.stringify(await body(response))).toContain("индекс вложения");
    }
    expect(preview).not.toHaveBeenCalled();
  });

  it("не раскрывает preview bytes и upstream errors", async () => {
    const notFound = gateway({
      getAttachmentPreview: vi.fn(async () => {
        throw new OpenCodeGatewayError("NOT_FOUND", "Вложение OpenCode не найдено");
      }),
    });
    setOpenCodeGatewayForTests(notFound);
    const missing = await handleOpenCodeAttachmentPreview(
      "ses-1",
      "user-1",
      "0",
      request("/api/opencode/session/ses-1/messages/user-1/attachments/0"),
    );
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toContain("application/json");
    const missingText = await missing.text();
    expect(missingText).not.toContain("iVBOR");
    expect(missingText).not.toContain("base64");

    const failed = gateway({
      getAttachmentPreview: vi.fn(async () => {
        throw new Error("secret upstream bytes");
      }),
    });
    setOpenCodeGatewayForTests(failed);
    const unavailable = await handleOpenCodeAttachmentPreview(
      "ses-1",
      "user-1",
      "0",
      request("/api/opencode/session/ses-1/messages/user-1/attachments/0"),
    );
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("secret upstream");
  });

  it("не запускает prompt, если request отменён до готовности gateway", async () => {
    const mock = gateway();
    setOpenCodeGatewayForTests(mock);
    const controller = new AbortController();
    const cancelled = request("/api/opencode/session/ses-1/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Вопрос" }),
      signal: controller.signal,
    });
    controller.abort();

    const response = await handleOpenCodePrompt("ses-1", cancelled);

    expect(response.status).toBe(408);
    expect(mock.prompt).not.toHaveBeenCalled();
  });

  it("пробрасывает finalizing и завершает NDJSON ровно одним terminal execution", async () => {
    const mock = gateway({
      prompt: vi.fn(async function* () {
        yield event("session.text.delta", {
          sessionID: "ses-1",
          assistantMessageID: "message-1",
          ordinal: 0,
          delta: "Ответ",
        });
        yield event("session.execution.finalizing", { sessionID: "ses-1" });
        yield event("session.execution.succeeded", { sessionID: "ses-1" });
      }),
    });
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос" }),
      }),
    );
    const lines = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { kind: string });

    expect(response.headers.get("content-type")).toContain("application/x-ndjson");
    expect(lines).toEqual([
      { kind: "delta", id: "message-1:0", text: "Ответ" },
      { kind: "finalizing" },
      { kind: "done" },
    ]);
    expect(lines.filter((line) => line.kind === "done")).toHaveLength(1);
    expect(lines.filter((line) => line.kind === "error")).toHaveLength(0);
  });

  it("не добавляет terminal error после finalizing и EOF", async () => {
    const mock = gateway({
      prompt: vi.fn(async function* () {
        yield event("session.execution.finalizing", { sessionID: "ses-1" });
      }),
    });
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос" }),
      }),
    );
    const lines = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { kind: string });

    expect(lines).toEqual([{ kind: "finalizing" }]);
  });

  it("не добавляет terminal error после finalizing и stream exception", async () => {
    const mock = gateway({
      prompt: vi.fn(async function* () {
        yield event("session.execution.finalizing", { sessionID: "ses-1" });
        throw new Error("secret upstream stream");
      }),
    });
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос" }),
      }),
    );
    const text = await response.text();

    expect(
      text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { kind: string }),
    ).toEqual([{ kind: "finalizing" }]);
    expect(text).not.toContain("secret upstream");
  });

  it("reader.cancel отсоединяет только NDJSON и не отменяет execution", async () => {
    let promptSignal: AbortSignal | undefined;
    const mock = gateway({
      prompt: vi.fn(async function* (_sessionID: string, _text: string, signal: AbortSignal) {
        promptSignal = signal;
        yield event("server.connected");
        await new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
    });
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос", turnID: "msg_disconnect01" }),
      }),
    );
    if (response.body === null) throw new Error("Stream body is missing");
    const reader = response.body.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    await reader.cancel();

    // Disconnect/reload — это только отписка: execution живёт без подписчика.
    expect(promptSignal?.aborted).toBe(false);

    const cancelled = await handleOpenCodeSessionCancel(
      "ses-1",
      request("/api/opencode/session/ses-1/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ turnID: "msg_disconnect01" }),
      }),
    );
    expect(await body(cancelled)).toEqual({
      ok: true,
      data: { accepted: true, turnID: "msg_disconnect01" },
    });
    await vi.waitFor(() => expect(promptSignal?.aborted).toBe(true));
  });

  it("request abort после старта не отменяет execution", async () => {
    let promptSignal: AbortSignal | undefined;
    const mock = gateway({
      prompt: vi.fn(async function* (_sessionID: string, _text: string, signal: AbortSignal) {
        promptSignal = signal;
        yield event("server.connected");
        await new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
    });
    setOpenCodeGatewayForTests(mock);
    const controller = new AbortController();
    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос", turnID: "msg_requestabort" }),
        signal: controller.signal,
      }),
    );
    if (response.body === null) throw new Error("Stream body is missing");
    const reader = response.body.getReader();
    await reader.read();
    // Abort HTTP-запроса не должен останавливать уже принятый prompt.
    controller.abort();
    expect(promptSignal?.aborted).toBe(false);

    const cancelled = await handleOpenCodeSessionCancel(
      "ses-1",
      request("/api/opencode/session/ses-1/cancel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ turnID: "msg_requestabort" }),
      }),
    );
    expect(await body(cancelled)).toEqual({
      ok: true,
      data: { accepted: true, turnID: "msg_requestabort" },
    });

    const decoder = new TextDecoder();
    const eventLine = await reader.read();
    expect(eventLine.done).toBe(false);
    expect(JSON.parse(decoder.decode(eventLine.value))).toEqual({
      kind: "cancelled",
      text: "Запрос остановлен",
    });
    const terminal = await reader.read();
    expect(terminal.done).toBe(true);
  });

  it("медленный consumer не раздувает NDJSON-буфер и не отменяет execution", async () => {
    let finished = false;
    let promptSignal: AbortSignal | undefined;
    const delta = "x".repeat(64 * 1024);
    const mock = gateway({
      prompt: vi.fn(async function* (_sessionID: string, _text: string, signal: AbortSignal) {
        promptSignal = signal;
        // Runner не запрашивает событие после terminal, поэтому завершение
        // фиксируем в finally, а не после последнего yield.
        try {
          for (let ordinal = 0; ordinal < 64; ordinal += 1) {
            yield event("session.text.delta", {
              sessionID: "ses-1",
              assistantMessageID: "message-1",
              ordinal,
              delta,
            });
          }
          yield event("session.execution.succeeded", { sessionID: "ses-1" });
        } finally {
          finished = true;
        }
      }),
    });
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос", turnID: "msg_slowreader01" }),
      }),
    );

    // Не читаем body: execution должен завершиться без подписчика.
    await vi.waitFor(() => expect(finished).toBe(true));
    expect(promptSignal?.aborted).toBe(false);

    // Из потока доступен только bounded prefix: overflow отсоединил NDJSON,
    // а не отменил execution и не удержал все 4 MiB событий.
    const text = await response.text();
    const lines = text.trim().length === 0 ? [] : text.trim().split("\n");
    expect(lines.length).toBeLessThan(64);
    expect(text.length).toBeLessThan(2 * 1024 * 1024);
  });

  it("stream exception превращается в unconfirmed ошибку без upstream message", async () => {
    const mock = gateway({
      prompt: vi.fn(async function* () {
        throw new Error("secret upstream stream");
      }),
    });
    setOpenCodeGatewayForTests(mock);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос" }),
      }),
    );
    const text = await response.text();
    const lines = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { kind: string; text?: string; reason?: string });

    expect(lines).toEqual([
      {
        kind: "error",
        text: "Не удалось подтвердить результат OpenCode",
        reason: "unconfirmed",
      },
    ]);
    expect(text).not.toContain("secret upstream");
  });

  it("pre-admission OpenCodeGatewayError даёт явный non-admission и retryable только для dependency", async () => {
    const dependency = gateway({
      prompt: vi.fn(async function* () {
        throw new OpenCodeGatewayError("DEPENDENCY_UNAVAILABLE", "OpenCode Service недоступен");
      }),
    });
    setOpenCodeGatewayForTests(dependency);
    const retry = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос" }),
      }),
    );
    const retryText = await retry.text();
    expect(
      retryText
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    ).toEqual([
      {
        kind: "error",
        text: "OpenCode Service недоступен",
        nonAdmission: true,
        retryable: true,
      },
    ]);

    const validation = gateway({
      prompt: vi.fn(async function* () {
        throw new OpenCodeGatewayError("VALIDATION_ERROR", "OpenCode отклонил аргументы запроса");
      }),
    });
    setOpenCodeGatewayForTests(validation);
    const notRetryable = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос" }),
      }),
    );
    const notRetryableText = await notRetryable.text();
    expect(
      notRetryableText
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    ).toEqual([
      {
        kind: "error",
        text: "OpenCode отклонил аргументы запроса",
        nonAdmission: true,
        retryable: false,
      },
    ]);
    expect(retryText).not.toContain("secret");
    expect(notRetryableText).not.toContain("secret");
  });

  it("неизвестная ошибка после возможного admission остаётся unconfirmed", async () => {
    const mock = gateway({
      prompt: vi.fn(async function* () {
        yield event("session.inbox.delivered", { sessionID: "ses-1", inboxID: "inbox-1" });
        throw new Error("secret upstream after admission");
      }),
    });
    setOpenCodeGatewayForTests(mock);
    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос" }),
      }),
    );
    const text = await response.text();
    expect(
      text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    ).toEqual([
      {
        kind: "error",
        text: "Не удалось подтвердить результат OpenCode",
        reason: "unconfirmed",
      },
    ]);
    expect(text).not.toContain("secret upstream");
  });

  it("валидирует turnID до запуска prompt и отдаёт статус по существующему GET", async () => {
    const prompt = vi.fn(async function* () {
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const getTurnStatus = vi.fn(async () => ({ session, outcome: "pending" as const }));
    const mock = gateway({ prompt, getTurnStatus });
    setOpenCodeGatewayForTests(mock);

    const invalid = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос", turnID: "bad" }),
      }),
    );
    expect(invalid.status).toBe(400);
    expect(prompt).not.toHaveBeenCalled();

    // В prompt body допускается только client-generated ID.
    const admittedAsRequest = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос", turnID: "inbox-admitted" }),
      }),
    );
    expect(admittedAsRequest.status).toBe(400);
    expect(prompt).not.toHaveBeenCalled();

    const status = await handleOpenCodeSessionGet(
      "ses-1",
      request("/api/opencode/session/ses-1?turnID=msg_turn000001"),
    );
    expect(status.status).toBe(200);
    expect(await body(status)).toEqual({ ok: true, data: { session, outcome: "pending" } });
    expect(getTurnStatus).toHaveBeenCalledWith("ses-1", "msg_turn000001");

    // Status query принимает фактический admitted SessionMessageID, даже если
    // он не совпадает с client-generated pattern.
    const admittedStatus = await handleOpenCodeSessionGet(
      "ses-1",
      request("/api/opencode/session/ses-1?turnID=inbox-admitted"),
    );
    expect(admittedStatus.status).toBe(200);
    expect(getTurnStatus).toHaveBeenCalledWith("ses-1", "inbox-admitted");

    const invalidStatus = await handleOpenCodeSessionGet(
      "ses-1",
      request("/api/opencode/session/ses-1?turnID=invalid%20id"),
    );
    expect(invalidStatus.status).toBe(400);
    expect(getTurnStatus).toHaveBeenCalledTimes(2);
  });

  it("rejected prompt после начала вызова не даёт nonAdmission/retryable", async () => {
    const turnID = "msg_client0005";
    const prompt = vi.fn(async () => {
      throw new OpenCodeGatewayError(
        "DEPENDENCY_UNAVAILABLE",
        "secret prompt failure after possible admission",
      );
    });
    const list = vi.fn(async () => ({
      data: [{ id: turnID, type: "user", text: "Вопрос" }],
      cursor: { next: null },
    }));
    const realGateway = createOpenCodeGateway(
      asClient({
        session: {
          get: async () => ownedSessionFixture(),
          prompt,
          inbox: { cancel: vi.fn(async () => undefined) },
          interrupt: vi.fn(async () => ({ interrupted: true })),
        },
        message: { list },
        event: {
          subscribe: () => ({
            async *[Symbol.asyncIterator]() {
              yield event("server.connected");
            },
          }),
        },
      }),
    );
    setOpenCodeGatewayForTests(realGateway);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос", turnID }),
      }),
    );
    const text = await response.text();
    const lines = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ id: turnID }));
    expect(lines).not.toContainEqual(expect.objectContaining({ nonAdmission: true }));
    expect(lines).not.toContainEqual(expect.objectContaining({ retryable: true }));
    expect(lines.at(-1)).toEqual({
      kind: "error",
      text: "Не удалось подтвердить результат OpenCode",
      reason: "unconfirmed",
    });
    expect(text).not.toContain("secret");
  });

  it("rejected prompt подтверждает exact canonical done в NDJSON", async () => {
    const turnID = "msg_client0006";
    const list = vi.fn(async () => ({
      data: [
        { id: turnID, type: "user", text: "Вопрос" },
        {
          id: "assistant-done",
          type: "assistant",
          time: { created: 1, completed: 2 },
          finish: "stop",
          content: [{ id: "text-1", type: "text", text: "Ответ" }],
        },
      ],
      cursor: { next: null },
    }));
    const realGateway = createOpenCodeGateway(
      asClient({
        session: {
          get: async () => ownedSessionFixture(),
          prompt: vi.fn(async () => {
            throw new Error("connection reset after possible admission");
          }),
        },
        message: { list },
        event: {
          subscribe: () => ({
            async *[Symbol.asyncIterator]() {
              yield event("server.connected");
            },
          }),
        },
      }),
    );
    setOpenCodeGatewayForTests(realGateway);

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Вопрос", turnID }),
      }),
    );
    const lines = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(lines).toContainEqual({ kind: "finalizing" });
    expect(lines.at(-1)).toEqual({ kind: "done" });
  });

  it("принимает поддерживаемые image/PDF сигнатуры и нормализует data URL", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
    const gif = Buffer.from("GIF89a", "ascii");
    const webp = Buffer.concat([
      Buffer.from("RIFF", "ascii"),
      Buffer.alloc(4),
      Buffer.from("WEBP", "ascii"),
    ]);
    const pdf = Buffer.from("%PDF-1.7\n", "ascii");
    const cases = [
      { name: "image.png", mime: "", bytes: png, expected: "image/png" },
      { name: "photo.jpg", mime: "", bytes: jpeg, expected: "image/jpeg" },
      { name: "anim.gif", mime: "", bytes: gif, expected: "image/gif" },
      { name: "picture.webp", mime: "", bytes: webp, expected: "image/webp" },
      {
        name: "document.pdf",
        mime: "application/octet-stream",
        bytes: pdf,
        expected: "application/pdf",
      },
    ];

    for (const testCase of cases) {
      const base64 = testCase.bytes.toString("base64");
      const attachments = parsePromptAttachments([
        { name: testCase.name, mime: testCase.mime, base64 },
      ]);
      expect(attachments).toEqual([
        { name: testCase.name, dataUri: `data:${testCase.expected};base64,${base64}` },
      ]);
    }
  });

  it("передаёт text-файл в gateway только как inline data URL", async () => {
    let received: readonly OpenCodePromptAttachment[] | undefined;
    const mock = gateway({
      prompt: vi.fn(async function* (
        _sessionID: string,
        _text: string,
        _signal: AbortSignal,
        attachments: readonly OpenCodePromptAttachment[] = [],
      ) {
        received = attachments;
        yield event("session.execution.succeeded", { sessionID: "ses-1" });
      }),
    });
    setOpenCodeGatewayForTests(mock);
    const base64 = Buffer.from("hello", "utf8").toString("base64");

    const response = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: "Что в файле?",
          files: [{ name: "notes.txt", mime: "text/plain", base64 }],
        }),
      }),
    );
    await response.text();

    expect(response.status).toBe(200);
    expect(received).toEqual([{ name: "notes.txt", dataUri: `data:text/plain;base64,${base64}` }]);
  });

  it("отклоняет неканонический Base64, пути, URI, non-UTF8 и неверные signatures", async () => {
    const mock = gateway();
    setOpenCodeGatewayForTests(mock);
    const textBytes = Buffer.from("hello", "utf8").toString("base64");
    const cases = [
      {
        files: [{ name: "a.txt", mime: "text/plain", base64: "not-base64" }],
        message: "Base64",
      },
      {
        files: [
          { name: "a.txt", mime: "text/plain", base64: textBytes, uri: "file:///etc/passwd" },
        ],
        message: "только name, mime и base64",
      },
      {
        files: [{ name: "../secret.txt", mime: "text/plain", base64: textBytes }],
        message: "не должно содержать путь",
      },
      {
        files: [
          {
            name: "bad.txt",
            mime: "text/plain",
            base64: Buffer.from([0xff, 0xfe]).toString("base64"),
          },
        ],
        message: "UTF-8",
      },
      {
        files: [
          {
            name: "fake.png",
            mime: "image/png",
            base64: Buffer.from("not a png").toString("base64"),
          },
        ],
        message: "не соответствует формату",
      },
      {
        files: [
          {
            name: "fake.pdf",
            mime: "application/pdf",
            base64: Buffer.from("hello").toString("base64"),
          },
        ],
        message: "PDF-сигнатуру",
      },
    ];

    for (const testCase of cases) {
      const response = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Файл", files: testCase.files }),
        }),
      );
      expect(response.status).toBe(400);
      expect(JSON.stringify(await body(response))).toContain(testCase.message);
    }
    expect(mock.prompt).not.toHaveBeenCalled();
  });

  it("ограничивает число файлов, размер файла и размер request body", async () => {
    const mock = gateway();
    setOpenCodeGatewayForTests(mock);
    const base64 = Buffer.from("hello", "utf8").toString("base64");
    const sixFiles = Array.from({ length: 6 }, (_value, index) => ({
      name: `file-${index}.txt`,
      mime: "text/plain",
      base64,
    }));
    const many = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Файлы", files: sixFiles }),
      }),
    );
    expect(many.status).toBe(400);
    expect(JSON.stringify(await body(many))).toContain("не больше 5 файлов");

    const oversized = Buffer.alloc(ATTACHMENT_LIMITS.maxTextBytes + 1, 0x61);
    const large = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: "Большой файл",
          files: [{ name: "large.txt", mime: "text/plain", base64: oversized.toString("base64") }],
        }),
      }),
    );
    expect(large.status).toBe(400);
    expect(JSON.stringify(await body(large))).toContain("1 MiB");

    const tooLarge = await handleOpenCodePrompt(
      "ses-1",
      request("/api/opencode/session/ses-1/prompt", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(ATTACHMENT_LIMITS.maxRequestBytes + 1),
        },
        body: "{}",
      }),
    );
    expect(tooLarge.status).toBe(400);
    expect(JSON.stringify(await body(tooLarge))).toContain("слишком большое");
    expect(mock.prompt).not.toHaveBeenCalled();
  });
  describe("auto session title", () => {
    it("передаёт titleText до prompt и возвращает ASCII-encoded header", async () => {
      const ensure = vi.fn(async () => ({ id: "ses-1", title: "Обнови задачу 🚀" }));
      const prompt = vi.fn(async function* () {
        yield event("session.execution.succeeded", { sessionID: "ses-1" });
      });
      const mock = gateway({ ensureSessionTitle: ensure, prompt });
      setOpenCodeGatewayForTests(mock);

      const response = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            text: "Контекст: kanbaner.notes:note:1\n\nОбнови задачу 🚀",
            titleText: "Обнови задачу 🚀",
            turnID: "msg_turn_12345678",
          }),
        }),
      );

      expect(ensure).toHaveBeenCalledWith("ses-1", "Обнови задачу 🚀", expect.any(AbortSignal));
      expect(prompt).toHaveBeenCalledWith(
        "ses-1",
        "Контекст: kanbaner.notes:note:1\n\nОбнови задачу 🚀",
        expect.any(AbortSignal),
        [],
        "msg_turn_12345678",
      );
      expect(ensure.mock.invocationCallOrder[0]).toBeLessThan(
        prompt.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
      );

      const header = response.headers.get("x-kanbaner-session-title");
      expect(header).not.toBeNull();
      expect(header).toMatch(/^[\x20-\x7E]+$/u);
      expect(decodeURIComponent(header ?? "")).toBe("Обнови задачу 🚀");
      expect(response.headers.get("content-type")).toContain("application/x-ndjson");
      expect(
        (await response.text())
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { kind: string }),
      ).toEqual([{ kind: "done" }]);
    });

    it("без подтверждённого названия не добавляет header и не меняет NDJSON", async () => {
      const mock = gateway({ ensureSessionTitle: vi.fn(async () => null) });
      setOpenCodeGatewayForTests(mock);

      const response = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Вопрос", titleText: "Вопрос" }),
        }),
      );

      expect(response.headers.get("x-kanbaner-session-title")).toBeNull();
      expect(
        (await response.text())
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { kind: string }),
      ).toEqual([{ kind: "done" }]);
    });

    it("ошибка title preflight/update не отменяет prompt и не меняет outcome", async () => {
      const ensure = vi.fn(async () => {
        throw new Error("secret title failure");
      });
      const prompt = vi.fn(async function* () {
        yield event("session.execution.finalizing", { sessionID: "ses-1" });
        yield event("session.execution.failed", { sessionID: "ses-1" });
      });
      setOpenCodeGatewayForTests(gateway({ ensureSessionTitle: ensure, prompt }));

      const response = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Вопрос", titleText: "Вопрос" }),
        }),
      );
      const text = await response.text();

      expect(ensure).toHaveBeenCalledOnce();
      expect(prompt).toHaveBeenCalledOnce();
      expect(response.headers.get("x-kanbaner-session-title")).toBeNull();
      expect(
        text
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { kind: string }),
      ).toEqual([
        { kind: "finalizing" },
        { kind: "error", text: "Запрос OpenCode завершился с ошибкой" },
      ]);
      expect(text).not.toContain("secret title failure");
    });

    it("игнорирует невалидное/пустое title-поле, но принимает optional отсутствие", async () => {
      for (const body of [
        { text: "Вопрос" },
        { text: "Вопрос", titleText: "" },
        { text: "Вопрос", titleText: "   " },
        { text: "Вопрос", titleText: 42 },
        { text: "Вопрос", titleText: null },
      ]) {
        const ensure = vi.fn(async () => null);
        const mock = gateway({ ensureSessionTitle: ensure });
        setOpenCodeGatewayForTests(mock);
        const response = await handleOpenCodePrompt(
          "ses-1",
          request("/api/opencode/session/ses-1/prompt", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        );
        expect(response.status).toBe(200);
        expect(ensure).not.toHaveBeenCalled();
        await response.text();
      }
    });

    it("ограничивает длинный titleText по code points, не ломая prompt", async () => {
      const ensure = vi.fn(async (sessionID: string, text: string) => {
        void sessionID;
        void text;
        return null;
      });
      setOpenCodeGatewayForTests(gateway({ ensureSessionTitle: ensure }));

      const response = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Вопрос", titleText: "я".repeat(5_000) }),
        }),
      );

      expect(ensure).toHaveBeenCalledOnce();
      const titleText = ensure.mock.calls[0]?.[1] as string;
      expect(Array.from(titleText)).toHaveLength(2_000);
      expect(response.status).toBe(200);
      await response.text();
    });
  });

  describe("listSessions", () => {
    it("требует uiGuard до обращения к gateway и отдаёт no-store envelope", async () => {
      const mock = gateway();
      setOpenCodeGatewayForTests(mock);

      const denied = await handleOpenCodeSessionList(
        new Request("http://localhost/api/opencode/session"),
      );
      expect(denied.status).toBe(403);
      expect(denied.headers.get("cache-control")).toBe("no-store");
      expect(mock.listSessions).not.toHaveBeenCalled();

      const response = await handleOpenCodeSessionList(request("/api/opencode/session"));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await body(response)).toEqual({
        ok: true,
        data: [
          { id: "ses-2", title: "Предыдущая", updatedAt: 2_000 },
          { id: "ses-1", title: null, updatedAt: 1_000 },
        ],
      });
      expect(mock.listSessions).toHaveBeenCalledOnce();
    });

    it("отклоняет любые query-параметры без запуска Service", async () => {
      const mock = gateway();
      setOpenCodeGatewayForTests(mock);

      for (const query of ["?cursor=abc", "?directory=/tmp", "?limit=5", "?archived=false"]) {
        const response = await handleOpenCodeSessionList(request(`/api/opencode/session${query}`));
        expect(response.status).toBe(400);
        expect(JSON.stringify(await body(response))).toContain("не поддерживаются");
      }
      expect(mock.listSessions).not.toHaveBeenCalled();
    });

    it("маппит недоступность и скрывает upstream сообщение", async () => {
      const unavailable = gateway({
        listSessions: vi.fn(async () => {
          throw new Error("secret upstream socket");
        }),
      });
      setOpenCodeGatewayForTests(unavailable);

      const response = await handleOpenCodeSessionList(request("/api/opencode/session"));
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const serialized = JSON.stringify(await body(response));
      expect(serialized).not.toContain("secret upstream");
    });
  });

  describe("renameSession", () => {
    it("требует uiGuard до обращения к gateway", async () => {
      const mock = gateway();
      setOpenCodeGatewayForTests(mock);

      const denied = await handleOpenCodeSessionRename(
        "ses-1",
        new Request("http://localhost/api/opencode/session/ses-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "Новое" }),
        }),
      );
      expect(denied.status).toBe(403);
      expect(mock.renameSession).not.toHaveBeenCalled();
    });

    it("принимает только строгий JSON-объект с одним строковым title", async () => {
      const mock = gateway();
      setOpenCodeGatewayForTests(mock);

      const cases: Array<{
        init: { body: string; headers?: Record<string, string> };
        message: string;
      }> = [
        { init: { body: "{broken" }, message: "корректный JSON" },
        { init: { body: "[]" }, message: "JSON-объектом" },
        { init: { body: "{}" }, message: "только title" },
        {
          init: { body: JSON.stringify({ title: "Новое", extra: true }) },
          message: "только title",
        },
        {
          init: { body: JSON.stringify({ title: 42 }) },
          message: "только title",
        },
        {
          init: {
            body: JSON.stringify({ title: "Новое" }),
            headers: { "content-type": "text/plain" },
          },
          message: "application/json",
        },
      ];
      for (const testCase of cases) {
        const response = await handleOpenCodeSessionRename(
          "ses-1",
          request("/api/opencode/session/ses-1", {
            method: "PATCH",
            headers: { "content-type": "application/json", ...testCase.init.headers },
            body: testCase.init.body,
          }),
        );
        expect(response.status).toBe(400);
        expect(JSON.stringify(await body(response))).toContain(testCase.message);
      }

      const oversized = await handleOpenCodeSessionRename(
        "ses-1",
        request("/api/opencode/session/ses-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "a".repeat(5 * 1024) }),
        }),
      );
      expect(oversized.status).toBe(400);
      expect(JSON.stringify(await body(oversized))).toContain("слишком большое");
      expect(mock.renameSession).not.toHaveBeenCalled();
    });

    it("передаёт точный title в gateway и отвечает no-store envelope", async () => {
      const renameSession = vi.fn(async () => ({ id: "ses-1", title: "Новое название" }));
      const mock = gateway({ renameSession });
      setOpenCodeGatewayForTests(mock);

      const response = await handleOpenCodeSessionRename(
        "ses-1",
        request("/api/opencode/session/ses-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "  Новое   название  " }),
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(renameSession).toHaveBeenCalledWith("ses-1", "  Новое   название  ");
      expect(await body(response)).toEqual({
        ok: true,
        data: { id: "ses-1", title: "Новое название" },
      });
    });

    it("маппит NOT_FOUND, validation и недоступность без upstream текста", async () => {
      const notFound = gateway({
        renameSession: vi.fn(async () => {
          throw new OpenCodeGatewayError("NOT_FOUND", "Сессия OpenCode не найдена");
        }),
      });
      setOpenCodeGatewayForTests(notFound);
      const missing = await handleOpenCodeSessionRename(
        "missing",
        request("/api/opencode/session/missing", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "Новое" }),
        }),
      );
      expect(missing.status).toBe(404);

      const invalid = gateway({
        renameSession: vi.fn(async () => {
          throw new OpenCodeGatewayError("VALIDATION_ERROR", "Некорректное название");
        }),
      });
      setOpenCodeGatewayForTests(invalid);
      const bad = await handleOpenCodeSessionRename(
        "ses-1",
        request("/api/opencode/session/ses-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "" }),
        }),
      );
      expect(bad.status).toBe(400);

      const unavailable = gateway({
        renameSession: vi.fn(async () => {
          throw new Error("secret upstream headers");
        }),
      });
      setOpenCodeGatewayForTests(unavailable);
      const failed = await handleOpenCodeSessionRename(
        "ses-1",
        request("/api/opencode/session/ses-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "Новое" }),
        }),
      );
      expect(failed.status).toBe(503);
      expect(JSON.stringify(await body(failed))).not.toContain("secret upstream");
    });
  });

  describe("session cancel", () => {
    it("требует UI guard до разбора body", async () => {
      const response = await handleOpenCodeSessionCancel(
        "ses-1",
        new Request("http://localhost/api/opencode/session/ses-1/cancel", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ turnID: "msg_cancel00001" }),
        }),
      );
      expect(response.status).toBe(403);
    });

    it("принимает только строгий {turnID} и не трогает upstream", async () => {
      const mock = gateway();
      setOpenCodeGatewayForTests(mock);
      const payloads = [
        {},
        { turnID: 1 },
        { turnID: "bad id!" },
        { turnID: "msg_cancel00001", extra: true },
        { turnID: "" },
      ];
      for (const payload of payloads) {
        const response = await handleOpenCodeSessionCancel(
          "ses-1",
          request("/api/opencode/session/ses-1/cancel", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          }),
        );
        expect(response.status).toBe(400);
      }
    });

    it("unknown и foreign turn дают безопасный 404 без upstream", async () => {
      const unknown = await handleOpenCodeSessionCancel(
        "ses-1",
        request("/api/opencode/session/ses-1/cancel", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ turnID: "msg_unknown00001" }),
        }),
      );
      expect(unknown.status).toBe(404);
      expect(await body(unknown)).toMatchObject({ ok: false });
    });

    it("отменяет активный turn, идемпотентен и terminal cancel — no-op", async () => {
      let promptSignal: AbortSignal | undefined;
      const prompt = vi.fn(async function* (
        _sessionID: string,
        _text: string,
        signal: AbortSignal,
      ) {
        promptSignal = signal;
        yield event("server.connected");
        await new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      });
      setOpenCodeGatewayForTests(gateway({ prompt }));

      const response = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Вопрос", turnID: "msg_cancel00001" }),
        }),
      );
      if (response.body === null) throw new Error("Stream body is missing");
      const reader = response.body.getReader();
      await reader.read();

      const cancel = (): Promise<Response> =>
        handleOpenCodeSessionCancel(
          "ses-1",
          request("/api/opencode/session/ses-1/cancel", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ turnID: "msg_cancel00001" }),
          }),
        );

      const first = await cancel();
      expect(first.status).toBe(200);
      expect(await body(first)).toEqual({
        ok: true,
        data: { accepted: true, turnID: "msg_cancel00001" },
      });

      const decoder = new TextDecoder();
      const eventLine = await reader.read();
      expect(eventLine.done).toBe(false);
      expect(JSON.parse(decoder.decode(eventLine.value))).toEqual({
        kind: "cancelled",
        text: "Запрос остановлен",
      });
      expect((await reader.read()).done).toBe(true);
      expect(promptSignal?.aborted).toBe(true);

      // Повтор после terminal идемпотентен и не запускает upstream заново.
      const repeated = await cancel();
      expect(repeated.status).toBe(200);
      expect(await body(repeated)).toEqual({
        ok: true,
        data: { accepted: true, turnID: "msg_cancel00001" },
      });
      expect(prompt).toHaveBeenCalledOnce();
    });

    it("повторный active prompt не создаёт второй upstream и даёт 409", async () => {
      let promptSignal: AbortSignal | undefined;
      const prompt = vi.fn(async function* (
        _sessionID: string,
        _text: string,
        signal: AbortSignal,
      ) {
        promptSignal = signal;
        yield event("server.connected");
        await new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
      });
      setOpenCodeGatewayForTests(gateway({ prompt }));

      const first = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Первый", turnID: "msg_duplicate01" }),
        }),
      );
      const second = await handleOpenCodePrompt(
        "ses-1",
        request("/api/opencode/session/ses-1/prompt", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "Повтор", turnID: "msg_duplicate01" }),
        }),
      );

      expect(second.status).toBe(409);
      expect(prompt).toHaveBeenCalledOnce();
      expect(await body(second)).toMatchObject({
        ok: false,
        error: { code: "IDEMPOTENCY_CONFLICT", message: TURN_RUNNER_CONFLICT_MESSAGE },
      });

      expect(
        (
          await handleOpenCodeSessionCancel(
            "ses-1",
            request("/api/opencode/session/ses-1/cancel", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ turnID: "msg_duplicate01" }),
            }),
          )
        ).status,
      ).toBe(200);
      await first.text();
      expect(promptSignal?.aborted).toBe(true);
    });
  });
});
