---
id: KAN-072
title: Эмодзи-пикер заметок по двоеточию
status: done
stage: 8
priority: medium
owner: worker-notes
blocked_by: []
branch: fix/kan-072-notes-emoji-picker
worktree: .worktrees/kan-072-notes-emoji-picker
created: 2026-12-02
updated: 2026-12-02
specs:
  - specs/product-mvp.md
  - specs/technology-stack.md
  - specs/architecture.md
---

# KAN-072 — Эмодзи-пикер заметок по двоеточию

## Цель

Сделать доступным и предсказуемым список эмодзи в BlockNote-редакторе заметок при вводе `:`.

## Результат

Ввод `:` сразу открывает существующую сетку эмодзи; дальнейший английский запрос фильтрует её. Slash-пункт «Эмодзи» и read-only режим не регрессируют.

## Объём работ

- [ ] Явно зарегистрировать `GridSuggestionMenuController` для `:` без библиотечного `minQueryLength=2` и отключить default emojiPicker, чтобы не было двух меню.
- [ ] Не добавлять зависимости и не менять canonical Markdown.
- [ ] Добавить unit regression и отдельный E2E файл без изменения чужого dirty `notes.spec.ts`.
- [ ] Создать `tasks/reports/KAN-072.md`.

## Владение файлами

Разрешено:

- `packages/plugin-notes/src/ui/editor/markdown-note-editor.tsx`;
- `packages/plugin-notes/src/ui/editor/markdown-note-editor.test.tsx` или новый focused test рядом;
- новый `apps/web/e2e/notes-emoji.spec.ts`;
- `tasks/reports/KAN-072.md`.

Запрещено:

- существующий `apps/web/e2e/notes.spec.ts` и другие чужие dirty файлы;
- package/config/lock и новые зависимости;
- OpenCode, task card, settings и shell;
- `README.md`, `specs/**`, `AGENTS.md`.

## Контракты и зависимости

- BlockNote 0.54: default emoji picker использует `:`, `minQueryLength=2`; явный controller без этого порога открывает сетку сразу.
- Поиск emoji-mart остаётся английским; русская локализация поиска не входит в задачу.
- Используются существующие `@blocknote/react` и shadcn components.

## Критерии приёмки

- [ ] `:` открывает видимые options без дополнительных символов.
- [ ] Выбор эмодзи вставляет её и заметка сохраняется.
- [ ] Нет двух picker-меню; locked/read-only редактор его не открывает.
- [ ] Slash-пункт «Эмодзи» продолжает работать.

## Проверки

- [ ] Focused editor tests.
- [ ] `pnpm --filter @kanbaner/plugin-notes typecheck`.
- [ ] Новый E2E и релевантные существующие notes tests.
- [ ] Lint/format изменённых файлов.

## Риски

- Динамическая загрузка emoji-mart требует асинхронных ожиданий в тестах.
- Основной `notes.spec.ts` содержит чужие незакоммиченные изменения и не должен затрагиваться.

## Журнал

- 2026-12-02 — Read-only исследование подтвердило включённый default picker и порог двух символов; Context7 `/typecellos/blocknote/v0.54.0` подтверждает API. Назначен notes worker.
- 2026-12-02 — Коммит `b8083ff`: явный controller без minQueryLength, default отключён. Unit 35/35, новый E2E 2/2, typecheck/lint/format/build зелёные. Задача переведена в review.
- 2026-12-02 — Независимое ревью не нашло blocker/high/medium/low. Первая попытка merge queue не изменила `dev`: полный test под параллельной нагрузкой нескольких Vitest/worktree дал 4 timeout в незатронутых tasks/kanban suites; повторный focused прогон под той же нагрузкой также нестабилен. Интеграцию повторить отдельно после завершения остальных проверок, без правки чужих тестов.
- 2026-12-02 — Повторная изолированная merge queue с Vitest `--maxWorkers=4` прошла: полные format/lint/typecheck/test/build зелёные на ветке и `dev`. Merge commit `538e196a5ed7d297c87702f3edb2c56b16ec8208`; worktree и feature branch удалены инструментом. Push пока не выполнялся.

## Итог

- Коммит реализации: `b8083ff`; merge в `dev`: `538e196a5ed7d297c87702f3edb2c56b16ec8208`.
- Проверки: unit 35/35, production E2E 2/2; полные format/lint/typecheck/test/build зелёные после merge.
- Остаточные риски: поиск emoji-mart английский; Windows и отдельная попытка открытия в read-only не проверялись. Существующий dirty `notes.spec.ts` не затронут.
