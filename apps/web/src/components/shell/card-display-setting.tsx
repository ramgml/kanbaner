"use client";

import { useId } from "react";

import { setCardDisplay, useCardDisplay, type CardDisplaySettings } from "@kanbaner/task-ui";

import { Switch } from "../ui/switch";

const CARD_DISPLAY_FIELDS: ReadonlyArray<{
  readonly key: keyof CardDisplaySettings;
  readonly label: string;
}> = [
  { key: "priority", label: "Приоритет" },
  { key: "due", label: "Срок" },
  { key: "subtasks", label: "Подзадачи" },
];

/**
 * Три независимых переключателя полей карточки.
 *
 * Настройки общие для доски и сохраняются в localStorage текущего браузера.
 * Компонент client-only: страница `/settings` остаётся server component.
 */
export function CardDisplaySetting() {
  const idPrefix = useId();
  const display = useCardDisplay();

  const update = (key: keyof CardDisplaySettings, value: boolean): void => {
    setCardDisplay({ ...display, [key]: value });
  };

  return (
    <div data-testid="card-display-setting" className="flex flex-col gap-3">
      {CARD_DISPLAY_FIELDS.map((field) => {
        const id = `${idPrefix}-${field.key}`;

        return (
          <div key={field.key} className="flex items-center justify-between gap-4">
            <label htmlFor={id} className="text-sm font-medium">
              {field.label}
            </label>
            <Switch
              id={id}
              aria-label={field.label}
              checked={display[field.key]}
              onCheckedChange={(checked) => {
                update(field.key, checked);
              }}
            />
          </div>
        );
      })}
      <p className="text-sm text-muted-foreground">
        Применяется сразу и сохраняется в этом браузере.
      </p>
    </div>
  );
}
