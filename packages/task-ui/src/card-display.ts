/**
 * Настройки полей карточки канбана, сохранённые в текущем браузере.
 *
 * Значения независимы для каждого проекта: project-specific запись живёт под
 * `kanbaner.ui.cardDisplay.<projectId>`, а прежний глобальный ключ
 * `kanbaner.ui.cardDisplay` используется только как fallback, пока для проекта
 * ещё нет собственной записи.
 *
 * Модуль не зависит от React и DOM-фреймворка: значение читается из
 * `localStorage`, нормализуется в строгий boolean-контракт и кэшируется по
 * проекту. `useSyncExternalStore` получает стабильный snapshot, поэтому
 * подписка не вызывает бесконечный rerender и не смешивает проекты.
 */

export const CARD_DISPLAY_STORAGE_KEY = "kanbaner.ui.cardDisplay";
export const CARD_DISPLAY_EVENT = "kanbaner:card-display-changed";

export interface CardDisplaySettings {
  readonly priority: boolean;
  readonly due: boolean;
  readonly subtasks: boolean;
  readonly showCheckbox: boolean;
}

/** По умолчанию показываются все поля — существующий вид карточки не меняется. */
export const CARD_DISPLAY_DEFAULT: CardDisplaySettings = Object.freeze({
  priority: true,
  due: true,
  subtasks: true,
  showCheckbox: true,
});

type StorageReader = Pick<Storage, "getItem"> | null;
type StorageWriter = Pick<Storage, "setItem"> | null;

interface CardDisplayEventDetail {
  readonly projectId: string;
  readonly settings?: CardDisplaySettings;
}

/** Ключ project-specific записи; legacy-ключ остаётся глобальным fallback. */
export function cardDisplayStorageKey(projectId: string): string {
  return `${CARD_DISPLAY_STORAGE_KEY}.${projectId}`;
}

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
 * строк/чисел в истинность. Новое поле `showCheckbox` в старых legacy-записях
 * отсутствует и поэтому нормализуется как `true`.
 */
export function normalizeCardDisplay(raw: unknown): CardDisplaySettings {
  if (!isRecord(raw)) {
    return CARD_DISPLAY_DEFAULT;
  }

  return {
    priority: typeof raw.priority === "boolean" ? raw.priority : true,
    due: typeof raw.due === "boolean" ? raw.due : true,
    subtasks: typeof raw.subtasks === "boolean" ? raw.subtasks : true,
    showCheckbox: typeof raw.showCheckbox === "boolean" ? raw.showCheckbox : true,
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
    left.priority === right.priority &&
    left.due === right.due &&
    left.subtasks === right.subtasks &&
    left.showCheckbox === right.showCheckbox
  );
}

function hasProjectRecord(projectId: string, storage: StorageReader): boolean {
  try {
    const raw = storage?.getItem(cardDisplayStorageKey(projectId));

    return raw !== null && raw !== undefined && raw.length > 0;
  } catch {
    return false;
  }
}

/**
 * Читает настройки проекта. При наличии project-specific записи legacy-ключ
 * игнорируется; иначе применяется глобальное значение как fallback.
 */
export function readStoredCardDisplay(
  projectId: string,
  storage: StorageReader = safeStorage(),
): CardDisplaySettings {
  try {
    const projectRaw = storage?.getItem(cardDisplayStorageKey(projectId));

    if (projectRaw !== null && projectRaw !== undefined && projectRaw.length > 0) {
      return parseStored(projectRaw);
    }

    return parseStored(storage?.getItem(CARD_DISPLAY_STORAGE_KEY));
  } catch {
    return CARD_DISPLAY_DEFAULT;
  }
}

/** Пишет только project-specific запись; legacy-ключ не перезаписывается. */
export function persistCardDisplay(
  projectId: string,
  settings: CardDisplaySettings,
  storage: StorageWriter = safeStorage(),
): void {
  try {
    storage?.setItem(cardDisplayStorageKey(projectId), JSON.stringify(settings));
  } catch {
    // Приватный режим и квоты не отменяют применение настроек в текущей сессии.
  }
}

