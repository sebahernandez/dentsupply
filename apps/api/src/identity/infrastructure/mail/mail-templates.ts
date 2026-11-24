// User-facing email copy (Spanish: the product serves Chile). Links always
// point to the web app origin; the token travels only in the link.

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function render(
  subject: string,
  paragraphs: string[],
  action?: { label: string; link: string },
): RenderedMail {
  const text = [
    ...paragraphs,
    ...(action ? [`${action.label}: ${action.link}`] : []),
    'Equipo DentSupply',
  ].join('\n\n');
  const html = [
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    ...(action
      ? [
          `<p><a href="${escapeHtml(action.link)}">${escapeHtml(action.label)}</a></p>`,
        ]
      : []),
    '<p>Equipo DentSupply</p>',
  ].join('\n');
  return { subject, text, html };
}

const CLINIC_ROLE_LABELS = {
  ADMIN: 'administrador',
  MEMBER: 'miembro',
} as const;

const SUPPLIER_ROLE_LABELS = {
  OWNER: 'propietario (OWNER)',
  MANAGER: 'gestor (MANAGER)',
  VIEWER: 'solo lectura (VIEWER)',
} as const;

export const mailTemplates = {
  supplierRequestSubmitted: (input: {
    legalName: string;
    rut: string;
    link: string;
  }) =>
    render(
      `Nueva solicitud de proveedor: ${input.legalName}`,
      [
        `Una cuenta de proveedor envió una solicitud para "${input.legalName}" (RUT ${input.rut}).`,
        'Revísala en la cola de solicitudes de proveedor.',
      ],
      { label: 'Abrir la cola', link: input.link },
    ),

  supplierRequestApproved: (input: { legalName: string; link: string }) =>
    render(
      'Tu solicitud de proveedor fue aprobada',
      [
        `La solicitud de "${input.legalName}" fue aprobada y tu cuenta quedó como propietario (OWNER) del proveedor.`,
        'Tu suscripción aún no está activa: el panel y las integraciones se habilitan cuando el equipo de DentSupply registre tu período de suscripción.',
      ],
      { label: 'Ir a mi cuenta', link: input.link },
    ),

  supplierRequestRejected: (input: { legalName: string; reason: string }) =>
    render('Tu solicitud de proveedor no fue aprobada', [
      `La solicitud de "${input.legalName}" no fue aprobada.`,
      `Motivo: ${input.reason}`,
      'Puedes enviar una nueva solicitud cuando quieras.',
    ]),

  supplierInvitation: (
    supplierName: string,
    role: keyof typeof SUPPLIER_ROLE_LABELS,
    link: string,
  ) =>
    render(
      `Te invitaron al proveedor ${supplierName} en DentSupply`,
      [
        `Te invitaron a unirte al proveedor "${supplierName}" como ${SUPPLIER_ROLE_LABELS[role]}.`,
        'Abre el siguiente enlace con la cuenta de proveedor de este correo. Es de un solo uso y vence en 7 días. Una cuenta de proveedor solo puede pertenecer a un proveedor.',
        'Si no esperabas esta invitación, ignora este mensaje.',
      ],
      { label: 'Ver invitación', link },
    ),

  clinicInvitation: (
    clinicName: string,
    role: keyof typeof CLINIC_ROLE_LABELS,
    link: string,
  ) =>
    render(
      `Te invitaron a la clínica ${clinicName} en DentSupply`,
      [
        `Te invitaron a unirte a la clínica "${clinicName}" como ${CLINIC_ROLE_LABELS[role]}.`,
        'Abre el siguiente enlace con la cuenta de este correo. Es de un solo uso y vence en 7 días. Si aún no tienes cuenta, podrás registrarte primero.',
        'Unirte a una clínica no da acceso a tus búsquedas, listas, documentos ni RFQ a otros miembros, ni te da acceso a los de ellos.',
        'Si no esperabas esta invitación, ignora este mensaje.',
      ],
      { label: 'Ver invitación', link },
    ),

  verifyEmail: (link: string) =>
    render(
      'Confirma tu correo en DentSupply',
      [
        'Recibimos una solicitud de registro con este correo.',
        'Confirma tu correo con el siguiente enlace. Es de un solo uso y vence en 24 horas.',
        'Si no fuiste tú, ignora este mensaje.',
      ],
      { label: 'Confirmar correo', link },
    ),

  passwordReset: (link: string) =>
    render(
      'Restablece tu contraseña de DentSupply',
      [
        'Recibimos una solicitud para restablecer tu contraseña.',
        'Usa el siguiente enlace. Es de un solo uso y vence en 1 hora.',
        'Si no fuiste tú, ignora este mensaje: tu contraseña no cambiará.',
      ],
      { label: 'Restablecer contraseña', link },
    ),

  createPassword: (link: string) =>
    render(
      'Crea una contraseña para tu cuenta de DentSupply',
      [
        'Solicitaste crear una contraseña para tu cuenta, que hoy ingresa con Google.',
        'Usa el siguiente enlace. Es de un solo uso y vence en 1 hora.',
        'Si no fuiste tú, ignora este mensaje.',
      ],
      { label: 'Crear contraseña', link },
    ),

  passwordChanged: () =>
    render('Tu contraseña de DentSupply fue cambiada', [
      'La contraseña de tu cuenta acaba de cambiar y se cerraron todas tus sesiones activas.',
      'Si no fuiste tú, restablece tu contraseña de inmediato y contáctanos.',
    ]),

  googleSignInNotice: () =>
    render('Tu cuenta de DentSupply ingresa con Google', [
      'Alguien solicitó restablecer la contraseña de esta cuenta, pero tu cuenta no tiene contraseña: ingresa con Google.',
      'Usa el botón "Continuar con Google" para entrar. Si quieres, puedes crear una contraseña desde tu perfil.',
      'Si no fuiste tú, puedes ignorar este mensaje.',
    ]),

  emailChangeConfirmation: (link: string) =>
    render(
      'Confirma tu nuevo correo en DentSupply',
      [
        'Solicitaron usar este correo como email de una cuenta de DentSupply.',
        'Confírmalo con el siguiente enlace. Es de un solo uso y vence en 24 horas.',
        'Si no fuiste tú, ignora este mensaje.',
      ],
      { label: 'Confirmar nuevo correo', link },
    ),

  emailChangeRequestedNotice: (newEmail: string) =>
    render('Solicitud de cambio de correo en DentSupply', [
      `Se solicitó cambiar el correo de tu cuenta a ${newEmail}.`,
      'Tu correo actual seguirá vigente hasta que se confirme el nuevo.',
      'Si no fuiste tú, cambia tu contraseña de inmediato.',
    ]),

  emailChangedNotice: (newEmail: string) =>
    render('El correo de tu cuenta DentSupply fue cambiado', [
      `El correo de tu cuenta ahora es ${newEmail}.`,
      'Si no fuiste tú, contáctanos de inmediato.',
    ]),
};
