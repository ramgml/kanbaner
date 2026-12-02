"use client";

import { isOpenCodeAdmittedTurnID, isOpenCodeTurnID } from "./types.ts";

export const OPENCODE_ACTIVE_TURN_KEY = "kanbaner.opencode.activeTurn.v1";
export const ACTIVE_TURN_VERSION = 1;
/** Reload-recovery живёт в текущей вкладке; сутки ограничивают случайный stale. */
export const ACTIVE_TURN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SESSION_ID_MAX_LENGTH = 128;
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/u;

/**
 * Минимальная запись активного хода. Текст prompt, вложения, base64, ошибки и
 * model сюда не попадают: после reload canonical итог приходит только из status GET.
 */
export interface StoredActiveTurn {
  readonly sessionID: string;
  readonly turnID: string;
  readonly admittedTurnID: string | null;
  readonly startedAt: number;
}

function browserSessionStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    // Полностью заблокированный sessionStorage не должен ломать панель.
    return null;
  }
}

function readItem(key: string): string | null {
  const storage = browserSessionStorage();
  if (storage === null) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string): void {
  const storage = browserSessionStorage();
  if (storage === null) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Quota/SecurityError: активный ход остаётся только в памяти компонента.
  }
}

function removeItem(key: string): void {
  const storage = browserSessionStorage();
  if (storage === null) return;
  try {
    storage.removeItem(key);
  } catch {
    // Storage недоступен; удалять нечего.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSessionID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= SESSION_ID_MAX_LENGTH &&
    !CONTROL_CHARACTER.test(value)
  );
}

function isStartedAt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isFresh(record: StoredActiveTurn, now: number): boolean {
  const age = now - record.startedAt;
  return age >= 0 && age <= ACTIVE_TURN_MAX_AGE_MS;
}

function parseActiveTurn(raw: string | null, now: number): StoredActiveTurn | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== ACTIVE_TURN_VERSION) return null;
  const { sessionID, turnID, admittedTurnID, startedAt } = parsed;
  if (!isSessionID(sessionID) || !isOpenCodeTurnID(turnID) || !isStartedAt(startedAt)) {
    return null;
  }
  if (admittedTurnID !== null && !isOpenCodeAdmittedTurnID(admittedTurnID)) return null;
  const record: StoredActiveTurn = { sessionID, turnID, admittedTurnID, startedAt };
  return isFresh(record, now) ? record : null;
}

/**
 * Best-effort чтение. Невалидный формат/version, stale-время и заблокированный
 * storage дают null и не превращаются в ошибку панели.
 */
export function readActiveTurn(now = Date.now()): StoredActiveTurn | null {
  return parseActiveTurn(readItem(OPENCODE_ACTIVE_TURN_KEY), now);
}

/**
 * Запись валидируется до storage: только стабильные ID и timestamp. Один
 * активный ход на вкладку; новая запись заменяет предыдущую.
 */
export function writeActiveTurn(record: StoredActiveTurn): void {
  if (
    !isSessionID(record.sessionID) ||
    !isOpenCodeTurnID(record.turnID) ||
    !isStartedAt(record.startedAt) ||
    (record.admittedTurnID !== null && !isOpenCodeAdmittedTurnID(record.admittedTurnID))
  ) {
    return;
  }
  writeItem(
    OPENCODE_ACTIVE_TURN_KEY,
    JSON.stringify({
      v: ACTIVE_TURN_VERSION,
      sessionID: record.sessionID,
      turnID: record.turnID,
      admittedTurnID: record.admittedTurnID,
      startedAt: record.startedAt,
    }),
  );
}

/**
 * Обновляет admitted ID только у всё ещё той же записи. Позднее stream-событие
 * после terminal или после нового хода не должно воскресить старый turn.
 */
export function updateActiveTurnAdmitted(
  sessionID: string,
  turnID: string,
  admittedTurnID: string | null,
): void {
  const current = readActiveTurn();
  if (current === null || current.sessionID !== sessionID || current.turnID !== turnID) return;
  if (admittedTurnID !== null && !isOpenCodeAdmittedTurnID(admittedTurnID)) return;
  writeActiveTurn({ ...current, admittedTurnID });
}

/** Безусловная очистка: terminal, 404 восстановленной сессии или stale-запись. */
export function clearActiveTurn(): void {
  removeItem(OPENCODE_ACTIVE_TURN_KEY);
}

/**
 * Условная очистка. Async recovery/stream из прошлого generation не должен
 * удалить запись нового активного хода в той же вкладке.
 */
export function clearActiveTurnFor(sessionID: string, turnID: string): void {
  const current = readActiveTurn();
  if (current === null) return;
  if (current.sessionID !== sessionID || current.turnID !== turnID) return;
  clearActiveTurn();
}
