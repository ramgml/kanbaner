import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CARD_DISPLAY_DEFAULT,
  CARD_DISPLAY_EVENT,
  CARD_DISPLAY_STORAGE_KEY,
  setCardDisplay,
} from "../card-display.ts";
import { useCardDisplay } from "./use-card-display.ts";

beforeEach(() => {
  window.localStorage.clear();
  setCardDisplay(CARD_DISPLAY_DEFAULT);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  setCardDisplay(CARD_DISPLAY_DEFAULT);
});

describe("useCardDisplay", () => {
  it("начинает с defaults и обновляется после setCardDisplay", () => {
    const { result } = renderHook(() => useCardDisplay());

    expect(result.current).toEqual(CARD_DISPLAY_DEFAULT);

    act(() => {
      setCardDisplay({ priority: false, due: true, subtasks: false });
    });

    expect(result.current).toEqual({ priority: false, due: true, subtasks: false });
  });

  it("реагирует на custom event и storage другой вкладки", () => {
    const { result } = renderHook(() => useCardDisplay());

    act(() => {
      window.localStorage.setItem(
        CARD_DISPLAY_STORAGE_KEY,
        JSON.stringify({ priority: false, due: false, subtasks: true }),
      );
      window.dispatchEvent(new Event(CARD_DISPLAY_EVENT));
    });

    expect(result.current).toEqual({ priority: false, due: false, subtasks: true });

    act(() => {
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
    });

    expect(result.current).toEqual({ priority: true, due: false, subtasks: false });
  });
});
