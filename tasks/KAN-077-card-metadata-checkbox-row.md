---
id: KAN-077
title: Общий ряд иконок и галочки карточки
status: done
stage: 8
priority: medium
owner: worker-card-footer
blocked_by: []
branch: feat/kan-077-card-metadata-checkbox-row
worktree: .worktrees/kan-077-card-metadata-checkbox-row
created: 2026-12-03
updated: 2026-12-03
specs:
  - specs/product-mvp.md
---

# KAN-077 — Общий ряд иконок и галочки карточки

## Цель

Уменьшить высоту канбан-карточки: icon-only metadata и checkbox массового выбора должны находиться в одном нижнем ряду, а не в двух отдельных строках.

## Результат

- Приоритет/срок/подзадачи расположены слева, checkbox — справа в том же flex-ряду.
- Ряд остаётся у нижней границы карточки и не перекрывает заголовок, теги или pending/conflict.
- Checkbox сохраняет label 40×40 px, input 20×20 px, keyboard/click/drag guards.
- Настройки KAN-075 продолжают работать независимо по проекту.

## Объём работ

- [x] Объединить metadata и checkbox в одном нижнем контейнере без absolute positioning и без внешнего wrap между иконками и галочкой.
- [x] Не рендерить `kanban-due-*` при `dueAt=null`, пустом или whitespace значении; не показывать «Срок не задан». Иконка появляется только для непустой даты при включённой настройке «Срок».
- [x] При `showCheckbox=false` оставить видимые metadata, удалить только checkbox/hit target; пустой контейнер удалять только когда скрыты и metadata, и checkbox.
- [x] При скрытых metadata и видимом checkbox оставить галочку у правой границы (`ml-auto` или эквивалент); не позволять `justify-between` сдвигать одиночную галочку влево.
- [x] Обновить unit для всех четырёх комбинаций visibility и сохранить поведение выбора.
- [x] Обновить desktop/mobile E2E: общий vertical center/ряд, отсутствие overlap, правый/нижний край, hit targets и отсутствие лишней отдельной metadata-строки.
- [x] Прогнать полные affected E2E и `pnpm check`; создать `tasks/reports/KAN-077.md`.

## Владение файлами

Разрешено:

- `packages/plugin-projects/src/ui/kanban-card.tsx`;
- `packages/plugin-projects/src/kanban-card.test.tsx`;
- `apps/web/e2e/kanban.spec.ts`;
- `apps/web/e2e/card-display.spec.ts`;
- `tasks/reports/KAN-077.md`.

Запрещено:

- `README.md`, `apps/web/e2e/notes.spec.ts` и dirty `app-shell.tsx`/`shell-nav.tsx`/`shell.test.tsx`;
- runtime `.worktrees/dev-production` и `.worktrees/main-release-v0.2.0`;
- `packages/plugin-projects/README.md`, `specs/**`, `CHANGELOG.md` — обновляет оркестратор;
- package manifests, lockfile, новые зависимости, доменные схемы/Store/migrations;
- другие production/test файлы без согласования.

## Контракты и зависимости

- База: `dev` и `origin/dev` `a6c91a6596cbf3f96500bd93918770b61dcedde6`.
- Публичные API, Plugin Contract и хранение настроек не меняются.
- Сохранить существующие testid `kanban-card-metadata-*`, `kanban-card-footer-*`, `kanban-bulk-check-target-*`, `kanban-bulk-check-*`.
- `kanban-card-footer-*` становится общим нижним рядом: при скрытом checkbox он может содержать только metadata. Не проверять его отсутствие, пока видимы metadata.
- Меню, title float, pending/conflict, bulk guards, deletion/focus behavior не менять.
- Не добавлять зависимости и не менять глобальные стили.

## Критерии приёмки

