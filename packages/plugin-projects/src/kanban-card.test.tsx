import "@testing-library/jest-dom/vitest";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Task } from "@kanbaner/plugin-tasks/contract";
import { CARD_DISPLAY_DEFAULT, setCardDisplay } from "@kanbaner/task-ui";

import { KanbanCard } from "./ui/kanban-card.tsx";

const TIMESTAMP = "2026-02-01T00:00:00.000Z";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    projectId: "project-1",
    parentTaskId: null,
    title: "Компактная карточка",
    descriptionMarkdown: "",
    priority: "high",
    dueAt: null,
    position: 0,
    tags: [],
    version: 1,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    status: "todo",
    completedAt: null,
    ...overrides,
  } as Task;
}

function cardProps(
  task: Task,
  overrides: Partial<Parameters<typeof KanbanCard>[0]> = {},
): Parameters<typeof KanbanCard>[0] {
  return {
    task,
    index: 0,
    columnSize: 1,
    subtaskCount: 1,
    selected: false,
    pending: false,
    conflict: false,
    dragging: false,
    onOpen: vi.fn(),
    onReorder: vi.fn(),
    onDelete: vi.fn(),
    onDragStart: vi.fn(),
    ...overrides,
  };
}

function renderCard(task: Task, overrides: Partial<Parameters<typeof KanbanCard>[0]> = {}) {
  return render(<KanbanCard {...cardProps(task, overrides)} />);
}

