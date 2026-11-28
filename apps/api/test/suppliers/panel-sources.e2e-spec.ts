import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addSupplierMember,
  createPrivateSource,
  createSupplier,
  supplierUser,
} from '../support/suppliers.js';

describe('HU-040/HU-041 Integraciones en el panel', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
  });

  it('el listado de fuentes trae dominio y la última sincronización terminada, sin credenciales', async () => {
    const owner = await supplierUser(t, 'Dueña');
    const { supplierId } = await createSupplier(t, owner);
    const { sourceId } = await createPrivateSource(t, supplierId);
    await t.prisma.source.update({
      where: { id: sourceId },
      data: { domain: 'tienda.example.cl' },
    });
    await t.prisma.syncRun.create({
      data: {
        sourceId,
        status: 'PARTIAL',
        startedAt: new Date(Date.now() - 60_000),
        finishedAt: new Date(Date.now() - 30_000),
        stopReason: 'RATE_LIMITED',
      },
    });
    // A run still in progress proves nothing.
    await t.prisma.syncRun.create({
      data: { sourceId, status: 'RUNNING', startedAt: new Date() },
    });
    const res = await owner
      .req('get', `/suppliers/${supplierId}/sources`)
      .expect(200);
    expect(res.body.sources).toEqual([
      expect.objectContaining({
        id: sourceId,
        domain: 'tienda.example.cl',
        lastSync: expect.objectContaining({
          status: 'PARTIAL',
          stopReason: 'RATE_LIMITED',
        }),
      }),
    ]);
    expect(JSON.stringify(res.body)).not.toContain('opaque-encrypted-payload');
  });

  it('sin suscripción vigente, OWNER y MANAGER aún ven y pueden desconectar las integraciones conectadas; el VIEWER no', async () => {
    const owner = await supplierUser(t, 'Dueña');
    const { supplierId } = await createSupplier(t, owner, {
      subscribed: false,
    });
    const manager = await supplierUser(t, 'Gestora');
    await addSupplierMember(t, supplierId, manager, 'MANAGER');
    const viewer = await supplierUser(t, 'Lector');
    await addSupplierMember(t, supplierId, viewer, 'VIEWER');
    const { sourceId } = await createPrivateSource(t, supplierId);
    // A revoked integration has no credentials: it is not offered.
    const revoked = await createPrivateSource(t, supplierId, {
      name: 'Tienda vieja',
    });
    await t.prisma.sourceCredential.delete({
      where: { id: revoked.credentialId },
    });

    await owner.req('get', `/suppliers/${supplierId}/sources`).expect(403);
    for (const actor of [owner, manager]) {
      const res = await actor
        .req('get', `/suppliers/${supplierId}/integrations/connected`)
        .expect(200);
      expect(res.body.sources.map((s: { id: string }) => s.id)).toEqual([
        sourceId,
      ]);
    }
    await viewer
      .req('get', `/suppliers/${supplierId}/integrations/connected`)
      .expect(403);
    await manager
      .req('post', `/suppliers/${supplierId}/sources/${sourceId}/disconnect`)
      .expect(200);
    const after = await owner
      .req('get', `/suppliers/${supplierId}/integrations/connected`)
      .expect(200);
    expect(after.body.sources).toEqual([]);
  });
});
