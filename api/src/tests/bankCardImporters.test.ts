import { getBankCardAdapter, supportedBanks } from '../importers/bankCards';
import { createBankCardAdapter, extractNetworkLabels } from '../importers/bankCards/shared';

function pageMap(pages: Record<string, string>) {
  return async (url: string) => {
    if (!(url in pages)) {
      throw new Error(`failed to fetch ${url}: 404 Not Found`);
    }
    return pages[url];
  };
}

describe('bank card adapters', () => {
  const config = {
    bank: 'example',
    issuerName: '範例銀行',
    listUrl: 'https://www.example-bank.test/cards/',
    allowedHostnames: ['www.example-bank.test'],
    cardLinkPattern: /^\/cards\/[a-z]+\/$/,
    cardNameSuffixes: /\s*-\s*範例銀行$/
  };

  test('extracts card name, issuer and network labels from detail pages', async () => {
    const adapter = createBankCardAdapter(config, pageMap({
      'https://www.example-bank.test/cards/': `
        <a href="/cards/alpha/">Alpha</a>
        <a href="/cards/alpha/">Alpha again</a>
        <a href="/cards/beta/">Beta</a>
        <a href="/cards/gamma/">Gamma</a>
        <a href="/other/">Other</a>
        <a href="https://evil.test/cards/gamma/">Offsite</a>`,
      'https://www.example-bank.test/cards/alpha/':
        '<h1>Alpha　卡 </h1><p>國際組織：Visa、JCB</p>',
      'https://www.example-bank.test/cards/gamma/':
        '<h1>Gamma 卡</h1><p>JCB</p><a href="/n/">【公告】Visa金融卡通知</a><a href="/m/">Mastercard 網站</a>',
      'https://www.example-bank.test/cards/beta/':
        '<title>Beta 卡 - 範例銀行</title><p>Mastercard 與 銀聯</p>'
    }));

    const candidates = await adapter.import();

    expect(candidates.map((candidate) => candidate.cardName)).toEqual(['Alpha 卡', 'Beta 卡', 'Gamma 卡']);
    expect(candidates[0]).toMatchObject({
      issuerName: '範例銀行',
      sourceUrl: 'https://www.example-bank.test/cards/alpha/',
      sourceFingerprint: 'example:https://www.example-bank.test/cards/alpha/',
      networkLabels: ['JCB', 'VISA']
    });
    expect(candidates[1].networkLabels).toEqual(['MASTERCARD', 'UNIONPAY']);
    expect(candidates[2].networkLabels).toEqual(['JCB', 'MASTERCARD']);
  });

  test('ignores networks named only in exclusion notes or generic terms', () => {
    expect(extractNetworkLabels('Visa卡 JCB卡 (註：PayPal及美國運通信用卡目前尚未介接)')).toEqual(['JCB', 'VISA']);
    expect(extractNetworkLabels('同一品牌不論何種卡種(Visa、MasterCard或JCB)、何種等級，限一張。')).toEqual([]);
  });

  test('detects networks written in Chinese or inside parentheses', () => {
    expect(extractNetworkLabels('玉山萬事達卡，持卡人(含玉山Unicard Mastercard)享優惠')).toEqual(['MASTERCARD']);
  });

  test('fails explicitly when the list page has no card links', async () => {
    const adapter = createBankCardAdapter(config, pageMap({
      'https://www.example-bank.test/cards/': '<html><body>loading...</body></html>'
    }));

    await expect(adapter.import()).rejects.toThrow('no card links found');
  });

  test('skips a card whose detail page fails but fails when every detail fails', async () => {
    const list = '<a href="/cards/alpha/">A</a><a href="/cards/beta/">B</a>';
    const partial = createBankCardAdapter(config, pageMap({
      'https://www.example-bank.test/cards/': list,
      'https://www.example-bank.test/cards/alpha/': '<h1>Alpha</h1>'
    }));
    expect((await partial.import()).map((candidate) => candidate.cardName)).toEqual(['Alpha']);

    const none = createBankCardAdapter(config, pageMap({
      'https://www.example-bank.test/cards/': list
    }));
    await expect(none.import()).rejects.toThrow('no card details could be read');
  });

  test('rejects an unofficial list url', () => {
    expect(() => createBankCardAdapter(
      { ...config, listUrl: 'http://www.example-bank.test/cards/' },
      pageMap({})
    )).toThrow('unsupported official url');
  });

  test('registers the supported banks with official https list urls', () => {
    expect(supportedBanks).toEqual(['taishin', 'esun', 'fubon']);
    for (const bank of supportedBanks) {
      expect(getBankCardAdapter(bank, pageMap({})).bank).toBe(bank);
    }
    expect(() => getBankCardAdapter('first-bank')).toThrow('unsupported bank');
  });
});