beforeEach(() => {
  window.localStorage.clear();
  setCardDisplay("project-1", CARD_DISPLAY_DEFAULT);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("KanbanCard", () => {
  it("показывает максимум два тега и счётчик остальных", () => {
    renderCard(makeTask({ tags: ["release", "backend", "ui", "docs"] }));

    const card = screen.getByTestId("kanban-card-task-1");

    expect(card).toHaveTextContent("release");
    expect(card).toHaveTextContent("backend");
    expect(card).not.toHaveTextContent("ui");
    expect(card).not.toHaveTextContent("docs");
    expect(within(card).getByLabelText("Ещё тегов: 2")).toHaveTextContent("+2");
  });

  it("держит меню справа сверху, а заголовок обтекает его", () => {
    renderCard(makeTask());

    const menu = screen.getByTestId("kanban-menu-task-1");
    const title = screen.getByTestId("kanban-open-task-1");
    const controls = screen.getByTestId("kanban-card-controls-task-1");
    const header = screen.getByTestId("kanban-card-header-task-1");

    expect(screen.queryByTestId("kanban-drag-task-1")).toBeNull();
    expect(header).toContainElement(controls);
    expect(header).toContainElement(title);
    expect(controls).toContainElement(menu);
    expect(controls.children).toHaveLength(1);
    expect(header.style.display).toBe("flow-root");
    expect(controls).toHaveClass("float-right");
    expect(controls).toHaveClass("relative");
    expect(controls).toHaveClass("z-10");
    expect(title.tagName).toBe("SPAN");
    expect(title).toHaveClass("block");
    expect(title).toHaveClass("min-h-10");
    expect(title).toHaveAttribute("role", "button");
    expect(title).toHaveAttribute("data-card-drag-allow", "true");
  });

  it("открывает карточку с клавиатуры по Enter и Space без прокрутки", () => {
    const onOpen = vi.fn();

    renderCard(makeTask(), { onOpen });

    const title = screen.getByTestId("kanban-open-task-1");

    title.focus();
    fireEvent.keyDown(title, { key: "Enter" });
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Возврат false означает, что Space не прокручивает доску.
    expect(fireEvent.keyDown(title, { key: " " })).toBe(false);
    expect(onOpen).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(title, { key: "Enter", repeat: true });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("размещает чекбокс в общем нижнем ряду справа и не открывает карточку", () => {
    const onOpen = vi.fn();
    const onDragStart = vi.fn();
    const onBulkToggle = vi.fn();

    renderCard(makeTask(), {
      bulkSelected: true,
      onOpen,
      onDragStart,
      onBulkToggle,
    });

    const checkbox = screen.getByRole("checkbox", {
      name: "Выбрать задачу Компактная карточка",
    });
    const hitTarget = screen.getByTestId("kanban-bulk-check-target-task-1");
    const footer = screen.getByTestId("kanban-card-footer-task-1");
    const card = screen.getByTestId("kanban-card-task-1");
    const metadata = screen.getByTestId("kanban-card-metadata-task-1");

    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveClass("size-5");
    expect(hitTarget).toHaveClass("size-10");
    // Чекбокс вынесен из header-controls в общий нижний ряд с metadata.
    expect(screen.queryByTestId("kanban-card-controls-task-1")).not.toContainElement(hitTarget);
    expect(footer).toContainElement(metadata);
    expect(footer).toContainElement(hitTarget);
    // Metadata слева, галочка справа: у них один footer-родитель.
    expect(metadata.parentElement).toBe(footer);
    expect(hitTarget.parentElement).toBe(footer);
    expect(footer.children).toHaveLength(2);
    expect(footer).toHaveClass("mt-auto");
    expect(footer).toHaveClass("flex");
    expect(footer).toHaveClass("items-center");
    expect(footer).not.toHaveClass("justify-end");
    expect(hitTarget).toHaveClass("ml-auto");
    expect(
      metadata.compareDocumentPosition(hitTarget) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.pointerDown(checkbox, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 80, clientY: 80 });

    expect(onDragStart).not.toHaveBeenCalled();

    fireEvent.click(checkbox);

    expect(onBulkToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "task-1" }), false);
    expect(onOpen).not.toHaveBeenCalled();
    expect(card).toBeInTheDocument();
  });

  it("скрывает чекбокс, но оставляет metadata в footer при showCheckbox=false", () => {
    act(() => {
      setCardDisplay("project-1", { ...CARD_DISPLAY_DEFAULT, showCheckbox: false });
    });

    renderCard(makeTask());

    expect(screen.queryByTestId("kanban-bulk-check-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-bulk-check-target-task-1")).toBeNull();

    const footer = screen.getByTestId("kanban-card-footer-task-1");
    const metadata = screen.getByTestId("kanban-card-metadata-task-1");

    // Footer не исчезает: он держит видимые metadata без отдельной строки.
    expect(footer).toContainElement(metadata);
    expect(metadata.parentElement).toBe(footer);
    expect(footer.children).toHaveLength(1);
    expect(footer).not.toHaveClass("justify-end");
  });

  it("показывает приоритет, срок и подзадачи только иконками с полным текстом", () => {
    const today = new Date().toISOString().slice(0, 10);

    renderCard(makeTask({ dueAt: `${today}T00:00:00.000Z` }), { subtaskCount: 3 });

    const card = screen.getByTestId("kanban-card-task-1");
    const priority = screen.getByTestId("kanban-priority-task-1");
    const due = screen.getByTestId("kanban-due-task-1");
    const subtasks = screen.getByTestId("kanban-subtasks-task-1");

    // Видимого текста у metadata нет — только иконки.
    expect(priority).toHaveTextContent("");
    expect(due).toHaveTextContent("");
    expect(subtasks).toHaveTextContent("");
    expect(card).not.toHaveTextContent("Высокий");
    expect(card).not.toHaveTextContent("Подзадачи");

    expect(priority).toHaveAttribute("role", "img");
    expect(priority).toHaveAttribute("aria-label", "Приоритет: Высокий");
    expect(priority).toHaveAttribute("title", "Приоритет: Высокий");

    expect(due).toHaveAttribute("role", "img");
    expect(due).toHaveAttribute("aria-label", "Срок сегодня");
    expect(due).toHaveAttribute("title", expect.stringContaining("сегодня"));

    expect(subtasks).toHaveAttribute("role", "img");
    expect(subtasks).toHaveAttribute("aria-label", "Подзадачи: 3");
    expect(subtasks).toHaveAttribute("title", "Подзадачи: 3");

    for (const badge of [priority, due, subtasks]) {
      expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("не показывает бейдж проекта на карточке доски", () => {
    renderCard(makeTask());

    expect(screen.queryByTestId("kanban-project-badge-task-1")).toBeNull();
    expect(screen.getByTestId("kanban-card-task-1")).not.toHaveTextContent("Проект один");
  });

  it("показывает pending и conflict без постоянной лишней строки", () => {
    const { rerender } = renderCard(makeTask());

    expect(screen.queryByTestId("kanban-pending-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-conflict-task-1")).toBeNull();

    rerender(<KanbanCard {...cardProps(makeTask(), { pending: true, conflict: true })} />);

    expect(screen.getByTestId("kanban-pending-task-1")).toHaveTextContent("Сохранение…");
    expect(screen.getByTestId("kanban-conflict-task-1")).toHaveTextContent("Конфликт версий");
    expect(screen.getByTestId("kanban-card-task-1")).toHaveAttribute("aria-busy", "true");
  });

  it("сохраняет открытие и действия меню доступными с клавиатуры", () => {
    renderCard(makeTask());

    expect(
      screen.getByRole("button", { name: "Открыть карточку задачи Компактная карточка" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Перетащить задачу Компактная карточка" }),
    ).toBeNull();

    const trigger = screen.getByTestId("kanban-menu-task-1");

    expect(trigger).toHaveAccessibleName("Действия карточки Компактная карточка");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);

    const menu = screen.getByTestId("kanban-card-menu-task-1");
    const start = within(menu).getByRole("menuitem", { name: "В начало" });

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(start).toBeDisabled();
  });

  it("содержит ровно три пункта меню и вызывает reorder для начала и конца", () => {
    const onReorder = vi.fn();

    renderCard(makeTask(), { index: 1, columnSize: 3, onReorder });

    fireEvent.click(screen.getByTestId("kanban-menu-task-1"));

    const menu = screen.getByTestId("kanban-card-menu-task-1");
    const items = within(menu).getAllByRole("menuitem");

    expect(items.map((item) => item.textContent)).toEqual(["В начало", "В конец", "Удалить"]);

    fireEvent.click(within(menu).getByRole("menuitem", { name: "В начало" }));
    expect(onReorder).toHaveBeenCalledWith(expect.objectContaining({ id: "task-1" }), "start");

    fireEvent.click(screen.getByTestId("kanban-menu-task-1"));
    fireEvent.click(
      within(screen.getByTestId("kanban-card-menu-task-1")).getByRole("menuitem", {
        name: "В конец",
      }),
    );
    expect(onReorder).toHaveBeenCalledWith(expect.objectContaining({ id: "task-1" }), "end");
  });

  it("помещает destructive «Удалить» последним пунктом меню и вызывает onDelete", () => {
    const onDelete = vi.fn();

    renderCard(makeTask(), { onDelete });

    const trigger = screen.getByTestId("kanban-menu-task-1");

    fireEvent.click(trigger);

    const menu = screen.getByTestId("kanban-card-menu-task-1");
    const items = within(menu).getAllByRole("menuitem");
    const deleteItem = within(menu).getByRole("menuitem", { name: "Удалить" });

    expect(items.at(-1)).toBe(deleteItem);
    expect(deleteItem).toHaveClass("text-destructive");
    expect(within(deleteItem).getByText("Удалить")).toBeInTheDocument();
    expect(deleteItem.querySelector("svg")).not.toBeNull();

    fireEvent.click(deleteItem);

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "task-1" }));
    expect(screen.queryByTestId("kanban-card-menu-task-1")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("рендерит меню порталом, не меняя состав карточки", () => {
    renderCard(makeTask());

    const card = screen.getByTestId("kanban-card-task-1");
    const childrenBefore = card.childElementCount;

    fireEvent.click(screen.getByTestId("kanban-menu-task-1"));

    const menu = screen.getByTestId("kanban-card-menu-task-1");

    expect(menu.parentElement).toBe(document.body);
    expect(card).not.toContainElement(menu);
    expect(card.childElementCount).toBe(childrenBefore);
    expect(menu).toHaveStyle({ position: "fixed" });
  });

  it("фокусирует первое действие и поддерживает стрелки/Home/End и Tab", async () => {
    renderCard(makeTask(), { index: 1, columnSize: 3 });

    const trigger = screen.getByTestId("kanban-menu-task-1");

    trigger.focus();
    fireEvent.click(trigger);

    const menu = screen.getByTestId("kanban-card-menu-task-1");

    expect(menu).toHaveAttribute("role", "menu");
    await waitFor(() => {
      expect(within(menu).getByRole("menuitem", { name: "В начало" })).toHaveFocus();
    });

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(within(menu).getByRole("menuitem", { name: "В конец" })).toHaveFocus();

    fireEvent.keyDown(menu, { key: "End" });
    expect(within(menu).getByRole("menuitem", { name: "Удалить" })).toHaveFocus();

    fireEvent.keyDown(menu, { key: "Home" });
    expect(within(menu).getByRole("menuitem", { name: "В начало" })).toHaveFocus();

    fireEvent.keyDown(menu, { key: "Tab" });
    expect(screen.queryByTestId("kanban-card-menu-task-1")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("закрывает меню по Escape с возвратом фокуса и по клику снаружи", () => {
    renderCard(makeTask());

    const trigger = screen.getByTestId("kanban-menu-task-1");

    fireEvent.click(trigger);
    expect(screen.getByTestId("kanban-card-menu-task-1")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByTestId("kanban-card-menu-task-1")).toBeNull();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    expect(screen.getByTestId("kanban-card-menu-task-1")).toBeInTheDocument();

    fireEvent.pointerDown(document.body);

    expect(screen.queryByTestId("kanban-card-menu-task-1")).toBeNull();
  });

  it("держит открытым только одно меню на доске", () => {
    const first = makeTask();
    const second = makeTask({ id: "task-2", title: "Вторая карточка" });

    render(
      <>
        <KanbanCard {...cardProps(first, { columnSize: 2, subtaskCount: 0 })} />
        <KanbanCard {...cardProps(second, { index: 1, columnSize: 2, subtaskCount: 0 })} />
      </>,
    );

    fireEvent.click(screen.getByTestId("kanban-menu-task-1"));
    expect(screen.getByTestId("kanban-card-menu-task-1")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("kanban-menu-task-2"));

    expect(screen.queryByTestId("kanban-card-menu-task-1")).toBeNull();
    expect(screen.getByTestId("kanban-card-menu-task-2")).toBeInTheDocument();
  });

  it("не начинает drag при pointer down на меню", () => {
    const onDragStart = vi.fn();

    renderCard(makeTask(), { onDragStart });

    fireEvent.pointerDown(screen.getByTestId("kanban-menu-task-1"), {
      clientX: 10,
      clientY: 10,
    });

    expect(onDragStart).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("kanban-menu-task-1"));

    fireEvent.pointerDown(
      within(screen.getByTestId("kanban-card-menu-task-1")).getByRole("menuitem", {
        name: "В конец",
      }),
      { clientX: 10, clientY: 10 },
    );

    expect(onDragStart).not.toHaveBeenCalled();
  });

  it("начинает drag из заголовка, тегов и отступов карточки", () => {
    const onDragStart = vi.fn();

    renderCard(makeTask({ tags: ["release"] }), { onDragStart });

    fireEvent.pointerDown(screen.getByTestId("kanban-open-task-1"), {
      pointerType: "mouse",
      button: 0,
      isPrimary: true,
      clientX: 10,
      clientY: 10,
    });
    expect(onDragStart).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(screen.getByText("release"), {
      pointerType: "mouse",
      button: 0,
      isPrimary: true,
      clientX: 10,
      clientY: 10,
    });
    expect(onDragStart).toHaveBeenCalledTimes(2);

    fireEvent.pointerDown(screen.getByTestId("kanban-card-task-1"), {
      pointerType: "mouse",
      button: 0,
      isPrimary: true,
      clientX: 4,
      clientY: 4,
    });
    expect(onDragStart).toHaveBeenCalledTimes(3);
  });

  it("игнорирует drag только при выделении внутри карточки и вторичной кнопке", () => {
    const onDragStart = vi.fn();

    renderCard(makeTask(), { onDragStart });

    const openButton = screen.getByTestId("kanban-open-task-1");
    const selection = vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      anchorNode: openButton,
      focusNode: openButton,
    } as unknown as Selection);

    fireEvent.pointerDown(screen.getByTestId("kanban-card-task-1"), {
      pointerType: "mouse",
      button: 0,
      isPrimary: true,
      clientX: 4,
      clientY: 4,
    });

    expect(onDragStart).not.toHaveBeenCalled();

    // Выделение вне карточки не блокирует её drag.
    const outside = document.createElement("p");

    document.body.append(outside);
    selection.mockReturnValue({
      isCollapsed: false,
      anchorNode: outside,
      focusNode: outside,
    } as unknown as Selection);

    fireEvent.pointerDown(screen.getByTestId("kanban-card-task-1"), {
      pointerType: "mouse",
      button: 0,
      isPrimary: true,
      clientX: 4,
      clientY: 4,
    });

    expect(onDragStart).toHaveBeenCalledTimes(1);
    outside.remove();
    selection.mockReturnValue(null);

    fireEvent.pointerDown(screen.getByTestId("kanban-card-task-1"), {
      pointerType: "mouse",
      button: 2,
      isPrimary: true,
      clientX: 4,
      clientY: 4,
    });

    expect(onDragStart).toHaveBeenCalledTimes(1);
  });

  it("показывает Markdown-описание после задержки hover и скрывает по уходу", () => {
    vi.useFakeTimers();
    renderCard(makeTask({ descriptionMarkdown: "## Первая строка\n\n**Второй абзац**" }));

    const card = screen.getByTestId("kanban-card-task-1");
    const childrenBefore = card.childElementCount;

    fireEvent.pointerEnter(card, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });

    const tooltip = screen.getByTestId("kanban-card-description-task-1");

    expect(within(tooltip).getByRole("heading", { name: "Первая строка" })).toBeInTheDocument();
    expect(within(tooltip).getByText("Второй абзац")).toHaveProperty("tagName", "STRONG");
    expect(tooltip).not.toHaveTextContent("## Первая строка");
    expect(tooltip.parentElement).toBe(document.body);
    expect(card).not.toContainElement(tooltip);
    expect(card.childElementCount).toBe(childrenBefore);
    expect(tooltip).toHaveClass("overflow-y-auto");

    fireEvent.pointerLeave(card, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();
  });

  it("позволяет перейти на tooltip и прокрутить полное описание", () => {
    vi.useFakeTimers();
    const description = "Длинное описание\n".repeat(80);

    renderCard(makeTask({ descriptionMarkdown: description }));

    const card = screen.getByTestId("kanban-card-task-1");

    fireEvent.pointerEnter(card, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(400);
    });

    const tooltip = screen.getByTestId("kanban-card-description-task-1");

    expect(tooltip.textContent).toBe(description.trimEnd());

    fireEvent.pointerLeave(card, { pointerType: "mouse" });
    fireEvent.pointerEnter(tooltip, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("kanban-card-description-task-1")).toBeInTheDocument();

    fireEvent.scroll(tooltip);
    expect(screen.getByTestId("kanban-card-description-task-1")).toBeInTheDocument();

    fireEvent.pointerLeave(tooltip, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(screen.getByTestId("kanban-card-description-task-1")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();
  });

  it("показывает описание по focus-visible и закрывает по Escape без перехвата", () => {
    renderCard(makeTask({ descriptionMarkdown: "Описание с клавиатуры" }));

    const title = screen.getByTestId("kanban-open-task-1");

    title.focus();
    fireEvent.focus(title);

    const tooltip = screen.getByTestId("kanban-card-description-task-1");

    expect(tooltip).toHaveTextContent("Описание с клавиатуры");
    expect(title).toHaveAttribute("aria-describedby", tooltip.id);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();
    expect(title).not.toHaveAttribute("aria-describedby");
  });

  it("не показывает пустой tooltip или по touch", () => {
    vi.useFakeTimers();
    renderCard(makeTask({ descriptionMarkdown: " \n " }));

    const card = screen.getByTestId("kanban-card-task-1");

    fireEvent.pointerEnter(card, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();

    fireEvent.pointerEnter(card, { pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();
  });

  it("скрывает описание при pointerdown, drag и scroll", () => {
    vi.useFakeTimers();
    renderCard(makeTask({ descriptionMarkdown: "Скрыть при взаимодействии" }));

    const card = screen.getByTestId("kanban-card-task-1");

    fireEvent.pointerEnter(card, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByTestId("kanban-card-description-task-1")).toBeInTheDocument();

    fireEvent.pointerDown(card, {
      pointerType: "mouse",
      button: 0,
      isPrimary: true,
    });
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();

    fireEvent.pointerEnter(card, { pointerType: "mouse" });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.scroll(window);
    expect(screen.queryByTestId("kanban-card-description-task-1")).toBeNull();
  });

  it("скрывает поля карточки по настройкам проекта и не оставляет пустую обёртку", () => {
    renderCard(makeTask({ dueAt: "2020-01-01T00:00:00.000Z" }));

    expect(screen.getByTestId("kanban-card-metadata-task-1")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-priority-task-1")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-due-task-1")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-subtasks-task-1")).toBeInTheDocument();

    act(() => {
      setCardDisplay("project-1", { ...CARD_DISPLAY_DEFAULT, priority: false });
    });

    expect(screen.queryByTestId("kanban-priority-task-1")).toBeNull();
    expect(screen.getByTestId("kanban-due-task-1")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-subtasks-task-1")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-card-metadata-task-1")).toBeInTheDocument();

    act(() => {
      setCardDisplay("project-1", {
        priority: false,
        due: false,
        subtasks: false,
        showCheckbox: true,
      });
    });

    expect(screen.queryByTestId("kanban-card-metadata-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-priority-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-due-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-subtasks-task-1")).toBeNull();

    // Одиночная галочка остаётся в footer у правого края (ml-auto), а не
    // уезжает влево из-за justify-between.
    const onlyCheckboxFooter = screen.getByTestId("kanban-card-footer-task-1");
    const onlyTarget = screen.getByTestId("kanban-bulk-check-target-task-1");

    expect(onlyCheckboxFooter).toContainElement(onlyTarget);
    expect(onlyCheckboxFooter.children).toHaveLength(1);
    expect(onlyTarget).toHaveClass("ml-auto");
    expect(onlyCheckboxFooter).not.toHaveClass("justify-end");

    // Цветная полоса приоритета остаётся частью карточки, скрывается только поле.
    const card = screen.getByTestId("kanban-card-task-1");

    expect(card.style.borderLeftWidth).toBe("3px");
    expect(card.style.borderLeftColor).not.toBe("");

    act(() => {
      setCardDisplay("project-1", {
        priority: false,
        due: false,
        subtasks: false,
        showCheckbox: false,
      });
    });

    // Всё скрыто: нет ни footer, ни metadata, ни пустой высоты под них.
    expect(screen.queryByTestId("kanban-card-footer-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-card-metadata-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-bulk-check-task-1")).toBeNull();
    expect(screen.queryByTestId("kanban-bulk-check-target-task-1")).toBeNull();

    act(() => {
      setCardDisplay("project-1", { ...CARD_DISPLAY_DEFAULT, priority: true, due: false });
    });

    expect(screen.getByTestId("kanban-priority-task-1")).toBeInTheDocument();
    expect(screen.queryByTestId("kanban-due-task-1")).toBeNull();
    expect(screen.getByTestId("kanban-subtasks-task-1")).toBeInTheDocument();
  });

  it("не рендерит срок без даты и не создаёт пустых metadata/footer", () => {
    const undatedCases: Array<string | null> = [null, "", "   "];

    for (const dueAt of undatedCases) {
      // Нет даты: бейджа и текста «Срок не задан» нет, но остальные metadata
      // остаются и по-прежнему живут в общем footer.
      act(() => {
        setCardDisplay("project-1", { ...CARD_DISPLAY_DEFAULT });
      });

      renderCard(makeTask({ dueAt }));

      expect(screen.queryByTestId("kanban-due-task-1")).toBeNull();
      expect(screen.getByTestId("kanban-card-task-1")).not.toHaveTextContent("Срок не задан");
      expect(screen.getByTestId("kanban-priority-task-1")).toBeInTheDocument();
      expect(screen.getByTestId("kanban-subtasks-task-1")).toBeInTheDocument();
      expect(screen.getByTestId("kanban-card-footer-task-1")).toContainElement(
        screen.getByTestId("kanban-card-metadata-task-1"),
      );

      cleanup();

      // Срок включён настройкой, но даты нет: нет ни metadata, ни footer,
      // ни пустой высоты под ними.
      act(() => {
        setCardDisplay("project-1", {
          priority: false,
          due: true,
          subtasks: false,
          showCheckbox: false,
        });
      });

      renderCard(makeTask({ dueAt }));

      expect(screen.queryByTestId("kanban-due-task-1")).toBeNull();
      expect(screen.queryByTestId("kanban-card-metadata-task-1")).toBeNull();
      expect(screen.queryByTestId("kanban-card-footer-task-1")).toBeNull();

      cleanup();
    }
  });

  it("показывает бейдж срока при заданной дате и скрывает его только настройкой due", () => {
    const today = new Date().toISOString().slice(0, 10);

    renderCard(makeTask({ dueAt: `${today}T00:00:00.000Z` }));

    const due = screen.getByTestId("kanban-due-task-1");

    expect(due).toHaveAttribute("aria-label", "Срок сегодня");
    expect(due).toHaveAttribute("title", expect.stringContaining("сегодня"));

    act(() => {
      setCardDisplay("project-1", { ...CARD_DISPLAY_DEFAULT, due: false });
    });

    expect(screen.queryByTestId("kanban-due-task-1")).toBeNull();
    // Другие metadata не задеты.
    expect(screen.getByTestId("kanban-priority-task-1")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-subtasks-task-1")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-card-footer-task-1")).toBeInTheDocument();
  });

  it("не применяет настройки чужого проекта", () => {
    act(() => {
      setCardDisplay("project-2", { ...CARD_DISPLAY_DEFAULT, priority: false });
    });

    renderCard(makeTask());

    expect(screen.getByTestId("kanban-priority-task-1")).toBeInTheDocument();
  });

  it("показывает приоритет левой полосой и флажком, не заливая карточку", () => {
    const accents = {
      high: { badge: "bg-destructive/15", icon: "text-destructive", stripe: "var(--destructive)" },
      medium: { badge: "bg-amber-500/20", icon: "text-amber-600", stripe: "#f59e0b" },
      low: { badge: "bg-emerald-500/15", icon: "text-emerald-600", stripe: "#22c55e" },
    } as const;

    for (const [priority, expected] of Object.entries(accents) as Array<
      [keyof typeof accents, (typeof accents)[keyof typeof accents]]
    >) {
      renderCard(makeTask({ id: `task-${priority}`, priority }));

      const card = screen.getByTestId(`kanban-card-task-${priority}`);
      const badge = screen.getByTestId(`kanban-priority-task-${priority}`);

      expect(card).toHaveAttribute("data-priority", priority);
      expect(card).toHaveClass("bg-card");
      expect(card.style.borderLeftWidth).toBe("3px");
      expect(card.style.borderLeftColor).toContain(expected.stripe);
      expect(badge).toHaveAttribute("data-priority", priority);
      expect(badge).toHaveClass(expected.badge);
      expect(badge.querySelector("svg")).toHaveClass(expected.icon);

      cleanup();
    }
  });

  it("сохраняет акцент приоритета при выборе и снятии выбора карточки", () => {
    const task = makeTask({ id: "task-selected-priority", priority: "high" });
    const { rerender } = renderCard(task);

    const initial = screen.getByTestId("kanban-card-task-selected-priority");
    const initialLeft = initial.style.borderLeftColor;

    expect(initialLeft).toContain("var(--destructive)");

    rerender(<KanbanCard {...cardProps(task, { selected: true })} />);

    const selected = screen.getByTestId("kanban-card-task-selected-priority");
    const selectedBadge = screen.getByTestId("kanban-priority-task-selected-priority");

    expect(selected.style.borderLeftColor).toBe(initialLeft);
    expect(selectedBadge).toHaveAttribute("data-priority", "high");
    expect(selected.style.borderTopColor).toContain("var(--ring)");
    expect(selected.style.borderRightColor).toContain("var(--ring)");
    expect(selected.style.borderBottomColor).toContain("var(--ring)");

    rerender(<KanbanCard {...cardProps(task, { selected: false })} />);

    const unselected = screen.getByTestId("kanban-card-task-selected-priority");

    expect(unselected.style.borderLeftColor).toBe(initialLeft);
    expect(unselected.style.borderTopColor).toContain("var(--border)");
    expect(unselected.style.borderRightColor).toContain("var(--border)");
    expect(unselected.style.borderBottomColor).toContain("var(--border)");
  });

  it("подавляет click после drag и не мешает обычному открытию", () => {
    const onOpen = vi.fn();
    let suppress = true;

    const { rerender } = renderCard(makeTask(), {
      onOpen,
      shouldSuppressClick: () => suppress,
    });

    fireEvent.click(screen.getByTestId("kanban-open-task-1"));
    expect(onOpen).not.toHaveBeenCalled();

    suppress = false;

    rerender(
      <KanbanCard {...cardProps(makeTask(), { onOpen, shouldSuppressClick: () => suppress })} />,
    );

    fireEvent.click(screen.getByTestId("kanban-open-task-1"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
