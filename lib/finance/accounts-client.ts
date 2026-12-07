/** Accounts that can take new entries. /api/finance/context also returns
 * archived accounts (for history), so pickers and defaults must drop them. */
export function activeAccounts<T extends { id: string; name: string; is_archived?: boolean | null }>(accounts: T[] | null | undefined) {
  return (accounts ?? []).filter(account => !account.is_archived).map(({ id, name }) => ({ id, name }));
}
