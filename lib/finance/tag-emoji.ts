/** Emoji for a tag (or bill) name, matched by case-insensitive keyword.
 * Order matters: the first matching rule wins. Unknown names get a neutral coin. */
const rules: [RegExp, string][] = [
  [/\b(income|salary|payday|pay|wage|bonus|freelance)\b/, "💼"],
  [/\b(food|dining|restaurant|lunch|dinner|breakfast|coffee|cafe|snack|bakery)\b/, "🍜"],
  [/\b(grocer(y|ies)|market|supermarket)\b/, "🛒"],
  [/\b(transport(ation)?|grab|taxi|ride|train|bus|jeep(ney)?|mrt|lrt|fare|commute|parking|toll)\b/, "🚗"],
  [/\b(motor(cycle)?|bike|fuel|gas|petrol)\b/, "🏍️"],
  [/\b(utilit(y|ies)|electric(ity)?|meralco|water|internet|wifi|phone|load|pldt|globe|bills?)\b/, "💡"],
  [/\b(subscriptions?|netflix|spotify|youtube|music|streaming|icloud|app ?store)\b/, "📺"],
  [/\b(apartment|rent|condo|house|home|housing|dues)\b/, "🏠"],
  [/\b(gifts?|present|birthday|contribution|donation|charity)\b/, "🎁"],
  [/\b(health|medical|medicine|pharmacy|doctor|dental|hospital|insurance)\b/, "💊"],
  [/\b(fitness|gym|workout)\b/, "💪"],
  [/\b(sports?|badminton|basketball|tennis|volleyball|pickleball|golf)\b/, "🏸"],
  [/\b(office|work|supplies)\b/, "🗂️"],
  [/\b(games?|gaming|steam|playstation|xbox|nintendo)\b/, "🎮"],
  [/\b(social|friends|party|drinks|bar|night ?out)\b/, "🥂"],
  [/\b(apparel|clothes|clothing|shoes|fashion|shopping)\b/, "👕"],
  [/\b(trip|travel|holiday|vacation|flight|hotel)\b/, "✈️"],
  [/\b(installment|loan|debt|credit|card)\b/, "💳"],
  [/\b(savings?|invest(ment)?s?)\b/, "🏦"],
  [/\b(education|school|tuition|books?|course)\b/, "📚"],
  [/\b(pets?|dog|cat|vet)\b/, "🐾"],
  [/\b(entertainment|movies?|cinema|concert)\b/, "🎬"],
];

export const NEUTRAL_EMOJI = "🪙";

export function tagEmoji(name: string | null | undefined, fallback = NEUTRAL_EMOJI): string {
  const text = (name ?? "").toLowerCase().replace(/[_&/-]+/g, " ");
  if (!text.trim()) return fallback;
  for (const [pattern, emoji] of rules) if (pattern.test(text)) return emoji;
  return fallback;
}
