'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from 'sonner'
import { Account, Category, RecurringTransaction } from '@/types/database'
import { useRouter } from 'next/navigation'
import { saveRecord } from '@/lib/finance/records-client'
import { manilaToday } from '@/lib/finance/core'

/** "+ Add a bill or payday": a repeating expense (bill) or income (payday) that logs itself when due. */
export function AddRecurringButton({ demo = false }: { demo?: boolean }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  
  const [type, setType] = useState<'income' | 'expense'>('expense')
  const [accountId, setAccountId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [frequency, setFrequency] = useState<RecurringTransaction['frequency']>('monthly')
  const [nextDate, setNextDate] = useState(manilaToday)

  const supabase = createClient()
  const router = useRouter()

  useEffect(() => {
    async function fetchData() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const [accountsRes, categoriesRes] = await Promise.all([
        supabase.from('accounts').select('*').eq('user_id', user.id).eq('is_archived', false),
        supabase.from('categories').select('*').eq('user_id', user.id),
      ])

      setAccounts(accountsRes.data || [])
      setCategories(categoriesRes.data || [])
    }

    if (open && !demo) fetchData()
  }, [open, supabase, demo])

  const filteredCategories = categories.filter(c => c.type === type)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (demo) {
      toast.message('Demo only. Sign in to add your bills and paydays.')
      return
    }
    if (type === 'expense' && !categoryId) {
      toast.error('Choose a category for this expense')
      return
    }
    setLoading(true)

    const error = await saveRecord({
      op: 'recurring.create',
      account_id: accountId,
      category_id: categoryId || null,
      type,
      amount: amount.replace(/[,\s₱]/g, ''),
      description: description || null,
      frequency,
      next_date: nextDate,
    })

    if (error) {
      toast.error(error)
      setLoading(false)
      return
    }

    toast.success(type === 'income' ? 'Payday added' : 'Bill added')
    setOpen(false)
    resetForm()
    router.refresh()
  }

  const resetForm = () => {
    setType('expense')
    setAccountId('')
    setCategoryId('')
    setAmount('')
    setDescription('')
    setFrequency('monthly')
    setNextDate(manilaToday())
    setLoading(false)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="txe-btn txe-btn-ink">+ Add a bill or payday</button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a bill or payday</DialogTitle>
          <DialogDescription>{demo ? 'Demo with made-up numbers. Nothing is saved.' : 'It logs itself on each due date, in Manila time.'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Type Toggle */}
          <div className="flex gap-2">
            {(['expense', 'income'] as const).map((t) => (
              <Button
                key={t}
                type="button"
                variant={type === t ? 'default' : 'outline'}
                onClick={() => setType(t)}
                className="flex-1"
                aria-pressed={type === t}
              >
                {t === 'expense' ? 'Bill (money out)' : 'Payday (money in)'}
              </Button>
            ))}
          </div>

          {/* Amount */}
          <div className="space-y-2">
            <Label htmlFor="amount">Amount</Label>
            <Input
              id="amount"
              type="number"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          {/* Account */}
          <div className="space-y-2">
            <Label>Account</Label>
            <Select value={accountId} onValueChange={setAccountId} required>
              <SelectTrigger>
                <SelectValue placeholder="Select account" />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((account) => (
                  <SelectItem key={account.id} value={account.id}>
                    {account.icon} {account.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Category */}
          <div className="space-y-2">
            <Label>Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger>
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                {filteredCategories.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.icon} {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Frequency */}
          <div className="space-y-2">
            <Label>How often</Label>
            <Select value={frequency} onValueChange={(v) => setFrequency(v as RecurringTransaction['frequency'])}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">Daily</SelectItem>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="semimonthly">Every 1st and 15th</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
                <SelectItem value="yearly">Yearly</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Next Date */}
          <div className="space-y-2">
            <Label htmlFor="nextDate">Next date</Label>
            <Input
              id="nextDate"
              type="date"
              value={nextDate}
              onChange={(e) => setNextDate(e.target.value)}
              required
            />
          </div>

          {/* Description */}
          <div className="space-y-2">
            <Label htmlFor="description">Name</Label>
            <Input
              id="description"
              placeholder={type === 'income' ? 'e.g., Payday' : 'e.g., Apartment rent'}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? 'Adding…' : type === 'income' ? 'Add payday' : 'Add bill'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
