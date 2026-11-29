import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { createCatalogFixture } from '../isolation/harness.js';
import { discoverRoutes } from '../isolation/routes.js';

let t: TestApp;
let reviewer: Actor;
let professional: Actor;
let fixture: { publicationId: string; variantId: string };

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  reviewer = await signedInUser(t, { name: 'Revisora de Catálogo' });
  await t.prisma.platformRoleAssignment.create({
    data: { userId: reviewer.userId, role: 'CATALOG_REVIEWER' },
  });
  professional = await signedInUser(t, { name: 'Dra. Reportera Secreta' });
  fixture = await createCatalogFixture(t);
});

const base = (id = fixture.publicationId) =>
  `/catalog-review/publications/${id}`;
const linkBody = (extra: Record<string, unknown> = {}) => ({
  variantId: fixture.variantId,
  level: 'EXACT',
  reason: 'La ficha del proveedor lo confirma',
  ...extra,
});
const currentLinks = () =>
  t.prisma.publicationMatchLink.findMany({
    where: { publicationId: fixture.publicationId, validTo: null },
  });
const reviewEvents = () =>
  t.prisma.auditEvent.findMany({
    where: { action: { startsWith: 'catalog.review.' } },
    orderBy: { createdAt: 'asc' },
  });

describe('HU-029 Sin rol de revisión', () => {
  it('un usuario sin el rol no puede ver la cola ni corregir: 404 sin revelar nada', async () => {
    const queue = await professional
      .req('get', '/catalog-review/queue')
      .expect(404);
    const missing = await professional
      .req('get', '/catalog-review/nope')
      .expect(404);
    expect(queue.body).toEqual({ statusCode: 404, message: 'Not Found' });
    expect(JSON.stringify(queue.body)).not.toContain('queue');
    expect(missing.status).toBe(404);

    await professional.req('put', `${base()}/link`, linkBody()).expect(404);
    await professional
      .req('put', `${base()}/normalization`, { unitsPerPack: 5, reason: 'x' })
      .expect(404);
    await professional
      .req('post', `${base()}/revert`, { target: 'LINK', reason: 'x' })
      .expect(404);
    expect(await currentLinks()).toHaveLength(0);
    expect(await reviewEvents()).toHaveLength(0);
    expect(
      (
        await t.prisma.publication.findUniqueOrThrow({
          where: { id: fixture.publicationId },
        })
      ).overrideUnitsPerPack,
    ).toBeNull();
  });

  it('un usuario sin sesión recibe 401, no 404', async () => {
    await t.http().get('/catalog-review/queue').expect(401);
  });

  it('el rol se evalúa en cada solicitud: revocarlo surte efecto de inmediato', async () => {
    await reviewer.req('get', '/catalog-review/queue').expect(200);
    await t.prisma.platformRoleAssignment.deleteMany({
      where: { userId: reviewer.userId },
    });
    await reviewer.req('get', '/catalog-review/queue').expect(404);
  });

  it('no existe ninguna ruta para conceder el rol', async () => {
    const routes = discoverRoutes(t.app);
    expect(routes.filter((r) => /role|permission|grant/i.test(r))).toEqual([]);
    await reviewer
      .req('post', '/catalog-review/roles', {
        userId: professional.userId,
        role: 'CATALOG_REVIEWER',
      })
      .expect(404);
    expect(
      await t.prisma.platformRoleAssignment.count({
        where: { userId: professional.userId },
      }),
    ).toBe(0);
  });
});

describe('HU-029 Capacidades del usuario (navegación web)', () => {
  it('informa solo del propio usuario: revisor sí, profesional no, anónimo 401', async () => {
    const asReviewer = await reviewer
      .req('get', '/me/capabilities')
      .expect(200);
    expect(asReviewer.body).toEqual({
      catalogReview: true,
      platformAdmin: false,
    });
    const asProfessional = await professional
      .req('get', '/me/capabilities')
      .expect(200);
    expect(asProfessional.body).toEqual({
      catalogReview: false,
      platformAdmin: false,
    });
    await t.http().get('/me/capabilities').expect(401);
  });

  it('se evalúa en cada solicitud: revocar el rol surte efecto de inmediato', async () => {
    await t.prisma.platformRoleAssignment.deleteMany({
      where: { userId: reviewer.userId },
    });
    const res = await reviewer.req('get', '/me/capabilities').expect(200);
    expect(res.body).toEqual({ catalogReview: false, platformAdmin: false });
  });
});

