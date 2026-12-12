# Bank Merchant Reward Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import Taishin, E.SUN, and Fubon card-specific merchant offers into the existing administrator review flow and make approved offers recommendable only for their confirmed eligibility.

**Architecture:** Add bank-specific official-page adapters that emit individual offer candidates and source diagnostics, then reuse the existing promotion draft, review, and recommendation domain. Give each source offer a stable identity and content version so unchanged imports are idempotent and changed versions require review; on approval, replace the previous active promotion atomically.

**Tech Stack:** Express, TypeScript, Prisma, SQLite in tests, Jest/Supertest, dependency-free HTML/CSS/JavaScript.

**Spec:** `.specify/specs/003-bank-merchant-rewards/spec.md`

## Global Constraints

- Imports are administrator-triggered; scheduled imports are outside this phase.
- Imported fields remain suggestions until administrator approval.
- Only permitted public official bank sources may be used; access controls MUST NOT be bypassed.
- Reimporting unchanged offers MUST NOT create duplicates, reopen rejected offers, or overwrite administrator-reviewed fields.
- Material source changes MUST be reviewed and MUST NOT silently alter previously published promotions.
- Recommendations MUST respect confirmed merchant, card or issuer, network, date, and amount eligibility.
- Unverified registration, quota, and similar conditions MUST be shown with the official source; recommendations MUST NOT imply those conditions have been verified.
- Offers MUST be displayed separately and MUST NOT be automatically added together when stacking is unknown.
- General domestic and overseas card rewards are deferred to a separate phase.
- API changes MUST keep routes thin, business rules in services, and persistence in repositories.
- Tests MUST use the isolated SQLite test database; local database files and secrets MUST NOT be committed.
- Every implementation commit MUST include `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.
- Follow TDD: observe focused tests fail before behavior changes; run `npm run test:api`, `npm run build --workspace api`, and `node --check web/admin.js` before review.

---

## File Map

| File | Responsibility |
|---|---|
| `.specify/specs/003-bank-merchant-rewards/sources.md` | Evidence-backed list of official offer pages, supported extraction boundaries, and unsupported pages for the three target banks. |
| `api/src/importers/bankRewardTypes.ts` | Bank source identifiers, extracted suggestion types, partial-import diagnostics, and the bank-reward adapter interface. |
| `api/src/importers/taishinRewardImporter.ts` | Taishin official list/detail-page discovery and offer extraction when Task 1 confirms a supported source. |
| `api/src/importers/esunRewardImporter.ts` | E.SUN official list/detail-page discovery and offer extraction when Task 1 confirms a supported source. |
| `api/src/importers/fubonRewardImporter.ts` | Fubon official list/detail-page discovery and offer extraction when Task 1 confirms a supported source. |
| `api/src/importers/bankRewardShared.ts` | Shared host/path validation, safe page fetching, text cleanup, candidate identity/version hashing, and date/benefit parsing helpers. |
| `api/src/importers/bankRewards.ts` | Select a supported bank adapter and reject unknown bank identifiers. |
| `api/src/tests/fixtures/bankRewards/` | Small, sanitized HTML fragments sufficient to test each supported page shape. |
| `api/src/tests/bankRewardImporters.test.ts` | Adapter extraction, host/path restrictions, identity stability, and page failure tests. |
| `api/prisma/schema.prisma` | Add source identity/version lineage, extraction suggestions, and active-promotion state while preserving existing records. |
| `api/src/repositories/types.ts` | Extend import source/status and imported/review draft types. |
| `api/src/repositories/promotionImportRepository.ts` | Persist new offer versions, keep reviewer fields, supersede pending versions, and atomically replace an earlier published promotion. |
| `api/src/tests/promotionImportRepository.test.ts` | Version idempotency, reviewer-field preservation, supersession, and transactional publication tests. |
| `api/src/services/bankRewardImportService.ts` | Execute one bank import, persist candidates, record partial-page warnings, and finalize/fail the run. |
| `api/src/tests/bankRewardImportService.test.ts` | Completed/partial/failed run behavior and candidate accounting. |
| `api/src/scripts/importBankRewards.ts` | Parse `--bank <taishin|esun|fubon>` and run a bank import. |
| `api/package.json` | Add the `import:bank-rewards` command. |
| `api/src/routes/admin.ts` | Serialize new draft/run data and validate review/publish requests using existing authenticated routes. |
| `api/src/tests/adminRoutes.test.ts` | Auth, invalid scope, revised draft display/publish, and failure status coverage. |
| `web/admin.html` | Add the bank selector and manual import control to the existing imported promotions section. |
| `web/admin.js` | Run imports, show partial run diagnostics and extracted suggestions, identify superseded drafts, and preserve separate offer results. |
| `web/styles.css` | Style the bank import control and source-version/suggestion notices. |
| `api/src/repositories/promotionRepository.ts` | Return active promotions only to recommendation logic. |
| `api/src/tests/recommendationService.test.ts` | Verify changed promotions replace old versions only after approval and that offers remain separate. |
| `README.md` | Document bank coverage, import command, review flow, limits, and deferred general/overseas rewards. |

Keep adapter parsing and persistence separate. Do not copy entire bank pages into the repository; fixtures should contain only short representative markup needed to exercise a parser.

## Interfaces

The bank-only contract for Task 3 is separate from the existing LINE Pay/JKO Pay/iPASS Money adapter contract:

```ts
export type BankRewardSource = 'taishin' | 'esun' | 'fubon';

