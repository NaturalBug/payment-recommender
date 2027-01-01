import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getBankRewardSourceAdapter } from '../importers/bankRewards';
import type { BankRewardSourceAdapter, FetchPage } from '../importers/bankRewardTypes';
import { createFubonRewardImporter } from '../importers/fubonRewardImporter';
import { createTaishinRewardImporter } from '../importers/taishinRewardImporter';

function loadFixture(name: string): string {
  return readFileSync(path.join(__dirname, 'fixtures', 'bankRewards', name), 'utf8');
}

function pageMap(pages: Record<string, string>, visited?: string[]): FetchPage {
  return async (url: string) => {
    visited?.push(url);

    if (!(url in pages)) {
      throw new Error(`failed to fetch ${url}: 404 Not Found`);
    }

    return pages[url];
  };
}

describe('bank merchant reward importers', () => {
  type SupportedCase = {
    bank: 'taishin' | 'fubon';
    adapter: (fetchPage: FetchPage) => BankRewardSourceAdapter;
    pages: Record<string, string>;
    expectedUrls: string[];
    merchant: string;
    issuer: string;
    card?: string;
    network?: string;
  };

  const taishinListUrl = 'https://mkp.taishinbank.com.tw/tscccms/promotion/offerList/A';
  const taishinDetailUrl = 'https://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/WM_20260903141803056';
  const taishinDetail2Url = 'https://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/WM_20250730175629417';
  const fubonListUrl = 'https://cardpromote.taipeifubon.com.tw/promotion/Type?category=C';
  const fubonDetailUrl = 'https://cardpromote.taipeifubon.com.tw/promotion/Detail?sn=C000331';
  const fubonDetail2Url = 'https://cardpromote.taipeifubon.com.tw/promotion/Detail?sn=C000279';

  const taishinList = loadFixture('taishin-list.html');
  const taishinOffer = loadFixture('taishin-offer.html');
  const fubonList = loadFixture('fubon-list.html');
  const fubonOffer = loadFixture('fubon-offer.html');

  const supportedCases: SupportedCase[] = [
    {
      bank: 'taishin',
      adapter: createTaishinRewardImporter,
      pages: {
        [taishinListUrl]: taishinList,
        [taishinDetailUrl]: taishinOffer,
        [taishinDetail2Url]: taishinOffer
          .replace('昇恆昌免稅店刷聯名卡，滿額贈20吋雙開式行李箱、刷卡金2千元', '刷台新Ｍastercard，海外消費享最高11%回饋')
          .replace('2026-09-22~2027-01-11', '2026-10-01~2026-12-31')
      },
      expectedUrls: [taishinDetail2Url, taishinDetailUrl],
      merchant: '昇恆昌免稅店',
      issuer: '台新銀行',
      card: '昇恆昌聯名卡'
    },
    {
      bank: 'fubon',
      adapter: createFubonRewardImporter,
      pages: {
        [fubonListUrl]: fubonList,
        [fubonDetailUrl]: fubonOffer,
        [fubonDetail2Url]: fubonOffer
          .replace('易遊網1212年終慶', '富邦卡海外消費單筆分期優惠')
          .replace('2026/12/11~2026/12/17', '2026/01/01~2026/12/31')
      },
      expectedUrls: [fubonDetail2Url, fubonDetailUrl],
      merchant: '易遊網',
      issuer: '台北富邦銀行'
    }
  ];

  test.each(supportedCases)(
    'extracts conservative candidates for $bank fixtures',
    async ({ adapter, pages, expectedUrls, merchant, issuer, card, network }) => {
      const result = await adapter(pageMap(pages)).import();

      expect(result.warnings).toEqual([]);
      expect(result.candidates).toHaveLength(2);
      expect(result.candidates.map((candidate) => candidate.sourceUrl)).toEqual(expectedUrls);
      expect(new Set(result.candidates.map((candidate) => candidate.sourceUrl)).size).toBe(2);
      expect(new Set(result.candidates.map((candidate) => candidate.sourceIdentity)).size).toBe(2);

      const changedTitlePages = {
        ...pages,
        [expectedUrls[0]]: pages[expectedUrls[0]].replace(
          /(<(?:h1|h2)\b[^>]*class=(['"]).*?(?:content-title|detail-title).*?\2[^>]*>)[\s\S]*?(<\/(?:h1|h2)>)/i,
          '$1title changed$3'
        )
      };
      const changedTitleResult = await adapter(pageMap(changedTitlePages)).import();
      const originalCandidate = result.candidates.find((candidate) => candidate.sourceUrl === expectedUrls[0]);
      const changedTitleCandidate = changedTitleResult.candidates.find(
        (candidate) => candidate.sourceUrl === expectedUrls[0]
      );

      expect(changedTitleCandidate?.sourceIdentity).toBe(originalCandidate?.sourceIdentity);
      expect(changedTitleCandidate?.sourceUrl).toBe(expectedUrls[0]);

      const target = result.candidates.find((candidate) => candidate.sourceUrl === expectedUrls[1]);
      expect(target).toBeDefined();
      expect(target).toMatchObject({
        sourceUrl: expectedUrls[1],
        sourceTitle: expect.any(String),
        sourceContent: expect.any(String),
        sourceIdentity: expect.any(String),
        sourceVersion: expect.any(String),
        sourceFingerprint: expect.any(String),
        suggestions: {
          merchantNames: expect.arrayContaining([merchant]),
          issuerNames: [issuer],
          cardNames: card ? expect.arrayContaining([card]) : [],
          networkNames: network ? expect.arrayContaining([network]) : []
        },
        parsedBenefitType: null,
        parsedCashbackRate: null,
        parsedFixedDiscountAmount: null,
        parsedAmountThreshold: null
      });
      expect(target?.parsedValidityStart).toBeInstanceOf(Date);
      expect(target?.parsedValidityEnd).toBeInstanceOf(Date);
      expect(target?.fetchedAt).toBeInstanceOf(Date);
    }
  );

  test('rejects unsupported and unknown banks with documented reasons', () => {
    expect(() => getBankRewardSourceAdapter('esun')).toThrow(
      'unsupported bank reward source: esun (static list HTML does not expose stable offer detail links without page-script execution)'
    );
    expect(() => getBankRewardSourceAdapter('first-bank')).toThrow('unsupported bank reward source: first-bank');
  });

  test('fails explicitly when the list page layout is unrecognized', async () => {
    const adapter = createTaishinRewardImporter(
      pageMap({
        [taishinListUrl]: '<html><body><div>loading...</div></body></html>'
      })
    );

    await expect(adapter.import()).rejects.toThrow('unrecognized list layout for taishin');
  });

  test('fails explicitly when the fubon list page layout is unrecognized', async () => {
    const adapter = createFubonRewardImporter(
      pageMap({
        [fubonListUrl]: '<html><body><div>loading...</div></body></html>'
      })
    );

    await expect(adapter.import()).rejects.toThrow('unrecognized list layout for fubon');
  });

  test('does not create a Taishin candidate from a title-only detail page', async () => {
    const adapter = createTaishinRewardImporter(
      pageMap({
        [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
        [taishinDetailUrl]: `
          <h1 class="content-title">昇恆昌免稅店活動</h1>
        `
      })
    );

    await expect(adapter.import()).rejects.toThrow(
      `failed to parse detail page: ${taishinDetailUrl} (unrecognized detail layout)`
    );
  });

  test('does not create a Fubon candidate from a title-only detail page', async () => {
    const adapter = createFubonRewardImporter(
      pageMap({
        [fubonListUrl]: '<a class="discount-link" href="/promotion/Detail?sn=C000331">offer</a>',
        [fubonDetailUrl]: `
          <h2 class="detail-title">易遊網活動</h2>
        `
      })
    );

    await expect(adapter.import()).rejects.toThrow(
      `failed to parse detail page: ${fubonDetailUrl} (unrecognized detail layout)`
    );
  });

  test.each([
    {
      bank: 'taishin',
      listUrl: taishinListUrl,
      detailUrl: taishinDetailUrl,
      adapter: createTaishinRewardImporter,
      detailHtml: '<h1 class="content-title">活動標題</h1>'
    },
    {
      bank: 'fubon',
      listUrl: fubonListUrl,
      detailUrl: fubonDetailUrl,
      adapter: createFubonRewardImporter,
      detailHtml: '<h2 class="detail-title">活動標題</h2>'
    }
  ])('preserves detail URL diagnostics when every $bank detail layout is unrecognized', async ({
    listUrl,
    detailUrl,
    adapter,
    detailHtml
  }) => {
    const importer = adapter(
      pageMap({
        [listUrl]: listUrl === taishinListUrl
          ? '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>'
          : '<a class="discount-link" href="/promotion/Detail?sn=C000331">offer</a>',
        [detailUrl]: detailHtml
      })
    );

    await expect(importer.import()).rejects.toThrow(detailUrl);
  });

  test('keeps other offers when one detail fetch fails and records a warning', async () => {
    const adapter = createFubonRewardImporter(
      pageMap({
        [fubonListUrl]: fubonList,
        [fubonDetailUrl]: fubonOffer
      })
    );

    const result = await adapter.import();

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].sourceUrl).toBe(fubonDetailUrl);
    expect(result.warnings).toEqual([
      `failed to fetch detail page: ${fubonDetail2Url} (failed to fetch ${fubonDetail2Url}: 404 Not Found)`
    ]);
  });

  test('never fetches non-https, off-host, or disallowed detail urls', async () => {
    const visited: string[] = [];
    const adapter = createTaishinRewardImporter(
      pageMap(
        {
          [taishinListUrl]: `
            <a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">ok</a>
            <a class="card-holder" href="http://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/WM_20260903141803056">http</a>
            <a class="card-holder" href="https://evil.example/tscccms/promotion/detail/WM_20260903141803056">offhost</a>
            <a class="card-holder" href="/tscccms/other/path">other</a>
            <a class="card-holder" href="javascript:alert(1)">js</a>
          `,
          [taishinDetailUrl]: taishinOffer
        },
        visited
      )
    );

    const result = await adapter.import();

    expect(result.candidates).toHaveLength(1);
    expect(visited).toEqual([taishinListUrl, taishinDetailUrl]);
  });

  test('does not infer merchants or cards from generic navigation copy', async () => {
    const adapter = createFubonRewardImporter(
      pageMap({
        [fubonListUrl]: fubonList,
        [fubonDetailUrl]: fubonOffer,
        [fubonDetail2Url]: fubonOffer
      })
    );

    const result = await adapter.import();
    const target = result.candidates.find((candidate) => candidate.sourceUrl === fubonDetailUrl);

    expect(target?.suggestions.merchantNames).toEqual(['易遊網']);
    expect(target?.suggestions.cardNames).toEqual([]);
    expect(target?.suggestions.issuerNames).toEqual(['台北富邦銀行']);
    expect(target?.suggestions.networkNames).toEqual([]);
  });

  test('keeps source identity stable when a detail title changes', async () => {
    const createResult = (detailHtml: string) =>
      createTaishinRewardImporter(
        pageMap({
          [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
          [taishinDetailUrl]: detailHtml
        })
      ).import();

    const baseline = (await createResult(taishinOffer)).candidates[0];
    const renamed = (await createResult(
      taishinOffer.replace(
        '昇恆昌免稅店刷聯名卡，滿額贈20吋雙開式行李箱、刷卡金2千元',
        '昇恆昌免稅店活動標題更新'
      )
    )).candidates[0];

    expect(renamed.sourceIdentity).toBe(baseline.sourceIdentity);
    expect(renamed.sourceVersion).not.toBe(baseline.sourceVersion);
    expect(renamed.sourceFingerprint).not.toBe(baseline.sourceFingerprint);
  });

  test('keeps source version stable for whitespace-only changes but changes it for material updates', async () => {
    const spacedOffer = taishinOffer
      .replace('昇恆昌免稅店刷聯名卡，滿額贈20吋雙開式行李箱、刷卡金2千元', '昇恆昌免稅店刷聯名卡，滿額贈20吋雙開式行李箱、 刷卡金2千元')
      .replace('滿15萬元，登錄贈刷卡金2,000元（限量）', '滿15萬元，  登錄贈刷卡金2,000元（限量）');
    const changedOffer = taishinOffer.replace('2026-09-22~2027-01-11', '2026-09-22~2027-02-11');

    const createResult = (detailHtml: string) =>
      createTaishinRewardImporter(
        pageMap({
          [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
          [taishinDetailUrl]: detailHtml
        })
      ).import();

    const baseline = (await createResult(taishinOffer)).candidates[0];
    const whitespaceOnly = (await createResult(spacedOffer)).candidates[0];
    const changed = (await createResult(changedOffer)).candidates[0];

    expect(whitespaceOnly.sourceIdentity).toBe(baseline.sourceIdentity);
    expect(whitespaceOnly.sourceVersion).toBe(baseline.sourceVersion);
    expect(whitespaceOnly.sourceFingerprint).toBe(baseline.sourceFingerprint);

    expect(changed.sourceIdentity).toBe(baseline.sourceIdentity);
    expect(changed.sourceVersion).not.toBe(baseline.sourceVersion);
    expect(changed.sourceFingerprint).not.toBe(baseline.sourceFingerprint);
  });
});
