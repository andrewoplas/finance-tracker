'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, KeyRound, Code2, ShieldCheck } from 'lucide-react';
import { SettingsHeading } from '@/components/settings/settings-heading';

type Choice = {id:string;name:string};
type Key = {id:string;account_id:string;last4:string;label:string;expires_at:string;revoked_at:string|null;last_used_at:string|null};
type Workspace = {keys:Key[];accounts:Choice[]};
async function send(action:string,body:unknown) {
 const response=await fetch(`/api/sms/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const result=await response.json();if(!response.ok)throw Error(result.error || 'Please try again.');return result;
}
/** Card SMS forwarding setup (Settings → Connections). Purchases it sends are checked in Quick look. */
export function SmsWorkspace() {
 const [data,setData]=useState<Workspace|null>(null),[error,setError]=useState('');
 const load=useCallback(async()=>{
  try {const response=await fetch('/api/sms/workspace',{cache:'no-store'});const result=await response.json();if(!response.ok)throw Error(result.error);setData(result);setError('');}
  catch(error){setError(error instanceof Error?error.message:'Could not load card SMS forwarding.');}
 },[]);
 useEffect(()=>{void load();},[load]);
 return <section className="sms-workspace settings-connection">
  <SettingsHeading icon="sms" title="Card SMS forwarding" badge="Inbox only" description={<>Send RCBC purchase messages from your shortcut to <Link href="/dashboard/inbox">Quick look</Link>. Check them before they count as spending. No AI service is used.</>} />
  {error && <div role="alert" className="notice">{error}<button type="button" className="text-button" onClick={load}>Retry</button></div>}
  {!data && !error && <p role="status">Loading…</p>}
  {data && <KeySetup keys={data.keys} accounts={data.accounts} onChanged={load}/>}
 </section>;
}
function KeySetup({keys,accounts,onChanged,disabled=false}:{keys:Key[];accounts:Choice[];onChanged:()=>Promise<void>;disabled?:boolean}) {
 const [account,setAccount]=useState(''),[last4,setLast4]=useState(''),[label,setLabel]=useState(''),[acknowledged,setAcknowledged]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[token,setToken]=useState(''),[copied,setCopied]=useState(false);
 async function create(event:React.FormEvent){event.preventDefault();if(disabled)return;setBusy(true);setError('');setToken('');setCopied(false);
  try {const result=await send('create-key',{account_id:account,last4,label,acknowledged});setToken(result.token);setAcknowledged(false);await onChanged();}
  catch(error){setError(error instanceof Error?error.message:'Could not create key.');}finally{setBusy(false);}
 }
 async function revoke(id:string){if(disabled)return;setBusy(true);setError('');try{await send('revoke-key',{id});setToken('');await onChanged();}catch(error){setError(error instanceof Error?error.message:'Could not revoke key.');}finally{setBusy(false);}}
 return <>
  {keys.length>0 && <div className="settings-key-list"><h3><ShieldCheck size={16} aria-hidden="true" />Access keys</h3><ul className="sms-keys">{keys.map(key=><li key={key.id}><div><strong>{key.label}</strong><span className="muted">{accounts.find(a=>a.id===key.account_id)?.name ?? 'Card'} · ending {key.last4} · {key.revoked_at?'Revoked':`Expires ${key.expires_at.slice(0,10)}`}</span></div>{!key.revoked_at && <button type="button" className="text-button" disabled={busy} onClick={()=>revoke(key.id)}>Revoke</button>}</li>)}</ul></div>}
  <details className="inspector-section settings-disclosure"><summary><span className="settings-disclosure-label"><KeyRound size={17} aria-hidden="true" /><span>Create an inbox key<small>Allow a shortcut to submit messages for one card</small></span></span><ChevronDown size={18} aria-hidden="true" /></summary>
   <form className="workflow-form sms-key-form" onSubmit={create}>
    <p className="muted">This key can submit purchase messages for one card. It cannot read your ledger, record expenses, or move money. It expires after 90 days and can be revoked here.</p>
    <label className="workflow-field">Credit card<select required value={account} onChange={event=>setAccount(event.target.value)}><option value="">Choose a card</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
    <div className="inspector-field-row"><label className="workflow-field">Card’s last four digits<input value={last4} onChange={event=>setLast4(event.target.value)} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required autoComplete="off"/></label><label className="workflow-field">Key label<input value={label} onChange={event=>setLabel(event.target.value)} placeholder="Phone shortcut" maxLength={60} required/></label></div>
    <label className="sms-check"><input type="checkbox" checked={acknowledged} onChange={event=>setAcknowledged(event.target.checked)} required/>I approve inbox-only access for the card and last four digits selected above.</label>
    <button className="solid-button" disabled={disabled||busy||!acknowledged||!account}>{busy?'Working…':'Create key'}</button>
   </form>
  </details>
  {token && <div className="notice"><p>Save this key now. It is shown only once.</p><input aria-label="New API key" className="sms-secret" type="password" value={token} readOnly autoComplete="off"/><button type="button" className="text-button" onClick={async()=>{try{await navigator.clipboard.writeText(token);setCopied(true);}catch{setError('Select and copy the key manually.');}}}>{copied?'Copied':'Copy key'}</button><button type="button" className="text-button" onClick={()=>setToken('')}>I saved it</button></div>}
  {error && <p role="alert" className="notice">{error}</p>}
  <details className="inspector-section settings-disclosure"><summary><span className="settings-disclosure-label"><Code2 size={17} aria-hidden="true" /><span>HTTP setup<small>Endpoint, request fields, and limits</small></span></span><ChevronDown size={18} aria-hidden="true" /></summary><div className="inspector-section-content"><h3>1. Send a request</h3><p className="muted">POST to <code>/api/v1/card-transactions</code> on this site. Send the key in <code>Authorization: Bearer YOUR_KEY</code>, JSON content type, and a UUID in <code>Idempotency-Key</code>. Keep the same UUID and body when retrying.</p><h3>2. Include the purchase message</h3><p className="muted">JSON fields: <code>sms</code> and <code>received_at</code> (the actual receipt timestamp including timezone). Only masked approved-purchase messages are supported. Never send a full card number, CVV, OTP or password.</p><h3>3. Review in Finance</h3><p className="muted">Accepted submissions return <code>needs_review</code> and an inbox ID. Limits: 2,000 bytes per SMS, 10 new requests per minute and 100 per day per key.</p></div></details>
 </>;
}
