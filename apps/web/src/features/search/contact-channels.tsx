'use client';

import { useState } from 'react';
import type { ContactChannelKind } from '@/lib/api/types';
import {
  channelLinkProps,
  safeChannels,
  type ContactChannel,
} from './contact-links';
import { CHANNEL_LABELS, CHANNEL_OPENED, NO_CHANNELS } from './labels';

/**
 * The channels the supplier registered for this offer (HU-005). Nothing opens
 * on its own: each one is a plain link the user clicks. The prefilled message
 * (product name and code only) is already inside the WhatsApp and mail links
 * and can be edited in the app they open. The page never says a message was
 * sent or received (it cannot know) and never records which channel was used.
 */
export function ContactChannels({
  channels,
  message,
}: {
  channels: ContactChannel[];
  message: string;
}) {
  const [opened, setOpened] = useState<ContactChannelKind | null>(null);
  const visible = safeChannels(channels);

  if (visible.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="no-channels">
        {NO_CHANNELS}
      </p>
    );
  }
  const prefilled = visible.some(
    (channel) => channel.kind === 'WHATSAPP' || channel.kind === 'EMAIL',
  );
  return (
    <div className="grid gap-2" data-testid="contact">
      <ul className="flex flex-wrap gap-2" aria-label="Canales de contacto">
        {visible.map((channel) => (
          <li key={`${channel.kind}:${channel.href}`}>
            <a
              {...channelLinkProps(channel)}
              onClick={() => setOpened(channel.kind)}
              className="inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] font-medium hover:bg-muted"
            >
              {CHANNEL_LABELS[channel.kind]}
            </a>
          </li>
        ))}
      </ul>
      {prefilled ? (
        <p className="text-xs text-muted-foreground">
          Mensaje prellenado (solo producto y código; puedes editarlo en la
          aplicación que se abra): «{message}»
        </p>
      ) : null}
      <p role="status" className="min-h-4 text-xs" data-testid="contact-status">
        {opened ? CHANNEL_OPENED[opened] : ''}
      </p>
    </div>
  );
}
