import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import {
  compare,
  seedOffer,
  seedVersion,
  supplier,
  type SeededVersion,
} from '../support/comparison.js';

// Database-level guards (defence in depth next to the API): the triggers must
// hold for anyone who writes SQL directly, whatever the application does.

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

const sql = (query: string) => t.prisma.$executeRawUnsafe(query);

describe('audit_events_immutable (HU-059)', () => {
  async function event(actorUserId: string | null) {
    return t.prisma.auditEvent.create({
      data: {
        actorUserId,
        action: 'source.paused',
        result: 'success',
        targetType: 'source',
        targetId: 'S-1',
        metadata: { reason: 'x' },
      },
    });
  }

  it.each([
    ['action', `action = 'otra'`],
    ['result', `result = 'failure'`],
    ['targetId', `"targetId" = 'S-2'`],
    ['targetType', `"targetType" = 'otro'`],
    ['createdAt', `"createdAt" = now() + interval '1 day'`],
    ['metadata', `metadata = '{"reason":"y"}'::jsonb`],
  ])('rejects a direct UPDATE of %s', async (_field, set) => {
    const actor = await signedInUser(t, { name: 'Actor' });
    const row = await event(actor.userId);
    await expect(
      sql(`UPDATE audit_events SET ${set} WHERE id = '${row.id}'`),
    ).rejects.toThrow(/append-only/);
    // Not even together with the anonymization.
    await expect(
      sql(
        `UPDATE audit_events SET "actorUserId" = NULL, ${set} WHERE id = '${row.id}'`,
      ),
    ).rejects.toThrow(/append-only/);
    const same = await t.prisma.auditEvent.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(same.actorUserId).toBe(actor.userId);
    expect(same.action).toBe('source.paused');
  });

  it('rejects a direct DELETE, including of an anonymous event', async () => {
    const actor = await signedInUser(t, { name: 'Actor' });
    const named = await event(actor.userId);
    const anonymous = await event(null);
    for (const id of [named.id, anonymous.id]) {
      await expect(
        sql(`DELETE FROM audit_events WHERE id = '${id}'`),
      ).rejects.toThrow(/append-only/);
    }
    await expect(sql('DELETE FROM audit_events')).rejects.toThrow(
      /append-only/,
    );
    expect(
      await t.prisma.auditEvent.count({ where: { action: 'source.paused' } }),
    ).toBe(2);
  });

  it('rejects giving an anonymous event an actor again', async () => {
    const actor = await signedInUser(t, { name: 'Actor' });
    const anonymous = await event(null);
    await expect(
      sql(
        `UPDATE audit_events SET "actorUserId" = '${actor.userId}' WHERE id = '${anonymous.id}'`,
      ),
    ).rejects.toThrow(/append-only/);
  });

  it('allows ONLY anonymizing the actor, by direct SQL and by deleting the account', async () => {
    const first = await signedInUser(t, { name: 'Actor uno' });
    const second = await signedInUser(t, { name: 'Actor dos' });
    const direct = await event(first.userId);
    await sql(
      `UPDATE audit_events SET "actorUserId" = NULL WHERE id = '${direct.id}'`,
    );
    const viaDelete = await event(second.userId);
    await t.prisma.user.delete({ where: { id: second.userId } });
    for (const id of [direct.id, viaDelete.id]) {
      const row = await t.prisma.auditEvent.findUniqueOrThrow({
        where: { id },
      });
      expect(row.actorUserId).toBeNull();
      expect(row).toMatchObject({
        action: 'source.paused',
        result: 'success',
        targetId: 'S-1',
        metadata: { reason: 'x' },
      });
    }
  });
});

describe('list versions and items are immutable once confirmed (HU-021/HU-022)', () => {
  let owner: Actor;
  let v: SeededVersion;

  beforeEach(async () => {
    owner = await signedInUser(t, { name: 'Dueña' });
    v = await seedVersion(t, owner, [
      { description: 'Resina A', offers: [seedOffer(supplier('Alfa'))] },
    ]);
  });

  it.each([
    ['number', 'number = 7'],
    ['itemCount', `"itemCount" = 99`],
    ['confirmedAt', `"confirmedAt" = now() + interval '1 day'`],
    ['listId', `"listId" = '${randomUUID()}'`],
  ])('rejects a direct UPDATE of the version %s', async (_f, set) => {
    await expect(
      sql(
        `UPDATE product_list_versions SET ${set} WHERE id = '${v.versionId}'`,
      ),
    ).rejects.toThrow();
    const row = await t.prisma.productListVersion.findUniqueOrThrow({
      where: { id: v.versionId },
    });
    expect(row).toMatchObject({ number: 1, itemCount: 1 });
  });

  it.each([
    ['description', `description = 'cambiada'`],
    ['quantity', `quantity = 99`],
    ['unit', `unit = 'kilos'`],
    ['position', `position = 9`],
    ['source', `source = 'EXTRACTED'`],
    ['evidence', `evidence = '{"x":1}'::jsonb`],
  ])('rejects a direct UPDATE of the item %s', async (_f, set) => {
    await expect(
      sql(
        `UPDATE product_list_version_items SET ${set} WHERE id = '${v.itemIds[0]}'`,
      ),
    ).rejects.toThrow(/immutable/);
    const row = await t.prisma.productListVersionItem.findUniqueOrThrow({
      where: { id: v.itemIds[0]! },
    });
    expect(row.description).toBe('Resina A');
  });

  it('still allows what is meant to change: the search results of an item and of the version', async () => {
    await sql(
      `UPDATE product_list_version_items SET "searchStatus" = 'FAILED', search = NULL WHERE id = '${v.itemIds[0]}'`,
    );
    await sql(
      `UPDATE product_list_versions SET "searchStatus" = 'PARTIAL', "searchedAt" = now() WHERE id = '${v.versionId}'`,
    );
    const item = await t.prisma.productListVersionItem.findUniqueOrThrow({
      where: { id: v.itemIds[0]! },
    });
    expect(item.searchStatus).toBe('FAILED');
  });
});

