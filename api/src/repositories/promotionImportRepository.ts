import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { RepositoryConflictError, RepositoryValidationError } from './errors';
import { promotionSelect, toPromotionRecord } from './promotionRepository';
import type {
  BankRewardDraftInput,
  BankRewardImportSource,
  ImportRunRecord,
  ImportRunStatus,
  ImportSource,
  ImportedPromotionDraft,
  PromotionDraftSuggestions,
  PromotionDraftRecord,
  PromotionDraftReviewInput,
  PromotionDraftStatus,
  PublishedDraftResult
} from './types';

type ImportRunRow = {
  id: number;
  source: string;
  status: string;
  startedAt: Date;
  completedAt: Date | null;
  errorMessage: string | null;
  draftCount: number;
};

type PromotionDraftRow = {
  id: number;
  importRunId: number;
  source: string;
  sourceFingerprint: string;
  sourceIdentity: string | null;
  sourceVersion: string | null;
  sourceUrl: string;
  sourceTitle: string;
  sourceContent: string;
  extractionSuggestions: string | null;
  fetchedAt: Date;
  parsedCashbackRate: unknown;
  parsedBenefitType: string | null;
  parsedFixedDiscountAmount: number | null;
  parsedAmountThreshold: number | null;
  parsedValidityStart: Date | null;
  parsedValidityEnd: Date | null;
  cashbackRateReviewed: boolean;
  benefitTypeReviewed: boolean;
  fixedDiscountAmountReviewed: boolean;
  amountThresholdReviewed: boolean;
  validityStartReviewed: boolean;
  validityEndReviewed: boolean;
  status: string;
  originType: string | null;
  originMerchants: { merchantId: number }[];
  originOutlets: { outletId: number }[];
  eligibilityType: string | null;
  eligibleBranches: { branchId: number }[];
  excludedMerchants: { merchantId: number }[];
  excludedBranches: { branchId: number }[];
  paymentMethods: { paymentMethodId: number }[];
  issuers: { issuerId: number }[];
  cards: { cardId: number }[];
  merchantId: number | null;
  paymentMethodId: number | null;
  benefitType: string;
  cashbackRate: unknown;
  fixedDiscountAmount: number | null;
  amountThreshold: number | null;
  validityStart: Date | null;
  validityEnd: Date | null;
  promotionNote: string | null;
  branchId: number | null;
  rewardRuleId: number | null;
  supersedesDraftId: number | null;
  supersededByDrafts: { id: number }[];
  reviewedAt: Date | null;
  rejectionReason: string | null;
};

type PendingDraftWriteResult =
  | { kind: 'updated'; draft: PromotionDraftRow }
  | { kind: 'finalized'; draft: PromotionDraftRow }
  | { kind: 'missing' };

const editableDraftStatuses = ['pending_review'] as const;

const importRunSelect = {
  id: true,
  source: true,
  status: true,
  startedAt: true,
  completedAt: true,
  errorMessage: true,
  draftCount: true
} as const;

const promotionDraftSelect = {
  id: true,
  importRunId: true,
  source: true,
  sourceFingerprint: true,
  sourceIdentity: true,
  sourceVersion: true,
  sourceUrl: true,
  sourceTitle: true,
  sourceContent: true,
  extractionSuggestions: true,
  fetchedAt: true,
  parsedCashbackRate: true,
  parsedBenefitType: true,
  parsedFixedDiscountAmount: true,
  parsedAmountThreshold: true,
  parsedValidityStart: true,
  parsedValidityEnd: true,
  cashbackRateReviewed: true,
  benefitTypeReviewed: true,
  fixedDiscountAmountReviewed: true,
  amountThresholdReviewed: true,
  validityStartReviewed: true,
  validityEndReviewed: true,
  status: true,
  originType: true,
  originMerchants: { select: { merchantId: true } },
  originOutlets: { select: { outletId: true } },
  eligibilityType: true,
  eligibleBranches: { select: { branchId: true } },
  excludedMerchants: { select: { merchantId: true } },
  excludedBranches: { select: { branchId: true } },
  paymentMethods: { select: { paymentMethodId: true } },
  issuers: { select: { issuerId: true }, orderBy: { issuerId: 'asc' } },
  cards: { select: { cardId: true }, orderBy: { cardId: 'asc' } },
  merchantId: true,
  paymentMethodId: true,
  benefitType: true,
  cashbackRate: true,
  fixedDiscountAmount: true,
  amountThreshold: true,
  validityStart: true,
  validityEnd: true,
  promotionNote: true,
  branchId: true,
  rewardRuleId: true,
  supersedesDraftId: true,
  supersededByDrafts: { select: { id: true } },
  reviewedAt: true,
  rejectionReason: true
} as const;

const bankRewardSources: readonly BankRewardImportSource[] = ['bank-taishin', 'bank-esun', 'bank-fubon'];

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  return Number(value);
}

function isBankRewardSource(source: string): source is BankRewardImportSource {
  return bankRewardSources.includes(source as BankRewardImportSource);
}

async function findLatestBankRewardVersion(
  client: Prisma.TransactionClient | typeof prisma,
  input: Pick<BankRewardDraftInput, 'source' | 'sourceIdentity'>
): Promise<PromotionDraftRow | null> {
  return client.promotionDraft.findFirst({
    where: {
      source: input.source,
      sourceIdentity: input.sourceIdentity
    },
    orderBy: [{ fetchedAt: 'desc' }, { id: 'desc' }],
    select: promotionDraftSelect
  });
}

function createReversionFingerprint(input: BankRewardDraftInput, latestVersionId: number): string {
  return `${input.sourceFingerprint}:reversion:${latestVersionId}`;
}

