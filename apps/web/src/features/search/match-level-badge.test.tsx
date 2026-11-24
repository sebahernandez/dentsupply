import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MatchLevelBadge } from './match-level-badge';

describe('MatchLevelBadge', () => {
  it.each([
    ['EXACT', 'Coincidencia exacta', /mismo producto/],
    ['POSSIBLE', 'Coincidencia posible', /no declara algunos atributos/],
    ['ALTERNATIVE', 'Alternativa', /No es un equivalente clínico/],
  ] as const)(
    'shows the label and a plain explanation for %s',
    (level, label, explanation) => {
      render(<MatchLevelBadge level={level} />);
      expect(screen.getByText(label)).toHaveAttribute('data-level', level);
      expect(screen.getByText(explanation)).toBeInTheDocument();
    },
  );

  it('labels an unclassified result without any level', () => {
    render(<MatchLevelBadge level={null} />);
    const badge = screen.getByText('Sin clasificar');
    expect(badge).toHaveAttribute('data-level', 'NONE');
    expect(screen.queryByText(/Coincidencia/)).not.toBeInTheDocument();
    expect(screen.getByText(/no tiene un nivel de coincidencia/)).toBeVisible();
  });
});
