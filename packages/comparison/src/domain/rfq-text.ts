import type { ParticipatingOffer } from './types.js';

/**
 * HU-048: neutral professional Spanish. The text asks for a quotation
 * ("solicitud de cotización") and nothing else: it never carries a price seen
 * on the platform, the name of the user or the clinic, and it never uses the
 * ecommerce words the product refuses.
 */

export interface RfqLineInput {
  /** What the user wrote in the list. */
  description: string;
  /** Item quantity and unit as written; used when packs are not known. */
  quantity: string;
  unit: string | null;
  offer: Pick<
    ParticipatingOffer,
    'title' | 'code' | 'brand' | 'packs' | 'pack'
  >;
}

export interface RfqText {
  subject: string;
  body: string;
}

const LOANWORDS = new Set(['pack', 'display', 'blister']);

/** "caja" -> "cajas", "unidad" -> "unidades", "pack" -> "packs". */
export function pluralizePack(word: string, count: string): string {
  if (count === '1') return word;
  if (LOANWORDS.has(word)) return `${word}s`;
  return /[aeiouáéíóú]$/i.test(word) ? `${word}s` : `${word}es`;
}

function quantityText(line: RfqLineInput): string {
  const { packs, pack } = line.offer;
  if (packs !== null) {
    return pack.packType === null
      ? `${packs} ${packs === '1' ? 'envase' : 'envases'}`
      : `${packs} ${pluralizePack(pack.packType, packs)}`;
  }
  // Packs not computable: ask for what the list says, without converting.
  return [line.quantity, line.unit].filter(Boolean).join(' ');
}

export const RFQ_SUBJECT = 'Solicitud de cotización';

export function buildRfqText(lines: readonly RfqLineInput[]): RfqText {
  const blocks = lines.map((line, index) => {
    const rows = [`${index + 1}. ${line.description}`];
    if (line.offer.title) rows.push(`   Publicación: ${line.offer.title}`);
    if (line.offer.code) rows.push(`   Código: ${line.offer.code}`);
    if (line.offer.brand) rows.push(`   Marca: ${line.offer.brand}`);
    rows.push(`   Cantidad: ${quantityText(line)}`);
    return rows.join('\n');
  });
  const body = [
    'Estimados:',
    '',
    'Junto con saludar, solicito una cotización para los siguientes productos:',
    '',
    blocks.join('\n\n'),
    '',
    'Les agradezco confirmar precio, IVA, disponibilidad, costo de despacho y plazo de entrega.',
    '',
    'Muchas gracias.',
  ].join('\n');
  return { subject: RFQ_SUBJECT, body };
}
