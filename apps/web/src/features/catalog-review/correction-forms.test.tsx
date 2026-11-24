import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { VariantOption } from '@/lib/api/types';
import {
  LinkCorrectionForm,
  NormalizationCorrectionForm,
  RevertButton,
} from './correction-forms';

const variants: VariantOption[] = [
  {
    id: 'v-a2',
    key: 'resina-a2-4g',
    attributes: { shade: 'A2', contentPerUnit: { amount: '4', unit: 'G' } },
    product: {
      key: 'resina',
      name: 'Resina Ejemplo',
      line: 'Ejemplo',
      brand: 'marca-ejemplo-a',
      category: 'resina-compuesta',
    },
  },
];

const picker = {
  variants,
  status: 'ready' as const,
  query: '',
  onQueryChange: vi.fn(),
  onSearch: vi.fn(),
};

describe('LinkCorrectionForm', () => {
  it('hints that the reason is mandatory but leaves enforcement to the API', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <LinkCorrectionForm
        pending={false}
        fieldErrors={{}}
        picker={picker}
        onSubmit={onSubmit}
      />,
    );
    const reason = screen.getByLabelText('Motivo de la corrección');
    expect(reason).toHaveAccessibleDescription(/Obligatorio/);
    expect(reason).not.toBeRequired();
    await user.click(screen.getByRole('radio', { name: /resina-a2-4g/ }));
    await user.click(
      screen.getByRole('button', { name: 'Guardar asociación' }),
    );
    // An empty reason still reaches the API, which answers with the error.
    expect(onSubmit).toHaveBeenCalledWith({
      variantId: 'v-a2',
      level: 'EXACT',
      reason: '',
    });
  });

  it('asks for a variant before sending a link', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <LinkCorrectionForm
        pending={false}
        fieldErrors={{}}
        picker={picker}
        onSubmit={onSubmit}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Guardar asociación' }),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Elige la variante a la que se asociará la publicación.',
      ),
    ).toBeInTheDocument();
  });

  it('sends an unclassified decision with no level', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <LinkCorrectionForm
        pending={false}
        fieldErrors={{}}
        picker={picker}
        onSubmit={onSubmit}
      />,
    );
    await user.click(
      screen.getByRole('radio', { name: /Marcar como sin clasificar/ }),
    );
    await user.type(screen.getByLabelText('Motivo de la corrección'), 'Otro');
    await user.click(
      screen.getByRole('button', { name: 'Guardar asociación' }),
    );
    expect(onSubmit).toHaveBeenCalledWith({ variantId: null, reason: 'Otro' });
  });

  it('shows the API error of the reason and focuses it', () => {
    render(
      <LinkCorrectionForm
        pending={false}
        fieldErrors={{ reason: 'El motivo es obligatorio' }}
        picker={picker}
        onSubmit={vi.fn()}
      />,
    );
    const reason = screen.getByLabelText('Motivo de la corrección');
    expect(reason).toBeInvalid();
    expect(reason).toHaveFocus();
    expect(reason).toHaveAccessibleDescription(/El motivo es obligatorio/);
  });
});

describe('NormalizationCorrectionForm', () => {
  it('sends only the filled fields and the resolved reasons', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <NormalizationCorrectionForm
        pending={false}
        fieldErrors={{}}
        openReasons={[
          { code: 'AMBIGUOUS_PRICE', label: 'x' },
          { code: 'TIE', label: 'x' },
        ]}
        onSubmit={onSubmit}
      />,
    );
    // Only normalization reasons can be marked as resolved here.
    expect(screen.getByLabelText('Precio ambiguo')).toBeInTheDocument();
    expect(screen.queryByLabelText('Empate entre candidatas')).toBeNull();
    await user.type(screen.getByLabelText('Unidades por envase'), '12');
    await user.type(screen.getByLabelText('Contenido por unidad'), '1.8');
    await user.selectOptions(
      screen.getByLabelText('Unidad del contenido'),
      'ML',
    );
    await user.click(screen.getByLabelText('Precio ambiguo'));
    await user.type(screen.getByLabelText('Motivo de la corrección'), 'Ficha');
    await user.click(
      screen.getByRole('button', { name: 'Guardar normalización' }),
    );
    expect(onSubmit).toHaveBeenCalledWith({
      unitsPerPack: 12,
      content: { amount: '1.8', unit: 'ML' },
      resolves: ['AMBIGUOUS_PRICE'],
      reason: 'Ficha',
    });
  });

  it('rejects a non-integer unit count locally', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <NormalizationCorrectionForm
        pending={false}
        fieldErrors={{}}
        openReasons={[]}
        onSubmit={onSubmit}
      />,
    );
    await user.type(screen.getByLabelText('Unidades por envase'), '1,5');
    await user.click(
      screen.getByRole('button', { name: 'Guardar normalización' }),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Unidades por envase')).toBeInvalid();
  });

  it('shows API field errors of nested fields', () => {
    render(
      <NormalizationCorrectionForm
        pending={false}
        fieldErrors={{ 'content.amount': 'Use un decimal con punto' }}
        openReasons={[]}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Contenido por unidad')).toBeInvalid();
  });
});

describe('RevertButton', () => {
  it('asks for confirmation and a reason, and closes only when saved', async () => {
    const user = userEvent.setup();
    const onConfirm = vi
      .fn<(reason: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(
      <RevertButton
        label="Revertir"
        title="¿Revertir?"
        description="Se cierra la decisión."
        onConfirm={onConfirm}
        reasonError="El motivo es obligatorio"
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Revertir' }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revertir decisión' }));
    expect(onConfirm).toHaveBeenLastCalledWith('');
    // The API refused: the dialog stays open and shows its message.
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Motivo de la reversión')).toBeInvalid();
    await user.type(screen.getByLabelText('Motivo de la reversión'), 'Error');
    await user.click(screen.getByRole('button', { name: 'Revertir decisión' }));
    expect(onConfirm).toHaveBeenLastCalledWith('Error');
    await vi.waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    );
  });

  it('is disabled with an explanation when there is nothing to revert', () => {
    render(
      <RevertButton
        label="Revertir"
        title="t"
        description="d"
        disabled
        disabledHint="No hay decisión manual."
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Revertir' })).toBeDisabled();
    expect(screen.getByText('No hay decisión manual.')).toBeInTheDocument();
  });
});
