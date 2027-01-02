# Task 5 Report — Admin bank reward import trigger, draft lineage/suggestions, and partial diagnostics

## Scope implemented
- Added authenticated `POST /api/admin/bank-reward-imports` trigger.
- Added bank draft serialization support for read-only `supersededByDraftId` (latest direct child).
- Extended admin review API status filter to include `superseded`.
- Updated admin UI to:
  - trigger bank imports (Taishin/Fubon, E.SUN shown unsupported),
  - display unconfirmed extraction suggestions,
  - display source identity/version plus predecessor/successor lineage,
  - treat superseded drafts as read-only history,
  - show `partial` run diagnostics distinctly with warning text and failed detail URL link.

## TDD evidence

### RED (before implementation)
1) Route-focused tests (new)
- Command: `cd api && npx jest src/tests/adminRoutes.test.ts --runInBand -t "bank reward import"`
- Result: **FAIL**
- Failures:
  - `bank reward import route rejects unsupported banks`: expected 400, got 404.
  - `bank reward import route runs the selected adapter and returns the persisted run`: adapter mock not called.
  - `bank reward import draft payload includes suggestions, source version fields, and successor link`: expected 200, got 400 (status filter lacked `superseded`).

2) Repository-focused successor-link test (new)
- Command: `cd api && npx jest src/tests/promotionImportRepository.test.ts --runInBand -t "successor id"`
- Result: **FAIL**
- Failure:
  - expected predecessor draft to include `supersededByDraftId`, field missing.

### GREEN (after implementation)
1) Route-focused tests
- Command: `cd api && npx jest src/tests/adminRoutes.test.ts --runInBand -t "bank reward import"`
- Result: **PASS (5 passed)**

2) Repository-focused successor-link test
- Command: `cd api && npx jest src/tests/promotionImportRepository.test.ts --runInBand -t "successor id"`
- Result: **PASS (1 passed)**

## Required validation outputs
- `cd api && npx jest src/tests/adminRoutes.test.ts --runInBand -t "bank reward import"` ✅ PASS
- `cd .. && node --check web/admin.js` ✅ PASS
- `npm run test:api` ✅ PASS (23 suites, 219 tests)
- `npm run build --workspace api` ✅ PASS
- `node --check web/admin.js` ✅ PASS

## Files changed
- `api/src/routes/admin.ts`
- `api/src/tests/adminRoutes.test.ts`
- `api/src/repositories/promotionImportRepository.ts`
- `api/src/repositories/types.ts`
- `api/src/tests/promotionImportRepository.test.ts`
- `web/admin.html`
- `web/admin.js`
- `web/styles.css`

## Ruled repository/type/test extension delivered
- Repository: selected `supersededByDrafts` relation in `promotionImportRepository` and exposed latest direct child as `supersededByDraftId`.
- Type: added `supersededByDraftId?: number | null` to `PromotionDraftRecord`.
- Test: added focused persistence test proving predecessor returns successor ID (`returns direct successor id on superseded bank draft lineage`).

## Self-review
- Routes remain thin; import orchestration remains in `runBankRewardImport`; persistence logic remains in repository.
- Admin trigger is still protected by existing admin middleware (401 without key).
- Route tests mock adapter/service path and do not fetch live bank sources.
- UI escapes all dynamic content and keeps suggestions clearly unconfirmed; suggestions do not populate confirmed merchant/card/issuer/network selections.
- Superseded drafts are displayed read-only for review history.
- Partial runs are visually distinct and diagnostics preserve warning text + failed detail URL.
- Existing wallet import flows/endpoints were not modified.

## Concerns
- Lineage display currently shows predecessor/successor IDs as read-only references in metadata; there is no cross-filter jump action. This satisfies read-only linkage display/history requirements but could be enhanced later for direct navigation.
