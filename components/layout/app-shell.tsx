import { Suspense } from 'react'
import { Sidebar } from './sidebar'
import { BottomNavigation } from './bottom-navigation'
import { LogBar } from '@/components/transactions/log-bar'

/** Shared frame for the app and the demo: sidebar (tab bar on phones),
 * the "What did you spend?" bar on top of every page, then the page. */
export function AppShell({ children, demo = false }: { children: React.ReactNode; demo?: boolean }) {
  return (
    <div className="app-shell">
      <a className="app-skip" href="#app-content">Skip to content</a>
      <Suspense><Sidebar demo={demo} /></Suspense>
      <main className="app-main">
        <LogBar demo={demo} />
        <div className="app-page" id="app-content" tabIndex={-1}>{children}</div>
      </main>
      <Suspense><BottomNavigation demo={demo} /></Suspense>
    </div>
  )
}
