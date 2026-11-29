import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BlockedConfirmation, ConfirmPanel } from './confirm-panel';
import { FailedPanel } from './failed-panel';
import { ProcessingPanel } from './processing-panel';
import { ReprocessDialog } from './reprocess-dialog';
import { NoticesPanel, WarningsPanel } from './warnings-panel';

describe('ProcessingPanel (HU-017)', () => {
  it('announces the status politely, with progress and no email', () => {
    render(
      <ProcessingPanel
        list={{
          status: 'PROCESSING',
          progress: { done: 3, total: 10, unit: 'pages' },
        }}
        refreshFailed={false}
      />,
    );
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('processing-progress')).toHaveTextContent(
      'Leídos 3 de 10 páginas',
    );
    expect(screen.getByRole('progressbar', { name: /Avance/ })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Procesando' })).toBeVisible();
  });

  it('works without progress and tells when the refresh is failing', () => {
    render(
      <ProcessingPanel
        list={{ status: 'UPLOADED', progress: null }}
        refreshFailed
      />,
    );
    expect(screen.queryByTestId('processing-progress')).not.toBeInTheDocument();
    expect(screen.getByText(/Reintentando/)).toBeVisible();
  });
});

describe('FailedPanel (HU-023)', () => {
  const failure = {
    code: 'FILE_CORRUPT',
    message: 'El archivo está dañado o incompleto.',
    reference: 'LST-7K2M9QXD',
  };

  it('shows an understandable reason and the reference code, never technical detail', () => {
    render(
      <FailedPanel
        failure={failure}
        busy={false}
        onContinueManually={() => undefined}
        onReprocess={() => undefined}
        uploadAnotherHref="/lists"
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'El archivo está dañado o incompleto.',
    );
    expect(screen.getByTestId('failure-reference')).toHaveTextContent(
      'LST-7K2M9QXD',
    );
    expect(screen.getByText(/sigue guardado/)).toBeVisible();
  });

  it('always offers to continue by hand, retry or upload another file', async () => {
    const onContinueManually = vi.fn();
    const onReprocess = vi.fn();
    render(
      <FailedPanel
        failure={null}
        busy={false}
        onContinueManually={onContinueManually}
        onReprocess={onReprocess}
        uploadAnotherHref="/lists"
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Cargar los ítems a mano' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Volver a intentar la lectura' }),
    );
    expect(onContinueManually).toHaveBeenCalled();
    expect(onReprocess).toHaveBeenCalled();
    expect(
      screen.getByRole('link', { name: 'Subir otro archivo' }),
    ).toHaveAttribute('href', '/lists');
  });
});

describe('WarningsPanel and NoticesPanel', () => {
  const warnings = [
    {
      id: 'w1',
      code: 'UNREADABLE_PAGE',
      page: 3,
      message: 'No se pudo leer la página 3',
      resolved: false,
    },
    {
      id: 'w2',
      code: 'UNREADABLE_PAGE',
      page: 5,
      message: 'No se pudo leer la página 5',
      resolved: true,
    },
  ];

  it('lists unreadable parts and resolves a pending one', async () => {
    const onResolve = vi.fn();
    render(
      <WarningsPanel warnings={warnings} busyId={null} onResolve={onResolve} />,
    );
    expect(screen.getByText('No se pudo leer la página 3')).toBeVisible();
    const rows = screen.getAllByTestId('warning');
    expect(within(rows[1]).getByText('Resuelto')).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Marcar como resuelto: No se pudo leer la página 3',
      }),
    );
    expect(onResolve).toHaveBeenCalledWith(warnings[0]);
  });

  it('renders nothing without warnings; notices name the ignored sheets', () => {
    const { container } = render(<WarningsPanel warnings={[]} busyId={null} />);
    expect(container).toBeEmptyDOMElement();
    render(
      <NoticesPanel
        notices={[
          {
            code: 'SHEET_IGNORED',
            sheet: 'Notas',
            reason: 'NO_RECOGNIZABLE_HEADERS',
            message:
              'Se ignoró la hoja «Notas» porque no tiene encabezados reconocibles.',
          },
        ]}
      />,
    );
    expect(screen.getByTestId('notices')).toHaveTextContent(
      'Se ignoró la hoja «Notas»',
    );
  });
});

describe('ConfirmPanel (HU-021)', () => {
  it('shows the summary and confirms the whole list explicitly', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmPanel
        summaryLabel="30 ítems, ninguno requiere revisión"
        pending={false}
        error={null}
        blocked={null}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByTestId('confirm-summary')).toHaveTextContent(
      '30 ítems, ninguno requiere revisión',
    );
    expect(screen.getByText(/ya no se puede modificar/)).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirmar lista completa' }),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('disables the button while confirming (no double click)', () => {
    render(
      <ConfirmPanel
        summaryLabel="1 ítem"
        pending
        error={null}
        blocked={null}
        onConfirm={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Confirmando…' })).toBeDisabled();
  });

  it('says how many items are pending and which ones, with links', () => {
    render(
      <BlockedConfirmation
        message="Faltan resolver 3 pendientes antes de confirmar la lista."
        detail={{
          pendingCount: 3,
          items: [
            {
              id: 'a',
              position: 2,
              problems: ['MISSING_QUANTITY', 'OPEN_REASONS'],
            },
          ],
          warnings: [{ id: 'w', code: 'UNREADABLE_PAGE', page: 3 }],
        }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Faltan resolver 3 pendientes',
    );
    const item = screen.getByTestId('blocked-item');
    expect(item).toHaveTextContent(
      'falta la cantidad; tiene motivos de revisión abiertos',
    );
    expect(within(item).getByRole('link', { name: 'Ítem 2' })).toHaveAttribute(
      'href',
      '#item-a',
    );
    expect(screen.getByTestId('blocked-warning')).toHaveTextContent('página 3');
  });
});

describe('ReprocessDialog (HU-023)', () => {
  it('warns that edited items are replaced and manual ones kept, and runs only when confirmed', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ReprocessDialog
        counts={{ extractedItems: 12, editedItems: 3, manualItems: 2 }}
        pending={false}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('reemplazará los 12 ítems extraídos');
    expect(dialog).toHaveTextContent('incluidos 3 ítems que editaste');
    expect(dialog).toHaveTextContent(
      'Los 2 ítems que agregaste a mano se conservan',
    );
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Reemplazar y reprocesar' }),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('is closed without counts', () => {
    render(
      <ReprocessDialog
        counts={null}
        pending={false}
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
