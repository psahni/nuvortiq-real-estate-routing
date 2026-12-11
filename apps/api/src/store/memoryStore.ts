/**
 * Atomic in-memory `Store` adapter for fast deterministic unit and integration
 * tests (`T-10`, `LLD §2.2`).
 *
 * Implements `Store`, `IdempotencyStore` (with single-flight coalescing), and
 * `DocumentSearchReader` (with approved + freshness filtering and full-text/tag
 * query parity).
 */

import {
  InMemoryDocumentSearchReader,
  type DocumentSearchReader,
} from "@nuvortiq/ai";
import {
  ApprovedSourceDocSchema,
  type ApprovedSourceDoc,
  type EventDeliveryStatus,
  type TurnResponse,
} from "@nuvortiq/shared";
import {
  InMemoryIdempotencyStore,
  type TryAcquireStoreResult,
} from "../middleware/idempotency.js";
import {
  toLeadSummary,
  type ApprovedDocumentRecord,
  type AuditLogFilter,
  type AuditLogRecord,
  type EscalationListFilter,
  type EscalationPatch,
  type EscalationRecord,
  type LeadListFilter,
  type LeadRecord,
  type LeadSummary,
  type OutboxEventRecord,
  type OutboxEventUpdate,
  type SessionRecord,
  type Store,
  type TurnTransactionInput,
} from "./types.js";

export interface MemoryStoreOptions {
  initialDocuments?: ApprovedSourceDoc[];
}

export class MemoryStore implements Store {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly leadsBySession = new Map<string, LeadRecord>();
  private readonly escalations = new Map<string, EscalationRecord>();
  private readonly outboxEvents = new Map<string, OutboxEventRecord>();
  private readonly auditLogs: AuditLogRecord[] = [];
  private readonly approvedDocuments = new Map<string, ApprovedDocumentRecord>();
  private readonly idempotency = new InMemoryIdempotencyStore();

  constructor(options: MemoryStoreOptions = {}) {
    if (options.initialDocuments) {
      const nowIso = new Date().toISOString();
      for (const doc of options.initialDocuments) {
        const parsed = ApprovedSourceDocSchema.parse(doc);
        this.approvedDocuments.set(parsed.sourceId, {
          ...structuredClone(parsed),
          updatedAt: nowIso,
        });
      }
    }
  }

  // --- IdempotencyStore (`EC-06`) ---

  tryAcquire(input: {
    sessionId: string;
    idempotencyKey: string;
    requestHash: string;
    createdAt: string;
  }): Promise<TryAcquireStoreResult> {
    return this.idempotency.tryAcquire(input);
  }

  complete(input: {
    sessionId: string;
    idempotencyKey: string;
    response: TurnResponse;
  }): Promise<void> {
    return this.idempotency.complete(input);
  }

  release(input: { sessionId: string; idempotencyKey: string }): Promise<void> {
    return this.idempotency.release(input);
  }

  // --- DocumentSearchReader (`FR-02`, `EC-01`) ---

  async searchApprovedDocuments(
    input: Parameters<DocumentSearchReader["searchApprovedDocuments"]>[0],
  ): Promise<ApprovedSourceDoc[]> {
    const reader = new InMemoryDocumentSearchReader(
      Array.from(this.approvedDocuments.values()).map(
        ({ updatedAt: _updatedAt, ...doc }) => structuredClone(doc),
      ),
    );
    return reader.searchApprovedDocuments(input);
  }

  // --- Sessions ---

  async getSession(sessionId: string): Promise<SessionRecord | null> {
    const record = this.sessions.get(sessionId);
    return record ? structuredClone(record) : null;
  }

  async upsertSession(session: SessionRecord): Promise<void> {
    this.sessions.set(session.sessionId, structuredClone(session));
  }

  // --- Leads (with isolated `contactValue`) ---

  async getLeadBySessionId(sessionId: string): Promise<LeadRecord | null> {
    const record = this.leadsBySession.get(sessionId);
    return record ? structuredClone(record) : null;
  }

  async upsertLead(lead: LeadRecord): Promise<void> {
    const existing = this.leadsBySession.get(lead.sessionId);
    const next: LeadRecord = {
      ...structuredClone(lead),
      // Preserve existing leadId when updating an existing session's lead
      leadId: existing?.leadId ?? lead.leadId,
    };
    this.leadsBySession.set(lead.sessionId, next);
  }

