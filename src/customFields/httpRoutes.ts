/**
 * Custom Fields HTTP API (Phase 2–5).
 *
 * Mounted under /api/custom-fields. The global /api auth middleware has
 * already authenticated the caller; organisation scope comes from the runtime
 * (never from the request). Values are informational only: nothing here
 * touches financial fields or totals.
 */
import express from 'express';
import type { LedgerState } from '../types/ledger.ts';
import type { CustomFieldsRuntime } from './index.ts';
import {
  CUSTOM_ENTITY_TYPES,
  CustomFieldError,
  CustomFieldsNotReadyError,
  isCustomEntityType,
  type CustomEntityType,
  type CustomFieldDefinition,
} from './types.ts';
import { createLedgerResolver, extractLedgerRefs } from './recordKeys.ts';

export interface CustomFieldRoutesDeps {
  getRuntime: () => CustomFieldsRuntime;
  loadLedger: () => Promise<LedgerState>;
}

function entityParam(v: unknown): CustomEntityType {
  if (!isCustomEntityType(v)) throw new CustomFieldError('INVALID_ENTITY_TYPE', 'Unsupported record type.');
  return v;
}

function bodyObject(req: express.Request): Record<string, unknown> {
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    throw new CustomFieldError('INVALID_REQUEST', 'A JSON object body is required.');
  }
  return b as Record<string, unknown>;
}

export function createCustomFieldsRouter(deps: CustomFieldRoutesDeps): express.Router {
  const router = express.Router();
  const svc = () => deps.getRuntime().service;

  /**
   * One call for the client provider. Never errors when the module is simply
   * unavailable (e.g. PostgreSQL before migration 008): the UI then hides
   * custom-field surfaces and every other feature keeps working.
   */
  router.get('/bootstrap', async (_req, res, next) => {
    try {
      const runtime = deps.getRuntime();
      if (!runtime.gate.isServing()) {
        const snap = runtime.gate.snapshot();
        res.json({
          available: false,
          state: snap.state,
          reason: snap.reason,
          retryable: !snap.installed ? false : snap.state !== 'unavailable',
          definitions: [],
          records: {},
        });
        return;
      }
      try {
        const definitions = await svc().listDefinitions({ includeArchived: true });
        const index = extractLedgerRefs(await deps.loadLedger());
        const records: Record<string, unknown> = {};
        for (const et of CUSTOM_ENTITY_TYPES) {
          records[et] = await svc().listValuesForEntity(et, index);
        }
        res.json({ available: true, state: runtime.gate.snapshot().state, definitions, records });
      } catch (err) {
        if (err instanceof CustomFieldsNotReadyError) {
          res.json({
            available: false,
            state: err.state,
            reason: err.message,
            retryable: err.retryable,
            definitions: [],
            records: {},
          });
          return;
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  });

  router.get('/definitions', async (req, res, next) => {
    try {
      const entityType = req.query.entityType === undefined ? undefined : entityParam(req.query.entityType);
      const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';
      res.json({ definitions: await svc().listDefinitions({ entityType, includeArchived }) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/definitions', async (req, res, next) => {
    try {
      const body = { ...bodyObject(req) };
      if (body.sortOrder === undefined || body.sortOrder === null) {
        // New fields go to the end of their record type.
        const et = entityParam(body.entityType);
        const existing = await svc().listDefinitions({ entityType: et, includeArchived: true });
        body.sortOrder = existing.reduce((m, d) => Math.max(m, d.sortOrder), 0) + 10;
      }
      const definition = await svc().createDefinition(body);
      res.status(201).json({ definition });
    } catch (err) {
      next(err);
    }
  });

  router.post('/definitions/reorder', async (req, res, next) => {
    try {
      const body = bodyObject(req);
      const definitions = await svc().reorderDefinitions(entityParam(body.entityType), body.orderedIds as string[]);
      res.json({ definitions });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/definitions/:id', async (req, res, next) => {
    try {
      const { expectedRowVersion, ...patch } = bodyObject(req);
      if (expectedRowVersion !== undefined && typeof expectedRowVersion !== 'number') {
        throw new CustomFieldError('INVALID_REQUEST', 'expectedRowVersion must be a number.');
      }
      const definition: CustomFieldDefinition = await svc().updateDefinition(
        req.params.id,
        patch,
        expectedRowVersion as number | undefined
      );
      res.json({ definition });
    } catch (err) {
      next(err);
    }
  });

  router.post('/definitions/:id/archive', async (req, res, next) => {
    try {
      res.json({ definition: await svc().setArchived(req.params.id, true) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/definitions/:id/restore', async (req, res, next) => {
    try {
      res.json({ definition: await svc().setArchived(req.params.id, false) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/records', async (req, res, next) => {
    try {
      const entityType = entityParam(req.query.entityType);
      const parentKey = String(req.query.parentKey ?? '');
      const periodLabel = req.query.periodLabel === undefined ? undefined : String(req.query.periodLabel);
      const resolver = createLedgerResolver(await deps.loadLedger());
      const values = await svc().getRecordValues({ entityType, parentKey, periodLabel }, resolver);
      res.json({ values });
    } catch (err) {
      next(err);
    }
  });

  router.put('/records', async (req, res, next) => {
    try {
      const body = bodyObject(req);
      const entityType = entityParam(body.entityType);
      // Resolve the record and write its values as ONE step with respect to ledger
      // mutations and backups: a delete / replace / backup can never run between them.
      const write = async () => {
        const resolver = createLedgerResolver(await deps.loadLedger());
        return svc().setRecordValues(
          {
            entityType,
            parentKey: String(body.parentKey ?? ''),
            periodLabel: body.periodLabel === undefined || body.periodLabel === null ? undefined : String(body.periodLabel),
          },
          (body.values ?? {}) as Record<string, unknown>,
          resolver,
          { enforceRequired: body.enforceRequired !== false }
        );
      };
      const values = await deps.getRuntime().ledgerLock.run(write);
      res.json({ values });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Re-runs journal recovery against the current ledger (idempotent): applies custom
   * values of an import whose ledger change committed, discards ones whose ledger write
   * never happened. Safe to call repeatedly.
   */
  router.post('/recovery', async (_req, res, next) => {
    try {
      const runtime = deps.getRuntime();
      if (runtime.jsonStorage === null) {
        res.json({ report: null, note: 'PostgreSQL commits ledger and custom values in one transaction; nothing to recover.' });
        return;
      }
      res.json({ report: await runtime.recoverPending(), status: runtime.status() });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
