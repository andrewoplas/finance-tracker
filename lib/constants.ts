import { AccountType, CategoryType } from '@/types/database'

/** Account types. Their icons come from accountKind (lib/finance/balance-setup.ts). */
export const ACCOUNT_TYPES: { value: AccountType; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank', label: 'Bank Account' },
  { value: 'e-wallet', label: 'E-Wallet' },
  { value: 'credit-card', label: 'Credit Card' },
  { value: 'savings', label: 'Savings' },
  { value: 'investment', label: 'Investment' },
]

export const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Food & Dining', color: '#ef4444' },
  { name: 'Transportation', color: '#f97316' },
  { name: 'Groceries', color: '#84cc16' },
  { name: 'Entertainment', color: '#8b5cf6' },
  { name: 'Utilities', color: '#eab308' },
  { name: 'Rent / Housing', color: '#6366f1' },
  { name: 'Health', color: '#ec4899' },
  { name: 'Shopping', color: '#14b8a6' },
  { name: 'Subscriptions', color: '#f43f5e' },
  { name: 'Education', color: '#0ea5e9' },
  { name: 'Travel', color: '#06b6d4' },
  { name: 'Gifts', color: '#d946ef' },
  { name: 'Fees & Charges', color: '#64748b' },
  { name: 'Other Expense', color: '#78716c' },
]

export const DEFAULT_INCOME_CATEGORIES = [
  { name: 'Salary', color: '#22c55e' },
  { name: 'Freelance', color: '#10b981' },
  { name: 'Investments', color: '#059669' },
  { name: 'Gifts Received', color: '#34d399' },
  { name: 'Other Income', color: '#6ee7b7' },
]

export const CURRENCY_SYMBOL = '₱'

export const formatCurrency = (amount: number): string => {
  return `${CURRENCY_SYMBOL}${Math.abs(amount).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export const formatDate = (date: string): string => {
  return new Date(date).toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}
