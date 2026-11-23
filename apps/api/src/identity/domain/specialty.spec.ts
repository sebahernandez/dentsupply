import { Specialty } from '@dentsupply/db';
import { describe, expect, it } from 'vitest';
import { SPECIALTY_KEYS, SPECIALTY_LABELS, isSpecialty } from './specialty.js';

describe('specialty catalog', () => {
  it('matches the approved catalog (docs/DECISIONS.md, HU-007)', () => {
    expect(Object.values(SPECIALTY_LABELS)).toEqual([
      'Odontología general',
      'Ortodoncia',
      'Endodoncia',
      'Periodoncia',
      'Implantología',
      'Rehabilitación oral',
      'Odontopediatría',
      'Cirugía maxilofacial',
      'Radiología oral',
      'Otra',
    ]);
  });

  it('has a label for every database enum value and nothing else', () => {
    expect([...SPECIALTY_KEYS].sort()).toEqual(Object.values(Specialty).sort());
  });

  it('only accepts the stable keys, not labels or arbitrary strings', () => {
    expect(isSpecialty('ORTHODONTICS')).toBe(true);
    expect(isSpecialty('Ortodoncia')).toBe(false);
    expect(isSpecialty('toString')).toBe(false);
    expect(isSpecialty(undefined)).toBe(false);
  });
});