async function ensureNotRecombiningTaishinOffers(
  client: Prisma.TransactionClient | typeof prisma,
  input: BankRewardDraftInput
): Promise<void> {
  if (input.source !== 'bank-taishin' || input.sourceIdentity !== `${input.source}:${input.sourceUrl}`) {
    return;
  }
  const splitOffer = await client.promotionDraft.findFirst({
    where: {
      source: input.source,
      sourceUrl: input.sourceUrl,
      sourceIdentity: { startsWith: `${input.sourceIdentity}#registration=` }
    },
    select: { id: true }
  });
  if (splitOffer) {
    throw new RepositoryConflictError('independent offers already exist for this detail page; manual review required');
  }
}

function toSuggestions(value: string | null): PromotionDraftSuggestions | null {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as PromotionDraftSuggestions;
    return {
      merchantNames: Array.isArray(parsed.merchantNames) ? parsed.merchantNames : [],
      issuerNames: Array.isArray(parsed.issuerNames) ? parsed.issuerNames : [],
      cardNames: Array.isArray(parsed.cardNames) ? parsed.cardNames : [],
      networkNames: Array.isArray(parsed.networkNames) ? parsed.networkNames : []
    };
  } catch {
    return null;
  }
}

function toImportRunRecord(row: ImportRunRow): ImportRunRecord {
  return {
    id: row.id,
    source: row.source as ImportSource,
    status: row.status as ImportRunStatus,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    errorMessage: row.errorMessage,
    draftCount: row.draftCount
  };
}

function toPromotionDraftRecord(row: PromotionDraftRow): PromotionDraftRecord {
  return {
    id: row.id,
    importRunId: row.importRunId,
    source: row.source as ImportSource,
    sourceFingerprint: row.sourceFingerprint,
    sourceIdentity: row.sourceIdentity,
    sourceVersion: row.sourceVersion,
    sourceUrl: row.sourceUrl,
    sourceTitle: row.sourceTitle,
    sourceContent: row.sourceContent,
    suggestions: toSuggestions(row.extractionSuggestions),
    fetchedAt: row.fetchedAt,
    parsedCashbackRate: toNullableNumber(row.parsedCashbackRate),
    parsedBenefitType: row.parsedBenefitType as PromotionDraftRecord['parsedBenefitType'],
    parsedFixedDiscountAmount: row.parsedFixedDiscountAmount,
    parsedAmountThreshold: row.parsedAmountThreshold,
    parsedValidityStart: row.parsedValidityStart,
    parsedValidityEnd: row.parsedValidityEnd,
    cashbackRateReviewed: row.cashbackRateReviewed,
    benefitTypeReviewed: row.benefitTypeReviewed,
    fixedDiscountAmountReviewed: row.fixedDiscountAmountReviewed,
    amountThresholdReviewed: row.amountThresholdReviewed,
    validityStartReviewed: row.validityStartReviewed,
    validityEndReviewed: row.validityEndReviewed,
    status: row.status as PromotionDraftStatus,
    originType: row.originType as PromotionDraftRecord['originType'],
    originMerchantIds: row.originMerchants.map(({ merchantId }) => merchantId),
    originOutletIds: row.originOutlets.map(({ outletId }) => outletId),
    eligibilityType: row.eligibilityType as PromotionDraftRecord['eligibilityType'],
    eligibleBranchIds: row.eligibleBranches.map(({ branchId }) => branchId),
    excludedMerchantIds: row.excludedMerchants.map(({ merchantId }) => merchantId),
    excludedBranchIds: row.excludedBranches.map(({ branchId }) => branchId),
    paymentMethodIds: row.paymentMethods.map(({ paymentMethodId }) => paymentMethodId),
    issuerIds: row.issuers.map(({ issuerId }) => issuerId),
    cardIds: row.cards.map(({ cardId }) => cardId),
    merchantId: row.merchantId,
    paymentMethodId: row.paymentMethodId,
    benefitType: row.benefitType as PromotionDraftRecord['benefitType'],
    cashbackRate: toNullableNumber(row.cashbackRate),
    fixedDiscountAmount: row.fixedDiscountAmount,
    amountThreshold: row.amountThreshold,
    validityStart: row.validityStart,
    validityEnd: row.validityEnd,
    promotionNote: row.promotionNote,
    outletId: row.branchId,
    rewardRuleId: row.rewardRuleId,
    supersedesDraftId: row.supersedesDraftId,
    supersededByDraftId: row.supersededByDrafts.reduce((latestId, draft) => (
      draft.id > latestId ? draft.id : latestId
    ), 0) || null,
    reviewedAt: row.reviewedAt,
    rejectionReason: row.rejectionReason
  };
}

function ensureDraftIsEditable(draft: PromotionDraftRow): void {
  if (!editableDraftStatuses.includes(draft.status as (typeof editableDraftStatuses)[number])) {
    throw new RepositoryConflictError('promotion draft is no longer pending review');
  }
}

function validateReviewedPromotion(draft: PromotionDraftRow): asserts draft is PromotionDraftRow & {
  originType: 'merchant' | 'outlet';
  eligibilityType: 'merchant_wide' | 'selected_branches' | 'outlet';
  benefitType: 'cashback' | 'fixed_discount';
  amountThreshold: number;
  validityStart: Date;
  validityEnd: Date;
} {
  const validMerchantOrigin =
    draft.originType === 'merchant' &&
    draft.originMerchants.length > 0 &&
    draft.originOutlets.length === 0;
  const validOutletOrigin =
    draft.originType === 'outlet' &&
    draft.originOutlets.length > 0 &&
    draft.originMerchants.length === 0;
  const validEligibility =
    (draft.originType === 'merchant' &&
      (draft.eligibilityType === 'merchant_wide' || draft.eligibilityType === 'selected_branches')) ||
    (draft.originType === 'outlet' && draft.eligibilityType === 'outlet');
  const cashbackRate = toNullableNumber(draft.cashbackRate);

  if (
    (!validMerchantOrigin && !validOutletOrigin) ||
    !validEligibility ||
    (draft.eligibilityType === 'selected_branches' && draft.eligibleBranches.length === 0) ||
    draft.paymentMethods.length === 0 ||
    (draft.benefitType !== 'cashback' && draft.benefitType !== 'fixed_discount') ||
    (draft.benefitType === 'cashback' &&
      (cashbackRate === null || !Number.isFinite(cashbackRate) || cashbackRate < 0)) ||
    (draft.benefitType === 'fixed_discount' &&
      (draft.fixedDiscountAmount === null ||
        !Number.isInteger(draft.fixedDiscountAmount) ||
        draft.fixedDiscountAmount <= 0)) ||
    draft.amountThreshold === null ||
    !Number.isInteger(draft.amountThreshold) ||
    draft.amountThreshold < 0 ||
    draft.validityStart === null ||
    Number.isNaN(draft.validityStart.getTime()) ||
    draft.validityEnd === null ||
    Number.isNaN(draft.validityEnd.getTime()) ||
    draft.validityEnd < draft.validityStart
  ) {
    throw new RepositoryValidationError('promotion draft is missing reviewed scope or reward values');
  }
}

