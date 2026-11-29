import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  IngestionFailure,
  MAX_ITEMS,
  extractList,
  type ExtractedItem,
  type ItemReason,
} from '../src/index.js';
import {
  FakeOcr,
  buildXlsx,
  fakePdf,
  latin1,
  noPdf,
  ocrLine,
  page,
  utf8,
} from './support/builders.js';

const deps = (ocr = new FakeOcr(), pdf = noPdf) => ({ ocr, pdf });

const codes = (item: ExtractedItem): string[] =>
  item.reasons.filter((r) => r.status === 'OPEN').map((r) => r.code);
const has = (item: ExtractedItem, code: string) => codes(item).includes(code);

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof IngestionFailure) return error.code;
    throw error;
  }
  throw new Error('expected an IngestionFailure');
}

describe('HU-018 Planilla con encabezados', () => {
  it('cada fila con datos es un ítem con los campos de sus columnas (XLSX)', async () => {
    const bytes = buildXlsx([
      {
        name: 'Pedido',
        rows: [
          ['Producto', 'Descripción', 'Cantidad', 'Unidad', 'Marca', 'Código'],
          ['Guantes', 'nitrilo talla M', 3, 'cajas', 'Ansell', 'G-100'],
          ['Resina', 'compuesta A2', 2, null, null, null],
        ],
      },
    ]);
    const { items } = await extractList({ format: 'XLSX', bytes }, deps());
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      description: 'Guantes nitrilo talla M',
      quantity: '3',
      unit: 'caja',
      brand: 'Ansell',
      code: 'G-100',
    });
    expect(items[1]).toMatchObject({
      description: 'Resina compuesta A2',
      quantity: '2',
      unit: null,
      brand: null,
      code: null,
    });
  });

  it.each([
    ['PRODUCTO', 'CANT.', 'U.M.', 'MARCA', 'COD'],
    [
      'Artículo',
      'Cantidad solicitada',
      'Unidad de medida',
      'Fabricante',
      'SKU',
    ],
    ['  nombre producto ', 'qty', 'unidad', 'marca', 'Referencia'],
  ])('reconoce sinónimos y variaciones de escritura: %s', async (...header) => {
    const bytes = buildXlsx([
      {
        name: 'Hoja1',
        rows: [header, ['Guantes nitrilo', 4, 'caja', 'Ansell', 'G1']],
      },
    ]);
    const { items } = await extractList({ format: 'XLSX', bytes }, deps());
    expect(items[0]).toMatchObject({
      description: 'Guantes nitrilo',
      quantity: '4',
      unit: 'caja',
      brand: 'Ansell',
      code: 'G1',
    });
  });

  it('procesa la primera hoja con encabezados reconocibles e informa las ignoradas', async () => {
    const bytes = buildXlsx([
      { name: 'Portada', rows: [['Clínica Sonrisa'], ['Pedido de marzo']] },
      {
        name: 'Insumos',
        rows: [
          ['Producto', 'Cantidad'],
          ['Guantes', 3],
        ],
      },
      {
        name: 'Otra',
        rows: [
          ['Producto', 'Cantidad'],
          ['Mascarillas', 5],
        ],
      },
    ]);
    const { items, notices } = await extractList(
      { format: 'XLSX', bytes },
      deps(),
    );
    expect(items.map((i) => i.description)).toEqual(['Guantes']);
    expect(notices).toEqual([
      {
        code: 'SHEET_IGNORED',
        sheet: 'Portada',
        reason: 'NO_RECOGNIZABLE_HEADERS',
      },
      {
        code: 'SHEET_IGNORED',
        sheet: 'Otra',
        reason: 'NOT_FIRST_RECOGNIZABLE_SHEET',
      },
    ]);
  });

  it('también lee CSV con encabezados', async () => {
    const csv = 'Producto,Cantidad,Unidad\nGuantes nitrilo M,3,cajas\n';
    const { items } = await extractList(
      { format: 'CSV', bytes: utf8(csv) },
      deps(),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      description: 'Guantes nitrilo M',
      quantity: '3',
      unit: 'caja',
    });
  });

  it('las filas sobre el encabezado se conservan como «Probablemente no es un ítem»', async () => {
    const bytes = buildXlsx([
      {
        name: 'Hoja1',
        rows: [
          ['Clínica Sonrisa - Pedido'],
          ['Producto', 'Cantidad'],
          ['Guantes', 3],
        ],
      },
    ]);
    const { items } = await extractList({ format: 'XLSX', bytes }, deps());
    expect(items).toHaveLength(2);
    expect(has(items[0] as ExtractedItem, 'NOT_AN_ITEM')).toBe(true);
    expect(items[1]?.description).toBe('Guantes');
  });
});

