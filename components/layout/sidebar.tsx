'use client'

import Link from 'next/link'
import { BrandLogo } from './brand-logo'
import { MonthlyLink } from '@/components/dashboard/monthly-link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Icon, type IconName } from '@/components/ui/icon'
import { navPlaces } from './nav-items'
import { useNeedsLookCount } from './needs-look-store'
import { createClient } from '@/lib/supabase/client'
import { useState } from 'react'
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetDescription } from '@/components/ui/sheet'

const secondaryItems: { href: string; label: string; icon: IconName }[] = [
  { href: '/dashboard/accounts', label: 'Accounts', icon: 'Wallet' },
  { href: '/dashboard/settings', label: 'Settings', icon: 'Settings' },
]

function SecondaryNav({ demo, onItemClick }: { demo: boolean; onItemClick?: () => void }) {
  const pathname = usePathname()
  const month = useSearchParams().get('month')
  const router = useRouter()
  const statsPath = `${demo ? '/demo' : '/dashboard'}/stats`
  const stats = <Link className="app-nav-link" href={month ? `${statsPath}?month=${month}` : statsPath} onClick={onItemClick}
    aria-current={pathname === statsPath ? 'page' : undefined}><Icon className="app-nav-icon" name="ChartBar" size={18} />Stats</Link>
  if (demo) {
    return <div className="app-nav-secondary">
      {stats}
      <Link className="app-nav-link" href="/demo/accounts" onClick={onItemClick} aria-current={pathname === '/demo/accounts' ? 'page' : undefined}><Icon className="app-nav-icon" name="Wallet" size={18} />Accounts</Link>
      <p className="app-nav-note">Demo with made-up numbers. Nothing is saved.</p>
      <Link className="app-nav-link" href="/login" onClick={onItemClick}><Icon className="app-nav-icon" name="LogIn" size={18} />Sign in</Link>
    </div>
  }
  async function logOut() {
    await createClient().auth.signOut()
    router.push('/login')
  }
  return <div className="app-nav-secondary">
    {stats}
    {secondaryItems.map(item => <Link key={item.href} className="app-nav-link" href={item.href} onClick={onItemClick}
      aria-current={pathname === item.href ? 'page' : undefined}>
      <Icon className="app-nav-icon" name={item.icon} size={18} />{item.label}
    </Link>)}
    <button type="button" className="app-nav-link app-nav-logout" onClick={logOut}>
      <Icon className="app-nav-icon" name="LogOut" size={18} />Log out
    </button>
  </div>
}

export function Sidebar({ demo = false }: { demo?: boolean }) {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  const search = useSearchParams()
  const needsLook = useNeedsLookCount()
  const month = search.get('month')
  const places = navPlaces({ pathname, view: search.get('view'), month, demo })
  const home = demo ? '/demo' : '/dashboard'

  return (
    <>
      {/* Phone: slim top bar; the four places live in the bottom tab bar. */}
      <header className="app-topbar">
        <Link href={home} aria-label="Finance, go to Today"><BrandLogo /></Link>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <button type="button" className="app-topbar-menu" aria-label={demo ? 'Demo menu' : 'Stats, accounts, settings and log out'}>
              <Icon name="Menu" size={20} />
            </button>
          </SheetTrigger>
          <SheetContent side="right" className="app-sheet w-72 p-0 border-l-0">
            <SheetTitle className="sr-only">{demo ? 'Demo menu' : 'Stats, accounts and settings'}</SheetTitle>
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
            <div key={place.name} className="app-nav-item">
              <MonthlyLink href={place.href} className="app-nav-link" aria-current={place.active ? 'page' : undefined}>
                <Icon className="app-nav-icon" name={place.icon} size={18} />
                {place.name}
              </MonthlyLink>
              {/* The count is its own link to Quick look (a link can't sit inside another link). */}
              {place.badge && needsLook > 0 && <Link className="app-nav-count" href={`${home}/inbox${month ? `?month=${month}` : ''}`}
                aria-current={pathname === `${home}/inbox` ? 'page' : undefined}
                aria-label={`Quick look: ${needsLook} ${needsLook === 1 ? 'thing needs' : 'things need'} a look`}>{needsLook}</Link>}
            </div>
          ))}
        </nav>
        <SecondaryNav demo={demo} />
      </aside>
    </>
  )
}