async function validateBankDraftPublication(
  transaction: Prisma.TransactionClient,
  draft: PromotionDraftRow
): Promise<void> {
  if (!isBankRewardSource(draft.source)) {
    return;
  }

  if (draft.originType !== 'merchant' || draft.originMerchants.length === 0 || draft.originOutlets.length > 0) {
    throw new RepositoryValidationError('bank reward draft requires merchant origin');
  }

  if (draft.issuers.length === 0 && draft.cards.length === 0) {
    throw new RepositoryValidationError('bank reward draft requires at least one card or issuer');
  }

  const cardIds = draft.cards.map(({ cardId }) => cardId);
  const issuerIds = draft.issuers.map(({ issuerId }) => issuerId);
  const networkIds = draft.paymentMethods.map(({ paymentMethodId }) => paymentMethodId);

  if (cardIds.length > 0 && issuerIds.length > 0) {
    const cards = await transaction.card.findMany({
      where: { id: { in: cardIds } },
      select: { id: true, issuerId: true }
    });
    if (cards.length !== cardIds.length || cards.some((card) => !issuerIds.includes(card.issuerId))) {
      throw new RepositoryValidationError('selected cards must belong to selected issuers');
    }
  }

  if (cardIds.length > 0 && networkIds.length > 0) {
    const coverage = await transaction.cardNetwork.findMany({
      where: { cardId: { in: cardIds }, networkId: { in: networkIds } },
      select: { cardId: true }
    });
    const coveredCardIds = new Set(coverage.map(({ cardId }) => cardId));
    if (coveredCardIds.size !== cardIds.length) {
      throw new RepositoryValidationError('selected cards must support at least one selected network');
    }
  }
}

async function ensureBankDraftIsLineageTip(
  transaction: Prisma.TransactionClient,
  draft: PromotionDraftRow
): Promise<void> {
  if (!isBankRewardSource(draft.source) || draft.sourceIdentity === null) {
    return;
  }

  const successor = await transaction.promotionDraft.findFirst({
    where: {
      source: draft.source,
      supersedesDraftId: draft.id
    },
    select: { id: true }
  });

  if (successor) {
    throw new RepositoryConflictError('promotion draft is stale; a newer lineage version exists');
  }
}

function toDraftCreateData(input: ImportedPromotionDraft): Prisma.PromotionDraftUncheckedCreateInput {
  return {
    importRunId: input.importRunId,
    source: input.source,
    sourceFingerprint: input.sourceFingerprint,
    sourceIdentity: null,
    sourceVersion: null,
    sourceUrl: input.sourceUrl,
    sourceTitle: input.sourceTitle,
    sourceContent: input.sourceContent,
    extractionSuggestions: null,
    fetchedAt: input.fetchedAt,
    parsedCashbackRate: input.parsedCashbackRate ?? null,
    parsedBenefitType: input.parsedBenefitType ?? null,
    parsedFixedDiscountAmount: input.parsedFixedDiscountAmount ?? null,
    parsedAmountThreshold: input.parsedAmountThreshold ?? null,
    parsedValidityStart: input.parsedValidityStart ?? null,
    parsedValidityEnd: input.parsedValidityEnd ?? null
  };
}

function hasParsedNumberChanged(current: unknown, next: number | null | undefined): boolean {
  const currentValue = current === null || current === undefined ? null : Number(current);
  return currentValue !== (next ?? null);
}

function hasParsedDateChanged(current: Date | null, next: Date | null | undefined): boolean {
  return (current?.getTime() ?? null) !== (next?.getTime() ?? null);
}

function toDraftUpdateData(
  input: ImportedPromotionDraft,
  existingDraft: PromotionDraftRow
): Prisma.PromotionDraftUncheckedUpdateInput {
  const data: Prisma.PromotionDraftUncheckedUpdateInput = {
    importRunId: input.importRunId,
    sourceUrl: input.sourceUrl,
    sourceTitle: input.sourceTitle,
    sourceContent: input.sourceContent,
    fetchedAt: input.fetchedAt,
    parsedCashbackRate: input.parsedCashbackRate ?? null,
    parsedBenefitType: input.parsedBenefitType ?? null,
    parsedFixedDiscountAmount: input.parsedFixedDiscountAmount ?? null,
    parsedAmountThreshold: input.parsedAmountThreshold ?? null,
    parsedValidityStart: input.parsedValidityStart ?? null,
    parsedValidityEnd: input.parsedValidityEnd ?? null
  };

  if (existingDraft.parsedBenefitType !== (input.parsedBenefitType ?? null)) {
    data.benefitTypeReviewed = false;
  }
  if (hasParsedNumberChanged(existingDraft.parsedCashbackRate, input.parsedCashbackRate)) {
    data.cashbackRateReviewed = false;
  }
  if (hasParsedNumberChanged(existingDraft.parsedFixedDiscountAmount, input.parsedFixedDiscountAmount)) {
    data.fixedDiscountAmountReviewed = false;
  }
  if (hasParsedNumberChanged(existingDraft.parsedAmountThreshold, input.parsedAmountThreshold)) {
    data.amountThresholdReviewed = false;
  }
  if (hasParsedDateChanged(existingDraft.parsedValidityStart, input.parsedValidityStart)) {
    data.validityStartReviewed = false;
  }
  if (hasParsedDateChanged(existingDraft.parsedValidityEnd, input.parsedValidityEnd)) {
    data.validityEndReviewed = false;
  }

  return data;
}

