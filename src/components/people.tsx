import type { Member } from '@/lib/ledger/model';

export function personName(members: Member[], id: string, meId: string | undefined): string {
  if (id === meId) {
    return 'You';
  }
  return members.find((m) => m.id === id)?.name ?? 'Someone';
}

function hue(name: string): number {
  let h = 0;
  for (const ch of name) {
    h = (h * 31 + ch.charCodeAt(0)) % 360;
  }
  return h;
}

export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-display text-lg font-semibold text-ink"
      style={{ width: size, height: size, background: `hsl(${hue(name)} 60% 55% / 0.28)` }}
    >
      {initial}
    </span>
  );
}
