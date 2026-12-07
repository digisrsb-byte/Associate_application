import type { CustomFieldDefinition } from '../../customFields/types.ts';
import type { CustomFilters, TableColumnPrefs } from '../../customFields/clientHelpers.ts';
import { CustomColumnsMenu } from './CustomColumnsMenu.tsx';
import { CustomFiltersPanel } from './CustomFiltersPanel.tsx';

interface Props {
  /** Fields that can be filtered on. */
  defs: CustomFieldDefinition[];
  /** Fields that can be shown as table columns (defaults to `defs`). */
  columnDefs?: CustomFieldDefinition[];
  prefs: TableColumnPrefs;
  onPrefsChange: (next: TableColumnPrefs) => void;
  onPrefsReset: () => void;
  filters: CustomFilters;
  onFiltersChange: (next: CustomFilters) => void;
  className?: string;
}

/** Custom columns + custom filters for a table. Renders nothing without active custom fields. */
export function CustomTableToolbar({
  defs,
  columnDefs,
  prefs,
  onPrefsChange,
  onPrefsReset,
  filters,
  onFiltersChange,
  className = '',
}: Props) {
  if (defs.length === 0) return null;
  const colDefs = columnDefs ?? defs;
  return (
    <div className={`flex flex-col gap-2 ${className}`} data-testid="custom-table-toolbar">
      <div className="flex flex-wrap items-center gap-2">
        <CustomFiltersPanel defs={defs} filters={filters} onChange={onFiltersChange} />
        {colDefs.length > 0 ? (
          <CustomColumnsMenu defs={colDefs} prefs={prefs} onChange={onPrefsChange} onReset={onPrefsReset} />
        ) : null}
      </div>
    </div>
  );
}
