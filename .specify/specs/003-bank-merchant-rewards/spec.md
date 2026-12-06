# Feature Specification: Bank Card Merchant Reward Import

**Feature Branch**: `feature/bank-reward-import`

**Created**: 2026-12-06

**Status**: Draft, awaiting review

**Input**: Import card-specific merchant offers from Taishin Bank, E.SUN Bank,
and Taipei Fubon Bank for administrator review and card-aware recommendations.

## Scope and Phasing

This specification covers the first phase: merchant-specific credit-card
offers. The second phase will separately specify general domestic and overseas
card rewards, including transaction geography, dual-currency cards, caps, and
interactions between rewards. This specification does not assume those rewards
are stackable or implement their calculation.

The three banks are the initial target sources. Their official promotion pages
must be assessed individually before implementation; coverage must be reported
honestly when pages are unavailable or cannot be reliably extracted. Access
controls must not be bypassed.

## User Scenarios & Testing

### User Story 1 - Import bank merchant offers for review (Priority: P1)

An administrator initiates an import from a supported bank. Recognizable
individual merchant offers become separate reviewable drafts with their
official source and captured content. Missing or uncertain fields remain for
the administrator to resolve.

**Independent Test**: Import a saved official-page sample containing multiple
offers and verify distinct drafts, source evidence, and incomplete fields.

**Acceptance Scenarios**:

1. **Given** a page containing two distinct merchant offers, **When** it is
   imported, **Then** each offer has a separate draft linked to the source.
2. **Given** an offer with an unknown card or missing benefit or dates, **When**
   it is imported, **Then** the uncertainty is visible and the draft cannot be
   published until the administrator resolves the required fields.
3. **Given** an unreadable page or unrecognized layout, **When** it is
   imported, **Then** the run reports the affected source and failure without
   deleting existing data or silently treating the failure as success.

### User Story 2 - Review and publish an offer (Priority: P1)

The administrator reviews the source text and confirms the merchant,
applicable cards or issuer, network where relevant, benefit, threshold, dates,
and limitations. Only a valid, explicitly approved offer enters the catalog.

**Independent Test**: Review an imported offer, publish it, and verify that
the resulting promotion retains the confirmed scope and source attribution.

**Acceptance Scenarios**:

1. **Given** an unresolved card reference, **When** publication is attempted,
   **Then** publication fails and the draft remains available for correction.
2. **Given** an offer limited to a particular network of a multi-network card,
   **When** it is reviewed and published, **Then** its selected network and
   card scope are retained.
3. **Given** an offer applying to an issuer's cards rather than specific named
   cards, **When** the administrator confirms that issuer scope, **Then** the
   published offer retains the issuer restriction.

### User Story 3 - Refresh safely and diagnose imports (Priority: P1)

An administrator can repeat an import without duplicating an unchanged offer
or losing reviewed work. Source changes to a published offer are presented for
review instead of silently changing the published promotion.

**Independent Test**: Reimport an unchanged offer, then import a changed
version and verify the existing published offer remains untouched while the
change is reviewable.

**Acceptance Scenarios**:

1. **Given** a pending draft with manually reviewed fields, **When** it is
   imported again, **Then** those fields are not overwritten.
2. **Given** an unchanged published or rejected offer, **When** it is imported
   again, **Then** it is not duplicated or reopened.
3. **Given** a materially changed published offer, **When** it is imported,
   **Then** a reviewable change is presented and the published offer is not
   modified until an administrator explicitly approves the change.
4. **Given** one source fails while another succeeds, **When** the run
   finishes, **Then** its outcome identifies the affected sources and does not
   present a partial result as a complete success.

### User Story 4 - Receive card-aware recommendations (Priority: P1)

A shopper sees an applicable published merchant offer for a matching card,
with its benefit and conditions. Unverified conditions are visible rather
than presented as fulfilled.

**Independent Test**: Publish a card-limited offer and request recommendations
for matching and nonmatching cards, dates, merchants, and networks.

**Acceptance Scenarios**:

1. **Given** a card-limited offer, **When** recommendations are generated,
   **Then** the offer appears only for eligible cards, merchants, networks,
   dates, and purchase amounts.
2. **Given** an offer requiring registration or having limited quota,
   **When** it is displayed, **Then** the condition and official source are
   visible and eligibility is not represented as confirmed.
3. **Given** multiple offers whose stacking is not established, **When**
   recommendations are displayed, **Then** the offers are shown separately
   and their benefits are not automatically added together.

### Edge Cases

- Several offers share one URL or similar titles; a stable source identity must
  distinguish them without duplicating an unchanged offer.