describe('HU-018 Planilla sin encabezados reconocibles', () => {
  it('cada fila se conserva completa, sin campos, y queda señalada', async () => {
    const bytes = buildXlsx([
      {
        name: 'Hoja1',
        rows: [
          ['Guantes nitrilo', 3, 'xx'],
          ['Resina A2', 2, 'yy'],
        ],
      },
    ]);
    const { items } = await extractList({ format: 'XLSX', bytes }, deps());
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      description: 'Guantes nitrilo 3 xx',
      quantity: null,
      unit: null,
      brand: null,
      code: null,
    });
    expect(codes(items[0] as ExtractedItem)).toEqual(['UNRECOGNIZED_ROW']);
    expect(items[0]?.evidence.rawText).toBe('Guantes nitrilo | 3 | xx');
  });
});

describe('HU-018 Formato de CSV', () => {
  it.each([
    [',', 'Producto,Cantidad\nGuantes,3\nResina,2'],
    [';', 'Producto;Cantidad\nGuantes;3\nResina;2'],
    ['tab', 'Producto\tCantidad\nGuantes\t3\nResina\t2'],
  ])('detecta el separador %s', async (_name, csv) => {
    const { items } = await extractList(
      { format: 'CSV', bytes: utf8(csv) },
      deps(),
    );
    expect(items.map((i) => [i.description, i.quantity])).toEqual([
      ['Guantes', '3'],
      ['Resina', '2'],
    ]);
  });

  it('decimales con coma en un CSV separado por punto y coma no confunden el separador', async () => {
    const csv = 'Producto;Cantidad\nAlcohol gel;0,5\nGuantes;2,5\n';
    const { items } = await extractList(
      { format: 'CSV', bytes: utf8(csv) },
      deps(),
    );
    expect(items.map((i) => i.quantity)).toEqual(['0.5', '2.5']);
  });

  it('lee Latin-1 sin alterar acentos ni la ñ', async () => {
    const csv = 'Producto;Cantidad\nAnestesia lidocaína niños;3\nPeñón ácido;1';
    const { items } = await extractList(
      { format: 'CSV', bytes: latin1(csv) },
      deps(),
    );
    expect(items.map((i) => i.description)).toEqual([
      'Anestesia lidocaína niños',
      'Peñón ácido',
    ]);
  });

  it('lee UTF-8 (con BOM) sin alterar acentos ni la ñ', async () => {
    const csv = '﻿Producto;Cantidad\nAnestesia lidocaína niños;3';
    const { items } = await extractList(
      { format: 'CSV', bytes: utf8(csv) },
      deps(),
    );
    expect(items[0]?.description).toBe('Anestesia lidocaína niños');
  });

  it('respeta campos entre comillas con el separador dentro', async () => {
    const csv = 'Producto,Cantidad\n"Guantes, nitrilo ""M""",3';
    const { items } = await extractList(
      { format: 'CSV', bytes: utf8(csv) },
      deps(),
    );
    expect(items[0]?.description).toBe('Guantes, nitrilo "M"');
  });
});

