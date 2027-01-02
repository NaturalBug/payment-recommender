import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getBankRewardSourceAdapter } from '../importers/bankRewards';
import type { BankRewardSourceAdapter, FetchPage } from '../importers/bankRewardTypes';
import { parseDateRange } from '../importers/bankRewardShared';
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

  test.each([
    '2026-02-30~2026-03-10',
    '2026-02-01~2026-02-29',
    '2026-00-01~2026-01-31',
    '2026-01-01~2026-13-01',
    '2026-01-00~2026-01-31',
    '2026-12-01~2026-11-30'
  ])('leaves invalid or reversed date range %s unresolved', (text) => {
    expect(parseDateRange(text)).toEqual({
      parsedValidityStart: null,
      parsedValidityEnd: null
    });
  });

  test.each([
    ['2024/02/29~2024/02/29', '2024-02-29T00:00:00.000Z', '2024-02-29T23:59:59.999Z'],
    ['0096/02/29~0096/03/01', '0096-02-29T00:00:00.000Z', '0096-03-01T23:59:59.999Z']
  ])('preserves valid calendar range %s', (text, start, end) => {
    const result = parseDateRange(text);
    expect(result.parsedValidityStart?.toISOString()).toBe(start);
    expect(result.parsedValidityEnd?.toISOString()).toBe(end);
  });

  test('separates Taishin accordion offers by registration identifier and retains their own dates', async () => {
    const first = `
      <div class="card"><div class="card-header" id="heading1">
        <button data-bs-target="#collapse1">第一項優惠</button></div>
        <div id="collapse1" class="collapse"><div class="card-body">
          <div>活動期間：2026/12/1-2027/01/11<br>滿15萬元贈刷卡金</div>
          <button value="/tscccms/register/selectOther/CC12480">活動登錄</button>
        </div></div></div>`;
    const second = `
      <div class="card"><div class="card-header" id="heading2">
        <button data-bs-target="#collapse2">第二項優惠</button></div>
        <div id="collapse2" class="collapse"><div class="card-body">
          <div>活動期間：2026/10/1-2026/12/31<br>滿6萬元贈行李箱</div>
          <button value="/tscccms/register/selectOther/CC12472">活動登錄</button>
        </div></div></div>`;
    const importer = (cards: string) => createTaishinRewardImporter(pageMap({
      [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
      [taishinDetailUrl]: `<h1 class="content-title">昇恆昌活動</h1>
        <div class="offer-row"><div class="content-body">活動期間 2026-09-22~2027-01-11</div></div>
        <div class="offer-row"><div class="content-body"><div id="offer-accordion" class="offer-accordion">
          ${cards}</div></div></div>`
    }));

    const result = await importer(first + second).import();
    expect(result.candidates).toHaveLength(2);
    const [a, b] = result.candidates;
    expect(a.sourceContent).toContain('滿15萬元贈刷卡金');
    expect(a.sourceContent).not.toContain('滿6萬元贈行李箱');
    expect(a.parsedValidityStart?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(a.parsedValidityEnd?.toISOString()).toBe('2027-01-11T23:59:59.999Z');
    expect(b.sourceContent).toContain('滿6萬元贈行李箱');
    expect(b.sourceContent).not.toContain('滿15萬元贈刷卡金');
    expect(b.parsedValidityStart?.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(b.parsedValidityEnd?.toISOString()).toBe('2026-12-31T23:59:59.999Z');
    expect(a.sourceIdentity).not.toBe(b.sourceIdentity);

    const reordered = await importer(second + first.replace('第一項優惠', '更新優惠名稱')).import();
    expect(reordered.candidates[0].sourceIdentity).toBe(b.sourceIdentity);
    expect(reordered.candidates[1].sourceIdentity).toBe(a.sourceIdentity);
    expect(reordered.candidates[1].sourceVersion).not.toBe(a.sourceVersion);
  });

  test('uses the section activity period instead of registration dates, including abbreviated end dates', async () => {
    const adapter = createTaishinRewardImporter(pageMap({
      [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
      [taishinDetailUrl]: `<h1 class="content-title">活動</h1>
        <div class="offer-row"><div>2026-09-22~2027-01-11</div></div>
        <div id="offer-accordion"><div class="card">
          <div class="card-header"><button data-bs-target="#collapse1">優惠一</button></div>
          <div class="card-body"><div>登錄期間：2026/9/20-2026/9/30<br>
            活動期間：2026/10/1-12/31</div>
            <button value="/tscccms/register/selectOther/CC12472">活動登錄</button>
          </div></div></div>`
    }));

    const [offer] = (await adapter.import()).candidates;
    expect(offer.parsedValidityStart?.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(offer.parsedValidityEnd?.toISOString()).toBe('2026-12-31T23:59:59.999Z');
  });

  test('warns and omits accordion sections without a unique registration identifier', async () => {
    const adapter = createTaishinRewardImporter(pageMap({
      [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
      [taishinDetailUrl]: `<h1 class="content-title">活動</h1>
        <div id="offer-accordion">
          <div class="card"><button data-bs-target="#collapse1">可辨識</button>
            <div class="card-body">有效優惠<button value="/tscccms/register/selectOther/CC123">登錄</button></div></div>
          <div class="card"><button data-bs-target="#collapse2">無登錄代碼</button>
            <div class="card-body">不應混入有效優惠</div></div>
        </div>`
    }));

    const result = await adapter.import();
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].sourceContent).not.toContain('不應混入有效優惠');
    expect(result.warnings.join('\n')).toContain('無登錄代碼');
    expect(result.warnings.join('\n')).toContain(taishinDetailUrl);
  });

  test('does not merge separate accordion sections that share a registration identifier', async () => {
    const adapter = createTaishinRewardImporter(pageMap({
      [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
      [taishinDetailUrl]: `<h1 class="content-title">活動</h1><div id="offer-accordion">
        <div class="card"><button data-bs-target="#a">優惠甲</button><div class="card-body">
          甲<button value="/tscccms/register/selectOther/CC100">登錄</button></div></div>
        <div class="card"><button data-bs-target="#b">優惠乙</button><div class="card-body">
          乙<button value="/tscccms/register/selectOther/CC100">登錄</button></div></div>
        <div class="card"><button data-bs-target="#c">優惠丙</button><div class="card-body">
          丙<button value="/tscccms/register/selectOther/CC200">登錄</button></div></div>
        </div>`
    }));

    const result = await adapter.import();
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].sourceTitle).toContain('優惠丙');
    expect(result.warnings.join('\n')).toContain('優惠甲');
    expect(result.warnings.join('\n')).toContain('優惠乙');
  });

  test('tracks changes in page-level terms without mixing them into an offer section', async () => {
    const importer = (sharedTerms: string) => createTaishinRewardImporter(pageMap({
      [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
      [taishinDetailUrl]: `<h1 class="content-title">活動</h1>
        <div class="offer-row"><div id="offer-accordion">
          <div class="card"><button data-bs-target="#collapse1">優惠一</button>
            <div class="card-body">優惠一內容<button value="/tscccms/register/selectOther/CC123">登錄</button></div></div>
        </div></div>
        <div class="offer-row"><div>贈品說明：${sharedTerms}</div></div>`
    }));

    const original = (await importer('共同條件一').import()).candidates[0];
    const updatedResult = await importer('共同條件二').import();
    const updated = updatedResult.candidates[0];
    expect(updated.sourceIdentity).toBe(original.sourceIdentity);
    expect(updated.sourceVersion).not.toBe(original.sourceVersion);
    expect(updated.sourceContent).not.toContain('共同條件二');
    expect(updatedResult.warnings.join('\n')).toContain('shared');
  });

  test('does not infer a single validity period when an unstructured detail contains conflicting activity periods', async () => {
    const adapter = createTaishinRewardImporter(pageMap({
      [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
      [taishinDetailUrl]: taishinOffer
    }));

    const result = await adapter.import();
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].parsedValidityStart).toBeNull();
    expect(result.candidates[0].parsedValidityEnd).toBeNull();
    expect(result.warnings.join('\n')).toContain(taishinDetailUrl);
  });

  test('treats abbreviated ranges as conflicting periods on an unstructured page', async () => {
    const adapter = createTaishinRewardImporter(pageMap({
      [taishinListUrl]: '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>',
      [taishinDetailUrl]: `<h1 class="content-title">活動</h1>
        <div class="offer-row"><div>2026-09-22~2027-01-11</div></div>
        <div class="offer-row"><div>活動期間：2026/10/1-12/31 優惠內容</div></div>`
    }));

    const result = await adapter.import();
    expect(result.candidates[0].parsedValidityStart).toBeNull();
    expect(result.warnings.join('\n')).toContain('multiple date ranges');
  });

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
    async ({ bank, adapter, pages, expectedUrls, merchant, issuer, card, network }) => {
      const result = await adapter(pageMap(pages)).import();

      if (bank === 'taishin') {
        expect(result.warnings).toHaveLength(2);
      } else {
        expect(result.warnings).toEqual([]);
      }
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
      if (bank === 'taishin') {
        expect(target?.parsedValidityStart).toBeNull();
        expect(target?.parsedValidityEnd).toBeNull();
      } else {
        expect(target?.parsedValidityStart).toBeInstanceOf(Date);
        expect(target?.parsedValidityEnd).toBeInstanceOf(Date);
      }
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
