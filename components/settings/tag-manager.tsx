'use client';
import { SettingsHeading } from './settings-heading';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { saveRecord } from '@/lib/finance/records-client';
export function TagManager({ tags, available }: { tags: {id:string;name:string}[]; available:boolean }) {
 const [name,setName]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const router=useRouter();
 async function add(event:React.FormEvent) {
  event.preventDefault();setBusy(true);setError('');
  try { const error=await saveRecord({op:'tag.create',name:name.trim()});if(error)throw Error(error==='That name is already used'?'That tag already exists.':error);
   setName('');router.refresh();
  } catch(e){setError(e instanceof Error?e.message:'Could not save.');}finally{setBusy(false);}
 }
 return <section className="surface"><SettingsHeading icon="tags" title="Tags" description="Add labels across categories. A transaction can have several tags without changing its amount." />{!available?<p role="status">Tags could not load. Please try again shortly.</p>:<><div className="transaction-tags">{tags.map(tag=><span key={tag.id}>#{tag.name}</span>)}</div><form onSubmit={add} className="workflow-form"><label className="workflow-field">New tag<input value={name} onChange={e=>setName(e.target.value)} maxLength={60} required /></label><button className="solid-button" disabled={busy||!name.trim()}>{busy?'Saving…':'Add tag'}</button></form></>}{error&&<p role="alert">{error}</p>}</section>;
}