describe('HU-018 Texto pegado y PDF con texto', () => {
  const text = [
    '3 x guantes nitrilo M',
    'guantes nitrilo M - 3 cajas',
    '',
    'Resina compuesta A2 jeringa 4 g',
  ].join('\n');

  it('cada línea con contenido es un ítem y reconoce la cantidad cuando es clara', async () => {
    const { items } = await extractList(
      { format: 'TEXT', bytes: utf8(text) },
      deps(),
    );
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      description: 'guantes nitrilo M',
      quantity: '3',
    });
    expect(items[1]).toMatchObject({
      description: 'guantes nitrilo M',
      quantity: '3',
      unit: 'caja',
    });
    // Los números del producto (4 g) no son la cantidad.
    expect(items[2]).toMatchObject({ quantity: null });
    expect(has(items[2] as ExtractedItem, 'MISSING_QUANTITY')).toBe(true);
  });

  it('la evidencia es el texto original exacto y el número de línea', async () => {
    const { items } = await extractList(
      { format: 'TEXT', bytes: utf8(text) },
      deps(),
    );
    expect(items[0]?.evidence).toEqual({
      rawText: '3 x guantes nitrilo M',
      location: { type: 'LINE', line: 1 },
    });
    // La línea vacía cuenta para la numeración física.
    expect(items[2]?.evidence.location).toEqual({ type: 'LINE', line: 4 });
  });

  it('un PDF con texto seleccionable se lee con las mismas reglas', async () => {
    const pdf = fakePdf([
      { text: ['3 x guantes nitrilo M', 'Alcohol gel - 2 unidades'] },
      { text: ['Mascarillas quirúrgicas - 1 caja'] },
    ]);
    const { items } = await extractList(
      { format: 'PDF', bytes: new Uint8Array([1]) },
      deps(new FakeOcr(), pdf),
    );
    expect(items.map((i) => [i.description, i.quantity])).toEqual([
      ['guantes nitrilo M', '3'],
      ['Alcohol gel', '2'],
      ['Mascarillas quirúrgicas', '1'],
    ]);
    expect(items[2]?.evidence.location).toEqual({
      type: 'LINE',
      line: 1,
      page: 2,
    });
  });
});

