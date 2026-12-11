/**
 * Versioned domain event builders and non-blocking outbox webhook dispatcher
 * (`T-11`, `FR-05`, `NFR-03`, `EC-04`, `EC-06`, `LLD §6`, `§7.2`).
 *
 * - Builds strictly PII-safe `VersionedEventEnvelope` (`schemaVersion: "1.0"`,
 *   unique UUIDv4 `eventId`) for `lead.qualified`, `query.escalated`, and
 *   `viewing.requested`.
 * - Persists events in `event_outbox` before non-blocking webhook dispatch.
 * - Enforces `3000ms` per-attempt webhook timeout and exponential retry backoff
 *   (`10s`, `60s`, `300s`) transitioning to `FAILED_RETRYABLE` and `DEAD_LETTER`.
 * - Respects `ENABLE_WEBHOOK_DISPATCH=false` kill switch (`05-implementation-plan.md §5`).
 */

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  DomainEventSchema,
  EVENT_SCHEMA_VERSION,
  redactPiiDeep,
  type DomainEvent,
  type EventDeliveryRecord,
  type HandoffBrief,
  type LeadPriority,
  type LeadQualifiedEvent,
  type PersonaRole,
  type QualificationSignals,
  type QueryEscalatedEvent,
  type VersionedEventEnvelope,
  type ViewingRequestedEvent,
} from "@nuvortiq/shared";
import {
  buildWebhookDeliveryFailedAudit,
  emitStructuredAudit,
  roundDurationMs,
  type StructuredAuditSink,
} from "../observability/auditLogger.js";
import {
  toEventDeliveryRecord,
  type OutboxEventRecord,
  type Store,
} from "../store/types.js";

/** Hard timeout per outbound webhook delivery attempt (`LLD §6`). */
export const WEBHOOK_TIMEOUT_MS = 3000;

/** Exponential retry backoff schedule in seconds (`LLD §6`: 10s, 60s, 300s). */
export const WEBHOOK_RETRY_DELAYS_SECONDS = [10, 60, 300] as const;

/** Maximum number of retries before moving an outbox event to `DEAD_LETTER`. */
export const WEBHOOK_MAX_RETRIES = WEBHOOK_RETRY_DELAYS_SECONDS.length;

export interface WebhookTransportResult {
  ok: boolean;
  httpStatus?: number;
  errorCode?: string;
}

export type WebhookTransport = (
  event: VersionedEventEnvelope,
  options: { url: string; signal: AbortSignal },
) => Promise<WebhookTransportResult>;

export interface OutboxDispatcherOptions {
  store: Store;
  webhookUrl?: string;
  transport?: WebhookTransport;
  /** Defaults to `process.env.ENABLE_WEBHOOK_DISPATCH !== "false"`. */
  enableWebhookDispatch?: boolean;
  /** Capped at `WEBHOOK_TIMEOUT_MS` (3000ms). */
  timeoutMs?: number;
  onAuditLog?: StructuredAuditSink;
  nowMs?: () => number;
  nowDate?: () => Date;
}

export interface OutboxDispatcher {
  isDispatchEnabled(): boolean;
  dispatchEvent(eventId: string): Promise<EventDeliveryRecord | null>;
  dispatchEventsNonBlocking(events: OutboxEventRecord[]): void;
  /** Awaits all currently scheduled non-blocking webhook dispatches (for clean shutdown / tests). */
  flushPendingDispatches(): Promise<void>;
}

/**
 * Builds a validated, PII-safe `lead.qualified` event envelope (`FR-05`).
 */
export function buildLeadQualifiedEvent(input: {
  correlationId: string;
  sessionId: string;
  leadId: string;
  role: PersonaRole;
  priority: LeadPriority;
  previousPriority?: LeadPriority;
  capturedSignals: QualificationSignals;
  occurredAt?: string;
}): LeadQualifiedEvent {
  const raw: LeadQualifiedEvent = {
    eventId: randomUUID(),
    eventName: "lead.qualified",
    schemaVersion: EVENT_SCHEMA_VERSION,
    correlationId: input.correlationId,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    sessionId: input.sessionId,
    payload: {
      leadId: input.leadId,
      role: input.role,
      priority: input.priority,
      ...(input.previousPriority !== undefined
        ? { previousPriority: input.previousPriority }
        : {}),
      capturedSignals: input.capturedSignals,
    },
  };

  return DomainEventSchema.parse(redactPiiDeep(raw)) as LeadQualifiedEvent;
}

/**
 * Builds a validated, PII-safe `query.escalated` event envelope (`FR-05`).
 */
