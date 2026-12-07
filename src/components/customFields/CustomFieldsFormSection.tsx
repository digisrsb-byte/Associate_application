import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CustomEntityType, CustomFieldDefinition } from '../../customFields/types.ts';
import {
  buildSavePayload,
  initialFormValues,
  type CustomFormValues,
  type CustomSavePayload,
  type CustomValueMap,
} from '../../customFields/clientHelpers.ts';
import { useCustomFields } from './CustomFieldsContext.tsx';
import { CustomFieldInput } from './CustomFieldInput.tsx';

export interface CustomFieldsFormController {
  entityType: CustomEntityType;
  defs: CustomFieldDefinition[];
  form: CustomFormValues;
  errors: Record<string, string>;
  hasFields: boolean;
  setField: (defId: string, v: string | boolean) => void;
  /** Validates; returns the changed values to send after the record is saved, or null when invalid. */
  validate: () => CustomSavePayload | null;
}

/**
 * Form state for one record's custom fields. `resetKey` identifies the
 * record being edited (use the record id + period); state is re-seeded when it
 * changes or when the saved values / definitions change.
 */
export function useCustomFieldsForm(
  entityType: CustomEntityType,
  resetKey: string,
  saved?: CustomValueMap
): CustomFieldsFormController {
  const cf = useCustomFields();
  const defs = useMemo(() => (cf.available ? cf.activeFor(entityType) : []), [cf, entityType]);
  const [form, setForm] = useState<CustomFormValues>(() => initialFormValues(defs, saved));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const seed = useRef({ resetKey, defIds: defs.map((d) => d.id).join('|') });

  useEffect(() => {
    const defIds = defs.map((d) => d.id).join('|');
    if (seed.current.resetKey !== resetKey || seed.current.defIds !== defIds) {
      seed.current = { resetKey, defIds };
      setForm(initialFormValues(defs, saved));
      setErrors({});
    }
  }, [resetKey, defs, saved]);

  // Late-arriving values for the same record (provider refresh) seed untouched forms.
  const savedSig = JSON.stringify(saved ?? null);
  const lastSavedSig = useRef(savedSig);
  useEffect(() => {
    if (lastSavedSig.current !== savedSig) {
      lastSavedSig.current = savedSig;
      setForm(initialFormValues(defs, saved));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedSig]);

  const setField = useCallback((defId: string, v: string | boolean) => {
    setForm((f) => ({ ...f, [defId]: v }));
    setErrors((e) => {
      if (!(defId in e)) return e;
      const { [defId]: _drop, ...rest } = e;
      void _drop;
      return rest;
    });
  }, []);

  const validate = useCallback((): CustomSavePayload | null => {
    const payload = buildSavePayload(defs, form, saved);
    setErrors(payload.errors);
    return Object.keys(payload.errors).length > 0 ? null : payload;
  }, [defs, form, saved]);

  return { entityType, defs, form, errors, hasFields: defs.length > 0, setField, validate };
}

interface SectionProps {
  controller: CustomFieldsFormController;
  idPrefix: string;
  title?: string;
  /** Note under the title, e.g. which period the values belong to. */
  note?: string;
  disabled?: boolean;
}

export function CustomFieldsFormSection({ controller, idPrefix, title = 'Custom fields', note, disabled }: SectionProps) {
  if (!controller.hasFields) return null;
  const firstError = Object.keys(controller.errors)[0];
  return (
    <section aria-label={title} className="space-y-3" data-testid={`custom-fields-section-${controller.entityType}`}>
      <div>
        <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">{title}</h3>
        {note ? <p className="mt-0.5 text-[11px] text-[var(--muted)]">{note}</p> : null}
      </div>
      {firstError ? (
        <p role="alert" className="text-xs text-[var(--error-text)] bg-[var(--error-bg)] rounded-lg px-3 py-2">
          Please correct the highlighted custom fields.
        </p>
      ) : null}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {controller.defs.map((d) => (
          <div key={d.id} className={d.fieldType === 'longText' ? 'sm:col-span-2' : undefined}>
            <CustomFieldInput
              def={d}
              id={`${idPrefix}-${d.id}`}
              value={controller.form[d.id] ?? (d.fieldType === 'checkbox' ? false : '')}
              error={controller.errors[d.id]}
              disabled={disabled}
              onChange={(v) => controller.setField(d.id, v)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