  async listLeads(filter?: LeadListFilter): Promise<LeadSummary[]> {
    const results: LeadSummary[] = [];
    for (const lead of this.leadsBySession.values()) {
      if (filter?.priority && lead.priority !== filter.priority) {
        continue;
      }
      results.push(toLeadSummary(lead));
    }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  // --- Escalations ---

  async getEscalation(escalationId: string): Promise<EscalationRecord | null> {
    const record = this.escalations.get(escalationId);
    return record ? structuredClone(record) : null;
  }

  async createEscalation(escalation: EscalationRecord): Promise<void> {
    if (this.escalations.has(escalation.escalationId)) {
      throw new Error(`Duplicate escalationId: ${escalation.escalationId}`);
    }
    this.escalations.set(escalation.escalationId, structuredClone(escalation));
  }

  async updateEscalation(
    escalationId: string,
    patch: EscalationPatch,
  ): Promise<EscalationRecord | null> {
    const existing = this.escalations.get(escalationId);
    if (!existing) {
      return null;
    }

    const updated: EscalationRecord = {
      ...structuredClone(existing),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.priorityOverride !== undefined
        ? { priority: patch.priorityOverride }
        : {}),
      ...(patch.assignedTo !== undefined ? { assignedTo: patch.assignedTo } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      updatedAt: patch.updatedAt,
    };

    this.escalations.set(escalationId, updated);

    // Sync lead priority override when operator overrides priority on an escalation
    if (patch.priorityOverride !== undefined) {
      const lead = this.leadsBySession.get(existing.sessionId);
      if (lead) {
        this.leadsBySession.set(existing.sessionId, {
          ...structuredClone(lead),
          priority: patch.priorityOverride,
          ...(patch.assignedTo !== undefined
            ? { priorityOverrideBy: patch.assignedTo }
            : {}),
          updatedAt: patch.updatedAt,
        });
      }
    }

    // Update session status when escalation is resolved
    if (patch.status === "RESOLVED") {
      const session = this.sessions.get(existing.sessionId);
      if (session) {
        this.sessions.set(existing.sessionId, {
          ...structuredClone(session),
          status: "RESOLVED",
          updatedAt: patch.updatedAt,
        });
      }
    }

    return structuredClone(updated);
  }

  async listEscalations(
    filter?: EscalationListFilter,
  ): Promise<EscalationRecord[]> {
    const results: EscalationRecord[] = [];
    for (const record of this.escalations.values()) {
      if (filter?.status && record.status !== filter.status) {
        continue;
      }
      if (filter?.priority && record.priority !== filter.priority) {
        continue;
      }
      results.push(structuredClone(record));
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // --- Event Outbox ---

  async enqueueOutboxEvents(events: OutboxEventRecord[]): Promise<void> {
    for (const event of events) {
      if (this.outboxEvents.has(event.eventId)) {
        throw new Error(`Duplicate outbox eventId: ${event.eventId}`);
      }
    }
    for (const event of events) {
      this.outboxEvents.set(event.eventId, structuredClone(event));
    }
  }

  async getOutboxEvent(eventId: string): Promise<OutboxEventRecord | null> {
    const record = this.outboxEvents.get(eventId);
    return record ? structuredClone(record) : null;
  }

  async updateOutboxEventDelivery(
    eventId: string,
    update: OutboxEventUpdate,
  ): Promise<OutboxEventRecord | null> {
    const existing = this.outboxEvents.get(eventId);
    if (!existing) {
      return null;
    }

    const updated: OutboxEventRecord = {
      ...structuredClone(existing),
      deliveryStatus: update.deliveryStatus,
      attemptCount: update.attemptCount,
      lastErrorCode: update.lastErrorCode,
      nextRetryAt: update.nextRetryAt,
    };
    if (update.lastErrorCode === undefined) {
      delete updated.lastErrorCode;
    }
    if (update.nextRetryAt === undefined) {
      delete updated.nextRetryAt;
    }

    this.outboxEvents.set(eventId, updated);
    return structuredClone(updated);
  }

  async listOutboxEvents(filter?: {
    sessionId?: string;
    deliveryStatus?: EventDeliveryStatus;
  }): Promise<OutboxEventRecord[]> {
    const results: OutboxEventRecord[] = [];
    for (const event of this.outboxEvents.values()) {
      if (filter?.sessionId && event.sessionId !== filter.sessionId) {
        continue;
      }
      if (filter?.deliveryStatus && event.deliveryStatus !== filter.deliveryStatus) {
        continue;
      }
      results.push(structuredClone(event));
    }
    return results;
  }

  // --- Audit Logs ---

  async appendAuditLog(entry: AuditLogRecord): Promise<void> {
    this.auditLogs.push(structuredClone(entry));
  }

  async listAuditLogs(filter?: AuditLogFilter): Promise<AuditLogRecord[]> {
    return this.auditLogs
      .filter((entry) => {
        if (filter?.correlationId && entry.correlationId !== filter.correlationId) {
          return false;
        }
        if (filter?.sessionId && entry.sessionId !== filter.sessionId) {
          return false;
        }
        if (filter?.eventType && entry.eventType !== filter.eventType) {
          return false;
        }
        return true;
      })
      .map((entry) => structuredClone(entry));
  }

  // --- Approved Documents ---

  async upsertApprovedDocument(
    doc: ApprovedSourceDoc,
    updatedAt = new Date().toISOString(),
  ): Promise<void> {
    const parsed = ApprovedSourceDocSchema.parse(doc);
    this.approvedDocuments.set(parsed.sourceId, {
      ...structuredClone(parsed),
      updatedAt,
    });
  }

  async listApprovedDocuments(): Promise<ApprovedDocumentRecord[]> {
    return Array.from(this.approvedDocuments.values()).map((doc) =>
      structuredClone(doc),
    );
  }

  // --- Atomic Turn Transaction ---

  async commitTurnTransaction(tx: TurnTransactionInput): Promise<void> {
    // Pre-validate uniqueness constraints before mutating any in-memory map
    if (tx.escalation && this.escalations.has(tx.escalation.escalationId)) {
      throw new Error(`Duplicate escalationId: ${tx.escalation.escalationId}`);
    }
    const seenEventIds = new Set<string>();
    for (const event of tx.outboxEvents) {
      if (seenEventIds.has(event.eventId) || this.outboxEvents.has(event.eventId)) {
        throw new Error(`Duplicate outbox eventId: ${event.eventId}`);
      }
      seenEventIds.add(event.eventId);
    }

    // Apply all mutations atomically (synchronous in-memory commit)
    await this.upsertSession(tx.session);
    await this.upsertLead(tx.lead);
    if (tx.escalation) {
      this.escalations.set(
        tx.escalation.escalationId,
        structuredClone(tx.escalation),
      );
    }
    for (const event of tx.outboxEvents) {
      this.outboxEvents.set(event.eventId, structuredClone(event));
    }
    for (const audit of tx.auditLogs) {
      this.auditLogs.push(structuredClone(audit));
    }
  }
}
