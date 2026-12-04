# Release v0.4.0

Статус: **опубликован**. Дата: 2026-12-04. Release-ветка: `release/0.4.0`.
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
- [x] Независимый контроль `6b3e822`: чистая установка (897 пакетов, downloaded
      0), frozen install strict peers, полный `pnpm check` — **164 test files /
      2356 tests**, build ok; `check:imports`, `check:composition`,
      `test:sqlite` зелёные; полный production Playwright **197/197 без флаков**.
      Lockfile sha256 неизменен, unmet peer dependencies нет. Последующий
      `74734fc` меняет только `CHANGELOG.md` и этот отчёт (подтверждено diff).
- [x] Независимый tester: миграции на чистой базе и повторный запуск зелёные;
      health/6 plugins (tasks, projects, notes, search, opencode `0.4.0`, fixture
      `1.0.0`), 2 миграции без повторного применения, graceful shutdown и WAL
      checkpoint. Native `better-sqlite3` 13.0.3 / SQLite 3.53.4:
      integrity/quick/foreign-key checks ok. FTS5/unicode61 проверен русскими
      маркерами, `Ω`, префиксным запросом и negative control.
- [x] Обновление копии данных с `v0.3.0`: предыдущий релиз развёрнут из
      `git archive` тега (живой production runtime не использовался), marker
      project/task/note созданы через публичный API; после двух запусков `0.4.0`
      ресурсы и ID сохранены, search возвращает 2 ожидаемых hits, integrity ok.
- [x] Online `.backup()` активного provider: **122880 bytes / 30 pages**,
      integrity ok, sha256
      `5567ec59edd579fb256ab2fe5364e58bcc6b740c15e97ddbf6152643fecbd4a2`;
      независимый readonly check зелёный. Offline restore в новый каталог
      успешен; после запуска ресурсы и 2 search hits сохранены.
- [x] Archive precheck `6b3e822`: **1857607 bytes**, sha256
      `72f7de651dd4aaa8e4f91e375753d75d8bb3173496b40c7f29616725d4d380f3`.
      Frozen install strict peers, native SQLite/FTS5 и production build из
      распакованного архива зелёные; lockfile не изменился, node_modules,
      реальные env/data/secrets в архиве отсутствуют, только template-пример
      переменных. Финальный архив собирается от annotated tag отдельно.
- [x] Проверка секретов: dedicated **gitleaks v8.30.1** (Docker) по всей истории
      и по распакованному архиву — 2 findings, оба false positive на литеральных
      тестовых `idempotencyKey` (`bus.test.ts:167`, `operations.test.ts:252`).
      Собственный high-confidence scan: 895 tracked files, 556 commits / 2893
      unique blobs, 0 marker-hits; sensitive-путь только шаблон переменных с
      placeholder-значениями.
- [x] Независимое release review: **approve**, blocker/high/medium нет.
      Два low исправлены в `74734fc` (раздел `### Migrations` в CHANGELOG и
      уточнение про чистый worktree в отчёте); optional low про порог высоты
      карточки оставлен как follow-up, чтобы не инвалидировать проверки.

### Замечания, не блокирующие релиз

- Единственный deprecated-пакет lockfile — pinned devDependency `eslint@9.39.5`;
  он не добавлен релизом `0.4.0` и не влияет на install/build/test.
- `pnpm outdated` показывает доступные minor-обновления (например
  `better-sqlite3` 13.0.3 → 13.2.0, `@playwright/test` 1.65.0 → 1.65.2);
  обновление зависимостей не входит в релизный объём.
- gitleaks запускался из Docker-образа `zricethezav/gitleaks:latest`; его digest
  не закреплён в проекте, а собственный scan не заменяет entropy-эвристики.

## Публикация

- Финальный release HEAD: `0e716db922246781e58503c1cc9e34ea0f5d8961`.
- Merge в `main`: **`0f28077a04c85a07328e554404248abc62927fee`**; tree совпадает
  с release HEAD (tree `10f5507f…`), независимый `pnpm check` на `main`:
  **164 files / 2356 tests**, чистая установка, lockfile неизменен.
- Annotated tag: **`v0.4.0`**, tag object
  `5d49ac43f155a2fca93dc754725bfe7822e8dd98`, dereferenced commit `0f28077`.
  `origin/main` и tag опубликованы без force-push; удалённый tag deref совпадает.
- Обратный merge в `dev`: **`948119a8a795bbf0d24fd5caa6122450b0a3c179`**.
  Clean dev check: **164 files / 2356 tests**, imports/composition/SQLite зелёные.
- Следующая development-версия `0.5.0-dev.0`: version commit `11464176`
  (включая `requires.kanbaner.tasks: ^0.5.0-dev.0` из замечания review), merge
  **`6c218f3e5d4c1c53bcee70674dd0ae710ebeadbf`**; merge queue повторно выполнила
  полный `pnpm check` на ветке и `dev`.
- Release-ветка `release/0.4.0` и временные worktree удалены после интеграции.
- GitHub Release: https://github.com/ramgml/kanbaner/releases/tag/v0.4.0 —
  stable (`isDraft=false`, `isPrerelease=false`), опубликован 2026-12-04.
- Assets: `kanbaner-0.4.0.tar.gz` (**1858845 bytes**) и
  `kanbaner-0.4.0.tar.gz.sha256`. Архив создан от annotated tag; все 895 файлов
  побайтово совпадают с git-блобами тега, установка, native SQLite/FTS5 и
  production build из распаковки зелёные.
- SHA-256:
  **`6a63e34ac089185f73063c2d1bc760ea99a772bbb668d9079dcac940ecf7f93a`**.
  Оба assets скачаны после публикации; checksum и byte-for-byte сравнение
  совпали с проверенным архивом.
- Production переключён на tagged worktree `.worktrees/main-release-v0.4.0`
  (`0f28077`). Перед переключением создан online backup
  `/home/aero/.local/share/kanbaner/backups/production-pre-v0.4.0-0f28077-1796384765.sqlite`:
  **1916928 bytes / 468 pages**, `integrity: ok`; независимый readonly
  `integrity_check` успешен. Прежний `v0.3.0` и backup-сервер остановлены
  graceful (`shutdown complete`).
- Production Chromium smoke: health/plugins/kanban/favicon — 200; tasks,
  projects, notes, search и opencode имеют версию `0.4.0`, fixture — `1.0.0`.
  Чекбокс карточки: target **24×24**, input **16×16**, footer **24 px**;
  заголовок 80 px и меню 40×40 сохраняют hit targets. Priority select остаётся
  сфокусирован после mouse-up; существующие title и priority не изменились,
  page errors нет. Runtime worktree сохранён.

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
