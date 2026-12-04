# Release v0.3.0

Статус: **подготовка**. Дата: 2026-12-04. Release-ветка: `release/0.3.0`.
Version commit: `abebed35c33779e9836b0c5022497c60570354b8`
(`chore: release v0.3.0`).

## Решение и границы

Пользователь запросил выпуск текущего development-среза `0.3.0-dev.0` как
стабильного `0.3.0`. Предыдущий стабильный тег — `v0.2.0`; release создан от
`dev=06f82b0769756198921cac76ac1a2efb6e78ab53`.

Релизный объём составляют завершённые задачи:

- KAN-075 — независимые для каждого проекта настройки отображения карточек;
- KAN-076 — собственный SVG favicon;
- KAN-077 — компактный общий нижний ряд metadata и checkbox;
- KAN-078 — сохранение цветовой полосы приоритета;
- KAN-079 — первый mouse/keyboard-выбор приоритета после inline-правки без
  потери текста, локального priority draft или изоляции pending save.

Все пять задач находятся в `done` и влиты в `dev`. Новые возможности в
release-ветку не добавляются; разрешены только версии, changelog, release-
документация и исправления найденных release-дефектов.

Незакоммиченные изменения основного checkout в `README.md`,
`apps/web/e2e/notes.spec.ts` и shell-файлах не входят в release.

## Windows waiver

По явному решению пользователя от 2026-12-03 именно для `0.3.0` установка,
production build, нативный `better-sqlite3`, миграции и E2E на Windows **не
выполняются**. Это зафиксировано в changelog и не отменяет Windows как целевую
ОС. Обязательными для данного выпуска остаются полные проверки на Linux и в
Chromium.

## Версии

- Корневой `package.json`, приложение и все private workspace packages: `0.3.0`.
- Production built-in plugin manifests: `0.3.0`; fixture-манифест остаётся
  `1.0.0`.
- `kanbaner.projects` требует `kanbaner.tasks` `^0.3.0`.
- `packages/opencode/src/mcp-server.ts` и `packages/mcp/src/server.ts` сообщают
  `0.3.0`.
- Plugin Contract остаётся `v1`, Host API — `1.0.0`.
- После обратного merge в `dev` следующая development-версия будет
  `0.4.0-dev.0`.

## Changelog и миграции

- Добавлена секция `[0.3.0] - 2026-12-04`; ссылки `[Unreleased]`, `[0.3.0]`
  обновлены.
- Схема SQLite и миграции не менялись относительно `0.2.0`; новых миграций нет.
- Обновление: online backup через Storage Provider, остановка приложения,
  установка и запуск `0.3.0`.
- Offline restore выполняется только на остановленном приложении и только в
  новый каталог данных. Откат — предыдущая версия с backup в новом каталоге;
  автоматического downgrade нет.

## Проверки подготовки

Проверки выполняются на pinned Node.js `24.22.2` и pnpm `12.18.0`.

- [x] Version worker: frozen lockfile install со strict peer dependencies и
      полный `pnpm check` зелёные; 22 версионных файла, lockfile не изменился.
      Deprecated-зависимостей и unmet peer dependencies не обнаружено.
- [x] Независимый контроль `9a38133`: frozen install, полный `pnpm check`,
      imports, composition, native SQLite и полный production Playwright.
      Результат: **164 test files / 2356 tests**, **197/197 E2E**, build ok.
      Последующие изменения ограничены release-документацией.
- [ ] Миграции на чистой базе, повторный запуск и native SQLite/FTS5 smoke.
- [ ] Обновление копии данных с предыдущего тега `v0.2.0` и проверка
      пользовательских ресурсов/search.
- [ ] Online `.backup()` активного provider и offline restore в новый каталог.
- [ ] Установка и production build из архива исходников release HEAD.
- [x] Проверка отсутствия секретов в дереве и истории: high-confidence token и
      private-key markers не найдены; tracked SQLite/WAL/SHM/data/backups нет.
      Единственный env-подобный путь — `.env.example`. Dedicated `gitleaks`
      недоступен; это ограничение проверки.
- [ ] Независимое release review. Первое ревью нашло medium в таблице следующей
      development-версии; исправлено на `0.4.0-dev.0`, нужно повторное approve.

## Публикация

Заполняется после проверок: merge в `main`, annotated tag, обратный merge в
`dev`, следующая development-версия, GitHub Release, archive/checksum assets и
production smoke.

## Известные ограничения

- Windows install/build/native SQLite/migrations/E2E не выполняются по waiver.
- Публикуются только исходники и checksum; готовых бинарных сборок, npm-пакетов,
  Docker-образов и автоматического обновления нет.
- Сохраняются преэкзистинг Turbopack warnings о dynamic filesystem tracing.
