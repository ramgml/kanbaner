# Release v0.3.0

Статус: **готов к публикации**. Дата: 2026-12-04. Release-ветка: `release/0.3.0`.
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
- [x] Независимый tester: миграции на чистой базе и повторный запуск зелёные;
      health/6 plugins в обоих запусках, graceful shutdown и WAL checkpoint.
      Native `better-sqlite3` 13.0.3: integrity/quick/foreign-key checks ok.
      FTS5/unicode61 проверен русскими маркерами, `Ω` и префиксным запросом.
- [x] Обновление копии данных с `v0.2.0`: marker project/task/note созданы через
      публичный API предыдущего релиза; после двух запусков `0.3.0` ресурсы и ID
      сохранены, search возвращает 2 ожидаемых hits. Pristine integrity ok.
- [x] Online `.backup()` активного provider: **122880 bytes / 30 pages**,
      integrity ok; независимый readonly check зелёный. Offline restore в новый
      каталог успешен; после запуска ресурсы сохранены, search снова 2 hits.
- [x] Установка и production build из архива `f19e069`: **1851890 bytes**,
      sha256 `5285e198d4b7d09b0c021cc40f3981ec17df8214abb0cd4564b46b96dbd01536`.
      Frozen install strict peers, native SQLite/FTS5 и build зелёные; lockfile
      не изменился, deprecated/unmet peers не найдены, секреты не копировались.
- [x] Независимая проверка секретов: 892 tracked files, 543 commits / 2833
      unique blobs; high-confidence markers не найдены. Единственный sensitive
      path — пустой/placeholder `.env.example`, archive содержит только его.
      Dedicated `gitleaks`/`trufflehog`/`detect-secrets`/`git-secrets`
      недоступны; собственный scan не эквивалентен entropy-эвристикам gitleaks.
- [x] Независимое release review: **approve**, blocker/high/medium-замечаний
      нет. Прежнее medium в таблице следующей development-версии исправлено на
      `0.4.0-dev.0`; статусы проверок соответствуют доказательствам tester.

## Публикация

Заполняется после проверок: merge в `main`, annotated tag, обратный merge в
`dev`, следующая development-версия, GitHub Release, archive/checksum assets и
production smoke.

## Известные ограничения

- Windows install/build/native SQLite/migrations/E2E не выполняются по waiver.
- Публикуются только исходники и checksum; готовых бинарных сборок, npm-пакетов,
  Docker-образов и автоматического обновления нет.
- Сохраняются преэкзистинг Turbopack warnings о dynamic filesystem tracing.
- Dedicated secret-scanner недоступен; независимый high-confidence scan не
  заменяет entropy-эвристики и полную allowlist-конфигурацию gitleaks.