describe('comparison_runs_immutable and ownership triggers (HU-046..HU-050)', () => {
  let owner: Actor;
  let other: Actor;
  let v: SeededVersion;
  let runId: string;

  beforeEach(async () => {
    owner = await signedInUser(t, { name: 'Dueña' });
    other = await signedInUser(t, { name: 'Otra persona' });
    v = await seedVersion(t, owner, [
      {
        offers: [
          seedOffer(supplier('Alfa'), { price: '10000' }),
          seedOffer(supplier('Beta'), { price: '9500' }),
        ],
      },
    ]);
    runId = (await compare(owner, v).expect(201)).body.run.id as string;
  });

  it.each([
    ['ownerId', `"ownerId" = '${randomUUID()}'`],
    ['createdAt', `"createdAt" = now() + interval '1 day'`],
    ['warnings', `warnings = '[]'::jsonb`],
    ['summary', `summary = '{}'::jsonb`],
  ])('rejects a direct UPDATE of a run (%s)', async (_f, set) => {
    await expect(
      sql(`UPDATE comparison_runs SET ${set} WHERE id = '${runId}'`),
    ).rejects.toThrow(/immutable/);
  });

  it('still lets the owner delete a run (the history delete)', async () => {
    await sql(`DELETE FROM comparison_runs WHERE id = '${runId}'`);
    expect(await t.prisma.comparisonRun.count()).toBe(0);
  });

  it('rejects a selection whose owner is not the owner of its run', async () => {
    await expect(
      sql(
        `INSERT INTO comparison_selections (id, "runId", "ownerId", "startStrategy", picks)
         VALUES (gen_random_uuid(), '${runId}', '${other.userId}', 'MIN_COST', '{}')`,
      ),
    ).rejects.toThrow(/comparison_selections must belong to the owner/);
    expect(await t.prisma.comparisonSelection.count()).toBe(0);
  });

  it('rejects an RFQ draft whose owner is not the owner of its run', async () => {
    await expect(
      sql(
        `INSERT INTO rfq_drafts (id, "ownerId", "runId", "supplierId", "supplierName", "itemIds", subject, body)
         VALUES (gen_random_uuid(), '${other.userId}', '${runId}', gen_random_uuid(), 'Alfa', '[]', 'x', 'y')`,
      ),
    ).rejects.toThrow(/rfq_drafts must belong to the owner/);
    expect(await t.prisma.rfqDraft.count()).toBe(0);
  });

  it('rejects an approval whose owner is not the owner of its version', async () => {
    await expect(
      sql(
        `INSERT INTO comparison_approvals (id, "ownerId", "versionId", "itemId", "publicationId", level)
         VALUES (gen_random_uuid(), '${other.userId}', '${v.versionId}', '${v.itemIds[0]}', gen_random_uuid(), 'POSSIBLE')`,
      ),
    ).rejects.toThrow(/comparison_approvals must belong to the owner/);
    expect(await t.prisma.comparisonApproval.count()).toBe(0);
  });

  it('rejects a variant choice whose owner is not the owner of its version', async () => {
    await expect(
      sql(
        `INSERT INTO comparison_variant_choices (id, "ownerId", "versionId", "itemId", "variantId")
         VALUES (gen_random_uuid(), '${other.userId}', '${v.versionId}', '${v.itemIds[0]}', gen_random_uuid())`,
      ),
    ).rejects.toThrow(/comparison_variant_choices must belong to the owner/);
    expect(await t.prisma.comparisonVariantChoice.count()).toBe(0);
  });

  it('accepts the same rows when the owner is the real one', async () => {
    await t.prisma.comparisonVariantChoice.create({
      data: {
        ownerId: owner.userId,
        versionId: v.versionId,
        itemId: v.itemIds[0]!,
        variantId: randomUUID(),
      },
    });
    await t.prisma.comparisonSelection.create({
      data: {
        runId,
        ownerId: owner.userId,
        startStrategy: 'MIN_COST',
        picks: {},
      },
    });
    expect(await t.prisma.comparisonVariantChoice.count()).toBe(1);
    expect(await t.prisma.comparisonSelection.count()).toBe(1);
  });
});
