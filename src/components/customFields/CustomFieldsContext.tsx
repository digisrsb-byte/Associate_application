import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiFetch } from '../../utils/api.ts';
import type { CustomEntityType, CustomFieldDefinition } from '../../customFields/types.ts';
import { CUSTOM_ENTITY_TYPES } from '../../customFields/types.ts';
import {
  activeDefinitions,
  recordLookupKey,
  sortDefinitions,
  type CustomValueMap,
} from '../../customFields/clientHelpers.ts';

export class CustomFieldsApiError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'CustomFieldsApiError';
    this.code = code;
    this.status = status;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) {
    throw new CustomFieldsApiError(
      data.error || 'Custom fields request failed.',
      data.code || 'ERROR',
      res.status
    );
  }
  return data;
}

interface BootstrapResponse {
  available: boolean;
  state?: string;
  reason?: string;
  retryable?: boolean;
  definitions: CustomFieldDefinition[];
  records: Record<string, Array<{ parentKey: string; periodLabel?: string; values: CustomValueMap }>>;
}

export interface DefinitionInput {
  entityType: CustomEntityType;
  label: string;
  description?: string;
  fieldType: CustomFieldDefinition['fieldType'];
  config?: Record<string, unknown>;
  sortOrder?: number;
}

export interface CustomFieldsApi {
  available: boolean;
  loading: boolean;
  /** Set when the module is temporarily or permanently unavailable. */
  unavailableReason: string | null;
  definitions: CustomFieldDefinition[];
  refresh: () => Promise<void>;
  /** Active definitions of a record type, in display order. */
  activeFor: (entityType: CustomEntityType) => CustomFieldDefinition[];
  /** All definitions (active and archived) of a record type, in display order. */
  allFor: (entityType: CustomEntityType) => CustomFieldDefinition[];
  valuesFor: (entityType: CustomEntityType, parentKey: string, periodLabel?: string) => CustomValueMap | undefined;
  /** Bumps whenever values change (lets memoised tables re-compute). */
  version: number;
  saveValues: (
    ref: { entityType: CustomEntityType; parentKey: string; periodLabel?: string },
    values: Record<string, unknown>
  ) => Promise<void>;
  createDefinition: (input: DefinitionInput) => Promise<CustomFieldDefinition>;
  updateDefinition: (
    id: string,
    patch: { label?: string; description?: string; config?: Record<string, unknown> },
    expectedRowVersion?: number
  ) => Promise<CustomFieldDefinition>;
  setArchived: (id: string, archived: boolean) => Promise<CustomFieldDefinition>;
  reorder: (entityType: CustomEntityType, orderedIds: string[]) => Promise<void>;
}

const noop = async () => undefined;
const DISABLED: CustomFieldsApi = {
  available: false,
  loading: false,
  unavailableReason: null,
  definitions: [],
  refresh: noop,
  activeFor: () => [],
  allFor: () => [],
  valuesFor: () => undefined,
  version: 0,
  saveValues: noop,
  createDefinition: async () => {
    throw new Error('Custom fields are unavailable.');
  },
  updateDefinition: async () => {
    throw new Error('Custom fields are unavailable.');
  },
  setArchived: async () => {
    throw new Error('Custom fields are unavailable.');
  },
  reorder: noop,
};

const Ctx = createContext<CustomFieldsApi>(DISABLED);

export function useCustomFields(): CustomFieldsApi {
  return useContext(Ctx);
}

type RecordMaps = Record<CustomEntityType, Map<string, CustomValueMap>>;

function emptyRecords(): RecordMaps {
  return Object.fromEntries(CUSTOM_ENTITY_TYPES.map((t) => [t, new Map()])) as unknown as RecordMaps;
}

/**
 * Holds definitions and every visible value. Nothing is fetched until the app
 * calls `refresh()` (after login) — the endpoints require a session.
 */
