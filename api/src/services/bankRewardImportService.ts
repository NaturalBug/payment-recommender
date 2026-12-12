import type { BankRewardSourceAdapter } from '../importers/bankRewardTypes';
import {
  completeImportRun,
  createImportRun,
  failImportRun,
  upsertBankRewardDraft
} from '../repositories/promotionImportRepository';
import type { ImportRunRecord } from '../repositories/types';

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return 'bank reward import failed';
}

function toDiagnostics(warnings: string[]): string {
  return warnings.join('\n');
}

function resolveRunStatus(candidateCount: number, warningCount: number): 'completed' | 'partial' | 'failed' {
  if (warningCount === 0) {
    return 'completed';
  }

  return candidateCount > 0 ? 'partial' : 'failed';
}

export async function runBankRewardImport(adapter: BankRewardSourceAdapter): Promise<ImportRunRecord> {
  const run = await createImportRun(adapter.source);

  try {
    const result = await adapter.import();

    for (const candidate of result.candidates) {
      await upsertBankRewardDraft({
        importRunId: run.id,
        ...candidate
      });
    }

    const status = resolveRunStatus(result.candidates.length, result.warnings.length);
    const errorMessage = result.warnings.length > 0 ? toDiagnostics(result.warnings) : null;

    if (status === 'failed') {
      await failImportRun(run.id, errorMessage ?? 'bank reward import failed');
    } else {
      await completeImportRun(run.id, result.candidates.length, status, errorMessage);
    }

    return {
      ...run,
      status,
      completedAt: new Date(),
      errorMessage,
      draftCount: result.candidates.length
    };
  } catch (error) {
    const errorMessage = toErrorMessage(error);
    await failImportRun(run.id, errorMessage);
    throw error;
  }
}
