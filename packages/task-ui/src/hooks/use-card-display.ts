"use client";

import { useSyncExternalStore } from "react";

import {
  getCardDisplaySnapshot,
  getServerCardDisplaySnapshot,
  subscribeCardDisplay,
  type CardDisplaySettings,
} from "../card-display.ts";

/**
 * Настройки полей карточки с синхронизацией между вкладками и стабильным
 * snapshot-ом. Server snapshot совпадает с defaults, чтобы hydration не
 * зависела от localStorage.
 */
export function useCardDisplay(): CardDisplaySettings {
  return useSyncExternalStore(
    subscribeCardDisplay,
    getCardDisplaySnapshot,
    getServerCardDisplaySnapshot,
  );
}
