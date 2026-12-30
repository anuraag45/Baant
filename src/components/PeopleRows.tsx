'use client';

import { formatMoney } from '@/lib/core/money';
import { upiLink } from '@/lib/core/links';
import type { Member } from '@/lib/ledger/model';
import { nudgeHref, nudgeMessage } from '@/lib/messages';
import { getPrefs, getServerPrefs, subscribePrefs } from '@/lib/prefs';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { Avatar } from './people';
import { Icon } from './Icon';
import type { SettleTarget } from './SettleSheet';
import { useT } from './useT';

export function PersonRow({
  member,
  paise,
  householdName,
  householdId,
  meId,
  onSettle,
}: {
  member: Member;
  paise: number;
  householdName: string;
  householdId: string;
  meId: string;
  onSettle: (target: SettleTarget) => void;
}) {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefs, getServerPrefs);
  const t = useT();
  const owesMe = paise > 0;
  const iOwe = paise < 0;
  const amount = formatMoney(Math.abs(paise));

  let upiHref: string | undefined;
  if (iOwe && member.upiId) {
    try {
      upiHref = upiLink(member.upiId, member.name, Math.abs(paise), `Baant ${householdName}`);
    } catch {
      upiHref = undefined;
    }
  }
  const target: SettleTarget = {
    householdId,
    meId,
    otherId: member.id,
    otherName: member.name,
    paise,
    viaUpi: upiHref !== undefined,
  };
  const settleLabel = `Settle with ${member.name}`;

  return (
    <li className="flex items-center gap-3 py-3">
      <Link
        href={`/people/${member.id}`}
        className="flex min-w-0 flex-1 items-center gap-3"
      >
        <Avatar name={member.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{member.name}</p>
        <p
          className={`flex items-center gap-1 text-sm font-semibold ${
            owesMe ? 'text-get' : iOwe ? 'text-owe' : 'text-muted'
          }`}
        >
          {owesMe && <Icon name="arrowDown" size={14} />}
          {iOwe && <Icon name="arrowUp" size={14} />}
          {owesMe ? t('row.owesYou', { amount }) : iOwe ? t('row.youOwe', { amount }) : t('row.settledUp')}
        </p>
        </div>
      </Link>
      {paise !== 0 && (
        <div className="flex shrink-0 items-center gap-1">
          {owesMe && (
            <a
              href={nudgeHref(member.phone, nudgeMessage(member.name, paise, householdName, prefs.nudgeLanguage))}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Nudge ${member.name} on WhatsApp`}
              className="tap inline-flex items-center gap-1 rounded-full px-3 text-sm font-semibold text-accent-ink"
            >
              <Icon name="send" size={16} /> {t('row.nudge')}
            </a>
          )}
          {upiHref ? (
            <a
              href={upiHref}
              aria-label={settleLabel}
              className="btn-primary !px-4 !py-2 text-sm"
              onClick={() => onSettle(target)}
            >
              {t('row.settle')}
            </a>
          ) : (
            <button
              type="button"
              aria-label={settleLabel}
              className="btn-primary !px-4 !py-2 text-sm"
              onClick={() => onSettle(target)}
            >
              {t('row.settle')}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
