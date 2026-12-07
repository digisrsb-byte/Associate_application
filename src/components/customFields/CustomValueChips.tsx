import type { CustomFieldDefinition } from '../../customFields/types.ts';
import { formatCustomValue, type CustomValueMap } from '../../customFields/clientHelpers.ts';

interface Props {
  defs: CustomFieldDefinition[];
  values: CustomValueMap | undefined;
  className?: string;
}

/** Compact "Label value" list for mobile cards. Only fields that have a value are shown. */
export function CustomValueChips({ defs, values, className = '' }: Props) {
  const shown = defs.filter((d) => values?.[d.id] !== undefined);
  if (shown.length === 0) return null;
  return (
    <dl className={`grid grid-cols-1 gap-y-1 ${className}`} data-testid="custom-value-chips">
      {shown.map((d) => (
        <div key={d.id} className="flex items-baseline justify-between gap-3 text-[11px] min-w-0">
          <dt className="text-[var(--muted)] shrink-0 max-w-[45%] truncate">{d.label}</dt>
          <dd className="text-[var(--ink)] font-medium text-right break-words min-w-0">
            {formatCustomValue(d, values?.[d.id]) || '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}
