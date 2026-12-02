import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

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

test.describe("настройки полей карточки", () => {
  test.describe.configure({ timeout: 240_000 });

  let sequence = 0;

  function uniqueTitle(prefix: string): string {
    sequence += 1;

    return `${prefix} ${Date.now()}-${String(sequence)}`;
  }

  async function go(page: Page, pathname: string): Promise<void> {
    await page.goto(`${baseUrl}${pathname}`);
  }

  async function createProject(page: Page, title: string): Promise<void> {
    await go(page, "/view/tasks");
    await expect(page.getByTestId("task-list-view")).toBeVisible();
    await expect(page.getByTestId("task-list-projects-loading")).toHaveText("Проекты загружены");
    await page.getByTestId("create-project-button").click();

    const form = page.getByTestId("project-form");

    await expect(form).toBeVisible();
    await form.getByLabel("Название проекта", { exact: true }).fill(title);
    await form.getByRole("button", { name: "Создать проект" }).click();
    await expect(form).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]project=/u);
    await expect(page.getByTestId("create-task-button")).toBeEnabled();
  }

  async function createTask(page: Page, title: string): Promise<string> {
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

  async function openKanban(page: Page, projectTitle: string): Promise<void> {
    await go(page, "/view/kanban");
    await expect(page.getByTestId("kanban-view")).toBeVisible();
    await expect(page.getByTestId("kanban-board-title")).toHaveText(projectTitle, {
      timeout: 30_000,
    });
    await expect(page.getByTestId("kanban-columns")).toBeVisible();
  }

  test("по умолчанию показывает приоритет, срок и подзадачи", async ({ page }) => {
    const projectTitle = uniqueTitle("Проект полей по умолчанию");
    const taskTitle = uniqueTitle("Карточка полей по умолчанию");

    await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);

    await openKanban(page, projectTitle);

    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-due-${taskId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-subtasks-${taskId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-card-metadata-${taskId}`)).toBeVisible();
  });

  test("скрывает и возвращает поля независимо, применяет сразу и переживает reload", async ({
    page,
    context,
  }) => {
    const projectTitle = uniqueTitle("Проект настроек карточки");
    const taskTitle = uniqueTitle("Карточка настроек полей");

    await createProject(page, projectTitle);
    const taskId = await createTask(page, taskTitle);

    await openKanban(page, projectTitle);

    const boardUrl = page.url();
    const priority = page.getByTestId(`kanban-priority-${taskId}`);
    const due = page.getByTestId(`kanban-due-${taskId}`);
    const subtasks = page.getByTestId(`kanban-subtasks-${taskId}`);
    const metadata = page.getByTestId(`kanban-card-metadata-${taskId}`);

    await expect(priority).toBeVisible();
    await expect(due).toBeVisible();
    await expect(subtasks).toBeVisible();

    const settings = await context.newPage();

    await go(settings, "/settings");

    const prioritySwitch = settings.getByRole("switch", { name: "Приоритет" });
    const dueSwitch = settings.getByRole("switch", { name: "Срок" });
    const subtasksSwitch = settings.getByRole("switch", { name: "Подзадачи" });

    await expect(prioritySwitch).toBeChecked();
    await expect(dueSwitch).toBeChecked();
    await expect(subtasksSwitch).toBeChecked();

    // Другая вкладка меняет localStorage: доска обновляется без reload.
    await prioritySwitch.click();
    await expect(prioritySwitch).not.toBeChecked();
    await expect(priority).toHaveCount(0);
    await expect(due).toBeVisible();
    await expect(subtasks).toBeVisible();
    await expect(metadata).toBeVisible();

    await dueSwitch.click();
    await expect(due).toHaveCount(0);
    await expect(subtasks).toBeVisible();

    await subtasksSwitch.click();
    await expect(subtasks).toHaveCount(0);
    await expect(metadata).toHaveCount(0);

    // Приоритет можно вернуть независимо: обёртка появляется снова.
    await prioritySwitch.click();
    await expect(priority).toBeVisible();
    await expect(due).toHaveCount(0);
    await expect(subtasks).toHaveCount(0);
    await expect(metadata).toBeVisible();

    // Полоса приоритета остаётся частью карточки, скрывается только поле.
    const card = page.getByTestId(`kanban-card-${taskId}`);

    await expect(card).toHaveCSS("border-left-width", "3px");

    await page.goto(boardUrl);
    await expect(page.getByTestId(`kanban-priority-${taskId}`)).toBeVisible();
    await expect(page.getByTestId(`kanban-due-${taskId}`)).toHaveCount(0);
    await expect(page.getByTestId(`kanban-subtasks-${taskId}`)).toHaveCount(0);

    await settings.reload();
    await expect(settings.getByRole("switch", { name: "Приоритет" })).toBeChecked();
    await expect(settings.getByRole("switch", { name: "Срок" })).not.toBeChecked();
    await expect(settings.getByRole("switch", { name: "Подзадачи" })).not.toBeChecked();

    await settings.close();
  });
});
