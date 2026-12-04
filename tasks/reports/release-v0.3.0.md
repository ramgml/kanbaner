# Release v0.3.0

Статус: **опубликован**. Дата: 2026-12-04. Release-ветка: `release/0.3.0`.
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

- Финальный release HEAD: `b392624a88cc140fe3fbebb476d6292df2854511`.
- Merge в `main`: **`f4bc84a29c01d7291c4c69b00846e43d6de3f26e`**; tree совпадает
  с release HEAD, независимый `pnpm check` на `main`: **164 files / 2356 tests**.
- Annotated tag: **`v0.3.0`**, tag object
  `7c5203d6e835caf4de82556632bee19d80951b08`, dereferenced commit `f4bc84a`.
  `origin/main` и tag опубликованы без force-push.
- Обратный merge в `dev`: **`2b7519aa20ca8f46e8b4cc7f31f8c2aed105af2b`**.
  Clean dev check: **164 files / 2356 tests**, imports/composition/SQLite зелёные.
- Следующая development-версия `0.4.0-dev.0`: version commit `2b675cad`,
  merge **`b1377d9ad4f4806abeb4c807489c5946adbd1265`**; merge queue повторно
  выполнила полный `pnpm check` на ветке и `dev`.
- Release-ветка `release/0.3.0` и её worktree удалены после интеграции.
- GitHub Release: https://github.com/ramgml/kanbaner/releases/tag/v0.3.0 —
  stable (`isDraft=false`, `isPrerelease=false`), опубликован 2026-12-04.
- Assets: `kanbaner-0.3.0.tar.gz` (**1852314 bytes**) и
  `kanbaner-0.3.0.tar.gz.sha256`. Архив создан от annotated tag и прошёл frozen
  install, native SQLite/FTS5 и production build.
- SHA-256:
  **`2b17cb7f7f482fb5699590a4d94f9980f73fd6d41345b9d9debe6c6e72198e27`**.
  Оба assets скачаны после публикации; checksum и byte-for-byte сравнение
  совпали с проверенным архивом.
- Production переключён на чистый tagged worktree
  `.worktrees/main-release-v0.3.0` (`f4bc84a`). Перед переключением создан online
  backup `/home/aero/.local/share/kanbaner/backups/production-pre-v0.3.0-f4bc84a-1796369777.sqlite`:
  **1912832 bytes / 467 pages**, `integrity: ok`; независимый readonly
  `integrity_check` успешен. Backup hook не завершил процесс сам, поэтому
  backup-сервер остановлен отдельным graceful SIGTERM (`shutdown complete`).
- Production Chromium smoke: health/plugins/kanban/favicon — 200; tasks,
  projects, notes, search и opencode имеют версию `0.3.0`, fixture — `1.0.0`.
  Priority select остаётся сфокусирован после mouse-up; существующие title и
  priority не изменились, page errors нет. Runtime worktree сохранён.

## Известные ограничения

- Windows install/build/native SQLite/migrations/E2E не выполняются по waiver.
- Публикуются только исходники и checksum; готовых бинарных сборок, npm-пакетов,
  Docker-образов и автоматического обновления нет.
- Сохраняются преэкзистинг Turbopack warnings о dynamic filesystem tracing.
- Dedicated secret-scanner недоступен; независимый high-confidence scan не
  заменяет entropy-эвристики и полную allowlist-конфигурацию gitleaks.
