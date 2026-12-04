import { parseBankOption } from '../scripts/importCards';

describe('card import CLI', () => {
  test('parses a supported bank option', () => {
    expect(parseBankOption(['--bank', 'taishin'])).toBe('taishin');
  });

  test('rejects missing, duplicate, and unsupported banks', () => {
    expect(() => parseBankOption([])).toThrow('bank is required');
    expect(() => parseBankOption(['--bank', 'esun', '--bank', 'fubon'])).toThrow('exactly one --bank');
    expect(() => parseBankOption(['--bank', 'first-bank'])).toThrow('unsupported bank');
  });
});
