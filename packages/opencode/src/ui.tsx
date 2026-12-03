"use client";

import {
  ArrowDown,
  Bot,
  FileText,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Wrench,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResourceRef } from "@kanbaner/plugin-sdk";
import { MarkdownContent } from "@kanbaner/markdown-ui";

import {
  clearActiveTurn,
  clearActiveTurnFor,
  readActiveTurn,
  updateActiveTurnAdmitted,
  writeActiveTurn,
  type StoredActiveTurn,
} from "./active-turn.ts";
import {
  ATTACHMENT_ACCEPT,
  attachmentKind,
  attachmentMime,
  formatAttachmentSize,
  sanitizeAttachmentName,
  selectionValidationError,
} from "./attachments.ts";
import {
  OPENCODE_AGENT_ID,
  OPENCODE_PLUGIN_ID,
  OPENCODE_UI_CONTRACT,
  opencodeUiContributions,
} from "./metadata.ts";
import {
  isRecord,
  type OpenCodeAttachmentPayload,
  type OpenCodeAttachmentView,
  type OpenCodeCatalog,
  type OpenCodeChatMessage,
  type OpenCodeModelRefView,
  type OpenCodeModelView,
  type OpenCodeSessionRename,
  type OpenCodeSessionSummary,
  type OpenCodeSessionView,
  type OpenCodeStreamEvent,
  type OpenCodeToolView,
  type OpenCodeTurnStatus,
} from "./types.ts";
import { formatChatUnread, useChatScroll } from "./chat-scroll.ts";
import { CodeBlockCopyAction } from "./code-block.tsx";
import {
  clearStoredSessionID,
  readStoredSessionID,
  storeSessionID,
  useSessionDraft,
} from "./drafts.ts";
import { opencodeToolSource } from "./tool-metadata.ts";
import { SessionHistory, type SessionSwitchResult } from "./session-history.tsx";
import {
  finishToolMessages,
  mergeToolMessage,
  ToolCallMessage,
  type OpenCodeToolMessage,
} from "./tool-call.tsx";

export { OPENCODE_PLUGIN_ID, OPENCODE_UI_CONTRACT, opencodeUiContributions } from "./metadata.ts";

interface OpenCodePanelProps {
  readonly search?: string | undefined;
}

const buttonClass =
  "inline-flex items-center justify-center gap-1.5 rounded-md border border-border px-2.5 py-2 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const inputClass =
  "rounded-md border border-input bg-background px-2.5 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const iconButtonClass =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** Assistant/system Markdown рендерится тем же безопасным renderer, что и в остальных плагинах. */
const MarkdownMessage = memo(function MarkdownMessage({ source }: { readonly source: string }) {
  return <MarkdownContent source={source} codeBlockAction={CodeBlockCopyAction} />;
});

function ToolList({
  tools,
  label,
}: {
  readonly tools: readonly OpenCodeToolView[];
  readonly label: string;
}) {
  return (
    <ul aria-label={label} className="mt-1 flex flex-col gap-1">
      {tools.map((tool) => (
        <li key={tool.name} className="flex items-center justify-between gap-2">
          <code className="truncate">{tool.name}</code>
          <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
            <span>{tool.risk}</span>
            {tool.requiresExpectedVersion ? <span>expectedVersion</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Catalog разделён на стандартные built-in tools OpenCode и ручной Kanbaner MCP
 * allowlist. Заголовок показывает фактическое общее число, а не только MCP.
 */
const ToolCatalog = memo(function ToolCatalog({
  tools,
}: {
  readonly tools: readonly OpenCodeToolView[];
}) {
  const builtin = tools.filter((tool) => opencodeToolSource(tool) === "builtin");
  const mcp = tools.filter((tool) => opencodeToolSource(tool) === "mcp");

  return (
    <details className="border-b px-3 py-2 text-xs">
      <summary className="flex cursor-pointer select-none items-center gap-1.5 font-medium">
        <Wrench aria-hidden="true" className="size-3.5" />
        Инструменты агента ({tools.length})
      </summary>
      <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-700 dark:text-amber-300">
        Полный доступ: интернет, файлы и shell
      </p>
      {builtin.length > 0 ? (
        <section className="mt-2">
          <h3 className="font-medium">Встроенные инструменты OpenCode ({builtin.length})</h3>
          <ToolList tools={builtin} label="Встроенные инструменты OpenCode" />
        </section>
      ) : null}
      {mcp.length > 0 ? (
        <section className="mt-2">
          <h3 className="font-medium">Инструменты Kanbaner MCP ({mcp.length})</h3>
          <ToolList tools={mcp} label="Инструменты Kanbaner MCP" />
        </section>
      ) : null}
    </details>
  );
});

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function envelope<T>(response: Response): Promise<T> {
  const result: unknown = await response.json().catch(() => null);
  if (isRecord(result) && result.ok === true && "data" in result) return result.data as T;
  if (isRecord(result) && result.ok === false && isRecord(result.error)) {
    const message =
      typeof result.error.message === "string" ? result.error.message : "Запрос отклонён";
    const code = typeof result.error.code === "string" ? result.error.code : "INTERNAL_ERROR";
    throw new ApiError(message, response.status, code);
  }
  throw new Error("INVALID_OPENCODE_RESPONSE");
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { accept: "application/json", "x-kanbaner-client": "ui", ...init?.headers },
  });
  return envelope<T>(response);
}

function publicError(reason: unknown, fallback: string): string {
  if (reason instanceof ApiError) return reason.message;
  if (reason instanceof Error && reason.message === "FILE_READ_FAILED") {
    return "Не удалось прочитать прикреплённый файл";
  }
  if (reason instanceof Error && reason.message === "ATTACHMENT_TYPE") {
    return "Тип прикреплённого файла не поддерживается";
  }
  return fallback;
}

function contextRefFromSearch(search: string | undefined): ResourceRef | null {
  const params = new URLSearchParams(search ?? "");
  const direct = params.get("resource")?.trim();
  if (direct !== undefined && direct.includes(":")) return direct;
  const note = params.get("note")?.trim();
  return note === undefined || note.length === 0 ? null : `kanbaner.notes:note:${note}`;
}

function messageKey(message: OpenCodeChatMessage, index: number): string {
  return `${message.id}-${index}`;
}

/**
 * Локальный File остаётся только в UI-слое и никогда не попадает в history.
 * URL создаётся из File один раз и живёт до тех пор, пока запись сопоставлена
 * с сообщением текущей session.
 */
interface LocalImageAttachment {
  readonly sessionID: string;
  readonly userOrdinal: number;
  readonly attachmentIndex: number;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly file: File;
  readonly url: string;
}

function createObjectUrl(blob: Blob): string | null {
  try {
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function revokeObjectUrl(url: string): void {
  try {
    URL.revokeObjectURL(url);
  } catch {
    // URL уже освобождён или среда не поддерживает object URL.
  }
}

const PREVIEW_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * Endpoint строится локально из session/message id и индекса вложения.
 * URL из server payload не используется.
 */
function attachmentPreviewPath(
  sessionID: string,
  messageID: string,
  attachmentIndex: number,
): string {
  return `/api/opencode/session/${encodeURIComponent(sessionID)}/messages/${encodeURIComponent(
    messageID,
  )}/attachments/${attachmentIndex}`;
}

function canonicalUserMessageID(message: OpenCodeChatMessage): string | null {
  if (message.role !== "user") return null;
  if (!message.id.startsWith("user:") || message.id.startsWith("user:optimistic:")) return null;
  const raw = message.id.slice("user:".length);
  return raw.length === 0 ? null : raw;
}

/**
 * Бинарный preview canonical history. Запрос идёт только когда нет usable
 * local preview. Object URL освобождается при смене identity и unmount,
 * in-flight fetch отменяется, stale response не применяется.
 */
function useRemoteAttachmentPreview(
  sessionID: string | null,
  messageID: string | null,
  attachmentIndex: number,
  enabled: boolean,
): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- сброс при смене canonical attachment; cleanup этого же эффекта освобождает URL.
    setUrl(null);
    if (!enabled || sessionID === null || messageID === null) return;
    const controller = new AbortController();
    let active = true;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const response = await fetch(attachmentPreviewPath(sessionID, messageID, attachmentIndex), {
          cache: "no-store",
          headers: { "x-kanbaner-client": "ui" },
          signal: controller.signal,
        });
        if (!response.ok) return;
        const mime =
          (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
        if (!PREVIEW_IMAGE_MIME.has(mime)) return;
        const blob = await response.blob();
        if (!active || controller.signal.aborted) return;
        objectUrl = createObjectUrl(blob);
        if (objectUrl !== null) setUrl(objectUrl);
      } catch {
        // Preview недоступен: остаётся chip с name/mime.
      }
    })();
    return () => {
      active = false;
      controller.abort();
      if (objectUrl !== null) revokeObjectUrl(objectUrl);
    };
  }, [attachmentIndex, enabled, messageID, sessionID]);
  return url;
}

function userMessageAt(
  messages: readonly OpenCodeChatMessage[],
  ordinal: number,
): OpenCodeChatMessage | undefined {
  let current = -1;
  for (const message of messages) {
    if (message.role !== "user") continue;
    current += 1;
    if (current === ordinal) return message;
  }
  return undefined;
}

function localImageVisible(
  local: LocalImageAttachment,
  sessionID: string | null,
  messages: readonly OpenCodeChatMessage[],
): boolean {
  if (sessionID === null || local.sessionID !== sessionID) return false;
  const message = userMessageAt(messages, local.userOrdinal);
  if (message === undefined || message.role !== "user") return false;
  const attachment = message.attachments?.[local.attachmentIndex];
  if (attachment === undefined) return false;
  return (
    attachment.name === local.name &&
    attachment.mime === local.mime &&
    (attachment.size === undefined || attachment.size === local.size)
  );
}

function localImageMatch(
  localImages: readonly LocalImageAttachment[],
  sessionID: string | null,
  userOrdinal: number,
  attachmentIndex: number,
  attachment: OpenCodeAttachmentView,
): LocalImageAttachment | null {
  if (sessionID === null) return null;
  for (const local of localImages) {
    if (
      local.sessionID === sessionID &&
      local.userOrdinal === userOrdinal &&
      local.attachmentIndex === attachmentIndex &&
      local.name === attachment.name &&
      local.mime === attachment.mime &&
      (attachment.size === undefined || attachment.size === local.size)
    ) {
      return local;
    }
  }
  return null;
}

/** Blob URL для выбранного файла; освобождается при смене file или unmount. */
function useFileObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (file === null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- blob URL нельзя создавать в render: cleanup этого же эффекта гарантирует ровно один revoke.
      setUrl(null);
      return;
    }
    const next = createObjectUrl(file);
    setUrl(next);
    return () => {
      if (next !== null) revokeObjectUrl(next);
    };
  }, [file]);
  return url;
}

function PendingAttachmentChip({
  file,
  busy,
  onRemove,
}: {
  readonly file: File;
  readonly busy: boolean;
  readonly onRemove: () => void;
}) {
  const name = sanitizeAttachmentName(file.name);
  const image = attachmentKind(name, file.type) === "image";
  const url = useFileObjectUrl(image ? file : null);

  return (
    <li className="flex min-w-0 max-w-full items-center gap-1 rounded-md border bg-muted/40 px-1.5 py-1 text-xs">
      {image ? (
        url === null ? (
          <span aria-hidden="true" className="size-12 shrink-0 rounded bg-muted" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- blob URL локального File нельзя отдать next/image.
          <img
            src={url}
            alt={name}
            data-testid="composer-image-preview"
            className="size-12 shrink-0 rounded object-cover"
          />
        )
      ) : (
        <FileText aria-hidden="true" className="size-3 shrink-0" />
      )}
      <span className="truncate">{name}</span>
      <span className="shrink-0 text-muted-foreground">{formatAttachmentSize(file.size)}</span>
      <button
        type="button"
        aria-label={`Удалить вложение ${name}`}
        disabled={busy}
        onClick={onRemove}
        className="shrink-0 rounded p-0.5 hover:bg-accent disabled:opacity-50"
      >
        <X aria-hidden="true" className="size-3" />
      </button>
    </li>
  );
}

