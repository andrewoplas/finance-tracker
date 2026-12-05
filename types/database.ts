// App-level row types, derived from the generated schema in ./supabase.ts.
// Regenerate that file with `npm run db:types`; never hand-edit column lists here.
import type { Tables } from './supabase'

export type AccountType = Tables<'accounts'>['type']
export type TransactionType = Tables<'transactions'>['type']
export type CategoryType = Tables<'categories'>['type']
export type BudgetPeriod = Tables<'budgets'>['period']

export type Profile = Tables<'profiles'>
export type Account = Tables<'accounts'>
export type Category = Tables<'categories'>
export type Wallet = Tables<'wallets'>

export type Transaction = Tables<'transactions'> & {
  account?: Account
  category?: Category
  to_account?: Account
  wallet?: Wallet
}

export type Budget = Tables<'budgets'> & {
  category?: Pick<Category, 'name' | 'icon' | 'color'> | null
}

export type RecurringTransaction = Tables<'recurring_transactions'> & {
  account?: Pick<Account, 'name'> | null
  category?: Pick<Category, 'name' | 'icon' | 'color'> | null
}
