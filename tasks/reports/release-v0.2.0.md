# Release v0.2.0

Статус: **опубликован**. Дата: 2026-12-03. `main`, annotated tag, stable
GitHub Release и assets проверены; `dev` переведён на `0.3.0-dev.0`. Ветка
`release/0.2.0` и её рабочее дерево удалены после интеграции.

Release notes: `b537475`; версии: `f7d7ba40df648fa0b7c509476deac316deb4510d`
(`chore: release v0.2.0`); уточнение публикации: `609a864`.

## Решение и границы

Пользователь запросил выпуск текущего development-среза `0.2.0-dev.0` как
стабильного `0.2.0`. Релизный объём относительно `0.1.0` составляют
KAN-070–KAN-074; все эти задачи находятся в `done` и влиты в `dev`.

- OpenCode TurnRunner, явный cancel и reload recovery: KAN-070, KAN-071 и
  KAN-074.
- Эмодзи-пикер заметок: KAN-072.
- Меню/удаление/компоновка карточек и настройки отображаемых полей: KAN-073.

Новые возможности в release-ветку не добавляются. Разрешены только версии,
changelog, release-документация и исправления найденных release-дефектов.

Release создаётся от чистого `dev` (`69aac47`). Незакоммиченные изменения
основного checkout в `README.md`, `apps/web/e2e/notes.spec.ts` и shell-файлах
не входят в ветку.

## Windows waiver

По явному решению пользователя от 2026-12-03 установка, production build,
нативный `better-sqlite3`, миграции и E2E на Windows в этом релизе **не
выполняются**. Это зафиксировано в changelog и не отменяет Windows как целевую
ОС. Обязательными для данного выпуска остаются полные проверки на Linux и в
Chromium.

## Версии

- Корневой `package.json`, приложение и все private workspace packages:
  `0.2.0`.
- Production built-in plugin manifests: `0.2.0`; fixture-манифест остаётся
  `1.0.0`.
- `kanbaner.projects` требует `kanbaner.tasks` `^0.2.0`.
- `packages/opencode/src/mcp-server.ts` и `packages/mcp/src/server.ts` сообщают
  `0.2.0`.
- Plugin Contract остаётся `v1`, Host API — `1.0.0`.
- После обратного merge в `dev` следующая development-версия — `0.3.0-dev.0`.

## Changelog и миграции

- Добавлена секция `[0.2.0] - 2026-12-03`; ссылки `[Unreleased]` и `[0.2.0]`
  обновлены.
- Схема SQLite и миграции не менялись относительно `0.1.0`; новых миграций
  нет.
- Обновление: online backup через Storage Provider, остановка приложения,
  установка и запуск `0.2.0`.
- Offline restore выполняется только на остановленном приложении и только в
  новый каталог данных. Откат — предыдущая версия с backup в новом каталоге;
  автоматического downgrade нет.

## Проверки подготовки

Проверки выполняются на pinned Node.js `24.22.2` и pnpm `12.18.0`.

- [x] Frozen lockfile install со strict peer dependencies, без deprecated и
      unmet peer dependencies. Lockfile не изменился.
- [x] Полный `pnpm check`, включая unit/integration/contract/conformance и
      production build: **164 test files / 2326 tests**, exit 0. Сохраняются 6
      известных Turbopack warnings о dynamic filesystem tracing.
- [x] Import boundaries, composition root и native SQLite smoke. Дополнительно
      graceful shutdown/checkpoint test и явный FTS5/unicode61 smoke успешны.
- [x] Полный production Playwright Chromium: **186/186**.
- [x] Миграции на чистой базе и повторный запуск: clean `v0.1.0`, два запуска
      `v0.2.0`, WAL/SHM checkpoint и `integrity_check` успешны.
- [x] Обновление копии данных с `v0.1.0`: проект, задача и заметка сохранены;
      global search на `v0.2.0` возвращает 2 ожидаемых hits. Исходная pristine
      копия сохранена отдельно.
