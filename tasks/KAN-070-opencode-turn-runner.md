---
id: KAN-070
title: OpenCode TurnRunner и явная отмена prompt
status: done
stage: 8
priority: high
owner: worker-server
blocked_by: []
branch: fix/kan-070-opencode-turn-runner
worktree: .worktrees/kan-070-opencode-turn-runner
created: 2026-12-02
updated: 2026-12-02
specs:
  - specs/context.md
  - specs/product-mvp.md
  - specs/technology-stack.md
  - specs/architecture.md
  - specs/plugin-contract.md
---

# KAN-070 — OpenCode TurnRunner и явная отмена prompt

## Цель

Отделить выполнение OpenCode prompt от жизни браузерного NDJSON-запроса, чтобы сворачивание панели, reload и disconnect не вызывали `session.interrupt`.

## Результат

После валидного POST prompt выполнением владеет процессный TurnRunner. Обрыв HTTP только отписывает NDJSON. Явный Stop использует отдельный same-origin UI endpoint и admission-aware отмену по stable turn ID.

## Объём работ

- [ ] Добавить bounded process-singleton TurnRunner без live replay.
- [ ] Перевести prompt HTTP handler на runner; title preflight также использовать execution signal.
- [ ] Добавить `POST /api/opencode/session/{sessionID}/cancel` с `{turnID}` и успешным envelope `{accepted: true, turnID}`.
- [ ] Сохранить ownership, strict validation, redaction и terminal/nonAdmission semantics.
- [ ] Покрыть disconnect, dedupe, cancel/admission/terminal races тестами.
- [ ] Создать `tasks/reports/KAN-070.md`.

## Владение файлами

Разрешено:

- `packages/opencode/src/gateway.ts` и `gateway*.test.ts`;
- `packages/opencode/src/turn-runner.ts` и его тесты;
- `packages/opencode/src/types.ts`, `packages/opencode/src/index.ts`;
- `apps/web/src/server/opencode-http.ts`, `opencode-http.test.ts`;
- `apps/web/src/app/api/opencode/session/[sessionID]/cancel/route.ts`;
- `apps/web/src/app/api/opencode/session/[sessionID]/prompt/route.ts` только если требуется wiring;
- `tasks/reports/KAN-070.md`.

Запрещено:

- `packages/opencode/src/ui.tsx`, `ui.test.tsx`, `active-turn*`, drafts и другие UI-файлы;
- `apps/web/e2e/**`, shell и notes;
- `README.md`, `specs/**`, `AGENTS.md`, корневые configs/package/lock;
- чужие незакоммиченные изменения.

## Контракты и зависимости

- `request.signal` и NDJSON `cancel()` не являются execution abort.
- Execution abort доступен только явному cancel и завершению процесса.
- Cancel route: 200 success envelope с `{accepted:true, turnID}` для известного active/terminal turn; unknown/foreign — безопасная ошибка без upstream details.
- Один active turn на сессию; одинаковый turnID не создаёт второй upstream prompt.
- UI-часть восстановления выполняется независимо в KAN-071 по этому контракту.

## Критерии приёмки

- [ ] Disconnect не abort-ит execution и не вызывает inbox cancel/interrupt.
- [ ] Runner доходит до terminal без браузерного подписчика.
- [ ] Explicit cancel работает до/во время/после admission и идемпотентен.
- [ ] Terminal/unknown cancel не может остановить новый turn.
- [ ] Нет новых зависимостей, секретов или доступа MCP к БД.

## Проверки

- [ ] Focused runner/gateway/HTTP tests.
- [ ] `pnpm --filter @kanbaner/opencode typecheck`.
- [ ] Релевантный lint/format и полный typecheck затронутых пакетов.

## Риски

- Next route bundles не должны создавать независимые registry: singleton через globalThis.
- Reload до получения валидного body не может запустить prompt и не должен приводить к auto-retry.
- Живой NDJSON replay после reload не входит в объём.

## Журнал

- 2026-12-02 — Задача создана после подтверждения пользователем плана сохранения выполнения при reload; назначен server worker.
- 2026-12-02 — Worker закоммитил `edfb5a445f0bf54874d6aea9db7544ef17b7f788`; targeted tests 128/128, typecheck пакетов и lint зелёные. Задача переведена в review, запущено независимое ревью.
- 2026-12-02 — Оркестратор прогнал полный `pnpm check` на ветке: format/lint/typecheck, 160 test files / 2238 tests и production build зелёные; сохраняются 6 известных Turbopack filesystem tracing warnings.
- 2026-12-02 — Независимое ревью нашло 2 high (late admission с тем же ID, неограниченное ожидание Stop), 3 medium (retention payload, NDJSON backpressure, alias collision) и 1 low (HMR instanceof). Ветка возвращена worker на исправление до интеграции.
- 2026-12-02 — Worker закрыл findings коммитом `7d6ea72`: раздельная speculative/post-admission отмена, bounded ownership/cancel, tombstones, bounded NDJSON, alias reservation и discriminant errors. Targeted 137/137, полный `pnpm check` 160 files / 2247 tests и build зелёные. Требуется повторное ревью fixes.
- 2026-12-02 — Повторное ревью подтвердило большинство fixes, но нашло high: ownership `session.get` всё ещё висит, если Promise игнорирует signal; medium: structural guards могут вернуть подделанный upstream message без redaction; low: TTL timer на точной границе использует `>`. Ветка снова возвращена worker.
- 2026-12-02 — Коммит `38bb33c`: bounded ownership race даже для signal-ignoring Promise, нормализация structural errors с фиксированными public messages, TTL `>=`. Targeted 144/144, полный `pnpm check` 160 files / 2254 tests и build зелёные. Нужно финальное подтверждение reviewer.
- 2026-12-02 — Финальный reviewer не нашёл остаточных blocker/high/medium/low и разрешил интеграцию `edfb5a4` + `7d6ea72` + `38bb33c`.
- 2026-12-02 — Merge в `dev`: `0d0b2237ee066b96987505d1e888eb4b3724a267`. Merge queue выполнила полные format/lint/typecheck/test/build на ветке и `dev` с Vitest `--maxWorkers=4`; всё зелёное. Worktree/branch удалены, push пока не выполнялся.

## Итог

- Коммиты: `edfb5a4`, `7d6ea72`, `38bb33c`; merge в `dev`: `0d0b2237ee066b96987505d1e888eb4b3724a267`.
- Проверки: targeted 144/144; полные format/lint/typecheck/test/build зелёные после merge.
- Остаточные риски: SDK Promise, игнорирующий отмену, может оставаться в памяти процесса; cross-bundle guards проверены structural unit-тестами, не двумя фактически загруженными module instances. Live replay не входит в уровень A.
