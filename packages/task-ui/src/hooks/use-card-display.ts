"use client";

import { useCallback, useSyncExternalStore } from "react";

import {
  getCardDisplaySnapshot,
  getServerCardDisplaySnapshot,
  subscribeCardDisplay,
  type CardDisplaySettings,
} from "../card-display.ts";

/**
 * Настройки полей карточки проекта с синхронизацией между вкладками и
 * стабильным per-project snapshot-ом. Server snapshot совпадает с defaults,
 * чтобы hydration не зависела от localStorage.
 */
export function useCardDisplay(projectId: string): CardDisplaySettings {
  const subscribe = useCallback(
    (listener: () => void) => subscribeCardDisplay(projectId, listener),
    [projectId],
  );
  const getSnapshot = useCallback(() => getCardDisplaySnapshot(projectId), [projectId]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerCardDisplaySnapshot);
}
