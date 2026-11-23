import Link from 'next/link';
import type { ReactNode } from 'react';

/** Centered column used by the public screens (sign in, recovery, links). */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col items-center px-4 py-10">
      <Link href="/" className="mb-6 font-heading text-lg font-semibold">
        DentSupply
      </Link>
      <main className="w-full max-w-md">{children}</main>
    </div>
  );
}
