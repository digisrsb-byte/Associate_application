/**
 * Smart Excel import: required custom fields + invalid custom cells.
 *
 * Pure (browser + Node). Given the records an import would write or keep, the
 * custom-field definitions, the per-column draft and the values already stored,
 * it reports EVERY applicable record that would end up without a value for a
 * required field, with the Excel row and the field/column to correct, and every
 * cell whose value is invalid for its field.
 *
 * Nothing is excluded silently: the caller blocks the import while any issue
 * remains, so an import is never partially applied. Blank cells stay "no value"
 * (they never erase a stored value); an explicit 0 / FALSE is a real value —
 * except that a required checkbox must be ticked, exactly as in the forms.
 *
 * Like the rest of the custom-field import this never reads or writes a
 * financial field.
 */
import type { CustomEntityType, CustomFieldDefinition, CustomFieldType } from '../customFields/types.ts';
import { importEntityTypes, type CustomImportDomain, type CustomImportDraft, type CustomImportRow } from './customColumnImport.ts';

export const IMPORT_CHECK_MAX_REPORTED = 100;
const MAX_ROWS_PER_ISSUE = 5;

/** A client / company in the import and the periods (AY / month) the import would write or keep. */
export interface ImportTarget {
  /** Natural key as used by the draft: IT = normalised PAN, GST = lower-case User ID. */
  parent: string;
  /** Text shown to the user (PAN / User ID). */
  label: string;
  /** Period labels that are applicable (filings the import creates or updates). */
  periods: string[];
  /** 1-based position in the source for layouts that have no Excel row numbers. */
  position?: number;
}

export type ImportIssueKind = 'required-missing' | 'invalid-value';

export interface ImportIssue {
  kind: ImportIssueKind;
  /** First Excel row involved (null for layouts without row numbers). */
  row: number | null;
  rows: number[];
  position?: number;
  record: string;
  period?: string;
  field: string;
  /** Excel column heading that feeds the field (when one is mapped). */
  column?: string;
  message: string;
}

export interface ImportCheckResult {
  blocked: boolean;
  issues: ImportIssue[];
  /** All problems found (issues may be capped). */
  total: number;
  truncated: boolean;
  requiredMissing: number;
  invalidValues: number;
  /** Labels of the required fields that were checked. */
  requiredFields: string[];
  /** Records (client/company + filings) that were checked. */
  recordsChecked: number;
}

interface RequiredDef {
  key: string;
  label: string;
  entityType: CustomEntityType;
  fieldType: CustomFieldType;
}

const sep = '\u0001';

/**
 * " (record, period)" — empty when there is nothing to show. Callers pass an empty
 * record label where the identity (PAN / User ID) must not appear in messages.
 */
function where(record: string, period: string | undefined): string {
  const text = [record, period].filter(Boolean).join(', ');
  return text ? ` (${text})` : '';
}

function rowsText(rows: number[], position?: number): string {
  if (rows.length > 0) return rows.length === 1 ? `Row ${rows[0]}` : `Rows ${rows.join(', ')}`;
  return position !== undefined ? `Record #${position}` : 'Record';
}

