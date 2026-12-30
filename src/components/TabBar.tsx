'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { MessageKey } from '@/lib/i18n';
import { Icon, type IconName } from './Icon';
import { useT } from './useT';

const LEFT: { href: string; label: MessageKey; icon: IconName }[] = [
  { href: '/', label: 'tab.home', icon: 'home' },
  { href: '/bills', label: 'tab.bills', icon: 'calendar' },
];
const RIGHT: { href: string; label: MessageKey; icon: IconName }[] = [
  { href: '/activity', label: 'tab.activity', icon: 'list' },
  { href: '/recap', label: 'tab.recap', icon: 'chart' },
];

function Tab({ href, label, icon, active }: { href: string; label: MessageKey; icon: IconName; active: boolean }) {
  const t = useT();
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold ${
        active ? 'text-ink' : 'text-muted'
      }`}
    >
      <span
        className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
          active ? 'bg-accent/30' : ''
        }`}
      >
        <Icon name={icon} size={22} />
      </span>
      {t(label)}
    </Link>
  );
}

export function TabBar() {
  const pathname = usePathname();
  const t = useT();
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <div className="flex items-end px-2">
        {LEFT.map((t) => (
          <Tab key={t.href} {...t} active={isActive(t.href)} />
        ))}
        <div className="flex flex-1 justify-center">
          <Link
            href="/add"
            aria-label={t('tab.add')}
            className="-mt-6 mb-1 flex h-16 w-16 items-center justify-center rounded-full bg-accent text-on-accent shadow-fab transition-transform active:scale-95"
          >
            <Icon name="plus" size={30} strokeWidth={2.6} />
          </Link>
        </div>
        {RIGHT.map((t) => (
          <Tab key={t.href} {...t} active={isActive(t.href)} />
        ))}
      </div>
    </nav>
  );
}
