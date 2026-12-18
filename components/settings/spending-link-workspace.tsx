'use client';
import { useCallback, useEffect, useState } from 'react';
import { SettingsHeading } from '@/components/settings/settings-heading';
import { spendingLinkUrl } from '@/lib/finance/spending-link';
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
  const [url, setUrl] = useState(''), [copied, setCopied] = useState(false);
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
    event.preventDefault(); setBusy(true); setError(''); setUrl(''); setCopied(false);
    try { const result = await send('create', { label }); setUrl(spendingLinkUrl(window.location.origin, result.token)); setLabel(''); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not create link.'); }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setBusy(true); setError('');
    try { await send('revoke', { id }); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not revoke link.'); }
    finally { setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setError('Select and copy the link manually.'); }
  }
  return <section className="sms-workspace settings-connection">
    <SettingsHeading icon="link" title="Spending link" badge="This month's total only" description="A private link that shows how much you've spent this month so far. Use it in a widget or shortcut that can't send an API key." />
    <p className="muted">Anyone with the link sees this month&apos;s total and how many expenses make it up, nothing else. Add <code>?format=text</code> to get just the amount, like <code>₱12,345.60</code>. Revoke a link to turn it off right away.</p>
    {loadError && <div role="alert" className="notice">{loadError}<button type="button" className="text-button" onClick={load}>Retry</button></div>}
    {!links && !loadError && <p role="status">Loading…</p>}
    {links && links.length > 0 && <ul className="sms-keys">{links.map(link => <li key={link.id}><div><strong>{link.label}</strong><span className="muted">Created {link.created_at.slice(0, 10)}{link.last_used_at ? ` · last used ${link.last_used_at.slice(0, 10)}` : ' · not used yet'}</span></div><button type="button" className="text-button" disabled={busy} onClick={() => revoke(link.id)}>Revoke</button></li>)}</ul>}
    <form className="workflow-form sms-key-form" onSubmit={create}>
      <label className="workflow-field">Link name<input required maxLength={60} value={label} onChange={event => setLabel(event.target.value)} placeholder="Home Screen widget"/></label>
      <button className="solid-button" disabled={busy || !label.trim()}>{busy ? 'Working…' : 'Create link'}</button>
    </form>
    {url && <div className="notice"><p>Save this link now. It is shown only once.</p><input aria-label="New spending link" className="sms-secret" readOnly value={url} autoComplete="off" onFocus={event => event.currentTarget.select()}/><button type="button" className="text-button" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button><button type="button" className="text-button" onClick={() => setUrl('')}>I saved it</button></div>}
    {error && <p role="alert" className="notice">{error}</p>}
  </section>;
}
