import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppHeader } from './app-header';

const props = {
  userName: 'Ana',
  currentPath: '/clinics',
  signingOut: false,
  onSignOut: () => undefined,
};

describe('AppHeader', () => {
  it('hides the catalog review entry from everyone but reviewers', () => {
    render(<AppHeader {...props} />);
    expect(
      screen.queryByRole('link', { name: 'Revisión de catálogo' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Clínicas' })).toBeInTheDocument();
  });

  it('shows the catalog review entry to reviewers and marks it current', () => {
    render(
      <AppHeader
        {...props}
        currentPath="/catalog-review/abc"
        showCatalogReview
      />,
    );
    expect(
      screen.getByRole('link', { name: 'Revisión de catálogo' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('shows no section links while onboarding, even to a reviewer', () => {
    render(<AppHeader {...props} minimal showCatalogReview />);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('Cuenta de proveedor: hides history and clinics and offers the supplier area', () => {
    render(<AppHeader {...props} accountType="SUPPLIER" />);
    expect(
      screen.queryByRole('link', { name: 'Historial' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Clínicas' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Proveedor' })).toHaveAttribute(
      'href',
      '/supplier',
    );
    expect(screen.getByRole('link', { name: 'Buscar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Perfil' })).toBeInTheDocument();
  });

  it('a professional never sees the supplier entry', () => {
    render(<AppHeader {...props} accountType="PROFESSIONAL" />);
    expect(
      screen.queryByRole('link', { name: 'Proveedor' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Historial' })).toBeInTheDocument();
  });

  it('Mis listas: offered to professionals, never to suppliers (HU-022)', () => {
    const { rerender } = render(
      <AppHeader {...props} currentPath="/lists/abc" />,
    );
    expect(screen.getByRole('link', { name: 'Mis listas' })).toHaveAttribute(
      'href',
      '/lists',
    );
    expect(screen.getByRole('link', { name: 'Mis listas' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    rerender(<AppHeader {...props} accountType="SUPPLIER" />);
    expect(
      screen.queryByRole('link', { name: 'Mis listas' }),
    ).not.toBeInTheDocument();
  });

  it('Administración: only offered to platform admins', () => {
    const { rerender } = render(<AppHeader {...props} />);
    expect(
      screen.queryByRole('link', { name: 'Administración' }),
    ).not.toBeInTheDocument();
    rerender(<AppHeader {...props} showPlatform />);
    expect(
      screen.getByRole('link', { name: 'Administración' }),
    ).toHaveAttribute('href', '/platform');
  });
});