describe('HU-018 Foto o PDF escaneado (OCR local)', () => {
  const PNG_HEADER = (w: number, h: number) => {
    const bytes = new Uint8Array(32);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, w);
    view.setUint32(20, h);
    return bytes;
  };

  it('cada línea reconocida es un ítem; página y zona quedan como evidencia', async () => {
    const ocr = new FakeOcr([
      page(
        ocrLine('3 x guantes nitrilo M', 95, 40),
        ocrLine('Alcohol gel 500 ml', 92, 80),
      ),
    ]);
    const { items } = await extractList(
      { format: 'PNG', bytes: PNG_HEADER(800, 600) },
      deps(ocr),
    );
    expect(items).toHaveLength(2);
    expect(items[0]?.quantity).toBe('3');
    expect(items[0]?.evidence.rawText).toBe('3 x guantes nitrilo M');
    expect(items[0]?.evidence.location).toMatchObject({
      type: 'OCR',
      page: 1,
      pageWidth: 800,
      pageHeight: 600,
      box: { y0: 40 },
    });
  });

  it('una palabra con menos de 80% de confianza marca el ítem como dudoso', async () => {
    const ocr = new FakeOcr([
      page(
        ocrLine('guantes nitrilo M - 3 cajas', 95, 0, { nitrilo: 62 }),
        ocrLine('Alcohol gel - 2 un', 80),
      ),
    ]);
    const { items } = await extractList(
      { format: 'PNG', bytes: PNG_HEADER(100, 100) },
      deps(ocr),
    );
    expect(codes(items[0] as ExtractedItem)).toContain('LOW_OCR_CONFIDENCE');
    const reason = items[0]?.reasons.find(
      (r) => r.code === 'LOW_OCR_CONFIDENCE',
    ) as ItemReason;
    expect(reason.detail?.words).toEqual([{ text: 'nitrilo', confidence: 62 }]);
    // Exactamente 80% no es "menos de 80%".
    expect(has(items[1] as ExtractedItem, 'LOW_OCR_CONFIDENCE')).toBe(false);
  });

  it('un PDF sin texto se rasteriza y se lee con OCR, página por página', async () => {
    const ocr = new FakeOcr([
      page(ocrLine('Guantes - 3 cajas')),
      page(ocrLine('Resina A2 - 2 un')),
    ]);
    const pdf = fakePdf([{ scan: true }, { scan: true }]);
    const { items, warnings } = await extractList(
      { format: 'PDF', bytes: new Uint8Array([1]) },
      deps(ocr, pdf),
    );
    expect(warnings).toEqual([]);
    expect(items.map((i) => i.evidence.location)).toEqual([
      expect.objectContaining({ type: 'OCR', page: 1 }),
      expect.objectContaining({ type: 'OCR', page: 2 }),
    ]);
  });

  it('una falla parcial conserva lo legible y avisa cada página ilegible', async () => {
    const pdf = fakePdf([
      { text: ['Guantes - 3 cajas'] },
      { text: ['Resina - 2 un'] },
      { broken: true },
    ]);
    const { items, warnings } = await extractList(
      { format: 'PDF', bytes: new Uint8Array([1]) },
      deps(new FakeOcr(), pdf),
    );
    expect(items).toHaveLength(2);
    expect(warnings).toEqual([{ code: 'UNREADABLE_PAGE', page: 3 }]);
  });

  it('si ninguna página se puede leer, la lectura falla por completo', async () => {
    const pdf = fakePdf([{ broken: true }, { broken: true }]);
    expect(
      await failure(
        extractList(
          { format: 'PDF', bytes: new Uint8Array([1]) },
          deps(new FakeOcr(), pdf),
        ),
      ),
    ).toBe('FILE_UNREADABLE');
  });
});

describe('HU-018 Sin atributos inventados', () => {
  it('marca, unidad y presentación quedan vacías si el texto no las indica', async () => {
    const { items } = await extractList(
      { format: 'TEXT', bytes: utf8('guantes nitrilo M') },
      deps(),
    );
    expect(items[0]).toMatchObject({
      brand: null,
      code: null,
      unit: null,
      presentation: {
        packType: null,
        unitsPerPack: null,
        unitType: null,
        contentPerUnit: null,
        contentUnit: null,
      },
    });
  });

  it('la presentación sale de las reglas HU-025 a partir del texto presente', async () => {
    const { items } = await extractList(
      {
        format: 'TEXT',
        bytes: utf8('Lidocaína 2% caja 50 carpules 1,8 ml - 3'),
      },
      deps(),
    );
    expect(items[0]?.quantity).toBe('3');
    expect(items[0]?.presentation).toEqual({
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentPerUnit: '1.8',
      contentUnit: 'ML',
    });
  });
});

