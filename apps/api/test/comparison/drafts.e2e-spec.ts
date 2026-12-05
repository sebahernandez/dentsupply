import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import {
  compare,
  seedOffer,
  seedVersion,
  supplier,
  type SeedSupplier,
} from '../support/comparison.js';

interface DraftJson {
  id: string;
  supplierName: string;
  subject: string;
  body: string;
  itemIds: string[];
  selectionChanged: boolean;
  opens: { channel: string; openedAt: string; withoutText: boolean }[];
}

describe('HU-048 Borradores RFQ y HU-049 WhatsApp y correo', () => {
  let t: TestApp;
  let owner: Actor;
  let admin: Actor;
  let A: SeedSupplier;
  let B: SeedSupplier;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    owner = await signedInUser(t, { name: 'Dra. Dueña Reservada' });
    admin = await signedInUser(t, { name: 'Dr. Admin' });
    const clinicId = await createClinic(admin, {
      name: 'Clínica Sonrisa Privada',
    });
    await addMember(t, admin, clinicId, owner, 'MEMBER');
    A = supplier('Alfa Dental');
    B = supplier('Beta Insumos');
    for (const s of [A, B]) {
      await t.prisma.supplier.create({
        data: { id: s.supplierId, name: s.supplierName, kind: 'EXTERNAL' },
      });
    }
  });

  const channel = (
    s: SeedSupplier,
    kind: 'WHATSAPP' | 'EMAIL' | 'PHONE' | 'PRODUCT_PAGE',
    value: string,
  ) =>
    t.prisma.supplierContactChannel.create({
      data: { supplierId: s.supplierId, kind, value },
    });

  /** Item 1 -> Alfa (priced), item 2 -> Beta (precio por consultar), item 3 nobody. */
  const world = async () => {
    const v = await seedVersion(t, owner, [
      {
        description: 'Resina A2',
        quantity: '2',
        unit: 'cajas',
        offers: [
          seedOffer(A, {
            title: 'Resina Ejemplo Flow A2 4 g',
            code: 'RX-12',
            brand: 'Marca Ejemplo',
            price: '9500',
          }),
        ],
      },
      {
        description: 'Guantes M',
        quantity: '3',
        unit: 'cajas',
        offers: [seedOffer(B, { title: 'Guantes nitrilo M', price: null })],
      },
      { description: 'Algo sin ofertas', offers: [] },
    ]);
    const run = (await compare(owner, v).expect(201)).body.run;
    await owner
      .req('post', `/lists/${v.listId}/comparisons/${run.id}/selection`, {
        strategy: 'MIN_SUPPLIERS',
      })
      .expect(201);
    return { ...v, runId: run.id as string, run };
  };

  const base = (w: { listId: string; runId: string }) =>
    `/lists/${w.listId}/comparisons/${w.runId}/drafts`;

  const generate = async (w: Awaited<ReturnType<typeof world>>, body = {}) =>
    (await owner.req('post', base(w), body).expect(201)).body
      .drafts as DraftJson[];

  describe('HU-048', () => {
    it('crea un borrador por proveedor con sus ítems y el ítem sin asignar no aparece en ninguno', async () => {
      const w = await world();
      const drafts = await generate(w);
      expect(drafts.map((d) => d.supplierName)).toEqual([
        'Alfa Dental',
        'Beta Insumos',
      ]);
      expect(drafts[0]?.itemIds).toEqual([w.itemIds[0]]);
      expect(drafts[1]?.itemIds).toEqual([w.itemIds[1]]);
      for (const d of drafts) expect(d.body).not.toContain('Algo sin ofertas');
    });

    it('el texto trae saludo, solicitud, descripción, título, código, marca, cantidad y el cierre con lo que se pide confirmar', async () => {
      const w = await world();
      const [alfa] = await generate(w);
      expect(alfa?.subject).toBe('Solicitud de cotización');
      const body = alfa?.body ?? '';
      expect(body).toMatch(/^Estimados:/);
      expect(body).toContain('solicito una cotización');
      expect(body).toContain('Resina A2');
      expect(body).toContain('Resina Ejemplo Flow A2 4 g');
      expect(body).toContain('RX-12');
      expect(body).toContain('Marca Ejemplo');
      expect(body).toContain('2 cajas');
      const closing = body.slice(body.lastIndexOf('Les agradezco'));
      for (const word of [
        'precio',
        'IVA',
        'disponibilidad',
        'costo de despacho',
        'plazo de entrega',
      ]) {
        expect(closing).toContain(word);
      }
    });

    it('un ítem con precio por consultar aparece en el borrador como cualquier otro', async () => {
      const w = await world();
      const drafts = await generate(w);
      const beta = drafts.find((d) => d.supplierName === 'Beta Insumos');
      expect(beta?.body).toContain('Guantes M');
      expect(beta?.body).toContain('Guantes nitrilo M');
      expect(beta?.body).toContain('3 cajas');
    });

    it('sin código ni marca conocidos esas líneas no se inventan', async () => {
      const w = await world();
      const beta = (await generate(w)).find(
        (d) => d.supplierName === 'Beta Insumos',
      );
      expect(beta?.body).not.toContain('Código:');
      expect(beta?.body).not.toContain('Marca:');
    });

    it('no incluye precios vistos ni nombre, clínica o contacto del usuario', async () => {
      const w = await world();
      const drafts = await generate(w);
      for (const d of drafts) {
        const text = `${d.subject}\n${d.body}`;
        expect(text).not.toContain('9500');
        expect(text).not.toContain('9.500');
        expect(text).not.toContain('19000');
        expect(text).not.toContain('Dueña Reservada');
        expect(text).not.toContain('Clínica Sonrisa Privada');
        expect(text).not.toContain(owner.email);
        expect(text).not.toMatch(/\$|CLP/);
      }
    });

    it('habla de «solicitud de cotización» y nunca de pedido, compra u orden', async () => {
      const w = await world();
      for (const d of await generate(w)) {
        expect(`${d.subject}\n${d.body}`).not.toMatch(/pedido|compra|orden/i);
        expect(`${d.subject}\n${d.body}`).toMatch(/cotizaci/i);
      }
    });

    it('la edición libre del asunto y del cuerpo se guarda y se conserva al volver a abrir', async () => {
      const w = await world();
      const [alfa] = await generate(w);
      const edited = await owner
        .req('patch', `${base(w)}/${alfa?.id}`, {
          subject: 'Cotización resinas',
          body: 'Texto propio, con mi nombre.',
        })
        .expect(200);
      expect(edited.body.draft).toMatchObject({
        subject: 'Cotización resinas',
        body: 'Texto propio, con mi nombre.',
      });
      const again = await owner
        .req('get', `${base(w)}/${alfa?.id}`)
        .expect(200);
      expect(again.body.draft.body).toBe('Texto propio, con mi nombre.');
      await owner.req('patch', `${base(w)}/${alfa?.id}`, {}).expect(400);
    });

    it('si la selección cambia los borradores no se sobrescriben y se marcan «la selección cambió»; regenerar exige confirmar', async () => {
      const w = await world();
      const [alfa] = await generate(w);
      await owner
        .req('patch', `${base(w)}/${alfa?.id}`, { body: 'Mi versión editada' })
        .expect(200);
      expect(
        (await owner.req('get', `${base(w)}/${alfa?.id}`).expect(200)).body
          .draft.selectionChanged,
      ).toBe(false);

      await owner
        .req(
          'put',
          `/lists/${w.listId}/comparisons/${w.runId}/selection/items/${w.itemIds[1]}`,
          { version: 1, publicationId: null },
        )
        .expect(200);
      const list = (await owner.req('get', base(w)).expect(200)).body
        .drafts as DraftJson[];
      expect(list.every((d) => d.selectionChanged)).toBe(true);
      expect(list.find((d) => d.id === alfa?.id)?.body).toBe(
        'Mi versión editada',
      );

      const refused = await owner.req('post', base(w), {}).expect(409);
      expect(refused.body.code).toBe('REGENERATE_CONFIRMATION_REQUIRED');
      expect(
        (await owner.req('get', `${base(w)}/${alfa?.id}`).expect(200)).body
          .draft.body,
      ).toBe('Mi versión editada');

      const regenerated = (
        await owner
          .req('post', base(w), { confirmRegenerate: true })
          .expect(201)
      ).body.drafts as DraftJson[];
      // Beta ya no tiene ítems asignados: solo queda el borrador de Alfa, nuevo.
      expect(regenerated.map((d) => d.supplierName)).toEqual(['Alfa Dental']);
      expect(regenerated[0]?.selectionChanged).toBe(false);
      expect(regenerated[0]?.body).not.toBe('Mi versión editada');
    });

    it('sin selección o sin ítems asignados no se genera nada', async () => {
      const v = await seedVersion(t, owner, [{ offers: [seedOffer(A)] }]);
      const run = (await compare(owner, v).expect(201)).body.run;
      const early = await owner
        .req('post', `/lists/${v.listId}/comparisons/${run.id}/drafts`, {})
        .expect(409);
      expect(early.body.code).toBe('NO_SELECTION');
      await owner
        .req('post', `/lists/${v.listId}/comparisons/${run.id}/selection`, {
          strategy: 'MIN_COST',
        })
        .expect(201);
      await owner
        .req(
          'put',
          `/lists/${v.listId}/comparisons/${run.id}/selection/items/${v.itemIds[0]}`,
          { version: 1, publicationId: null },
        )
        .expect(200);
      const empty = await owner
        .req('post', `/lists/${v.listId}/comparisons/${run.id}/drafts`, {})
        .expect(409);
      expect(empty.body.code).toBe('SELECTION_EMPTY');
      expect(await t.prisma.rfqDraft.count()).toBe(0);
    });

    it('un borrador nunca figura como enviado', async () => {
      const w = await world();
      await channel(A, 'WHATSAPP', '56912345678');
      const [alfa] = await generate(w);
      const channels = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      await owner
        .req('post', `${base(w)}/${alfa?.id}/links`, {
          channelId: channels.whatsapp[0].channelId,
        })
        .expect(200);
      const draft = (
        await owner.req('get', `${base(w)}/${alfa?.id}`).expect(200)
      ).body.draft;
      expect(Object.keys(draft).join(' ')).not.toMatch(
        /sent|enviad|recib|deliver|status/i,
      );
      expect(JSON.stringify(draft)).not.toMatch(/"(sent|received|delivered)"/i);
    });

    it('es privado: otro usuario, incluido el ADMIN, recibe el mismo 404 al ver, editar o regenerar', async () => {
      const w = await world();
      const [alfa] = await generate(w);
      const ghost = '6b0c2f6a-0000-4000-8000-000000000005';
      const missing = await admin
        .req('get', `/lists/${ghost}/comparisons/${ghost}/drafts/${ghost}`)
        .expect(404);
      for (const [method, url, body] of [
        ['get', `${base(w)}/${alfa?.id}`, undefined],
        ['get', base(w), undefined],
        ['patch', `${base(w)}/${alfa?.id}`, { body: 'hackeado' }],
        ['post', base(w), { confirmRegenerate: true }],
      ] as const) {
        const res = await admin.req(method, url, body).expect(404);
        expect(res.body).toEqual(missing.body);
      }
      expect(
        (
          await t.prisma.rfqDraft.findFirstOrThrow({
            where: { id: alfa?.id as string },
          })
        ).body,
      ).toBe(alfa?.body);
    });
  });

  describe('HU-049', () => {
    it('WhatsApp: enlace wa.me con el número del proveedor y el cuerpo como texto; avisa que no sabe si se envió', async () => {
      const w = await world();
      await channel(A, 'WHATSAPP', '+56 9 1234 5678');
      const [alfa] = await generate(w);
      const channels = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      expect(channels.whatsapp).toHaveLength(1);
      const link = channels.whatsapp[0];
      expect(link.href).toBe(
        `https://wa.me/56912345678?text=${encodeURIComponent(alfa?.body ?? '')}`,
      );
      const opened = await owner
        .req('post', `${base(w)}/${alfa?.id}/links`, {
          channelId: link.channelId,
        })
        .expect(200);
      expect(opened.body.href).toBe(link.href);
      expect(opened.body.notice).toMatch(
        /DentSupply no sabe si el mensaje se envió/,
      );
    });

    it('correo: enlace mailto con la dirección, el asunto y el cuerpo', async () => {
      const w = await world();
      await channel(A, 'EMAIL', 'Ventas@Alfa.example.test');
      const [alfa] = await generate(w);
      const { email } = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      expect(email).toHaveLength(1);
      expect(email[0].href).toBe(
        `mailto:ventas@alfa.example.test?subject=${encodeURIComponent('Solicitud de cotización')}&body=${encodeURIComponent((alfa?.body ?? '').replace(/\n/g, '\r\n'))}`,
      );
    });

    it('nada se abre ni se envía solo: leer los canales no registra aperturas ni toca al proveedor', async () => {
      const w = await world();
      await channel(A, 'WHATSAPP', '56912345678');
      const [alfa] = await generate(w);
      await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200);
      await owner.req('get', `${base(w)}/${alfa?.id}`).expect(200);
      expect(await t.prisma.rfqDraftOpen.count()).toBe(0);
    });

    it('varios canales del mismo tipo: se le pide elegir el número', async () => {
      const w = await world();
      await channel(A, 'WHATSAPP', '56911111111');
      await channel(A, 'WHATSAPP', '56922222222');
      const [alfa] = await generate(w);
      const res = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      expect(res.whatsapp).toHaveLength(2);
      expect(res.mustChoose.WHATSAPP).toBe(true);
      expect(res.mustChoose.EMAIL).toBe(false);
    });

    it('proveedor sin WhatsApp ni correo: muestra sus otros canales y «copiar texto», sin inventar contactos', async () => {
      const w = await world();
      await channel(A, 'PHONE', '+56 2 2345 6789');
      await channel(A, 'PRODUCT_PAGE', 'https://alfa.example.test/producto');
      const [alfa] = await generate(w);
      const res = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      expect(res.whatsapp).toEqual([]);
      expect(res.email).toEqual([]);
      expect(res.others.map((c: { kind: string }) => c.kind).sort()).toEqual([
        'PHONE',
        'PRODUCT_PAGE',
      ]);
      expect(res.copyText).toEqual({
        subject: alfa?.subject,
        body: alfa?.body,
      });
      // Sin canales registrados: nada que abrir, solo copiar el texto.
      const none = (
        await owner
          .req(
            'get',
            `${base(w)}/${(await generate(w, { confirmRegenerate: true })).find((d) => d.supplierName === 'Beta Insumos')?.id}/channels`,
          )
          .expect(200)
      ).body;
      expect([none.whatsapp, none.email, none.others]).toEqual([[], [], []]);
      expect(none.copyText.body).toContain('Guantes M');
    });

    it('un canal inválido guardado por otra vía nunca se convierte en enlace', async () => {
      const w = await world();
      await t.prisma.supplierContactChannel.create({
        data: {
          supplierId: A.supplierId,
          kind: 'EMAIL',
          value: 'javascript:alert(1)',
        },
      });
      const [alfa] = await generate(w);
      const res = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      expect(res.email).toEqual([]);
    });

    it('texto demasiado largo: advierte, y se puede abrir el canal sin texto', async () => {
      const w = await world();
      await channel(A, 'WHATSAPP', '56912345678');
      const [alfa] = await generate(w);
      await owner
        .req('patch', `${base(w)}/${alfa?.id}`, { body: 'x'.repeat(2500) })
        .expect(200);
      const res = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      expect(res.whatsapp[0]).toMatchObject({ tooLong: true });
      expect(res.whatsapp[0].length).toBeGreaterThan(2000);
      const opened = await owner
        .req('post', `${base(w)}/${alfa?.id}/links`, {
          channelId: res.whatsapp[0].channelId,
          withoutText: true,
        })
        .expect(200);
      expect(opened.body.href).toBe('https://wa.me/56912345678');
      expect(opened.body.draft.opens[0]).toMatchObject({
        channel: 'WHATSAPP',
        withoutText: true,
      });
    });

    it('registro privado de apertura: «abriste WhatsApp el» con fecha y hora, solo para el titular', async () => {
      const w = await world();
      await channel(A, 'WHATSAPP', '56912345678');
      await channel(A, 'EMAIL', 'ventas@alfa.example.test');
      const [alfa] = await generate(w);
      const res = (
        await owner.req('get', `${base(w)}/${alfa?.id}/channels`).expect(200)
      ).body;
      await owner
        .req('post', `${base(w)}/${alfa?.id}/links`, {
          channelId: res.whatsapp[0].channelId,
        })
        .expect(200);
      const draft = (
        await owner.req('get', `${base(w)}/${alfa?.id}`).expect(200)
      ).body.draft as DraftJson;
      expect(draft.opens).toHaveLength(1);
      expect(draft.opens[0]).toMatchObject({
        channel: 'WHATSAPP',
        withoutText: false,
      });
      expect(new Date(draft.opens[0]!.openedAt).getTime()).toBeGreaterThan(0);
      // Ni el proveedor ni otro usuario lo ven: es parte del borrador privado.
      await admin.req('get', `${base(w)}/${alfa?.id}`).expect(404);
    });

    it('es privado: otro usuario no obtiene enlaces ni registra aperturas y recibe el mismo 404', async () => {
      const w = await world();
      const ch = await channel(A, 'WHATSAPP', '56912345678');
      const [alfa] = await generate(w);
      const ghost = '6b0c2f6a-0000-4000-8000-000000000006';
      const missing = await admin
        .req('get', `${base(w)}/${ghost}/channels`)
        .expect(404);
      const links = await admin
        .req('get', `${base(w)}/${alfa?.id}/channels`)
        .expect(404);
      const open = await admin
        .req('post', `${base(w)}/${alfa?.id}/links`, { channelId: ch.id })
        .expect(404);
      expect(links.body).toEqual(missing.body);
      expect(open.body).toEqual(missing.body);
      expect(await t.prisma.rfqDraftOpen.count()).toBe(0);
    });

    it('un canal de otro proveedor no se puede abrir desde este borrador', async () => {
      const w = await world();
      const foreign = await channel(B, 'WHATSAPP', '56933333333');
      const [alfa] = await generate(w);
      await owner
        .req('post', `${base(w)}/${alfa?.id}/links`, { channelId: foreign.id })
        .expect(404);
      expect(await t.prisma.rfqDraftOpen.count()).toBe(0);
    });
  });
});
