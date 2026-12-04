import prisma from '../lib/prisma';
import {
  listCardDrafts,
  publishCardDraft,
  rejectCardDraft,
  reopenCardDraft,
  updateCardDraft,
  upsertPendingCardDraft
} from '../repositories/cardDraftRepository';
import { RepositoryConflictError, RepositoryValidationError } from '../repositories/errors';
import { runCardImport } from '../services/cardImportService';
import type { BankCardAdapter, ImportedCardCandidate } from '../importers/bankCards';

function candidate(overrides: Partial<ImportedCardCandidate> = {}): ImportedCardCandidate {
  return {
    sourceFingerprint: 'taishin:https://www.taishinbank.com.tw/c1/',
    sourceUrl: 'https://www.taishinbank.com.tw/c1/',
    issuerName: '台新銀行',
    cardName: '台新Richart卡',
    networkLabels: ['JCB', 'VISA'],
    fetchedAt: new Date('2026-11-01T00:00:00Z'),
    ...overrides
  };
}

describe('card draft import and review', () => {
  let visaId: number;
  let jcbId: number;

  beforeEach(async () => {
    await prisma.cardDraft.deleteMany();
    await prisma.importRun.deleteMany();
    await prisma.promotionDraftCard.deleteMany();
    await prisma.promotionCard.deleteMany();
    await prisma.merchantCardExclusion.deleteMany();
    await prisma.cardNetwork.deleteMany();
    await prisma.card.deleteMany();
    await prisma.issuer.deleteMany();
    await prisma.rewardRule.deleteMany();
    await prisma.merchantIssuerRestriction.deleteMany();
    await prisma.paymentMethod.deleteMany();
    visaId = (await prisma.paymentMethod.create({
      data: { name: 'VISA', normalizedName: 'visa', type: 'credit_card' }
    })).id;
    jcbId = (await prisma.paymentMethod.create({
      data: { name: 'JCB', normalizedName: 'jcb', type: 'credit_card' }
    })).id;
    await prisma.paymentMethod.create({
      data: { name: 'LINE Pay', normalizedName: 'linepay', type: 'mobile_payment' }
    });
  });

  function adapterOf(candidates: ImportedCardCandidate[]): BankCardAdapter {
    return { bank: 'taishin', import: async () => candidates };
  }

  test('creates pending drafts with network labels mapped to credit-card networks', async () => {
    const run = await runCardImport(adapterOf([
      candidate(),
      candidate({
        sourceFingerprint: 'taishin:https://www.taishinbank.com.tw/c2/',
        sourceUrl: 'https://www.taishinbank.com.tw/c2/',
        cardName: '未知網路卡',
        networkLabels: ['AMEX']
      })
    ]));

    expect(run).toMatchObject({ status: 'completed', draftCount: 2 });
    const drafts = await listCardDrafts('pending_review');
    expect(drafts.map((draft) => [draft.cardName, draft.networkIds, draft.suggestedNetworks])).toEqual([
      ['台新Richart卡', [visaId, jcbId].sort((a, b) => a - b), ['JCB', 'VISA'].sort()],
      ['未知網路卡', [], ['AMEX']]
    ]);
  });

  test('maps networks on re-import when the catalog gained them after the draft was created', async () => {
    await runCardImport(adapterOf([candidate({ networkLabels: ['UNIONPAY'] })]));
    expect((await listCardDrafts('pending_review'))[0].networkIds).toEqual([]);

    const unionPay = await prisma.paymentMethod.create({
      data: { name: 'UnionPay', normalizedName: 'unionpay', type: 'credit_card' }
    });
    await runCardImport(adapterOf([candidate({ networkLabels: ['UNIONPAY'] })]));

    expect((await listCardDrafts('pending_review'))[0].networkIds).toEqual([unionPay.id]);
  });

  test('is idempotent, refreshes pending drafts, and remembers rejections', async () => {
    await runCardImport(adapterOf([candidate()]));
    await runCardImport(adapterOf([candidate({ cardName: '台新Richart卡 (新名)' })]));

    let drafts = await listCardDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0].cardName).toBe('台新Richart卡 (新名)');

    await rejectCardDraft(drafts[0].id);
    await runCardImport(adapterOf([candidate({ cardName: '又改名' })]));
    drafts = await listCardDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ status: 'rejected', cardName: '台新Richart卡 (新名)' });

    await reopenCardDraft(drafts[0].id);
    expect((await listCardDrafts('pending_review'))).toHaveLength(1);
  });

  test('does not draft a card that already exists for the issuer', async () => {
    const issuer = await prisma.issuer.create({ data: { name: '台新銀行', normalizedName: '台新銀行' } });
    await prisma.card.create({
      data: { name: '台新 Richart 卡', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visaId }] } }
    });

    const run = await runCardImport(adapterOf([candidate({ cardName: '台新Richart卡' }), candidate({
      sourceFingerprint: 'taishin:https://www.taishinbank.com.tw/c2/',
      cardName: '另一張卡'
    })]));

    expect(run.draftCount).toBe(1);
    expect((await listCardDrafts()).map((draft) => draft.cardName)).toEqual(['另一張卡']);
  });

  test('publishes a reviewed draft, creating the issuer and card with its networks', async () => {
    await runCardImport(adapterOf([candidate()]));
    const [draft] = await listCardDrafts();

    const updated = await updateCardDraft(draft.id, { cardName: ' Richart 卡 ', networkIds: [visaId] });
    expect(updated).toMatchObject({ cardName: 'Richart 卡', networkIds: [visaId] });

    const published = await publishCardDraft(draft.id);
    expect(published.draft.status).toBe('published');

    const card = await prisma.card.findUniqueOrThrow({
      where: { id: published.card.id },
      include: { issuer: true, networks: true }
    });
    expect(card).toMatchObject({ name: 'Richart 卡', kind: 'credit' });
    expect(card.issuer.name).toBe('台新銀行');
    expect(card.networks.map((network) => network.networkId)).toEqual([visaId]);

    await expect(publishCardDraft(draft.id)).rejects.toThrow(RepositoryValidationError);
  });

  test('reuses an existing issuer whose name differs only by spacing or case', async () => {
    const issuer = await prisma.issuer.create({ data: { name: 'Taishin  Bank', normalizedName: 'taishin bank' } });
    await runCardImport(adapterOf([candidate({ issuerName: 'taishin bank' })]));
    const [draft] = await listCardDrafts();

    const { card } = await publishCardDraft(draft.id);
    expect(card.issuerId).toBe(issuer.id);
  });

  test('blocks publishing without networks, with invalid networks, or on duplicates', async () => {
    await runCardImport(adapterOf([candidate({ networkLabels: [] })]));
    const [draft] = await listCardDrafts();

    await expect(publishCardDraft(draft.id)).rejects.toThrow('at least one network');
    const lineId = (await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'LINE Pay' } })).id;
    await expect(updateCardDraft(draft.id, { networkIds: [lineId] })).rejects.toThrow('credit-card');

    await updateCardDraft(draft.id, { networkIds: [visaId] });
    const issuer = await prisma.issuer.create({ data: { name: '台新銀行', normalizedName: '台新銀行' } });
    await prisma.card.create({
      data: { name: '台新Richart卡', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visaId }] } }
    });
    await expect(publishCardDraft(draft.id)).rejects.toThrow(RepositoryConflictError);
    expect((await listCardDrafts())[0].status).toBe('pending_review');
  });

  test('records a failed run when the adapter fails', async () => {
    const failing: BankCardAdapter = { bank: 'taishin', import: async () => { throw new Error('boom'); } };

    await expect(runCardImport(failing)).rejects.toThrow('boom');
    expect(await prisma.importRun.findFirst({ where: { status: 'failed' } })).toMatchObject({
      source: 'taishin',
      errorMessage: 'boom'
    });
  });
});
