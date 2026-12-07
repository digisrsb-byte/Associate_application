import type { ReactElement } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ImportCheckResult } from '../import/customRequiredCheck.ts';

interface Props {
  checks: ImportCheckResult;
  /** Where the user can correct things, e.g. "go Back to change the column choices". */
  hint?: string;
}

/**
 * Required custom-field values that are missing and custom cells that are invalid,
 * with the Excel row and the field/column to correct. While this list is shown the
 * import cannot be confirmed, so nothing is ever imported partially.
 */
export function CustomImportIssues({ checks, hint }: Props): ReactElement | null {
  if (!checks.blocked) return null;
  return (
    <div
      role="alert"
      data-testid="import-custom-issues"
      className="rounded-xl border border-[var(--danger-15)] bg-[var(--error-bg)] px-3.5 py-3 text-xs text-[var(--error-text)] space-y-2 min-w-0"
    >
      <p className="font-bold flex items-start gap-1.5">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
        <span className="min-w-0 break-words">
          Import blocked — {checks.requiredMissing > 0 ? `${checks.requiredMissing} required custom-field value${checks.requiredMissing === 1 ? '' : 's'} missing` : ''}
          {checks.requiredMissing > 0 && checks.invalidValues > 0 ? ' and ' : ''}
          {checks.invalidValues > 0 ? `${checks.invalidValues} invalid value${checks.invalidValues === 1 ? '' : 's'}` : ''}. Nothing has been imported.
        </span>
      </p>
      <ul className="space-y-0.5 max-h-48 overflow-y-auto pr-1" data-testid="import-custom-issues-list">
        {checks.issues.map((i, n) => (
          <li key={n} className="break-words">{i.message}</li>
        ))}
      </ul>
      {checks.truncated && (
        <p className="text-[11px]">Showing the first {checks.issues.length} of {checks.total} problems — fix these and preview again to see the rest.</p>
      )}
      <p className="text-[11px]">
        {hint ?? 'Correct the Excel file (or the column choices) and run the preview again. Blank cells never erase saved values, and a required checkbox must be TRUE.'}
      </p>
    </div>
  );
}
