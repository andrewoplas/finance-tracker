import { connection } from "next/server";
import { AccountsView, type AccountRow } from "@/components/accounts/accounts-view";
import { manilaToday, monthOnly } from "@/lib/finance/core";
import { netWorth } from "@/lib/finance/net-worth";
import { demoAccounts } from "@/lib/finance/demo";

/** Demo Accounts: made-up balances, two still to set. Nothing is saved. */
export default async function DemoAccountsPage({ searchParams }: { searchParams: Promise<{ month?: string; setup?: string }> }) {
  await connection();
  const query = await searchParams;
  const today = manilaToday();
  const month = monthOnly.safeParse(query.month).success ? query.month! : today.slice(0, 7);
  const accounts = demoAccounts();
  const rows: AccountRow[] = accounts.map(({ opening_balance, ...a }) => ({ ...a, balance: opening_balance === null ? null : a.balance }));
  return <>
    <div className="demo-banner"><span><b>Demo</b> · Made-up numbers. Nothing is saved.</span></div>
    <AccountsView demo accounts={rows} worth={netWorth(accounts)} month={month} today={today} setup={query.setup === "1"}
      cards={[{ id: accounts[3].id, name: accounts[3].name, purchases: 864050, installments: 250000, payments: 500000 }]} />
  </>;
}
