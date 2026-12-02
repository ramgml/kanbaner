import { randomUUID } from "node:crypto";

import type { OpenCodeEvent } from "@opencode/client";

import { streamEvent } from "./gateway.ts";
import {
  isOpenCodeGatewayError,
  isRecord,
  toPublicOpenCodeGatewayError,
  type OpenCodeGateway,
  type OpenCodePromptAttachment,
  type OpenCodeStreamEvent,
} from "./types.ts";

/**
 * Процессный singleton TurnRunner. Выполнение prompt принадлежит раннеру, а
 * не HTTP-запросу: disconnect/reload только отписывают NDJSON. Синглтон
 * хранится в globalThis, потому что Next route bundles и HMR могут создать
 * несколько экземпляров модуля в одном процессе.
 */
const TURN_RUNNER_KEY = Symbol.for("@kanbaner/opencode/turn-runner");
const TURN_KEY_SEPARATOR = "\u0000";
const MAX_RETAINED_TURNS = 256;
/** Terminal turn остаётся доступным для идемпотентного cancel ограниченное время. */
const TERMINAL_TURN_RETENTION_MS = 10 * 60_000;
const CANCELLED_TEXT = "Запрос остановлен";
const UNCONFIRMED_TEXT = "Не удалось подтвердить результат OpenCode";

type TurnOutcome = "done" | "error" | "cancelled";

interface TurnListener {
  readonly onEvent: (event: OpenCodeStreamEvent) => void;
  readonly onEnd: () => void;
}

interface TurnEntry {
  readonly sessionID: string;
  readonly turnID: string;
  readonly gateway: OpenCodeGateway;
  readonly text: string;
  readonly titleText: string | undefined;
  readonly attachments: readonly OpenCodePromptAttachment[];
  readonly controller: AbortController;
  readonly listeners: Set<TurnListener>;
  readonly completed: Promise<void>;
  resolveCompleted: () => void;
  status: "active" | "terminal";
  started: boolean;
  preparedTitle: Promise<string | null> | undefined;
}

/**
 * Лёгкая запись после terminal. Заменяет исполняемую entry в карте, чтобы
 * retention не удерживал text/titleText/attachments (Base64) и gateway.
 * Для идемпотентного cancel достаточно ID и времени завершения.
 */
interface TerminalTurnRecord {
  readonly sessionID: string;
  readonly turnID: string;
  readonly status: "terminal";
  readonly terminalOutcome: TurnOutcome;
  readonly completedAt: number;
}

type TurnRecord = TurnEntry | TerminalTurnRecord;

function isTerminalRecord(record: TurnRecord): record is TerminalTurnRecord {
  return !("controller" in record);
}

export interface TurnRunnerOpenInput {
  readonly gateway: OpenCodeGateway;
  readonly sessionID: string;
  readonly text: string;
  readonly titleText?: string;
  readonly attachments?: readonly OpenCodePromptAttachment[];
  readonly turnID?: string;
}

export interface TurnRunnerSubscription {
  readonly onEvent: (event: OpenCodeStreamEvent) => void;
  readonly onEnd: () => void;
}

export interface TurnHandle {
  readonly sessionID: string;
  /** Stable client turn ID; используется также как ключ активного turn. */
  readonly turnID: string;
  readonly executionSignal: AbortSignal;
  /** Best-effort title preflight на execution signal, не на HTTP request. */
  prepareTitle(): Promise<string | null>;
  subscribe(subscription: TurnRunnerSubscription): () => void;
  start(): void;
  readonly completed: Promise<void>;
}

export type TurnCancelResult = { readonly accepted: true } | { readonly accepted: false };

export interface TurnRunner {
  open(input: TurnRunnerOpenInput): TurnHandle;
  /**
   * Идемпотентная explicit-отмена по stable client или admitted turn ID.
   * Terminal/unknown turn не трогает upstream и не может задеть новый turn.
   */
  cancel(sessionID: string, turnID: string): TurnCancelResult;
  /** Освобождает таймеры retention; используется процессным reset. */
  dispose(): void;
}

/** Второй conflicting/active start не создаёт upstream prompt. */
export const TURN_RUNNER_CONFLICT_MESSAGE = "Ход уже выполняется или уже обработан";

