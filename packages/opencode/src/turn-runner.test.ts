// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenCodeEvent } from "@opencode/client";

import {
  createTurnRunner,
  getTurnRunner,
  isTurnRunnerConflictError,
  resetTurnRunnerForTests,
  TurnRunnerConflictError,
} from "./turn-runner.ts";
import { createOpenCodeGateway } from "./gateway.ts";
import {
  isOpenCodeGatewayError,
  OpenCodeGatewayError,
  type OpenCodeGateway,
  type OpenCodeStreamEvent,
} from "./types.ts";

function event(type: string, data: Record<string, unknown> = {}): OpenCodeEvent {
  return { id: `event-${type}`, created: 1, type, data } as OpenCodeEvent;
}

function asGateway(value: Partial<OpenCodeGateway>): OpenCodeGateway {
  return value as OpenCodeGateway;
}

function noopGateway(): OpenCodeGateway {
  return asGateway({});
}

function asClient(value: unknown): Parameters<typeof createOpenCodeGateway>[0] {
  return value as Parameters<typeof createOpenCodeGateway>[0];
}

interface SubscriberTrace {
  readonly events: OpenCodeStreamEvent[];
  ended: boolean;
}

function subscribe(runnerTurn: ReturnType<ReturnType<typeof createTurnRunner>["open"]>) {
  const trace: SubscriberTrace = { events: [], ended: false };
  const unsubscribe = runnerTurn.subscribe({
    onEvent: (value) => trace.events.push(value),
    onEnd: () => {
      trace.ended = true;
    },
  });
  return { trace, unsubscribe };
}

afterEach(() => {
  resetTurnRunnerForTests();
});

