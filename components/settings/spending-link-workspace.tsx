'use client';
import { useCallback, useEffect, useState } from 'react';
import { SettingsHeading } from '@/components/settings/settings-heading';
import { widgetUrl, type LinkKind } from '@/lib/finance/spending-link';
type Link = { id: string; label: string; created_at: string; last_used_at: string | null };
async function send(action: string, body: unknown) {
  const response = await fetch(`/api/spending-links/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Please try again.');
  return result;
}

/** Create and revoke secret links that show this month's expense total so far. Shows a new link once. */
export function SpendingLinkWorkspace() {
  const [links, setLinks] = useState<Link[] | null>(null), [loadError, setLoadError] = useState('');
  const [label, setLabel] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [token, setToken] = useState(''), [copied, setCopied] = useState<LinkKind | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/spending-links/list', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setLinks(result.links); setLoadError('');
    } catch (error) { setLoadError(error instanceof Error ? error.message : 'Spending links unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setToken(''); setCopied(null);
    try { const result = await send('create', { label }); setToken(result.token); setLabel(''); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not create link.'); }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setBusy(true); setError('');
    try { await send('revoke', { id }); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not revoke link.'); }
    finally { setBusy(false); }
  }
  async function copy(kind: LinkKind) {
    try { await navigator.clipboard.writeText(widgetUrl(window.location.origin, token, kind)); setCopied(kind); } catch { setError('Select and copy the link manually.'); }
  }
  return <section className="sms-workspace settings-connection">
    <SettingsHeading icon="link" title="Widget links" badge="Totals only" description="A private link for a widget or shortcut that can't send an API key. It shows this month's spending and income, what's left in each budget and wallet, and your stats." />
    <p className="muted">Each link has three addresses with the same code: <code>/spending/</code> for the month&apos;s spending and income, <code>/budgets/</code> for your budgets and wallets, and <code>/stats/</code> for spending by tag and income by category. To switch, change that one word in the address. Stats shows this month; add <code>?month=2026-12</code> or <code>?year=2026</code> for another period. Add <code>?format=text</code> for plain text. Anyone with a link sees these names and totals, and through stats any month or year and where your income comes from, never your entries. Revoke a link to turn off all three.</p>
    {loadError && <div role="alert" className="notice">{loadError}<button type="button" className="text-button" onClick={load}>Retry</button></div>}
    {!links && !loadError && <p role="status">Loading…</p>}
    {links && links.length > 0 && <ul className="sms-keys">{links.map(link => <li key={link.id}><div><strong>{link.label}</strong><span className="muted">Created {link.created_at.slice(0, 10)}{link.last_used_at ? ` · last used ${link.last_used_at.slice(0, 10)}` : ' · not used yet'}</span></div><button type="button" className="text-button" disabled={busy} onClick={() => revoke(link.id)}>Revoke</button></li>)}</ul>}
    <form className="workflow-form sms-key-form" onSubmit={create}>
      <label className="workflow-field">Link name<input required maxLength={60} value={label} onChange={event => setLabel(event.target.value)} placeholder="Home Screen widget"/></label>
      <button className="solid-button" disabled={busy || !label.trim()}>{busy ? 'Working…' : 'Create link'}</button>
    </form>
    {token && <div className="notice"><p>Save this link now. It is shown only once.</p>
      {([['spending', 'Spending and income'], ['budgets', 'Budgets and wallets'], ['stats', 'Stats']] as const).map(([kind, name]) => <div key={kind} className="widget-address">
        <label className="workflow-field">{name}<input className="sms-secret" readOnly value={widgetUrl(window.location.origin, token, kind)} autoComplete="off" onFocus={event => event.currentTarget.select()}/></label>
        <button type="button" className="text-button" onClick={() => copy(kind)}>{copied === kind ? 'Copied' : 'Copy'}</button>
      </div>)}
      <button type="button" className="text-button" onClick={() => setToken('')}>I saved it</button></div>}
    {error && <p role="alert" className="notice">{error}</p>}
  </section>;
}
