import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { normalizeMerchantName, normalizePaymentMethodKey } from '../lib/normalization';
import {
  RepositoryConflictError,
  RepositoryNotFoundError,
  RepositoryValidationError
} from './errors';

export type CardDraftStatus = 'pending_review' | 'published' | 'rejected';

export type CardDraftRecord = {
  id: number;
  importRunId: number;
  source: string;
  sourceUrl: string;
  issuerName: string;
  cardName: string;
  kind: string;
  status: CardDraftStatus;
  suggestedNetworks: string[];
  networkIds: number[];
  publishedCardId: number | null;
  fetchedAt: Date;
};

export type PendingCardDraftInput = {
  importRunId: number;
  source: string;
  sourceFingerprint: string;
  sourceUrl: string;
  issuerName: string;
  cardName: string;
  networkLabels: string[];
  networkIds: number[];
  fetchedAt: Date;
};

export type UpsertCardDraftResult = 'created' | 'updated' | 'unchanged' | 'skipped_existing';

const cardDraftSelect = {
  id: true,
  importRunId: true,
  source: true,
  sourceUrl: true,
  issuerName: true,
  cardName: true,
  kind: true,
  status: true,
  suggestedNetworks: true,
  publishedCardId: true,
  fetchedAt: true,
  networks: { orderBy: { networkId: 'asc' }, select: { networkId: true } }
} as const;

type CardDraftRow = Prisma.CardDraftGetPayload<{ select: typeof cardDraftSelect }>;

const networkLabelKeys: Record<string, string> = {
  VISA: 'visa',
  MASTERCARD: 'mastercard',
  JCB: 'jcb',
  UNIONPAY: 'unionpay',
  AMEX: 'amex'
};

function toRecord(row: CardDraftRow): CardDraftRecord {
  const { networks, suggestedNetworks, status, ...rest } = row;
  return {
    ...rest,
    status: status as CardDraftStatus,
    suggestedNetworks: JSON.parse(suggestedNetworks) as string[],
    networkIds: networks.map((network) => network.networkId)
  };
}

export function normalizeCardName(value: string): string {
  return normalizeMerchantName(value).replace(/\s+/g, '');
}

export async function resolveNetworkIds(labels: string[]): Promise<number[]> {
  const methods = await prisma.paymentMethod.findMany({
    where: { type: 'credit_card' },
    select: { id: true, name: true }
  });
  const ids = new Set<number>();

  for (const label of labels) {
    const key = networkLabelKeys[label];
    const method = key ? methods.find((candidate) => normalizePaymentMethodKey(candidate.name) === key) : undefined;
    if (method) {
      ids.add(method.id);
    }
  }

  return [...ids].sort((a, b) => a - b);
}

async function findIssuerByName(
  client: Prisma.TransactionClient | typeof prisma,
  name: string
) {
  const normalized = normalizeMerchantName(name);
  const issuers = await client.issuer.findMany({ select: { id: true, name: true } });
  return issuers.find((issuer) => normalizeMerchantName(issuer.name) === normalized) ?? null;
}

async function cardExists(
  client: Prisma.TransactionClient | typeof prisma,
  issuerId: number,
  cardName: string
): Promise<boolean> {
  const normalized = normalizeCardName(cardName);
  const cards = await client.card.findMany({ where: { issuerId }, select: { name: true } });
  return cards.some((card) => normalizeCardName(card.name) === normalized);
}

async function assertCreditCardNetworks(
  client: Prisma.TransactionClient | typeof prisma,
  networkIds: number[]
): Promise<number[]> {
  const unique = [...new Set(networkIds)].sort((a, b) => a - b);
  if (unique.length !== networkIds.length || !unique.every((id) => Number.isInteger(id) && id > 0)) {
    throw new RepositoryValidationError('networks must be a list of unique positive integers');
  }
  const count = await client.paymentMethod.count({ where: { id: { in: unique }, type: 'credit_card' } });
  if (count !== unique.length) {
    throw new RepositoryValidationError('networks must be existing credit-card payment methods');
  }
  return unique;
}

export async function createCardImportRun(bank: string) {
  return prisma.importRun.create({
    data: { source: bank, status: 'running' },
    select: { id: true, source: true, status: true, startedAt: true }
  });
}

export async function completeCardImportRun(id: number, draftCount: number): Promise<void> {
  await prisma.importRun.update({
    where: { id },
    data: { status: 'completed', completedAt: new Date(), draftCount, errorMessage: null }
  });
}

export async function failCardImportRun(id: number, errorMessage: string): Promise<void> {
  await prisma.importRun.update({
    where: { id },
    data: { status: 'failed', completedAt: new Date(), errorMessage }
  });
}