function toBankRewardDraftCreateData(input: BankRewardDraftInput): Prisma.PromotionDraftUncheckedCreateInput {
  return {
    ...toDraftCreateData(input),
    sourceIdentity: input.sourceIdentity,
    sourceVersion: input.sourceVersion,
    extractionSuggestions: JSON.stringify(input.suggestions)
  };
}

function toBankRewardDraftUpdateData(
  input: BankRewardDraftInput,
  existingDraft: PromotionDraftRow
): Prisma.PromotionDraftUncheckedUpdateInput {
  return {
    ...toDraftUpdateData(input, existingDraft),
    sourceIdentity: input.sourceIdentity,
    sourceVersion: input.sourceVersion,
    extractionSuggestions: JSON.stringify(input.suggestions)
  };
}

function mapPrismaError(error: unknown, foreignKeyConflictMessage?: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      throw new RepositoryConflictError('promotion already exists for this draft');
    }

    if (error.code === 'P2003') {
      if (foreignKeyConflictMessage) {
        throw new RepositoryConflictError(foreignKeyConflictMessage);
      }
      throw new RepositoryValidationError('merchant or payment method is invalid');
    }

    if (error.code === 'P2025') {
      throw new RepositoryValidationError('promotion draft not found');
    }
  }

  throw error;
}

async function writePendingDraft(
  id: number,
  data: Prisma.PromotionDraftUncheckedUpdateInput,
  scope?: PromotionDraftReviewInput
): Promise<PendingDraftWriteResult> {
  return prisma.$transaction(async (transaction) => {
    const previousDraft = await transaction.promotionDraft.findUnique({
      where: { id },
      select: {
        originType: true,
        originMerchants: { select: { merchantId: true } },
        originOutlets: { select: { outletId: true } },
        eligibilityType: true
      }
    });
    const updateData = { ...data };
    if (scope?.originType !== undefined) {
      if (scope.originType === 'merchant' && scope.originOutletIds?.length) {
        throw new RepositoryValidationError('merchant origin cannot include an origin outlet');
      }
      if (scope.originType === 'outlet' && scope.originMerchantIds?.length) {
        throw new RepositoryValidationError('outlet origin cannot include an origin merchant');
      }
      if (scope.originType === null || scope.originType !== previousDraft?.originType) {
        updateData.eligibilityType = scope.eligibilityType ?? null;
      }
    }

    const updatedDrafts = await transaction.promotionDraft.updateMany({
      where: {
        id,
        status: 'pending_review'
      },
      data: updateData
    });

    if (updatedDrafts.count === 1) {
      if (scope) {
        await replaceDraftScope(transaction, id, scope, previousDraft && {
          originType: previousDraft.originType,
          originMerchantIds: previousDraft.originMerchants.map(({ merchantId }) => merchantId),
          originOutletIds: previousDraft.originOutlets.map(({ outletId }) => outletId),
          eligibilityType: previousDraft.eligibilityType
        });
      }
      const updatedDraft = await transaction.promotionDraft.findUniqueOrThrow({
        where: { id },
        select: promotionDraftSelect
      });

      return { kind: 'updated', draft: updatedDraft };
    }

    const currentDraft = await transaction.promotionDraft.findUnique({
      where: { id },
      select: promotionDraftSelect
    });

    if (!currentDraft) {
      return { kind: 'missing' };
    }

    return { kind: 'finalized', draft: currentDraft };
  });
}

function validateScopeIds(values: number[] | undefined, field: string): number[] | undefined {
  if (values === undefined) return undefined;
  if (
    !Array.isArray(values) ||
    values.some((value) => !Number.isSafeInteger(value) || value <= 0) ||
    new Set(values).size !== values.length
  ) {
    throw new RepositoryValidationError(`${field} must contain unique positive integer IDs`);
  }
  return values;
}