describe('HU-029 Cola de revisión', () => {
  it('el revisor ve cada publicación señalada con sus motivos, paginada', async () => {
    const res = await reviewer
      .req('get', '/catalog-review/queue?limit=10')
      .expect(200);
    expect(res.body).toMatchObject({
      nextCursor: null,
      items: [
        {
          publicationId: fixture.publicationId,
          title: 'Resina Ejemplo Flow A2 jeringa 4 g',
          reasons: [{ code: 'UNKNOWN_PACK_SIZE', label: 'Envase desconocido' }],
          reportCount: 0,
        },
      ],
    });
  });

  it('rechaza parámetros inválidos', async () => {
    await reviewer.req('get', '/catalog-review/queue?limit=0').expect(400);
    await reviewer.req('get', '/catalog-review/queue?limit=1000').expect(400);
    await reviewer
      .req('get', '/catalog-review/queue?cursor=no-es-uuid')
      .expect(400);
  });

  it('el detalle muestra versiones originales, evidencia e historial sin identidades de quienes reportan', async () => {
    await professional
      .req('post', `/catalog/publications/${fixture.publicationId}/report`, {
        comment: 'Mal tono',
      })
      .expect(200);
    const res = await reviewer.req('get', base()).expect(200);
    expect(res.body.versions).toHaveLength(1);
    expect(res.body.versions[0].raw).toEqual({
      id: 'iso-1',
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    expect(res.body.reports).toMatchObject({
      count: 1,
      comments: [{ comment: 'Mal tono' }],
    });
    expect(JSON.stringify(res.body)).not.toContain(professional.userId);
    expect(JSON.stringify(res.body)).not.toContain(professional.email);
  });

  it('una publicación inexistente es 404 y un id mal formado es 400', async () => {
    await reviewer
      .req('get', base('3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f'))
      .expect(404);
    await reviewer.req('get', base('no-es-uuid')).expect(400);
  });
});

describe('HU-029 Corregir una asociación', () => {
  it('asocia la publicación y la auditoría registra quién, cuándo, antes, después y el motivo', async () => {
    const res = await reviewer
      .req('put', `${base()}/link`, linkBody())
      .expect(200);
    expect(res.body.links[0]).toMatchObject({
      origin: 'MANUAL',
      level: 'EXACT',
      variant: { key: 'resina-ejemplo-a2' },
      reason: 'La ficha del proveedor lo confirma',
      decidedBy: { id: reviewer.userId },
      validTo: null,
    });
    const [event] = await reviewEvents();
    expect(event).toMatchObject({
      actorUserId: reviewer.userId,
      action: 'catalog.review.link_set',
      targetId: fixture.publicationId,
      metadata: {
        before: null,
        after: {
          variantKey: 'resina-ejemplo-a2',
          level: 'EXACT',
          origin: 'MANUAL',
        },
        reason: 'La ficha del proveedor lo confirma',
      },
    });
    expect(event!.createdAt).toBeInstanceOf(Date);
  });

  it('la marca como sin canónico', async () => {
    await reviewer
      .req('put', `${base()}/link`, {
        variantId: null,
        reason: 'No corresponde',
      })
      .expect(200);
    expect(await currentLinks()).toMatchObject([
      { origin: 'MANUAL', variantId: null, level: null },
    ]);
  });

  it('rechaza cuerpos inválidos o una variante inexistente sin cambiar nada', async () => {
    await reviewer
      .req('put', `${base()}/link`, linkBody({ level: undefined }))
      .expect(400);
    await reviewer
      .req('put', `${base()}/link`, linkBody({ level: 'ALTERNATIVE' }))
      .expect(400);
    await reviewer
      .req('put', `${base()}/link`, {
        variantId: null,
        level: 'EXACT',
        reason: 'x',
      })
      .expect(400);
    const missing = await reviewer
      .req(
        'put',
        `${base()}/link`,
        linkBody({ variantId: '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f' }),
      )
      .expect(400);
    expect(missing.body.code).toBe('VARIANT_NOT_FOUND');
    expect(await currentLinks()).toHaveLength(0);
    expect(await reviewEvents()).toHaveLength(0);
  });
});

describe('HU-029 Motivo obligatorio', () => {
  it.each([
    ['sin motivo', undefined],
    ['con motivo vacío', ''],
    ['con motivo de espacios', '    '],
    ['con un motivo demasiado largo', 'x'.repeat(501)],
  ])('una corrección %s se rechaza y nada cambia', async (_name, reason) => {
    const res = await reviewer
      .req('put', `${base()}/link`, linkBody({ reason }))
      .expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(res.body.fields).toHaveProperty('reason');
    await reviewer
      .req('put', `${base()}/normalization`, { unitsPerPack: 12, reason })
      .expect(400);
    await reviewer
      .req('post', `${base()}/revert`, { target: 'LINK', reason })
      .expect(400);
    expect(await currentLinks()).toHaveLength(0);
    expect(await reviewEvents()).toHaveLength(0);
    expect(
      (
        await t.prisma.publication.findUniqueOrThrow({
          where: { id: fixture.publicationId },
        })
      ).overrideUnitsPerPack,
    ).toBeNull();
  });
});

describe('HU-029 Corregir la normalización', () => {
  it('guarda las unidades por envase como corrección manual y el original no cambia', async () => {
    const before = await t.prisma.publicationVersion.findMany({
      where: { publicationId: fixture.publicationId },
    });
    const res = await reviewer
      .req('put', `${base()}/normalization`, {
        unitsPerPack: 12,
        reason: 'La caja trae 12',
      })
      .expect(200);
    expect(res.body.normalization.effective.unitsPerPack).toBe(12);
    expect(res.body.normalization.automatic.unitsPerPack).toBeNull();
    expect(res.body.reasons).toEqual([]);
    expect(
      await t.prisma.publicationVersion.findMany({
        where: { publicationId: fixture.publicationId },
      }),
    ).toEqual(before);
    expect((await reviewEvents())[0]).toMatchObject({
      action: 'catalog.review.normalization_corrected',
      actorUserId: reviewer.userId,
      metadata: {
        before: { unitsPerPack: null },
        after: { unitsPerPack: 12 },
        reason: 'La caja trae 12',
      },
    });
  });

  it('rechaza valores inválidos y campos desconocidos', async () => {
    for (const body of [
      { unitsPerPack: 0, reason: 'x' },
      { unitsPerPack: 1.5, reason: 'x' },
      { content: { amount: '1,8', unit: 'ML' }, reason: 'x' },
      { reason: 'x' },
      { title: 'otro título', reason: 'x' },
    ]) {
      await reviewer.req('put', `${base()}/normalization`, body).expect(400);
    }
  });
});

describe('HU-029 Decisión manual persistente', () => {
  it('se revierte con motivo; revertir sin decisión manual da 409', async () => {
    await reviewer
      .req('post', `${base()}/revert`, { target: 'LINK', reason: 'x' })
      .expect(409);
    await reviewer.req('put', `${base()}/link`, linkBody()).expect(200);
    const res = await reviewer
      .req('post', `${base()}/revert`, {
        target: 'LINK',
        reason: 'Ya no aplica',
      })
      .expect(200);
    // The manual link is closed (kept in the history) and automatic matching applies again.
    const manual = res.body.links.find(
      (l: { origin: string }) => l.origin === 'MANUAL',
    );
    expect(manual.validTo).toEqual(expect.any(String));
    expect(res.body.links[0]).toMatchObject({ origin: 'AUTO', validTo: null });
    expect((await reviewEvents()).map((e) => e.action)).toEqual([
      'catalog.review.link_set',
      'catalog.review.link_reverted',
    ]);
  });
});

describe('HU-029 Original inalterable', () => {
  it('ninguna ruta de la API modifica el contenido original de una publicación', async () => {
    const routes = discoverRoutes(t.app);
    const writes = routes.filter((r) => !r.startsWith('GET '));
    // The only writes touching a publication are the review/report routes,
    // none of which accepts original content.
    expect(writes.filter((r) => /publication|catalog/i.test(r)).sort()).toEqual(
      [
        'POST /catalog-review/publications/:publicationId/revert',
        'POST /catalog/publications/:publicationId/report',
        'PUT /catalog-review/publications/:publicationId/link',
        'PUT /catalog-review/publications/:publicationId/normalization',
      ],
    );
    // The list versions of HU-022 (/lists/...) are unrelated to publications.
    expect(
      routes.filter(
        (r) => !r.includes('/lists/') && /version|content|raw/i.test(r),
      ),
    ).toEqual([]);
  });

  it('ni siquiera un revisor puede alterar versiones o campos originales por la API', async () => {
    const versions = JSON.stringify(
      await t.prisma.publicationVersion.findMany({
        where: { publicationId: fixture.publicationId },
      }),
    );
    const publication = JSON.stringify(
      await t.prisma.publication.findUniqueOrThrow({
        where: { id: fixture.publicationId },
      }),
    );
    for (const method of ['put', 'patch', 'post', 'delete'] as const) {
      for (const suffix of ['', '/versions', '/content', '/raw']) {
        const res = await reviewer.req(method, `${base()}${suffix}`, {
          title: 'hack',
          raw: { x: 1 },
        });
        expect([404, 400]).toContain(res.status);
      }
    }
    // Original fields smuggled in a correction are rejected.
    await reviewer
      .req('put', `${base()}/normalization`, {
        title: 'hack',
        raw: { x: 1 },
        reason: 'x',
      })
      .expect(400);
    expect(
      JSON.stringify(
        await t.prisma.publicationVersion.findMany({
          where: { publicationId: fixture.publicationId },
        }),
      ),
    ).toBe(versions);
    expect(
      JSON.stringify(
        await t.prisma.publication.findUniqueOrThrow({
          where: { id: fixture.publicationId },
        }),
      ),
    ).toBe(publication);
  });
});

describe('HU-029 Reporte de un profesional', () => {
  const report = (actor: Actor, body: unknown = {}) =>
    actor.req(
      'post',
      `/catalog/publications/${fixture.publicationId}/report`,
      body,
    );

  it('entra a la cola con «reportada por un usuario» y su identidad no se muestra', async () => {
    await report(professional, { comment: '  Es el tono A3  ' }).expect(200);
    const res = await reviewer.req('get', '/catalog-review/queue').expect(200);
    const item = res.body.items[0];
    expect(item.reasons.map((r: { code: string }) => r.code)).toContain(
      'USER_REPORTED',
    );
    expect(
      item.reasons.find((r: { code: string }) => r.code === 'USER_REPORTED')
        .label,
    ).toBe('Reportada por un usuario');
    expect(item.reportCount).toBe(1);
    expect(item.reportComments).toEqual(['Es el tono A3']);
    const text = JSON.stringify(res.body);
    for (const secret of [
      professional.userId,
      professional.email,
      'Reportera',
      'Secreta',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('reportar dos veces es idempotente y la respuesta no cambia', async () => {
    const first = await report(professional, { comment: 'uno' }).expect(200);
    const second = await report(professional, { comment: 'dos' }).expect(200);
    expect(second.body).toEqual(first.body);
    expect(await t.prisma.matchReport.count()).toBe(1);
    const other = await signedInUser(t, { name: 'Otro Profesional' });
    await report(other).expect(200);
    expect(await t.prisma.matchReport.count()).toBe(2);
  });

  it('exige sesión, perfil completo y una publicación vigente; valida el comentario', async () => {
    await t
      .http()
      .post(`/catalog/publications/${fixture.publicationId}/report`)
      .set('Origin', 'http://localhost:3000')
      .send({})
      .expect(401);
    await report(professional, { comment: 'x'.repeat(1001) }).expect(400);
    await professional
      .req(
        'post',
        `/catalog/publications/3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f/report`,
        {},
      )
      .expect(404);
    await t.prisma.publication.update({
      where: { id: fixture.publicationId },
      data: { status: 'MISSING_AT_SOURCE' },
    });
    await report(professional).expect(404);
    expect(await t.prisma.matchReport.count()).toBe(0);
  });

  it('un perfil incompleto no puede reportar', async () => {
    await t.prisma.user.update({
      where: { id: professional.userId },
      data: { specialty: null },
    });
    const res = await report(professional).expect(403);
    expect(res.body.code).toBe('PROFILE_INCOMPLETE');
    expect(await t.prisma.matchReport.count()).toBe(0);
  });

  it('una corrección del revisor resuelve el reporte y el profesional puede reportar de nuevo', async () => {
    await report(professional).expect(200);
    await reviewer.req('put', `${base()}/link`, linkBody()).expect(200);
    expect(
      await t.prisma.matchReport.count({ where: { resolvedAt: null } }),
    ).toBe(0);
    await report(professional).expect(200);
    expect(
      await t.prisma.matchReport.count({ where: { resolvedAt: null } }),
    ).toBe(1);
  });
});
