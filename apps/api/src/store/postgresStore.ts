/**
 * Postgres `Store` adapter with greenfield DDL, `tsvector` GIN full-text index on
 * `approved_documents`, and transactional turn commits (`T-10`, `LLD §2.2`).
 *
 * Accepts any standard `pg.Pool`-compatible client (`query` + `connect`) so
 * `apps/api` remains decoupled from a specific driver package version.
 */

import {
  createPostgresDocumentSearchReader,
  type DocumentSearchReader,
  type ReadOnlySqlExecutor,
} from "@nuvortiq/ai";
import {
  ApprovedSourceDocSchema,
  TurnResponseSchema,
  type ApprovedSourceDoc,
  type EventDeliveryStatus,
  type TurnResponse,
} from "@nuvortiq/shared";
import type { TryAcquireStoreResult } from "../middleware/idempotency.js";
import type {
  ApprovedDocumentRecord,
  AuditLogFilter,
  AuditLogRecord,
  EscalationListFilter,
  EscalationPatch,
  EscalationRecord,
  LeadListFilter,
  LeadRecord,
  LeadSummary,
  OutboxEventRecord,
  OutboxEventUpdate,
  SessionRecord,
  Store,
  TurnTransactionInput,
} from "./types.js";

export interface PgQueryResult<TRow = Record<string, unknown>> {
  rows: TRow[];
}

export interface PgClientLike extends ReadOnlySqlExecutor {
  query<TRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<TRow>>;
  release?: () => void;
}

export interface PgPoolLike extends ReadOnlySqlExecutor {
  query<TRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<TRow>>;
  connect?: () => Promise<PgClientLike>;
}

/**
 * Greenfield, idempotent Postgres DDL matching `LLD §2.2` and `05-implementation-plan.md §5`.
 */
export const POSTGRES_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  role TEXT NOT NULL,
  turn_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_updated_at ON sessions (updated_at);

