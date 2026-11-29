import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ObjectNotFoundError,
  S3ObjectStorage,
  loadS3StorageConfig,
  type S3StorageConfig,
} from '../src/index.js';

const config: S3StorageConfig = {
  endpoint: process.env.S3_TEST_ENDPOINT ?? 'http://localhost:9000',
  region: 'us-east-1',
  bucket: `test-${randomUUID().slice(0, 8)}`,
  accessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'dentsupply',
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'dentsupply-secret',
  forcePathStyle: true,
  autoCreateBucket: true,
};

describe('Almacenamiento S3: enlaces firmados (sin red)', () => {
  const storage = new S3ObjectStorage({
    ...config,
    publicEndpoint: 'https://archivos.example.test',
  });

  it('el enlace vence a los 5 minutos y se firma contra el origen público', async () => {
    const url = new URL(
      await storage.signedDownloadUrl('lists/u/l/original', {
        expiresInSeconds: 300,
        filename: 'pedido ñandú.csv',
        contentType: 'text/csv',
      }),
    );
    expect(url.origin).toBe('https://archivos.example.test');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('response-content-disposition')).toContain(
      'attachment',
    );
  });

  it('exige las variables de almacenamiento', () => {
    expect(() => loadS3StorageConfig({})).toThrow(/S3_BUCKET/);
    expect(
      loadS3StorageConfig({
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
        S3_FORCE_PATH_STYLE: 'true',
      }),
    ).toMatchObject({ bucket: 'b', region: 'us-east-1', forcePathStyle: true });
  });
});

/** Real S3-compatible server (RustFS from docker compose): skipped if absent. */
const reachable = await fetch(`${config.endpoint}/health`, {
  signal: AbortSignal.timeout(1500),
})
  .then((response) => response.ok)
  .catch(() => false);

describe.skipIf(!reachable)(
  `Almacenamiento S3 real (${config.endpoint}) — se omite si el servidor del docker-compose no está levantado`,
  () => {
    const storage = new S3ObjectStorage(config);
    beforeAll(async () => {
      await storage.ensureBucket();
    });

    it('guarda, lee, firma una descarga que funciona y borra (idempotente)', async () => {
      const key = `lists/${randomUUID()}/original`;
      const bytes = new TextEncoder().encode('Producto,Cantidad\nGuantes,3\n');
      await storage.put(key, bytes, 'text/csv');
      expect(Buffer.from(await storage.get(key)).toString()).toContain(
        'Guantes',
      );

      const url = await storage.signedDownloadUrl(key, {
        expiresInSeconds: 300,
        filename: 'pedido.csv',
      });
      const downloaded = await fetch(url);
      expect(downloaded.status).toBe(200);
      expect(downloaded.headers.get('content-disposition')).toContain(
        'attachment',
      );
      expect(await downloaded.text()).toContain('Guantes');

      // Sin firma, el objeto no es accesible.
      const anonymous = await fetch(
        `${config.endpoint}/${config.bucket}/${key}`,
      );
      expect(anonymous.status).toBeGreaterThanOrEqual(400);

      await storage.delete(key);
      await storage.delete(key);
      await expect(storage.get(key)).rejects.toBeInstanceOf(
        ObjectNotFoundError,
      );
    });
  },
);
