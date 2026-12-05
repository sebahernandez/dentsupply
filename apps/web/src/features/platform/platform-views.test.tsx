import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, isApiError } from '@/lib/api/client';
import type { StaffSupplierRequest } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { decidingOnce } from './requests-container';
import { StaffRequestCard, describeDecision } from './requests-views';
import { ShopifyAppSection } from './suppliers-views';
import { UrlListEditor } from './sources-views';

const request = (
  status: StaffSupplierRequest['status'],
): StaffSupplierRequest => ({
  id: 'r1',
  status,
  legalName: 'Dental Insumos SpA',
  rut: '76123456-0',
  website: 'https://insumos.example.cl/',
  contactName: 'Marcela',
  contactPhone: '+56912345678',
  platform: 'SHOPIFY',
  message: 'Hola',
  createdAt: '2026-11-24T12:00:00.000Z',
  decidedAt: null,
  rejectionReason: null,
  requester: { id: 'u1', name: 'Marcela', email: 'marcela@example.test' },
  decidedBy: null,
  decisionNote: null,
  supplierId: null,
});

describe('StaffRequestCard', () => {
  it('Aprobar con nota opcional y Rechazar con motivo: both forms only while PENDING', async () => {
    const user = userEvent.setup();
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onReject = vi.fn().mockResolvedValue(undefined);
    const onDone = vi.fn();
    const { rerender } = render(
      <ul>
        <StaffRequestCard
          request={request('PENDING')}
          onApprove={onApprove}
          onReject={onReject}
          onDone={onDone}
        />
      </ul>,
    );
    expect(
      screen.getByText('marcela@example.test', { exact: false }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Aprobar solicitud' }));
    expect(onApprove).toHaveBeenCalledWith('');
    await user.type(screen.getByLabelText('Motivo del rechazo'), 'Sin datos');
    await user.click(
      screen.getByRole('button', { name: 'Rechazar solicitud' }),
    );
    expect(onReject).toHaveBeenCalledWith('Sin datos');

    rerender(
      <ul>
        <StaffRequestCard
          request={request('APPROVED')}
          onApprove={onApprove}
          onReject={onReject}
          onDone={onDone}
        />
      </ul>,
    );
    expect(
      screen.queryByRole('button', { name: 'Aprobar solicitud' }),
    ).not.toBeInTheDocument();
  });

  it('shows the API error of a failed decision (conflict of interest, same RUT)', async () => {
    const user = userEvent.setup();
    const { ApiError } = await import('@/lib/api/client');
    const onApprove = vi.fn().mockRejectedValue(
      new ApiError({
        status: 403,
        code: 'CONFLICT_OF_INTEREST',
        message: 'x',
      }),
    );
    render(
      <ul>
        <StaffRequestCard
          request={request('PENDING')}
          onApprove={onApprove}
          onReject={vi.fn()}
          onDone={vi.fn()}
        />
      </ul>,
    );
    await user.click(screen.getByRole('button', { name: 'Aprobar solicitud' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No puedes decidir esta solicitud',
    );
  });
});

describe('ShopifyAppSection', () => {
  it('the secret is write-only: a password field, never shown back', () => {
    render(
      <ShopifyAppSection
        status={{
          configured: true,
          clientId: 'client-123',
          updatedAt: '2026-12-01T00:00:00.000Z',
        }}
        pending={false}
        fieldErrors={{}}
        onSubmit={vi.fn().mockResolvedValue(true)}
      />,
    );
    expect(screen.getByTestId('shopify-app-status')).toHaveTextContent(
      'client-123',
    );
    expect(screen.getByLabelText('Client secret')).toHaveAttribute(
      'type',
      'password',
    );
    expect(screen.getByLabelText('Client secret')).toHaveValue('');
  });
});

describe('UrlListEditor', () => {
  it('sends one trimmed URL per line and drops empty lines', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <UrlListEditor
        value={[]}
        pending={false}
        fieldErrors={{}}
        onSubmit={onSubmit}
      />,
    );
    await user.type(
      screen.getByLabelText('URLs de productos'),
      '  https://a.example.cl/p/1  {Enter}{Enter}https://a.example.cl/p/2',
    );
    await user.click(screen.getByRole('button', { name: 'Guardar lista' }));
    expect(onSubmit).toHaveBeenCalledWith([
      'https://a.example.cl/p/1',
      'https://a.example.cl/p/2',
    ]);
  });

  it('shows the validation error of the whole list', () => {
    render(
      <UrlListEditor
        value={['https://a.example.cl/p/1']}
        pending={false}
        fieldErrors={{}}
        formError="Todas las URLs deben ser https y estar en el dominio exacto de la fuente."
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('dominio exacto');
    expect(screen.getByLabelText('URLs de productos')).toHaveValue(
      'https://a.example.cl/p/1',
    );
  });
});

describe('describeDecision (HU-057)', () => {
  it("says who decided and when, and that a cancellation was the requester's", () => {
    expect(
      describeDecision({
        status: 'APPROVED',
        decidedAt: '2026-12-01T10:00:00.000Z',
        decidedBy: { id: 'a', name: 'Ana Admin' },
      }),
    ).toMatch(/^Aprobada por Ana Admin el /);
    expect(
      describeDecision({
        status: 'REJECTED',
        decidedAt: null,
        decidedBy: null,
      }),
    ).toBe('Rechazada por una cuenta que ya no existe.');
    expect(
      describeDecision({
        status: 'CANCELLED',
        decidedAt: '2026-12-01T10:00:00.000Z',
        decidedBy: null,
      }),
    ).toMatch(/^Cancelada por quien la envió el /);
  });
});

describe('decidingOnce (HU-057)', () => {
  it('turns the 409 of a lost race into its own error', async () => {
    const lost = new ApiError({
      status: 409,
      code: 'REQUEST_NOT_PENDING',
      message: 'x',
    });
    const error = await decidingOnce(Promise.reject(lost)).catch(
      (failure: unknown) => failure,
    );
    expect(isApiError(error) && error.code).toBe('REQUEST_ALREADY_DECIDED');
    expect(errorMessage(error)).toBe(
      'La solicitud ya fue decidida por otro administrador.',
    );
  });
  it('lets any other failure through', async () => {
    const other = new ApiError({
      status: 403,
      code: 'CONFLICT_OF_INTEREST',
      message: 'x',
    });
    await expect(decidingOnce(Promise.reject(other))).rejects.toBe(other);
  });
});
