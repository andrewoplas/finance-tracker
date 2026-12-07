'use client'

import Link from 'next/link'
import { BrandLogo } from './brand-logo'
import { MonthlyLink } from '@/components/dashboard/monthly-link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Menu } from 'lucide-react'
import { navPlaces } from './nav-items'
import { useNeedsLookCount } from './needs-look-store'
import { createClient } from '@/lib/supabase/client'
import { useState } from 'react'
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetDescription } from '@/components/ui/sheet'

const secondaryItems = [
  { href: '/dashboard/accounts', label: 'Accounts', emoji: '🏦' },
  { href: '/dashboard/settings', label: 'Settings', emoji: '⚙️' },
]

function SecondaryNav({ demo, onItemClick }: { demo: boolean; onItemClick?: () => void }) {
  const pathname = usePathname()
  const router = useRouter()
  if (demo) {
    return <div className="app-nav-secondary">
      <p className="app-nav-note">Demo with made-up numbers. Nothing is saved.</p>
      <Link className="app-nav-link" href="/login" onClick={onItemClick}><span className="app-nav-emoji" aria-hidden="true">🔑</span>Sign in</Link>
    </div>
  }
  async function logOut() {
    await createClient().auth.signOut()
    router.push('/login')
  }
  return <div className="app-nav-secondary">
    {secondaryItems.map(item => <Link key={item.href} className="app-nav-link" href={item.href} onClick={onItemClick}
      aria-current={pathname === item.href ? 'page' : undefined}>
      <span className="app-nav-emoji" aria-hidden="true">{item.emoji}</span>{item.label}
    </Link>)}
    <button type="button" className="app-nav-link app-nav-logout" onClick={logOut}>
      <span className="app-nav-emoji" aria-hidden="true">👋</span>Log out
    </button>
  </div>
}

export function Sidebar({ demo = false }: { demo?: boolean }) {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  const search = useSearchParams()
  const needsLook = useNeedsLookCount()
  const places = navPlaces({ pathname, view: search.get('view'), month: search.get('month'), demo })
  const home = demo ? '/demo' : '/dashboard'

  return (
    <>
      {/* Phone: slim top bar; the four places live in the bottom tab bar. */}
      <header className="app-topbar">
        <Link href={home} aria-label="Finance, go to Today"><BrandLogo /></Link>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <button type="button" className="app-topbar-menu" aria-label={demo ? 'Demo menu' : 'Accounts, settings and log out'}>
              <Menu size={20} aria-hidden="true" />
            </button>
          </SheetTrigger>
          <SheetContent side="right" className="app-sheet w-72 p-0 border-l-0">
            <SheetTitle className="sr-only">{demo ? 'Demo menu' : 'Accounts and settings'}</SheetTitle>
            <SheetDescription className="sr-only">The four main places are in the tab bar at the bottom.</SheetDescription>
            <div className="app-sheet-logo"><BrandLogo /></div>
            <SecondaryNav demo={demo} onItemClick={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
      </header>

      <aside className="app-sidebar">
        <Link className="app-sidebar-logo" href={home} aria-label="Finance, go to Today"><BrandLogo /></Link>
        <nav aria-label="Main" className="app-nav">
          {places.map(place => (
            <MonthlyLink key={place.name} href={place.href} className="app-nav-link" aria-current={place.active ? 'page' : undefined}>
              <span className="app-nav-emoji" aria-hidden="true">{place.emoji}</span>
              {place.name}
              {place.badge && needsLook > 0 && <span className="app-nav-count"><span aria-hidden="true">{needsLook}</span><span className="sr-only">, {needsLook} {needsLook === 1 ? 'thing needs' : 'things need'} a quick look</span></span>}
            </MonthlyLink>
          ))}
        </nav>
        <SecondaryNav demo={demo} />
      </aside>
    </>
  )
}
