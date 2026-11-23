import { Specialty } from '@dentsupply/db';

export { Specialty };

/**
 * Display labels of the dental specialty catalog (docs/DECISIONS.md, HU-007).
 * The enum key is the stable code identifier; the label is also the value
 * stored in PostgreSQL (see the `@map` entries in the Prisma schema).
 */
export const SPECIALTY_LABELS: Readonly<Record<Specialty, string>> = {
  GENERAL_DENTISTRY: 'Odontología general',
  ORTHODONTICS: 'Ortodoncia',
  ENDODONTICS: 'Endodoncia',
  PERIODONTICS: 'Periodoncia',
  IMPLANTOLOGY: 'Implantología',
  ORAL_REHABILITATION: 'Rehabilitación oral',
  PEDIATRIC_DENTISTRY: 'Odontopediatría',
  MAXILLOFACIAL_SURGERY: 'Cirugía maxilofacial',
  ORAL_RADIOLOGY: 'Radiología oral',
  OTHER: 'Otra',
};

export const SPECIALTY_KEYS = Object.keys(SPECIALTY_LABELS) as [
  Specialty,
  ...Specialty[],
];

export function isSpecialty(value: unknown): value is Specialty {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(SPECIALTY_LABELS, value)
  );
}