export class TurnRunnerConflictError extends Error {
  constructor(message = TURN_RUNNER_CONFLICT_MESSAGE) {
    super(message);
    this.name = "TurnRunnerConflictError";
  }
}

/**
 * Стабильная проверка без `instanceof`: HMR/route bundles могут загрузить
 * отдельный экземпляр модуля, и класс из другого бандла не совпадёт.
 */
export function isTurnRunnerConflictError(value: unknown): value is TurnRunnerConflictError {
  if (value instanceof TurnRunnerConflictError) return true;
  return (
    isRecord(value) && value.name === "TurnRunnerConflictError" && typeof value.message === "string"
  );
}

function turnKey(sessionID: string, turnID: string): string {
  return `${sessionID}${TURN_KEY_SEPARATOR}${turnID}`;
}

function cancelledEvent(): OpenCodeStreamEvent {
  return { kind: "cancelled", text: CANCELLED_TEXT };
}

function unconfirmedEvent(): OpenCodeStreamEvent {
  return { kind: "error", text: UNCONFIRMED_TEXT, reason: "unconfirmed" };
}

function isTerminalEvent(event: OpenCodeStreamEvent): boolean {
  return event.kind === "done" || event.kind === "error" || event.kind === "cancelled";
}

interface TurnRunnerState {
  readonly activeBySession: Map<string, TurnEntry>;
  readonly turns: Map<string, TurnRecord>;
  readonly aliases: Map<string, string>;
  readonly timers: Set<ReturnType<typeof setTimeout>>;
}

function createTurnRunnerState(): TurnRunnerState {
  return {
    activeBySession: new Map(),
    turns: new Map(),
    aliases: new Map(),
    timers: new Set(),
  };
}