async function replaceDraftScope(
  transaction: Prisma.TransactionClient,
  draftId: number,
  input: PromotionDraftReviewInput,
  previousDraft: {
    originType: string | null;
    originMerchantIds: number[];
    originOutletIds: number[];
    eligibilityType: string | null;
  } | null
): Promise<void> {
  const suppliedEligibleBranchIds = validateScopeIds(input.eligibleBranchIds, 'eligibleBranchIds');
  const suppliedExcludedMerchantIds = validateScopeIds(input.excludedMerchantIds, 'excludedMerchantIds');
  const suppliedExcludedBranchIds = validateScopeIds(input.excludedBranchIds, 'excludedBranchIds');
  const paymentMethodIds = validateScopeIds(input.paymentMethodIds, 'paymentMethodIds');
  const issuerIds = validateScopeIds(input.issuerIds, 'issuerIds');
  const cardIds = validateScopeIds(input.cardIds, 'cardIds');
  const suppliedOriginMerchantIds = validateScopeIds(input.originMerchantIds, 'originMerchantIds');
  const suppliedOriginOutletIds = validateScopeIds(input.originOutletIds, 'originOutletIds');
  const originType = input.originType !== undefined ? input.originType : previousDraft?.originType;
  const originMerchantIds = originType === 'merchant'
    ? suppliedOriginMerchantIds ?? previousDraft?.originMerchantIds ?? []
    : [];
  const originOutletIds = originType === 'outlet'
    ? suppliedOriginOutletIds ?? previousDraft?.originOutletIds ?? []
    : [];
  const originChanged =
    input.originType !== undefined || suppliedOriginMerchantIds !== undefined || suppliedOriginOutletIds !== undefined;
  const eligibilityType =
    input.eligibilityType !== undefined ? input.eligibilityType : previousDraft?.eligibilityType;
  const eligibleBranchIds = suppliedEligibleBranchIds ?? (
    originType !== 'merchant' || eligibilityType !== 'selected_branches' ? [] : undefined
  );
  const excludedMerchantIds = suppliedExcludedMerchantIds ?? (originType === 'outlet' ? undefined : []);
  const excludedBranchIds = suppliedExcludedBranchIds ?? (originType !== 'outlet' ? [] : undefined);

  if (originMerchantIds.length) {
    const count = await transaction.merchant.count({ where: { id: { in: originMerchantIds } } });
    if (count !== originMerchantIds.length) throw new RepositoryValidationError('origin merchant is invalid');
  }
  if (originOutletIds.length) {
    const count = await transaction.outlet.count({ where: { id: { in: originOutletIds } } });
    if (count !== originOutletIds.length) throw new RepositoryValidationError('origin outlet is invalid');
  }
  if (originType === 'merchant' && originMerchantIds.length === 0) {
    throw new RepositoryValidationError('merchant origin requires an origin merchant');
  }
  if (originType === 'outlet' && originOutletIds.length === 0) {
    throw new RepositoryValidationError('outlet origin requires an origin outlet');
  }

  if (eligibleBranchIds !== undefined) {
    const branches = await transaction.merchantBranch.findMany({
      where: { id: { in: eligibleBranchIds } },
      select: { id: true, merchantId: true }
    });
    if (branches.length !== eligibleBranchIds.length) {
      throw new RepositoryValidationError('eligible branches contain an unknown ID');
    }
    if (
      originType === 'merchant' &&
      branches.some((branch) => !originMerchantIds.includes(branch.merchantId))
    ) {
      throw new RepositoryValidationError('eligible branches must belong to the origin merchant');
    }
  }

  if (excludedBranchIds !== undefined) {
    const count = await transaction.merchantBranch.count({ where: { id: { in: excludedBranchIds } } });
    if (count !== excludedBranchIds.length) {
      throw new RepositoryValidationError('excluded branches contain an unknown ID');
    }
  }
  if (excludedMerchantIds !== undefined) {
    const count = await transaction.merchant.count({ where: { id: { in: excludedMerchantIds } } });
    if (count !== excludedMerchantIds.length) {
      throw new RepositoryValidationError('excluded merchants contain an unknown ID');
    }
  }
  if (paymentMethodIds !== undefined) {
    const count = await transaction.paymentMethod.count({ where: { id: { in: paymentMethodIds } } });
    if (count !== paymentMethodIds.length) {
      throw new RepositoryValidationError('payment methods contain an unknown ID');
    }
  }
  if (issuerIds !== undefined) {
    const count = await transaction.issuer.count({ where: { id: { in: issuerIds } } });
    if (count !== issuerIds.length) {
      throw new RepositoryValidationError('issuers contain an unknown ID');
    }
  }
  if (cardIds !== undefined) {
    const count = await transaction.card.count({ where: { id: { in: cardIds } } });
    if (count !== cardIds.length) {
      throw new RepositoryValidationError('cards contain an unknown ID');
    }
  }

  if (originChanged) {
    await transaction.promotionDraftOriginMerchant.deleteMany({ where: { draftId } });
    await transaction.promotionDraftOriginOutlet.deleteMany({ where: { draftId } });
    if (originMerchantIds.length) {
      await transaction.promotionDraftOriginMerchant.createMany({
        data: originMerchantIds.map((merchantId) => ({ draftId, merchantId }))
      });
    }
    if (originOutletIds.length) {
      await transaction.promotionDraftOriginOutlet.createMany({
        data: originOutletIds.map((outletId) => ({ draftId, outletId }))
      });
    }
    if (eligibleBranchIds === undefined) {
      await transaction.promotionDraftEligibleBranch.deleteMany({
        where: { draftId, branch: { merchantId: { notIn: originMerchantIds } } }
      });
    }
    if (excludedBranchIds === undefined) {
      const kept = await transaction.promotionDraftExcludedBranch.findMany({
        where: { draftId },
        select: { branchId: true, branch: { select: { outletId: true } } }
      });
      const stale = kept
        .filter(({ branch }) => branch.outletId === null || !originOutletIds.includes(branch.outletId))
        .map(({ branchId }) => branchId);
      if (stale.length) {
        await transaction.promotionDraftExcludedBranch.deleteMany({
          where: { draftId, branchId: { in: stale } }
        });
      }
    }
  }

  if (eligibleBranchIds !== undefined) {
    await transaction.promotionDraftEligibleBranch.deleteMany({ where: { draftId } });
    if (eligibleBranchIds.length) {
      await transaction.promotionDraftEligibleBranch.createMany({
        data: eligibleBranchIds.map((branchId) => ({ draftId, branchId }))
      });
    }
  }
  if (excludedMerchantIds !== undefined) {
    await transaction.promotionDraftExcludedMerchant.deleteMany({ where: { draftId } });
    if (excludedMerchantIds.length) {
      await transaction.promotionDraftExcludedMerchant.createMany({
        data: excludedMerchantIds.map((merchantId) => ({ draftId, merchantId }))
      });
    }
  }
  if (excludedBranchIds !== undefined) {
    await transaction.promotionDraftExcludedBranch.deleteMany({ where: { draftId } });
    if (excludedBranchIds.length) {
      await transaction.promotionDraftExcludedBranch.createMany({
        data: excludedBranchIds.map((branchId) => ({ draftId, branchId }))
      });
    }
  }
  if (paymentMethodIds !== undefined) {
    await transaction.promotionDraftPaymentMethod.deleteMany({ where: { draftId } });
    if (paymentMethodIds.length) {
      await transaction.promotionDraftPaymentMethod.createMany({
        data: paymentMethodIds.map((paymentMethodId) => ({ draftId, paymentMethodId }))
      });
    }
  }
  if (issuerIds !== undefined) {
    await transaction.promotionDraftIssuer.deleteMany({ where: { draftId } });
    if (issuerIds.length) {
      await transaction.promotionDraftIssuer.createMany({
        data: issuerIds.map((issuerId) => ({ draftId, issuerId }))
      });
    }
  }
  if (cardIds !== undefined) {
    await transaction.promotionDraftCard.deleteMany({ where: { draftId } });
    if (cardIds.length) {
      await transaction.promotionDraftCard.createMany({
        data: cardIds.map((cardId) => ({ draftId, cardId }))
      });
    }
  }
}

