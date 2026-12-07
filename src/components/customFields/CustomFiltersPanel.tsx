import { useId, useState } from 'react';
import { Filter, X } from 'lucide-react';
import type { CustomFieldDefinition } from '../../customFields/types.ts';
import {
  hasActiveCustomFilters,
  isFilterActive,
  type CustomFilter,
  type CustomFilters,
} from '../../customFields/clientHelpers.ts';
import { DRAWER_TEXT_INPUT_CLASS, FOCUS_RING } from '../shared/formStyles.ts';

interface Props {
  defs: CustomFieldDefinition[];
  filters: CustomFilters;
  onChange: (next: CustomFilters) => void;
}

const smallLabel = 'block text-[11px] font-medium text-[var(--muted)] mb-1';
const smallInput = `${DRAWER_TEXT_INPUT_CLASS} !py-1.5 !text-xs`;

function FilterControl({
  def,
  id,
  value,
  onChange,
}: {
  def: CustomFieldDefinition;
  id: string;
  value: CustomFilter;
  onChange: (v: CustomFilter) => void;
}) {
  switch (def.fieldType) {
    case 'checkbox':
      return (
        <select id={id} value={value.bool || ''} onChange={(e) => onChange({ bool: e.target.value })} className={smallInput}>
          <option value="">Any</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      );
    case 'dropdown':
      return (
        <select id={id} value={value.optionId || ''} onChange={(e) => onChange({ optionId: e.target.value })} className={smallInput}>
          <option value="">Any</option>
          {(def.config.options || []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
              {o.active ? '' : ' (inactive)'}
            </option>
          ))}
        </select>
      );
    case 'date':
      return (
        <div className="flex items-center gap-1.5">
          <input
            id={id}
            type="date"
            aria-label={`${def.label} from`}
            value={value.from || ''}
            onChange={(e) => onChange({ ...value, from: e.target.value })}
            className={smallInput}
          />
          <span className="text-[var(--muted)] text-xs">–</span>
          <input
            type="date"
            aria-label={`${def.label} to`}
            value={value.to || ''}
            onChange={(e) => onChange({ ...value, to: e.target.value })}
            className={smallInput}
          />
        </div>
      );
    case 'number':
    case 'decimal':
    case 'currency':
    case 'percentage':
      return (
        <div className="flex items-center gap-1.5">
          <input
            id={id}
            type="text"
            inputMode="decimal"
            placeholder="Min"
            aria-label={`${def.label} minimum`}
            value={value.min || ''}
            onChange={(e) => onChange({ ...value, min: e.target.value })}
            className={smallInput}
          />
          <span className="text-[var(--muted)] text-xs">–</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="Max"
            aria-label={`${def.label} maximum`}
            value={value.max || ''}
            onChange={(e) => onChange({ ...value, max: e.target.value })}
            className={smallInput}
          />
        </div>
      );
    default:
      return (
        <input
          id={id}
          type="text"
          placeholder="Contains…"
          value={value.text || ''}
          onChange={(e) => onChange({ text: e.target.value })}
          className={smallInput}
        />
      );
  }
}

/** Collapsible, type-appropriate filters for a record type's custom fields. */
export function CustomFiltersPanel({ defs, filters, onChange }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  if (defs.length === 0) return null;
  const activeCount = defs.filter((d) => isFilterActive(filters[d.id])).length;

  return (
    <div className={`min-w-0 ${open ? 'w-full order-last' : ''}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${uid}-panel`}
          onClick={() => setOpen((o) => !o)}
          className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 text-xs font-semibold text-[var(--ink)] bg-[var(--card)] border border-[var(--line)] rounded-full hover:bg-[var(--frost-100)] cursor-pointer ${FOCUS_RING}`}
        >
          <Filter className="w-3.5 h-3.5" aria-hidden="true" />
          Custom filters
          {activeCount > 0 ? (
            <span className="ml-0.5 px-1.5 rounded-full bg-[var(--primary)] text-white text-[10px] font-bold">{activeCount}</span>
          ) : null}
        </button>
        {hasActiveCustomFilters(filters) ? (
          <button
            type="button"
            onClick={() => onChange({})}
            className={`inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--primary)] hover:underline cursor-pointer ${FOCUS_RING} rounded`}
          >
            <X className="w-3 h-3" /> Clear
          </button>
        ) : null}
      </div>
      {open ? (
        <div
          id={`${uid}-panel`}
          className="mt-2 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
        >
          {defs.map((d) => (
            <div key={d.id} className="min-w-0">
              <label htmlFor={`${uid}-${d.id}`} className={smallLabel}>
                {d.label}
                {d.entityType === 'it_filing' || d.entityType === 'gst_filing' ? (
                  <span className="font-normal"> · per period</span>
                ) : null}
              </label>
              <FilterControl
                def={d}
                id={`${uid}-${d.id}`}
                value={filters[d.id] || {}}
                onChange={(v) => onChange({ ...filters, [d.id]: v })}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