export function buildQueryEscalatedEvent(input: {
  correlationId: string;
  sessionId: string;
  escalationId: string;
  role: PersonaRole;
  priority: LeadPriority;
  reason: string;
  handoffBrief: HandoffBrief;
  fallbackUsed?: boolean;
  occurredAt?: string;
}): QueryEscalatedEvent {
  const raw: QueryEscalatedEvent = {
    eventId: randomUUID(),
    eventName: "query.escalated",
    schemaVersion: EVENT_SCHEMA_VERSION,
    correlationId: input.correlationId,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    sessionId: input.sessionId,
    payload: {
      escalationId: input.escalationId,
      role: input.role,
      priority: input.priority,
      reason: input.reason,
      handoffBrief: input.handoffBrief,
      ...(input.fallbackUsed !== undefined
        ? { fallbackUsed: input.fallbackUsed }
        : {}),
    },
  };

  return DomainEventSchema.parse(redactPiiDeep(raw)) as QueryEscalatedEvent;
}

/**
 * Builds a validated, PII-safe `viewing.requested` event envelope (`FR-05`).
 */
export function buildViewingRequestedEvent(input: {
  correlationId: string;
  sessionId: string;
  escalationId: string;
  role: PersonaRole;
  priority: LeadPriority;
  propertyReference?: string;
  preferredWindow?: string;
  capturedSignals: QualificationSignals;
  handoffBrief: HandoffBrief;
  occurredAt?: string;
}): ViewingRequestedEvent {
  const raw: ViewingRequestedEvent = {
    eventId: randomUUID(),
    eventName: "viewing.requested",
    schemaVersion: EVENT_SCHEMA_VERSION,
    correlationId: input.correlationId,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    sessionId: input.sessionId,
    payload: {
      escalationId: input.escalationId,
      role: input.role,
      priority: input.priority,
      ...(input.propertyReference !== undefined
        ? { propertyReference: input.propertyReference }
        : {}),
      ...(input.preferredWindow !== undefined
        ? { preferredWindow: input.preferredWindow }
        : {}),
      capturedSignals: input.capturedSignals,
      handoffBrief: input.handoffBrief,
    },
  };

  return DomainEventSchema.parse(redactPiiDeep(raw)) as ViewingRequestedEvent;
}

/**
 * Converts a strongly-typed `DomainEvent` into an initial `PENDING` `OutboxEventRecord`.
 */
export function domainEventToOutboxRecord(event: DomainEvent): OutboxEventRecord {
  const sanitized = DomainEventSchema.parse(redactPiiDeep(event));
  return {
    eventId: sanitized.eventId,
    eventName: sanitized.eventName,
    schemaVersion: sanitized.schemaVersion,
    correlationId: sanitized.correlationId,
    sessionId: sanitized.sessionId,
    payload: sanitized.payload as unknown as Record<string, unknown>,
    deliveryStatus: "PENDING",
    attemptCount: 0,
    createdAt: sanitized.occurredAt,
  };
}

/**
 * Computes the next retry status and ISO timestamp for a failed webhook attempt.
 * Attempts 1..3 schedule exponential backoff (`10s`, `60s`, `300s`); attempt 4+
 * transitions cleanly to `DEAD_LETTER`.
 */
export function computeRetryTransition(
  attemptCount: number,
  nowDate: Date = new Date(),
): {
  deliveryStatus: "FAILED_RETRYABLE" | "DEAD_LETTER";
  nextRetryAt?: string;
} {
  const retryDelaySeconds = WEBHOOK_RETRY_DELAYS_SECONDS[attemptCount - 1];
  if (retryDelaySeconds === undefined) {
    return { deliveryStatus: "DEAD_LETTER" };
  }
  const nextRetryDate = new Date(nowDate.getTime() + retryDelaySeconds * 1000);
  return {
    deliveryStatus: "FAILED_RETRYABLE",
    nextRetryAt: nextRetryDate.toISOString(),
  };
}

/** Default HTTP `fetch` transport for outbound webhook delivery. */
export const defaultWebhookTransport: WebhookTransport = async (
  event,
  { url, signal },
) => {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-correlation-id": event.correlationId,
      "x-event-id": event.eventId,
      "x-event-name": event.eventName,
      "x-schema-version": event.schemaVersion,
    },
    body: JSON.stringify(event),
    signal,
  });

  if (response.ok) {
    return { ok: true, httpStatus: response.status };
  }

  return {
    ok: false,
    httpStatus: response.status,
    errorCode: `HTTP_${response.status}`,
  };
};

function mapTransportExceptionToCode(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "AbortError" || err.name === "TimeoutError") {
      return "WEBHOOK_TIMEOUT";
    }
    if (err.message.toLowerCase().includes("timeout")) {
      return "WEBHOOK_TIMEOUT";
    }
  }
  return "WEBHOOK_NETWORK_ERROR";
}

