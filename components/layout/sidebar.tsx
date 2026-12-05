'use client'

import { BrandLogo } from "./brand-logo";

import { MonthlyLink as Link } from "@/components/dashboard/monthly-link";
import { usePathname, useSearchParams } from 'next/navigation'
import { cn } from '@/lib/utils'
import { Settings, Landmark, LogOut } from 'lucide-react'
import { navPlaces } from './nav-items'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useState } from 'react'
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetDescription } from '@/components/ui/sheet'

const secondaryItems = [
  { href: '/dashboard/accounts', label: 'Accounts', icon: Landmark },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings },
];

function NavContent({ onItemClick, secondaryOnly = false }: { onItemClick?: () => void; secondaryOnly?: boolean }) {
  const pathname = usePathname()
  const search = useSearchParams()
  const navItems = navPlaces({ pathname, view: search.get('view'), month: search.get('month') })
    .map(place => ({ href: place.href, label: place.name, icon: place.icon, active: place.active }))
  const bottomNavItems = secondaryItems.map(item => ({ ...item, active: pathname === item.href }))
  const monthlyHref = (href: string) => href
  const isCurrent = (href: string) => [...navItems, ...bottomNavItems].find(item => item.href === href)?.active ?? false
  const router = useRouter()
  const supabase = createClient()

  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.push('/login')
  }

  return (
    <div className="finance-nav flex flex-col h-full min-h-0">
      {/* Main Navigation */}
      {!secondaryOnly && <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4">
        <div className="space-y-1">
          {navItems.map((item) => {
            const isActive = isCurrent(item.href)
            return (
              <Link
                key={item.href}
                href={monthlyHref(item.href)}
                aria-current={isActive ? 'page' : undefined}
                onClick={onItemClick}
                className={cn(
                  'flex items-center gap-3 px-3 py-2.5 rounded-md text-sm group',
                  isActive
                    ? 'bg-accent text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                )}
              >
                <item.icon className={cn(
                  'h-5 w-5 transition-transform duration-200',
                  !isActive && ''
                )} />
                <span className={cn(
                  'font-medium',
                  isActive && 'font-semibold'
                )}>
                  {item.label}
                </span>
              </Link>
            )
          })}
        </div>

      </nav>}

      {/* Bottom Section */}
      <div className={cn('px-3 py-4', !secondaryOnly && 'border-t border-border/50')}>
        {bottomNavItems.map((item) => {
          const isActive = isCurrent(item.href)
          return (
            <Link
              key={item.href}
              href={monthlyHref(item.href)}
              aria-current={isActive ? 'page' : undefined}
              onClick={onItemClick}
              className={cn(
                'flex items-center gap-3 px-3 py-2.5 rounded-md text-sm group',
                isActive
                  ? 'bg-accent text-primary'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <item.icon className={cn(
                'h-5 w-5 transition-transform duration-200',
                !isActive && ''
              )} />
              <span className={cn(
                'font-medium',
                isActive && 'font-semibold'
              )}>
                {item.label}
              </span>
            </Link>
          )
        })}
        
        <Button
          variant="ghost"
          className="w-full justify-start gap-3 px-3 py-2.5 h-auto mt-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-xl transition-all duration-200"
          onClick={handleLogout}
        >
          <LogOut className="h-5 w-5" />
          <span className="font-medium">Log out</span>
        </Button>
      </div>
    </div>
  )
}

function Logo() { return <BrandLogo /> }

export function Sidebar() {
  const [open, setOpen] = useState(false)

  return (
    <>
      {/* Mobile Header */}
      <header className="lg:hidden fixed top-0 left-0 right-0 h-16 bg-background/80 backdrop-blur-lg border-b border-border/50 flex items-center justify-between px-4 z-50">
        <Logo />
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button aria-label="Accounts, settings and sign out" variant="ghost" size="icon" className="rounded-xl hover:bg-accent">
              <Settings className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-72 p-0 border-l-0">
            <SheetTitle className="sr-only">Accounts and settings</SheetTitle>
            <SheetDescription className="sr-only">Accounts, settings and sign out. The main places are in the tab bar.</SheetDescription>
            <div className="p-5 border-b border-border/50">
              <Logo />
            </div>
            <NavContent secondaryOnly onItemClick={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
      </header>

      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-56 bg-sidebar border-r border-sidebar-border h-dvh flex-col fixed left-0 top-0">
        <div className="p-5 border-b border-sidebar-border/50">
          <Logo />
        </div>
        <NavContent />
      </aside>
      
      {/* Spacer for fixed sidebar */}
      <div className="hidden lg:block w-56 flex-shrink-0" />
    </>
  )
}
