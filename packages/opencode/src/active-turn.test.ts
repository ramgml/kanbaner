import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACTIVE_TURN_MAX_AGE_MS,
  OPENCODE_ACTIVE_TURN_KEY,
  clearActiveTurn,
  clearActiveTurnFor,
  readActiveTurn,
  updateActiveTurnAdmitted,
  writeActiveTurn,
  type StoredActiveTurn,
} from "./active-turn.ts";

const NOW = Date.now();
const TURN_ID = "msg_12345678";

function record(patch: Partial<StoredActiveTurn> = {}): StoredActiveTurn {
  return {
    sessionID: "ses-1",
    turnID: TURN_ID,
    admittedTurnID: null,
    startedAt: NOW,
    ...patch,
  };
}

function raw(): unknown {
  const value = window.sessionStorage.getItem(OPENCODE_ACTIVE_TURN_KEY);
  return value === null ? null : (JSON.parse(value) as unknown);
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  window.sessionStorage.clear();
});

describe("active-turn storage", () => {
  it("сохраняет и читает bounded запись с admitted ID", () => {
    writeActiveTurn(record());
    expect(readActiveTurn(NOW)).toEqual(record());

    writeActiveTurn(record({ admittedTurnID: "msg_server:1" }));
    expect(readActiveTurn(NOW)).toEqual(record({ admittedTurnID: "msg_server:1" }));
    expect(raw()).toEqual({
      v: 1,
      sessionID: "ses-1",
      turnID: TURN_ID,
      admittedTurnID: "msg_server:1",
      startedAt: NOW,
    });
  });

  it("не падает и не восстанавливает повреждённую или чужую запись", () => {
    window.sessionStorage.setItem(OPENCODE_ACTIVE_TURN_KEY, "{broken");
    expect(readActiveTurn(NOW)).toBeNull();

    window.sessionStorage.setItem(OPENCODE_ACTIVE_TURN_KEY, JSON.stringify({ v: 2 }));
    expect(readActiveTurn(NOW)).toBeNull();

    window.sessionStorage.setItem(
      OPENCODE_ACTIVE_TURN_KEY,
      JSON.stringify({
        v: 1,
        sessionID: "ses-1",
        turnID: "not-a-turn",
        admittedTurnID: null,
        startedAt: NOW,
      }),
    );
    expect(readActiveTurn(NOW)).toBeNull();

    window.sessionStorage.setItem(
      OPENCODE_ACTIVE_TURN_KEY,
      JSON.stringify({
        v: 1,
        sessionID: "ses-1",
        turnID: TURN_ID,
        admittedTurnID: "bad admitted id",
        startedAt: NOW,
      }),
    );
    expect(readActiveTurn(NOW)).toBeNull();
  });

  it("считает stale запись по startedAt и не пишет невалидную", () => {
    writeActiveTurn(record({ startedAt: NOW - ACTIVE_TURN_MAX_AGE_MS - 1 }));
    expect(readActiveTurn(NOW)).toBeNull();

    // Контракт writeActiveTurn: невалидная запись не пишется и не трогает
    // storage; проверяем именно отсутствие новой записи на пустом ключе.
    clearActiveTurn();
    writeActiveTurn(record({ turnID: "bad" }));
    expect(window.sessionStorage.getItem(OPENCODE_ACTIVE_TURN_KEY)).toBeNull();

    // Невалидная запись не должна затирать уже сохранённый валидный turn.
    writeActiveTurn(record());
    writeActiveTurn(record({ turnID: "bad" }));
    expect(readActiveTurn(NOW)).toEqual(record());
  });

  it("обновляет admitted ID только у текущего turn", () => {
    writeActiveTurn(record());

    updateActiveTurnAdmitted("ses-1", "msg_other_turn", "msg_server:1");
    expect(readActiveTurn(NOW)?.admittedTurnID).toBeNull();

    updateActiveTurnAdmitted("ses-2", TURN_ID, "msg_server:1");
    expect(readActiveTurn(NOW)?.admittedTurnID).toBeNull();

    updateActiveTurnAdmitted("ses-1", TURN_ID, "msg_server:1");
    expect(readActiveTurn(NOW)?.admittedTurnID).toBe("msg_server:1");

    // Невалидный admitted не должен затирать валидный.
    updateActiveTurnAdmitted("ses-1", TURN_ID, "bad id");
    expect(readActiveTurn(NOW)?.admittedTurnID).toBe("msg_server:1");
  });

  it("условная очистка не удаляет запись нового хода", () => {
    writeActiveTurn(record());
    clearActiveTurnFor("ses-2", TURN_ID);
    clearActiveTurnFor("ses-1", "msg_other_turn");
    expect(readActiveTurn(NOW)).not.toBeNull();

    clearActiveTurnFor("ses-1", TURN_ID);
    expect(readActiveTurn(NOW)).toBeNull();

    writeActiveTurn(record());
    clearActiveTurn();
    expect(readActiveTurn(NOW)).toBeNull();
  });

  it("полностью заблокированный sessionStorage не ломает запись и чтение", () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    });
    try {
      expect(() => writeActiveTurn(record())).not.toThrow();
      expect(readActiveTurn(NOW)).toBeNull();
      expect(() => updateActiveTurnAdmitted("ses-1", TURN_ID, "msg_server:1")).not.toThrow();
      expect(() => clearActiveTurnFor("ses-1", TURN_ID)).not.toThrow();
      expect(() => clearActiveTurn()).not.toThrow();
    } finally {
      if (descriptor !== undefined) Object.defineProperty(window, "sessionStorage", descriptor);
    }
  });
});
