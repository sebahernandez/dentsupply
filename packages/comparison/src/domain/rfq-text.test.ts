import { describe, expect, it } from 'vitest';
import { buildRfqText, pluralizePack } from './rfq-text.js';

const offer = {
  title: 'Resina Ejemplo Flow A2 4 g',
  code: 'RX-12',
  brand: 'Marca Ejemplo',
  packs: '2',
  pack: { packType: 'caja', unitsPerPack: null, unitType: null },
};

describe('HU-048 texto del borrador', () => {
  it('incluye descripción del usuario, título, código, marca y «2 cajas»', () => {
    const { subject, body } = buildRfqText([
      { description: 'Resina A2', quantity: '2', unit: 'cajas', offer },
    ]);
    expect(subject).toBe('Solicitud de cotización');
    for (const part of [
      'Resina A2',
      'Resina Ejemplo Flow A2 4 g',
      'RX-12',
      'Marca Ejemplo',
      '2 cajas',
    ]) {
      expect(body).toContain(part);
    }
    expect(body).toMatch(/^Estimados:/);
    expect(body).toMatch(
      /precio, IVA, disponibilidad, costo de despacho y plazo de entrega\.\n\nMuchas gracias\.$/,
    );
  });

  it('omite código y marca desconocidos y no los inventa', () => {
    const { body } = buildRfqText([
      {
        description: 'Guantes',
        quantity: '1',
        unit: 'caja',
        offer: { ...offer, code: null, brand: null, packs: '1' },
      },
    ]);
    expect(body).not.toContain('Código');
    expect(body).not.toContain('Marca');
    expect(body).toContain('Cantidad: 1 caja');
  });

  it('sin envases calculables pide la cantidad tal como la escribió el usuario', () => {
    const { body } = buildRfqText([
      {
        description: 'Algodón',
        quantity: '30',
        unit: 'u',
        offer: { ...offer, packs: null },
      },
    ]);
    expect(body).toContain('Cantidad: 30 u');
  });

  it('nunca usa pedido, compra ni orden', () => {
    const { subject, body } = buildRfqText([
      { description: 'Resina A2', quantity: '2', unit: 'cajas', offer },
      {
        description: 'Guantes M',
        quantity: '1',
        unit: 'caja',
        offer: { ...offer, packs: '1' },
      },
    ]);
    expect(`${subject}${body}`).not.toMatch(/pedido|compra|orden/i);
  });

  it('no incluye precios ni datos del usuario (solo lo que recibe)', () => {
    const { body } = buildRfqText([
      { description: 'Resina A2', quantity: '2', unit: 'cajas', offer },
    ]);
    expect(body).not.toMatch(/\$|CLP|\d{4,}/);
  });

  it.each([
    ['caja', '2', 'cajas'],
    ['caja', '1', 'caja'],
    ['unidad', '3', 'unidades'],
    ['pack', '2', 'packs'],
    ['display', '2', 'displays'],
    ['cápsula', '4', 'cápsulas'],
  ])('pluraliza %s x%s como %s', (word, count, expected) => {
    expect(pluralizePack(word, count)).toBe(expected);
  });
});
