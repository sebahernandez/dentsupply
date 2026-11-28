import type { ReactNode } from 'react';
import { PlatformGate } from '@/features/platform/platform-gate';

/** Administration area: PLATFORM_ADMIN only, not-found for everyone else. */
export default function Layout({ children }: { children: ReactNode }) {
  return <PlatformGate>{children}</PlatformGate>;
}
