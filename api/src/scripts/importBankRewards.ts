import { getBankRewardSourceAdapter } from '../importers/bankRewards';
import type { BankRewardBankId } from '../repositories/types';
import { RepositoryValidationError } from '../repositories/errors';
import { runBankRewardImport } from '../services/bankRewardImportService';

const supportedBanks: readonly BankRewardBankId[] = ['taishin', 'esun', 'fubon'];

export function parseBankOption(args: string[]): BankRewardBankId {
  if (args.length === 0) {
    throw new RepositoryValidationError('bank is required; use --bank <bank>');
  }

  if (args.length !== 2 || args[0] !== '--bank') {
    throw new RepositoryValidationError('exactly one --bank option is required');
  }

  const bank = args[1];
  if (!supportedBanks.includes(bank as BankRewardBankId)) {
    throw new RepositoryValidationError(`unsupported bank: ${bank}; supported: ${supportedBanks.join(', ')}`);
  }

  return bank as BankRewardBankId;
}

export async function main(args: string[] = process.argv.slice(2)): Promise<void> {
  try {
    const bank = parseBankOption(args);
    const run = await runBankRewardImport(getBankRewardSourceAdapter(bank));

    if (run.status === 'failed') {
      process.stderr.write(`Import run ${run.id} for ${run.source} failed: ${run.errorMessage ?? 'unknown diagnostics'}\n`);
      process.exitCode = 1;
      return;
    }

    process.stdout.write(
      `Import run ${run.id} for ${run.source} ${run.status} with ${run.draftCount} drafts.` +
        `${run.errorMessage ? ` Diagnostics: ${run.errorMessage}` : ''}\n`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'bank reward import failed';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  void main();
}
