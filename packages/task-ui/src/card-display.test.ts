import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CARD_DISPLAY_DEFAULT,
  CARD_DISPLAY_EVENT,
  CARD_DISPLAY_STORAGE_KEY,
  getCardDisplaySnapshot,
  normalizeCardDisplay,
  persistCardDisplay,
  readStoredCardDisplay,
  setCardDisplay,
  subscribeCardDisplay,
} from "./card-display.ts";

function fakeStorage(seed: Readonly<Record<string, string>> = {}): Storage {
  const values = new Map(Object.entries(seed));

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    clear: () => {
      values.clear();
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  } as Storage;
}

beforeEach(() => {
  window.localStorage.clear();
  setCardDisplay(CARD_DISPLAY_DEFAULT);
});

afterEach(() => {
  window.localStorage.clear();
  setCardDisplay(CARD_DISPLAY_DEFAULT);
});

describe("normalizeCardDisplay", () => {
  it("возвращает defaults для не-объекта и non-boolean значений", () => {
    expect(normalizeCardDisplay(null)).toEqual(CARD_DISPLAY_DEFAULT);
    expect(normalizeCardDisplay("false")).toEqual(CARD_DISPLAY_DEFAULT);
    expect(normalizeCardDisplay([false, false, false])).toEqual(CARD_DISPLAY_DEFAULT);
    expect(normalizeCardDisplay({ priority: "false", due: 0, subtasks: 1 })).toEqual(
      CARD_DISPLAY_DEFAULT,
    );
  });

  it("принимает только настоящие boolean и заполняет отсутствующие поля default-ом", () => {
    expect(normalizeCardDisplay({ priority: false })).toEqual({
      priority: false,
      due: true,
      subtasks: true,
    });
    expect(normalizeCardDisplay({ priority: false, due: false, subtasks: false })).toEqual({
      priority: false,
      due: false,
      subtasks: false,
    });
  });
});

describe("readStoredCardDisplay / persistCardDisplay", () => {
  it("читает strict JSON и игнорирует повреждённое значение", () => {
    const storage = fakeStorage({
      [CARD_DISPLAY_STORAGE_KEY]: JSON.stringify({
        priority: false,
        due: true,
        subtasks: false,
      }),
    });

    expect(readStoredCardDisplay(storage)).toEqual({
      priority: false,
      due: true,
      subtasks: false,
    });

    storage.setItem(CARD_DISPLAY_STORAGE_KEY, "{not json");
    expect(readStoredCardDisplay(storage)).toEqual(CARD_DISPLAY_DEFAULT);
  });

  it("не падает, если storage блокирован", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;

    expect(readStoredCardDisplay(blocked)).toEqual(CARD_DISPLAY_DEFAULT);
    expect(() => {
      persistCardDisplay(CARD_DISPLAY_DEFAULT, blocked);
    }).not.toThrow();
  });

  it("сохраняет и читает настройки", () => {
    const storage = fakeStorage();

    persistCardDisplay({ priority: false, due: false, subtasks: true }, storage);
    expect(readStoredCardDisplay(storage)).toEqual({
      priority: false,
      due: false,
      subtasks: true,
    });
  });
});

describe("setCardDisplay", () => {
  it("держит стабильный snapshot до изменения", () => {
    const first = getCardDisplaySnapshot();

    expect(getCardDisplaySnapshot()).toBe(first);

    setCardDisplay({ priority: false, due: true, subtasks: true });

    const next = getCardDisplaySnapshot();

    expect(next).not.toBe(first);
    expect(getCardDisplaySnapshot()).toBe(next);
    expect(next.priority).toBe(false);
  });

  it("сохраняет значение в localStorage для этой вкладки и других", () => {
    setCardDisplay({ priority: false, due: true, subtasks: false });

    expect(JSON.parse(window.localStorage.getItem(CARD_DISPLAY_STORAGE_KEY) ?? "null")).toEqual({
      priority: false,
      due: true,
      subtasks: false,
    });
    expect(getCardDisplaySnapshot()).toEqual({
      priority: false,
      due: true,
      subtasks: false,
    });
  });

  it("не пишет и не уведомляет, если значение не изменилось", () => {
    setCardDisplay({ priority: true, due: true, subtasks: true });
    const snapshot = getCardDisplaySnapshot();
    const raw = window.localStorage.getItem(CARD_DISPLAY_STORAGE_KEY);

    setCardDisplay({ priority: true, due: true, subtasks: true });

    expect(getCardDisplaySnapshot()).toBe(snapshot);
    expect(window.localStorage.getItem(CARD_DISPLAY_STORAGE_KEY)).toBe(raw);
  });

  it("обновляет snapshot из custom event текущей вкладки", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCardDisplay(listener);

    window.localStorage.setItem(
      CARD_DISPLAY_STORAGE_KEY,
      JSON.stringify({ priority: false, due: false, subtasks: true }),
    );
    window.dispatchEvent(new Event(CARD_DISPLAY_EVENT));

    expect(getCardDisplaySnapshot()).toEqual({
      priority: false,
      due: false,
      subtasks: true,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it("обновляет snapshot из storage event другой вкладки", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCardDisplay(listener);

    window.localStorage.setItem(
      CARD_DISPLAY_STORAGE_KEY,
      JSON.stringify({ priority: true, due: false, subtasks: false }),
    );
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: CARD_DISPLAY_STORAGE_KEY,
        newValue: JSON.stringify({ priority: true, due: false, subtasks: false }),
      }),
    );

    expect(getCardDisplaySnapshot()).toEqual({
      priority: true,
      due: false,
      subtasks: false,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });
});
