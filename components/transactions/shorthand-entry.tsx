"use client";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { entrySchema, type LedgerEntry } from "@/lib/finance/core";
import { quickLogFallback, quickLogMessages } from "@/lib/finance/quick-log-messages";

const NEW_ID = "00000000-0000-4000-8000-000000000001";

/** The one shorthand parser in the app: the same SQL parser ChatGPT and the
 * quick-log skill use, with learned account/category/tag defaults. It only
 * fills the form below; nothing is saved until the form is saved. */
export function ShorthandEntry({ demo, onParsed }: { demo: boolean; onParsed: (entry: LedgerEntry) => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  async function preview(event: React.FormEvent) {
    event.preventDefault();
    if (demo) { setMessage("Shorthand works after you sign in. Use the fields below in this demo."); return; }
    setBusy(true); setMessage("");
    try {
      const { data, error } = await createClient().rpc("preview_quick_log", { p_text: text });
      if (error) {
        setMessage(error.code === "PGRST202" || error.code === "42883"
          ? "Shorthand needs the December database update. Use the fields below for now."
          : "Couldn’t read that. Use the fields below.");
        return;
      }
      const result = (data ?? {}) as Record<string, unknown>;
      if (typeof result.error === "string") { setMessage(quickLogMessages[result.error] ?? quickLogFallback); return; }
      const parsed = entrySchema.safeParse({ ...result, time: result.time ?? null });
      if (!parsed.success) { setMessage("Couldn’t read that. Use the fields below."); return; }
      onParsed({ ...parsed.data, id: NEW_ID, revision: 1 });
      setMessage("Filled in below. Check it, then save.");
    } catch {
      setMessage("Network error. Use the fields below.");
    } finally { setBusy(false); }
  }
  return <form className="shorthand-entry" onSubmit={preview}>
    <label className="workflow-field">Quick entry
      <input value={text} onChange={e => setText(e.target.value)} maxLength={300} placeholder="lunch 250 Cash" autoComplete="off" enterKeyHint="go" />
    </label>
    <button className="solid-button" disabled={busy || !text.trim()}><Sparkles size={16} aria-hidden="true" />{busy ? "Reading…" : "Fill"}</button>
    {message && <p className="muted" role="status">{message}</p>}
  </form>;
}
