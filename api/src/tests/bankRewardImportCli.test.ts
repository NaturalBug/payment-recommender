import { parseBankOption } from '../scripts/importBankRewards';

describe('bank reward import CLI', () => {
  test('parses a supported bank selector including known unsupported-source esun', () => {
    expect(parseBankOption(['--bank', 'taishin'])).toBe('taishin');
    expect(parseBankOption(['--bank', 'fubon'])).toBe('fubon');
    expect(parseBankOption(['--bank', 'esun'])).toBe('esun');
  });

  test('rejects missing and malformed bank options', () => {
    expect(() => parseBankOption([])).toThrow('bank is required');
    expect(() => parseBankOption(['--bank', 'taishin', '--bank', 'fubon'])).toThrow('exactly one --bank');
    expect(() => parseBankOption(['--source', 'taishin'])).toThrow('exactly one --bank');
  });

  test('rejects unknown bank values', () => {
    expect(() => parseBankOption(['--bank', 'first-bank'])).toThrow('unsupported bank: first-bank');
  });
});
