import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../lib/prisma';
import { RepositoryConflictError, RepositoryValidationError } from '../repositories/errors';
import { addAcceptance } from '../repositories/merchantPaymentAcceptanceRepository';
import { createMerchant } from '../repositories/merchantRepository';
import { createPaymentMethod } from '../repositories/paymentMethodRepository';
import {
  completeImportRun,
  createImportRun,
  failImportRun,
  listImportRuns,
  listPromotionDrafts,
  publishPromotionDraft,
  reopenPromotionDraft,
  rejectPromotionDraft,
  updatePromotionDraft,
  upsertBankRewardDraft,
  upsertPendingDraft
} from '../repositories/promotionImportRepository';
import type {
  BankRewardDraftInput,
  ImportedPromotionDraft,
  PromotionDraftReviewInput
} from '../repositories/types';

describe('promotion import repository', () => {
  const concurrentPrisma = new PrismaClient({
    datasources: {
      db: {
        url: process.env.DATABASE_URL
      }
    }
  });

  beforeEach(async () => {
    await prisma.promotion.deleteMany();
    await prisma.promotionDraft.deleteMany();
    await prisma.rewardRule.deleteMany();
    await prisma.merchantBranch.deleteMany();
    await prisma.outlet.deleteMany();
    await prisma.merchantPaymentAcceptance.deleteMany();
    await prisma.importRun.deleteMany();
    await prisma.merchant.deleteMany();
    await prisma.card.deleteMany();
    await prisma.issuer.deleteMany();
    await prisma.paymentMethod.deleteMany();
  });

  afterAll(async () => {
    await concurrentPrisma.$disconnect();
    await prisma.$disconnect();
  });

  async function createDraftFixture(overrides: Partial<ImportedPromotionDraft> = {}) {
    const run = await createImportRun(overrides.source ?? 'line-pay');
    const source = overrides.source ?? 'line-pay';
    const input: ImportedPromotionDraft = {
      importRunId: run.id,
      source,
      sourceFingerprint: overrides.sourceFingerprint ?? `${source}:summer-offer`,
      sourceUrl: overrides.sourceUrl ?? 'https://example.com/summer',
      sourceTitle: overrides.sourceTitle ?? 'Summer offer',
      sourceContent: overrides.sourceContent ?? '3% cashback',
      fetchedAt: overrides.fetchedAt ?? new Date('2026-09-14T00:00:00.000Z'),
      parsedCashbackRate: overrides.parsedCashbackRate,
      parsedAmountThreshold: overrides.parsedAmountThreshold,
      parsedValidityStart: overrides.parsedValidityStart,
      parsedValidityEnd: overrides.parsedValidityEnd
    };

    const draft = await upsertPendingDraft(input);

    return { run, draft, input };
  }

  async function createReviewedDraftFixture() {
    const merchant = await createMerchant('Review Mart');
    const paymentMethod = await createPaymentMethod({ name: 'Review Pay', type: 'mobile_payment' });
    await addAcceptance(merchant.id, paymentMethod.id);
    const { draft } = await createDraftFixture();
    const reviewInput: PromotionDraftReviewInput = {
      merchantId: merchant.id,
      paymentMethodId: paymentMethod.id,
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [paymentMethod.id],
      cashbackRate: 0.05,
      amountThreshold: 100,
      validityStart: new Date('2026-09-01T00:00:00.000Z'),
      validityEnd: new Date('2026-09-30T23:59:59.000Z'),
      promotionNote: 'Verified manually'
    };

    return { draft, merchant, paymentMethod, reviewInput };
  }

  async function createBankDraftFixture(overrides: Partial<BankRewardDraftInput> = {}) {
    const source = overrides.source ?? 'bank-taishin';
    const run = await createImportRun(source);
    const input: BankRewardDraftInput = {
      importRunId: run.id,
      source,
      sourceIdentity: overrides.sourceIdentity ?? `${source}:merchant:example`,
      sourceVersion: overrides.sourceVersion ?? 'v1',
      sourceFingerprint: overrides.sourceFingerprint ?? `${source}:merchant:example:v1`,
      sourceUrl: overrides.sourceUrl ?? 'https://official.example/bank/reward',
      sourceTitle: overrides.sourceTitle ?? 'Bank reward',
      sourceContent: overrides.sourceContent ?? 'up to 8% cashback',
      fetchedAt: overrides.fetchedAt ?? new Date('2026-10-01T00:00:00.000Z'),
      parsedBenefitType: overrides.parsedBenefitType,
      parsedCashbackRate: overrides.parsedCashbackRate,
      parsedFixedDiscountAmount: overrides.parsedFixedDiscountAmount,
      parsedAmountThreshold: overrides.parsedAmountThreshold,
      parsedValidityStart: overrides.parsedValidityStart,
      parsedValidityEnd: overrides.parsedValidityEnd,
      suggestions: overrides.suggestions ?? {
        merchantNames: ['Example Mart'],
        issuerNames: ['Taishin Bank'],
        cardNames: ['Infinite Card'],
        networkNames: ['VISA']
      }
    };

    const draft = await upsertBankRewardDraft(input);
    return { run, input, draft };
  }

  test('replaces a published combined draft when its independent offers are published', async () => {
    const merchant = await createMerchant('Split Merchant');
    const visa = await createPaymentMethod({ name: 'Split VISA', type: 'credit_card' });
    const issuer = await prisma.issuer.create({
      data: { name: 'Split Issuer', normalizedName: 'split issuer' }
    });
    const card = await prisma.card.create({
      data: { name: 'Split Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visa.id }] } }
    });
    const review = (id: number) => updatePromotionDraft(id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuer.id],
      cardIds: [card.id],
      cashbackRate: 0.03,
      amountThreshold: 100,
      validityStart: new Date('2026-10-01T00:00:00.000Z'),
      validityEnd: new Date('2026-12-31T23:59:59.000Z')
    });
    const { draft: combined, input } = await createBankDraftFixture();
    await review(combined.id);
    await publishPromotionDraft(combined.id);

    const firstInput = {
      ...input,
      sourceIdentity: `${input.sourceIdentity}#registration=CC1`,
      sourceFingerprint: 'split-first',
      legacySourceIdentity: input.sourceIdentity
    };
    const secondInput = {
      ...input,
      sourceIdentity: `${input.sourceIdentity}#registration=CC2`,
      sourceFingerprint: 'split-second',
      legacySourceIdentity: input.sourceIdentity
    };
    const first = await upsertBankRewardDraft(firstInput);
    const second = await upsertBankRewardDraft(secondInput);
    expect(first.supersedesDraftId).toBe(combined.id);
    expect(second.supersedesDraftId).toBe(combined.id);
    await review(first.id);
    await publishPromotionDraft(first.id);
    await review(second.id);
    await publishPromotionDraft(second.id);

    const promotions = await prisma.promotion.findMany({
      orderBy: { id: 'asc' }, select: { active: true }
    });
    expect(promotions.map((promotion) => promotion.active)).toEqual([false, true, true]);
  });

  test('does not recreate a combined draft when a split source loses its section layout', async () => {
    const url = 'https://official.example/bank/split';
    const identity = `bank-taishin:${url}`;
    const { input } = await createBankDraftFixture({
      sourceUrl: url,
      sourceIdentity: `${identity}#registration=CC1`,
      sourceFingerprint: 'split-layout-1'
    });

    await expect(upsertBankRewardDraft({
      ...input,
      sourceIdentity: identity,
      sourceFingerprint: 'combined-layout'
    })).rejects.toThrow('independent offers already exist');
    expect(await prisma.promotionDraft.count()).toBe(1);
  });

  test('prevents a reopened combined draft from being published after splitting', async () => {
    const { draft, input } = await createBankDraftFixture();
    await rejectPromotionDraft(draft.id, 'Needs review');
    const splitInput = {
      ...input,
      sourceIdentity: `${input.sourceIdentity}#registration=CC1`,
      sourceFingerprint: 'split-stale-parent',
      legacySourceIdentity: input.sourceIdentity
    };
    await upsertBankRewardDraft(splitInput);
    await reopenPromotionDraft(draft.id);

    await expect(publishPromotionDraft(draft.id)).rejects.toThrow('promotion draft is stale');
  });

  async function withConcurrentDraftFinalization<T>(
    _draftId: number,
    finalizeDraft: () => Promise<unknown>,
    action: () => Promise<T>
  ): Promise<T> {
    const originalTransaction = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    const transactionSpy = jest.spyOn(prisma, '$transaction');

    transactionSpy.mockImplementationOnce((async (...args: unknown[]) => {
      await finalizeDraft();
      return originalTransaction(...args);
    }) as never);

    try {
      return await action();
    } finally {
      transactionSpy.mockRestore();
    }
  }

  async function publishDraftConcurrently(draftId: number): Promise<void> {
    await concurrentPrisma.$transaction(async (transaction) => {
      const draft = await transaction.promotionDraft.findUniqueOrThrow({
        where: { id: draftId },
        select: {
          merchantId: true,
          paymentMethodId: true,
          cashbackRate: true,
          amountThreshold: true,
          validityStart: true,
          validityEnd: true,
          promotionNote: true
        }
      });

      const rewardRule = await transaction.rewardRule.create({
        data: {
          merchantId: draft.merchantId!,
          paymentMethodId: draft.paymentMethodId!,
          cashbackRate: draft.cashbackRate!,
          amountThreshold: draft.amountThreshold!,
          validityStart: draft.validityStart!,
          validityEnd: draft.validityEnd!,
          promotionNote: draft.promotionNote
        }
      });

      await transaction.promotionDraft.update({
        where: { id: draftId },
        data: {
          status: 'published',
          rewardRuleId: rewardRule.id,
          reviewedAt: new Date('2026-09-15T00:00:00.000Z'),
          rejectionReason: null
        }
      });
    });
  }

  test('records import run lifecycle transitions', async () => {
    const completedRun = await createImportRun('line-pay');
    const failedRun = await createImportRun('jko-pay');

    await completeImportRun(completedRun.id, 2);
    await failImportRun(failedRun.id, 'source fetch failed');

    const runs = await listImportRuns();
    const persistedCompletedRun = runs.find((run) => run.id === completedRun.id);
    const persistedFailedRun = runs.find((run) => run.id === failedRun.id);

    expect(completedRun).toMatchObject({
      source: 'line-pay',
      status: 'running',
      draftCount: 0,
      errorMessage: null,
      completedAt: null
    });
    expect(persistedCompletedRun).toMatchObject({
      id: completedRun.id,
      status: 'completed',
      draftCount: 2,
      errorMessage: null
    });
    expect(persistedCompletedRun?.completedAt).toBeInstanceOf(Date);
    expect(persistedFailedRun).toMatchObject({
      id: failedRun.id,
      status: 'failed',
      draftCount: 0,
      errorMessage: 'source fetch failed'
    });
    expect(persistedFailedRun?.completedAt).toBeInstanceOf(Date);
  });

  test('updates a repeated pending draft without changing its identity', async () => {
    const { draft: first, input } = await createDraftFixture();
    const nextRun = await createImportRun('line-pay');

    const second = await upsertPendingDraft({
      ...input,
      importRunId: nextRun.id,
      sourceContent: '5% cashback',
      parsedCashbackRate: 0.05
    });

    expect(second).toMatchObject({
      id: first.id,
      importRunId: nextRun.id,
      sourceContent: '5% cashback',
      parsedCashbackRate: 0.05,
      status: 'pending_review'
    });
  });

  test('does not overwrite a draft finalized during a repeated import', async () => {
    const { draft, input } = await createDraftFixture();
    const nextRun = await createImportRun('line-pay');

    const repeated = await withConcurrentDraftFinalization(
      draft.id,
      async () => {
        await concurrentPrisma.promotionDraft.update({
          where: { id: draft.id },
          data: {
            status: 'rejected',
            reviewedAt: new Date('2026-09-15T00:00:00.000Z'),
            rejectionReason: 'Concurrent review'
          }
        });
      },
      () =>
        upsertPendingDraft({
          ...input,
          importRunId: nextRun.id,
          sourceContent: 'changed source text',
          parsedCashbackRate: 0.08
        })
    );

    expect(repeated).toMatchObject({
      id: draft.id,
      importRunId: input.importRunId,
      status: 'rejected',
      sourceContent: input.sourceContent,
      parsedCashbackRate: null,
      rejectionReason: 'Concurrent review'
    });
  });

  test('lists promotion drafts by optional status filter', async () => {
    const { draft: pendingDraft } = await createDraftFixture({ sourceFingerprint: 'line-pay:pending' });
    const { draft: rejectedDraft } = await createDraftFixture({ sourceFingerprint: 'line-pay:rejected' });

    await rejectPromotionDraft(rejectedDraft.id, 'Offer is out of scope');

    const allDrafts = await listPromotionDrafts();
    const pendingDrafts = await listPromotionDrafts('pending_review');

    expect(allDrafts.map((draft) => draft.id).sort((left, right) => left - right)).toEqual(
      [pendingDraft.id, rejectedDraft.id].sort((left, right) => left - right)
    );
    expect(pendingDrafts).toHaveLength(1);
    expect(pendingDrafts[0]).toMatchObject({ id: pendingDraft.id, status: 'pending_review' });
  });

  test('returns null when updating a missing draft', async () => {
    const reviewInput: PromotionDraftReviewInput = {
      merchantId: 1,
      paymentMethodId: 2,
      cashbackRate: 0.03,
      amountThreshold: 50,
      validityStart: new Date('2026-09-01T00:00:00.000Z'),
      validityEnd: new Date('2026-09-30T00:00:00.000Z')
    };

    await expect(updatePromotionDraft(999999, reviewInput)).resolves.toBeNull();
  });

  test('clears nullable reviewed fields when explicit nulls are saved', async () => {
    const { draft, reviewInput } = await createReviewedDraftFixture();
    await updatePromotionDraft(draft.id, reviewInput);

    const cleared = await updatePromotionDraft(draft.id, {
      merchantId: null,
      paymentMethodId: null,
      cashbackRate: null,
      amountThreshold: null,
      validityStart: null,
      validityEnd: null,
      promotionNote: null
    });

    expect(cleared).toMatchObject({
      id: draft.id,
      merchantId: null,
      paymentMethodId: null,
      cashbackRate: null,
      amountThreshold: null,
      validityStart: null,
      validityEnd: null,
      promotionNote: null,
      cashbackRateReviewed: true,
      amountThresholdReviewed: true,
      validityStartReviewed: true,
      validityEndReviewed: true
    });
    await expect(
      prisma.promotionDraft.findUnique({
        where: { id: draft.id },
        select: {
          merchantId: true,
          paymentMethodId: true,
          cashbackRate: true,
          amountThreshold: true,
          validityStart: true,
          validityEnd: true,
          promotionNote: true,
          cashbackRateReviewed: true,
          amountThresholdReviewed: true,
          validityStartReviewed: true,
          validityEndReviewed: true
        }
      })
    ).resolves.toMatchObject({
      merchantId: null,
      paymentMethodId: null,
      cashbackRate: null,
      amountThreshold: null,
      validityStart: null,
      validityEnd: null,
      promotionNote: null,
      cashbackRateReviewed: true,
      amountThresholdReviewed: true,
      validityStartReviewed: true,
      validityEndReviewed: true
    });
  });

  test('requires review for parsed fields that change on a pending draft re-import', async () => {
    const { draft, reviewInput } = await createReviewedDraftFixture();
    const run = await createImportRun('line-pay');
    const input: ImportedPromotionDraft = {
      importRunId: run.id,
      source: 'line-pay',
      sourceFingerprint: draft.sourceFingerprint,
      sourceUrl: draft.sourceUrl,
      sourceTitle: draft.sourceTitle,
      sourceContent: draft.sourceContent,
      fetchedAt: draft.fetchedAt
    };
    await updatePromotionDraft(draft.id, reviewInput);
    await updatePromotionDraft(draft.id, {
      cashbackRate: null,
      amountThreshold: null,
      validityStart: null,
      validityEnd: null
    });

    const nextRun = await createImportRun('line-pay');
    const repeated = await upsertPendingDraft({
      ...input,
      importRunId: nextRun.id,
      sourceContent: '8% cashback through October',
      parsedCashbackRate: 0.08,
      parsedAmountThreshold: 800,
      parsedValidityStart: new Date('2026-10-01T00:00:00.000Z'),
      parsedValidityEnd: new Date('2026-10-31T23:59:59.999Z')
    });

    expect(repeated).toMatchObject({
      id: draft.id,
      importRunId: nextRun.id,
      sourceContent: '8% cashback through October',
      parsedCashbackRate: 0.08,
      parsedAmountThreshold: 800,
      cashbackRate: null,
      amountThreshold: null,
      validityStart: null,
      validityEnd: null,
      cashbackRateReviewed: false,
      amountThresholdReviewed: false,
      validityStartReviewed: false,
      validityEndReviewed: false
    });
  });

  test('requires review again when an imported parsed value changes', async () => {
    const { draft } = await createDraftFixture({ parsedCashbackRate: 0.03 });
    await updatePromotionDraft(draft.id, {
      cashbackRate: 0.05
    });
    const nextRun = await createImportRun('line-pay');

    const repeated = await upsertPendingDraft({
      importRunId: nextRun.id,
      source: 'line-pay',
      sourceFingerprint: draft.sourceFingerprint,
      sourceUrl: draft.sourceUrl,
      sourceTitle: draft.sourceTitle,
      sourceContent: '8% cashback',
      fetchedAt: draft.fetchedAt,
      parsedCashbackRate: 0.08
    });

    expect(repeated).toMatchObject({
      parsedCashbackRate: 0.08,
      cashbackRate: 0.05,
      cashbackRateReviewed: false
    });
  });

  test('clears scope relations that no longer apply after an origin change', async () => {
    const originMerchant = await createMerchant('Scope Merchant');
    const excludedMerchant = await createMerchant('Excluded Scope Merchant');
    const outlet = await prisma.outlet.create({
      data: { name: 'Scope Outlet', normalizedName: 'scopeoutlet' }
    });
    const excludedBranch = await prisma.merchantBranch.create({
      data: {
        merchantId: excludedMerchant.id,
        name: 'Excluded Outlet branch',
        normalizedName: 'excludedoutletbranch',
        outletId: outlet.id
      }
    });
    const { draft } = await createDraftFixture();
    await updatePromotionDraft(draft.id, {
      originType: 'outlet',
      originOutletIds: [outlet.id],
      eligibilityType: 'outlet',
      excludedMerchantIds: [excludedMerchant.id],
      excludedBranchIds: [excludedBranch.id]
    });

    const updated = await updatePromotionDraft(draft.id, {
      originType: 'merchant',
      originMerchantIds: [originMerchant.id],
      eligibilityType: 'merchant_wide'
    });

    expect(updated).toMatchObject({
      originType: 'merchant',
      originMerchantIds: [originMerchant.id],
      originOutletIds: [],
      eligibilityType: 'merchant_wide',
      eligibleBranchIds: [],
      excludedMerchantIds: [],
      excludedBranchIds: []
    });
  });

  test('rejects a draft only with a non-empty reason and records review metadata', async () => {
    const { draft } = await createDraftFixture();

    await expect(rejectPromotionDraft(draft.id, '   ')).rejects.toBeInstanceOf(RepositoryValidationError);

    const rejected = await rejectPromotionDraft(draft.id, ' Not eligible for review ');

    expect(rejected).toMatchObject({
      id: draft.id,
      status: 'rejected',
      rejectionReason: 'Not eligible for review'
    });
    expect(rejected?.reviewedAt).toBeInstanceOf(Date);
    await expect(rejectPromotionDraft(999999, 'Missing draft')).resolves.toBeNull();
  });

  test('reopens only rejected drafts and retains rejection context', async () => {
    const { draft } = await createDraftFixture();
    await expect(reopenPromotionDraft(draft.id)).rejects.toBeInstanceOf(RepositoryConflictError);

    await rejectPromotionDraft(draft.id, 'Rejected by mistake');
    const reopened = await reopenPromotionDraft(draft.id);

    expect(reopened).toMatchObject({
      id: draft.id,
      status: 'pending_review',
      rejectionReason: 'Rejected by mistake',
      sourceFingerprint: draft.sourceFingerprint,
      reviewedAt: null
    });
    await expect(reopenPromotionDraft(draft.id)).rejects.toBeInstanceOf(RepositoryConflictError);
    await expect(reopenPromotionDraft(999999)).resolves.toBeNull();
  });

  test('publishes a reviewed draft only when its payment method is accepted', async () => {
    const { draft, merchant, paymentMethod, reviewInput } = await createReviewedDraftFixture();

    const updatedDraft = await updatePromotionDraft(draft.id, reviewInput);
    const published = await publishPromotionDraft(draft.id);

    expect(updatedDraft).toMatchObject({
      id: draft.id,
      merchantId: merchant.id,
      paymentMethodId: paymentMethod.id,
      cashbackRate: 0.05,
      amountThreshold: 100,
      status: 'pending_review'
    });

    expect(typeof updatedDraft?.cashbackRate).toBe('number');
    expect(published).toMatchObject({
      draft: expect.objectContaining({
        id: draft.id,
        status: 'published',
        merchantId: merchant.id,
        paymentMethodId: paymentMethod.id
      }),
      promotion: expect.objectContaining({
        originType: 'merchant',
        originMerchantIds: [merchant.id],
        eligibilityType: 'merchant_wide',
        paymentMethodIds: [paymentMethod.id],
        cashbackRate: 0.05,
        amountThreshold: 100
      })
    });
    expect(published.draft.rewardRuleId).toBeNull();
    await expect(reopenPromotionDraft(draft.id)).rejects.toBeInstanceOf(RepositoryConflictError);
    await expect(
      prisma.promotion.findUnique({
        where: { sourceDraftId: draft.id },
        select: { promotionNote: true }
      })
    ).resolves.toMatchObject({ promotionNote: 'Verified manually' });
  });

  test('round-trips and publishes issuer and card scopes, and rejects invalid ones', async () => {
    const { draft, paymentMethod, reviewInput } = await createReviewedDraftFixture();
    const network = await prisma.paymentMethod.create({
      data: { name: 'Scope VISA', normalizedName: 'scopevisa', type: 'credit_card' }
    });
    const issuer = await prisma.issuer.create({ data: { name: 'Scope Bank', normalizedName: 'scopebank' } });
    const card = await prisma.card.create({
      data: { name: 'Scope Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: network.id }] } }
    });

    await expect(updatePromotionDraft(draft.id, { issuerIds: [issuer.id + 999] }))
      .rejects.toBeInstanceOf(RepositoryValidationError);
    await expect(updatePromotionDraft(draft.id, { cardIds: [card.id, card.id] }))
      .rejects.toBeInstanceOf(RepositoryValidationError);
    await expect(updatePromotionDraft(draft.id, { cardIds: [card.id + 999] }))
      .rejects.toBeInstanceOf(RepositoryValidationError);

    const updated = await updatePromotionDraft(draft.id, {
      ...reviewInput,
      paymentMethodIds: [paymentMethod.id],
      issuerIds: [issuer.id],
      cardIds: [card.id]
    });
    expect(updated).toMatchObject({ issuerIds: [issuer.id], cardIds: [card.id] });

    const untouched = await updatePromotionDraft(draft.id, { promotionNote: 'Still scoped' });
    expect(untouched).toMatchObject({ issuerIds: [issuer.id], cardIds: [card.id] });

    const published = await publishPromotionDraft(draft.id);
    expect(published.promotion).toMatchObject({ issuerIds: [issuer.id], cardIds: [card.id] });
    await expect(prisma.promotionCard.count({ where: { promotionId: published.promotion.id } })).resolves.toBe(1);
  });

  test('publishes drafts without scopes as network-wide promotions', async () => {
    const { draft, reviewInput } = await createReviewedDraftFixture();
    await updatePromotionDraft(draft.id, reviewInput);

    const published = await publishPromotionDraft(draft.id);

    expect(published.draft).toMatchObject({ issuerIds: [], cardIds: [] });
    expect(published.promotion).toMatchObject({ issuerIds: [], cardIds: [] });
  });

  test('publishes explicit Merchant branch and Outlet exclusion scopes without creating RewardRules', async () => {
    const originMerchant = await createMerchant('Sanyou Cosmetics');
    const excludedMerchant = await createMerchant('Excluded Merchant');
    const paymentMethod = await createPaymentMethod({ name: 'iPASS MONEY', type: 'mobile_payment' });
    await addAcceptance(originMerchant.id, paymentMethod.id);
    const outlet = await prisma.outlet.create({
      data: { name: 'LaLaport Nangang', normalizedName: 'lalaportnangang', location: 'Nangang' }
    });
    const branch = await prisma.merchantBranch.create({
      data: {
        merchantId: originMerchant.id,
        name: 'Nangang branch',
        normalizedName: 'nangangbranch',
        outletId: outlet.id
      }
    });
    const merchantDraft = await createDraftFixture({ sourceFingerprint: 'test:merchant-scope' });
    await updatePromotionDraft(merchantDraft.draft.id, {
      merchantId: originMerchant.id,
      paymentMethodId: paymentMethod.id,
      originType: 'merchant',
      originMerchantIds: [originMerchant.id],
      eligibilityType: 'selected_branches',
      eligibleBranchIds: [branch.id],
      excludedMerchantIds: [excludedMerchant.id],
      excludedBranchIds: [],
      paymentMethodIds: [paymentMethod.id],
      cashbackRate: 0.05,
      amountThreshold: 100,
      validityStart: new Date('2026-09-01T00:00:00.000Z'),
      validityEnd: new Date('2026-09-30T23:59:59.000Z')
    });
    const outletDraft = await createDraftFixture({ sourceFingerprint: 'test:outlet-scope' });
    await updatePromotionDraft(outletDraft.draft.id, {
      originType: 'outlet',
      originOutletIds: [outlet.id],
      eligibilityType: 'outlet',
      eligibleBranchIds: [],
      excludedMerchantIds: [excludedMerchant.id],
      excludedBranchIds: [],
      paymentMethodIds: [paymentMethod.id],
      cashbackRate: 0.03,
      amountThreshold: 0,
      validityStart: new Date('2026-09-01T00:00:00.000Z'),
      validityEnd: new Date('2026-09-30T23:59:59.000Z')
    });

    await publishPromotionDraft(merchantDraft.draft.id);
    await publishPromotionDraft(outletDraft.draft.id);

    const promotions = await prisma.promotion.findMany({
      orderBy: { sourceDraftId: 'asc' },
      include: {
        originMerchants: true,
        originOutlets: true,
        paymentMethods: true,
        eligibleBranches: true,
        excludedMerchants: true,
        excludedBranches: true
      }
    });
    expect(promotions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        originType: 'merchant',
        originMerchants: [expect.objectContaining({ merchantId: originMerchant.id })],
        eligibilityType: 'selected_branches',
        eligibleBranches: [expect.objectContaining({ branchId: branch.id })],
        excludedMerchants: [expect.objectContaining({ merchantId: excludedMerchant.id })],
        paymentMethods: [expect.objectContaining({ paymentMethodId: paymentMethod.id })]
      }),
      expect.objectContaining({
        originType: 'outlet',
        originOutlets: [expect.objectContaining({ outletId: outlet.id })],
        eligibilityType: 'outlet',
        excludedMerchants: [expect.objectContaining({ merchantId: excludedMerchant.id })],
        paymentMethods: [expect.objectContaining({ paymentMethodId: paymentMethod.id })]
      })
    ]));
    await expect(prisma.rewardRule.count()).resolves.toBe(0);
  });

  test('maps a publish-time foreign-key race to a catalog conflict', async () => {
    const { draft, reviewInput } = await createReviewedDraftFixture();
    await updatePromotionDraft(draft.id, reviewInput);
    const foreignKeyError = new Prisma.PrismaClientKnownRequestError('foreign key violation', {
      code: 'P2003',
      clientVersion: Prisma.prismaVersion.client
    });
    const transactionSpy = jest.spyOn(prisma, '$transaction');
    transactionSpy.mockImplementationOnce((async (
      callback: (transaction: Prisma.TransactionClient) => Promise<unknown>
    ) => callback({
      promotionDraft: prisma.promotionDraft,
      merchant: prisma.merchant,
      paymentMethod: prisma.paymentMethod,
      merchantPaymentAcceptance: prisma.merchantPaymentAcceptance,
      promotion: {
        create: jest.fn().mockRejectedValue(foreignKeyError)
      }
    } as unknown as Prisma.TransactionClient)) as never);

    try {
      await expect(publishPromotionDraft(draft.id)).rejects.toMatchObject({
        constructor: RepositoryConflictError,
        message: 'promotion catalog relationships changed; refresh the draft'
      });
    } finally {
      transactionSpy.mockRestore();
    }

    await expect(
      prisma.promotionDraft.findUnique({
        where: { id: draft.id },
        select: { status: true, rewardRuleId: true }
      })
    ).resolves.toMatchObject({ status: 'pending_review', rewardRuleId: null });
  });

  test('rejects stale review updates after a concurrent publish', async () => {
    const { draft, reviewInput } = await createReviewedDraftFixture();
    await updatePromotionDraft(draft.id, reviewInput);

    await expect(
      withConcurrentDraftFinalization(
        draft.id,
        () => publishDraftConcurrently(draft.id),
        () =>
          updatePromotionDraft(draft.id, {
            ...reviewInput,
            cashbackRate: 0.09
          })
      )
    ).rejects.toBeInstanceOf(RepositoryConflictError);

    const persistedDraft = await prisma.promotionDraft.findUnique({
      where: { id: draft.id },
      select: {
        status: true,
        cashbackRate: true,
        rewardRuleId: true
      }
    });

    expect(persistedDraft).toMatchObject({
      status: 'published',
      rewardRuleId: expect.any(Number)
    });
    expect(Number(persistedDraft?.cashbackRate)).toBe(0.05);
  });

  test('rejects stale draft rejection after a concurrent publish', async () => {
    const { draft, reviewInput } = await createReviewedDraftFixture();
    await updatePromotionDraft(draft.id, reviewInput);

    await expect(
      withConcurrentDraftFinalization(draft.id, () => publishDraftConcurrently(draft.id), () =>
        rejectPromotionDraft(draft.id, 'Stale rejection')
      )
    ).rejects.toBeInstanceOf(RepositoryConflictError);

    await expect(
      prisma.promotionDraft.findUnique({
        where: { id: draft.id },
        select: {
          status: true,
          rejectionReason: true,
          rewardRuleId: true
        }
      })
    ).resolves.toMatchObject({
      status: 'published',
      rejectionReason: null,
      rewardRuleId: expect.any(Number)
    });
  });

  test('does not overwrite a published draft during a later import', async () => {
    const { draft, input } = await createDraftFixture();
    const merchant = await createMerchant('Published Mart');
    const paymentMethod = await createPaymentMethod({ name: 'Published Pay', type: 'mobile_payment' });
    await addAcceptance(merchant.id, paymentMethod.id);
    await updatePromotionDraft(draft.id, {
      merchantId: merchant.id,
      paymentMethodId: paymentMethod.id,
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [paymentMethod.id],
      cashbackRate: 0.04,
      amountThreshold: 0,
      validityStart: new Date('2026-09-01T00:00:00.000Z'),
      validityEnd: new Date('2026-09-30T00:00:00.000Z')
    });
    await publishPromotionDraft(draft.id);

    const nextRun = await createImportRun('line-pay');
    const repeated = await upsertPendingDraft({
      ...input,
      importRunId: nextRun.id,
      sourceContent: 'changed source text'
    });

    expect(repeated).toMatchObject({
      id: draft.id,
      importRunId: input.importRunId,
      status: 'published',
      sourceContent: input.sourceContent
    });
  });

  test('does not overwrite a rejected draft during a later import', async () => {
    const { draft, input } = await createDraftFixture();
    await rejectPromotionDraft(draft.id, 'Offer already ended');
    const nextRun = await createImportRun('line-pay');

    const repeated = await upsertPendingDraft({
      ...input,
      importRunId: nextRun.id,
      sourceContent: 'changed source text'
    });

    expect(repeated).toMatchObject({
      id: draft.id,
      importRunId: input.importRunId,
      status: 'rejected',
      sourceContent: input.sourceContent,
      rejectionReason: 'Offer already ended'
    });
  });

  test('rejects publishing a draft with missing review values and leaves it pending', async () => {
    const { draft } = await createDraftFixture();

    await expect(publishPromotionDraft(draft.id)).rejects.toBeInstanceOf(RepositoryValidationError);
    await expect(
      prisma.promotionDraft.findUnique({
        where: { id: draft.id },
        select: { status: true, rewardRuleId: true }
      })
    ).resolves.toMatchObject({ status: 'pending_review', rewardRuleId: null });
  });

  test('keeps several origin Outlets and prunes excluded branches of a removed Outlet', async () => {
    const merchant = await createMerchant('Multi Outlet Merchant');
    const mallA = await prisma.outlet.create({ data: { name: 'Multi Mall A', normalizedName: 'multimalla' } });
    const mallB = await prisma.outlet.create({ data: { name: 'Multi Mall B', normalizedName: 'multimallb' } });
    const branchA = await prisma.merchantBranch.create({
      data: { merchantId: merchant.id, name: 'Branch A', normalizedName: 'brancha', outletId: mallA.id }
    });
    const branchB = await prisma.merchantBranch.create({
      data: { merchantId: merchant.id, name: 'Branch B', normalizedName: 'branchb', outletId: mallB.id }
    });
    const { draft } = await createDraftFixture();

    const both = await updatePromotionDraft(draft.id, {
      originType: 'outlet',
      originOutletIds: [mallA.id, mallB.id],
      eligibilityType: 'outlet',
      excludedBranchIds: [branchA.id, branchB.id]
    });
    expect(both).toMatchObject({ originOutletIds: expect.arrayContaining([mallA.id, mallB.id]) });
    expect(both?.excludedBranchIds).toHaveLength(2);

    const onlyA = await updatePromotionDraft(draft.id, { originOutletIds: [mallA.id] });
    expect(onlyA?.originOutletIds).toEqual([mallA.id]);
    expect(onlyA?.excludedBranchIds).toEqual([branchA.id]);
  });

  test('rejects publishing a draft whose selected catalog records are missing and leaves it pending', async () => {
    const { draft, reviewInput } = await createReviewedDraftFixture();
    await updatePromotionDraft(draft.id, reviewInput);

    await prisma.$executeRawUnsafe('PRAGMA foreign_keys = OFF');
    await prisma.$executeRawUnsafe(`UPDATE "PromotionDraftOriginMerchant" SET "merchantId" = 999999 WHERE "draftId" = ${draft.id}`);
    await prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON');

    await expect(publishPromotionDraft(draft.id)).rejects.toBeInstanceOf(RepositoryConflictError);
    await expect(
      prisma.promotionDraft.findUnique({
        where: { id: draft.id },
        select: { status: true, rewardRuleId: true }
      })
    ).resolves.toMatchObject({ status: 'pending_review', rewardRuleId: null });
  });

  test('allows publication without acceptance and defers eligibility to recommendations', async () => {
    const merchant = await createMerchant('Missing Acceptance Mart');
    const paymentMethod = await createPaymentMethod({ name: 'Missing Acceptance Pay', type: 'mobile_payment' });
    const { draft } = await createDraftFixture();

    await updatePromotionDraft(draft.id, {
      merchantId: merchant.id,
      paymentMethodId: paymentMethod.id,
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [paymentMethod.id],
      cashbackRate: 0.02,
      amountThreshold: 10,
      validityStart: new Date('2026-09-01T00:00:00.000Z'),
      validityEnd: new Date('2026-09-30T00:00:00.000Z')
    });

    await expect(publishPromotionDraft(draft.id)).resolves.toMatchObject({
      draft: { status: 'published' },
      promotion: { originMerchantIds: [merchant.id], paymentMethodIds: [paymentMethod.id] }
    });
    await expect(
      prisma.promotionDraft.findUnique({
        where: { id: draft.id },
        select: { status: true, rewardRuleId: true }
      })
    ).resolves.toMatchObject({ status: 'published', rewardRuleId: null });
  });

  test('rejects publishing a draft that is no longer pending review', async () => {
    const { draft } = await createDraftFixture();
    await rejectPromotionDraft(draft.id, 'Already reviewed');

    await expect(publishPromotionDraft(draft.id)).rejects.toBeInstanceOf(RepositoryConflictError);
  });

  test('returns an existing bank draft when sourceFingerprint is unchanged', async () => {
    const { draft: first, input } = await createBankDraftFixture();
    const nextRun = await createImportRun(input.source);

    const repeated = await upsertBankRewardDraft({
      ...input,
      importRunId: nextRun.id,
      sourceContent: 'updated source content',
      suggestions: {
        merchantNames: ['Example Mart Updated'],
        issuerNames: ['Taishin Bank'],
        cardNames: ['Infinite Card'],
        networkNames: ['VISA']
      }
    });

    expect(repeated).toMatchObject({
      id: first.id,
      sourceFingerprint: input.sourceFingerprint,
      sourceContent: 'updated source content',
      status: 'pending_review',
      suggestions: {
        merchantNames: ['Example Mart Updated'],
        issuerNames: ['Taishin Bank'],
        cardNames: ['Infinite Card'],
        networkNames: ['VISA']
      }
    });
  });

  test('creates one pending bank change per new source version and supersedes only prior pending version', async () => {
    const merchant = await createMerchant('Versioned Merchant');
    const visa = await createPaymentMethod({ name: 'Versioned VISA', type: 'credit_card' });
    const issuer = await prisma.issuer.create({ data: { name: 'Versioned Issuer', normalizedName: 'versioned issuer' } });
    const card = await prisma.card.create({
      data: {
        name: 'Versioned Card',
        kind: 'credit',
        issuerId: issuer.id,
        networks: { create: [{ networkId: visa.id }] }
      }
    });
    const { draft: first, input } = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:versioned',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:versioned:v1'
    });

    await updatePromotionDraft(first.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuer.id],
      cardIds: [card.id],
      cashbackRate: 0.05,
      amountThreshold: 0,
      validityStart: new Date('2026-10-01T00:00:00.000Z'),
      validityEnd: new Date('2026-10-31T23:59:59.000Z')
    });

    const v2 = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:versioned:v2',
      sourceContent: 'v2 content',
      suggestions: {
        merchantNames: ['Versioned Merchant'],
        issuerNames: ['Versioned Issuer'],
        cardNames: ['Versioned Card'],
        networkNames: ['Versioned VISA']
      }
    });

    const repeatedV2 = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:versioned:v2',
      sourceContent: 'v2 content refreshed',
      suggestions: {
        merchantNames: ['Versioned Merchant 2'],
        issuerNames: ['Versioned Issuer'],
        cardNames: ['Versioned Card'],
        networkNames: ['Versioned VISA']
      }
    });

    const all = await prisma.promotionDraft.findMany({
      where: { source: input.source, sourceIdentity: input.sourceIdentity },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        status: true,
        supersedesDraftId: true,
        sourceVersion: true,
        cashbackRate: true,
        amountThreshold: true,
        validityStart: true,
        validityEnd: true,
        extractionSuggestions: true
      }
    });

    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({
      id: first.id,
      status: 'superseded',
      sourceVersion: 'v1',
      supersedesDraftId: null
    });
    expect(Number(all[0].cashbackRate)).toBe(0.05);
    expect(all[0].amountThreshold).toBe(0);
    expect(all[0].validityStart).toEqual(new Date('2026-10-01T00:00:00.000Z'));
    expect(all[0].validityEnd).toEqual(new Date('2026-10-31T23:59:59.000Z'));

    expect(v2).toMatchObject({
      status: 'pending_review',
      supersedesDraftId: first.id,
      sourceVersion: 'v2',
      suggestions: {
        merchantNames: ['Versioned Merchant'],
        issuerNames: ['Versioned Issuer'],
        cardNames: ['Versioned Card'],
        networkNames: ['Versioned VISA']
      }
    });
    expect(repeatedV2.id).toBe(v2.id);
    expect(repeatedV2.sourceContent).toBe('v2 content refreshed');
    expect(repeatedV2.suggestions?.merchantNames).toEqual(['Versioned Merchant 2']);
  });

  test('returns direct successor id on superseded bank draft lineage', async () => {
    const { draft: first, input } = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:successor-link',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:successor-link:v1'
    });

    const second = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:successor-link:v2'
    });

    const superseded = await listPromotionDrafts('superseded');
    const predecessor = superseded.find((draft) => draft.id === first.id);

    expect(predecessor).toMatchObject({
      id: first.id,
      supersedesDraftId: null,
      supersededByDraftId: second.id
    });
  });

  test('keeps rejected bank versions rejected while creating a new pending change version', async () => {
    const { draft, input } = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:rejected',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:rejected:v1'
    });
    await rejectPromotionDraft(draft.id, 'Rejected v1');

    const changed = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:rejected:v2'
    });

    const previous = await prisma.promotionDraft.findUniqueOrThrow({
      where: { id: draft.id },
      select: { status: true, rejectionReason: true }
    });
    expect(previous).toMatchObject({ status: 'rejected', rejectionReason: 'Rejected v1' });
    expect(changed).toMatchObject({
      status: 'pending_review',
      supersedesDraftId: draft.id,
      sourceVersion: 'v2'
    });
  });

  test('keeps published bank promotions active until the changed version is published', async () => {
    const merchant = await createMerchant('Published Versioned Merchant');
    const visa = await createPaymentMethod({ name: 'Published Versioned VISA', type: 'credit_card' });
    const issuer = await prisma.issuer.create({
      data: { name: 'Published Versioned Issuer', normalizedName: 'published versioned issuer' }
    });
    const card = await prisma.card.create({
      data: {
        name: 'Published Versioned Card',
        kind: 'credit',
        issuerId: issuer.id,
        networks: { create: [{ networkId: visa.id }] }
      }
    });
    const { draft, input } = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:published',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:published:v1'
    });

    await updatePromotionDraft(draft.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuer.id],
      cardIds: [card.id],
      cashbackRate: 0.03,
      amountThreshold: 100,
      validityStart: new Date('2026-10-01T00:00:00.000Z'),
      validityEnd: new Date('2026-10-31T23:59:59.000Z')
    });

    const publishedV1 = await publishPromotionDraft(draft.id);
    const changedV2 = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:published:v2'
    });

    await expect(
      prisma.promotion.findUniqueOrThrow({
        where: { id: publishedV1.promotion.id },
        select: { active: true }
      })
    ).resolves.toMatchObject({ active: true });

    await updatePromotionDraft(changedV2.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuer.id],
      cardIds: [card.id],
      cashbackRate: 0.04,
      amountThreshold: 100,
      validityStart: new Date('2026-11-01T00:00:00.000Z'),
      validityEnd: new Date('2026-11-30T23:59:59.000Z')
    });
    const publishedV2 = await publishPromotionDraft(changedV2.id);

    await expect(
      prisma.promotion.findUniqueOrThrow({
        where: { id: publishedV1.promotion.id },
        select: { active: true }
      })
    ).resolves.toMatchObject({ active: false });
    expect(publishedV2.promotion).toMatchObject({ sourceDraftId: changedV2.id });
  });

  test('keeps published bank promotions active when a changed version is rejected, then deactivates ancestor promotions when a later superseding draft is published', async () => {
    const merchant = await createMerchant('Version Lineage Merchant');
    const visa = await createPaymentMethod({ name: 'Version Lineage VISA', type: 'credit_card' });
    const issuer = await prisma.issuer.create({
      data: { name: 'Version Lineage Issuer', normalizedName: 'version lineage issuer' }
    });
    const card = await prisma.card.create({
      data: {
        name: 'Version Lineage Card',
        kind: 'credit',
        issuerId: issuer.id,
        networks: { create: [{ networkId: visa.id }] }
      }
    });
    const { draft, input } = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:version-lineage',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:version-lineage:v1'
    });

    await updatePromotionDraft(draft.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuer.id],
      cardIds: [card.id],
      cashbackRate: 0.03,
      amountThreshold: 100,
      validityStart: new Date('2026-10-01T00:00:00.000Z'),
      validityEnd: new Date('2026-10-31T23:59:59.000Z')
    });
    const publishedV1 = await publishPromotionDraft(draft.id);

    const changedV2 = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:version-lineage:v2'
    });
    expect(changedV2).toMatchObject({ status: 'pending_review', supersedesDraftId: draft.id });
    await expect(
      prisma.promotion.findUniqueOrThrow({
        where: { id: publishedV1.promotion.id },
        select: { active: true }
      })
    ).resolves.toMatchObject({ active: true });

    await rejectPromotionDraft(changedV2.id, 'Incorrect parsed threshold');
    await expect(
      prisma.promotion.findUniqueOrThrow({
        where: { id: publishedV1.promotion.id },
        select: { active: true }
      })
    ).resolves.toMatchObject({ active: true });

    const changedV3 = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v3',
      sourceFingerprint: 'bank-taishin:merchant:version-lineage:v3'
    });
    expect(changedV3).toMatchObject({ status: 'pending_review', supersedesDraftId: changedV2.id });

    await updatePromotionDraft(changedV3.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuer.id],
      cardIds: [card.id],
      cashbackRate: 0.06,
      amountThreshold: 200,
      validityStart: new Date('2026-11-01T00:00:00.000Z'),
      validityEnd: new Date('2026-11-30T23:59:59.000Z')
    });
    const publishedV3 = await publishPromotionDraft(changedV3.id);

    await expect(
      prisma.promotion.findUniqueOrThrow({
        where: { id: publishedV1.promotion.id },
        select: { active: true }
      })
    ).resolves.toMatchObject({ active: false });
    await expect(
      prisma.promotion.findMany({
        where: { active: true },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          sourceDraftId: true,
          cashbackRate: true,
          amountThreshold: true
        }
      })
    ).resolves.toEqual([
      {
        id: publishedV3.promotion.id,
        sourceDraftId: changedV3.id,
        cashbackRate: new Prisma.Decimal(0.06),
        amountThreshold: 200
      }
    ]);
  });

  test('creates an idempotent review draft when a published source reverts to an older version', async () => {
    const merchant = await createMerchant('Reversion Merchant');
    const visa = await createPaymentMethod({ name: 'Reversion VISA', type: 'credit_card' });
    const issuer = await prisma.issuer.create({
      data: { name: 'Reversion Issuer', normalizedName: 'reversion issuer' }
    });
    const card = await prisma.card.create({
      data: {
        name: 'Reversion Card',
        kind: 'credit',
        issuerId: issuer.id,
        networks: { create: [{ networkId: visa.id }] }
      }
    });
    const review = (draftId: number, cashbackRate: number) =>
      updatePromotionDraft(draftId, {
        originType: 'merchant',
        originMerchantIds: [merchant.id],
        eligibilityType: 'merchant_wide',
        paymentMethodIds: [visa.id],
        issuerIds: [issuer.id],
        cardIds: [card.id],
        cashbackRate,
        amountThreshold: 100,
        validityStart: new Date('2026-10-01T00:00:00.000Z'),
        validityEnd: new Date('2026-10-31T23:59:59.000Z')
      });

    const { draft: versionA, input } = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:reversion',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:reversion:v1',
      fetchedAt: new Date('2026-10-01T00:00:00.000Z')
    });
    await review(versionA.id, 0.03);
    await publishPromotionDraft(versionA.id);

    const versionB = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:reversion:v2',
      sourceContent: 'changed source content',
      fetchedAt: new Date('2026-10-02T00:00:00.000Z')
    });
    await review(versionB.id, 0.05);
    await publishPromotionDraft(versionB.id);

    const reversionRun = await createImportRun('bank-taishin');
    const reversion = await upsertBankRewardDraft({
      ...input,
      importRunId: reversionRun.id,
      fetchedAt: new Date('2026-10-03T00:00:00.000Z')
    });

    expect(reversion).toMatchObject({
      status: 'pending_review',
      sourceIdentity: input.sourceIdentity,
      sourceVersion: 'v1',
      supersedesDraftId: versionB.id
    });
    expect(reversion.sourceFingerprint).not.toBe(input.sourceFingerprint);

    const repeatedRun = await createImportRun('bank-taishin');
    const repeated = await upsertBankRewardDraft({
      ...input,
      importRunId: repeatedRun.id,
      fetchedAt: new Date('2026-10-04T00:00:00.000Z')
    });

    expect(repeated.id).toBe(reversion.id);
    await expect(
      prisma.promotionDraft.count({
        where: { source: input.source, sourceIdentity: input.sourceIdentity }
      })
    ).resolves.toBe(3);
    await expect(
      prisma.promotionDraft.findMany({
        where: { source: input.source, sourceIdentity: input.sourceIdentity },
        orderBy: { id: 'asc' },
        select: { id: true, status: true, sourceVersion: true }
      })
    ).resolves.toEqual([
      { id: versionA.id, status: 'published', sourceVersion: 'v1' },
      { id: versionB.id, status: 'published', sourceVersion: 'v2' },
      { id: reversion.id, status: 'pending_review', sourceVersion: 'v1' }
    ]);
  });

  test('prevents publishing a reopened rejected ancestor after a successor exists', async () => {
    const merchant = await createMerchant('Stale Ancestor Merchant');
    const visa = await createPaymentMethod({ name: 'Stale Ancestor VISA', type: 'credit_card' });
    const issuer = await prisma.issuer.create({
      data: { name: 'Stale Ancestor Issuer', normalizedName: 'stale ancestor issuer' }
    });
    const card = await prisma.card.create({
      data: {
        name: 'Stale Ancestor Card',
        kind: 'credit',
        issuerId: issuer.id,
        networks: { create: [{ networkId: visa.id }] }
      }
    });
    const { draft: ancestor, input } = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:stale-ancestor',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:stale-ancestor:v1'
    });
    await rejectPromotionDraft(ancestor.id, 'Review rejected');

    const successor = await upsertBankRewardDraft({
      ...input,
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:stale-ancestor:v2',
      fetchedAt: new Date('2026-10-02T00:00:00.000Z')
    });
    expect(successor.supersedesDraftId).toBe(ancestor.id);

    await reopenPromotionDraft(ancestor.id);
    await updatePromotionDraft(ancestor.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuer.id],
      cardIds: [card.id],
      cashbackRate: 0.04,
      amountThreshold: 100,
      validityStart: new Date('2026-10-01T00:00:00.000Z'),
      validityEnd: new Date('2026-10-31T23:59:59.000Z')
    });

    await expect(publishPromotionDraft(ancestor.id)).rejects.toMatchObject({
      message: 'promotion draft is stale; a newer lineage version exists'
    });
    await expect(prisma.promotion.count()).resolves.toBe(0);
  });

  test('rejects publishing bank drafts with outlet origins, without card or issuer scope, and with invalid card-network relationships', async () => {
    const merchant = await createMerchant('Validation Merchant');
    const visa = await createPaymentMethod({ name: 'Validation VISA', type: 'credit_card' });
    const mastercard = await createPaymentMethod({ name: 'Validation Mastercard', type: 'credit_card' });
    const issuerA = await prisma.issuer.create({ data: { name: 'Validation Issuer A', normalizedName: 'validation issuer a' } });
    const issuerB = await prisma.issuer.create({ data: { name: 'Validation Issuer B', normalizedName: 'validation issuer b' } });
    const issuerBCard = await prisma.card.create({
      data: {
        name: 'Validation Issuer B Card',
        kind: 'credit',
        issuerId: issuerB.id,
        networks: { create: [{ networkId: mastercard.id }] }
      }
    });
    const issuerACard = await prisma.card.create({
      data: {
        name: 'Validation Issuer A Card',
        kind: 'credit',
        issuerId: issuerA.id,
        networks: { create: [{ networkId: mastercard.id }] }
      }
    });

    const withoutScope = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:without-scope',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:without-scope:v1'
    });
    await updatePromotionDraft(withoutScope.draft.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      cashbackRate: 0.01,
      amountThreshold: 0,
      validityStart: new Date('2026-12-01T00:00:00.000Z'),
      validityEnd: new Date('2026-12-31T23:59:59.000Z')
    });
    await expect(publishPromotionDraft(withoutScope.draft.id)).rejects.toBeInstanceOf(RepositoryValidationError);

    const outletOrigin = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:outlet-origin',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:outlet-origin:v1'
    });
    const outlet = await prisma.outlet.create({
      data: { name: 'Validation Mall', normalizedName: 'validationmall' }
    });
    await updatePromotionDraft(outletOrigin.draft.id, {
      originType: 'outlet',
      originOutletIds: [outlet.id],
      eligibilityType: 'outlet',
      paymentMethodIds: [visa.id],
      issuerIds: [issuerA.id],
      cardIds: [issuerACard.id],
      cashbackRate: 0.02,
      amountThreshold: 0,
      validityStart: new Date('2026-12-01T00:00:00.000Z'),
      validityEnd: new Date('2026-12-31T23:59:59.000Z')
    });
    await expect(publishPromotionDraft(outletOrigin.draft.id)).rejects.toBeInstanceOf(RepositoryValidationError);

    const mismatchedIssuer = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:mismatched-issuer',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:mismatched-issuer:v1'
    });
    await updatePromotionDraft(mismatchedIssuer.draft.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [mastercard.id],
      issuerIds: [issuerA.id],
      cardIds: [issuerBCard.id],
      cashbackRate: 0.02,
      amountThreshold: 0,
      validityStart: new Date('2026-12-01T00:00:00.000Z'),
      validityEnd: new Date('2026-12-31T23:59:59.000Z')
    });
    await expect(publishPromotionDraft(mismatchedIssuer.draft.id)).rejects.toBeInstanceOf(RepositoryValidationError);

    const mismatchedNetwork = await createBankDraftFixture({
      sourceIdentity: 'bank-taishin:merchant:mismatched-network',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:mismatched-network:v1'
    });
    await updatePromotionDraft(mismatchedNetwork.draft.id, {
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [visa.id],
      issuerIds: [issuerA.id],
      cardIds: [issuerACard.id],
      cashbackRate: 0.02,
      amountThreshold: 0,
      validityStart: new Date('2026-12-01T00:00:00.000Z'),
      validityEnd: new Date('2026-12-31T23:59:59.000Z')
    });
    await expect(publishPromotionDraft(mismatchedNetwork.draft.id)).rejects.toBeInstanceOf(RepositoryValidationError);
  });

  test('returns the same winner when concurrent bank upserts race on sourceFingerprint uniqueness', async () => {
    const sourceFingerprint = 'bank-taishin:merchant:race:v1';
    const sourceIdentity = 'bank-taishin:merchant:race';
    const run = await createImportRun('bank-taishin');

    let activeBarrier = true;
    let waitingFindUniqueCount = 0;
    let releaseBarrier: (() => void) | null = null;
    const barrierReady = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    prisma.$use(async (params, next) => {
      const result = await next(params);

      if (
        activeBarrier &&
        params.model === 'PromotionDraft' &&
        params.action === 'findUnique' &&
        params.args?.where?.sourceFingerprint === sourceFingerprint &&
        result === null &&
        waitingFindUniqueCount < 2
      ) {
        waitingFindUniqueCount += 1;
        if (waitingFindUniqueCount === 2) {
          releaseBarrier?.();
        }
        await barrierReady;
      }

      return result;
    });

    const input = {
      importRunId: run.id,
      source: 'bank-taishin' as const,
      sourceIdentity,
      sourceVersion: 'v1',
      sourceFingerprint,
      sourceUrl: 'https://official.example/bank/reward/race',
      sourceTitle: 'Race test reward',
      sourceContent: '8% cashback',
      fetchedAt: new Date('2026-10-15T00:00:00.000Z'),
      suggestions: {
        merchantNames: ['Race Mart'],
        issuerNames: ['Race Issuer'],
        cardNames: ['Race Card'],
        networkNames: ['VISA']
      }
    };

    try {
      const [first, second] = await Promise.all([
        upsertBankRewardDraft(input),
        upsertBankRewardDraft(input)
      ]);

      expect(waitingFindUniqueCount).toBe(2);
      expect(first.id).toBe(second.id);
      expect(first.sourceFingerprint).toBe(sourceFingerprint);
      expect(second.sourceFingerprint).toBe(sourceFingerprint);
      await expect(
        prisma.promotionDraft.count({
          where: { sourceFingerprint }
        })
      ).resolves.toBe(1);
    } finally {
      activeBarrier = false;
    }
  });
});
