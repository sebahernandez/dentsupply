import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import { listFromText, runWorker, upload } from '../support/lists.js';

interface ItemBody {
  id: string;
  version: number;
  description: string;
  quantity: string | null;
  unit: string | null;
  needsReview: boolean;
  deleted: boolean;
  source: string;
  reasons: { code: string; status: string; message: string; detail: unknown }[];
  original: { quantity: string | null; description: string } | null;
  evidence: { rawText: string; location: Record<string, unknown> } | null;
}

describe('HU-019 y HU-020 Revisión y edición', () => {
  let t: TestApp;
  let owner: Actor;
  let admin: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
    admin = await signedInUser(t, { name: 'Dr. Admin' });
    const clinicId = await createClinic(admin);
    await addMember(t, admin, clinicId, owner, 'MEMBER');
  });

  const open = async (id: string, query = '') =>
    (await owner.req('get', `/lists/${id}${query}`).expect(200)).body as {
      list: { status: string; updatedAt: string };
      summary: { itemCount: number; needsReviewCount: number; label: string };
      editable: boolean;
      items: ItemBody[];
    };
  const patch = (id: string, item: ItemBody, body: object) =>
    owner.req('patch', `/lists/${id}/items/${item.id}`, {
      version: item.version,
      ...body,
    });

  describe('HU-019 Resumen y motivos', () => {
    it('muestra los 30 ítems y un resumen «30 ítems, 3 requieren revisión»', async () => {
      const lines = Array.from({ length: 30 }, (_, i) =>
        i < 3 ? `Insumo número ${i} sin cantidad` : `Insumo número ${i} - 2`,
      );
      const id = await listFromText(owner, t, lines.join('\n'));
      const body = await open(id);
      expect(body.items).toHaveLength(30);
      expect(body.summary).toEqual({
        itemCount: 30,
        needsReviewCount: 3,
        label: '30 ítems, 3 requieren revisión',
      });
    });

    it('cantidad faltante: queda vacía, nunca 1, con «Falta la cantidad»', async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo');
      const [item] = (await open(id)).items;
      expect(item?.quantity).toBeNull();
      expect(item?.reasons).toEqual([
        expect.objectContaining({
          code: 'MISSING_QUANTITY',
          message: 'Falta la cantidad',
          status: 'OPEN',
        }),
      ]);
    });

    it('cantidad ambigua: vacía, «Cantidad ambigua» y el texto original', async () => {
      const id = await listFromText(owner, t, 'guantes 2-3 cajas');
      const [item] = (await open(id)).items;
      expect(item?.quantity).toBeNull();
      expect(item?.reasons[0]).toMatchObject({
        code: 'AMBIGUOUS_QUANTITY',
        message: 'Cantidad ambigua',
        detail: { originalText: '2-3' },
      });
      expect(item?.evidence?.rawText).toBe('guantes 2-3 cajas');
    });

    it('cada ítem muestra su origen: texto exacto y número de línea', async () => {
      const id = await listFromText(owner, t, 'primero - 1\n\nsegundo - 2');
      const items = (await open(id)).items;
      expect(items[1]?.evidence).toEqual({
        rawText: 'segundo - 2',
        location: { type: 'LINE', line: 3 },
      });
    });

    it('una planilla informa la hoja, fila y columnas, y las hojas ignoradas', async () => {
      const { buildXlsx } = await import('@dentsupply/ingestion/testing');
      const bytes = Buffer.from(
        buildXlsx([
          { name: 'Portada', rows: [['Solo un título']] },
          {
            name: 'Pedido',
            rows: [
              ['Producto', 'Cantidad'],
              ['Guantes', 3],
            ],
          },
        ]),
      );
      const res = await upload(owner, t, { name: 'pedido.xlsx', bytes }).expect(
        201,
      );
      await runWorker(t);
      const body = await owner
        .req('get', `/lists/${res.body.list.id}`)
        .expect(200);
      expect(body.body.items[0].evidence.location).toEqual({
        type: 'SPREADSHEET',
        sheet: 'Pedido',
        row: 2,
        columns: ['A', 'B'],
      });
      expect(body.body.list.notices).toEqual([
        expect.objectContaining({
          sheet: 'Portada',
          message: expect.stringContaining('Portada'),
        }),
      ]);
    });
  });

  describe('HU-020 Todos los ítems, con foco en los dudosos', () => {
    it('muestra todos y permite filtrar solo los que requieren revisión', async () => {
      const id = await listFromText(owner, t, 'a - 1\nb sin cantidad\nc - 3');
      const all = await open(id);
      expect(all.items).toHaveLength(3);
      const only = await open(id, '?filter=needs_review');
      expect(only.items.map((i) => i.description)).toEqual(['b sin cantidad']);
    });
  });

  describe('Editar un ítem', () => {
    it('guarda el cambio, deja visible el original y cierra el motivo si lo resolvió', async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo');
      const [item] = (await open(id)).items;
      const res = await patch(id, item!, {
        quantity: 4,
        brand: 'Ansell',
        code: 'G-1',
      }).expect(200);
      expect(res.body.item).toMatchObject({
        quantity: '4',
        brand: 'Ansell',
        code: 'G-1',
        needsReview: false,
        version: 2,
        original: { quantity: null },
      });
      expect(res.body.item.reasons[0]).toMatchObject({
        code: 'MISSING_QUANTITY',
        status: 'RESOLVED',
        resolution: 'EDITED',
      });
      const reopened = await open(id);
      expect(reopened.items[0]?.quantity).toBe('4');
      expect(reopened.summary.needsReviewCount).toBe(0);
    });

    it('editar bumpea la «última modificación» de la lista', async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo');
      const before = (await open(id)).list.updatedAt;
      await new Promise((r) => setTimeout(r, 15));
      const [item] = (await open(id)).items;
      await patch(id, item!, { quantity: 1 }).expect(200);
      expect((await open(id)).list.updatedAt > before).toBe(true);
    });
  });

  describe('Validación de la cantidad', () => {
    it.each([0, -3, 'abc', '', 100_001, '1.000', null])(
      'rechaza %s con un error en el campo y mantiene el valor anterior',
      async (quantity) => {
        const id = await listFromText(owner, t, 'guantes nitrilo - 2');
        const [item] = (await open(id)).items;
        const res = await patch(id, item!, { quantity });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.fields.quantity).toBeDefined();
        const after = (await open(id)).items[0]!;
        expect(after.quantity).toBe('2');
        expect(after.version).toBe(1);
      },
    );

    it('acepta decimales positivos con coma o punto', async () => {
      const id = await listFromText(owner, t, 'alcohol gel - 2');
      let [item] = (await open(id)).items;
      let res = await patch(id, item!, { quantity: '0,5' }).expect(200);
      expect(res.body.item.quantity).toBe('0.5');
      item = res.body.item as ItemBody;
      res = await patch(id, item, { quantity: 100000 }).expect(200);
      expect(res.body.item.quantity).toBe('100000');
    });

    it('la descripción no puede quedar vacía', async () => {
      const id = await listFromText(owner, t, 'guantes - 2');
      const [item] = (await open(id)).items;
      const res = await patch(id, item!, { description: '   ' });
      expect(res.status).toBe(400);
      expect(res.body.fields.description).toBeDefined();
    });
  });

  describe('Confirmar que un señalado está bien', () => {
    it('cierra el motivo sin modificar el ítem', async () => {
      const id = await listFromText(
        owner,
        t,
        'Guantes nitrilo M - 2\nnitrilo guantes m - 5',
      );
      const [first] = (await open(id)).items;
      expect(first?.reasons.map((r) => r.code)).toEqual(['POSSIBLE_DUPLICATE']);
      const res = await owner
        .req(
          'post',
          `/lists/${id}/items/${first!.id}/reasons/POSSIBLE_DUPLICATE/resolve`,
          {},
        )
        .expect(200);
      expect(res.body.item).toMatchObject({
        description: first!.description,
        quantity: first!.quantity,
        needsReview: false,
      });
      expect(res.body.item.reasons[0]).toMatchObject({
        status: 'RESOLVED',
        resolution: 'CONFIRMED_OK',
      });
      // Un motivo que ya no está abierto no se cierra dos veces.
      await owner
        .req(
          'post',
          `/lists/${id}/items/${first!.id}/reasons/POSSIBLE_DUPLICATE/resolve`,
          {},
        )
        .expect(409);
    });

    it('«Probablemente no es un ítem» (total) se conserva y decide el titular', async () => {
      const id = await listFromText(owner, t, 'Guantes - 2\nTotal 2');
      const items = (await open(id)).items;
      expect(items).toHaveLength(2);
      expect(items[1]?.reasons.map((r) => r.code)).toContain('NOT_AN_ITEM');
    });
  });

  describe('Agregar, eliminar y restaurar', () => {
    it('agrega un ítem a mano, marcado como tal y sin evidencia de origen', async () => {
      const id = await listFromText(owner, t, 'guantes - 2');
      const res = await owner
        .req('post', `/lists/${id}/items`, {
          description: 'Hilo de sutura 4-0',
          quantity: '3',
          unit: 'cajas',
        })
        .expect(201);
      expect(res.body.item).toMatchObject({
        source: 'MANUAL',
        evidence: null,
        original: null,
        quantity: '3',
        unit: 'caja',
        position: 2,
      });
    });

    it('eliminar deja de contar para la lista pero se puede restaurar mientras es borrador', async () => {
      const id = await listFromText(owner, t, 'a - 1\nb - 2');
      const [a] = (await open(id)).items;
      let res = await owner
        .req('delete', `/lists/${id}/items/${a!.id}`)
        .expect(200);
      expect(res.body.item.deleted).toBe(true);
      expect((await open(id)).summary.itemCount).toBe(1);
      res = await owner
        .req('post', `/lists/${id}/items/${a!.id}/restore`, {})
        .expect(200);
      expect(res.body.item.deleted).toBe(false);
      expect((await open(id)).summary.itemCount).toBe(2);
    });
  });

  describe('Volver al original', () => {
    it('restaura los valores extraídos y todos sus motivos de revisión', async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo');
      const [item] = (await open(id)).items;
      const edited = await patch(id, item!, {
        quantity: 9,
        description: 'Otra cosa',
      }).expect(200);
      expect(edited.body.item.needsReview).toBe(false);
      const res = await owner
        .req('post', `/lists/${id}/items/${item!.id}/revert`, {})
        .expect(200);
      expect(res.body.item).toMatchObject({
        description: 'guantes nitrilo',
        quantity: null,
        needsReview: true,
      });
      expect(res.body.item.reasons[0].status).toBe('OPEN');
    });

    it('un ítem agregado a mano no tiene original', async () => {
      const id = await listFromText(owner, t, 'guantes - 2');
      const added = await owner
        .req('post', `/lists/${id}/items`, { description: 'X', quantity: 1 })
        .expect(201);
      await owner
        .req('post', `/lists/${id}/items/${added.body.item.id}/revert`, {})
        .expect(409);
    });
  });

  describe('Edición desde dos pestañas', () => {
    it('el segundo cambio sobre una versión anterior se rechaza sin perder el primero', async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo');
      const [item] = (await open(id)).items;
      await patch(id, item!, { quantity: 4 }).expect(200);
      const stale = await patch(id, item!, { brand: 'Otra' });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('ITEM_CHANGED');
      expect(stale.body.current).toMatchObject({
        quantity: '4',
        brand: null,
        version: 2,
      });
      const after = (await open(id)).items[0]!;
      expect(after.quantity).toBe('4');
    });
  });

  describe('Lista confirmada o ajena', () => {
    it('la ajena (incluido el ADMIN de la clínica) responde 404 en todas las ediciones', async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo');
      const [item] = (await open(id)).items;
      const attempts = [
        admin.req('patch', `/lists/${id}/items/${item!.id}`, {
          version: 1,
          quantity: 1,
        }),
        admin.req('post', `/lists/${id}/items`, {
          description: 'x',
          quantity: 1,
        }),
        admin.req('delete', `/lists/${id}/items/${item!.id}`),
        admin.req('post', `/lists/${id}/items/${item!.id}/revert`, {}),
        admin.req('post', `/lists/${id}/reprocess`, { confirmReplace: true }),
        admin.req('post', `/lists/${id}/confirm`),
      ];
      for (const attempt of attempts) expect((await attempt).status).toBe(404);
      const after = (await open(id)).items[0]!;
      expect(after.version).toBe(1);
      expect(after.quantity).toBeNull();
    });

    it('la confirmada es de solo lectura: pide una nueva versión', async () => {
      const id = await listFromText(owner, t, 'guantes - 2');
      const [item] = (await open(id)).items;
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
      const res = await patch(id, item!, { quantity: 5 });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LIST_CONFIRMED');
      expect(res.body.message).toContain('nueva versión');
      expect((await open(id)).editable).toBe(false);
    });

    it('una lista en proceso tampoco se edita', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'a - 1' })
        .expect(201);
      const attempt = await owner.req(
        'post',
        `/lists/${res.body.list.id}/items`,
        {
          description: 'x',
          quantity: 1,
        },
      );
      expect(attempt.status).toBe(409);
    });
  });
});