export type BankRewardSuggestions = {
  merchantNames: string[];
  issuerNames: string[];
  cardNames: string[];
  networkNames: string[];
};

export type BankRewardCandidate = ImportedPromotionCandidate & {
  sourceIdentity: string;
  sourceVersion: string;
  suggestions: BankRewardSuggestions;
};

export type BankRewardImportResult = {
  candidates: BankRewardCandidate[];
  warnings: Array<{ sourceUrl: string; message: string }>;
};

export type BankRewardSourceAdapter = {
  bank: BankRewardSource;
  import(): Promise<BankRewardImportResult>;
};
```

`sourceIdentity` identifies one offer across captures (canonical detail URL plus a stable activity identifier/title when a page contains several offers). `sourceVersion` is a deterministic hash of normalized offer-specific content and parsed values, not the entire page HTML. Store a unique `sourceFingerprint` derived from bank + source identity + version. A repeated version finds the same draft; a material change creates a linked review version.

---

### Task 1: Verify Official Offer Sources and Capture Minimal Fixtures

**Files:**
- Create: `.specify/specs/003-bank-merchant-rewards/sources.md`
- Create when a source is supported: `api/src/tests/fixtures/bankRewards/<bank>-list.html`
- Create when a source is supported: `api/src/tests/fixtures/bankRewards/<bank>-offer.html`

- [ ] **Step 1: Probe each bank's publicly reachable official offer landing pages**

Use ordinary HTTPS requests with an identifiable user agent and a 30-second timeout. Start from official bank navigation and card pages; record the exact list URL, detail URL pattern, hostname, and the visible offer link structure. Do not use a private/unpublished endpoint, execute page scripts, or work around WAF/CAPTCHA/access controls.

- [ ] **Step 2: Record support decisions and evidence**

For each bank, record tested URLs, HTTP/result status, whether one detail page can contain multiple offers, where title/content/dates/benefit terms appear, and the last checked date. Mark inaccessible or unreliable sources unsupported instead of promising coverage.

- [ ] **Step 3: Save only minimal parser fixtures**

For each supported source, create representative short markup with one ordinary offer and, where available, a second offer on the same detail page. Preserve the relevant element names/classes and text; remove navigation, unrelated activity text, tracking values, and personal data. Do not create empty or invented fixtures for an unsupported source.

- [ ] **Step 4: Manually verify the fixture evidence**

For each fixture, compare its offer text and official URL to the live official source. Confirm the fixture includes no full-page copy and that all three bank decisions in `sources.md` are explicit.

**Deliverable:** An evidence-backed source list and small fixtures. A bank without a reliably accessible official source is explicitly unsupported in this phase.

---

### Task 2: Add Versioned Offer Identity and Safe Promotion Supersession

**Files:**
- Modify: `api/prisma/schema.prisma`
- Modify: `api/src/repositories/types.ts`
- Modify: `api/src/repositories/promotionImportRepository.ts`
- Test: `api/src/tests/promotionImportRepository.test.ts`

**Interfaces:**
- Produce `upsertBankRewardDraft(input): Promise<PromotionDraftRecord>` in `promotionImportRepository.ts`.
- Define `PromotionDraftSuggestions` and `BankRewardDraftInput` in `api/src/repositories/types.ts`; the latter combines existing imported promotion fields with `sourceIdentity`, `sourceVersion`, and typed suggestions. Task 3 maps `BankRewardCandidate` into this persistence input.
- Add nullable `sourceIdentity`, `sourceVersion`, and `supersedesDraftId` with a self-relation on `PromotionDraft`; add `active Boolean @default(true)` to `Promotion`.
- Add nullable `extractionSuggestions String?` to `PromotionDraft`, storing JSON text with the adapter's suggested merchant, issuer, card, and network names. Expose a typed `suggestions` object from `PromotionDraftRecord`.
- Add `superseded` to `PromotionDraftStatus`; retain the existing `sourceFingerprint @unique` invariant.

- [ ] **Step 1: Write repository tests for identical and changed source versions**

Cover: identical `sourceFingerprint` returns the existing draft; a changed version with the same identity creates exactly one new pending draft; repeating that changed version creates no third draft; a changed pending draft is marked `superseded`; a prior rejected version stays rejected; a prior published promotion stays active until its change is published; a bank draft with neither a confirmed card nor issuer scope cannot publish.

- [ ] **Step 2: Run the targeted tests and verify the missing behavior**

Run: `cd api && npx jest src/tests/promotionImportRepository.test.ts --runInBand`

Expected: FAIL because the bank-reward upsert and version lineage do not exist.

- [ ] **Step 3: Write reviewer-field preservation tests**

Set merchant/card/issuer/network scope and manually reviewed benefit/date fields on a pending version. Import a different source version and assert the old draft's reviewed values remain intact and read-only as `superseded`; assert the new version is pending and carries its own source suggestions.

- [ ] **Step 4: Add additive schema fields and generated Prisma client support**

Add the nullable version and self-relation fields to `PromotionDraft` and `active` to `Promotion`. Do not alter or delete existing data, and do not commit a SQLite database. Run `npm run db:generate --workspace api`.

- [ ] **Step 5: Implement transactional version upsert**

Implement `upsertBankRewardDraft(input)` with this order:
1. Find exact `sourceFingerprint`; if found, refresh only source/parsed fields using the existing reviewed-field reset rules.
2. Otherwise find the latest draft for `(source, sourceIdentity)`.
3. Create a new draft linked by `supersedesDraftId` and persist its typed extraction suggestions as JSON text.
4. If the previous version is pending, mark it `superseded` in the same transaction; leave published/rejected drafts and published promotions unchanged.
5. On a uniqueness race, reload by `sourceFingerprint` and return the winner rather than creating a duplicate.
6. During bank-draft publication validation, require a merchant origin and at least one confirmed card or issuer; reject outlet-only or unrestricted scopes. When card IDs and issuer IDs are both selected, require each card to belong to a selected issuer. When cards and payment networks are selected, require every selected card to support at least one selected network. Keep wallet-promotion validation unchanged.

- [ ] **Step 6: Run repository tests and type-check**

Run: `cd api && npx jest src/tests/promotionImportRepository.test.ts --runInBand && npx tsc -p . --noEmit`

Expected: PASS with no duplicate versions and no reviewer-field loss.

- [ ] **Step 7: Commit the data lifecycle**

```bash
git add api/prisma/schema.prisma api/src/repositories/types.ts api/src/repositories/promotionImportRepository.ts api/src/tests/promotionImportRepository.test.ts
git commit -m "feat(api): version imported bank reward drafts" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Implement Conservative Bank Offer Adapters

