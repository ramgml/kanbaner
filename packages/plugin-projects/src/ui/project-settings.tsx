"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, Check, GripVertical, Plus, Settings, X } from "lucide-react";

import type { JsonValue } from "@kanbaner/plugin-sdk";
import {
  MAX_TITLE_LENGTH,
  TASKS_COMMAND_IDS,
  TASKS_QUERY_IDS,
  type BoardColor,
  type ColumnMutationOutput,
  type Project,
  type ProjectListOutput,
  type ProjectMutationOutput,
  type TaskColumn,
  type TaskColumnType,
} from "@kanbaner/plugin-tasks/contract";
import {
  LoadingState,
  ModalDialog,
  setCardDisplay,
  useCardDisplay,
  type CardDisplaySettings,
  type UiOperationInvoker,
} from "@kanbaner/task-ui";

import {
  BOARD_COLOR_OPTIONS,
  boardColorSwatchClassName,
  resolveBoardColor,
} from "./board-colors.ts";
import { fetchProjectColumns } from "./load-columns.ts";
import {
  PROJECT_VERSION_CONFLICT_MESSAGE,
  PROJECT_VERSION_REFRESH_FAILED_MESSAGE,
  errorMessage,
  invokeJson,
  isVersionConflict,
} from "./operations.ts";
import { bumpProjectsRevision } from "./workspace.ts";

/** Те же границы страниц, что и у `useProjectsData`. */
const PROJECT_PAGE_SIZE = 200;
const MAX_PROJECT_PAGES = 100;

const COLUMN_VERSION_CONFLICT_MESSAGE =
  "Колонка уже изменена в другом месте. Список обновлён — проверьте название или порядок и повторите действие.";
const COLUMN_REFRESH_FAILED_MESSAGE =
  "Команда выполнена, но список колонок не обновлён. Проверьте соединение и повторите загрузку.";
const CREATE_COLUMNS_REFRESH_FAILED_MESSAGE =
  "Колонка добавлена, но список колонок не обновлён. Повторите загрузку списка — создавать колонку повторно не нужно.";
const CREATE_COLUMNS_REFRESH_RETRY_FAILED_MESSAGE =
  "Список колонок всё ещё не обновлён. Повторите загрузку — создавать колонку повторно не нужно.";
const PROJECT_COLOR_VERSION_CONFLICT_MESSAGE =
  "Проект уже изменён в другом месте. Цвет не сохранён — версия обновлена, выберите цвет снова.";
const PROJECT_COLOR_VERSION_REFRESH_FAILED_MESSAGE =
  "Проект изменён в другом месте, но обновить версию не удалось. Проверьте соединение и повторите.";

type ColumnsRefreshResult =
  | { readonly kind: "ok"; readonly columns: readonly TaskColumn[] }
  | { readonly kind: "stale" }
  | { readonly kind: "error" };

/** Сколько нужно сдвинуть указатель, чтобы начать перетаскивание строки. */
const DRAG_THRESHOLD = 8;

/**
 * Browser-local переключатели полей карточки. Порядок фиксирован, ключи
 * совпадают с полями `CardDisplaySettings`, а сохранение идёт в
 * project-specific запись без доменной команды `project.update`.
 */
const CARD_DISPLAY_TOGGLES: readonly {
  readonly key: keyof CardDisplaySettings;
  readonly label: string;
  readonly hint: string;
}[] = [
  { key: "priority", label: "Приоритет", hint: "Иконка приоритета на карточке" },
  { key: "due", label: "Срок", hint: "Иконка срока выполнения" },
  { key: "subtasks", label: "Подзадачи", hint: "Число подзадач на карточке" },
  { key: "showCheckbox", label: "Галочка выбора", hint: "Массовый выбор задач на доске" },
];

const actionButtonClass =
  "inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 xl:min-h-8";

const primaryButtonClass =
  "inline-flex min-h-10 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 xl:min-h-8";

const inputClass =
  "h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 xl:h-8";

/**
 * Читает актуальный снапшот проекта через публичный `project.list`.
 *
 * После `VERSION_CONFLICT` нельзя разрешать повторную отправку на старой
 * версии. Если снапшот не найден, вызывающая сторона показывает отдельную
 * ошибку refresh и оставляет ввод пользователя.
 */
async function loadCurrentProject(
  invoke: UiOperationInvoker,
  projectId: string,
): Promise<Project | null> {
  let offset = 0;

  for (let page = 0; page < MAX_PROJECT_PAGES; page += 1) {
    const data = await invokeJson<ProjectListOutput>(invoke, TASKS_QUERY_IDS.projectList, {
      limit: PROJECT_PAGE_SIZE,
      offset,
    } as unknown as JsonValue);
    const found = data.items.find((candidate) => candidate.id === projectId);

    if (found !== undefined) {
      return found;
    }

    if (
      data.nextOffset === null ||
      data.items.length === 0 ||
      data.nextOffset <= offset ||
      data.nextOffset >= data.total
    ) {
      break;
    }

    offset = data.nextOffset;
  }

  return null;
}

/** Переставляет элемент массива на целевой индекс итогового порядка. */
export function reorderColumnEntries(
  columns: readonly TaskColumn[],
  columnId: string,
  targetIndex: number,
): readonly TaskColumn[] {
  const currentIndex = columns.findIndex((column) => column.id === columnId);

  if (currentIndex === -1) {
    return columns;
  }

  const next = columns.filter((column) => column.id !== columnId);
  const index = Math.max(0, Math.min(targetIndex, next.length));

  next.splice(index, 0, columns[currentIndex] as TaskColumn);

  return next;
}

/** Восстанавливает снимок порядка, сохраняя актуальные данные версий. */
export function restoreColumnOrderEntries(
  columns: readonly TaskColumn[],
  snapshotIds: readonly string[],
): readonly TaskColumn[] {
  const byId = new Map(columns.map((column) => [column.id, column]));
  const restored: TaskColumn[] = [];

  for (const id of snapshotIds) {
    const column = byId.get(id);

    if (column !== undefined) {
      restored.push(column);
      byId.delete(id);
    }
  }

  for (const column of columns) {
    if (byId.has(column.id)) {
      restored.push(column);
      byId.delete(column.id);
    }
  }

  return restored;
}

export interface ProjectSettingsButtonProps {
  readonly invoke: UiOperationInvoker;
  readonly project: Project;
  /** Уведомляет представление об успешном `project.update`. */
  readonly onProjectUpdated?: (() => void) | undefined;
  /** Уведомляет представление об успешном `column.update`/`column.move`. */
  readonly onColumnsChanged?: (() => void) | undefined;
}

/**
 * Кнопка «Настроить» и модалка «Настройки доски».
 *
 * Название проекта, создание и каждая колонка сохраняются независимо
 * существующими командами `project.update`, `column.create`, `column.update`
 * и `column.move`. Общего пакетного сохранения нет: каждая операция имеет
 * собственный pending, актуальный `expectedVersion` и awaited refresh.
 * Новая колонка всегда дописывается в конец порядка; порядок существующих
 * меняется drag handle или кнопками выше/ниже. Удаление и смена типа
 * существующих колонок здесь по-прежнему недоступны.
 */
