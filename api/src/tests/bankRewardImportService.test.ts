import prisma from '../lib/prisma';
import { listImportRuns, listPromotionDrafts } from '../repositories/promotionImportRepository';
import type { BankRewardCandidate, BankRewardSourceAdapter } from '../importers/bankRewardTypes';
import { createFubonRewardImporter } from '../importers/fubonRewardImporter';
import { createTaishinRewardImporter } from '../importers/taishinRewardImporter';
import { runBankRewardImport } from '../services/bankRewardImportService';

function createCandidate(overrides: Partial<BankRewardCandidate> = {}): BankRewardCandidate {
  return {
    source: 'bank-taishin',
    sourceFingerprint: 'bank-taishin:merchant:example:v1',
    sourceIdentity: 'bank-taishin:merchant:example',
    sourceVersion: 'v1',
    sourceUrl: 'https://official.example/reward/1',
    sourceTitle: 'Example reward',
    sourceContent: 'up to 8% cashback',
    fetchedAt: new Date('2026-10-10T00:00:00.000Z'),
    suggestions: {
      merchantNames: ['Example Mart'],
      issuerNames: ['Taishin Bank'],
      cardNames: ['Infinite Card'],
      networkNames: ['VISA']
    },
    parsedBenefitType: null,
    parsedCashbackRate: null,
    parsedFixedDiscountAmount: null,
    parsedAmountThreshold: null,
    parsedValidityStart: new Date('2026-10-01T00:00:00.000Z'),
    parsedValidityEnd: new Date('2026-10-31T23:59:59.999Z'),
    ...overrides
  };
}

