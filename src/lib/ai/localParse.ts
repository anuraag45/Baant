import { categorize } from '@/lib/categorize';
import { decimalTextToPaise } from './amountText';
import type { ParseContext, ParsedDraft } from './types';

/**
 * Reads pasted WhatsApp messages and UPI SMS on the device, with no network.
 * It handles Indian number grouping, "2k" and "1.5 lakh", Hinglish ("kal", "maine", "ne diye"),
 * payer words, "split with" and household member names. Gemini is only asked when this is unsure.
 */

export type LocalParseResult = {
  drafts: ParsedDraft[];
  /** Lowest confidence across drafts, 0 when nothing was found. */
  confidence: number;
  /** True for credit SMS such as "Rs 500 credited". Those are not shared expenses. */
  incoming: boolean;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const SUFFIX = String.raw`(?:(k)\b|\s*(lakhs?|lacs?)\b)?`;

const CUR_RE = new RegExp(String.raw`(?:₹|\brs\.?|\binr\b\.?|\brupees?\b)\s*${NUM}${SUFFIX}`, 'i');
const POST_RE = new RegExp(
  String.raw`\b${NUM}(?:(k)\b|\s*(lakhs?|lacs?)\b)?\s*(?:rs\b|rupees?\b|rupaye\b|rupay\b|₹|\/-)`,
  'i',
);
const VERB_RE = new RegExp(
  String.raw`\b(?:paid|pay|spent|spend|gave|give|sent|send|bought|diye|diya|dediye|kharcha|kharch|bhare|bhara|lagge|cost|bill)\s+(?:of\s+|was\s+)?(?:₹|rs\.?|inr)?\s*${NUM}${SUFFIX}`,
  'i',
);
const POST_VERB_RE = new RegExp(
  String.raw`\b${NUM}(?:(k)\b|\s*(lakhs?|lacs?)\b)?\s+(?:diye|diya|ka|ke|kharcha|spent|paid|bhare|bhara|lagge)\b`,
  'i',
);
const BARE_RE = /\b(\d[\d,]*(?:\.\d+)?)(?:(k)\b)?(?!\s*%)/i;

const EVERYONE_RE = /\b(?:everyone|everybody|all of us|all|sabme|sabhi|sab)\b/i;
const SPLIT_KEYWORD_RE =
  /\b(?:split(?:ting)?|shared?|divide[d]?|baant(?:na|o|e|ke)?|between|among|with)\b/gi;

/** Words that carry no meaning for the note when they sit at its edges. */
const EDGE_WORDS = new Set([
  'to', 'for', 'on', 'at', 'from', 'in', 'of', 'the', 'a', 'an', 'and', 'aur', 'by', 'via', 'was', 'is',
  'has', 'have', 'ka', 'ki', 'ke', 'ko', 'hai', 'tha', 'thi', 'liye', 'k', 'rs', 'inr', 'upi', 'with', 'so',
]);
/** Words dropped anywhere. They only describe the act of paying. */
const VERB_WORDS = new Set([
  'paid', 'pay', 'spent', 'spend', 'gave', 'give', 'sent', 'send', 'bought', 'diye', 'diya', 'dediye',
  'bhare', 'bhara', 'kharcha', 'kharch', 'ne', 'maine', 'mene', 'main', 'i', 'me', 'my', 'please', 'plz',
  'pls', 'debited', 'credited', 'split', 'karo', 'kar', 'do', 'lagge', 'bill',
]);

export function shiftDays(date: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number);
  const moved = new Date(Date.UTC(y, m - 1, d + days));
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, '0')}-${String(
    moved.getUTCDate(),
  ).padStart(2, '0')}`;
}

function isRealDate(y: number, m: number, d: number): boolean {
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function fullYear(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const n = parseInt(raw, 10);
  return raw.length === 2 ? 2000 + n : n;
}

/** Finds a date in the text. Returns it and the text with the date removed. */
function takeDate(text: string, today: string): { date: string | null; rest: string } {
  const todayYear = parseInt(today.slice(0, 4), 10);
  const pickPast = (y: number, m: number, d: number, explicitYear: boolean): string | null => {
    if (!isRealDate(y, m, d)) {
      return null;
    }
    let result = iso(y, m, d);
    if (!explicitYear && result > today) {
      result = isRealDate(y - 1, m, d) ? iso(y - 1, m, d) : result;
    }
    return result > today ? null : result;
  };

  const numeric = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/.exec(text);
  if (numeric) {
    const date = pickPast(fullYear(numeric[3], todayYear), Number(numeric[2]), Number(numeric[1]), true);
    return { date, rest: text.replace(numeric[0], ' ') };
  }
  const named = new RegExp(
    String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[-/ ]*(${MONTHS.join('|')})[a-z]*\.?(?:[-/ ,]*(\d{4}|\d{2})\b)?`,
    'i',
  ).exec(text);
  if (named) {
    const month = MONTHS.indexOf((named[2] ?? '').toLowerCase()) + 1;
    const explicit = Boolean(named[3]);
    const date = pickPast(fullYear(named[3], todayYear), month, Number(named[1]), explicit);
    return { date, rest: text.replace(named[0], ' ') };
  }
  const word = /\b(day before yesterday|parso|parson|yesterday|yday|kal|kl|today|aaj|tonight)\b/i.exec(text);
  if (word) {
    const w = (word[1] ?? '').toLowerCase();
    let offset = 0;
    if (w === 'yesterday' || w === 'yday' || w === 'kal' || w === 'kl') {
      offset = -1;
    } else if (w === 'day before yesterday' || w === 'parso' || w === 'parson') {
      offset = -2;
    }
    return { date: shiftDays(today, offset), rest: text.replace(word[0], ' ') };
  }
  return { date: null, rest: text };
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

