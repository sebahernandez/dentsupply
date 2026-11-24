import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { extractToken } from '../../src/identity/infrastructure/mail/in-memory-mailer.js';
import {
  STRONG_PASSWORD,
  createTestApp,
  registrationBody,
  resetDatabase,
  uniqueEmail,
  type TestApp,
} from '../support/app.js';
import {
  addMember,
  createClinic,
  googleSignInIncomplete,
  inviteByEmail,
  signedInUser,
  withGoogleApp,
} from '../support/clinics.js';
import { supplierUser } from '../support/suppliers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
});

const register = (body: Record<string, unknown>) =>
  t.http().post('/auth/register').send(body);

describe('HU-007 Registro local (tipos de cuenta)', () => {
  it('Registro válido: una cuenta PROFESSIONAL guarda su especialidad', async () => {
    const body = registrationBody();
    const res = await register(body).expect(202);
    expect(res.body).toEqual({ message: 'Revisa tu correo para continuar' });
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: body.email },
    });
    expect(user).toMatchObject({
      accountType: 'PROFESSIONAL',
      specialty: 'ORTHODONTICS',
      emailVerified: false,
    });
  });

  it('Registro de proveedor', async () => {
    const body = registrationBody({ accountType: 'SUPPLIER', specialty: null });
    // The specialty may be omitted altogether.
    const { specialty: _omitted, ...withoutSpecialty } = body;
    const res = await register(withoutSpecialty).expect(202);
    expect(res.body).toEqual({ message: 'Revisa tu correo para continuar' });

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: body.email },
    });
    expect(user).toMatchObject({
      accountType: 'SUPPLIER',
      specialty: null,
      emailVerified: false,
    });
    // The same email verification as any account.
    const token = extractToken(t.mailer.last(body.email));
    await t.http().post('/auth/verify-email').send({ token }).expect(200);
    expect(
      (await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .emailVerified,
    ).toBe(true);
  });

  it('Registro de proveedor: la respuesta es idéntica a la de un profesional', async () => {
    const professional = await register(registrationBody()).expect(202);
    const supplier = await register(
      registrationBody({ accountType: 'SUPPLIER', specialty: null }),
    ).expect(202);
    expect(supplier.body).toEqual(professional.body);
  });

  it('Registro de proveedor: la cuenta solo puede enviar una solicitud de proveedor, no buscar con historial, crear clínicas ni unirse a ellas', async () => {
    const supplier = await supplierUser(t);
    const me = await supplier.req('get', '/me').expect(200);
    expect(me.body.user).toMatchObject({
      accountType: 'SUPPLIER',
      specialty: null,
      profileComplete: true,
    });

    const forbidden: Array<[string, string, unknown?]> = [
      ['get', '/search/history'],
      ['delete', '/search/history'],
      ['post', `/search/history/${randomUUID()}/rerun`],
      ['get', '/search/pending'],
      ['post', '/search/pending/accept'],
      ['delete', '/search/pending'],
      ['get', '/clinics'],
      ['post', '/clinics', { name: 'Clínica de proveedor' }],
      ['post', '/invitations/accept', { token: 'x' }],
      ['post', '/invitations/reject', { token: 'x' }],
      [
        'post',
        `/catalog/publications/${randomUUID()}/report`,
        { comment: 'no coincide' },
      ],
    ];
    for (const [method, path, body] of forbidden) {
      const res = await supplier.req(method as 'get', path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.code, `${method} ${path}`).toBe(
        'ACCOUNT_TYPE_NOT_ALLOWED',
      );
    }
    expect(await t.prisma.clinic.count()).toBe(0);

    // Search itself stays available, without quota and without history.
    const search = await supplier
      .req('post', '/search', { query: 'resina' })
      .expect(200);
    expect(search.body.quota).toBeNull();
    expect(search.body.historyEntryId).toBeNull();
    expect(await t.prisma.searchHistoryEntry.count()).toBe(0);
  });

  it('Registro de proveedor: las rutas de proveedor rechazan a una cuenta PROFESSIONAL', async () => {
    const professional = await signedInUser(t);
    const forbidden: Array<[string, string, unknown?]> = [
      ['post', '/supplier-requests', {}],
      ['get', '/supplier-requests/mine'],
      ['post', `/supplier-requests/${randomUUID()}/cancel`],
      ['get', '/me/supplier'],
      ['post', '/supplier-invitations/accept', { token: 'x' }],
      ['post', '/supplier-invitations/reject', { token: 'x' }],
    ];
    for (const [method, path, body] of forbidden) {
      const res = await professional.req(method as 'get', path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
    }
  });

  it('Datos incompletos o especialidad inválida: tipo de cuenta y especialidad según el tipo', async () => {
    const { accountType: _a, ...noType } = registrationBody();
    const missingType = await register(noType).expect(400);
    expect(Object.keys(missingType.body.fields)).toEqual(['accountType']);

    const badType = await register(
      registrationBody({ accountType: 'ADMIN' }),
    ).expect(400);
    expect(Object.keys(badType.body.fields)).toEqual(['accountType']);

    // PROFESSIONAL: the specialty is required and must belong to the catalog.
    const noSpecialty = await register(
      registrationBody({ specialty: null }),
    ).expect(400);
    expect(Object.keys(noSpecialty.body.fields)).toEqual(['specialty']);
    const badSpecialty = await register(
      registrationBody({ specialty: 'Cardiología' }),
    ).expect(400);
    expect(Object.keys(badSpecialty.body.fields)).toEqual(['specialty']);

    // SUPPLIER: must not send one.
    const supplierWithSpecialty = await register(
      registrationBody({ accountType: 'SUPPLIER', specialty: 'ORTHODONTICS' }),
    ).expect(400);
    expect(Object.keys(supplierWithSpecialty.body.fields)).toEqual([
      'specialty',
    ]);
    expect(await t.prisma.user.count()).toBe(0);
    expect(t.mailer.outbox).toHaveLength(0);
  });

  it('Email ya registrado: un proveedor no puede pisar una cuenta existente con otro tipo', async () => {
    const professional = await signedInUser(t);
    const res = await register(
      registrationBody({
        email: professional.email,
        accountType: 'SUPPLIER',
        specialty: null,
      }),
    ).expect(202);
    expect(res.body).toEqual({ message: 'Revisa tu correo para continuar' });
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: professional.userId },
    });
    expect(user.accountType).toBe('PROFESSIONAL');
    expect(await t.prisma.user.count()).toBe(1);
  });
});

