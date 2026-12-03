---
id: KAN-079
title: Выбор приоритета после inline-редактирования
status: done
stage: 8
priority: high
owner: worker-priority-select-autosave
blocked_by: []
branch: fix/kan-079-priority-select-autosave
worktree: .worktrees/kan-079-priority-select-autosave
created: 2026-12-03
updated: 2026-12-03
specs:
  - specs/product-mvp.md
  - specs/plugin-contract.md
---

# KAN-079 — Выбор приоритета после inline-редактирования

## Цель

Исправить исчезновение выпадающего списка приоритета при mouse-жесте сразу после редактирования заголовка или описания карточки.

## Причина и воспроизведение

На production `438c42e` обычный клик по `kanban-modal-priority` без активного inline-редактора работает: после `mousedown → mouseup` список остаётся открытым.

Если сначала изменить title, затем нажать на priority:

1. document capture `onPointerDownCapture` в `task-modal.tsx` вызывает `saveInlineRef.current()`;
2. `saveInlineEdit` → `runCommand` синхронно выставляет `busy=true`;
3. `<select disabled={busy}>` отключается до завершения native mouse-жеста;
4. фокус остаётся/переходит на `kanban-details`, а `pointerup/mouseup/click` приходят в `ASIDE`, не в select;
5. приоритет не меняется. Пользователь видит исчезнувший/неработающий список и вынужден повторять действие.

Воспроизведение выполнено на отдельном временном сервере с отдельным каталогом данных; пользовательские production-задачи не изменялись.

## Результат

- Первый клик по приоритету после изменения title/description позволяет выбрать значение мышью.
- Inline-изменение и выбранный приоритет сохраняются; ни одно поле не теряется.
- Нет самонаведённого `VERSION_CONFLICT`, повторного обязательного клика или зависшего disabled/focus.
- Существующие autosave, optimistic concurrency, dirty guard и keyboard-сценарии не регрессируют.

## Объём работ

- [x] Добавить regression, который воспроизводит дефект на исходном коде и проходит после исправления.
- [x] Скорректировать взаимодействие inline autosave и priority select минимальным изменением.
- [x] Гарантировать корректный `expectedVersion` и сохранение обоих изменений; не молча отбрасывать priority во время busy.
- [x] Добавить production Playwright сценарий с настоящим `mouse.down()/up()`, выбором priority и проверкой сохранения title/description.
- [x] Прогнать проверки и создать `tasks/reports/KAN-079.md`.

## Владение файлами

Разрешено:

- `packages/plugin-projects/src/ui/task-modal.tsx`;
- `packages/plugin-projects/src/ui/task-overlay.tsx`;
- `packages/plugin-projects/src/kanban-task-modal.test.tsx`;
- `apps/web/e2e/kanban.spec.ts`;
- `tasks/reports/KAN-079.md`.

Запрещено:

- домен `plugin-tasks`, публичные команды/схемы, Store, migrations и API;
- другие компоненты и packages без согласования;
- dirty `README.md`, `notes.spec.ts`, `app-shell.tsx`, `shell-nav.tsx`, `shell.test.tsx`;
- runtime `.worktrees/dev-production` и `.worktrees/main-release-v0.2.0`;
- файл задачи, specs, README и CHANGELOG;
- package manifests, lockfile и новые зависимости.

Общие файлы:

- Нет. Если минимальное исправление требует другого файла, остановиться и согласовать с оркестратором.

## Контракты и зависимости

- База: `dev=origin/dev=438c42e1fa043db57afd2571dfbde5714dac7022`.
- Публичные контракты и данные не меняются.
- `TaskModal` остаётся без доменных запросов; команды выполняет `TaskOverlay`.
- Нельзя «исправить» dropdown потерей inline draft, пропуском priority change, reload/remount или отключением optimistic concurrency.
- Допустимо атомарно сохранить изменённые inline-поле и priority одной существующей partial `task.update`, если это упрощает корректную обработку версии; не отправлять неизменённые поля.

## Критерии приёмки

- [x] Regression на исходном коде красный, на исправленном зелёный; red→green зафиксировано в отчёте.
- [x] После изменённого title/description первый `mousedown → mouseup` по priority оставляет control доступным для выбора и не переносит жест в aside.
- [x] Выбранный priority и inline draft сохранены на сервере и в UI, без VERSION_CONFLICT и без повторного клика.
- [x] Обычный выбор priority без inline-редактирования, невалидный пустой title, server error и VERSION_CONFLICT обрабатываются без потери данных.
- [x] Затронутые unit/integration и полный `apps/web/e2e/kanban.spec.ts` зелёные.

## Проверки

- [x] Focused unit и полный plugin-projects suite.
- [x] Prettier, eslint, typecheck и `check:imports`.
- [x] Полный `apps/web/e2e/kanban.spec.ts`.
- [x] Полный `pnpm check` (при внешней нагрузке эквивалентная последовательность с Vitest `--maxWorkers=4`, явно указать).
- [x] Независимое ревью и финальные проверки оркестратора.

