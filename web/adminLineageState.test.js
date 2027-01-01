const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