function MessageAttachmentItem({
  attachment,
  url,
  sessionID,
  messageID,
  attachmentIndex,
}: {
  readonly attachment: OpenCodeAttachmentView;
  readonly url: string | null;
  readonly sessionID: string | null;
  readonly messageID: string | null;
  readonly attachmentIndex: number;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [failedRemoteUrl, setFailedRemoteUrl] = useState<string | null>(null);
  const image = attachmentKind(attachment.name, attachment.mime) === "image";
  const localUsable = image && url !== null && failedUrl !== url;
  const remoteUrl = useRemoteAttachmentPreview(
    sessionID,
    messageID,
    attachmentIndex,
    image && !localUsable,
  );
  const displayUrl =
    localUsable && url !== null
      ? url
      : remoteUrl !== null && remoteUrl !== failedRemoteUrl
        ? remoteUrl
        : null;

  if (image && displayUrl !== null) {
    return (
      <figure className="flex min-w-0 max-w-full flex-col gap-1">
        {/* eslint-disable-next-line @next/next/no-img-element -- blob URL вложения нельзя отдать next/image. */}
        <img
          src={displayUrl}
          alt={attachment.name}
          data-testid="message-image-preview"
          onError={() => {
            if (localUsable && url !== null) setFailedUrl(url);
            else if (remoteUrl !== null) setFailedRemoteUrl(remoteUrl);
          }}
          className="max-h-56 max-w-60 rounded border border-current/20 object-contain"
        />
        <figcaption className="max-w-60 truncate text-xs opacity-80" title={attachment.name}>
          {attachment.name}
        </figcaption>
      </figure>
    );
  }

  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded border border-current/30 px-1.5 py-0.5 text-xs">
      <FileText aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{attachment.name}</span>
      <span className="opacity-75">{attachment.mime}</span>
    </span>
  );
}