- An offer refers to a card not yet in the catalog or to an ambiguous card
  name; administrators must resolve it explicitly.
- An offer applies to all cards of an issuer, one card, or one network of a
  multi-network card; these scopes must not be conflated.
- Maximum advertised rewards, tiered benefits, registration, caps, and quota
  limits must not be treated as unconditional verified rewards.
- A source page disappears, changes layout, or becomes inaccessible; existing
  published offers and unrelated drafts remain intact.
- A rejected offer changes materially; the change must be reviewable without
  silently reopening the previously rejected version.
- A published offer's source changes again before its change is reviewed;
  repeated imports must not create duplicate change reviews.

## Requirements

### Functional Requirements

- **FR-001**: The system MUST support administrator-triggered imports from
  feasible official Taishin, E.SUN, and Taipei Fubon merchant-offer sources.
  Source availability and supported page coverage MUST be reported.
- **FR-002**: The system MUST create one reviewable draft per identifiable
  merchant offer, even when multiple offers share a page.
- **FR-003**: Each draft MUST retain its bank, official source URL, captured
  source content, fetch time, and source identity for review and deduplication.
- **FR-004**: Extracted merchants, cards, issuers, networks, benefit values,
  dates, thresholds, and conditions MUST be treated as suggestions until
  explicitly confirmed by an administrator.
- **FR-005**: The administrator MUST be able to resolve catalog references,
  correct extracted values, enter user-facing conditions, and publish or
  reject a draft through the existing authenticated review workflow.
- **FR-006**: An offer MUST NOT be published with an unresolved required
  merchant, card or issuer scope, benefit, threshold, or validity period, or
  with an unresolved network restriction when one applies. Card- and
  issuer-scoped offers MUST NOT silently become unrestricted.
- **FR-007**: Reimporting unchanged offers MUST NOT create duplicates, reopen
  rejected offers, or overwrite administrator-reviewed fields.
- **FR-008**: Material source changes to published or rejected offers MUST be
  presented as reviewable changes without silently altering the prior outcome.
  Repeat imports of the same change MUST NOT create duplicate change reviews.
- **FR-009**: A run MUST expose success, partial failure, or failure with
  actionable source-specific diagnostics. It MUST NOT delete or silently
  change published promotions or unrelated data on failure.
- **FR-010**: Recommendations MUST respect confirmed merchant, card or issuer,
  network, date, and amount eligibility, alongside existing merchant
  acceptance restrictions.
- **FR-011**: Conditions that cannot be verified from the request, such as
  registration or remaining quota, MUST be displayed with the official
  source; estimates MUST NOT imply those conditions have been verified.
- **FR-012**: Offers MUST be displayed separately and MUST NOT be automatically
  added together when their stacking rules are unknown.
- **FR-013**: Imports MUST use permitted public official sources and MUST NOT
  bypass access controls. Unsupported or changed sources MUST be reported.
- **FR-014**: Imports are initiated on demand; scheduled imports are outside
  this phase.

### Key Entities

- **Bank source**: A bank and its supported official offer pages.
- **Offer draft**: An individual offer, its source evidence, extraction
  suggestions, review fields, identity, and review status.
- **Import run**: An execution with source-specific outcomes and diagnostics.
- **Published promotion**: An administrator-approved benefit, scoped to a
  merchant and eligible cards or issuers and networks, with source attribution.
- **Reviewable change**: A new source version of an already reviewed offer,
  linked to the earlier outcome and requiring explicit administrator action.

## Success Criteria

- **SC-001**: Saved samples for each supported source produce distinct
  drafts for identifiable offers and preserve source evidence.
- **SC-002**: All imported offers remain unpublished until administrator
  approval; unresolved required fields block publication.
- **SC-003**: Reimporting unchanged samples creates no duplicate offers and
  preserves reviewed fields and published or rejected outcomes.
- **SC-004**: Changed published or rejected samples produce reviewable
  changes without silently altering the existing outcome.
- **SC-005**: Recommendation tests cover matching and nonmatching merchants,
  cards, issuers, networks, dates, and amounts, and show unverified conditions.
- **SC-006**: Failure tests identify the affected sources and preserve
  previously published data; partial success is distinguishable from success.

## Assumptions

- Existing card and issuer catalogs and the authenticated promotion review
  workflow are reused where they meet these requirements.
- Bank source feasibility and offer-page structure are established during
  planning; an inaccessible source is documented, not claimed as supported.
- First Bank and Far Eastern are not implementation targets in this phase.
- General card rewards and automatic scheduling are deferred to later work.
- Imported content is evidence for review, not an instruction to bypass
  validation or automatically publish.
