---
id: KAN-071
title: Восстановление активного OpenCode turn после reload
status: done
stage: 8
priority: high
owner: worker-ui
blocked_by: []
branch: fix/kan-071-opencode-reload-recovery
worktree: .worktrees/kan-071-opencode-reload-recovery
created: 2026-12-02
updated: 2026-12-02
specs:
  - specs/context.md
  - specs/product-mvp.md
  - specs/technology-stack.md
  - specs/architecture.md
  - specs/plugin-contract.md
---

# KAN-071 — Восстановление активного OpenCode turn после reload

## Цель

После закрытия панели или перезагрузки страницы восстанавливать активный ход по stable turn ID и автоматически показывать canonical outcome без повторного prompt.

## Результат

Пользователь сворачивает чат или обновляет страницу во время выполнения, затем видит текущее выполнение и итог. Живой NDJSON replay не требуется; используется существующий status GET.

## Объём работ

- [ ] Добавить best-effort sessionStorage-запись активного `{sessionID, turnID, admittedTurnID, startedAt}` без текста и вложений.
- [ ] Восстанавливать TurnState после initialize и запускать single-flight polling существующего `GET /api/opencode/session/{id}?turnID=...`.
- [ ] Применять canonical history при recovered terminal; не делать auto-retry.
- [ ] Блокировать конфликтующие операции во время recovered active turn, оставить Stop доступным.
- [ ] Перевести Stop на `POST /api/opencode/session/{sessionID}/cancel` с `{turnID}`; сохранить локальный abort чтения.
- [ ] Добавить unit и E2E reload/close/reopen/Stop regression tests.
- [ ] Создать `tasks/reports/KAN-071.md`.

## Владение файлами

Разрешено:

- `packages/opencode/src/active-turn.ts` и его тесты;
- `packages/opencode/src/ui.tsx`, `ui.test.tsx`;
- `apps/web/e2e/opencode.spec.ts`;
- `tasks/reports/KAN-071.md`.

Запрещено:

- `packages/opencode/src/gateway*`, `turn-runner*`, `types.ts`, `index.ts`;
- `apps/web/src/server/**`, `apps/web/src/app/api/**`;
- `apps/web/src/components/shell/**`, другие E2E и notes;
- `README.md`, `specs/**`, `AGENTS.md`, configs/package/lock;
- чужие незакоммиченные изменения.

## Контракты и зависимости

- Server KAN-070 использует тот же stable `turnID`; recovery делает только GET status, никогда не повторный POST prompt.
- Cancel contract KAN-070: `POST /api/opencode/session/{sessionID}/cancel`, JSON `{turnID}`, UI headers; 200 envelope `{accepted:true, turnID}`, ошибки — существующий API envelope.
- До первого открытия Service по-прежнему не запускается.
- Обычный unconfirmed без active-turn записи не получает новый auto-poll.

## Критерии приёмки

- [ ] Reload/close/reopen не создаёт вторую сессию или prompt.
- [ ] Pending/missing получают bounded grace и capped backoff; terminal очищает active-запись.
- [ ] Done применяет canonical history; recovered error/cancelled завершаются без retry.
- [ ] Stop после reload вызывает cancel с исходным turnID.
- [ ] Corrupt/blocked storage не ломает composer и отправку.
- [ ] Старые unconfirmed/manual status semantics сохранены.

## Проверки

- [ ] Focused active-turn/UI tests.
- [ ] `pnpm --filter @kanbaner/opencode typecheck`.
- [ ] `pnpm --filter @kanbaner/web exec playwright test e2e/opencode.spec.ts`.
- [ ] Релевантный lint/format.

## Риски

- Reload до принятия POST не создаёт upstream execution: после grace показывается unconfirmed без auto-retry.
- SessionStorage восстанавливает reload текущей вкладки, не перезапуск браузера или Kanbaner server.
- Polling не возобновляет пропущенные live delta; итог приходит из canonical history.

## Журнал

- 2026-12-02 — Задача создана после подтверждения пользователем уровня «выполнение и итог» без live stream replay; назначен UI worker.
- 2026-12-02 — Worker исправил тест невалидной записи и E2E-дефект очистки active record при pagehide/beforeunload. Коммит `a4ca968e918fba908e68e20d0334c7b032522e79`; unit 133/133, OpenCode E2E 33/33, typecheck/lint/format/build зелёные. Задача переведена в review, запущено независимое ревью.
- 2026-12-02 — Оркестратор прогнал полный `pnpm check` на ветке: format/lint/typecheck, 160 test files / 2244 tests и production build зелёные; 6 известных Turbopack warnings сохраняются.
- 2026-12-02 — Независимое ревью нашло 2 high (late cancel влияет на следующий/terminal turn; bfcache/cancelled navigation оставляет running без recovery) и 1 medium (2xx cancel принят без проверки accepted/turnID). Ветка возвращена worker на исправление до интеграции.
- 2026-12-02 — Worker закрыл findings коммитом `26e86b2`: per-turn cancel identity/timeout, terminal/mounted guards, strict response validation, pagehide/pageshow recovery. Unit 143/143, OpenCode E2E 33/33, полный `pnpm check` 160 files / 2254 tests и build зелёные. Требуется повторное ревью fixes.
- 2026-12-02 — Повторное ревью подтвердило закрытие всех blocker/high/medium и разрешило интеграцию после KAN-070. Low: нет отдельного live deferred-cancel test, прямого recovery GET abort между pagehide/pageshow и настоящего browser bfcache E2E; guards проверены статически, ограничение задокументировано.
- 2026-12-02 — Merge в `dev` после KAN-070: `ff3eb8bf8437ff88911201ad67585082f9fa8e29`. Полные format/lint/typecheck/test/build на ветке и интегрированном `dev` зелёные (Vitest `--maxWorkers=4`). Worktree/branch удалены, push пока не выполнялся.

## Итог

- Коммиты: `a4ca968`, `26e86b2`; merge в `dev`: `ff3eb8bf8437ff88911201ad67585082f9fa8e29`.
- Проверки: unit 143/143, OpenCode E2E 33/33; полные format/lint/typecheck/test/build после интеграции с KAN-070 зелёные.
- Остаточные риски: recovery рассчитан на reload текущей вкладки при работающем server/Service; настоящий browser bfcache и reload ровно в момент admission E2E не покрыты. Live delta не воспроизводятся повторно.
