import { describe, expect, it } from 'vitest';
import { loadSmtpConfig } from './smtp-mailer.js';

describe('loadSmtpConfig', () => {
  it('usa Mailpit local por defecto fuera de producción', () => {
    expect(loadSmtpConfig({ NODE_ENV: 'development' })).toEqual({
      host: '127.0.0.1',
      port: 1025,
      from: 'DentSupply <no-reply@dentsupply.local>',
      secure: false,
      user: undefined,
      pass: undefined,
    });
  });

  it('lee las mismas variables que la API', () => {
    expect(
      loadSmtpConfig({
        SMTP_HOST: 'smtp.example.test',
        SMTP_PORT: '465',
        MAIL_FROM: 'DentSupply <hola@example.test>',
        SMTP_SECURE: 'true',
        SMTP_USER: 'u',
        SMTP_PASS: 'p',
      }),
    ).toMatchObject({
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      user: 'u',
      pass: 'p',
    });
  });

  it('en producción exige el servidor y el remitente', () => {
    expect(() => loadSmtpConfig({ NODE_ENV: 'production' })).toThrow(
      'SMTP_HOST is not set',
    );
  });
});
