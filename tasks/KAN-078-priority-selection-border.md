---
id: KAN-078
title: Сохранение цвета приоритета при выборе карточки
status: done
stage: 8
priority: high
owner: worker-priority-border
blocked_by: []
branch: fix/kan-078-priority-selection-border
worktree: .worktrees/kan-078-priority-selection-border
created: 2026-12-03
updated: 2026-12-03
specs:
  - specs/product-mvp.md
---

# KAN-078 — Сохранение цвета приоритета при выборе карточки

## Цель

Исправить исчезновение красной полосы high-приоритета после открытия карточки, редактирования тегов и закрытия модалки.

## Причина

`KanbanCard` одновременно использует shorthand `borderColor` и longhand `borderLeftColor`. При `selected=false→true→false` React обновляет изменившийся shorthand и сбрасывает все longhand-цвета, но не применяет повторно неизменившийся `borderLeftColor`. Полоса остаётся `var(--border)` до remount/reload. `task.update` при редактировании тегов отправляет только `tags`; домен сохраняет `priority=high`.

## Результат

- Приоритет и его красный/amber/green accent не теряются при выборе, снятии выбора, обновлении тегов и последующем reload.
- Selected ring на top/right/bottom сохраняется; левая полоса всегда принадлежит приоритету.
- Нет React warning о конфликте shorthand/longhand.

## Объём работ

- [x] В `kanban-card.tsx` убрать конфликтующий shorthand `borderColor`; задать top/right/bottom colors отдельно от неизменного priority `borderLeftColor`.
- [x] Добавить unit regression `selected=false→true→false`, который падает на прежнем коде и проверяет сохранение inline left color и badge high.
- [x] Добавить production E2E: high card → открыть → изменить только теги → дождаться quick-save → закрыть → без reload проверить прежний computed `border-left-color` и `data-priority=high`; затем проверить и после reload.
- [x] Проверить, что selected top/right/bottom ring по-прежнему работает и другие границы/размеры не изменились.
- [x] Прогнать проверки и создать `tasks/reports/KAN-078.md`.

## Владение файлами

Разрешено:

- `packages/plugin-projects/src/ui/kanban-card.tsx`;
- `packages/plugin-projects/src/kanban-card.test.tsx`;
- `apps/web/e2e/kanban.spec.ts`;
- `tasks/reports/KAN-078.md`.

Запрещено:

- домен `plugin-tasks`, task overlay/modal, Store, схемы, migrations и API — причина не там;
- dirty `README.md`, `notes.spec.ts`, `app-shell.tsx`, `shell-nav.tsx`, `shell.test.tsx`;
- runtime `.worktrees/dev-production` и `.worktrees/main-release-v0.2.0`;
- specs/README/CHANGELOG — оркестратор обновляет только changelog;
- package manifests, lockfile и новые зависимости.

## Контракты и зависимости

- База: `dev=origin/dev=f9fcec0f11bc7970db20b45e508488d700443944`.
- Публичные контракты и данные не меняются.
- Не скрывать дефект через remount, reload или сброс `selected`.
- Не менять цветовую модель: high — red, medium — amber, low — green; фон карточки остаётся обычным.
- Не открывать production SQLite из отдельного процесса и не изменять пользовательские задачи для проверки.

## Критерии приёмки

- [x] На исходном коде regression воспроизводит стирание `borderLeftColor`, на исправленном — зелёный.
- [x] После открытия и после закрытия модалки inline/computed left color остаётся priority color без reload.
- [x] После tag-only update приоритет остаётся high в card и badge; тег сохранён.
- [x] Selected ring и обычные top/right/bottom borders визуально не регрессируют.
- [x] Полный affected Playwright и полный `pnpm check` зелёные.

## Проверки

- [x] Focused unit и plugin-projects suite.
- [x] Typecheck/lint/prettier и `check:imports`.
- [x] `kanban.spec.ts` полностью, foreground; card-display при необходимости по затронутому layout.
- [x] Полный `pnpm check`.
- [x] Независимое ревью и финальный полный Playwright оркестратора.

## Риски

- Проверка только после reload не ловит дефект: обязательны assertions сразу после selected transitions.
- Не оставлять E2E/server на 3100 и не останавливать production 3000 до этапа обновления.

## Журнал

- 2026-12-03 — Пользователь сообщил о серой карточке после смены тега. Read-only исследование локализовало React shorthand/longhand conflict в `kanban-card.tsx`; приоритет в данных сохраняется. Назначен один worker для минимального bugfix.
- 2026-12-03 — Worker создал подтверждённый commit `912b26ac157b63209dc347b34e9598993e8c124c`, чистый worktree и 4 разрешённых файла. Старый код красный на selected=true (`borderLeftColor=""`), fix зелёный. Заявлены 380 plugin unit, 94 kanban E2E и полный check 164 files/2339. Задача в review; оркестратор повторяет E2E и назначает независимое ревью.
- 2026-12-03 — Независимое ревью approve без замечаний: fix устраняет shorthand/longhand conflict, selected ring и priority left сохранены, E2E проверяет tag-only update без reload и после reload. Merge ожидает только собственный Playwright оркестратора.
- 2026-12-03 — Собственный production Playwright на `912b26a`: **94/94 passed**, включая новый priority/tag regression; graceful shutdown. Разрешён merge в `dev`.
- 2026-12-03 — `merge_queue` влил fix в `dev` merge `2e6ef9d66f49bc6b12d130dc5ce492591140f0bd`; тесты ветки и базы зелёные, feature worktree/branch удалены. Выполняются чистые полный check, imports/composition/SQLite и полный Playwright перед push.
- 2026-12-03 — Первый чистый финальный `pnpm check` остановился на известном 5s timeout в несвязанном `plugin-tasks/activation/color-commands.test.ts`; 2338/2339 прошли. Push не выполнялся. Failed suite и весь контроль перезапущены без конкурирующей нагрузки; код не менялся.
- 2026-12-03 — Повторный default Vitest под внешней нагрузкой дал 3 timing/timeout failures (color-commands, import-boundaries, kanban waitFor); failed color suite отдельно 14/14, kanban E2E 94/94. Чужие ресурсоёмкие процессы не останавливались. Запущена полная эквивалентная последовательность check с `vitest run --maxWorkers=4`, затем imports/composition/SQLite и полный Playwright.
- 2026-12-03 — Контрольный прогон с 4 workers полностью зелёный: failed suites 86/86, полный suite 164 files / 2339 tests, production build/imports/composition/SQLite и полный Playwright 193/193. Код после merge не менялся. Задача переведена в `done`.

## Итог

Исправлен React/CSS shorthand/longhand conflict: selected top/right/bottom
цвета заданы отдельно, а `borderLeftColor` всегда сохраняет priority accent.
Unit false→true→false имеет red→green доказательство; production E2E покрывает
open → tag-only save → close без reload и последующий reload. Commit `912b26a`,
merge `2e6ef9d`. Независимое ревью approve. Домен, API и данные не менялись.
Финальные проверки выполнены с ограничением Vitest до 4 workers из-за внешней
нагрузки; это зафиксировано в отчёте.
