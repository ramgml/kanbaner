import { randomUUID } from "node:crypto";

import type { OpenCodeEvent } from "@opencode/client";

import { streamEvent } from "./gateway.ts";
import {
  OpenCodeGatewayError,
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
  terminalOutcome: TurnOutcome | undefined;
  completedAt: number | undefined;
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
}

/** Второй conflicting/active start не создаёт upstream prompt. */
export class TurnRunnerConflictError extends Error {
  constructor(message = "Ход уже выполняется или уже обработан") {
    super(message);
    this.name = "TurnRunnerConflictError";
  }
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
  readonly turns: Map<string, TurnEntry>;
  readonly aliases: Map<string, string>;
}

function createTurnRunnerState(): TurnRunnerState {
  return {
    activeBySession: new Map(),
    turns: new Map(),
    aliases: new Map(),
  };
}

export function createTurnRunner(): TurnRunner {
  const state = createTurnRunnerState();

  const prune = (): void => {
    const now = Date.now();
    for (const [key, entry] of state.turns) {
      if (
        entry.status === "terminal" &&
        entry.completedAt !== undefined &&
        now - entry.completedAt > TERMINAL_TURN_RETENTION_MS
      ) {
        state.turns.delete(key);
        for (const [alias, canonical] of state.aliases) {
          if (canonical === key) state.aliases.delete(alias);
        }
      }
    }
    if (state.turns.size <= MAX_RETAINED_TURNS) return;
    const terminal = [...state.turns.entries()]
      .filter(([, entry]) => entry.status === "terminal")
      .sort((left, right) => (left[1].completedAt ?? 0) - (right[1].completedAt ?? 0));
    for (const [key] of terminal) {
      if (state.turns.size <= MAX_RETAINED_TURNS) break;
      state.turns.delete(key);
      for (const [alias, canonical] of state.aliases) {
        if (canonical === key) state.aliases.delete(alias);
      }
    }
  };

  const resolveEntry = (sessionID: string, turnID: string): TurnEntry | undefined => {
    const key = turnKey(sessionID, turnID);
    const direct = state.turns.get(key);
    if (direct !== undefined) return direct;
    const canonical = state.aliases.get(key);
    return canonical === undefined ? undefined : state.turns.get(canonical);
  };

  const rememberAlias = (entry: TurnEntry, admittedID: string): void => {
    if (admittedID === entry.turnID) return;
    state.aliases.set(turnKey(entry.sessionID, admittedID), turnKey(entry.sessionID, entry.turnID));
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
    entry.terminalOutcome = outcome;
    entry.completedAt = Date.now();
    if (state.activeBySession.get(entry.sessionID) === entry) {
      state.activeBySession.delete(entry.sessionID);
    }
    if (event !== null) emit(entry, event);
    endListeners(entry);
    entry.resolveCompleted();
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
      if (!finalizing && !emittedAny && error instanceof OpenCodeGatewayError) {
        // Gateway гарантирует: его ошибка наружу означает сбой строго до
        // вызова prompt (owned session/subscription) — server-confirmed
        // non-admission.
        finish(entry, "error", {
          kind: "error",
          text: error.message,
          nonAdmission: true,
          retryable: error.code === "DEPENDENCY_UNAVAILABLE",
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

  const open = (input: TurnRunnerOpenInput): TurnHandle => {
    prune();
    const turnID = input.turnID ?? `msg_${randomUUID()}`;
    const key = turnKey(input.sessionID, turnID);
    if (state.activeBySession.has(input.sessionID)) {
      throw new TurnRunnerConflictError();
    }
    if (state.turns.has(key)) {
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
      terminalOutcome: undefined,
      completedAt: undefined,
    };
    state.activeBySession.set(input.sessionID, entry);
    state.turns.set(key, entry);

    return {
      sessionID: input.sessionID,
      turnID,
      executionSignal: controller.signal,
      completed,

      prepareTitle(): Promise<string | null> {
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
      const entry = resolveEntry(sessionID, turnID);
      if (entry === undefined) return { accepted: false };
      // Terminal turn не должен вызывать session-wide interrupt и задевать
      // новый active turn этой же сессии.
      if (entry.status === "terminal") return { accepted: true };
      entry.controller.abort();
      return { accepted: true };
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
  Reflect.deleteProperty(runnerScope(), TURN_RUNNER_KEY);
}
