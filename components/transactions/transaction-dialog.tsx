"use client";
import { useRef } from "react";
import type { LedgerEntry } from "@/lib/finance/core";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TransactionInspector } from "./transaction-inspector";

type Named = { id: string; name: string };

/** The entry editor in a dialog (phones, narrow windows, Today and Quick look). */
export function TransactionDialog({ entry, onClose, onSaved, categories, accounts, tags, tagsAvailable, demo }: {
  entry: LedgerEntry | null;
  onClose: () => void;
  onSaved: (entry: LedgerEntry | null) => void;
  categories: { id: string; name: string; type?: string }[];
  accounts: Named[];
  tags: Named[];
  tagsAvailable: boolean;
  demo: boolean;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  return <Dialog open={!!entry} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="inspection workflow-dialog transaction-dialog" onOpenAutoFocus={event => { event.preventDefault(); title.current?.focus(); }}>
      <DialogHeader className="transaction-dialog-header">
        <DialogTitle ref={title} tabIndex={-1}>Entry details</DialogTitle>
        <DialogDescription>Change anything that’s off, then save.</DialogDescription>
      </DialogHeader>
      {entry && <TransactionInspector
        key={entry.id}
        entry={entry}
        onCancel={onClose}
        categories={categories}
        accounts={accounts}
        tags={tags}
        tagsAvailable={tagsAvailable}
        demo={demo}
        onSaved={updated => onSaved(updated)}
      />}
    </DialogContent>
  </Dialog>;
}
