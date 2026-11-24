import {
  noopLogger,
  type AuditLog,
  type CatalogStore,
  type LoggerPort,
} from './ports.js';

export class SupplierNotFoundError extends Error {
  constructor(supplierId: string) {
    super(`Supplier ${supplierId} does not exist`);
    this.name = 'SupplierNotFoundError';
  }
}

/**
 * Applies a supplier suspension (HU-024): the supplier is marked SUSPENDED and
 * the publications of its private integrations become NOT_CURRENT. They are
 * kept as non-current history and never deleted. The subscription trigger that
 * calls this belongs to task 10.
 */
export class SupplierSuspensionService {
  constructor(
    private readonly deps: {
      store: CatalogStore;
      audit: AuditLog;
      logger?: LoggerPort;
    },
  ) {}

  /** Idempotent: suspending an already suspended supplier is a no-op. */
  async suspend(supplierId: string): Promise<{ publicationsMarked: number }> {
    const marked = await this.deps.store.transaction((repo) =>
      repo.suspendSupplier(supplierId),
    );
    if (marked === null) throw new SupplierNotFoundError(supplierId);
    try {
      await this.deps.audit.record({
        action: 'catalog.supplier.suspended',
        result: 'success',
        targetType: 'supplier',
        targetId: supplierId,
        metadata: { publicationsMarked: marked },
      });
    } catch (error) {
      (this.deps.logger ?? noopLogger).error(
        { errorCode: error instanceof Error ? error.name : 'UnknownError' },
        'failed to record audit event',
      );
    }
    return { publicationsMarked: marked };
  }

  /**
   * Lifts a suspension (HU-040 reactivation): the supplier and its suspended
   * private integrations become ACTIVE. Their publications stay NOT_CURRENT
   * until the caller runs a full reconciliation. Idempotent.
   */
  async reactivate(supplierId: string): Promise<{ sourceIds: string[] }> {
    const sourceIds = await this.deps.store.transaction((repo) =>
      repo.reactivateSupplier(supplierId),
    );
    if (sourceIds === null) throw new SupplierNotFoundError(supplierId);
    await this.safeAudit({
      action: 'catalog.supplier.reactivated',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      metadata: { sourcesReactivated: sourceIds.length },
    });
    return { sourceIds };
  }

  /** Disconnects one private integration (HU-041). Idempotent. */
  async revokeSource(sourceId: string): Promise<boolean> {
    return this.deps.store.transaction((repo) => repo.revokeSource(sourceId));
  }

  private async safeAudit(
    event: Parameters<AuditLog['record']>[0],
  ): Promise<void> {
    try {
      await this.deps.audit.record(event);
    } catch (error) {
      (this.deps.logger ?? noopLogger).error(
        { errorCode: error instanceof Error ? error.name : 'UnknownError' },
        'failed to record audit event',
      );
    }
  }
}
