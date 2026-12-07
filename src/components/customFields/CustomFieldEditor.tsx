import { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  CUSTOM_ENTITY_TYPES,
  CUSTOM_FIELD_TYPES,
  type CustomEntityType,
  type CustomFieldDefinition,
  type CustomFieldType,
} from '../../customFields/types.ts';
import { ENTITY_META, FIELD_TYPE_LABELS } from '../../customFields/clientHelpers.ts';
import { MotionModalShell } from '../shared/MotionModalShell.tsx';
import { ModalFormFooter } from '../shared/ModalFormFooter.tsx';
import { DRAWER_TEXT_INPUT_CLASS, DRAWER_TEXTAREA_CLASS, FIELD_LABEL_CLASS, FOCUS_RING } from '../shared/formStyles.ts';
import { useCustomFields, type DefinitionInput } from './CustomFieldsContext.tsx';

interface OptionRow {
  id?: string;
  label: string;
  active: boolean;
}

function str(v: number | undefined): string {
  return v === undefined ? '' : String(v);
}

function parseNum(s: string, label: string, integer: boolean): number | undefined {
  const t = s.trim();
  if (t === '') return undefined;
  const n = Number(t);
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) {
    throw new Error(`${label} must be a ${integer ? 'whole ' : ''}number.`);
  }
  return n;
}

interface Props {
  /** Existing definition when editing; null to create. */
  editing: CustomFieldDefinition | null;
  defaultEntityType: CustomEntityType;
  onClose: () => void;
  onSaved: (def: CustomFieldDefinition) => void;
}