export function ProjectSettingsButton({
  invoke,
  project,
  onProjectUpdated,
  onColumnsChanged,
}: ProjectSettingsButtonProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [projectTitle, setProjectTitle] = useState(project.title);
  const [savedProjectTitle, setSavedProjectTitle] = useState(project.title);
  const [projectValidation, setProjectValidation] = useState<string | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [projectNotice, setProjectNotice] = useState<string | null>(null);
  const [projectSubmitting, setProjectSubmitting] = useState(false);
  const [projectRefreshing, setProjectRefreshing] = useState(false);
  const [projectColor, setProjectColor] = useState<BoardColor>("default");
  const [savedProjectColor, setSavedProjectColor] = useState<BoardColor>("default");
  const [projectColorSubmitting, setProjectColorSubmitting] = useState(false);
  const [projectColorError, setProjectColorError] = useState<string | null>(null);
  const [projectColorNotice, setProjectColorNotice] = useState<string | null>(null);

  const [columns, setColumns] = useState<readonly TaskColumn[]>([]);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [columnPending, setColumnPending] = useState<ReadonlySet<string>>(() => new Set());
  const [columnErrors, setColumnErrors] = useState<Readonly<Record<string, string | null>>>({});
  const [columnNotices, setColumnNotices] = useState<Readonly<Record<string, string | null>>>({});

  const [createTitle, setCreateTitle] = useState("");
  const [createType, setCreateType] = useState<TaskColumnType>("open");
  const [createValidation, setCreateValidation] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createNotice, setCreateNotice] = useState<string | null>(null);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [columnsRefreshError, setColumnsRefreshError] = useState<string | null>(null);
  const [columnsRefreshing, setColumnsRefreshing] = useState(false);
  const [createFocusRequest, setCreateFocusRequest] = useState(0);
  const [draggingColumnId, setDraggingColumnId] = useState<string | null>(null);
  const [reorderPending, setReorderPending] = useState(false);
  const [movingColumnId, setMovingColumnId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<{
    readonly columnId: string;
    readonly after: boolean;
  } | null>(null);

  const [dirtyConfirm, setDirtyConfirm] = useState(false);
  const [projectFocusRequest, setProjectFocusRequest] = useState(0);

  // Отображение карточки живёт только в localStorage этого проекта: смена
  // переключателя не делает доменную форму dirty и не шлёт project.update.
  const cardDisplay = useCardDisplay(project.id);

  const projectVersionRef = useRef(project.version);
  const projectGuardRef = useRef(false);
  const projectColorGuardRef = useRef(false);
  const projectOperationRef = useRef(0);
  /**
   * Монотонный владелец color-операции: устаревший finally не должен снимать
   * guard операции, начатой после close → reopen или смены проекта.
   */
  const projectColorOperationRef = useRef(0);
  /** Актуальные draft/snapshot без ожидания React state в async-ответах. */
  const projectTitleDraftRef = useRef(project.title);
  const savedProjectTitleRef = useRef(project.title);
  const projectColorDraftRef = useRef<BoardColor>(resolveBoardColor(project.color));
  const savedProjectColorRef = useRef<BoardColor>(resolveBoardColor(project.color));
  const projectIdRef = useRef(project.id);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const columnOperationRef = useRef<Map<string, number>>(new Map());
  const columnOperationSequenceRef = useRef(0);
  const reorderOperationRef = useRef(0);
  const reorderPendingRef = useRef(false);
  const movingColumnIdRef = useRef<string | null>(null);
  const refreshSequenceRef = useRef(0);
  const columnsRefreshGuardRef = useRef(false);
  const columnsRefreshOperationsRef = useRef<Set<number>>(new Set());
  const columnsRefreshOperationSequenceRef = useRef(0);
  const pendingRef = useRef<ReadonlySet<string>>(new Set());
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const createTitleInputRef = useRef<HTMLInputElement>(null);
  const createGuardRef = useRef(false);
  const createOperationRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // После успешного сохранения родитель перечитывает проект и присылает новую
  // версию. Используем её только когда модалка закрыта или операция не идёт,
  // чтобы не перетереть версию, полученную из ответа команды.
  useEffect(() => {
    projectVersionRef.current = project.version;
  }, [project.id, project.version]);

  const setColumnPendingValue = (columnId: string, value: boolean): void => {
    const next = new Set(pendingRef.current);

    if (value) {
      next.add(columnId);
    } else {
      next.delete(columnId);
    }

    pendingRef.current = next;
    setColumnPending(next);
  };

  const setColumnError = (columnId: string, message: string | null): void => {
    setColumnErrors((current) => ({ ...current, [columnId]: message }));
  };

  const setColumnNotice = (columnId: string, message: string | null): void => {
    setColumnNotices((current) => ({ ...current, [columnId]: message }));
  };

  /**
   * Применяет свежий `loadCurrentProject` к версии и сохранённым snapshots.
   *
   * Snapshots всегда берутся из fresh-ответа, а независимые dirty-черновики
   * title/color не затираются: каждый draft обновляется только если он не
   * отличается от своего предыдущего сохранённого значения.
   */
  const applyProjectSnapshot = (snapshot: Project): void => {
    const nextTitle = snapshot.title;
    const nextColor = resolveBoardColor(snapshot.color);
    const titleDirty = projectTitleDraftRef.current !== savedProjectTitleRef.current;
    const colorDirty = projectColorDraftRef.current !== savedProjectColorRef.current;

    projectVersionRef.current = snapshot.version;
    savedProjectTitleRef.current = nextTitle;
    savedProjectColorRef.current = nextColor;
    setSavedProjectTitle(nextTitle);
    setSavedProjectColor(nextColor);

    if (!titleDirty) {
      projectTitleDraftRef.current = nextTitle;
      setProjectTitle(nextTitle);
    }

    if (!colorDirty) {
      projectColorDraftRef.current = nextColor;
      setProjectColor(nextColor);
    }
  };

  const applyColumnsSnapshot = (
    fresh: readonly TaskColumn[],
    options: { readonly resetDrafts: boolean } = { resetDrafts: false },
  ): void => {
    setColumns(fresh);
    setDrafts((current) => {
      if (options.resetDrafts) {
        return Object.fromEntries(fresh.map((column) => [column.id, column.title]));
      }

      const next: Record<string, string> = {};

      for (const column of fresh) {
        next[column.id] = current[column.id] ?? column.title;
      }

      return next;
    });
  };

  const isCurrent = (projectId: string, generation: number): boolean =>
    mountedRef.current &&
    projectIdRef.current === projectId &&
    generationRef.current === generation;

  /**
   * Перечитывает колонки и применяет только самый свежий ответ.
   *
   * `column.list` может завершиться в обратном порядке: например, rename и
   * reorder идут параллельно. Монотонный sequence не даёт старому ответу
   * перетереть новый порядок/версии. `stale` никогда не превращается в ошибку.
   *
   * Синхронный guard выставляется до первого await: пока чтение в полёте,
   * настройки нельзя закрыть Escape, backdrop или discard. Несколько
   * параллельных refresh учитываются captured operation token: guard снимается
   * только после завершения последнего, поэтому поздний ответ не открывает
   * окно для закрытия раньше времени.
   */
  const refreshColumns = async (
    projectId: string,
    generation: number,
    options: { readonly resetDrafts?: boolean } = {},
  ): Promise<ColumnsRefreshResult> => {
    const sequence = refreshSequenceRef.current + 1;
    const operation = columnsRefreshOperationSequenceRef.current + 1;

    refreshSequenceRef.current = sequence;
    columnsRefreshOperationSequenceRef.current = operation;
    columnsRefreshOperationsRef.current.add(operation);
    columnsRefreshGuardRef.current = true;

    try {
      const fresh = await fetchProjectColumns(invoke, projectId);

      if (!isCurrent(projectId, generation) || refreshSequenceRef.current !== sequence) {
        return { kind: "stale" };
      }

      applyColumnsSnapshot(fresh, { resetDrafts: options.resetDrafts ?? false });

      return { kind: "ok", columns: fresh };
    } catch {
      if (!isCurrent(projectId, generation) || refreshSequenceRef.current !== sequence) {
        return { kind: "stale" };
      }

      return { kind: "error" };
    } finally {
      columnsRefreshOperationsRef.current.delete(operation);

      if (columnsRefreshOperationsRef.current.size === 0) {
        columnsRefreshGuardRef.current = false;
      }
    }
  };

  const resetState = (): void => {
    setLoading(false);
    setLoadError(null);
    setProjectValidation(null);
    setProjectError(null);
    setProjectNotice(null);
    setProjectSubmitting(false);
    setProjectRefreshing(false);
    setProjectColorSubmitting(false);
    setProjectColorError(null);
    setProjectColorNotice(null);
    projectColorOperationRef.current += 1;
    projectColorGuardRef.current = false;
    setColumns([]);
    setDrafts({});
    setColumnPending(new Set());
    pendingRef.current = new Set();
    setReorderPending(false);
    setMovingColumnId(null);
    reorderPendingRef.current = false;
    setColumnErrors({});
    setColumnNotices({});
    setCreateTitle("");
    setCreateType("open");
    setCreateValidation(null);
    setCreateError(null);
    setCreateNotice(null);
    setCreateSubmitting(false);
    setColumnsRefreshError(null);
    setColumnsRefreshing(false);
    createGuardRef.current = false;
    createOperationRef.current += 1;
    columnsRefreshGuardRef.current = false;
    columnsRefreshOperationsRef.current.clear();
    setDraggingColumnId(null);
    setDragOver(null);
    setDirtyConfirm(false);
  };

  const loadSettings = async (projectId: string, generation: number): Promise<void> => {
    setLoading(true);
    setLoadError(null);

    const sequence = refreshSequenceRef.current + 1;

    refreshSequenceRef.current = sequence;

    try {
      const [freshProject, freshColumns] = await Promise.all([
        loadCurrentProject(invoke, projectId),
        fetchProjectColumns(invoke, projectId),
      ]);

      if (!isCurrent(projectId, generation) || refreshSequenceRef.current !== sequence) {
        return;
      }

      if (freshProject === null) {
        setLoadError("Проект не найден. Возможно, он удалён в другом месте.");
        setLoading(false);

        return;
      }

      applyProjectSnapshot(freshProject);
      applyColumnsSnapshot(freshColumns, { resetDrafts: true });
      setLoading(false);
    } catch (loadFailure) {
      if (isCurrent(projectId, generation) && refreshSequenceRef.current === sequence) {
        setLoadError(errorMessage(loadFailure));
        setLoading(false);
      }
    }
  };

  const isDirty = (): boolean => {
    if (projectTitle !== savedProjectTitle) {
      return true;
    }

    if (projectColor !== savedProjectColor) {
      return true;
    }

    if (createTitle.trim().length > 0) {
      return true;
    }

    return columns.some((column) => (drafts[column.id] ?? column.title) !== column.title);
  };

  const closeNow = (): void => {
    generationRef.current += 1;
    refreshSequenceRef.current += 1;
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    projectGuardRef.current = false;
    projectOperationRef.current += 1;
    columnOperationRef.current.clear();
    reorderOperationRef.current += 1;
    reorderPendingRef.current = false;
    createGuardRef.current = false;
    createOperationRef.current += 1;
    setOpen(false);
    resetState();
  };

  const isBusy = (): boolean =>
    projectGuardRef.current ||
    projectColorGuardRef.current ||
    projectColorSubmitting ||
    createGuardRef.current ||
    columnsRefreshGuardRef.current ||
    pendingRef.current.size > 0 ||
    reorderPendingRef.current;

  const requestClose = (): void => {
    // Пока команда или refresh в полёте, закрытие заблокировано: иначе
    // повторная отправка могла бы уйти со старым expectedVersion.
    if (isBusy()) {
      return;
    }

    if (dirtyConfirm) {
      setDirtyConfirm(false);
      doneButtonRef.current?.focus();

      return;
    }

    if (isDirty()) {
      setDirtyConfirm(true);

      return;
    }

    closeNow();
  };

  const requestDiscard = (): void => {
    // «Закрыть без сохранения» проходит тот же общий guard, что и «Готово».
    if (isBusy()) {
      return;
    }

    closeNow();
  };

  const openSettings = (): void => {
    generationRef.current += 1;
    const generation = generationRef.current;
    const projectId = project.id;

    resetState();
    setOpen(true);
    projectTitleDraftRef.current = project.title;
    savedProjectTitleRef.current = project.title;
    setProjectTitle(project.title);
    setSavedProjectTitle(project.title);
    const color = resolveBoardColor(project.color);

    projectColorDraftRef.current = color;
    savedProjectColorRef.current = color;
    setProjectColor(color);
    setSavedProjectColor(color);
    projectVersionRef.current = project.version;
    void loadSettings(projectId, generation);
  };

  // Смена проекта закрывает старую модалку: её состояние и ответы больше не
  // относятся к текущей доске.
  useEffect(() => {
    projectIdRef.current = project.id;

    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      closeNow();
    }
    // closeNow очищает всё состояние открытия; зависимость — только проект.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  useEffect(() => {
    if (!open || loading || loadError !== null) {
      return;
    }

    const input = titleInputRef.current;

    if (input === null) {
      return;
    }

    input.focus();
    input.select();
  }, [open, loading, loadError]);

  useEffect(() => {
    if (projectFocusRequest === 0) {
      return;
    }

    titleInputRef.current?.focus();
  }, [projectFocusRequest]);

  useEffect(() => {
    if (createFocusRequest === 0) {
      return;
    }

    createTitleInputRef.current?.focus();
  }, [createFocusRequest]);

  useEffect(() => {
    if (!dirtyConfirm) {
      return;
    }

    if (typeof requestAnimationFrame !== "function") {
      return;
    }

    const frame = requestAnimationFrame(() => {
      doneButtonRef.current?.focus();
    });

    return () => {
      cancelAnimationFrame(frame);
    };
  }, [dirtyConfirm]);

  const submitProject = async (): Promise<void> => {
    if (
      projectGuardRef.current ||
      projectSubmitting ||
      projectRefreshing ||
      projectColorSubmitting ||
      loading ||
      loadError !== null
    ) {
      return;
    }

    const value = projectTitle.trim();

    if (value.length === 0) {
      setProjectValidation("Укажите название проекта");

      return;
    }

    if (value.length > MAX_TITLE_LENGTH) {
      setProjectValidation(`Название не может быть длиннее ${String(MAX_TITLE_LENGTH)} символов`);

      return;
    }

    if (value === savedProjectTitle) {
      projectTitleDraftRef.current = savedProjectTitle;
      setProjectValidation(null);
      setProjectTitle(savedProjectTitle);
      setProjectNotice(null);

      return;
    }

    const projectId = project.id;
    const generation = generationRef.current;
    const operation = projectOperationRef.current + 1;

    projectOperationRef.current = operation;
    projectGuardRef.current = true;
    setDirtyConfirm(false);
    setProjectSubmitting(true);
    setProjectValidation(null);
    setProjectError(null);
    setProjectNotice(null);

    try {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      const data = await invokeJson<ProjectMutationOutput>(
        invoke,
        TASKS_COMMAND_IDS.projectUpdate,
        {
          id: projectId,
          expectedVersion: projectVersionRef.current,
          title: value,
        } as unknown as JsonValue,
      );

      if (!isCurrent(projectId, generation)) {
        return;
      }

      projectVersionRef.current = data.project.version;
      savedProjectTitleRef.current = data.project.title;
      projectTitleDraftRef.current = data.project.title;
      setSavedProjectTitle(data.project.title);
      setProjectTitle(data.project.title);
      setProjectNotice("Название проекта сохранено");
      bumpProjectsRevision();
      onProjectUpdated?.();
    } catch (commandError) {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      if (isVersionConflict(commandError)) {
        // Пока не получена свежая версия, повторная отправка не должна уйти
        // на старом expectedVersion.
        setProjectSubmitting(false);
        setProjectRefreshing(true);

        try {
          const fresh = await loadCurrentProject(invoke, projectId);

          if (!isCurrent(projectId, generation)) {
            return;
          }

          if (fresh === null) {
            setProjectError(PROJECT_VERSION_REFRESH_FAILED_MESSAGE);
          } else {
            // Fresh snapshot синхронизирует и title, и color. Dirty title
            // остаётся как есть, а независимый color-adopt получает чужое
            // актуальное значение.
            applyProjectSnapshot(fresh);
            bumpProjectsRevision();
            setProjectError(PROJECT_VERSION_CONFLICT_MESSAGE);
          }
        } catch {
          if (isCurrent(projectId, generation)) {
            setProjectError(PROJECT_VERSION_REFRESH_FAILED_MESSAGE);
          }
        } finally {
          if (isCurrent(projectId, generation) && projectOperationRef.current === operation) {
            setProjectRefreshing(false);
            setProjectFocusRequest((current) => current + 1);
          }
        }
      } else {
        setProjectError(errorMessage(commandError));
        setProjectFocusRequest((current) => current + 1);
      }
    } finally {
      if (projectOperationRef.current === operation) {
        projectGuardRef.current = false;

        if (isCurrent(projectId, generation)) {
          setProjectSubmitting(false);
        }
      }
    }
  };

  /**
   * Сохраняет только `project.color`.
   *
   * Title и черновики колонок не отправляются и не перезаписываются: выбранный
   * цвет фиксируется в локальном `savedProjectColor`, а обновлённая версия
   * используется следующим `project.update`. При конфликте версия и
   * сохранённый цвет перечитываются, выбранный пользователем цвет остаётся
   * как dirty-значение для повтора.
   */
  const submitProjectColor = async (nextColor: BoardColor): Promise<void> => {
    if (
      projectColorGuardRef.current ||
      projectColorSubmitting ||
      projectSubmitting ||
      projectRefreshing ||
      loading ||
      loadError !== null
    ) {
      return;
    }

    setDirtyConfirm(false);

    const projectId = project.id;
    const generation = generationRef.current;
    const operation = projectColorOperationRef.current + 1;

    // Владелец операции фиксируется до await: только его finally имеет право
    // снять guard. Snapshot выбранного цвета живёт в ref, чтобы late response
    // не перетёр независимый dirty draft.
    projectColorOperationRef.current = operation;
    projectColorGuardRef.current = true;
    projectColorDraftRef.current = nextColor;
    setProjectColor(nextColor);
    setProjectColorSubmitting(true);
    setProjectColorError(null);
    setProjectColorNotice(null);

    try {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      const data = await invokeJson<ProjectMutationOutput>(
        invoke,
        TASKS_COMMAND_IDS.projectUpdate,
        {
          id: projectId,
          expectedVersion: projectVersionRef.current,
          color: nextColor,
        } as unknown as JsonValue,
      );

      if (!isCurrent(projectId, generation)) {
        return;
      }

      const applied = resolveBoardColor(data.project.color);

      projectVersionRef.current = data.project.version;
      savedProjectColorRef.current = applied;
      projectColorDraftRef.current = applied;
      setSavedProjectColor(applied);
      setProjectColor(applied);
      setProjectColorNotice("Цвет доски сохранён");
      bumpProjectsRevision();
      onProjectUpdated?.();
    } catch (commandError) {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      if (isVersionConflict(commandError)) {
        try {
          const fresh = await loadCurrentProject(invoke, projectId);

          if (!isCurrent(projectId, generation)) {
            return;
          }

          if (fresh === null) {
            setProjectColorError(PROJECT_COLOR_VERSION_REFRESH_FAILED_MESSAGE);
          } else {
            // Fresh snapshot обновляет обе версии/снимка. Dirty color остаётся
            // выбранным пользователем, независимый title-adopt получает
            // чужое актуальное значение.
            applyProjectSnapshot(fresh);
            bumpProjectsRevision();
            setProjectColorError(PROJECT_COLOR_VERSION_CONFLICT_MESSAGE);
          }
        } catch {
          if (isCurrent(projectId, generation)) {
            setProjectColorError(PROJECT_COLOR_VERSION_REFRESH_FAILED_MESSAGE);
          }
        }
      } else {
        setProjectColorError(errorMessage(commandError));
      }
    } finally {
      // Только владелец актуальной операции снимает guard/pending. Поздний
      // finally старой A не должен открыть окно для C во время B.
      if (projectColorOperationRef.current === operation) {
        projectColorGuardRef.current = false;

        if (isCurrent(projectId, generation)) {
          setProjectColorSubmitting(false);
        }
      }
    }
  };

  const submitColumn = async (columnId: string): Promise<void> => {
    if (
      columnOperationRef.current.has(columnId) ||
      (reorderPendingRef.current && movingColumnIdRef.current === columnId) ||
      loading
    ) {
      return;
    }

    const column = columns.find((candidate) => candidate.id === columnId);

    if (column === undefined) {
      return;
    }

    const draft = drafts[columnId] ?? column.title;
    const value = draft.trim();

    if (value.length === 0) {
      setColumnError(columnId, "Укажите название колонки");

      return;
    }

    if (value.length > MAX_TITLE_LENGTH) {
      setColumnError(
        columnId,
        `Название не может быть длиннее ${String(MAX_TITLE_LENGTH)} символов`,
      );

      return;
    }

    if (value === column.title) {
      setColumnError(columnId, null);
      setDrafts((current) => ({ ...current, [columnId]: column.title }));

      return;
    }

    const projectId = project.id;
    const generation = generationRef.current;
    const operation = columnOperationSequenceRef.current + 1;

    columnOperationSequenceRef.current = operation;
    columnOperationRef.current.set(columnId, operation);
    setDirtyConfirm(false);
    setColumnPendingValue(columnId, true);
    setColumnError(columnId, null);
    setColumnNotice(columnId, null);

    try {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      const data = await invokeJson<ColumnMutationOutput>(invoke, TASKS_COMMAND_IDS.columnUpdate, {
        id: column.id,
        expectedVersion: column.version,
        title: value,
      } as unknown as JsonValue);

      if (!isCurrent(projectId, generation)) {
        return;
      }

      // Локально фиксируем версию сразу: повторная отправка после неудачного
      // refresh не должна снова получить конфликт.
      setColumns((current) =>
        current.map((candidate) =>
          candidate.id === data.column.id ? { ...candidate, ...data.column } : candidate,
        ),
      );
      setDrafts((current) => ({ ...current, [columnId]: data.column.title }));

      const refreshed = await refreshColumns(projectId, generation);

      if (!isCurrent(projectId, generation)) {
        return;
      }

      if (refreshed.kind === "error") {
        setColumnError(columnId, COLUMN_REFRESH_FAILED_MESSAGE);
      } else if (refreshed.kind === "ok") {
        setColumnNotice(columnId, "Название колонки сохранено");
        onColumnsChanged?.();
      }
    } catch (commandError) {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      if (isVersionConflict(commandError)) {
        const refreshed = await refreshColumns(projectId, generation);

        if (!isCurrent(projectId, generation)) {
          return;
        }

        setColumnError(
          columnId,
          refreshed.kind === "error"
            ? "Колонка изменена в другом месте, но обновить список не удалось. Проверьте соединение и повторите."
            : COLUMN_VERSION_CONFLICT_MESSAGE,
        );
      } else {
        setColumnError(columnId, errorMessage(commandError));
      }
    } finally {
      if (
        isCurrent(projectId, generation) &&
        columnOperationRef.current.get(columnId) === operation
      ) {
        columnOperationRef.current.delete(columnId);
        setColumnPendingValue(columnId, false);
      }
    }
  };

  /**
   * Создаёт колонку в конец порядка и сразу перечитывает список.
   *
   * Успешная команда очищает черновик и никогда не предлагает повторную
   * мутацию: при ошибке refresh доступна только повторная загрузка списка.
   */
  const submitCreateColumn = async (): Promise<void> => {
    if (createGuardRef.current || createSubmitting || loading || loadError !== null) {
      return;
    }

    const value = createTitle.trim();

    if (value.length === 0) {
      setCreateValidation("Укажите название колонки");

      return;
    }

    if (value.length > MAX_TITLE_LENGTH) {
      setCreateValidation(`Название не может быть длиннее ${String(MAX_TITLE_LENGTH)} символов`);

      return;
    }

    const projectId = project.id;
    const generation = generationRef.current;
    const operation = createOperationRef.current + 1;

    createOperationRef.current = operation;
    createGuardRef.current = true;
    setDirtyConfirm(false);
    setCreateSubmitting(true);
    setCreateValidation(null);
    setCreateError(null);
    setCreateNotice(null);
    setColumnsRefreshError(null);

    try {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      await invokeJson<ColumnMutationOutput>(invoke, TASKS_COMMAND_IDS.columnCreate, {
        projectId,
        title: value,
        type: createType,
      } as unknown as JsonValue);

      if (!isCurrent(projectId, generation)) {
        return;
      }

      // Команда уже прошла: черновик очищается, чтобы повторная отправка не
      // создала дубликат. Ошибка refresh не отменяет факт создания.
      setCreateTitle("");

      const refreshed = await refreshColumns(projectId, generation);

      if (!isCurrent(projectId, generation)) {
        return;
      }

      if (refreshed.kind === "error") {
        setColumnsRefreshError(CREATE_COLUMNS_REFRESH_FAILED_MESSAGE);
      } else if (refreshed.kind === "ok") {
        setCreateNotice("Колонка добавлена");
        onColumnsChanged?.();
      }

      setCreateFocusRequest((current) => current + 1);
    } catch (commandError) {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      setCreateError(errorMessage(commandError));
      setCreateFocusRequest((current) => current + 1);
    } finally {
      if (createOperationRef.current === operation) {
        createGuardRef.current = false;

        if (isCurrent(projectId, generation)) {
          setCreateSubmitting(false);
        }
      }
    }
  };

  /** Повторяет только чтение списка: мутацию после refresh-ошибки не предлагает. */
  const retryColumnsRefresh = async (): Promise<void> => {
    if (columnsRefreshing || loading) {
      return;
    }

    const projectId = project.id;
    const generation = generationRef.current;

    setColumnsRefreshing(true);
    setColumnsRefreshError(null);

    try {
      const refreshed = await refreshColumns(projectId, generation);

      if (!isCurrent(projectId, generation)) {
        return;
      }

      if (refreshed.kind === "error") {
        setColumnsRefreshError(CREATE_COLUMNS_REFRESH_RETRY_FAILED_MESSAGE);
      } else if (refreshed.kind === "ok") {
        setCreateNotice("Список колонок обновлён");
        onColumnsChanged?.();
      }
    } finally {
      if (isCurrent(projectId, generation)) {
        setColumnsRefreshing(false);
      }
    }
  };

  const applyReorder = async (columnId: string, targetIndex: number): Promise<void> => {
    if (reorderPendingRef.current || columnOperationRef.current.has(columnId) || loading) {
      return;
    }

    const column = columns.find((candidate) => candidate.id === columnId);

    if (column === undefined) {
      return;
    }

    const currentIndex = columns.findIndex((candidate) => candidate.id === columnId);
    const clamped = Math.max(0, Math.min(targetIndex, columns.length));

    if (currentIndex === -1 || clamped === currentIndex) {
      return;
    }

    const projectId = project.id;
    const generation = generationRef.current;
    const snapshotIds = columns.map((candidate) => candidate.id);
    const operation = reorderOperationRef.current + 1;

    reorderOperationRef.current = operation;
    reorderPendingRef.current = true;
    movingColumnIdRef.current = columnId;
    setReorderPending(true);
    setMovingColumnId(columnId);
    setDirtyConfirm(false);
    setColumns((current) => reorderColumnEntries(current, columnId, clamped));
    setColumnPendingValue(columnId, true);
    setColumnError(columnId, null);
    setColumnNotice(columnId, null);
    setDragOver(null);

    try {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      const data = await invokeJson<ColumnMutationOutput>(invoke, TASKS_COMMAND_IDS.columnMove, {
        id: column.id,
        expectedVersion: column.version,
        position: clamped,
      } as unknown as JsonValue);

      if (!isCurrent(projectId, generation)) {
        return;
      }

      // Даже если refresh упадёт, версия перемещённой колонки уже свежая.
      setColumns((current) =>
        current.map((candidate) =>
          candidate.id === data.column.id ? { ...candidate, ...data.column } : candidate,
        ),
      );

      const refreshed = await refreshColumns(projectId, generation);

      if (!isCurrent(projectId, generation)) {
        return;
      }

      if (refreshed.kind === "error") {
        setColumnError(columnId, COLUMN_REFRESH_FAILED_MESSAGE);
      } else if (refreshed.kind === "ok") {
        setColumnNotice(columnId, "Порядок колонок сохранён");
        onColumnsChanged?.();
      }
    } catch (commandError) {
      if (!isCurrent(projectId, generation)) {
        return;
      }

      // Откатываем только порядок этой операции, сохраняя актуальные данные
      // колонок (включая параллельный rename другой колонки).
      setColumns((current) => restoreColumnOrderEntries(current, snapshotIds));

      if (isVersionConflict(commandError)) {
        const refreshed = await refreshColumns(projectId, generation);

        if (!isCurrent(projectId, generation)) {
          return;
        }

        setColumnError(
          columnId,
          refreshed.kind === "error"
            ? "Колонка изменена в другом месте, но обновить порядок не удалось. Проверьте соединение и повторите."
            : COLUMN_VERSION_CONFLICT_MESSAGE,
        );
      } else {
        setColumnError(columnId, errorMessage(commandError));
      }
    } finally {
      if (reorderOperationRef.current === operation) {
        reorderPendingRef.current = false;
        movingColumnIdRef.current = null;

        if (isCurrent(projectId, generation)) {
          setReorderPending(false);
          setMovingColumnId(null);
          setColumnPendingValue(columnId, false);
        }
      }
    }
  };

  const moveColumn = (columnId: string, delta: -1 | 1): void => {
    const index = columns.findIndex((column) => column.id === columnId);
    const target = index + delta;

    if (index === -1 || target < 0 || target >= columns.length) {
      return;
    }

    void applyReorder(columnId, target);
  };

  const startColumnDrag = (columnId: string, event: ReactPointerEvent<HTMLElement>): void => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }

    if (reorderPendingRef.current || columnOperationRef.current.has(columnId)) {
      return;
    }

    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    event.preventDefault();

    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    let target: { readonly columnId: string; readonly after: boolean } | null = null;

    const onPointerMove = (moveEvent: PointerEvent): void => {
      if (
        !active &&
        Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_THRESHOLD
      ) {
        return;
      }

      active = true;
      moveEvent.preventDefault();

      if (typeof document.elementFromPoint !== "function") {
        return;
      }

      const element = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
      const row = element?.closest<HTMLElement>("[data-settings-column-id]") ?? null;
      const targetId = row?.getAttribute("data-settings-column-id") ?? null;

      if (row === null || targetId === null || targetId === columnId) {
        target = null;
        setDragOver(null);

        return;
      }

      const rect = row.getBoundingClientRect();

      target = { columnId: targetId, after: moveEvent.clientY > rect.top + rect.height / 2 };
      setDraggingColumnId(columnId);
      setDragOver(target);
    };

    const cleanup = (): void => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      setDraggingColumnId(null);
      setDragOver(null);

      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };

    dragCleanupRef.current = cleanup;

    const onPointerUp = (): void => {
      const drop = target;

      cleanup();

      if (!active || drop === null) {
        return;
      }

      const others = columns.filter((candidate) => candidate.id !== columnId);
      const targetIndex = others.findIndex((candidate) => candidate.id === drop.columnId);

      if (targetIndex === -1) {
        return;
      }

      const insertion = drop.after ? targetIndex + 1 : targetIndex;

      void applyReorder(columnId, insertion);
    };

    const onPointerCancel = (): void => {
      cleanup();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  const busy =
    projectSubmitting ||
    projectRefreshing ||
    projectColorSubmitting ||
    columnPending.size > 0 ||
    reorderPending ||
    createSubmitting ||
    columnsRefreshing ||
    draggingColumnId !== null;

  return (
    <>
      <button
        type="button"
        data-testid="project-settings-button"
        onClick={openSettings}
        className={actionButtonClass}
      >
        <Settings aria-hidden="true" className="size-3.5 shrink-0" />
        Настроить
      </button>

      <ModalDialog
        open={open}
        label="Настройки доски"
        testId="project-settings-dialog"
        onClose={requestClose}
        restoreFocusSelector='[data-testid="project-settings-button"]'
        closeOnBackdrop
        className="m-auto w-[calc(100vw-2rem)] max-w-[34rem] rounded-xl border border-border bg-card p-0 text-card-foreground shadow-2xl backdrop:bg-black/45"
      >
        <div className="flex max-h-[85dvh] flex-col gap-4 overflow-y-auto p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 className="m-0 text-base font-semibold">Настройки доски</h2>
              <p className="m-0 text-xs text-muted-foreground">
                Название проекта и колонки сохраняются по отдельности.
              </p>
            </div>
            <button
              type="button"
              aria-label="Закрыть настройки доски"
              data-testid="project-settings-close"
              onClick={requestClose}
              disabled={busy}
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border border-border bg-background text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>

          {loading ? (
            <LoadingState label="Загрузка настроек…" />
          ) : loadError !== null ? (
            <div
              data-testid="project-settings-load-error"
              role="alert"
              className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive"
            >
              <p className="m-0">Не удалось загрузить настройки: {loadError}</p>
              <button
                type="button"
                data-testid="project-settings-retry"
                onClick={() => {
                  const generation = generationRef.current + 1;

                  generationRef.current = generation;
                  setLoadError(null);
                  void loadSettings(project.id, generation);
                }}
                className={actionButtonClass}
              >
                Повторить
              </button>
            </div>
          ) : (
            <>
              <section
                aria-labelledby="project-settings-title-heading"
                className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 p-3"
              >
                <h3
                  id="project-settings-title-heading"
                  className="m-0 text-sm font-semibold tracking-tight"
                >
                  Проект
                </h3>

                <form
                  data-testid="project-settings-title-form"
                  aria-label="Название проекта"
                  className="flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitProject();
                  }}
                >
                  <label
                    className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted-foreground"
                    htmlFor="project-settings-title"
                  >
                    Название проекта
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={titleInputRef}
                        id="project-settings-title"
                        name="title"
                        type="text"
                        data-testid="project-settings-title-input"
                        value={projectTitle}
                        maxLength={MAX_TITLE_LENGTH}
                        required
                        disabled={projectSubmitting}
                        onChange={(event) => {
                          projectTitleDraftRef.current = event.target.value;
                          setProjectTitle(event.target.value);
                          setProjectValidation(null);
                          setProjectError(null);
                          setProjectNotice(null);
                          setDirtyConfirm(false);
                        }}
                        className={inputClass}
                      />
                      <button
                        type="submit"
                        data-testid="project-settings-title-save"
                        disabled={
                          projectSubmitting ||
                          projectRefreshing ||
                          projectTitle.trim() === savedProjectTitle
                        }
                        aria-busy={projectSubmitting || projectRefreshing}
                        className={primaryButtonClass}
                      >
                        <Check aria-hidden="true" className="size-3.5 shrink-0" />
                        {projectSubmitting
                          ? "Сохранение…"
                          : projectRefreshing
                            ? "Обновление…"
                            : "Сохранить"}
                      </button>
                    </div>
                  </label>

                  {projectValidation === null &&
                  projectError === null &&
                  projectNotice === null ? null : (
                    <div className="flex flex-col gap-1">
                      {projectValidation === null ? null : (
                        <p
                          role="alert"
                          data-testid="project-settings-title-validation"
                          className="m-0 text-xs text-destructive"
                        >
                          {projectValidation}
                        </p>
                      )}
                      {projectError === null ? null : (
                        <p
                          role="alert"
                          data-testid="project-settings-title-error"
                          className="m-0 text-xs text-destructive"
                        >
                          {projectError}
                        </p>
                      )}
                      {projectNotice === null ? null : (
                        <p
                          role="status"
                          data-testid="project-settings-title-notice"
                          className="m-0 text-xs text-muted-foreground"
                        >
                          {projectNotice}
                        </p>
                      )}
                    </div>
                  )}
                </form>

                <div
                  role="group"
                  aria-label="Цвет доски"
                  data-testid="project-settings-colors"
                  aria-busy={projectColorSubmitting}
                  className="flex flex-col gap-1.5 border-t border-border/70 pt-2"
                >
                  <p className="m-0 text-xs font-medium text-muted-foreground">Цвет доски</p>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {BOARD_COLOR_OPTIONS.map((option) => {
                      const selected = projectColor === option.value;

                      return (
                        <button
                          key={option.value}
                          type="button"
                          data-testid={`project-settings-color-${option.value}`}
                          aria-label={`Цвет доски: ${option.label}`}
                          aria-pressed={selected}
                          title={option.label}
                          disabled={projectColorSubmitting || projectRefreshing}
                          onClick={() => {
                            void submitProjectColor(option.value);
                          }}
                          className={`inline-flex min-h-10 min-w-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 xl:min-h-8 ${
                            selected ? "border-ring bg-accent" : "border-border bg-background"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`size-3 shrink-0 rounded-full border border-black/10 ${boardColorSwatchClassName(option.value)}`}
                          />
                          <span className="truncate">{option.label}</span>
                          {selected ? (
                            <Check aria-hidden="true" className="ml-auto size-3 shrink-0" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  {projectColorSubmitting ? (
                    <span
                      role="status"
                      data-testid="project-settings-color-pending"
                      className="text-xs text-muted-foreground"
                    >
                      Сохранение цвета…
                    </span>
                  ) : null}

                  {projectColorError === null ? null : (
                    <p
                      role="alert"
                      data-testid="project-settings-color-error"
                      className="m-0 text-xs text-destructive"
                    >
                      {projectColorError}
                    </p>
                  )}

                  {projectColorNotice === null ? null : (
                    <p
                      role="status"
                      data-testid="project-settings-color-notice"
                      className="m-0 text-xs text-muted-foreground"
                    >
                      {projectColorNotice}
                    </p>
                  )}
                </div>
              </section>

              <section
                aria-labelledby="project-settings-display-heading"
                data-testid="project-settings-display"
                className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 p-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3
                    id="project-settings-display-heading"
                    className="m-0 text-sm font-semibold tracking-tight"
                  >
                    Отображение карточек
                  </h3>
                  <p className="m-0 text-xs text-muted-foreground">
                    Хранится в этом браузере для текущего проекта.
                  </p>
                </div>

                <div className="flex flex-col gap-1.5">
                  {CARD_DISPLAY_TOGGLES.map((toggle) => {
                    const enabled = cardDisplay[toggle.key];

                    return (
                      <div
                        key={toggle.key}
                        className="flex items-center justify-between gap-3 rounded-md border border-border/70 bg-background px-2 py-1.5"
                      >
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="text-xs font-medium">{toggle.label}</span>
                          <span className="text-[11px] text-muted-foreground">{toggle.hint}</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={toggle.label}
                          title={toggle.label}
                          data-testid={`project-settings-display-${toggle.key}`}
                          onClick={() => {
                            setCardDisplay(project.id, { ...cardDisplay, [toggle.key]: !enabled });
                          }}
                          className={`relative inline-flex min-h-10 w-12 shrink-0 items-center rounded-full border px-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 xl:min-h-8 ${
                            enabled ? "border-primary bg-primary" : "border-border bg-muted"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`block size-4 rounded-full bg-background shadow transition-transform ${
                              enabled ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section
                aria-labelledby="project-settings-columns-heading"
                className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 p-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3
                    id="project-settings-columns-heading"
                    className="m-0 text-sm font-semibold tracking-tight"
                  >
                    Колонки
                  </h3>
                  <p className="m-0 text-xs text-muted-foreground">
                    Порядок меняется ручкой или кнопками перемещения.
                  </p>
                </div>

                {columnsRefreshError === null ? null : (
                  <div
                    role="alert"
                    data-testid="project-settings-columns-refresh-error"
                    className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive"
                  >
                    <p className="m-0">{columnsRefreshError}</p>
                    <button
                      type="button"
                      data-testid="project-settings-columns-retry"
                      disabled={columnsRefreshing}
                      aria-busy={columnsRefreshing}
                      onClick={() => {
                        void retryColumnsRefresh();
                      }}
                      className={actionButtonClass}
                    >
                      {columnsRefreshing ? "Загрузка…" : "Повторить загрузку"}
                    </button>
                  </div>
                )}

                <ol
                  data-testid="project-settings-columns"
                  aria-label="Колонки доски"
                  className="m-0 flex list-none flex-col gap-1.5 p-0"
                >
                  {columns.map((column, index) => {
                    const draft = drafts[column.id] ?? column.title;
                    const pending = columnPending.has(column.id);
                    const error = columnErrors[column.id] ?? null;
                    const notice = columnNotices[column.id] ?? null;
                    const dropHere = dragOver?.columnId === column.id;

                    return (
                      <li
                        key={column.id}
                        data-testid={`project-settings-column-${column.id}`}
                        data-settings-column-id={column.id}
                        aria-busy={pending}
                        className="flex flex-col gap-1 rounded-md border bg-background p-2"
                        style={{
                          borderColor: dropHere ? "var(--ring)" : "var(--border)",
                          boxShadow: dropHere ? "0 0 0 2px var(--ring)" : "none",
                          opacity: draggingColumnId === column.id ? 0.62 : 1,
                        }}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Перетащить колонку «${column.title}»`}
                            title="Перетащить колонку"
                            data-testid={`project-settings-column-drag-${column.id}`}
                            disabled={pending || reorderPending}
                            onPointerDown={(event) => {
                              startColumnDrag(column.id, event);
                            }}
                            className="flex min-h-10 min-w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-sm text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing xl:min-h-8"
                          >
                            <GripVertical aria-hidden="true" className="size-4" />
                          </button>

                          <input
                            name={`column-${column.id}`}
                            type="text"
                            aria-label={`Название колонки «${column.title}»`}
                            data-testid={`project-settings-column-input-${column.id}`}
                            value={draft}
                            maxLength={MAX_TITLE_LENGTH}
                            disabled={pending || movingColumnId === column.id}
                            onChange={(event) => {
                              const value = event.target.value;

                              setDrafts((current) => ({ ...current, [column.id]: value }));
                              setColumnError(column.id, null);
                              setColumnNotice(column.id, null);
                              setDirtyConfirm(false);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void submitColumn(column.id);
                              }
                            }}
                            className={inputClass}
                          />

                          <button
                            type="button"
                            data-testid={`project-settings-column-save-${column.id}`}
                            aria-label={`Сохранить название колонки «${column.title}»`}
                            disabled={
                              pending ||
                              movingColumnId === column.id ||
                              draft.trim().length === 0 ||
                              draft.trim() === column.title
                            }
                            aria-busy={pending}
                            onClick={() => {
                              void submitColumn(column.id);
                            }}
                            className={primaryButtonClass}
                          >
                            <Check aria-hidden="true" className="size-3.5 shrink-0" />
                            {pending ? "…" : "Сохранить"}
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              data-testid={`project-settings-column-up-${column.id}`}
                              aria-label={`Переместить колонку «${column.title}» выше`}
                              title="Выше"
                              disabled={pending || reorderPending || index === 0}
                              onClick={() => {
                                moveColumn(column.id, -1);
                              }}
                              className="inline-flex min-h-10 min-w-8 items-center justify-center rounded-md border border-border bg-background text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 xl:min-h-8"
                            >
                              <ArrowUp aria-hidden="true" className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid={`project-settings-column-down-${column.id}`}
                              aria-label={`Переместить колонку «${column.title}» ниже`}
                              title="Ниже"
                              disabled={pending || reorderPending || index === columns.length - 1}
                              onClick={() => {
                                moveColumn(column.id, 1);
                              }}
                              className="inline-flex min-h-10 min-w-8 items-center justify-center rounded-md border border-border bg-background text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 xl:min-h-8"
                            >
                              <ArrowDown aria-hidden="true" className="size-3.5" />
                            </button>
                          </div>
                        </div>

                        {pending ? (
                          <span
                            role="status"
                            data-testid={`project-settings-column-pending-${column.id}`}
                            className="text-xs text-muted-foreground"
                          >
                            Сохранение…
                          </span>
                        ) : null}

                        {error === null ? null : (
                          <p
                            role="alert"
                            data-testid={`project-settings-column-error-${column.id}`}
                            className="m-0 text-xs text-destructive"
                          >
                            {error}
                          </p>
                        )}

                        {notice === null ? null : (
                          <p
                            role="status"
                            data-testid={`project-settings-column-notice-${column.id}`}
                            className="m-0 text-xs text-muted-foreground"
                          >
                            {notice}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>

                {columns.length === 0 ? (
                  <p
                    data-testid="project-settings-columns-empty"
                    className="m-0 rounded-md border border-dashed border-border bg-background px-2 py-3 text-xs text-muted-foreground"
                  >
                    Пока нет колонок. Создайте первую колонку.
                  </p>
                ) : null}

                <form
                  data-testid="project-settings-column-create"
                  aria-label="Создание колонки"
                  className="flex flex-col gap-2 rounded-md border border-dashed border-border bg-background p-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitCreateColumn();
                  }}
                >
                  <p className="m-0 text-xs font-medium">Новая колонка</p>

                  <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-[minmax(0,1fr)_8rem]">
                    <label
                      className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground"
                      htmlFor="project-settings-column-create-title"
                    >
                      Название
                      <input
                        ref={createTitleInputRef}
                        id="project-settings-column-create-title"
                        name="title"
                        type="text"
                        data-testid="project-settings-column-create-title"
                        value={createTitle}
                        maxLength={MAX_TITLE_LENGTH}
                        disabled={createSubmitting}
                        onChange={(event) => {
                          setCreateTitle(event.target.value);
                          setCreateValidation(null);
                          setCreateError(null);
                          setCreateNotice(null);
                          setDirtyConfirm(false);
                        }}
                        className={inputClass}
                      />
                    </label>

                    <label
                      className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-32 sm:shrink-0"
                      htmlFor="project-settings-column-create-type"
                    >
                      Тип
                      <select
                        id="project-settings-column-create-type"
                        name="type"
                        data-testid="project-settings-column-create-type"
                        value={createType}
                        disabled={createSubmitting}
                        onChange={(event) => {
                          setCreateType(event.target.value === "done" ? "done" : "open");
                          setCreateValidation(null);
                          setCreateError(null);
                          setCreateNotice(null);
                          setDirtyConfirm(false);
                        }}
                        className="h-10 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 xl:h-8"
                      >
                        <option value="open">Обычная</option>
                        <option value="done">Done</option>
                      </select>
                    </label>

                    <button
                      type="submit"
                      data-testid="project-settings-column-create-submit"
                      disabled={createSubmitting || createTitle.trim().length === 0}
                      aria-busy={createSubmitting}
                      className={`${primaryButtonClass} w-full min-[420px]:col-span-2`}
                    >
                      <Plus aria-hidden="true" className="size-3.5 shrink-0" />
                      {createSubmitting ? "Добавление…" : "Добавить колонку"}
                    </button>
                  </div>

                  <p className="m-0 text-xs text-muted-foreground">
                    Колонка добавляется в конец порядка. Задачи в Done получают дату завершения.
                  </p>

                  {createValidation === null &&
                  createError === null &&
                  createNotice === null ? null : (
                    <div className="flex flex-col gap-1">
                      {createValidation === null ? null : (
                        <p
                          role="alert"
                          data-testid="project-settings-column-create-validation"
                          className="m-0 text-xs text-destructive"
                        >
                          {createValidation}
                        </p>
                      )}
                      {createError === null ? null : (
                        <p
                          role="alert"
                          data-testid="project-settings-column-create-error"
                          className="m-0 text-xs text-destructive"
                        >
                          {createError}
                        </p>
                      )}
                      {createNotice === null ? null : (
                        <p
                          role="status"
                          data-testid="project-settings-column-create-notice"
                          className="m-0 text-xs text-muted-foreground"
                        >
                          {createNotice}
                        </p>
                      )}
                    </div>
                  )}
                </form>
              </section>

              <div className="flex flex-col gap-2 border-t border-border pt-3">
                {dirtyConfirm ? (
                  <div
                    role="alertdialog"
                    aria-label="Несохранённые изменения"
                    data-testid="project-settings-dirty-confirm"
                    className="flex flex-col gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-xs"
                  >
                    <p className="m-0 font-medium">
                      Есть несохранённые изменения. Закрыть настройки без сохранения?
                    </p>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        data-testid="project-settings-dirty-keep"
                        onClick={() => {
                          setDirtyConfirm(false);
                          doneButtonRef.current?.focus();
                        }}
                        className={actionButtonClass}
                      >
                        Остаться
                      </button>
                      <button
                        type="button"
                        data-testid="project-settings-dirty-discard"
                        onClick={requestDiscard}
                        disabled={busy}
                        className={actionButtonClass}
                      >
                        Закрыть без сохранения
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="flex justify-end">
                  <button
                    ref={doneButtonRef}
                    type="button"
                    data-testid="project-settings-done"
                    onClick={requestClose}
                    disabled={busy}
                    className={actionButtonClass}
                  >
                    Готово
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </ModalDialog>
    </>
  );
}
