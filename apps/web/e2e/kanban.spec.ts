import { expect, test, type Locator, type Page } from "@playwright/test";

import { expectModalQuickSaveSettled } from "./modal.ts";

/**
 * Сквозные сценарии канбана в production shell.
 *
 * Тест работает только через публичное поведение: UI-вклады приходят с
 * сервера, действия вызывают те же команды и запросы `kanbaner.tasks`, что и
 * HTTP API. Отдельная база создаётся Playwright-конфигурацией.
 */

const MOBILE_VIEWPORT = { width: 360, height: 740 };
const DESKTOP_VIEWPORT = { width: 1440, height: 900 };

const STATUS_LABELS = {
  backlog: "Backlog",
  todo: "ToDo",
  in_progress: "In Progress",
  done: "Done",
} as const;

let sequence = 0;

function uniqueTitle(prefix: string): string {
  sequence += 1;

  return `${prefix} ${Date.now()}-${String(sequence)}`;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    innerWidth: window.innerWidth,
  }));

  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function openTaskList(page: Page): Promise<void> {
  await page.goto("/view/tasks");
  await expect(page.getByTestId("task-list-view")).toBeVisible();
  await expect(page.getByTestId("task-list-projects-loading")).toHaveText("Проекты загружены");
}

async function closeDetails(page: Page): Promise<void> {
  if (!page.url().includes("task=")) {
    return;
  }

  const desktop = page.getByTestId("task-details-desktop");

  if ((await desktop.count()) > 0 && (await desktop.isVisible())) {
    await desktop.getByRole("button", { name: "Закрыть детали" }).click();
  } else {
    const mobile = page.getByTestId("task-details-mobile");

    await expect(mobile).toBeVisible();
    await mobile.getByRole("button", { name: "Закрыть детали" }).click();
  }

  await expect(page).not.toHaveURL(/[?&]task=/u);
}

async function openProjectCreator(page: Page): Promise<Locator> {
  const opener = page.getByTestId("create-project-button");

  await expect(opener).toBeVisible();
  await opener.click();

  const form = page.getByTestId("project-form");

  await expect(form).toBeVisible();

  return form;
}

async function createProject(page: Page, title: string): Promise<void> {
  const beforeProjectId = new URL(page.url()).searchParams.get("project");
  const form = await openProjectCreator(page);

  await form.getByLabel("Название проекта", { exact: true }).fill(title);
  await form.getByRole("button", { name: "Создать проект" }).click();
  await expect(form).toHaveCount(0);
  // URL с любым project= может совпасть со старым проектом: дожидаемся
  // именно нового id, иначе последующее чтение project из URL возьмёт чужой.
  await expect
    .poll(() => new URL(page.url()).searchParams.get("project"))
    .not.toBe(beforeProjectId);
  await expect(page).toHaveURL(/[?&]project=/u);
  await expect(page.getByTestId("create-task-button")).toBeEnabled();
}

async function renameProject(page: Page, title: string): Promise<void> {
  await page.getByTestId("project-settings-button").click();

  const dialog = page.getByTestId("project-settings-dialog");

  await expect(dialog).toBeVisible();
  await page.getByTestId("project-settings-title-input").fill(title);
  await page.getByTestId("project-settings-title-save").click();
  await expect(page.getByTestId("project-settings-title-notice")).toContainText(
    "Название проекта сохранено",
  );
  await page.getByTestId("project-settings-done").click();
  await expect(dialog).toHaveCount(0);
}

async function openSettings(page: Page): Promise<Locator> {
  await page.getByTestId("project-settings-button").click();

  const dialog = page.getByTestId("project-settings-dialog");

  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("project-settings-columns")).toBeVisible();

  return dialog;
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId("project-settings-done").click();
  await expect(page.getByTestId("project-settings-dialog")).toHaveCount(0);
}

async function saveColumnTitle(page: Page, columnId: string, title: string): Promise<void> {
  await page.getByTestId(`project-settings-column-input-${columnId}`).fill(title);
  await page.getByTestId(`project-settings-column-save-${columnId}`).click();
  await expect(page.getByTestId(`project-settings-column-notice-${columnId}`)).toContainText(
    "Название колонки сохранено",
  );
}

async function settingsColumnIds(page: Page): Promise<string[]> {
  return page
    .locator("[data-settings-column-id]")
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("data-settings-column-id") ?? ""),
    );
}

interface TaskEditSeed {
  readonly description?: string;
  readonly priority?: string;
  readonly status?: keyof typeof STATUS_LABELS;
  readonly dueAt?: string;
  readonly tags?: string;
}

interface TaskSeed {
  readonly projectTitle: string;
  readonly title: string;
  readonly description?: string;
  readonly priority?: string;
  readonly status?: keyof typeof STATUS_LABELS;
  readonly dueAt?: string;
  readonly tags?: string;
  readonly parentTitle?: string;
}

function hasTaskExtras(seed: TaskSeed): boolean {
  return (
    seed.description !== undefined ||
    seed.priority !== undefined ||
    (seed.status !== undefined && seed.status !== "todo") ||
    seed.dueAt !== undefined ||
    seed.tags !== undefined
  );
}

async function openTaskDetails(page: Page): Promise<Locator> {
  const desktop = page.getByTestId("task-details-desktop");

  if ((await desktop.count()) > 0 && (await desktop.isVisible())) {
    return desktop;
  }

  return page.getByTestId("task-details-mobile");
}

async function editTaskDetails(page: Page, seed: TaskEditSeed): Promise<void> {
  const panel = await openTaskDetails(page);

  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Редактировать", exact: true }).click();

  const form = page.getByTestId("task-form-edit");

  await expect(form).toBeVisible();

  if (seed.priority !== undefined) {
    await form
      .getByRole("combobox", { name: "Приоритет", exact: true })
      .selectOption(seed.priority);
  }

  if (seed.description !== undefined) {
    await form.getByLabel("Описание (Markdown)", { exact: true }).fill(seed.description);
  }

  if (seed.dueAt !== undefined) {
    await form.getByLabel("Срок", { exact: true }).fill(seed.dueAt);
  }

  if (seed.tags !== undefined) {
    await form.getByLabel("Теги через запятую", { exact: true }).fill(seed.tags);
  }

  await form.getByRole("button", { name: "Сохранить задачу" }).click();
  await expect(form).toHaveCount(0);

  if (seed.status !== undefined && seed.status !== "todo") {
    const next = await openTaskDetails(page);
    const move = next.getByRole("button", { name: "Переместить", exact: true });

    await next
      .getByRole("combobox", { name: "Переместить в", exact: true })
      .selectOption({ label: STATUS_LABELS[seed.status] });
    await move.click();
    await expect(move).toBeDisabled();
  }
}

async function editTaskInModal(page: Page, seed: TaskEditSeed): Promise<void> {
  if (seed.priority !== undefined) {
    const priority = page.getByTestId("kanban-modal-priority");

    await priority.selectOption(seed.priority);
    await expect(priority).toHaveValue(seed.priority);
    await expect(priority).toBeEnabled();
  }

  if (seed.dueAt !== undefined) {
    const due = page.getByTestId("kanban-modal-due");
    const saveDue = page.getByTestId("kanban-modal-due-save");

    await due.fill(seed.dueAt);
    await saveDue.click();
    await expectModalQuickSaveSettled(page, "kanban-modal-due", "kanban-modal-due-save");
  }

  if (seed.tags !== undefined) {
    const tags = page.getByTestId("kanban-modal-tags");
    const saveTags = page.getByTestId("kanban-modal-tags-save");

    await tags.fill(seed.tags);
    await saveTags.click();
    await expectModalQuickSaveSettled(page, "kanban-modal-tags", "kanban-modal-tags-save");
  }

  if (seed.status !== undefined && seed.status !== "todo") {
    const move = page.getByTestId("kanban-modal-move");
    const moveField = page.getByTestId("kanban-modal-move-field");

    await moveField.selectOption({ label: STATUS_LABELS[seed.status] });
    await move.click();
    await expectModalQuickSaveSettled(page, "kanban-modal-move-field", "kanban-modal-move");
  }
}

/**
 * Собирает тела server-action запросов `task.update`, чтобы проверить, что
 * inline-сохранение отправляет только изменённое поле.
 */
function captureTaskUpdateBodies(page: Page): string[] {
  const bodies: string[] = [];

  page.on("request", (request) => {
    if (request.method() !== "POST") {
      return;
    }

    const body = request.postDataBuffer()?.toString("utf8") ?? request.postData() ?? "";

    if (body.includes("kanbaner.tasks.task.update")) {
      bodies.push(body);
    }
  });

  return bodies;
}

/**
 * Создаёт подзадачу публичным путём: через форму подзадачи в Trello-модале.
 * `task.update` не меняет родителя, поэтому иного UI-способа нет.
 */
async function createSubtask(page: Page, seed: TaskSeed): Promise<string> {
  const projectId = new URL(page.url()).searchParams.get("project");

  expect(projectId).not.toBeNull();
  await page.goto(`/view/kanban?project=${projectId}`);
  await expect(page.getByTestId("kanban-columns")).toBeVisible();

  const parent = page
    .getByTestId("kanban-view")
    .locator("[data-card-id]")
    .filter({ hasText: seed.parentTitle ?? "" });

  await expect(parent).toHaveCount(1);

  const parentId = await parent.getAttribute("data-card-id");

  expect(parentId).not.toBeNull();
  await page.getByTestId(`kanban-open-${parentId}`).click();
  await expect(page.getByTestId("kanban-details")).toBeVisible();
  await page.getByTestId("kanban-subtask-create").click();
  await page.getByTestId("kanban-subtask-input").fill(seed.title);

  if (seed.status !== undefined) {
    await page
      .getByRole("combobox", { name: "Колонка подзадачи", exact: true })
      .selectOption({ label: STATUS_LABELS[seed.status] });
  }

  await page.getByTestId("kanban-subtask-submit").click();

  const item = page.locator('[data-testid^="kanban-subtask-"]').filter({ hasText: seed.title });

  await expect(item).toHaveCount(1);

  const testId = await item.getAttribute("data-testid");
  const taskId = (testId ?? "").replace("kanban-subtask-", "");

  expect(taskId.length).toBeGreaterThan(0);

  if (seed.tags !== undefined || seed.dueAt !== undefined || seed.priority !== undefined) {
    await page.getByTestId(`kanban-subtask-${taskId}`).click();
    await editTaskInModal(page, {
      ...(seed.priority !== undefined ? { priority: seed.priority } : {}),
      ...(seed.dueAt !== undefined ? { dueAt: seed.dueAt } : {}),
      ...(seed.tags !== undefined ? { tags: seed.tags } : {}),
    });
  }

  if ((await page.getByTestId("kanban-details").count()) > 0) {
    await closeCardModal(page);
  }

  await page.goto(`/view/tasks?project=${projectId}`);
  await expect(page.getByTestId("task-list-view")).toBeVisible();

  return taskId;
}

async function createTask(page: Page, seed: TaskSeed): Promise<string> {
  if (new URL(page.url()).searchParams.has("task")) {
    await closeDetails(page);
  }

  if (seed.parentTitle !== undefined) {
    return createSubtask(page, seed);
  }

  await page.getByTestId("create-task-button").click();

  const input = page.getByTestId("task-list-create-input");

  await expect(input).toBeVisible();
  await input.fill(seed.title);
  await page.getByTestId("task-list-create-submit").click();
  await expect(page.getByTestId("task-list-create-panel")).toHaveCount(0);
  await expect(page).toHaveURL(/[?&]task=/u);

  const taskId = new URL(page.url()).searchParams.get("task");

  expect(taskId).not.toBeNull();

  if (hasTaskExtras(seed)) {
    await editTaskDetails(page, seed);
  }

  return taskId as string;
}

async function openKanban(page: Page, projectTitle: string): Promise<void> {
  await page.goto("/view/kanban");
  await expect(page.getByTestId("kanban-view")).toBeVisible();
  // Рабочее пространство само выбирает запомненный проект: отдельного экрана
  // выбора и фильтра проекта на доске больше нет.
  await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle, {
    timeout: 30_000,
  });
  await expect(page).toHaveURL(/[?&]project=/u);
  await expect(page.getByTestId("kanban-columns")).toBeVisible();
}

function column(page: Page, status: keyof typeof STATUS_LABELS) {
  return page.getByTestId(`kanban-column-${status}`);
}

function card(page: Page, taskId: string) {
  return page.getByTestId(`kanban-card-${taskId}`);
}

/** Читает вычисленный CSS production-сборки, а не исходный класс. */
async function computedCss(page: Page, testId: string, property: string): Promise<string> {
  return page
    .getByTestId(testId)
    .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);
}

/** Читает вычисленный CSS произвольного locator (например, focus-visible ring). */
async function computedCssOf(locator: Locator, property: string): Promise<string> {
  return locator.evaluate(
    (element, name) => getComputedStyle(element).getPropertyValue(name),
    property,
  );
}

/**
 * Возвращает прямоугольники отдельных строк текста.
 *
 * `boundingBox()` элемента с переносом даёт объединяющий прямоугольник и не
 * доказывает обтекание float. Range.getClientRects() в Chromium показывает
 * каждую строку, поэтому по ним проверяется реальная геометрия.
 */
async function textLineRects(
  locator: Locator,
): Promise<Array<{ x: number; y: number; width: number; height: number; right: number }>> {
  return locator.evaluate((element) => {
    const range = document.createRange();

    range.selectNodeContents(element);

    return Array.from(range.getClientRects()).map((rect) => ({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      right: rect.right,
    }));
  });
}

/** Разрешает CSS-токен в вычисленный цвет, не завися от сериализации OKLCH. */
async function resolvedColorToken(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement("div");

    probe.style.backgroundColor = `var(${name})`;
    document.body.append(probe);

    const color = getComputedStyle(probe).backgroundColor;

    probe.remove();

    return color;
  }, token);
}

async function selectCardForBulk(page: Page, taskId: string): Promise<void> {
  await page.getByTestId(`kanban-bulk-check-${taskId}`).click();
  await expect(page.getByTestId(`kanban-bulk-check-${taskId}`)).toBeChecked();
}

async function expectBulkCount(page: Page, count: number): Promise<void> {
  await expect(page.getByTestId("kanban-bulk-count")).toHaveText(`Выбрано ${String(count)}`);
}

async function openCardModal(page: Page, taskId: string, title: string): Promise<Locator> {
  await page.getByTestId(`kanban-open-${taskId}`).click();

  const modal = page.getByTestId("kanban-details");

  await expect(modal).toBeVisible();
  await expect(page.getByTestId("kanban-modal-title")).toHaveText(title);

  return modal;
}

async function closeCardModal(page: Page): Promise<void> {
  await page.getByTestId("kanban-details-close").click();
  await expect(page.getByTestId("kanban-details")).toHaveCount(0);
}

async function expectCardInColumn(
  page: Page,
  taskId: string,
  status: keyof typeof STATUS_LABELS,
): Promise<void> {
  await expect(column(page, status).getByTestId(`kanban-card-${taskId}`)).toBeVisible();
  await expect(page.getByTestId(`kanban-pending-${taskId}`)).toHaveCount(0);
}

async function openCardActions(page: Page, taskId: string): Promise<Locator> {
  const trigger = page.getByTestId(`kanban-menu-${taskId}`);
  const menu = page.getByTestId(`kanban-card-menu-${taskId}`);

  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.focus();
    await page.keyboard.press("Enter");
  }

  await expect(menu).toBeVisible();

  return menu;
}

async function waitForCardSettled(page: Page, taskId: string): Promise<void> {
  await expect(card(page, taskId)).not.toHaveAttribute("aria-busy", "true");
}

/**
 * Закрывает модалку задачи, подтверждая отказ от черновика перемещения.
 * Ошибка команды уже показана на доске и не должна блокировать закрытие.
 */
async function closeCardModalWithDiscard(page: Page): Promise<void> {
  const modal = page.getByTestId("kanban-details");

  if ((await modal.count()) === 0) {
    return;
  }

  await page.getByTestId("kanban-details-close").click();

  const discard = page.getByTestId("kanban-draft-discard");

  // Confirm рендерится асинхронно после клика; ждём либо его появление, либо
  // закрытие модалки без подтверждения, вместо синхронной проверки isVisible.
  await Promise.race([
    discard.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined),
    modal.waitFor({ state: "detached", timeout: 5_000 }).catch(() => undefined),
  ]);

  if (await discard.isVisible().catch(() => false)) {
    await discard.click();
  }

  await expect(modal).toHaveCount(0);
}

/**
 * Перенос между колонками после сокращения меню до трёх пунктов идёт через
 * модалку задачи: тот же публичный `task.move`, без drag. Карточка
 * открывается и перемещение подтверждается с клавиатуры; значение select
 * выставляется детерминированно, клавиатурный выбор пункта зависит от
 * платформенного поведения native select.
 */
async function moveWithModalToColumn(
  page: Page,
  taskId: string,
  columnTitle: string,
): Promise<void> {
  const opener = page.getByTestId(`kanban-open-${taskId}`);

  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("kanban-details")).toBeVisible();

  const targetColumnId = await columnIdByTitle(page, columnTitle);
  const field = page.getByTestId("kanban-modal-move-field");

  await field.selectOption(targetColumnId);
  await expect(field).toHaveValue(targetColumnId);

  const moveButton = page.getByTestId("kanban-modal-move");

  await moveButton.focus();
  await page.keyboard.press("Enter");
  await waitForCardSettled(page, taskId);
  await closeCardModalWithDiscard(page);
}

async function moveWithModal(
  page: Page,
  taskId: string,
  target: keyof typeof STATUS_LABELS,
): Promise<void> {
  await moveWithModalToColumn(page, taskId, STATUS_LABELS[target]);
}

async function reorderWithMenu(
  page: Page,
  taskId: string,
  label: "В начало" | "В конец",
): Promise<void> {
  const menu = await openCardActions(page, taskId);
  const button = menu.getByRole("menuitem", { name: label, exact: true });

  await expect(button).toBeVisible();
  await button.focus();
  await page.keyboard.press("Enter");
  await waitForCardSettled(page, taskId);
}

async function cardTitles(page: Page, status: keyof typeof STATUS_LABELS): Promise<string[]> {
  const cards = column(page, status).locator("[data-card-id]");

  return cards.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-card-id") ?? ""),
  );
}

async function columnIdByTitle(page: Page, title: string): Promise<string> {
  const boardColumn = page
    .locator("[data-kanban-column-id]")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });

  await expect(boardColumn).toHaveCount(1);

  const id = await boardColumn.getAttribute("data-kanban-column-id");

  expect(id).not.toBeNull();

  return id as string;
}

async function columnIdList(page: Page): Promise<string[]> {
  return page
    .locator("[data-kanban-column-id]")
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("data-kanban-column-id") ?? ""),
    );
}

async function openColumnMenu(page: Page, columnId: string): Promise<void> {
  await page.locator(`[data-kanban-column-id="${columnId}"] header details summary`).click();
}

async function dragColumn(
  page: Page,
  sourceId: string,
  targetId: string,
  side: "left" | "right" | "center",
): Promise<void> {
  // Держим обе пользовательские колонки в viewport: иначе Playwright не может
  // доставить pointer события к правому краю широкой доски.
  await page.getByTestId("kanban-columns").evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  await page.waitForTimeout(100);

  const source = await page
    .locator(
      `[data-kanban-column-id="${sourceId}"] header button[aria-label^="Перетащить колонку"]`,
    )
    .boundingBox();
  const target = await page.locator(`[data-kanban-column-id="${targetId}"]`).boundingBox();

  expect(source).not.toBeNull();
  expect(target).not.toBeNull();

  if (source === null || target === null) {
    return;
  }

  const x =
    side === "left"
      ? target.x + 20
      : side === "right"
        ? target.x + target.width - 20
        : target.x + target.width / 2;

  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, target.y + 24, { steps: 10 });
  await page.mouse.up();
}

async function addColumn(page: Page, title: string, type: "open" | "done"): Promise<string> {
  await openSettings(page);
  await createColumnInSettings(page, title, type);
  await closeSettings(page);

  return columnIdByTitle(page, title);
}

/**
 * Создаёт колонку в уже открытых настройках и дожидается awaited refresh.
 *
 * Домен всегда дописывает колонку в конец, поэтому отдельного поля позиции нет.
 */
async function createColumnInSettings(
  page: Page,
  title: string,
  type: "open" | "done",
): Promise<void> {
  const before = (await settingsColumnIds(page)).length;

  await page.getByTestId("project-settings-column-create-title").fill(title);
  await page.getByTestId("project-settings-column-create-type").selectOption(type);
  await page.getByTestId("project-settings-column-create-submit").click();
  await expect(page.getByTestId("project-settings-column-create-notice")).toContainText(
    "Колонка добавлена",
  );
  await expect.poll(async () => (await settingsColumnIds(page)).length).toBe(before + 1);
  await expect(page.getByTestId("project-settings-column-create-title")).toHaveValue("");
  await expect(page.getByTestId("project-settings-column-create-title")).toBeFocused();
}

async function addCardToColumn(page: Page, columnId: string, title: string): Promise<void> {
  const boardColumn = page.locator(`[data-kanban-column-id="${columnId}"]`);

  await boardColumn.getByRole("button", { name: /Добавить карточку/u }).click();
  const input = boardColumn.locator('input[name="title"]');

  await input.fill(title);
  await input.press("Enter");
  await expect(boardColumn.getByText(title)).toBeVisible();
  await input.press("Escape");
}

async function dragCard(
  page: Page,
  taskId: string,
  target: keyof typeof STATUS_LABELS,
  position: "top" | "bottom" = "bottom",
): Promise<void> {
  const handle = page.getByTestId(`kanban-open-${taskId}`);
  const source = await handle.boundingBox();
  const destination = await column(page, target).boundingBox();

  expect(source).not.toBeNull();
  expect(destination).not.toBeNull();

  if (source === null || destination === null) {
    return;
  }

  const x = destination.x + destination.width / 2;
  const y = position === "top" ? destination.y + 24 : destination.y + destination.height - 16;

  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 10 });
  await page.mouse.up();
}

/** Бросает карточку в нижнюю половину `afterTaskId`: между ней и следующей. */
async function dragCardAfter(page: Page, taskId: string, afterTaskId: string): Promise<void> {
  const handle = page.getByTestId(`kanban-open-${taskId}`);
  const source = await handle.boundingBox();
  const after = page.getByTestId(`kanban-card-${afterTaskId}`);
  const destination = await after.boundingBox();

  expect(source).not.toBeNull();
  expect(destination).not.toBeNull();

  if (source === null || destination === null) {
    return;
  }

  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    destination.x + destination.width / 2,
    destination.y + destination.height - 4,
    { steps: 10 },
  );
  await page.mouse.up();
}

async function dragCardFromPoint(
  page: Page,
  source: { readonly x: number; readonly y: number },
  target: keyof typeof STATUS_LABELS,
): Promise<void> {
  const destination = await column(page, target).boundingBox();

  expect(destination).not.toBeNull();

  if (destination === null) {
    return;
  }

  const x = destination.x + destination.width / 2;
  const y = destination.y + destination.height - 16;

  await page.mouse.move(source.x, source.y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 10 });
  await page.mouse.up();
}

async function filterByProject(page: Page, projectTitle: string): Promise<void> {
  // Проект задаётся рабочим пространством, а не фильтром доски.
  await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
  await expect(page).toHaveURL(/[?&]project=/u);
}

async function openBoard(page: Page): Promise<void> {
  await page.goto("/view/kanban");
  await expect(page.getByTestId("kanban-view")).toBeVisible();
}

async function createProjectOnBoard(
  page: Page,
  title: string,
  options: { readonly doubleSubmit?: boolean; readonly description?: string } = {},
): Promise<void> {
  const firstProject = page.getByTestId("kanban-create-first-project");

  if (await firstProject.isVisible().catch(() => false)) {
    await firstProject.click();
  } else {
    await page.getByTestId("projects-create-button").click();
  }

  const form = page.getByTestId("project-form");

  await expect(form).toBeVisible();
  await form.getByLabel("Название проекта", { exact: true }).fill(title);

  if (options.description !== undefined) {
    await form.getByLabel("Описание (Markdown)", { exact: true }).fill(options.description);
  }

  const submit = form.getByRole("button", { name: "Создать проект" });

  if (options.doubleSubmit === true) {
    await submit.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
  } else {
    await submit.click();
  }

  await expect(form).toHaveCount(0);
  await expect(page.getByTestId("kanban-board-title")).toHaveText(title);
  await expect(
    page.getByTestId("projects-sidebar-list").getByRole("button", { name: title, exact: true }),
  ).toHaveCount(1);
}

async function openProjectsMode(page: Page): Promise<void> {
  await page.goto("/view/projects");
  await expect(page.getByTestId("projects-overview")).toBeVisible();
}

/**
 * Вход в workspace из shell: единственный пункт «Проекты» ведёт в обзор с
 * `entry=1`, а обзор восстанавливает последнее представление.
 */
async function openProjectsFromNav(page: Page): Promise<void> {
  await page.goto("/");

  await page
    .getByTestId("desktop-sidebar")
    .getByRole("link", { name: "Проекты", exact: true })
    .click();
  await expect
    .poll(() => new URL(page.url()).pathname)
    .toMatch(/^\/view\/(projects|kanban|tasks)$/u);
}

/**
 * Догружает страницы сетки, пока карточка проекта не появится.
 *
 * Проекты упорядочены `createdAt asc`, поэтому только что созданный проект
 * может оказаться за границей первой страницы.
 */
async function revealProjectCard(page: Page, projectId: string): Promise<void> {
  const card = page.getByTestId(`projects-overview-card-${projectId}`);

  // До первой страницы обзора нет ни карточек, ни кнопки «Показать ещё».
  // Без ожидания цикл ниже мог сразу завершиться и не догрузить проект.
  await expect(page.getByTestId("projects-overview-grid")).toBeVisible();

  let guard = 0;

  while (
    !(await card.isVisible()) &&
    (await page.getByTestId("projects-overview-load-more").count()) > 0 &&
    guard < 30
  ) {
    const count = await page.locator('[data-testid^="projects-overview-card-"]').count();

    await page.getByTestId("projects-overview-load-more").click();
    await expect
      .poll(async () => page.locator('[data-testid^="projects-overview-card-"]').count())
      .toBeGreaterThan(count);
    guard += 1;
  }

  await expect(card).toBeVisible();
}

async function expectProjectCounts(
  page: Page,
  projectId: string,
  counts: Record<keyof typeof STATUS_LABELS, number>,
  overdue: number,
): Promise<void> {
  await expect(page.getByTestId(`projects-overview-card-${projectId}`)).toBeVisible();

  for (const status of Object.keys(STATUS_LABELS) as Array<keyof typeof STATUS_LABELS>) {
    await expect(page.getByTestId(`projects-overview-count-${projectId}-${status}`)).toHaveText(
      String(counts[status]),
    );
  }

  await expect(page.getByTestId(`projects-overview-total-${projectId}`)).toHaveText(
    String(Object.values(counts).reduce((sum, value) => sum + value, 0)),
  );
  await expect(page.getByTestId(`projects-overview-overdue-${projectId}`)).toHaveText(
    `Просрочено: ${String(overdue)}`,
  );
}

async function expectBoardSummary(
  page: Page,
  expected: {
    readonly total: number;
    readonly counts: Record<keyof typeof STATUS_LABELS, number>;
    readonly overdue: number;
  },
): Promise<void> {
  await expect(page.getByTestId("kanban-board-summary")).toBeVisible();
  await expect(page.getByTestId("kanban-summary-total")).toHaveText(String(expected.total));

  // Заголовок показывает фактические default-колонки нового проекта.
  for (const status of ["todo", "in_progress", "done"] as const) {
    await expect(page.getByTestId(`kanban-summary-${status}`)).toHaveText(
      String(expected.counts[status]),
    );
  }

  await expect(page.getByTestId("kanban-summary-overdue")).toHaveText(String(expected.overdue));
}

async function projectIdByOption(page: Page, title: string): Promise<string> {
  const item = page
    .getByTestId("projects-sidebar-list")
    .locator('[data-testid^="projects-sidebar-item-"]')
    .filter({ hasText: title });

  await expect(item).toHaveCount(1);

  const testId = await item.getAttribute("data-testid");
  const projectId = (testId ?? "").replace("projects-sidebar-item-", "");

  expect(projectId.length).toBeGreaterThan(0);

  return projectId;
}

interface BoardTaskSeed {
  readonly projectTitle?: string;
  readonly title: string;
  readonly status?: keyof typeof STATUS_LABELS;
  readonly parentTitle?: string;
  readonly tags?: string;
  readonly dueAt?: string;
  readonly priority?: string;
  /** Открыть общую кнопку «Новая задача», а не кнопку колонки. */
  readonly viaGeneral?: boolean;
  /** Проверить, что кнопка колонки предустановила статус. */
  readonly expectPrefilledStatus?: boolean;
}

