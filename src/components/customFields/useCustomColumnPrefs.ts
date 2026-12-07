import { useCallback, useEffect, useState } from 'react';
import type { CustomEntityType } from '../../customFields/types.ts';
import type { TableColumnPrefs } from '../../customFields/clientHelpers.ts';

const KEY = (entityType: CustomEntityType) => `associate.customColumns.v1.${entityType}`;

function load(entityType: CustomEntityType): TableColumnPrefs {
  try {
    const raw = window.localStorage.getItem(KEY(entityType));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as TableColumnPrefs;
    return {
      visible:
        parsed.visible && typeof parsed.visible === 'object' && !Array.isArray(parsed.visible)
          ? Object.fromEntries(Object.entries(parsed.visible).filter(([, v]) => typeof v === 'boolean'))
          : undefined,
      order: Array.isArray(parsed.order) ? parsed.order.filter((x) => typeof x === 'string') : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Per-browser column visibility/order for a record type's custom columns.
 * Purely a display preference — never sent to the server.
 */
export function useCustomColumnPrefs(entityType: CustomEntityType): {
  prefs: TableColumnPrefs;
  setPrefs: (next: TableColumnPrefs) => void;
  reset: () => void;
} {
  const [prefs, setPrefsState] = useState<TableColumnPrefs>(() => load(entityType));

  useEffect(() => {
    setPrefsState(load(entityType));
  }, [entityType]);

  const setPrefs = useCallback(
    (next: TableColumnPrefs) => {
      setPrefsState(next);
      try {
        window.localStorage.setItem(KEY(entityType), JSON.stringify(next));
      } catch {
        /* storage unavailable: keep the in-memory choice */
      }
    },
    [entityType]
  );

  const reset = useCallback(() => {
    setPrefsState({});
    try {
      window.localStorage.removeItem(KEY(entityType));
    } catch {
      /* ignore */
    }
  }, [entityType]);

  return { prefs, setPrefs, reset };
}
