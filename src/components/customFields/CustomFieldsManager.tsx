import { useMemo, useState } from 'react';
import { Archive, ArrowDown, ArrowUp, Pencil, Plus, RotateCcw } from 'lucide-react';
import { CUSTOM_ENTITY_TYPES, type CustomEntityType, type CustomFieldDefinition } from '../../customFields/types.ts';
import { ENTITY_META, FIELD_TYPE_LABELS, sortDefinitions } from '../../customFields/clientHelpers.ts';
import { FOCUS_RING } from '../shared/formStyles.ts';
import { useCustomFields } from './CustomFieldsContext.tsx';
import { CustomFieldEditor } from './CustomFieldEditor.tsx';

const chip =
  'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--frost-100)] text-[var(--muted)] border border-[var(--line)]';

function Badge({ children, tone }: { children: React.ReactNode; tone?: 'info' | 'warn' }) {
  const cls =
    tone === 'info'
      ? 'bg-[var(--info-bg)] text-[var(--info-text)] border-transparent'
      : tone === 'warn'
        ? 'bg-[var(--warning-bg)] text-[var(--warning-text)] border-transparent'
        : '';
  return <span className={`${chip} ${cls}`}>{children}</span>;
}

const iconBtn = `p-2 rounded-lg text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--frost-100)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${FOCUS_RING}`;

export function CustomFieldsManager() {
  const cf = useCustomFields();
  const [entityType, setEntityType] = useState<CustomEntityType>('it_client');
  const [showArchived, setShowArchived] = useState(false);
  const [editor, setEditor] = useState<{ editing: CustomFieldDefinition | null } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const all = cf.allFor(entityType);
  const active = useMemo(() => sortDefinitions(all.filter((d) => d.status === 'active')), [all]);
  const archived = useMemo(() => sortDefinitions(all.filter((d) => d.status === 'archived')), [all]);
  const rows = showArchived ? [...active, ...archived] : active;

  async function run(id: string, fn: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setBusyId(null);
    }
  }

  function move(def: CustomFieldDefinition, delta: -1 | 1) {
    const ids = active.map((d) => d.id);
    const i = ids.indexOf(def.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void run(def.id, () => cf.reorder(entityType, ids));
  }

  if (cf.loading) {
    return <p className="p-6 text-sm text-[var(--muted)]">Loading custom fields…</p>;
  }
  if (!cf.available) {
    return (
      <div className="p-6 max-w-2xl" data-testid="custom-fields-unavailable">
        <h1 className="font-display text-xl font-semibold text-[var(--ink)]">Custom Fields</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Custom fields are not available right now{cf.unavailableReason ? ` (${cf.unavailableReason})` : ''}. Everything else in the
          application keeps working.
        </p>
        <button
          type="button"
          onClick={() => void cf.refresh()}
          className={`mt-4 px-4 py-2 text-sm font-medium border border-[var(--line)] rounded-xl bg-[var(--card)] hover:bg-[var(--frost-100)] cursor-pointer ${FOCUS_RING}`}
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto w-full" data-testid="custom-fields-manager">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-semibold text-[var(--ink)]">Custom Fields</h1>
          <p className="mt-1 text-sm text-[var(--muted)] max-w-2xl">
            Add your own information fields to IT, GST and Others Work records. Custom fields are for information only — they never change
            fees, payments, balances or totals.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditor({ editing: null })}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] rounded-xl cursor-pointer ${FOCUS_RING}`}
        >
          <Plus className="w-4 h-4" /> New field
        </button>
      </div>

      <div role="tablist" aria-label="Record type" className="mt-5 flex flex-wrap gap-2">
        {CUSTOM_ENTITY_TYPES.map((t) => {
          const selected = t === entityType;
          const count = cf.allFor(t).filter((d) => d.status === 'active').length;
          return (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setEntityType(t)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${FOCUS_RING} ${
                selected
                  ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                  : 'bg-[var(--card)] text-[var(--ink)] border-[var(--line)] hover:bg-[var(--frost-100)]'
              }`}
            >
              {ENTITY_META[t].module} · {ENTITY_META[t].label}
              <span className={`ml-1.5 ${selected ? 'text-white/80' : 'text-[var(--muted)]'}`}>{count}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">{ENTITY_META[entityType].hint}</p>

      <label className="mt-4 inline-flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="accent-[var(--primary)]" />
        Show archived fields ({archived.length})
      </label>

      {error ? (
        <div role="alert" className="mt-3 px-3 py-2 text-xs font-medium text-[var(--error-text)] bg-[var(--danger-15)] rounded-lg">
          {error}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="mt-4 border border-dashed border-[var(--line)] rounded-2xl p-8 text-center text-sm text-[var(--muted)]">
          No custom fields for this record type yet.
        </div>
      ) : (
        <ul className="mt-4 space-y-2" aria-label="Custom field definitions">
          {rows.map((d) => {
            const isArchived = d.status === 'archived';
            const activeIndex = active.findIndex((a) => a.id === d.id);
            const busy = busyId === d.id;
            return (
              <li
                key={d.id}
                data-testid={`custom-field-row-${d.fieldKey}`}
                className={`bg-[var(--card)] border border-[var(--line)] rounded-2xl px-4 py-3 flex flex-wrap items-center gap-3 ${isArchived ? 'opacity-75' : ''}`}
              >
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-[var(--ink)] break-words">{d.label}</span>
                    <Badge>{FIELD_TYPE_LABELS[d.fieldType]}</Badge>
                    {d.config.required ? <Badge tone="info">Required</Badge> : null}
                    {d.config.showInTable === false ? <Badge>Hidden in tables</Badge> : null}
                    {isArchived ? <Badge tone="warn">Archived</Badge> : null}
                  </div>
                  {d.description ? <p className="mt-0.5 text-xs text-[var(--muted)] break-words">{d.description}</p> : null}
                  {d.fieldType === 'dropdown' ? (
                    <p className="mt-0.5 text-[11px] text-[var(--muted)] break-words">
                      Options: {(d.config.options || []).filter((o) => o.active).map((o) => o.label).join(', ') || '—'}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isArchived ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(d.id, () => cf.setArchived(d.id, false))}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--primary)] border border-[var(--line)] rounded-lg hover:bg-[var(--frost-100)] disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Restore
                    </button>
                  ) : (
                    <>
                      <button type="button" aria-label={`Move ${d.label} up`} disabled={busy || activeIndex <= 0} onClick={() => move(d, -1)} className={iconBtn}>
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${d.label} down`}
                        disabled={busy || activeIndex < 0 || activeIndex >= active.length - 1}
                        onClick={() => move(d, 1)}
                        className={iconBtn}
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button type="button" aria-label={`Edit ${d.label}`} onClick={() => setEditor({ editing: d })} className={iconBtn}>
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Archive ${d.label}`}
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Archive "${d.label}"? It disappears from forms, tables and exports. Saved values are kept and return if you restore it.`
                            )
                          ) {
                            void run(d.id, () => cf.setArchived(d.id, true));
                          }
                        }}
                        className={iconBtn}
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editor ? (
        <CustomFieldEditor
          editing={editor.editing}
          defaultEntityType={entityType}
          onClose={() => setEditor(null)}
          onSaved={(def) => {
            setEntityType(def.entityType);
            setEditor(null);
          }}
        />
      ) : null}
    </div>
  );
}
