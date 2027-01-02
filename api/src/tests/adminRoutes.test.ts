import request from 'supertest';
import app from '../app';
import prisma from '../lib/prisma';
import * as merchantRepository from '../repositories/merchantRepository';
import * as paymentMethodRepository from '../repositories/paymentMethodRepository';
import * as rewardRuleRepository from '../repositories/rewardRuleRepository';
import {
  completeImportRun,
  createImportRun,
  listPromotionDrafts,
  rejectPromotionDraft,
  updatePromotionDraft,
  upsertBankRewardDraft,
  upsertPendingDraft
} from '../repositories/promotionImportRepository';
import type { ImportSource } from '../repositories/types';
import { RepositoryConflictError } from '../repositories/errors';
import { getRecommendations } from '../services/recommendationService';
import * as bankRewardImporterRegistry from '../importers/bankRewards';
import * as bankRewardImportService from '../services/bankRewardImportService';

jest.setTimeout(15000);

describe('admin routes', () => {
  beforeEach(async () => {
    await prisma.promotion.deleteMany();
    await prisma.promotionDraft.deleteMany();
    await prisma.rewardRule.deleteMany();
    await prisma.merchantBranch.deleteMany();
    await prisma.outlet.deleteMany();
    await prisma.merchantIssuerRestriction.deleteMany();
    await prisma.merchantPaymentAcceptance.deleteMany();
    await prisma.merchantCardExclusion.deleteMany();
    await prisma.importRun.deleteMany();
    await prisma.merchant.deleteMany();
    await prisma.card.deleteMany();
    await prisma.issuer.deleteMany();
    await prisma.paymentMethod.deleteMany();
    await prisma.paymentMethodType.deleteMany();
    await prisma.paymentMethodType.createMany({
      data: ['credit_card', 'debit_card', 'mobile_payment', 'transit_card', 'contactless'].map((name) => ({ name }))
    });

    await prisma.paymentMethod.createMany({
      data: [
        { name: 'VISA', normalizedName: 'visa', type: 'credit_card' },
        { name: 'AMEX Gold', normalizedName: 'amexgold', type: 'credit_card' },
        { name: 'LINE Pay', normalizedName: 'linepay', type: 'mobile_payment' },
        { name: 'JKO Pay', normalizedName: 'jkopay', type: 'mobile_payment' },
        { name: 'Cash', normalizedName: 'cash', type: 'debit_card' }
      ]
    });

    await prisma.merchant.createMany({
      data: [
        { name: 'FamilyMart', normalizedName: 'familymart', chainName: 'FamilyMart' },
        { name: '7-ELEVEN', normalizedName: '7-eleven', chainName: '7-ELEVEN' },
        { name: 'Starbucks', normalizedName: 'starbucks', chainName: 'Starbucks' },
        { name: 'PX Mart', normalizedName: 'px mart', chainName: 'PX Mart' }
      ]
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('lists merchants from the catalog', async () => {
    const response = await request(app).get('/api/admin/merchants').set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(Array.isArray(response.body.data)).toBe(true);
    expect(response.body.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'FamilyMart' })])
    );
  });

  test('creates a new merchant', async () => {
    const response = await request(app)
      .post('/api/admin/merchants')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({ merchantName: 'MomoMart' });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data).toMatchObject({ name: 'MomoMart' });
    expect(typeof response.body.data.id).toBe('number');
  });

  test('returns a conflict for a duplicate merchant POST', async () => {
    const response = await request(app)
      .post('/api/admin/merchants')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({ merchantName: ' familymart ' });

    expect(response.status).toBe(409);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toContain('already exists');
    await expect(prisma.merchant.count()).resolves.toBe(4);
  });

  test('surfaces unexpected merchant write errors as server errors', async () => {
    jest.spyOn(merchantRepository, 'createMerchant').mockRejectedValueOnce(new Error('database unavailable'));

    const response = await request(app)
      .post('/api/admin/merchants')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({ merchantName: 'MomoMart' });

    expect(response.status).toBe(500);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe('database unavailable');
  });

  test('fails instead of returning an unknown merchant for an orphaned reward rule', async () => {
    jest.spyOn(rewardRuleRepository, 'listRewardRules').mockResolvedValue([
      {
        id: 1,
        merchantId: 999999,
        paymentMethodId: 1,
        paymentMethodName: 'VISA',
        benefitType: 'cashback',
        cashbackRate: 0.05,
        amountThreshold: 0,
        validityStart: new Date('2026-09-01'),
        validityEnd: new Date('2026-09-30'),
        promotionNote: null
      }
    ]);

    const response = await request(app).get('/api/admin/reward-rules').set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(500);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toContain('merchant 999999 not found');
  });

  test('creates a reward rule for a merchant', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    await prisma.merchantPaymentAcceptance.create({
      data: { merchantId: merchant.id, paymentMethodId: method.id }
    });

    const response = await request(app)
      .post('/api/admin/reward-rules')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantName: 'FamilyMart',
        paymentMethodId: method.id,
        cashbackRate: 0.05,
        amountThreshold: 200,
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30',
        promotionNote: '5% back for September'
      });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.merchantName).toBe('FamilyMart');
    expect(response.body.data.paymentMethodId).toBe(method.id);
    expect(response.body.data.cashbackRate).toBe(0.05);
    await expect(
      prisma.merchantPaymentAcceptance.findUnique({
        where: {
          merchantId_paymentMethodId: {
            merchantId: merchant.id,
            paymentMethodId: method.id
          }
        }
      })
    ).resolves.not.toBeNull();
  });

  test('creates a fixed cash discount reward with a source link', async () => {
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    await prisma.merchantPaymentAcceptance.create({
      data: { merchantId: merchant.id, paymentMethodId: method.id }
    });

    const response = await request(app)
      .post('/api/admin/reward-rules')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantName: 'FamilyMart',
        paymentMethodId: method.id,
        benefitType: 'fixed_discount',
        fixedDiscountAmount: 30,
        amountThreshold: 300,
        validityStart: '2026-10-01',
        validityEnd: '2026-12-31',
        promotionNote: '指定商品不適用，名額有限',
        sourceUrl: 'https://www.i-pass.com.tw/Preferential/Detail/example'
      });

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      benefitType: 'fixed_discount',
      fixedDiscountAmount: 30,
      amountThreshold: 300,
      promotionNote: '指定商品不適用，名額有限',
      sourceUrl: 'https://www.i-pass.com.tw/Preferential/Detail/example'
    });
  });

  test('creates and lists outlets scoped to a merchant', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const merchant = await prisma.merchant.create({
      data: { name: '三友藥妝', normalizedName: '三友藥妝', chainName: '三友藥妝' }
    });

    const created = await request(app)
      .post(`/api/admin/merchants/${merchant.id}/outlets`)
      .set(key)
      .send({ name: '林口三井一店' });

    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      merchantId: merchant.id,
      name: '林口三井一店'
    });

    const listed = await request(app)
      .get(`/api/admin/merchants/${merchant.id}/outlets`)
      .set(key);
    expect(listed.status).toBe(200);
    expect(listed.body.data).toEqual([
      expect.objectContaining({ id: created.body.data.id, name: '林口三井一店' })
    ]);

    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    await request(app).put(`/api/admin/merchants/${merchant.id}/payment-methods/${method.id}`).set(key);
    const rule = await request(app)
      .post('/api/admin/reward-rules')
      .set(key)
      .send({
        merchantName: merchant.name,
        paymentMethodId: method.id,
        benefitType: 'fixed_discount',
        fixedDiscountAmount: 30,
        amountThreshold: 300,
        validityStart: '2026-10-01',
        validityEnd: '2026-12-31',
        promotionNote: '排除藥品，總名額有限',
        sourceUrl: 'https://www.i-pass.com.tw/Preferential/Detail/GM2DCOA2CEE3T645TiON',
        outletId: created.body.data.id
      });
    expect(rule.status).toBe(201);

    const withoutOutlet = await request(app)
      .get('/api/recommendations')
      .query({ merchant_name: merchant.name, amount: 500, date: '2026-10-16' });
    expect(withoutOutlet.body.data).toEqual([]);

    const exactOutlet = await request(app)
      .get('/api/recommendations')
      .query({ merchant_name: merchant.name, amount: 500, date: '2026-10-16', outlet_name: '林口三井一店' });
    expect(exactOutlet.body.data).toEqual([
      expect.objectContaining({
        paymentMethod: 'VISA',
        benefitType: 'fixed_discount',
        fixedDiscountAmount: 30,
        amountThreshold: 300,
        estimatedSavings: 30,
        outletName: '林口三井一店',
        promotionNote: '排除藥品，總名額有限',
        sourceUrl: 'https://www.i-pass.com.tw/Preferential/Detail/GM2DCOA2CEE3T645TiON'
      })
    ]);

    const publicOutlets = await request(app).get(`/api/merchants/${merchant.id}/outlets`);
    expect(publicOutlets.status).toBe(200);
    expect(publicOutlets.body.data).toEqual([
      expect.objectContaining({ id: created.body.data.id, name: '林口三井一店' })
    ]);
  });

  test('keeps physical Outlets distinct and lists branches from multiple merchants', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const firstMerchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const secondMerchant = await prisma.merchant.findUniqueOrThrow({ where: { name: '7-ELEVEN' } });

    const firstOutlet = await request(app)
      .post('/api/admin/outlets')
      .set(key)
      .send({ name: 'LaLaport Nangang', location: 'Nangang, Taipei' });
    const secondOutlet = await request(app)
      .post('/api/admin/outlets')
      .set(key)
      .send({ name: 'LaLaport Taichung', location: 'Taichung' });

    expect(firstOutlet.status).toBe(201);
    expect(secondOutlet.status).toBe(201);
    expect(firstOutlet.body.data.id).not.toBe(secondOutlet.body.data.id);

    const adminOutlets = await request(app).get('/api/admin/outlets').set(key);
    expect(adminOutlets.status).toBe(200);
    expect(adminOutlets.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: firstOutlet.body.data.id }),
      expect.objectContaining({ id: secondOutlet.body.data.id })
    ]));

    const firstBranch = await request(app)
      .post(`/api/admin/merchants/${firstMerchant.id}/branches`)
      .set(key)
      .send({ name: 'Nangang branch', location: '1F', outletId: firstOutlet.body.data.id });
    const secondBranch = await request(app)
      .post(`/api/admin/merchants/${secondMerchant.id}/branches`)
      .set(key)
      .send({ name: 'Nangang store', location: '2F', outletId: firstOutlet.body.data.id });

    expect(firstBranch.status).toBe(201);
    expect(secondBranch.status).toBe(201);

    const adminBranches = await request(app)
      .get(`/api/admin/merchants/${firstMerchant.id}/branches`)
      .set(key);
    expect(adminBranches.status).toBe(200);
    expect(adminBranches.body.data).toEqual([
      expect.objectContaining({ id: firstBranch.body.data.id, outletId: firstOutlet.body.data.id })
    ]);

    const venueBranches = await request(app).get(`/api/outlets/${firstOutlet.body.data.id}/branches`);
    expect(venueBranches.status).toBe(200);
    expect(venueBranches.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ merchantId: firstMerchant.id, outletId: firstOutlet.body.data.id }),
      expect.objectContaining({ merchantId: secondMerchant.id, outletId: firstOutlet.body.data.id })
    ]));

    const publicOutlets = await request(app).get('/api/outlets');
    expect(publicOutlets.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: firstOutlet.body.data.id, location: 'Nangang, Taipei' }),
      expect.objectContaining({ id: secondOutlet.body.data.id, location: 'Taichung' })
    ]));

    const merchantBranches = await request(app).get(`/api/merchants/${firstMerchant.id}/branches`);
    expect(merchantBranches.status).toBe(200);
    expect(merchantBranches.body.data).toEqual([
      expect.objectContaining({ id: firstBranch.body.data.id, outletId: firstOutlet.body.data.id })
    ]);
  });

  test('persists structured draft origin, eligibility, and exclusion selections', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const draft = await createPendingDraft();
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const excludedMerchant = await prisma.merchant.findUniqueOrThrow({ where: { name: '7-ELEVEN' } });
    const branch = await prisma.merchantBranch.create({
      data: { merchantId: merchant.id, name: 'Selected branch', normalizedName: 'selectedbranch' }
    });
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });

    const response = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set(key)
      .send({
        originType: 'merchant',
        originMerchantIds: [merchant.id],
        eligibilityType: 'selected_branches',
        eligibleBranchIds: [branch.id],
        excludedMerchantIds: [excludedMerchant.id],
        excludedBranchIds: [],
        paymentMethodIds: [method.id]
      });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'selected_branches',
      eligibleBranchIds: [branch.id],
      excludedMerchantIds: [excludedMerchant.id],
      excludedBranchIds: [],
      paymentMethodIds: [method.id]
    });
  });

  test('persists issuer and card scopes on drafts and rejects invalid scope IDs', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const draft = await createPendingDraft();
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuer = await prisma.issuer.create({ data: { name: 'Route Bank', normalizedName: 'routebank' } });
    const card = await prisma.card.create({
      data: { name: 'Route Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: method.id }] } }
    });
    const url = `/api/admin/promotion-drafts/${draft.id}`;

    const saved = await request(app).patch(url).set(key).send({ issuerIds: [issuer.id], cardIds: [card.id] });
    const duplicate = await request(app).patch(url).set(key).send({ cardIds: [card.id, card.id] });
    const unknown = await request(app).patch(url).set(key).send({ issuerIds: [issuer.id + 999] });

    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ issuerIds: [issuer.id], cardIds: [card.id] });
    expect(duplicate.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  test('reopens rejected drafts without losing their reason or source identity', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const draft = await createPendingDraft();
    const rejected = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/reject`)
      .set(key)
      .send({ reason: 'Rejected by mistake' });
    expect(rejected.status).toBe(200);

    const reopened = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/reopen`)
      .set(key);

    expect(reopened.status).toBe(200);
    expect(reopened.body.data).toMatchObject({
      id: draft.id,
      status: 'pending_review',
      rejectionReason: 'Rejected by mistake',
      sourceFingerprint: draft.sourceFingerprint,
      reviewedAt: null
    });
  });

  test('surfaces unexpected reward-rule write errors as server errors', async () => {
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    jest.spyOn(rewardRuleRepository, 'createRewardRule').mockRejectedValueOnce(new Error('database unavailable'));

    const response = await request(app)
      .post('/api/admin/reward-rules')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantName: 'FamilyMart',
        paymentMethodId: method.id,
        cashbackRate: 0.05,
        amountThreshold: 200,
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30'
      });

    expect(response.status).toBe(500);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe('database unavailable');
  });

  test('rejects a reward rule for an unaccepted payment method', async () => {
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'AMEX Gold' } });

    const response = await request(app)
      .post('/api/admin/reward-rules')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantName: 'FamilyMart',
        paymentMethodId: method.id,
        cashbackRate: 0.05,
        amountThreshold: 0,
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30'
      });

    expect(response).toMatchObject({
      status: 400,
      body: {
        success: false,
        message: 'payment method is not accepted by this merchant'
      }
    });
  });

  test('lists public merchants without an admin API key', async () => {
    const response = await request(app).get('/api/merchants');
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'FamilyMart' })])
    );
  });

  test('manages a payment method and merchant acceptance', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const method = await request(app).post('/api/admin/payment-methods').set(key)
      .send({ name: 'Taiwan Pay', type: 'mobile_payment' });
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });

    const acceptance = await request(app).put(`/api/admin/merchants/${merchant.id}/payment-methods/${method.body.data.id}`).set(key);
    expect(acceptance.status).toBe(201);
    await expect(request(app).delete(`/api/admin/merchants/${merchant.id}`).set(key))
      .resolves.toMatchObject({ status: 409 });
  });

  test('rejects duplicate payment method names and incomplete requests', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };

    const duplicate = await request(app)
      .post('/api/admin/payment-methods')
      .set(key)
      .send({ name: 'visa', type: 'credit_card' });
    const incomplete = await request(app)
      .post('/api/admin/payment-methods')
      .set(key)
      .send({ name: 'New Pay' });

    expect(duplicate).toMatchObject({
      status: 409,
      body: { success: false, message: 'payment method already exists' }
    });
    expect(incomplete).toMatchObject({
      status: 400,
      body: { success: false, message: 'name and type are required' }
    });
  });

  test('rejects removal of an accepted payment method with reward rules', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    await prisma.merchantPaymentAcceptance.create({ data: { merchantId: merchant.id, paymentMethodId: method.id } });
    await prisma.rewardRule.create({
      data: {
        merchantId: merchant.id, paymentMethodId: method.id, cashbackRate: 0.01, amountThreshold: 0,
        validityStart: new Date('2026-09-01'), validityEnd: new Date('2026-09-30')
      }
    });

    const response = await request(app)
      .delete(`/api/admin/merchants/${merchant.id}/payment-methods/${method.id}`).set(key);
    expect(response).toMatchObject({
      status: 409,
      body: { success: false, message: 'acceptance has reward rules' }
    });
  });

  test('rejects removal of an accepted payment method with issuer restrictions', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const issuer = await prisma.issuer.create({
      data: { name: 'Restrict Bank', normalizedName: 'restrictbank' }
    });
    await prisma.merchantPaymentAcceptance.create({ data: { merchantId: merchant.id, paymentMethodId: method.id } });
    await prisma.merchantIssuerRestriction.create({
      data: { merchantId: merchant.id, networkId: method.id, issuerId: issuer.id }
    });

    const response = await request(app)
      .delete(`/api/admin/merchants/${merchant.id}/payment-methods/${method.id}`).set(key);
    expect(response).toMatchObject({
      status: 409,
      body: { success: false, message: 'acceptance has issuer restrictions' }
    });
    await expect(
      prisma.merchantIssuerRestriction.count({
        where: { merchantId: merchant.id, networkId: method.id, issuerId: issuer.id }
      })
    ).resolves.toBe(1);
  });

  test('returns not found when removing a missing acceptance', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });

    const response = await request(app)
      .delete(`/api/admin/merchants/${merchant.id}/payment-methods/${method.id}`)
      .set(key);

    expect(response).toMatchObject({
      status: 404,
      body: { success: false, message: 'acceptance not found' }
    });
  });

  test('manages payment methods via CRUD endpoints', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };

    // List
    const listRes = await request(app).get('/api/admin/payment-methods').set(key);
    expect(listRes.status).toBe(200);
    expect(listRes.body.success).toBe(true);
    expect(listRes.body.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'VISA' })])
    );

    // Create
    const createRes = await request(app).post('/api/admin/payment-methods').set(key)
      .send({ name: 'EasyCard', type: 'transit_card' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data).toMatchObject({ name: 'EasyCard', type: 'transit_card' });
    const createdId = createRes.body.data.id;

    // Update
    const patchRes = await request(app).patch(`/api/admin/payment-methods/${createdId}`).set(key)
      .send({ name: 'EasyCard 2.0', type: 'contactless' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data).toMatchObject({ id: createdId, name: 'EasyCard 2.0', type: 'contactless' });

    // Delete
    const deleteRes = await request(app).delete(`/api/admin/payment-methods/${createdId}`).set(key);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body).toEqual({ success: true, data: { deleted: true } });

    // 404 for deleted
    const deleteNotFound = await request(app).delete(`/api/admin/payment-methods/${createdId}`).set(key);
    expect(deleteNotFound.status).toBe(404);
  });

  test.each(['card', 'issuer restriction'])(
    'rejects changing a credit network referenced by a %s to a non-credit type',
    async (reference) => {
      const key = { 'X-Admin-API-Key': 'test-admin-key' };
      const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
      const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
      const issuer = await prisma.issuer.create({ data: { name: 'Bank', normalizedName: 'bank' } });
      await prisma.merchantPaymentAcceptance.create({ data: { merchantId: merchant.id, paymentMethodId: visa.id } });
      await prisma.rewardRule.create({
        data: {
          merchantId: merchant.id, paymentMethodId: visa.id, cashbackRate: 0.02, amountThreshold: 0,
          validityStart: new Date('2026-01-01'), validityEnd: new Date('2026-12-31')
        }
      });
      if (reference === 'card') {
        const card = await prisma.card.create({
          data: { name: 'Card', kind: 'credit', issuerId: issuer.id, networks: { create: [{ networkId: visa.id }] } }
        });
        await prisma.merchantCardExclusion.create({ data: { merchantId: merchant.id, cardId: card.id } });
      } else {
        await prisma.merchantIssuerRestriction.create({
          data: { merchantId: merchant.id, networkId: visa.id, issuerId: issuer.id }
        });
      }

      const input = { merchant_name: merchant.name, amount: 500, date: new Date('2026-08-29') };
      expect(await getRecommendations(input)).toEqual([]);
      const response = await request(app).patch(`/api/admin/payment-methods/${visa.id}`).set(key)
        .send({ type: 'mobile_payment' });

      expect(response.status).toBe(409);
      expect((await prisma.paymentMethod.findUniqueOrThrow({ where: { id: visa.id } })).type).toBe('credit_card');
      expect(await getRecommendations(input)).toEqual([]);
    }
  );

  test('allows changing an unreferenced credit network to a non-credit type', async () => {
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const response = await request(app).patch(`/api/admin/payment-methods/${visa.id}`)
      .set('X-Admin-API-Key', 'test-admin-key').send({ type: 'mobile_payment' });

    expect(response.status).toBe(200);
    expect(response.body.data.type).toBe('mobile_payment');
  });

  test('maps payment method update conflicts and delete failures', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const method = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    jest.spyOn(paymentMethodRepository, 'updatePaymentMethod')
      .mockRejectedValueOnce(new RepositoryConflictError('payment method already exists'));
    jest.spyOn(paymentMethodRepository, 'deletePaymentMethod')
      .mockRejectedValueOnce(new Error('database unavailable'));

    const conflict = await request(app)
      .patch(`/api/admin/payment-methods/${method.id}`)
      .set(key)
      .send({ name: 'Renamed VISA' });
    const failure = await request(app)
      .delete(`/api/admin/payment-methods/${method.id}`)
      .set(key);

    expect(conflict).toMatchObject({
      status: 409,
      body: { success: false, message: 'payment method already exists' }
    });
    expect(failure).toMatchObject({
      status: 500,
      body: { success: false, message: 'database unavailable' }
    });
  });

  test('manages merchant updates, acceptances, and deletion', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const createRes = await request(app).post('/api/admin/merchants').set(key)
      .send({ merchantName: 'Temp Mart' });
    expect(createRes.status).toBe(201);
    const merchantId = createRes.body.data.id;

    // Update merchant
    const updateRes = await request(app).patch(`/api/admin/merchants/${merchantId}`).set(key)
      .send({ merchantName: 'Temp Mart Updated' });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.name).toBe('Temp Mart Updated');

    // Add acceptance
    const visa = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const putAcc = await request(app).put(`/api/admin/merchants/${merchantId}/payment-methods/${visa.id}`).set(key);
    expect(putAcc.status).toBe(201);

    // List acceptances
    const listAcc = await request(app).get(`/api/admin/merchants/${merchantId}/payment-methods`).set(key);
    expect(listAcc.status).toBe(200);
    expect(listAcc.body.data).toEqual([expect.objectContaining({ id: visa.id, name: 'VISA' })]);

    // Delete acceptance
    const delAcc = await request(app).delete(`/api/admin/merchants/${merchantId}/payment-methods/${visa.id}`).set(key);
    expect(delAcc.status).toBe(200);
    expect(delAcc.body).toEqual({ success: true, data: { deleted: true } });

    // Delete merchant
    const delMerchant = await request(app).delete(`/api/admin/merchants/${merchantId}`).set(key);
    expect(delMerchant.status).toBe(200);
    expect(delMerchant.body).toEqual({ success: true, data: { deleted: true } });
  });

  test('recommends a newly managed catalog payment method', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const merchant = await request(app)
      .post('/api/admin/merchants')
      .set(key)
      .send({ merchantName: 'Catalog Mart' });
    const method = await request(app)
      .post('/api/admin/payment-methods')
      .set(key)
      .send({ name: 'Catalog Pay', type: 'mobile_payment' });

    await request(app)
      .put(`/api/admin/merchants/${merchant.body.data.id}/payment-methods/${method.body.data.id}`)
      .set(key);
    await request(app)
      .post('/api/admin/reward-rules')
      .set(key)
      .send({
        merchantName: 'Catalog Mart',
        paymentMethodId: String(method.body.data.id),
        cashbackRate: 0.06,
        amountThreshold: 0,
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30'
      });

    const recommendation = await request(app)
      .get('/api/recommendations')
      .query({ merchant_name: 'Catalog Mart', amount: 500, date: '2026-09-15' });

    expect(recommendation.status).toBe(200);
    expect(recommendation.body.data[0]).toMatchObject({
      paymentMethod: 'Catalog Pay',
      cashbackRate: 0.06
    });
  });

  test('validates IDs and returns 404 for invalid or missing IDs', async () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    await expect(request(app).get('/api/admin/merchants/invalid/payment-methods').set(key))
      .resolves.toMatchObject({ status: 404 });
    await expect(request(app).patch('/api/admin/merchants/-1').set(key).send({ merchantName: 'Bad' }))
      .resolves.toMatchObject({ status: 404 });
    await expect(request(app).patch('/api/admin/merchants/999999').set(key).send({ merchantName: 'Bad' }))
      .resolves.toMatchObject({ status: 404 });
    await expect(request(app).delete('/api/admin/merchants/0').set(key))
      .resolves.toMatchObject({ status: 404 });
    await expect(request(app).patch('/api/admin/payment-methods/invalid').set(key).send({ name: 'Bad' }))
      .resolves.toMatchObject({ status: 404 });
    await expect(request(app).delete('/api/admin/payment-methods/999999').set(key))
      .resolves.toMatchObject({ status: 404 });
  });

  async function createPendingDraft(source: ImportSource = 'line-pay') {
    const run = await createImportRun(source);
    return upsertPendingDraft({
      importRunId: run.id,
      source,
      sourceFingerprint: `${source}:test-promotion`,
      sourceUrl: 'https://official.example/promotion',
      sourceTitle: 'Test promotion',
      sourceContent: 'Spend NT$500 and receive 5% cashback.',
      fetchedAt: new Date('2026-09-14T00:00:00.000Z')
    });
  }

  async function createPendingBankDraft(overrides: Partial<Parameters<typeof upsertBankRewardDraft>[0]> = {}) {
    const source = overrides.source ?? 'bank-taishin';
    const run = await createImportRun(source);
    return upsertBankRewardDraft({
      importRunId: run.id,
      source,
      sourceFingerprint: overrides.sourceFingerprint ?? `${source}:merchant:example:v1`,
      sourceIdentity: overrides.sourceIdentity ?? `${source}:merchant:example`,
      sourceVersion: overrides.sourceVersion ?? 'v1',
      sourceUrl: overrides.sourceUrl ?? 'https://official.example/bank/reward',
      sourceTitle: overrides.sourceTitle ?? 'Bank reward',
      sourceContent: overrides.sourceContent ?? 'up to 8% cashback',
      fetchedAt: overrides.fetchedAt ?? new Date('2026-10-10T00:00:00.000Z'),
      parsedBenefitType: overrides.parsedBenefitType ?? null,
      parsedCashbackRate: overrides.parsedCashbackRate ?? null,
      parsedFixedDiscountAmount: overrides.parsedFixedDiscountAmount ?? null,
      parsedAmountThreshold: overrides.parsedAmountThreshold ?? null,
      parsedValidityStart: overrides.parsedValidityStart ?? null,
      parsedValidityEnd: overrides.parsedValidityEnd ?? null,
      suggestions: overrides.suggestions ?? {
        merchantNames: ['Example Mart'],
        issuerNames: ['Taishin Bank'],
        cardNames: ['Infinite Card'],
        networkNames: ['VISA']
      }
    });
  }

  test('requires admin API key to review promotion drafts', async () => {
    const response = await request(app).get('/api/admin/promotion-drafts');

    expect(response.status).toBe(401);
  });

  test('lists promotion drafts filtered by status', async () => {
    const pending = await createPendingDraft();
    await rejectPromotionDraft(pending.id, 'Not applicable');

    const response = await request(app)
      .get('/api/admin/promotion-drafts?status=rejected')
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({
        id: pending.id,
        source: 'line-pay',
        sourceUrl: 'https://official.example/promotion',
        sourceContent: expect.any(String),
        status: 'rejected'
      })
    ]);
  });

  test('lists pending drafts with source and parsed fields needed by the review UI', async () => {
    const draft = await createPendingDraft();
    await prisma.promotionDraft.update({
      where: { id: draft.id },
      data: {
        parsedCashbackRate: 0.04,
        parsedAmountThreshold: 300,
        parsedValidityStart: new Date('2026-09-01T00:00:00.000Z'),
        parsedValidityEnd: new Date('2026-09-30T23:59:59.999Z')
      }
    });
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const response = await request(app).get('/api/admin/promotion-drafts').set(key);
    const invalidStatus = await request(app)
      .get('/api/admin/promotion-drafts?status=running')
      .set(key);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({
        id: draft.id,
        source: 'line-pay',
        sourceUrl: expect.stringMatching(/^https:/),
        sourceContent: expect.any(String),
        parsedCashbackRate: 0.04,
        parsedAmountThreshold: 300,
        cashbackRateReviewed: false,
        amountThresholdReviewed: false,
        validityStartReviewed: false,
        validityEndReviewed: false,
        status: 'pending_review'
      })
    ]);
    expect(invalidStatus.status).toBe(400);
  });

  test('lists import runs for admin review', async () => {
    const draft = await createPendingDraft();

    const response = await request(app)
      .get('/api/admin/import-runs')
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({
        id: draft.importRunId,
        source: 'line-pay',
        status: 'running'
      })
    ]);
  });

  test('bank reward import route requires the admin API key', async () => {
    const response = await request(app)
      .post('/api/admin/bank-reward-imports')
      .send({ bank: 'taishin' });

    expect(response.status).toBe(401);
  });

  test('bank reward import route rejects unsupported banks', async () => {
    const response = await request(app)
      .post('/api/admin/bank-reward-imports')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({ bank: 'esun' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      success: false,
      message: expect.stringContaining('unsupported bank reward source: esun')
    });
  });

  test('bank reward import route runs the selected adapter and returns the persisted run', async () => {
    const adapter = { bank: 'taishin', source: 'bank-taishin', import: jest.fn() };
    const runStartedAt = new Date('2026-12-01T10:00:00.000Z');
    const runCompletedAt = new Date('2026-12-01T10:02:00.000Z');
    const run = {
      id: 501,
      source: 'bank-taishin',
      status: 'completed',
      startedAt: runStartedAt,
      completedAt: runCompletedAt,
      errorMessage: null,
      draftCount: 2
    } as const;
    const adapterSpy = jest
      .spyOn(bankRewardImporterRegistry, 'getBankRewardSourceAdapter')
      .mockReturnValue(adapter as never);
    const runSpy = jest
      .spyOn(bankRewardImportService, 'runBankRewardImport')
      .mockResolvedValue(run);

    const response = await request(app)
      .post('/api/admin/bank-reward-imports')
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({ bank: 'taishin' });

    expect(adapterSpy).toHaveBeenCalledWith('taishin');
    expect(runSpy).toHaveBeenCalledWith(adapter);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: {
        id: 501,
        source: 'bank-taishin',
        status: 'completed',
        startedAt: runStartedAt.toISOString(),
        completedAt: runCompletedAt.toISOString(),
        errorMessage: null,
        draftCount: 2
      }
    });
  });

  test('bank reward import draft payload includes suggestions, source version fields, and successor link', async () => {
    const predecessor = await createPendingBankDraft({
      sourceIdentity: 'bank-taishin:merchant:lineage',
      sourceVersion: 'v1',
      sourceFingerprint: 'bank-taishin:merchant:lineage:v1'
    });
    const successor = await createPendingBankDraft({
      sourceIdentity: 'bank-taishin:merchant:lineage',
      sourceVersion: 'v2',
      sourceFingerprint: 'bank-taishin:merchant:lineage:v2'
    });

    const response = await request(app)
      .get('/api/admin/promotion-drafts?status=superseded')
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({
        id: predecessor.id,
        sourceIdentity: 'bank-taishin:merchant:lineage',
        sourceVersion: 'v1',
        suggestions: {
          merchantNames: ['Example Mart'],
          issuerNames: ['Taishin Bank'],
          cardNames: ['Infinite Card'],
          networkNames: ['VISA']
        },
        supersedesDraftId: null,
        supersededByDraftId: successor.id
      })
    ]);
  });

  test('bank reward import run diagnostics preserve partial status and warning detail URLs', async () => {
    const run = await createImportRun('bank-fubon');
    await completeImportRun(
      run.id,
      1,
      'partial',
      'failed to fetch detail page: https://official.example/reward/2 (404 Not Found)'
    );

    const response = await request(app)
      .get('/api/admin/import-runs')
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      expect.objectContaining({
        id: run.id,
        source: 'bank-fubon',
        status: 'partial',
        draftCount: 1,
        errorMessage: 'failed to fetch detail page: https://official.example/reward/2 (404 Not Found)'
      })
    ]);
  });

  test('updates verified promotion fields while a draft is pending', async () => {
    const draft = await createPendingDraft();
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const paymentMethod = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const response = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantId: merchant.id,
        paymentMethodId: paymentMethod.id,
        cashbackRate: 0.05,
        amountThreshold: 500,
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30',
        promotionNote: 'Verified official offer'
      });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: draft.id,
      status: 'pending_review',
      merchantId: merchant.id,
      paymentMethodId: paymentMethod.id,
      cashbackRate: 0.05,
      amountThreshold: 500,
      validityStart: '2026-09-01',
      validityEnd: '2026-09-30'
    });
  });

  test('saves partial review fields without publishing an incomplete draft', async () => {
    const draft = await createPendingDraft();
    const response = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({ cashbackRate: 0.04 });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: draft.id,
      status: 'pending_review',
      cashbackRate: 0.04,
      merchantId: null,
      paymentMethodId: null
    });
  });

  test('clears nullable reviewed fields when explicit nulls are sent', async () => {
    const draft = await createPendingDraft();
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const paymentMethod = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });

    await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantId: merchant.id,
        paymentMethodId: paymentMethod.id,
        cashbackRate: 0.05,
        amountThreshold: 500,
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30',
        promotionNote: 'Verified official offer'
      });

    const response = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantId: null,
        paymentMethodId: null,
        cashbackRate: null,
        amountThreshold: null,
        validityStart: null,
        validityEnd: null,
        promotionNote: null
      });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: draft.id,
      merchantId: null,
      paymentMethodId: null,
      cashbackRate: null,
      amountThreshold: null,
      validityStart: null,
      validityEnd: null,
      promotionNote: null
    });
  });

  test('rejects invalid review fields and empty updates', async () => {
    const draft = await createPendingDraft();
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const empty = await request(app).patch(`/api/admin/promotion-drafts/${draft.id}`).set(key).send({});
    const invalid = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set(key)
      .send({ cashbackRate: -0.1, amountThreshold: 1.5, validityStart: 'bad', validityEnd: '2026-01-01' });
    const nullCashbackRate = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set(key)
      .send({ cashbackRate: null });

    expect(empty.status).toBe(400);
    expect(invalid.status).toBe(400);
    expect(nullCashbackRate.status).toBe(200);
    expect(nullCashbackRate.body.data).toMatchObject({
      id: draft.id,
      cashbackRate: null
    });
  });

  test('does not publish stale reviewed values after they are cleared', async () => {
    const draft = await createPendingDraft();
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const paymentMethod = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });

    await prisma.promotionDraft.update({
      where: { id: draft.id },
      data: {
        parsedCashbackRate: 0.04,
        parsedAmountThreshold: 300,
        parsedValidityStart: new Date('2026-09-01T00:00:00.000Z'),
        parsedValidityEnd: new Date('2026-09-30T23:59:59.999Z')
      }
    });

    await prisma.merchantPaymentAcceptance.create({
      data: { merchantId: merchant.id, paymentMethodId: paymentMethod.id }
    });

    await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantId: merchant.id,
        paymentMethodId: paymentMethod.id,
        cashbackRate: 0.05,
        amountThreshold: 500,
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30'
      });

    const cleared = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantId: null,
        paymentMethodId: null,
        cashbackRate: null,
        amountThreshold: null,
        validityStart: null,
        validityEnd: null
      });
    const publish = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/publish`)
      .set('X-Admin-API-Key', 'test-admin-key');
    const refreshed = await request(app)
      .get('/api/admin/promotion-drafts')
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(cleared.status).toBe(200);
    expect(publish.status).toBe(400);
    expect(publish.body.message).toContain('missing reviewed');
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data).toEqual([
      expect.objectContaining({
        id: draft.id,
        parsedCashbackRate: 0.04,
        parsedAmountThreshold: 300,
        cashbackRate: null,
        amountThreshold: null,
        validityStart: null,
        validityEnd: null,
        cashbackRateReviewed: true,
        amountThresholdReviewed: true,
        validityStartReviewed: true,
        validityEndReviewed: true
      })
    ]);
    await expect(prisma.rewardRule.count()).resolves.toBe(0);
    await expect(listPromotionDrafts('pending_review')).resolves.toEqual([
      expect.objectContaining({
        id: draft.id,
        merchantId: null,
        paymentMethodId: null,
        cashbackRate: null,
        amountThreshold: null,
        validityStart: null,
        validityEnd: null,
        cashbackRateReviewed: true,
        amountThresholdReviewed: true,
        validityStartReviewed: true,
        validityEndReviewed: true,
        rewardRuleId: null,
        status: 'pending_review'
      })
    ]);
  });

  test('publishes a reviewed promotion draft through the protected API', async () => {
    const draft = await createPendingDraft();
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const paymentMethod = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    await prisma.merchantPaymentAcceptance.create({
      data: { merchantId: merchant.id, paymentMethodId: paymentMethod.id }
    });
    await updatePromotionDraft(draft.id, {
      merchantId: merchant.id,
      paymentMethodId: paymentMethod.id,
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [paymentMethod.id],
      cashbackRate: 0.05,
      amountThreshold: 500,
      validityStart: new Date('2026-09-01T00:00:00.000Z'),
      validityEnd: new Date('2026-09-30T23:59:59.999Z'),
      promotionNote: 'Verified offer'
    });

    const response = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/publish`)
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      status: 'published',
      rewardRuleId: null,
      paymentMethodId: paymentMethod.id,
      validityStart: '2026-09-01',
      validityEnd: '2026-09-30',
      promotion: expect.objectContaining({
        originType: 'merchant',
        originMerchantIds: [merchant.id],
        eligibilityType: 'merchant_wide',
        validityStart: '2026-09-01',
        validityEnd: '2026-09-30'
      })
    });
    await expect(prisma.promotion.count({ where: { sourceDraftId: draft.id } })).resolves.toBe(1);
    await expect(prisma.rewardRule.count()).resolves.toBe(0);
  });

  test('publishes a fixed discount with outlet scope, caveats, and official source URL', async () => {
    const draft = await createPendingDraft('ipass-money');
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const paymentMethod = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    const branch = await prisma.merchantBranch.create({
      data: { merchantId: merchant.id, name: 'Lin Kou Mall', normalizedName: 'lin kou mall' }
    });
    await prisma.merchantPaymentAcceptance.create({
      data: { merchantId: merchant.id, paymentMethodId: paymentMethod.id }
    });
    const review = await request(app)
      .patch(`/api/admin/promotion-drafts/${draft.id}`)
      .set('X-Admin-API-Key', 'test-admin-key')
      .send({
        merchantId: merchant.id,
        paymentMethodId: paymentMethod.id,
        originType: 'merchant',
        originMerchantIds: [merchant.id],
        eligibilityType: 'selected_branches',
        eligibleBranchIds: [branch.id],
        excludedMerchantIds: [],
        excludedBranchIds: [],
        paymentMethodIds: [paymentMethod.id],
        benefitType: 'fixed_discount',
        fixedDiscountAmount: 30,
        amountThreshold: 300,
        validityStart: '2026-10-01',
        validityEnd: '2026-12-31',
        promotionNote: '不含藥品，總折抵名額有限',
        outletId: branch.id
      });
    expect(review.status).toBe(200);
    expect(review.body.data).toMatchObject({
      benefitType: 'fixed_discount',
      fixedDiscountAmount: 30,
      outletId: branch.id,
      eligibleBranchIds: [branch.id]
    });

    const response = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/publish`)
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(201);
    expect(response.body.data.promotion).toMatchObject({
      benefitType: 'fixed_discount',
      fixedDiscountAmount: 30,
      cashbackRate: null,
      originMerchantIds: [merchant.id],
      eligibleBranchIds: [branch.id],
      sourceUrl: 'https://official.example/promotion',
      promotionNote: '不含藥品，總折抵名額有限'
    });

    await expect(prisma.rewardRule.count()).resolves.toBe(0);

    const list = await request(app)
      .get('/api/admin/promotions')
      .set('X-Admin-API-Key', 'test-admin-key');
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      id: response.body.data.promotion.id,
      eligibilityType: 'selected_branches',
      fixedDiscountAmount: 30,
      eligibleBranchIds: [branch.id],
      validityStart: '2026-10-01',
      validityEnd: '2026-12-31'
    });

    const unauthorized = await request(app).get('/api/admin/promotions');
    expect(unauthorized.status).toBe(401);
  });

  test('publishes without requiring acceptance mapping until recommendation time', async () => {
    const draft = await createPendingDraft();
    const merchant = await prisma.merchant.findUniqueOrThrow({ where: { name: 'FamilyMart' } });
    const paymentMethod = await prisma.paymentMethod.findUniqueOrThrow({ where: { name: 'VISA' } });
    await updatePromotionDraft(draft.id, {
      merchantId: merchant.id,
      paymentMethodId: paymentMethod.id,
      originType: 'merchant',
      originMerchantIds: [merchant.id],
      eligibilityType: 'merchant_wide',
      paymentMethodIds: [paymentMethod.id],
      cashbackRate: 0.05,
      amountThreshold: 500,
      validityStart: new Date('2026-09-01'),
      validityEnd: new Date('2026-09-30')
    });

    const response = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/publish`)
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(201);
    expect(response.body.data.promotion.originMerchantIds).toEqual([merchant.id]);
    await expect(listPromotionDrafts('pending_review')).resolves.toHaveLength(0);
  });

  test('rejects a promotion draft with a reason and conflicts on repeated finalization', async () => {
    const draft = await createPendingDraft();
    const key = { 'X-Admin-API-Key': 'test-admin-key' };
    const missingReason = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/reject`)
      .set(key)
      .send({ reason: '  ' });
    const rejected = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/reject`)
      .set(key)
      .send({ reason: 'Not an eligible promotion' });
    const repeat = await request(app)
      .post(`/api/admin/promotion-drafts/${draft.id}/reject`)
      .set(key)
      .send({ reason: 'Repeated' });

    expect(missingReason.status).toBe(400);
    expect(rejected.status).toBe(200);
    expect(rejected.body.data).toMatchObject({ status: 'rejected', rejectionReason: 'Not an eligible promotion' });
    expect(repeat.status).toBe(409);
  });

  test('returns not found for an unknown promotion draft', async () => {
    const response = await request(app)
      .post('/api/admin/promotion-drafts/999999/publish')
      .set('X-Admin-API-Key', 'test-admin-key');

    expect(response.status).toBe(404);
  });
  describe('card catalog', () => {
    const key = { 'X-Admin-API-Key': 'test-admin-key' };

    beforeEach(async () => {
      await prisma.merchantIssuerRestriction.deleteMany();
      await prisma.merchantCardExclusion.deleteMany();
      await prisma.card.deleteMany();
      await prisma.issuer.deleteMany();
    });

    test('requires the admin key for catalog and card rule endpoints', async () => {
      const responses = await Promise.all([
        request(app).get('/api/admin/issuers'),
        request(app).post('/api/admin/cards').send({}),
        request(app).put('/api/admin/merchants/1/card-rules').send({})
      ]);

      expect(responses.map((response) => response.status)).toEqual([401, 401, 401]);
    });

    test('updates the networks of an existing card', async () => {
      const visa = await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'VISA' } });
      const other = await prisma.paymentMethod.create({
        data: { name: 'Route JCB', normalizedName: 'routejcb', type: 'credit_card' }
      });
      const issuer = await request(app).post('/api/admin/issuers').set(key).send({ name: 'Patch Bank' });
      const card = await request(app)
        .post('/api/admin/cards')
        .set(key)
        .send({ name: 'Patch Card', kind: 'credit', issuerId: issuer.body.data.id, networkIds: [visa.id] });

      const updated = await request(app).patch(`/api/admin/cards/${card.body.data.id}`).set(key).send({ networkIds: [other.id] });
      const invalid = await request(app).patch(`/api/admin/cards/${card.body.data.id}`).set(key).send({ networkIds: [] });
      const missing = await request(app).patch('/api/admin/cards/999999').set(key).send({ networkIds: [visa.id] });
      const unauthorized = await request(app).patch(`/api/admin/cards/${card.body.data.id}`).send({ networkIds: [visa.id] });

      expect(updated.status).toBe(200);
      expect(updated.body.data.networkIds).toEqual([other.id]);
      expect(invalid.status).toBe(400);
      expect(missing.status).toBe(404);
      expect(unauthorized.status).toBe(401);
    });

    test('creates, lists, and deletes issuers and cards', async () => {
      const network = await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'VISA' } });
      const issuer = await request(app).post('/api/admin/issuers').set(key).send({ name: 'CTBC' });
      const duplicate = await request(app).post('/api/admin/issuers').set(key).send({ name: 'ctbc' });
      const card = await request(app)
        .post('/api/admin/cards')
        .set(key)
        .send({ name: 'LINE Pay Card', kind: 'credit', issuerId: issuer.body.data.id, networkIds: [network.id] });
      const invalidCard = await request(app)
        .post('/api/admin/cards')
        .set(key)
        .send({ name: 'Bad', kind: 'credit', issuerId: 999999, networkIds: [network.id] });
      const missingNetworks = await request(app)
        .post('/api/admin/cards')
        .set(key)
        .send({ name: 'No Network', kind: 'credit', issuerId: issuer.body.data.id, networkIds: [] });
      const issuedConflict = await request(app).delete(`/api/admin/issuers/${issuer.body.data.id}`).set(key);
      const cards = await request(app).get('/api/admin/cards').set(key);
      const deletedCard = await request(app).delete(`/api/admin/cards/${card.body.data.id}`).set(key);
      const deletedIssuer = await request(app).delete(`/api/admin/issuers/${issuer.body.data.id}`).set(key);
      const missing = await request(app).delete('/api/admin/cards/999999').set(key);

      expect(issuer.status).toBe(201);
      expect(duplicate.status).toBe(409);
      expect(card.status).toBe(201);
      expect(invalidCard.status).toBe(400);
      expect(missingNetworks.status).toBe(400);
      expect(card.body.data.networkIds).toEqual([network.id]);
      expect(issuedConflict.status).toBe(409);
      expect(cards.body.data).toHaveLength(1);
      expect(deletedCard.status).toBe(200);
      expect(deletedIssuer.status).toBe(200);
      expect(missing.status).toBe(404);
      expect((await request(app).get('/api/admin/issuers').set(key)).body.data).toEqual([]);
    });

    test('saves card rules and rejects rules for unaccepted or non-card networks', async () => {
      const merchant = await prisma.merchant.findFirstOrThrow({ where: { name: 'Starbucks' } });
      const visa = await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'VISA' } });
      const line = await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'LINE Pay' } });
      const issuer = await request(app).post('/api/admin/issuers').set(key).send({ name: 'CTBC' });
      const url = `/api/admin/merchants/${merchant.id}/card-rules`;
      const issuerId = issuer.body.data.id;
      const emptyExpected = { issuerIdsByNetwork: {}, excludedCardIds: [] };

      const unaccepted = await request(app).put(url).set(key).send({
        issuerIdsByNetwork: { [visa.id]: [issuerId] },
        excludedCardIds: [],
        expectedCurrentRules: emptyExpected
      });
      await prisma.merchantPaymentAcceptance.createMany({
        data: [
          { merchantId: merchant.id, paymentMethodId: visa.id },
          { merchantId: merchant.id, paymentMethodId: line.id }
        ]
      });
      const wallet = await request(app).put(url).set(key).send({
        issuerIdsByNetwork: { [line.id]: [issuerId] },
        excludedCardIds: [],
        expectedCurrentRules: emptyExpected
      });
      const malformed = await request(app).put(url).set(key).send({ issuerIdsByNetwork: [] });
      const saved = await request(app).put(url).set(key).send({
        issuerIdsByNetwork: { [visa.id]: [issuerId] },
        excludedCardIds: [],
        expectedCurrentRules: emptyExpected
      });
      const loaded = await request(app).get(url).set(key);
      const missing = await request(app).get('/api/admin/merchants/999999/card-rules').set(key);

      expect(unaccepted.status).toBe(400);
      expect(wallet.status).toBe(400);
      expect(malformed.status).toBe(400);
      expect(saved.status).toBe(200);
      expect(loaded.body.data).toEqual({ issuerIdsByNetwork: { [visa.id]: [issuerId] }, excludedCardIds: [] });
      expect(missing.status).toBe(404);
    });

    test('returns conflict when submitted card rules baseline is stale', async () => {
      const merchant = await prisma.merchant.findFirstOrThrow({ where: { name: 'Starbucks' } });
      const visa = await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'VISA' } });
      await prisma.merchantPaymentAcceptance.create({
        data: { merchantId: merchant.id, paymentMethodId: visa.id }
      });
      const staleIssuer = await request(app).post('/api/admin/issuers').set(key).send({ name: 'Stale Bank' });
      const latestIssuer = await request(app).post('/api/admin/issuers').set(key).send({ name: 'Latest Bank' });
      const url = `/api/admin/merchants/${merchant.id}/card-rules`;
      const staleRuleSet = {
        issuerIdsByNetwork: { [visa.id]: [staleIssuer.body.data.id] },
        excludedCardIds: []
      };

      const loaded = await request(app).get(url).set(key);
      await request(app).put(url).set(key).send({
        issuerIdsByNetwork: { [visa.id]: [latestIssuer.body.data.id] },
        excludedCardIds: [],
        expectedCurrentRules: loaded.body.data
      });
      const staleSave = await request(app).put(url).set(key).send({
        ...staleRuleSet,
        expectedCurrentRules: loaded.body.data
      });
      const current = await request(app).get(url).set(key);

      expect(staleSave).toMatchObject({
        status: 409,
        body: { success: false, message: 'card rules changed; reload and retry' }
      });
      expect(current.body.data).toEqual({
        issuerIdsByNetwork: { [visa.id]: [latestIssuer.body.data.id] },
        excludedCardIds: []
      });
    });
  });
});
