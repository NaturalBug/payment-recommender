import request from 'supertest';
import app from '../app';
import prisma from '../lib/prisma';
import { runCardImport } from '../services/cardImportService';

const key = { 'X-Admin-API-Key': 'test-admin-key' };

describe('card draft admin routes', () => {
  let visaId: number;

  beforeEach(async () => {
    await prisma.cardDraft.deleteMany();
    await prisma.importRun.deleteMany();
    await prisma.cardNetwork.deleteMany();
    await prisma.card.deleteMany();
    await prisma.issuer.deleteMany();
    await prisma.paymentMethod.deleteMany();
    visaId = (await prisma.paymentMethod.create({
      data: { name: 'VISA', normalizedName: 'visa', type: 'credit_card' }
    })).id;
    await runCardImport({
      bank: 'taishin',
      import: async () => [{
        sourceFingerprint: 'taishin:https://www.taishinbank.com.tw/c1/',
        sourceUrl: 'https://www.taishinbank.com.tw/c1/',
        issuerName: '台新銀行',
        cardName: '台新Richart卡',
        networkLabels: ['VISA'],
        fetchedAt: new Date('2026-11-01T00:00:00Z')
      }]
    });
  });

  test('requires the admin key', async () => {
    expect((await request(app).get('/api/admin/card-drafts')).status).toBe(401);
  });

  test('lists drafts, filters by status, and rejects an invalid status', async () => {
    const list = await request(app).get('/api/admin/card-drafts?status=pending_review').set(key);
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({ cardName: '台新Richart卡', networkIds: [visaId], suggestedNetworks: ['VISA'] })
    ]);
    expect((await request(app).get('/api/admin/card-drafts?status=bogus').set(key)).status).toBe(400);
  });

  test('edits, publishes, rejects, and reopens drafts', async () => {
    const [draft] = (await request(app).get('/api/admin/card-drafts').set(key)).body.data;

    const patched = await request(app)
      .patch(`/api/admin/card-drafts/${draft.id}`).set(key).send({ cardName: 'Richart 卡' });
    expect(patched.body.data.cardName).toBe('Richart 卡');
    expect((await request(app).patch(`/api/admin/card-drafts/${draft.id}`).set(key).send({ networkIds: ['x'] })).status).toBe(400);

    const published = await request(app).post(`/api/admin/card-drafts/${draft.id}/publish`).set(key);
    expect(published.status).toBe(201);
    expect(published.body.data.draft.status).toBe('published');
    expect(await prisma.card.count()).toBe(1);
    expect((await request(app).post(`/api/admin/card-drafts/${draft.id}/publish`).set(key)).status).toBe(400);
    expect((await request(app).post('/api/admin/card-drafts/9999/reject').set(key)).status).toBe(404);
  });

  test('rejected drafts can be reopened', async () => {
    const [draft] = (await request(app).get('/api/admin/card-drafts').set(key)).body.data;
    expect((await request(app).post(`/api/admin/card-drafts/${draft.id}/reject`).set(key)).body.data.status).toBe('rejected');
    expect((await request(app).post(`/api/admin/card-drafts/${draft.id}/reopen`).set(key)).body.data.status).toBe('pending_review');
  });
});
