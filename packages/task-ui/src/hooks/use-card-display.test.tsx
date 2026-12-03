import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CARD_DISPLAY_DEFAULT,
  CARD_DISPLAY_EVENT,
  cardDisplayStorageKey,
  setCardDisplay,
} from "../card-display.ts";
import { useCardDisplay } from "./use-card-display.ts";

let projectSequence = 0;

function nextProjectId(): string {
  projectSequence += 1;

  return `hook-project-${String(projectSequence)}`;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("useCardDisplay", () => {
  it("начинает с defaults и обновляется после setCardDisplay своего проекта", () => {
    const projectId = nextProjectId();
    const { result } = renderHook(() => useCardDisplay(projectId));

    expect(result.current).toEqual(CARD_DISPLAY_DEFAULT);

    act(() => {
      setCardDisplay(projectId, {
        priority: false,
        due: true,
        subtasks: false,
        showCheckbox: false,
      });
    });

    expect(result.current).toEqual({
      priority: false,
      due: true,
      subtasks: false,
      showCheckbox: false,
    });
  });

  it("реагирует на custom event и storage своего проекта, не смешивая проекты", () => {
    const projectA = nextProjectId();
    const projectB = nextProjectId();
    const { result } = renderHook(({ projectId }) => useCardDisplay(projectId), {
      initialProps: { projectId: projectA },
    });

    act(() => {
      window.localStorage.setItem(
        cardDisplayStorageKey(projectA),
        JSON.stringify({ priority: false, due: false, subtasks: true }),
      );
      window.dispatchEvent(
        new CustomEvent(CARD_DISPLAY_EVENT, { detail: { projectId: projectA } }),
      );
    });

    expect(result.current).toEqual({
      priority: false,
      due: false,
      subtasks: true,
      showCheckbox: true,
    });

    const value = JSON.stringify({
      priority: true,
      due: false,
      subtasks: false,
      showCheckbox: true,
    });

    act(() => {
      window.localStorage.setItem(cardDisplayStorageKey(projectB), value);
      window.dispatchEvent(
        new StorageEvent("storage", { key: cardDisplayStorageKey(projectB), newValue: value }),
      );
    });

    // Storage-событие чужого проекта не меняет текущий.
    expect(result.current).toEqual({
      priority: false,
      due: false,
      subtasks: true,
      showCheckbox: true,
    });

    act(() => {
      window.localStorage.setItem(cardDisplayStorageKey(projectA), value);
      window.dispatchEvent(
        new StorageEvent("storage", { key: cardDisplayStorageKey(projectA), newValue: value }),
      );
    });

    expect(result.current).toEqual({
      priority: true,
      due: false,
      subtasks: false,
      showCheckbox: true,
    });
  });
});
