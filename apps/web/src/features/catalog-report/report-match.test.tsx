import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { ReportMatchButton } from './report-match-button';
import { REPORT_THANKS } from './report-match-dialog';

vi.mock('@/lib/api/endpoints', () => ({ api: { reportMatch: vi.fn() } }));
const reportMatch = vi.mocked(api.reportMatch);

const PUBLICATION = '6f1b7c7e-62a4-4f6b-9a39-5e2f0f5b8d11';

beforeEach(() => {
  reportMatch.mockReset();
});

async function openDialog() {
  const user = userEvent.setup();
  render(<ReportMatchButton publicationId={PUBLICATION} />);
  await user.click(
    screen.getByRole('button', { name: 'Reportar coincidencia' }),
  );
  return user;
}

describe('ReportMatchButton', () => {
  it('opens a dialog with an optional comment', async () => {
    await openDialog();
    expect(
      screen.getByRole('dialog', {
        name: 'Reportar una coincidencia incorrecta',
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Comentario (opcional)')).toBeInTheDocument();
    expect(screen.getByLabelText('Comentario (opcional)')).not.toBeRequired();
  });

  it('sends a trimmed comment and thanks the user', async () => {
    reportMatch.mockResolvedValue({ reported: true });
    const user = await openDialog();
    await user.type(
      screen.getByLabelText('Comentario (opcional)'),
      '  No es el tono A2  ',
    );
    await user.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    expect(await screen.findByText(REPORT_THANKS)).toBeInTheDocument();
    expect(REPORT_THANKS).toBe('Gracias, revisaremos esta coincidencia');
    expect(reportMatch).toHaveBeenCalledExactlyOnceWith(PUBLICATION, {
      comment: 'No es el tono A2',
    });
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole('button', { name: 'Coincidencia reportada' }),
    ).toBeDisabled();
  });

  it('reports without a comment (idempotent answer looks the same)', async () => {
    reportMatch.mockResolvedValue({ reported: true });
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    expect(await screen.findByText(REPORT_THANKS)).toBeInTheDocument();
    expect(reportMatch).toHaveBeenCalledWith(PUBLICATION, {});
  });

  it('asks to complete the profile when the API says PROFILE_INCOMPLETE', async () => {
    reportMatch.mockImplementation(async () => {
      throw new ApiError({
        status: 403,
        code: 'PROFILE_INCOMPLETE',
        message: 'x',
      });
    });
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Completa tu especialidad odontológica',
    );
    expect(screen.queryByText(REPORT_THANKS)).not.toBeInTheDocument();
    // The user can retry once the profile is complete.
    expect(
      screen.getByRole('button', { name: 'Enviar reporte' }),
    ).toBeEnabled();
  });

  it('says the publication is gone on a 404 without revealing anything else', async () => {
    reportMatch.mockImplementation(async () => {
      throw new ApiError({
        status: 404,
        code: 'NOT_FOUND',
        message: 'Not Found',
      });
    });
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Esta publicación ya no está disponible para reportar.',
    );
  });

  it('shows the API error of a too long comment under the field', async () => {
    reportMatch.mockImplementation(async () => {
      throw new ApiError({
        status: 400,
        code: 'VALIDATION_FAILED',
        message: 'x',
        fields: {
          comment: ['El comentario no puede superar los 1000 caracteres'],
        },
      });
    });
    const user = await openDialog();
    await user.type(screen.getByLabelText('Comentario (opcional)'), 'a');
    await user.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    const field = await screen.findByLabelText('Comentario (opcional)');
    await waitFor(() => expect(field).toBeInvalid());
    expect(field).toHaveAccessibleDescription(/no puede superar los 1000/);
  });

  it('disables sending while the request is in flight', async () => {
    let resolve: (value: { reported: boolean }) => void = () => undefined;
    reportMatch.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    expect(screen.getByRole('button', { name: 'Enviando…' })).toBeDisabled();
    resolve({ reported: true });
    expect(await screen.findByText(REPORT_THANKS)).toBeInTheDocument();
  });
});