async function createSubtaskOnBoard(page: Page, seed: BoardTaskSeed): Promise<string> {
  const parent = page
    .getByTestId("kanban-view")
    .locator("[data-card-id]")
    .filter({ hasText: seed.parentTitle ?? "" });

  await expect(parent).toHaveCount(1);

  const parentId = await parent.getAttribute("data-card-id");

  expect(parentId).not.toBeNull();
  await page.getByTestId(`kanban-open-${parentId}`).click();
  await expect(page.getByTestId("kanban-details")).toBeVisible();
  await page.getByTestId("kanban-subtask-create").click();
  await page.getByTestId("kanban-subtask-input").fill(seed.title);

  if (seed.status !== undefined) {
    await page
      .getByRole("combobox", { name: "Колонка подзадачи", exact: true })
      .selectOption({ label: STATUS_LABELS[seed.status] });
  }

  await page.getByTestId("kanban-subtask-submit").click();

  const item = page.locator('[data-testid^="kanban-subtask-"]').filter({ hasText: seed.title });

  await expect(item).toHaveCount(1);

  const testId = await item.getAttribute("data-testid");
  const taskId = (testId ?? "").replace("kanban-subtask-", "");

  expect(taskId.length).toBeGreaterThan(0);

  if (seed.tags !== undefined || seed.dueAt !== undefined || seed.priority !== undefined) {
    await page.getByTestId(`kanban-subtask-${taskId}`).click();
    await editTaskInModal(page, {
      ...(seed.priority !== undefined ? { priority: seed.priority } : {}),
      ...(seed.dueAt !== undefined ? { dueAt: seed.dueAt } : {}),
      ...(seed.tags !== undefined ? { tags: seed.tags } : {}),
    });
  }

  if ((await page.getByTestId("kanban-details").count()) > 0) {
    await closeCardModal(page);
  }

  return taskId;
}

async function createTaskOnBoard(page: Page, seed: BoardTaskSeed): Promise<string> {
  if (seed.parentTitle !== undefined) {
    return createSubtaskOnBoard(page, seed);
  }

  const general = seed.viaGeneral === true || seed.status === undefined;
  const prefix = general ? "kanban-create" : `kanban-quick-add-${seed.status}`;
  const opener = general
    ? page.getByTestId("kanban-create-task")
    : page.getByTestId(`kanban-quick-add-${seed.status}`);

  await expect(opener).toBeEnabled();
  await opener.click();

  const form = page.getByTestId(`${prefix}-form`);

  await expect(form).toBeVisible();

  if (!general && seed.expectPrefilledStatus === true && seed.status !== undefined) {
    await expect(form).toHaveAttribute("aria-label", new RegExp(STATUS_LABELS[seed.status], "u"));
  }

  const input = page.getByTestId(`${prefix}-input`);

  await input.fill(seed.title);
  await page.keyboard.press("Enter");

  if (general) {
    await expect(form).toHaveCount(0);
  } else {
    // Колоночный composer остаётся открытым для следующей карточки.
    await expect(input).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
  }

  const taskId = await cardIdByTitle(page, seed.title);
  const needsMove = general && seed.status !== undefined && seed.status !== "todo";

  if (needsMove || seed.tags !== undefined || seed.dueAt !== undefined) {
    await page.getByTestId(`kanban-open-${taskId}`).click();
    await expect(page.getByTestId("kanban-details")).toBeVisible();
    await editTaskInModal(page, {
      ...(needsMove && seed.status !== undefined ? { status: seed.status } : {}),
      ...(seed.priority !== undefined ? { priority: seed.priority } : {}),
      ...(seed.dueAt !== undefined ? { dueAt: seed.dueAt } : {}),
      ...(seed.tags !== undefined ? { tags: seed.tags } : {}),
    });
    await closeCardModal(page);
  }

  return taskId;
}

async function cardIdByTitle(page: Page, title: string): Promise<string> {
  const card = page.getByTestId("kanban-view").locator("[data-card-id]").filter({ hasText: title });

  await expect(card).toHaveCount(1);

  const id = await card.getAttribute("data-card-id");

  expect(id).not.toBeNull();

  return id as string;
}

async function expectTaskInList(
  page: Page,
  projectTitle: string,
  taskId: string,
  title: string,
  status: keyof typeof STATUS_LABELS,
): Promise<void> {
  await openTaskList(page);
  await page
    .getByTestId("task-filters")
    .getByRole("combobox", { name: "Проект", exact: true })
    .selectOption({ label: projectTitle });

  const row = page.getByTestId(`task-row-${taskId}`);

  await expect(row).toContainText(title);
  await expect(row).toContainText(STATUS_LABELS[status]);
}

