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
});