- [x] На desktop и mobile metadata и 40 px checkbox target имеют общий нижний ряд и совпадающий vertical center; иконки слева, checkbox справа.
- [x] Высота нижнего ряда определяется 40 px checkbox target, а не суммой отдельных metadata 24 px + checkbox 40 px.
- [x] Metadata не переносится на отдельную строку при нормальной ширине колонки; горизонтального overflow нет.
- [x] При всех комбинациях настроек нет пустой лишней высоты; одиночный checkbox остаётся справа.
- [x] Задача без срока не имеет due icon/подсказки; задача с датой сохраняет полный hint и настройку видимости. Отсутствие срока участвует в вычислении пустого ряда.
- [x] Прежние icon hints, menu, selection и layout guards не регрессируют.

## Проверки

- [x] Focused `kanban-card.test.tsx` и затронутые plugin suites.
- [x] `pnpm check:imports`, typecheck/lint/prettier изменённых файлов.
- [x] Полный production Playwright `kanban.spec.ts + card-display.spec.ts --workers=1`, foreground с фактическим exit code.
- [x] Полный `pnpm check`.
- [x] Независимое ревью и финальные проверки оркестратора.

## Риски

- Нельзя ослабить текущие geometry assertions: их нужно заменить более точной проверкой общего ряда и отсутствия наездов.
- Скрытие checkbox не должно скрывать metadata или нарушить очистку selection.
- Не оставлять Playwright/server processes на 3100; production 3000 не трогать.

## Журнал

- 2026-12-03 — Пользователь показал карточку с отдельными строками metadata/checkbox и попросил объединить их для уменьшения высоты. Назначен один worker; объём ограничен карточкой и её тестами.
- 2026-12-03 — Пользователь дополнил задачу: при незаданном сроке иконка срока не нужна. Worker получил требование скрывать due для null/empty/whitespace и учитывать это в metadata visibility, unit и production E2E.
- 2026-12-03 — Worker завершил commit `afe75e4e50bfab94e533af7ce36799e8a3c60600`; оркестратор подтвердил существующий HEAD, чистый worktree, 5 разрешённых файлов и свободный порт 3100. Заявлены unit 379, affected E2E 101 и полный check 164 files/2338. Задача в review; выполняются независимое ревью и повторный combined E2E.
- 2026-12-03 — Независимый combined production Playwright оркестратора на `afe75e4`: **101/101 passed** за 3.6m, включая общий ряд, visibility matrix, mobile geometry и отсутствие due icon без даты. Сервер E2E остановлен graceful.
- 2026-12-03 — Независимое ревью: approve без blockers. Единственный low — unit явно передаёт null/whitespace, но не `dueAt=""`; production обрабатывает её корректно. Worker добавляет отдельный empty-string regression без изменения production перед merge.
- 2026-12-03 — Оркестратор подтвердил HEAD `e8d1f592c0b751a6426e50f4731958b2a95f4936`: только unit+report, production/E2E не изменились с `afe75e4`. Кейс параметризован `[null, "", "   "]`; focused 29 tests, typecheck/lint/format зелёные. Запрошен финальный reviewer approve.
- 2026-12-03 — Финальный reviewer approve без оставшихся замечаний. `merge_queue` влил KAN-077 в `dev` merge `658be4c9db9ac05279eba04a2bafdfd386eb28dd`; тесты ветки и базы зелёные, feature worktree/branch удалены. Запущены чистые полный check, imports/composition/SQLite и полный Playwright перед push.
- 2026-12-03 — На чистом `dev=658be4c`: полный `pnpm check` 164 files / 2338 tests, полный Playwright 192/192, imports/composition/native SQLite зелёные. Задача переведена в `done`.

## Итог

Иконки metadata и галочка выбора объединены в один нижний flex-ряд: иконки
слева, галочка справа с прежними 40/20 px hit targets. При скрытии галочки
metadata остаются, при скрытых metadata одиночная галочка не сдвигается влево,
а полностью пустой ряд не рендерится. Иконка срока показывается только при
непустом `dueAt`; `null`, empty и whitespace покрыты regression. Основной
commit `afe75e4`, test addition `e8d1f59`, merge `658be4c`. Независимое ревью
approve, все проверки зелёные.
