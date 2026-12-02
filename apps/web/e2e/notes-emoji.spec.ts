import { expect, test, type Page } from "@playwright/test";

const DESKTOP = { width: 1440, height: 900 };
let sequence = 0;

function title(prefix: string): string {
  sequence += 1;
  return `${prefix} ${Date.now()}-${sequence}`;
}

/**
 * Создаёт пустую заметку и возвращает её заголовок. Сохранение не ожидается:
 * emoji-сценарий сам проверит финальное состояние «Сохранено».
 */
async function createEmptyNote(page: Page, name: string): Promise<void> {
  const empty = page.getByTestId("note-create-empty");
  if (await empty.isVisible()) await empty.click();
  else if (await page.getByRole("button", { name: "Создать заметку", exact: true }).isVisible()) {
    await page.getByRole("button", { name: "Создать заметку", exact: true }).click();
  } else await page.getByTestId("note-create-root").click();

  await expect(page.getByTestId("note-title")).toBeVisible();
  await page.getByTestId("note-title").fill(name);
  await expect(page.getByTestId("note-title")).toHaveValue(name);
}

function noteEditor(page: Page) {
  return page.getByRole("textbox", { name: "Содержимое заметки" });
}

/** Дожидается загруженной emoji-mart сетки и возвращает её options. */
function emojiOptions(page: Page) {
  return page.locator("#bn-grid-suggestion-menu [role=option]");
}

async function pickFirstEmoji(page: Page): Promise<string> {
  const options = emojiOptions(page);
  await expect(options.first()).toBeVisible({ timeout: 30_000 });
  const emoji = (await options.first().textContent())?.trim() ?? "";
  expect(emoji.length).toBeGreaterThan(0);
  await options.first().click();
  return emoji;
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/view/notes");
  await expect(page.getByTestId("notes-view")).toBeVisible();
});

test("двоеточие сразу открывает эмодзи-сетку, вставляет эмодзи и сохраняет заметку", async ({
  page,
}) => {
  await createEmptyNote(page, title("Эмодзи по двоеточию"));

  const editor = noteEditor(page);
  await editor.click();
  await page.keyboard.press(":");

  // Запрос пустой: default BlockNote picker с minQueryLength=2 здесь не
  // открывался. Ждём асинхронный чанк emoji-mart и ровно одно меню.
  await expect(emojiOptions(page).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#bn-grid-suggestion-menu")).toHaveCount(1);

  const emoji = await pickFirstEmoji(page);
  await expect(editor).toContainText(emoji);
  await expect(page.getByTestId("note-save-state")).toContainText("Сохранено", {
    timeout: 15_000,
  });

  // Эмодзи должен попасть в канонический Markdown и пережить reload.
  await page.reload();
  await expect(noteEditor(page)).toContainText(emoji);
  await expect(page.getByTestId("note-save-state")).toContainText("Сохранено", {
    timeout: 15_000,
  });
});

test("slash-пункт «Эмодзи» открывает ту же сетку и сохраняет выбор", async ({ page }) => {
  await createEmptyNote(page, title("Эмодзи из slash-меню"));

  const editor = noteEditor(page);
  await editor.click();
  await page.keyboard.press("/");

  const emojiItem = page
    .locator("#bn-suggestion-menu [role=option]")
    .filter({ hasText: /Эмодзи/u });
  await expect(emojiItem).toHaveCount(1);
  await expect(emojiItem).toBeVisible();
  await emojiItem.click();

  await expect(emojiOptions(page).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#bn-grid-suggestion-menu")).toHaveCount(1);

  const emoji = await pickFirstEmoji(page);
  await expect(editor).toContainText(emoji);
  await expect(page.getByTestId("note-save-state")).toContainText("Сохранено", {
    timeout: 15_000,
  });
});
