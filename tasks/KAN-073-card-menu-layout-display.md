---
id: KAN-073
title: Меню, компоновка и настраиваемые поля карточки
status: done
stage: 8
priority: high
owner: worker-cards
blocked_by: []
branch: feat/kan-073-card-menu-layout-display
worktree: .worktrees/kan-073-card-menu-layout-display
created: 2026-12-02
updated: 2026-12-03
specs:
  - specs/product-mvp.md
  - specs/technology-stack.md
  - specs/architecture.md
  - specs/plugin-contract.md
---

# KAN-073 — Меню, компоновка и настраиваемые поля карточки

## Цель

Добавить безопасное удаление в меню карточки, убрать отдельный ряд контролов над заголовком и дать пользователю независимо скрывать приоритет, срок и подзадачи.

## Результат

- Меню находится справа сверху, чекбокс — справа непосредственно под меню.
- Заголовок начинается на верхней границе карточки и литерально обтекает правую колонку контролов, продолжаясь на свободную ширину ниже неё.
- Последний пункт меню «Удалить» открывает подтверждение и использует существующий `task.delete`.
- На общей `/settings` три Switch управляют отображением полей сразу и сохраняются в текущем браузере; по умолчанию все поля видимы.

## Объём работ

- [x] Перестроить header карточки через float/flow-root без отдельного верхнего ряда; сохранить drag handle, test ID и keyboard actions.
- [x] Добавить destructive пункт «Удалить» последним и ModalDialog подтверждения.
- [x] Вызывать `TASKS_COMMAND_IDS.taskDelete` с `id`, `expectedVersion`, `confirm:true`; обработать pending, version conflict, reload/revision и bulk selection.
- [x] Добавить общий React-free store + `useSyncExternalStore` hook в `@kanbaner/task-ui` для `kanbaner.ui.cardDisplay`.
- [x] Добавить три настройки на `/settings` и условный рендер полей карточки без пустого metadata container.
- [x] Обновить unit/E2E и создать `tasks/reports/KAN-073.md`.

## Владение файлами

Разрешено:

- `packages/plugin-projects/src/ui/kanban-card.tsx`, `kanban-view.tsx`, `kanban-column.tsx` (только focus fallback targets);
- `packages/plugin-projects/src/kanban-card.test.tsx`, `kanban.test.tsx` и новые focused tests;
- `packages/task-ui/src/card-display*`, `packages/task-ui/src/hooks/use-card-display*`, `packages/task-ui/src/index.ts` и новые тесты этих модулей;
- новый `apps/web/src/components/shell/card-display-setting.tsx` и его test;
- `apps/web/src/app/settings/page.tsx`, `page.test.tsx`;
- `apps/web/e2e/kanban.spec.ts`;
- новый `apps/web/e2e/card-display.spec.ts`;
- `tasks/reports/KAN-073.md`.

Запрещено:

- доменные команды/схемы/Store `plugin-tasks` — существующий API достаточен;
- shell app-shell/nav, notes, OpenCode, `apps/web/e2e/shell.spec.ts` и notes specs;
- package/config/lock и новые зависимости;
- `README.md`, `packages/plugin-projects/README.md`, `specs/**`, `AGENTS.md`;
- чужие dirty изменения.

## Контракты и зависимости

- Новый публичный доменный API не создаётся; удаление требует явного подтверждения.
- Новые настройки: `{priority:boolean, due:boolean, subtasks:boolean}`, defaults все `true`.
- Store snapshot кэшируется; синхронизация работает для текущей вкладки через custom event и других вкладок через `storage`.
- Импорт настроек в plugin-projects идёт только из публичного `@kanbaner/task-ui`.
- Layout-часть сознательно заменяет прежнее требование KAN-028 о checkbox слева и отдельной строке контролов; исторический файл не переписывается.

## Критерии приёмки

- [x] Menu right/top, checkbox right/below menu; title top и Range/E2E доказывают обтекание, включая строку ниже controls на большую ширину.
- [x] Заголовок доступен через role/button equivalent, Enter и Space, focus-visible; drag по прежнему работает.
- [x] Delete cancel не вызывает команду; confirm вызывает ровно один `task.delete` с версией и confirm; карточка исчезает.
- [x] Version conflict безопасен; удалённая задача удаляется из bulk selection; фокус не остаётся в body после удаления.
- [x] Три настройки независимы, применяются сразу и переживают reload; defaults не меняют существующий вид.
- [x] Menu flip/overflow и минимальные pointer targets не регрессируют.

## Проверки

