import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Columns3 } from 'lucide-react';
import type { CustomFieldDefinition } from '../../customFields/types.ts';
import {
  resolveTableColumns,
  type TableColumnPrefs,
} from '../../customFields/clientHelpers.ts';
import { FOCUS_RING } from '../shared/formStyles.ts';

interface Props {
  /** Active definitions of the record type (all of them, visible or not). */
  defs: CustomFieldDefinition[];
  prefs: TableColumnPrefs;
  onChange: (next: TableColumnPrefs) => void;
  onReset: () => void;
}

/** "Custom columns" popover: show/hide and reorder a table's custom-field columns. */
export function CustomColumnsMenu({ defs, prefs, onChange, onReset }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (defs.length === 0) return null;

  const visibleIds = new Set(resolveTableColumns(defs, prefs).map((d) => d.id));
  // Order shown in the menu: user order, then default order.
  const ordered = [...defs].sort((a, b) => {
    const order = prefs.order || [];
    const ia = order.indexOf(a.id);
    const ib = order.indexOf(b.id);
    return (ia < 0 ? Number.MAX_SAFE_INTEGER : ia) - (ib < 0 ? Number.MAX_SAFE_INTEGER : ib);
  });

  const toggle = (id: string, show: boolean) =>
    onChange({ ...prefs, visible: { ...(prefs.visible || {}), [id]: show } });

  const move = (id: string, delta: -1 | 1) => {
    const ids = ordered.map((d) => d.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    onChange({ ...prefs, order: ids });
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={`${uid}-menu`}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 text-xs font-semibold text-[var(--ink)] bg-[var(--card)] border border-[var(--line)] rounded-full hover:bg-[var(--frost-100)] cursor-pointer ${FOCUS_RING}`}
      >
        <Columns3 className="w-3.5 h-3.5" aria-hidden="true" />
        Custom columns
        <span className="text-[var(--muted)]">{visibleIds.size}/{defs.length}</span>
      </button>
      {open ? (
        <div
          id={`${uid}-menu`}
          role="group"
          aria-label="Custom columns"
          className="absolute right-0 z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-xl p-2"
        >
          <ul className="max-h-72 overflow-y-auto">
            {ordered.map((d, i) => (
              <li key={d.id} className="flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-[var(--frost-100)]">
                <label className="flex items-center gap-2 flex-1 min-w-0 text-xs text-[var(--ink)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={visibleIds.has(d.id)}
                    onChange={(e) => toggle(d.id, e.target.checked)}
                    className="accent-[var(--primary)]"
                  />
                  <span className="truncate">{d.label}</span>
                </label>
                <button
                  type="button"
                  aria-label={`Move ${d.label} left`}
                  disabled={i === 0}
                  onClick={() => move(d.id, -1)}
                  className={`p-1 rounded text-[var(--muted)] hover:text-[var(--ink)] disabled:opacity-30 cursor-pointer ${FOCUS_RING}`}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${d.label} right`}
                  disabled={i === ordered.length - 1}
                  onClick={() => move(d.id, 1)}
                  className={`p-1 rounded text-[var(--muted)] hover:text-[var(--ink)] disabled:opacity-30 cursor-pointer ${FOCUS_RING}`}
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-1 pt-1.5 border-t border-[var(--line)] flex justify-end">
            <button
              type="button"
              onClick={onReset}
              className={`text-[11px] font-semibold text-[var(--primary)] hover:underline cursor-pointer ${FOCUS_RING} rounded`}
            >
              Reset to default
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
