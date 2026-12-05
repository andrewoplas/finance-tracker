import type { RecordInput } from './records';

/** Sends a settings-style write to /api/records. Returns an error message or null. */
export async function saveRecord(input: RecordInput): Promise<string | null> {
  try {
    const response = await fetch('/api/records', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    if (response.ok) return null;
    const body = await response.json().catch(() => ({}));
    return typeof body.error === 'string' ? body.error : 'Could not save. Try again.';
  } catch {
    return 'Network error. Check your connection and try again.';
  }
}
