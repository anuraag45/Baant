import { AppShell } from '@/components/AppShell';
import { LedgerProvider } from '@/components/LedgerProvider';
import { SyncProvider } from '@/components/SyncProvider';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <LedgerProvider>
      <SyncProvider>
        <AppShell>{children}</AppShell>
      </SyncProvider>
    </LedgerProvider>
  );
}
