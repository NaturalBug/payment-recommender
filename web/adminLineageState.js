const promotionDraftStatuses = ['pending_review', 'published', 'rejected', 'superseded'];

function findPromotionDraftStatus(draftId, draftsByStatus) {
  const numericDraftId = Number(draftId);
  if (!Number.isSafeInteger(numericDraftId) || numericDraftId <= 0) {
    return null;
  }

  for (const status of promotionDraftStatuses) {
    const drafts = draftsByStatus[status] || [];
    if (drafts.some((draft) => Number(draft.id) === numericDraftId)) {
      return status;
    }
  }

  return null;
}

const api = { findPromotionDraftStatus };

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
}

if (typeof window !== 'undefined') {
  window.adminLineageState = api;
}