**Files:**
- Create: `api/src/importers/bankRewardTypes.ts`
- Create: `api/src/importers/bankRewardShared.ts`
- Create: `api/src/importers/taishinRewardImporter.ts`
- Create: `api/src/importers/esunRewardImporter.ts`
- Create: `api/src/importers/fubonRewardImporter.ts`
- Create: `api/src/importers/bankRewards.ts`
- Create: `api/src/tests/bankRewardImporters.test.ts`
- Use: `api/src/tests/fixtures/bankRewards/`

**Interfaces:**
- Each source confirmed as supported exports `createTaishinRewardImporter(fetchPage?)`, `createEsunRewardImporter(fetchPage?)`, or `createFubonRewardImporter(fetchPage?)`, returning `BankRewardSourceAdapter`.
- `getBankRewardSourceAdapter(bank: string): BankRewardSourceAdapter` rejects unknown or documented-unsupported banks with `RepositoryValidationError` and the reason recorded in `sources.md`.
- Each adapter returns `BankRewardImportResult`; page-level failures are warnings, but failure to load or recognize the bank's listing page is a thrown error.

- [ ] **Step 1: Write table-driven adapter tests against the Task 1 fixtures**

For each supported bank, test list-to-detail extraction, one draft per recognizable offer, extraction suggestions (merchant/issuer/card/network names), source URL and content capture, and parsed benefit/threshold/date fields only when explicitly represented in the fixture. Add a registry test that documented-unsupported banks are rejected with their recorded reason.