describe('HU-007 Tipo de cuenta inmutable', () => {
  it('Tipo de cuenta inmutable: el titular no puede cambiarlo', async () => {
    const professional = await signedInUser(t);
    const res = await professional
      .req('put', `/users/${professional.userId}/profile`, {
        accountType: 'SUPPLIER',
      })
      .expect(409);
    expect(res.body.code).toBe('ACCOUNT_TYPE_IMMUTABLE');
    expect(
      (
        await t.prisma.user.findUniqueOrThrow({
          where: { id: professional.userId },
        })
      ).accountType,
    ).toBe('PROFESSIONAL');

    const supplier = await supplierUser(t);
    const other = await supplier
      .req('put', `/users/${supplier.userId}/profile`, {
        accountType: 'PROFESSIONAL',
        specialty: 'OTHER',
      })
      .expect(409);
    expect(other.body.code).toBe('ACCOUNT_TYPE_IMMUTABLE');
    const row = await t.prisma.user.findUniqueOrThrow({
      where: { id: supplier.userId },
    });
    expect(row).toMatchObject({ accountType: 'SUPPLIER', specialty: null });
  });

  it('Tipo de cuenta inmutable: repetir el mismo tipo no cambia nada y un proveedor no recibe especialidad', async () => {
    const supplier = await supplierUser(t);
    await supplier
      .req('put', `/users/${supplier.userId}/profile`, {
        accountType: 'SUPPLIER',
        name: 'Nombre Nuevo',
      })
      .expect(200);
    const withSpecialty = await supplier
      .req('put', `/users/${supplier.userId}/profile`, {
        specialty: 'ENDODONTICS',
      })
      .expect(400);
    expect(Object.keys(withSpecialty.body.fields)).toEqual(['specialty']);
    expect(
      (
        await t.prisma.user.findUniqueOrThrow({
          where: { id: supplier.userId },
        })
      ).specialty,
    ).toBeNull();
  });

  it('Tipo de cuenta inmutable: la base de datos lo impide aunque se salte la API', async () => {
    const professional = await signedInUser(t);
    await expect(
      t.prisma.user.update({
        where: { id: professional.userId },
        data: { accountType: 'SUPPLIER', specialty: null },
      }),
    ).rejects.toThrow();
    // A SUPPLIER can never carry a specialty either.
    const supplier = await supplierUser(t);
    await expect(
      t.prisma.user.update({
        where: { id: supplier.userId },
        data: { specialty: 'OTHER' },
      }),
    ).rejects.toThrow();
    expect(
      (
        await t.prisma.user.findUniqueOrThrow({
          where: { id: professional.userId },
        })
      ).accountType,
    ).toBe('PROFESSIONAL');
  });
});

