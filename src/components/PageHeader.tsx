import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './Icon';

export function PageHeader({
  title,
  eyebrow,
  back,
  actions,
}: {
  title: string;
  eyebrow?: string;
  back?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex items-start justify-between gap-3">
      <div className="min-w-0">
        {back ? (
          <Link href={back} className="tap -ml-2 mb-1 inline-flex items-center gap-1 rounded-full px-2 text-sm font-semibold text-accent-ink">
            <Icon name="back" size={18} /> Back
          </Link>
        ) : eyebrow ? (
          <p className="text-sm font-semibold text-muted">{eyebrow}</p>
        ) : null}
        <h1 className="truncate font-display text-[1.75rem] font-semibold leading-tight">{title}</h1>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </header>
  );
}

export function IconLink({ href, label, icon }: { href: string; label: string; icon: 'chart' | 'gear' }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="tap flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-ink"
    >
      <Icon name={icon} size={20} />
    </Link>
  );
}
