import { describe, expect, it } from 'vitest';
import { checkConfirmable, summarize } from './confirmation.js';
import { buildExtractedItem } from './item-builder.js';
import {
  applyEdit,
  confirmReasonAsCorrect,
  ItemValidationError,
  restoreOriginal,
  validateQuantityInput,
} from './item-edit.js';
import type { ExtractedItem } from './item.js';

function item(line: Partial<Parameters<typeof buildExtractedItem>[0]> = {}) {
  return buildExtractedItem({
    description: 'Guantes nitrilo M',
    quantity: null,
    quantityIssue: 'MISSING',
    unitText: null,
    brand: null,
    code: null,
    evidence: {
      rawText: 'Guantes nitrilo M',
      location: { type: 'LINE', line: 1 },
    },
    ...line,
  });
}

const edit = (
  extracted: ExtractedItem,
  patch: Parameters<typeof applyEdit>[2],
) => applyEdit(extracted, extracted.reasons, patch);

describe('HU-020 validación de la cantidad', () => {
  it.each([
    [3, '3'],
    ['3', '3'],
    ['0,5', '0.5'],
    ['0.5', '0.5'],
    [0.5, '0.5'],
    ['100000', '100000'],
    ['2,25', '2.25'],
  ])('acepta %s', (input, expected) => {
    expect(validateQuantityInput(input)).toBe(expected);
  });

  it.each([
    0,
    -1,
    '0',
    '-3',
    'abc',
    '',
    '100001',
    100000.5,
    '1.000',
    '1e3',
    NaN,
    null,
  ])('rechaza %s', (input) => {
    expect(validateQuantityInput(input)).toBeNull();
  });

  it('un valor inválido no cambia nada y reporta el error en el campo', () => {
    const original = item();
    expect(() => edit(original, { quantity: '0' })).toThrow(
      ItemValidationError,
    );
    try {
      edit(original, { quantity: 'abc', description: 'Nueva' });
    } catch (error) {
      expect((error as ItemValidationError).fields.quantity).toContain(
        'mayor que 0',
      );
    }
  });
});

describe('HU-020 editar un ítem y cerrar motivos', () => {
  it('poner la cantidad cierra «Falta la cantidad»', () => {
    const result = edit(item(), { quantity: '3' });
    expect(result.content.quantity).toBe('3');
    expect(
      result.reasons.find((r) => r.code === 'MISSING_QUANTITY'),
    ).toMatchObject({
      status: 'RESOLVED',
      resolution: 'EDITED',
    });
  });

  it('corregir la descripción cierra la lectura dudosa y recalcula la presentación', () => {
    const original = item({
      description: 'Lidocaina caja x 50 carpules x 100',
      lowConfidenceWords: [{ text: 'Lidocaina', confidence: 40 }],
    });
    const result = edit(original, {
      description: 'Lidocaína 2% caja 50 carpules 1,8 ml',
    });
    expect(result.content.presentation).toMatchObject({
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentPerUnit: '1.8',
    });
    const status = (code: string) =>
      result.reasons.find((r) => r.code === code)?.status;
    expect(status('LOW_OCR_CONFIDENCE')).toBe('RESOLVED');
    expect(status('AMBIGUOUS_PRESENTATION')).toBe('RESOLVED');
  });

  it('una descripción que sigue ambigua no cierra la presentación ambigua', () => {
    const original = item({ description: 'Caja x 50 carpules x 100' });
    const result = edit(original, { description: 'Caja x 50 carpules x 200' });
    expect(
      result.reasons.find((r) => r.code === 'AMBIGUOUS_PRESENTATION')?.status,
    ).toBe('OPEN');
  });

  it('una unidad conocida cierra «unidad desconocida»; una desconocida lo deja abierto', () => {
    const original = item({ unitText: 'pares', quantity: '2' });
    expect(edit(original, { unit: 'cajas' }).content.unit).toBe('caja');
    expect(
      edit(original, { unit: 'cajas' }).reasons.find(
        (r) => r.code === 'UNKNOWN_UNIT',
      )?.status,
    ).toBe('RESOLVED');
    const kept = edit(original, { unit: 'pares' });
    expect(kept.content.unit).toBe('pares');
    expect(kept.reasons.find((r) => r.code === 'UNKNOWN_UNIT')?.status).toBe(
      'OPEN',
    );
  });

  it('«posible duplicado» y «no es un ítem» no se cierran editando', () => {
    const original = item({ forceNonItem: true, quantity: '1' });
    const result = edit(original, { description: 'Otra cosa', quantity: '2' });
    expect(result.reasons.find((r) => r.code === 'NOT_AN_ITEM')?.status).toBe(
      'OPEN',
    );
  });

  it('confirmar que un señalado está bien cierra el motivo sin modificar el ítem', () => {
    const original = item({ forceNonItem: true, quantity: '1' });
    const closed = confirmReasonAsCorrect(original.reasons, 'NOT_AN_ITEM');
    expect(closed?.find((r) => r.code === 'NOT_AN_ITEM')).toMatchObject({
      status: 'RESOLVED',
      resolution: 'CONFIRMED_OK',
    });
    expect(confirmReasonAsCorrect(closed ?? [], 'NOT_AN_ITEM')).toBeNull();
  });

  it('volver al original devuelve los valores y todos los motivos abiertos', () => {
    const original = item({ unitText: 'pares' });
    const snapshot = {
      description: original.description,
      quantity: original.quantity,
      unit: original.unit,
      brand: original.brand,
      code: original.code,
      presentation: original.presentation,
      reasons: original.reasons,
    };
    const edited = edit(original, {
      quantity: '3',
      unit: 'cajas',
      description: 'X',
    });
    expect(edited.content.quantity).toBe('3');
    const restored = restoreOriginal(snapshot);
    expect(restored.content.quantity).toBeNull();
    expect(restored.content.description).toBe('Guantes nitrilo M');
    expect(restored.reasons.every((r) => r.status === 'OPEN')).toBe(true);
    expect(restored.reasons.map((r) => r.code)).toEqual(
      original.reasons.map((r) => r.code),
    );
  });
});