export async function upsertPendingCardDraft(input: PendingCardDraftInput): Promise<UpsertCardDraftResult> {
  const suggestedNetworks = JSON.stringify(input.networkLabels);
  const existing = await prisma.cardDraft.findUnique({
    where: { sourceFingerprint: input.sourceFingerprint },
    select: { id: true, status: true, suggestedNetworks: true, cardName: true, issuerName: true, _count: { select: { networks: true } } }
  });

  if (existing) {
    if (existing.status !== 'pending_review') {
      return 'unchanged';
    }

    // Also remap drafts that were created before the catalog had matching networks.
    const networksChanged =
      existing.suggestedNetworks !== suggestedNetworks ||
      (existing._count.networks === 0 && input.networkIds.length > 0);
    await prisma.$transaction(async (transaction) => {
      await transaction.cardDraft.update({
        where: { id: existing.id },
        data: {
          importRunId: input.importRunId,
          sourceUrl: input.sourceUrl,
          issuerName: input.issuerName,
          cardName: input.cardName,
          suggestedNetworks,
          fetchedAt: input.fetchedAt
        }
      });
      if (networksChanged) {
        await transaction.cardDraftNetwork.deleteMany({ where: { draftId: existing.id } });
        await transaction.cardDraftNetwork.createMany({
          data: input.networkIds.map((networkId) => ({ draftId: existing.id, networkId }))
        });
      }
    });
    return 'updated';
  }

  const issuer = await findIssuerByName(prisma, input.issuerName);
  if (issuer && (await cardExists(prisma, issuer.id, input.cardName))) {
    return 'skipped_existing';
  }

  try {
    await prisma.cardDraft.create({
      data: {
        importRunId: input.importRunId,
        source: input.source,
        sourceFingerprint: input.sourceFingerprint,
        sourceUrl: input.sourceUrl,
        issuerName: input.issuerName,
        cardName: input.cardName,
        suggestedNetworks,
        fetchedAt: input.fetchedAt,
        networks: { create: input.networkIds.map((networkId) => ({ networkId })) }
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return 'unchanged';
    }
    throw error;
  }
  return 'created';
}

export async function listCardDrafts(status?: CardDraftStatus): Promise<CardDraftRecord[]> {
  const rows = await prisma.cardDraft.findMany({
    where: status ? { status } : undefined,
    orderBy: { id: 'asc' },
    select: cardDraftSelect
  });
  return rows.map(toRecord);
}

async function requirePendingDraft(client: Prisma.TransactionClient | typeof prisma, id: number) {
  const draft = await client.cardDraft.findUnique({ where: { id }, select: cardDraftSelect });
  if (!draft) {
    throw new RepositoryNotFoundError('card draft not found');
  }
  if (draft.status !== 'pending_review') {
    throw new RepositoryValidationError('only pending card drafts can be changed');
  }
  return draft;
}

export async function updateCardDraft(
  id: number,
  input: { cardName?: string; issuerName?: string; networkIds?: number[] }
): Promise<CardDraftRecord> {
  return prisma.$transaction(async (transaction) => {
    await requirePendingDraft(transaction, id);
    const data: Prisma.CardDraftUpdateInput = {};

    if (input.cardName !== undefined) {
      const cardName = input.cardName.trim();
      if (!cardName) {
        throw new RepositoryValidationError('card name is required');
      }
      data.cardName = cardName;
    }
    if (input.issuerName !== undefined) {
      const issuerName = input.issuerName.trim();
      if (!issuerName) {
        throw new RepositoryValidationError('issuer name is required');
      }
      data.issuerName = issuerName;
    }
    if (input.networkIds !== undefined) {
      const networkIds = await assertCreditCardNetworks(transaction, input.networkIds);
      await transaction.cardDraftNetwork.deleteMany({ where: { draftId: id } });
      await transaction.cardDraftNetwork.createMany({
        data: networkIds.map((networkId) => ({ draftId: id, networkId }))
      });
    }

    return toRecord(await transaction.cardDraft.update({ where: { id }, data, select: cardDraftSelect }));
  });
}

export async function publishCardDraft(id: number): Promise<{
  draft: CardDraftRecord;
  card: { id: number; name: string; issuerId: number };
}> {
  return prisma.$transaction(async (transaction) => {
    const draft = await requirePendingDraft(transaction, id);
    const networkIds = draft.networks.map((network) => network.networkId);
    if (networkIds.length === 0) {
      throw new RepositoryValidationError('card draft needs at least one network before publishing');
    }
    await assertCreditCardNetworks(transaction, networkIds);

    let issuer = await findIssuerByName(transaction, draft.issuerName);
    if (!issuer) {
      issuer = await transaction.issuer.create({
        data: { name: draft.issuerName, normalizedName: normalizeMerchantName(draft.issuerName) },
        select: { id: true, name: true }
      });
    }
    if (await cardExists(transaction, issuer.id, draft.cardName)) {
      throw new RepositoryConflictError('card already exists for this issuer');
    }

    const card = await transaction.card.create({
      data: {
        name: draft.cardName,
        kind: draft.kind,
        issuerId: issuer.id,
        networks: { create: networkIds.map((networkId) => ({ networkId })) }
      },
      select: { id: true, name: true, issuerId: true }
    });
    const published = await transaction.cardDraft.update({
      where: { id },
      data: { status: 'published', publishedCardId: card.id },
      select: cardDraftSelect
    });

    return { draft: toRecord(published), card };
  });
}

async function setReviewStatus(id: number, from: CardDraftStatus, to: CardDraftStatus): Promise<CardDraftRecord> {
  const draft = await prisma.cardDraft.findUnique({ where: { id }, select: { status: true } });
  if (!draft) {
    throw new RepositoryNotFoundError('card draft not found');
  }
  if (draft.status !== from) {
    throw new RepositoryValidationError(`card draft is not ${from}`);
  }
  return toRecord(await prisma.cardDraft.update({ where: { id }, data: { status: to }, select: cardDraftSelect }));
}

export function rejectCardDraft(id: number): Promise<CardDraftRecord> {
  return setReviewStatus(id, 'pending_review', 'rejected');
}

export function reopenCardDraft(id: number): Promise<CardDraftRecord> {
  return setReviewStatus(id, 'rejected', 'pending_review');
}