export function checkCustomImport(args: {
  domain: CustomImportDomain;
  definitions: CustomFieldDefinition[];
  draft: CustomImportDraft | null;
  rows: CustomImportRow[];
  targets: ImportTarget[];
  /** Values already stored for an existing record (definition id → value); undefined when none/new. */
  stored: (entityType: CustomEntityType, parent: string, period: string | undefined) => Record<string, unknown> | undefined;
}): ImportCheckResult {
  const { domain, definitions, draft, rows, targets } = args;
  const types = importEntityTypes(domain);

  const required: RequiredDef[] = [];
  for (const d of definitions) {
    if (d.status !== 'active' || d.config.required !== true) continue;
    if (d.entityType !== types.parent && d.entityType !== types.period) continue;
    required.push({ key: d.id, label: d.label, entityType: d.entityType, fieldType: d.fieldType });
  }
  for (const nd of draft?.newDefinitions ?? []) {
    const cfg = nd.input.config as { required?: unknown } | undefined;
    if (cfg?.required !== true) continue;
    required.push({
      key: nd.tempId,
      label: String(nd.input.label ?? nd.heading),
      entityType: nd.input.entityType as CustomEntityType,
      fieldType: nd.input.fieldType as CustomFieldType,
    });
  }

  const headingOf = new Map<string, string>();
  for (const c of draft?.columns ?? []) headingOf.set(c.definitionId ?? c.tempId ?? '', c.heading);

  const draftValues = new Map<string, Record<string, unknown>>();
  for (const r of draft?.records ?? []) {
    draftValues.set(`${r.entityType}${sep}${r.parent}${sep}${r.period ?? ''}`, r.values);
  }

  const rowsOfParent = new Map<string, number[]>();
  const rowsOfPeriod = new Map<string, number[]>();
  const rowInfo = new Map<number, { parent: string; period: string }>();
  for (const r of rows) {
    rowInfo.set(r.row, { parent: r.parent, period: r.period });
    (rowsOfParent.get(r.parent) ?? rowsOfParent.set(r.parent, []).get(r.parent)!).push(r.row);
    const pk = `${r.parent}${sep}${r.period}`;
    (rowsOfPeriod.get(pk) ?? rowsOfPeriod.set(pk, []).get(pk)!).push(r.row);
  }
  const invalidByRowHeading = new Map<string, string>();
  for (const i of draft?.invalid ?? []) invalidByRowHeading.set(`${i.row}${sep}${i.heading}`, i.message);

  const missing: ImportIssue[] = [];
  /** Invalid cells already explained by a required-missing line (not reported twice). */
  const covered = new Set<string>();
  let recordsChecked = 0;

  for (const t of targets) {
    const parentRows = rowsOfParent.get(t.parent) ?? [];
    for (const period of [undefined, ...t.periods] as Array<string | undefined>) {
      recordsChecked++;
      const involved = period === undefined ? parentRows : (rowsOfPeriod.get(`${t.parent}${sep}${period}`) ?? []);
      const stored = (et: CustomEntityType) => args.stored(et, t.parent, period);
      for (const def of required) {
        const isParentField = def.entityType === types.parent;
        if (isParentField !== (period === undefined)) continue;

        const inDraft = draftValues.get(`${def.entityType}${sep}${t.parent}${sep}${period ?? ''}`);
        const hasDraft = inDraft !== undefined && def.key in inDraft;
        const value = hasDraft ? inDraft![def.key] : stored(def.entityType)?.[def.key];
        const present = value !== undefined && value !== null && value !== '';
        const satisfied = present && (def.fieldType !== 'checkbox' || value === true);
        if (satisfied) continue;

        const column = headingOf.get(def.key);
        const shownRows = involved.slice(0, MAX_ROWS_PER_ISSUE);
        let why: string;
        const badCell = column ? involved.map((r) => invalidByRowHeading.get(`${r}${sep}${column}`)).find(Boolean) : undefined;
        if (hasDraft && def.fieldType === 'checkbox' && value === false) {
          why = `it must be ticked (TRUE) but column "${column}" says FALSE`;
        } else if (present && def.fieldType === 'checkbox') {
          why = 'it must be ticked (TRUE)';
        } else if (badCell) {
          for (const r of involved) if (invalidByRowHeading.has(`${r}${sep}${column}`)) covered.add(`${r}${sep}${column}`);
          why = `the value in column "${column}" is invalid (${badCell.replace(/\.$/, '')})`;
        } else if (column) {
          why = `column "${column}" is blank`;
        } else {
          why = 'no column in the file is mapped to this field (map one in the column step, or add the value in the app first)';
        }
        missing.push({
          kind: 'required-missing',
          row: involved[0] ?? null,
          rows: shownRows,
          ...(involved.length === 0 && t.position !== undefined ? { position: t.position } : {}),
          record: t.label,
          ...(period !== undefined ? { period } : {}),
          field: def.label,
          ...(column ? { column } : {}),
          message: `${rowsText(shownRows, t.position)}${where(t.label, period)}: required field "${def.label}" has no value — ${why}.`,
        });
      }
    }
  }

  const invalidIssues: ImportIssue[] = [];
  const labelOfColumn = new Map((draft?.columns ?? []).map((c) => [c.heading, c.label]));
  const labelByParent = new Map(targets.map((t) => [t.parent, t.label]));
  for (const i of draft?.invalid ?? []) {
    if (covered.has(`${i.row}${sep}${i.heading}`)) continue;
    const info = rowInfo.get(i.row);
    const field = labelOfColumn.get(i.heading) ?? i.heading;
    const record = info ? (labelByParent.get(info.parent) ?? '') : '';
    invalidIssues.push({
      kind: 'invalid-value',
      row: i.row,
      rows: [i.row],
      record,
      ...(info?.period ? { period: info.period } : {}),
      field,
      column: i.heading,
      message: `Row ${i.row}${where(record, info?.period)}: invalid value for "${field}" in column "${i.heading}" — ${i.message}`,
    });
  }

  const byRow = (a: ImportIssue, b: ImportIssue) =>
    (a.row ?? Number.MAX_SAFE_INTEGER) - (b.row ?? Number.MAX_SAFE_INTEGER) || a.field.localeCompare(b.field);
  const all = [...missing, ...invalidIssues].sort(byRow);
  const invalidValues = Math.max((draft?.stats.cellsInvalid ?? 0) - covered.size, invalidIssues.length);
  const total = missing.length + invalidValues;
  const issues = all.slice(0, IMPORT_CHECK_MAX_REPORTED);
  return {
    blocked: total > 0,
    issues,
    total,
    truncated: total > issues.length,
    requiredMissing: missing.length,
    invalidValues,
    requiredFields: [...new Set(required.map((r) => r.label))],
    recordsChecked,
  };
}

/** Plain-text summary for places that cannot render the structured list. */
export function summarizeImportIssues(result: Pick<ImportCheckResult, 'issues' | 'total' | 'truncated'>, max = 8): string {
  const lines = result.issues.slice(0, max).map((i) => `• ${i.message}`);
  const more = result.total - lines.length;
  if (more > 0) lines.push(`…and ${more} more.`);
  return lines.join('\n');
}
