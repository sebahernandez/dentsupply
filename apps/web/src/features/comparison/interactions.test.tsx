import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import { ApproveDialog } from './approve-dialog';
import { DraftChannelsPanel } from './draft-channels';
import { AUTOSAVE_DELAY_MS, useDraftAutosave } from './use-draft-autosave';
import { channelLink, channels, draft } from './fixtures';
import { offer } from '@/features/search/fixtures';
import { messageForCode } from '@/lib/errors/messages';

vi.mock('@/lib/api/endpoints', () => ({
  api: {
    draftChannels: vi.fn(),
    openDraftChannel: vi.fn(),
    updateRfqDraft: vi.fn(),
  },
}));

const mocked = vi.mocked(api, true);

describe('ApproveDialog (HU-046)', () => {
  it('approves a possible offer without extra confirmation', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    render(
      <ApproveDialog
        offer={offer({ level: 'POSSIBLE' })}
        itemDescription="Resina A2"
        onApprove={onApprove}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Aprobar «.*» para este ítem/ }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Aprobar para este ítem' }),
    );
    expect(onApprove).toHaveBeenCalledWith(false);
  });

  it('keeps an alternative blocked until the extra explicit confirmation', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    render(
      <ApproveDialog
        offer={offer({ level: 'ALTERNATIVE' })}
        itemDescription="Resina A2"
        onApprove={onApprove}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Aprobar «.*» para este ítem/ }),
    );
    const confirm = await screen.findByRole('button', {
      name: 'Aprobar para este ítem',
    });
    expect(screen.getByTestId('alternative-warning')).toBeVisible();
    expect(confirm).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox'));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    expect(onApprove).toHaveBeenCalledWith(true);
  });
});

describe('DraftChannelsPanel (HU-049)', () => {
  const props = {
    listId: 'list-1',
    runId: 'run-1',
    draftId: 'draft-1',
    getText: () => ({ subject: 'Asunto', body: 'Cuerpo' }),
    flush: vi.fn().mockResolvedValue(undefined),
    onOpened: vi.fn(),
  };
  let open: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    open = vi.fn();
    vi.stubGlobal('open', open);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('opens nothing on its own, only on click, and never says "sent"', async () => {
    mocked.draftChannels.mockResolvedValue(channels());
    mocked.openDraftChannel.mockResolvedValue({
      href: 'https://wa.me/56911112222?text=Hola',
      kind: 'WHATSAPP',
      tooLong: false,
      draft: draft(),
    });
    render(<DraftChannelsPanel {...props} />);
    const button = await screen.findByRole('button', {
      name: /Abrir en WhatsApp/,
    });
    expect(open).not.toHaveBeenCalled();
    await userEvent.click(button);
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0]).toEqual([
      'https://wa.me/56911112222?text=Hola',
      '_blank',
      'noopener,noreferrer',
    ]);
    expect(props.onOpened).toHaveBeenCalled();
    expect(document.body.textContent?.toLowerCase()).not.toMatch(
      /\b(enviado|enviada|recibido)\b/,
    );
  });

  it('makes the user choose among several WhatsApp numbers', async () => {
    mocked.draftChannels.mockResolvedValue(
      channels({
        whatsapp: [
          channelLink({ channelId: 'a', value: '56911110000' }),
          channelLink({ channelId: 'b', value: '56922220000' }),
        ],
        mustChoose: { WHATSAPP: true, EMAIL: false },
      }),
    );
    render(<DraftChannelsPanel {...props} />);
    expect(await screen.findAllByRole('radio')).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: /Abrir en WhatsApp/ }),
    ).toBeDisabled();
    await userEvent.click(screen.getAllByRole('radio')[1]!);
    expect(
      screen.getByRole('button', { name: /Abrir en WhatsApp/ }),
    ).toBeEnabled();
  });

  it('warns about a text too long for a link and opens nothing', async () => {
    mocked.draftChannels.mockResolvedValue(
      channels({ whatsapp: [channelLink({ tooLong: true, length: 2500 })] }),
    );
    render(<DraftChannelsPanel {...props} />);
    await userEvent.click(
      await screen.findByRole('button', { name: /Abrir en WhatsApp/ }),
    );
    expect(await screen.findByText(/2000|largo/i)).toBeVisible();
    expect(open).not.toHaveBeenCalled();
    expect(mocked.openDraftChannel).not.toHaveBeenCalled();
  });

  it('offers the other channels and "Copiar texto" when there is no WhatsApp or email', async () => {
    mocked.draftChannels.mockResolvedValue(
      channels({
        whatsapp: [],
        others: [
          channelLink({
            channelId: 'p',
            kind: 'PHONE',
            value: '+56 2 2222 3333',
            href: 'tel:+56222223333',
          }),
        ],
      }),
    );
    render(<DraftChannelsPanel {...props} />);
    expect(await screen.findByTestId('no-messaging')).toBeVisible();
    expect(screen.getByTestId('copy-text')).toBeVisible();
    expect(
      screen.getByRole('button', { name: /Abrir teléfono/ }),
    ).toBeVisible();
  });
});

describe('useDraftAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocked.updateRfqDraft.mockResolvedValue({ draft: draft() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });
  const setup = () =>
    renderHook(() =>
      useDraftAutosave({
        listId: 'list-1',
        runId: 'run-1',
        draftId: 'draft-1',
        initial: { subject: 'A', body: 'B' },
      }),
    );

  it('saves once after the user stops typing, with only what changed', async () => {
    const { result } = setup();
    act(() => result.current.setBody('B1'));
    act(() => result.current.setBody('B12'));
    expect(mocked.updateRfqDraft).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 10);
    });
    expect(mocked.updateRfqDraft).toHaveBeenCalledTimes(1);
    expect(mocked.updateRfqDraft).toHaveBeenCalledWith(
      'list-1',
      'run-1',
      'draft-1',
      { body: 'B12' },
    );
    expect(result.current.state).toBe('saved');
  });

  it('flush saves right away and does nothing when there is nothing new', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.flush();
    });
    expect(mocked.updateRfqDraft).not.toHaveBeenCalled();
    act(() => result.current.setSubject('Nuevo'));
    await act(async () => {
      await result.current.flush();
    });
    expect(mocked.updateRfqDraft).toHaveBeenCalledWith(
      'list-1',
      'run-1',
      'draft-1',
      { subject: 'Nuevo' },
    );
  });

  it('reports a failed save and keeps the text', async () => {
    mocked.updateRfqDraft.mockRejectedValue(
      new ApiError({ status: 500, code: 'INTERNAL', message: 'x' }),
    );
    const { result } = setup();
    act(() => result.current.setBody('perdido?'));
    await act(async () => {
      await result.current.flush();
    });
    expect(result.current.state).toBe('failed');
    expect(result.current.error).not.toBeNull();
    expect(result.current.body).toBe('perdido?');
  });
});

describe('comparison error messages', () => {
  it.each([
    'DRAFT_NOT_COMPARABLE',
    'SEARCH_RESULTS_OUTDATED',
    'OFFER_NOT_IN_RESULTS',
    'ALTERNATIVE_CONFIRMATION_REQUIRED',
    'SELECTION_EXISTS',
    'SELECTION_CHANGED',
    'QUANTITY_FIXED',
    'REGENERATE_CONFIRMATION_REQUIRED',
  ])('has a Spanish message for %s', (code) => {
    const text = messageForCode(code);
    expect(text).toBeTruthy();
    expect(text).not.toBe(code);
  });
});
