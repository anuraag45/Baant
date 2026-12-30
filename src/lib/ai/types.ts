import type { CategoryId } from '@/lib/ledger/model';

/** One expense the user has not confirmed yet. Money is integer paise, dates are local YYYY-MM-DD. */
export type ParsedDraft = {
  amountPaise: number;
  note: string;
  /** null means "today". */
  date: string | null;
  /** 'me', a household member name, or null when the text does not say. */
  payer: string | null;
  /** Household member names to split with (not including the payer or me). Empty means everyone. */
  splitWith: string[];
  categoryId: CategoryId;
  /** 0 to 1. Below 0.7 the user is nudged to double check. */
  confidence: number;
};

export type ReceiptItem = { name: string; paise: number };

export type ReceiptDraft = ParsedDraft & { items: ReceiptItem[] };

export type AiFailure = 'no_key' | 'quota' | 'timeout' | 'bad_output' | 'error';

/** What the API routes can answer with, on top of the Gemini reasons. */
export type RouteFailure = AiFailure | 'bad_input' | 'too_large';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; reason: RouteFailure };

export type AiResult<T> = { ok: true; data: T } | { ok: false; reason: AiFailure };

export type ParseContext = {
  /** Names of every household member, including the person pasting. */
  members: string[];
  /** The name of the person pasting. First person words ("I paid") map to them. */
  meName?: string;
  /** Local today, YYYY-MM-DD. */
  today: string;
};

export type ParseData = {
  drafts: ParsedDraft[];
  source: 'local' | 'ai';
  /** Set when Gemini was wanted but not used, so the UI can explain quietly. */
  aiSkipped?: AiFailure | 'offline';
};

export const LOCAL_CONFIDENT = 0.7;