CREATE TABLE IF NOT EXISTS leads (
  lead_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE REFERENCES sessions(session_id) ON DELETE CASCADE,
  intent TEXT,
  budget_range TEXT,
  area_or_type TEXT,
  timeline TEXT,
  contact_value TEXT,
  contact_provided BOOLEAN NOT NULL DEFAULT FALSE,
  priority TEXT NOT NULL,
  priority_override_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_priority ON leads (priority);

CREATE TABLE IF NOT EXISTS escalations (
  escalation_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  priority TEXT NOT NULL,
  reason TEXT NOT NULL,
  summary TEXT NOT NULL,
  captured_signals_json JSONB NOT NULL,
  latest_message_context TEXT NOT NULL,
  status TEXT NOT NULL,
  assigned_to TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_escalations_status_priority ON escalations (status, priority);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  idempotency_key TEXT NOT NULL,
  session_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (session_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_session_id ON idempotency_keys (session_id);

CREATE TABLE IF NOT EXISTS event_outbox (
  event_id UUID PRIMARY KEY,
  event_name TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  delivery_status TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  next_retry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_outbox_delivery_retry ON event_outbox (delivery_status, next_retry_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id UUID PRIMARY KEY,
  correlation_id TEXT NOT NULL,
  session_id TEXT,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  role TEXT,
  action TEXT,
  priority TEXT,
  rule_id TEXT,
  cited_source_ids_json JSONB,
  emitted_events_json JSONB,
  fallback_used BOOLEAN,
  error_code TEXT,
  timings_json JSONB,
  metadata_json JSONB,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_correlation_id ON audit_logs (correlation_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_session_id ON audit_logs (session_id);

CREATE TABLE IF NOT EXISTS approved_documents (
  source_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  approved BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_approved_documents_approved_expires ON approved_documents (approved, expires_at);
CREATE INDEX IF NOT EXISTS idx_approved_documents_fts ON approved_documents USING GIN (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, '')));
`.trim();

function parseJsonValue<T>(value: unknown): T {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value as T;
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}

export class PostgresStore implements Store {
  private readonly docReader: DocumentSearchReader;

  constructor(private readonly pool: PgPoolLike) {
    this.docReader = createPostgresDocumentSearchReader(pool);
  }

  /** Applies the idempotent greenfield DDL to the target Postgres database. */
  async ensureSchema(): Promise<void> {
    await this.pool.query(POSTGRES_SCHEMA_DDL);
  }

  // --- IdempotencyStore (`EC-06`) ---

  async tryAcquire(input: {
    sessionId: string;
    idempotencyKey: string;
    requestHash: string;
    createdAt: string;
  }): Promise<TryAcquireStoreResult> {
    const inserted = await this.pool.query(
      `INSERT INTO idempotency_keys (session_id, idempotency_key, request_hash, status, created_at)
       VALUES ($1, $2, $3, 'IN_PROGRESS', $4)
       ON CONFLICT (session_id, idempotency_key) DO NOTHING
       RETURNING idempotency_key`,
      [input.sessionId, input.idempotencyKey, input.requestHash, input.createdAt],
    );

    if (inserted.rows.length > 0) {
      return { outcome: "ACQUIRED" };
    }

    const existing = await this.pool.query<{
      idempotency_key: string;
      session_id: string;
      request_hash: string;
      status: "IN_PROGRESS" | "COMPLETED";
      response_json: unknown;
      created_at: unknown;
    }>(
      `SELECT idempotency_key, session_id, request_hash, status, response_json, created_at
       FROM idempotency_keys
       WHERE session_id = $1 AND idempotency_key = $2`,
      [input.sessionId, input.idempotencyKey],
    );

    const row = existing.rows[0];
    if (row && row.status === "COMPLETED" && row.response_json != null) {
      const response = TurnResponseSchema.parse(parseJsonValue<TurnResponse>(row.response_json));
      return {
        outcome: "COMPLETED",
        record: {
          idempotencyKey: row.idempotency_key,
          sessionId: row.session_id,
          requestHash: row.request_hash,
          status: "COMPLETED",
          response,
          createdAt: toIsoString(row.created_at),
        },
      };
    }

    return { outcome: "IN_PROGRESS" };
  }

  async complete(input: {
    sessionId: string;
    idempotencyKey: string;
    response: TurnResponse;
  }): Promise<void> {
    const validated = TurnResponseSchema.parse(input.response);
    await this.pool.query(
      `UPDATE idempotency_keys
       SET status = 'COMPLETED', response_json = $3::jsonb
       WHERE session_id = $1 AND idempotency_key = $2`,
      [input.sessionId, input.idempotencyKey, JSON.stringify(validated)],
    );
  }

  async release(input: { sessionId: string; idempotencyKey: string }): Promise<void> {
    await this.pool.query(
      `DELETE FROM idempotency_keys
       WHERE session_id = $1 AND idempotency_key = $2 AND status = 'IN_PROGRESS'`,
      [input.sessionId, input.idempotencyKey],
    );
  }

  // --- DocumentSearchReader (`FR-02`) ---

  searchApprovedDocuments(
    input: Parameters<DocumentSearchReader["searchApprovedDocuments"]>[0],
  ): Promise<ApprovedSourceDoc[]> {
    return this.docReader.searchApprovedDocuments(input);
  }

  // --- Sessions ---

  async getSession(sessionId: string): Promise<SessionRecord | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT session_id, channel, role, turn_count, status, created_at, updated_at
       FROM sessions WHERE session_id = $1`,
      [sessionId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      sessionId: String(row.session_id),
      channel: row.channel as SessionRecord["channel"],
      role: row.role as SessionRecord["role"],
      turnCount: Number(row.turn_count),
      status: row.status as SessionRecord["status"],
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    };
  }

  async upsertSession(session: SessionRecord, client: PgClientLike = this.pool): Promise<void> {
    await client.query(
      `INSERT INTO sessions (session_id, channel, role, turn_count, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (session_id) DO UPDATE SET
         channel = EXCLUDED.channel,
         role = EXCLUDED.role,
         turn_count = EXCLUDED.turn_count,
         status = EXCLUDED.status,
         updated_at = EXCLUDED.updated_at`,
      [
        session.sessionId,
        session.channel,
        session.role,
        session.turnCount,
        session.status,
        session.createdAt,
        session.updatedAt,
      ],
    );
  }

  // --- Leads ---

  async getLeadBySessionId(sessionId: string): Promise<LeadRecord | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT lead_id, session_id, intent, budget_range, area_or_type, timeline,
              contact_value, contact_provided, priority, priority_override_by, updated_at
       FROM leads WHERE session_id = $1`,
      [sessionId],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      leadId: String(row.lead_id),
      sessionId: String(row.session_id),
      ...(row.intent != null ? { intent: row.intent as LeadRecord["intent"] } : {}),
      ...(row.budget_range != null ? { budgetRange: String(row.budget_range) } : {}),
      ...(row.area_or_type != null ? { areaOrType: String(row.area_or_type) } : {}),
      ...(row.timeline != null ? { timeline: String(row.timeline) } : {}),
      ...(row.contact_value != null ? { contactValue: String(row.contact_value) } : {}),
      contactProvided: Boolean(row.contact_provided),
      priority: row.priority as LeadRecord["priority"],
      ...(row.priority_override_by != null
        ? { priorityOverrideBy: String(row.priority_override_by) }
        : {}),
      updatedAt: toIsoString(row.updated_at),
    };
  }

  async upsertLead(lead: LeadRecord, client: PgClientLike = this.pool): Promise<void> {
    await client.query(
      `INSERT INTO leads (
         lead_id, session_id, intent, budget_range, area_or_type, timeline,
         contact_value, contact_provided, priority, priority_override_by, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (session_id) DO UPDATE SET
         intent = EXCLUDED.intent,
         budget_range = EXCLUDED.budget_range,
         area_or_type = EXCLUDED.area_or_type,
         timeline = EXCLUDED.timeline,
         contact_value = COALESCE(EXCLUDED.contact_value, leads.contact_value),
         contact_provided = EXCLUDED.contact_provided,
         priority = EXCLUDED.priority,
         priority_override_by = COALESCE(EXCLUDED.priority_override_by, leads.priority_override_by),
         updated_at = EXCLUDED.updated_at`,
      [
        lead.leadId,
        lead.sessionId,
        lead.intent ?? null,
        lead.budgetRange ?? null,
        lead.areaOrType ?? null,
        lead.timeline ?? null,
        lead.contactValue ?? null,
        lead.contactProvided,
        lead.priority,
        lead.priorityOverrideBy ?? null,
        lead.updatedAt,
      ],
    );
  }

  async listLeads(filter?: LeadListFilter): Promise<LeadSummary[]> {
    const params: unknown[] = [];
    const whereClause = filter?.priority
      ? (params.push(filter.priority), `WHERE priority = $1`)
      : "";
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT lead_id, session_id, intent, budget_range, area_or_type, timeline,
              contact_provided, priority, priority_override_by, updated_at
       FROM leads ${whereClause}
       ORDER BY updated_at DESC`,
      params,
    );
    return res.rows.map((row) => ({
      leadId: String(row.lead_id),
      sessionId: String(row.session_id),
      ...(row.intent != null ? { intent: row.intent as LeadSummary["intent"] } : {}),
      ...(row.budget_range != null ? { budgetRange: String(row.budget_range) } : {}),
      ...(row.area_or_type != null ? { areaOrType: String(row.area_or_type) } : {}),
      ...(row.timeline != null ? { timeline: String(row.timeline) } : {}),
      contactProvided: Boolean(row.contact_provided),
      priority: row.priority as LeadSummary["priority"],
      ...(row.priority_override_by != null
        ? { priorityOverrideBy: String(row.priority_override_by) }
        : {}),
      updatedAt: toIsoString(row.updated_at),
    }));
  }

  // --- Escalations ---

  private mapEscalationRow(row: Record<string, unknown>): EscalationRecord {
    return {
      escalationId: String(row.escalation_id),
      sessionId: String(row.session_id),
      role: row.role as EscalationRecord["role"],
      priority: row.priority as EscalationRecord["priority"],
      reason: String(row.reason),
      summary: String(row.summary),
      capturedSignals: parseJsonValue(row.captured_signals_json),
      latestMessageContext: String(row.latest_message_context),
      status: row.status as EscalationRecord["status"],
      ...(row.assigned_to != null ? { assignedTo: String(row.assigned_to) } : {}),
      ...(row.note != null ? { note: String(row.note) } : {}),
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    };
  }

  async getEscalation(escalationId: string): Promise<EscalationRecord | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM escalations WHERE escalation_id = $1`,
      [escalationId],
    );
    return res.rows[0] ? this.mapEscalationRow(res.rows[0]) : null;
  }

  async createEscalation(
    escalation: EscalationRecord,
    client: PgClientLike = this.pool,
  ): Promise<void> {
    await client.query(
      `INSERT INTO escalations (
         escalation_id, session_id, role, priority, reason, summary,
         captured_signals_json, latest_message_context, status, assigned_to,
         note, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13)`,
      [
        escalation.escalationId,
        escalation.sessionId,
        escalation.role,
        escalation.priority,
        escalation.reason,
        escalation.summary,
        JSON.stringify(escalation.capturedSignals),
        escalation.latestMessageContext,
        escalation.status,
        escalation.assignedTo ?? null,
        escalation.note ?? null,
        escalation.createdAt,
        escalation.updatedAt,
      ],
    );
  }

  async updateEscalation(
    escalationId: string,
    patch: EscalationPatch,
  ): Promise<EscalationRecord | null> {
    const existing = await this.getEscalation(escalationId);
    if (!existing) return null;

    const nextStatus = patch.status ?? existing.status;
    const nextPriority = patch.priorityOverride ?? existing.priority;
    const nextAssigned = patch.assignedTo ?? existing.assignedTo ?? null;
    const nextNote = patch.note ?? existing.note ?? null;

    const res = await this.pool.query<Record<string, unknown>>(
      `UPDATE escalations
       SET status = $2, priority = $3, assigned_to = $4, note = $5, updated_at = $6
       WHERE escalation_id = $1
       RETURNING *`,
      [escalationId, nextStatus, nextPriority, nextAssigned, nextNote, patch.updatedAt],
    );

    if (patch.priorityOverride !== undefined) {
      await this.pool.query(
        `UPDATE leads
         SET priority = $2, priority_override_by = COALESCE($3, priority_override_by), updated_at = $4
         WHERE session_id = $1`,
        [existing.sessionId, patch.priorityOverride, patch.assignedTo ?? null, patch.updatedAt],
      );
    }

    if (patch.status === "RESOLVED") {
      await this.pool.query(
        `UPDATE sessions SET status = 'RESOLVED', updated_at = $2 WHERE session_id = $1`,
        [existing.sessionId, patch.updatedAt],
      );
    }

    return res.rows[0] ? this.mapEscalationRow(res.rows[0]) : null;
  }

  async listEscalations(
    filter?: EscalationListFilter,
  ): Promise<EscalationRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.status) {
      params.push(filter.status);
      clauses.push(`status = $${params.length}`);
    }
    if (filter?.priority) {
      params.push(filter.priority);
      clauses.push(`priority = $${params.length}`);
    }
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM escalations ${whereClause} ORDER BY created_at DESC`,
      params,
    );
    return res.rows.map((row) => this.mapEscalationRow(row));
  }

  // --- Event Outbox ---

  private mapOutboxRow(row: Record<string, unknown>): OutboxEventRecord {
    return {
      eventId: String(row.event_id),
      eventName: row.event_name as OutboxEventRecord["eventName"],
      schemaVersion: row.schema_version as OutboxEventRecord["schemaVersion"],
      correlationId: String(row.correlation_id),
      sessionId: String(row.session_id),
      payload: parseJsonValue(row.payload_json),
      deliveryStatus: row.delivery_status as EventDeliveryStatus,
      attemptCount: Number(row.attempt_count),
      ...(row.last_error_code != null
        ? { lastErrorCode: String(row.last_error_code) }
        : {}),
      ...(row.next_retry_at != null
        ? { nextRetryAt: toIsoString(row.next_retry_at) }
        : {}),
      createdAt: toIsoString(row.created_at),
    };
  }

  async enqueueOutboxEvents(
    events: OutboxEventRecord[],
    client: PgClientLike = this.pool,
  ): Promise<void> {
    for (const event of events) {
      await client.query(
        `INSERT INTO event_outbox (
           event_id, event_name, schema_version, correlation_id, session_id,
           payload_json, delivery_status, attempt_count, last_error_code,
           next_retry_at, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11)`,
        [
          event.eventId,
          event.eventName,
          event.schemaVersion,
          event.correlationId,
          event.sessionId,
          JSON.stringify(event.payload),
          event.deliveryStatus,
          event.attemptCount,
          event.lastErrorCode ?? null,
          event.nextRetryAt ?? null,
          event.createdAt,
        ],
      );
    }
  }

  async getOutboxEvent(eventId: string): Promise<OutboxEventRecord | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM event_outbox WHERE event_id = $1`,
      [eventId],
    );
    return res.rows[0] ? this.mapOutboxRow(res.rows[0]) : null;
  }

  async updateOutboxEventDelivery(
    eventId: string,
    update: OutboxEventUpdate,
  ): Promise<OutboxEventRecord | null> {
    const res = await this.pool.query<Record<string, unknown>>(
      `UPDATE event_outbox
       SET delivery_status = $2,
           attempt_count = $3,
           last_error_code = $4,
           next_retry_at = $5
       WHERE event_id = $1
       RETURNING *`,
      [
        eventId,
        update.deliveryStatus,
        update.attemptCount,
        update.lastErrorCode ?? null,
        update.nextRetryAt ?? null,
      ],
    );
    return res.rows[0] ? this.mapOutboxRow(res.rows[0]) : null;
  }

  async listOutboxEvents(filter?: {
    sessionId?: string;
    deliveryStatus?: EventDeliveryStatus;
  }): Promise<OutboxEventRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.sessionId) {
      params.push(filter.sessionId);
      clauses.push(`session_id = $${params.length}`);
    }
    if (filter?.deliveryStatus) {
      params.push(filter.deliveryStatus);
      clauses.push(`delivery_status = $${params.length}`);
    }
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM event_outbox ${whereClause} ORDER BY created_at ASC`,
      params,
    );
    return res.rows.map((row) => this.mapOutboxRow(row));
  }

  // --- Audit Logs ---

  async appendAuditLog(
    entry: AuditLogRecord,
    client: PgClientLike = this.pool,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_logs (
         audit_id, correlation_id, session_id, event_type, actor, role,
         action, priority, rule_id, cited_source_ids_json, emitted_events_json,
         fallback_used, error_code, timings_json, metadata_json, created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14::jsonb, $15::jsonb, $16)`,
      [
        entry.auditId,
        entry.correlationId,
        entry.sessionId ?? null,
        entry.eventType,
        entry.actor,
        entry.role ?? null,
        entry.action ?? null,
        entry.priority ?? null,
        entry.ruleId ?? null,
        entry.citedSourceIds ? JSON.stringify(entry.citedSourceIds) : null,
        entry.emittedEvents ? JSON.stringify(entry.emittedEvents) : null,
        entry.fallbackUsed ?? null,
        entry.errorCode ?? null,
        entry.timingsMs ? JSON.stringify(entry.timingsMs) : null,
        entry.metadata ? JSON.stringify(entry.metadata) : null,
        entry.createdAt,
      ],
    );
  }

  async listAuditLogs(filter?: AuditLogFilter): Promise<AuditLogRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.correlationId) {
      params.push(filter.correlationId);
      clauses.push(`correlation_id = $${params.length}`);
    }
    if (filter?.sessionId) {
      params.push(filter.sessionId);
      clauses.push(`session_id = $${params.length}`);
    }
    if (filter?.eventType) {
      params.push(filter.eventType);
      clauses.push(`event_type = $${params.length}`);
    }
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT * FROM audit_logs ${whereClause} ORDER BY created_at ASC`,
      params,
    );
    return res.rows.map((row) => ({
      auditId: String(row.audit_id),
      correlationId: String(row.correlation_id),
      ...(row.session_id != null ? { sessionId: String(row.session_id) } : {}),
      eventType: row.event_type as AuditLogRecord["eventType"],
      actor: String(row.actor),
      ...(row.role != null ? { role: row.role as AuditLogRecord["role"] } : {}),
      ...(row.action != null ? { action: row.action as AuditLogRecord["action"] } : {}),
      ...(row.priority != null
        ? { priority: row.priority as AuditLogRecord["priority"] }
        : {}),
      ...(row.rule_id != null ? { ruleId: String(row.rule_id) } : {}),
      ...(row.cited_source_ids_json != null
        ? { citedSourceIds: parseJsonValue<string[]>(row.cited_source_ids_json) }
        : {}),
      ...(row.emitted_events_json != null
        ? {
            emittedEvents: parseJsonValue<AuditLogRecord["emittedEvents"]>(
              row.emitted_events_json,
            ),
          }
        : {}),
      ...(row.fallback_used != null
        ? { fallbackUsed: Boolean(row.fallback_used) }
        : {}),
      ...(row.error_code != null ? { errorCode: String(row.error_code) } : {}),
      ...(row.timings_json != null
        ? { timingsMs: parseJsonValue<AuditLogRecord["timingsMs"]>(row.timings_json) }
        : {}),
      ...(row.metadata_json != null
        ? { metadata: parseJsonValue<Record<string, unknown>>(row.metadata_json) }
        : {}),
      createdAt: toIsoString(row.created_at),
    }));
  }

  // --- Approved Documents ---

  async upsertApprovedDocument(
    doc: ApprovedSourceDoc,
    updatedAt = new Date().toISOString(),
  ): Promise<void> {
    const parsed = ApprovedSourceDocSchema.parse(doc);
    await this.pool.query(
      `INSERT INTO approved_documents (source_id, title, content, approved, expires_at, tags_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (source_id) DO UPDATE SET
         title = EXCLUDED.title,
         content = EXCLUDED.content,
         approved = EXCLUDED.approved,
         expires_at = EXCLUDED.expires_at,
         tags_json = EXCLUDED.tags_json,
         updated_at = EXCLUDED.updated_at`,
      [
        parsed.sourceId,
        parsed.title,
        parsed.content,
        parsed.approved,
        parsed.expiresAt,
        JSON.stringify(parsed.tags),
        updatedAt,
      ],
    );
  }

  async listApprovedDocuments(): Promise<ApprovedDocumentRecord[]> {
    const res = await this.pool.query<Record<string, unknown>>(
      `SELECT source_id, title, content, approved, expires_at, tags_json, updated_at
       FROM approved_documents ORDER BY source_id ASC`,
    );
    return res.rows.map((row) => ({
      sourceId: String(row.source_id),
      title: String(row.title),
      content: String(row.content),
      approved: Boolean(row.approved),
      expiresAt: toIsoString(row.expires_at),
      tags: parseJsonValue<string[]>(row.tags_json),
      updatedAt: toIsoString(row.updated_at),
    }));
  }

  // --- Atomic Turn Transaction ---

  async commitTurnTransaction(tx: TurnTransactionInput): Promise<void> {
    const client = this.pool.connect ? await this.pool.connect() : this.pool;
    const managedTx = Boolean(this.pool.connect);
    try {
      if (managedTx) {
        await client.query("BEGIN");
      }
      await this.upsertSession(tx.session, client);
      await this.upsertLead(tx.lead, client);
      if (tx.escalation) {
        await this.createEscalation(tx.escalation, client);
      }
      await this.enqueueOutboxEvents(tx.outboxEvents, client);
      for (const audit of tx.auditLogs) {
        await this.appendAuditLog(audit, client);
      }
      if (managedTx) {
        await client.query("COMMIT");
      }
    } catch (err) {
      if (managedTx) {
        await client.query("ROLLBACK").catch(() => undefined);
      }
      throw err;
    } finally {
      if (managedTx && "release" in client && typeof client.release === "function") {
        client.release();
      }
    }
  }
}