const snapshots = new Map<string, CardDisplaySettings>();
const listeners = new Set<() => void>();
let listenersBound = false;

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/**
 * Перечитывает project-specific snapshot и сохраняет identity, если значение
 * не изменилось. Это важно для `useSyncExternalStore`: стабильный snapshot не
 * вызывает лишний rerender.
 */
function refreshProjectSnapshot(projectId: string): void {
  const previous = snapshots.get(projectId);
  const next = readStoredCardDisplay(projectId);

  if (previous === undefined || !equalSettings(previous, next)) {
    snapshots.set(projectId, next);
  }
}

function handleStorage(event: StorageEvent): void {
  if (event.key === null) {
    for (const projectId of [...snapshots.keys()]) {
      refreshProjectSnapshot(projectId);
    }
  } else if (event.key === CARD_DISPLAY_STORAGE_KEY) {
    // Legacy-значение меняет только проекты, у которых ещё нет собственной
    // записи. Project-specific настройки не должны «протечь» из старого ключа.
    for (const projectId of [...snapshots.keys()]) {
      if (!hasProjectRecord(projectId, safeStorage())) {
        refreshProjectSnapshot(projectId);
      }
    }
  } else if (event.key.startsWith(`${CARD_DISPLAY_STORAGE_KEY}.`)) {
    const projectId = event.key.slice(CARD_DISPLAY_STORAGE_KEY.length + 1);

    refreshProjectSnapshot(projectId);
  } else {
    return;
  }

  notify();
}

function handleCustomEvent(event: Event): void {
  const detail = event instanceof CustomEvent ? event.detail : null;

  if (isRecord(detail) && typeof detail.projectId === "string") {
    const detailSettings = detail.settings;

    if (isRecord(detailSettings)) {
      const projectId = detail.projectId;
      const previous = snapshots.get(projectId);
      const next = normalizeCardDisplay(detailSettings);

      if (previous === undefined || !equalSettings(previous, next)) {
        snapshots.set(projectId, next);
      }
    } else {
      refreshProjectSnapshot(detail.projectId);
    }
  } else {
    for (const projectId of [...snapshots.keys()]) {
      refreshProjectSnapshot(projectId);
    }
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

/** Стабильный per-project snapshot для `useSyncExternalStore` в браузере. */
export function getCardDisplaySnapshot(projectId: string): CardDisplaySettings {
  const cached = snapshots.get(projectId);

  if (cached !== undefined) {
    return cached;
  }

  const next = readStoredCardDisplay(projectId);

  snapshots.set(projectId, next);

  return next;
}

/** Snapshot для server render и hydration: существующий вид по умолчанию. */
export function getServerCardDisplaySnapshot(): CardDisplaySettings {
  return CARD_DISPLAY_DEFAULT;
}

export function subscribeCardDisplay(projectId: string, listener: () => void): () => void {
  const firstSubscriber = !listenersBound;

  bindListeners();
  listeners.add(listener);

  // Первый подписчик мог появиться после изменения storage в другой вкладке.
  if (firstSubscriber) {
    refreshProjectSnapshot(projectId);
  }

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Сохраняет настройки проекта и уведомляет текущую вкладку custom event-ом, а
 * другие вкладки — штатным `storage`-событием браузера. Legacy-ключ не
 * затрагивается: после первой project-specific записи глобальное значение
 * больше не влияет на проект.
 */
export function setCardDisplay(projectId: string, next: CardDisplaySettings): void {
  const normalized = normalizeCardDisplay(next);
  const previous = getCardDisplaySnapshot(projectId);

  if (equalSettings(normalized, previous)) {
    return;
  }

  snapshots.set(projectId, normalized);
  persistCardDisplay(projectId, normalized);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<CardDisplayEventDetail>(CARD_DISPLAY_EVENT, {
        detail: { projectId, settings: normalized },
      }),
    );
  } else {
    notify();
  }
}