## Риски

- Native select закрывается браузером при disabled/blur: нужен реальный Chromium E2E, одного jsdom-теста недостаточно.
- Две последовательные команды со stale version могут создать самонаведённый конфликт: проверить тела команд, версии и оба сохранённых поля.
- Подавление autosave ради открытия списка может оставить draft несохранённым при Escape/click elsewhere: покрыть завершение без смены priority.

## Журнал

- 2026-12-03 — Задача создана. Причина воспроизведена оркестратором на production code в изолированном каталоге данных; обычный select без inline autosave работает.
- 2026-12-03 — Назначен worker, созданы ветка и worktree; статус `in_progress` зафиксирован до запуска.
- 2026-12-03 — Worker сообщил RED→GREEN, focused unit 57/57, plugin-projects 386/386, kanban E2E 95/95 и полный check 164 files / 2345 tests. После финализации отчёта создан commit `b1b46f7f5906080fa31fbe79ebf087b797e8eec5`; дерево чистое. Задача переведена в `review`.
- 2026-12-03 — Собственный полный Playwright оркестратора на feature HEAD: 194/194. Независимое ревью запросило изменения: (high) отложенный autosave не возобновляется при keyboard-уходе с priority и может потерять draft при A→B; (medium) выбранный priority откатывается при пустом title/INTERNAL/VERSION_CONFLICT вместо сохранения локального draft. Merge не выполнялся, задача возвращена в `in_progress`; замечания переданы worker-у.
- 2026-12-03 — Worker исправил замечания новым commit `5636356`: deferred save при уходе с select, защищённый A→B, priority draft в dirty guard/retry. Проверки: unit 61/61, plugin-projects 390/390, kanban E2E 98/98, полный check 164 files / 2349 tests, imports зелёный. Дерево чистое; повторное ревью запрошено.
- 2026-12-03 — Второе ревью подтвердило same-task исправления, но нашло high: `inlineSavePromiseRef` переиспользует pending Promise A для B/ABA после close/task switch и пропускает save B; low: priority-only retry может включать текст, уже возвращённый к initial. Merge не выполнялся, задача снова `in_progress`; worker получил требования generation/session-isolation и strict partial patch с новыми RED→GREEN.
- 2026-12-03 — Worker создал `c52abe5`: single-flight очищается при taskId/close с identity-safe late release; priority-only retry строго partial. Четыре новых regression дали RED на 5636356 и GREEN после fix. Проверки: focused 65/65, plugin-projects 394/394, kanban E2E 98/98, полный check 164 files / 2353 tests, imports зелёный. Задача переведена в `review`, запрошено финальное повторное ревью.
- 2026-12-03 — Третье ревью подтвердило прежние high/low, но нашло medium: при существующем priority-only draft повторный выбор select уходит по обычной ветке, удаляет сессию до результата и теряет новый выбор при INTERNAL/conflict; выбор серверного значения делает no-op update. Merge не выполнялся. Задача `in_progress`; worker исправляет ветвление по полному inlineSessionDirty, no-op return и два новых RED→GREEN.
- 2026-12-03 — Worker создал `6e99cf6`: повторный priority-only выбор остаётся в draft/single-flight, возврат к серверному priority не отправляет no-op, текстовый patch остаётся strict partial. Три regression RED на c52abe5 → GREEN. Проверки: focused 68/68, plugin-projects 397/397, kanban E2E 98/98, полный check 164 files / 2356 tests, imports зелёный. Задача `review`, запрошено подтверждающее ревью.
- 2026-12-03 — Финальное независимое ревью `6e99cf6`: approve, все high/medium закрыты. `merge_queue` с `pnpm check` на ветке и базе успешно создал merge `55837fda79091465b78af6e4fca45017ad35cd05`; feature worktree/branch удалены.
- 2026-12-03 — Чистый detached `dev=55837fd`: обычный `pnpm check` без maxWorkers — 164 files / 2356 tests, build зелёный; imports/composition/SQLite успешны; полный production Playwright 197/197. Код после merge не менялся. Задача переведена в `done`.

## Итог

Исправлена гонка inline autosave и native priority select: список не отключается
во время открывающего mouse-жеста, а изменённый текст и приоритет сохраняются
одной strict-partial командой. Priority draft переживает validation/INTERNAL/
VERSION_CONFLICT и участвует в dirty guard; deferred blur, A→B, ABA и late
responses защищены regression-тестами. Публичные API, схемы и данные не менялись.

Финальный feature HEAD `6e99cf6`, merge `55837fd`. Независимое ревью approve.
Чистый dev: 2356 unit/integration tests и 197/197 Playwright. Известные
ограничения и ошибочные сценарии задокументированы в `tasks/reports/KAN-079.md`.
