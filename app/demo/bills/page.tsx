import { connection } from "next/server";
import { BillsView } from "@/components/bills/bills-view";
import { manilaToday } from "@/lib/finance/core";
import { demoBills, demoInstallments } from "@/lib/finance/demo";

/** Demo Bills and paydays: made-up schedules, nothing is saved. */
export default async function DemoBillsPage() {
  // Dated relative to today, so render per request rather than at build time.
  await connection();
  const today = manilaToday();
  return <>
    <div className="demo-banner"><span><b>Demo</b> · Made-up numbers. Nothing is saved.</span></div>
    <BillsView demo items={demoBills(today)} installments={demoInstallments(today)} today={today} />
  </>;
}
