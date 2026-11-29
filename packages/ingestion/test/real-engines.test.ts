import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  PdfJsReader,
  TesseractOcrEngine,
  extractList,
  probePdf,
  type ExtractedItem,
} from '../src/index.js';
import { buildScannedPdf, buildTextPdf } from './support/builders.js';

/**
 * Real engines, no fakes: Tesseract (WASM, Spanish model from node_modules)
 * and pdf.js. They need no system binary and no network, so these tests run
 * everywhere the dependencies install.
 */
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

const ocr = new TesseractOcrEngine();
const pdf = new PdfJsReader();
afterAll(() => ocr.close());

const reasons = (item: ExtractedItem) =>
  item.reasons.filter((r) => r.status === 'OPEN').map((r) => r.code);

describe('OCR local real (Tesseract, español)', () => {
  it.each([
    ['PNG', 'lista-ocr.png'],
    ['JPG', 'lista-ocr.jpg'],
    ['WEBP', 'lista-ocr.webp'],
  ] as const)(
    'lee una foto %s y extrae cantidad y líneas',
    async (format, name) => {
      const { items } = await extractList(
        { format, bytes: fixture(name) },
        { ocr, pdf },
      );
      expect(items.map((i) => i.description)).toEqual([
        'guantes de nitrilo talla M',
        'Anestesia lidocaina 2%',
        'Resina compuesta A2 jeringa 4 g',
        'Alcohol gel 500 ml',
      ]);
      expect(items[0]?.quantity).toBe('3');
      expect(items[1]).toMatchObject({ quantity: '5', unit: 'caja' });
      expect(items[2]?.quantity).toBeNull();
      expect(items[0]?.evidence.location).toMatchObject({
        type: 'OCR',
        page: 1,
        pageWidth: 1000,
      });
    },
  );

  it('marca como dudosas las lecturas con palabras de baja confianza', async () => {
    const { items } = await extractList(
      { format: 'PNG', bytes: fixture('lista-borrosa.png') },
      { ocr, pdf },
    );
    expect(items.length).toBeGreaterThan(0);
    const doubtful = items.filter((i) =>
      reasons(i).includes('LOW_OCR_CONFIDENCE'),
    );
    expect(doubtful.length).toBeGreaterThan(0);
    const words = doubtful[0]?.reasons.find(
      (r) => r.code === 'LOW_OCR_CONFIDENCE',
    )?.detail?.words;
    expect(words?.every((w) => w.confidence < 80)).toBe(true);
  });

  it('un PDF escaneado (solo imágenes) se rasteriza y se lee con OCR', async () => {
    const bytes = await buildScannedPdf([
      fixture('lista-ocr.png'),
      fixture('lista-ocr.png'),
    ]);
    const { items, warnings } = await extractList(
      { format: 'PDF', bytes },
      { ocr, pdf },
    );
    expect(warnings).toEqual([]);
    expect(items).toHaveLength(8);
    expect(items[0]?.quantity).toBe('3');
    expect(items[4]?.evidence.location).toMatchObject({ type: 'OCR', page: 2 });
  });
});

describe('PDF con texto (pdf.js real)', () => {
  it('lee el texto seleccionable de cada página, línea por línea', async () => {
    const bytes = await buildTextPdf([
      ['3 x guantes nitrilo M', 'Alcohol gel 500 ml - 2 unidades'],
      ['Mascarillas quirurgicas - 1 caja'],
    ]);
    const { items } = await extractList({ format: 'PDF', bytes }, { ocr, pdf });
    expect(items.map((i) => [i.description, i.quantity])).toEqual([
      ['guantes nitrilo M', '3'],
      ['Alcohol gel 500 ml', '2'],
      ['Mascarillas quirurgicas', '1'],
    ]);
    expect(items[2]?.evidence.location).toEqual({
      type: 'LINE',
      line: 1,
      page: 2,
    });
  });

  it('detecta un PDF protegido con contraseña al subirlo y al procesarlo', async () => {
    const bytes = fixture('protegido.pdf');
    expect(await probePdf(pdf, bytes)).toEqual({ encrypted: true });
    await expect(
      extractList({ format: 'PDF', bytes }, { ocr, pdf }),
    ).rejects.toMatchObject({ code: 'FILE_PROTECTED' });
  });

  it('un PDF válido no se considera protegido', async () => {
    const bytes = await buildTextPdf([['x - 1']]);
    expect(await probePdf(pdf, bytes)).toEqual({ encrypted: false });
  });

  it('un PDF truncado se informa como dañado', async () => {
    const bytes = await buildTextPdf([['x - 1']]);
    await expect(
      extractList(
        {
          format: 'PDF',
          bytes: bytes.subarray(0, Math.floor(bytes.length / 3)),
        },
        { ocr, pdf },
      ),
    ).rejects.toMatchObject({ code: 'FILE_CORRUPT' });
  });
});