export async function createImportRun(source: ImportSource): Promise<ImportRunRecord> {
  const run = await prisma.importRun.create({
    data: {
      source,
      status: 'running'
    },
    select: importRunSelect
  });

  return toImportRunRecord(run);
}

export async function completeImportRun(
  id: number,
  draftCount: number,
  status: 'completed' | 'partial' = 'completed',
  errorMessage: string | null = null
): Promise<void> {
  await prisma.importRun.update({
    where: { id },
    data: {
      status,
      completedAt: new Date(),
      draftCount,
      errorMessage
    }
  });
}

export async function failImportRun(id: number, errorMessage: string): Promise<void> {
  await prisma.importRun.update({
    where: { id },
    data: {
      status: 'failed',
      completedAt: new Date(),
      errorMessage
    }
  });
}

export async function listImportRuns(): Promise<ImportRunRecord[]> {
  const runs = await prisma.importRun.findMany({
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: importRunSelect
  });

  return runs.map(toImportRunRecord);
}

export async function upsertPendingDraft(input: ImportedPromotionDraft): Promise<PromotionDraftRecord> {
  const existingDraft = await prisma.promotionDraft.findUnique({
    where: { sourceFingerprint: input.sourceFingerprint },
    select: promotionDraftSelect
  });

  if (existingDraft) {
    if (existingDraft.status !== 'pending_review') {
      return toPromotionDraftRecord(existingDraft);
    }

    try {
      const updatedDraft = await writePendingDraft(existingDraft.id, toDraftUpdateData(input, existingDraft));

      if (updatedDraft.kind === 'missing') {
        throw new RepositoryValidationError('promotion draft not found');
      }

      return toPromotionDraftRecord(updatedDraft.draft);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new RepositoryValidationError('import run is invalid');
      }

      throw error;
    }
  }

  try {
    const createdDraft = await prisma.promotionDraft.create({
      data: toDraftCreateData(input),
      select: promotionDraftSelect
    });

    return toPromotionDraftRecord(createdDraft);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      throw new RepositoryValidationError('import run is invalid');
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const duplicateDraft = await prisma.promotionDraft.findUnique({
        where: { sourceFingerprint: input.sourceFingerprint },
        select: promotionDraftSelect
      });

      if (!duplicateDraft) {
        throw error;
      }

      if (duplicateDraft.status !== 'pending_review') {
        return toPromotionDraftRecord(duplicateDraft);
      }

      const updatedDraft = await writePendingDraft(duplicateDraft.id, toDraftUpdateData(input, duplicateDraft));

      if (updatedDraft.kind === 'missing') {
        throw new RepositoryValidationError('promotion draft not found');
      }

      return toPromotionDraftRecord(updatedDraft.draft);
    }

    throw error;
  }
}

export async function upsertBankRewardDraft(input: BankRewardDraftInput): Promise<PromotionDraftRecord> {
  await ensureNotRecombiningTaishinOffers(prisma, input);
  const existingDraft = await prisma.promotionDraft.findUnique({
    where: { sourceFingerprint: input.sourceFingerprint },
    select: promotionDraftSelect
  });

  if (existingDraft) {
    const latestVersion = await findLatestBankRewardVersion(prisma, input);
    if (
      latestVersion &&
      latestVersion.id !== existingDraft.id &&
      latestVersion.sourceVersion === input.sourceVersion
    ) {
      if (latestVersion.status === 'pending_review') {
        const updatedDraft = await writePendingDraft(
          latestVersion.id,
          toBankRewardDraftUpdateData(input, latestVersion)
        );
        if (updatedDraft.kind === 'missing') {
          throw new RepositoryValidationError('promotion draft not found');
        }
        return toPromotionDraftRecord(updatedDraft.draft);
      }

      return toPromotionDraftRecord(latestVersion);
    }

    if (
      !latestVersion ||
      latestVersion.id === existingDraft.id ||
      latestVersion.sourceVersion === input.sourceVersion
    ) {
      if (existingDraft.status !== 'pending_review') {
        return toPromotionDraftRecord(existingDraft);
      }

      try {
        const updatedDraft = await writePendingDraft(
          existingDraft.id,
          toBankRewardDraftUpdateData(input, existingDraft)
        );
        if (updatedDraft.kind === 'missing') {
          throw new RepositoryValidationError('promotion draft not found');
        }
        return toPromotionDraftRecord(updatedDraft.draft);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
          throw new RepositoryValidationError('import run is invalid');
        }
        throw error;
      }
    }
  }

  try {
    return await prisma.$transaction(async (transaction) => {
      await ensureNotRecombiningTaishinOffers(transaction, input);
      const existingInTransaction = await transaction.promotionDraft.findUnique({
        where: { sourceFingerprint: input.sourceFingerprint },
        select: promotionDraftSelect
      });
      const latestVersion = await findLatestBankRewardVersion(transaction, input);
      const legacyVersion = !latestVersion && input.legacySourceIdentity
        ? await findLatestBankRewardVersion(transaction, {
          source: input.source,
          sourceIdentity: input.legacySourceIdentity
        })
        : null;
      if (
        existingInTransaction &&
        latestVersion &&
        latestVersion.id !== existingInTransaction.id &&
        latestVersion?.sourceVersion === input.sourceVersion
      ) {
        return toPromotionDraftRecord(latestVersion);
      }
      if (
        existingInTransaction &&
        (!latestVersion || latestVersion.id === existingInTransaction.id)
      ) {
        return toPromotionDraftRecord(existingInTransaction);
      }
      const isReversion =
        latestVersion !== null &&
        (
          latestVersion.sourceVersion === input.sourceVersion ||
          (existingInTransaction !== null && latestVersion.id !== existingInTransaction.id)
        );
      const sourceFingerprint = isReversion
        ? createReversionFingerprint(input, latestVersion.id)
        : input.sourceFingerprint;

      const created = await transaction.promotionDraft.create({
        data: {
          ...toBankRewardDraftCreateData({
            ...input,
            sourceFingerprint
          }),
          supersedesDraftId: latestVersion?.id ?? legacyVersion?.id ?? null
        },
        select: promotionDraftSelect
      });

      const predecessor = latestVersion ?? legacyVersion;
      if (predecessor?.status === 'pending_review') {
        await transaction.promotionDraft.update({
          where: { id: predecessor.id },
          data: { status: 'superseded' }
        });
      }

      return toPromotionDraftRecord(created);
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
      throw new RepositoryValidationError('import run is invalid');
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const duplicate = await prisma.promotionDraft.findUnique({
        where: { sourceFingerprint: input.sourceFingerprint },
        select: promotionDraftSelect
      });
      const latestVersion = await findLatestBankRewardVersion(prisma, input);
      if (
        latestVersion &&
        latestVersion.sourceVersion === input.sourceVersion &&
        latestVersion.id !== duplicate?.id
      ) {
        return toPromotionDraftRecord(latestVersion);
      }
      if (!duplicate) {
        throw error;
      }
      return toPromotionDraftRecord(duplicate);
    }

    throw error;
  }
}

