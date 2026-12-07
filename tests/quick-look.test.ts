import test from "node:test";
import assert from "node:assert/strict";
import {
  CARD_ARM_MS, cardKeyAllowed, quickLookSince, categoryByAccount, entryInstant, exactIlikePatterns, findDuplicateMatch, mergeQueue, tagSuggestions, timeLeftLabel,
  type QuickLookItem,
} from "../lib/finance/quick-look";
import type { Entry } from "../lib/finance/core";

const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tag = (n: number) => id("4", n);

test("tag suggestions put same-description tags first, then the most-used tags, three at most", () => {
  const valid = new Set([1, 2, 3, 4, 5].map(tag));
  const suggestions = tagSuggestions({
    description: "  pldt ",
    sameDescription: [
      { description: "PLDT", tag_ids: [tag(1)] },
      { description: "pldt", tag_ids: [tag(1), tag(2)] },
      { description: "PLDT Home", tag_ids: [tag(5)] }, // not the same description
      { description: "Pldt", tag_ids: [id("4", 99)] }, // deleted tag
    ],
    recentTagIds: [[tag(3)], [tag(3), tag(1)], [tag(4)], [tag(3)]],
    validTagIds: valid,
  });
  assert.deepEqual(suggestions, [tag(1), tag(2), tag(3)]);
  // No history for the description: most-used first, ties to the most recent.
  assert.deepEqual(tagSuggestions({ description: "New place", sameDescription: [], recentTagIds: [[tag(4)], [tag(2)], [tag(2)], [tag(4)], [tag(5)]], validTagIds: valid }), [tag(4), tag(2), tag(5)]);
  assert.deepEqual(tagSuggestions({ description: "x", sameDescription: [], recentTagIds: [], validTagIds: valid }), []);
});

test("each card's default category is the one used most on that account", () => {
  const valid = new Set(["c1", "c2", "c3"]);
  const guess = categoryByAccount([
    { account_id: "a", category_id: "c2" },
    { account_id: "a", category_id: "c1" },
    { account_id: "a", category_id: "c1" },
    { account_id: "b", category_id: "c3" },
    { account_id: "b", category_id: "c2" },
    { account_id: "c", category_id: "gone" },
    { account_id: "c", category_id: null },
  ], valid);
  assert.equal(guess.get("a"), "c1");
  assert.equal(guess.get("b"), "c3"); // tie: most recent wins
  assert.equal(guess.has("c"), false);
});

test("the queue merges every source oldest first and stops at the cap", () => {
  const transaction = (n: number, at: string) => ({ kind: "transaction", id: id("3", n), at, suggestions: [], categoryGuess: null } as unknown as QuickLookItem);
  const sms = (n: number, at: string) => ({ kind: "sms", id: id("5", n), at } as unknown as QuickLookItem);
  const duplicate = (n: number, at: string) => ({ kind: "duplicate", id: id("6", n), at } as unknown as QuickLookItem);
  const items = [
    sms(1, "2026-12-05T02:00:00.000Z"),
    transaction(1, entryInstant({ date: "2026-12-05", time: "09:30" })), // 01:30Z
    duplicate(1, "2026-12-07T00:00:00+00:00"),
    transaction(2, entryInstant({ date: "2026-12-01", time: null })),
    sms(2, "2026-12-05T02:00:00.000Z"),
    transaction(3, entryInstant({ date: "2026-12-05", time: "10:00:00" })), // 02:00Z, same instant as sms 1 and 2
  ];
  assert.deepEqual(mergeQueue(items).map(item => item.id), [
    id("3", 2), id("3", 1), id("3", 3), id("5", 1), id("5", 2), id("6", 1),
  ]);
  assert.equal(mergeQueue(items, 2).length, 2);
  assert.equal(entryInstant({ date: "2026-12-05", time: "09:30" }), "2026-12-05T01:30:00.000Z");
  assert.equal(entryInstant({ date: "2026-12-05", time: null }), "2026-12-04T16:00:00.000Z");
});

test("description patterns match exactly: wildcards escaped, values quoted, duplicates folded", () => {
  assert.deepEqual(exactIlikePatterns(["PLDT", "pldt ", "50% off", "a_b", 'say "hi", ok', "back\\slash", "  "]), [
    '"pldt"', '"50\\\\% off"', '"a\\\\_b"', '"say \\"hi\\", ok"', '"back\\\\\\\\slash"',
  ]);
});

test("a held-back quick log finds the entry it repeats", () => {
  const entry = { account_id: "a", amount: "250.00", date: "2026-12-07", description: "Lunch" } as Entry;
  const match = findDuplicateMatch(entry, [
    { id: "1", account_id: "a", amount: 250, date: "2026-12-06", description: "Lunch" },
    { id: "2", account_id: "b", amount: 250, date: "2026-12-07", description: "Lunch" },
    { id: "3", account_id: "a", amount: 250, date: "2026-12-07", description: " lunch " },
  ]);
  assert.equal(match?.id, "3");
  assert.equal(findDuplicateMatch(entry, []), null);
});

test("time left is a rough, friendly estimate", () => {
  assert.equal(timeLeftLabel(0), "");
  assert.equal(timeLeftLabel(3), "under a minute left");
  assert.equal(timeLeftLabel(5), "about a minute left");
  assert.equal(timeLeftLabel(30), "about 5 minutes left");
});

test("held keys never act, and a new card waits for a key release and a short pause", () => {
  const fresh = { keyUpSinceShown: false, msSinceShown: 0 };
  const settled = { keyUpSinceShown: true, msSinceShown: CARD_ARM_MS };
  // Auto-repeat from a held key is ignored for every shortcut, even on a settled card.
  for (const key of ["Enter", "1", "s"]) assert.equal(cardKeyAllowed({ key, repeat: true, ...settled }), false, key);
  // A fresh card ignores Enter and number keys until a keyup has happened and 400ms passed.
  assert.equal(cardKeyAllowed({ key: "Enter", repeat: false, ...fresh }), false);
  assert.equal(cardKeyAllowed({ key: "Enter", repeat: false, keyUpSinceShown: true, msSinceShown: CARD_ARM_MS - 1 }), false);
  assert.equal(cardKeyAllowed({ key: "2", repeat: false, keyUpSinceShown: false, msSinceShown: 5000 }), false);
  assert.equal(cardKeyAllowed({ key: "Enter", repeat: false, ...settled }), true);
  assert.equal(cardKeyAllowed({ key: "3", repeat: false, ...settled }), true);
  // Skipping never writes, so a deliberate S works straight away.
  assert.equal(cardKeyAllowed({ key: "S", repeat: false, ...fresh }), true);
});

test("Quick look covers this month and last month, from the first of last month", () => {
  assert.equal(quickLookSince("2026-12-08"), "2026-11-01");
  assert.equal(quickLookSince("2026-12-01"), "2026-11-01");
  assert.equal(quickLookSince("2026-03-31"), "2026-02-01");
  assert.equal(quickLookSince("2027-01-01"), "2026-12-01");
  assert.equal(quickLookSince("2027-01-31"), "2026-12-01");
  assert.equal(quickLookSince("2026-10-15"), "2026-09-01");
});