export function CustomFieldEditor({ editing, defaultEntityType, onClose, onSaved }: Props) {
  const uid = useId();
  const cf = useCustomFields();
  const cfg = editing?.config ?? {};
  const [entityType, setEntityType] = useState<CustomEntityType>(editing?.entityType ?? defaultEntityType);
  const [label, setLabel] = useState(editing?.label ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [fieldType, setFieldType] = useState<CustomFieldType>(editing?.fieldType ?? 'text');
  const [required, setRequired] = useState(cfg.required === true);
  const [showInTable, setShowInTable] = useState(cfg.showInTable !== false);
  const [maxLength, setMaxLength] = useState(str(cfg.maxLength));
  const [min, setMin] = useState(str(cfg.min));
  const [max, setMax] = useState(str(cfg.max));
  const [decimals, setDecimals] = useState(str(cfg.decimals));
  const [currencyCode, setCurrencyCode] = useState(cfg.currencyCode ?? 'INR');
  const [options, setOptions] = useState<OptionRow[]>(
    cfg.options?.length ? cfg.options.map((o) => ({ ...o })) : [{ label: '', active: true }]
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isEdit = !!editing;
  const hasBounds = ['number', 'decimal', 'currency', 'percentage'].includes(fieldType);
  const hasDecimals = fieldType === 'decimal' || fieldType === 'percentage';

  function buildConfig(): Record<string, unknown> {
    const out: Record<string, unknown> = { required, showInTable };
    if (fieldType === 'text' || fieldType === 'longText') {
      const n = parseNum(maxLength, 'Maximum length', true);
      if (n !== undefined) out.maxLength = n;
    }
    if (hasBounds) {
      const integer = fieldType === 'number';
      const lo = parseNum(min, 'Minimum', integer);
      const hi = parseNum(max, 'Maximum', integer);
      if (lo !== undefined) out.min = lo;
      if (hi !== undefined) out.max = hi;
    }
    if (hasDecimals) {
      const d = parseNum(decimals, 'Decimal places', true);
      if (d !== undefined) out.decimals = d;
    }
    if (fieldType === 'currency' && !isEdit) out.currencyCode = currencyCode.trim().toUpperCase();
    if (fieldType === 'dropdown') {
      const rows = options
        .map((o) => ({ ...o, label: o.label.trim() }))
        .filter((o) => o.label !== '' || o.id !== undefined);
      out.options = rows.map((o) => ({ ...(o.id ? { id: o.id } : {}), label: o.label, active: o.active }));
    }
    return out;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const config = buildConfig();
      let saved: CustomFieldDefinition;
      if (editing) {
        saved = await cf.updateDefinition(
          editing.id,
          { label, description, config },
          editing.rowVersion
        );
      } else {
        const input: DefinitionInput = { entityType, label, description, fieldType, config };
        saved = await cf.createDefinition(input);
      }
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the field.');
    } finally {
      setSaving(false);
    }
  }

  const inputCls = DRAWER_TEXT_INPUT_CLASS;
  const smallLabel = 'block text-[11px] font-medium text-[var(--muted)] mb-1';

  return (
    <MotionModalShell
      titleId={`${uid}-title`}
      title={isEdit ? 'Edit custom field' : 'New custom field'}
      onClose={onClose}
      panelClassName="max-w-xl"
    >
      <form onSubmit={submit} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto" data-testid="custom-field-editor">
        {error ? (
          <div role="alert" className="px-3 py-2 text-xs font-medium text-[var(--error-text)] bg-[var(--danger-15)] border border-[var(--error-text)]/25 rounded-lg">
            {error}
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor={`${uid}-entity`} className={FIELD_LABEL_CLASS}>
              Module and record type
            </label>
            <select
              id={`${uid}-entity`}
              value={entityType}
              disabled={isEdit}
              onChange={(e) => setEntityType(e.target.value as CustomEntityType)}
              className={inputCls}
            >
              {CUSTOM_ENTITY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ENTITY_META[t].module} — {ENTITY_META[t].label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-[var(--muted)]">{ENTITY_META[entityType].hint}</p>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor={`${uid}-label`} className={FIELD_LABEL_CLASS}>
              Label <span className="text-[var(--error-text)]">*</span>
            </label>
            <input
              id={`${uid}-label`}
              type="text"
              required
              maxLength={80}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className={inputCls}
              placeholder="e.g. Aadhaar last 4 digits"
              autoComplete="off"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor={`${uid}-desc`} className={FIELD_LABEL_CLASS}>
              Description (optional)
            </label>
            <textarea
              id={`${uid}-desc`}
              rows={2}
              maxLength={200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={DRAWER_TEXTAREA_CLASS}
              placeholder="Shown as help text under the field"
            />
          </div>

          <div>
            <label htmlFor={`${uid}-type`} className={FIELD_LABEL_CLASS}>
              Field type
            </label>
            <select
              id={`${uid}-type`}
              value={fieldType}
              disabled={isEdit}
              onChange={(e) => setFieldType(e.target.value as CustomFieldType)}
              className={inputCls}
            >
              {CUSTOM_FIELD_TYPES.map((t) => (
                <option key={t} value={t}>
                  {FIELD_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            {isEdit ? <p className="mt-1 text-[11px] text-[var(--muted)]">The type cannot change after creation.</p> : null}
          </div>

          {fieldType === 'currency' && !isEdit ? (
            <div>
              <label htmlFor={`${uid}-cur`} className={FIELD_LABEL_CLASS}>
                Currency code
              </label>
              <input
                id={`${uid}-cur`}
                type="text"
                maxLength={3}
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())}
                className={`${inputCls} uppercase`}
              />
            </div>
          ) : null}
        </div>

        {(fieldType === 'text' || fieldType === 'longText') && (
          <div>
            <label htmlFor={`${uid}-maxlen`} className={smallLabel}>
              Maximum length
            </label>
            <input id={`${uid}-maxlen`} type="text" inputMode="numeric" value={maxLength} onChange={(e) => setMaxLength(e.target.value)} className={inputCls} />
            {isEdit ? <p className="mt-1 text-[11px] text-[var(--muted)]">Limits can only be widened after creation.</p> : null}
          </div>
        )}

        {hasBounds && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${uid}-min`} className={smallLabel}>
                Minimum (optional)
              </label>
              <input id={`${uid}-min`} type="text" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label htmlFor={`${uid}-max`} className={smallLabel}>
                Maximum (optional)
              </label>
              <input id={`${uid}-max`} type="text" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} className={inputCls} />
            </div>
            {hasDecimals && (
              <div>
                <label htmlFor={`${uid}-dec`} className={smallLabel}>
                  Decimal places
                </label>
                <input id={`${uid}-dec`} type="text" inputMode="numeric" value={decimals} onChange={(e) => setDecimals(e.target.value)} className={inputCls} />
              </div>
            )}
            {isEdit ? (
              <p className="col-span-2 text-[11px] text-[var(--muted)]">Limits can only be widened after creation.</p>
            ) : null}
          </div>
        )}

        {fieldType === 'dropdown' && (
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-[var(--ink)] mb-1">Options</legend>
            {options.map((o, i) => (
              <div key={o.id ?? `new-${i}`} className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label={`Option ${i + 1}`}
                  value={o.label}
                  maxLength={80}
                  onChange={(e) => setOptions((rows) => rows.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))}
                  className={`${inputCls} flex-1 min-w-0`}
                  placeholder={`Option ${i + 1}`}
                />
                {o.id ? (
                  <label className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)] shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={o.active}
                      onChange={(e) => setOptions((rows) => rows.map((r, j) => (j === i ? { ...r, active: e.target.checked } : r)))}
                      className="accent-[var(--primary)]"
                    />
                    Active
                  </label>
                ) : (
                  <button
                    type="button"
                    aria-label={`Remove option ${i + 1}`}
                    onClick={() => setOptions((rows) => rows.filter((_, j) => j !== i))}
                    className={`p-2 text-[var(--muted)] hover:text-[var(--error-text)] rounded-lg cursor-pointer ${FOCUS_RING}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => setOptions((rows) => [...rows, { label: '', active: true }])}
              className={`inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--primary)] cursor-pointer ${FOCUS_RING} rounded`}
            >
              <Plus className="w-3.5 h-3.5" /> Add option
            </button>
            {isEdit ? (
              <p className="text-[11px] text-[var(--muted)]">Saved options can be renamed or deactivated, but not removed.</p>
            ) : null}
          </fieldset>
        )}

        <div className="pt-3 border-t border-[var(--line)] space-y-2">
          <label className="flex items-center gap-2 text-sm text-[var(--ink)] cursor-pointer">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} className="accent-[var(--primary)]" />
            <span>
              Required
              <span className="text-[11px] text-[var(--muted)]">
                {' '}
                — forms must have a value{fieldType === 'checkbox' ? ' (the box must be ticked)' : ''}. Imports report missing values as warnings.
              </span>
            </span>
          </label>
          <label className="flex items-center gap-2 text-sm text-[var(--ink)] cursor-pointer">
            <input type="checkbox" checked={showInTable} onChange={(e) => setShowInTable(e.target.checked)} className="accent-[var(--primary)]" />
            <span>
              Show as a table column by default
              <span className="text-[11px] text-[var(--muted)]"> — each user can still change this in the table.</span>
            </span>
          </label>
        </div>

        <ModalFormFooter onCancel={onClose} saving={saving} saveLabel={isEdit ? 'Save changes' : 'Create field'} />
      </form>
    </MotionModalShell>
  );
}
