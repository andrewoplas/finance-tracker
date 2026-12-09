'use client'
import {MonthlyLink as Link} from "@/components/dashboard/monthly-link";
import {usePathname,useSearchParams,useRouter} from 'next/navigation'
import {useEffect,useRef,useState} from 'react'
import {Icon} from '@/components/ui/icon'
import {navPlaces} from './nav-items'
import {useNeedsLookCount} from './needs-look-store'
import {Drawer,DrawerContent,DrawerHeader,DrawerTitle,DrawerDescription} from '@/components/ui/drawer'
import {TransactionInspector} from '@/components/transactions/transaction-inspector'
import {ShorthandEntry} from '@/components/transactions/shorthand-entry'
import {entrySchema,manilaToday,type LedgerEntry} from '@/lib/finance/core'
import {activeAccounts} from '@/lib/finance/accounts-client'
import {demoCategories} from '@/lib/finance/demo'
import {toast} from 'sonner'
import {savedWithUndo} from '@/lib/finance/undo'

type Context={tags?:{id:string;name:string}[];tagsAvailable?:boolean;accounts:{id:string;name:string;is_archived?:boolean|null}[];categories:{id:string;name:string}[]}
export function BottomNavigation({demo=false}:{demo?:boolean}){
 const pathname=usePathname(),search=useSearchParams(),router=useRouter();
 const open=search.get('entry')==='1';
 const launched=useRef(false),trigger=useRef<HTMLButtonElement>(null);
 const needsLook=useNeedsLookCount();
 const [liveContext,setContext]=useState<Context|null>(null),[error,setError]=useState(''),[parsed,setParsed]=useState<LedgerEntry|null>(null),[fills,setFills]=useState(0);
 const context=demo?{accounts:[{id:'10000000-0000-4000-8000-000000000001',name:'Everyday account'}],categories:demoCategories}:liveContext;
 const month=search.get('month');
 const tabs=navPlaces({pathname,view:search.get('view'),month,demo});
 useEffect(()=>{
  if(!open)return;
  let active=true;
  if(demo)return;
  fetch('/api/finance/context',{cache:'no-store'}).then(async r=>{const data=await r.json();if(!r.ok)throw Error(data.error||'Could not load accounts');if(active)setContext({...data,accounts:activeAccounts(data.accounts)});}).catch(e=>{if(active)setError(e.message);});
  return ()=>{active=false;};
 },[open,demo]);
 function close(){if(launched.current){launched.current=false;router.back();}else{const params=new URLSearchParams(search.toString());params.delete('entry');router.replace(`${pathname}?${params}`,{scroll:false});}requestAnimationFrame(()=>trigger.current?.focus());}
 const today=manilaToday();
 // The demo adds to the month being viewed, so the new row shows up there.
 const date=demo&&month&&month!==today.slice(0,7)?`${month}-15`:today;
 // Accounts are already filtered to active ones, so the default is never archived.
 const draft:LedgerEntry|undefined=context?.accounts.length?{...entrySchema.parse({account_id:context.accounts[0].id,type:'expense',amount:'1',description:'New transaction',date,report_month:date.slice(0,7)}),id:'00000000-0000-4000-8000-000000000001',revision:1,amount:'',description:''}:undefined;
 return <><nav className="mobile-tabbar" aria-label="Main tabs">{tabs.map(t=><Link key={t.name} href={t.href} aria-current={t.active?'page':undefined}><span className="mobile-tab-icon" aria-hidden="true"><Icon name={t.icon} size={20}/>{t.badge&&needsLook>0&&<i className="mobile-tab-dot"/>}</span><span>{t.name}</span>{t.badge&&needsLook>0&&<span className="sr-only">, {needsLook} {needsLook===1?'thing needs':'things need'} a quick look</span>}</Link>)}<button ref={trigger} className="mobile-add" aria-label="Add a transaction" onClick={()=>{setContext(null);setError('');setParsed(null);launched.current=true;const params=new URLSearchParams(search.toString());params.set('entry','1');router.push(`${pathname}?${params}`,{scroll:false});}}><Icon name="Plus" size={24}/></button></nav>
 <Drawer open={open} onOpenChange={value=>{if(!value)close();}} shouldScaleBackground={false}>
 <DrawerContent className="mobile-entry-sheet" onCloseAutoFocus={event=>{event.preventDefault();trigger.current?.focus();}}><DrawerHeader><div className="entry-sheet-heading"><DrawerTitle>Add a transaction</DrawerTitle><button aria-label="Close" onClick={close}><Icon name="X" size={20}/></button></div><DrawerDescription>{demo?'Demo with made-up numbers. Nothing is saved.':'Type it short, or fill in the fields.'}</DrawerDescription></DrawerHeader><div className="entry-sheet-scroll">{error?<p role="alert">{error}</p>:!context?<p role="status">Loading accounts…</p>:!draft?<p>Add an account first in <Link href="/dashboard/accounts" onClick={()=>{launched.current=false;}}>Accounts</Link>.</p>:<><ShorthandEntry demo={demo} onParsed={entry=>{setParsed(entry);setFills(n=>n+1);}}/><TransactionInspector key={parsed?`fill-${fills}`:date} entry={parsed??draft} accounts={context.accounts} categories={context.categories} tags={context.tags} tagsAvailable={context.tagsAvailable} demo={demo} creating onSaved={(entry,created)=>{if(demo&&entry)window.dispatchEvent(new CustomEvent('finance-demo-entry',{detail:{...entry,id:crypto.randomUUID()}}));if(demo)toast.success('Saved in this demo view only');else savedWithUndo('Saved',created,()=>router.refresh());close();if(!demo)router.refresh();}}/></>}<button className="entry-cancel" onClick={close}>Cancel</button></div></DrawerContent></Drawer></>
}
