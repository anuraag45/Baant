import type { NudgeLanguage } from './messages';

/**
 * A small message catalog for the key screens. English is the default and the fallback.
 * Hinglish is Hindi in Roman letters, the way flatmates actually text.
 */
const EN = {
  'tab.home': 'Home',
  'tab.bills': 'Bills',
  'tab.activity': 'Activity',
  'tab.recap': 'Recap',
  'tab.add': 'Add expense',
  'home.get': 'You get',
  'home.owe': 'You owe',
  'home.settled': 'All settled',
  'home.getLine.one': 'One flatmate owes you in total.',
  'home.getLine.many': 'Flatmates owe you in total.',
  'home.oweLine': 'Settle up when you can. One tap below.',
  'home.settledLine': 'Nobody owes anybody. Nice.',
  'home.nothingYet': 'Nothing logged yet.',
  'home.whoOwes': 'Who owes whom',
  'home.latest': 'Latest',
  'home.seeAll': 'See all',
  'home.dueSoon': 'Due soon',
  'home.plan': 'Settle everything in {n} payments',
  'row.owesYou': 'owes you {amount}',
  'row.youOwe': 'you owe {amount}',
  'row.settledUp': 'settled up',
  'row.settle': 'Settle',
  'row.nudge': 'Nudge',
} as const;

export type MessageKey = keyof typeof EN;

const HI: Record<MessageKey, string> = {
  'tab.home': 'Home',
  'tab.bills': 'Bills',
  'tab.activity': 'Hisaab',
  'tab.recap': 'Recap',
  'tab.add': 'Kharcha add karo',
  'home.get': 'Tumhe milenge',
  'home.owe': 'Tumhe dene hain',
  'home.settled': 'Sab barabar',
  'home.getLine.one': 'Ek flatmate ke paise baaki hain.',
  'home.getLine.many': 'Flatmates ke paise baaki hain.',
  'home.oweLine': 'Jab ho sake chuka dena. Neeche ek tap.',
  'home.settledLine': 'Kisi ka kuch baaki nahi. Mast.',
  'home.nothingYet': 'Abhi kuch add nahi hua.',
  'home.whoOwes': 'Kaun kisko dega',
  'home.latest': 'Taaza',
  'home.seeAll': 'Sab dekho',
  'home.dueSoon': 'Jaldi due',
  'home.plan': 'Sab {n} payments mein barabar karo',
  'row.owesYou': 'tumhe dega {amount}',
  'row.youOwe': 'tumhe dena hai {amount}',
  'row.settledUp': 'hisaab barabar',
  'row.settle': 'Chukao',
  'row.nudge': 'Yaad dilao',
};

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function translator(language: NudgeLanguage): Translate {
  const table: Record<MessageKey, string> = language === 'hinglish' ? HI : EN;
  return (key, vars = {}) =>
    (table[key] ?? EN[key]).replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''));
}
