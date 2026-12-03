import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CARD_DISPLAY_DEFAULT,
  CARD_DISPLAY_STORAGE_KEY,
  readStoredCardDisplay,
  setCardDisplay,
  subscribeCardDisplay,
} from "@kanbaner/task-ui";

import { CardDisplaySetting } from "./card-display-setting";

function storedSettings(): unknown {
  return JSON.parse(window.localStorage.getItem(CARD_DISPLAY_STORAGE_KEY) ?? "null");
}

beforeEach(() => {
  window.localStorage.clear();
  setCardDisplay(CARD_DISPLAY_DEFAULT);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  setCardDisplay(CARD_DISPLAY_DEFAULT);
});

describe("CardDisplaySetting", () => {
  it("показывает три включённых переключателя и сохраняет каждое изменение сразу", () => {
    render(<CardDisplaySetting />);

    const priority = screen.getByRole("switch", { name: "Приоритет" });
    const due = screen.getByRole("switch", { name: "Срок" });
    const subtasks = screen.getByRole("switch", { name: "Подзадачи" });

    expect(priority).toBeChecked();
    expect(due).toBeChecked();
    expect(subtasks).toBeChecked();
    expect(screen.getByText("Применяется сразу и сохраняется в этом браузере.")).toBeVisible();

    fireEvent.click(priority);

    expect(priority).not.toBeChecked();
    expect(storedSettings()).toEqual({ priority: false, due: true, subtasks: true });
    expect(readStoredCardDisplay()).toEqual({ priority: false, due: true, subtasks: true });

    fireEvent.click(due);

    expect(due).not.toBeChecked();
    expect(storedSettings()).toEqual({ priority: false, due: false, subtasks: true });

    fireEvent.click(subtasks);

    expect(subtasks).not.toBeChecked();
    expect(storedSettings()).toEqual({ priority: false, due: false, subtasks: false });

    fireEvent.click(priority);

    expect(priority).toBeChecked();
    expect(storedSettings()).toEqual({ priority: true, due: false, subtasks: false });
  });

  it("читает значения, сохранённые другой вкладкой", () => {
    const unsubscribe = subscribeCardDisplay(() => {});
    const stored = JSON.stringify({ priority: false, due: true, subtasks: false });

    window.localStorage.setItem(CARD_DISPLAY_STORAGE_KEY, stored);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: CARD_DISPLAY_STORAGE_KEY,
        newValue: stored,
      }),
    );

    render(<CardDisplaySetting />);

    expect(screen.getByRole("switch", { name: "Приоритет" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Срок" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Подзадачи" })).not.toBeChecked();

    unsubscribe();
  });
});