export function CustomFieldsProvider({ children }: { children: ReactNode }) {
  const [definitions, setDefinitions] = useState<CustomFieldDefinition[]>([]);
  const [records, setRecords] = useState<RecordMaps>(emptyRecords);
  const [available, setAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reason, setReason] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await call<BootstrapResponse>('/api/custom-fields/bootstrap');
      const next = emptyRecords();
      for (const et of CUSTOM_ENTITY_TYPES) {
        for (const r of data.records?.[et] || []) {
          next[et].set(recordLookupKey(r.parentKey, r.periodLabel), r.values);
        }
      }
      setDefinitions(data.definitions || []);
      setRecords(next);
      setAvailable(data.available === true);
      setReason(data.available ? null : data.reason || data.state || 'unavailable');
      setVersion((v) => v + 1);
      if (!data.available && data.retryable) {
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => void refresh(), 5000);
      }
    } catch {
      // Custom fields are an add-on: a failure must never block the app.
      setAvailable(false);
      setReason('Custom fields could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(
    () => () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    []
  );

  const activeFor = useCallback(
    (entityType: CustomEntityType) => activeDefinitions(definitions, entityType),
    [definitions]
  );
  const allFor = useCallback(
    (entityType: CustomEntityType) => sortDefinitions(definitions.filter((d) => d.entityType === entityType)),
    [definitions]
  );
  const valuesFor = useCallback(
    (entityType: CustomEntityType, parentKey: string, periodLabel?: string) =>
      records[entityType].get(recordLookupKey(parentKey, periodLabel)),
    [records]
  );

  const saveValues: CustomFieldsApi['saveValues'] = useCallback(async (ref, values) => {
    if (Object.keys(values).length === 0) return;
    const res = await call<{ values: Array<{ definitionId: string; value: string | number | boolean }> }>(
      '/api/custom-fields/records',
      { method: 'PUT', body: JSON.stringify({ ...ref, values }) }
    );
    const map: CustomValueMap = {};
    for (const v of res.values) map[v.definitionId] = v.value;
    setRecords((prev) => {
      const next = { ...prev, [ref.entityType]: new Map(prev[ref.entityType]) } as RecordMaps;
      const key = recordLookupKey(ref.parentKey, ref.periodLabel);
      if (Object.keys(map).length === 0) next[ref.entityType].delete(key);
      else next[ref.entityType].set(key, map);
      return next;
    });
    setVersion((v) => v + 1);
  }, []);

  const createDefinition: CustomFieldsApi['createDefinition'] = useCallback(
    async (input) => {
      const res = await call<{ definition: CustomFieldDefinition }>('/api/custom-fields/definitions', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      await refresh();
      return res.definition;
    },
    [refresh]
  );

  const updateDefinition: CustomFieldsApi['updateDefinition'] = useCallback(
    async (id, patch, expectedRowVersion) => {
      const res = await call<{ definition: CustomFieldDefinition }>(
        `/api/custom-fields/definitions/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ ...patch, ...(expectedRowVersion !== undefined ? { expectedRowVersion } : {}) }) }
      );
      await refresh();
      return res.definition;
    },
    [refresh]
  );

  const setArchived: CustomFieldsApi['setArchived'] = useCallback(
    async (id, archived) => {
      const res = await call<{ definition: CustomFieldDefinition }>(
        `/api/custom-fields/definitions/${encodeURIComponent(id)}/${archived ? 'archive' : 'restore'}`,
        { method: 'POST', body: '{}' }
      );
      await refresh();
      return res.definition;
    },
    [refresh]
  );

  const reorder: CustomFieldsApi['reorder'] = useCallback(
    async (entityType, orderedIds) => {
      await call('/api/custom-fields/definitions/reorder', {
        method: 'POST',
        body: JSON.stringify({ entityType, orderedIds }),
      });
      await refresh();
    },
    [refresh]
  );

  const value = useMemo<CustomFieldsApi>(
    () => ({
      available,
      loading,
      unavailableReason: reason,
      definitions,
      refresh,
      activeFor,
      allFor,
      valuesFor,
      version,
      saveValues,
      createDefinition,
      updateDefinition,
      setArchived,
      reorder,
    }),
    [
      available,
      loading,
      reason,
      definitions,
      refresh,
      activeFor,
      allFor,
      valuesFor,
      version,
      saveValues,
      createDefinition,
      updateDefinition,
      setArchived,
      reorder,
    ]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