describe('HU-012 Crear clínica (tipos de cuenta)', () => {
  it('Cuenta de proveedor: el backend lo rechaza sin crear nada', async () => {
    const supplier = await supplierUser(t);
    const res = await supplier
      .req('post', '/clinics', { name: 'Clínica de proveedor' })
      .expect(403);
    expect(res.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
    expect(await t.prisma.clinic.count()).toBe(0);
    expect(await t.prisma.clinicMembership.count()).toBe(0);
  });
});

describe('HU-013 Invitaciones (tipos de cuenta)', () => {
  it('Invitación a una cuenta de proveedor: se rechaza y sigue pendiente', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const supplier = await supplierUser(t);
    const { token, invitationId } = await inviteByEmail(
      t,
      admin,
      clinicId,
      supplier.email,
    );

    const accept = await supplier
      .req('post', '/invitations/accept', { token })
      .expect(403);
    expect(accept.body).toMatchObject({
      code: 'ACCOUNT_TYPE_NOT_ALLOWED',
      message: 'Solo las cuentas de profesional pueden unirse a una clínica.',
    });
    await supplier.req('post', '/invitations/reject', { token }).expect(403);

    expect(
      await t.prisma.clinicMembership.count({
        where: { userId: supplier.userId },
      }),
    ).toBe(0);
    const row = await t.prisma.clinicInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(row.status).toBe('PENDING');
    // The invitation is still usable by a professional account with that email.
    const stillValid = await t
      .http()
      .post('/invitations/lookup')
      .send({ token })
      .expect(200);
    expect(stillValid.body.valid).toBe(true);
  });

  it('Aceptar con la cuenta correcta: un profesional sigue pudiendo unirse', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const member = await signedInUser(t);
    await addMember(t, admin, clinicId, member);
    expect(await t.prisma.clinicMembership.count({ where: { clinicId } })).toBe(
      2,
    );
  });
});