describe('HU-021 reglas de confirmación', () => {
  const entry = (
    overrides: Partial<Parameters<typeof checkConfirmable>[0][number]> = {},
  ) => ({
    id: 'i1',
    position: 1,
    description: 'Guantes',
    quantity: '3',
    reasons: [],
    deleted: false,
    ...overrides,
  });

  it('una lista sin ítems activos está vacía', () => {
    expect(checkConfirmable([], [])?.code).toBe('LIST_EMPTY');
    expect(checkConfirmable([entry({ deleted: true })], [])?.code).toBe(
      'LIST_EMPTY',
    );
  });

  it('bloquea por motivos abiertos, descripción o cantidad faltantes', () => {
    const block = checkConfirmable(
      [
        entry(),
        entry({
          id: 'i2',
          position: 2,
          reasons: [{ code: 'NOT_AN_ITEM', status: 'OPEN' }],
        }),
        entry({ id: 'i3', position: 3, description: ' ', quantity: null }),
      ],
      [],
    );
    expect(block).toMatchObject({
      code: 'CONFIRMATION_BLOCKED',
      pendingCount: 2,
    });
    expect(block?.items).toEqual([
      { id: 'i2', position: 2, problems: ['OPEN_REASONS'] },
      {
        id: 'i3',
        position: 3,
        problems: ['MISSING_DESCRIPTION', 'MISSING_QUANTITY'],
      },
    ]);
  });

  it('los ítems eliminados no cuentan', () => {
    expect(
      checkConfirmable(
        [
          entry(),
          entry({
            id: 'i2',
            position: 2,
            quantity: null,
            deleted: true,
            reasons: [{ code: 'MISSING_QUANTITY', status: 'OPEN' }],
          }),
        ],
        [],
      ),
    ).toBeNull();
  });

  it('un aviso pendiente de página ilegible bloquea', () => {
    const block = checkConfirmable(
      [entry()],
      [{ id: 'w1', code: 'UNREADABLE_PAGE', page: 3 }],
    );
    expect(block?.warnings).toHaveLength(1);
    expect(block?.pendingCount).toBe(1);
  });

  it('el resumen cuenta ítems activos y los que requieren revisión', () => {
    const items = Array.from({ length: 30 }, (_, i) =>
      entry({
        id: `i${i}`,
        position: i + 1,
        reasons: i < 3 ? [{ code: 'MISSING_QUANTITY', status: 'OPEN' }] : [],
      }),
    );
    expect(summarize(items)).toEqual({
      itemCount: 30,
      needsReviewCount: 3,
      label: '30 ítems, 3 requieren revisión',
    });
  });
});
