---
id: KAN-080
title: Компактный чекбокс выбора на карточке
status: done
stage: 8
priority: low
owner: worker
blocked_by: []
branch: feat/kan-080-compact-card-checkbox
worktree: .worktrees/kan-080-compact-card-checkbox
created: 2026-12-04
updated: 2026-12-04
specs:
  - specs/product-mvp.md
---

# KAN-080 — Компактный чекбокс выбора на карточке

## Цель

Уменьшить чекбокс массового выбора на канбан-карточке по явному запросу
пользователя: input 16×16 px вместо 20×20 px, кликабельный label 24×24 px вместо
40×40 px. Заодно нижний ряд карточки перестаёт быть выше иконок metadata.

## Результат

- `kanban-bulk-check-*` имеет размер 16×16 px, `kanban-bulk-check-target-*` — 24×24 px.
- Нижний ряд (`kanban-card-footer-*`) имеет высоту 24 px, как иконки metadata.
- Поведение выбора, keyboard/click/drag guards, testid и настройки видимости
  KAN-075/KAN-077 не меняются.

## Объём работ

- [x] Заменить `size-10` → `size-6` на label и `size-5` → `size-4` на input в
  `packages/plugin-projects/src/ui/kanban-card.tsx`.
- [x] Обновить unit-ожидания классов и E2E-ожидания геометрии (16/24 px, footer 24 px)
  без ослабления проверок общего ряда и отсутствия наездов.
- [x] Обновить устаревшие комментарии про 40 px target и 20 px checkbox.
- [x] Прогнать проверки и создать `tasks/reports/KAN-080.md`.

## Владение файлами

Разрешено:

- `packages/plugin-projects/src/ui/kanban-card.tsx`;
- `packages/plugin-projects/src/kanban-card.test.tsx`;
- `apps/web/e2e/kanban.spec.ts`;
- `apps/web/e2e/card-display.spec.ts`;
- `tasks/reports/KAN-080.md`.

Запрещено:

- `README.md`, `apps/web/e2e/notes.spec.ts` и dirty
  `app-shell.tsx`/`shell-nav.tsx`/`shell.test.tsx` основного checkout;
- runtime `.worktrees/dev-production` и `.worktrees/main-release-v0.3.0`;
- `specs/**`, `CHANGELOG.md`, `packages/plugin-projects/README.md`;
- package manifests, lockfile, новые зависимости, доменные схемы/Store/migrations;
- другие production/test файлы без согласования.

## Контракты и зависимости

- База: `dev` и `origin/dev` `d53801960aa552a305fb4f118b76de39a70a0cda`.
- Публичные API, Plugin Contract и хранение настроек не меняются.
- Testid и структура footer сохраняются; меняются только размеры и их ожидания.
- KAN-075/KAN-077 завершены; их требование «40 px target, 20 px input» заменяется
  настоящим решением пользователя от 2026-12-04.
- `specs/product-mvp.md` размеры в px не фиксирует, поэтому spec не меняется.

## Критерии приёмки

- [x] Input 16×16 px, target 24×24 px на desktop и mobile.
- [x] Footer 24 px; metadata и target имеют общий vertical center, иконки слева,
  галочка справа, без overflow и наезда на заголовок.
- [x] Заголовок и меню сохраняют свои hit targets не меньше 40 px.
- [x] При `showCheckbox=false` footer остаётся 24 px metadata; при скрытых metadata
  одиночная галочка остаётся справа без лишней высоты.
- [x] Выбор, очистка selection и drag guards не регрессируют.

## Проверки

- [x] Focused `kanban-card.test.tsx`.
- [x] Полный `pnpm check`.
- [x] Production Playwright `kanban.spec.ts + card-display.spec.ts` с фактическим exit code.
- [x] Независимая финальная проверка на `dev` после merge.

## Риски

- Target 24×24 px ниже прежней конвенции 40 px для кликабельных целей карточки;
  это осознанное решение пользователя, минимум WCAG 2.2 SC 2.5.8 (24 px) соблюдён.
- Нельзя удалить geometry assertions вместо обновления ожидаемых чисел.
- Не оставлять Playwright/server processes на 3100; production 3000 не трогать.
- Production работает на теге `v0.3.0`; изменение видно только в `dev` и попадёт в
  следующий релиз.

## Журнал

- 2026-12-04 — Пользователь запросил 16×16 input и 24×24 target после просмотра
  текущих 20/40 px. Создана задача, назначен worker, worktree от `dev=d538019`.
- 2026-12-04 — Worker завершил commit `17bf5377613273a17c5ecd11532cf08c48292e7b`:
  2 класса в `kanban-card.tsx`, обновлены unit/E2E-ожидания и комментарии. Focused
  unit 30 tests, полный `pnpm check` 164 files / 2356 tests, affected Playwright
  106 passed. Дополнительно к брифу обновлён порог высоты карточки
  `cardOnlyCheckbox - cardWithoutFooter >= 40` → `>= 24` в `card-display.spec.ts`
  (assertion сохранён). Оркестратор проверил diff: геометрические проверки не
  ослаблены, hit targets заголовка/меню ≥40 px сохранены.
- 2026-12-04 — `merge_queue` влил задачу в `dev` merge
  `2c49ed361cdeb01ea89a94810ebf3d026519090b`; `pnpm check` на ветке и на `dev`
  зелёный, feature worktree/branch удалены. Запущена независимая проверка tester:
  полный Playwright, imports и smoke фактических размеров на изолированном порту.
- 2026-12-04 — Независимый tester на `2c49ed3`: полный Playwright **197/197**
  (первый прогон дал единичный флак `notes.spec.ts:480` с недопечаткой текста в
  BlockNote, изолированный повтор 23/23 и полный повтор 197/197 зелёные; спека не
  связана с задачей), `check:imports` exit 0, lockfile неизменён. Smoke в
  production-сборке на порту 3200 с временным data dir: target **24×24**, input
  **16×16**, footer **24 px**, заголовок 240×60 и меню 40×40 (≥40 px), клик по
  label переключает выбор. Порты 3100/3200 свободны, production 3000 не тронут.
  Задача переведена в `done`.

## Итог

Чекбокс выбора на канбан-карточке уменьшен по решению пользователя: input
**16×16 px** (`size-4`), кликабельный label **24×24 px** (`size-6`), нижний ряд
карточки — **24 px**, как иконки metadata. Поведение выбора, keyboard/click/drag
guards, testid, настройки видимости и hit targets заголовка/меню (≥40 px) не
изменились. Обновлены unit и E2E-ожидания без ослабления геометрических
проверок; дополнительно порог высоты карточки `>= 40` заменён на `>= 24` в
`card-display.spec.ts`.

- Коммит: `17bf5377613273a17c5ecd11532cf08c48292e7b` (worker), merge
  `2c49ed361cdeb01ea89a94810ebf3d026519090b`.
- Ветка: `feat/kan-080-compact-card-checkbox` → `dev`, worktree удалён.
- Проверки: focused unit 30 tests; полный `pnpm check` 164 files / 2356 tests у
  worker-а и в `merge_queue` на ветке и `dev`; affected Playwright 106 passed;
  независимый полный Playwright **197/197**, `check:imports` exit 0, smoke
  фактических размеров в production-сборке PASS.
- Остаточные риски: target 24×24 px — ровно минимум WCAG 2.2 SC 2.5.8, запаса
  нет (осознанное решение пользователя); Windows не проверялся; замечен флак
  `notes.spec.ts:480` вне объёма задачи; production на `v0.3.0` изменение получит
  только со следующим релизом.