describe('bank reward import service', () => {
  beforeEach(async () => {
    await prisma.promotion.deleteMany();
    await prisma.promotionDraft.deleteMany();
    await prisma.rewardRule.deleteMany();
    await prisma.merchantBranch.deleteMany();
    await prisma.outlet.deleteMany();
    await prisma.merchantPaymentAcceptance.deleteMany();
    await prisma.importRun.deleteMany();
    await prisma.merchant.deleteMany();
    await prisma.paymentMethod.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  test('leaves invalid Fubon source dates unresolved in the saved review draft', async () => {
    const importer = createFubonRewardImporter(async (url) => {
      if (url === 'https://cardpromote.taipeifubon.com.tw/promotion/Type?category=C') {
        return '<a class="discount-link" href="/promotion/Detail?sn=C123">offer</a>';
      }
      if (url === 'https://cardpromote.taipeifubon.com.tw/promotion/Detail?sn=C123') {
        return '<h2 class="detail-title">活動</h2><div class="detail-date">2026/02/30~2026/03/10</div>';
      }
      throw new Error('unexpected URL');
    });

    await runBankRewardImport(importer);
    const [draft] = await listPromotionDrafts();
    expect(draft).toMatchObject({
      status: 'pending_review',
      parsedValidityStart: null,
      parsedValidityEnd: null,
      validityStart: null,
      validityEnd: null,
      validityStartReviewed: false,
      validityEndReviewed: false
    });
  });

  test('reimports independent Taishin offers without duplicates and supersedes a prior combined draft', async () => {
    const listUrl = 'https://mkp.taishinbank.com.tw/tscccms/promotion/offerList/A';
    const detailUrl = 'https://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/WM_1';
    const importer = (detail: string) => createTaishinRewardImporter(async (url) => {
      if (url === listUrl) {
        return '<a class="card-holder" href="/tscccms/promotion/detail/WM_1">offer</a>';
      }
      if (url === detailUrl) {
        return detail;
      }
      throw new Error('unexpected URL');
    });
    const title = '<h1 class="content-title">活動</h1>';
    await runBankRewardImport(importer(`${title}<div class="offer-row"><div>優惠內容</div></div>`));
    const [combined] = await listPromotionDrafts();
    const card = (id: string, label: string) => `<div class="card">
      <button data-bs-target="#collapse${id}">${label}</button>
      <div class="card-body">${label}內容
        <button value="/tscccms/register/selectOther/CC${id}">登錄</button>
      </div></div>`;
    const a = card('1', '第一項');
    const b = card('2', '第二項');
    const splitPage = (cards: string) => `${title}<div class="offer-row">
      <div id="offer-accordion">${cards}</div></div>`;

    const run = await runBankRewardImport(importer(splitPage(a + b)));
    await runBankRewardImport(importer(splitPage(b + a)));
    const drafts = await listPromotionDrafts();
    const children = drafts.filter((draft) => draft.supersedesDraftId === combined.id);
    expect(run.status).toBe('partial');
    expect(drafts).toHaveLength(3);
    expect(children).toHaveLength(2);
    expect(drafts.find((draft) => draft.id === combined.id)?.status).toBe('superseded');
  });

  test('marks run completed when adapter returns candidates without warnings', async () => {
    const adapter: BankRewardSourceAdapter = {
      bank: 'taishin',
      source: 'bank-taishin',
      import: jest.fn().mockResolvedValue({
        candidates: [createCandidate()],
        warnings: []
      })
    };

    const run = await runBankRewardImport(adapter);

    expect(run).toMatchObject({
      source: 'bank-taishin',
      status: 'completed',
      draftCount: 1,
      errorMessage: null
    });

    await expect(listPromotionDrafts()).resolves.toEqual([
      expect.objectContaining({
        importRunId: run.id,
        source: 'bank-taishin',
        sourceFingerprint: 'bank-taishin:merchant:example:v1',
        status: 'pending_review'
      })
    ]);
    await expect(listImportRuns()).resolves.toEqual([
      expect.objectContaining({
        id: run.id,
        source: 'bank-taishin',
        status: 'completed',
        draftCount: 1,
        errorMessage: null
      })
    ]);
    await expect(prisma.promotion.count()).resolves.toBe(0);
  });

  test('marks run partial when warnings coexist with successful candidates', async () => {
    const warning = 'failed to fetch detail page: https://official.example/reward/2 (404 Not Found)';
    const adapter: BankRewardSourceAdapter = {
      bank: 'fubon',
      source: 'bank-fubon',
      import: jest.fn().mockResolvedValue({
        candidates: [
          createCandidate({
            source: 'bank-fubon',
            sourceFingerprint: 'bank-fubon:merchant:example:v1',
            sourceIdentity: 'bank-fubon:merchant:example',
            sourceVersion: 'v1',
            sourceUrl: 'https://official.example/reward/1'
          })
        ],
        warnings: [warning]
      })
    };

    const run = await runBankRewardImport(adapter);

    expect(run).toMatchObject({
      source: 'bank-fubon',
      status: 'partial',
      draftCount: 1,
      errorMessage: warning
    });

    await expect(listPromotionDrafts()).resolves.toEqual([
      expect.objectContaining({
        importRunId: run.id,
        source: 'bank-fubon',
        sourceFingerprint: 'bank-fubon:merchant:example:v1',
        status: 'pending_review'
      })
    ]);
    await expect(listImportRuns()).resolves.toEqual([
      expect.objectContaining({
        id: run.id,
        source: 'bank-fubon',
        status: 'partial',
        draftCount: 1,
        errorMessage: warning
      })
    ]);
    await expect(prisma.promotion.count()).resolves.toBe(0);
  });

  test('marks run failed when warnings exist but no candidate succeeded', async () => {
    const warning = 'failed to fetch detail page: https://official.example/reward/1 (500)';
    const adapter: BankRewardSourceAdapter = {
      bank: 'taishin',
      source: 'bank-taishin',
      import: jest.fn().mockResolvedValue({
        candidates: [],
        warnings: [warning]
      })
    };

    const run = await runBankRewardImport(adapter);

    expect(run).toMatchObject({
      source: 'bank-taishin',
      status: 'failed',
      draftCount: 0,
      errorMessage: warning
    });

    await expect(listPromotionDrafts()).resolves.toEqual([]);
    await expect(listImportRuns()).resolves.toEqual([
      expect.objectContaining({
        id: run.id,
        source: 'bank-taishin',
        status: 'failed',
        draftCount: 0,
        errorMessage: warning
      })
    ]);
    await expect(prisma.promotion.count()).resolves.toBe(0);
  });

  test('marks run completed with zero drafts for recognized empty listings without warnings', async () => {
    const adapter: BankRewardSourceAdapter = {
      bank: 'taishin',
      source: 'bank-taishin',
      import: jest.fn().mockResolvedValue({
        candidates: [],
        warnings: []
      })
    };

    const run = await runBankRewardImport(adapter);

    expect(run).toMatchObject({
      source: 'bank-taishin',
      status: 'completed',
      draftCount: 0,
      errorMessage: null
    });

    await expect(listPromotionDrafts()).resolves.toEqual([]);
    await expect(listImportRuns()).resolves.toEqual([
      expect.objectContaining({
        id: run.id,
        source: 'bank-taishin',
        status: 'completed',
        draftCount: 0,
        errorMessage: null
      })
    ]);
  });

  test('records failed run and rethrows listing or adapter errors', async () => {
    const adapter: BankRewardSourceAdapter = {
      bank: 'taishin',
      source: 'bank-taishin',
      import: jest.fn().mockRejectedValue(new Error('unrecognized list layout for taishin'))
    };

    await expect(runBankRewardImport(adapter)).rejects.toThrow('unrecognized list layout for taishin');

    await expect(listImportRuns()).resolves.toEqual([
      expect.objectContaining({
        source: 'bank-taishin',
        status: 'failed',
        errorMessage: 'unrecognized list layout for taishin'
      })
    ]);
    await expect(listPromotionDrafts()).resolves.toEqual([]);
    await expect(prisma.promotion.count()).resolves.toBe(0);
  });

  test('retains all-detail warning URLs in the failed run diagnostics', async () => {
    const listUrl = 'https://mkp.taishinbank.com.tw/tscccms/promotion/offerList/A';
    const detailUrl = 'https://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/WM_20260903141803056';
    const adapter = createTaishinRewardImporter(async (url) => {
      if (url === listUrl) {
        return '<a class="card-holder" href="/tscccms/promotion/detail/WM_20260903141803056">offer</a>';
      }
      if (url === detailUrl) {
        return '<h1 class="content-title">活動標題</h1>';
      }
      throw new Error(`unexpected URL ${url}`);
    });

    await expect(runBankRewardImport(adapter)).rejects.toThrow(detailUrl);

    await expect(listImportRuns()).resolves.toEqual([
      expect.objectContaining({
        source: 'bank-taishin',
        status: 'failed',
        errorMessage: expect.stringContaining(detailUrl)
      })
    ]);
  });
});