- [ ] **Step 2: Add failure and safety tests**

Assert an unrecognized list layout fails visibly, one failed detail URL produces a warning while other offers are retained, non-HTTPS/off-host/disallowed paths are never fetched, and no card/merchant name is inferred from unrelated navigation or generic terms.

- [ ] **Step 3: Run adapter tests and verify they fail**

Run: `cd api && npx jest src/tests/bankRewardImporters.test.ts --runInBand`

Expected: FAIL because the bank adapters and their interfaces are not implemented.

- [ ] **Step 4: Implement only parsers justified by the fixtures**

Use per-bank list/detail selectors established in `sources.md`; share only safe host/path validation, HTML text cleanup, stable identity/version hashing, and conservative parsers. Keep raw source text and official URL. Never turn ambiguous titles, maximum advertised percentages, registration requirements, or quota claims into confirmed review fields.

- [ ] **Step 5: Make identity stable per activity and version-sensitive per change**

For each offer, derive `sourceIdentity` from its canonical official detail URL and stable activity key/title. Derive `sourceVersion` from normalized offer-specific text and parsed fields, excluding unrelated page chrome. Derive `sourceFingerprint` from bank + identity + version. Add tests proving a whitespace-only change does not create a new version while a changed benefit/date does.

- [ ] **Step 6: Run adapter tests and TypeScript check**

Run: `cd api && npx jest src/tests/bankRewardImporters.test.ts --runInBand && npx tsc -p . --noEmit`

Expected: PASS; inaccessible/unsupported real sources remain documented, not bypassed.

- [ ] **Step 7: Commit the adapters**