- [x] Online `.backup()` активного provider через production test hook:
      **102400 bytes / 25 pages**, `integrity: ok`. Offline restore выполнен в
      новый каталог; после запуска project/search проверки успешны.
- [x] Установка и production build из архива исходников: precheck от
      `release/0.2.0` и финальная проверка архива от annotated tag `v0.2.0`
      успешны. Frozen install, lockfile/README/CHANGELOG, native SQLite/FTS5 и
      production build подтверждены.
- [x] Проверка отсутствия секретов: tracked data/private-key paths и
      high-confidence token/private-key markers в дереве и истории не найдены.
      Единственный env-подобный путь — шаблон `.env.example`. Dedicated
      `gitleaks`/другие dedicated scanners недоступны; это ограничение проверки.
- [x] Независимое release review: blocker/high/medium не найдено; low о порядке
      публикации исправлен.

Дополнительно выполнен реальный MCP stdio smoke `initialize`/`tools/list`/
`tools/call`: **24 tools**, `kanbaner_search_query` доступен и возвращает оба
marker hits. Runtime smoke расположен в
`/tmp/opencode/kanbaner-upgrade-v020-2rrO4O`; секреты в отчёт не копируются.

## Публикация

- Merge `release/0.2.0` в `main`: **`b67fa4487954c56a94f6aa7c71e0a7b8911e53f0`**
  (`merge: release v0.2.0`). Tree совпадает с проверенным release HEAD
  `75e7a7c`; полный `pnpm check` на `main` зелёный.
- Annotated tag: **`v0.2.0`**, tag object
  `389b96368f06c9b3e59aad9d4869a1f1b2db9032`, dereferenced commit
  `b67fa4487954c56a94f6aa7c71e0a7b8911e53f0`. `origin/main` и tag опубликованы
  без force-push.
- Обратный merge в `dev`: **`bfadee660ab0c62b1ae9300a41d505a393f70762`**.
  Из-за cwd основного checkout он был выполнен до merge в `main`; до публикации
  обе ветки получили отдельные зелёные полные `pnpm check`, а tree обоих merge
  совпал с release HEAD. Затем `origin/dev` опубликован после `main` и tag.
- Следующая development-версия `0.3.0-dev.0`: version commit `2927f998`, merge
  **`0daafe81390d0d83ef9055e9ccd9d2627f02f886`**; merge queue повторно
  выполнила format/lint/typecheck/test/build на ветке и `dev`.
- Release-ветка `release/0.2.0` и worktree удалены после успешной интеграции.
- GitHub Release: https://github.com/ramgml/kanbaner/releases/tag/v0.2.0 —
  stable (`isDraft=false`, `isPrerelease=false`), опубликован 2026-12-03.
- Assets: `kanbaner-0.2.0.tar.gz` (**1797282 bytes**) и
  `kanbaner-0.2.0.tar.gz.sha256`. Архив создан от annotated tag и повторно
  прошёл frozen install, native SQLite/FTS5 и production build.
- SHA-256:
  **`fada3ed7fb9b742e02a6088237c785c32ad74f419e9ea3b848e7730777671990`**.
  Оба assets скачаны после публикации; checksum скачанного архива совпал.
- Локальный production-сервер переключён на чистый `main` worktree
  `.worktrees/main-release-v0.2.0`. Перед переключением online backup текущего
  provider создан через test hook: **1896448 bytes / 463 pages**, `integrity:
ok`, независимый `integrity_check` успешен. После запуска health сообщает
  `started=true`, `safeMode=false`; Chromium подтвердил plugin manager с
  версией `0.2.0` для projects/notes без page errors. Worktree сохранён как
  runtime каталог запущенного сервера.

## Известные ограничения

- Windows install/build/native SQLite/migrations/E2E не проверяются по waiver.
- OpenCode live delta после reload не воспроизводятся повторно; итог приходит
  из canonical status. Recovery относится к текущей вкладке, настоящий browser
  bfcache E2E не покрыт.
- Настройки полей карточек локальны для браузера. Каскадное удаление карточки
  необратимо и не имеет корзины.
