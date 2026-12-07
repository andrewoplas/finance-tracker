import { connection } from 'next/server';
import { QuickLook } from '@/components/review/quick-look';
import { demoCategories, demoTags } from '@/lib/finance/demo';
import { demoQuickLookAccounts, demoQuickLookItems } from '@/lib/finance/demo-quick-look';
import { manilaToday } from '@/lib/finance/core';

/** Quick look with made-up items; buttons move through the cards but nothing is sent or saved. */
export default async function DemoQuickLook() {
  // Items are dated relative to today, so render per request rather than at build time.
  await connection();
  const today = manilaToday();
  const items = demoQuickLookItems(today);
  return <QuickLook demo items={items} total={items.length} older={0} today={today}
    accounts={demoQuickLookAccounts} tags={demoTags} tagsAvailable
    categories={demoCategories.map(({ id, name }) => ({ id, name, type: 'expense' }))} />;
}