type Aliases = {
  /** Lowercased alias -> canonical member name. */
  map: Map<string, string>;
  /** Regex source matching any alias as a whole word. */
  source: string;
  find: (text: string) => string[];
};

function buildAliases(members: string[]): Aliases {
  const map = new Map<string, string>();
  for (const name of members) {
    const full = name.trim();
    if (!full) {
      continue;
    }
    map.set(full.toLowerCase(), full);
  }
  for (const name of members) {
    const first = name.trim().split(/\s+/)[0] ?? '';
    if (first.length >= 2 && !map.has(first.toLowerCase())) {
      map.set(first.toLowerCase(), name.trim());
    }
  }
  const keys = [...map.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
  const source = keys.length > 0 ? `(?<![\\p{L}\\p{N}])(?:${keys.join('|')})(?![\\p{L}\\p{N}])` : '(?!)';
  return {
    map,
    source,
    find(text) {
      const found: string[] = [];
      for (const m of text.matchAll(new RegExp(source, 'giu'))) {
        const canonical = map.get(m[0].toLowerCase());
        if (canonical && !found.includes(canonical)) {
          found.push(canonical);
        }
      }
      return found;
    },
  };
}

function titleCaseIfShouting(text: string): string {
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length > 1 && letters === letters.toUpperCase()) {
    return text.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
  }
  return text;
}

