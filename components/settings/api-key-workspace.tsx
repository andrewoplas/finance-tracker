'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { SettingsHeading } from '@/components/settings/settings-heading';
import { Icon } from '@/components/ui/icon';
type Scope = 'read' | 'write';
type Key = { id: string; label: string; scope: Scope; expires_at: string; revoked_at: string | null; last_used_at: string | null };
const scopeLabel = (scope: Scope) => (scope === 'write' ? 'Read and write' : 'Read only');
async function send(action: string, body: unknown) {
  const response = await fetch(`/api/api-keys/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Please try again.');
  return result;
}

/** Create and revoke app API keys (MCP, REST, expense endpoints). Shows a new key once. */
export function ApiKeyWorkspace() {
  const [keys, setKeys] = useState<Key[] | null>(null), [loadError, setLoadError] = useState('');
  const [label, setLabel] = useState(''), [scope, setScope] = useState<Scope>('read'), [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [token, setToken] = useState(''), [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/api-keys/list', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setKeys(result.keys); setLoadError('');
    } catch (error) { setLoadError(error instanceof Error ? error.message : 'API keys unavailable.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setToken(''); setCopied(false);
    try { const result = await send('create-key', { label, scope, acknowledged: approved }); setToken(result.token); setApproved(false); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not create key.'); }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setBusy(true); setError('');
    try { await send('revoke-key', { id }); setToken(''); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not revoke key.'); }
    finally { setBusy(false); }
  }
  return <section className="sms-workspace settings-connection">
    <SettingsHeading icon="keys" title="API keys" badge="Full finance access" description="Let an assistant read your ledger and, with a write key, record, amend and undo entries, and set budgets. Each key belongs to you and can be revoked at any time." />
    <p className="muted">A key works for remote MCP (Claude, Grok) at <code>/api/mcp/remote</code>, the REST API at <code>/api/v1/app</code> (<a className="text-button" href="/finance-api.json">OpenAPI schema</a>) and the expense GPT Actions at <code>/api/v1/chatgpt</code>. Use read and write access to record entries or set budgets through MCP or REST. <Link className="text-button" href="/docs/assistants/connect">Setup steps</Link></p>
    {loadError && <div role="alert" className="notice">{loadError}<button type="button" className="text-button" onClick={load}>Retry</button></div>}
    {!keys && !loadError && <p role="status">Loading…</p>}
    {keys && keys.length > 0 && <div className="settings-key-list"><h3><Icon name="ShieldCheck" size={16} />API keys</h3><ul className="sms-keys">{keys.map(key => <li key={key.id}><div><strong>{key.label}</strong><span className="muted">{key.revoked_at ? 'Revoked' : `${scopeLabel(key.scope)} · expires ${key.expires_at.slice(0, 10)}${key.last_used_at ? ` · last used ${key.last_used_at.slice(0, 10)}` : ''}`}</span></div>{!key.revoked_at && <button type="button" className="text-button" disabled={busy} onClick={() => revoke(key.id)}>Revoke</button>}</li>)}</ul></div>}
    <details className="inspector-section settings-disclosure"><summary><span className="settings-disclosure-label"><Icon name="Lock" size={18} /><span>Create an API key<small>Read only, or read and write</small></span></span><Icon name="ChevronDown" size={18} /></summary><form className="workflow-form sms-key-form" onSubmit={create}>
      <p className="muted">A read key can see your accounts, transactions, reports and audit history, and preview changes. A write key can also commit any finance operation, including recording expenses: create, amend, reverse or undo entries, budgets, imports and settlements. Anyone holding a write key can change your ledger and budgets. Keys expire after 90 days.</p>
      <label className="workflow-field">Key label<input required maxLength={60} value={label} onChange={event => setLabel(event.target.value)} placeholder="Grok"/></label>
      <label className="workflow-field">Access<select value={scope} onChange={event => setScope(event.target.value as Scope)}><option value="read">Read only</option><option value="write">Read and write</option></select></label>
      <label className="sms-check"><input type="checkbox" required checked={approved} onChange={event => setApproved(event.target.checked)}/>I approve {scope === 'write' ? 'read and write' : 'read-only'} access to my finances for this assistant.</label>
      <button className="solid-button" disabled={busy || !approved}>{busy ? 'Working…' : 'Create API key'}</button>
    </form></details>
    {token && <div className="notice"><p>Save this key now. It is shown only once. Put it in your assistant&apos;s private settings as a Bearer token. Never paste it into a chat.</p><input aria-label="New API key" className="sms-secret" type="password" readOnly value={token} autoComplete="off"/><button type="button" className="text-button" onClick={async () => { try { await navigator.clipboard.writeText(token); setCopied(true); } catch { setError('Select and copy the key manually.'); } }}>{copied ? 'Copied' : 'Copy key'}</button><button type="button" className="text-button" onClick={() => setToken('')}>I saved it</button></div>}
    {error && <p role="alert" className="notice">{error}</p>}
  </section>;
}
