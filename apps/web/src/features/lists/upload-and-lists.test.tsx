import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { listSummary } from './fixtures';
import { describeLocation, displayQuantity } from './labels';
import { EMPTY_LISTS, ListsView } from './lists-view';
import { UploadForm } from './upload-form';

const renderForm = (props: Partial<Parameters<typeof UploadForm>[0]> = {}) => {
  const handlers = { onUploadFile: vi.fn(), onUploadText: vi.fn() };
  render(<UploadForm pending={false} error={null} {...handlers} {...props} />);
  return handlers;
};

describe('UploadForm (HU-016)', () => {
  it('uploads the chosen file with its optional name', async () => {
    const handlers = renderForm();
    const user = userEvent.setup();
    const file = new File(['a,b'], 'pedido.csv', { type: 'text/csv' });
    await user.type(screen.getByLabelText(/Nombre de la lista/), 'Mi pedido');
    await user.upload(screen.getByLabelText('Archivo'), file);
    await user.click(screen.getByRole('button', { name: 'Subir lista' }));
    expect(handlers.onUploadFile).toHaveBeenCalledWith(file, 'Mi pedido');
  });

  it('asks for a file when none was chosen', async () => {
    const handlers = renderForm();
    await userEvent.click(screen.getByRole('button', { name: 'Subir lista' }));
    expect(handlers.onUploadFile).not.toHaveBeenCalled();
    expect(screen.getByText('Elige el archivo de tu lista.')).toBeVisible();
  });

  it('rejects a file over 10 MB without sending it', async () => {
    const handlers = renderForm();
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'grande.csv');
    await userEvent.upload(screen.getByLabelText('Archivo'), big);
    await userEvent.click(screen.getByRole('button', { name: 'Subir lista' }));
    expect(handlers.onUploadFile).not.toHaveBeenCalled();
    expect(
      screen.getByText('El archivo supera el máximo de 10 MB.'),
    ).toBeVisible();
  });

  it('pastes text, counts characters and uploads it', async () => {
    const handlers = renderForm();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Pegar texto'));
    await user.type(screen.getByLabelText('Texto de la lista'), '3 x guantes');
    expect(screen.getByText(/11 de 20\.000 caracteres/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Subir lista' }));
    expect(handlers.onUploadText).toHaveBeenCalledWith('3 x guantes', '');
  });

  it('rejects empty text and text over 20.000 characters', async () => {
    const handlers = renderForm();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Pegar texto'));
    await user.click(screen.getByRole('button', { name: 'Subir lista' }));
    expect(
      screen.getByText('Escribe o pega el texto de tu lista.'),
    ).toBeVisible();
    const area = screen.getByLabelText('Texto de la lista');
    await user.click(area);
    await user.paste('x'.repeat(20_001));
    await user.click(screen.getByRole('button', { name: 'Subir lista' }));
    expect(
      screen.getByText('El texto supera el máximo de 20.000 caracteres.'),
    ).toBeVisible();
    expect(handlers.onUploadText).not.toHaveBeenCalled();
  });

  it('shows the API rejection with its reason and reference code', () => {
    renderForm({
      error: { message: 'Formato no aceptado.', reference: 'REQ-9' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Formato no aceptado.');
    expect(screen.getByTestId('error-reference')).toHaveTextContent('REQ-9');
  });

  it('disables the button while uploading', () => {
    renderForm({ pending: true });
    expect(screen.getByRole('button', { name: 'Subiendo…' })).toBeDisabled();
  });
});

describe('ListsView (HU-022)', () => {
  const lists = [
    {
      ...listSummary({ id: 'a', name: 'Borrador', status: 'READY_FOR_REVIEW' }),
      itemCount: 12,
    },
    {
      ...listSummary({
        id: 'b',
        name: 'Confirmada',
        status: 'CONFIRMED',
        versionCount: 2,
        latestVersion: 2,
      }),
      itemCount: 1,
    },
  ];

  it('shows name, status, item count, versions and date of each list in the given order', () => {
    render(
      <ListsView
        lists={lists}
        deletingId={null}
        onDelete={async () => undefined}
      />,
    );
    const rows = screen.getAllByTestId('list-row');
    expect(rows[0]).toHaveTextContent('Borrador');
    expect(rows[0]).toHaveTextContent('Borrador para revisar');
    expect(rows[0]).toHaveTextContent('12 ítems');
    expect(rows[0]).toHaveTextContent('0 versiones');
    expect(rows[1]).toHaveTextContent('1 ítem ·');
    expect(rows[1]).toHaveTextContent('2 versiones');
    expect(rows[1]).toHaveTextContent('2026');
    expect(screen.getByRole('link', { name: 'Borrador' })).toHaveAttribute(
      'href',
      '/lists/a',
    );
  });

  it('asks before deleting the list with all its versions', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(<ListsView lists={lists} deletingId={null} onDelete={onDelete} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Eliminar la lista «Borrador»' }),
    );
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      'todas sus versiones y su archivo original de forma definitiva',
    );
    expect(onDelete).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Eliminar lista' }),
    );
    expect(onDelete).toHaveBeenCalledWith(lists[0]);
  });

  it('empty state', () => {
    render(
      <ListsView
        lists={[]}
        deletingId={null}
        onDelete={async () => undefined}
      />,
    );
    expect(screen.getByTestId('lists-empty')).toHaveTextContent(EMPTY_LISTS);
  });
});

describe('labels', () => {
  it('describes where an item came from', () => {
    expect(
      describeLocation({
        type: 'SPREADSHEET',
        sheet: 'Hoja1',
        row: 4,
        columns: ['A', 'B'],
      }),
    ).toBe('Hoja «Hoja1», fila 4, columnas A, B');
    expect(
      describeLocation({
        type: 'SPREADSHEET',
        sheet: null,
        row: 2,
        columns: ['A'],
      }),
    ).toBe('Fila 2, columna A');
    expect(describeLocation({ type: 'LINE', line: 7 })).toBe('Línea 7');
    expect(describeLocation({ type: 'LINE', line: 7, page: 2 })).toBe(
      'Página 2, línea 7',
    );
    expect(describeLocation({ type: 'OCR', page: 3 })).toContain('Página 3');
  });

  it('shows decimals with a comma and keeps a missing quantity missing', () => {
    expect(displayQuantity('0.5')).toBe('0,5');
    expect(displayQuantity(null)).toBeNull();
  });
});
