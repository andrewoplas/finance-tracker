'use client'

import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { ACCOUNT_TYPES } from '@/lib/constants'
import { AccountType } from '@/types/database'
import { useRouter } from 'next/navigation'
import { saveRecord } from '@/lib/finance/records-client'
import { accountKind, isCard, observedBalance } from '@/lib/finance/balance-setup'

export function AddAccountButton({ demo = false }: { demo?: boolean }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('cash')
  const [balance, setBalance] = useState('')
  const [error, setError] = useState('')
  const router = useRouter()
  const card = isCard(type)

  const resetForm = () => { setName(''); setType('cash'); setBalance(''); setError(''); setLoading(false) }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // Blank means "not set yet"; for a card the amount typed is what you owe (stored negative).
    const opening = balance.trim() ? observedBalance(balance, type) : null
    if (balance.trim() && opening === null) { setError('Type an amount like 18,450 or 18450.50, or leave it blank.'); return }
    if (demo) { toast.message('Demo only. Nothing is saved.'); setOpen(false); resetForm(); return }
    setLoading(true)
    const failure = await saveRecord({
      op: 'account.create', name, type,
      icon: ACCOUNT_TYPES.find(t => t.value === type)?.icon ?? null,
      opening_balance: opening,
    })
    if (failure) { setError(failure); setLoading(false); return }
    toast.success(`${name.trim()} added`)
    setOpen(false)
    resetForm()
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={value => { setOpen(value); if (!value) resetForm() }}>
      <DialogTrigger asChild>
        <button type="button" className="txe-btn txe-btn-ink">+ Add account</button>
      </DialogTrigger>
      <DialogContent className="acc-dialog">
        <DialogHeader>
          <DialogTitle>Add account</DialogTitle>
          <DialogDescription>A bank, cash, card or e-wallet you want to keep track of.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="txe-form">
          <label className="workflow-field">Name
            <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. BDO Savings, Wallet" required maxLength={100} />
          </label>
          <label className="workflow-field">Type
            <select value={type} onChange={e => setType(e.target.value as AccountType)}>
              {ACCOUNT_TYPES.map(t => <option key={t.value} value={t.value}>{accountKind(t.value).emoji} {accountKind(t.value).label}</option>)}
            </select>
          </label>
          <label className="workflow-field">{card ? 'What you owe on it right now' : 'What’s in it right now'} <small>(optional, you can set it later)</small>
            <input inputMode="decimal" autoComplete="off" value={balance} onChange={e => { setBalance(e.target.value); setError('') }}
              placeholder={card ? '₱ you owe…' : '₱ 0.00'} aria-invalid={error ? true : undefined} />
          </label>
          {error && <p className="bud-error" role="alert">{error}</p>}
          <button type="submit" className="txe-btn txe-btn-ink" disabled={loading}>{loading ? 'Adding…' : 'Add account'}</button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
