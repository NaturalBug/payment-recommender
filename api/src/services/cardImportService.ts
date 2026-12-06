import type { BankCardAdapter } from '../importers/bankCards';
import {
  completeCardImportRun,
  createCardImportRun,
  failCardImportRun,
  resolveNetworkIds,
  upsertPendingCardDraft
} from '../repositories/cardDraftRepository';

export type CardImportRunResult = {
  id: number;
  source: string;
  status: 'completed';
  draftCount: number;
};

export async function runCardImport(adapter: BankCardAdapter): Promise<CardImportRunResult> {
  const run = await createCardImportRun(adapter.bank);

  try {
    const candidates = await adapter.import();
    let draftCount = 0;

    for (const candidate of candidates) {
      const result = await upsertPendingCardDraft({
        importRunId: run.id,
        source: adapter.bank,
        sourceFingerprint: candidate.sourceFingerprint,
        sourceUrl: candidate.sourceUrl,
        issuerName: candidate.issuerName,
        cardName: candidate.cardName,
        networkLabels: candidate.networkLabels,
        networkIds: await resolveNetworkIds(candidate.networkLabels),
        fetchedAt: candidate.fetchedAt
      });
      if (result !== 'skipped_existing') {
        draftCount += 1;
      }
    }

    await completeCardImportRun(run.id, draftCount);
    return { id: run.id, source: run.source, status: 'completed', draftCount };
  } catch (error) {
    await failCardImportRun(
      run.id,
      error instanceof Error && error.message.trim() ? error.message : 'card import failed'
    );
    throw error;
  }
}
