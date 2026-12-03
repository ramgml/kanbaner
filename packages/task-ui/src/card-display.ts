/**
 * Настройки полей карточки канбана, сохранённые в текущем браузере.
 *
 * Модуль не зависит от React и DOM-фреймворка: значение читается из
 * `localStorage`, нормализуется в строгий boolean-контракт и кэшируется.
 * `useSyncExternalStore` получает стабильный snapshot, поэтому подписка не
 * вызывает бесконечный rerender.
 */

export const CARD_DISPLAY_STORAGE_KEY = "kanbaner.ui.cardDisplay";
export const CARD_DISPLAY_EVENT = "kanbaner:card-display-changed";

export interface CardDisplaySettings {
  readonly priority: boolean;
  readonly due: boolean;
  readonly subtasks: boolean;
}

/** По умолчанию показываются все поля — существующий вид карточки не меняется. */
export const CARD_DISPLAY_DEFAULT: CardDisplaySettings = Object.freeze({
  priority: true,
  due: true,
  subtasks: true,
});

type StorageReader = Pick<Storage, "getItem"> | null;
type StorageWriter = Pick<Storage, "setItem"> | null;

function safeStorage(): Storage | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Строгая нормализация: поле принимается только как настоящий boolean.
 * Отсутствующее или испорченное поле означает default `true`, без coercion
 * строк/чисел в истинность.
 */
export function normalizeCardDisplay(raw: unknown): CardDisplaySettings {
  if (!isRecord(raw)) {
    return CARD_DISPLAY_DEFAULT;
  }

  return {
    priority: typeof raw.priority === "boolean" ? raw.priority : true,
    due: typeof raw.due === "boolean" ? raw.due : true,
    subtasks: typeof raw.subtasks === "boolean" ? raw.subtasks : true,
  };
}

function parseStored(raw: string | null | undefined): CardDisplaySettings {
  if (raw === null || raw === undefined || raw.length === 0) {
    return CARD_DISPLAY_DEFAULT;
  }

  try {
    return normalizeCardDisplay(JSON.parse(raw) as unknown);
  } catch {
    return CARD_DISPLAY_DEFAULT;
  }
}

function equalSettings(left: CardDisplaySettings, right: CardDisplaySettings): boolean {
  return (
    left.priority === right.priority && left.due === right.due && left.subtasks === right.subtasks
  );
}

export function readStoredCardDisplay(storage: StorageReader = safeStorage()): CardDisplaySettings {
  try {
    return parseStored(storage?.getItem(CARD_DISPLAY_STORAGE_KEY));
  } catch {
    return CARD_DISPLAY_DEFAULT;
  }
}

export function persistCardDisplay(
  settings: CardDisplaySettings,
  storage: StorageWriter = safeStorage(),
): void {
  try {
    storage?.setItem(CARD_DISPLAY_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Приватный режим и квоты не отменяют применение настроек в текущей сессии.
  }
}

let cachedSnapshot: CardDisplaySettings = CARD_DISPLAY_DEFAULT;
const listeners = new Set<() => void>();
let listenersBound = false;

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function handleStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== CARD_DISPLAY_STORAGE_KEY) {
    return;
  }

  cachedSnapshot = readStoredCardDisplay();
  notify();
}

function handleCustomEvent(event: Event): void {
  if (event instanceof CustomEvent && isRecord(event.detail)) {
    cachedSnapshot = normalizeCardDisplay(event.detail);
  } else {
    cachedSnapshot = readStoredCardDisplay();
  }

  notify();
}

function bindListeners(): void {
  if (listenersBound || typeof window === "undefined") {
    return;
  }

  listenersBound = true;
  window.addEventListener("storage", handleStorage);
  window.addEventListener(CARD_DISPLAY_EVENT, handleCustomEvent);
}

/** Стабильный snapshot для `useSyncExternalStore` в браузере. */
export function getCardDisplaySnapshot(): CardDisplaySettings {
  return cachedSnapshot;
}

/** Snapshot для server render и hydration: существующий вид по умолчанию. */
export function getServerCardDisplaySnapshot(): CardDisplaySettings {
  return CARD_DISPLAY_DEFAULT;
}

export function subscribeCardDisplay(listener: () => void): () => void {
  const firstSubscriber = !listenersBound;

  bindListeners();
  listeners.add(listener);

  // Первый подписчик мог появиться после изменения storage в другой вкладке.
  if (firstSubscriber) {
    cachedSnapshot = readStoredCardDisplay();
  }

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Сохраняет настройки и уведомляет текущую вкладку custom event-ом, а другие
 * вкладки — штатным `storage`-событием браузера.
 */
export function setCardDisplay(next: CardDisplaySettings): void {
  const normalized = normalizeCardDisplay(next);

  if (equalSettings(normalized, cachedSnapshot)) {
    return;
  }

  cachedSnapshot = normalized;
  persistCardDisplay(normalized);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<CardDisplaySettings>(CARD_DISPLAY_EVENT, { detail: normalized }),
    );
  } else {
    notify();
  }
}
