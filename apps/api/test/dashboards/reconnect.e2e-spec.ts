import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  MockWooCommerce,
  WOO_HOST,
  egressToWoo,
} from '../support/mock-woocommerce.js';
import {
  addSupplierMember,
  createSupplier,
  supplierUser,
} from '../support/suppliers.js';
import {
  connectStore,
  postCallback,
  visitReturn,
} from '../support/woocommerce.js';

let t: TestApp;
let mock: MockWooCommerce;
beforeAll(async () => {
  mock = new MockWooCommerce();
  await mock.start();
  t = await createTestApp({}, { shopifyEgress: egressToWoo(mock) });
});
afterAll(async () => {
  await t.close();
  await mock.stop();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  mock.stores.clear();
});

describe('HU-054 Reconectar una integración revocada', () => {
  it('reutiliza la misma fuente, reemplaza las credenciales, conserva las publicaciones y pide una reconciliación completa', async () => {
    const owner = await supplierUser(t, 'Dueña');
    const manager = await supplierUser(t, 'Gerente');
    const { supplierId } = await createSupplier(t, owner);
    await addSupplierMember(t, supplierId, manager, 'MANAGER');
    mock.addStore(WOO_HOST);
    const { sourceId } = await connectStore(t, owner, mock, supplierId);
    const publication = await t.prisma.publication.create({
      data: {
        supplierId,
        sourceId,
        externalId: 'p-1',
        status: 'NOT_CURRENT',
        title: 'Resina A2',
        contentHash: 'h',
        lastSeenAt: new Date(),
        normalizerVersion: '1',
        brandMatch: 'UNNORMALIZED',
      },
    });
    await t.prisma.source.update({
      where: { id: sourceId },
      data: { status: 'REVOKED' },
    });
    const before = await t.prisma.sourceCredential.findUniqueOrThrow({
      where: { sourceId },
    });
    await t.prisma.syncRequest.deleteMany();

    const res = await manager
      .req(
        'post',
        `/suppliers/${supplierId}/integrations/${sourceId}/reconnect`,
      )
      .expect(200);
    const approval = mock.authorize(WOO_HOST, res.body.authorizationUrl, {});
    await postCallback(t, approval.callbackUrl, approval.body).expect(200);
    await visitReturn(manager, approval.returnUrl, {
      success: '1',
      user_id: approval.body.user_id,
    }).expect(302);

    const sources = await t.prisma.source.findMany({ where: { supplierId } });
    expect(sources.map((s) => s.id)).toEqual([sourceId]);
    expect(sources[0]?.status).toBe('ACTIVE');
    const after = await t.prisma.sourceCredential.findUniqueOrThrow({
      where: { sourceId },
    });
    expect(after.ciphertext).not.toBe(before.ciphertext);
    expect(
      await t.prisma.publication.findUnique({ where: { id: publication.id } }),
    ).not.toBeNull();
    expect(
      await t.prisma.syncRequest.count({ where: { sourceId } }),
    ).toBeGreaterThan(0);
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'supplier.integration.reconnect', result: 'success' },
      }),
    ).toBe(1);
  });
});