```bash
git add api/src/importers api/src/tests/bankRewardImporters.test.ts api/src/tests/fixtures/bankRewards
git commit -m "feat(api): add bank merchant reward adapters" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Run Bank Imports and Surface Partial Results

**Files:**
- Modify: `api/prisma/schema.prisma`
- Modify: `api/src/repositories/types.ts`
- Modify: `api/src/repositories/promotionImportRepository.ts`
- Create: `api/src/services/bankRewardImportService.ts`
- Create: `api/src/scripts/importBankRewards.ts`
- Modify: `api/package.json`
- Create: `api/src/tests/bankRewardImportService.test.ts`
- Create: `api/src/tests/bankRewardImportCli.test.ts`

**Interfaces:**
- Bank run sources are `bank-taishin`, `bank-esun`, and `bank-fubon`, distinct from existing wallet import sources.
- `runBankRewardImport(adapter: BankRewardSourceAdapter): Promise<ImportRunRecord>` persists candidates via `upsertBankRewardDraft`, records page warnings, and finalizes a run as `completed`, `partial`, or `failed`.
- CLI: `npm run import:bank-rewards -- --bank taishin|esun|fubon`.

- [ ] **Step 1: Write service tests for completed, partial, and failed runs**

Assert completed runs count drafts; partial runs retain successful candidates and expose failed detail URLs/messages; a list-page/adapter failure marks the run failed, records the error, and rethrows; imported candidates are never published.

- [ ] **Step 2: Write CLI parsing tests**

Accept exactly one `--bank` argument with one of `taishin`, `esun`, or `fubon`; reject missing, extra, and unsupported values with a non-zero CLI result and explicit message.

- [ ] **Step 3: Run targeted tests to verify failure**

Run: `cd api && npx jest src/tests/bankRewardImportService.test.ts src/tests/bankRewardImportCli.test.ts --runInBand`

Expected: FAIL because service, CLI, and partial status do not exist.

- [ ] **Step 4: Add run status/source support**

Extend `ImportSource`/`ImportRunStatus` with the bank source names and `partial`; retain `errorMessage` for concise source-specific diagnostics. Update run serialization and existing status guards without changing wallet importer behavior.

- [ ] **Step 5: Implement the service and CLI**

Create one ImportRun per bank command. Persist successful page candidates even when other detail pages fail, attach warnings to the run, and mark partial when candidates and page warnings coexist. Fail when the listing page cannot be parsed; accept a recognized empty campaign list as a completed zero-draft run. Keep all routes and Prisma calls out of the CLI.

- [ ] **Step 6: Add the workspace command and run tests**

Add `"import:bank-rewards": "ts-node src/scripts/importBankRewards.ts"` to `api/package.json`. Run:

```bash
cd api && npx jest src/tests/bankRewardImportService.test.ts src/tests/bankRewardImportCli.test.ts src/tests/promotionImportService.test.ts --runInBand && npx tsc -p . --noEmit
```

Expected: bank tests pass and existing wallet-import tests remain unchanged.

- [ ] **Step 7: Commit the import runtime**

```bash
git add api/prisma/schema.prisma api/src/repositories api/src/services/bankRewardImportService.ts api/src/scripts/importBankRewards.ts api/src/tests/bankRewardImportService.test.ts api/src/tests/bankRewardImportCli.test.ts api/package.json
git commit -m "feat(api): run bank merchant reward imports" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5: Review Suggestions, Import Diagnostics, and Offer Versions in Admin

**Files:**
- Modify: `api/src/routes/admin.ts`
- Modify: `api/src/tests/adminRoutes.test.ts`
- Modify: `web/admin.html`
- Modify: `web/admin.js`
- Modify: `web/styles.css`

**Interfaces:**
- Add an authenticated admin action that triggers the selected bank import and returns the persisted run.
- Promotion draft serialization decodes `extractionSuggestions` into `suggestions` and includes `sourceIdentity`, `sourceVersion`, `supersedesDraftId`, and a read-only `supersededByDraftId` when applicable.
- Existing PATCH/reject/reopen/publish endpoints remain the review contract.