export async function listPromotionDrafts(status?: PromotionDraftStatus): Promise<PromotionDraftRecord[]> {
  const drafts = await prisma.promotionDraft.findMany({
    where: status ? { status } : undefined,
    orderBy: [{ fetchedAt: 'desc' }, { id: 'desc' }],
    select: promotionDraftSelect
  });

  return drafts.map(toPromotionDraftRecord);
}

export async function findPromotionDraft(id: number): Promise<PromotionDraftRecord | null> {
  const draft = await prisma.promotionDraft.findUnique({
    where: { id },
    select: promotionDraftSelect
  });

  return draft ? toPromotionDraftRecord(draft) : null;
}

export async function updatePromotionDraft(
  id: number,
  input: PromotionDraftReviewInput
): Promise<PromotionDraftRecord | null> {
  const data: Prisma.PromotionDraftUncheckedUpdateInput = {
    rejectionReason: null,
    reviewedAt: new Date()
  };

  if (input.merchantId !== undefined) data.merchantId = input.merchantId;
  if (input.paymentMethodId !== undefined) data.paymentMethodId = input.paymentMethodId;
  if (input.originType !== undefined) data.originType = input.originType;
  if (input.eligibilityType !== undefined) data.eligibilityType = input.eligibilityType;
  if (input.benefitType !== undefined) {
    data.benefitType = input.benefitType ?? 'cashback';
    data.benefitTypeReviewed = input.benefitType !== null;
  }
  if (input.cashbackRate !== undefined) {
    data.cashbackRate = input.cashbackRate;
    data.cashbackRateReviewed = true;
  }
  if (input.fixedDiscountAmount !== undefined) {
    data.fixedDiscountAmount = input.fixedDiscountAmount;
    data.fixedDiscountAmountReviewed = true;
  }
  if (input.amountThreshold !== undefined) {
    data.amountThreshold = input.amountThreshold;
    data.amountThresholdReviewed = true;
  }
  if (input.validityStart !== undefined) {
    data.validityStart = input.validityStart;
    data.validityStartReviewed = true;
  }
  if (input.validityEnd !== undefined) {
    data.validityEnd = input.validityEnd;
    data.validityEndReviewed = true;
  }
  if (input.promotionNote !== undefined) data.promotionNote = input.promotionNote;
  if (input.outletId !== undefined) data.branchId = input.outletId;

  try {
    const updatedDraft = await writePendingDraft(id, data, input);

    if (updatedDraft.kind === 'missing') {
      return null;
    }

    if (updatedDraft.kind === 'finalized') {
      throw new RepositoryConflictError('promotion draft is no longer pending review');
    }

    return toPromotionDraftRecord(updatedDraft.draft);
  } catch (error) {
    mapPrismaError(error);
  }
}

export async function reopenPromotionDraft(id: number): Promise<PromotionDraftRecord | null> {
  return prisma.$transaction(async (transaction) => {
    const result = await transaction.promotionDraft.updateMany({
      where: { id, status: 'rejected' },
      data: { status: 'pending_review', reviewedAt: null }
    });

    if (result.count === 1) {
      const draft = await transaction.promotionDraft.findUniqueOrThrow({
        where: { id },
        select: promotionDraftSelect
      });
      return toPromotionDraftRecord(draft);
    }

    const existing = await transaction.promotionDraft.findUnique({ where: { id }, select: { status: true } });
    if (!existing) return null;
    throw new RepositoryConflictError('only rejected promotion drafts can be reopened');
  });
}

export async function rejectPromotionDraft(id: number, reason: string): Promise<PromotionDraftRecord | null> {
  const trimmedReason = reason.trim();

  if (!trimmedReason) {
    throw new RepositoryValidationError('rejection reason is required');
  }

  const rejectedDraft = await writePendingDraft(id, {
    status: 'rejected',
    reviewedAt: new Date(),
    rejectionReason: trimmedReason
  });

  if (rejectedDraft.kind === 'missing') {
    return null;
  }

  if (rejectedDraft.kind === 'finalized') {
    throw new RepositoryConflictError('promotion draft is no longer pending review');
  }

  return toPromotionDraftRecord(rejectedDraft.draft);
}

