# Release v0.4.0

Статус: **подготовка**. Дата: 2026-12-04. Release-ветка: `release/0.4.0`.
Version commit: `56802402d9616860ba41bc3ea604bf935a1ee615`
(`chore: release v0.4.0`).

## Решение и границы

Пользователь запросил выпуск текущего development-среза `0.4.0-dev.0` как
стабильного `0.4.0`. Предыдущий стабильный тег — `v0.3.0`; release создан от
`dev=3c0aabf0453f568fffa9d724d9f4b97bc94d0b40`.

Релизный объём составляет завершённая задача:

- KAN-080 — компактный чекбокс выбора на канбан-карточке: input 16×16 px,
  кликабельный label 24×24 px, нижний ряд карточки 24 px.

Задача находится в `done` и влита в `dev` (merge
`2c49ed361cdeb01ea89a94810ebf3d026519090b`). Новые возможности в release-ветку
не добавляются; разрешены только версии, changelog, release-документация и
исправления найденных release-дефектов.

Незакоммиченные изменения основного checkout в `README.md`,
`apps/web/e2e/notes.spec.ts` и shell-файлах не входят в release.

## Windows waiver

По явному решению пользователя от 2026-12-04 именно для `0.4.0` установка,
production build, нативный `better-sqlite3`, миграции и E2E на Windows **не
выполняются**. Это зафиксировано в changelog и не отменяет Windows как целевую
ОС. Обязательными для данного выпуска остаются полные проверки на Linux и в
Chromium. Waiver для `0.3.0` на этот релиз не распространялся и был запрошен
отдельно после завершения KAN-080.

## Версии

- Корневой `package.json`, приложение и все private workspace packages: `0.4.0`.
- Production built-in plugin manifests: `0.4.0`; fixture-манифест остаётся
  `1.0.0`.
- `kanbaner.projects` требует `kanbaner.tasks` `^0.4.0`.
- `packages/opencode/src/mcp-server.ts` и `packages/mcp/src/server.ts` сообщают
  `0.4.0`.
- Plugin Contract остаётся `v1`, Host API — `1.0.0`.
- После обратного merge в `dev` следующая development-версия будет
  `0.5.0-dev.0`.

## Changelog и миграции

- Добавлена секция `[0.4.0] - 2026-12-04`; ссылки `[Unreleased]`, `[0.4.0]`
  обновлены.
- Схема SQLite и миграции не менялись относительно `0.3.0`; новых миграций нет.
- Обновление: online backup через Storage Provider, остановка приложения,
  установка и запуск `0.4.0`.
- Offline restore выполняется только на остановленном приложении и только в
  новый каталог данных. Откат — предыдущая версия с backup в новом каталоге;
  автоматического downgrade нет.

## Проверки подготовки

Проверки выполняются на pinned Node.js `24.22.2` и pnpm `12.18.0`.

- [x] Version worker `5680240`: frozen lockfile install со strict peer
      dependencies и полный `pnpm check` зелёные; 23 версионных файла, lockfile
      не изменился. **164 test files / 2356 tests**, build ok.
      Deprecated-зависимостей и unmet peer dependencies не обнаружено.
- [ ] Независимый контроль release HEAD: frozen install, полный `pnpm check`,
      imports, composition, native SQLite и полный production Playwright.
- [ ] Независимый tester: миграции на чистой базе и повторный запуск;
      health/6 plugins, graceful shutdown и WAL checkpoint, FTS5/unicode61.
- [ ] Обновление копии данных с `v0.3.0` (marker project/task/note + search hits).
- [ ] Online `.backup()` активного provider и offline restore в новый каталог.
- [ ] Установка и production build из архива; отсутствие секретов.
- [ ] Независимое release review.

## Публикация

Заполняется после проверок: merge в `main`, annotated tag, обратный merge в
`dev`, следующая development-версия, GitHub Release, archive/checksum assets и
production smoke.

## Известные ограничения

- Windows install/build/native SQLite/migrations/E2E не выполняются по waiver
  именно для `0.4.0`.
- Публикуются только исходники и checksum; готовых бинарных сборок, npm-пакетов,
  Docker-образов и автоматического обновления нет.
- Сохраняются преэкзистинг Turbopack warnings о dynamic filesystem tracing.
- При независимой проверке KAN-080 однажды наблюдался флак `notes.spec.ts:480`
  (гонка ввода BlockNote), не связанный с релизным объёмом; изолированный и
  полный повторы зелёные. Проверка выполнялась в чистом worktree
  `.worktrees/kan-080-verify` на коммите `2c49ed3`, а не в основном checkout, где
  `apps/web/e2e/notes.spec.ts` изменён и не закоммичен. Релизные проверки также
  выполняются только в чистом worktree `.worktrees/release-0.4.0`.
- Независимое review отметило optional low: порог
  `cardOnlyCheckboxBox.height - cardWithoutFooterBox.height >= 24` в
  `apps/web/e2e/card-display.spec.ts:890` можно привязать к измеренной высоте
  footer. Осознанно не меняется в релизе, чтобы не инвалидировать идущие
  проверки; assertion сохранён и соответствует новой высоте ряда 24 px.
