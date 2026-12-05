import Link from "next/link";
import { Check, Circle } from "lucide-react";

export type CloseItem = { label: string; done: boolean | null; detail: string; href: string };

/** Read-only month-close checklist; each open item links to where it is fixed.
 * `done: null` means the check could not run (shown as unknown, never as done). */
export function MonthClose({ month, items }: { month: string; items: CloseItem[] }) {
  const done = items.filter(item => item.done === true).length;
  return <section className="surface month-close" aria-labelledby="month-close-title">
    <div className="month-close-heading"><h2 id="month-close-title">Close {month}</h2><span className="muted">{done} of {items.length} done</span></div>
    <ul>{items.map(item => <li key={item.label} className={item.done ? "done" : ""}>
      {item.done ? <Check size={18} aria-hidden="true" /> : <Circle size={18} aria-hidden="true" />}
      <span><b>{item.label}</b><small>{item.detail}</small></span>
      {!item.done && <Link className="text-button" href={item.href}>Open</Link>}
      <span className="sr-only">{item.done === true ? "Done" : item.done === null ? "Could not check" : "Not done"}</span>
    </li>)}</ul>
  </section>;
}
