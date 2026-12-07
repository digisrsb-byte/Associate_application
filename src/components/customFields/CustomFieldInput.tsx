import type { ReactElement } from 'react';
import type { CustomFieldDefinition } from '../../customFields/types.ts';
import { FIELD_TYPE_LABELS } from '../../customFields/clientHelpers.ts';
import { DRAWER_TEXT_INPUT_CLASS, DRAWER_TEXTAREA_CLASS, FIELD_LABEL_CLASS, FOCUS_RING } from '../shared/formStyles.ts';

interface Props {
  def: CustomFieldDefinition;
  id: string;
  value: string | boolean;
  onChange: (v: string | boolean) => void;
  error?: string;
  disabled?: boolean;
}

function inputMode(def: CustomFieldDefinition): 'numeric' | 'decimal' | 'tel' | 'email' | 'url' | 'text' {
  switch (def.fieldType) {
    case 'number':
      return 'numeric';
    case 'decimal':
    case 'currency':
    case 'percentage':
      return 'decimal';
    case 'phone':
      return 'tel';
    case 'email':
      return 'email';
    case 'url':
      return 'url';
    default:
      return 'text';
  }
}

function placeholderFor(def: CustomFieldDefinition): string | undefined {
  switch (def.fieldType) {
    case 'currency':
      return def.config.currencyCode ? `Amount (${def.config.currencyCode})` : 'Amount';
    case 'percentage':
      return '0.00';
    case 'url':
      return 'https://';
    default:
      return undefined;
  }
}

/** One typed control for a custom field. Validation text is shown by the caller's error prop. */
export function CustomFieldInput({ def, id, value, onChange, error, disabled }: Props) {
  const errId = `${id}-err`;
  const describedBy = error ? errId : undefined;
  const label = (
    <>
      {def.label}
      {def.config.required ? <span className="text-[var(--error-text)]"> *</span> : null}
    </>
  );
  const errorText = error ? (
    <p id={errId} role="alert" className="mt-1 text-[11px] text-[var(--error-text)]">
      {error}
    </p>
  ) : null;
  const description = def.description ? (
    <p className="mt-1 text-[11px] text-[var(--muted)]">{def.description}</p>
  ) : null;
  const invalidClass = error ? ' !border-[var(--error-text)]' : '';

  if (def.fieldType === 'checkbox') {
    return (
      <div>
        <label htmlFor={id} className="inline-flex items-center gap-2 text-sm text-[var(--ink)] cursor-pointer">
          <input
            id={id}
            type="checkbox"
            checked={value === true}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.checked)}
            className={`h-4 w-4 rounded border-[var(--line)] accent-[var(--primary)] ${FOCUS_RING}`}
          />
          <span className="font-medium">{label}</span>
        </label>
        {description}
        {errorText}
      </div>
    );
  }

  const common = {
    id,
    disabled,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
  } as const;
  const text = typeof value === 'string' ? value : '';

  let control: ReactElement;
  if (def.fieldType === 'longText') {
    control = (
      <textarea
        {...common}
        rows={3}
        value={text}
        maxLength={def.config.maxLength}
        onChange={(e) => onChange(e.target.value)}
        className={DRAWER_TEXTAREA_CLASS + invalidClass}
      />
    );
  } else if (def.fieldType === 'dropdown') {
    const options = (def.config.options || []).filter((o) => o.active || o.id === text);
    control = (
      <select
        {...common}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        className={DRAWER_TEXT_INPUT_CLASS + invalidClass}
      >
        <option value="">Select…</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.active ? '' : ' (inactive)'}
          </option>
        ))}
      </select>
    );
  } else if (def.fieldType === 'date') {
    control = (
      <input
        {...common}
        type="date"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        className={DRAWER_TEXT_INPUT_CLASS + invalidClass}
      />
    );
  } else {
    control = (
      <input
        {...common}
        type="text"
        inputMode={inputMode(def)}
        value={text}
        placeholder={placeholderFor(def)}
        maxLength={def.fieldType === 'text' ? def.config.maxLength : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={DRAWER_TEXT_INPUT_CLASS + invalidClass}
        autoComplete="off"
      />
    );
  }

  return (
    <div>
      <label htmlFor={id} className={FIELD_LABEL_CLASS}>
        {label}
        <span className="sr-only"> ({FIELD_TYPE_LABELS[def.fieldType]})</span>
      </label>
      {control}
      {description}
      {errorText}
    </div>
  );
}