- [x] Focused card/store/settings unit tests.
- [x] Typecheck task-ui, plugin-projects и web.
- [x] Полный `e2e/kanban.spec.ts` и новый `card-display.spec.ts`.
- [x] Lint/format и полный `pnpm check` ветки.

## Риски

- Нативный button в Chromium не участвует в нужном inline float wrapping; если используется inline role=button, Enter/Space/focus/drag покрываются обязательными тестами.
- Меню и удаление используют общий `kanban-view.tsx` с bulk/pending guards.
- Первый пункт меню остаётся перемещением; Delete всегда последний.

## Журнал

- 2026-12-02 — Read-only исследование завершено; существующие `task.delete`, ModalDialog и настройки localStorage достаточны. Назначен cards worker.
- 2026-12-02 — Коммит `9092061d3d52bb8fe1b8949db90617f864b1ad1b`. Исправлена 8px inline paint-box ошибка без ослабления assertions; focused unit 96/96, совместный production E2E 95/95, полный `pnpm check` 162 files / 2243 tests и build зелёные. Задача переведена в review.
- 2026-12-02 — Review нашло high: card-delete dialog не сбрасывается при A→B и late async state; medium: focus fallback holes и игнорирование failed reload; low: недостаточно строгая geometry assertion, Windows cleanup дополнительного server и неточность отчёта о conflict. Ветка возвращена worker до интеграции.
- 2026-12-02 — Worker исправил все findings и закоммитил `6ed0d14b9a945578878dd599efa9af7684a92862`: request tokens/reset, focus targets, failed reload handling, stricter geometry, awaited server teardown и исправленный отчёт. Unit 103/103, E2E 95/95, полный `pnpm check` 162 files / 2250 tests и format зелёные. Нужно повторное ревью.
- 2026-12-02 — Повторное ревью подтвердило закрытие high, но нашло 2 medium: conflict+failed/superseded допускает stale expectedVersion retry; успешный refresh может стереть unrelated новую ошибку. Отчёт также требует 3 фактических уточнений. Ветка снова возвращена worker.
- 2026-12-02 — Коммит `a05fb60`: freshness guard, отдельная delete-refresh ошибка и regression tests; unit 106/106, E2E 95/95, полный `pnpm check` 162 files / 2253 tests зелёные.
- 2026-12-03 — Финальное ревью нашло medium: быстрый A→B→A очищает блокировку и показывает cached A до applied, снова допуская stale delete. Low: superseded проверен только predicate, а не UI-сценарий, хотя отчёт заявляет полное покрытие. Ветка возвращена worker.
- 2026-12-03 — Коммит `0ba896d633206072d6a48995ed49591a0898064a`: per-project refresh guards, red→green regression A→B→A и уточнённый отчёт. Plugin unit 22 files / 370 tests, production E2E 95/95, полный `pnpm check` 162 files / 2254 tests и format зелёные. Поведенческий superseded через публичный UI недостижим; отчёт исправлен, predicate покрыт unit. Нужно повторное ревью.
- 2026-12-03 — Повторное ревью разрешило интеграцию: blocker/high/medium нет. Low отчёта о timing superseded и заголовке списка файлов исправлен оркестратором после merge.
- 2026-12-03 — После rebase коммиты: `c92e5ae`, `5cb19d6`, `2b5d344`, `b0b124c`. Merge в `dev`: `ffcfd3fb3f081494631594489cf8a12dc23044a0`; merge queue выполнила format/lint/typecheck/test/build на ветке и `dev`, всё зелёное. Worktree и branch удалены, push пока не выполнялся.
- 2026-12-03 — Чистый detached snapshot `ffcfd3f`: полный `pnpm check` 164 files / 2326 tests, imports/SQLite/composition зелёные; полный production Playwright 186/186.

## Итог

- Коммиты после rebase: `c92e5ae`, `5cb19d6`, `2b5d344`, `b0b124c`; merge в `dev`: `ffcfd3fb3f081494631594489cf8a12dc23044a0`.
- Проверки worker: plugin unit 22 files / 370 tests, совместный production E2E 95/95, полный `pnpm check` 162 files / 2254 tests и build зелёные. Merge queue повторно подтвердила format/lint/typecheck/test/build после rebase и merge.
- Итоговое ревью разрешило интеграцию. Per-project guard закрывает stale delete при conflict/failed reload и A→B→A; focus, cascade delete, bulk refresh и card display settings покрыты тестами.
- Остаточные риски: настройки карточек локальны для браузера; каскадное удаление необратимо. A→B→A проверен unit, Windows-specific focus/teardown и поведенческий UI `superseded` не проверялись; последний недостижим без изменения reload semantics, predicate покрыт unit.
