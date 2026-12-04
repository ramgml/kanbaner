---
id: KAN-076
title: Фавикон Kanbaner
status: done
stage: 8
priority: low
owner: worker-favicon
blocked_by: []
branch: feat/kan-076-favicon
worktree: .worktrees/kan-076-favicon
created: 2026-12-03
updated: 2026-12-03
specs:
  - specs/product-mvp.md
  - specs/technology-stack.md
---

# KAN-076 — Фавикон Kanbaner

## Цель

Добавить узнаваемый favicon веб-приложения без внешних assets и новых зависимостей.

## Результат

Next.js App Router автоматически публикует собственный SVG icon, а браузер получает `link rel="icon"` и успешный ответ icon resource.

## Объём работ

- [x] Создать `apps/web/src/app/icon.svg` с простым читаемым знаком Kanbaner из трёх канбан-колонок, без текста/внешних ресурсов.
- [x] Проверить file-based metadata по актуальной документации Next.js 16 из локального пакета.
- [x] Добавить/обновить focused test или browser smoke, подтверждающий link и HTTP 200.
- [x] Создать `tasks/reports/KAN-076.md`.

## Владение файлами

Разрешено:

- новый `apps/web/src/app/icon.svg`;
- `apps/web/src/app/page.test.tsx` или новый focused icon test;
- `apps/web/e2e/shell.spec.ts` только для favicon assertion, если это не мешает параллельной KAN-075;
- `tasks/reports/KAN-076.md`.

Запрещено:

- файлы KAN-075, включая `kanban.spec.ts`, `card-display.spec.ts`, settings и plugin-projects;
- dirty `README.md`, `notes.spec.ts`, `app-shell.tsx`, `shell-nav.tsx`, `shell.test.tsx`;
- runtime `.worktrees/main-release-v0.2.0`;
- package manifests, lockfile, новые зависимости и бинарные generated assets;
- specs и общая документация.

## Контракты и зависимости

- База: `dev` `6c7fe8a`, версия разработки `0.3.0-dev.0`.
- Использовать существующий Next.js file-based metadata; не менять layout, если `icon.svg` достаточно.
- KAN-075 параллельно использует основной Playwright port 3100; не запускать общий Playwright до завершения KAN-075. Финальный E2E выполнит оркестратор.

## Критерии приёмки

- [x] SVG валиден, читается на 16–32 px и не использует сеть/шрифты.
- [x] Production HTML содержит icon link, resource возвращает 200 и корректный MIME.
- [x] Нет изменений поведения приложения, кроме favicon.
- [x] Проверки и ограничения зафиксированы в отчёте.

## Проверки

- [x] Focused validation/test, typecheck/lint изменённых файлов.
- [x] Production build.
- [x] Полный check и browser smoke оркестратором после KAN-075.

## Риски

- Параллельный E2E может конфликтовать по порту/CPU, поэтому worker не запускает общий Playwright.
- SVG не заменяет отсутствующие ICO/PNG fallback, если позже появится явное требование legacy-браузеров.

## Журнал

- 2026-12-03 — Пользователь добавил favicon к текущему пакету. Готовых brand assets нет; назначен отдельный worker для независимого SVG.
- 2026-12-03 — Коммит `fa6c93c`: file-based `icon.svg`, 2 static tests, typecheck и production build зелёные; build подтвердил route `/icon.svg`, HTTP metadata 200 и `image/svg+xml` в manifest. Runtime browser link/HTTP smoke и полный check остаются на оркестраторе после KAN-075.
- 2026-12-03 — Независимое ревью: blocker/high/medium/low findings нет. Подтверждены автономный SVG, Next.js 16 file convention, границы коммита и адекватность focused test. Остаточные проверки: реальный browser link/HTTP/MIME и визуальная читаемость в браузере.
- 2026-12-03 — Оркестратор выполнил production Chromium smoke на изолированном сервере `:3010`: страница 200, автоматический `<link rel="icon" sizes="any" type="image/svg+xml">`, icon resource 200 `image/svg+xml`, SVG декодирован и визуально проверен на 16/32 px. Скриншот `/tmp/opencode/kan-076-favicon-16-32.png`; smoke server остановлен graceful, изолированные данные удалены.
- 2026-12-03 — `merge_queue` успешно влил favicon в `dev` после KAN-075: rebased feature commit `ff5a18b`, merge `ee6ae8bacf591a4ac3de9483747e07cdc7b91a66`. Тесты ветки и `dev` зелёные; feature worktree/branch удалены. Push отложен до полного check и Playwright на итоговом `dev`.
- 2026-12-03 — На чистом `dev=ee6ae8b` полный check 164 files / 2336 tests, полный Playwright 190/190, import/composition/SQLite checks зелёные. Production build содержит static `/icon.svg`; задача переведена в `done`.

## Итог

Добавлен автономный `apps/web/src/app/icon.svg` со знаком из трёх канбан-колонок.
Next.js 16 автоматически публикует icon metadata без правки layout. Два static
теста, production build и Chromium smoke подтверждают корректность; в HTML
production-сборки icon link имеет `sizes=any`, resource отвечает 200
`image/svg+xml`, знак декодируется и читается на 16/32 px. ICO/PNG fallback не
требовались и не добавлялись.