describe('HU-008 Google OIDC (tipos de cuenta)', () => {
  it('Primer ingreso con Google: elige el tipo PROFESSIONAL con su especialidad', async () => {
    await withGoogleApp(async (g, mock) => {
      const google = await googleSignInIncomplete(g, mock, uniqueEmail('gp'));
      const fresh = await g.prisma.user.findUniqueOrThrow({
        where: { id: google.userId },
      });
      expect(fresh).toMatchObject({ accountType: null, specialty: null });

      // Until the type is chosen, only the profile can be completed.
      const blocked = await google.req('get', '/clinics').expect(403);
      expect(blocked.body.code).toBe('PROFILE_INCOMPLETE');
      const me = await google.req('get', '/me').expect(200);
      expect(me.body.user).toMatchObject({
        accountType: null,
        profileComplete: false,
      });

      // PROFESSIONAL needs its specialty in the same step.
      const noSpecialty = await google
        .req('put', `/users/${google.userId}/profile`, {
          accountType: 'PROFESSIONAL',
        })
        .expect(400);
      expect(Object.keys(noSpecialty.body.fields)).toEqual(['specialty']);
      // A specialty alone, without a type, is not enough either.
      const noType = await google
        .req('put', `/users/${google.userId}/profile`, {
          specialty: 'ENDODONTICS',
        })
        .expect(400);
      expect(Object.keys(noType.body.fields)).toEqual(['accountType']);

      const done = await google
        .req('put', `/users/${google.userId}/profile`, {
          accountType: 'PROFESSIONAL',
          specialty: 'ENDODONTICS',
        })
        .expect(200);
      expect(done.body.user).toMatchObject({
        accountType: 'PROFESSIONAL',
        specialty: 'ENDODONTICS',
        profileComplete: true,
      });
      await google.req('get', '/clinics').expect(200);
      // From here on the type is immutable.
      await google
        .req('put', `/users/${google.userId}/profile`, {
          accountType: 'SUPPLIER',
        })
        .expect(409);
    });
  });

  it('Primer ingreso con Google: elige el tipo SUPPLIER sin especialidad', async () => {
    await withGoogleApp(async (g, mock) => {
      const google = await googleSignInIncomplete(g, mock, uniqueEmail('gs'));
      const withSpecialty = await google
        .req('put', `/users/${google.userId}/profile`, {
          accountType: 'SUPPLIER',
          specialty: 'ENDODONTICS',
        })
        .expect(400);
      expect(Object.keys(withSpecialty.body.fields)).toEqual(['specialty']);
      expect(
        (
          await g.prisma.user.findUniqueOrThrow({
            where: { id: google.userId },
          })
        ).accountType,
      ).toBeNull();

      const done = await google
        .req('put', `/users/${google.userId}/profile`, {
          accountType: 'SUPPLIER',
        })
        .expect(200);
      expect(done.body.user).toMatchObject({
        accountType: 'SUPPLIER',
        specialty: null,
        profileComplete: true,
      });
      // It can use the supplier side right away and never the professional one.
      await google.req('get', '/supplier-requests/mine').expect(200);
      const clinics = await google.req('get', '/clinics').expect(403);
      expect(clinics.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
    });
  });

  it('Primer ingreso con Google: dos elecciones simultáneas dejan un solo tipo', async () => {
    await withGoogleApp(async (g, mock) => {
      const google = await googleSignInIncomplete(g, mock, uniqueEmail('gr'));
      const [asSupplier, asProfessional] = await Promise.all([
        google.req('put', `/users/${google.userId}/profile`, {
          accountType: 'SUPPLIER',
        }),
        google.req('put', `/users/${google.userId}/profile`, {
          accountType: 'PROFESSIONAL',
          specialty: 'OTHER',
        }),
      ]);
      expect(
        [asSupplier.status, asProfessional.status].sort((x, y) => x - y),
      ).toEqual([200, 409]);
      const row = await g.prisma.user.findUniqueOrThrow({
        where: { id: google.userId },
      });
      expect(
        row.accountType === 'SUPPLIER'
          ? row.specialty === null
          : row.specialty === 'OTHER',
      ).toBe(true);
    });
  });
});

describe('Un proveedor puede iniciar sesión con contraseña igual que un profesional', () => {
  it('login devuelve el tipo de cuenta', async () => {
    const supplier = await supplierUser(t);
    const res = await t
      .http()
      .post('/auth/login')
      .send({ email: supplier.email, password: STRONG_PASSWORD })
      .expect(200);
    expect(res.body.user).toMatchObject({
      accountType: 'SUPPLIER',
      profileComplete: true,
    });
  });
});
