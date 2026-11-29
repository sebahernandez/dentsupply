import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ItemReasonView } from '@/lib/api/types';
import { listItem } from './fixtures';
import type { ItemActions } from './item-actions';
import { ItemCard } from './item-card';

function actions(overrides: Partial<ItemActions> = {}): ItemActions {
  const ok = (item = listItem()) =>
    vi.fn().mockResolvedValue({ ok: true, item });
  return {
    save: ok(),
    remove: ok(),
    restore: ok(),
    revert: ok(),
    confirmReason: ok(),
    ...overrides,
  };
}

const reason = (
  code: ItemReasonView['code'],
  message: string,
  detail: ItemReasonView['detail'] = null,
): ItemReasonView => ({
  code,
  message,
  status: 'OPEN',
  resolution: null,
  detail,
});

function renderCard(
  item = listItem(),
  handlers: ItemActions | null = actions(),
  editable = true,
) {
  render(
    <ul>
      <ItemCard item={item} actions={handlers} editable={editable} />
    </ul>,
  );
}

describe('ItemCard: reasons and origin (HU-018, HU-019)', () => {
  it('shows the open reasons in plain language with their detail', () => {
    renderCard(
      listItem({
        quantity: null,
        needsReview: true,
        reasons: [
          reason('MISSING_QUANTITY', 'Falta la cantidad'),
          reason('AMBIGUOUS_QUANTITY', 'Cantidad ambigua', {
            originalText: '2-3',
          }),
          reason('POSSIBLE_DUPLICATE', 'Posible duplicado', {
            duplicateOfPositions: [4],
          }),
        ],
      }),
    );
    const reasons = screen.getAllByTestId('open-reason');
    expect(reasons[0]).toHaveTextContent('Falta la cantidad');
    expect(reasons[1]).toHaveTextContent('Cantidad ambigua');
    expect(reasons[1]).toHaveTextContent('Texto original: «2-3»');
    expect(reasons[2]).toHaveTextContent('Se parece al ítem 4');
    expect(screen.getByTestId('needs-review-badge')).toBeVisible();
    // Never a made-up quantity.
    expect(screen.getByText('Sin cantidad')).toBeVisible();
  });

  it('highlights the words read with low confidence and shows the exact text and location', () => {
    renderCard(
      listItem({
        needsReview: true,
        reasons: [
          reason('LOW_OCR_CONFIDENCE', 'Lectura dudosa', {
            words: [{ text: 'nitrilo', confidence: 55 }],
          }),
        ],
        evidence: {
          rawText: '3 x guantes nitrilo M',
          location: { type: 'OCR', page: 2 },
        },
      }),
    );
    expect(screen.getByTestId('doubtful-word')).toHaveTextContent('nitrilo');
    expect(screen.getByTestId('item-raw-text')).toHaveTextContent(
      '3 x guantes nitrilo M',
    );
    expect(screen.getByTestId('item-origin')).toHaveTextContent('Página 2');
  });

  it('a hand-added item says it has no origin evidence', () => {
    renderCard(listItem({ source: 'MANUAL', evidence: null, original: null }));
    expect(screen.getByText('Agregado a mano')).toBeVisible();
    expect(screen.getByTestId('item-origin')).toHaveTextContent(
      'no tiene evidencia de origen',
    );
    expect(
      screen.queryByRole('button', { name: /Restaurar el original/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps the extracted original visible next to an edited item', () => {
    renderCard(
      listItem({
        description: 'Guantes de nitrilo talla M',
        version: 2,
        original: {
          description: 'Guantes nitrilo M',
          quantity: '3',
          unit: 'caja',
          brand: null,
          code: null,
          reasons: [],
        },
      }),
    );
    expect(screen.getByTestId('item-extracted')).toHaveTextContent(
      'Guantes nitrilo M · 3 · caja',
    );
  });
});

describe('ItemCard: editing (HU-020)', () => {
  it('saves a field by itself on blur, sending the item version', async () => {
    const handlers = actions();
    renderCard(listItem({ version: 4 }), handlers);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Editar el ítem 1' }));
    const quantity = screen.getByLabelText('Cantidad');
    await user.clear(quantity);
    await user.type(quantity, '0,5');
    await user.tab();
    await waitFor(() => expect(handlers.save).toHaveBeenCalledTimes(1));
    expect(handlers.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'item-1' }),
      4,
      { quantity: '0,5' },
    );
    expect(await screen.findByTestId('item-saved')).toBeVisible();
  });

  it('does not save when nothing changed', async () => {
    const handlers = actions();
    renderCard(listItem(), handlers);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Editar el ítem 1' }));
    await user.click(screen.getByLabelText('Cantidad'));
    await user.tab();
    expect(handlers.save).not.toHaveBeenCalled();
  });

  it('clearing a text field sends null', async () => {
    const handlers = actions();
    renderCard(listItem({ unit: 'caja' }), handlers);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Editar el ítem 1' }));
    await user.clear(screen.getByLabelText('Unidad'));
    await user.tab();
    await waitFor(() => expect(handlers.save).toHaveBeenCalled());
    expect(handlers.save).toHaveBeenCalledWith(expect.anything(), 1, {
      unit: null,
    });
  });

  it('shows the field error and keeps the saved value (invalid quantity)', async () => {
    const handlers = actions({
      save: vi.fn().mockResolvedValue({
        ok: false,
        kind: 'fields',
        fields: { quantity: 'La cantidad debe ser un número mayor que 0' },
      }),
    });
    renderCard(listItem(), handlers);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Editar el ítem 1' }));
    const quantity = screen.getByLabelText('Cantidad');
    await user.clear(quantity);
    await user.type(quantity, '0');
    await user.tab();
    expect(
      await screen.findByText('La cantidad debe ser un número mayor que 0'),
    ).toBeVisible();
    expect(quantity).toBeInvalid();
    expect(screen.queryByTestId('item-saved')).not.toBeInTheDocument();
  });

  it('two tabs: reports the conflict instead of overwriting', async () => {
    const handlers = actions({
      save: vi.fn().mockResolvedValue({
        ok: false,
        kind: 'conflict',
        current: listItem({ version: 7 }),
      }),
    });
    renderCard(listItem(), handlers);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Editar el ítem 1' }));
    const quantity = screen.getByLabelText('Cantidad');
    await user.clear(quantity);
    await user.type(quantity, '9');
    await user.tab();
    const alert = await screen.findByTestId('item-conflict');
    expect(alert).toHaveTextContent('cambió en otra pestaña');
    expect(alert).toHaveTextContent('Cantidad: «9»');
    expect(alert).toHaveAttribute('role', 'alert');
  });

  it('shows an unexpected error with its reference code', async () => {
    const handlers = actions({
      save: vi.fn().mockResolvedValue({
        ok: false,
        kind: 'error',
        error: { message: 'Ocurrió un error inesperado.', reference: 'REQ-1' },
      }),
    });
    renderCard(listItem(), handlers);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Editar el ítem 1' }));
    await user.type(screen.getByLabelText('Marca'), 'Acme');
    await user.tab();
    expect(await screen.findByTestId('error-reference')).toHaveTextContent(
      'REQ-1',
    );
  });

  it('closes a reason as correct without editing the item', async () => {
    const handlers = actions();
    renderCard(
      listItem({
        needsReview: true,
        reasons: [reason('POSSIBLE_DUPLICATE', 'Posible duplicado')],
      }),
      handlers,
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Está bien así: Posible duplicado/ }),
    );
    expect(handlers.confirmReason).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'item-1' }),
      'POSSIBLE_DUPLICATE',
      1,
    );
    expect(handlers.save).not.toHaveBeenCalled();
  });

  it('deletes, restores a deleted item and restores the original', async () => {
    const handlers = actions();
    const user = userEvent.setup();
    const { unmount } = render(
      <ul>
        <ItemCard item={listItem()} actions={handlers} editable />
      </ul>,
    );
    await user.click(
      screen.getByRole('button', { name: 'Eliminar el ítem 1' }),
    );
    expect(handlers.remove).toHaveBeenCalled();
    await user.click(
      screen.getByRole('button', { name: 'Restaurar el original del ítem 1' }),
    );
    expect(handlers.revert).toHaveBeenCalled();
    unmount();

    render(
      <ul>
        <ItemCard
          item={listItem({ deleted: true })}
          actions={handlers}
          editable
        />
      </ul>,
    );
    const row = screen.getByTestId('list-item');
    expect(within(row).getByText('Eliminado')).toBeVisible();
    expect(
      within(row).queryByRole('button', { name: /Editar/ }),
    ).not.toBeInTheDocument();
    await user.click(
      within(row).getByRole('button', { name: 'Restaurar el ítem 1' }),
    );
    expect(handlers.restore).toHaveBeenCalled();
  });

  it('a confirmed version or a failed list is read only', () => {
    renderCard(
      listItem({
        needsReview: true,
        reasons: [reason('MISSING_QUANTITY', 'Falta la cantidad')],
      }),
      null,
      false,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