function tidyNote(text: string): string {
  const tokens = text
    .replace(/[|~*_]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[,.;:!?()"'-]+|[,.;:!?()"'-]+$/g, ''))
    .filter((t) => t && !VERB_WORDS.has(t.toLowerCase()));
  while (tokens.length > 0 && EDGE_WORDS.has((tokens[0] ?? '').toLowerCase())) {
    tokens.shift();
  }
  while (tokens.length > 0 && EDGE_WORDS.has((tokens[tokens.length - 1] ?? '').toLowerCase())) {
    tokens.pop();
  }
  const note = titleCaseIfShouting(tokens.join(' ')).slice(0, 60).trim();
  return note.charAt(0).toUpperCase() + note.slice(1);
}

type Amount = { paise: number; marked: boolean; rest: string };

function takeAmount(text: string): Amount | null {
  const tries: [RegExp, boolean][] = [
    [CUR_RE, true],
    [POST_RE, true],
    [VERB_RE, true],
    [POST_VERB_RE, true],
    [BARE_RE, false],
  ];
  for (const [re, marked] of tries) {
    const m = re.exec(text);
    if (!m) {
      continue;
    }
    const paise = decimalTextToPaise(m[1] ?? '', m[2] ?? m[3]);
    if (paise === null) {
      continue;
    }
    // Keep a "paid" marker so payer rules ("Riya paid") still work after the number is removed.
    const rest = text.replace(m[0], re === VERB_RE || re === POST_VERB_RE ? ' paid ' : ' ');
    return { paise, marked, rest };
  }
  return null;
}

/** Removes reference numbers, account tails, balances, times and phone numbers so they are never read as amounts. */
function stripNoise(text: string): string {
  return text
    .replace(/\b(?:avl\.?|available)?\s*bal(?:ance)?\.?\s*(?:is)?\s*:?\s*(?:rs\.?|inr|₹)?\s*\d[\d,]*(?:\.\d+)?/gi, ' ')
    .replace(/\b(?:upi\s*)?(?:ref(?:erence)?|txn|utr|rrn)\.?\s*(?:no\.?|id|number)?\s*[:.-]?\s*\d+/gi, ' ')
    .replace(/\ba\/c\s*(?:no\.?)?\s*[x*]*\d+/gi, ' ')
    .replace(/\b[x*]{2,}\d{2,}\b/gi, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\b\d{10,}\b/g, ' ');
}

function takeSender(text: string, aliases: Aliases): { sender: string | null; rest: string } {
  const whatsapp =
    /^\s*\[?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\]?\s*-?\s*([^:]{1,40}):\s*/i.exec(
      text,
    );
  if (whatsapp) {
    const name = (whatsapp[1] ?? '').trim();
    return { sender: aliases.map.get(name.toLowerCase()) ?? name, rest: text.slice(whatsapp[0].length) };
  }
  const plain = /^\s*([\p{L}][\p{L} ]{0,30}):\s+/u.exec(text);
  if (plain) {
    const canonical = aliases.map.get((plain[1] ?? '').trim().toLowerCase());
    if (canonical) {
      return { sender: canonical, rest: text.slice(plain[0].length) };
    }
  }
  return { sender: null, rest: text };
}

type Payer = { payer: string | null; rest: string };

function takePayer(text: string, aliases: Aliases, ctx: ParseContext): Payer {
  const meName = ctx.meName?.trim();
  const resolve = (name: string): string => {
    const canonical = aliases.map.get(name.toLowerCase()) ?? name;
    return meName && canonical.toLowerCase() === meName.toLowerCase() ? 'me' : canonical;
  };
  const first =
    /\b(?:i|maine|mene|main)\s+(?:have\s+|ne\s+)?(?:paid|pay|gave|spent|bought|diya|diye|bhara|bhare|de\s+diya|de\s+diye|kharcha)\b/i.exec(
      text,
    ) ?? /\bpaid\s+by\s+me\b/i.exec(text);
  if (first) {
    return { payer: 'me', rest: text.replace(first[0], ' paid ') };
  }
  const by = new RegExp(String.raw`\bpaid\s+by\s+(${aliases.source})`, 'iu').exec(text);
  if (by) {
    return { payer: resolve(by[1] ?? ''), rest: text.replace(by[0], ' ') };
  }
  const subject = new RegExp(
    String.raw`(${aliases.source})\s+(?:ne\s+)?(?:(?:has\s+)?paid|pay|diya|diye|bhara|bhare|de\s+diya|de\s+diye|ne\s+(?:pay|paid|diya|diye|bhara|bhare))\b`,
    'iu',
  ).exec(text);
  if (subject) {
    return { payer: resolve(subject[1] ?? ''), rest: text.replace(subject[0], ' paid ') };
  }
  return { payer: null, rest: text };
}

type Split = { names: string[]; rest: string; recognised: boolean };

function takeSplit(text: string, aliases: Aliases): Split {
  // "split with Riya and Sam", "between Riya, Sam", "with Sam"
  for (const m of text.matchAll(SPLIT_KEYWORD_RE)) {
    const start = m.index ?? 0;
    const tail = text.slice(start);
    const stop = /[.;!?\n]|\bfor\b/i.exec(tail.slice(m[0].length));
    const segment = stop ? tail.slice(0, m[0].length + stop.index) : tail;
    const names = aliases.find(segment);
    const everyone = EVERYONE_RE.test(segment);
    if (names.length > 0 || everyone) {
      return { names, rest: text.slice(0, start) + ' ' + text.slice(start + segment.length), recognised: true };
    }
  }
  // Hinglish: "Riya aur Sam ke saath split karo"
  const joined = new RegExp(
    String.raw`((?:${aliases.source})(?:\s*(?:,|and|aur|&|\+)\s*(?:${aliases.source}))*)\s+(?:ke\s+)?(?:saath|sath)(?:\s+(?:split|baant\w*)(?:\s+(?:karo|kar\s+do|karna))?)?`,
    'iu',
  ).exec(text);
  if (joined) {
    return { names: aliases.find(joined[1] ?? ''), rest: text.replace(joined[0], ' '), recognised: true };
  }
  return { names: [], rest: text, recognised: false };
}

function merchantFromSms(text: string): string | null {
  const m =
    /\b(?:to|at|towards)\s+(?:vpa\s+)?([A-Za-z0-9@._&' -]{2,40}?)(?=\s*(?:[.,(]|\bon\b|\bref\b|\bupi\b|\bvia\b|\bthrough\b|\bfrom\b|\bhas\b|\bis\b|$))/i.exec(
      text,
    );
  if (!m) {
    return null;
  }
  const raw = (m[1] ?? '').trim();
  const handle = raw.includes('@') ? (raw.split('@')[0] ?? '') : raw;
  const cleaned = handle.replace(/[._]+/g, ' ').replace(/\b(?:pvt|ltd|limited|private)\b/gi, '').trim();
  return cleaned ? titleCaseIfShouting(cleaned) : null;
}

function parseOne(raw: string, ctx: ParseContext): { draft: ParsedDraft | null; incoming: boolean } {
  const aliases = buildAliases(ctx.members);
  const { sender, rest: afterSender } = takeSender(raw, aliases);
  const incoming =
    /\b(?:credited|received\s+from|refund(?:ed)?)\b/i.test(afterSender) && !/\b(?:debited|paid|sent|spent)\b/i.test(afterSender);
  if (incoming) {
    return { draft: null, incoming: true };
  }

  const { date, rest: afterDate } = takeDate(afterSender, ctx.today);
  const amount = takeAmount(stripNoise(afterDate));
  if (!amount) {
    return { draft: null, incoming: false };
  }
  const sms =
    /\b(?:debited|sent\s+to|paid\s+to|payment\s+of)\b/i.test(afterSender) &&
    /\b(?:upi|a\/c|vpa|bank|ref|debited)\b/i.test(afterSender);

  const payerResult = takePayer(amount.rest, aliases, ctx);
  let payer = payerResult.payer;
  if (!payer && sender) {
    payer =
      ctx.meName && sender.toLowerCase() === ctx.meName.trim().toLowerCase() ? 'me' : sender;
  }
  if (!payer && sms) {
    payer = 'me';
  }
  const split = takeSplit(payerResult.rest, aliases);

  let note = sms ? (merchantFromSms(split.rest) ?? '') : '';
  if (!note) {
    const forPart = /\bfor\s+(.+)$/i.exec(split.rest);
    note = tidyNote(forPart ? (forPart[1] ?? '') : split.rest);
  }
  if (note) {
    // A payer's own name left in the note ("Riya") is noise.
    const withoutNames = tidyNote(note.replace(new RegExp(aliases.source, 'giu'), ' '));
    note = withoutNames || note;
  }

  const fromNote = categorize(note);
  const category = fromNote.categoryId === 'other' ? categorize(split.rest) : fromNote;
  const payerName = payer && payer !== 'me' ? payer : null;
  const meLower = ctx.meName?.trim().toLowerCase();
  const splitWith = split.names.filter(
    (n) => n !== payerName && n.toLowerCase() !== meLower,
  );

  let confidence = amount.marked ? 0.55 : 0.3;
  if (note) {
    confidence += 0.2;
    if (category.confidence >= 0.7) {
      confidence += 0.05;
    }
  }
  if (sms) {
    confidence += 0.15;
  }
  if (payer) {
    confidence += 0.05;
  }
  if (split.recognised) {
    confidence += 0.05;
  }
  if (date) {
    confidence += 0.05;
  }

  return {
    draft: {
      amountPaise: amount.paise,
      note,
      date,
      payer,
      splitWith,
      categoryId: category.categoryId,
      confidence: Math.min(0.99, Math.round(confidence * 100) / 100),
    },
    incoming: false,
  };
}

export function localParse(text: string, ctx: ParseContext): LocalParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const perLine = lines.length > 1 ? lines.map((l) => parseOne(l, ctx)) : [];
  const fromLines = perLine.flatMap((r) => (r.draft ? [r.draft] : []));
  const single = fromLines.length >= 2 ? null : parseOne(lines.join(' '), ctx);

  const drafts = fromLines.length >= 2 ? fromLines : single?.draft ? [single.draft] : [];
  const incoming = drafts.length === 0 && (single?.incoming ?? perLine.some((r) => r.incoming));
  const confidence = drafts.length === 0 ? 0 : Math.min(...drafts.map((d) => d.confidence));
  return { drafts, confidence, incoming };
}
