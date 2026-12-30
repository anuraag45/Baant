'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useLedger } from './LedgerProvider';
import { ReminderBadge } from './ReminderBadge';
import { OfflineBanner } from './OfflineBanner';
import { SignedOutBanner } from './SignedOutBanner';
import { Onboarding } from './Onboarding';
import { ScreenSkeleton } from './Skeletons';
import { TabBar } from './TabBar';
import { ToastHost } from './Toast';

export function AppShell({ children }: { children: ReactNode }) {
  const { ready, household, saveFailed } = useLedger();
  const pathname = usePathname();
  const showTabs = ready && household !== null && pathname !== '/add';

  let body: ReactNode;
  if (!ready) {
    body = <ScreenSkeleton />;
  } else if (!household) {
    return (
      <>
        <Onboarding />
        <ToastHost />
      </>
    );
  } else {
    body = children;
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-[480px] flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-on-accent"
      >
        Skip to content
      </a>
      <ReminderBadge />
      <OfflineBanner />
      <SignedOutBanner />
      {saveFailed && (
        <div role="alert" className="bg-owe-soft px-4 py-2 text-center text-sm font-semibold text-owe">
          This phone could not save your latest change. Export a backup from Settings.
        </div>
      )}
      <main
        id="main"
        tabIndex={-1}
        className={`flex-1 outline-none px-5 pt-[max(1.5rem,env(safe-area-inset-top))] ${
          showTabs ? 'pb-36' : 'pb-10'
        }`}
      >
        {body}
      </main>
      {showTabs && <TabBar />}
      <ToastHost />
    </div>
  );
}
