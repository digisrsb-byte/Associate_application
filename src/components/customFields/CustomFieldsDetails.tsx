import type { CustomEntityType } from '../../customFields/types.ts';
import { formatCustomValue } from '../../customFields/clientHelpers.ts';
import { useCustomFields } from './CustomFieldsContext.tsx';

interface Props {
  entityType: CustomEntityType;
  parentKey: string;
  periodLabel?: string;
  title?: string;
  /** Hide the heading (when the caller already provides one). */
  bare?: boolean;
  /** Show saved values of archived fields too (muted, labelled). */
  showArchived?: boolean;
  /** Applied to the section element (only rendered when there is something to show). */
  className?: string;
}

/** Read-only list of a record's custom values. Renders nothing when there is nothing to show. */
export function CustomFieldsDetails({ entityType, parentKey, periodLabel, title = 'Custom fields', bare, showArchived, className }: Props) {
  const cf = useCustomFields();
  if (!cf.available) return null;
  const values = cf.valuesFor(entityType, parentKey, periodLabel);
  const active = cf.activeFor(entityType);
  const archived = showArchived ? cf.allFor(entityType).filter((d) => d.status === 'archived' && values?.[d.id] !== undefined) : [];
  if (active.length === 0 && archived.length === 0) return null;
  const rows = [...active, ...archived];
  return (
    <section aria-label={title} className={className} data-testid={`custom-fields-details-${entityType}`}>
      {bare ? null : (
        <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)] mb-2">{title}</h3>
      )}
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
        {rows.map((d) => {
          const v = values?.[d.id];
          const text = formatCustomValue(d, v);
          return (
            <div key={d.id} className={`min-w-0 ${d.status === 'archived' ? 'opacity-70' : ''}`}>
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                {d.label}
                {d.status === 'archived' ? ' (archived)' : ''}
              </dt>
              <dd className="text-sm text-[var(--ink)] break-words whitespace-pre-wrap">
                {v === undefined ? <span className="text-[var(--muted)]">—</span> : text || <span className="text-[var(--muted)]">—</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
