import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CARD_DISPLAY_DEFAULT,
  CARD_DISPLAY_EVENT,
  CARD_DISPLAY_STORAGE_KEY,
  cardDisplayStorageKey,
  getCardDisplaySnapshot,
  normalizeCardDisplay,
  persistCardDisplay,
  readStoredCardDisplay,
  setCardDisplay,
  subscribeCardDisplay,
} from "./card-display.ts";

let projectSequence = 0;

function nextProjectId(label = "project"): string {
  projectSequence += 1;

  return `${label}-${String(projectSequence)}`;
}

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

function projectStored(projectId: string): unknown {
  return JSON.parse(window.localStorage.getItem(cardDisplayStorageKey(projectId)) ?? "null");
}

function legacyStored(): unknown {
  return JSON.parse(window.localStorage.getItem(CARD_DISPLAY_STORAGE_KEY) ?? "null");
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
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

  it("принимает только настоящие boolean и нормализует отсутствующий showCheckbox как true", () => {
    expect(normalizeCardDisplay({ priority: false })).toEqual({
      priority: false,
      due: true,
      subtasks: true,
      showCheckbox: true,
    });
    expect(
      normalizeCardDisplay({ priority: false, due: false, subtasks: false, showCheckbox: false }),
    ).toEqual({
      priority: false,
      due: false,
      subtasks: false,
      showCheckbox: false,
    });
    expect(normalizeCardDisplay({ showCheckbox: "false" })).toEqual(CARD_DISPLAY_DEFAULT);
  });
});

describe("readStoredCardDisplay / persistCardDisplay", () => {
  it("читает project-specific строгий JSON и игнорирует повреждённое значение", () => {
    const projectId = nextProjectId();
    const storage = fakeStorage({
      [cardDisplayStorageKey(projectId)]: JSON.stringify({
        priority: false,
        due: true,
        subtasks: false,
        showCheckbox: false,
      }),
    });

    expect(readStoredCardDisplay(projectId, storage)).toEqual({
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: false,
    });

    storage.setItem(cardDisplayStorageKey(projectId), "{not json");
    expect(readStoredCardDisplay(projectId, storage)).toEqual(CARD_DISPLAY_DEFAULT);
  });

  it("использует legacy-запись только пока нет project-specific", () => {
    const projectId = nextProjectId();
    const storage = fakeStorage({
      [CARD_DISPLAY_STORAGE_KEY]: JSON.stringify({
        priority: false,
        due: false,
        subtasks: true,
      }),
    });

    // В legacy нет showCheckbox — он нормализуется как true.
    expect(readStoredCardDisplay(projectId, storage)).toEqual({
      priority: false,
      due: false,
      subtasks: true,
      showCheckbox: true,
    });

    storage.setItem(
      cardDisplayStorageKey(projectId),
      JSON.stringify({ priority: true, due: true, subtasks: true, showCheckbox: false }),
    );

    expect(readStoredCardDisplay(projectId, storage)).toEqual({
      priority: true,
      due: true,
      subtasks: true,
      showCheckbox: false,
    });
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
    const projectId = nextProjectId();

    expect(readStoredCardDisplay(projectId, blocked)).toEqual(CARD_DISPLAY_DEFAULT);
    expect(() => {
      persistCardDisplay(projectId, CARD_DISPLAY_DEFAULT, blocked);
    }).not.toThrow();
  });

  it("сохраняет только project-specific ключ и не трогает legacy", () => {
    const projectId = nextProjectId();
    const storage = fakeStorage();

    persistCardDisplay(
      projectId,
      { priority: false, due: false, subtasks: true, showCheckbox: false },
      storage,
    );

    expect(JSON.parse(storage.getItem(cardDisplayStorageKey(projectId)) ?? "null")).toEqual({
      priority: false,
      due: false,
      subtasks: true,
      showCheckbox: false,
    });
    expect(storage.getItem(CARD_DISPLAY_STORAGE_KEY)).toBeNull();
  });
});

