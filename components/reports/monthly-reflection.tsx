"use client";
import { useState } from 'react';

/** "Anything worth remembering?": the month's note (retro_plans), saved per month. */
export function MonthlyReflection({ month, notes, unavailable = false, demo = false }: { month: string; notes: string; unavailable?: boolean; demo?: boolean }) {
  const [draft, setDraft] = useState(notes), [saved, setSaved] = useState(notes), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  async function save() {
    setBusy(true); setMessage('');
    if (demo) { setSaved(draft); setMessage('Saved in this demo only.'); setBusy(false); return; }
    try {
      const response = await fetch(`/api/v1/reflections/${month}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: draft }) });
      if (!response.ok) throw new Error('Couldn’t save. Your note is still here.');
      setSaved(draft);
      setMessage('Saved.');
    } catch (error) { setMessage(error instanceof Error && error.message.startsWith('Couldn’t') ? error.message : 'Couldn’t save. Your note is still here.'); }
    finally { setBusy(false); }
  }
  const changed = draft !== saved;
  return <section className="app-card wrap-note" aria-labelledby="wrap-note-title">
    <div className="app-card-head"><h2 id="wrap-note-title"><label htmlFor="monthly-reflection">Anything worth remembering?</label></h2></div>
    {unavailable && <p className="bud-error" role="alert">Your note couldn’t load. Refresh before writing here.</p>}
    <textarea id="monthly-reflection" className="wrap-textarea" value={draft} onChange={event => { setDraft(event.target.value); setMessage(''); }}
      maxLength={5000} rows={4} disabled={unavailable} placeholder="A big purchase, a good month, something to try next month…" />
    <div className="wrap-note-foot">
      <span className="wrap-note-status" role="status" aria-live="polite">{message}</span>
      <button type="button" className="txe-btn txe-btn-ink" disabled={busy || unavailable || !changed || !draft.trim()} onClick={save}>{busy ? 'Saving…' : 'Save note'}</button>
    </div>
  </section>;
}
