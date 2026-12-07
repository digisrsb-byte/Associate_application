/**
 * Readiness gate for the custom-fields module.
 *
 *  initializing | recovering | restoring → retryable 503 (nothing served)
 *  ready                                  → serving
 *  degraded                               → serving; some records blocked
 *                                           (needs-review journal / safeguard)
 *  unavailable                            → fail closed, not retryable
 *
 * "ready + schema-not-installed" (PostgreSQL before migration 008) serves no
 * custom-field operations but must NOT block ordinary ledger removals,
 * because no custom data can exist yet.
 */
import {
  CustomFieldsNotReadyError,
  type CustomFieldsReadinessState,
  type Logger,
  consoleLogger,
} from './types.ts';

export interface ReadinessSnapshot {
  state: CustomFieldsReadinessState;
  reason: string;
  installed: boolean;
  since: string;
}

export class ReadinessGate {
  private state: CustomFieldsReadinessState = 'initializing';
  private reason = 'startup';
  private installed = true;
  private since = new Date().toISOString();

  constructor(
    private readonly logger: Logger = consoleLogger,
    private readonly now: () => string = () => new Date().toISOString()
  ) {}

  snapshot(): ReadinessSnapshot {
    return { state: this.state, reason: this.reason, installed: this.installed, since: this.since };
  }

  set(state: CustomFieldsReadinessState, reason: string, installed = true): void {
    if (state !== this.state || reason !== this.reason || installed !== this.installed) {
      this.logger.info('Readiness changed', { from: this.state, to: state, reason });
    }
    this.state = state;
    this.reason = reason;
    this.installed = installed;
    this.since = this.now();
  }

  private notReady(): CustomFieldsNotReadyError {
    const retryable = this.state !== 'unavailable';
    return new CustomFieldsNotReadyError(this.state, this.reason, retryable);
  }

  /** Gate for custom-field reads/writes. */
  assertServing(): void {
    if (this.state === 'ready' || this.state === 'degraded') {
      if (!this.installed) {
        throw new CustomFieldsNotReadyError('unavailable', 'schema-not-installed', false);
      }
      return;
    }
    throw this.notReady();
  }

  /** Gate for ledger removals / restores that must keep custom data consistent. */
  assertRemovalSafe(): void {
    if (this.state === 'ready' || this.state === 'degraded') return;
    throw this.notReady();
  }

  isServing(): boolean {
    return (this.state === 'ready' || this.state === 'degraded') && this.installed;
  }
}
