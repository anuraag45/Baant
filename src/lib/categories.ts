import type { CategoryId } from './ledger/model';

export const CATEGORY_META: Record<CategoryId, { label: string; emoji: string }> = {
  rent: { label: 'Rent', emoji: '🏠' },
  groceries: { label: 'Groceries', emoji: '🥬' },
  food: { label: 'Food and chai', emoji: '🍜' },
  utilities: { label: 'Electricity and gas', emoji: '💡' },
  internet: { label: 'Wifi and phone', emoji: '📶' },
  househelp: { label: 'House help', emoji: '🧹' },
  travel: { label: 'Travel', emoji: '🚕' },
  fun: { label: 'Fun', emoji: '🎬' },
  other: { label: 'Other', emoji: '🧾' },
};

export function categoryLabel(id: CategoryId): string {
  return CATEGORY_META[id].label;
}
