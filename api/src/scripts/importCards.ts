import { getBankCardAdapter, supportedBanks } from '../importers/bankCards';
import { RepositoryValidationError } from '../repositories/errors';
import { runCardImport } from '../services/cardImportService';

export function parseBankOption(args: string[]): string {
  if (args.length === 0) {
    throw new RepositoryValidationError('bank is required; use --bank <bank>');
  }

  if (args.length !== 2 || args[0] !== '--bank') {
    throw new RepositoryValidationError('exactly one --bank option is required');
  }

  if (!supportedBanks.includes(args[1])) {
    throw new RepositoryValidationError(`unsupported bank: ${args[1]}; supported: ${supportedBanks.join(', ')}`);
  }

  return args[1];
}

export async function main(args: string[] = process.argv.slice(2)): Promise<void> {
  try {
    const run = await runCardImport(getBankCardAdapter(parseBankOption(args)));
    process.stdout.write(`Card import run ${run.id} for ${run.source} completed with ${run.draftCount} drafts.\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'card import failed'}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  void main();
}
