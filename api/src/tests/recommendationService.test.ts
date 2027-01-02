import prisma from '../lib/prisma';
import { createImportRun } from '../repositories/promotionImportRepository';
import { getRecommendations, Recommendation } from '../services/recommendationService';

type ExpectedCardRecommendation = Recommendation & {
  cardId?: number;
  issuerName?: string;
  networkName?: string;
};

describe('getRecommendations', () => {
  beforeEach(async () => {
    await prisma.promotionOriginMerchant.deleteMany();
    await prisma.promotionOriginOutlet.deleteMany();
    await prisma.promotionPaymentMethod.deleteMany();
    await prisma.promotionEligibleBranch.deleteMany();
    await prisma.promotionExcludedMerchant.deleteMany();
    await prisma.promotionExcludedBranch.deleteMany();
    await prisma.promotionIssuer.deleteMany();
    await prisma.promotionCard.deleteMany();
    await prisma.promotion.deleteMany();
    await prisma.promotionDraftOriginMerchant.deleteMany();
    await prisma.promotionDraftOriginOutlet.deleteMany();
    await prisma.promotionDraftPaymentMethod.deleteMany();
    await prisma.promotionDraftEligibleBranch.deleteMany();
    await prisma.promotionDraftExcludedMerchant.deleteMany();
    await prisma.promotionDraftExcludedBranch.deleteMany();
    await prisma.promotionDraftIssuer.deleteMany();
    await prisma.promotionDraftCard.deleteMany();
    await prisma.promotionDraft.deleteMany();
    await prisma.merchantCardExclusion.deleteMany();
    await prisma.merchantIssuerRestriction.deleteMany();
    await prisma.card.deleteMany();
    await prisma.issuer.deleteMany();
    await prisma.rewardRule.deleteMany();
    await prisma.merchantBranch.deleteMany();
    await prisma.outlet.deleteMany();
    await prisma.merchantPaymentAcceptance.deleteMany();
    await prisma.importRun.deleteMany();
    await prisma.merchant.deleteMany();
    await prisma.paymentMethod.deleteMany();

    await prisma.paymentMethod.createMany({
      data: [
        { name: 'VISA', normalizedName: 'visa', type: 'credit_card' },
        { name: 'AMEX Gold', normalizedName: 'amexgold', type: 'credit_card' },
        { name: 'LINE Pay', normalizedName: 'linepay', type: 'mobile_payment' },
        { name: 'JKO Pay', normalizedName: 'jkopay', type: 'mobile_payment' },
        { name: 'Cash', normalizedName: 'cash', type: 'debit_card' }
      ]
    });

    const familyMart = await prisma.merchant.create({
      data: { name: 'FamilyMart', normalizedName: 'familymart', chainName: 'FamilyMart' }
    });
    const sevenEleven = await prisma.merchant.create({
      data: { name: '7-ELEVEN', normalizedName: '7-eleven', chainName: '7-ELEVEN' }
    });
    const starbucks = await prisma.merchant.create({
      data: { name: 'Starbucks', normalizedName: 'starbucks', chainName: 'Starbucks' }
    });
    const pxMart = await prisma.merchant.create({
      data: { name: 'PX Mart', normalizedName: 'px mart', chainName: 'PX Mart' }
    });

    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const linePay = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'LINE Pay' } });
    const amex = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'AMEX Gold' } });
    const jko = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'JKO Pay' } });
    const cash = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'Cash' } });

    await prisma.merchantPaymentAcceptance.createMany({
      data: [
        { merchantId: familyMart.id, paymentMethodId: linePay.id },
        { merchantId: familyMart.id, paymentMethodId: visa.id },
        { merchantId: sevenEleven.id, paymentMethodId: linePay.id },
        { merchantId: sevenEleven.id, paymentMethodId: jko.id },
        { merchantId: starbucks.id, paymentMethodId: amex.id },
        { merchantId: starbucks.id, paymentMethodId: visa.id },
        { merchantId: pxMart.id, paymentMethodId: cash.id },
        { merchantId: pxMart.id, paymentMethodId: visa.id }
      ]
    });

    await prisma.rewardRule.createMany({
      data: [
        {
          merchantId: familyMart.id,
          paymentMethodId: linePay.id,
          cashbackRate: 0.03,
          amountThreshold: 0,
          validityStart: new Date('2026-01-01T00:00:00.000Z'),
          validityEnd: new Date('2026-12-31T23:59:59.999Z'),
          promotionNote: '3% cashback at FamilyMart'
        },
        {
          merchantId: familyMart.id,
          paymentMethodId: visa.id,
          cashbackRate: 0.02,
          amountThreshold: 0,
          validityStart: new Date('2026-01-01T00:00:00.000Z'),
          validityEnd: new Date('2026-12-31T23:59:59.999Z'),
          promotionNote: '2% cashback at FamilyMart'
        },
        {
          merchantId: sevenEleven.id,
          paymentMethodId: linePay.id,
          cashbackRate: 0.025,
          amountThreshold: 0,
          validityStart: new Date('2026-01-01T00:00:00.000Z'),
          validityEnd: new Date('2026-12-31T23:59:59.999Z'),
          promotionNote: '2.5% at 7-ELEVEN'
        },
        {
          merchantId: sevenEleven.id,
          paymentMethodId: jko.id,
          cashbackRate: 0.018,
          amountThreshold: 0,
          validityStart: new Date('2026-01-01T00:00:00.000Z'),
          validityEnd: new Date('2026-12-31T23:59:59.999Z'),
          promotionNote: '1.8% at 7-ELEVEN'
        },
        {
          merchantId: starbucks.id,
          paymentMethodId: amex.id,
          cashbackRate: 0.04,
          amountThreshold: 100,
          validityStart: new Date('2026-08-01T00:00:00.000Z'),
          validityEnd: new Date('2026-08-31T23:59:59.999Z'),
          promotionNote: '4% August coffee promotion'
        },
        {
          merchantId: starbucks.id,
          paymentMethodId: visa.id,
          cashbackRate: 0.015,
          amountThreshold: 0,
          validityStart: new Date('2026-01-01T00:00:00.000Z'),
          validityEnd: new Date('2026-12-31T23:59:59.999Z'),
          promotionNote: '1.5% standard cashback'
        },
        {
          merchantId: pxMart.id,
          paymentMethodId: cash.id,
          cashbackRate: 0,
          amountThreshold: 0,
          validityStart: new Date('2026-01-01T00:00:00.000Z'),
          validityEnd: new Date('2026-12-31T23:59:59.999Z'),
          promotionNote: 'Cash has no reward, but zero fee'
        },
        {
          merchantId: pxMart.id,
          paymentMethodId: visa.id,
          cashbackRate: 0.01,
          amountThreshold: 0,
          validityStart: new Date('2026-01-01T00:00:00.000Z'),
          validityEnd: new Date('2026-12-31T23:59:59.999Z'),
          promotionNote: '1% on general purchases'
        }
      ]
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function createPromotion(input: {
    originType: 'merchant' | 'outlet';
    originMerchantIds?: number[];
    originOutletIds?: number[];
    eligibilityType: 'merchant_wide' | 'selected_branches' | 'outlet';
    paymentMethodId?: number;
    paymentMethodIds?: number[];
    eligibleBranchIds?: number[];
    excludedMerchantIds?: number[];
    excludedBranchIds?: number[];
    issuerIds?: number[];
    cardIds?: number[];
    sourceUrl: string;
  }) {
    const run = await createImportRun('ipass-money');
    const draft = await prisma.promotionDraft.create({
      data: {
        importRunId: run.id,
        source: 'ipass-money',
        sourceFingerprint: input.sourceUrl,
        sourceUrl: input.sourceUrl,
        sourceTitle: 'Venue promotion',
        sourceContent: 'Promotion terms',
        fetchedAt: new Date('2026-09-01T00:00:00.000Z')
      }
    });

    return prisma.promotion.create({
      data: {
        sourceDraft: { connect: { id: draft.id } },
        originType: input.originType,
        originMerchants: {
          create: (input.originMerchantIds ?? []).map((merchantId) => ({ merchant: { connect: { id: merchantId } } }))
        },
        originOutlets: {
          create: (input.originOutletIds ?? []).map((outletId) => ({ outlet: { connect: { id: outletId } } }))
        },
        eligibilityType: input.eligibilityType,
        benefitType: 'fixed_discount',
        fixedDiscountAmount: 30,
        amountThreshold: 300,
        validityStart: new Date('2026-09-01T00:00:00.000Z'),
        validityEnd: new Date('2026-12-31T23:59:59.999Z'),
        sourceUrl: input.sourceUrl,
        sourceTitle: 'Venue promotion',
        paymentMethods: {
          create: (input.paymentMethodIds ?? [input.paymentMethodId as number]).map((id) => ({
            paymentMethod: { connect: { id } }
          }))
        },
        eligibleBranches: {
          create: (input.eligibleBranchIds ?? []).map((branchId) => ({
            branch: { connect: { id: branchId } }
          }))
        },
        excludedMerchants: {
          create: (input.excludedMerchantIds ?? []).map((merchantId) => ({
            merchant: { connect: { id: merchantId } }
          }))
        },
        excludedBranches: {
          create: (input.excludedBranchIds ?? []).map((branchId) => ({
            branch: { connect: { id: branchId } }
          }))
        },
        issuers: {
          create: (input.issuerIds ?? []).map((issuerId) => ({ issuer: { connect: { id: issuerId } } }))
        },
        cards: {
          create: (input.cardIds ?? []).map((cardId) => ({ card: { connect: { id: cardId } } }))
        }
      }
    });
  }

  test('ranks LINE Pay above VISA for FamilyMart', async () => {
    const results = await getRecommendations({
      merchant_name: 'FamilyMart',
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results[0].paymentMethod).toBe('LINE Pay');
    expect(results[0].cashbackRate).toBeCloseTo(0.03);
  });

  test('returns empty array for unknown merchant', async () => {
    const results = await getRecommendations({
      merchant_name: 'NotAStore',
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results).toEqual([]);
  });

  test('keeps standard rebates after a seasonal promo expires', async () => {
    const results = await getRecommendations({
      merchant_name: 'Starbucks',
      amount: 500,
      date: new Date('2026-09-01')
    });

    expect(results[0].paymentMethod).toBe('VISA');
    expect(results[0].cashbackRate).toBeCloseTo(0.015);
  });

  test('ranks cash lower than a reward-bearing method', async () => {
    const results = await getRecommendations({
      merchant_name: 'PX Mart',
      amount: 1000,
      date: new Date('2026-08-29')
    });

    expect(results[0].paymentMethod).toBe('VISA');
  });

  test('omits an accepted payment method without a reward rule', async () => {
    const familyMart = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const cash = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'Cash' } });

    await prisma.merchantPaymentAcceptance.create({
      data: { merchantId: familyMart.id, paymentMethodId: cash.id }
    });

    const results = await getRecommendations({
      merchant_name: 'FamilyMart',
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results.map((result) => result.paymentMethod)).toEqual(['LINE Pay', 'VISA']);
  });

  test('limits accepted network recommendations to the merchant allowed issuer', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const allowedIssuer = await prisma.issuer.create({
      data: { name: 'Allowed Bank', normalizedName: 'allowedbank' }
    });
    const otherIssuer = await prisma.issuer.create({
      data: { name: 'Other Bank', normalizedName: 'otherbank' }
    });
    const allowedCard = await prisma.card.create({
      data: { name: 'Everyday Card', kind: 'credit', issuerId: allowedIssuer.id, networks: { create: [{ networkId: visa.id }] } }
    });
    await prisma.card.create({
      data: { name: 'Travel Card', kind: 'credit', issuerId: otherIssuer.id, networks: { create: [{ networkId: visa.id }] } }
    });
    await prisma.merchantIssuerRestriction.create({
      data: { merchantId: merchant.id, networkId: visa.id, issuerId: allowedIssuer.id }
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results
      .filter((result) => (result as ExpectedCardRecommendation).networkName === 'VISA')
      .map((result) => (result as ExpectedCardRecommendation).cardId))
      .toEqual([allowedCard.id]);
  });

  test('omits an excluded card without excluding other cards on its network', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuer = await prisma.issuer.create({
      data: { name: 'Example Bank', normalizedName: 'examplebank' }
    });
    const excludedCard = await prisma.card.create({
      data: { name: 'Excluded Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visa.id }] } }
    });
    const eligibleCard = await prisma.card.create({
      data: { name: 'Eligible Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visa.id }] } }
    });
    await prisma.merchantCardExclusion.create({
      data: { merchantId: merchant.id, cardId: excludedCard.id }
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results
      .filter((result) => (result as ExpectedCardRecommendation).networkName === 'VISA')
      .map((result) => (result as ExpectedCardRecommendation).cardId))
      .toEqual([eligibleCard.id]);
  });

  test('returns issuer, network, card identity, and a named payment method for catalog cards', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuer = await prisma.issuer.create({
      data: { name: 'Example Bank', normalizedName: 'examplebank' }
    });
    const card = await prisma.card.create({
      data: { name: 'Everyday Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visa.id }] } }
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results).toContainEqual(expect.objectContaining({
      paymentMethod: 'Example Bank Everyday Card (VISA)',
      cardId: card.id,
      issuerName: issuer.name,
      networkName: visa.name
    }));
  });

  test('keeps network-only rewards when no catalog cards exist for the network', async () => {
    const results = await getRecommendations({
      merchant_name: 'Starbucks',
      amount: 500,
      date: new Date('2026-08-15')
    });

    expect(results).toContainEqual(expect.objectContaining({
      paymentMethod: 'AMEX Gold',
      cashbackRate: 0.04
    }));
    expect(results.find((result) => result.paymentMethod === 'AMEX Gold')).not.toHaveProperty('cardId');
  });

  test('omits a network-only reward when an issuer allowlist exists but no cards are cataloged', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuer = await prisma.issuer.create({ data: { name: 'Allowed Bank', normalizedName: 'allowedbank' } });
    await prisma.merchantIssuerRestriction.create({
      data: { merchantId: merchant.id, networkId: visa.id, issuerId: issuer.id }
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results.map((result) => result.paymentMethod)).toEqual(['LINE Pay']);
  });

  test('keeps non-card payment method recommendations unchanged when cards exist', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuer = await prisma.issuer.create({
      data: { name: 'Example Bank', normalizedName: 'examplebank' }
    });
    await prisma.card.create({
      data: { name: 'Everyday Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visa.id }] } }
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-08-29')
    });

    expect(results).toContainEqual(expect.objectContaining({
      paymentMethod: 'LINE Pay',
      benefitType: 'cashback',
      cashbackRate: 0.03
    }));
    expect(results.find((result) => result.paymentMethod === 'LINE Pay')).not.toHaveProperty('cardId');
  });

  test('limits network promotions to scoped issuers and cards, and keeps legacy promotions network-wide', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuerA = await prisma.issuer.create({ data: { name: 'Bank A', normalizedName: 'banka' } });
    const issuerB = await prisma.issuer.create({ data: { name: 'Bank B', normalizedName: 'bankb' } });
    const cardA1 = await prisma.card.create({
      data: { name: 'A One', kind: 'credit', issuerId: issuerA.id, networks: { create: [{ networkId: visa.id }] } }
    });
    const cardA2 = await prisma.card.create({
      data: { name: 'A Two', kind: 'credit', issuerId: issuerA.id, networks: { create: [{ networkId: visa.id }] } }
    });
    const cardB = await prisma.card.create({
      data: { name: 'B One', kind: 'credit', issuerId: issuerB.id, networks: { create: [{ networkId: visa.id }] } }
    });
    const base = {
      originType: 'merchant' as const,
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide' as const,
      paymentMethodId: visa.id
    };
    const issuerPromotion = await createPromotion({ ...base, issuerIds: [issuerA.id], sourceUrl: 'https://official.example/issuer' });
    const cardPromotion = await createPromotion({ ...base, cardIds: [cardB.id], sourceUrl: 'https://official.example/card' });
    const bothPromotion = await createPromotion({
      ...base,
      issuerIds: [issuerA.id],
      cardIds: [cardB.id],
      sourceUrl: 'https://official.example/both'
    });
    const legacyPromotion = await createPromotion({ ...base, sourceUrl: 'https://official.example/legacy' });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-10-01')
    }) as ExpectedCardRecommendation[];
    const cardIdsFor = (promotionId: number) => results
      .filter((item) => item.promotionId === promotionId)
      .map((item) => item.cardId)
      .sort();

    expect(cardIdsFor(issuerPromotion.id)).toEqual([cardA1.id, cardA2.id].sort());
    expect(cardIdsFor(cardPromotion.id)).toEqual([cardB.id]);
    expect(cardIdsFor(bothPromotion.id)).toEqual([]);
    expect(cardIdsFor(legacyPromotion.id)).toEqual([cardA1.id, cardA2.id, cardB.id].sort());
  });

  describe('cards with several networks', () => {
    async function setup() {
      const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
      const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
      const jcb = await prisma.paymentMethod.upsert({
        where: { name: 'JCB' },
        update: {},
        create: { name: 'JCB', normalizedName: 'jcb', type: 'credit_card' }
      });
      await prisma.merchantPaymentAcceptance.create({
        data: { merchantId: merchant.id, paymentMethodId: jcb.id }
      });
      const issuer = await prisma.issuer.create({ data: { name: 'Dual Bank', normalizedName: 'dualbank' } });
      const card = await prisma.card.create({
        data: {
          name: 'Dual Card',
          kind: 'credit',
          issuerId: issuer.id,
          networks: { create: [{ networkId: visa.id }, { networkId: jcb.id }] }
        }
      });
      const base = {
        originType: 'merchant' as const,
        originMerchantIds: [merchant.id],
        eligibilityType: 'merchant_wide' as const,
        cardIds: [card.id]
      };
      return { merchant, visa, jcb, issuer, card, base };
    }

    const recommend = (merchantName: string) => getRecommendations({
      merchant_name: merchantName,
      amount: 500,
      date: new Date('2026-10-01')
    }) as Promise<ExpectedCardRecommendation[]>;

    test('lists the card once per network and keeps network-specific promotions on their network', async () => {
      const { merchant, visa, jcb, card, base } = await setup();
      const shared = await createPromotion({
        ...base,
        paymentMethodIds: [visa.id, jcb.id],
        sourceUrl: 'https://official.example/shared'
      });
      const visaOnly = await createPromotion({
        ...base,
        paymentMethodId: visa.id,
        sourceUrl: 'https://official.example/visa-only'
      });

      const results = (await recommend(merchant.name)).filter((item) => item.cardId === card.id);
      const linesFor = (promotionId: number) => results
        .filter((item) => item.promotionId === promotionId)
        .map((item) => item.paymentMethod)
        .sort();

      expect(linesFor(shared.id)).toEqual(['Dual Bank Dual Card (JCB)', 'Dual Bank Dual Card (VISA)']);
      expect(linesFor(visaOnly.id)).toEqual(['Dual Bank Dual Card (VISA)']);
    });

    test('applies issuer allowlists per network and card exclusions to every network', async () => {
      const { merchant, visa, jcb, issuer, card, base } = await setup();
      const otherIssuer = await prisma.issuer.create({ data: { name: 'Other Bank', normalizedName: 'otherbank' } });
      const promotion = await createPromotion({
        ...base,
        paymentMethodIds: [visa.id, jcb.id],
        sourceUrl: 'https://official.example/shared'
      });
      await prisma.merchantIssuerRestriction.create({
        data: { merchantId: merchant.id, networkId: visa.id, issuerId: otherIssuer.id }
      });

      let results = await recommend(merchant.name);
      expect(results.filter((item) => item.promotionId === promotion.id).map((item) => item.paymentMethod))
        .toEqual(['Dual Bank Dual Card (JCB)']);

      await prisma.merchantIssuerRestriction.deleteMany();
      await prisma.merchantCardExclusion.create({ data: { merchantId: merchant.id, cardId: card.id } });
      results = await recommend(merchant.name);
      expect(results.filter((item) => item.issuerName === issuer.name)).toEqual([]);
    });

    test('skips networks the merchant does not accept', async () => {
      const { merchant, visa, jcb, card, base } = await setup();
      const promotion = await createPromotion({
        ...base,
        paymentMethodIds: [visa.id, jcb.id],
        sourceUrl: 'https://official.example/shared'
      });
      await prisma.merchantPaymentAcceptance.delete({
        where: { merchantId_paymentMethodId: { merchantId: merchant.id, paymentMethodId: jcb.id } }
      });

      const results = await recommend(merchant.name);
      expect(results.filter((item) => item.promotionId === promotion.id).map((item) => item.cardId))
        .toEqual([card.id]);
    });
  });

  test('does not give scoped promotions to generic network-only candidates', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuer = await prisma.issuer.create({ data: { name: 'Bank A', normalizedName: 'banka' } });
    const promotion = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: visa.id,
      issuerIds: [issuer.id],
      sourceUrl: 'https://official.example/no-cards'
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-10-01')
    });

    expect(results.map((item) => item.promotionId)).not.toContain(promotion.id);
  });

  test('applies one promotion to every Outlet listed as an origin', async () => {
    const sevenEleven = await prisma.merchant.findUniqueOrThrow({ where: { name: '7-ELEVEN' } });
    const linePay = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'LINE Pay' } });
    const [mallA, mallB, mallC] = await Promise.all(['Mall A', 'Mall B', 'Mall C'].map((name) =>
      prisma.outlet.create({ data: { name, normalizedName: name.toLowerCase().replace(' ', '') } })
    ));
    const promotion = await createPromotion({
      originType: 'outlet',
      originOutletIds: [mallA.id, mallB.id],
      eligibilityType: 'outlet',
      paymentMethodId: linePay.id,
      sourceUrl: 'https://official.example/multi-mall'
    });
    const ids = async (outletId: number) => (await getRecommendations({
      merchant_name: sevenEleven.name,
      amount: 500,
      date: new Date('2026-10-01'),
      outlet_id: outletId
    })).map((item) => item.promotionId);

    expect(await ids(mallA.id)).toContain(promotion.id);
    expect(await ids(mallB.id)).toContain(promotion.id);
    expect(await ids(mallC.id)).not.toContain(promotion.id);
  });

  test('limits Outlet promotions to one physical venue and applies Merchant exclusions', async () => {
    const familyMart = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const sevenEleven = await prisma.merchant.findUniqueOrThrow({ where: { name: '7-ELEVEN' } });
    const linePay = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'LINE Pay' } });
    const nangang = await prisma.outlet.create({
      data: { name: 'LaLaport Nangang', normalizedName: 'lalaportnangang' }
    });
    const taichung = await prisma.outlet.create({
      data: { name: 'LaLaport Taichung', normalizedName: 'lalaporttaichung' }
    });
    const sevenBranch = await prisma.merchantBranch.create({
      data: {
        merchantId: sevenEleven.id,
        name: 'Nangang store',
        normalizedName: 'nangangstore',
        outletId: nangang.id
      }
    });
    const excludedBranch = await prisma.merchantBranch.create({
      data: {
        merchantId: sevenEleven.id,
        name: 'Excluded store',
        normalizedName: 'excludedstore',
        outletId: nangang.id
      }
    });
    const promotion = await createPromotion({
      originType: 'outlet',
      originOutletIds: [nangang.id],
      eligibilityType: 'outlet',
      paymentMethodId: linePay.id,
      excludedMerchantIds: [familyMart.id],
      excludedBranchIds: [excludedBranch.id],
      sourceUrl: 'https://official.example/lalaport-nangang'
    });

    const selectedVenue = await getRecommendations({
      merchant_name: sevenEleven.name,
      amount: 500,
      date: new Date('2026-10-01'),
      outlet_id: nangang.id,
      branch_id: sevenBranch.id
    });
    const otherVenue = await getRecommendations({
      merchant_name: sevenEleven.name,
      amount: 500,
      date: new Date('2026-10-01'),
      outlet_id: taichung.id
    });
    const excludedMerchantResults = await getRecommendations({
      merchant_name: familyMart.name,
      amount: 500,
      date: new Date('2026-10-01'),
      outlet_id: nangang.id
    });
    const excludedBranchResults = await getRecommendations({
      merchant_name: sevenEleven.name,
      amount: 500,
      date: new Date('2026-10-01'),
      outlet_id: nangang.id,
      branch_id: excludedBranch.id
    });

    expect(selectedVenue).toEqual(expect.arrayContaining([
      expect.objectContaining({
        promotionId: promotion.id,
        sourceUrl: promotion.sourceUrl,
        originType: 'outlet',
        originName: 'LaLaport Nangang'
      })
    ]));
    expect(otherVenue.map((item) => item.promotionId)).not.toContain(promotion.id);
    expect(excludedMerchantResults.map((item) => item.promotionId)).not.toContain(promotion.id);
    expect(excludedBranchResults.map((item) => item.promotionId)).not.toContain(promotion.id);
  });

  test('returns branch-limited Merchant promotions only for an eligible branch', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const linePay = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'LINE Pay' } });
    const branch = await prisma.merchantBranch.create({
      data: { merchantId: merchant.id, name: 'Eligible branch', normalizedName: 'eligiblebranch' }
    });
    const promotion = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'selected_branches',
      eligibleBranchIds: [branch.id],
      paymentMethodId: linePay.id,
      sourceUrl: 'https://official.example/branch-only'
    });

    const noBranch = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-10-01')
    });
    const selectedBranch = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-10-01'),
      branch_id: branch.id
    });

    expect(noBranch.map((item) => item.promotionId)).not.toContain(promotion.id);
    expect(selectedBranch.map((item) => item.promotionId)).toContain(promotion.id);
  });

  test('does not use a legacy branch name to qualify a canonical Promotion', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const linePay = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'LINE Pay' } });
    const branch = await prisma.merchantBranch.create({
      data: { merchantId: merchant.id, name: 'Named eligible branch', normalizedName: 'named eligible branch' }
    });
    const promotion = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'selected_branches',
      eligibleBranchIds: [branch.id],
      paymentMethodId: linePay.id,
      sourceUrl: 'https://official.example/id-only-scope'
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-10-01'),
      outlet_name: branch.name
    });

    expect(results.map((item) => item.promotionId)).not.toContain(promotion.id);
  });

  test('returns only active eligible promotions as separate offers with their reviewer note and source URL', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const amex = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'AMEX Gold' } });
    const jko = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'JKO Pay' } });
    const issuerA = await prisma.issuer.create({ data: { name: 'Promo Issuer A', normalizedName: 'promo issuer a' } });
    const issuerB = await prisma.issuer.create({ data: { name: 'Promo Issuer B', normalizedName: 'promo issuer b' } });
    const cardA = await prisma.card.create({
      data: {
        name: 'Promo Card A',
        kind: 'credit',
        issuerId: issuerA.id,
        networks: { create: [{ networkId: visa.id }] }
      }
    });
    const cardB = await prisma.card.create({
      data: {
        name: 'Promo Card B',
        kind: 'credit',
        issuerId: issuerB.id,
        networks: { create: [{ networkId: amex.id }] }
      }
    });

    const activeA = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: visa.id,
      issuerIds: [issuerA.id],
      cardIds: [cardA.id],
      sourceUrl: 'https://official.example/familymart/active-a'
    });
    const activeB = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: visa.id,
      issuerIds: [issuerA.id],
      cardIds: [cardA.id],
      sourceUrl: 'https://official.example/familymart/active-b'
    });
    const inactive = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: visa.id,
      issuerIds: [issuerA.id],
      cardIds: [cardA.id],
      sourceUrl: 'https://official.example/familymart/inactive'
    });
    const wrongDate = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: visa.id,
      issuerIds: [issuerA.id],
      cardIds: [cardA.id],
      sourceUrl: 'https://official.example/familymart/wrong-date'
    });
    const wrongAmount = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: visa.id,
      issuerIds: [issuerA.id],
      cardIds: [cardA.id],
      sourceUrl: 'https://official.example/familymart/wrong-amount'
    });
    const wrongPaymentMethod = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: jko.id,
      sourceUrl: 'https://official.example/familymart/wrong-payment-method'
    });
    const wrongCardScope = await createPromotion({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodId: visa.id,
      issuerIds: [issuerB.id],
      cardIds: [cardB.id],
      sourceUrl: 'https://official.example/familymart/wrong-card'
    });

    await prisma.promotion.update({
      where: { id: activeA.id },
      data: { promotionNote: 'Offer A note', fixedDiscountAmount: 30 }
    });
    await prisma.promotion.update({
      where: { id: activeB.id },
      data: { promotionNote: 'Offer B note', fixedDiscountAmount: 40 }
    });
    await prisma.promotion.update({
      where: { id: inactive.id },
      data: { active: false, promotionNote: 'Inactive note' }
    });
    await prisma.promotion.update({
      where: { id: wrongDate.id },
      data: {
        promotionNote: 'Wrong date note',
        validityStart: new Date('2027-01-01T00:00:00.000Z'),
        validityEnd: new Date('2027-12-31T23:59:59.999Z')
      }
    });
    await prisma.promotion.update({
      where: { id: wrongAmount.id },
      data: { promotionNote: 'Wrong amount note', amountThreshold: 900 }
    });
    await prisma.promotion.update({
      where: { id: wrongPaymentMethod.id },
      data: { promotionNote: 'Wrong payment method note' }
    });
    await prisma.promotion.update({
      where: { id: wrongCardScope.id },
      data: { promotionNote: 'Wrong card scope note' }
    });

    const results = await getRecommendations({
      merchant_name: merchant.name,
      amount: 500,
      date: new Date('2026-10-01')
    });
    const promotionResults = results.filter((item) =>
      [activeA.id, activeB.id, inactive.id, wrongDate.id, wrongAmount.id, wrongPaymentMethod.id, wrongCardScope.id]
        .includes(item.promotionId ?? -1)
    );

    expect(promotionResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        promotionId: activeA.id,
        estimatedSavings: 30,
        promotionNote: 'Offer A note',
        sourceUrl: 'https://official.example/familymart/active-a',
        issuerName: issuerA.name,
        cardId: cardA.id
      }),
      expect.objectContaining({
        promotionId: activeB.id,
        estimatedSavings: 40,
        promotionNote: 'Offer B note',
        sourceUrl: 'https://official.example/familymart/active-b',
        issuerName: issuerA.name,
        cardId: cardA.id
      })
    ]));
    expect(promotionResults.map((item) => item.promotionId)).not.toContain(inactive.id);
    expect(promotionResults.map((item) => item.promotionId)).not.toContain(wrongDate.id);
    expect(promotionResults.map((item) => item.promotionId)).not.toContain(wrongAmount.id);
    expect(promotionResults.map((item) => item.promotionId)).not.toContain(wrongPaymentMethod.id);
    expect(promotionResults.map((item) => item.promotionId)).not.toContain(wrongCardScope.id);
    expect(promotionResults.filter((item) => item.promotionId === activeA.id)).toHaveLength(1);
    expect(promotionResults.filter((item) => item.promotionId === activeB.id)).toHaveLength(1);
    expect(promotionResults.some((item) => item.estimatedSavings === 70)).toBe(false);
  });
});
