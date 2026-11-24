import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { MySupplier, SupplierRequest } from '@/lib/api/types';
import {
  SupplierRequestForm,
  SupplierRequestStatusView,
  SupplierSummaryView,
  describeSubscription,
} from './supplier-views';

const request: SupplierRequest = {
  id: 'r1',
  status: 'PENDING',
  legalName: 'Dental Insumos SpA',
  rut: '76123456-0',
  website: 'https://insumos.example.cl/',
  contactName: 'Marcela Proveedora',
  contactPhone: '+56 9 1234 5678',
  platform: 'SHOPIFY',
  message: null,
  createdAt: '2026-11-24T12:00:00.000Z',
  decidedAt: null,
  rejectionReason: null,
};

describe('SupplierRequestForm', () => {
  it('sends every field and omits an empty message', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <SupplierRequestForm
        pending={false}
        fieldErrors={{}}
        onSubmit={onSubmit}
      />,
    );
    await user.type(screen.getByLabelText('Razón social'), 'Dental SpA');
    await user.type(screen.getByLabelText('RUT de la empresa'), '76.123.456-0');
    await user.type(screen.getByLabelText('Sitio web'), 'https://d.example.cl');
    await user.type(screen.getByLabelText('Nombre de contacto'), 'Marcela');
    await user.type(
      screen.getByLabelText('Teléfono de contacto'),
      '+56912345678',
    );
    await user.selectOptions(
      screen.getByLabelText('Plataforma de tu tienda'),
      'WOOCOMMERCE',
    );
    await user.click(screen.getByRole('button', { name: 'Enviar solicitud' }));
    expect(onSubmit).toHaveBeenCalledWith({
      legalName: 'Dental SpA',
      rut: '76.123.456-0',
      website: 'https://d.example.cl',
      contactName: 'Marcela',
      contactPhone: '+56912345678',
      platform: 'WOOCOMMERCE',
    });
  });

  it('shows one API error per field', () => {
    render(
      <SupplierRequestForm
        pending={false}
        fieldErrors={{
          rut: 'El RUT no es válido',
          website: 'El sitio web debe ser una dirección https válida',
        }}
        onSubmit={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText('RUT de la empresa'),
    ).toHaveAccessibleDescription(/El RUT no es válido/);
    expect(screen.getByLabelText('Sitio web')).toBeInvalid();
    expect(screen.getByLabelText('Razón social')).not.toBeInvalid();
  });
});

describe('SupplierRequestStatusView', () => {
  it('Ver y cancelar la propia solicitud: shows the data and cancels after confirming', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn().mockResolvedValue(undefined);
    render(<SupplierRequestStatusView request={request} onCancel={onCancel} />);
    expect(screen.getByText('En revisión')).toBeInTheDocument();
    expect(screen.getByText('76123456-0')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Cancelar solicitud' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Sí, cancelar solicitud' }),
    );
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('shows the staff reason of a rejection and no cancel action', () => {
    render(
      <SupplierRequestStatusView
        request={{
          ...request,
          status: 'REJECTED',
          rejectionReason: 'No pudimos validar la empresa',
        }}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByTestId('rejection-reason')).toHaveTextContent(
      'No pudimos validar la empresa',
    );
    expect(
      screen.queryByRole('button', { name: 'Cancelar solicitud' }),
    ).not.toBeInTheDocument();
  });
});

describe('SupplierSummaryView', () => {
  const supplier: MySupplier = {
    id: 's1',
    name: 'Dental Insumos SpA',
    role: 'OWNER',
    subscription: { state: 'NONE', validUntil: null, startsAt: null },
  };

  it('explains that the panel needs a subscription', () => {
    render(<SupplierSummaryView supplier={supplier} />);
    expect(
      screen.getByText('Propietario', { exact: false }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('subscription-state')).toHaveTextContent(
      /Sin suscripción vigente: el panel y las integraciones se activarán/,
    );
  });

  it('describes every subscription state', () => {
    expect(
      describeSubscription({
        state: 'ACTIVE',
        validUntil: '2027-01-01T03:00:00.000Z',
        startsAt: null,
      }),
    ).toMatch(/^Suscripción vigente hasta /);
    expect(
      describeSubscription({
        state: 'EXPIRED',
        validUntil: null,
        startsAt: null,
      }),
    ).toMatch(/venció/);
    expect(
      describeSubscription({
        state: 'UPCOMING',
        validUntil: null,
        startsAt: '2027-01-01T03:00:00.000Z',
      }),
    ).toMatch(/comienza/);
  });
});
