'use client'

import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { ACCOUNT_TYPES } from '@/lib/constants'
import { AccountType } from '@/types/database'
import { useRouter } from 'next/navigation'
import { saveRecord } from '@/lib/finance/records-client'
import { accountKind, isCard } from '@/lib/finance/balance-setup'

interface EditAccountDialogProps {
  account: { id: string; name: string; type: AccountType; balance: string | null }
  open: boolean
  onOpenChange: (open: boolean) => void
  demo?: boolean
}

/** Name and type only. The balance changes through "Set balance" or "Check balance". */
export function EditAccountDialog({ account, open, onOpenChange, demo = false }: EditAccountDialogProps) {
  const [loading, setLoading] = useState(false)
  const [name, setName] = useState(account.name)
  const [type, setType] = useState<AccountType>(account.type)
  const [error, setError] = useState('')
  const router = useRouter()
  // A set balance's sign depends on the type (a card's is what you owe), so a card can't
  // become a non-card account, or the other way round, once its balance is set.
  const locked = account.balance !== null
  const allowed = (value: AccountType) => !locked || isCard(value) === isCard(account.type)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!allowed(type)) return
    if (demo) { toast.message('Demo only. Nothing is saved.'); onOpenChange(false); return }
    setLoading(true)
    const failure = await saveRecord({ op: 'account.update', id: account.id, name, type, icon: ACCOUNT_TYPES.find(t => t.value === type)?.icon ?? null })
    if (failure) { setError(failure); setLoading(false); return }
    toast.success('Saved')
    onOpenChange(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="acc-dialog">
        <DialogHeader>
          <DialogTitle>Edit {account.name}</DialogTitle>
          <DialogDescription>Change the name or type. To change the balance, use Check balance in the account’s menu.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="txe-form">
          <label className="workflow-field">Name
            <input value={name} onChange={e => setName(e.target.value)} required maxLength={100} />
          </label>
          <label className="workflow-field">Type
            <select value={type} onChange={e => setType(e.target.value as AccountType)}>
              {ACCOUNT_TYPES.map(t => <option key={t.value} value={t.value} disabled={!allowed(t.value)}>{accountKind(t.value).emoji} {accountKind(t.value).label}</option>)}
            </select>
          </label>
          {locked && <p className="txe-note">{isCard(account.type) ? 'This card already has a balance, so it can’t become another kind of account. Add a new account instead.' : 'This account already has a balance, so it can’t become a credit card. Add a new account instead.'}</p>}
          {error && <p className="bud-error" role="alert">{error}</p>}
          <button type="submit" className="txe-btn txe-btn-ink" disabled={loading}>{loading ? 'Saving…' : 'Save'}</button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
