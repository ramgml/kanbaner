---
id: KAN-074
title: Сохранение active turn при раннем abort навигации
status: done
stage: 8
priority: high
owner: worker-navigation
blocked_by: []
branch: fix/kan-074-opencode-reload-navigation-race
worktree: .worktrees/kan-074-opencode-reload-navigation-race
created: 2026-12-02
updated: 2026-12-03
specs:
  - specs/product-mvp.md
  - specs/architecture.md
  - specs/technology-stack.md
---

# KAN-074 — Сохранение active turn при раннем abort навигации

## Цель

Устранить гонку Chromium, при которой prompt fetch abort-ится до `pagehide`/React unmount и active-turn запись удаляется до reload.

## Результат

При reload active record гарантированно переживает ранний abort, recovery и Stop появляются после загрузки; отменённая навигация и bfcache не регрессируют.

## Объём работ

- [x] Воспроизвести и исправить порядок `beforeunload/pagehide → fetch abort → unmount` без бессрочной unloading-защёлки.
- [x] Сохранить отсутствие auto-poll для обычного live unconfirmed и отсутствие повторного prompt.
- [x] Добавить unit для раннего abort и cancelled navigation; усилить существующие production E2E.
- [x] Создать `tasks/reports/KAN-074.md`.

## Владение файлами

Разрешено:

- `packages/opencode/src/ui.tsx`, `ui.test.tsx`;
- `apps/web/e2e/opencode.spec.ts`;
- `tasks/reports/KAN-074.md`.

Запрещено:

- server/gateway/TurnRunner/types;
- cards/notes/shell и другие E2E;
- README/specs/AGENTS/package/config/lock;
- чужие изменения.

## Контракты и зависимости

- Текущий `dev` содержит KAN-070/071 и их cancel/status contracts.
- Разрешено вернуть `beforeunload` только с тем же bounded reset, что и `pagehide`; это нужно для abort до фактического pagehide.
- Любой explicit Stop сохраняет per-turn identity и terminal guards.

## Критерии приёмки

- [x] Интегрированные `reload во время running` и `Stop после reload` стабильно проходят повторно.
- [x] Отменённый beforeunload не подавляет последующие реальные ошибки после timeout.
- [x] `pagehide → abort → pageshow(persisted)` восстанавливается без POST.
- [x] Нет late state/storage writes после unmount или нового turn.

## Проверки

- [x] Полные active-turn/UI unit.
- [x] Весь OpenCode E2E и повтор двух reload-сценариев.
- [x] Полный `pnpm check`.

## Риски

- Событийный порядок браузера требует production Chromium, одного jsdom недостаточно.
- Обычный unconfirmed не должен начать auto-poll в той же живой вкладке.

## Журнал

- 2026-12-02 — После merge KAN-070/071 интегрированный прогон дал 33/35: оба reload-сценария не имели active recovery. Trace показал `ERR_ABORTED` prompt, затем catalog+GET session без status query. Назначен navigation worker.
- 2026-12-02 — Коммит `875d3356ba9b76509ea696cde61faf2a4b77bd37`: диагностика подтвердила abort между beforeunload и pagehide; ранний bounded marker + recheck сохраняют запись. Unit 146/146, OpenCode E2E 33/33, repeat reload 6/6, полный `pnpm check` 161 files / 2293 tests и build зелёные. Задача в review.
- 2026-12-03 — Reviewer разрешил интеграцию: blocker/high/medium нет. Low: таймер отложенного recheck после unmount и смены turn явно не прокручен в unit, хотя production guards подтверждены кодом.
- 2026-12-03 — Merge в `dev`: `e8151d55504059eeebcbd172d977f972284c555d`. Merge queue повторно выполнила format/lint/typecheck/test/build на ветке и `dev`; всё зелёное. Worktree и branch удалены, push пока не выполнялся.
- 2026-12-03 — На интегрированном `dev` production E2E `opencode.spec.ts` + `notes-emoji.spec.ts`: 35/35, включая оба reload/Stop-сценария и emoji picker.
- 2026-12-03 — Финальный чистый snapshot всей очереди `ffcfd3f`: полный `pnpm check` 164 files / 2326 tests, imports/SQLite/composition и production Playwright 186/186 зелёные.

## Итог

- Коммит реализации: `875d3356ba9b76509ea696cde61faf2a4b77bd37`; merge в `dev`: `e8151d55504059eeebcbd172d977f972284c555d`.
- Проверки: unit 146/146, OpenCode E2E 33/33, повтор reload-сценариев 6/6; полные format/lint/typecheck/test/build после merge зелёные.
- Остаточные риски: `beforeunload` не является абсолютной гарантией для гипотетического abort до события; настоящий browser bfcache E2E не покрыт. Unit не прокручивает отложенный recheck после unmount/нового turn, но generation/mounted guards подтверждены ревью.