test.describe("канбан в production shell", () => {
  test.describe.configure({ timeout: 240_000 });

  test.describe("десктопный viewport", () => {
    test.use({ viewport: DESKTOP_VIEWPORT });

    // Выполняется первым: база E2E-прогона ещё пуста, поэтому пустое
    // состояние можно проверить без искусственного удаления чужих данных.
    test("первый вход без сохранённого вида открывает пустой канбан и создаёт первый проект", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Первый проект канбана");

      await openProjectsFromNav(page);

      // Без localStorage вход по умолчанию ведёт в канбан, а не в обзор.
      await expect(page).toHaveURL(/\/view\/kanban(\?|$)/u);
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect(page.getByTestId("kanban-empty-projects")).toBeVisible();
      await expect(page.getByTestId("projects-overview")).toHaveCount(0);

      await page.getByTestId("kanban-create-first-project").click();

      const form = page.getByTestId("project-form");

      await expect(form).toBeVisible();
      await form.getByLabel("Название проекта", { exact: true }).fill(projectTitle);
      await form.getByRole("button", { name: "Создать проект" }).click();
      await expect(form).toHaveCount(0);
      await expect(page).toHaveURL(/[?&]project=/u);

      // Создание проекта не изменилось: доска открывает новый проект сразу.
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await expect(page.getByTestId("kanban-summary-total")).toHaveText("0");
      await expect(page.getByTestId("kanban-empty-projects")).toHaveCount(0);
      await expect(
        page.getByTestId("projects-sidebar-list").getByRole("button", {
          name: projectTitle,
          exact: true,
        }),
      ).toHaveCount(1);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
    });

    test("повторный вход из обзора снова открывает канбан без служебного entry", async ({
      page,
    }) => {
      await page.goto("/view/projects");
      await expect(page.getByTestId("projects-overview")).toBeVisible();

      const nav = page
        .getByTestId("desktop-sidebar")
        .getByRole("link", { name: "Проекты", exact: true });

      await nav.click();
      await expect(page).toHaveURL(/\/view\/kanban(\?|$)/u);
      await expect(page).not.toHaveURL(/[?&]entry=/u);

      await page.goto("/view/projects");
      await expect(page.getByTestId("projects-overview")).toBeVisible();

      await nav.click();
      await expect(page).toHaveURL(/\/view\/kanban(\?|$)/u);
      await expect(page).not.toHaveURL(/[?&]entry=/u);
      await expect(page.getByTestId("kanban-view")).toBeVisible();
    });

    test("список и канбан восстанавливаются после reload и повторного входа", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект сохранённого вида");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const projectId = new URL(page.url()).searchParams.get("project") ?? "";

      expect(projectId.length).toBeGreaterThan(0);

      // Явно выбираем список переключателем: последующий вход идёт в список.
      await page.getByTestId("project-view-list").click();
      await expect(page).toHaveURL(new RegExp(`/view/tasks\\?.*project=${projectId}`, "u"));
      await expect(page.getByTestId("task-list-view")).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => window.localStorage.getItem("kanbaner.projects.lastView")))
        .toBe("/view/tasks");

      await page.reload();
      await expect(page.getByTestId("task-list-view")).toBeVisible();

      await openProjectsFromNav(page);
      await expect(page).toHaveURL(new RegExp(`/view/tasks\\?.*project=${projectId}`, "u"));
      await expect(page.getByTestId("task-list-view")).toBeVisible();

      // Канбан сохраняется тем же переключателем и переживает reload и вход.
      await page.getByTestId("project-view-kanban").click();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await expect
        .poll(() => page.evaluate(() => window.localStorage.getItem("kanbaner.projects.lastView")))
        .toBe("/view/kanban");

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      await openProjectsFromNav(page);
      await expect(page).toHaveURL(new RegExp(`/view/kanban\\?.*project=${projectId}`, "u"));
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
    });

    test("неизвестное представление и ошибка чтения localStorage открывают канбан", async ({
      page,
    }) => {
      await page.goto("/view/projects");
      await expect(page.getByTestId("projects-overview")).toBeVisible();

      await page.evaluate(() => {
        window.localStorage.setItem("kanbaner.projects.lastView", '{"broken":true}');
      });

      await page.goto("/view/projects?entry=1");
      await expect(page).toHaveURL(/\/view\/kanban(\?|$)/u);
      await expect(page.getByTestId("kanban-view")).toBeVisible();

      // Запрет чтения ключа вида не должен ронять вход: fallback — канбан.
      await page.addInitScript(() => {
        const original = Storage.prototype.getItem;

        Storage.prototype.getItem = function (key: string): string | null {
          if (key === "kanbaner.projects.lastView") {
            throw new DOMException("Доступ запрещён", "SecurityError");
          }

          return original.call(this, key);
        };
      });

      await page.goto("/view/projects?entry=1");
      await expect(page).toHaveURL(/\/view\/kanban(\?|$)/u);
      await expect(page.getByTestId("kanban-view")).toBeVisible();
    });

    test("смена проекта сохраняет выбранное представление", async ({ page }) => {
      const firstTitle = uniqueTitle("Проект вида первый");
      const secondTitle = uniqueTitle("Проект вида второй");

      await openTaskList(page);
      await createProject(page, firstTitle);

      const firstId = new URL(page.url()).searchParams.get("project") ?? "";

      await createProject(page, secondTitle);

      const secondId = new URL(page.url()).searchParams.get("project") ?? "";

      expect(firstId.length).toBeGreaterThan(0);
      expect(secondId.length).toBeGreaterThan(0);
      expect(secondId).not.toBe(firstId);

      const sidebar = page.getByTestId("projects-sidebar-list");

      await page.getByTestId("project-view-list").click();
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("kanbaner.projects.lastView")))
        .toBe("/view/tasks");

      await sidebar.getByRole("button", { name: firstTitle, exact: true }).click();
      await expect(page.getByTestId("task-list-view")).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/view/tasks\\?.*project=${firstId}`, "u"));
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("kanbaner.projects.lastView")))
        .toBe("/view/tasks");

      await page.getByTestId("project-view-kanban").click();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(firstTitle);
      await expect(page).toHaveURL(new RegExp(`/view/kanban\\?.*project=${firstId}`, "u"));
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("kanbaner.projects.lastView")))
        .toBe("/view/kanban");

      await sidebar.getByRole("button", { name: secondTitle, exact: true }).click();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(secondTitle);
      // Ждём именно второй проект в URL: заголовок обновляется из состояния
      // раньше, чем router.replace фиксирует query string.
      await expect(page).toHaveURL(new RegExp(`/view/kanban\\?.*project=${secondId}`, "u"));
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("kanbaner.projects.lastView")))
        .toBe("/view/kanban");
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("kanbaner.projects.lastProjectId")))
        .toBe(secondId);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(secondTitle);
    });

    test("настраивает проект из канбана с валидацией, dirty-confirm и сохранением query", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект настроек канбана");
      const renamedTitle = uniqueTitle("Канбан переименован");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const projectId = new URL(page.url()).searchParams.get("project") ?? "";

      expect(projectId.length).toBeGreaterThan(0);

      await page.goto(`/view/kanban?project=${projectId}&tag=release`);
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      const opener = page.getByTestId("project-settings-button");
      const dialog = page.getByTestId("project-settings-dialog");
      const input = page.getByTestId("project-settings-title-input");

      // Кнопка доступна с клавиатуры и открывает modal-диалог.
      await opener.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await expect(input).toHaveValue(projectTitle);

      const selection = await input.evaluate((element) => {
        const field = element as HTMLInputElement;

        return { start: field.selectionStart, end: field.selectionEnd };
      });

      expect(selection.start).toBe(0);
      expect(selection.end).toBe(projectTitle.length);

      // Список фактических колонок и форма создания доступны в настройках;
      // удаление и смена типа существующих колонок — нет.
      await expect(page.getByTestId("project-settings-columns")).toBeVisible();
      await expect(page.getByTestId("project-settings-column-create")).toBeVisible();
      await expect(page.getByTestId("project-settings-column-create-type")).toBeVisible();
      await expect(page.getByTestId("kanban-column-form")).toHaveCount(0);
      await expect(page.getByTestId("kanban-add-column")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Удалить колонку" })).toHaveCount(0);
      await expect(dialog.getByRole("combobox")).toHaveCount(1);

      // Пустое название не отправляется и не теряет введённое значение.
      await input.fill("   ");
      await page.getByTestId("project-settings-title-save").click();
      await expect(page.getByTestId("project-settings-title-validation")).toContainText(
        "Укажите название проекта",
      );
      await expect(dialog).toBeVisible();
      await expect(input).toHaveValue("   ");

      // Escape с несохранённым вводом требует подтверждения.
      await input.fill(renamedTitle);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("project-settings-dirty-confirm")).toBeVisible();
      await expect(dialog).toBeVisible();
      await expect(input).toHaveValue(renamedTitle);
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      // Escape внутри подтверждения остаётся в настройках.
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("project-settings-dirty-confirm")).toHaveCount(0);
      await expect(dialog).toBeVisible();

      // Отказ от сохранения закрывает только настройки и возвращает фокус.
      await page.getByTestId("project-settings-done").click();
      await page.getByTestId("project-settings-dirty-discard").click();
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      await opener.click();
      await expect(dialog).toBeVisible();
      await input.fill(renamedTitle);
      await page.getByTestId("project-settings-title-save").click();

      await expect(page.getByTestId("project-settings-title-notice")).toContainText(
        "Название проекта сохранено",
      );
      await expect(input).toHaveValue(renamedTitle);
      await expect(page.getByTestId("kanban-board-title")).toHaveText(renamedTitle);
      await expect(
        page.getByTestId("projects-sidebar-list").getByRole("button", {
          name: renamedTitle,
          exact: true,
        }),
      ).toHaveCount(1);
      await expect(
        page.getByTestId("projects-sidebar-list").getByRole("button", {
          name: projectTitle,
          exact: true,
        }),
      ).toHaveCount(0);
      // ID проекта, маршрут и фильтр не меняются.
      await expect(page).toHaveURL(
        new RegExp(`/view/kanban\\?[^#]*project=${projectId}[^#]*tag=release`, "u"),
      );

      await page.getByTestId("project-settings-done").click();
      await expect(dialog).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(renamedTitle);
      await expect(
        page.getByTestId("kanban-filters").getByRole("searchbox", { name: "Тег" }),
      ).toHaveValue("release");

      // Обзор после reload показывает новое название из хранилища.
      await page.goto(`/view/projects?project=${projectId}`);
      await expect(page.getByTestId("projects-overview")).toBeVisible();
      await revealProjectCard(page, projectId);
      await expect(page.getByTestId(`projects-overview-card-${projectId}`)).toContainText(
        renamedTitle,
      );
    });

    test("Escape в настройках не закрывает inline-создание с черновиком", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект настроек с черновиком");
      const draftTitle = uniqueTitle("Черновик задачи при настройках");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const projectId = new URL(page.url()).searchParams.get("project") ?? "";

      expect(projectId.length).toBeGreaterThan(0);

      await openKanban(page, projectTitle);
      await page.getByTestId("kanban-create-task").click();

      const createPanel = page.getByTestId("kanban-create-panel");
      const draftInput = page.getByTestId("kanban-create-input");

      await expect(createPanel).toBeVisible();
      await draftInput.fill(draftTitle);

      const before = new URL(page.url());

      await page.getByTestId("project-settings-button").click();

      const settingsDialog = page.getByTestId("project-settings-dialog");

      await expect(settingsDialog).toBeVisible();
      await page.keyboard.press("Escape");

      // Закрылись только настройки; inline create и черновик не тронуты.
      await expect(settingsDialog).toHaveCount(0);
      await expect(createPanel).toBeVisible();
      await expect(draftInput).toHaveValue(draftTitle);
      expect(new URL(page.url()).search).toBe(before.search);
      await expect(page.getByTestId("project-settings-button")).toBeFocused();

      // Повторный Escape уже закрывает inline create как раньше.
      await page.keyboard.press("Escape");
      await expect(createPanel).toHaveCount(0);
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
    });

    test("не перезаписывает настройки проекта из второй вкладки и сохраняет ввод", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект конфликта настроек");
      const firstTitle = uniqueTitle("Переименование вкладки A");
      const staleTitle = uniqueTitle("Переименование вкладки B");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const projectUrl = page.url();
      const projectId = new URL(projectUrl).searchParams.get("project") ?? "";

      expect(projectId.length).toBeGreaterThan(0);

      await page.goto(`/view/kanban?project=${projectId}`);
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      const stalePage = await context.newPage();

      await stalePage.goto(`/view/kanban?project=${projectId}`);
      await expect(stalePage.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      // Вкладка B открывает настройки и держит версию до правки вкладки A.
      await stalePage.getByTestId("project-settings-button").click();

      const staleDialog = stalePage.getByTestId("project-settings-dialog");
      const staleInput = stalePage.getByTestId("project-settings-title-input");

      await expect(staleDialog).toBeVisible();
      await expect(staleInput).toHaveValue(projectTitle);
      await staleInput.fill(staleTitle);

      // Вкладка A сохраняет первую версию.
      await renameProject(page, firstTitle);
      await expect(page.getByTestId("kanban-board-title")).toHaveText(firstTitle);

      // Вкладка B отправляет устаревшую версию и получает конфликт.
      await stalePage.getByTestId("project-settings-title-save").click();

      await expect(stalePage.getByTestId("project-settings-title-error")).toContainText(
        "Проект уже изменён в другом месте",
      );
      await expect(staleDialog).toBeVisible();
      await expect(staleInput).toHaveValue(staleTitle);
      // Данные перечитаны: за заголовком уже правка вкладки A.
      await expect(stalePage.getByTestId("kanban-board-title")).toHaveText(firstTitle);

      // Повторная попытка использует актуальную версию и сохраняет ввод.
      await stalePage.getByTestId("project-settings-title-save").click();
      await expect(stalePage.getByTestId("project-settings-title-notice")).toContainText(
        "Название проекта сохранено",
      );
      await expect(stalePage.getByTestId("kanban-board-title")).toHaveText(staleTitle);
      await stalePage.getByTestId("project-settings-done").click();
      await expect(staleDialog).toHaveCount(0);

      await stalePage.reload();
      await expect(stalePage.getByTestId("kanban-board-title")).toHaveText(staleTitle);
      await stalePage.close();
    });

    test("невалидный project из entry не затирает сохранённый проект", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект fallback входа");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const projectId = new URL(page.url()).searchParams.get("project") ?? "";

      expect(projectId.length).toBeGreaterThan(0);

      await openKanban(page, projectTitle);
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("kanbaner.projects.lastProjectId")))
        .toBe(projectId);

      await page.goto("/view/projects?entry=1&project=ghost");

      await expect(page).toHaveURL(new RegExp(`/view/kanban\\?project=${projectId}`, "u"));
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem("kanbaner.projects.lastProjectId")))
        .toBe(projectId);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
    });

    test("вставка над первой карточкой ставит задачу первой и сохраняется после reload", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект верхней вставки");
      const firstTitle = uniqueTitle("Верхняя первая");
      const secondTitle = uniqueTitle("Верхняя вторая");
      const moverTitle = uniqueTitle("Верхняя перемещаемая");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const firstId = await createTask(page, {
        projectTitle,
        title: firstTitle,
        status: "todo",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: secondTitle,
        status: "todo",
      });
      const moverId = await createTask(page, {
        projectTitle,
        title: moverTitle,
        status: "in_progress",
      });

      await openKanban(page, projectTitle);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, secondId]);

      // Целимся в composer под заголовком: раньше эта зона означала append.
      await dragCard(page, moverId, "todo", "top");
      await waitForCardSettled(page, moverId);

      await expect.poll(() => cardTitles(page, "todo")).toEqual([moverId, firstId, secondId]);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([moverId, firstId, secondId]);

      await expectCardInColumn(page, moverId, "todo");
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("3");
    });

    test("вставляет между карточками и добавляет в конец с сохранением порядка", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект между карточками");
      const firstTitle = uniqueTitle("Между первая");
      const secondTitle = uniqueTitle("Между вторая");
      const moverTitle = uniqueTitle("Между перемещаемая");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const firstId = await createTask(page, {
        projectTitle,
        title: firstTitle,
        status: "todo",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: secondTitle,
        status: "todo",
      });
      const moverId = await createTask(page, {
        projectTitle,
        title: moverTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, secondId, moverId]);

      // Нижняя половина первой карточки — это реально между первой и второй.
      await dragCardAfter(page, moverId, firstId);
      await waitForCardSettled(page, moverId);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, moverId, secondId]);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, moverId, secondId]);

      // Нижняя половина последней карточки — append, порядок снова исходный.
      await dragCardAfter(page, moverId, secondId);
      await waitForCardSettled(page, moverId);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, secondId, moverId]);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, secondId, moverId]);
    });

    test("первая карточка на composer остаётся первой, а при прокрутке drop в composer идёт в начало", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект no-op composer");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const firstId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("No-op первая"),
        status: "todo",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("No-op вторая"),
        status: "todo",
      });
      const thirdId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("No-op третья"),
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, secondId, thirdId]);

      // Первая карточка на верхнюю drop-зону — no-op, не append.
      await dragCard(page, firstId, "todo", "top");
      await waitForCardSettled(page, firstId);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, secondId, thirdId]);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect.poll(() => cardTitles(page, "todo")).toEqual([firstId, secondId, thirdId]);

      // Длинная колонка и прокрутка: drop в composer всё равно вставляет
      // задачу перед первой, хотя её top уже отрицательный.
      const trigger = page.getByTestId("kanban-quick-add-todo");
      const input = page.getByTestId("kanban-quick-add-todo-input");
      const scroll = page.getByTestId("kanban-column-scroll-todo");

      await trigger.click();

      for (let index = 1; index <= 12; index += 1) {
        await input.fill(`Composer no-op ${String(index).padStart(2, "0")} ${projectTitle}`);
        await input.press("Enter");
      }

      await expect(page.getByTestId("kanban-count-todo")).toHaveText("15");

      // Последний submit мог ещё держать input disabled: Escape в этот момент
      // теряется и composer остаётся открытым. Сначала ждём возврат фокуса.
      await expect(input).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-quick-add-todo-form")).toHaveCount(0);

      const loadAllTodo = async (expectedTotal: number): Promise<void> => {
        const loadMore = page.getByTestId("kanban-load-more-todo");

        // После reload доска сначала рендерит только первую страницу.
        // Проверка count() без ожидания данных видит 0 кнопок и завершает
        // цикл раньше времени, оставляя 10 карточек из 15.
        await expect
          .poll(async () => {
            const rendered = (await cardTitles(page, "todo")).length;

            return rendered >= expectedTotal || (await loadMore.count()) > 0;
          })
          .toBe(true);

        let guard = 0;

        while ((await loadMore.count()) > 0 && guard < 10) {
          const before = (await cardTitles(page, "todo")).length;

          await loadMore.click();
          await expect
            .poll(async () => (await cardTitles(page, "todo")).length)
            .toBeGreaterThan(before);
          guard += 1;
        }

        // Регрессия: догрузка обязана довести колонку до полного состава.
        await expect.poll(async () => (await cardTitles(page, "todo")).length).toBe(expectedTotal);
      };

      await loadAllTodo(15);
      await scroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

      const ids = await cardTitles(page, "todo");
      const lastId = ids.at(-1) ?? "";

      expect(lastId.length).toBeGreaterThan(0);
      expect(ids).toHaveLength(15);

      await dragCard(page, lastId, "todo", "top");
      await waitForCardSettled(page, lastId);
      await expect
        .poll(() => cardTitles(page, "todo"))
        .toEqual([lastId, firstId, secondId, thirdId, ...ids.slice(3, -1)]);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await loadAllTodo(15);
      await expect
        .poll(() => cardTitles(page, "todo"))
        .toEqual([lastId, firstId, secondId, thirdId, ...ids.slice(3, -1)]);
    });

    test("кнопка добавления под заголовком видна при длинном списке и создаёт карточку", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект composer сверху");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const column = page.getByTestId("kanban-column-todo");
      const header = column.locator("header").first();
      const trigger = page.getByTestId("kanban-quick-add-todo");
      const scroll = page.getByTestId("kanban-column-scroll-todo");

      // Composer — единственная копия, сразу за header и вне прокрутки карточек.
      await expect(
        column.locator('header + [data-testid="kanban-quick-composer-todo"]'),
      ).toHaveCount(1);
      await expect(scroll.getByTestId("kanban-quick-add-todo")).toHaveCount(0);
      await expect(trigger).toHaveCount(1);

      const headerBox = await header.boundingBox();
      const triggerBox = await trigger.boundingBox();
      const scrollBox = await scroll.boundingBox();

      expect(headerBox).not.toBeNull();
      expect(triggerBox).not.toBeNull();
      expect(scrollBox).not.toBeNull();
      expect(triggerBox?.y ?? 0).toBeGreaterThanOrEqual(
        (headerBox?.y ?? 0) + (headerBox?.height ?? 0) - 1,
      );
      expect(scrollBox?.y ?? 0).toBeGreaterThan(triggerBox?.y ?? 0);

      await trigger.click();

      const input = page.getByTestId("kanban-quick-add-todo-input");

      await expect(input).toBeFocused();

      for (let index = 1; index <= 24; index += 1) {
        await input.fill(`Composer ${String(index).padStart(2, "0")} ${projectTitle}`);
        await input.press("Enter");
      }

      await expect(page.getByTestId("kanban-count-todo")).toHaveText("24");
      // Escape после последнего submit теряется, пока input disabled.
      await expect(input).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-quick-add-todo-form")).toHaveCount(0);
      await expect(trigger).toBeVisible();

      // Длинный список получает собственный scroll: composer остаётся над ним
      // и не двигается при прокрутке карточек.
      const metrics = await scroll.evaluate((element) => ({
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }));

      expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

      const afterListBox = await trigger.boundingBox();
      const scrollAfterListBox = await scroll.boundingBox();

      expect(afterListBox).not.toBeNull();
      expect(afterListBox?.y).toBeCloseTo(triggerBox?.y ?? 0, 0);
      expect(scrollAfterListBox?.y ?? 0).toBeGreaterThan(afterListBox?.y ?? 0);

      await scroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await expect(trigger).toBeVisible();

      const afterScrollBox = await trigger.boundingBox();

      expect(afterScrollBox?.y).toBeCloseTo(triggerBox?.y ?? 0, 0);
      await expect(scroll.getByTestId("kanban-quick-add-todo")).toHaveCount(0);
      await expect(
        column.locator("[data-card-id]").filter({ hasText: `Composer 24 ${projectTitle}` }),
      ).toHaveCount(1);

      // Inline-панель создания меняет верхнюю геометрию: высота колонок должна
      // пересчитаться и при открытии, и после закрытия.
      const columns = page.getByTestId("kanban-columns");
      const panel = page.getByTestId("kanban-create-panel");
      const heightBeforePanel = (await columns.boundingBox())?.height ?? 0;

      await page.getByTestId("kanban-create-task").click();
      await expect(panel).toBeVisible();
      await expect(trigger).toBeVisible();
      await expect
        .poll(async () => (await columns.boundingBox())?.height ?? 0)
        .toBeLessThan(heightBeforePanel);

      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await expect
        .poll(async () => (await columns.boundingBox())?.height ?? 0)
        .toBeCloseTo(heightBeforePanel);
    });

    test("показывает проект и задачи в трёх default-колонках", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект доски");
      const todoTitle = uniqueTitle("Туду задача");
      const progressTitle = uniqueTitle("В работе задача");
      const doneTitle = uniqueTitle("Готовая задача");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const todoId = await createTask(page, {
        projectTitle,
        title: todoTitle,
        status: "todo",
        priority: "high",
        dueAt: "2030-01-10",
        tags: "release, backend",
      });
      const progressId = await createTask(page, {
        projectTitle,
        title: progressTitle,
        status: "in_progress",
      });
      const doneId = await createTask(page, {
        projectTitle,
        title: doneTitle,
        status: "done",
      });
      const childTitle = uniqueTitle("Подзадача доски");

      await createTask(page, {
        projectTitle,
        title: childTitle,
        status: "todo",
        parentTitle: todoTitle,
      });

      await openKanban(page, projectTitle);

      await expect(page.getByTestId("kanban-column-title-todo")).toHaveText("ToDo");
      await expect(page.getByTestId("kanban-column-title-in_progress")).toHaveText("In Progress");
      await expect(page.getByTestId("kanban-column-title-done")).toHaveText("Done");
      await expect(page.getByTestId("kanban-column-backlog")).toHaveCount(0);

      await expect(column(page, "todo").getByTestId(`kanban-card-${todoId}`)).toBeVisible();
      await expect(
        column(page, "in_progress").getByTestId(`kanban-card-${progressId}`),
      ).toBeVisible();
      await expect(column(page, "done").getByTestId(`kanban-card-${doneId}`)).toBeVisible();
      await expect(column(page, "todo").locator("[data-card-id]")).toHaveCount(2);
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("2");
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("1");
      await expect(page.getByTestId("kanban-count-done")).toHaveText("1");

      const todoCard = card(page, todoId);

      await expect(todoCard).toContainText(todoTitle);
      // Полные значения полей живут в hint/accessible name: видимого текста
      // приоритета, даты и числа подзадач на компактной карточке нет.
      const priority = page.getByTestId(`kanban-priority-${todoId}`);
      const due = page.getByTestId(`kanban-due-${todoId}`);
      const subtasks = page.getByTestId(`kanban-subtasks-${todoId}`);

      await expect(priority).toHaveAttribute("aria-label", "Приоритет: Высокий");
      await expect(priority).toHaveAttribute("title", "Приоритет: Высокий");
      await expect(priority).toHaveText("");
      await expect(due).toHaveAttribute("aria-label", "Срок 10.01.2030");
      await expect(due).toHaveAttribute("title", "Срок: 10.01.2030");
      await expect(due).toHaveText("");
      await expect(subtasks).toHaveAttribute("aria-label", "Подзадачи: 1");
      await expect(subtasks).toHaveAttribute("title", "Подзадачи: 1");
      await expect(subtasks).toHaveText("");
      await expect(todoCard).not.toContainText("Высокий");
      await expect(todoCard).not.toContainText("10.01.2030");
      await expect(todoCard).not.toContainText("Подзадачи");
      await expect(todoCard).toContainText("release");

      const progressSubtasks = page.getByTestId(`kanban-subtasks-${progressId}`);

      await expect(progressSubtasks).toHaveAttribute("aria-label", "Подзадачи: 0");
      await expect(progressSubtasks).toHaveText("");

      // Колонки и задачи переживают полную перезагрузку страницы.
      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("2");
      await expect(page.getByTestId(`kanban-card-${todoId}`)).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("выбирает цвета доски и колонки с клавиатуры и сохраняет их после reload", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект цветов доски");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      await openSettings(page);

      const projectColor = page.getByTestId("project-settings-color-purple");

      await projectColor.focus();
      await expect(projectColor).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("project-settings-color-notice")).toContainText(
        "Цвет доски сохранён",
      );
      await expect(projectColor).toHaveAttribute("aria-pressed", "true");

      await closeSettings(page);
      await expect
        .poll(() => computedCss(page, "kanban-view", "background-color"))
        .toBe("rgb(242, 236, 249)");

      const menu = page.getByTestId("kanban-column-menu-todo");
      const summary = page.getByLabel("Действия колонки «ToDo»");
      const columnColor = page.getByTestId("kanban-column-color-todo-blue");

      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(menu).toHaveJSProperty("open", true);

      await columnColor.focus();
      await expect(columnColor).toBeFocused();
      await page.keyboard.press("Enter");

      await expect(menu).toHaveJSProperty("open", false);
      await expect(columnColor).toHaveAttribute("aria-pressed", "true");
      await expect(summary).toBeFocused();
      await expect
        .poll(() => computedCss(page, "kanban-column-todo", "background-color"))
        .toBe("rgb(215, 229, 246)");

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await expect
        .poll(() => computedCss(page, "kanban-view", "background-color"))
        .toBe("rgb(242, 236, 249)");
      await expect
        .poll(() => computedCss(page, "kanban-column-todo", "background-color"))
        .toBe("rgb(215, 229, 246)");

      await openSettings(page);
      await expect(page.getByTestId("project-settings-color-purple")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(page.getByTestId("project-settings-color-blue")).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      await closeSettings(page);

      await openColumnMenu(page, await columnIdByTitle(page, "ToDo"));
      await expect(page.getByTestId("kanban-column-color-todo-blue")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(page.getByTestId("kanban-column-color-todo-green")).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });

    test("рендерит Markdown в модале и подсказке, сохраняя hover, клавиатуру и DnD", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект подсказки описания");
      const taskTitle = uniqueTitle("Карточка с подсказкой");
      const description = [
        "## Контекст",
        "",
        "**Важный текст** и [документация](https://example.com/docs).",
        "",
        "- [x] Markdown готов",
        "- [ ] Проверить подсказку",
        "",
        "[Небезопасная ссылка](javascript:alert(1))",
        "",
        '<script>document.body.dataset.markdownXss = "yes"</script>',
        "",
        "Подробное описание карточки с контекстом и пояснением. ".repeat(24),
        "",
        "Финальная строка описания",
      ].join("\n");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await openCardModal(page, taskId, taskTitle);
      await page.getByTestId("kanban-modal-description").click();
      await page.getByTestId("kanban-description-input").fill(description);
      await page.getByTestId("kanban-modal-project").click();

      const modalDescription = page.getByTestId("kanban-modal-description");

      await expect(modalDescription.getByRole("heading", { name: "Контекст" })).toBeVisible();
      await expect(modalDescription.getByText("Важный текст", { exact: true })).toHaveJSProperty(
        "tagName",
        "STRONG",
      );
      await expect(modalDescription).not.toContainText("## Контекст");
      await expect(modalDescription.locator("script")).toHaveCount(0);
      await expect(modalDescription.locator('input[type="checkbox"]')).toHaveCount(2);
      await expect(modalDescription.locator('input[type="checkbox"]').first()).toBeChecked();
      await expect(modalDescription.locator('input[type="checkbox"]').first()).toBeDisabled();

      const modalLink = modalDescription.getByRole("link", { name: "документация" });

      await expect(modalLink).toHaveAttribute("target", "_blank");
      await expect(modalLink).toHaveAttribute("rel", "noreferrer nofollow");
      await expect(modalDescription.getByText("Небезопасная ссылка")).toHaveJSProperty(
        "tagName",
        "SPAN",
      );
      await expect(modalDescription.getByText("Небезопасная ссылка")).not.toHaveAttribute("href");
      expect(await page.evaluate(() => document.body.dataset.markdownXss)).toBeUndefined();
      await closeCardModal(page);

      const card = page.getByTestId(`kanban-card-${taskId}`);
      const openButton = page.getByTestId(`kanban-open-${taskId}`);
      const tooltip = page.getByTestId(`kanban-card-description-${taskId}`);

      await card.hover();
      await expect(tooltip).toHaveCount(0);
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toHaveRole("tooltip");
      await expect(tooltip.getByRole("heading", { name: "Контекст" })).toBeVisible();
      await expect(tooltip.getByText("Важный текст", { exact: true })).toHaveJSProperty(
        "tagName",
        "STRONG",
      );
      await expect(tooltip).not.toContainText("## Контекст");
      await expect(tooltip.locator("script")).toHaveCount(0);
      await expect(tooltip.getByRole("link", { name: "документация" })).toHaveAttribute(
        "href",
        "https://example.com/docs",
      );
      await expect(tooltip).toContainText("Финальная строка описания");
      expect((await tooltip.textContent())?.length ?? 0).toBeGreaterThan(600);
      await expect(openButton).toHaveAttribute(
        "aria-describedby",
        `kanban-card-description-${taskId}`,
      );

      const tooltipBox = await tooltip.boundingBox();
      const viewport = page.viewportSize();

      expect(tooltipBox).not.toBeNull();
      expect(viewport).not.toBeNull();

      if (tooltipBox !== null && viewport !== null) {
        expect(tooltipBox.x).toBeGreaterThanOrEqual(0);
        expect(tooltipBox.y).toBeGreaterThanOrEqual(0);
        expect(tooltipBox.x + tooltipBox.width).toBeLessThanOrEqual(viewport.width);
        expect(tooltipBox.y + tooltipBox.height).toBeLessThanOrEqual(viewport.height);
      }

      // На сам tooltip можно перейти курсором и прокрутить всё описание.
      await tooltip.hover();
      const scrollMetrics = await tooltip.evaluate((element) => ({
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        pointerEvents: getComputedStyle(element).pointerEvents,
      }));

      expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);
      expect(scrollMetrics.pointerEvents).toBe("auto");
      await tooltip.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect.poll(() => tooltip.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await page.waitForTimeout(200);
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText("Финальная строка описания");

      await page.getByTestId("kanban-board-title").hover();
      await expect(tooltip).toHaveCount(0);

      // Порядок фокуса карточки: меню → заголовок → чекбокс в footer.
      await openButton.focus();
      await page.keyboard.press("Shift+Tab");
      await expect(page.getByTestId(`kanban-menu-${taskId}`)).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(openButton).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByTestId(`kanban-bulk-check-${taskId}`)).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(openButton).toBeFocused();
      await expect(tooltip).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(tooltip).toHaveCount(0);
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);

      // Tooltip исчезает на pointerdown и не остаётся поверх drop preview.
      await card.hover();
      await expect(tooltip).toBeVisible();
      await dragCard(page, taskId, "in_progress");
      await expect(tooltip).toHaveCount(0);
      await expectCardInColumn(page, taskId, "in_progress");
    });

    test("увеличивает рабочую типографику без мобильного overflow", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект читаемой типографики");
      const taskTitle = uniqueTitle("Карточка с крупным текстом");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      await expect.poll(() => computedCss(page, `kanban-open-${taskId}`, "font-size")).toBe("15px");
      await expect
        .poll(() => computedCss(page, `kanban-priority-${taskId}`, "font-size"))
        .toBe("13px");
      await expect
        .poll(() => computedCss(page, "kanban-column-title-todo", "font-size"))
        .toBe("15px");

      await page.setViewportSize(MOBILE_VIEWPORT);
      await expect(card(page, taskId)).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("применяет тонкий тематический скроллбар к странице и вложенным спискам", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект тонких скроллбаров");
      const taskTitle = uniqueTitle("Карточка с тонким скроллбаром");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await createTask(page, { projectTitle, title: taskTitle, status: "todo" });
      await openKanban(page, projectTitle);

      const root = page.locator("html");
      const scrollArea = page.getByTestId("kanban-column-scroll-todo");
      const lightThumb = await resolvedColorToken(page, "--muted-foreground");

      await expect.poll(() => computedCssOf(root, "scrollbar-width")).toBe("thin");
      await expect.poll(() => computedCssOf(scrollArea, "scrollbar-width")).toBe("thin");

      const rootColor = await computedCssOf(root, "scrollbar-color");
      const nestedColor = await computedCssOf(scrollArea, "scrollbar-color");

      expect(rootColor).toContain(lightThumb);
      expect(nestedColor).toBe(rootColor);

      await page.evaluate(() => document.documentElement.classList.add("dark"));
      const darkThumb = await resolvedColorToken(page, "--muted-foreground");

      await expect.poll(() => computedCssOf(scrollArea, "scrollbar-color")).toContain(darkThumb);

      // Высокий контраст ОС важнее авторского цвета.
      await page.emulateMedia({ forcedColors: "active" });
      await expect.poll(() => computedCssOf(scrollArea, "scrollbar-color")).toBe("auto");
      await page.emulateMedia({ forcedColors: "none" });

      await page.setViewportSize(MOBILE_VIEWPORT);
      await expectNoHorizontalOverflow(page);
    });

    test("даёт различимые акценты приоритетов, не заливая карточку", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект приоритетов");
      const highTitle = uniqueTitle("Высокий приоритет");
      const mediumTitle = uniqueTitle("Средний приоритет");
      const lowTitle = uniqueTitle("Низкий приоритет");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const highId = await createTask(page, {
        projectTitle,
        title: highTitle,
        priority: "high",
      });
      const mediumId = await createTask(page, {
        projectTitle,
        title: mediumTitle,
        priority: "medium",
      });
      const lowId = await createTask(page, {
        projectTitle,
        title: lowTitle,
        priority: "low",
      });

      await openKanban(page, projectTitle);

      const stripes: string[] = [];
      const badges: string[] = [];
      const cardBackground = await resolvedColorToken(page, "--card");

      for (const [taskId, priority] of [
        [highId, "high"],
        [mediumId, "medium"],
        [lowId, "low"],
      ] as const) {
        const taskCard = card(page, taskId);
        const badge = page.getByTestId(`kanban-priority-${taskId}`);

        await expect(taskCard).toHaveAttribute("data-priority", priority);
        await expect(badge).toHaveAttribute("data-priority", priority);
        // Заливка остаётся карточной: акцент только в полосе и флажке.
        await expect
          .poll(() => computedCss(page, `kanban-card-${taskId}`, "background-color"))
          .toBe(cardBackground);
        await expect
          .poll(() => computedCss(page, `kanban-card-${taskId}`, "border-left-width"))
          .toBe("3px");

        stripes.push(await computedCss(page, `kanban-card-${taskId}`, "border-left-color"));
        badges.push(await computedCss(page, `kanban-priority-${taskId}`, "background-color"));
      }

      expect(new Set(stripes).size).toBe(3);
      expect(new Set(badges).size).toBe(3);
      await expectNoHorizontalOverflow(page);
    });

    test("сохраняет акцент приоритета после выбора карточки и обновления тегов", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект приоритета и тегов");
      const taskTitle = uniqueTitle("Высокий приоритет и теги");
      const tagText = uniqueTitle("метка");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        priority: "high",
      });

      await openKanban(page, projectTitle);

      const taskCard = card(page, taskId);
      const badge = page.getByTestId(`kanban-priority-${taskId}`);

      await expect(taskCard).toHaveAttribute("data-priority", "high");
      await expect(badge).toHaveAttribute("data-priority", "high");
      await expect
        .poll(() => computedCss(page, `kanban-card-${taskId}`, "border-left-width"))
        .toBe("3px");

      const beforeLeft = await computedCss(page, `kanban-card-${taskId}`, "border-left-color");
      const beforeRight = await computedCss(page, `kanban-card-${taskId}`, "border-right-color");

      // Полоса — акцент приоритета, а не обычная серая граница.
      expect(beforeLeft).not.toBe(beforeRight);

      // Открытие карточки переводит selected false→true: левая полоса
      // приоритета не должна сбрасываться shorthand-границей.
      await openCardModal(page, taskId, taskTitle);
      await expect
        .poll(() => computedCss(page, `kanban-card-${taskId}`, "border-left-color"))
        .toBe(beforeLeft);

      // Меняем только теги существующим inline quick-save путём.
      await editTaskInModal(page, { tags: tagText });
      await closeCardModal(page);

      // Сразу без reload: приоритет и акцент не потеряны, тег сохранён.
      await expect(taskCard).toHaveAttribute("data-priority", "high");
      await expect(badge).toHaveAttribute("data-priority", "high");
      await expect
        .poll(() => computedCss(page, `kanban-card-${taskId}`, "border-left-color"))
        .toBe(beforeLeft);
      await expect(taskCard).toContainText(tagText);

      // И после reload приоритет, цвет и тег остаются прежними.
      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      await expect(taskCard).toHaveAttribute("data-priority", "high");
      await expect(badge).toHaveAttribute("data-priority", "high");
      await expect
        .poll(() => computedCss(page, `kanban-card-${taskId}`, "border-left-color"))
        .toBe(beforeLeft);
      await expect(taskCard).toContainText(tagText);
    });

    test("сохраняет читаемый фон палитры в light и dark темах", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект тем палитры");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      await openSettings(page);
      await page.getByTestId("project-settings-color-red").click();
      await expect(page.getByTestId("project-settings-color-notice")).toContainText(
        "Цвет доски сохранён",
      );
      await closeSettings(page);

      await openColumnMenu(page, await columnIdByTitle(page, "ToDo"));
      await page.getByTestId("kanban-column-color-todo-purple").click();
      await expect(page.getByTestId("kanban-column-color-todo-purple")).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      const title = page.getByTestId("kanban-column-title-todo");
      const summary = page.getByLabel("Действия колонки «ToDo»");
      const palette = page.getByTestId("kanban-column-color-todo-purple");

      // Открываем меню с клавиатуры и доходим до выбранного цвета ровно по
      // DOM-порядку BOARD_COLORS, чтобы проверить не только фон, но и
      // focus-visible ring контрола палитры.
      await summary.focus();
      await page.keyboard.press("Enter");

      for (const item of [
        "kanban-column-rename-todo",
        "kanban-column-move-right-todo",
        "kanban-column-color-todo-default",
        "kanban-column-color-todo-slate",
        "kanban-column-color-todo-blue",
        "kanban-column-color-todo-green",
        "kanban-column-color-todo-yellow",
        "kanban-column-color-todo-orange",
        "kanban-column-color-todo-red",
        "kanban-column-color-todo-purple",
      ]) {
        await page.keyboard.press("Tab");
        await expect(page.getByTestId(item)).toBeFocused();
      }

      const lightForeground = await resolvedColorToken(page, "--foreground");
      const lightMuted = await resolvedColorToken(page, "--muted-foreground");
      const lightAccent = await resolvedColorToken(page, "--accent");
      const lightRing = await resolvedColorToken(page, "--ring");

      expect(await computedCssOf(title, "color")).toBe(lightForeground);
      expect(await computedCssOf(summary, "color")).toBe(lightMuted);
      expect(await computedCssOf(palette, "color")).toBe(lightForeground);
      expect(await computedCssOf(palette, "background-color")).toBe(lightAccent);
      expect(await computedCssOf(palette, "box-shadow")).not.toBe("none");

      await expect
        .poll(() => computedCss(page, "kanban-view", "background-color"))
        .toBe("rgb(249, 234, 234)");
      await expect
        .poll(() => computedCss(page, "kanban-column-todo", "background-color"))
        .toBe("rgb(231, 221, 244)");

      await page.evaluate(() => document.documentElement.classList.add("dark"));

      const darkForeground = await resolvedColorToken(page, "--foreground");
      const darkMuted = await resolvedColorToken(page, "--muted-foreground");
      const darkAccent = await resolvedColorToken(page, "--accent");
      const darkRing = await resolvedColorToken(page, "--ring");

      await expect
        .poll(() => computedCss(page, "kanban-view", "background-color"))
        .toBe("rgb(43, 28, 31)");
      await expect
        .poll(() => computedCss(page, "kanban-column-todo", "background-color"))
        .toBe("rgb(52, 42, 68)");
      expect(await computedCssOf(title, "color")).toBe(darkForeground);
      expect(await computedCssOf(summary, "color")).toBe(darkMuted);
      expect(await computedCssOf(palette, "color")).toBe(darkForeground);
      expect(await computedCssOf(palette, "background-color")).toBe(darkAccent);
      expect(await computedCssOf(palette, "box-shadow")).not.toBe("none");

      // Темы действительно меняют text/control/focus-палитру, а не только фон.
      expect(darkForeground).not.toBe(lightForeground);
      expect(darkMuted).not.toBe(lightMuted);
      expect(darkAccent).not.toBe(lightAccent);
      expect(darkRing).not.toBe(lightRing);

      await page.evaluate(() => document.documentElement.classList.remove("dark"));
      await expect
        .poll(() => computedCss(page, "kanban-view", "background-color"))
        .toBe("rgb(249, 234, 234)");
      expect(await computedCssOf(title, "color")).toBe(lightForeground);
      await expectNoHorizontalOverflow(page);
    });

    test("добавляет, переименовывает и переставляет колонки с сохранением после reload", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект CRUD колонок");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const openId = await addColumn(page, "Проверка", "open");
      const doneId = await addColumn(page, "Done 2", "done");
      const openSlug = `column-${openId}`;

      // Переименование через меню заголовка.
      await openColumnMenu(page, openId);
      await page.getByTestId(`kanban-column-rename-${openSlug}`).click();
      await page.getByTestId(`kanban-column-rename-input-${openSlug}`).fill("Проверка 2");
      await page.getByTestId(`kanban-column-rename-submit-${openSlug}`).click();
      await expect(page.getByRole("heading", { name: "Проверка 2", exact: true })).toBeVisible();

      // Перемещение влево: пользовательская колонка встаёт перед Done.
      await openColumnMenu(page, openId);
      await page.getByTestId(`kanban-column-move-left-${openSlug}`).click();
      await expect
        .poll(async () => {
          const ids = await columnIdList(page);

          return ids.indexOf(openId);
        })
        .toBe(2);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      const order = await columnIdList(page);

      expect(order.indexOf(openId)).toBe(2);
      expect(order.indexOf(doneId)).toBe(4);
      await expect(page.getByRole("heading", { name: "Проверка 2", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Done 2", exact: true })).toBeVisible();
    });

    test("закрывает меню колонки кликом вне, Escape и после действия", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект меню колонки");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const menu = page.getByTestId("kanban-column-menu-todo");
      const summary = page.getByLabel("Действия колонки «ToDo»");

      // Клик по свободному месту доски закрывает меню без возврата фокуса.
      await summary.click();
      await expect(menu).toHaveJSProperty("open", true);
      await page.getByTestId("kanban-view").click({ position: { x: 3, y: 3 } });
      await expect(menu).toHaveJSProperty("open", false);

      // Escape закрывает меню и возвращает фокус на trigger.
      await summary.click();
      await expect(menu).toHaveJSProperty("open", true);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveJSProperty("open", false);
      await expect(summary).toBeFocused();

      // Выбор действия тоже не оставляет меню открытым: форма переименования
      // заменяет заголовок вместе с `<details>`.
      await summary.click();
      await expect(menu).toHaveJSProperty("open", true);
      await page.getByTestId("kanban-column-rename-todo").click();
      await expect(menu).toHaveCount(0);
      await expect(page.getByTestId("kanban-column-rename-input-todo")).toBeVisible();

      await page.getByTestId("kanban-column-rename-input-todo").press("Escape");
      await expect(page.getByTestId("kanban-column-rename-input-todo")).toHaveCount(0);
    });

    test("клавиатурный Escape в inline-редакторе не перехватывается открытым меню колонки", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект Escape меню");
      const taskTitle = uniqueTitle("Задача Escape меню");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const menu = page.getByTestId("kanban-column-menu-todo");
      const summary = page.getByLabel("Действия колонки «ToDo»");
      const opener = page.getByTestId(`kanban-open-${taskId}`);

      const tabUntil = async (testId: string): Promise<void> => {
        for (let index = 0; index < 20; index += 1) {
          await page.keyboard.press("Tab");

          const focused = await page.evaluate(
            () => document.activeElement?.getAttribute("data-testid") ?? null,
          );

          if (focused === testId) {
            return;
          }
        }

        throw new Error(`Фокус не дошёл до ${testId}`);
      };

      // Меню открывается с клавиатуры и остаётся открытым, пока фокус
      // уходит по Tab к карточке.
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(menu).toHaveJSProperty("open", true);

      await tabUntil(`kanban-open-${taskId}`);
      await expect(opener).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(menu).toHaveJSProperty("open", true);
      await expect(page.getByTestId("kanban-modal-title")).toBeVisible();

      await tabUntil("kanban-modal-title");
      await expect(page.getByTestId("kanban-modal-title")).toBeFocused();
      await page.keyboard.press("Enter");

      const titleInput = page.getByTestId("kanban-title-input");

      await expect(titleInput).toBeVisible();
      await titleInput.fill(uniqueTitle("Черновик Escape меню"));

      // Один Escape отменяет inline-редактор. Открытое меню колонки не
      // перехватывает событие и не переносит фокус на summary.
      await page.keyboard.press("Escape");
      await expect(titleInput).toHaveCount(0);
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(taskTitle);
      await expect(page.getByTestId("kanban-modal-title")).toBeFocused();
      await expect(menu).toHaveJSProperty("open", false);
    });

    test("отмена удаления колонки закрывает меню и возвращает фокус на summary", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект отмены удаления колонки");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const menu = page.getByTestId("kanban-column-menu-todo");
      const summary = page.getByLabel("Действия колонки «ToDo»");
      const deleteItem = page.getByTestId("kanban-column-delete-todo");

      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(menu).toHaveJSProperty("open", true);

      // Явный порядок для первой колонки: у неё move-left disabled и потому
      // пропускается Tab: summary → rename → move-right → палитра.
      for (const item of [
        "kanban-column-rename-todo",
        "kanban-column-move-right-todo",
        "kanban-column-color-todo-default",
      ]) {
        await page.keyboard.press("Tab");
        await expect(page.getByTestId(item)).toBeFocused();
      }

      // Восемь цветов контракта идут в DOM порядке BOARD_COLORS; после
      // последнего Tab ведёт ровно на «Удалить колонку».
      for (const color of ["slate", "blue", "green", "yellow", "orange", "red", "purple"]) {
        await page.keyboard.press("Tab");
        await expect(page.getByTestId(`kanban-column-color-todo-${color}`)).toBeFocused();
      }

      await page.keyboard.press("Tab");
      await expect(deleteItem).toBeFocused();
      await page.keyboard.press("Enter");

      const dialog = page.getByTestId("kanban-column-delete-dialog");

      await expect(dialog).toBeVisible();
      await expect(menu).toHaveJSProperty("open", false);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(menu).toHaveJSProperty("open", false);
      await expect(summary).toBeFocused();
    });

    test("переставляет колонки pointer DnD до/после/no-op и card drop header не меняет порядок", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект DnD колонок");
      const taskTitle = uniqueTitle("Карточка DnD колонок");

      await openTaskList(page);
      await createProject(page, projectTitle);

      await createTask(page, { projectTitle, title: taskTitle, status: "todo" });
      await openKanban(page, projectTitle);

      const columnA = await addColumn(page, "DnD A", "open");
      const columnB = await addColumn(page, "DnD B", "open");
      const baseline = await columnIdList(page);

      // Перед A: B встаёт между Done и A.
      await dragColumn(page, columnB, columnA, "left");
      await expect
        .poll(async () => {
          const ids = await columnIdList(page);

          return ids.indexOf(columnB) === ids.indexOf(columnA) - 1;
        })
        .toBe(true);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect
        .poll(async () => {
          const ids = await columnIdList(page);

          return ids.indexOf(columnB) === ids.indexOf(columnA) - 1;
        })
        .toBe(true);

      // После A: исходный порядок.
      await dragColumn(page, columnB, columnA, "right");
      await expect.poll(() => columnIdList(page)).toEqual(baseline);

      // No-op: drag на себя не меняет порядок и не отправляет команду.
      await dragColumn(page, columnB, columnB, "center");
      await expect.poll(() => columnIdList(page)).toEqual(baseline);

      // Drop карточки на header целевой колонки не переставляет колонки.
      const taskId = await cardIdByTitle(page, taskTitle);

      await page.getByTestId("kanban-columns").evaluate((element) => {
        element.scrollLeft = 0;
      });
      await page.waitForTimeout(100);

      await dragCard(page, taskId, "in_progress", "top");
      await waitForCardSettled(page, taskId);
      await expectCardInColumn(page, taskId, "in_progress");
      await expect.poll(() => columnIdList(page)).toEqual(baseline);
    });

    test("удаляет колонку с переносом задач в выбранный target", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект удаления колонки");
      const movedTitle = uniqueTitle("Перенесённая задача");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const tempId = await addColumn(page, "Временная", "open");

      await addCardToColumn(page, tempId, movedTitle);
      await expect(page.getByTestId("kanban-count-column-" + tempId)).toHaveText("1");

      await openColumnMenu(page, tempId);
      await page.getByTestId(`kanban-column-delete-${"column-" + tempId}`).click();

      const dialog = page.getByTestId("kanban-column-delete-dialog");

      await expect(dialog).toBeVisible();
      await expect(page.getByTestId("kanban-column-delete-moved-count")).toHaveText("1");
      await page.getByTestId("kanban-column-delete-target").selectOption({ label: "ToDo" });
      await page.getByTestId("kanban-column-delete-confirm").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator(`[data-kanban-column-id="${tempId}"]`)).toHaveCount(0);

      await expect(column(page, "todo").getByText(movedTitle)).toBeVisible();
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("1");

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.locator(`[data-kanban-column-id="${tempId}"]`)).toHaveCount(0);
      await expect(column(page, "todo").getByText(movedTitle)).toBeVisible();
    });

    test("поддерживает несколько Done-колонок и проставляет completedAt", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект двух Done");
      const taskTitle = uniqueTitle("Задача в Done 2");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);

      const doneId = await addColumn(page, "Done 2", "done");

      await moveWithModalToColumn(page, taskId, "Done 2");
      await expect(
        page.locator(`[data-kanban-column-id="${doneId}"]`).getByTestId(`kanban-card-${taskId}`),
      ).toBeVisible();

      await page.getByTestId(`kanban-open-${taskId}`).click();

      const details = page.getByTestId("kanban-details");

      await expect(details).toBeVisible();
      await expect(page.getByTestId("kanban-modal-completed")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-status")).toHaveText("Done 2");

      const completedBeforeReload =
        (await page.getByTestId("kanban-modal-completed").textContent()) ?? "";

      expect(completedBeforeReload).toMatch(/^Завершено: \d{2}\.\d{2}\.\d{4}$/u);

      await closeCardModalWithDiscard(page);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);

      // Задача остаётся в дополнительной Done-колонке после reload.
      await expect(
        page.locator(`[data-kanban-column-id="${doneId}"]`).getByTestId(`kanban-card-${taskId}`),
      ).toBeVisible();

      // Query может восстановить открытую задачу сам; иначе открываем её тем
      // же публичным путём, что и до reload.
      if ((await page.getByTestId("kanban-details").count()) === 0) {
        await openCardModal(page, taskId, taskTitle);
      } else {
        await expect(page.getByTestId("kanban-modal-title")).toHaveText(taskTitle);
      }

      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-status")).toHaveText("Done 2");
      await expect(page.getByTestId("kanban-modal-completed")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-completed")).toHaveText(completedBeforeReload);
    });

    test("legacy Backlog материализуется публичным legacy status и виден на доске", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект legacy Backlog");
      const taskTitle = uniqueTitle("Legacy задача");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const projectId = new URL(page.url()).searchParams.get("project");

      expect(projectId).not.toBeNull();

      await page.goto(`/view/tasks?project=${String(projectId)}&status=backlog`);
      await expect(page.getByTestId("task-list-view")).toBeVisible();
      await expect(page.getByTestId("task-list-legacy-status")).toBeVisible();

      await page.getByTestId("create-task-button").click();
      await page.getByTestId("task-list-create-input").fill(taskTitle);
      await page.getByTestId("task-list-create-submit").click();
      await expect(page.getByTestId("task-list-create-panel")).toHaveCount(0);
      await closeDetails(page);

      await openKanban(page, projectTitle);

      await expect(page.getByTestId("kanban-column-title-backlog")).toHaveText("Backlog");
      await expect(page.getByTestId("kanban-count-backlog")).toHaveText("1");
      await expect(column(page, "backlog").getByText(taskTitle)).toBeVisible();

      const order = await columnIdList(page);

      expect(order).toHaveLength(4);
      expect(order[0]).toBe(`column-${String(projectId)}-legacy-backlog`);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.getByTestId("kanban-count-backlog")).toHaveText("1");
    });

    test("перемещает карточку drag-and-drop и синхронизирует список", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект DnD");
      const draggedTitle = uniqueTitle("Перетаскиваемая задача");
      const otherTitle = uniqueTitle("Соседняя задача");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const draggedId = await createTask(page, {
        projectTitle,
        title: draggedTitle,
        status: "todo",
      });
      await createTask(page, { projectTitle, title: otherTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await expectCardInColumn(page, draggedId, "todo");

      await dragCard(page, draggedId, "in_progress");
      await expectCardInColumn(page, draggedId, "in_progress");
      await expect(page.getByTestId(`kanban-card-${draggedId}`)).not.toHaveAttribute(
        "aria-busy",
        "true",
      );

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expectCardInColumn(page, draggedId, "in_progress");

      // Список показывает тот же статус после команды на доске.
      await openTaskList(page);
      await page
        .getByTestId("task-filters")
        .getByRole("combobox", { name: "Проект", exact: true })
        .selectOption({ label: projectTitle });
      await expect(page.getByTestId(`task-row-${draggedId}`)).toContainText("In Progress");

      // Команда из списка видна на доске.
      await page
        .getByTestId(`task-row-${draggedId}`)
        .getByRole("button", { name: `Открыть задачу ${draggedTitle}` })
        .click();

      const details = page.getByTestId("task-details-desktop");

      await expect(details).toContainText(draggedTitle);
      await details
        .getByRole("combobox", { name: "Переместить в", exact: true })
        .selectOption({ label: "Done" });
      await details.getByRole("button", { name: "Переместить", exact: true }).click();
      await expect(details).toContainText("Done");

      await openKanban(page, projectTitle);
      await expectCardInColumn(page, draggedId, "done");
    });

    test("перемещает и переупорядочивает карточки с клавиатуры, порядок переживает reload", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект клавиатуры канбана");
      const firstTitle = uniqueTitle("Первая");
      const secondTitle = uniqueTitle("Вторая");
      const thirdTitle = uniqueTitle("Третья");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const firstId = await createTask(page, { projectTitle, title: firstTitle, status: "todo" });
      const secondId = await createTask(page, { projectTitle, title: secondTitle, status: "todo" });
      const thirdId = await createTask(page, { projectTitle, title: thirdTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([firstId, secondId, thirdId]);

      // Меню с клавиатуры: «В конец» переставляет первую карточку.
      await reorderWithMenu(page, firstId, "В конец");
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([secondId, thirdId, firstId]);

      // «В начало» возвращает её в начало колонки.
      await reorderWithMenu(page, firstId, "В начало");
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([firstId, secondId, thirdId]);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([firstId, secondId, thirdId]);

      // Модалка задачи с клавиатуры меняет статус через `task.move`.
      await moveWithModal(page, thirdId, "done");
      await expectCardInColumn(page, thirdId, "done");

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expectCardInColumn(page, thirdId, "done");
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([firstId, secondId]);
    });

    test("при VERSION_CONFLICT откатывает карточку и не перезаписывает чужую правку", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект конфликта канбана");
      const taskTitle = uniqueTitle("Задача конфликта канбана");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await expectCardInColumn(page, taskId, "todo");

      // Вторая вкладка держит ту же версию задачи.
      const stalePage = await context.newPage();

      await stalePage.goto(
        `/view/kanban?project=${new URL(page.url()).searchParams.get("project")}`,
      );
      await expect(stalePage.getByTestId("kanban-view")).toBeVisible();
      await expect(stalePage.getByTestId(`kanban-card-${taskId}`)).toBeVisible();

      // Конфликт версий проверяется drag-путём: он публикует board-level
      // `kanban-error` и `kanban-conflict-<id>`, тогда как модалка показывает
      // ошибку только внутри себя.
      await dragCard(page, taskId, "done");
      await expectCardInColumn(page, taskId, "done");

      await dragCard(stalePage, taskId, "in_progress");
      await expect(stalePage.getByTestId("kanban-error")).toContainText(
        "Задача уже изменена в другом месте",
      );
      await expect(stalePage.getByTestId(`kanban-conflict-${taskId}`)).toBeVisible();
      // Откат + повторный запрос: карточка показывает серверную правку, а не
      // устаревшую команду второй вкладки.
      await expectCardInColumn(stalePage, taskId, "done");
      await expect(
        column(stalePage, "in_progress").getByTestId(`kanban-card-${taskId}`),
      ).toHaveCount(0);

      // Данные не потеряны и видны в списке в статусе первой вкладки.
      await openTaskList(stalePage);
      await stalePage
        .getByTestId("task-filters")
        .getByRole("combobox", { name: "Проект", exact: true })
        .selectOption({ label: projectTitle });
      await expect(stalePage.getByTestId(`task-row-${taskId}`)).toContainText("Done");

      await stalePage.close();
    });

    test("фильтрует по проекту и тегу с сохранением в query string", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект фильтров канбана");
      const releaseTitle = uniqueTitle("Релизная задача");
      const backendTitle = uniqueTitle("Бэкенд задача");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const releaseId = await createTask(page, {
        projectTitle,
        title: releaseTitle,
        status: "todo",
        tags: "release",
      });
      const backendId = await createTask(page, {
        projectTitle,
        title: backendTitle,
        status: "todo",
        tags: "backend",
      });

      await openKanban(page, projectTitle);
      await expect(page.getByTestId(`kanban-card-${releaseId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${backendId}`)).toBeVisible();
      expect(new URL(page.url()).searchParams.get("project")).not.toBeNull();

      const filters = page.getByTestId("kanban-filters");

      await filters.getByLabel("Тег", { exact: true }).fill("release");
      await expect(page).toHaveURL(/[?&]tag=release/u);
      await expect(page.getByTestId(`kanban-card-${releaseId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${backendId}`)).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect(filters.getByLabel("Тег", { exact: true })).toHaveValue("release");
      await expect(page.getByTestId(`kanban-card-${releaseId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${backendId}`)).toHaveCount(0);

      await page.getByRole("button", { name: "Сбросить фильтры" }).click();
      // Проект остаётся в URL: доска всегда привязана к проекту.
      await expect(page).toHaveURL(/[?&]project=/u);
      await expect(page).not.toHaveURL(/[?&]tag=/u);
      await expect(page.getByTestId(`kanban-card-${backendId}`)).toBeVisible();
    });

    test("ищет по названию и описанию, сочетает с тегом и сбрасывает q", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект поиска канбана");
      const alphaTitle = `Alpha ${projectTitle}`;
      const betaTitle = `Beta ${projectTitle}`;
      const marker = uniqueTitle("скрытый маркер");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const alphaId = await createTask(page, {
        projectTitle,
        title: alphaTitle,
        description: `Детали: ${marker}`,
        tags: "release",
      });

      await closeDetails(page);
      const betaId = await createTask(page, {
        projectTitle,
        title: betaTitle,
        tags: "backend",
      });

      await closeDetails(page);
      await openKanban(page, projectTitle);

      await expect(page.getByTestId(`kanban-card-${alphaId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${betaId}`)).toBeVisible();

      const filters = page.getByTestId("kanban-filters");
      const search = filters.getByRole("searchbox", { name: "Поиск задач" });

      // Регистронезависимый поиск по title.
      await search.fill(alphaTitle.toLowerCase());
      await expect
        .poll(() => new URL(page.url()).searchParams.get("q"))
        .toBe(alphaTitle.toLowerCase());
      await expect(page.getByTestId(`kanban-card-${alphaId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${betaId}`)).toHaveCount(0);

      // Поиск по descriptionMarkdown.
      await search.fill(marker.toLowerCase());
      await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(marker.toLowerCase());
      await expect(page.getByTestId(`kanban-card-${alphaId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${betaId}`)).toHaveCount(0);

      // Поиск комбинируется с тегом по AND.
      await filters.getByLabel("Тег", { exact: true }).fill("release");
      await expect(page).toHaveURL(/[?&]tag=release/u);
      await expect(page.getByTestId(`kanban-card-${alphaId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${betaId}`)).toHaveCount(0);

      // q, несовместимый с тегом, даёт пустой результат, а не скрытую карточку.
      await search.fill(betaTitle.toLowerCase());
      await expect
        .poll(() => new URL(page.url()).searchParams.get("q"))
        .toBe(betaTitle.toLowerCase());
      await expect(page.getByTestId(`kanban-card-${alphaId}`)).toHaveCount(0);
      await expect(page.getByTestId(`kanban-card-${betaId}`)).toHaveCount(0);
      await expect(page.getByTestId("kanban-empty-filter")).toBeVisible();

      // Reset очищает тег и поиск, проект остаётся.
      await page
        .getByTestId("kanban-active-filters")
        .getByRole("button", { name: "Сбросить фильтры" })
        .click();
      await expect(page).not.toHaveURL(/[?&]q=/u);
      await expect(page).not.toHaveURL(/[?&]tag=/u);
      await expect(page).toHaveURL(/[?&]project=/u);
      await expect(search).toHaveValue("");
      await expect(page.getByTestId(`kanban-card-${alphaId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${betaId}`)).toBeVisible();
    });

    test("догружает колонку страницами больше page size без дублей", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект пагинации канбана");
      const total = 12;

      await openTaskList(page);
      await createProject(page, projectTitle);

      const ids: string[] = [];

      for (let index = 0; index < total; index += 1) {
        ids.push(
          await createTask(page, {
            projectTitle,
            title: `P${String(index + 1).padStart(2, "0")} ${projectTitle}`,
            status: "in_progress",
          }),
        );
      }

      // Статус задаётся через «Переместить в», который вставляет карточку в
      // начало целевой колонки: DOM-порядок обратен порядку создания.
      const domOrder = [...ids].reverse();

      await openKanban(page, projectTitle);
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText(String(total));
      await expect(column(page, "in_progress").locator("[data-card-id]")).toHaveCount(10);
      await expect(page.getByTestId("kanban-load-more-in_progress")).toBeVisible();

      await page.getByTestId("kanban-load-more-in_progress").click();
      await expect(column(page, "in_progress").locator("[data-card-id]")).toHaveCount(total);
      await expect(page.getByTestId("kanban-load-more-in_progress")).toHaveCount(0);
      await expect.poll(async () => cardTitles(page, "in_progress")).toEqual(domOrder);

      // Повторный reload начинает колонку с первой страницы и не дублирует
      // уже загруженные карточки.
      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(column(page, "in_progress").locator("[data-card-id]")).toHaveCount(10);
      await page.getByTestId("kanban-load-more-in_progress").click();
      await expect.poll(async () => cardTitles(page, "in_progress")).toEqual(domOrder);
      expect(new Set(await cardTitles(page, "in_progress")).size).toBe(total);

      // «В конец» после догрузки считается по полному scope и не теряет
      // карточку за границей первой страницы.
      const firstCard = domOrder[0] as string;
      const rotated = [...domOrder.slice(1), firstCard];

      await reorderWithMenu(page, firstCard, "В конец");
      await expect.poll(async () => cardTitles(page, "in_progress")).toEqual(rotated);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await page.getByTestId("kanban-load-more-in_progress").click();
      await expect.poll(async () => cardTitles(page, "in_progress")).toEqual(rotated);
      expect(new Set(await cardTitles(page, "in_progress")).size).toBe(total);
    });

    test("переставляет filtered-карточку по полному scope, не теряя скрытого соседа", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект скрытого соседа");
      const visibleTitle = uniqueTitle("Видимая A");
      const hiddenTitle = uniqueTitle("Скрытая соседняя");
      const secondTitle = uniqueTitle("Видимая C");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const visibleId = await createTask(page, {
        projectTitle,
        title: visibleTitle,
        status: "todo",
        tags: "release",
      });
      const hiddenId = await createTask(page, {
        projectTitle,
        title: hiddenTitle,
        status: "todo",
        tags: "backend",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: secondTitle,
        status: "todo",
        tags: "release",
      });

      await openKanban(page, projectTitle);
      await expect
        .poll(async () => cardTitles(page, "todo"))
        .toEqual([visibleId, hiddenId, secondId]);

      const filters = page.getByTestId("kanban-filters");

      await filters.getByLabel("Тег", { exact: true }).fill("release");
      await expect(page).toHaveURL(/[?&]tag=release/u);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([visibleId, secondId]);

      // В видимом списке «В конец» дал бы позицию 1; полный scope требует 2,
      // поэтому скрытая карточка остаётся перед видимой C.
      await reorderWithMenu(page, visibleId, "В конец");
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([secondId, visibleId]);

      await filters.getByLabel("Тег", { exact: true }).fill("");
      await expect
        .poll(async () => cardTitles(page, "todo"))
        .toEqual([hiddenId, secondId, visibleId]);
    });

    test("«В начало» и «В конец» в filtered-колонке работают по полному scope", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект видимого порядка");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const beforeId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Скрытая до"),
        status: "todo",
        tags: "backend",
      });
      const visibleAId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Видимая A"),
        status: "todo",
        tags: "release",
      });
      const middleId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Скрытая между"),
        status: "todo",
        tags: "backend",
      });
      const visibleCId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Видимая C"),
        status: "todo",
        tags: "release",
      });
      const afterId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Скрытая после"),
        status: "todo",
        tags: "backend",
      });

      await openKanban(page, projectTitle);
      await expect
        .poll(async () => cardTitles(page, "todo"))
        .toEqual([beforeId, visibleAId, middleId, visibleCId, afterId]);

      const filters = page.getByTestId("kanban-filters");
      const tagInput = filters.getByLabel("Тег", { exact: true });

      await tagInput.fill("release");
      await expect(page).toHaveURL(/[?&]tag=release/u);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([visibleAId, visibleCId]);

      // «В конец» для A опускает её под C в видимом списке, а не
      // останавливается перед скрытой M: полный порядок заканчивается на A.
      await reorderWithMenu(page, visibleAId, "В конец");
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([visibleCId, visibleAId]);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect(page).toHaveURL(/[?&]tag=release/u);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([visibleCId, visibleAId]);

      await tagInput.fill("");
      await expect
        .poll(async () => cardTitles(page, "todo"))
        .toEqual([beforeId, middleId, visibleCId, afterId, visibleAId]);

      // «В начало» для A из [C, A] поднимает её на нулевую позицию полного
      // scope, сохраняя скрытых соседей после неё.
      await tagInput.fill("release");
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([visibleCId, visibleAId]);
      await reorderWithMenu(page, visibleAId, "В начало");
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([visibleAId, visibleCId]);

      await tagInput.fill("");
      await expect
        .poll(async () => cardTitles(page, "todo"))
        .toEqual([visibleAId, beforeId, middleId, visibleCId, afterId]);
    });

    test("после перемещения догружает target колонку на 10 и 12 задач", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект границы страницы");
      const progressTotal = 10;
      const doneTotal = 12;

      await openTaskList(page);
      await createProject(page, projectTitle);

      for (let index = 0; index < progressTotal; index += 1) {
        await createTask(page, {
          projectTitle,
          title: `Прогресс ${String(index + 1).padStart(2, "0")} ${projectTitle}`,
          status: "in_progress",
        });
      }

      for (let index = 0; index < doneTotal; index += 1) {
        await createTask(page, {
          projectTitle,
          title: `Готово ${String(index + 1).padStart(2, "0")} ${projectTitle}`,
          status: "done",
        });
      }

      const progressMoverId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("В прогресс после 10"),
        status: "todo",
      });
      const doneMoverId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("В готово после 12"),
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText(String(progressTotal));
      await expect(page.getByTestId("kanban-count-done")).toHaveText(String(doneTotal));

      await moveWithModal(page, progressMoverId, "in_progress");
      await expectCardInColumn(page, progressMoverId, "in_progress");
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText(
        String(progressTotal + 1),
      );

      await moveWithModal(page, doneMoverId, "done");
      await expectCardInColumn(page, doneMoverId, "done");
      await expect(page.getByTestId("kanban-count-done")).toHaveText(String(doneTotal + 1));

      // После свежей загрузки страницы колонки снова начинаются с первой
      // страницы; карточки за границей появляются после «Показать ещё».
      // Auto-include относится к reloadBoard сразу после move (выше).
      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.getByTestId("kanban-load-more-in_progress")).toBeVisible();
      await page.getByTestId("kanban-load-more-in_progress").click();
      await expectCardInColumn(page, progressMoverId, "in_progress");
      await expect(page.getByTestId("kanban-load-more-done")).toBeVisible();
      await page.getByTestId("kanban-load-more-done").click();
      await expectCardInColumn(page, doneMoverId, "done");
    });

    test("в модале нет переключателя, навигация остаётся в шапке проекта", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект Link навигации");
      const taskTitle = uniqueTitle("Задача Link навигации");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await page.getByTestId(`kanban-open-${taskId}`).click();
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page).toHaveURL(/[?&]task=/u);

      // Переключатель живёт только в шапке проекта.
      await expect(page.getByTestId("project-view-modal-list")).toHaveCount(0);
      await expect(page.getByTestId("project-view-modal-kanban")).toHaveCount(0);
      await expect(page.getByTestId("project-view-list")).toBeVisible();
      await expect(page.getByTestId("project-view-kanban")).toBeVisible();

      await page.getByTestId("kanban-details-close").click();
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]task=/u);

      await page.getByTestId("project-view-list").click();

      await expect(page).toHaveURL(/\/view\/tasks/u);
      await expect(page.getByTestId("task-list-view")).toBeVisible();

      // Обратный переход по ссылке шапки.
      await page.getByTestId("project-view-kanban").click();

      await expect(page).toHaveURL(/\/view\/kanban/u);
      await expect(page.getByTestId("kanban-view")).toBeVisible();

      // Клавиатурный путь по ссылке шапки.
      const headerList = page.getByTestId("project-view-list");

      await headerList.focus();
      await page.keyboard.press("Enter");

      await expect(page).toHaveURL(/\/view\/tasks/u);
      await expect(page.getByTestId("task-list-view")).toBeVisible();

      // Уход на другой маршрут тоже скрывает уже открытый overlay.
      const settingsLink = page.getByTestId("desktop-sidebar").getByTestId("settings-link-desktop");

      await settingsLink.click();

      await expect(page).toHaveURL(/\/settings$/u);
      await expect(page.getByRole("heading", { name: "Настройки", level: 1 })).toBeVisible();
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
    });

    test("создаёт проект и задачу прямо на доске без списка", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект создания на доске");
      const taskTitle = uniqueTitle("Задача создания на доске");

      await openBoard(page);
      await createProjectOnBoard(page, projectTitle, { doubleSubmit: true });
      await filterByProject(page, projectTitle);
      await expect(page).toHaveURL(/[?&]project=/u);

      const taskId = await createTaskOnBoard(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
        expectPrefilledStatus: true,
      });

      await expectCardInColumn(page, taskId, "todo");
      await expect(page.getByTestId(`kanban-card-${taskId}`)).toContainText(taskTitle);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expectCardInColumn(page, taskId, "todo");

      await expectTaskInList(page, projectTitle, taskId, taskTitle, "todo");
      // После создания первого проекта пустое состояние больше не показывается.
      await expect(page.getByTestId("kanban-create-first-project")).toHaveCount(0);
    });

    test("создаёт через общую кнопку с проектом, статусом и родителем", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект общей кнопки");
      const parentTitle = uniqueTitle("Корневая для родителя");
      const childTitle = uniqueTitle("Дочерняя с общей кнопки");

      await openBoard(page);
      await createProjectOnBoard(page, projectTitle);
      await filterByProject(page, projectTitle);

      const parentId = await createTaskOnBoard(page, {
        projectTitle,
        title: parentTitle,
        status: "todo",
        tags: "release",
        expectPrefilledStatus: true,
      });

      await expectCardInColumn(page, parentId, "todo");

      // Активный фильтр тега не мешает созданию: новая задача получает тег.
      // Фильтр нормализуется через normalizeTag, поэтому Release == release.
      await page.getByTestId("kanban-filters").getByLabel("Тег", { exact: true }).fill("Release");
      await expect(page).toHaveURL(/[?&]tag=Release/u);

      const childId = await createTaskOnBoard(page, {
        projectTitle,
        title: childTitle,
        status: "in_progress",
        parentTitle,
        tags: "release",
        viaGeneral: true,
      });

      await expectCardInColumn(page, childId, "in_progress");
      await expect(page.getByTestId(`kanban-card-${childId}`)).toContainText("release");
      await expect(page).toHaveURL(/[?&]project=/u);
      await expect(page).toHaveURL(/[?&]tag=Release/u);
      await expect(page.getByTestId(`kanban-subtasks-${parentId}`)).toHaveAttribute(
        "aria-label",
        "Подзадачи: 1",
      );
      await expect(page.getByTestId(`kanban-subtasks-${parentId}`)).toHaveAttribute(
        "title",
        "Подзадачи: 1",
      );
      await expect(page.getByTestId(`kanban-subtasks-${parentId}`)).toHaveText("");

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(
        page.getByTestId("kanban-filters").getByLabel("Тег", { exact: true }),
      ).toHaveValue("Release");
      await expectCardInColumn(page, childId, "in_progress");

      // Реально несовпадающий тег сбрасывается, чтобы созданная карточка была
      // видна; фильтр проекта при этом сохраняется.
      const otherTag = `other-${String(Date.now())}`;
      const visibleTitle = uniqueTitle("Видна после сброса тега");

      await page.getByTestId("kanban-filters").getByLabel("Тег", { exact: true }).fill(otherTag);
      await expect(page).toHaveURL(new RegExp(`[?&]tag=${otherTag}`, "u"));

      const visibleId = await createTaskOnBoard(page, {
        projectTitle,
        title: visibleTitle,
        status: "todo",
        tags: "release",
      });

      await expect(page).not.toHaveURL(/[?&]tag=/u);
      await expect(page).toHaveURL(/[?&]project=/u);
      await expectCardInColumn(page, visibleId, "todo");
    });

    test("создаёт задачи кнопками всех default-колонок", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект колонок создания");
      const created: Array<{
        readonly status: keyof typeof STATUS_LABELS;
        readonly title: string;
      }> = [];

      await openBoard(page);
      await createProjectOnBoard(page, projectTitle);
      await filterByProject(page, projectTitle);

      for (const status of ["todo", "in_progress", "done"] as const) {
        const title = uniqueTitle(`Создано в ${STATUS_LABELS[status]}`);

        created.push({ status, title });
        await createTaskOnBoard(page, {
          projectTitle,
          title,
          status,
          expectPrefilledStatus: true,
        });
      }

      for (const item of created) {
        const card = column(page, item.status).locator("[data-card-id]").filter({
          hasText: item.title,
        });

        await expect(card).toHaveCount(1);
        await expect(page.getByTestId(`kanban-count-${item.status}`)).toHaveText("1");
      }

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);

      const ids = new Map<string, string>();

      for (const item of created) {
        const id = await cardIdByTitle(page, item.title);

        ids.set(item.title, id);
        await expectCardInColumn(page, id, item.status);
      }

      // Список показывает все четыре статуса, включая in_progress и done.
      await openTaskList(page);
      await page
        .getByTestId("task-filters")
        .getByRole("combobox", { name: "Проект", exact: true })
        .selectOption({ label: projectTitle });

      for (const item of created) {
        const row = page.getByTestId(`task-row-${ids.get(item.title) ?? ""}`);

        await expect(row).toContainText(item.title);
        await expect(row).toContainText(STATUS_LABELS[item.status]);
      }
    });

    test("догружает созданную за границей страницы карточку и не дублирует её", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект границы создания");
      const createdTitle = uniqueTitle("Создана за границей");

      await openTaskList(page);
      await createProject(page, projectTitle);

      for (let index = 0; index < 10; index += 1) {
        await createTask(page, {
          projectTitle,
          title: `Старая ${String(index)} ${projectTitle}`,
          status: "in_progress",
        });
      }

      await openKanban(page, projectTitle);
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("10");
      await expect(column(page, "in_progress").locator("[data-card-id]")).toHaveCount(10);

      await page.getByTestId("kanban-quick-add-in_progress").click();

      const form = page.getByTestId("kanban-quick-add-in_progress-form");
      const input = page.getByTestId("kanban-quick-add-in_progress-input");

      await expect(form).toHaveAttribute("aria-label", /In Progress/u);
      await input.fill(createdTitle);

      const submit = page.getByTestId("kanban-quick-add-in_progress-submit");

      // Два клика до завершения команды: UI обязан отправить только один.
      await submit.evaluate((button) => {
        (button as HTMLButtonElement).click();
        (button as HTMLButtonElement).click();
      });

      await expect(input).toHaveValue("");
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("11");

      await page.keyboard.press("Escape");
      await expect(form).toHaveCount(0);

      const createdCard = column(page, "in_progress").locator("[data-card-id]").filter({
        hasText: createdTitle,
      });

      await expect(createdCard).toHaveCount(1);
      const id = await createdCard.getAttribute("data-card-id");

      expect(id).not.toBeNull();
      await expectCardInColumn(page, id as string, "in_progress");

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("11");
      await expect(page.getByTestId("kanban-load-more-in_progress")).toBeVisible();
      await page.getByTestId("kanban-load-more-in_progress").click();
      await expectCardInColumn(page, id as string, "in_progress");
      await expect(column(page, "in_progress").locator("[data-card-id]")).toHaveCount(11);

      await expectTaskInList(page, projectTitle, id as string, createdTitle, "in_progress");
    });

    test("быстрый composer создаёт несколько задач подряд и закрывается по Escape", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект быстрого composer");
      const firstTitle = uniqueTitle("Быстрая первая");
      const secondTitle = uniqueTitle("Быстрая вторая");
      const thirdTitle = uniqueTitle("Быстрая третья");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const trigger = page.getByTestId("kanban-quick-add-todo");
      const input = page.getByTestId("kanban-quick-add-todo-input");
      const form = page.getByTestId("kanban-quick-add-todo-form");

      await trigger.click();
      await expect(form).toBeVisible();
      await expect(input).toBeVisible();
      await expect(input).toBeFocused();

      await page.keyboard.type(firstTitle);
      await page.keyboard.press("Enter");
      await expect(input).toHaveValue("");
      await expect(input).toBeFocused();
      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: firstTitle }),
      ).toHaveCount(1);

      // Composer не закрывается: следующая карточка создаётся сразу с
      // клавиатуры, без повторного locator.fill.
      await page.keyboard.type(secondTitle);
      await page.keyboard.press("Enter");
      await expect(input).toHaveValue("");
      await expect(input).toBeFocused();
      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: secondTitle }),
      ).toHaveCount(1);
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("2");

      // Третья карточка тем же путём: создание остаётся последовательным.
      await page.keyboard.type(thirdTitle);
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("3");
      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: thirdTitle }),
      ).toHaveCount(1);

      await page.keyboard.press("Escape");
      await expect(form).toHaveCount(0);
      await expect(trigger).toBeVisible();
      await expect(trigger).toBeFocused();

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("3");
      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: firstTitle }),
      ).toHaveCount(1);
      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: secondTitle }),
      ).toHaveCount(1);

      // Список видит те же три задачи.
      await openTaskList(page);
      await page
        .getByTestId("task-filters")
        .getByRole("combobox", { name: "Проект", exact: true })
        .selectOption({ label: projectTitle });

      for (const title of [firstTitle, secondTitle, thirdTitle]) {
        await expect(page.getByTestId("task-list-view")).toContainText(title);
      }
    });

    test("быстрый composer сохраняет текст при ошибке и не создаёт дубль", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект ошибки composer");
      const recoveredTitle = uniqueTitle("Восстановленная после ошибки");
      const tooLongTitle = "Д".repeat(201);

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);
      await page.getByTestId("kanban-quick-add-todo").click();

      const input = page.getByTestId("kanban-quick-add-todo-input");
      const error = page.getByTestId("kanban-quick-add-todo-error");

      await input.fill(tooLongTitle);
      await input.press("Enter");
      await expect(error).toContainText("валидацию");
      await expect(input).toHaveValue(tooLongTitle);
      await expect(page.getByTestId("kanban-quick-add-todo-form")).toBeVisible();

      await input.fill(recoveredTitle);

      const submit = page.getByTestId("kanban-quick-add-todo-submit");

      // Два клика до завершения команды: guard обязан отправить один create.
      await submit.evaluate((button) => {
        (button as HTMLButtonElement).click();
        (button as HTMLButtonElement).click();
      });

      await expect(input).toHaveValue("");
      await expect(input).toBeFocused();
      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: recoveredTitle }),
      ).toHaveCount(1);
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("1");
      await expect(error).toHaveCount(0);
    });

    test("быстрый composer догружает созданную за границей страницы задачу", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект границы composer");
      const boundaryTitle = uniqueTitle("Быстрая за границей");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);
      await page.getByTestId("kanban-quick-add-in_progress").click();

      const input = page.getByTestId("kanban-quick-add-in_progress-input");

      for (let index = 0; index < 10; index += 1) {
        await input.fill(`Быстрая ${String(index + 1).padStart(2, "0")} ${projectTitle}`);
        await input.press("Enter");
        await expect(input).toHaveValue("");
      }

      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("10");
      await input.fill(boundaryTitle);
      await input.press("Enter");
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("11");
      await expect(
        column(page, "in_progress").locator("[data-card-id]").filter({ hasText: boundaryTitle }),
      ).toHaveCount(1);

      const id = await cardIdByTitle(page, boundaryTitle);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.getByTestId("kanban-load-more-in_progress")).toBeVisible();
      await page.getByTestId("kanban-load-more-in_progress").click();
      await expectCardInColumn(page, id, "in_progress");
      await expect(column(page, "in_progress").locator("[data-card-id]")).toHaveCount(11);

      await expectTaskInList(page, projectTitle, id, boundaryTitle, "in_progress");
    });

    test("без выбранного проекта доска предлагает выбрать проект и не создаёт карточку", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект выбора в composer");
      const title = uniqueTitle("После выбора проекта");

      await openTaskList(page);
      await createProject(page, projectTitle);

      // Сбрасываем запомненный проект: при нескольких проектах рабочее
      // пространство не выбирает проект молча.
      await page.goto("/view/kanban");
      await page.evaluate(() => {
        window.localStorage.clear();
      });
      await page.goto("/view/kanban");

      await expect(page.getByTestId("kanban-project-picker")).toBeVisible();
      await expect(page.getByTestId("kanban-quick-add-todo")).toHaveCount(0);
      await expect(page.getByTestId("kanban-columns")).toHaveCount(0);

      // Проект выбирается в боковой панели, после чего доска доступна.
      await page
        .getByTestId("projects-sidebar-list")
        .getByRole("button", { name: projectTitle, exact: true })
        .click();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await expect(page.getByTestId("kanban-columns")).toBeVisible();

      const id = await createTaskOnBoard(page, {
        projectTitle,
        title,
        status: "todo",
        expectPrefilledStatus: true,
      });

      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: title }),
      ).toHaveCount(1);
      // Бейджа проекта на карточке нет: доска показывает один проект.
      await expect(page.locator('[data-testid^="kanban-project-badge-"]')).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect(page.getByTestId(`kanban-card-${id}`)).toBeVisible();

      await expectTaskInList(page, projectTitle, id, title, "todo");
    });

    test("быстрый composer создаёт только название, inline-редактор добавляет описание", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект quick draft");
      const draftTitle = uniqueTitle("Быстрый черновик формы");
      const description = "Описание из inline-редактора";

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const quickForm = page.getByTestId("kanban-quick-add-todo-form");
      const quickInput = page.getByTestId("kanban-quick-add-todo-input");

      await page.getByTestId("kanban-quick-add-todo").click();
      await expect(quickInput).toBeFocused();
      await page.keyboard.type(draftTitle);

      // Короткий composer не содержит отдельного пути в полную форму:
      // создание карточки требует только название.
      await expect(page.getByTestId("kanban-quick-details-todo")).toHaveCount(0);
      await expect(page.getByTestId("task-form-create")).toHaveCount(0);
      await expect(quickForm).toBeVisible();

      await page.keyboard.press("Escape");
      await expect(quickForm).toHaveCount(0);
      await page.getByTestId("kanban-quick-add-todo").click();
      await expect(quickInput).toHaveValue("");

      await quickInput.fill(draftTitle);
      await page.keyboard.press("Enter");
      await expect(
        column(page, "todo").locator("[data-card-id]").filter({ hasText: draftTitle }),
      ).toHaveCount(1);

      const taskId = await cardIdByTitle(page, draftTitle);

      // quick-поля сохраняются в модале без полной формы.
      await page.getByTestId(`kanban-open-${taskId}`).click();
      await editTaskInModal(page, { tags: "draft", dueAt: "2030-05-05" });
      await closeCardModal(page);

      // Описание добавляется inline.
      await page.getByTestId(`kanban-open-${taskId}`).click();
      await page.getByTestId("kanban-modal-description").click();

      const descriptionInput = page.getByTestId("kanban-description-input");

      await descriptionInput.fill(description);
      await descriptionInput.press("Control+Enter");
      await expect(page.getByTestId("kanban-modal-description")).toHaveText(description);
      await expect(page.getByTestId("kanban-modal-tags")).toHaveValue("draft");
      await closeCardModal(page);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);

      // Если query сохранил task, модал уже открыт после reload.
      if ((await page.getByTestId("kanban-details").count()) === 0) {
        await openCardModal(page, taskId, draftTitle);
      }

      await expect(page.getByTestId("kanban-modal-title")).toHaveText(draftTitle);
      await expect(page.getByTestId("kanban-modal-description")).toHaveText(description);
      await expect(page.getByTestId("kanban-modal-tags")).toHaveValue("draft");
    });

    test("открытые composer в разных колонках независимы и сохраняют черновики", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект двух composer");
      const todoDraft = uniqueTitle("Черновик todo");
      const progressDraft = uniqueTitle("Черновик progress");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      await page.getByTestId("kanban-quick-add-todo").click();
      await expect(page.getByTestId("kanban-quick-add-todo-input")).toBeFocused();
      await page.keyboard.type(todoDraft);

      await page.getByTestId("kanban-quick-add-in_progress").click();
      await expect(page.getByTestId("kanban-quick-add-in_progress-input")).toBeFocused();
      await page.keyboard.type(progressDraft);

      await page
        .getByTestId("kanban-quick-add-todo-form")
        .getByRole("button", { name: "Закрыть добавление карточки" })
        .click();

      // Закрытие todo не теряет независимый черновик in_progress.
      await expect(page.getByTestId("kanban-quick-add-todo-form")).toHaveCount(0);
      await expect(page.getByTestId("kanban-quick-add-in_progress-input")).toHaveValue(
        progressDraft,
      );
      await expect(page.getByTestId("kanban-quick-add-in_progress-form")).toBeVisible();

      await page.getByTestId("kanban-quick-add-in_progress-input").focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("1");
      await expect(
        column(page, "in_progress").locator("[data-card-id]").filter({ hasText: progressDraft }),
      ).toHaveCount(1);
    });

    test("показывает место вставки между карточками при drag-and-drop", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект placeholder");
      const firstTitle = uniqueTitle("Первая placeholder");
      const secondTitle = uniqueTitle("Вторая placeholder");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const firstId = await createTask(page, {
        projectTitle,
        title: firstTitle,
        status: "todo",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: secondTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([firstId, secondId]);

      const handle = page.getByTestId(`kanban-open-${secondId}`);
      const target = page.getByTestId(`kanban-card-${firstId}`);
      const sourceCard = page.getByTestId(`kanban-card-${secondId}`);
      const source = await handle.boundingBox();
      const sourceCardBox = await sourceCard.boundingBox();
      const destination = await target.boundingBox();

      expect(source).not.toBeNull();
      expect(sourceCardBox).not.toBeNull();
      expect(destination).not.toBeNull();

      if (source === null || sourceCardBox === null || destination === null) {
        return;
      }

      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
      await page.mouse.down();
      await page.mouse.move(destination.x + destination.width / 2, destination.y + 6, { steps: 8 });

      const placeholder = page.getByTestId("kanban-drop-placeholder");

      await expect(placeholder).toBeVisible();

      const preview = page.getByTestId("kanban-drag-preview");

      await expect(preview).toBeVisible();
      await expect(preview).toHaveCSS("pointer-events", "none");
      await expect(preview).toContainText(secondTitle);
      await expect(preview.locator("[data-card-id]")).toHaveCount(0);

      const previewGeometry = await preview.evaluate((element) => ({
        left: Number.parseFloat(element.style.left),
        top: Number.parseFloat(element.style.top),
        width: Number.parseFloat(element.style.width),
      }));
      const pointerX = destination.x + destination.width / 2;
      const pointerY = destination.y + 6;
      const startX = source.x + source.width / 2;
      const startY = source.y + source.height / 2;

      expect(previewGeometry.left).toBeCloseTo(pointerX - (startX - sourceCardBox.x), 1);
      expect(previewGeometry.top).toBeCloseTo(pointerY - (startY - sourceCardBox.y), 1);
      expect(previewGeometry.width).toBeCloseTo(sourceCardBox.width, 1);

      const placeholderBox = await placeholder.boundingBox();
      const firstBox = await target.boundingBox();
      const scrollBox = await page.getByTestId("kanban-column-scroll-todo").boundingBox();

      expect(placeholderBox).not.toBeNull();
      expect(firstBox).not.toBeNull();
      expect(scrollBox).not.toBeNull();

      if (placeholderBox !== null && firstBox !== null && scrollBox !== null) {
        expect(placeholderBox.y).toBeLessThanOrEqual(firstBox.y + 1);
        expect(placeholderBox.y).toBeGreaterThanOrEqual(scrollBox.y);
        expect(placeholderBox.y + placeholderBox.height).toBeLessThanOrEqual(
          scrollBox.y + scrollBox.height,
        );

        // Движение внутри одной зоны не меняет геометрию соседних карточек.
        for (const offset of [4, 10, 6]) {
          await page.mouse.move(destination.x + destination.width / 2, destination.y + offset);
          await expect(placeholder).toHaveAttribute("data-drop-position", "before");
          expect((await target.boundingBox())?.y).toBeCloseTo(firstBox.y, 1);
        }
      }

      await page.mouse.up();
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([secondId, firstId]);
      await expect(placeholder).toHaveCount(0);
      await expect(preview).toHaveCount(0);
    });

    test("открывает карточку Trello-модалом и сохраняет title/description inline", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект Trello-модала");
      const taskTitle = uniqueTitle("Задача Trello-модала");
      const updatedTitle = uniqueTitle(
        "Обновлённая Trello-задача с очень длинным названием, которое должно целиком помещаться в многострочном редакторе без горизонтальной прокрутки",
      );
      const description = [
        "## Контекст",
        "",
        "Длинное описание из Trello-модала, которое должно полностью помещаться в редакторе.",
        "Первая подробная строка с пояснением и дополнительным контекстом задачи.",
        "Вторая подробная строка с пояснением и дополнительным контекстом задачи.",
        "Третья подробная строка с пояснением и дополнительным контекстом задачи.",
        "Четвёртая подробная строка с пояснением и дополнительным контекстом задачи.",
        "Пятая подробная строка с пояснением и дополнительным контекстом задачи.",
      ].join("\n");
      const expectRenderedDescription = async (): Promise<void> => {
        const display = page.getByTestId("kanban-modal-description");

        await expect(display.getByRole("heading", { name: "Контекст" })).toBeVisible();
        await expect(display).toContainText("Длинное описание из Trello-модала");
        await expect(display).toContainText("Пятая подробная строка");
        await expect(display).not.toContainText("## Контекст");
      };

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      const requestBodies = captureTaskUpdateBodies(page);
      const modal = await openCardModal(page, taskId, taskTitle);

      await expect(modal).toHaveAttribute("data-variant", "desktop");
      expect(await modal.evaluate((element) => element.tagName)).toBe("DIALOG");
      expect(
        await modal.evaluate(
          (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
        ),
      ).toBe(true);
      await expect(modal).toHaveAttribute("aria-label", "Детали задачи");
      await expect(page.getByTestId("kanban-modal-project")).toHaveText(projectTitle);
      await expect(page.getByTestId("kanban-modal-status")).toHaveText(STATUS_LABELS.todo);
      await expect(page.getByTestId("kanban-modal-move-field")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-priority")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-due")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-tags")).toBeVisible();
      await expect(page.getByTestId("project-view-modal-list")).toHaveCount(0);
      await expect(page.getByTestId("project-view-list")).toBeVisible();

      const box = await modal.boundingBox();

      expect(box).not.toBeNull();

      if (box !== null) {
        expect(box.width).toBeGreaterThanOrEqual(760);
        expect(box.width).toBeLessThanOrEqual(860);
        expect(box.height).toBeLessThanOrEqual(DESKTOP_VIEWPORT.height);
        expect(Math.abs(box.x - (DESKTOP_VIEWPORT.width - box.width) / 2)).toBeLessThanOrEqual(2);
      }

      // Заголовок: одинарный click, клик в свободной области сохраняет partial task.update.
      await page.getByTestId("kanban-modal-title").click();

      const titleInput = page.getByTestId("kanban-title-input");

      await expect(titleInput).toBeFocused();

      const titleInputBox = await titleInput.boundingBox();

      // Inline-редактор занимает свободную ширину шапки, а не intrinsic-width input.
      expect(titleInputBox?.width).toBeGreaterThan(600);
      await titleInput.fill(updatedTitle);
      await expect
        .poll(async () =>
          titleInput.evaluate((element) => element.scrollHeight <= element.clientHeight + 2),
        )
        .toBe(true);

      const multilineGeometry = await titleInput.evaluate((element) => ({
        tagName: element.tagName,
        height: element.getBoundingClientRect().height,
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      }));

      expect(multilineGeometry.tagName).toBe("TEXTAREA");
      expect(multilineGeometry.height).toBeGreaterThan(50);
      expect(multilineGeometry.scrollHeight).toBeLessThanOrEqual(
        multilineGeometry.clientHeight + 2,
      );
      await page.getByTestId("kanban-modal-project").click();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);

      // Описание тоже сохраняется кликом вне редактора, без кнопки.
      await page.getByTestId("kanban-modal-description").click();

      const descriptionInput = page.getByTestId("kanban-description-input");

      await expect(descriptionInput).toBeFocused();
      await descriptionInput.fill(description);
      await expect
        .poll(async () =>
          descriptionInput.evaluate((element) => element.scrollHeight <= element.clientHeight + 2),
        )
        .toBe(true);
      expect((await descriptionInput.boundingBox())?.height).toBeGreaterThan(200);
      await page.getByTestId("kanban-modal-project").click();
      await expectRenderedDescription();

      // При повторном открытии исходный Markdown сохранился без изменений,
      // а auto-resize textarea сразу показывает его целиком.
      await page.getByTestId("kanban-modal-description").click();
      await expect(descriptionInput).toBeFocused();
      await expect(descriptionInput).toHaveValue(description);
      await expect
        .poll(async () =>
          descriptionInput.evaluate((element) => element.scrollHeight <= element.clientHeight + 2),
        )
        .toBe(true);
      expect((await descriptionInput.boundingBox())?.height).toBeGreaterThan(200);
      await page.keyboard.press("Escape");

      // Две команды: в первой нет description, во второй — нет title.
      await expect.poll(() => requestBodies.length).toBe(2);

      const titleBody = requestBodies[0] ?? "";
      const descriptionBody = requestBodies[1] ?? "";

      expect(titleBody).toContain("kanbaner.tasks.task.update");
      expect(titleBody).toContain(updatedTitle);
      expect(titleBody).not.toContain("descriptionMarkdown");
      expect(descriptionBody).toContain("descriptionMarkdown");
      expect(descriptionBody).not.toContain('"title"');

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);

      // Выбранная задача восстанавливается из query string после reload.
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);
      await expectRenderedDescription();

      await closeCardModal(page);
      await openCardModal(page, taskId, updatedTitle);
      await expectRenderedDescription();
    });

    test("первый клик по приоритету после inline-title сохраняет оба поля без конфликта", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект приоритета после inline");
      const taskTitle = uniqueTitle("Задача приоритета после inline");
      const updatedTitle = uniqueTitle("Заголовок и приоритет одним кликом");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const requestBodies = captureTaskUpdateBodies(page);
      const modal = await openCardModal(page, taskId, taskTitle);
      const priority = page.getByTestId("kanban-modal-priority");

      await expect(modal).toHaveAttribute("data-variant", "desktop");
      await expect(priority).toHaveValue("medium");

      // Изменяем заголовок inline, но не сохраняем его заранее.
      await page.getByTestId("kanban-modal-title").click();

      const titleInput = page.getByTestId("kanban-title-input");

      await expect(titleInput).toBeFocused();
      await titleInput.fill(updatedTitle);

      // Реальный mouse-жест по select: autosave не должен отключать контрол
      // до выбора, иначе native-список закрывается и нужен повторный клик.
      const box = await priority.boundingBox();

      expect(box).not.toBeNull();

      if (box === null) {
        return;
      }

      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.up();

      // Исходный код сразу отправлял отдельный title-update (busy → disabled).
      await page.waitForTimeout(500);
      expect(requestBodies).toHaveLength(0);
      await expect(priority).toBeEnabled();
      await expect(priority).toBeFocused();

      // Выбираем high клавиатурой native-списка, а не `selectOption`:
      // из medium ArrowDown ведёт к high, Enter фиксирует выбор.
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(priority).toHaveValue("high");

      await expect.poll(() => requestBodies.length).toBe(1);

      const body = requestBodies[0] ?? "";

      expect(body).toContain("kanbaner.tasks.task.update");
      expect(body).toContain(updatedTitle);
      expect(body).toContain('"priority":"high"');
      expect(body).toContain('"expectedVersion":1');

      await expect(priority).toHaveValue("high");
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);
      await expect(page.getByTestId("kanban-modal")).toHaveAttribute("data-task-version", "2");
      await expect(page.getByTestId("task-details-error")).toHaveCount(0);
      await expect(page.getByTestId("kanban-inline-stale")).toHaveCount(0);

      // Оба изменения сохранились на сервере.
      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);
      await expect(page.getByTestId("kanban-modal-priority")).toHaveValue("high");
    });

    test("Escape с приоритета без выбора и Tab сохраняют inline-title один раз", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект Escape приоритета");
      const taskTitle = uniqueTitle("Задача Escape приоритета");
      const updatedTitle = uniqueTitle("Заголовок после Escape");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const requestBodies = captureTaskUpdateBodies(page);

      await openCardModal(page, taskId, taskTitle);
      await page.getByTestId("kanban-modal-title").click();

      const titleInput = page.getByTestId("kanban-title-input");

      await expect(titleInput).toBeFocused();
      await titleInput.fill(updatedTitle);

      const priority = page.getByTestId("kanban-modal-priority");

      await priority.click();
      await expect(priority).toBeFocused();

      // Escape закрывает native-список без `change`. Отложенный autosave
      // должен сработать только после реального ухода фокуса.
      await page.keyboard.press("Escape");
      await expect(priority).toHaveValue("medium");
      await page.waitForTimeout(500);
      expect(requestBodies).toHaveLength(0);

      await page.keyboard.press("Tab");

      await expect.poll(() => requestBodies.length).toBe(1);

      const body = requestBodies[0] ?? "";

      expect(body).toContain(updatedTitle);
      expect(body).not.toContain('"priority"');
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);
      await expect(page.getByTestId("kanban-modal-priority")).toHaveValue("medium");

      // Повторный blur не отправляет вторую команду.
      await page.waitForTimeout(500);
      expect(requestBodies).toHaveLength(1);
    });

    test("Shift+Tab с приоритета без выбора сохраняет inline-title один раз", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект Shift+Tab приоритета");
      const taskTitle = uniqueTitle("Задача Shift+Tab приоритета");
      const updatedTitle = uniqueTitle("Заголовок после Shift+Tab");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const requestBodies = captureTaskUpdateBodies(page);

      await openCardModal(page, taskId, taskTitle);
      await page.getByTestId("kanban-modal-title").click();

      const titleInput = page.getByTestId("kanban-title-input");

      await expect(titleInput).toBeFocused();
      await titleInput.fill(updatedTitle);

      const priority = page.getByTestId("kanban-modal-priority");

      // Фокусируем программно, чтобы не открывать native-popup: Shift+Tab
      // проверяет именно уход фокуса с контрола без изменения значения.
      await priority.focus();
      await expect(priority).toBeFocused();

      await page.keyboard.press("Shift+Tab");

      await expect.poll(() => requestBodies.length).toBe(1);

      const body = requestBodies[0] ?? "";

      expect(body).toContain(updatedTitle);
      expect(body).not.toContain('"priority"');
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);
      await expect(page.getByTestId("kanban-modal-priority")).toHaveValue("medium");

      await page.waitForTimeout(500);
      expect(requestBodies).toHaveLength(1);
    });

    test("A→B с приоритета после Escape сохраняет title и открывает родителя", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект A→B приоритета");
      const parentTitle = uniqueTitle("Родитель A→B");
      const subtaskTitle = uniqueTitle("Подзадача A→B");
      const updatedTitle = uniqueTitle("Подзадача после Escape");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await createTask(page, { projectTitle, title: parentTitle, status: "todo" });
      await createTask(page, {
        projectTitle,
        parentTitle,
        title: subtaskTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);

      const parentId = await cardIdByTitle(page, parentTitle);

      await openCardModal(page, parentId, parentTitle);

      const subtaskItem = page
        .getByTestId("kanban-modal-subtasks")
        .locator('[data-testid^="kanban-subtask-"]')
        .filter({ hasText: subtaskTitle });

      await expect(subtaskItem).toHaveCount(1);
      await subtaskItem.click();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(subtaskTitle);
      await expect(page.getByTestId("kanban-modal-parent")).toContainText(parentTitle);

      const requestBodies = captureTaskUpdateBodies(page);

      await page.getByTestId("kanban-modal-title").click();

      const titleInput = page.getByTestId("kanban-title-input");

      await titleInput.fill(updatedTitle);

      const priority = page.getByTestId("kanban-modal-priority");

      await priority.click();
      await expect(priority).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(priority).toHaveValue("medium");
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);

      // Переход к родителю не должен терять черновик: сначала успешный
      // autosave, затем смена выбранной карточки.
      await page.getByTestId("kanban-modal-parent").click();

      await expect.poll(() => requestBodies.length).toBe(1);

      const body = requestBodies[0] ?? "";

      expect(body).toContain(updatedTitle);
      expect(body).not.toContain('"priority"');

      await expect(page.getByTestId("kanban-modal-title")).toHaveText(parentTitle);
      // Родитель перечитывает подзадачи уже после сохранения.
      await expect(page.getByTestId("kanban-modal-subtasks")).toContainText(updatedTitle);
    });

    test("создаёт подзадачу в модале, открывает её и меняет статус", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект подзадач модала");
      const parentTitle = uniqueTitle("Родитель модала");
      const subtaskTitle = uniqueTitle("Подзадача модала");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const parentId = await createTask(page, {
        projectTitle,
        title: parentTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await openCardModal(page, parentId, parentTitle);

      await page.getByTestId("kanban-subtask-create").click();
      await page.getByTestId("kanban-subtask-input").fill(subtaskTitle);
      await page.getByTestId("kanban-subtask-submit").click();

      await expect(page.getByTestId("kanban-modal-subtasks")).toContainText(subtaskTitle);
      await expect(page.getByTestId("kanban-subtask-create")).toBeVisible();

      const subtaskId = await cardIdByTitle(page, subtaskTitle);

      await page.getByTestId(`kanban-subtask-${subtaskId}`).click();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(subtaskTitle);
      await expect(page.getByTestId("kanban-subtask-create")).toHaveCount(0);
      await expect(page.getByTestId("kanban-modal-parent")).toContainText(parentTitle);

      await page.getByTestId("kanban-modal-move-field").selectOption({ label: "Done (Done)" });
      await page.getByTestId("kanban-modal-move").click();
      await expect(page.getByTestId("kanban-modal-status")).toHaveText(STATUS_LABELS.done);
      await expect(page.getByTestId("kanban-modal-completed")).toBeVisible();

      await page.getByTestId("kanban-modal-parent").click();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(parentTitle);
      await expect(page.getByTestId(`kanban-subtask-${subtaskId}`)).toContainText(
        STATUS_LABELS.done,
      );

      await closeCardModal(page);
      await expectCardInColumn(page, subtaskId, "done");

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expectCardInColumn(page, subtaskId, "done");
      await expect(page.getByTestId(`kanban-subtasks-${parentId}`)).toHaveAttribute(
        "aria-label",
        "Подзадачи: 1",
      );
      await expect(page.getByTestId(`kanban-subtasks-${parentId}`)).toHaveAttribute(
        "title",
        "Подзадачи: 1",
      );
      await expect(page.getByTestId(`kanban-subtasks-${parentId}`)).toHaveText("");
    });

    test("Escape отменяет inline-поле, а закрытие автосохраняет его черновик", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект черновика модала");
      const taskTitle = uniqueTitle("Задача черновика модала");
      const draftTitle = uniqueTitle("Черновик Trello");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await openCardModal(page, taskId, taskTitle);

      await page.getByTestId("kanban-modal-title").click();

      const titleInput = page.getByTestId("kanban-title-input");

      await titleInput.fill(draftTitle);

      // Escape внутри редактора — только отмена поля.
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-title-input")).toHaveCount(0);
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(taskTitle);

      // Escape при фокусе в textarea тоже отменяет только редактор.
      await page.getByTestId("kanban-modal-title").click();
      await page.getByTestId("kanban-title-input").fill(draftTitle);
      await page.getByTestId("kanban-title-input").focus();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-title-editor")).toHaveCount(0);
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(taskTitle);

      // И в textarea описания.
      await page.getByTestId("kanban-modal-description").click();
      await page.getByTestId("kanban-description-input").fill("Черновик описания");
      await page.getByTestId("kanban-description-input").focus();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-description-editor")).toHaveCount(0);
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-description")).toHaveText("Добавить описание…");

      // Повторно открываем и проверяем закрытие модала.
      await page.getByTestId("kanban-modal-title").click();

      const dirtyInput = page.getByTestId("kanban-title-input");

      await dirtyInput.fill(draftTitle);

      // Pointerdown на Close запускает autosave, поэтому карточка закрывается
      // без отдельного подтверждения единственного inline-черновика.
      await page.getByTestId("kanban-details-close").click();
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]task=/u);

      await openCardModal(page, taskId, draftTitle);
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(draftTitle);
    });

    test("удерживает фокус в desktop-модале, подтверждении черновика и возвращает на карточку", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект фокуса модала");
      const taskTitle = uniqueTitle("Задача фокуса модала");
      const draftDue = "2030-10-10";

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const opener = page.getByTestId(`kanban-open-${taskId}`);

      await opener.focus();
      const modal = await openCardModal(page, taskId, taskTitle);

      // Нативный dialog сразу переводит фокус внутрь.
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.closest("dialog") !== null))
        .toBe(true);

      // Tab и Shift+Tab не выходят за границы модала.
      for (let index = 0; index < 12; index += 1) {
        await page.keyboard.press("Tab");
        expect(await page.evaluate(() => document.activeElement?.closest("dialog") !== null)).toBe(
          true,
        );
      }

      for (let index = 0; index < 12; index += 1) {
        await page.keyboard.press("Shift+Tab");
        expect(await page.evaluate(() => document.activeElement?.closest("dialog") !== null)).toBe(
          true,
        );
      }

      // Быстрый черновик по-прежнему требует подтверждения: фокус уходит в
      // alertdialog и не покидает его.
      const dueInput = page.getByTestId("kanban-modal-due");

      await dueInput.fill(draftDue);
      await page.getByTestId("kanban-details-close").click();

      const confirm = page.getByTestId("kanban-draft-confirm");

      await expect(confirm).toBeVisible();
      await expect
        .poll(async () =>
          page.evaluate(
            () => document.activeElement?.closest('[data-testid="kanban-draft-confirm"]') !== null,
          ),
        )
        .toBe(true);

      for (let index = 0; index < 4; index += 1) {
        await page.keyboard.press("Tab");
        expect(
          await page.evaluate(
            () => document.activeElement?.closest('[data-testid="kanban-draft-confirm"]') !== null,
          ),
        ).toBe(true);
      }

      for (let index = 0; index < 4; index += 1) {
        await page.keyboard.press("Shift+Tab");
        expect(
          await page.evaluate(
            () => document.activeElement?.closest('[data-testid="kanban-draft-confirm"]') !== null,
          ),
        ).toBe(true);
      }

      // «Продолжить редактирование» возвращает фокус в поле с черновиком.
      await confirm.getByTestId("kanban-draft-keep").click();
      await expect(confirm).toHaveCount(0);
      await expect
        .poll(async () =>
          page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null),
        )
        .toBe("kanban-modal-due");
      await expect(dueInput).toHaveValue(draftDue);

      // Закрытие с черновиком снова требует подтверждения.
      await page.getByTestId("kanban-details-close").click();
      await expect(confirm).toBeVisible();
      await expect(modal).toBeVisible();

      await page.getByTestId("kanban-draft-discard").click();
      await expect(modal).toHaveCount(0);

      // Фокус возвращается на карточку, открывшую модал.
      await expect
        .poll(async () =>
          page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null),
        )
        .toBe(`Открыть карточку задачи ${taskTitle}`);
    });

    test("сохраняет быстрые черновики при чужой команде и смене breakpoint", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект черновиков модала");
      const taskTitle = uniqueTitle("Задача черновиков модала");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await openCardModal(page, taskId, taskTitle);

      const due = page.getByTestId("kanban-modal-due");
      const tags = page.getByTestId("kanban-modal-tags");
      const priority = page.getByTestId("kanban-modal-priority");
      const nextStatus = page.getByTestId("kanban-modal-move-field");

      await due.fill("2030-09-09");
      await priority.selectOption("high");

      // Успешная команда по приоритету не стирает несохранённый срок.
      await expect(priority).toHaveValue("high");
      await expect(due).toHaveValue("2030-09-09");

      await tags.fill("alpha, beta");
      await nextStatus.selectOption({ label: "In Progress" });

      // Inline-сессия живёт в overlay и переживает breakpoint remount.
      await page.getByTestId("kanban-modal-title").click();
      await page.getByTestId("kanban-title-input").fill("Черновик inline");
      await page.setViewportSize(MOBILE_VIEWPORT);
      await expect(page.getByTestId("kanban-details")).toHaveAttribute("data-variant", "mobile");
      await expect(page.getByTestId("kanban-title-input")).toHaveValue("Черновик inline");
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await expect(page.getByTestId("kanban-details")).toHaveAttribute("data-variant", "desktop");
      await expect(page.getByTestId("kanban-title-input")).toHaveValue("Черновик inline");
      await page.getByTestId("kanban-title-input").focus();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-title-input")).toHaveCount(0);

      // Breakpoint не стирает быстрые черновики.
      await page.setViewportSize(MOBILE_VIEWPORT);
      await expect(page.getByTestId("kanban-details")).toHaveAttribute("data-variant", "mobile");
      await expect(due).toHaveValue("2030-09-09");
      await expect(tags).toHaveValue("alpha, beta");
      await expect(nextStatus.locator("option:checked")).toHaveText("In Progress");

      await page.setViewportSize(DESKTOP_VIEWPORT);
      await expect(page.getByTestId("kanban-details")).toHaveAttribute("data-variant", "desktop");
      await expect(due).toHaveValue("2030-09-09");
      await expect(tags).toHaveValue("alpha, beta");
      await expect(nextStatus.locator("option:checked")).toHaveText("In Progress");

      // Закрытие с любым быстрым черновиком требует подтверждения.
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-draft-confirm")).toBeVisible();
      await expect(due).toHaveValue("2030-09-09");

      await page.getByTestId("kanban-draft-keep").click();
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);

      await page.getByTestId("kanban-details-close").click();
      await page.getByTestId("kanban-draft-discard").click();
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
    });

    test("не показывает переключатель в модале при быстрых черновиках и не теряет ввод", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект guard черновика");
      const taskTitle = uniqueTitle("Задача guard черновика");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await openCardModal(page, taskId, taskTitle);

      const headerToggle = page.getByTestId("project-view-list");
      const due = page.getByTestId("kanban-modal-due");
      const tags = page.getByTestId("kanban-modal-tags");
      const nextStatus = page.getByTestId("kanban-modal-move-field");

      await expect(headerToggle).toBeVisible();
      await expect(page.getByTestId("project-view-modal-list")).toHaveCount(0);

      await nextStatus.selectOption({ label: "In Progress" });
      await expect(nextStatus.locator("option:checked")).toHaveText("In Progress");

      await due.fill("2030-09-09");
      await expect(due).toHaveValue("2030-09-09");

      await tags.fill("release");
      await expect(tags).toHaveValue("release");

      await page.getByTestId("kanban-subtask-create").click();

      const subtaskTitle = page.getByTestId("kanban-subtask-input");

      await subtaskTitle.fill("Черновик подзадачи");
      await expect(subtaskTitle).toHaveValue("Черновик подзадачи");
      await expect(page.getByTestId("project-view-modal-list")).toHaveCount(0);

      // Escape не теряет черновик, а показывает подтверждение.
      await page.getByTestId("kanban-details-close").focus();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-draft-confirm")).toBeVisible();
      await expect(subtaskTitle).toHaveValue("Черновик подзадачи");
      await page.getByTestId("kanban-draft-keep").click();
      await expect(page.getByTestId("kanban-draft-confirm")).toHaveCount(0);
      await expect(page.getByTestId("project-view-modal-list")).toHaveCount(0);

      await page.getByTestId("kanban-subtask-cancel").click();
      await page.getByTestId("kanban-details-close").click();
      await expect(page.getByTestId("kanban-draft-confirm")).toBeVisible();
      await page.getByTestId("kanban-draft-discard").click();
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
    });

    test("inline VERSION_CONFLICT показывает серверную версию и не перезаписывает чужую правку", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект конфликта модала");
      const taskTitle = uniqueTitle("Задача конфликта модала");
      const serverTitle = uniqueTitle("Серверная правка модала");
      const staleTitle = uniqueTitle("Устаревшая правка модала");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const stalePage = await context.newPage();

      await stalePage.goto(
        `/view/kanban?project=${new URL(page.url()).searchParams.get("project")}`,
      );
      await expect(stalePage.getByTestId("kanban-view")).toBeVisible();

      await openCardModal(page, taskId, taskTitle);
      await openCardModal(stalePage, taskId, taskTitle);

      // Свежая вкладка сохраняет заголовок inline.
      await page.getByTestId("kanban-modal-title").click();
      await page.getByTestId("kanban-title-input").fill(serverTitle);
      await page.getByTestId("kanban-title-input").press("Enter");
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(serverTitle);

      // Устаревшая вкладка пытается перезаписать чужую правку.
      await stalePage.getByTestId("kanban-modal-title").click();
      await stalePage.getByTestId("kanban-title-input").fill(staleTitle);
      await stalePage.getByTestId("kanban-title-input").press("Enter");

      await expect(stalePage.getByTestId("task-details-error")).toContainText(
        "Задача уже изменена в другом месте",
      );
      await expect(stalePage.getByTestId("kanban-title-input")).toHaveCount(0);
      await expect(stalePage.getByTestId("kanban-modal-title")).toHaveText(serverTitle);

      await stalePage.reload();
      await expect(stalePage.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(stalePage, projectTitle);
      // Выбранная задача восстанавливается из query string; модал уже открыт.
      await expect(stalePage.getByTestId("kanban-details")).toBeVisible();
      await expect(stalePage.getByTestId("kanban-modal-title")).toHaveText(serverTitle);
      await expect(stalePage.getByTestId("kanban-modal-description")).toBeVisible();

      await stalePage.close();
    });

    test("удаляет задачу из модала только после подтверждения", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект удаления модала");
      const taskTitle = uniqueTitle("Задача удаления модала");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await openCardModal(page, taskId, taskTitle);

      await page.getByTestId("task-delete").click();
      await expect(page.getByTestId("task-delete-confirm-panel")).toBeVisible();
      await expect(card(page, taskId)).toBeVisible();

      await page.getByTestId("task-delete-cancel").click();
      await expect(page.getByTestId("task-delete-confirm-panel")).toHaveCount(0);

      await page.getByTestId("task-delete").click();
      await page.getByTestId("task-delete-confirm").click();

      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
      await expect(card(page, taskId)).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(card(page, taskId)).toHaveCount(0);
    });

    test("показывает проекты карточками и открывает доску и список с проектом", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект карточек");
      const description = uniqueTitle("Описание проекта");
      const backlogTitle = uniqueTitle("В работе карточек");
      const overdueTitle = uniqueTitle("Просроченная карточка");
      const doneTitle = uniqueTitle("Готовая карточка");

      await openBoard(page);
      await createProjectOnBoard(page, projectTitle, { description });

      const projectId = await projectIdByOption(page, projectTitle);

      await openTaskList(page);
      await page
        .getByTestId("task-filters")
        .getByRole("combobox", { name: "Проект", exact: true })
        .selectOption({ label: projectTitle });
      await createTask(page, { projectTitle, title: backlogTitle, status: "in_progress" });
      await createTask(page, {
        projectTitle,
        title: overdueTitle,
        status: "todo",
        dueAt: "2020-01-05",
      });
      await createTask(page, {
        projectTitle,
        title: doneTitle,
        status: "done",
        dueAt: "2020-01-06",
      });

      await openKanban(page, projectTitle);

      await expectBoardSummary(page, {
        total: 3,
        counts: { backlog: 0, todo: 1, in_progress: 1, done: 1 },
        overdue: 1,
      });

      await openProjectsMode(page);
      await revealProjectCard(page, projectId);

      const card = page.getByTestId(`projects-overview-card-${projectId}`);

      await expect(card).toContainText(projectTitle);
      await expect(card).toContainText(description);
      await expectProjectCounts(
        page,
        projectId,
        { backlog: 0, todo: 1, in_progress: 1, done: 1 },
        1,
      );

      await card.getByTestId(`projects-overview-open-${projectId}`).click();

      await expect(page).toHaveURL(new RegExp(`[?&]project=${projectId}`, "u"));
      await expect(page.getByTestId("kanban-columns")).toBeVisible();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);

      await openProjectsMode(page);
      await revealProjectCard(page, projectId);
      await page.getByTestId(`projects-overview-list-${projectId}`).click();

      await expect(page).toHaveURL(new RegExp(`/view/tasks\\?project=${projectId}`, "u"));
      await expect(page.getByTestId("task-list-view")).toBeVisible();
      await expect(
        page.getByTestId("task-filters").getByRole("combobox", { name: "Проект", exact: true }),
      ).toHaveValue(projectId);
    });

    test("обновляет сводку после create, move, complete и delete", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект сводки");
      const taskTitle = uniqueTitle("Задача сводки");

      await openBoard(page);
      await createProjectOnBoard(page, projectTitle);

      const projectId = await projectIdByOption(page, projectTitle);

      await openKanban(page, projectTitle);
      await expectBoardSummary(page, {
        total: 0,
        counts: { backlog: 0, todo: 0, in_progress: 0, done: 0 },
        overdue: 0,
      });

      // create
      await page.getByTestId("kanban-quick-add-todo").click();
      const input = page.getByTestId("kanban-quick-add-todo-input");

      await input.fill(taskTitle);
      await input.press("Enter");
      const taskId = await cardIdByTitle(page, taskTitle);

      await expectBoardSummary(page, {
        total: 1,
        counts: { backlog: 0, todo: 1, in_progress: 0, done: 0 },
        overdue: 0,
      });

      // move
      await moveWithModal(page, taskId, "in_progress");
      await expectBoardSummary(page, {
        total: 1,
        counts: { backlog: 0, todo: 0, in_progress: 1, done: 0 },
        overdue: 0,
      });

      // complete
      await page.getByTestId(`kanban-open-${taskId}`).click();

      const details = page.getByTestId("kanban-details");

      await expect(details).toBeVisible();
      await details.getByRole("button", { name: "Завершить" }).click();
      await expectBoardSummary(page, {
        total: 1,
        counts: { backlog: 0, todo: 0, in_progress: 0, done: 1 },
        overdue: 0,
      });

      await details.getByRole("button", { name: "Закрыть детали" }).click();
      await expect(details).toHaveCount(0);

      // delete
      await page.getByTestId(`kanban-open-${taskId}`).click();
      await expect(details).toBeVisible();
      await details.getByTestId("task-delete").click();
      await expect(page.getByTestId("task-delete-confirm-panel")).toBeVisible();
      await page.getByTestId("task-delete-confirm").click();

      await expectBoardSummary(page, {
        total: 0,
        counts: { backlog: 0, todo: 0, in_progress: 0, done: 0 },
        overdue: 0,
      });

      // Сетка использует ту же сводку и не отстаёт от доски.
      await openProjectsMode(page);
      await revealProjectCard(page, projectId);
      await expectProjectCounts(
        page,
        projectId,
        { backlog: 0, todo: 0, in_progress: 0, done: 0 },
        0,
      );
    });

    test("обновляет overdue после правки срока future → past → future", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект срока");
      const taskTitle = uniqueTitle("Задача срока");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
        dueAt: "2030-01-10",
      });

      await openKanban(page, projectTitle);

      const projectId = await projectIdByOption(page, projectTitle);
      const expectedCounts = { backlog: 0, todo: 1, in_progress: 0, done: 0 } as const;

      await expectBoardSummary(page, { total: 1, counts: expectedCounts, overdue: 0 });

      const setDue = async (value: string): Promise<void> => {
        await page.getByTestId(`kanban-open-${taskId}`).click();

        const details = page.getByTestId("kanban-details");

        await expect(details).toBeVisible();
        await page.getByTestId("kanban-modal-due").fill(value);
        await page.getByTestId("kanban-modal-due-save").click();
        await expectModalQuickSaveSettled(page, "kanban-modal-due", "kanban-modal-due-save");
        await page.getByTestId("kanban-details-close").click();
        await expect(details).toHaveCount(0);
      };

      // future → past: задача становится просроченной.
      await setDue("2020-01-05");
      await expectBoardSummary(page, { total: 1, counts: expectedCounts, overdue: 1 });

      await openProjectsMode(page);
      await revealProjectCard(page, projectId);
      await expectProjectCounts(page, projectId, expectedCounts, 1);

      await openKanban(page, projectTitle);

      // past → future: просрочка снимается.
      await setDue("2030-01-10");
      await expectBoardSummary(page, { total: 1, counts: expectedCounts, overdue: 0 });

      await openProjectsMode(page);
      await revealProjectCard(page, projectId);
      await expectProjectCounts(page, projectId, expectedCounts, 0);
    });

    test("показывает агрегат обзора проектов и не теряет проекты при пагинации", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект агрегата");
      const todoTitle = uniqueTitle("Задача агрегата");
      const doneTitle = uniqueTitle("Готовая задача агрегата");

      const readOverview = async (): Promise<{
        readonly total: number;
        readonly overdue: number;
      }> => {
        await expect(page.getByTestId("projects-overview-total-tasks")).toBeVisible();

        return {
          total: Number(
            (await page.getByTestId("projects-overview-total-tasks").textContent())?.trim() ??
              "NaN",
          ),
          overdue: Number(
            (await page.getByTestId("projects-overview-overdue").textContent())?.trim() ?? "NaN",
          ),
        };
      };

      await openProjectsMode(page);
      const before = await readOverview();

      await openTaskList(page);
      await createProject(page, projectTitle);
      await createTask(page, { projectTitle, title: todoTitle, status: "todo" });
      await createTask(page, { projectTitle, title: doneTitle, status: "done" });

      // Агрегат по всем проектам теперь живёт в обзоре, а не на доске:
      // доска всегда показывает один проект.
      await openProjectsMode(page);
      const after = await readOverview();

      expect(after.total).toBe(before.total + 2);
      expect(after.overdue).toBeGreaterThanOrEqual(before.overdue);

      // Догружаем все страницы проектов: сумма карточек должна совпасть с
      // агрегатом, который считается по полным данным.
      const cardTotals = page.locator('[data-testid^="projects-overview-total-project-"]');
      let guard = 0;

      while ((await page.getByTestId("projects-overview-load-more").count()) > 0 && guard < 20) {
        const count = await cardTotals.count();

        await page.getByTestId("projects-overview-load-more").click();
        await expect.poll(async () => cardTotals.count()).toBeGreaterThan(count);
        guard += 1;
      }

      const values = (await cardTotals.allTextContents()).map((value) => Number(value.trim()));

      expect(values.length).toBeGreaterThan(0);
      expect(values.reduce((sum, value) => sum + value, 0)).toBe(after.total);
    });

    test("настраивает колонки из канбана: rename, reorder и reload", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект настроек колонок канбана");
      const renamedTitle = uniqueTitle("Колонка A");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const todoId = await columnIdByTitle(page, "ToDo");
      const progressId = await columnIdByTitle(page, "In Progress");
      const doneId = await columnIdByTitle(page, "Done");

      await openSettings(page);

      expect(await settingsColumnIds(page)).toEqual([todoId, progressId, doneId]);
      await expect(page.getByTestId("kanban-column-form")).toHaveCount(0);
      await expect(page.getByTestId("kanban-add-column")).toHaveCount(0);
      await expect(page.getByTestId("project-settings-column-create")).toBeVisible();
      await expect(page.getByRole("button", { name: "Удалить колонку" })).toHaveCount(0);
      await expect(page.getByTestId("project-settings-dialog").getByRole("combobox")).toHaveCount(
        1,
      );

      await saveColumnTitle(page, todoId, renamedTitle);
      await expect(page.getByTestId(`project-settings-column-input-${todoId}`)).toHaveValue(
        renamedTitle,
      );

      await page.getByTestId(`project-settings-column-down-${todoId}`).click();
      await expect.poll(async () => settingsColumnIds(page)).toEqual([progressId, todoId, doneId]);

      // Drag handle в модалке: Done перед In Progress.
      const handle = page.getByTestId(`project-settings-column-drag-${doneId}`);
      const target = page.getByTestId(`project-settings-column-${progressId}`);

      // Секция отображения карточек добавила высоту: перед pointer-drag
      // прокручиваем список колонок, иначе координаты уйдут за пределы
      // scroll-контейнера модалки.
      await target.scrollIntoViewIfNeeded();
      await handle.scrollIntoViewIfNeeded();

      const sourceBox = await handle.boundingBox();
      const targetBox = await target.boundingBox();

      expect(sourceBox).not.toBeNull();
      expect(targetBox).not.toBeNull();

      if (sourceBox !== null && targetBox !== null) {
        await page.mouse.move(
          sourceBox.x + sourceBox.width / 2,
          sourceBox.y + sourceBox.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 6, {
          steps: 10,
        });
        await page.mouse.up();
      }

      await expect.poll(async () => settingsColumnIds(page)).toEqual([doneId, progressId, todoId]);
      await expect(page.getByTestId(`project-settings-column-notice-${doneId}`)).toContainText(
        "Порядок колонок сохранён",
      );

      await closeSettings(page);

      await expect.poll(async () => columnIdList(page)).toEqual([doneId, progressId, todoId]);
      await expect(page.getByTestId("kanban-column-title-todo")).toHaveText(renamedTitle);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await expect.poll(async () => columnIdList(page)).toEqual([doneId, progressId, todoId]);
      await expect(page.getByTestId("kanban-column-title-todo")).toHaveText(renamedTitle);
    });

    test("создаёт open и Done-колонки из настроек канбана с empty state и reload", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект создания колонок канбана");
      const openTitle = uniqueTitle("Проверка");
      const doneTitle = uniqueTitle("Done 2");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const baseline = await columnIdList(page);

      await openSettings(page);

      const createTitle = page.getByTestId("project-settings-column-create-title");

      // Черновик новой колонки участвует в dirty-confirm и не теряется Escape.
      await createTitle.fill("Черновик");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("project-settings-dirty-confirm")).toBeVisible();
      await expect(createTitle).toHaveValue("Черновик");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("project-settings-dirty-confirm")).toHaveCount(0);
      await expect(page.getByTestId("project-settings-dialog")).toBeVisible();
      await createTitle.fill("");

      await createColumnInSettings(page, openTitle, "open");
      await createColumnInSettings(page, doneTitle, "done");

      const settingsIds = await settingsColumnIds(page);

      expect(settingsIds.slice(0, baseline.length)).toEqual(baseline);
      expect(settingsIds).toHaveLength(baseline.length + 2);

      await closeSettings(page);

      const openId = await columnIdByTitle(page, openTitle);
      const doneId = await columnIdByTitle(page, doneTitle);

      await expect.poll(() => columnIdList(page)).toEqual([...baseline, openId, doneId]);
      await expect(page.getByTestId(`kanban-column-empty-column-${openId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-column-empty-column-${doneId}`)).toBeVisible();

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await filterByProject(page, projectTitle);
      await expect.poll(() => columnIdList(page)).toEqual([...baseline, openId, doneId]);
      await expect(page.getByRole("heading", { name: openTitle, exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: doneTitle, exact: true })).toBeVisible();
      await expect(page.getByTestId(`kanban-column-empty-column-${openId}`)).toBeVisible();
      await expect(page.getByTestId(`kanban-column-empty-column-${doneId}`)).toBeVisible();
    });

    test("ошибка refresh после create предлагает только повторную загрузку", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект refresh создания колонки");
      const columnTitle = uniqueTitle("Колонка retry");
      let failNextColumnList = false;

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const baseline = await columnIdList(page);

      await openSettings(page);

      await page.route("**/*", async (route) => {
        const request = route.request();

        if (failNextColumnList && request.method() === "POST") {
          const body = request.postData() ?? "";

          if (body.includes("kanbaner.tasks.column.list")) {
            failNextColumnList = false;
            await route.abort("failed");

            return;
          }
        }

        await route.continue();
      });

      try {
        failNextColumnList = true;

        const createTitle = page.getByTestId("project-settings-column-create-title");

        await createTitle.fill(columnTitle);
        await page.getByTestId("project-settings-column-create-type").selectOption("open");
        await page.getByTestId("project-settings-column-create-submit").click();

        await expect(page.getByTestId("project-settings-columns-refresh-error")).toContainText(
          "создавать колонку повторно не нужно",
        );
        await expect(createTitle).toHaveValue("");
        await expect(page.getByTestId("project-settings-column-create-submit")).toBeDisabled();

        // Повтор доступен только для чтения: мутация не отправляется снова.
        await page.getByTestId("project-settings-columns-retry").click();
        await expect(page.getByTestId("project-settings-column-create-notice")).toContainText(
          "Список колонок обновлён",
        );
        await expect(page.getByTestId("project-settings-columns-refresh-error")).toHaveCount(0);
        await expect
          .poll(async () => (await settingsColumnIds(page)).length)
          .toBe(baseline.length + 1);
      } finally {
        await page.unroute("**/*");
      }

      await closeSettings(page);

      const columnId = await columnIdByTitle(page, columnTitle);

      await expect.poll(() => columnIdList(page)).toEqual([...baseline, columnId]);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await filterByProject(page, projectTitle);
      await expect.poll(() => columnIdList(page)).toEqual([...baseline, columnId]);
    });

    test("настраивает колонки из списка и сохраняет порядок после reload", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект настроек колонок списка");
      const renamedTitle = uniqueTitle("Колонка списка A");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await createTask(page, { projectTitle, title: uniqueTitle("Задача колонки списка") });

      const filter = page.getByTestId("task-filter-column");

      await filter.selectOption({ label: "ToDo" });
      await expect(page).toHaveURL(/[?&]column=/u);
      const todoId = new URL(page.url()).searchParams.get("column") ?? "";
      await filter.selectOption({ label: "In Progress" });
      await expect.poll(() => new URL(page.url()).searchParams.get("column")).not.toBe(todoId);
      const progressId = new URL(page.url()).searchParams.get("column") ?? "";
      await filter.selectOption({ label: "Done" });
      await expect.poll(() => new URL(page.url()).searchParams.get("column")).not.toBe(progressId);
      const doneId = new URL(page.url()).searchParams.get("column") ?? "";
      await filter.selectOption({ label: "Все колонки" });
      await expect.poll(() => new URL(page.url()).searchParams.get("column")).toBeNull();

      expect(todoId.length).toBeGreaterThan(0);
      expect(progressId.length).toBeGreaterThan(0);
      expect(doneId.length).toBeGreaterThan(0);

      await openSettings(page);
      await saveColumnTitle(page, todoId, renamedTitle);

      await page.getByTestId(`project-settings-column-down-${todoId}`).click();
      await expect.poll(async () => settingsColumnIds(page)).toEqual([progressId, todoId, doneId]);

      await page.getByTestId(`project-settings-column-down-${todoId}`).click();
      await expect.poll(async () => settingsColumnIds(page)).toEqual([progressId, doneId, todoId]);

      await closeSettings(page);

      await expect
        .poll(async () => filter.locator("option").allTextContents())
        .toEqual(["Все колонки", "In Progress", "Done", renamedTitle]);

      await page.reload();
      await expect(page.getByTestId("task-list-view")).toBeVisible();
      await expect
        .poll(async () => filter.locator("option").allTextContents())
        .toEqual(["Все колонки", "In Progress", "Done", renamedTitle]);

      await openSettings(page);
      expect(await settingsColumnIds(page)).toEqual([progressId, doneId, todoId]);
      await expect(page.getByTestId(`project-settings-column-input-${todoId}`)).toHaveValue(
        renamedTitle,
      );
      await closeSettings(page);
    });

    test("перетаскивает карточку за заголовок, теги и отступ, клик открывает", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект drag за области");
      const byTitleTitle = uniqueTitle("Карточка заголовка");
      const byTagTitle = uniqueTitle("Карточка тега");
      const byPaddingTitle = uniqueTitle("Карточка отступа");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const byTitleId = await createTask(page, {
        projectTitle,
        title: byTitleTitle,
        tags: "release",
      });
      const byTagId = await createTask(page, {
        projectTitle,
        title: byTagTitle,
        tags: "backend",
      });
      await createTask(page, { projectTitle, title: byPaddingTitle, status: "todo" });

      await openKanban(page, projectTitle);

      // Клик по заголовку открывает карточку.
      await page.getByTestId(`kanban-open-${byTitleId}`).click();
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await closeCardModal(page);

      // Drag из заголовка: карточка перемещается, modal не открывается.
      const titleBox = await page.getByTestId(`kanban-open-${byTitleId}`).boundingBox();

      expect(titleBox).not.toBeNull();

      if (titleBox !== null) {
        await dragCardFromPoint(
          page,
          { x: titleBox.x + titleBox.width / 2, y: titleBox.y + titleBox.height / 2 },
          "in_progress",
        );
      }

      await expectCardInColumn(page, byTitleId, "in_progress");
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]task=/u);

      // Drag из тега.
      const tag = card(page, byTagId).getByText("backend", { exact: true });
      const tagBox = await tag.boundingBox();

      expect(tagBox).not.toBeNull();

      if (tagBox !== null) {
        await dragCardFromPoint(
          page,
          { x: tagBox.x + tagBox.width / 2, y: tagBox.y + tagBox.height / 2 },
          "done",
        );
      }

      await expectCardInColumn(page, byTagId, "done");
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);

      // Drag из пустого отступа article (3 px от края, вне кнопок).
      const cardBox = await card(page, byTitleId).boundingBox();

      expect(cardBox).not.toBeNull();

      if (cardBox !== null) {
        await dragCardFromPoint(page, { x: cardBox.x + 3, y: cardBox.y + 3 }, "todo");
      }

      await expectCardInColumn(page, byTitleId, "todo");
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);

      // После drag обычный клик снова открывает карточку.
      await page.getByTestId(`kanban-open-${byTitleId}`).click();
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await closeCardModal(page);
    });

    test("заголовок карточки обтекает меню, а чекбокс стоит в footer", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект обтекания карточки");
      const taskTitle = uniqueTitle(
        "Очень длинный заголовок карточки который должен переноситься вокруг элементов управления и занимать освободившееся место",
      );

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });
      const shortTaskId = await createTask(page, {
        projectTitle,
        title: "Короткая",
        status: "todo",
      });

      await openKanban(page, projectTitle);

      const card = page.getByTestId(`kanban-card-${taskId}`);
      const title = page.getByTestId(`kanban-open-${taskId}`);
      const menu = page.getByTestId(`kanban-menu-${taskId}`);
      const checkboxTarget = page.getByTestId(`kanban-bulk-check-target-${taskId}`);
      const checkbox = page.getByTestId(`kanban-bulk-check-${taskId}`);

      await expect(card).toBeVisible();

      const cardBox = await card.boundingBox();
      const titleBox = await title.boundingBox();
      const menuBox = await menu.boundingBox();
      const targetBox = await checkboxTarget.boundingBox();
      const checkboxBox = await checkbox.boundingBox();
      const lines = await textLineRects(title);

      expect(cardBox).not.toBeNull();
      expect(titleBox).not.toBeNull();
      expect(menuBox).not.toBeNull();
      expect(targetBox).not.toBeNull();
      expect(checkboxBox).not.toBeNull();
      expect(lines.length).toBeGreaterThan(1);

      if (
        cardBox === null ||
        titleBox === null ||
        menuBox === null ||
        targetBox === null ||
        checkboxBox === null ||
        lines.length < 2
      ) {
        return;
      }

      const firstLine = lines[0];

      expect(firstLine).toBeDefined();

      if (firstLine === undefined) {
        return;
      }

      // Заголовок начинается в верхней зоне карточки вместе с меню.
      expect(titleBox.y).toBeCloseTo(menuBox.y, 0);
      expect(firstLine.y).toBeLessThan(menuBox.y + menuBox.height / 2);

      // Меню прижато к правому верхнему углу карточки.
      expect(menuBox.y).toBeCloseTo(cardBox.y + 11, 0);
      expect(menuBox.x + menuBox.width).toBeGreaterThanOrEqual(cardBox.x + cardBox.width - 13);

      // Metadata и галочка живут в одном footer: общий vertical center,
      // metadata слева, target справа, без наезда на заголовок.
      const footerBox = await page.getByTestId(`kanban-card-footer-${taskId}`).boundingBox();
      const metadataBox = await page.getByTestId(`kanban-card-metadata-${taskId}`).boundingBox();

      expect(footerBox).not.toBeNull();
      expect(metadataBox).not.toBeNull();

      if (footerBox === null || metadataBox === null) {
        return;
      }

      // Metadata вложены в footer, а не отдельной строкой над ним.
      await expect(
        page
          .getByTestId(`kanban-card-footer-${taskId}`)
          .locator(`[data-testid="kanban-card-metadata-${taskId}"]`),
      ).toHaveCount(1);
      expect(targetBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
      expect(footerBox.height).toBe(24);
      expect(
        Math.abs(metadataBox.y + metadataBox.height / 2 - (targetBox.y + targetBox.height / 2)),
      ).toBeLessThanOrEqual(1);
      expect(metadataBox.y).toBeGreaterThanOrEqual(footerBox.y - 1);
      expect(metadataBox.y + metadataBox.height).toBeLessThanOrEqual(
        footerBox.y + footerBox.height + 1,
      );
      expect(metadataBox.x + metadataBox.width).toBeLessThanOrEqual(targetBox.x + 1);
      expect(metadataBox.x + metadataBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
      expect(targetBox.x + targetBox.width).toBeGreaterThanOrEqual(cardBox.x + cardBox.width - 13);
      expect(targetBox.y + targetBox.height).toBeLessThanOrEqual(
        footerBox.y + footerBox.height + 1,
      );
      expect(targetBox.y + targetBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height - 8);

      // Первая строка заканчивается перед float-меню, а строки НИЖЕ меню
      // действительно занимают освободившуюся ширину: это доказывает
      // обтекание, а не просто наличие длинного заголовка.
      expect(firstLine.right).toBeLessThanOrEqual(menuBox.x + 1);

      const belowControls = lines.filter((line) => line.y >= menuBox.y + menuBox.height - 1);

      expect(belowControls.length).toBeGreaterThan(0);

      for (const line of belowControls) {
        expect(Math.abs(line.x - titleBox.x)).toBeLessThanOrEqual(1);
      }

      expect(Math.max(...belowControls.map((line) => line.right))).toBeGreaterThan(menuBox.x + 1);

      // Заголовок и header используют flow-root, поэтому короткий title не
      // выходит за пределы карточки и не заезжает под float.
      expect(await computedCssOf(page.getByTestId(`kanban-card-header-${taskId}`), "display")).toBe(
        "flow-root",
      );

      const shortCard = page.getByTestId(`kanban-card-${shortTaskId}`);
      const shortTitle = page.getByTestId(`kanban-open-${shortTaskId}`);
      const shortMenu = page.getByTestId(`kanban-menu-${shortTaskId}`);
      const shortCardBox = await shortCard.boundingBox();
      const shortTitleBox = await shortTitle.boundingBox();
      const shortMenuBox = await shortMenu.boundingBox();
      const shortLines = await textLineRects(shortTitle);

      expect(shortCardBox).not.toBeNull();
      expect(shortTitleBox).not.toBeNull();
      expect(shortMenuBox).not.toBeNull();
      expect(shortLines.length).toBe(1);

      if (
        shortCardBox !== null &&
        shortTitleBox !== null &&
        shortMenuBox !== null &&
        shortLines.length === 1
      ) {
        const shortLine = shortLines[0];

        expect(shortLine).toBeDefined();

        if (shortLine !== undefined) {
          expect(shortLine.right).toBeLessThanOrEqual(shortMenuBox.x + 1);
          expect(shortLine.x).toBeGreaterThanOrEqual(shortTitleBox.x - 1);
          expect(shortTitleBox.x + shortTitleBox.width).toBeLessThanOrEqual(
            shortCardBox.x + shortCardBox.width,
          );
        }
      }

      // Кликабельные цели: заголовок/меню — не меньше 40 px, чекбокс — 16 px
      // внутри 24 px label.
      expect(titleBox.width).toBeGreaterThanOrEqual(40);
      expect(titleBox.height).toBeGreaterThanOrEqual(40);
      expect(menuBox.width).toBeGreaterThanOrEqual(40);
      expect(menuBox.height).toBeGreaterThanOrEqual(40);
      expect(targetBox.width).toBeGreaterThanOrEqual(24);
      expect(targetBox.height).toBeGreaterThanOrEqual(24);
      expect(checkboxBox.width).toBe(16);
      expect(checkboxBox.height).toBe(16);
    });

    test("меню не меняет карточку, не обрезается колонкой, clamp и закрытие при scroll", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект меню карточки");
      const taskTitle = uniqueTitle("Карточка меню");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const trigger = page.getByTestId(`kanban-menu-${taskId}`);
      const cardBoxBefore = await card(page, taskId).boundingBox();

      expect(cardBoxBefore).not.toBeNull();

      await trigger.click();

      const menu = page.getByTestId(`kanban-card-menu-${taskId}`);

      await expect(menu).toBeVisible();

      const cardBoxAfter = await card(page, taskId).boundingBox();

      expect(cardBoxAfter).not.toBeNull();

      if (cardBoxBefore !== null && cardBoxAfter !== null) {
        expect(cardBoxAfter.x).toBeCloseTo(cardBoxBefore.x, 0);
        expect(cardBoxAfter.y).toBeCloseTo(cardBoxBefore.y, 0);
        expect(cardBoxAfter.width).toBeCloseTo(cardBoxBefore.width, 0);
        expect(cardBoxAfter.height).toBeCloseTo(cardBoxBefore.height, 0);
      }

      const menuBox = await menu.boundingBox();

      expect(menuBox).not.toBeNull();

      if (menuBox !== null) {
        expect(menuBox.x).toBeGreaterThanOrEqual(0);
        expect(menuBox.y).toBeGreaterThanOrEqual(0);
        expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(DESKTOP_VIEWPORT.width + 1);
        expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(DESKTOP_VIEWPORT.height + 1);
      }

      expect(
        await menu.evaluate(
          (element) => element.closest('[data-testid="kanban-column-scroll-todo"]') !== null,
        ),
      ).toBe(false);
      expect(
        await menu.evaluate((element) => Number(getComputedStyle(element).zIndex)),
      ).toBeGreaterThan(0);

      await trigger.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(trigger).toBeFocused();

      // Много карточек: прокрутка колонки уводит кнопку из viewport и меню
      // закрывается (reposition/close вместо зависания над пустым местом).
      const quickTrigger = page.getByTestId("kanban-quick-add-todo");
      const quickInput = page.getByTestId("kanban-quick-add-todo-input");

      await quickTrigger.click();

      for (let index = 1; index <= 14; index += 1) {
        await quickInput.fill(`Меню карточка ${String(index).padStart(2, "0")}`);
        await quickInput.press("Enter");
      }

      await expect(page.getByTestId("kanban-count-todo")).toHaveText("15");
      await quickInput.press("Escape");
      await expect(page.getByTestId("kanban-quick-add-todo-form")).toHaveCount(0);

      await trigger.click();
      await expect(menu).toBeVisible();

      const todoScroll = page.getByTestId("kanban-column-scroll-todo");

      await todoScroll.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      const scrollAfterMenuClose = await todoScroll.evaluate((element) => element.scrollTop);

      expect(scrollAfterMenuClose).toBeGreaterThan(0);
      await expect(menu).toHaveCount(0);
      // Focus return при scroll-close не должен отматывать колонку наверх.
      await expect
        .poll(async () => todoScroll.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0);

      // Низкий viewport: компактное меню из трёх пунктов (~106 px) всё равно
      // не помещается под нижней карточкой и раскрывается вверх.
      await page.setViewportSize({ width: 1440, height: 320 });
      await expect(page.getByTestId("kanban-columns")).toBeVisible();
      await page.getByTestId("kanban-column-scroll-todo").evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });

      const lastCard = page.getByTestId("kanban-cards-todo").locator("[data-card-id]").last();
      const lastId = await lastCard.getAttribute("data-card-id");

      expect(lastId).not.toBeNull();
      await page.getByTestId(`kanban-menu-${lastId ?? ""}`).click();

      const flipped = page.getByTestId(`kanban-card-menu-${lastId ?? ""}`);

      await expect(flipped).toBeVisible();

      const flippedBox = await flipped.boundingBox();
      const flippedTriggerBox = await page.getByTestId(`kanban-menu-${lastId ?? ""}`).boundingBox();

      expect(flippedBox).not.toBeNull();
      expect(flippedTriggerBox).not.toBeNull();

      if (flippedBox !== null && flippedTriggerBox !== null) {
        // Placement выводится из фактического свободного места: под нижней
        // карточкой его меньше высоты меню, поэтому оно обязано раскрыться
        // вверх, а не просто получить ожидаемый атрибут.
        const spaceBelow = 320 - (flippedTriggerBox.y + flippedTriggerBox.height) - 8;
        const spaceAbove = flippedTriggerBox.y - 8;

        expect(spaceBelow).toBeLessThan(flippedBox.height + 6);
        expect(spaceAbove).toBeGreaterThan(spaceBelow);
        await expect(flipped).toHaveAttribute("data-placement", "top");
        expect(flippedBox.y).toBeGreaterThanOrEqual(0);
        expect(flippedBox.y + flippedBox.height).toBeLessThanOrEqual(320);
        expect(flippedBox.x).toBeGreaterThanOrEqual(0);
        expect(flippedBox.x + flippedBox.width).toBeLessThanOrEqual(1440);
      }

      await flipped.press("Escape");
      await expect(flipped).toHaveCount(0);
    });

    test("открывает меню с клавиатуры и сразу выполняет первое действие", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект клавиатурного меню");
      const taskTitle = uniqueTitle("Карточка клавиатурного меню");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });
      const secondId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Вторая карточка клавиатурного меню"),
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([taskId, secondId]);

      const trigger = page.getByTestId(`kanban-menu-${taskId}`);

      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(trigger).toHaveAttribute("aria-expanded", "true");

      const menu = page.getByTestId(`kanban-card-menu-${taskId}`);
      // У первой карточки «В начало» disabled, поэтому первое доступное
      // действие — «В конец»: фокус сразу на нём и Enter переставляет карточку.
      const firstAction = menu.getByRole("menuitem", { name: "В конец", exact: true });

      await expect(firstAction).toBeFocused();

      await page.keyboard.press("Enter");

      await expect.poll(async () => cardTitles(page, "todo")).toEqual([secondId, taskId]);
      await expect(page.getByTestId(`kanban-card-menu-${taskId}`)).toHaveCount(0);
    });

    test("удаляет карточку из меню только после подтверждения и возвращает фокус", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект удаления карточки");
      const taskTitle = uniqueTitle("Карточка удаления");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);

      const deleteBodies: string[] = [];

      page.on("request", (request) => {
        if (request.method() !== "POST") {
          return;
        }

        const body = request.postDataBuffer()?.toString("utf8") ?? request.postData() ?? "";

        if (body.includes("kanbaner.tasks.task.delete")) {
          deleteBodies.push(body);
        }
      });

      const card = page.getByTestId(`kanban-card-${taskId}`);
      const trigger = page.getByTestId(`kanban-menu-${taskId}`);

      await expect(card).toBeVisible();
      await trigger.click();
      await page
        .getByTestId(`kanban-card-menu-${taskId}`)
        .getByRole("menuitem", { name: "Удалить", exact: true })
        .click();

      const dialog = page.getByTestId("kanban-card-delete-dialog");

      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("вместе с подзадачами");
      expect(deleteBodies).toHaveLength(0);

      await page.getByTestId("kanban-card-delete-cancel").click();

      await expect(dialog).toHaveCount(0);
      await expect(card).toBeVisible();
      expect(deleteBodies).toHaveLength(0);

      await trigger.click();
      await page
        .getByTestId(`kanban-card-menu-${taskId}`)
        .getByRole("menuitem", { name: "Удалить", exact: true })
        .click();
      await page.getByTestId("kanban-card-delete-confirm").click();

      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId(`kanban-card-${taskId}`)).toHaveCount(0);
      await expect.poll(() => deleteBodies.length).toBe(1);
      expect(deleteBodies[0]).toContain(taskId);
      expect(deleteBodies[0]).toContain("expectedVersion");
      expect(deleteBodies[0]).toContain("confirm");
      await expect(page.getByTestId("kanban-column-notice")).toContainText("удалена");
      await expect(page.getByTestId("kanban-quick-add-todo")).toBeFocused();
    });

    test("держит desktop-колонки 288 px при resize без отдельной add-column кнопки", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект фиксированной ширины");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      for (let index = 1; index <= 5; index += 1) {
        await addColumn(page, `Width ${String(index)}`, "open");
      }

      // Создание колонок живёт только в настройках: после закрытия модалки
      // фокус возвращается на её opener, а отдельной кнопки на доске нет.
      await expect(page.getByTestId("kanban-add-column")).toHaveCount(0);
      await expect(page.getByTestId("project-settings-button")).toBeFocused();

      const readMetrics = async () => {
        const columns = await page.locator("[data-kanban-column-id]").evaluateAll((elements) =>
          elements.map((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);

            return {
              width: rect.width,
              x: rect.x,
              grow: style.flexGrow,
              shrink: style.flexShrink,
              basis: style.flexBasis,
            };
          }),
        );
        const board = await page.getByTestId("kanban-columns").evaluate((element) => {
          const rect = element.getBoundingClientRect();

          return {
            x: rect.x,
            scrollLeft: element.scrollLeft,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
          };
        });

        return { columns, board };
      };

      await page.getByTestId("kanban-columns").evaluate((element) => {
        element.style.scrollBehavior = "auto";
        element.scrollLeft = 0;
      });
      await expect
        .poll(async () =>
          page.getByTestId("kanban-columns").evaluate((element) => element.scrollLeft),
        )
        .toBe(0);

      // Даём layout/scroll завершиться после сброса и убеждаемся, что позиция
      // не была возвращена фокусом или smooth-scroll.
      await page.evaluate(() => {
        return new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      });
      await expect
        .poll(async () =>
          page.getByTestId("kanban-columns").evaluate((element) => element.scrollLeft),
        )
        .toBe(0);

      const initial = await readMetrics();

      expect(initial.columns).toHaveLength(8);
      expect(initial.board.scrollLeft).toBe(0);

      for (const column of initial.columns) {
        expect(Math.abs(column.width - 288)).toBeLessThanOrEqual(1);
        expect(column.grow).toBe("0");
        expect(column.shrink).toBe("0");
        expect(column.basis).toBe("288px");
      }

      expect(Math.abs((initial.columns[0]?.x ?? 0) - initial.board.x)).toBeLessThanOrEqual(2);
      expect(initial.board.scrollWidth).toBeGreaterThan(initial.board.clientWidth);

      await page.setViewportSize({ width: 1920, height: 900 });
      await expect(page.getByTestId("kanban-columns")).toBeVisible();
      await expect
        .poll(async () => {
          const metrics = await readMetrics();

          return {
            count: metrics.columns.length,
            maxWidth: Math.max(...metrics.columns.map((column) => column.width)),
            minWidth: Math.min(...metrics.columns.map((column) => column.width)),
            overflow: metrics.board.scrollWidth > metrics.board.clientWidth,
          };
        })
        .toEqual({ count: 8, maxWidth: 288, minWidth: 288, overflow: true });

      const resized = await readMetrics();

      for (const column of resized.columns) {
        expect(column.grow).toBe("0");
        expect(column.shrink).toBe("0");
        expect(column.basis).toBe("288px");
      }
    });
  });

  test.describe("массовые действия", () => {
    test("перемещает выбранные карточки одной командой и сохраняет результат", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект массового переноса");
      const firstTitle = uniqueTitle("Массовая первая");
      const secondTitle = uniqueTitle("Массовая вторая");
      const thirdTitle = uniqueTitle("Массовая третья");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const firstId = await createTask(page, {
        projectTitle,
        title: firstTitle,
        status: "todo",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: secondTitle,
        status: "todo",
      });
      const thirdId = await createTask(page, {
        projectTitle,
        title: thirdTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([firstId, secondId, thirdId]);

      // Порядок выбора отличается от порядка карточек: payload обязан его
      // сохранить.
      await selectCardForBulk(page, secondId);
      await selectCardForBulk(page, firstId);

      const bar = page.getByTestId("kanban-bulk-bar");

      await expect(bar).toBeVisible();
      await expect(page.getByTestId("kanban-bulk-move")).toHaveCount(0);
      await expectBulkCount(page, 2);

      const barBox = await bar.boundingBox();
      const viewport = page.viewportSize();

      expect(barBox).not.toBeNull();
      expect(viewport).not.toBeNull();

      if (barBox !== null && viewport !== null) {
        expect(barBox.y).toBeGreaterThan(viewport.height / 2);
        expect(barBox.y + barBox.height).toBeLessThanOrEqual(viewport.height);
      }

      await page.getByTestId("kanban-bulk-target").selectOption({
        label: STATUS_LABELS.in_progress,
      });

      await expect(bar).toHaveCount(0);
      await expect.poll(async () => cardTitles(page, "in_progress")).toEqual([secondId, firstId]);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([thirdId]);
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("1");
      await expect(page.getByTestId("kanban-count-in_progress")).toHaveText("2");
      await expectBoardSummary(page, {
        total: 3,
        counts: { backlog: 0, todo: 1, in_progress: 2, done: 0 },
        overdue: 0,
      });

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await expect.poll(async () => cardTitles(page, "in_progress")).toEqual([secondId, firstId]);
      await expectCardInColumn(page, firstId, "in_progress");
      await expectCardInColumn(page, secondId, "in_progress");
      await expectCardInColumn(page, thirdId, "todo");
    });

    test("удаляет parent и child одним подтверждением без повторного каскада", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект массового удаления");
      const parentTitle = uniqueTitle("Массовый родитель");
      const childTitle = uniqueTitle("Массовый ребёнок");
      const otherTitle = uniqueTitle("Массовый остаётся");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const parentId = await createTask(page, {
        projectTitle,
        title: parentTitle,
        status: "todo",
      });
      const childId = await createTask(page, {
        projectTitle,
        title: childTitle,
        parentTitle,
        status: "todo",
      });
      const otherId = await createTask(page, {
        projectTitle,
        title: otherTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expectCardInColumn(page, parentId, "todo");
      await expectCardInColumn(page, childId, "todo");

      await selectCardForBulk(page, parentId);
      await selectCardForBulk(page, childId);
      await expectBulkCount(page, 2);

      await page.getByTestId("kanban-bulk-delete").click();

      const dialog = page.getByTestId("kanban-bulk-delete-dialog");

      await expect(dialog).toBeVisible();
      await expect(page.getByTestId("kanban-bulk-delete-count")).toHaveText("2");
      await expect(dialog).toContainText("Выбрано задач:");
      await expect(dialog).toContainText("Подзадачи в это число не входят");

      await page.getByTestId("kanban-bulk-delete-confirm").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("kanban-bulk-bar")).toHaveCount(0);

      await expect(page.getByTestId(`kanban-card-${parentId}`)).toHaveCount(0);
      await expect(page.getByTestId(`kanban-card-${childId}`)).toHaveCount(0);
      await expectCardInColumn(page, otherId, "todo");
      await expect(page.getByTestId("kanban-count-todo")).toHaveText("1");
      await expectBoardSummary(page, {
        total: 1,
        counts: { backlog: 0, todo: 1, in_progress: 0, done: 0 },
        overdue: 0,
      });

      await page.reload();
      await expect(page.getByTestId(`kanban-card-${parentId}`)).toHaveCount(0);
      await expect(page.getByTestId(`kanban-card-${childId}`)).toHaveCount(0);
      await expectCardInColumn(page, otherId, "todo");
    });

    test("после конфликта второй вкладки сохраняет выбор и повторяет со свежей версией", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект конфликта массового действия");
      const taskTitle = uniqueTitle("Массовая конфликтная");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      const projectId = new URL(page.url()).searchParams.get("project") ?? "";

      expect(projectId.length).toBeGreaterThan(0);

      const stalePage = await context.newPage();

      await stalePage.goto(`/view/kanban?project=${projectId}`);
      await expect(stalePage.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await selectCardForBulk(stalePage, taskId);
      await expectBulkCount(stalePage, 1);

      // Первая вкладка меняет версию задачи.
      await moveWithModal(page, taskId, "in_progress");
      await expectCardInColumn(page, taskId, "in_progress");

      // Вторая вкладка отправляет устаревший snapshot сразу при выборе target.
      await stalePage.getByTestId("kanban-bulk-target").selectOption({
        label: STATUS_LABELS.in_progress,
      });
      await expect(stalePage.getByTestId("kanban-bulk-error")).toContainText("уже изменены");
      await expect(stalePage.getByTestId("kanban-bulk-bar")).toBeVisible();
      await expectBulkCount(stalePage, 1);
      await expect(stalePage.getByTestId(`kanban-bulk-check-${taskId}`)).toBeChecked();

      // После refresh выбор содержит свежую версию и повтор проходит в
      // явно выбранную колонку.
      await stalePage.getByTestId("kanban-bulk-target").selectOption({
        label: STATUS_LABELS.in_progress,
      });
      await expect(stalePage.getByTestId("kanban-bulk-bar")).toHaveCount(0);
      await expectCardInColumn(stalePage, taskId, "in_progress");

      await stalePage.reload();
      await expectCardInColumn(stalePage, taskId, "in_progress");
      await stalePage.close();
    });

    test("снимает с выбора задачу, потерявшую активный tag после конфликта", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект конфликта tag");
      const taskTitle = uniqueTitle("Массовая tag-задача");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
        tags: "release",
      });

      await openKanban(page, projectTitle);
      await page.getByTestId("kanban-filters").getByLabel("Тег", { exact: true }).fill("release");
      await expect(page).toHaveURL(/[?&]tag=release/u);
      await expectCardInColumn(page, taskId, "todo");

      const projectUrl = page.url();
      const stalePage = await context.newPage();

      await stalePage.goto(projectUrl);
      await expect(stalePage.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await selectCardForBulk(stalePage, taskId);
      await expectBulkCount(stalePage, 1);

      // Вторая вкладка убирает тег: задача перестаёт соответствовать фильтру
      // и меняет версию.
      await openCardModal(page, taskId, taskTitle);
      await editTaskInModal(page, { tags: "" });
      await closeCardModal(page);
      await expect(page.getByTestId(`kanban-card-${taskId}`)).toHaveCount(0);

      // Устаревший payload получает конфликт. После refresh задача не
      // соответствует активному tag, поэтому selection очищается целиком.
      await stalePage.getByTestId("kanban-bulk-target").selectOption({
        label: STATUS_LABELS.in_progress,
      });
      await expect(stalePage.getByTestId("kanban-bulk-bar")).toHaveCount(0);
      await expect(stalePage.getByTestId(`kanban-card-${taskId}`)).toHaveCount(0);

      await stalePage.close();
    });
  });

  test.describe("мобильный viewport", () => {
    test.use({ viewport: MOBILE_VIEWPORT });

    test("выбирает карточки и переносит их панелью на 360 px без overflow", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект мобильного массового действия");
      const firstTitle = uniqueTitle("Мобильная массовая первая");
      const secondTitle = uniqueTitle("Мобильная массовая вторая");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const firstId = await createTask(page, {
        projectTitle,
        title: firstTitle,
        status: "todo",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: secondTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);

      for (const taskId of [firstId, secondId]) {
        const hitTarget = await page
          .getByTestId(`kanban-bulk-check-target-${taskId}`)
          .boundingBox();

        expect(hitTarget).not.toBeNull();
        expect(hitTarget?.width ?? 0).toBeGreaterThanOrEqual(20);
        expect(hitTarget?.height ?? 0).toBeGreaterThanOrEqual(20);

        await selectCardForBulk(page, taskId);
      }

      await expect(page.getByTestId("kanban-bulk-bar")).toBeVisible();
      await expect(page.getByTestId("kanban-bulk-move")).toHaveCount(0);
      await expectBulkCount(page, 2);
      await expectNoHorizontalOverflow(page);

      const bulkBox = await page.getByTestId("kanban-bulk-bar").boundingBox();
      const projectsBox = await page.getByTestId("projects-mobile-trigger").boundingBox();

      expect(bulkBox).not.toBeNull();
      expect(projectsBox).not.toBeNull();

      if (bulkBox !== null && projectsBox !== null) {
        expect(bulkBox.y + bulkBox.height).toBeLessThanOrEqual(projectsBox.y);
      }

      await page.getByTestId("kanban-bulk-target").selectOption({
        label: STATUS_LABELS.in_progress,
      });

      await expect(page.getByTestId("kanban-bulk-bar")).toHaveCount(0);
      await expectCardInColumn(page, firstId, "in_progress");
      await expectCardInColumn(page, secondId, "in_progress");
      await expectNoHorizontalOverflow(page);
    });

    test("выбирает цвета доски и колонки на 360 px без горизонтального overflow", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект мобильных цветов");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);
      await expectNoHorizontalOverflow(page);

      await openSettings(page);
      await expectNoHorizontalOverflow(page);

      const settingsColor = page.getByTestId("project-settings-color-green");

      await settingsColor.scrollIntoViewIfNeeded();
      await settingsColor.click();
      await expect(page.getByTestId("project-settings-color-notice")).toContainText(
        "Цвет доски сохранён",
      );
      await expect(settingsColor).toHaveAttribute("aria-pressed", "true");
      await expectNoHorizontalOverflow(page);

      await closeSettings(page);
      await openColumnMenu(page, await columnIdByTitle(page, "ToDo"));

      const columnColor = page.getByTestId("kanban-column-color-todo-orange");

      await columnColor.click();
      await expect(columnColor).toHaveAttribute("aria-pressed", "true");
      await expectNoHorizontalOverflow(page);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expect
        .poll(() => computedCss(page, "kanban-view", "background-color"))
        .toBe("rgb(232, 243, 236)");
      await expect
        .poll(() => computedCss(page, "kanban-column-todo", "background-color"))
        .toBe("rgb(246, 223, 203)");
      await expectNoHorizontalOverflow(page);
    });

    test("меню колонки на низком landscape прокручивается и даёт дойти до удаления", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект низкого landscape");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      await page.setViewportSize({ width: 740, height: 360 });
      await expect(page.getByTestId("kanban-view")).toBeVisible();

      const menu = page.getByTestId("kanban-column-menu-todo");

      await openColumnMenu(page, await columnIdByTitle(page, "ToDo"));
      await expect(menu).toHaveJSProperty("open", true);

      const menuPanel = page.getByRole("group", { name: "Меню колонки «ToDo»" });
      const box = await menuPanel.boundingBox();

      expect(box).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(361);
      expect(await computedCssOf(menuPanel, "overflow-y")).toBe("auto");

      const deleteItem = page.getByTestId("kanban-column-delete-todo");

      await deleteItem.scrollIntoViewIfNeeded();
      await expect(deleteItem).toBeVisible();
      await expect(deleteItem).toBeInViewport();
      await deleteItem.click();

      const dialog = page.getByTestId("kanban-column-delete-dialog");

      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(menu).toHaveJSProperty("open", false);
    });

    test("создаёт колонку из настроек на 360 px без горизонтального overflow", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект мобильного создания колонки");
      const columnTitle = uniqueTitle("Мобильная колонка");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      await openSettings(page);
      await expectNoHorizontalOverflow(page);

      await createColumnInSettings(page, columnTitle, "done");
      await expectNoHorizontalOverflow(page);

      const columnId = await (async () => {
        await closeSettings(page);

        return columnIdByTitle(page, columnTitle);
      })();

      await expect(page.getByTestId(`kanban-column-empty-column-${columnId}`)).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle);
      await filterByProject(page, projectTitle);
      await expect(page.getByRole("heading", { name: columnTitle, exact: true })).toBeVisible();
      await expect(page.getByTestId(`kanban-column-empty-column-${columnId}`)).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("на 360 px прокручивает только колонки и открывает overlay с фокусом", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект мобильного канбана");
      const taskTitle = uniqueTitle("Мобильная карточка канбана");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
        priority: "high",
      });

      await openKanban(page, projectTitle);
      await expect(page.getByTestId(`kanban-card-${taskId}`)).toBeVisible();
      await expectNoHorizontalOverflow(page);

      const metrics = await page.getByTestId("kanban-columns").evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));

      expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);

      const mobileColumn = await column(page, "todo").boundingBox();

      expect(mobileColumn).not.toBeNull();
      expect(mobileColumn?.width ?? 0).toBeGreaterThanOrEqual(MOBILE_VIEWPORT.width * 0.7);
      expect(mobileColumn?.width ?? 0).toBeLessThanOrEqual(MOBILE_VIEWPORT.width * 0.85 + 1);

      // Overlay появляется только на /view/kanban и при выбранной карточке.
      await page.getByTestId(`kanban-open-${taskId}`).click();

      const dialog = page.getByTestId("kanban-details");

      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(taskTitle);
      expect(await dialog.evaluate((element) => element.tagName)).toBe("DIALOG");
      expect(
        await dialog.evaluate(
          (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
        ),
      ).toBe(true);
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.closest("dialog") !== null))
        .toBe(true);

      for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press("Tab");
        expect(await page.evaluate(() => document.activeElement?.closest("dialog") !== null)).toBe(
          true,
        );
      }

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]task=/u);
      await expect
        .poll(async () =>
          page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null),
        )
        .toBe(`Открыть карточку задачи ${taskTitle}`);

      // Чужой маршрут с task= не показывает overlay канбана.
      await page.goto(`/view/tasks?task=${taskId}`);
      await expect(page.getByTestId("task-list-view")).toBeVisible();
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);

      await page.goto(`/settings/plugins?task=${taskId}`);
      await expect(page.getByRole("heading", { name: "Плагины" })).toBeVisible();
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);

      // Breakpoint: mobile dialog закрывается на desktop и снова открывается
      // при возврате на мобильный.
      await openKanban(page, projectTitle);
      await page.getByTestId(`kanban-open-${taskId}`).click();
      await expect(page.getByTestId("kanban-details")).toBeVisible();

      await page.setViewportSize(DESKTOP_VIEWPORT);
      const desktopOverlay = page.getByTestId("kanban-details");

      await expect(desktopOverlay).toBeVisible();
      await expect(desktopOverlay).toHaveAttribute("data-variant", "desktop");
      await expect
        .poll(async () =>
          desktopOverlay.evaluate(
            (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
          ),
        )
        .toBe(true);
      await expect.poll(async () => page.locator("dialog").count()).toBe(1);

      await page.setViewportSize(MOBILE_VIEWPORT);
      await expect
        .poll(async () =>
          page
            .getByTestId("kanban-details")
            .evaluate(
              (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
            ),
        )
        .toBe(true);
      await expect(page.getByTestId("kanban-details")).toHaveAttribute("data-variant", "mobile");
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.closest("dialog") !== null))
        .toBe(true);
    });

    test("настраивает проект на мобильном и обновляет mobile sheet", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект мобильных настроек");
      const renamedTitle = uniqueTitle("Мобильный проект переименован");

      await openTaskList(page);
      await createProject(page, projectTitle);

      const projectId = new URL(page.url()).searchParams.get("project") ?? "";

      expect(projectId.length).toBeGreaterThan(0);

      await openKanban(page, projectTitle);
      await expectNoHorizontalOverflow(page);

      const opener = page.getByTestId("project-settings-button");

      await expect(opener).toBeVisible();
      await opener.click();

      const dialog = page.getByTestId("project-settings-dialog");

      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((element) => element.tagName)).toBe("DIALOG");
      await expect(page.getByTestId("project-settings-columns")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.getByTestId("project-settings-title-input").fill(renamedTitle);
      await page.getByTestId("project-settings-title-save").click();
      await expect(page.getByTestId("project-settings-title-notice")).toContainText(
        "Название проекта сохранено",
      );
      await page.getByTestId("project-settings-done").click();

      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("kanban-board-title")).toHaveText(renamedTitle);
      await expect(page).toHaveURL(new RegExp(`/view/kanban\\?[^#]*project=${projectId}`, "u"));
      await expectNoHorizontalOverflow(page);

      // Mobile sheet перечитывает проекты по той же revision.
      await page.getByTestId("projects-mobile-trigger").click();

      const sheet = page.getByTestId("projects-mobile-sheet");

      await expect(sheet).toBeVisible();
      await expect(page.getByTestId(`projects-mobile-item-${projectId}`)).toContainText(
        renamedTitle,
      );

      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("kanban-board-title")).toHaveText(renamedTitle);
      await expectNoHorizontalOverflow(page);
    });

    test("на 360 px длинная колонка прокручивается внутри и переживает resize", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект мобильной прокрутки");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      const trigger = page.getByTestId("kanban-quick-add-todo");
      const input = page.getByTestId("kanban-quick-add-todo-input");
      const scroll = page.getByTestId("kanban-column-scroll-todo");
      const header = page.getByTestId("kanban-column-todo").locator("header").first();

      await trigger.click();

      for (let index = 1; index <= 18; index += 1) {
        await input.fill(`Мобильная длинная ${String(index).padStart(2, "0")} ${projectTitle}`);
        await input.press("Enter");
      }

      await expect(page.getByTestId("kanban-count-todo")).toHaveText("18");
      // Escape после последнего submit теряется, пока input disabled: composer
      // остаётся открытым, а trigger «Добавить карточку» не рендерится.
      await expect(input).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("kanban-quick-add-todo-form")).toHaveCount(0);
      await expect(trigger).toBeVisible();

      const expectLongColumn = async (): Promise<void> => {
        await expectNoHorizontalOverflow(page);

        const metrics = await scroll.evaluate((element) => ({
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
        }));

        expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

        const beforeScroll = await trigger.boundingBox();

        await scroll.evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
        await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
        await expect(trigger).toBeVisible();

        const afterScroll = await trigger.boundingBox();
        const headerBox = await header.boundingBox();

        expect(headerBox).not.toBeNull();
        expect(afterScroll?.y ?? 0).toBeCloseTo(beforeScroll?.y ?? 0, 0);
        expect(afterScroll?.y ?? 0).toBeGreaterThanOrEqual(
          (headerBox?.y ?? 0) + (headerBox?.height ?? 0) - 1,
        );
      };

      await expectLongColumn();

      await page.setViewportSize(DESKTOP_VIEWPORT);
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expectLongColumn();

      await page.setViewportSize(MOBILE_VIEWPORT);
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await expectLongColumn();
    });

    test("сохраняет черновик названия при mobile → desktop → mobile и возвращает фокус", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект мобильного создания");
      const draftTitle = uniqueTitle("Черновик мобильного layout");
      const taskTitle = uniqueTitle("Мобильная созданная задача");

      await openTaskList(page);
      await createProject(page, projectTitle);

      await openKanban(page, projectTitle);
      await expectNoHorizontalOverflow(page);

      const opener = page.getByTestId("kanban-create-task");

      await opener.focus();
      await page.keyboard.press("Enter");

      const dialog = page.getByTestId("kanban-create-dialog");

      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((element) => element.tagName)).toBe("DIALOG");
      expect(
        await dialog.evaluate(
          (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
        ),
      ).toBe(true);
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.closest("dialog") !== null))
        .toBe(true);
      await expectNoHorizontalOverflow(page);

      // Короткий composer содержит только название.
      const input = page.getByTestId("kanban-create-input");

      await input.fill(draftTitle);

      const expectDraft = async (): Promise<void> => {
        await expect(page.getByTestId("kanban-create-input")).toHaveValue(draftTitle);
      };

      // mobile → desktop: форма размонтирована из dialog, draft сохранён.
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await expect(page.getByTestId("kanban-create-dialog")).toHaveCount(0);
      await expect(page.getByTestId("kanban-create-panel")).toBeVisible();
      await expectDraft();

      // Перед desktop → mobile фокус явно находится в inline-форме; после
      // Escape ModalDialog обязан вернуть его на кнопку открытия.
      await page.getByTestId("kanban-create-input").focus();
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.getAttribute("name")))
        .toBe("title");

      // desktop → mobile: значение и фокус на opener.
      await page.setViewportSize(MOBILE_VIEWPORT);
      await expect(page.getByTestId("kanban-create-dialog")).toBeVisible();
      await expectDraft();

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.getAttribute("data-testid")))
        .toBe("kanban-create-task");

      // Новая session: чистый draft.
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId("kanban-create-input")).toHaveValue("");

      await page.getByTestId("kanban-create-input").fill(taskTitle);
      await page.getByTestId("kanban-create-input").press("Enter");

      await expect(page.getByTestId("kanban-create-form")).toHaveCount(0);
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.getAttribute("data-testid")))
        .toBe("kanban-create-task");

      const taskId = await cardIdByTitle(page, taskTitle);

      await expectCardInColumn(page, taskId, "todo");
      await expectNoHorizontalOverflow(page);

      await page.goto("/view/tasks");
      await expect(page.getByTestId("task-list-view")).toBeVisible();
      await expect(page.getByTestId("kanban-create-first-project")).toHaveCount(0);
      await expect(page.getByTestId("kanban-create-task")).toHaveCount(0);
    });

    test("показывает вкладки статусов, scroll-snap и переключает колонки", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект мобильных вкладок");
      const taskTitle = uniqueTitle("Задача мобильных вкладок");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);

      const tabs = page.getByTestId("kanban-mobile-tabs");

      await expect(tabs).toBeVisible();
      await expect(page.getByTestId("kanban-tab-todo")).toHaveAttribute("aria-selected", "true");

      const snapType = await page
        .getByTestId("kanban-columns")
        .evaluate((element) => getComputedStyle(element).scrollSnapType);

      expect(snapType).toContain("x");

      await page.getByTestId("kanban-tab-done").click();
      await expect(page.getByTestId("kanban-tab-done")).toHaveAttribute("aria-selected", "true");
      await expect(page.getByTestId("kanban-tab-todo")).toHaveAttribute("aria-selected", "false");
      await expect
        .poll(async () => {
          const box = await column(page, "done").boundingBox();

          return box !== null && box.x >= -2 && box.x < MOBILE_VIEWPORT.width;
        })
        .toBe(true);
      await expectNoHorizontalOverflow(page);

      await page.getByTestId("kanban-tab-todo").click();
      await expect(page.getByTestId("kanban-tab-todo")).toHaveAttribute("aria-selected", "true");
      await expectCardInColumn(page, taskId, "todo");
      await expect
        .poll(async () => {
          const box = await column(page, "todo").boundingBox();

          return box !== null && box.x >= -2 && box.x < MOBILE_VIEWPORT.width;
        })
        .toBe(true);
    });
    test("заголовок и меню карточки не меньше 40 px, чекбокс компактный", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект hit targets");
      const taskTitle = uniqueTitle(
        "Карточка hit targets с очень длинным заголовком который должен переноситься вокруг элементов управления и занимать освободившееся место",
      );

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: taskTitle,
        status: "todo",
      });
      const shortTaskId = await createTask(page, {
        projectTitle,
        title: "Короткая",
        status: "todo",
      });

      await openKanban(page, projectTitle);

      const card = page.getByTestId(`kanban-card-${taskId}`);

      await expect(card).toBeVisible();

      for (const target of [
        page.getByTestId(`kanban-open-${taskId}`),
        page.getByTestId(`kanban-menu-${taskId}`),
      ]) {
        const box = await target.boundingBox();

        expect(box).not.toBeNull();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
      }

      const checkboxTargetBox = await page
        .getByTestId(`kanban-bulk-check-target-${taskId}`)
        .boundingBox();
      const checkboxBox = await page.getByTestId(`kanban-bulk-check-${taskId}`).boundingBox();

      expect(checkboxTargetBox?.width).toBe(24);
      expect(checkboxTargetBox?.height).toBe(24);
      expect(checkboxBox?.width).toBe(16);
      expect(checkboxBox?.height).toBe(16);
      await expect(page.getByTestId(`kanban-drag-${taskId}`)).toHaveCount(0);

      const titleBox = await page.getByTestId(`kanban-open-${taskId}`).boundingBox();
      const menuBox = await page.getByTestId(`kanban-menu-${taskId}`).boundingBox();
      const metadataBox = await page.getByTestId(`kanban-card-metadata-${taskId}`).boundingBox();
      const footerBox = await page.getByTestId(`kanban-card-footer-${taskId}`).boundingBox();
      const cardBox = await card.boundingBox();

      expect(checkboxTargetBox).not.toBeNull();
      expect(titleBox).not.toBeNull();
      expect(menuBox).not.toBeNull();
      expect(metadataBox).not.toBeNull();
      expect(footerBox).not.toBeNull();
      expect(cardBox).not.toBeNull();

      if (
        checkboxTargetBox !== null &&
        titleBox !== null &&
        menuBox !== null &&
        metadataBox !== null &&
        footerBox !== null &&
        cardBox !== null
      ) {
        expect(menuBox.x + menuBox.width).toBeGreaterThanOrEqual(cardBox.x + cardBox.width - 13);
        // Metadata и target — общий ряд, прижатый к правому нижнему краю.
        expect(footerBox.height).toBe(24);
        expect(
          Math.abs(
            metadataBox.y +
              metadataBox.height / 2 -
              (checkboxTargetBox.y + checkboxTargetBox.height / 2),
          ),
        ).toBeLessThanOrEqual(1);
        expect(metadataBox.x + metadataBox.width).toBeLessThanOrEqual(checkboxTargetBox.x + 1);
        expect(checkboxTargetBox.x + checkboxTargetBox.width).toBeGreaterThanOrEqual(
          cardBox.x + cardBox.width - 13,
        );
        expect(
          footerBox.y + footerBox.height - (checkboxTargetBox.y + checkboxTargetBox.height),
        ).toBeLessThanOrEqual(1);
        expect(checkboxTargetBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
        expect(titleBox.y).toBeCloseTo(menuBox.y, 0);

        const lines = await textLineRects(page.getByTestId(`kanban-open-${taskId}`));
        const firstLine = lines[0];

        expect(lines.length).toBeGreaterThan(1);
        expect(firstLine).toBeDefined();

        if (firstLine !== undefined) {
          expect(firstLine.right).toBeLessThanOrEqual(menuBox.x + 1);

          const belowControls = lines.filter((line) => line.y >= menuBox.y + menuBox.height - 1);

          expect(belowControls.length).toBeGreaterThan(0);

          for (const line of belowControls) {
            expect(Math.abs(line.x - titleBox.x)).toBeLessThanOrEqual(1);
          }

          expect(Math.max(...belowControls.map((line) => line.right))).toBeGreaterThan(
            menuBox.x + 1,
          );
        }
      }

      // Короткий заголовок остаётся внутри карточки и не заезжает под float,
      // а header использует flow-root.
      expect(await computedCssOf(page.getByTestId(`kanban-card-header-${taskId}`), "display")).toBe(
        "flow-root",
      );

      const shortCard = page.getByTestId(`kanban-card-${shortTaskId}`);
      const shortTitle = page.getByTestId(`kanban-open-${shortTaskId}`);
      const shortMenu = page.getByTestId(`kanban-menu-${shortTaskId}`);
      const shortCardBox = await shortCard.boundingBox();
      const shortTitleBox = await shortTitle.boundingBox();
      const shortMenuBox = await shortMenu.boundingBox();
      const shortLines = await textLineRects(shortTitle);

      expect(shortCardBox).not.toBeNull();
      expect(shortTitleBox).not.toBeNull();
      expect(shortMenuBox).not.toBeNull();
      expect(shortLines.length).toBe(1);

      if (
        shortCardBox !== null &&
        shortTitleBox !== null &&
        shortMenuBox !== null &&
        shortLines.length === 1
      ) {
        const shortLine = shortLines[0];

        expect(shortLine).toBeDefined();

        if (shortLine !== undefined) {
          expect(shortLine.right).toBeLessThanOrEqual(shortMenuBox.x + 1);
          expect(shortLine.x).toBeGreaterThanOrEqual(shortTitleBox.x - 1);
          expect(shortTitleBox.x + shortTitleBox.width).toBeLessThanOrEqual(
            shortCardBox.x + shortCardBox.width,
          );
        }
      }

      await page.getByTestId(`kanban-menu-${taskId}`).click();

      const menu = page.getByTestId(`kanban-card-menu-${taskId}`);
      const menuItems = menu.getByRole("menuitem");
      const buttonCount = await menuItems.count();

      expect(buttonCount).toBe(3);

      for (let index = 0; index < buttonCount; index += 1) {
        const box = await menuItems.nth(index).boundingBox();

        expect(box).not.toBeNull();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
      }

      await expectNoHorizontalOverflow(page);
    });

    test("открывает карточку полноэкранным модалом с focus trap и переживает breakpoint", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект мобильного Trello-модала");
      const taskTitle = uniqueTitle("Мобильная Trello-задача");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await page.getByTestId(`kanban-open-${taskId}`).click();

      const dialog = page.getByTestId("kanban-details");

      await expect(dialog).toBeVisible();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(taskTitle);
      expect(await dialog.evaluate((element) => element.tagName)).toBe("DIALOG");
      expect(
        await dialog.evaluate(
          (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
        ),
      ).toBe(true);

      const box = await dialog.boundingBox();

      expect(box).not.toBeNull();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(MOBILE_VIEWPORT.width - 1);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(MOBILE_VIEWPORT.height - 1);
      await expect
        .poll(async () => page.evaluate(() => document.activeElement?.closest("dialog") !== null))
        .toBe(true);

      for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press("Tab");
        expect(await page.evaluate(() => document.activeElement?.closest("dialog") !== null)).toBe(
          true,
        );
      }

      // Escape без черновика закрывает и возвращает фокус на карточку.
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect
        .poll(async () =>
          page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null),
        )
        .toBe(`Открыть карточку задачи ${taskTitle}`);

      // mobile → desktop: тот же нативный dialog остаётся модальным,
      // меняется только раскладка.
      await page.getByTestId(`kanban-open-${taskId}`).click();
      await expect(dialog).toBeVisible();
      await page.setViewportSize(DESKTOP_VIEWPORT);

      const desktopModal = page.getByTestId("kanban-details");

      await expect(desktopModal).toBeVisible();
      await expect(desktopModal).toHaveAttribute("data-variant", "desktop");
      await expect
        .poll(async () =>
          desktopModal.evaluate(
            (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
          ),
        )
        .toBe(true);
      await closeCardModal(page);

      // desktop → mobile: снова полноэкранный нативный dialog.
      await page.setViewportSize(MOBILE_VIEWPORT);
      await page.getByTestId(`kanban-open-${taskId}`).click();
      await expect
        .poll(async () =>
          page
            .getByTestId("kanban-details")
            .evaluate(
              (element) => (element as HTMLDialogElement).open && element.matches(":modal"),
            ),
        )
        .toBe(true);
    });
  });

  test.describe("мобильный touch", () => {
    test.use({ viewport: MOBILE_VIEWPORT, hasTouch: true, isMobile: true });

    test("long press 220 ms перетаскивает карточку без открытия modal", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект touch drag");
      const firstTitle = uniqueTitle("Touch первая");
      const secondTitle = uniqueTitle("Touch вторая");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const firstId = await createTask(page, {
        projectTitle,
        title: firstTitle,
        status: "todo",
      });
      const secondId = await createTask(page, {
        projectTitle,
        title: secondTitle,
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await expect.poll(async () => cardTitles(page, "todo")).toEqual([firstId, secondId]);

      await page.getByTestId(`kanban-card-${secondId}`).scrollIntoViewIfNeeded();
      // Mobile scroll-snap должен завершиться до измерения точки касания.
      await page.waitForTimeout(350);

      const sourceBox = await page.getByTestId(`kanban-card-${secondId}`).boundingBox();
      const targetBox = await column(page, "todo").locator("header").first().boundingBox();

      expect(sourceBox).not.toBeNull();
      expect(targetBox).not.toBeNull();

      if (sourceBox === null || targetBox === null) {
        return;
      }

      const startX = sourceBox.x + sourceBox.width / 2;
      const startY = sourceBox.y + sourceBox.height / 2;

      // Жест начинается в карточке, а не в плавающей мобильной навигации.
      expect(
        await page.evaluate(
          ({ x, y }) =>
            document
              .elementFromPoint(x, y)
              ?.closest("[data-card-id]")
              ?.getAttribute("data-card-id"),
          { x: startX, y: startY },
        ),
      ).toBe(secondId);

      const endX = targetBox.x + targetBox.width / 2;
      const endY = targetBox.y + targetBox.height / 2;

      const cdp = await context.newCDPSession(page);
      const touch = async (
        type: "touchStart" | "touchMove" | "touchEnd",
        x: number,
        y: number,
      ): Promise<void> => {
        await cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints:
            type === "touchEnd" ? [] : [{ x, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
        });
      };

      await touch("touchStart", startX, startY);
      await page.waitForTimeout(260);

      for (let step = 1; step <= 10; step += 1) {
        await touch(
          "touchMove",
          startX + ((endX - startX) * step) / 10,
          startY + ((endY - startY) * step) / 10,
        );
        await page.waitForTimeout(15);
      }

      await touch("touchEnd", endX, endY);
      await cdp.detach();

      await expect.poll(async () => await cardTitles(page, "todo")).toEqual([secondId, firstId]);
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]task=/u);
    });

    test("вертикальный touch scroll не запускает drag карточки", async ({ page, context }) => {
      const projectTitle = uniqueTitle("Проект touch scroll");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const firstId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Touch scroll первая"),
        status: "todo",
      });

      await openKanban(page, projectTitle);

      const quickTrigger = page.getByTestId("kanban-quick-add-todo");
      const quickInput = page.getByTestId("kanban-quick-add-todo-input");

      await quickTrigger.click();

      for (let index = 1; index <= 14; index += 1) {
        await quickInput.fill(`Touch scroll ${String(index).padStart(2, "0")}`);
        await quickInput.press("Enter");
      }

      await expect(page.getByTestId("kanban-count-todo")).toHaveText("15");
      await quickInput.press("Escape");
      await expect(page.getByTestId("kanban-quick-add-todo-form")).toHaveCount(0);

      const scroll = page.getByTestId("kanban-column-scroll-todo");
      const scrollBox = await scroll.boundingBox();

      expect(scrollBox).not.toBeNull();
      await expect.poll(async () => (await cardTitles(page, "todo"))[0]).toBe(firstId);

      if (scrollBox !== null) {
        const cdp = await context.newCDPSession(page);
        const x = scrollBox.x + scrollBox.width / 2;
        const startY = scrollBox.y + scrollBox.height - 40;

        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x, y: startY, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
        });

        for (let step = 1; step <= 10; step += 1) {
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [
              {
                x,
                y: startY - (step * 180) / 10,
                radiusX: 4,
                radiusY: 4,
                force: 1,
                id: 1,
              },
            ],
          });
          await page.waitForTimeout(15);
        }

        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.detach();
      }

      await expect
        .poll(async () => scroll.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0);
      // Порядок не изменился: это была прокрутка, а не drag.
      await expect.poll(async () => (await cardTitles(page, "todo"))[0]).toBe(firstId);
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
    });

    test("горизонтальный touch swipe по карточке прокручивает доску без drag", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект touch swipe");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, {
        projectTitle,
        title: uniqueTitle("Touch swipe карточка"),
        status: "todo",
      });

      await openKanban(page, projectTitle);
      await addColumn(page, "Swipe 1", "open");
      await addColumn(page, "Swipe 2", "open");
      await addColumn(page, "Swipe 3", "open");

      const board = page.getByTestId("kanban-columns");

      await board.evaluate((element) => {
        element.scrollLeft = 0;
      });
      await expect.poll(async () => board.evaluate((element) => element.scrollLeft)).toBe(0);

      const cardBox = await card(page, taskId).boundingBox();

      expect(cardBox).not.toBeNull();

      if (cardBox !== null) {
        const cdp = await context.newCDPSession(page);
        const startX = cardBox.x + cardBox.width / 2;
        const y = cardBox.y + cardBox.height / 2;

        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x: startX, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
        });

        for (let step = 1; step <= 10; step += 1) {
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [
              {
                x: startX - (step * 220) / 10,
                y,
                radiusX: 4,
                radiusY: 4,
                force: 1,
                id: 1,
              },
            ],
          });
          await page.waitForTimeout(15);
        }

        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.detach();
      }

      await expect
        .poll(async () => board.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
      await expect(page.getByTestId(`kanban-card-${taskId}`)).toBeVisible();
      await expect(page.getByTestId("kanban-details")).toHaveCount(0);
      await expect(page).not.toHaveURL(/[?&]task=/u);
    });

    test("single tap на 360 px редактирует title и description без overflow", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект touch inline");
      const taskTitle = uniqueTitle("Задача touch inline");
      const updatedTitle = uniqueTitle("Touch заголовок");
      const description = "Описание touch\nвторая строка";

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await page.getByTestId(`kanban-open-${taskId}`).tap();
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-details")).toHaveAttribute("data-variant", "mobile");
      await expectNoHorizontalOverflow(page);

      // Одиночный tap открывает редактор заголовка.
      await page.getByTestId("kanban-modal-title").tap();

      const titleInput = page.getByTestId("kanban-title-input");

      await expect(titleInput).toBeFocused();
      await titleInput.fill(updatedTitle);
      await titleInput.press("Enter");
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);
      await expectNoHorizontalOverflow(page);

      // Одиночный tap по области описания открывает textarea.
      await page.getByTestId("kanban-modal-description").tap();

      const descriptionInput = page.getByTestId("kanban-description-input");

      await expect(descriptionInput).toBeFocused();
      await descriptionInput.fill(description);
      await descriptionInput.press("Control+Enter");
      await expect(page.getByTestId("kanban-modal-description")).toHaveText(description);
      await expectNoHorizontalOverflow(page);

      await page.reload();
      await expect(page.getByTestId("kanban-view")).toBeVisible();
      await filterByProject(page, projectTitle);
      await expect(page.getByTestId("kanban-details")).toBeVisible();
      await expect(page.getByTestId("kanban-modal-title")).toHaveText(updatedTitle);
      await expect(page.getByTestId("kanban-modal-description")).toHaveText(description);
      await expectNoHorizontalOverflow(page);
    });
    test("CDP touch: tap открывает, а drag/scroll/long press/второй палец — нет", async ({
      page,
      context,
    }) => {
      const projectTitle = uniqueTitle("Проект touch gestures");
      const taskTitle = uniqueTitle("Задача touch gestures");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await page.getByTestId(`kanban-open-${taskId}`).tap();
      await expect(page.getByTestId("kanban-details")).toBeVisible();

      const cdp = await context.newCDPSession(page);

      const dispatch = async (
        type: "touchStart" | "touchMove" | "touchEnd",
        points: Array<{ x: number; y: number; id: number }>,
      ): Promise<void> => {
        await cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: points.map((point) => ({
            x: point.x,
            y: point.y,
            radiusX: 4,
            radiusY: 4,
            force: 1,
            id: point.id,
          })),
        });
      };
      const title = page.getByTestId("kanban-modal-title");
      const titleBox = await title.boundingBox();

      expect(titleBox).not.toBeNull();

      if (titleBox === null) {
        await cdp.detach();
        return;
      }

      const titleX = titleBox.x + titleBox.width / 2;
      const titleY = titleBox.y + titleBox.height / 2;

      // Положительный tap открывает ровно один редактор.
      await dispatch("touchStart", [{ x: titleX, y: titleY, id: 1 }]);
      await dispatch("touchEnd", []);
      await expect(page.getByTestId("kanban-title-editor")).toHaveCount(1);
      await expect(page.getByTestId("kanban-title-input")).toHaveValue(taskTitle);
      await page.getByTestId("kanban-title-input").press("Escape");
      await expect(page.getByTestId("kanban-title-editor")).toHaveCount(0);

      // Drag больше порога не открывает редактор.
      await dispatch("touchStart", [{ x: titleX, y: titleY, id: 1 }]);
      await dispatch("touchMove", [{ x: titleX + 50, y: titleY + 30, id: 1 }]);
      await dispatch("touchEnd", []);
      await expect(page.getByTestId("kanban-title-editor")).toHaveCount(0);

      // Long press (выделение) не открывает редактор.
      await dispatch("touchStart", [{ x: titleX, y: titleY, id: 1 }]);
      await page.waitForTimeout(650);
      await dispatch("touchEnd", []);
      await expect(page.getByTestId("kanban-title-editor")).toHaveCount(0);

      // Второй палец отменяет tap.
      await dispatch("touchStart", [
        { x: titleX, y: titleY, id: 1 },
        { x: titleX + 40, y: titleY + 40, id: 2 },
      ]);
      await dispatch("touchEnd", []);
      await expect(page.getByTestId("kanban-title-editor")).toHaveCount(0);

      // Vertical scroll по области описания не открывает textarea.
      const description = page.getByTestId("kanban-modal-description");
      const descriptionBox = await description.boundingBox();

      expect(descriptionBox).not.toBeNull();

      if (descriptionBox !== null) {
        const x = descriptionBox.x + descriptionBox.width / 2;
        const y = descriptionBox.y + descriptionBox.height / 2;

        await dispatch("touchStart", [{ x, y, id: 1 }]);

        for (let step = 1; step <= 6; step += 1) {
          await dispatch("touchMove", [{ x, y: y - step * 20, id: 1 }]);
          await page.waitForTimeout(15);
        }

        await dispatch("touchEnd", []);
      }

      await expect(page.getByTestId("kanban-description-editor")).toHaveCount(0);

      // После негативных жестов обычный tap по описанию снова работает.
      await description.scrollIntoViewIfNeeded();
      const freshDescriptionBox = await description.boundingBox();

      expect(freshDescriptionBox).not.toBeNull();

      if (freshDescriptionBox !== null) {
        const x = freshDescriptionBox.x + freshDescriptionBox.width / 2;
        const y = freshDescriptionBox.y + freshDescriptionBox.height / 2;

        await dispatch("touchStart", [{ x, y, id: 1 }]);
        await dispatch("touchEnd", []);
      }

      await expect(page.getByTestId("kanban-description-editor")).toHaveCount(1);
      await cdp.detach();
    });
  });

  test.describe("десктопный viewport", () => {
    test.use({ viewport: DESKTOP_VIEWPORT });

    test("показывает и скрывает scroll affordance при overflow", async ({ page }) => {
      const projectTitle = uniqueTitle("Проект scroll affordance");

      await openTaskList(page);
      await createProject(page, projectTitle);
      await openKanban(page, projectTitle);

      await addColumn(page, "Scroll 1", "open");
      await addColumn(page, "Scroll 2", "open");
      await addColumn(page, "Scroll 3", "open");

      const columns = page.getByTestId("kanban-columns");
      const metrics = await columns.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));

      expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
      await columns.evaluate((element) => {
        element.style.scrollBehavior = "auto";
        element.scrollLeft = 0;
      });
      await expect.poll(async () => columns.evaluate((element) => element.scrollLeft)).toBe(0);
      await expect(page.getByTestId("kanban-scroll-hint")).toBeVisible();
      await expect(page.getByTestId("kanban-scroll-fade")).toHaveCount(1);

      await columns.evaluate((element) => {
        element.style.scrollBehavior = "auto";
        element.scrollLeft = element.scrollWidth;
      });

      await expect
        .poll(async () => columns.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
      await expect(page.getByTestId("kanban-scroll-hint")).toHaveCount(0);
      await expect(page.getByTestId("kanban-scroll-fade")).toHaveCount(0);

      await columns.evaluate((element) => {
        element.style.scrollBehavior = "auto";
        element.scrollLeft = 0;
      });
      await expect(page.getByTestId("kanban-scroll-hint")).toBeVisible();
    });

    test("отключение kanbaner.projects скрывает доску и список, не удаляя задачи", async ({
      page,
    }) => {
      const projectTitle = uniqueTitle("Проект отключения projects");
      const taskTitle = uniqueTitle("Задача отключения projects");

      await openTaskList(page);
      await createProject(page, projectTitle);
      const taskId = await createTask(page, { projectTitle, title: taskTitle, status: "todo" });

      await openKanban(page, projectTitle);
      await expectCardInColumn(page, taskId, "todo");

      await page.goto("/settings/plugins");

      const toggle = page.getByRole("switch", {
        name: "Включить плагин Kanbaner Projects",
      });

      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
      await expect(page.getByRole("heading", { name: "Kanbaner Projects" })).toBeVisible();

      await page.goto("/view/kanban");
      await expect(page.getByTestId("plugin-view-empty")).toBeVisible();

      // Список задач — часть того же UI-плагина, поэтому маршрут тоже пуст.
      await page.goto("/view/tasks");
      await expect(page.getByTestId("plugin-view-empty")).toBeVisible();

      await page.goto("/settings/plugins");
      const restoredToggle = page.getByRole("switch", {
        name: "Включить плагин Kanbaner Projects",
      });

      await restoredToggle.click();
      await expect(restoredToggle).toHaveAttribute("aria-checked", "true");

      await openKanban(page, projectTitle);
      await expectCardInColumn(page, taskId, "todo");
      await expectNoHorizontalOverflow(page);
    });
  });
});
