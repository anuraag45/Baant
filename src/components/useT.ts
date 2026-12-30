'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { translator, type Translate } from '@/lib/i18n';
import { getPrefs, getServerPrefs, subscribePrefs } from '@/lib/prefs';

/** Labels in the language chosen in Settings. */
export function useT(): Translate {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefs, getServerPrefs);
  return useMemo(() => translator(prefs.nudgeLanguage), [prefs.nudgeLanguage]);
}
