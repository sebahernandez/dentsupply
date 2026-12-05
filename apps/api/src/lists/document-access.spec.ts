import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

const read = (path: string) => readFileSync(path, 'utf8');
const rel = (path: string) => relative(SRC, path).split(sep).join('/');

describe('HU-060 Documentos originales: solo vía API con verificación del dueño', () => {
  it('el único código de la API que firma un enlace de descarga es la descarga de la lista del dueño', () => {
    const users = sourceFiles(SRC)
      .filter((file) =>
        /signedDownloadUrl|getSignedUrl|presign/i.test(read(file)),
      )
      .map(rel);
    expect(users).toEqual(['lists/application/lists.service.ts']);
  });

  it('esa descarga busca la lista por dueño antes de firmar nada (404 si no es suyo)', () => {
    const source = read(join(SRC, 'lists/application/lists.service.ts'));
    const body = source.slice(source.indexOf('async downloadLink('));
    const lookup = body.indexOf('findFirst');
    const signing = body.indexOf('signedDownloadUrl');
    expect(lookup).toBeGreaterThan(-1);
    expect(lookup).toBeLessThan(signing);
    expect(body.slice(lookup, signing)).toMatch(/ownerId/);
    expect(body.slice(lookup, signing)).toMatch(/NotFoundException/);
  });

  it('ningún controlador de proveedor ni de staff lee documentos, cargas ni bucket', () => {
    const offenders = sourceFiles(SRC)
      .filter((file) =>
        /\/(suppliers|sources|catalog-review|integrations)\//.test(file),
      )
      .filter((file) =>
        /ObjectStorage|OBJECT_STORAGE|storageKey|productList|ProductList/.test(
          read(file),
        ),
      )
      .map(rel);
    expect(offenders).toEqual([]);
  });
});
