import { describe, expect, it } from 'vitest';
import {
  UploadRejected,
  validatePastedText,
  validateUpload,
  type UploadRejectionCode,
} from './file-format.js';
import { MAX_FILE_BYTES, MAX_PASTED_CHARS } from './limits.js';
import { buildXlsx } from '../../test/support/builders.js';

const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
]);
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0]);
const CSV = new TextEncoder().encode('Producto,Cantidad\nGuantes,3\n');
const xlsx = () =>
  buildXlsx([
    {
      name: 'H',
      rows: [
        ['Producto', 'Cantidad'],
        ['A', 1],
      ],
    },
  ]);

const deps = (encrypted = false) => ({
  probePdf: () => Promise.resolve({ encrypted }),
});

async function rejection(
  filename: string,
  bytes: Uint8Array,
  encrypted = false,
): Promise<UploadRejectionCode | null> {
  try {
    await validateUpload({ filename, bytes }, deps(encrypted));
    return null;
  } catch (error) {
    if (error instanceof UploadRejected) return error.code;
    throw error;
  }
}

describe('HU-016 formatos aceptados', () => {
  it.each([
    ['lista.xlsx', xlsx(), 'XLSX'],
    ['lista.csv', CSV, 'CSV'],
    ['lista.pdf', PDF, 'PDF'],
    ['foto.jpg', JPG, 'JPG'],
    ['foto.JPEG', JPG, 'JPG'],
    ['foto.png', PNG, 'PNG'],
    ['foto.webp', WEBP, 'WEBP'],
  ] as const)('acepta %s', async (filename, bytes, format) => {
    await expect(validateUpload({ filename, bytes }, deps())).resolves.toBe(
      format,
    );
  });
});

describe('HU-016 formato verificado por contenido', () => {
  it.each([
    ['un ejecutable renombrado a .pdf', 'lista.pdf', EXE],
    ['un PDF renombrado a .png', 'foto.png', PDF],
    ['un PNG renombrado a .jpg', 'foto.jpg', PNG],
    ['un ejecutable renombrado a .csv', 'lista.csv', EXE],
    ['un PDF renombrado a .csv', 'lista.csv', PDF],
    ['un PDF renombrado a .xlsx', 'lista.xlsx', PDF],
  ])('rechaza %s', async (_name, filename, bytes) => {
    expect(await rejection(filename, bytes)).toBe('FORMAT_MISMATCH');
  });

  it('rechaza un ZIP que no es un libro de planilla', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0]);
    expect(await rejection('lista.xlsx', zip)).toBe('FORMAT_MISMATCH');
  });
});

describe('HU-016 archivo no aceptado', () => {
  it('rechaza otros formatos por su extensión', async () => {
    expect(await rejection('lista.docx', xlsx())).toBe('UNSUPPORTED_FORMAT');
    expect(await rejection('lista.txt', CSV)).toBe('UNSUPPORTED_FORMAT');
    expect(await rejection('lista', CSV)).toBe('UNSUPPORTED_FORMAT');
    expect(await rejection('lista.exe', EXE)).toBe('UNSUPPORTED_FORMAT');
  });

  it('rechaza más de 10 MB', async () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    big.set(PNG);
    expect(await rejection('foto.png', big)).toBe('FILE_TOO_LARGE');
  });

  it('acepta exactamente 10 MB', async () => {
    const exact = new Uint8Array(MAX_FILE_BYTES);
    exact.set(PNG);
    expect(await rejection('foto.png', exact)).toBeNull();
  });

  it('rechaza un archivo vacío', async () => {
    expect(await rejection('lista.csv', new Uint8Array())).toBe('FILE_EMPTY');
  });

  it('rechaza planillas con macros (por extensión y por contenido)', async () => {
    expect(await rejection('lista.xlsm', xlsx())).toBe('MACROS_NOT_ALLOWED');
    const macros = buildXlsx([{ name: 'H', rows: [['Producto'], ['A']] }], {
      macros: true,
    });
    expect(await rejection('lista.xlsx', macros)).toBe('MACROS_NOT_ALLOWED');
  });

  it('rechaza planillas protegidas con contraseña (contenedor OLE cifrado)', async () => {
    const cfb = new Uint8Array([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0,
    ]);
    expect(await rejection('lista.xlsx', cfb)).toBe('PASSWORD_PROTECTED');
  });

  it('rechaza PDF protegidos con contraseña', async () => {
    expect(await rejection('lista.pdf', PDF, true)).toBe('PASSWORD_PROTECTED');
  });
});

describe('HU-016 texto pegado', () => {
  it('acepta hasta 20.000 caracteres', () => {
    expect(() =>
      validatePastedText('a'.repeat(MAX_PASTED_CHARS)),
    ).not.toThrow();
  });
  it('rechaza más de 20.000 caracteres', () => {
    expect(() => validatePastedText('a'.repeat(MAX_PASTED_CHARS + 1))).toThrow(
      UploadRejected,
    );
  });
  it('rechaza texto vacío', () => {
    expect(() => validatePastedText('  \n ')).toThrow(UploadRejected);
  });
});
