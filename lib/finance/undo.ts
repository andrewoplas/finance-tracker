import { toast } from 'sonner';
import { commitOperation } from './client';

type CreatedRow = { id: string; revision: number };

/** Rows returned by a `create` commit (an array of inserted transactions). */
export function createdRows(result: unknown): CreatedRow[] {
  if (!Array.isArray(result)) return [];
  return result.flatMap(row => row && typeof row === 'object' && typeof (row as CreatedRow).id === 'string' && Number.isInteger((row as CreatedRow).revision)
    ? [{ id: (row as CreatedRow).id, revision: (row as CreatedRow).revision }] : []);
}

/** Reverses just-created rows through the audited `reverse` operation. A row
 * edited since (revision changed) is left alone and reported. */
export async function undoCreated(rows: CreatedRow[]) {
  let failed = 0;
  for (const row of rows) {
    const { error } = await commitOperation({ action: 'reverse', id: row.id, expected_revision: row.revision });
    if (error) failed++;
  }
  return failed;
}

/** Success toast with an Undo button for a fresh save. */
export function savedWithUndo(message: string, result: unknown, refresh: () => void) {
  const rows = createdRows(result);
  if (!rows.length) { toast.success(message); return; }
  toast.success(message, {
    duration: 8000,
    action: {
      label: 'Undo',
      onClick: async () => {
        const failed = await undoCreated(rows);
        if (failed) toast.error('Could not undo. It may have been edited; open it in Activity to reverse.');
        else toast.success('Undone');
        refresh();
      },
    },
  });
}
