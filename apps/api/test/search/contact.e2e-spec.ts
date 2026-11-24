import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { SEEDED } from '../support/catalog.js';
import {
  ContactChannelsService,
  InvalidContactChannelError,
} from '../../src/search/application/contact-channels.service.js';
import { discoverRoutes } from '../isolation/routes.js';
import { anonSearch, freshIp, seedWorld, type SearchWorld } from './support.js';

interface Channel {
  kind: string;
  href: string;
}
interface Offer {
  title: string | null;
  supplierName: string;
  contact: { message: string; channels: Channel[] };
}

describe('HU-005 Contacto comercial', () => {
  let t: TestApp;
  let world: SearchWorld;
  let actor: Actor;
  let channels: ContactChannelsService;

  const offersOf = (body: { results: { offers: Offer[] }[] }) =>
    body.results.flatMap((r) => r.offers);
  const flowOffer = async (as: 'actor' | 'anonymous' = 'actor') => {
    const res =
      as === 'actor'
        ? await actor.req('post', '/search', { query: 'resina flow' })
        : await anonSearch(t, { query: 'resina flow' }, { ip: freshIp() });
    expect(res.status).toBe(200);
    // Both suppliers sell a publication with this same title: pick the
    // associate one by supplier, never by title alone.
    return offersOf(res.body).find(
      (o) =>
        o.title === SEEDED.associate.flowA2.title &&
        o.supplierName === 'Proveedor Fuente Asociada',
    )!;
  };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    world = await seedWorld(t);
    actor = await signedInUser(t);
    channels = t.app.get(ContactChannelsService);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.prisma.supplierContactChannel.deleteMany();
    await t.prisma.anonymousVisitor.deleteMany();
    await t.prisma.anonymousIpSearch.deleteMany();
  });

  it('Canales disponibles', async () => {
    await channels.register(
      world.associate.supplierId,
      'WHATSAPP',
      '+56 9 8765 4321',
    );
    await channels.register(
      world.associate.supplierId,
      'EMAIL',
      'Ventas@Proveedor.example.test',
    );
    await channels.register(
      world.associate.supplierId,
      'PHONE',
      '+56 2 2345 6789',
    );
    const offer = await flowOffer();
    const byKind = Object.fromEntries(
      offer.contact.channels.map((c) => [c.kind, c.href]),
    );
    expect(Object.keys(byKind).sort()).toEqual([
      'EMAIL',
      'PHONE',
      'PRODUCT_PAGE',
      'WHATSAPP',
    ]);
    expect(byKind.WHATSAPP).toMatch(/^https:\/\/wa\.me\/56987654321\?text=/);
    expect(byKind.EMAIL).toMatch(
      /^mailto:ventas@proveedor\.example\.test\?subject=/,
    );
    expect(byKind.PHONE).toBe('tel:+56223456789');
    // The product page is the publication's own https URL.
    expect(byKind.PRODUCT_PAGE).toBe(
      'https://tienda.example.test/p/da-flow-a2',
    );
    // Only the channels of THIS offer's supplier.
    const other = await t.prisma.publication.findFirstOrThrow({
      where: { externalId: SEEDED.external.flowA2.id },
    });
    expect(other.supplierId).not.toBe(world.associate.supplierId);
  });

  it('Proveedor sin canales', async () => {
    // No registered channel and no https product page: nothing is invented.
    await t.prisma.publication.updateMany({ data: { url: null } });
    const offer = await flowOffer();
    expect(offer.contact.channels).toEqual([]);
    await t.prisma.publication.updateMany({
      data: { url: 'https://tienda.example.test/p/x' },
    });
  });

  it('Apertura solo por acción del usuario', async () => {
    // The API only hands out links. It has no route that opens, sends or
    // records a contact, so nothing can happen unless the user clicks.
    const routes = discoverRoutes(t.app);
    expect(
      routes.filter((r) => /contact|click|track|visit|open/i.test(r)),
    ).toEqual([]);
    const before = await t.prisma.auditEvent.count();
    await channels.register(
      world.associate.supplierId,
      'PHONE',
      '+56223456789',
    );
    await flowOffer();
    expect(await t.prisma.auditEvent.count()).toBe(before);
  });

  it('Mensaje prellenado editable', async () => {
    await channels.register(
      world.associate.supplierId,
      'WHATSAPP',
      '56987654321',
    );
    await channels.register(
      world.associate.supplierId,
      'EMAIL',
      'ventas@proveedor.example.test',
    );
    const offer = await flowOffer();
    // Product name and code only; the user edits it in their own app.
    expect(offer.contact.message).toBe(
      `Hola, me interesa el producto ${SEEDED.associate.flowA2.title} (código ${SEEDED.associate.flowA2.sku}). ¿Me pueden dar más información?`,
    );
    const wa = offer.contact.channels.find((c) => c.kind === 'WHATSAPP')!;
    expect(decodeURIComponent(wa.href.split('text=')[1]!)).toBe(
      offer.contact.message,
    );
    const mail = offer.contact.channels.find((c) => c.kind === 'EMAIL')!;
    expect(decodeURIComponent(mail.href.split('body=')[1]!)).toBe(
      offer.contact.message,
    );
    // No personal data of the signed-in user anywhere in the response.
    const res = await actor.req('post', '/search', { query: 'resina flow' });
    const text = JSON.stringify(res.body);
    for (const personal of [actor.email, actor.name, actor.userId]) {
      expect(text).not.toContain(personal);
    }
  });

  it('Enlaces seguros', async () => {
    const supplierId = world.associate.supplierId;
    // Rows inserted by any path other than the validated one (raw SQL).
    const hostile: [string, string][] = [
      ['WHATSAPP', 'javascript:alert(1)'],
      ['WHATSAPP', 'http://wa.me/56987654321'],
      ['WHATSAPP', 'https://evil.example.test/wa.me/56987654321'],
      ['EMAIL', 'not-an-email'],
      ['EMAIL', 'javascript:alert(1)//@x.cl'],
      ['PHONE', 'javascript:alert(1)'],
      ['PHONE', 'tel:abc'],
      ['PRODUCT_PAGE', 'http://tienda.example.test/p/1'],
      ['PRODUCT_PAGE', 'data:text/html;base64,PHNjcmlwdD4='],
      ['PRODUCT_PAGE', 'ftp://tienda.example.test/p/1'],
      ['PRODUCT_PAGE', 'https://user:secret@tienda.example.test/p/1'],
    ];
    for (const [kind, value] of hostile) {
      await t.prisma
        .$executeRaw`INSERT INTO supplier_contact_channels (id, "supplierId", kind, value) VALUES (gen_random_uuid(), ${supplierId}::uuid, ${kind}::"ContactChannelKind", ${value})`;
    }
    await t.prisma.publication.updateMany({
      data: { url: 'http://insecure.example.test/p' },
    });
    // ... plus one valid channel.
    await channels.register(supplierId, 'PHONE', '+56223456789');
    const offer = await flowOffer();
    expect(offer.contact.channels).toEqual([
      { kind: 'PHONE', href: 'tel:+56223456789' },
    ]);
    const text = JSON.stringify(offer);
    for (const bad of [
      'javascript',
      'data:',
      'ftp:',
      'http://',
      'secret',
      'evil',
    ]) {
      expect(text).not.toContain(bad);
    }
    await t.prisma.publication.updateMany({
      data: { url: 'https://tienda.example.test/p/x' },
    });
  });

  it('Enlaces seguros: la escritura rechaza lo que no sea https, mailto, tel o WhatsApp', async () => {
    const supplierId = world.associate.supplierId;
    for (const [kind, value] of [
      ['WHATSAPP', 'javascript:alert(1)'],
      ['EMAIL', 'nope'],
      ['PHONE', '12'],
      ['PRODUCT_PAGE', 'http://tienda.example.test'],
    ] as const) {
      await expect(
        channels.register(supplierId, kind, value),
      ).rejects.toBeInstanceOf(InvalidContactChannelError);
    }
    expect(await t.prisma.supplierContactChannel.count()).toBe(0);
    // Registering twice stores one row (normalized).
    await channels.register(
      supplierId,
      'WHATSAPP',
      'https://wa.me/56987654321',
    );
    await channels.register(supplierId, 'WHATSAPP', '+56 987654321');
    const rows = await t.prisma.supplierContactChannel.findMany();
    expect(rows.map((r) => r.value)).toEqual(['56987654321']);
  });

  it('Visitante anónimo', async () => {
    await channels.register(
      world.associate.supplierId,
      'WHATSAPP',
      '56987654321',
    );
    await channels.register(
      world.associate.supplierId,
      'PHONE',
      '+56223456789',
    );
    const authenticated = await flowOffer('actor');
    const anonymous = await flowOffer('anonymous');
    expect(anonymous.contact.channels.length).toBeGreaterThanOrEqual(3);
    expect(anonymous.contact).toEqual(authenticated.contact);
  });

  describe('Sin registro de clics por usuario', () => {
    it('ninguna tabla relaciona a un usuario con un proveedor o una oferta', async () => {
      // Every column that can identify a person, and every one that can point
      // at a supplier or an offer. No table may hold one of each, except the
      // two that exist for other reasons: staff match decisions (HU-029) and
      // professional mismatch reports (HU-029, identity never shown).
      const columns = await t.prisma.$queryRaw<
        { table_name: string; column_name: string }[]
      >`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public'`;
      const byTable = new Map<string, string[]>();
      for (const { table_name, column_name } of columns) {
        byTable.set(table_name, [
          ...(byTable.get(table_name) ?? []),
          column_name,
        ]);
      }
      const person =
        /^(userId|actorUserId|reporterUserId|decidedByUserId|visitorId)$/;
      const target = /^(supplierId|publicationId|sourceId|offerId|targetId)$/;
      const offenders = [...byTable.entries()]
        .filter(
          ([, cols]) =>
            cols.some((c) => person.test(c)) &&
            cols.some((c) => target.test(c)),
        )
        .map(([table]) => table)
        .sort();
      expect(offenders).toEqual([
        'audit_events',
        'match_reports',
        'publication_match_links',
        // A member's own employer (HU-041): not a contact or click record.
        'supplier_memberships',
      ]);
    });

    it('buscar y abrir resultados no escribe nada que identifique al usuario', async () => {
      await channels.register(
        world.associate.supplierId,
        'WHATSAPP',
        '56987654321',
      );
      const audit = await t.prisma.auditEvent.count();
      const reports = await t.prisma.matchReport.count();
      const links = await t.prisma.publicationMatchLink.count();
      const offer = await flowOffer();
      expect(offer.contact.channels.length).toBeGreaterThan(1);
      expect(await t.prisma.auditEvent.count()).toBe(audit);
      expect(await t.prisma.matchReport.count()).toBe(reports);
      expect(await t.prisma.publicationMatchLink.count()).toBe(links);
      // The only per-user search record is the private history: text, filters,
      // date and count. It has no supplier or offer column.
      const historyColumns = await t.prisma.$queryRaw<
        { column_name: string }[]
      >`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'search_history_entries'`;
      expect(historyColumns.map((c) => c.column_name).sort()).toEqual([
        'createdAt',
        'filters',
        'id',
        'queryText',
        'resultCount',
        'userId',
      ]);
    });

    it('no existe ninguna acción de auditoría de contacto', async () => {
      const actions = await t.prisma.auditEvent.findMany({
        select: { action: true },
      });
      expect(actions.filter((a) => /contact|click/i.test(a.action))).toEqual(
        [],
      );
    });
  });
});
