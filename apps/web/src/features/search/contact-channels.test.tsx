import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ContactChannels } from './contact-channels';
import {
  channelLinkProps,
  isSafeChannelHref,
  safeChannels,
} from './contact-links';

const MESSAGE =
  'Hola, me interesa el producto Resina Ejemplo (código SKU-1). ¿Me pueden dar más información?';

const CHANNELS = [
  { kind: 'WHATSAPP', href: 'https://wa.me/56911112222?text=Hola' },
  { kind: 'EMAIL', href: 'mailto:ventas@proveedor.example.test?subject=x' },
  { kind: 'PHONE', href: 'tel:+56223456789' },
  { kind: 'PRODUCT_PAGE', href: 'https://tienda.example.test/p/1' },
] as const;

describe('contact links', () => {
  it('opens every channel in another tab without exposing this page', () => {
    for (const channel of CHANNELS) {
      expect(channelLinkProps(channel)).toEqual({
        href: channel.href,
        target: '_blank',
        rel: 'noopener noreferrer',
      });
    }
  });

  it('only allows https, mailto and tel', () => {
    expect(isSafeChannelHref('https://wa.me/1')).toBe(true);
    expect(isSafeChannelHref('mailto:a@b.test')).toBe(true);
    expect(isSafeChannelHref('tel:+5622345')).toBe(true);
    for (const unsafe of [
      'javascript:alert(1)',
      'data:text/html,x',
      'http://tienda.example.test',
      'ftp://x.test',
      'not a url',
      '',
    ]) {
      expect(isSafeChannelHref(unsafe)).toBe(false);
    }
  });

  it('drops unsafe channels', () => {
    const kept = safeChannels([
      ...CHANNELS,
      { kind: 'PRODUCT_PAGE', href: 'javascript:alert(1)' },
    ]);
    expect(kept).toHaveLength(4);
  });
});

describe('ContactChannels', () => {
  it('lists only the channels that exist, as plain links', () => {
    render(
      <ContactChannels
        channels={[CHANNELS[0], CHANNELS[3]]}
        message={MESSAGE}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'WhatsApp',
      'Página del producto',
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(screen.queryByText('Correo')).not.toBeInTheDocument();
  });

  it('says there is no channel instead of inventing one', () => {
    render(<ContactChannels channels={[]} message={MESSAGE} />);
    expect(screen.getByText('Sin canal de contacto registrado')).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('hides a channel with an unsafe link', () => {
    render(
      <ContactChannels
        channels={[{ kind: 'PRODUCT_PAGE', href: 'javascript:alert(1)' }]}
        message={MESSAGE}
      />,
    );
    expect(screen.getByText('Sin canal de contacto registrado')).toBeVisible();
  });

  it('shows the prefilled message only when a channel carries it', () => {
    const { unmount } = render(
      <ContactChannels channels={[CHANNELS[0]]} message={MESSAGE} />,
    );
    expect(screen.getByText(/Mensaje prellenado/)).toHaveTextContent(MESSAGE);
    unmount();
    render(<ContactChannels channels={[CHANNELS[2]]} message={MESSAGE} />);
    expect(screen.queryByText(/Mensaje prellenado/)).not.toBeInTheDocument();
  });

  it('says nothing until the user clicks, then only that the channel opened', async () => {
    render(<ContactChannels channels={[...CHANNELS]} message={MESSAGE} />);
    const status = screen.getByTestId('contact-status');
    expect(status).toBeEmptyDOMElement();

    const whatsapp = screen.getByRole('link', { name: 'WhatsApp' });
    whatsapp.addEventListener('click', (event) => event.preventDefault());
    await userEvent.click(whatsapp);
    expect(status).toHaveTextContent('Se abrió WhatsApp');

    const email = screen.getByRole('link', { name: 'Correo' });
    email.addEventListener('click', (event) => event.preventDefault());
    await userEvent.click(email);
    expect(status).toHaveTextContent('Se abrió tu aplicación de correo');

    expect(status.textContent).not.toMatch(/enviad|recibid/i);
  });
});