describe('HU-019 Ambigüedades', () => {
  it('cantidad faltante: queda vacía, nunca 1, y se señala', async () => {
    const bytes = buildXlsx([
      {
        name: 'H',
        rows: [
          ['Producto', 'Cantidad'],
          ['Guantes', null],
        ],
      },
    ]);
    const { items } = await extractList({ format: 'XLSX', bytes }, deps());
    expect(items[0]?.quantity).toBeNull();
    expect(codes(items[0] as ExtractedItem)).toEqual(['MISSING_QUANTITY']);
  });

  it.each(['2-3', '1/2', 'varios', '2 o 3', '1.000', '0', '-4', '200000'])(
    'cantidad ambigua o inválida «%s»: queda vacía y muestra el texto original',
    async (original) => {
      const csv = `Producto;Cantidad\nGuantes;${original}\n`;
      const { items } = await extractList(
        { format: 'CSV', bytes: utf8(csv) },
        deps(),
      );
      expect(items[0]?.quantity).toBeNull();
      const reason = items[0]?.reasons.find(
        (r) => r.code === 'AMBIGUOUS_QUANTITY',
      );
      expect(reason?.detail?.originalText).toBe(original);
    },
  );

  it('cantidad ambigua en texto libre: rango, fracción, vago o dos lecturas', async () => {
    const text = [
      'guantes 2-3 cajas',
      'resina 1/2 caja',
      'algodón varios',
      '3 x guantes M - 5 cajas',
      '2 x 50 carpules lidocaína',
    ].join('\n');
    const { items } = await extractList(
      { format: 'TEXT', bytes: utf8(text) },
      deps(),
    );
    for (const item of items) {
      expect(item.quantity).toBeNull();
      expect(has(item, 'AMBIGUOUS_QUANTITY')).toBe(true);
    }
  });

  it('unidad desconocida: queda vacía y se señala', async () => {
    const csv = 'Producto;Cantidad;Unidad\nGuantes;3;pares\n';
    const { items } = await extractList(
      { format: 'CSV', bytes: utf8(csv) },
      deps(),
    );
    expect(items[0]?.unit).toBeNull();
    expect(has(items[0] as ExtractedItem, 'UNKNOWN_UNIT')).toBe(true);
  });

  it('presentación ambigua según HU-025: campos vacíos y se señala', async () => {
    const { items } = await extractList(
      { format: 'TEXT', bytes: utf8('Caja x 50 carpules x 100 lidocaína - 2') },
      deps(),
    );
    expect(items[0]?.presentation.unitsPerPack).toBeNull();
    expect(has(items[0] as ExtractedItem, 'AMBIGUOUS_PRESENTATION')).toBe(true);
  });

  it('totales, subtotales, notas y encabezados repetidos se conservan señalados', async () => {
    const bytes = buildXlsx([
      {
        name: 'H',
        rows: [
          ['Producto', 'Cantidad'],
          ['Guantes', 3],
          ['Subtotal', 3],
          ['Producto', 'Cantidad'],
          ['Nota: entregar en recepción', null],
          ['Total', 3],
        ],
      },
    ]);
    const { items } = await extractList({ format: 'XLSX', bytes }, deps());
    expect(items).toHaveLength(5);
    expect(items.map((i) => has(i, 'NOT_AN_ITEM'))).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  it('posibles duplicados: ambos se conservan, señalados, sin fusionar', async () => {
    const text = 'Guantes nitrilo M - 3\nnitrilo guantes m - 5\nResina A2 - 1';
    const { items } = await extractList(
      { format: 'TEXT', bytes: utf8(text) },
      deps(),
    );
    expect(items).toHaveLength(3);
    expect(has(items[0] as ExtractedItem, 'POSSIBLE_DUPLICATE')).toBe(true);
    expect(has(items[1] as ExtractedItem, 'POSSIBLE_DUPLICATE')).toBe(true);
    expect(has(items[2] as ExtractedItem, 'POSSIBLE_DUPLICATE')).toBe(false);
    expect(items[0]?.quantity).toBe('3');
    expect(items[1]?.quantity).toBe('5');
  });

  it('nada se elimina en silencio: cada fila con contenido tiene su ítem', async () => {
    const rows = [
      ['Producto', 'Cantidad'],
      ['A uno', 1],
      [null, null],
      ['B dos', null],
      [null, 7],
      ['C tres', 2],
    ];
    const withContent = rows
      .slice(1)
      .filter((row) => row.some((cell) => cell !== null)).length;
    const { items } = await extractList(
      { format: 'XLSX', bytes: buildXlsx([{ name: 'H', rows }]) },
      deps(),
    );
    expect(items).toHaveLength(withContent);
    // La fila sin descripción también se conserva, señalada.
    expect(has(items[2] as ExtractedItem, 'MISSING_DESCRIPTION')).toBe(true);
    expect(items[2]?.quantity).toBe('7');
  });
});

describe('HU-016 Archivo desproporcionado', () => {
  it('una planilla que se expande a más de 50 MB se detiene sin inflarla', async () => {
    const bytes = buildXlsx(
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
        // 51 MB de ceros comprimen a unos pocos KB.
        extraEntries: { 'xl/media/bomb.bin': new Uint8Array(51 * 1024 * 1024) },
      },
    );
    expect(bytes.length).toBeLessThan(200 * 1024);
    expect(await failure(extractList({ format: 'XLSX', bytes }, deps()))).toBe(
      'SPREADSHEET_TOO_LARGE',
    );
  });

  it('un PDF de más de 20 páginas se detiene antes de leerlo', async () => {
    const pdf = fakePdf(
      Array.from({ length: 21 }, () => ({ text: ['x - 1'] })),
    );
    expect(
      await failure(
        extractList(
          { format: 'PDF', bytes: new Uint8Array([1]) },
          deps(new FakeOcr(), pdf),
        ),
      ),
    ).toBe('PDF_TOO_MANY_PAGES');
  });

  it('una imagen de más de 40 megapíxeles se detiene sin decodificarla', async () => {
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(png.buffer);
    view.setUint32(16, 8000);
    view.setUint32(20, 5001); // 40,008,000 px
    const ocr = new FakeOcr();
    expect(
      await failure(extractList({ format: 'PNG', bytes: png }, deps(ocr))),
    ).toBe('IMAGE_TOO_LARGE');
    expect(ocr.calls).toBe(0);
  });

  it(`una lista de más de ${MAX_ITEMS} ítems se detiene`, async () => {
    const lines = Array.from(
      { length: MAX_ITEMS + 1 },
      (_, i) => `Insumo ${i} - 1`,
    );
    expect(
      await failure(
        extractList({ format: 'TEXT', bytes: utf8(lines.join('\n')) }, deps()),
      ),
    ).toBe('TOO_MANY_ITEMS');
  });

  it(`acepta exactamente ${MAX_ITEMS} ítems`, async () => {
    const lines = Array.from(
      { length: MAX_ITEMS },
      (_, i) => `Insumo ${i} - 1`,
    );
    const { items } = await extractList(
      { format: 'TEXT', bytes: utf8(lines.join('\n')) },
      deps(),
    );
    expect(items).toHaveLength(MAX_ITEMS);
  });
});

describe('HU-023 Archivo dañado', () => {
  it('un XLSX truncado se informa como dañado', async () => {
    const bytes = buildXlsx([
      {
        name: 'H',
        rows: [
          ['Producto', 'Cantidad'],
          ['A', 1],
        ],
      },
    ]);
    expect(
      await failure(
        extractList(
          { format: 'XLSX', bytes: bytes.subarray(0, bytes.length - 40) },
          deps(),
        ),
      ),
    ).toBe('FILE_CORRUPT');
  });

  it('un ZIP sin libro de trabajo se informa como dañado', async () => {
    const bytes = zipSync({ 'hola.txt': strToU8('hola') });
    expect(await failure(extractList({ format: 'XLSX', bytes }, deps()))).toBe(
      'FILE_CORRUPT',
    );
  });

  it('una imagen con cabecera ilegible se informa como dañada', async () => {
    expect(
      await failure(
        extractList(
          { format: 'PNG', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
          deps(),
        ),
      ),
    ).toBe('FILE_CORRUPT');
  });

  it('un documento sin ningún contenido no es una lista', async () => {
    expect(
      await failure(
        extractList({ format: 'TEXT', bytes: utf8('  \n \n') }, deps()),
      ),
    ).toBe('NO_ITEMS_FOUND');
  });
});
