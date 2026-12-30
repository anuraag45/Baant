import type { CategoryId } from './ledger/model';

/**
 * Local deterministic categorizer for shared household spending. Instant, offline, no network.
 * Vocabulary is Indian: delivery apps, cabs, railways, telecom, power boards, domestic help.
 * Rewritten from FinAllytics lib/ml-categorizer.js (same scoring idea, new dictionary).
 */

export type Categorization = { categoryId: CategoryId; confidence: number };

const KEYWORDS: Record<Exclude<CategoryId, 'other'>, string[]> = {
  rent: ['rent', 'house rent', 'flat rent', 'deposit', 'security deposit', 'brokerage', 'landlord', 'maintenance', 'society'],
  groceries: [
    'blinkit', 'zepto', 'bigbasket', 'big basket', 'instamart', 'swiggy instamart', 'dmart', 'jiomart',
    'grofers', 'milkbasket', 'grocery', 'groceries', 'kirana', 'sabzi', 'sabji', 'vegetables', 'fruits',
    'milk', 'doodh', 'eggs', 'atta', 'dal', 'rice', 'oil', 'paneer', 'bread', 'ration', 'supermarket',
  ],
  food: [
    'swiggy', 'zomato', 'eatsure', 'dominos', "domino's", 'pizza', 'burger', 'mcdonalds', 'kfc',
    'biryani', 'chai', 'tea', 'coffee', 'cafe', 'restaurant', 'dhaba', 'lunch', 'dinner', 'breakfast',
    'snacks', 'momos', 'maggi', 'thali', 'dosa', 'order food', 'takeaway', 'party', 'treat', 'ice cream',
  ],
  utilities: [
    'electricity', 'bijli', 'bescom', 'msedcl', 'tata power', 'adani electricity', 'bses', 'tneb',
    'water bill', 'water', 'cylinder', 'gas cylinder', 'lpg', 'indane', 'hp gas', 'bharatgas', 'piped gas',
    'mahanagar gas', 'igl', 'gas', 'jio', 'airtel', 'vodafone', 'recharge', 'mobile bill', 'prepaid',
    'postpaid', 'bsnl', 'dth', 'tata play',
  ],
  internet: ['wifi', 'wi-fi', 'broadband', 'internet', 'act fibernet', 'act', 'jiofiber', 'jio fiber', 'airtel xstream', 'hathway', 'router'],
  househelp: [
    'maid', 'bai', 'kaam wali', 'cook', 'cleaner', 'dhobi', 'laundry', 'urban company', 'urbancompany',
    'plumber', 'electrician', 'carpenter', 'pest control', 'sweeper', 'driver', 'watchman', 'iron wala',
    'press wala', 'cleaning',
  ],
  travel: [
    'ola', 'uber', 'rapido', 'namma yatri', 'auto', 'cab', 'taxi', 'metro', 'bus', 'redbus', 'irctc',
    'train', 'tatkal', 'flight', 'indigo', 'air india', 'makemytrip', 'goibibo', 'ixigo', 'petrol',
    'diesel', 'fuel', 'toll', 'fastag', 'parking', 'hotel', 'oyo', 'airbnb', 'hostel', 'trip', 'homestay',
  ],
  fun: [
    'netflix', 'hotstar', 'prime video', 'amazon prime', 'spotify', 'youtube premium', 'jiocinema',
    'sonyliv', 'zee5', 'bookmyshow', 'movie', 'cinema', 'pvr', 'inox', 'concert', 'gaming', 'steam',
    'playstation', 'bowling', 'club', 'pub', 'bar', 'beer', 'drinks', 'cricket', 'turf', 'gift',
  ],
};

/** Weak signals that are only trusted when nothing stronger matches. */
const AMBIGUOUS = new Set(['act', 'bus', 'auto', 'oil', 'dal', 'bar', 'club', 'water', 'gas', 'tea', 'party', 'trip']);

function normalize(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9'+&\s.-]/g, ' ').replace(/\s+/g, ' ').trim()} `;
}

/** Whole-word (or whole-phrase) match, allowing a plural "s". The haystack is space padded. */
function containsPhrase(haystack: string, key: string): boolean {
  return haystack.includes(` ${key} `) || haystack.includes(` ${key}s `);
}

/**
 * Guesses a category from a note or merchant text.
 * Exact keyword = 0.98. Whole-word match = 0.9 to 0.98 (longer keywords are more specific).
 * Ambiguous short words score lower. No match returns { categoryId: 'other', confidence: 0 }.
 */
export function categorize(text: string): Categorization {
  const clean = normalize(text ?? '');
  if (clean.trim().length < 2) {
    return { categoryId: 'other', confidence: 0 };
  }

  let best: Categorization = { categoryId: 'other', confidence: 0 };
  for (const [categoryId, keywords] of Object.entries(KEYWORDS) as [CategoryId, string[]][]) {
    for (const key of keywords) {
      let score = 0;
      if (clean.trim() === key) {
        score = AMBIGUOUS.has(key) ? 0.8 : 0.98;
      } else if (containsPhrase(clean, key)) {
        score = AMBIGUOUS.has(key) ? 0.7 : 0.9 + Math.min(key.length * 0.01, 0.07);
      }
      if (score > best.confidence) {
        best = { categoryId, confidence: Math.round(score * 100) / 100 };
      }
    }
  }
  return best;
}
