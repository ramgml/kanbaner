import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { expectModalQuickSaveSettled } from "./modal.ts";
import { E2E_PLUGIN_DIRS } from "./test-environment.ts";

/**
 * Сквозная проверка общих настроек полей карточки.
 *
 * `kanban.spec.ts` проверяет пустую базу первым тестом, поэтому этот файл
 * поднимает собственный production server с отдельным каталогом данных.
 * Так порядок файлов в общем прогоне не влияет на пустое состояние канбана,
 * а настройки в localStorage не пересекаются с основным прогоном.
 */

const APP_DIRECTORY = path.join(import.meta.dirname, "..");
const DATA_DIRECTORY = path.join(
  APP_DIRECTORY,
  "node_modules",
  ".playwright-data",
  `card-display-${process.pid}-${Date.now()}`,
);
const SERVER_START_TIMEOUT_MS = 120_000;
const SERVER_STOP_TIMEOUT_MS = 20_000;
const SERVER_KILL_TIMEOUT_MS = 5_000;

let server: ChildProcess | undefined;
let baseUrl = "";

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();

    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;

      probe.close(() => {
        if (port > 0) {
          resolve(port);
        } else {
          reject(new Error("Не удалось выделить свободный порт"));
        }
      });
    });
  });
}

async function waitForServer(child: ChildProcess, origin: string, logs: string[]): Promise<void> {
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`E2E server завершился с кодом ${String(child.exitCode)}:\n${logs.join("")}`);
    }

    try {
      const response = await fetch(`${origin}/api/v1/health`);

      if (response.status === 200 || response.status === 503) {
        return;
      }
    } catch {
      // Сервер ещё не слушает порт.
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    `E2E server не запустился за ${String(SERVER_START_TIMEOUT_MS)} ms:\n${logs.join("")}`,
  );
}

function hasServerExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/** Ждёт фактический exit, а не только отправку сигнала. */
function waitForServerExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasServerExited(child)) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let settled = false;

    const finish = (exited: boolean): void => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      child.off("exit", onExit);
      resolve(exited);
    };
    const onExit = (): void => {
      finish(true);
    };

    const timer = setTimeout(() => {
      finish(false);
    }, timeoutMs);

    child.once("exit", onExit);
  });
}

/**
 * Останавливает дочерний сервер и возвращает true только если процесс
 * действительно завершился. На Windows удалять SQLite-файлы до exit нельзя.
 */
async function stopServer(child: ChildProcess): Promise<boolean> {
  if (hasServerExited(child)) {
    return true;
  }

  child.kill("SIGTERM");

  if (await waitForServerExit(child, SERVER_STOP_TIMEOUT_MS)) {
    return true;
  }

  child.kill("SIGKILL");

  return await waitForServerExit(child, SERVER_KILL_TIMEOUT_MS);
}