export async function publishPromotionDraft(id: number): Promise<PublishedDraftResult> {
  try {
    return await prisma.$transaction(async (transaction) => {
      const draft = await transaction.promotionDraft.findUnique({
        where: { id },
        select: promotionDraftSelect
      });

      if (!draft) {
        throw new RepositoryValidationError('promotion draft not found');
      }

      ensureDraftIsEditable(draft);
      await ensureBankDraftIsLineageTip(transaction, draft);
      validateReviewedPromotion(draft);
      await validateBankDraftPublication(transaction, draft);
      const originMerchantIds = draft.originMerchants.map(({ merchantId }) => merchantId);
      const originOutletIds = draft.originOutlets.map(({ outletId }) => outletId);
      const originCount = draft.originType === 'merchant'
        ? await transaction.merchant.count({ where: { id: { in: originMerchantIds } } })
        : await transaction.outlet.count({ where: { id: { in: originOutletIds } } });
      if (originCount !== (draft.originType === 'merchant' ? originMerchantIds : originOutletIds).length) {
        throw new RepositoryConflictError('promotion origin is no longer available');
      }
      const paymentMethodIds = draft.paymentMethods.map(({ paymentMethodId }) => paymentMethodId);
      const paymentMethodCount = await transaction.paymentMethod.count({
        where: { id: { in: paymentMethodIds } }
      });
      if (paymentMethodCount !== paymentMethodIds.length) {
        throw new RepositoryConflictError('selected payment methods are no longer available');
      }
      const eligibleBranchIds = draft.eligibleBranches.map(({ branchId }) => branchId);
      const excludedBranchIds = draft.excludedBranches.map(({ branchId }) => branchId);
      if (draft.originType === 'merchant' && eligibleBranchIds.length) {
        const branchCount = await transaction.merchantBranch.count({
          where: { id: { in: eligibleBranchIds }, merchantId: { in: originMerchantIds } }
        });
        if (branchCount !== eligibleBranchIds.length) {
          throw new RepositoryValidationError('eligible branches must belong to the origin merchant');
        }
      }
      if (draft.originType === 'outlet' && excludedBranchIds.length) {
        const branchCount = await transaction.merchantBranch.count({
          where: { id: { in: excludedBranchIds }, outletId: { in: originOutletIds } }
        });
        if (branchCount !== excludedBranchIds.length) {
          throw new RepositoryValidationError('excluded branches must belong to the origin outlet');
        }
      }
      const promotion = await transaction.promotion.create({
        data: {
          sourceDraft: { connect: { id: draft.id } },
          originType: draft.originType,
          originMerchants: {
            create: originMerchantIds.map((merchantId) => ({ merchant: { connect: { id: merchantId } } }))
          },
          originOutlets: {
            create: originOutletIds.map((outletId) => ({ outlet: { connect: { id: outletId } } }))
          },
          eligibilityType: draft.eligibilityType,
          benefitType: draft.benefitType,
          cashbackRate: draft.benefitType === 'cashback' ? Number(draft.cashbackRate) : null,
          fixedDiscountAmount: draft.benefitType === 'fixed_discount' ? draft.fixedDiscountAmount : null,
          amountThreshold: draft.amountThreshold,
          validityStart: draft.validityStart,
          validityEnd: draft.validityEnd,
          promotionNote: draft.promotionNote,
          sourceUrl: draft.sourceUrl,
          sourceTitle: draft.sourceTitle,
          paymentMethods: {
            create: draft.paymentMethods.map(({ paymentMethodId }) => ({
              paymentMethod: { connect: { id: paymentMethodId } }
            }))
          },
          issuers: {
            create: draft.issuers.map(({ issuerId }) => ({ issuer: { connect: { id: issuerId } } }))
          },
          cards: {
            create: draft.cards.map(({ cardId }) => ({ card: { connect: { id: cardId } } }))
          },
          eligibleBranches: {
            create: eligibleBranchIds.map((branchId) => ({ branch: { connect: { id: branchId } } }))
          },
          excludedMerchants: {
            create: draft.excludedMerchants.map(({ merchantId }) => ({
              merchant: { connect: { id: merchantId } }
            }))
          },
          excludedBranches: {
            create: excludedBranchIds.map((branchId) => ({ branch: { connect: { id: branchId } } }))
          }
        },
        select: promotionSelect
      });

      const publishedDraft = await transaction.promotionDraft.update({
        where: { id },
        data: {
          status: 'published',
          reviewedAt: new Date(),
          rejectionReason: null
        },
        select: promotionDraftSelect
      });

      if (isBankRewardSource(draft.source) && draft.supersedesDraftId !== null) {
        const supersededDraftIds: number[] = [];
        const visitedDraftIds = new Set<number>();
        let currentDraftId: number | null = draft.supersedesDraftId;
        while (currentDraftId !== null && !visitedDraftIds.has(currentDraftId)) {
          visitedDraftIds.add(currentDraftId);
          supersededDraftIds.push(currentDraftId);
          const ancestor: { supersedesDraftId: number | null } | null = await transaction.promotionDraft.findUnique({
            where: { id: currentDraftId },
            select: { supersedesDraftId: true }
          });
          currentDraftId = ancestor?.supersedesDraftId ?? null;
        }
        await transaction.promotion.updateMany({
          where: { sourceDraftId: { in: supersededDraftIds }, active: true },
          data: { active: false }
        });
      }

      return {
        draft: toPromotionDraftRecord(publishedDraft),
        promotion: toPromotionRecord(promotion)
      };
    });
  } catch (error) {
    mapPrismaError(error, 'promotion catalog relationships changed; refresh the draft');
  }
}