describe("OpenCode TurnRunner", () => {
  it("доводит prompt до terminal без подписчика", async () => {
    const prompt = vi.fn(async function* () {
      yield event("server.connected");
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_runner000001",
    });

    turn.start();
    await turn.completed;

    expect(prompt).toHaveBeenCalledOnce();
    expect(prompt).toHaveBeenCalledWith(
      "ses-1",
      "Вопрос",
      expect.any(AbortSignal),
      [],
      "msg_runner000001",
    );
    // Terminal turn остаётся известным для идемпотентного cancel.
    expect(runner.cancel("ses-1", "msg_runner000001")).toEqual({ accepted: true });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("доставляет mapped NDJSON-события подписчику и завершает его", async () => {
    const prompt = vi.fn(async function* () {
      yield event("server.connected");
      yield event("session.text.delta", {
        sessionID: "ses-1",
        assistantMessageID: "message-1",
        ordinal: 0,
        delta: "Ответ",
      });
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_runner000002",
    });
    const { trace } = subscribe(turn);

    turn.start();
    await turn.completed;

    expect(trace.events).toEqual([
      { kind: "connected" },
      { kind: "delta", id: "message-1:0", text: "Ответ" },
      { kind: "done" },
    ]);
    expect(trace.ended).toBe(true);
  });

  it("не создаёт второй upstream prompt для active turn или того же turnID", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prompt = vi.fn(async function* () {
      yield event("server.connected");
      await gate;
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const runner = createTurnRunner();
    const gateway = asGateway({ prompt });
    const first = runner.open({
      gateway,
      sessionID: "ses-1",
      text: "Первый",
      turnID: "msg_runner000003",
    });
    first.start();
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce());

    expect(() =>
      runner.open({
        gateway: noopGateway(),
        sessionID: "ses-1",
        text: "Второй",
        turnID: "msg_runner000004",
      }),
    ).toThrow(TurnRunnerConflictError);
    expect(() =>
      runner.open({
        gateway: noopGateway(),
        sessionID: "ses-1",
        text: "Повтор",
        turnID: "msg_runner000003",
      }),
    ).toThrow(TurnRunnerConflictError);
    expect(prompt).toHaveBeenCalledOnce();

    release();
    await first.completed;
  });

  it("Stop во время title preflight отменяет turn и не запускает поздний prompt", async () => {
    let preflightStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      preflightStarted = resolve;
    });
    const ensureSessionTitle = vi.fn((_sessionID: string, _text: string, signal?: AbortSignal) => {
      preflightStarted();
      return new Promise<null>((resolve) => {
        signal?.addEventListener("abort", () => resolve(null), { once: true });
      });
    });
    const prompt = vi.fn(async function* () {
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ ensureSessionTitle, prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      titleText: "Заголовок",
      turnID: "msg_runner000005",
    });

    const preparing = turn.prepareTitle();
    await started;
    expect(runner.cancel("ses-1", "msg_runner000005")).toEqual({ accepted: true });
    await expect(preparing).resolves.toBeNull();

    const { trace } = subscribe(turn);
    turn.start();
    await turn.completed;

    expect(prompt).not.toHaveBeenCalled();
    expect(trace.events).toEqual([{ kind: "cancelled", text: "Запрос остановлен" }]);
    expect(trace.ended).toBe(true);
  });

  it("Stop во время выполнения отменяет execution signal и завершает cancelled", async () => {
    const prompt = vi.fn(async function* (_sessionID: string, _text: string, signal: AbortSignal) {
      yield event("server.connected");
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_runner000006",
    });
    const { trace } = subscribe(turn);
    turn.start();
    await vi.waitFor(() => expect(trace.events).toEqual([{ kind: "connected" }]));

    expect(runner.cancel("ses-1", "msg_runner000006")).toEqual({ accepted: true });
    await turn.completed;

    expect(turn.executionSignal.aborted).toBe(true);
    expect(trace.events).toEqual([
      { kind: "connected" },
      { kind: "cancelled", text: "Запрос остановлен" },
    ]);
  });

  it("cancel по admitted ID находит тот же turn", async () => {
    const prompt = vi.fn(async function* (_sessionID: string, _text: string, signal: AbortSignal) {
      yield event("kanbaner.turn.admitted", { sessionID: "ses-1", turnID: "inbox-actual" });
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_runner000007",
    });
    const { trace } = subscribe(turn);
    turn.start();
    await vi.waitFor(() =>
      expect(trace.events).toContainEqual({ kind: "admitted", id: "inbox-actual" }),
    );

    expect(runner.cancel("ses-1", "inbox-actual")).toEqual({ accepted: true });
    await turn.completed;
    expect(turn.executionSignal.aborted).toBe(true);
  });

  it("terminal cancel — no-op и не задевает новый turn", async () => {
    const firstPrompt = vi.fn(async function* () {
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const runner = createTurnRunner();
    const first = runner.open({
      gateway: asGateway({ prompt: firstPrompt }),
      sessionID: "ses-1",
      text: "Первый",
      turnID: "msg_runner000008",
    });
    first.start();
    await first.completed;

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const secondPrompt = vi.fn(async function* () {
      yield event("server.connected");
      await gate;
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const second = runner.open({
      gateway: asGateway({ prompt: secondPrompt }),
      sessionID: "ses-1",
      text: "Второй",
      turnID: "msg_runner000009",
    });
    second.start();
    await vi.waitFor(() => expect(secondPrompt).toHaveBeenCalledOnce());

    expect(runner.cancel("ses-1", "msg_runner000008")).toEqual({ accepted: true });
    expect(second.executionSignal.aborted).toBe(false);
    expect(secondPrompt).toHaveBeenCalledOnce();

    release();
    await second.completed;
  });

  it("retained admitted alias резервирует ID и не перехватывается новым turn", async () => {
    const prompt = vi.fn(async function* () {
      yield event("kanbaner.turn.admitted", { sessionID: "ses-1", turnID: "msg_server00002" });
      yield event("session.execution.succeeded", { sessionID: "ses-1" });
    });
    const runner = createTurnRunner();
    const first = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Первый",
      turnID: "msg_client00002",
    });
    first.start();
    await first.completed;

    // Поздний cancel по admitted ID должен оставаться no-op первого turn,
    // а не находить новый turn, открытый с тем же client ID.
    expect(() =>
      runner.open({
        gateway: noopGateway(),
        sessionID: "ses-1",
        text: "Второй",
        turnID: "msg_server00002",
      }),
    ).toThrow(TurnRunnerConflictError);
    expect(runner.cancel("ses-1", "msg_server00002")).toEqual({ accepted: true });
    expect(prompt).toHaveBeenCalledOnce();
    runner.dispose();
  });

  it("terminal tombstone освобождает ID по retention-таймеру", async () => {
    vi.useFakeTimers();
    const runner = createTurnRunner();
    try {
      const prompt = vi.fn(async function* () {
        yield event("kanbaner.turn.admitted", { sessionID: "ses-1", turnID: "msg_server00003" });
        yield event("session.execution.succeeded", { sessionID: "ses-1" });
      });
      const first = runner.open({
        gateway: asGateway({ prompt }),
        sessionID: "ses-1",
        text: "Первый",
        turnID: "msg_client00003",
      });
      first.start();
      await first.completed;

      // Пока retention активен, и client, и admitted ID заняты tombstone/alias.
      expect(() =>
        runner.open({
          gateway: noopGateway(),
          sessionID: "ses-1",
          text: "Повтор",
          turnID: "msg_client00003",
        }),
      ).toThrow(TurnRunnerConflictError);

      // Cleanup выполняется таймером, а не только следующим open/cancel.
      await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);

      expect(() =>
        runner.open({
          gateway: noopGateway(),
          sessionID: "ses-1",
          text: "После retention",
          turnID: "msg_server00003",
        }),
      ).not.toThrow();
    } finally {
      runner.dispose();
      vi.useRealTimers();
    }
  });

  it("terminal tombstone освобождается ровно на границе TTL", async () => {
    vi.useFakeTimers();
    const runner = createTurnRunner();
    try {
      const prompt = vi.fn(async function* () {
        yield event("kanbaner.turn.admitted", { sessionID: "ses-1", turnID: "msg_server00004" });
        yield event("session.execution.succeeded", { sessionID: "ses-1" });
      });
      const turn = runner.open({
        gateway: asGateway({ prompt }),
        sessionID: "ses-1",
        text: "Первый",
        turnID: "msg_client00004",
      });
      turn.start();
      await turn.completed;

      expect(vi.getTimerCount()).toBe(1);
      expect(() =>
        runner.open({
          gateway: noopGateway(),
          sessionID: "ses-1",
          text: "Повтор",
          turnID: "msg_client00004",
        }),
      ).toThrow(TurnRunnerConflictError);

      // Ровно TTL, без +1ms: timer удаляет запись, а не оставляет её навсегда.
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(vi.getTimerCount()).toBe(0);
      expect(() =>
        runner.open({
          gateway: noopGateway(),
          sessionID: "ses-1",
          text: "После retention",
          turnID: "msg_server00004",
        }),
      ).not.toThrow();
    } finally {
      runner.dispose();
      expect(vi.getTimerCount()).toBe(0);
      vi.useRealTimers();
    }
  });

  it("cancel завершает turn, пока ownership get никогда не settle", async () => {
    const get = vi.fn(() => new Promise<never>(() => undefined));
    const prompt = vi.fn(async () => ({ id: "inbox-1", sessionID: "ses-1", delivery: "queue" }));
    const eventSubscribe = vi.fn();
    const gateway = createOpenCodeGateway(
      asClient({ session: { get, prompt }, event: { subscribe: eventSubscribe } }),
    );
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway,
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_pendingown1",
    });
    const { trace } = subscribe(turn);
    try {
      turn.start();
      await vi.waitFor(() => expect(get).toHaveBeenCalled());
      expect(runner.cancel("ses-1", "msg_pendingown1")).toEqual({ accepted: true });

      // Terminal наступает по abort, не дожидаясь зависшего SDK promise.
      await turn.completed;
      expect(trace.events).toEqual([{ kind: "cancelled", text: "Запрос остановлен" }]);
      expect(trace.ended).toBe(true);
      expect(prompt).not.toHaveBeenCalled();
      expect(eventSubscribe).not.toHaveBeenCalled();

      // Слот сессии освобождён для следующего turn.
      expect(() =>
        runner.open({
          gateway: noopGateway(),
          sessionID: "ses-1",
          text: "Next",
          turnID: "msg_pendingnx1",
        }),
      ).not.toThrow();
    } finally {
      runner.dispose();
    }
  });

  it("unknown/foreign cancel не находит turn", () => {
    const runner = createTurnRunner();
    expect(runner.cancel("ses-1", "msg_unknown00001")).toEqual({ accepted: false });
    expect(runner.cancel("other", "msg_unknown00001")).toEqual({ accepted: false });
  });

  it("сохраняет non-admission ошибку gateway", async () => {
    const prompt = vi.fn(async function* () {
      throw new OpenCodeGatewayError("DEPENDENCY_UNAVAILABLE", "OpenCode Service недоступен");
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_runner000010",
    });
    const { trace } = subscribe(turn);
    turn.start();
    await turn.completed;

    expect(trace.events).toEqual([
      {
        kind: "error",
        text: "OpenCode Service недоступен",
        nonAdmission: true,
        retryable: true,
      },
    ]);
  });

  it("распознаёт cross-bundle gateway error по discriminant, без instanceof", async () => {
    const prompt = vi.fn(async function* () {
      // Имитация ошибки из другого module instance/HMR-бандла.
      throw {
        name: "OpenCodeGatewayError",
        code: "DEPENDENCY_UNAVAILABLE",
        message: "OpenCode Service недоступен",
      };
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_runner000011",
    });
    const { trace } = subscribe(turn);
    turn.start();
    await turn.completed;

    expect(trace.events).toEqual([
      {
        kind: "error",
        text: "OpenCode Service недоступен",
        nonAdmission: true,
        retryable: true,
      },
    ]);
    runner.dispose();
  });

  it("structural gateway error с secret не раскрывает message в turn trace", async () => {
    const secret = "secret upstream response and headers";
    const prompt = vi.fn(async function* () {
      throw { name: "OpenCodeGatewayError", code: "DEPENDENCY_UNAVAILABLE", message: secret };
    });
    const runner = createTurnRunner();
    const turn = runner.open({
      gateway: asGateway({ prompt }),
      sessionID: "ses-1",
      text: "Вопрос",
      turnID: "msg_runner000012",
    });
    const { trace } = subscribe(turn);
    turn.start();
    await turn.completed;

    expect(trace.events).toEqual([
      {
        kind: "error",
        text: "OpenCode Service недоступен",
        nonAdmission: true,
        retryable: true,
      },
    ]);
    expect(JSON.stringify(trace.events)).not.toContain("secret");
    runner.dispose();
  });

  it("стабильные discriminant-проверки не зависят от identity класса", () => {
    expect(isTurnRunnerConflictError({ name: "TurnRunnerConflictError", message: "busy" })).toBe(
      true,
    );
    expect(isTurnRunnerConflictError(new TurnRunnerConflictError())).toBe(true);
    expect(isTurnRunnerConflictError({ name: "Error", message: "busy" })).toBe(false);
    expect(
      isOpenCodeGatewayError({
        name: "OpenCodeGatewayError",
        code: "DEPENDENCY_UNAVAILABLE",
        message: "down",
      }),
    ).toBe(true);
    expect(
      isOpenCodeGatewayError({
        name: "OpenCodeGatewayError",
        code: "NOT_A_CODE",
        message: "down",
      }),
    ).toBe(false);
    expect(isOpenCodeGatewayError(new OpenCodeGatewayError("NOT_FOUND", "missing"))).toBe(true);
  });

  it("getTurnRunner возвращает process singleton, reset создаёт новый", () => {
    const first = getTurnRunner();
    expect(getTurnRunner()).toBe(first);
    resetTurnRunnerForTests();
    expect(getTurnRunner()).not.toBe(first);
  });
});
