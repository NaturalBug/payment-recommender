import { RepositoryValidationError } from '../repositories/errors';
import { createFubonRewardImporter } from './fubonRewardImporter';
import { createTaishinRewardImporter } from './taishinRewardImporter';
import type { BankRewardSourceAdapter, FetchPage } from './bankRewardTypes';

const unsupportedBankReasons: Record<string, string> = {
  esun: 'static list HTML does not expose stable offer detail links without page-script execution'
};

export const supportedBankRewardSources = ['taishin', 'fubon'] as const;

export function getBankRewardSourceAdapter(bank: string, fetchPage?: FetchPage): BankRewardSourceAdapter {
  if (bank === 'taishin') {
    return createTaishinRewardImporter(fetchPage);
  }

  if (bank === 'fubon') {
    return createFubonRewardImporter(fetchPage);
  }

  const unsupportedReason = unsupportedBankReasons[bank];
  if (unsupportedReason) {
    throw new RepositoryValidationError(`unsupported bank reward source: ${bank} (${unsupportedReason})`);
  }

  throw new RepositoryValidationError(`unsupported bank reward source: ${bank}`);
}