function selection(
  model: OpenCodeModelView,
  previous: OpenCodeModelRefView | null,
): OpenCodeModelRefView {
  const variant =
    previous?.providerID === model.providerID &&
    previous.id === model.id &&
    previous.variant !== undefined &&
    model.variants.includes(previous.variant)
      ? previous.variant
      : model.variants[0];
  return {
    id: model.id,
    providerID: model.providerID,
    ...(variant === undefined ? {} : { variant }),
  };
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

type TurnPhase = "connecting" | "running" | "finalizing" | "done" | "cancelled" | "error";

/**
 * Состояние одного prompt-хода. generation/sessionID не дают stale-ответу
 * перезаписать новый ход; snapshot текста и файлов нужен для безопасного
 * повтора только точно не принятого запроса.
 */
interface TurnState {
  readonly generation: number;
  readonly sessionID: string;
  /** Client-generated stable identity; не ordinal и не зависит от history. */
  readonly turnID: string;
  /** Фактический admitted ID, если Service его подменил. */
  readonly admittedTurnID: string | null;
  readonly phase: TurnPhase;
  readonly reason: "unconfirmed" | null;
  readonly errorText: string | null;
  readonly retryable: boolean;
  readonly requestText: string;
  readonly displayText: string;
  /** Точный composer.text на момент отправки; нужен для retry без trim. */
  readonly composerText: string;
  readonly files: readonly File[];
  readonly optimisticAppended: boolean;
  readonly checking: boolean;
  readonly statusNote: string | null;
  /** Восстановлен по sessionStorage после reload: live stream и snapshots отсутствуют. */
  readonly recovered: boolean;
}

function terminalPhase(phase: TurnPhase): boolean {
  return phase === "done" || phase === "cancelled" || phase === "error";
}

/**
 * Recovery-тайминги вынесены в изменяемый объект, чтобы unit-тесты не ждали
 * реальные секунды. Значения по умолчанию — production: первый status GET
 * сразу, далее capped backoff; bounded admission grace для missing.
 */
export const opencodeRecoveryTimings: {
  backoffMs: readonly number[];
  requestTimeoutMs: number;
  missingGraceMs: number;
  cancelTimeoutMs: number;
  pageUnloadResetMs: number;
} = {
  backoffMs: [1_000, 2_000, 3_000, 5_000],
  requestTimeoutMs: 5_000,
  missingGraceMs: 10_000,
  cancelTimeoutMs: 5_000,
  pageUnloadResetMs: 1_000,
};

interface RecoveryState {
  readonly generation: number;
  readonly sessionID: string;
  readonly turnID: string;
  readonly admittedTurnID: string | null;
  readonly startedAt: number;
  timer: number | null;
  controller: AbortController | null;
  attempt: number;
  stopped: boolean;
  /** Single-flight Stop для этого восстановленного хода. */
  cancelInFlight: boolean;
}

/**
 * Runtime одного live prompt. StopIntent принадлежит именно этому ходу и
 * читается его catch, а не глобальными refs, поэтому late cancel старого хода
 * не влияет на новый. Identity сверяется после каждого await в Stop.
 */
interface PromptRuntime {
  readonly generation: number;
  readonly sessionID: string;
  readonly turnID: string;
  readonly controller: AbortController;
  sent: boolean;
  stopIntent: "accepted" | "failed" | "local" | null;
  cancelInFlight: boolean;
  /** Terminal уже применён: late cancel не должен перезаписывать исход. */
  settled: boolean;
}

interface PromptAttempt {
  readonly text: string;
  readonly displayText: string;
  readonly composerText: string;
  readonly files: readonly File[];
  readonly turnID: string;
  readonly optimisticAppended: boolean;
  /** Очистка composer допустима только после optimistic append этой сессии. */
  readonly clearComposer: boolean;
}

function turnPhaseLabel(turn: TurnState): string {
  switch (turn.phase) {
    case "connecting":
      return "Подключаемся…";
    case "running":
      return "Выполняется";
    case "finalizing":
      return "Завершаем…";
    case "done":
      return "Готово";
    case "cancelled":
      return "Остановлено";
    case "error":
      return turn.reason === "unconfirmed" ? "Результат не подтверждён" : "Ошибка запроса";
  }
}

const RUNNING_DOT_DELAYS = [
  "[animation-delay:0ms]",
  "[animation-delay:150ms]",
  "[animation-delay:300ms]",
] as const;

/**
 * Декоративное троеточие стадии running: три заранее отрисованные точки в
 * контейнере фиксированной ширины, поэтому layout не прыгает, а live region
 * не объявляет кадры анимации.
 */
function RunningEllipsis() {
  return (
    <span
      aria-hidden="true"
      data-testid="opencode-running-ellipsis"
      className="ml-1 inline-flex w-4 items-center justify-between align-middle"
    >
      {RUNNING_DOT_DELAYS.map((delay) => (
        <span
          key={delay}
          className={`size-1 shrink-0 rounded-full bg-current animate-pulse motion-reduce:animate-none ${delay}`}
        />
      ))}
    </span>
  );
}

/**
 * Stable client turn identity, известная ещё до сетевого запроса. Ordinal или
 * UI-текст не используются: canonical outcome считает сервер по raw history.
 */
function createTurnID(): string {
  const uuid =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random()
      .toString(36)
      .slice(2, 10)}`;
  return `msg_${uuid}`;
}

function retryableResponseStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function readFileBase64(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const reader = new FileReader();
    const cleanup = (): void => {
      reader.onload = null;
      reader.onerror = null;
      reader.onabort = null;
      signal.removeEventListener("abort", onAbort);
    };
    const fail = (reason: unknown): void => {
      cleanup();
      reject(reason);
    };
    const onAbort = (): void => {
      cleanup();
      try {
        reader.abort();
      } catch {
        // Чтение уже завершено; отменять нечего.
      }
      reject(abortError());
    };
    reader.onload = () => {
      const result = reader.result;
      cleanup();
      if (typeof result !== "string") {
        reject(new Error("FILE_READ_FAILED"));
        return;
      }
      const separator = result.indexOf(",");
      if (separator < 0) {
        reject(new Error("FILE_READ_FAILED"));
        return;
      }
      resolve(result.slice(separator + 1));
    };
    reader.onerror = () => fail(new Error("FILE_READ_FAILED"));
    reader.onabort = () => fail(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      reader.readAsDataURL(file);
    } catch (reason) {
      fail(reason);
    }
  });
}

async function attachmentPayload(
  file: File,
  signal: AbortSignal,
): Promise<OpenCodeAttachmentPayload> {
  const name = sanitizeAttachmentName(file.name);
  const kind = attachmentKind(name, file.type);
  if (kind === null) throw new Error("ATTACHMENT_TYPE");
  return {
    name,
    mime: attachmentMime(name, file.type, kind),
    base64: await readFileBase64(file, signal),
  };
}

const SESSION_TITLE_MAX_POINTS = 100;
const SESSION_TITLE_CONTROL = /[\u0000-\u001F\u007F-\u009F]/u;
const SESSION_TITLE_WHITESPACE = /\s+/gu;

/**
 * Клиентская проверка повторяет gateway: trim, схлопывание пробелов и лимит
 * 1–100 code points. HTML `maxLength` считает UTF-16 units, поэтому 100 emoji
 * ошибочно не помещались бы; серверная валидация остаётся источником истины.
 */
function normalizedSessionTitle(value: string): string | null {
  if (SESSION_TITLE_CONTROL.test(value)) return null;
  const title = value.trim().replace(SESSION_TITLE_WHITESPACE, " ");
  if (title.length === 0 || Array.from(title).length > SESSION_TITLE_MAX_POINTS) return null;
  return title;
}

const PROMPT_TITLE_TEXT_MAX_POINTS = 2_000;

/** В titleText уходит только display text запроса, без контекстной преамбулы. */
function promptTitleText(displayText: string): string | undefined {
  const points = Array.from(displayText);
  if (points.length === 0) return undefined;
  return points.slice(0, PROMPT_TITLE_TEXT_MAX_POINTS).join("");
}

/** Валидирует ASCII-encoded title из internal prompt response header. */
function sessionTitleHeader(response: Response): string | null {
  const encoded = response.headers.get("x-kanbaner-session-title");
  if (encoded === null || encoded.length === 0) return null;
  try {
    return normalizedSessionTitle(decodeURIComponent(encoded));
  } catch {
    return null;
  }
}

export function OpenCodePanel({ search }: OpenCodePanelProps) {
  const [catalog, setCatalog] = useState<OpenCodeCatalog | null>(null);
  const [session, setSession] = useState<OpenCodeSessionView | null>(null);
  const [messages, setMessages] = useState<readonly OpenCodeChatMessage[]>([]);
  const composer = useSessionDraft(session?.id ?? null);
  const [promptPending, setPromptPending] = useState(false);
  const [modelPending, setModelPending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [renamePending, setRenamePending] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [turn, setTurn] = useState<TurnState | null>(null);
  const [attachedRef, setAttachedRef] = useState<ResourceRef | null>(null);
  const [pendingFiles, setPendingFiles] = useState<readonly File[]>([]);
  const [localImages, setLocalImages] = useState<readonly LocalImageAttachment[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const generationRef = useRef(0);
  const localImagesRef = useRef<readonly LocalImageAttachment[]>([]);
  const initializeAbortRef = useRef<AbortController | null>(null);
  const modelAbortRef = useRef<AbortController | null>(null);
  const promptAbortRef = useRef<AbortController | null>(null);
  const switchAbortRef = useRef<AbortController | null>(null);
  const renameAbortRef = useRef<AbortController | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);
  /** Runtime текущего live prompt: StopIntent и controllers принадлежат ему. */
  const promptRuntimeRef = useRef<PromptRuntime | null>(null);
  /** Монотонный token cancel-операций: late finally не сбрасывает чужой spinner. */
  const cancelSeqRef = useRef(0);
  /**
   * Навигация/reload/bfcache обрывает fetch так же, как Stop. Отличаем её по
   * beforeunload/pagehide: terminal и очистка active record в этот момент
   * запрещены. Флаг ограничен по времени, чтобы отменённая навигация не
   * оставила бессрочную защёлку.
   */
  const pageUnloadingRef = useRef(false);
  const pageUnloadTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const sessionRef = useRef<OpenCodeSessionView | null>(null);
  const turnRef = useRef<TurnState | null>(null);
  const recoveryRef = useRef<RecoveryState | null>(null);
  const [cancelling, setCancelling] = useState(false);
  /**
   * Отдельные request tokens для switch/rename/model/create: неуспешная
   * побочная операция не меняет generation текущей сессии и не отменяет её
   * canonical refresh. Pending операция применяет ответ только пока её token,
   * generation и sessionID всё ещё актуальны.
   */
  const switchSeqRef = useRef(0);
  const renameSeqRef = useRef(0);
  const modelSeqRef = useRef(0);
  const createSeqRef = useRef(0);
  /**
   * Локально подтверждённый title переименованной сессии. Overlay действует
   * только на canonical GET, уже летевшие на момент подтверждения rename:
   * такой delayed refresh применяет messages и подтверждённый title, после чего
   * overlay гасится. GET, начатый после rename, всегда доверяет canonical.
   */
  const titleOverridesRef = useRef(new Map<string, { title: string; confirmedSeq: number }>());
  /**
   * Локально подтверждённая model успешного switch. Overlay действует только на
   * canonical GET, стартовавшие до подтверждения: такой delayed refresh
   * применяет canonical messages, но не откатывает выбранную модель. GET,
   * начатый после switch, доверяет canonical и гасит overlay.
   */
  const modelOverridesRef = useRef(
    new Map<string, { model: OpenCodeModelRefView; confirmedSeq: number }>(),
  );
  /** Монотонный маркер старта canonical GET: отделяет pre-rename/pre-switch refresh. */
  const canonicalRequestSeqRef = useRef(0);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameButtonRef = useRef<HTMLButtonElement | null>(null);
  const emptyCtaRef = useRef<HTMLButtonElement | null>(null);
  /**
   * Tool identity текущего prompt-хода. Global `status === "running"` по всей
   * истории недопустим: unconfirmed tool предыдущего turn принадлежит другому
   * generation и не должен завершаться terminal событием нового хода.
   */
  const turnToolsRef = useRef<{
    readonly generation: number;
    readonly ids: Set<string>;
  } | null>(null);
  const refreshControllersRef = useRef(new Set<AbortController>());
  const currentRef = useMemo(() => contextRefFromSearch(search), [search]);
  const busy =
    loading ||
    creating ||
    modelPending ||
    promptPending ||
    switching ||
    renamePending ||
    cancelling;
  const chatScroll = useChatScroll({ sessionID: session?.id ?? null, messages });

  /**
   * Останавливает polling восстановленного хода и снимает его таймер/запрос.
   * Вызывается при unmount, смене generation, terminal и новом активном ходе.
   */
  const stopRecovery = useCallback((): void => {
    const recovery = recoveryRef.current;
    recoveryRef.current = null;
    if (recovery === null) return;
    recovery.stopped = true;
    if (recovery.timer !== null) {
      window.clearTimeout(recovery.timer);
      recovery.timer = null;
    }
    recovery.controller?.abort();
    recovery.controller = null;
  }, []);

  const beginOperation = useCallback(
    (scope: { readonly keepSwitch?: boolean; readonly keepRename?: boolean } = {}): number => {
      const generation = ++generationRef.current;
      stopRecovery();
      // Новая операция/switch/newChat начинает свою canonical-жизнь: старые
      // title/model overlay не должны влиять на последующий GET.
      titleOverridesRef.current.clear();
      modelOverridesRef.current.clear();
      initializeAbortRef.current?.abort();
      modelSeqRef.current += 1;
      modelAbortRef.current?.abort();
      createSeqRef.current += 1;
      createAbortRef.current?.abort();
      promptAbortRef.current?.abort();
      if (scope.keepSwitch !== true) {
        switchSeqRef.current += 1;
        switchAbortRef.current?.abort();
        switchAbortRef.current = null;
        setSwitching(false);
      }
      if (scope.keepRename !== true) {
        renameSeqRef.current += 1;
        renameAbortRef.current?.abort();
        renameAbortRef.current = null;
        setRenamePending(false);
      }
      for (const controller of refreshControllersRef.current) controller.abort();
      refreshControllersRef.current.clear();
      initializeAbortRef.current = null;
      modelAbortRef.current = null;
      promptAbortRef.current = null;
      createAbortRef.current = null;
      setLoading(false);
      setCreating(false);
      setModelPending(false);
      setPromptPending(false);
      return generation;
    },
    [stopRecovery],
  );

  const applySession = useCallback(
    (next: OpenCodeSessionView, generation: number, requestStartSeq?: number): boolean => {
      if (generation !== generationRef.current) return false;
      const override = titleOverridesRef.current.get(next.id);
      let canonical = next;
      if (override !== undefined) {
        // Начатый после rename запрос доверяет canonical независимо от title;
        // pre-rename delayed refresh получает подтверждённый title один раз.
        titleOverridesRef.current.delete(next.id);
        const startedBeforeRename =
          requestStartSeq !== undefined && requestStartSeq <= override.confirmedSeq;
        if (startedBeforeRename) canonical = { ...next, title: override.title };
      }
      const modelOverride = modelOverridesRef.current.get(next.id);
      if (modelOverride !== undefined) {
        // Pre-switch GET не должен откатить успешно выбранную модель; свежий GET
        // после switch, наоборот, принимает canonical model как более новую.
        modelOverridesRef.current.delete(next.id);
        const startedBeforeSwitch =
          requestStartSeq !== undefined && requestStartSeq <= modelOverride.confirmedSeq;
        if (startedBeforeSwitch) canonical = { ...canonical, model: modelOverride.model };
      }
      setSession(canonical);
      setMessages(next.messages);
      storeSessionID(next.id);
      return true;
    },
    [],
  );

  /**
   * Восстанавливает active turn после reload/remount: canonical status GET без
   * повторного prompt. Первый запрос выполняется сразу, дальше capped backoff.
   * После reload локального streamed-текста нет, поэтому canonical session
   * применяется для любого terminal outcome, включая error/cancelled.
   */
  const beginRecovery = useCallback(
    (sessionID: string, generation: number, stored: StoredActiveTurn): void => {
      stopRecovery();
      const state: RecoveryState = {
        generation,
        sessionID,
        turnID: stored.turnID,
        admittedTurnID: stored.admittedTurnID,
        startedAt: stored.startedAt,
        timer: null,
        controller: null,
        attempt: 0,
        stopped: false,
        cancelInFlight: false,
      };
      recoveryRef.current = state;
      const withinGrace = (): boolean =>
        Date.now() - state.startedAt < opencodeRecoveryTimings.missingGraceMs;
      const finish = (): void => {
        state.stopped = true;
        recoveryRef.current = null;
        if (state.timer !== null) {
          window.clearTimeout(state.timer);
          state.timer = null;
        }
        state.controller?.abort();
        state.controller = null;
        clearActiveTurnFor(state.sessionID, state.turnID);
        setPromptPending(false);
      };
      const setPhase = (patch: Partial<TurnState>): void => {
        if (generation !== generationRef.current) return;
        setTurn((current) =>
          current !== null && current.generation === generation && current.recovered
            ? { ...current, ...patch }
            : current,
        );
      };
      const settleUnconfirmed = (note: string): void => {
        if (state.stopped || generation !== generationRef.current) return;
        finish();
        setPhase({
          phase: "error",
          reason: "unconfirmed",
          errorText: "Не удалось подтвердить результат OpenCode",
          retryable: false,
          checking: false,
          statusNote: note,
        });
      };
      function schedule(): void {
        if (state.stopped) return;
        const delay =
          opencodeRecoveryTimings.backoffMs[
            Math.min(state.attempt, opencodeRecoveryTimings.backoffMs.length - 1)
          ] ?? 5_000;
        state.attempt += 1;
        state.timer = window.setTimeout(() => {
          state.timer = null;
          poll();
        }, delay);
      }
      function poll(): void {
        if (state.stopped || generation !== generationRef.current) return;
        const controller = new AbortController();
        state.controller = controller;
        const timeout = window.setTimeout(
          () => controller.abort(),
          opencodeRecoveryTimings.requestTimeoutMs,
        );
        const requestStartSeq = ++canonicalRequestSeqRef.current;
        const turnID = state.admittedTurnID ?? state.turnID;
        void request<OpenCodeTurnStatus>(
          `/api/opencode/session/${encodeURIComponent(state.sessionID)}?turnID=${encodeURIComponent(turnID)}`,
          { signal: controller.signal },
        )
          .then((status) => {
            if (state.stopped || generation !== generationRef.current) return;
            if (status.outcome === "pending") {
              // Turn ещё выполняется: держим busy, Stop доступен, polling продолжается.
              setPhase({ phase: "running", checking: false, statusNote: null });
              schedule();
              return;
            }
            if (status.outcome === "missing") {
              if (withinGrace()) {
                schedule();
                return;
              }
              settleUnconfirmed("Ход не найден в истории OpenCode. Результат не подтверждён.");
              return;
            }
            applySession(status.session, generation, requestStartSeq);
            finish();
            setPhase({
              phase:
                status.outcome === "done"
                  ? "done"
                  : status.outcome === "cancelled"
                    ? "cancelled"
                    : "error",
              reason: null,
              errorText: status.outcome === "error" ? "OpenCode сообщил об ошибке" : null,
              retryable: false,
              checking: false,
              statusNote: null,
            });
            if (status.outcome === "done") setHistoryVersion((current) => current + 1);
          })
          .catch((reason) => {
            if (state.stopped || generation !== generationRef.current) return;
            // Навигация/bfcache оборвала status GET: это не доказательство
            // terminal outcome. Продолжаем polling; pageshow пересоздаст его.
            if (pageUnloadingRef.current) {
              schedule();
              return;
            }
            // Временный сетевой сбой не доказывает terminal outcome: повторяем в
            // пределах admission grace, затем показываем unconfirmed.
            if (withinGrace()) {
              schedule();
              return;
            }
            settleUnconfirmed(
              `Не удалось проверить статус: ${publicError(reason, "OpenCode недоступен")}`,
            );
          })
          .finally(() => {
            window.clearTimeout(timeout);
            if (state.controller === controller) state.controller = null;
          });
      }
      poll();
    },
    [applySession, stopRecovery],
  );

  const restoreActiveTurn = useCallback(
    (sessionID: string, generation: number): void => {
      if (generation !== generationRef.current) return;
      const stored = readActiveTurn();
      if (stored === null) return;
      if (stored.sessionID !== sessionID) {
        // Запись относится к сессии, которую больше нельзя восстановить.
        clearActiveTurn();
        return;
      }
      setTurn({
        generation,
        sessionID,
        turnID: stored.turnID,
        admittedTurnID: stored.admittedTurnID,
        phase: "running",
        reason: null,
        errorText: null,
        retryable: false,
        // После reload prompt и вложения недоступны: retry только кнопкой
        // проверки статуса, без автоматического повторного POST.
        requestText: "",
        displayText: "",
        composerText: "",
        files: [],
        optimisticAppended: false,
        checking: false,
        statusNote: null,
        recovered: true,
      });
      // Recovered turn занимает существующий busy-контракт: send/newChat/switch
      // недоступны, Stop остаётся смонтированным.
      setPromptPending(true);
      beginRecovery(sessionID, generation, stored);
    },
    [beginRecovery],
  );

  const requestCreatedSession = useCallback(
    async (model: OpenCodeModelRefView | undefined, signal: AbortSignal) =>
      request<OpenCodeSessionView>("/api/opencode/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agent: OPENCODE_AGENT_ID,
          ...(model === undefined ? {} : { model }),
        }),
        signal,
      }),
    [],
  );

  const createSession = useCallback(
    async (model: OpenCodeModelRefView | undefined, generation: number, signal: AbortSignal) => {
      const created = await requestCreatedSession(model, signal);
      if (applySession(created, generation)) setHistoryVersion((current) => current + 1);
    },
    [applySession, requestCreatedSession],
  );

  const initialize = useCallback(async () => {
    const generation = beginOperation();
    const controller = new AbortController();
    initializeAbortRef.current = controller;
    setLoading(true);
    setPanelError(null);
    try {
      const nextCatalog = await request<OpenCodeCatalog>("/api/opencode/catalog", {
        signal: controller.signal,
      });
      if (generation !== generationRef.current) return;
      setCatalog(nextCatalog);
      const stored = readStoredSessionID();
      if (stored !== null) {
        const requestStartSeq = ++canonicalRequestSeqRef.current;
        try {
          const restored = await request<OpenCodeSessionView>(
            `/api/opencode/session/${encodeURIComponent(stored)}`,
            { signal: controller.signal },
          );
          if (applySession(restored, generation, requestStartSeq)) {
            restoreActiveTurn(restored.id, generation);
          }
          return;
        } catch (reason) {
          if (generation !== generationRef.current) return;
          if (!(reason instanceof ApiError && reason.status === 404)) throw reason;
          // Удалённая/чужая сессия: только сохранённый ID и пустое состояние,
          // без автоматического создания новой сессии.
          clearStoredSessionID();
          clearActiveTurn();
          setSession(null);
          setMessages([]);
          setTurn(null);
          return;
        }
      }
      // Без сохранённой сессии восстановить active turn невозможно.
      clearActiveTurn();
      await createSession(nextCatalog.defaultModel ?? undefined, generation, controller.signal);
    } catch (reason) {
      if (
        generation === generationRef.current &&
        !(reason instanceof Error && reason.name === "AbortError")
      ) {
        setPanelError(publicError(reason, "OpenCode Service недоступен"));
      }
    } finally {
      if (initializeAbortRef.current === controller) initializeAbortRef.current = null;
      if (generation === generationRef.current) setLoading(false);
    }
  }, [applySession, beginOperation, createSession, restoreActiveTurn]);

  useEffect(() => {
    const refreshControllers = refreshControllersRef.current;
    const frame = window.requestAnimationFrame(() => {
      void initialize();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      generationRef.current += 1;
      switchSeqRef.current += 1;
      renameSeqRef.current += 1;
      modelSeqRef.current += 1;
      createSeqRef.current += 1;
      initializeAbortRef.current?.abort();
      modelAbortRef.current?.abort();
      promptAbortRef.current?.abort();
      switchAbortRef.current?.abort();
      renameAbortRef.current?.abort();
      createAbortRef.current?.abort();
      for (const controller of refreshControllers) controller.abort();
      refreshControllers.clear();
      stopRecovery();
    };
  }, [initialize, stopRecovery]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    turnRef.current = turn;
  }, [turn]);

  useEffect(() => {
    const clearUnloadTimer = (): void => {
      if (pageUnloadTimerRef.current === null) return;
      window.clearTimeout(pageUnloadTimerRef.current);
      pageUnloadTimerRef.current = null;
    };
    /**
     * Маркер навигации. `beforeunload` — самый ранний сигнал: Chromium
     * abort-ит in-flight prompt fetch уже после него, поэтому именно этот
     * обработчик успевает защитить active record. `pagehide` подтверждает
     * фактическую выгрузку/bfcache и остаётся вторым маркером. Оба используют
     * один bounded reset, поэтому отменённая навигация возвращает обычную
     * обработку ошибок и не оставляет бессрочной защёлки.
     */
    const markUnloading = (): void => {
      pageUnloadingRef.current = true;
      clearUnloadTimer();
      pageUnloadTimerRef.current = window.setTimeout(() => {
        pageUnloadTimerRef.current = null;
        // Навигация отменена: возвращаем обычную обработку abort/ошибок.
        pageUnloadingRef.current = false;
      }, opencodeRecoveryTimings.pageUnloadResetMs);
    };
    /**
     * bfcache/cancelled navigation: страница снова активна. Пересоздаём
     * recovered turn по active record, не отправляя prompt заново. Generation
     * инвалидирует старый stream/polling, чтобы не было двух писателей.
     */
    const restoreAfterNavigation = (): void => {
      clearUnloadTimer();
      pageUnloadingRef.current = false;
      if (!mountedRef.current) return;
      const currentSession = sessionRef.current;
      if (currentSession === null) return;
      if (recoveryRef.current !== null) return;
      const currentTurn = turnRef.current;
      if (
        currentTurn !== null &&
        terminalPhase(currentTurn.phase) &&
        currentTurn.generation === generationRef.current
      ) {
        return;
      }
      const stored = readActiveTurn();
      if (stored === null || stored.sessionID !== currentSession.id) return;
      // Старый live stream и его Stop больше не актуальны; recovery станет
      // единственным источником terminal outcome.
      cancelSeqRef.current += 1;
      setCancelling(false);
      const generation = beginOperation();
      restoreActiveTurn(currentSession.id, generation);
    };
    window.addEventListener("beforeunload", markUnloading);
    window.addEventListener("pagehide", markUnloading);
    window.addEventListener("pageshow", restoreAfterNavigation);
    return () => {
      window.removeEventListener("beforeunload", markUnloading);
      window.removeEventListener("pagehide", markUnloading);
      window.removeEventListener("pageshow", restoreAfterNavigation);
      clearUnloadTimer();
    };
  }, [beginOperation, restoreActiveTurn]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setAttachedRef(null));
    return () => window.cancelAnimationFrame(frame);
  }, [currentRef]);

  useEffect(() => {
    localImagesRef.current = localImages;
  }, [localImages]);

  /**
   * Canonical refresh заменяет optimistic messages, но запись остаётся, пока
   * user-message ordinal и attachment index всё ещё указывают на тот же
   * name/mime. Всё остальное освобождается, чтобы не показать чужое превью.
   */
  useEffect(() => {
    const sessionID = session?.id ?? null;
    const current = localImagesRef.current;
    const stale = current.filter((local) => !localImageVisible(local, sessionID, messages));
    if (stale.length === 0) return;
    const staleUrls = new Set(stale.map((local) => local.url));
    const kept = current.filter((local) => !staleUrls.has(local.url));
    localImagesRef.current = kept;
    setLocalImages(kept);
    for (const local of stale) revokeObjectUrl(local.url);
  }, [messages, session?.id]);

  useEffect(
    () => () => {
      for (const local of localImagesRef.current) revokeObjectUrl(local.url);
      localImagesRef.current = [];
    },
    [],
  );

  const refreshSession = useCallback(
    (sessionID: string, generation: number): void => {
      const controller = new AbortController();
      refreshControllersRef.current.add(controller);
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      const requestStartSeq = ++canonicalRequestSeqRef.current;
      void request<OpenCodeSessionView>(`/api/opencode/session/${encodeURIComponent(sessionID)}`, {
        signal: controller.signal,
      })
        .then((restored) => {
          applySession(restored, generation, requestStartSeq);
        })
        .catch(() => {
          // Streaming result уже показан; временный сбой canonical refresh не скрываем как новый сбой prompt.
        })
        .finally(() => {
          window.clearTimeout(timeout);
          refreshControllersRef.current.delete(controller);
        });
    },
    [applySession],
  );

  /**
   * Model switch — отдельный request token. Generation текущей сессии не
   * меняется ни при успехе, ни при ошибке: unconfirmed turn, «Проверить статус»
   * и начатый canonical refresh сохраняются. Ответ применяется только к той же
   * generation/sessionID и пока token последний; новая операция/switch/newChat
   * инвалидирует pending switch.
   */
  const switchModel = async (model: OpenCodeModelRefView) => {
    if (session === null || busy) return;
    const sessionID = session.id;
    const requestGeneration = generationRef.current;
    const token = modelSeqRef.current + 1;
    modelSeqRef.current = token;
    modelAbortRef.current?.abort();
    const controller = new AbortController();
    modelAbortRef.current = controller;
    setModelPending(true);
    setPanelError(null);
    try {
      await request(`/api/opencode/session/${encodeURIComponent(sessionID)}/model`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model }),
        signal: controller.signal,
      });
      if (
        token !== modelSeqRef.current ||
        modelAbortRef.current !== controller ||
        generationRef.current !== requestGeneration
      ) {
        return;
      }
      // Overlay ставится до возможного delayed refresh: canonical messages
      // применяются, но уже подтверждённая model не откатывается. Свежий GET,
      // начатый после switch, гасит overlay и доверяет canonical.
      modelOverridesRef.current.set(sessionID, {
        model,
        confirmedSeq: canonicalRequestSeqRef.current,
      });
      setSession((current) =>
        current === null || current.id !== sessionID ? current : { ...current, model },
      );
    } catch (reason) {
      if (
        token !== modelSeqRef.current ||
        generationRef.current !== requestGeneration ||
        modelAbortRef.current !== controller
      ) {
        return;
      }
      if (reason instanceof Error && reason.name === "AbortError") return;
      setPanelError(publicError(reason, "Не удалось сменить модель"));
    } finally {
      if (modelAbortRef.current === controller) modelAbortRef.current = null;
      if (modelSeqRef.current === token) setModelPending(false);
    }
  };

  const loadSessions = useCallback(
    async (signal: AbortSignal): Promise<readonly OpenCodeSessionSummary[]> => {
      const list = await request<readonly OpenCodeSessionSummary[]>("/api/opencode/session", {
        signal,
      });
      return Array.isArray(list) ? list : [];
    },
    [],
  );

  /**
   * Переключение — отдельный request token. Generation текущей сессии не
   * меняется, пока target не загружен: failed switch (404/503) сохраняет
   * visibleTurn, unconfirmed и canonical refresh. Глобальная generation
   * начинается только после успешного GET и проверки, что switch всё ещё
   * последний.
   */
  const switchSession = async (targetID: string): Promise<SessionSwitchResult> => {
    if (busy || session?.id === targetID) return { ok: false, reason: "cancelled" };
    const requestGeneration = generationRef.current;
    const token = switchSeqRef.current + 1;
    switchSeqRef.current = token;
    const controller = new AbortController();
    switchAbortRef.current = controller;
    setSwitching(true);
    setPanelError(null);
    setRenameOpen(false);
    setRenameError(null);
    const requestStartSeq = ++canonicalRequestSeqRef.current;
    try {
      const next = await request<OpenCodeSessionView>(
        `/api/opencode/session/${encodeURIComponent(targetID)}`,
        { signal: controller.signal },
      );
      if (
        token !== switchSeqRef.current ||
        switchAbortRef.current !== controller ||
        generationRef.current !== requestGeneration
      ) {
        return { ok: false, reason: "cancelled" };
      }
      const generation = beginOperation({ keepSwitch: true });
      if (!applySession(next, generation, requestStartSeq)) {
        return { ok: false, reason: "cancelled" };
      }
      setTurn(null);
      setAttachedRef(null);
      setSelectionError(null);
      clearFiles();
      // Локальные preview принадлежат прежней сессии; их URL освобождаются.
      const transient = localImagesRef.current;
      localImagesRef.current = [];
      setLocalImages([]);
      for (const local of transient) revokeObjectUrl(local.url);
      return { ok: true };
    } catch (reason) {
      if (token !== switchSeqRef.current || generationRef.current !== requestGeneration) {
        return { ok: false, reason: "cancelled" };
      }
      if (reason instanceof Error && reason.name === "AbortError") {
        return { ok: false, reason: "cancelled" };
      }
      if (reason instanceof ApiError && reason.status === 404) {
        if (readStoredSessionID() === targetID) clearStoredSessionID();
        return { ok: false, reason: "not-found" };
      }
      return { ok: false, reason: "unavailable" };
    } finally {
      if (switchAbortRef.current === controller) switchAbortRef.current = null;
      if (switchSeqRef.current === token) setSwitching(false);
    }
  };

  const openRename = (): void => {
    if (session === null || busy) return;
    setRenameValue(session.title ?? "");
    setRenameError(null);
    setRenameOpen(true);
  };

  const closeRename = (): void => {
    setRenameOpen(false);
    setRenameError(null);
    renameButtonRef.current?.focus();
  };

  /**
   * Rename не меняет generation и не отменяет canonical refresh. Успех и 503
   * применяются только к захваченной generation/sessionID. Только 404
   * переводит панель в empty state через beginOperation, чтобы старый refresh
   * не воскресил удалённую сессию.
   */
  const submitRename = async (): Promise<void> => {
    if (session === null || renamePending) return;
    const title = normalizedSessionTitle(renameValue);
    if (title === null) {
      setRenameError("Название сессии должно содержать от 1 до 100 символов");
      return;
    }
    const sessionID = session.id;
    const requestGeneration = generationRef.current;
    const token = renameSeqRef.current + 1;
    renameSeqRef.current = token;
    const controller = new AbortController();
    renameAbortRef.current = controller;
    setRenamePending(true);
    setRenameError(null);
    let renamed = false;
    try {
      const result = await request<OpenCodeSessionRename>(
        `/api/opencode/session/${encodeURIComponent(sessionID)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title }),
          signal: controller.signal,
        },
      );
      if (token !== renameSeqRef.current || generationRef.current !== requestGeneration) {
        return;
      }
      // Overlay ставится до возможного delayed refresh: canonical messages
      // применяются, но старый title не возвращается. Маркер фиксирует, какие
      // GET уже летели на момент подтверждения.
      titleOverridesRef.current.set(sessionID, {
        title: result.title,
        confirmedSeq: canonicalRequestSeqRef.current,
      });
      setSession((current) =>
        current === null || current.id !== sessionID
          ? current
          : { ...current, title: result.title },
      );
      setRenameValue(result.title);
      setRenameOpen(false);
      setHistoryVersion((current) => current + 1);
      renamed = true;
    } catch (reason) {
      if (token !== renameSeqRef.current || generationRef.current !== requestGeneration) {
        return;
      }
      if (reason instanceof Error && reason.name === "AbortError") return;
      if (reason instanceof ApiError && reason.status === 404) {
        // Текущая сессия исчезла: только сохранённый ID и пустое состояние.
        beginOperation();
        titleOverridesRef.current.delete(sessionID);
        clearStoredSessionID();
        setSession(null);
        setMessages([]);
        setTurn(null);
        setRenameOpen(false);
        setRenameError(null);
        setPanelError(null);
        setHistoryVersion((current) => current + 1);
        window.requestAnimationFrame(() => emptyCtaRef.current?.focus());
        return;
      }
      setRenameError(publicError(reason, "Не удалось переименовать сессию"));
    } finally {
      if (renameAbortRef.current === controller) renameAbortRef.current = null;
      if (renameSeqRef.current === token) {
        setRenamePending(false);
        // Фокус ставим после снятия disabled, иначе браузер его игнорирует.
        if (renamed) {
          window.requestAnimationFrame(() => renameButtonRef.current?.focus());
        }
      }
    }
  };

  const selectedModel = session?.model ?? catalog?.defaultModel ?? null;
  const models = useMemo(
    () => catalog?.models.filter((model) => model.providerID === selectedModel?.providerID) ?? [],
    [catalog, selectedModel?.providerID],
  );
  const variants = useMemo(
    () => models.find((model) => model.id === selectedModel?.id)?.variants ?? [],
    [models, selectedModel?.id],
  );
  const selectedModelName = models.find((model) => model.id === selectedModel?.id)?.name;
  const selectedModelLabel = selectedModelName ?? selectedModel?.id ?? "Не выбрана";

  const userOrdinals = useMemo(() => {
    let ordinal = -1;
    return messages.map((message) => {
      if (message.role === "user") ordinal += 1;
      return ordinal;
    });
  }, [messages]);

  const attachmentMetadata = (file: File): { name: string; mime: string; size: number } => ({
    name: sanitizeAttachmentName(file.name),
    mime: file.type,
    size: file.size,
  });

  const addFiles = (incoming: readonly File[]): void => {
    if (incoming.length === 0 || busy) return;
    const next = [...pendingFiles, ...incoming];
    const error = selectionValidationError(next.map(attachmentMetadata));
    if (error !== null) {
      setSelectionError(error);
      return;
    }
    setSelectionError(null);
    setPendingFiles(next);
  };

  const removeFile = (index: number): void => {
    if (busy) return;
    setPendingFiles((current) => current.filter((_file, currentIndex) => currentIndex !== index));
    setSelectionError(null);
  };

  const clearFiles = (): void => {
    setPendingFiles([]);
    if (fileInputRef.current !== null) fileInputRef.current.value = "";
  };

  const runPrompt = async (attempt: PromptAttempt): Promise<void> => {
    if (session === null || busy) return;
    const sessionID = session.id;
    const files = attempt.files;
    const turnID = attempt.turnID;
    // Ordinal нужен только для сопоставления локальных image preview с
    // canonical attachment; identity turn — turnID.
    const userOrdinal = messages.reduce(
      (count, message) => count + (message.role === "user" ? 1 : 0),
      0,
    );
    const generation = beginOperation();
    const controller = new AbortController();
    promptAbortRef.current = controller;
    const runtime: PromptRuntime = {
      generation,
      sessionID,
      turnID,
      controller,
      sent: false,
      stopIntent: null,
      cancelInFlight: false,
      settled: false,
    };
    promptRuntimeRef.current = runtime;
    // Scope этого хода: только tools, пришедшие после его начала.
    const turnTools = new Set<string>();
    turnToolsRef.current = { generation, ids: turnTools };
    setPromptPending(true);
    setPanelError(null);
    setSelectionError(null);
    setTurn({
      generation,
      sessionID,
      turnID,
      admittedTurnID: null,
      phase: "connecting",
      reason: null,
      errorText: null,
      retryable: false,
      requestText: attempt.text,
      displayText: attempt.displayText,
      composerText: attempt.composerText,
      files,
      optimisticAppended: attempt.optimisticAppended,
      checking: false,
      statusNote: null,
      recovered: false,
    });
    // Persist стабильного turn до POST: reload даже на этапе подготовки вложений
    // восстановит missing/unconfirmed без повторной отправки prompt.
    writeActiveTurn({
      sessionID,
      turnID,
      admittedTurnID: null,
      startedAt: Date.now(),
    });

    const currentGeneration = () => generation === generationRef.current;
    const stale = () => generation !== generationRef.current || controller.signal.aborted;
    const updateTurn = (update: (current: TurnState) => TurnState): void => {
      setTurn((current) =>
        current === null || current.generation !== generation ? current : update(current),
      );
    };
    const advanceTo = (phase: "running" | "finalizing"): void => {
      updateTurn((current) => {
        if (terminalPhase(current.phase)) return current;
        if (phase === "running" && current.phase !== "connecting") return current;
        return { ...current, phase };
      });
    };
    const settle = (
      phase: "done" | "cancelled" | "error",
      patch: Partial<TurnState> = {},
    ): void => {
      runtime.settled = true;
      updateTurn((current) =>
        terminalPhase(current.phase) ? current : { ...current, phase, ...patch },
      );
      // Любой terminal, включая live unconfirmed, снимает reload-recovery запись.
      clearActiveTurnFor(sessionID, turnID);
    };

    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const finishTools = (kind: "done" | "cancelled" | "error", endedAt = Date.now()): void => {
      if (turnTools.size === 0) return;
      setMessages((current) =>
        currentGeneration() ? finishToolMessages(current, turnTools, kind, endedAt) : current,
      );
    };
    /**
     * Correlation для stream tools без `event.id`. SDK path с ID не меняется.
     * Без ID события одного вызова неразличимы, поэтому последовательность до
     * terminal относится к одному anonymous вызову; terminal закрывает его, а
     * следующий no-ID event получает новый монотонный ID. Date.now() не
     * используется: он давал collision для событий в одну миллисекунду.
     */
    let anonymousToolSeq = 0;
    let pendingAnonymousToolID: string | null = null;
    const nextAnonymousToolID = (): string => {
      anonymousToolSeq += 1;
      return `tool:anonymous:${turnID}:${generation}:${anonymousToolSeq}`;
    };
    const resolveToolID = (event: OpenCodeStreamEvent): string => {
      if (event.id !== undefined) return event.id;
      const terminal =
        event.status === "completed" || event.status === "error" || event.status === "cancelled";
      const id = pendingAnonymousToolID ?? nextAnonymousToolID();
      pendingAnonymousToolID = terminal ? null : id;
      return id;
    };
    const appendTool = (event: OpenCodeStreamEvent) => {
      if (!currentGeneration()) return;
      const toolID = resolveToolID(event);
      // Набор получает ровно тот ID, под которым tool попадёт в messages.
      turnTools.add(toolID);
      setMessages((current) => {
        if (!currentGeneration()) return current;
        const index = current.findIndex((message) => message.id === toolID);
        const existing = index >= 0 ? current[index] : undefined;
        const previous =
          existing !== undefined && existing.role === "tool"
            ? (existing as OpenCodeToolMessage)
            : undefined;
        const next = mergeToolMessage(previous, event, toolID);
        if (index < 0) return [...current, next];
        return [...current.slice(0, index), next, ...current.slice(index + 1)];
      });
    };

    let terminal: "done" | "cancelled" | "error" | null = null;
    let terminalUnconfirmed = false;
    let sawFinalizing = false;
    let requestSent = false;
    try {
      let payloads: readonly OpenCodeAttachmentPayload[] = [];
      if (files.length > 0) {
        payloads = await Promise.all(
          files.map((file) => attachmentPayload(file, controller.signal)),
        );
      }
      // Подготовка вложений отменяема: после каждого await и перед fetch сверяем поколение.
      if (stale()) return;

      if (!attempt.optimisticAppended) {
        const nextLocalImages: LocalImageAttachment[] = [];
        payloads.forEach((payload, index) => {
          if (attachmentKind(payload.name, payload.mime) !== "image") return;
          const file = files[index];
          if (file === undefined) return;
          const url = createObjectUrl(file);
          if (url === null) return;
          nextLocalImages.push({
            sessionID,
            userOrdinal,
            attachmentIndex: index,
            name: payload.name,
            mime: payload.mime,
            size: file.size,
            file,
            url,
          });
        });

        const userMessage: OpenCodeChatMessage = {
          id: `user:optimistic:${Date.now()}`,
          role: "user",
          text: attempt.displayText,
          ...(payloads.length === 0
            ? {}
            : {
                attachments: payloads.map((payload, index) => ({
                  name: payload.name,
                  mime: payload.mime,
                  size: files[index]?.size ?? 0,
                })),
              }),
        };
        if (attempt.clearComposer) composer.clearDraft(sessionID);
        if (nextLocalImages.length > 0) {
          setLocalImages((current) => [...current, ...nextLocalImages]);
        }
        setMessages((current) => (currentGeneration() ? [...current, userMessage] : current));
        updateTurn((current) => ({ ...current, optimisticAppended: true }));
      }

      if (stale()) return;
      requestSent = true;
      runtime.sent = true;
      const titleText = promptTitleText(attempt.displayText);
      const response = await fetch(
        `/api/opencode/session/${encodeURIComponent(sessionID)}/prompt`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/x-ndjson",
            "x-kanbaner-client": "ui",
          },
          body: JSON.stringify({
            text: attempt.text,
            ...(titleText === undefined ? {} : { titleText }),
            turnID,
            ...(payloads.length === 0 ? {} : { files: payloads }),
          }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        // HTTP-ответ до NDJSON — явное server-confirmed non-admission.
        try {
          await envelope<never>(response);
        } catch (reason) {
          if (reason instanceof ApiError) throw reason;
          throw new ApiError("Запрос OpenCode отклонён", response.status, "INTERNAL_ERROR");
        }
      }
      // Title подтверждён до prompt сервером: применяем сразу, не дожидаясь
      // terminal, чтобы шапка не показывала default во время streaming.
      const announcedTitle = sessionTitleHeader(response);
      if (announcedTitle !== null && currentGeneration()) {
        titleOverridesRef.current.set(sessionID, {
          title: announcedTitle,
          // Первый post-header canonical GET мог стартовать до server-side
          // update и вернуть старый default. Даём подтверждённому title grace
          // на этот один refresh; следующий свежий GET доверяет canonical.
          confirmedSeq: canonicalRequestSeqRef.current + 1,
        });
        setSession((current) =>
          current === null || current.id !== sessionID
            ? current
            : { ...current, title: announcedTitle },
        );
        setHistoryVersion((current) => current + 1);
      }
      if (response.body === null) throw new Error("EMPTY_OPENCODE_STREAM");

      const streamReader = response.body.getReader();
      reader = streamReader;
      const decoder = new TextDecoder();
      let buffer = "";
      const processLine = (line: string): void => {
        if (line.trim().length === 0 || !currentGeneration()) return;
        const event = JSON.parse(line) as OpenCodeStreamEvent;
        if (event.kind === "connected") {
          advanceTo("running");
        } else if (event.kind === "delta") {
          advanceTo("running");
          const streamID = `streaming:${event.id ?? "default"}`;
          setMessages((current) => {
            if (!currentGeneration()) return current;
            const index = current.findIndex((message) => message.id === streamID);
            if (index >= 0) {
              const previous = current[index];
              if (previous === undefined) return current;
              return [
                ...current.slice(0, index),
                { ...previous, text: `${previous.text}${event.text ?? ""}` },
                ...current.slice(index + 1),
              ];
            }
            return [...current, { id: streamID, role: "assistant", text: event.text ?? "" }];
          });
        } else if (event.kind === "text") {
          advanceTo("running");
          const streamID = `streaming:${event.id ?? "default"}`;
          const finalID = `assistant:${event.id ?? `optimistic:${Date.now()}`}`;
          setMessages((current) => {
            if (!currentGeneration()) return current;
            const index = current.findIndex(
              (message) => message.id === streamID || message.id === finalID,
            );
            const next: OpenCodeChatMessage = {
              id: finalID,
              role: "assistant",
              text: event.text ?? "",
            };
            if (index < 0) return [...current, next];
            return [...current.slice(0, index), next, ...current.slice(index + 1)];
          });
        } else if (event.kind === "tool") {
          advanceTo("running");
          appendTool(event);
        } else if (event.kind === "admitted") {
          // Фактическая identity от Service: дальнейшая ручная проверка идёт
          // по ней, а не по client turnID. Persist обновляется, чтобы reload
          // восстановил admitted alias.
          updateTurn((current) => ({
            ...current,
            admittedTurnID: event.id ?? current.admittedTurnID,
          }));
          if (event.id !== undefined) {
            updateActiveTurnAdmitted(sessionID, turnID, event.id);
          }
        } else if (event.kind === "finalizing") {
          sawFinalizing = true;
          advanceTo("finalizing");
        } else if (event.kind === "error") {
          terminal = "error";
          terminalUnconfirmed = event.reason === "unconfirmed";
          // Явный nonAdmission означает, что prompt вообще не принят: рушить
          // running tools текущего хода нечего, а предыдущий turn не трогаем.
          if (!terminalUnconfirmed && event.nonAdmission !== true) finishTools("error");
          settle("error", {
            reason: terminalUnconfirmed ? "unconfirmed" : null,
            errorText: event.text ?? "Запрос OpenCode завершился с ошибкой",
            // Retry только для явного server-confirmed non-admission.
            retryable:
              !terminalUnconfirmed && event.nonAdmission === true && event.retryable === true,
            statusNote: null,
          });
        } else if (event.kind === "done" || event.kind === "cancelled") {
          terminal = event.kind;
          terminalUnconfirmed = false;
          finishTools(event.kind);
          settle(event.kind, {
            reason: null,
            errorText: null,
            retryable: false,
            statusNote: null,
          });
        }
      };

      for (;;) {
        const { done, value } = await streamReader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) processLine(line);
      }
      buffer += decoder.decode();
      if (buffer.length > 0) processLine(buffer);
      if (terminal === null) {
        if (!sawFinalizing) throw new Error("INCOMPLETE_OPENCODE_STREAM");
        // Поток оборвался после «Завершаем»: результат не подтверждён, streamed
        // текст сохраняется, автоматический canonical refresh запрещён.
        settle("error", {
          reason: "unconfirmed",
          errorText: "Не удалось подтвердить результат OpenCode",
          retryable: false,
          statusNote: null,
        });
        return;
      }
      if (currentGeneration()) {
        // Список сессий устарел после любого terminal этого prompt.
        setHistoryVersion((current) => current + 1);
        if (terminal === "done") {
          setAttachedRef(null);
          clearFiles();
          // Canonical replacement допустим только для подтверждённого done.
          refreshSession(sessionID, generation);
        }
      }
    } catch (reason) {
      // Abort без Stop (reload/unmount) не является terminal outcome: active
      // record должен пережить навигацию и восстановиться после reload.
      const wasAborted = controller.signal.aborted;
      // StopIntent читается из runtime этого хода: late cancel старого turn не
      // влияет на новый prompt.
      const stopIntent = wasAborted && !runtime.settled ? runtime.stopIntent : null;
      if (reader !== null) await reader.cancel().catch(() => undefined);
      if (!wasAborted) controller.abort();
      if (wasAborted && stopIntent === null) return;
      const applyFailure = (): void => {
        if (!currentGeneration() || runtime.settled) return;
        if (stopIntent === "accepted" || stopIntent === "local") {
          finishTools("cancelled");
          settle("cancelled", {
            reason: null,
            errorText: null,
            retryable: false,
            statusNote: null,
          });
        } else if (stopIntent === "failed") {
          // Сервер не подтвердил cancel: показывать «Остановлено» нельзя.
          // Локальный reader уже закрыт, результат остаётся unconfirmed с
          // ручной проверкой статуса и без auto-retry.
          finishTools("cancelled");
          settle("error", {
            reason: "unconfirmed",
            errorText: "Не удалось остановить OpenCode. Результат не подтверждён.",
            retryable: false,
            statusNote: null,
          });
        } else if (reason instanceof ApiError) {
          // HTTP-ответ до NDJSON — единственное явное server-confirmed
          // non-admission. Повтор разрешён только для 408/429/5xx.
          settle("error", {
            reason: null,
            errorText: reason.message,
            retryable: retryableResponseStatus(reason.status),
            statusNote: null,
          });
        } else if (!requestSent) {
          // Запрос даже не отправлен: безопасно повторить.
          settle("error", {
            reason: null,
            errorText: publicError(reason, "Запрос OpenCode завершился с ошибкой"),
            retryable: true,
            statusNote: null,
          });
        } else {
          // fetch() rejected, пустой body или сбой после отправки: браузер не
          // доказывает non-admission, сервер мог принять prompt. Retry запрещён.
          settle("error", {
            reason: "unconfirmed",
            errorText: "Не удалось подтвердить результат OpenCode",
            retryable: false,
            statusNote: null,
          });
        }
      };
      // Маркер навигации надёжнее signal.aborted: Chromium при reload
      // отклоняет fetch как TypeError «Failed to fetch» без AbortError и без
      // abort нашего controller. beforeunload успевает выставить маркер до
      // этого отказа; pagehide — второй сигнал.
      if (pageUnloadingRef.current) {
        // Выгрузка может быть отменена: после bounded reset возвращаем
        // обычную обработку отказа, если документ остался жив. На реальном
        // reload таймер не успевает сработать, и active record переживает abort.
        window.setTimeout(() => {
          if (pageUnloadingRef.current || !mountedRef.current) return;
          applyFailure();
        }, opencodeRecoveryTimings.pageUnloadResetMs);
        return;
      }
      applyFailure();
    } finally {
      if (reader !== null) {
        try {
          reader.releaseLock();
        } catch {
          // Lock уже освобождён отменой или закрытием потока.
        }
      }
      if (promptAbortRef.current === controller) promptAbortRef.current = null;
      if (promptRuntimeRef.current === runtime) promptRuntimeRef.current = null;
      if (currentGeneration()) setPromptPending(false);
    }
  };

  const send = async (): Promise<void> => {
    const text = composer.text.trim();
    if (text.length === 0 || session === null || busy) return;
    // Новый prompt явно включает follow: optimistic user message и ответ должны
    // быть видны, даже если пользователь читал историю выше.
    chatScroll.followNow();
    const context = attachedRef === currentRef ? attachedRef : null;
    await runPrompt({
      text: context === null ? text : `Контекст: ${context}\n\n${text}`,
      displayText: text,
      composerText: composer.text,
      files: pendingFiles,
      turnID: createTurnID(),
      optimisticAppended: false,
      clearComposer: true,
    });
  };

  const retryTurn = (): void => {
    if (turn === null || busy || turn.generation !== generationRef.current || !turn.retryable) {
      return;
    }
    chatScroll.followNow();
    // Если пользователь уже изменил composer, новый текст не очищается.
    // Сравнивается точное значение: добавленный leading/trailing whitespace —
    // тоже изменение и не должен потеряться при retry.
    const composerUnchanged = composer.text === turn.composerText;
    void runPrompt({
      text: turn.requestText,
      displayText: turn.displayText,
      composerText: turn.composerText,
      files: turn.files,
      // Повтор — это тот же turn: сохраняем identity, чтобы canonical lookup
      // нашёл именно его.
      turnID: turn.turnID,
      optimisticAppended: turn.optimisticAppended,
      clearComposer: composerUnchanged,
    });
  };

  const checkTurnStatus = async (): Promise<void> => {
    if (turn === null || busy || turn.checking || turn.generation !== generationRef.current) return;
    const generation = turn.generation;
    const sessionID = turn.sessionID;
    const turnID = turn.admittedTurnID ?? turn.turnID;
    const controller = new AbortController();
    refreshControllersRef.current.add(controller);
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    const requestStartSeq = ++canonicalRequestSeqRef.current;
    setTurn((current) =>
      current !== null && current.generation === generation
        ? { ...current, checking: true, statusNote: null }
        : current,
    );
    try {
      const status = await request<OpenCodeTurnStatus>(
        `/api/opencode/session/${encodeURIComponent(sessionID)}?turnID=${encodeURIComponent(turnID)}`,
        { signal: controller.signal },
      );
      if (generation !== generationRef.current) return;
      if (status.outcome === "pending" || status.outcome === "missing") {
        // Canonical outcome ещё не терминален: streamed-сообщения не трогаем.
        setTurn((current) =>
          current !== null && current.generation === generation
            ? {
                ...current,
                checking: false,
                statusNote:
                  status.outcome === "missing"
                    ? "Ход не найден в истории OpenCode. Результат не подтверждён."
                    : "Результат пока не подтверждён. Проверьте ещё раз позже.",
              }
            : current,
        );
        return;
      }
      if (status.outcome === "done") {
        // Полный terminal ответ: только здесь допустима canonical замена.
        applySession(status.session, generation, requestStartSeq);
      } else {
        // Canonical cancelled/error подтверждён сервером: завершаем только
        // running tools этого же хода, чтобы таймер не рос после terminal, но
        // unconfirmed tool другого turn остался нетронутым.
        const scoped = turnToolsRef.current;
        const toolIDs = scoped !== null && scoped.generation === generation ? scoped.ids : null;
        if (toolIDs !== null && toolIDs.size > 0) {
          setMessages((current) =>
            generation === generationRef.current
              ? finishToolMessages(
                  current,
                  toolIDs,
                  status.outcome === "cancelled" ? "cancelled" : "error",
                  Date.now(),
                )
              : current,
          );
        }
      }
      setTurn((current) =>
        current !== null && current.generation === generation
          ? {
              ...current,
              checking: false,
              phase:
                status.outcome === "done"
                  ? "done"
                  : status.outcome === "cancelled"
                    ? "cancelled"
                    : "error",
              reason: null,
              errorText: status.outcome === "error" ? "OpenCode сообщил об ошибке" : null,
              retryable: false,
              statusNote: null,
            }
          : current,
      );
      // Ручное подтверждение terminal outcome меняет updatedAt/порядок сессии.
      // Инвалидация нужна и после EOF-unconfirmed, где автоматический refresh
      // отсутствует: иначе 30-секундный кэш истории остаётся ложно свежим.
      clearActiveTurnFor(turn.sessionID, turn.turnID);
      setHistoryVersion((current) => current + 1);
    } catch (reason) {
      if (generation !== generationRef.current) return;
      setTurn((current) =>
        current !== null && current.generation === generation
          ? {
              ...current,
              checking: false,
              statusNote: `Не удалось проверить статус: ${publicError(
                reason,
                "OpenCode недоступен",
              )}`,
            }
          : current,
      );
    } finally {
      window.clearTimeout(timeout);
      refreshControllersRef.current.delete(controller);
    }
  };

  /**
   * Stop сначала отменяет turn на сервере (original client turnID; сервер
   * разрешает admitted alias), и только затем закрывает локальный reader.
   * Cancel принадлежит конкретному turn: после каждого await проверяются
   * mounted, generation, точная identity и отсутствие terminal. Пока cancel
   * не завершён (включая bounded timeout), новый prompt заблокирован busy.
   */
  const stopTurn = async (): Promise<void> => {
    const current = turn;
    if (current === null || current.generation !== generationRef.current) return;
    if (terminalPhase(current.phase)) return;
    const sessionID = current.sessionID;
    const turnID = current.turnID;
    const generation = current.generation;

    const runtime = current.recovered ? null : promptRuntimeRef.current;
    const recovery = current.recovered ? recoveryRef.current : null;
    if (!current.recovered) {
      if (
        runtime === null ||
        runtime.generation !== generation ||
        runtime.turnID !== turnID ||
        runtime.cancelInFlight
      ) {
        return;
      }
      if (!runtime.sent) {
        // Prompt ещё не ушёл: серверного turn нет, отменяем только локальную работу.
        runtime.stopIntent = "local";
        runtime.controller.abort();
        return;
      }
    } else if (
      recovery === null ||
      recovery.stopped ||
      recovery.generation !== generation ||
      recovery.turnID !== turnID ||
      recovery.cancelInFlight
    ) {
      return;
    }

    const token = ++cancelSeqRef.current;
    if (runtime !== null) runtime.cancelInFlight = true;
    if (recovery !== null) recovery.cancelInFlight = true;
    setCancelling(true);

    const cancelController = new AbortController();
    const timeout = window.setTimeout(
      () => cancelController.abort(),
      opencodeRecoveryTimings.cancelTimeoutMs,
    );
    const sameRecoveredTurn = (): boolean =>
      mountedRef.current &&
      recovery !== null &&
      recoveryRef.current === recovery &&
      !recovery.stopped &&
      generation === generationRef.current;

    try {
      const result = await request<unknown>(
        `/api/opencode/session/${encodeURIComponent(sessionID)}/cancel`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ turnID }),
          signal: cancelController.signal,
        },
      );
      // Строгий контракт: accepted:true и ровно тот turnID, который отправлен.
      // accepted:false, чужой ID и malformed data означают unconfirmed cancel.
      if (!isRecord(result) || result.accepted !== true || result.turnID !== turnID) {
        throw new Error("CANCEL_NOT_CONFIRMED");
      }
      if (!mountedRef.current || generation !== generationRef.current) return;
      if (current.recovered) {
        if (!sameRecoveredTurn()) return;
        // После await могли прийти terminal/pageshow: late accepted не
        // перезаписывает уже подтверждённый исход.
        stopRecovery();
        clearActiveTurnFor(sessionID, turnID);
        setTurn((state) =>
          state !== null &&
          state.generation === generation &&
          state.turnID === turnID &&
          !terminalPhase(state.phase)
            ? {
                ...state,
                phase: "cancelled",
                reason: null,
                errorText: null,
                retryable: false,
                checking: false,
                statusNote: null,
              }
            : state,
        );
        setPromptPending(false);
        setHistoryVersion((version) => version + 1);
        return;
      }
      if (
        runtime === null ||
        promptRuntimeRef.current !== runtime ||
        runtime.generation !== generation ||
        runtime.turnID !== turnID ||
        runtime.settled
      ) {
        return;
      }
      // Принятый server cancel: закрываем reader именно этого turn. Новый
      // prompt уже не мог стартовать, пока cancelling=true.
      runtime.stopIntent = "accepted";
      runtime.controller.abort();
    } catch (reason) {
      if (!mountedRef.current || generation !== generationRef.current) return;
      if (current.recovered) {
        if (!sameRecoveredTurn()) return;
        // Ход мог остаться running на сервере: не показываем cancelled, но и
        // не запускаем auto-retry. Active record сохраняется для reload.
        stopRecovery();
        setTurn((state) =>
          state !== null &&
          state.generation === generation &&
          state.turnID === turnID &&
          !terminalPhase(state.phase)
            ? {
                ...state,
                phase: "error",
                reason: "unconfirmed",
                errorText: `Не удалось остановить OpenCode: ${publicError(
                  reason,
                  "OpenCode недоступен",
                )}`,
                retryable: false,
                checking: false,
                statusNote: "Результат не подтверждён. Проверьте статус вручную.",
              }
            : state,
        );
        setPromptPending(false);
        return;
      }
      if (
        runtime === null ||
        promptRuntimeRef.current !== runtime ||
        runtime.generation !== generation ||
        runtime.turnID !== turnID ||
        runtime.settled
      ) {
        return;
      }
      // Reader закрывается; catch runPrompt увидит stopIntent failed и покажет
      // unconfirmed вместо cancelled.
      runtime.stopIntent = "failed";
      runtime.controller.abort();
    } finally {
      window.clearTimeout(timeout);
      if (runtime !== null) runtime.cancelInFlight = false;
      if (recovery !== null) recovery.cancelInFlight = false;
      if (mountedRef.current && cancelSeqRef.current === token) setCancelling(false);
    }
  };

  /**
   * Новая сессия — отдельный create token. Generation, turn, canonical refresh и
   * черновик текущей сессии меняются только после успешного POST, проверки, что
   * операция последняя, и только затем через beginOperation. Ошибка 404/503 не
   * скрывает unconfirmed и не отменяет refresh.
   */
  const newChat = async () => {
    if (catalog === null || busy) return;
    const requestGeneration = generationRef.current;
    const token = createSeqRef.current + 1;
    createSeqRef.current = token;
    createAbortRef.current?.abort();
    const controller = new AbortController();
    createAbortRef.current = controller;
    setCreating(true);
    setPanelError(null);
    try {
      const created = await requestCreatedSession(selectedModel ?? undefined, controller.signal);
      if (
        token !== createSeqRef.current ||
        createAbortRef.current !== controller ||
        generationRef.current !== requestGeneration
      ) {
        // Service мог уже создать пустую сессию; stale response не применяем и
        // сессию не удаляем.
        return;
      }
      const generation = beginOperation();
      setAttachedRef(null);
      clearFiles();
      setRenameOpen(false);
      setRenameError(null);
      if (applySession(created, generation)) setHistoryVersion((current) => current + 1);
    } catch (reason) {
      if (token !== createSeqRef.current || generationRef.current !== requestGeneration) return;
      if (reason instanceof Error && reason.name === "AbortError") return;
      setPanelError(publicError(reason, "Не удалось создать сессию"));
    } finally {
      if (createAbortRef.current === controller) createAbortRef.current = null;
      if (createSeqRef.current === token) setCreating(false);
    }
  };

  const visibleTurn =
    turn !== null && turn.generation === generationRef.current && turn.sessionID === session?.id
      ? turn
      : null;

  return (
    <section
      aria-label="Чат с OpenCode"
      data-testid="opencode-panel"
      className="flex min-h-0 flex-1 flex-col"
    >
      <header className="flex min-w-0 items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Bot aria-hidden="true" className="size-4 shrink-0" />
          <div className="flex min-w-0 flex-col">
            <h2 className="truncate text-sm font-semibold">OpenCode</h2>
            {session !== null ? (
              <p
                data-testid="opencode-session-title"
                className="truncate text-xs text-muted-foreground"
                title={session.title ?? "Без названия"}
              >
                {session.title ?? "Без названия"}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {session !== null ? (
            <button
              ref={renameButtonRef}
              type="button"
              aria-label="Переименовать сессию"
              title="Переименовать сессию"
              onClick={openRename}
              disabled={busy}
              className={iconButtonClass}
            >
              <Pencil aria-hidden="true" className="size-4" />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Новая сессия OpenCode"
            title="Новая сессия"
            onClick={() => void newChat()}
            disabled={busy || catalog === null}
            className={buttonClass}
          >
            <Plus aria-hidden="true" className="size-4" />
          </button>
        </div>
      </header>

      {renameOpen && session !== null ? (
        <form
          className="flex min-w-0 flex-col gap-2 border-b px-3 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submitRename();
          }}
        >
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
            Название сессии
            <input
              ref={renameInputRef}
              autoFocus
              value={renameValue}
              disabled={busy}
              onChange={(event) => {
                setRenameValue(event.target.value);
                setRenameError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closeRename();
                }
              }}
              className={`${inputClass} block w-full min-w-0`}
            />
          </label>
          {renameError !== null ? (
            <p role="alert" className="text-xs text-destructive">
              {renameError}
            </p>
          ) : null}
          <div className="flex min-w-0 flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy || renameValue.trim().length === 0}
              className={buttonClass}
            >
              Сохранить
            </button>
            <button
              type="button"
              disabled={renamePending}
              onClick={closeRename}
              className={buttonClass}
            >
              Отмена
            </button>
          </div>
        </form>
      ) : null}

      <SessionHistory
        currentID={session?.id ?? null}
        currentTitle={session?.title ?? null}
        busy={busy}
        version={historyVersion}
        loadSessions={loadSessions}
        onSelect={switchSession}
      />

      {catalog !== null ? <ToolCatalog tools={catalog.tools} /> : null}

      <details className="border-b px-3 py-2 text-xs">
        <summary className="flex min-w-0 cursor-pointer select-none items-center gap-1.5 font-medium">
          <Bot aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="shrink-0">Модель</span>
          <span
            className="min-w-0 flex-1 truncate font-normal text-muted-foreground"
            title={selectedModelLabel}
          >
            {selectedModelLabel}
          </span>
        </summary>
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
            Модель
            <select
              aria-label="Модель OpenCode"
              title={selectedModelName}
              className={`${inputClass} w-full min-w-0`}
              value={selectedModel?.id ?? ""}
              disabled={models.length === 0 || busy}
              onChange={(event) => {
                const next = models.find((model) => model.id === event.target.value);
                if (next !== undefined) void switchModel(selection(next, selectedModel));
              }}
            >
              {models.length === 0 ? <option value="">Нет моделей</option> : null}
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex min-w-0 items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
              Провайдер
              <select
                aria-label="Провайдер OpenCode"
                className={`${inputClass} w-full min-w-0`}
                value={selectedModel?.providerID ?? ""}
                disabled={catalog === null || busy}
                onChange={(event) => {
                  const next = catalog?.models.find(
                    (model) => model.providerID === event.target.value,
                  );
                  if (next !== undefined) void switchModel(selection(next, selectedModel));
                }}
              >
                {catalog === null || catalog.providers.length === 0 ? (
                  <option value="">Нет провайдеров</option>
                ) : null}
                {catalog?.providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                  </option>
                ))}
              </select>
            </label>
            {variants.length > 0 ? (
              <label
                className="flex shrink-0 flex-col gap-1 text-xs text-muted-foreground"
                style={{ width: "6.5rem" }}
              >
                Вариант
                <select
                  aria-label="Вариант модели OpenCode"
                  className={`${inputClass} w-full min-w-0`}
                  value={selectedModel?.variant ?? variants[0]}
                  disabled={busy}
                  onChange={(event) => {
                    if (selectedModel !== null) {
                      void switchModel({ ...selectedModel, variant: event.target.value });
                    }
                  }}
                >
                  {variants.map((variant) => (
                    <option key={variant} value={variant}>
                      {variant}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        </div>
      </details>

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={chatScroll.containerRef}
          data-testid="opencode-messages"
          tabIndex={-1}
          aria-live="polite"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 outline-none"
        >
          <div ref={chatScroll.contentRef}>
            {loading ? <p className="text-sm text-muted-foreground">Подключаем OpenCode…</p> : null}
            {!loading && creating ? (
              <p className="text-sm text-muted-foreground">Создаём сессию…</p>
            ) : null}
            {panelError !== null ? (
              <div
                role="alert"
                className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              >
                <div className="flex items-center justify-between gap-2">
                  <span>{panelError}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void initialize()}
                    className={buttonClass}
                  >
                    <RefreshCw aria-hidden="true" className="size-3.5" /> Повторить
                  </button>
                </div>
              </div>
            ) : null}
            {!loading && !creating && session === null && panelError === null ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
                <Sparkles aria-hidden="true" className="size-6" />
                <p>Сохранённая сессия не найдена.</p>
                <button
                  ref={emptyCtaRef}
                  type="button"
                  disabled={busy}
                  onClick={() => void newChat()}
                  className={buttonClass}
                >
                  <Plus aria-hidden="true" className="size-3.5" /> Новая сессия
                </button>
              </div>
            ) : null}
            {!loading &&
            !creating &&
            session !== null &&
            messages.length === 0 &&
            panelError === null ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
                <Sparkles aria-hidden="true" className="size-6" />
                <p>Спросите о задачах, заметках или попросите изменить их.</p>
              </div>
            ) : null}
            <div className="flex flex-col gap-3">
              {messages.map((message, index) => {
                const canonicalID = canonicalUserMessageID(message);
                const toolMessage = message.role === "tool" ? message : null;
                return (
                  <article
                    key={messageKey(message, index)}
                    className={
                      toolMessage !== null
                        ? "min-w-0"
                        : `rounded-lg px-3 py-2 text-sm ${message.role === "user" ? "ml-6 bg-primary text-primary-foreground" : "mr-4 bg-muted/60"}`
                    }
                  >
                    {toolMessage !== null ? <ToolCallMessage message={toolMessage} /> : null}
                    {message.role === "user" &&
                    message.attachments !== undefined &&
                    message.attachments.length > 0 ? (
                      <ul aria-label="Вложения сообщения" className="mb-1 flex flex-wrap gap-1">
                        {message.attachments.map((attachment, attachmentIndex) => {
                          const local =
                            attachmentKind(attachment.name, attachment.mime) === "image"
                              ? localImageMatch(
                                  localImages,
                                  session?.id ?? null,
                                  userOrdinals[index] ?? -1,
                                  attachmentIndex,
                                  attachment,
                                )
                              : null;
                          return (
                            <li
                              key={`${attachment.name}-${attachmentIndex}`}
                              className="min-w-0 max-w-full"
                            >
                              <MessageAttachmentItem
                                attachment={attachment}
                                url={local?.url ?? null}
                                sessionID={canonicalID === null ? null : (session?.id ?? null)}
                                messageID={canonicalID}
                                attachmentIndex={attachmentIndex}
                              />
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                    {message.role === "assistant" || message.role === "system" ? (
                      <MarkdownMessage source={message.text} />
                    ) : message.role === "user" ? (
                      <div className="whitespace-pre-wrap break-words">{message.text}</div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </div>
        </div>
        {!chatScroll.following ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center px-3">
            <button
              type="button"
              data-testid="opencode-jump-to-latest"
              aria-label={
                chatScroll.unread > 0
                  ? `К новому сообщению, новых: ${chatScroll.unread > 99 ? "99+" : chatScroll.unread}`
                  : "К новому сообщению"
              }
              onClick={() => chatScroll.jumpToLatest({ focus: true })}
              className={`${buttonClass} pointer-events-auto max-w-full gap-1 bg-background shadow-md`}
            >
              <ArrowDown aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate">К новому сообщению</span>
              {chatScroll.unread > 0 ? (
                <span
                  aria-hidden="true"
                  data-testid="opencode-unread-count"
                  className="shrink-0 rounded-full bg-primary px-1.5 text-primary-foreground"
                >
                  {formatChatUnread(chatScroll.unread)}
                </span>
              ) : null}
            </button>
          </div>
        ) : null}
      </div>

      {visibleTurn !== null ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="opencode-turn-status"
          className="border-t p-2 text-sm"
        >
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span
              className={
                visibleTurn.phase === "error"
                  ? "min-w-0 break-words text-destructive"
                  : "min-w-0 break-words text-muted-foreground"
              }
            >
              {visibleTurn.phase === "error" && visibleTurn.errorText !== null
                ? `${turnPhaseLabel(visibleTurn)}: ${visibleTurn.errorText}`
                : turnPhaseLabel(visibleTurn)}
              {visibleTurn.phase === "running" ? <RunningEllipsis /> : null}
            </span>
            {visibleTurn.retryable || visibleTurn.reason === "unconfirmed" ? (
              <div className="flex shrink-0 items-center gap-1">
                {visibleTurn.retryable ? (
                  <button type="button" disabled={busy} onClick={retryTurn} className={buttonClass}>
                    <RefreshCw aria-hidden="true" className="size-3.5" /> Повторить запрос
                  </button>
                ) : null}
                {visibleTurn.reason === "unconfirmed" ? (
                  <button
                    type="button"
                    disabled={busy || visibleTurn.checking}
                    onClick={() => void checkTurnStatus()}
                    className={buttonClass}
                  >
                    {visibleTurn.checking ? (
                      <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw aria-hidden="true" className="size-3.5" />
                    )}
                    Проверить статус
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          {visibleTurn.statusNote !== null ? (
            <p className="mt-1 text-xs text-muted-foreground">{visibleTurn.statusNote}</p>
          ) : null}
        </div>
      ) : null}

      {currentRef !== null ? (
        <div className="border-t p-2">
          <button
            type="button"
            aria-pressed={attachedRef === currentRef}
            disabled={busy}
            onClick={() => {
              if (busy) return;
              setAttachedRef((current) => (current === currentRef ? null : currentRef));
            }}
            className={`${buttonClass} w-full justify-start`}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            {attachedRef === currentRef ? "Убрать контекст" : "Прикрепить контекст"}
          </button>
        </div>
      ) : null}

      <div className="border-t p-2">
        <form
          className="flex min-w-0 flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          {selectionError !== null ? (
            <p role="alert" className="text-xs text-destructive">
              {selectionError}
            </p>
          ) : null}
          {pendingFiles.length > 0 ? (
            <ul aria-label="Выбранные файлы" className="flex max-w-full flex-wrap gap-1">
              {pendingFiles.map((file, index) => (
                <PendingAttachmentChip
                  key={`${sanitizeAttachmentName(file.name)}-${index}`}
                  file={file}
                  busy={busy}
                  onRemove={() => removeFile(index)}
                />
              ))}
            </ul>
          ) : null}
          <textarea
            aria-label="Сообщение OpenCode"
            rows={3}
            value={composer.text}
            disabled={session === null || busy}
            onChange={(event) => composer.setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="Напишите запрос…"
            style={{ minHeight: "104px", maxHeight: "256px", resize: "vertical" }}
            className={`${inputClass} block w-full min-w-0 leading-relaxed disabled:opacity-50`}
          />
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                aria-label="Прикрепить файлы"
                title="Файлы передаются только выбранной модели; поддержка изображений и PDF зависит от модели"
                disabled={session === null || busy}
                onClick={() => fileInputRef.current?.click()}
                className={iconButtonClass}
              >
                <Paperclip aria-hidden="true" className="size-4" />
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {promptPending ? (
                <button
                  type="button"
                  aria-label="Остановить OpenCode"
                  onClick={() => void stopTurn()}
                  disabled={cancelling}
                  className={iconButtonClass}
                >
                  {cancelling ? (
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <Square aria-hidden="true" className="size-4" />
                  )}
                </button>
              ) : (
                <button
                  type="submit"
                  aria-label="Отправить"
                  disabled={session === null || busy || composer.text.trim().length === 0}
                  className={iconButtonClass}
                >
                  {creating || modelPending ? (
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <Send aria-hidden="true" className="size-4" />
                  )}
                </button>
              )}
            </div>
          </div>
        </form>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT}
          aria-label="Файлы для OpenCode"
          data-testid="opencode-file-input"
          disabled={session === null || busy}
          className="sr-only"
          onChange={(event) => {
            const incoming = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            addFiles(incoming);
          }}
        />
      </div>
    </section>
  );
}

const assistantContribution = opencodeUiContributions.find(
  (contribution) => contribution.id === "kanbaner.opencode.assistant",
);
if (assistantContribution === undefined) {
  throw new Error("OpenCode assistant contribution is missing");
}

export const opencodeUiPlugin = {
  id: OPENCODE_PLUGIN_ID,
  contract: OPENCODE_UI_CONTRACT,
  contributions: [
    {
      metadata: assistantContribution,
      render: (props: OpenCodePanelProps) => <OpenCodePanel {...props} />,
    },
  ],
} as const;