test.beforeAll(async () => {
  const port = await findFreePort();
  const logs: string[] = [];

  baseUrl = `http://127.0.0.1:${String(port)}`;

  rmSync(DATA_DIRECTORY, { recursive: true, force: true });

  server = spawn(process.execPath, ["scripts/server.mjs"], {
    cwd: APP_DIRECTORY,
    env: {
      ...process.env,
      NODE_ENV: "production",
      KANBANER_HOST: "127.0.0.1",
      KANBANER_PORT: String(port),
      KANBANER_DATA_DIR: DATA_DIRECTORY,
      KANBANER_PLUGIN_DIRS: E2E_PLUGIN_DIRS,
      KANBANER_DISABLED_PLUGINS: "",
      KANBANER_SHUTDOWN_TIMEOUT_MS: "15000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  server.stdout?.on("data", (chunk: Buffer) => logs.push(chunk.toString("utf8")));
  server.stderr?.on("data", (chunk: Buffer) => logs.push(chunk.toString("utf8")));

  await waitForServer(server, baseUrl, logs);
});

test.afterAll(async () => {
  const child = server;

  server = undefined;

  if (child !== undefined) {
    const exited = await stopServer(child);

    if (!exited) {
      // Не бросаем: teardown не должен маскировать исходное падение теста.
      // На Windows незавершённый процесс может удержать SQLite-файлы.
      console.warn("E2E server не завершился после SIGKILL; очистка каталога может быть неполной");
    }
  }

  try {
    rmSync(DATA_DIRECTORY, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  } catch (error) {
    console.warn(`Не удалось удалить E2E data directory: ${String(error)}`);
  }
});

test.describe("настройки отображения карточек проекта", () => {
  test.describe.configure({ timeout: 240_000 });

  let sequence = 0;

  function uniqueTitle(prefix: string): string {
    sequence += 1;

    return `${prefix} ${Date.now()}-${String(sequence)}`;
  }

  async function go(page: Page, pathname: string): Promise<void> {
    await page.goto(`${baseUrl}${pathname}`);
  }

  async function createProject(page: Page, title: string): Promise<string> {
    await go(page, "/view/tasks");
    await expect(page.getByTestId("task-list-view")).toBeVisible();
    await expect(page.getByTestId("task-list-projects-loading")).toHaveText("Проекты загружены");

    const beforeProjectId = new URL(page.url()).searchParams.get("project");

    await page.getByTestId("create-project-button").click();

    const form = page.getByTestId("project-form");

    await expect(form).toBeVisible();
    await form.getByLabel("Название проекта", { exact: true }).fill(title);
    await form.getByRole("button", { name: "Создать проект" }).click();
    await expect(form).toHaveCount(0);
    // URL может уже содержать project= предыдущего проекта: дожидаемся именно
    // нового id, иначе следующий шаг прочитает чужой проект.
    await expect
      .poll(() => new URL(page.url()).searchParams.get("project"))
      .not.toBe(beforeProjectId);
    await expect(page.getByTestId("create-task-button")).toBeEnabled();

    const projectId = new URL(page.url()).searchParams.get("project");

    expect(projectId).not.toBeNull();

    return projectId as string;
  }

  async function createTask(page: Page, title: string): Promise<string> {
    if (new URL(page.url()).searchParams.has("task")) {
      const desktop = page.getByTestId("task-details-desktop");

      if ((await desktop.count()) > 0 && (await desktop.isVisible())) {
        await desktop.getByRole("button", { name: "Закрыть детали" }).click();
      } else {
        await page
          .getByTestId("task-details-mobile")
          .getByRole("button", { name: "Закрыть детали" })
          .click();
      }
    }

    await page.getByTestId("create-task-button").click();

    const input = page.getByTestId("task-list-create-input");

    await expect(input).toBeVisible();
    await input.fill(title);
    await page.getByTestId("task-list-create-submit").click();
    await expect(page.getByTestId("task-list-create-panel")).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]task=/u);

    const taskId = new URL(page.url()).searchParams.get("task");

    expect(taskId).not.toBeNull();

    return taskId as string;
  }

  async function openKanban(page: Page, projectId: string, projectTitle: string): Promise<void> {
    await go(page, `/view/kanban?project=${projectId}`);
    await expect(page.getByTestId("kanban-view")).toBeVisible();
    await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle, {
      timeout: 30_000,
    });
    await expect(page.getByTestId("kanban-columns")).toBeVisible();
  }

  async function setTaskDue(page: Page, taskId: string, value: string): Promise<void> {
    await page.getByTestId(`kanban-open-${taskId}`).click();
    await expect(page.getByTestId("kanban-details")).toBeVisible();
    await page.getByTestId("kanban-modal-due").fill(value);
    await page.getByTestId("kanban-modal-due-save").click();
    await expectModalQuickSaveSettled(page, "kanban-modal-due", "kanban-modal-due-save");
    await page.getByTestId("kanban-details-close").click();
    await expect(page.getByTestId("kanban-details")).toHaveCount(0);
  }

  async function openProjectSettings(page: Page): Promise<void> {
    await page.getByTestId("project-settings-button").click();
    await expect(page.getByTestId("project-settings-dialog")).toBeVisible();
    await expect(page.getByTestId("project-settings-display")).toBeVisible();
  }

  async function closeProjectSettings(page: Page): Promise<void> {
    await page.getByTestId("project-settings-close").click();
    await expect(page.getByTestId("project-settings-dialog")).toHaveCount(0);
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

  function displaySwitch(page: Page, key: string) {
    return page.getByTestId(`project-settings-display-${key}`);
  }

  async function toggleDisplay(page: Page, key: string): Promise<void> {
    await displaySwitch(page, key).click();
  }

  async function expectDisplay(page: Page, key: string, enabled: boolean): Promise<void> {
    await expect(displaySwitch(page, key)).toHaveAttribute(
      "aria-checked",
      enabled ? "true" : "false",
    );
  }

  async function storedProjectSettings(
    page: Page,
    projectId: string,
  ): Promise<Record<string, boolean> | null> {
    return page.evaluate((id) => {
      const raw = window.localStorage.getItem(`kanbaner.ui.cardDisplay.${id}`);

      return raw === null ? null : (JSON.parse(raw) as Record<string, boolean>);
    }, projectId);
  }

  test("по умолчанию показывает иконки без видимого текста и галочку у правого нижнего края", async ({
    page,
  }) => {
    const projectTitle = uniqueTitle("Проект полей по умолчанию");
    const taskTitle = uniqueTitle("Карточка полей по умолчанию");

    const projectId = await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);
    // Средняя из трёх карточек: только у неё одновременно доступны и
    // «В начало», и «В конец» (у первой disabled start, у последней — end).
    const menuTaskId = await createTask(page, uniqueTitle("Вторая карточка полей"));

    await createTask(page, uniqueTitle("Третья карточка полей"));

    await openKanban(page, projectId, projectTitle);

    const card = page.getByTestId(`kanban-card-${taskId}`);
    const priority = page.getByTestId(`kanban-priority-${taskId}`);
    const due = page.getByTestId(`kanban-due-${taskId}`);
    const subtasks = page.getByTestId(`kanban-subtasks-${taskId}`);
    const metadata = page.getByTestId(`kanban-card-metadata-${taskId}`);

    await expect(priority).toBeVisible();
    // Задача создана без срока: иконки срока и заглушки «Срок не задан» нет.
    await expect(due).toHaveCount(0);
    await expect(card).not.toContainText("Срок не задан");
    await expect(subtasks).toBeVisible();
    await expect(metadata).toBeVisible();

    // Полные значения доступны как hint и accessible name, но не как текст.
    await expect(priority).toHaveAttribute("role", "img");
    await expect(priority).toHaveAttribute("aria-label", /^Приоритет: /u);
    await expect(priority).toHaveAttribute("title", /^Приоритет: /u);
    await expect(subtasks).toHaveAttribute("aria-label", /^Подзадачи: /u);
    await expect(metadata).toHaveText("");

    // Галочка и metadata — один общий нижний ряд, а не две строки.
    const footer = page.getByTestId(`kanban-card-footer-${taskId}`);
    const target = page.getByTestId(`kanban-bulk-check-target-${taskId}`);
    const input = page.getByTestId(`kanban-bulk-check-${taskId}`);

    await expect(footer).toBeVisible();
    await expect(input).toBeVisible();
    await expect(input).not.toBeChecked();
    // Metadata вложены в footer, а не лежат отдельным блоком над ним.
    await expect(footer.locator(`[data-testid="kanban-card-metadata-${taskId}"]`)).toHaveCount(1);
    await expect(footer.locator(`[data-testid="kanban-bulk-check-target-${taskId}"]`)).toHaveCount(
      1,
    );

    const cardBox = await card.boundingBox();
    const footerBox = await footer.boundingBox();
    const targetBox = await target.boundingBox();
    const inputBox = await input.boundingBox();
    const metadataBox = await metadata.boundingBox();
    const titleBox = await page.getByTestId(`kanban-open-${taskId}`).boundingBox();

    expect(cardBox).not.toBeNull();
    expect(footerBox).not.toBeNull();
    expect(targetBox).not.toBeNull();
    expect(inputBox).not.toBeNull();
    expect(metadataBox).not.toBeNull();
    expect(titleBox).not.toBeNull();

    if (
      cardBox === null ||
      footerBox === null ||
      targetBox === null ||
      inputBox === null ||
      metadataBox === null ||
      titleBox === null
    ) {
      return;
    }

    // 40 px target и 20 px checkbox.
    expect(targetBox.width).toBeGreaterThanOrEqual(40);
    expect(targetBox.height).toBeGreaterThanOrEqual(40);
    expect(inputBox.width).toBeCloseTo(20, 0);
    expect(inputBox.height).toBeCloseTo(20, 0);

    // Один ряд: metadata слева, target справа, vertical centers совпадают.
    expect(
      Math.abs(metadataBox.y + metadataBox.height / 2 - (targetBox.y + targetBox.height / 2)),
    ).toBeLessThanOrEqual(1);
    // Высота ряда определяется 40 px target, а не суммой двух строк.
    expect(footerBox.height).toBe(40);
    expect(metadataBox.x).toBeGreaterThanOrEqual(cardBox.x);
    expect(metadataBox.x + metadataBox.width).toBeLessThanOrEqual(targetBox.x + 1);
    expect(targetBox.x + targetBox.width).toBeGreaterThanOrEqual(cardBox.x + cardBox.width - 12);
    expect(footerBox.x + footerBox.width - (targetBox.x + targetBox.width)).toBeLessThanOrEqual(1);
    expect(metadataBox.y).toBeGreaterThanOrEqual(footerBox.y - 1);
    expect(metadataBox.y + metadataBox.height).toBeLessThanOrEqual(
      footerBox.y + footerBox.height + 1,
    );
    expect(targetBox.y).toBeGreaterThanOrEqual(footerBox.y - 1);
    expect(targetBox.y + targetBox.height).toBeLessThanOrEqual(footerBox.y + footerBox.height + 1);

    // Ряд прижат к нижней границе карточки и не наезжает на заголовок.
    expect(cardBox.y + cardBox.height - (footerBox.y + footerBox.height)).toBeLessThanOrEqual(12);
    expect(metadataBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
    expect(targetBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);

    await expectNoHorizontalOverflow(page);

    // Меню из ровно трёх пунктов в заданном порядке, destructive последним.
    // Проверяем карточку, у которой доступны оба reorder-пункта.
    const trigger = page.getByTestId(`kanban-menu-${menuTaskId}`);
    const menu = page.getByTestId(`kanban-card-menu-${menuTaskId}`);

    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveText(["В начало", "В конец", "Удалить"]);

    const menuBox = await menu.boundingBox();
    const viewport = page.viewportSize();

    expect(menuBox).not.toBeNull();
    expect(menuBox?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect(menuBox?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((menuBox?.x ?? 0) + (menuBox?.width ?? 0)).toBeLessThanOrEqual(
      (viewport?.width ?? 0) + 0.5,
    );
    expect((menuBox?.y ?? 0) + (menuBox?.height ?? 0)).toBeLessThanOrEqual(
      (viewport?.height ?? 0) + 0.5,
    );

    // Клавиатура: первый доступный пункт, стрелки, End/Home и Escape с
    // возвратом фокуса. «Удалить» — последний пункт меню.
    await expect(menu.getByRole("menuitem", { name: "В начало" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "В конец" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(menu.getByRole("menuitem", { name: "В начало" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(menu.getByRole("menuitem", { name: "Удалить" })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(menu.getByRole("menuitem", { name: "В начало" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test("держит галочку у правого нижнего края на мобильном viewport", async ({ page }) => {
    const projectTitle = uniqueTitle("Проект мобильной карточки");
    const taskTitle = uniqueTitle("Мобильная карточка");

    const projectId = await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);

    await page.setViewportSize({ width: 390, height: 844 });
    await openKanban(page, projectId, projectTitle);

    const cardBox = await page.getByTestId(`kanban-card-${taskId}`).boundingBox();
    const targetBox = await page.getByTestId(`kanban-bulk-check-target-${taskId}`).boundingBox();
    const metadataBox = await page.getByTestId(`kanban-card-metadata-${taskId}`).boundingBox();
    const footerBox = await page.getByTestId(`kanban-card-footer-${taskId}`).boundingBox();
    const inputBox = await page.getByTestId(`kanban-bulk-check-${taskId}`).boundingBox();
    const titleBox = await page.getByTestId(`kanban-open-${taskId}`).boundingBox();

    expect(cardBox).not.toBeNull();
    expect(targetBox).not.toBeNull();
    expect(metadataBox).not.toBeNull();
    expect(footerBox).not.toBeNull();
    expect(inputBox).not.toBeNull();
    expect(titleBox).not.toBeNull();

    if (
      cardBox === null ||
      targetBox === null ||
      metadataBox === null ||
      footerBox === null ||
      inputBox === null ||
      titleBox === null
    ) {
      return;
    }

    // 40 px target и 20 px checkbox.
    expect(targetBox.width).toBeGreaterThanOrEqual(40);
    expect(targetBox.height).toBeGreaterThanOrEqual(40);
    expect(inputBox.width).toBeCloseTo(20, 0);
    expect(inputBox.height).toBeCloseTo(20, 0);

    // Общий ряд: metadata слева, target справа, центры совпадают.
    expect(
      Math.abs(metadataBox.y + metadataBox.height / 2 - (targetBox.y + targetBox.height / 2)),
    ).toBeLessThanOrEqual(1);
    expect(footerBox.height).toBe(40);
    expect(metadataBox.x + metadataBox.width).toBeLessThanOrEqual(targetBox.x + 1);
    expect(footerBox.x + footerBox.width - (targetBox.x + targetBox.width)).toBeLessThanOrEqual(1);
    expect(metadataBox.y + metadataBox.height).toBeLessThanOrEqual(
      footerBox.y + footerBox.height + 1,
    );
    expect(cardBox.x + cardBox.width - (targetBox.x + targetBox.width)).toBeLessThanOrEqual(12);
    expect(cardBox.y + cardBox.height - (footerBox.y + footerBox.height)).toBeLessThanOrEqual(12);
    expect(metadataBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);

    await expectNoHorizontalOverflow(page);
  });

  test("показывает бейдж срока только при заданной дате и скрывает настройкой due", async ({
    page,
  }) => {
    const projectTitle = uniqueTitle("Проект срока карточки");
    const undatedTitle = uniqueTitle("Карточка без срока");
    const datedTitle = uniqueTitle("Карточка со сроком");
    const projectId = await createProject(page, projectTitle);
    const undatedId = await createTask(page, undatedTitle);
    const datedId = await createTask(page, datedTitle);

    await openKanban(page, projectId, projectTitle);

    // Без даты: нет иконки и нет заглушки «Срок не задан».
    await expect(page.getByTestId(`kanban-due-${undatedId}`)).toHaveCount(0);
    await expect(page.getByTestId(`kanban-card-${undatedId}`)).not.toContainText("Срок не задан");
    await expect(page.getByTestId(`kanban-card-metadata-${undatedId}`)).toBeVisible();

    // Срок ставим через публичный UI модалки карточки.
    await setTaskDue(page, datedId, "2030-01-10");

    const datedDue = page.getByTestId(`kanban-due-${datedId}`);

    await expect(datedDue).toBeVisible();
    await expect(datedDue).toHaveAttribute("aria-label", "Срок 10.01.2030");
    await expect(datedDue).toHaveText("");

    // С видимой иконкой срока metadata и checkbox остаются одним рядом.
    const footer = page.getByTestId(`kanban-card-footer-${datedId}`);
    const metadata = page.getByTestId(`kanban-card-metadata-${datedId}`);
    const target = page.getByTestId(`kanban-bulk-check-target-${datedId}`);

    await expect(footer.locator(`[data-testid="kanban-card-metadata-${datedId}"]`)).toHaveCount(1);

    const footerBox = await footer.boundingBox();
    const metadataBox = await metadata.boundingBox();
    const targetBox = await target.boundingBox();

    expect(footerBox).not.toBeNull();
    expect(metadataBox).not.toBeNull();
    expect(targetBox).not.toBeNull();

    if (footerBox === null || metadataBox === null || targetBox === null) {
      return;
    }

    expect(footerBox.height).toBe(40);
    expect(
      Math.abs(metadataBox.y + metadataBox.height / 2 - (targetBox.y + targetBox.height / 2)),
    ).toBeLessThanOrEqual(1);
    expect(metadataBox.x + metadataBox.width).toBeLessThanOrEqual(targetBox.x + 1);

    // Выключение due скрывает только иконку срока, остальные metadata живы.
    await openProjectSettings(page);
    await toggleDisplay(page, "due");
    await expectDisplay(page, "due", false);
    await closeProjectSettings(page);

    await expect(datedDue).toHaveCount(0);
    await expect(page.getByTestId(`kanban-priority-${datedId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-subtasks-${datedId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-card-footer-${datedId}`)).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("настройки независимы по проектам и переживают reload без смешивания A → B → A", async ({
    page,
  }) => {
    const firstProjectTitle = uniqueTitle("Проект настроек A");
    const firstTaskTitle = uniqueTitle("Карточка A");
    const firstProjectId = await createProject(page, firstProjectTitle);
    const firstTaskId = await createTask(page, firstTaskTitle);

    await openKanban(page, firstProjectId, firstProjectTitle);
    // Реальная дата, чтобы due=true было видно на карточке.
    await setTaskDue(page, firstTaskId, "2030-01-05");
    await openProjectSettings(page);
    await expectDisplay(page, "priority", true);
    await expectDisplay(page, "due", true);
    await expectDisplay(page, "subtasks", true);
    await expectDisplay(page, "showCheckbox", true);

    await toggleDisplay(page, "priority");
    await expectDisplay(page, "priority", false);
    await closeProjectSettings(page);
    await expect(page.getByTestId(`kanban-priority-${firstTaskId}`)).toHaveCount(0);
    await expect(page.getByTestId(`kanban-due-${firstTaskId}`)).toBeVisible();
    expect(await storedProjectSettings(page, firstProjectId)).toMatchObject({
      priority: false,
      due: true,
      subtasks: true,
      showCheckbox: true,
    });

    const secondProjectTitle = uniqueTitle("Проект настроек B");
    const secondTaskTitle = uniqueTitle("Карточка B");
    const secondProjectId = await createProject(page, secondProjectTitle);
    const secondTaskId = await createTask(page, secondTaskTitle);

    await openKanban(page, secondProjectId, secondProjectTitle);
    await setTaskDue(page, secondTaskId, "2030-02-06");
    await openProjectSettings(page);
    // Второй проект не получил настройки первого.
    await expectDisplay(page, "priority", true);
    await expectDisplay(page, "due", true);
    await toggleDisplay(page, "due");
    await expectDisplay(page, "due", false);
    await closeProjectSettings(page);
    await expect(page.getByTestId(`kanban-priority-${secondTaskId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-due-${secondTaskId}`)).toHaveCount(0);
    expect(await storedProjectSettings(page, secondProjectId)).toMatchObject({ due: false });

    // Возврат к A сохраняет только её значения.
    await openKanban(page, firstProjectId, firstProjectTitle);
    await openProjectSettings(page);
    await expectDisplay(page, "priority", false);
    await expectDisplay(page, "due", true);
    await expectDisplay(page, "subtasks", true);
    await closeProjectSettings(page);
    await expect(page.getByTestId(`kanban-priority-${firstTaskId}`)).toHaveCount(0);
    await expect(page.getByTestId(`kanban-due-${firstTaskId}`)).toBeVisible();

    await page.reload();
    await expect(page.getByTestId("kanban-view")).toBeVisible();
    await expect(page.getByTestId(`kanban-priority-${firstTaskId}`)).toHaveCount(0);
    await expect(page.getByTestId(`kanban-due-${firstTaskId}`)).toBeVisible();

    await openKanban(page, secondProjectId, secondProjectTitle);
    await expect(page.getByTestId(`kanban-priority-${secondTaskId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-due-${secondTaskId}`)).toHaveCount(0);
  });

  test("legacy-значение работает как fallback до первой проектной записи", async ({ page }) => {
    const projectTitle = uniqueTitle("Проект legacy настроек");
    const taskTitle = uniqueTitle("Карточка legacy");

    const projectId = await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);

    await page.evaluate(() => {
      window.localStorage.setItem(
        "kanbaner.ui.cardDisplay",
        JSON.stringify({ priority: false, due: true, subtasks: true }),
      );
    });

    await openKanban(page, projectId, projectTitle);

    // Legacy включает due, но иконка появляется только при реальной дате:
    // срок задаём через публичный UI модалки карточки.
    await setTaskDue(page, taskId, "2030-02-03");

    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toHaveCount(0);
    await expect(page.getByTestId(`kanban-due-${taskId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-due-${taskId}`)).toHaveAttribute(
      "aria-label",
      "Срок 03.02.2030",
    );

    await openProjectSettings(page);
    await expectDisplay(page, "priority", false);
    // Legacy не содержит showCheckbox: нормализуется как включённая.
    await expectDisplay(page, "showCheckbox", true);

    await toggleDisplay(page, "due");
    await expectDisplay(page, "due", false);
    await closeProjectSettings(page);

    expect(await storedProjectSettings(page, projectId)).toMatchObject({
      priority: false,
      due: false,
    });
    expect(
      await page.evaluate(() =>
        JSON.parse(window.localStorage.getItem("kanbaner.ui.cardDisplay") ?? "{}"),
      ),
    ).toMatchObject({ priority: false, due: true });

    await page.reload();
    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toHaveCount(0);
    await expect(page.getByTestId(`kanban-due-${taskId}`)).toHaveCount(0);
  });

  test("выключение галочки очищает выбор, скрывает bulk bar и запрещает новый выбор", async ({
    page,
  }) => {
    const projectTitle = uniqueTitle("Проект галочки выбора");
    const taskTitle = uniqueTitle("Карточка выбора");
    const projectId = await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);

    await openKanban(page, projectId, projectTitle);

    const checkbox = page.getByTestId(`kanban-bulk-check-${taskId}`);

    await expect(checkbox).toBeVisible();
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await expect(page.getByTestId("kanban-bulk-count")).toHaveText("Выбрано 1");

    await openProjectSettings(page);
    await toggleDisplay(page, "showCheckbox");
    await expectDisplay(page, "showCheckbox", false);
    await closeProjectSettings(page);

    await expect(page.getByTestId(`kanban-bulk-check-target-${taskId}`)).toHaveCount(0);
    await expect(checkbox).toHaveCount(0);
    // Metadata остаются в общем footer, исчезает только hit target.
    await expect(page.getByTestId(`kanban-card-metadata-${taskId}`)).toBeVisible();
    await expect(page.getByTestId("kanban-bulk-bar")).toHaveCount(0);

    // Повторное включение начинает выбор с нуля.
    await openProjectSettings(page);
    await toggleDisplay(page, "showCheckbox");
    await expectDisplay(page, "showCheckbox", true);
    await closeProjectSettings(page);

    await expect(checkbox).toBeVisible();
    await expect(checkbox).not.toBeChecked();
    await expect(page.getByTestId("kanban-bulk-bar")).toHaveCount(0);

    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await expect(page.getByTestId("kanban-bulk-count")).toHaveText("Выбрано 1");
  });

  test("все комбинации видимости дают один нижний ряд без пустой высоты", async ({ page }) => {
    const projectTitle = uniqueTitle("Проект комбинаций полей");
    const taskTitle = uniqueTitle("Карточка комбинаций");
    const projectId = await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);

    await openKanban(page, projectId, projectTitle);

    const card = page.getByTestId(`kanban-card-${taskId}`);
    const footer = page.getByTestId(`kanban-card-footer-${taskId}`);
    const metadata = page.getByTestId(`kanban-card-metadata-${taskId}`);
    const target = page.getByTestId(`kanban-bulk-check-target-${taskId}`);
    const input = page.getByTestId(`kanban-bulk-check-${taskId}`);
    const metadataInFooter = footer.locator(`[data-testid="kanban-card-metadata-${taskId}"]`);

    // 1) Metadata + checkbox: общий footer, metadata слева, галочка справа.
    await expect(footer).toBeVisible();
    await expect(metadata).toBeVisible();
    await expect(target).toBeVisible();
    await expect(metadataInFooter).toHaveCount(1);

    const cardWithCheckboxBox = await card.boundingBox();
    const footerWithCheckboxBox = await footer.boundingBox();
    const metadataBox = await metadata.boundingBox();
    const targetBox = await target.boundingBox();

    expect(cardWithCheckboxBox).not.toBeNull();
    expect(footerWithCheckboxBox).not.toBeNull();
    expect(metadataBox).not.toBeNull();
    expect(targetBox).not.toBeNull();

    if (
      cardWithCheckboxBox === null ||
      footerWithCheckboxBox === null ||
      metadataBox === null ||
      targetBox === null
    ) {
      return;
    }

    expect(footerWithCheckboxBox.height).toBe(40);
    expect(
      Math.abs(metadataBox.y + metadataBox.height / 2 - (targetBox.y + targetBox.height / 2)),
    ).toBeLessThanOrEqual(1);
    expect(metadataBox.x + metadataBox.width).toBeLessThanOrEqual(targetBox.x + 1);
    expect(
      footerWithCheckboxBox.x + footerWithCheckboxBox.width - (targetBox.x + targetBox.width),
    ).toBeLessThanOrEqual(1);

    // 2) Metadata visible, checkbox hidden: остаётся только metadata-ряд.
    await openProjectSettings(page);
    await toggleDisplay(page, "showCheckbox");
    await expectDisplay(page, "showCheckbox", false);
    await closeProjectSettings(page);

    await expect(input).toHaveCount(0);
    await expect(target).toHaveCount(0);
    await expect(metadata).toBeVisible();
    await expect(metadataInFooter).toHaveCount(1);
    await expect(footer).toBeVisible();

    const footerWithoutCheckboxBox = await footer.boundingBox();

    expect(footerWithoutCheckboxBox).not.toBeNull();

    if (footerWithoutCheckboxBox === null) {
      return;
    }

    // 24 px metadata без зарезервированного места под 40 px галочку.
    expect(footerWithoutCheckboxBox.height).toBe(24);
    await expectNoHorizontalOverflow(page);

    // 3) Metadata hidden, checkbox visible: галочка одна у правой границы.
    await openProjectSettings(page);
    await toggleDisplay(page, "priority");
    await toggleDisplay(page, "due");
    await toggleDisplay(page, "subtasks");
    await toggleDisplay(page, "showCheckbox");
    await expectDisplay(page, "showCheckbox", true);
    await closeProjectSettings(page);

    await expect(metadata).toHaveCount(0);
    await expect(metadataInFooter).toHaveCount(0);
    await expect(input).toBeVisible();
    await expect(footer.locator(`[data-testid="kanban-bulk-check-${taskId}"]`)).toHaveCount(1);

    const cardOnlyCheckboxBox = await card.boundingBox();
    const footerOnlyCheckboxBox = await footer.boundingBox();
    const onlyTargetBox = await target.boundingBox();

    expect(cardOnlyCheckboxBox).not.toBeNull();
    expect(footerOnlyCheckboxBox).not.toBeNull();
    expect(onlyTargetBox).not.toBeNull();

    if (cardOnlyCheckboxBox === null || footerOnlyCheckboxBox === null || onlyTargetBox === null) {
      return;
    }

    expect(footerOnlyCheckboxBox.height).toBe(40);
    expect(
      footerOnlyCheckboxBox.x +
        footerOnlyCheckboxBox.width -
        (onlyTargetBox.x + onlyTargetBox.width),
    ).toBeLessThanOrEqual(1);
    // Высота карточки та же, что с metadata: metadata не добавляют строку.
    expect(Math.abs(cardOnlyCheckboxBox.height - cardWithCheckboxBox.height)).toBeLessThanOrEqual(
      1,
    );
    await expectNoHorizontalOverflow(page);

    // 4) Всё скрыто: footer отсутствует и не оставляет пустой высоты.
    await openProjectSettings(page);
    await toggleDisplay(page, "showCheckbox");
    await expectDisplay(page, "showCheckbox", false);
    await closeProjectSettings(page);

    await expect(footer).toHaveCount(0);
    await expect(metadata).toHaveCount(0);
    await expect(input).toHaveCount(0);
    await expect(target).toHaveCount(0);

    const cardWithoutFooterBox = await card.boundingBox();

    expect(cardWithoutFooterBox).not.toBeNull();

    if (cardWithoutFooterBox === null) {
      return;
    }

    expect(cardOnlyCheckboxBox.height - cardWithoutFooterBox.height).toBeGreaterThanOrEqual(40);
    await expectNoHorizontalOverflow(page);
  });

  test("другая вкладка меняет настройки проекта, а legacy-событие не переопределяет override", async ({
    page,
    context,
  }) => {
    const projectTitle = uniqueTitle("Проект синхронизации");
    const taskTitle = uniqueTitle("Карточка синхронизации");
    const projectId = await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);

    await openKanban(page, projectId, projectTitle);
    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toBeVisible();

    const second = await context.newPage();

    await openKanban(second, projectId, projectTitle);
    await openProjectSettings(second);
    await toggleDisplay(second, "priority");
    await expectDisplay(second, "priority", false);
    await closeProjectSettings(second);

    // storage event первой вкладки применяет значение без reload.
    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toHaveCount(0);
    await expect(second.getByTestId(`kanban-priority-${taskId}`)).toHaveCount(0);

    // У проекта уже есть собственная запись: legacy-ключ не должен её менять.
    await second.evaluate(() => {
      window.localStorage.setItem(
        "kanbaner.ui.cardDisplay",
        JSON.stringify({ priority: true, due: false, subtasks: false }),
      );
    });

    await page.waitForTimeout(200);
    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toHaveCount(0);
    // Legacy игнорируется: project record оставляет subtasks включёнными.
    await expect(page.getByTestId(`kanban-subtasks-${taskId}`)).toBeVisible();

    // Возврат значения через настройки проекта снова синхронизирует вкладки.
    await openProjectSettings(second);
    await toggleDisplay(second, "priority");
    await closeProjectSettings(second);
    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toBeVisible();

    await second.close();
  });
});
