import { describe, expect, it } from 'vitest';
import { IngestionFailure, extractList } from '../src/index.js';
import { FakeOcr, buildXlsx } from './support/builders.js';

/** Rewrites the declared uncompressed size of the entry `name` in a ZIP. */
function lieAboutSize(zip: Uint8Array, name: string, declared: number) {
  const out = new Uint8Array(zip);
  const view = new DataView(out.buffer);
  const text = new TextDecoder('latin1').decode(out);
  for (const [signature, offset] of [
    ['PK\x03\x04', 22], // local header: uncompressed size at +22
    ['PK\x01\x02', 24], // central directory: uncompressed size at +24
  ] as const) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(signature, from);
      if (at < 0) break;
      const nameLength = view.getUint16(
        at + (signature === 'PK\x03\x04' ? 26 : 28),
        true,
      );
      const nameStart = at + (signature === 'PK\x03\x04' ? 30 : 46);
      if (text.slice(nameStart, nameStart + nameLength) === name) {
        view.setUint32(at + offset, declared, true);
      }
      from = at + 4;
    }
  }
  return out;
}

describe('HU-016 un ZIP que miente sobre su tamaño descomprimido', () => {
  it('no logra inflar más de lo declarado: se informa como dañado, sin agotar memoria', async () => {
    const real = buildXlsx(
      [
        {
          name: 'H',
          rows: [
            ['Producto', 'Cantidad'],
            ['A', 1],
          ],
        },
      ],
      {
        extraEntries: { 'xl/media/bomb.bin': new Uint8Array(60 * 1024 * 1024) },
      },
    );
    const liar = lieAboutSize(real, 'xl/media/bomb.bin', 10);
    const before = process.memoryUsage().rss;
    let code = 'none';
    try {
      await extractList(
        { format: 'XLSX', bytes: liar },
        {
          ocr: new FakeOcr(),
          pdf: { open: () => Promise.reject(new Error('x')) },
        },
      );
    } catch (error) {
      if (error instanceof IngestionFailure) code = error.code;
    }
    // Either the declared size is trusted and the unused entry is never
    // inflated (the workbook is fine), or the zip is refused: never a bomb.
    expect(['none', 'FILE_CORRUPT', 'SPREADSHEET_TOO_LARGE']).toContain(code);
    expect(process.memoryUsage().rss - before).toBeLessThan(200 * 1024 * 1024);
  });

  it('una hoja de cálculo que miente sobre su propio tamaño tampoco se infla de más', async () => {
    const big = new Uint8Array(60 * 1024 * 1024).fill(32);
    const sheetPath = 'xl/worksheets/sheet1.xml';
    const base = buildXlsx(
      [
        {
          name: 'H',
          rows: [
            ['Producto', 'Cantidad'],
            ['A', 1],
          ],
        },
      ],
      { extraEntries: { [sheetPath]: big } },
    );
    const liar = lieAboutSize(base, sheetPath, 1000);
    const before = process.memoryUsage().rss;
    let code = 'none';
    try {
      await extractList(
        { format: 'XLSX', bytes: liar },
        {
          ocr: new FakeOcr(),
          pdf: { open: () => Promise.reject(new Error('x')) },
        },
      );
    } catch (error) {
      if (error instanceof IngestionFailure) code = error.code;
    }
    expect(['none', 'FILE_CORRUPT', 'NO_ITEMS_FOUND']).toContain(code);
    expect(process.memoryUsage().rss - before).toBeLessThan(200 * 1024 * 1024);
  });
});