- [ ] **Step 1: Write admin API tests**

Cover missing admin key (401), unsupported bank (400), valid import action (200 with the completed run), draft suggestions and version links in GET results, and run diagnostics returned after partial imports. Use mocked adapters; route tests must not fetch live banks.

- [ ] **Step 2: Run route tests to verify failure**

Run: `cd api && npx jest src/tests/adminRoutes.test.ts --runInBand -t "bank reward import"`

Expected: FAIL because the admin trigger and serialized fields are missing.

- [ ] **Step 3: Add the protected import trigger**

Implement `POST /api/admin/bank-reward-imports` with `{ bank }`; validate the exact three identifiers, call the bank reward service, and serialize domain errors explicitly. Do not perform network work as an unprotected GET.

- [ ] **Step 4: Display suggestions and lineage**

Add a bank selector and explicit “Import offers” action beside existing import runs. Render extracted merchant/issuer/card/network names as suggestions, never as confirmed selections. Show source evidence and original URL; label a draft as a changed version and link its predecessor. Render `superseded` drafts read-only with their review history.

- [ ] **Step 5: Display partial diagnostics**

Render `partial` distinctly from `completed` and `failed`; display the run's source-specific warning text and failed detail URL. Add `superseded` to the status filter so prior reviewed drafts can be inspected. Preserve existing wallet import controls and filters.

- [ ] **Step 6: Run route and frontend checks**

Run:

```bash
cd api && npx jest src/tests/adminRoutes.test.ts --runInBand -t "bank reward import"
cd .. && node --check web/admin.js
```

Expected: PASS; a user can distinguish extracted suggestions from approved catalog values.

- [ ] **Step 7: Commit Admin review support**

```bash
git add api/src/routes/admin.ts api/src/tests/adminRoutes.test.ts web/admin.html web/admin.js web/styles.css
git commit -m "feat(web): review imported bank merchant offers" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6: Atomically Replace Published Versions and Recommend Only Active Offers

**Files:**
- Modify: `api/prisma/schema.prisma`
- Modify: `api/src/repositories/promotionImportRepository.ts`
- Modify: `api/src/repositories/promotionRepository.ts`
- Modify: `api/src/services/recommendationService.ts`
- Modify: `api/src/tests/promotionImportRepository.test.ts`
- Modify: `api/src/tests/recommendationService.test.ts`
- Modify: `web/app.js`

**Interfaces:**
- `Promotion.active` defaults to `true` for existing and newly published offers.
- `listPromotions()` returns only active promotions.
- Publishing a revised draft deactivates the currently active promotion in its `supersedesDraftId` ancestry and creates the replacement in one transaction.

- [ ] **Step 1: Write publish-version tests**

Publish version 1, create version 2 from changed source, and assert version 1 remains active while version 2 is pending. Reject version 2 and assert version 1 remains active. Create and publish version 3 and assert exactly version 3 is active and only its benefit/scope is used for recommendations.

- [ ] **Step 2: Write recommendation and presentation tests**

Assert inactive promotions never appear; active offers still require merchant/payment acceptance, card/issuer/network scope, amount, and date; two active eligible offers remain separate recommendations and their values are not summed; each result includes its reviewer note and official source URL.

- [ ] **Step 3: Run targeted tests to verify failure**

Run: `cd api && npx jest src/tests/promotionImportRepository.test.ts src/tests/recommendationService.test.ts --runInBand`

Expected: FAIL because promotions currently have no active-version behavior.

- [ ] **Step 4: Implement atomic replacement**

Inside the existing transaction that publishes a draft, traverse its `supersedesDraftId` chain, deactivate any active promotion linked to an ancestor, create the new promotion active, and mark the new draft published. If any validation or database write fails, leave the prior promotion active and the new draft pending.

- [ ] **Step 5: Filter recommendations by active status**

Add `where: { active: true }` to the canonical promotion repository query. Keep existing merchant, acceptance, network, card/issuer, date, branch/outlet, and amount filters intact. Do not combine benefits or treat registration/quota as verified.

- [ ] **Step 6: Verify source and caveat display**

Confirm the public result card displays each promotion's source link and `promotionNote` separately. Update `web/app.js` only if an existing result path omits either field; do not introduce new stacking calculations.

- [ ] **Step 7: Run focused tests and commit**

Run: `cd api && npx jest src/tests/promotionImportRepository.test.ts src/tests/recommendationService.test.ts --runInBand && npx tsc -p . --noEmit && cd .. && node --check web/app.js`

Commit:

```bash
git add api/prisma/schema.prisma api/src/repositories/promotionImportRepository.ts api/src/repositories/promotionRepository.ts api/src/services/recommendationService.ts api/src/tests/promotionImportRepository.test.ts api/src/tests/recommendationService.test.ts web/app.js
git commit -m "feat(api): supersede changed bank promotions safely" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 7: Document Coverage and Complete Acceptance Verification

