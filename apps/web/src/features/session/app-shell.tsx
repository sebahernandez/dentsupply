'use client';

import { usePathname } from 'next/navigation';
import { Suspense, useState, type ReactNode } from 'react';
import { AppHeader } from '@/components/layout/app-header';
import { PublicHeader } from '@/components/layout/public-header';
import { PendingSearchContainer } from '@/features/search/pending-search-container';
import { CapabilitiesProvider, useCapabilities } from './capabilities-provider';
import { RequireSession } from './require-session';
import { useSession } from './session-provider';

/** Signed-in frame: header with navigation plus the session gate. */
export function AppShell({
  children,
  allowIncomplete = false,
  requireSession = true,
}: {
  children: ReactNode;
  allowIncomplete?: boolean;
  /** False only for pages anonymous visitors may use (search, HU-001). */
  requireSession?: boolean;
}) {
  return (
    <CapabilitiesProvider>
      <div className="flex min-h-full flex-1 flex-col">
        {/* usePathname() is request data: keep it out of the static shell. */}
        <Suspense fallback={null}>
          <ShellHeader />
        </Suspense>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
          {requireSession ? (
            <RequireSession allowIncomplete={allowIncomplete}>
              <PendingSearchContainer />
              {children}
            </RequireSession>
          ) : (
            <>
              <PendingSearchContainer />
              {children}
            </>
          )}
        </main>
      </div>
    </CapabilitiesProvider>
  );
}

function ShellHeader() {
  const { session, signOut } = useSession();
  const pathname = usePathname();
  const { state: capabilities } = useCapabilities();
  const [signingOut, setSigningOut] = useState(false);

  if (session.status === 'anonymous' || session.status === 'signed_out') {
    return <PublicHeader />;
  }
  if (session.status !== 'authenticated') return null;

  async function handleSignOut() {
    setSigningOut(true);
    // The session gate sends a signed-out visitor to /sign-in.
    await signOut();
  }

  return (
    <AppHeader
      userName={session.user.name}
      currentPath={pathname}
      signingOut={signingOut}
      onSignOut={handleSignOut}
      minimal={!session.user.profileComplete}
      accountType={session.user.accountType}
      showCatalogReview={
        capabilities.status === 'ready' &&
        capabilities.capabilities.catalogReview
      }
      showPlatform={
        capabilities.status === 'ready' &&
        capabilities.capabilities.platformAdmin
      }
    />
  );
}