/**
 * Creates a non-blocking outbox webhook dispatcher (`T-11`, `EC-04`).
 */
export function createOutboxDispatcher(
  options: OutboxDispatcherOptions,
): OutboxDispatcher {
  const { store } = options;
  const transport = options.transport ?? defaultWebhookTransport;
  const timeoutMs = Math.min(
    Math.max(1, options.timeoutMs ?? WEBHOOK_TIMEOUT_MS),
    WEBHOOK_TIMEOUT_MS,
  );
  const nowMs = options.nowMs ?? (() => performance.now());
  const nowDate = options.nowDate ?? (() => new Date());
  const inFlight = new Set<Promise<void>>();

  const isDispatchEnabled = (): boolean => {
    if (options.enableWebhookDispatch !== undefined) {
      return options.enableWebhookDispatch;
    }
    return process.env.ENABLE_WEBHOOK_DISPATCH !== "false";
  };

  const dispatchEvent = async (
    eventId: string,
  ): Promise<EventDeliveryRecord | null> => {
    const record = await store.getOutboxEvent(eventId);
    if (!record) {
      return null;
    }
    if (record.deliveryStatus === "DELIVERED" || record.deliveryStatus === "DEAD_LETTER") {
      return toEventDeliveryRecord(record);
    }

    const webhookUrl = options.webhookUrl ?? process.env.N8N_WEBHOOK_URL;
    if (!isDispatchEnabled() || !webhookUrl) {
      return toEventDeliveryRecord(record);
    }

    const envelope: VersionedEventEnvelope = {
      eventId: record.eventId,
      eventName: record.eventName,
      schemaVersion: record.schemaVersion,
      correlationId: record.correlationId,
      occurredAt: record.createdAt,
      sessionId: record.sessionId,
      payload: record.payload,
    };

    const nextAttempt = record.attemptCount + 1;
    const startedAt = nowMs();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let result: WebhookTransportResult;
    try {
      result = await transport(envelope, {
        url: webhookUrl,
        signal: controller.signal,
      });
    } catch (err) {
      result = {
        ok: false,
        errorCode: controller.signal.aborted
          ? "WEBHOOK_TIMEOUT"
          : mapTransportExceptionToCode(err),
      };
    } finally {
      clearTimeout(timer);
    }

    const durationMs = roundDurationMs(nowMs() - startedAt);

    if (result.ok) {
      const updated = await store.updateOutboxEventDelivery(eventId, {
        deliveryStatus: "DELIVERED",
        attemptCount: nextAttempt,
      });
      return updated ? toEventDeliveryRecord(updated) : null;
    }

    const errorCode =
      result.errorCode ??
      (result.httpStatus !== undefined
        ? `HTTP_${result.httpStatus}`
        : "WEBHOOK_DELIVERY_ERROR");

    const transition = computeRetryTransition(nextAttempt, nowDate());
    const updated = await store.updateOutboxEventDelivery(eventId, {
      deliveryStatus: transition.deliveryStatus,
      attemptCount: nextAttempt,
      lastErrorCode: errorCode,
      ...(transition.nextRetryAt !== undefined
        ? { nextRetryAt: transition.nextRetryAt }
        : {}),
    });

    const failureAudit = buildWebhookDeliveryFailedAudit({
      correlationId: record.correlationId,
      sessionId: record.sessionId,
      eventId: record.eventId,
      deliveryStatus: transition.deliveryStatus,
      attemptCount: nextAttempt,
      httpStatusOrErrorCode: errorCode,
      ...(transition.nextRetryAt !== undefined
        ? { nextRetryAt: transition.nextRetryAt }
        : {}),
      durationMs,
      createdAt: nowDate().toISOString(),
    });
    await store.appendAuditLog(failureAudit);
    emitStructuredAudit(failureAudit, options.onAuditLog);

    return updated ? toEventDeliveryRecord(updated) : null;
  };

  const dispatchEventsNonBlocking = (events: OutboxEventRecord[]): void => {
    if (events.length === 0) {
      return;
    }
    const webhookUrl = options.webhookUrl ?? process.env.N8N_WEBHOOK_URL;
    if (!isDispatchEnabled() || !webhookUrl) {
      return;
    }

    for (const event of events) {
      const task = Promise.resolve()
        .then(() => dispatchEvent(event.eventId))
        .then(() => undefined)
        .catch(() => undefined);

      inFlight.add(task);
      void task.finally(() => {
        inFlight.delete(task);
      });
    }
  };

  const flushPendingDispatches = async (): Promise<void> => {
    if (inFlight.size === 0) {
      return;
    }
    await Promise.allSettled(Array.from(inFlight));
  };

  return {
    isDispatchEnabled,
    dispatchEvent,
    dispatchEventsNonBlocking,
    flushPendingDispatches,
  };
}
