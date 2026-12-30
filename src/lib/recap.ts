import { formatMoney } from './core/money';
import { categoryLabel } from './categories';
import type { CategoryId } from './ledger/model';
import type { MonthSummary } from './ledger/selectors';

/** One plain-language line about the month, computed locally. */
/** Short nouns that read well inside a sentence. */
const SENTENCE_NAME: Partial<Record<CategoryId, string>> = {
  food: 'food',
  utilities: 'utility bills',
  internet: 'wifi and phone',
  househelp: 'house help',
};

function plainName(id: CategoryId): string {
  return SENTENCE_NAME[id] ?? categoryLabel(id).toLowerCase();
}

export function recapSentences(summary: MonthSummary): string[] {
  if (summary.totalPaise === 0) {
    return ['No shared spending yet this month.'];
  }
  const lines: string[] = [];
  const top = summary.byCategory.slice(0, 2);
  const topPaise = top.reduce((sum, c) => sum + c.paise, 0);
  const share = Math.round((topPaise * 100) / summary.totalPaise);
  const names = top.map((c) => plainName(c.categoryId));
  const joined = names.length === 2 ? `${names[0]} and ${names[1]}` : (names[0] ?? 'spending');
  lines.push(
    `${capitalize(joined)} ${names.length === 2 ? 'were' : 'was'} ${share}% of ${formatMoney(summary.totalPaise)}.`,
  );

  const mover = summary.byCategory
    .filter((c) => c.changePct !== null && c.changePct !== 0 && c.previousPaise > 0)
    .sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0))[0];
  if (mover && mover.changePct !== null) {
    const verb = mover.changePct > 0 ? 'rose' : 'fell';
    lines.push(`${capitalize(plainName(mover.categoryId))} ${verb} ${Math.abs(mover.changePct)}%.`);
  }
  if (summary.changePct !== null) {
    if (summary.changePct === 0) {
      lines.push('Same as last month overall.');
    } else {
      lines.push(
        `Overall ${summary.changePct > 0 ? 'up' : 'down'} ${Math.abs(summary.changePct)}% from last month.`,
      );
    }
  }
  return lines;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
