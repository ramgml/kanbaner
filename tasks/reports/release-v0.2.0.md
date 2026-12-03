# Release v0.2.0

Статус: **проверен и готов к публикации**. Дата: 2026-12-03. Ветка:
`release/0.2.0`. Рабочее дерево: `.worktrees/release-0.2.0`.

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
- [x] Установка и production build из архива исходников `release/0.2.0`;
      frozen install, lockfile/README/CHANGELOG, native SQLite/FTS5 успешны.
      Финальный архив будет пересоздан и проверен от annotated tag.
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

Заполняется после фактической публикации. Порядок публикации:

1. Merge release-ветки в `main` через `--no-ff` и проверки на `main`.
2. Annotated tag `v0.2.0` на коммите `main`.
3. Обратный merge release-ветки в `dev` и проверки на `dev`.
4. Установка следующей development-версии `0.3.0-dev.0` в `dev`.
5. Удаление release-ветки после успешной интеграции.
6. GitHub Release и source archive от `v0.2.0` с lockfile, документацией,
   changelog и SHA-256 assets.

Release review не нашло blocker/high/medium. Его low о порядке публикации
исправлен этим нумерованным планом.

## Известные ограничения

- Windows install/build/native SQLite/migrations/E2E не проверяются по waiver.
- OpenCode live delta после reload не воспроизводятся повторно; итог приходит
  из canonical status. Recovery относится к текущей вкладке, настоящий browser
  bfcache E2E не покрыт.
- Настройки полей карточек локальны для браузера. Каскадное удаление карточки
  необратимо и не имеет корзины.
