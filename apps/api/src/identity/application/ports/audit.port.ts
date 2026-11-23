export interface AuditEventInput {
  /** Null/omitted for anonymous actors (for example an unknown email). */
  actorUserId?: string | null;
  action: string;
  result: string;
  targetType?: string;
  targetId?: string;
  /** Never put passwords, tokens or token-bearing URLs here. */
  metadata?: Record<string, unknown>;
}

export interface AuditPort {
  record(event: AuditEventInput): Promise<void>;
}

export const AUDIT = Symbol('AUDIT');
