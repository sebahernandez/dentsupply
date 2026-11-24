import { describe, expect, it } from 'vitest';
import {
  COMMENT_MAX_LENGTH,
  REASON_MAX_LENGTH,
  ReviewError,
  openReviewReasons,
  parseComment,
  parseNormalizationCorrection,
  parseReason,
} from './review-policy.js';

describe('HU-029 Motivo obligatorio', () => {
  it.each([[undefined], [null], [''], ['   '], [42], [{}]])(
    'rechaza el motivo %j',
    (reason) => {
      expect(() => parseReason(reason)).toThrow(ReviewError);
      try {
        parseReason(reason);
      } catch (error) {
        expect((error as ReviewError).code).toBe('REASON_REQUIRED');
      }
    },
  );

  it('recorta el motivo y lo acota', () => {
    expect(parseReason('  Era el tono A2  ')).toBe('Era el tono A2');
    expect(() => parseReason('x'.repeat(REASON_MAX_LENGTH + 1))).toThrow(
      expect.objectContaining({ code: 'REASON_TOO_LONG' }),
    );
    expect(parseReason('x'.repeat(REASON_MAX_LENGTH))).toHaveLength(
      REASON_MAX_LENGTH,
    );
  });
});

describe('HU-029 comentario del reporte', () => {
  it('es opcional, se recorta y se acota', () => {
    expect(parseComment(undefined)).toBeNull();
    expect(parseComment('   ')).toBeNull();
    expect(parseComment('  no es ese tono ')).toBe('no es ese tono');
    expect(() => parseComment('x'.repeat(COMMENT_MAX_LENGTH + 1))).toThrow(
      expect.objectContaining({ code: 'COMMENT_TOO_LONG' }),
    );
  });
});

describe('HU-029 Cola de revisión: motivos abiertos', () => {
  const none = { resolved: [], matchReasons: [], openReports: 0 } as const;

  it('lista cada motivo de la publicación', () => {
    expect(
      openReviewReasons({
        ...none,
        needsReview: ['UNKNOWN_PACK_SIZE', 'AMBIGUOUS_PRICE'],
        unitsPerPack: null,
        matchReasons: ['TIE'],
        openReports: 2,
      }),
    ).toEqual(['UNKNOWN_PACK_SIZE', 'AMBIGUOUS_PRICE', 'TIE', 'USER_REPORTED']);
  });

  it('el envase desconocido se cierra al conocerse las unidades por envase', () => {
    expect(
      openReviewReasons({
        ...none,
        needsReview: ['UNKNOWN_PACK_SIZE'],
        unitsPerPack: 50,
      }),
    ).toEqual([]);
  });

  it('un motivo resuelto por un revisor no se reabre', () => {
    expect(
      openReviewReasons({
        ...none,
        needsReview: ['AMBIGUOUS_PRESENTATION'],
        resolved: ['AMBIGUOUS_PRESENTATION'],
        unitsPerPack: null,
      }),
    ).toEqual([]);
  });

  it('sin motivos la publicación no está en la cola', () => {
    expect(
      openReviewReasons({ ...none, needsReview: [], unitsPerPack: null }),
    ).toEqual([]);
  });
});

describe('HU-029 corrección de normalización', () => {
  it('acepta unidades por envase y contenido', () => {
    expect(
      parseNormalizationCorrection({
        unitsPerPack: 50,
        content: { amount: '1.80', unit: 'ML' },
        resolves: ['AMBIGUOUS_PRESENTATION'],
      }),
    ).toEqual({
      unitsPerPack: 50,
      content: { amount: '1.8', unit: 'ML' },
      resolves: ['AMBIGUOUS_PRESENTATION'],
    });
  });

  it.each([
    [{}],
    [{ unitsPerPack: 0 }],
    [{ unitsPerPack: 2.5 }],
    [{ unitsPerPack: 10_000_000 }],
    [{ content: { amount: '1,8', unit: 'ML' } }],
    [{ content: { amount: '1.8', unit: 'KG' } }],
    [{ packType: '   ' }],
    [{ brandSlug: '' }],
    [{ resolves: ['TIE'] }],
  ])('rechaza %j', (input) => {
    expect(() => parseNormalizationCorrection(input)).toThrow(ReviewError);
  });
});
