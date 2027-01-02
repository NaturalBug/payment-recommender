const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { findPromotionDraftStatus } = require('./adminLineageState');

test('finds a lineage target across status-filtered draft collections', () => {
  const status = findPromotionDraftStatus(42, {
    pending_review: [{ id: 7, status: 'pending_review' }],
    published: [{ id: 42, status: 'published' }],
    rejected: [],
    superseded: [{ id: 13, status: 'superseded' }]
  });

  assert.equal(status, 'published');
});

test('renders lineage IDs as links handled by the cross-status navigator', () => {
  const renderer = fs.readFileSync(require.resolve('./admin.js'), 'utf8');

  assert.match(renderer, /data-lineage-draft-id/);
  assert.match(renderer, /navigateToPromotionDraft/);
});

test('escapes draft IDs in rendered HTML attributes', () => {
  const source = fs.readFileSync(require.resolve('./admin.js'), 'utf8');
  const escapeHtml = source.slice(source.indexOf('function escapeHtml('), source.indexOf('\nfunction safeHttpsUrl('));
  const renderer = source.slice(
    source.indexOf('function renderPromotionDrafts('),
    source.indexOf('\nasync function navigateToPromotionDraft(')
  );
  const container = { innerHTML: '', querySelectorAll: () => [] };
  const context = {
    promotionDrafts: [{
      id: '1" autofocus onfocus="alert(1)',
      status: 'pending_review',
      source: 'bank-taishin',
      sourceTitle: 'Offer',
      sourceContent: 'Terms',
      sourceUrl: 'https://example.com/offer',
      fetchedAt: '2026-01-01T00:00:00Z'
    }],
    promotionDraftsContainer: container,
    getReviewedDraftValue: () => '',
    safeHttpsUrl: (url) => url,
    formatOptionalValue: (value, fallback) => value ?? fallback,
    formatSuggestionList: () => '',
    renderPromotionScopeOptions: () => '',
    updatePromotionScopeControls: () => {}
  };

  vm.runInNewContext(`${escapeHtml}\n${renderer}\nrenderPromotionDrafts();`, context);

  assert.equal((container.innerHTML.match(/data-draft-id="1&quot; autofocus onfocus=&quot;alert\(1\)"/g) || []).length, 2);
  assert.doesNotMatch(container.innerHTML, /data-draft-id="1" autofocus/);
});
