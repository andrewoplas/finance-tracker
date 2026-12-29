import type { IconName } from "../../components/ui/icon";

/** Rune icon for a tag (or bill) name, matched by case-insensitive keyword.
 * Order matters: the first matching rule wins. Unknown names get the neutral tag icon. */
const rules: [RegExp, IconName][] = [
  [/\b(income|salary|payday|pay|wage|bonus|freelance)\b/, "ArrowDownLeft"],
  [/\b(food|foodpanda|eating( out)?|dining|restaurant|lunch|dinner|breakfast|coffee|cafe|snack|bakery)\b/, "Apple"],
  [/\b(grocer(y|ies)|market|supermarket)\b/, "ShoppingCart"],
  [/\b(transport(ation)?|grab|taxi|ride|train|bus|jeep(ney)?|mrt|lrt|fare|commute|parking|toll)\b/, "Truck"],
  [/\b(motor(cycle)?|bike|fuel|gas|petrol)\b/, "Truck"],
  [/\b(utilit(y|ies)|electric(ity)?|meralco|water|internet|wifi|phone|load|pldt|globe|bills?)\b/, "Zap"],
  [/\b(subscriptions?|netflix|spotify|youtube|music|streaming|icloud|app ?store)\b/, "Tv"],
  [/\b(apartment|rent|condo|house|home|housing|dues)\b/, "House"],
  [/\b(gifts?|present|birthday|contribution|donation|charity)\b/, "Gift"],
  [/\b(health|medical|medicine|pharmacy|doctor|dental|hospital|insurance)\b/, "Heart"],
  [/\b(fitness|gym|workout)\b/, "Activity"],
  [/\b(sports?|badminton|basketball|tennis|volleyball|pickleball|golf)\b/, "Flag"],
  [/\b(office|work|supplies)\b/, "Folder"],
  [/\b(games?|gaming|steam|playstation|xbox|nintendo)\b/, "Puzzle"],
  [/\b(social|friends|party|drinks|bar|night ?out)\b/, "Users"],
  [/\b(apparel|clothes|clothing|shoes|fashion|shopping)\b/, "ShoppingBag"],
  [/\b(trips?|travel|holiday|vacation|flight|hotel)\b/, "Globe"],
  [/\b(installment|loan|debt|credit|card)\b/, "CreditCard"],
  [/\b(savings?|invest(ment)?s?)\b/, "Plant"],
  [/\b(education|school|tuition|books?|course)\b/, "Library"],
  [/\b(entertainment|movies?|cinema|concert)\b/, "Clapperboard"],
];

/** Any tag without a closer match, including pets (Rune has no animal icon). */
export const NEUTRAL_ICON: IconName = "Tag";
/** Money in: income entries, paydays, untagged income. */
export const INCOME_ICON: IconName = "ArrowDownLeft";
/** Money moved between your own accounts. */
export const TRANSFER_ICON: IconName = "ArrowLeftRight";
/** Spending with no tag yet. */
export const UNTAGGED_ICON: IconName = "CircleQuestionMark";
/** A bill with no closer match. */
export const BILL_ICON: IconName = "Calendar";

export function tagIcon(name: string | null | undefined): IconName;
export function tagIcon<F extends IconName | null>(name: string | null | undefined, fallback: F): IconName | F;
export function tagIcon(name: string | null | undefined, fallback: IconName | null = NEUTRAL_ICON): IconName | null {
  const text = (name ?? "").toLowerCase().replace(/[_&/-]+/g, " ");
  if (!text.trim()) return fallback;
  for (const [pattern, icon] of rules) if (pattern.test(text)) return icon;
  return fallback;
}