export function createTurnRunner(): TurnRunner {
  const state = createTurnRunnerState();

  const dropAliasesFor = (canonical: string): void => {
    for (const [alias, target] of state.aliases) {
      if (target === canonical) state.aliases.delete(alias);
    }
  };

  const prune = (): void => {
    const now = Date.now();
    for (const [key, record] of state.turns) {
      if (isTerminalRecord(record) && now - record.completedAt >= TERMINAL_TURN_RETENTION_MS) {
        state.turns.delete(key);
        dropAliasesFor(key);
      }
    }
    if (state.turns.size <= MAX_RETAINED_TURNS) return;
    const terminal = [...state.turns.entries()]
      .filter((entry): entry is [string, TerminalTurnRecord] => isTerminalRecord(entry[1]))
      .sort((left, right) => left[1].completedAt - right[1].completedAt);
    for (const [key] of terminal) {
      if (state.turns.size <= MAX_RETAINED_TURNS) break;
      state.turns.delete(key);
      dropAliasesFor(key);
    }
  };

  /** Своевременный cleanup: не ждём следующего open/cancel. */
  const schedulePrune = (completedAt: number): void => {
    const delay = Math.max(completedAt + TERMINAL_TURN_RETENTION_MS - Date.now(), 0);
    const timer = setTimeout(() => {
      state.timers.delete(timer);
      prune();
    }, delay);
    (timer as { unref?: () => void }).unref?.();
    state.timers.add(timer);
  };

  const resolveEntry = (sessionID: string, turnID: string): TurnRecord | undefined => {
    const key = turnKey(sessionID, turnID);
    const direct = state.turns.get(key);
    if (direct !== undefined) return direct;
    const canonical = state.aliases.get(key);
    return canonical === undefined ? undefined : state.turns.get(canonical);
  };

  const rememberAlias = (entry: TurnEntry, admittedID: string): void => {
    if (admittedID === entry.turnID) return;
    const target = turnKey(entry.sessionID, entry.turnID);
    const aliasKey = turnKey(entry.sessionID, admittedID);
    // Не перехватываем ID, который уже занят каноническим turn или другим
    // alias: коллизия не должна перенаправить cancel на чужой execution.
    if (state.turns.has(aliasKey) || state.aliases.has(aliasKey)) return;
    state.aliases.set(aliasKey, target);
  };

  const emit = (entry: TurnEntry, event: OpenCodeStreamEvent): void => {
    for (const listener of [...entry.listeners]) {
      try {
        listener.onEvent(event);
      } catch {
        // Ошибка подписчика (например, закрытый NDJSON) не влияет на execution.
        entry.listeners.delete(listener);
        try {
          listener.onEnd();
        } catch {
          // Подписчик уже недоступен.
        }
      }
    }
  };

  const endListeners = (entry: TurnEntry): void => {
    const listeners = [...entry.listeners];
    entry.listeners.clear();
    for (const listener of listeners) {
      try {
        listener.onEnd();
      } catch {
        // Ошибка закрытия потока не меняет terminal state turn.
      }
    }
  };

  const finish = (
    entry: TurnEntry,
    outcome: TurnOutcome,
    event: OpenCodeStreamEvent | null,
  ): void => {
    if (entry.status === "terminal") return;
    entry.status = "terminal";
    const completedAt = Date.now();
    if (state.activeBySession.get(entry.sessionID) === entry) {
      state.activeBySession.delete(entry.sessionID);
    }
    if (event !== null) emit(entry, event);
    endListeners(entry);
    entry.resolveCompleted();
    // Заменяем тяжёлую execution entry лёгким tombstone: text/titleText/
    // attachments (Base64) и gateway больше не удерживаются retention-картой.
    state.turns.set(turnKey(entry.sessionID, entry.turnID), {
      sessionID: entry.sessionID,
      turnID: entry.turnID,
      status: "terminal",
      terminalOutcome: outcome,
      completedAt,
    });
    schedulePrune(completedAt);
    prune();
  };

  const consume = async (entry: TurnEntry): Promise<void> => {
    let terminal = false;
    let finalizing = false;
    let emittedAny = false;

    const fail = (error: unknown): void => {
      if (entry.controller.signal.aborted) {
        finish(entry, "cancelled", cancelledEvent());
        return;
      }
      if (terminal) {
        finish(entry, "error", null);
        return;
      }
      if (!finalizing && !emittedAny && isOpenCodeGatewayError(error)) {
        // Gateway гарантирует: его ошибка наружу означает сбой строго до
        // вызова prompt (owned session/subscription) — server-confirmed
        // non-admission. Structural cross-bundle ошибка может нести
        // произвольный upstream message, поэтому текст берём только из
        // нормализованной публичной ошибки.
        const safe = toPublicOpenCodeGatewayError(error);
        finish(entry, "error", {
          kind: "error",
          text: safe.message,
          nonAdmission: true,
          retryable: safe.code === "DEPENDENCY_UNAVAILABLE",
        });
        return;
      }
      if (!finalizing) {
        // После возможного admission повтор prompt запрещён.
        finish(entry, "error", unconfirmedEvent());
        return;
      }
      // После finalizing terminal не дублируется: клиент трактует оборванный
      // поток как unconfirmed.
      finish(entry, "error", null);
    };

    try {
      if (entry.controller.signal.aborted) {
        finish(entry, "cancelled", cancelledEvent());
        return;
      }
      const iterator = entry.gateway.prompt(
        entry.sessionID,
        entry.text,
        entry.controller.signal,
        entry.attachments,
        entry.turnID,
      );
      for await (const event of iterator as AsyncIterable<OpenCodeEvent>) {
        const mapped = streamEvent(event);
        if (mapped === null) continue;
        if (mapped.kind === "admitted" && mapped.id !== undefined) {
          rememberAlias(entry, mapped.id);
        }
        emittedAny = true;
        if (mapped.kind === "finalizing") {
          finalizing = true;
          emit(entry, mapped);
          continue;
        }
        if (isTerminalEvent(mapped)) {
          terminal = true;
          const outcome: TurnOutcome =
            mapped.kind === "done" ? "done" : mapped.kind === "cancelled" ? "cancelled" : "error";
          finish(entry, outcome, mapped);
          return;
        }
        emit(entry, mapped);
      }
      if (entry.controller.signal.aborted) {
        finish(entry, "cancelled", cancelledEvent());
      } else if (!terminal && !finalizing) {
        finish(entry, "error", unconfirmedEvent());
      } else {
        finish(entry, "error", null);
      }
    } catch (error) {
      fail(error);
    }
  };

  const isReserved = (sessionID: string, turnID: string): boolean => {
    const key = turnKey(sessionID, turnID);
    return state.turns.has(key) || state.aliases.has(key);
  };

  const open = (input: TurnRunnerOpenInput): TurnHandle => {
    prune();
    const turnID = input.turnID ?? `msg_${randomUUID()}`;
    if (state.activeBySession.has(input.sessionID)) {
      throw new TurnRunnerConflictError();
    }
    // Retained terminal turn и его admitted aliases резервируют ID: новый
    // turn не должен перехватить поздний cancel предыдущего.
    if (isReserved(input.sessionID, turnID)) {
      throw new TurnRunnerConflictError();
    }

    const controller = new AbortController();
    let resolveCompleted: () => void = () => undefined;
    const completed = new Promise<void>((resolve) => {
      resolveCompleted = resolve;
    });
    const entry: TurnEntry = {
      sessionID: input.sessionID,
      turnID,
      gateway: input.gateway,
      text: input.text,
      titleText: input.titleText,
      attachments: input.attachments ?? [],
      controller,
      listeners: new Set(),
      completed,
      resolveCompleted,
      status: "active",
      started: false,
      preparedTitle: undefined,
    };
    state.activeBySession.set(input.sessionID, entry);
    state.turns.set(turnKey(input.sessionID, turnID), entry);

    return {
      sessionID: input.sessionID,
      turnID,
      executionSignal: controller.signal,
      completed,

      prepareTitle(): Promise<string | null> {
        if (entry.status === "terminal") return Promise.resolve(null);
        if (entry.preparedTitle !== undefined) return entry.preparedTitle;
        const titleText = entry.titleText;
        if (titleText === undefined || titleText.trim().length === 0) {
          entry.preparedTitle = Promise.resolve(null);
          return entry.preparedTitle;
        }
        entry.preparedTitle = (async () => {
          if (entry.controller.signal.aborted) return null;
          try {
            const ensured = await entry.gateway.ensureSessionTitle(
              entry.sessionID,
              titleText,
              entry.controller.signal,
            );
            // Stop во время preflight не должен оставить поздний title header.
            if (ensured !== null && !entry.controller.signal.aborted) {
              return ensured.title;
            }
          } catch {
            // Best-effort: ошибка названия не отменяет prompt.
          }
          return null;
        })();
        return entry.preparedTitle;
      },

      subscribe(subscription: TurnRunnerSubscription): () => void {
        if (entry.status === "terminal") {
          // Подписчик пришёл после завершения: replay не поддерживается.
          subscription.onEnd();
          return () => undefined;
        }
        const listener: TurnListener = {
          onEvent: subscription.onEvent,
          onEnd: subscription.onEnd,
        };
        entry.listeners.add(listener);
        return () => {
          entry.listeners.delete(listener);
        };
      },

      start(): void {
        if (entry.started) return;
        entry.started = true;
        void consume(entry);
      },
    };
  };

  return {
    open,
    cancel(sessionID, turnID): TurnCancelResult {
      prune();
      const record = resolveEntry(sessionID, turnID);
      if (record === undefined) return { accepted: false };
      // Terminal turn не должен вызывать session-wide interrupt и задевать
      // новый active turn этой же сессии.
      if (record.status === "terminal") return { accepted: true };
      record.controller.abort();
      return { accepted: true };
    },
    dispose(): void {
      for (const timer of state.timers) clearTimeout(timer);
      state.timers.clear();
      state.activeBySession.clear();
      state.turns.clear();
      state.aliases.clear();
    },
  };
}

interface GlobalTurnRunner {
  [TURN_RUNNER_KEY]?: TurnRunner;
}

function runnerScope(): GlobalTurnRunner {
  return globalThis as typeof globalThis & GlobalTurnRunner;
}

/** Process-wide singleton для Next route bundles и HMR. */
export function getTurnRunner(): TurnRunner {
  const scope = runnerScope();
  const existing = scope[TURN_RUNNER_KEY];
  if (existing !== undefined) return existing;
  const runner = createTurnRunner();
  scope[TURN_RUNNER_KEY] = runner;
  return runner;
}

export function resetTurnRunnerForTests(): void {
  const scope = runnerScope();
  scope[TURN_RUNNER_KEY]?.dispose();
  Reflect.deleteProperty(scope, TURN_RUNNER_KEY);
}
