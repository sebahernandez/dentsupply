import type { ReactNode } from 'react';
import { AppShell } from '@/features/session/app-shell';

/** Signed-in accounts whose profile is still incomplete land here. */
export default function OnboardingLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <AppShell allowIncomplete>{children}</AppShell>;
}
