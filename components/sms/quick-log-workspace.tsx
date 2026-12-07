'use client';
import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import { ChevronDown, KeyRound, Code2, ShieldCheck } from 'lucide-react';
import { SettingsHeading } from '@/components/settings/settings-heading';
type Key={id:string;label:string;expires_at:string;revoked_at:string|null};
type Workspace={keys:Key[]};
async function send(action:string,body:unknown){const response=await fetch(`/api/quick-log/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw Error(result.error||'Please try again.');return result;}
/** Assistant quick-log key setup (Settings → Connections). Possible repeats are checked in Quick look. */
export function QuickLogWorkspace(){
 const [data,setData]=useState<Workspace|null>(null),[error,setError]=useState('');
 const load=useCallback(async()=>{try{const response=await fetch('/api/quick-log/workspace',{cache:'no-store'});const result=await response.json();if(!response.ok)throw Error(result.error);setData(result);setError('');}catch(error){setError(error instanceof Error?error.message:'Quick log unavailable.');}},[]);
 useEffect(()=>{void load();},[load]);
 return <section className="sms-workspace settings-connection"><SettingsHeading icon="assistant" title="Assistant quick log" badge="Expense write" description="Connect your expense GPT to preview and record personal expenses. It asks when the account is unclear. Dates default to today in Manila." />
  {error&&<div role="alert" className="notice">{error}<button type="button" className="text-button" onClick={load}>Retry</button></div>}
  {!data&&!error&&<p role="status">Loading…</p>}
  {data&&<QuickKeySetup keys={data.keys} onChanged={load}/>}
 </section>;
}
function QuickKeySetup({keys,onChanged,disabled=false}:{keys:Key[];onChanged:()=>Promise<void>;disabled?:boolean}){
 const [label,setLabel]=useState(''),[approved,setApproved]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[token,setToken]=useState(''),[copied,setCopied]=useState(false);
 async function create(event:React.FormEvent){event.preventDefault();if(disabled)return;setBusy(true);setError('');setToken('');setCopied(false);try{const result=await send('create-key',{label,acknowledged:approved});setToken(result.token);setApproved(false);await onChanged();}catch(error){setError(error instanceof Error?error.message:'Could not create key.');}finally{setBusy(false);}}
 async function revoke(id:string){if(disabled)return;setBusy(true);setError('');try{await send('revoke-key',{id});setToken('');await onChanged();}catch(error){setError(error instanceof Error?error.message:'Could not revoke key.');}finally{setBusy(false);}}
 return <>
  {keys.length>0&&<div className="settings-key-list"><h3><ShieldCheck size={16} aria-hidden="true" />Access keys</h3><ul className="sms-keys">{keys.map(key=><li key={key.id}><div><strong>{key.label}</strong><span className="muted">{key.revoked_at?'Revoked':`Expense write · expires ${key.expires_at.slice(0,10)}`}</span></div>{!key.revoked_at&&<button type="button" className="text-button" disabled={busy} onClick={()=>revoke(key.id)}>Revoke</button>}</li>)}</ul></div>}
  <details className="inspector-section settings-disclosure"><summary><span className="settings-disclosure-label"><KeyRound size={17} aria-hidden="true" /><span>Create a quick-log key<small>Give your assistant permission to record expenses</small></span></span><ChevronDown size={18} aria-hidden="true" /></summary><form className="workflow-form sms-key-form" onSubmit={create}>
   <p className="muted">This separate key can preview and record personal expenses into your owned accounts. It cannot read transaction history, transfer money, edit or undo entries. It expires after 90 days. Review and undo saved expenses in Transactions.</p>
   <label className="workflow-field">Key label<input required maxLength={60} value={label} onChange={event=>setLabel(event.target.value)} placeholder="Personal assistant"/></label>
   <label className="sms-check"><input type="checkbox" required checked={approved} onChange={event=>setApproved(event.target.checked)}/>I approve expense-write access for this quick-log client.</label>
   <button className="solid-button" disabled={disabled||busy||!approved}>{busy?'Working…':'Create quick-log key'}</button>
  </form></details>
  {token&&<div className="notice"><p>Save this key now. It is shown only once. Save it privately in your GPT Actions authentication or your client’s private key file. Never paste it into chat.</p><input aria-label="New quick-log API key" className="sms-secret" type="password" readOnly value={token} autoComplete="off"/><button type="button" className="text-button" onClick={async()=>{try{await navigator.clipboard.writeText(token);setCopied(true);}catch{setError('Select and copy the key manually.');}}}>{copied?'Copied':'Copy key'}</button><button type="button" className="text-button" onClick={()=>setToken('')}>I saved it</button></div>}
  {error&&<p role="alert" className="notice">{error}</p>}
  <details className="inspector-section settings-disclosure"><summary><span className="settings-disclosure-label"><Code2 size={17} aria-hidden="true" /><span>Connect your assistant<small>GPT Actions, authentication, and usage guide</small></span></span><ChevronDown size={18} aria-hidden="true" /></summary><div className="inspector-section-content"><h3>1. Connect your GPT</h3><p className="muted">Create a private expense-logging GPT and import the <a className="text-button" href="/chatgpt-actions.json">Actions schema</a>. In Actions authentication, choose API Key → Bearer and enter a <a className="text-button" href="#api-keys">write API key</a> (a read key can only preview). Quick-log keys below are for the direct <code>/api/v1/quick-log</code> endpoint. Follow the <a className="text-button" href="https://github.com/andrewoplas/finance-tracker/blob/main/docs/CHATGPT.md">GPT setup guide</a> for its instructions. A key alone does not connect a chat.</p><h3>2. Log an expense</h3><p className="muted">Try “Badminton queue 250pesos”. An exact account name at the end overrides learned choices. Matching reviewed expenses teach future account, category and tag choices; no amount is guessed. Unknown or conflicting accounts require a short clarification. Existing categories can be selected with <code>category:&quot;Food &amp; Dining&quot;</code>, and tags with <code>#Tag</code>.</p><h3>3. Review possible duplicates</h3><p className="muted">Limits: 1,000 bytes of text, 20 calls per minute and 200 per day per key. Possible duplicates go to <Link href="/dashboard/inbox">Quick look</Link>.</p></div></details>
 </>;
}