**Files:**
- Modify: `README.md`
- Modify: `.specify/specs/003-bank-merchant-rewards/sources.md`
- Test: `api/src/tests/bankRewardImporters.test.ts`
- Test: `api/src/tests/bankRewardImportService.test.ts`
- Test: `api/src/tests/promotionImportRepository.test.ts`
- Test: `api/src/tests/recommendationService.test.ts`

- [ ] **Step 1: Document the operator workflow**

Document the exact import command, supported official pages per bank, unsupported pages and reasons, administrator review requirements, version replacement behavior, partial-run diagnostics, registration/quota caveats, and the fact that general/overseas rewards are deferred.

- [ ] **Step 2: Verify spec-to-test coverage**

Map FR-001–FR-014 to the source fixtures, importer/service/repository/route/recommendation tests. Add a focused test for any requirement lacking a direct assertion; do not replace behavior tests with constant checks.

- [ ] **Step 3: Run complete required checks**

Run:

```bash
npm run test:api
npm run build --workspace api
node --check web/app.js && node --check web/admin.js
```

Expected: all tests pass, API TypeScript build succeeds, and both browser scripts parse.

- [ ] **Step 4: Verify repository hygiene**

Run `git status --short` and confirm no `.env`, SQLite database, generated database file, or full bank-page dump is staged.

- [ ] **Step 5: Commit documentation and verification fixes**

```bash
git add README.md .specify/specs/003-bank-merchant-rewards/sources.md api/src/tests
git commit -m "docs: document bank merchant reward import coverage" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

## Spec Coverage Review

| Spec requirement | Planned task |
|---|---|
| FR-001, FR-013: supported official sources and no access-control bypass | Task 1 and Task 3 |
| FR-002–FR-004: per-offer drafts, evidence, suggestions, untrusted extraction | Tasks 1, 3, 5 |
| FR-005–FR-006: authenticated review and publication validation | Tasks 5, 6 |
| FR-007–FR-008: idempotency, reviewer data preservation, version review | Tasks 2, 4, 6 |
| FR-009: explicit failed/partial runs and preserved data | Tasks 3, 4, 5 |
| FR-010–FR-012: eligible recommendations, caveats, no automatic stacking | Tasks 6, 7 |
| FR-014: on-demand import only | Task 4 |
| SC-001–SC-006 | Tasks 1–7 |

## Self-Review

- All fourteen functional requirements and six success criteria map to a task.
- No schema change requires deleting existing records; new version lineage is nullable and published promotions default active.
- Existing wallet promotion imports keep their adapter and CLI behavior; bank imports use a separate adapter and command.
- A new version does not change a published promotion until explicit publication. Rejecting a change leaves the prior active promotion untouched.
- Exact source selectors are intentionally determined from Task 1's live official-source evidence before parser implementation; unsupported sources are explicitly documented rather than filled with guessed selectors.