describe("setCardDisplay", () => {
  it("держит стабильный snapshot до изменения отдельно для каждого проекта", () => {
    const projectA = nextProjectId();
    const projectB = nextProjectId();
    const first = getCardDisplaySnapshot(projectA);

    expect(getCardDisplaySnapshot(projectA)).toBe(first);
    expect(getCardDisplaySnapshot(projectB)).toBe(first);

    setCardDisplay(projectA, { priority: false, due: true, subtasks: true, showCheckbox: true });

    const next = getCardDisplaySnapshot(projectA);

    expect(next).not.toBe(first);
    expect(getCardDisplaySnapshot(projectA)).toBe(next);
    expect(getCardDisplaySnapshot(projectB)).toBe(first);
    expect(next.priority).toBe(false);
  });

  it("сохраняет project-specific значение и не смешивает проекты", () => {
    const projectA = nextProjectId();
    const projectB = nextProjectId();

    setCardDisplay(projectA, {
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: false,
    });

    expect(projectStored(projectA)).toEqual({
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: false,
    });
    expect(projectStored(projectB)).toBeNull();
    expect(legacyStored()).toBeNull();
    expect(getCardDisplaySnapshot(projectA)).toEqual({
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: false,
    });
    expect(getCardDisplaySnapshot(projectB)).toEqual(CARD_DISPLAY_DEFAULT);
  });

  it("не пишет и не уведомляет, если значение не изменилось", () => {
    const projectId = nextProjectId();

    setCardDisplay(projectId, CARD_DISPLAY_DEFAULT);
    const snapshot = getCardDisplaySnapshot(projectId);
    const listener = vi.fn();
    const unsubscribe = subscribeCardDisplay(projectId, listener);

    setCardDisplay(projectId, CARD_DISPLAY_DEFAULT);

    expect(getCardDisplaySnapshot(projectId)).toBe(snapshot);
    expect(projectStored(projectId)).toBeNull();
    expect(listener).not.toHaveBeenCalled();

    unsubscribe();
  });

  it("обновляет snapshot из custom event только целевого проекта", () => {
    const projectA = nextProjectId();
    const projectB = nextProjectId();
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubscribeA = subscribeCardDisplay(projectA, listenerA);
    const unsubscribeB = subscribeCardDisplay(projectB, listenerB);

    window.localStorage.setItem(
      cardDisplayStorageKey(projectA),
      JSON.stringify({ priority: false, due: false, subtasks: true }),
    );
    window.dispatchEvent(new CustomEvent(CARD_DISPLAY_EVENT, { detail: { projectId: projectA } }));

    expect(getCardDisplaySnapshot(projectA)).toEqual({
      priority: false,
      due: false,
      subtasks: true,
      showCheckbox: true,
    });
    expect(getCardDisplaySnapshot(projectB)).toEqual(CARD_DISPLAY_DEFAULT);
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);

    unsubscribeA();
    unsubscribeB();
  });

  it("обновляет snapshot из storage event отдельного проекта", () => {
    const projectA = nextProjectId();
    const projectB = nextProjectId();

    getCardDisplaySnapshot(projectA);
    getCardDisplaySnapshot(projectB);

    const value = JSON.stringify({
      priority: true,
      due: false,
      subtasks: false,
      showCheckbox: true,
    });

    window.localStorage.setItem(cardDisplayStorageKey(projectA), value);
    window.dispatchEvent(
      new StorageEvent("storage", { key: cardDisplayStorageKey(projectA), newValue: value }),
    );

    expect(getCardDisplaySnapshot(projectA)).toEqual({
      priority: true,
      due: false,
      subtasks: false,
      showCheckbox: true,
    });
    expect(getCardDisplaySnapshot(projectB)).toEqual(CARD_DISPLAY_DEFAULT);
  });

  it("legacy-событие обновляет только проекты без собственной записи", () => {
    const projectA = nextProjectId();
    const projectB = nextProjectId();

    getCardDisplaySnapshot(projectA);
    setCardDisplay(projectB, {
      priority: false,
      due: false,
      subtasks: false,
      showCheckbox: false,
    });

    const legacy = JSON.stringify({ priority: false, due: true, subtasks: false });

    window.localStorage.setItem(CARD_DISPLAY_STORAGE_KEY, legacy);
    window.dispatchEvent(
      new StorageEvent("storage", { key: CARD_DISPLAY_STORAGE_KEY, newValue: legacy }),
    );

    // A не имеет своей записи и получает legacy-значение.
    expect(getCardDisplaySnapshot(projectA)).toEqual({
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: true,
    });
    // B уже имеет project-specific запись и legacy его не меняет.
    expect(getCardDisplaySnapshot(projectB)).toEqual({
      priority: false,
      due: false,
      subtasks: false,
      showCheckbox: false,
    });
  });

  it("не теряет значения при переходе A → B → A", () => {
    const projectA = nextProjectId();
    const projectB = nextProjectId();

    setCardDisplay(projectA, {
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: false,
    });
    setCardDisplay(projectB, {
      priority: true,
      due: false,
      subtasks: false,
      showCheckbox: true,
    });

    expect(getCardDisplaySnapshot(projectA)).toEqual({
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: false,
    });
    expect(getCardDisplaySnapshot(projectB)).toEqual({
      priority: true,
      due: false,
      subtasks: false,
      showCheckbox: true,
    });
  });
});
