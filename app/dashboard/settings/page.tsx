import Link from "next/link";
import { TransactionExport } from "@/components/settings/transaction-export";
import { PageHeading } from "@/components/layout/page-heading";
import { QuickLogWorkspace } from '@/components/sms/quick-log-workspace';
import { ApiKeyWorkspace } from '@/components/settings/api-key-workspace';
import { SpendingLinkWorkspace } from '@/components/settings/spending-link-workspace';
import { SmsWorkspace } from "@/components/sms/sms-workspace"
import { TagManager } from "@/components/settings/tag-manager"
import { createClient } from '@/lib/supabase/server'
import { ThemePicker } from '@/components/theme-picker'
import { CategoryManager } from '@/components/settings/category-manager'
import { ProfileSettings } from '@/components/settings/profile-settings'
import { SettingsHeading } from '@/components/settings/settings-heading'
import { SettingsHashTab } from '@/components/settings/settings-tabs'
import { SETTINGS_TABS, parseSettingsTab, type SettingsTab } from '@/lib/finance/settings-tabs'
import { redirect } from 'next/navigation'
import { Icon } from '@/components/ui/icon'

/** Settings in four tabs (?tab=profile|tags|connections|data); each tab loads only what it shows. */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tab: SettingsTab = parseSettingsTab((await searchParams).tab)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  return (
    <div className="brand-page settings-page">
      <PageHeading title="Settings" action={<Link href="/docs" className="text-button">Documentation <Icon name="ArrowUpRight" size={16} /></Link>} description="Your profile, tags, connections and data." />
      <SettingsHashTab tab={tab} />
      <nav className="settings-nav settings-tabs" aria-label="Settings sections">
        {SETTINGS_TABS.map(t => <Link key={t.id} href={`/dashboard/settings?tab=${t.id}`} aria-current={t.id === tab ? 'page' : undefined} scroll={false}>{t.label}</Link>)}
      </nav>
      {tab === 'profile' && <ProfileTab userId={user.id} email={user.email ?? ''} />}
      {tab === 'tags' && <TagsTab userId={user.id} />}
      {tab === 'connections' && <section id="connections" className="settings-group" aria-labelledby="connections-title">
        <div className="settings-group-heading"><h2 id="connections-title">Connections</h2><p>Connect a shortcut or an assistant. Each connection uses its own key.</p></div>
        <div id="api-keys" className="surface"><ApiKeyWorkspace /></div>
        <div id="spending-link" className="surface"><SpendingLinkWorkspace /></div>
        <div id="transaction-api" className="surface"><SmsWorkspace /></div>
        <details className="surface settings-older">
          <summary>Older keys</summary>
          <p className="muted">API keys above replace these. Keys made here still work until you revoke them.</p>
          <div id="assistant-quick-log"><QuickLogWorkspace /></div>
        </details>
      </section>}
      {tab === 'data' && <section id="data" className="settings-group" aria-labelledby="data-title">
        <div className="settings-group-heading"><h2 id="data-title">Data</h2><p>Take a copy of your entries with you.</p></div>
        <TransactionExport userId={user.id} />
      </section>}
    </div>
  )
}

async function ProfileTab({ userId, email }: { userId: string; email: string }) {
  const supabase = await createClient()
  const { data: profile } = await supabase.from('profiles').select('*').eq('id', userId).single()
  return <section id="preferences" className="settings-group" aria-labelledby="preferences-title">
    <div className="settings-group-heading"><h2 id="preferences-title">Profile</h2><p>Your profile and how Finance looks.</p></div>
    <ProfileSettings profile={profile} userEmail={email} />
    <section className="surface"><SettingsHeading icon="appearance" title="Appearance" description="Choose a theme or follow your device. Saved on this browser." /><ThemePicker /></section>
    <section className="surface"><SettingsHeading icon="accounts" title="Accounts" description="Your bank, cash, cards and e-wallets, and their balances." /><Link className="text-button settings-link" href="/dashboard/accounts">Go to Accounts <Icon name="ArrowUpRight" size={16} /></Link></section>
  </section>
}

async function TagsTab({ userId }: { userId: string }) {
  const supabase = await createClient()
  const [{ data: categories }, tags] = await Promise.all([
    supabase.from('categories').select('*').eq('user_id', userId).order('type').order('name'),
    supabase.from("tags").select("id,name").eq("user_id", userId).order("name").limit(501),
  ])
  return <section id="organization" className="settings-group" aria-labelledby="organization-title">
    <div className="settings-group-heading"><h2 id="organization-title">Tags and categories</h2><p>Keep your entries organized.</p></div>
    <TagManager tags={tags.error || (tags.data?.length ?? 0) > 500 ? [] : tags.data ?? []} available={!tags.error && (tags.data?.length ?? 0) <= 500} />
    <CategoryManager categories={categories || []} />
  </section>
}
