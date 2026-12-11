/**
 * Monotonic per-step timing (`StepTimingsMs`) and strictly PII-redacted
 * structured audit logging (`T-12`, `NFR-02`, `NFR-03`, `LLD §7.1`, `§7.2`).
 */

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  StepTimingsMsSchema,
  redactPii,
  redactPiiDeep,
  type EventDeliveryStatus,
  type EventName,
  type EventSchemaVersion,
  type LeadPriority,
  type PersonaRole,
  type RoutingAction,
  type StepTimingsMs,
} from "@nuvortiq/shared";
import type { AuthDeniedAuditEntry } from "../middleware/operatorAuth.js";
import type {
  AuditLogRecord,
  AuditedEmittedEvent,
} from "../store/types.js";

export type StepTimingKey = Exclude<keyof StepTimingsMs, "totalMs">;

export type StructuredAuditSink = (record: AuditLogRecord) => void;

/** Rounds a non-negative duration in milliseconds to 3 decimal places. */
export function roundDurationMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) {
    return 0;
  }
  return Number(ms.toFixed(3));
}

export interface TurnStepTimer {
  setStep(step: StepTimingKey, durationMs: number): void;
  addStep(step: StepTimingKey, durationMs: number): void;
  measureSync<T>(step: StepTimingKey, fn: () => T): T;
  measureAsync<T>(step: StepTimingKey, fn: () => Promise<T>): Promise<T>;
  snapshot(): StepTimingsMs;
}

/**
 * Creates a monotonic high-resolution timer tracking all 7 `StepTimingsMs`
 * fields (`LLD §7.1`).
 */
export function createTurnStepTimer(
  nowMs: () => number = () => performance.now(),
): TurnStepTimer {
  const startedAt = nowMs();
  const steps: Record<StepTimingKey, number> = {
    validateAndDedupeMs: 0,
    classifyMs: 0,
    retrieveAndGateMs: 0,
    scoreAndRouteMs: 0,
    draftMs: 0,
    persistAndEmitMs: 0,
  };

  return {
    setStep(step, durationMs) {
      steps[step] = roundDurationMs(durationMs);
    },
    addStep(step, durationMs) {
      steps[step] = roundDurationMs(steps[step] + Math.max(0, durationMs));
    },
    measureSync(step, fn) {
      const t0 = nowMs();
      try {
        return fn();
      } finally {
        steps[step] = roundDurationMs(steps[step] + (nowMs() - t0));
      }
    },
    async measureAsync(step, fn) {
      const t0 = nowMs();
      try {
        return await fn();
      } finally {
        steps[step] = roundDurationMs(steps[step] + (nowMs() - t0));
      }
    },
    snapshot() {
      const totalMs = roundDurationMs(nowMs() - startedAt);
      return StepTimingsMsSchema.parse({
        ...steps,
        totalMs,
      });
    },
  };
}

/**
 * Ensures an `AuditLogRecord` is deeply PII-redacted before persistence or
 * structured log emission (`NFR-03`).
 */
export function sanitizeAuditLogRecord(record: AuditLogRecord): AuditLogRecord {
  return redactPiiDeep(record);
}

/**
 * Builds a PII-redacted `decision.routed` audit record (`LLD §7.2`).
 */
export function buildDecisionRoutedAudit(input: {
  correlationId: string;
  sessionId: string;
  role: PersonaRole;
  action: RoutingAction;
  priority: LeadPriority;
  ruleId: string;
  citedSourceIds: string[];
  emittedEvents: AuditedEmittedEvent[];
  fallbackUsed: boolean;
  errorCode?: string;
  timingsMs: StepTimingsMs;
  createdAt?: string;
}): AuditLogRecord {
  const record: AuditLogRecord = {
    auditId: randomUUID(),
    correlationId: redactPii(input.correlationId),
    sessionId: redactPii(input.sessionId),
    eventType: "decision.routed",
    actor: "system",
    role: input.role,
    action: input.action,
    priority: input.priority,
    ruleId: input.ruleId,
    citedSourceIds: [...input.citedSourceIds],
    emittedEvents: input.emittedEvents.map((e) => ({ ...e })),
    fallbackUsed: input.fallbackUsed,
    ...(input.errorCode !== undefined
      ? { errorCode: redactPii(input.errorCode) }
      : {}),
    timingsMs: StepTimingsMsSchema.parse(input.timingsMs),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };

  return sanitizeAuditLogRecord(record);
}

/**
 * Builds a PII-redacted `event.enqueued` audit record (`LLD §7.2`).
 */
export function buildEventEnqueuedAudit(input: {
  correlationId: string;
  sessionId: string;
  eventId: string;
  eventName: EventName;
  schemaVersion: EventSchemaVersion;
  deliveryStatus: EventDeliveryStatus;
  attemptCount: number;
  createdAt?: string;
}): AuditLogRecord {
  return sanitizeAuditLogRecord({
    auditId: randomUUID(),
    correlationId: input.correlationId,
    sessionId: input.sessionId,
    eventType: "event.enqueued",
    actor: "system",
    metadata: {
      eventId: input.eventId,
      eventName: input.eventName,
      schemaVersion: input.schemaVersion,
      deliveryStatus: input.deliveryStatus,
      attemptCount: input.attemptCount,
    },
    createdAt: input.createdAt ?? new Date().toISOString(),
  });
}

/**
 * Builds a PII-redacted `webhook.delivery_failed` audit record (`LLD §7.2`, `EC-04`).
 */
export function buildWebhookDeliveryFailedAudit(input: {
  correlationId: string;
  sessionId?: string;
  eventId: string;
  deliveryStatus: EventDeliveryStatus;
  attemptCount: number;
  httpStatusOrErrorCode: string;
  nextRetryAt?: string;
  durationMs: number;
  createdAt?: string;
}): AuditLogRecord {
  return sanitizeAuditLogRecord({
    auditId: randomUUID(),
    correlationId: input.correlationId,
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    eventType: "webhook.delivery_failed",
    actor: "outbox-dispatcher",
    errorCode: input.httpStatusOrErrorCode,
    metadata: {
      eventId: input.eventId,
      deliveryStatus: input.deliveryStatus,
      attemptCount: input.attemptCount,
      httpStatusOrErrorCode: input.httpStatusOrErrorCode,
      ...(input.nextRetryAt !== undefined ? { nextRetryAt: input.nextRetryAt } : {}),
      durationMs: roundDurationMs(input.durationMs),
    },
    createdAt: input.createdAt ?? new Date().toISOString(),
  });
}

/**
 * Builds a PII-redacted `operator.override_recorded` audit record (`LLD §7.2`, `EC-08`).
 */
export function buildOperatorOverrideAudit(input: {
  correlationId: string;
  sessionId: string;
  actorId: string;
  escalationId: string;
  previousState: Record<string, unknown>;
  nextState: Record<string, unknown>;
  note?: string;
  createdAt?: string;
}): AuditLogRecord {
  return sanitizeAuditLogRecord({
    auditId: randomUUID(),
    correlationId: input.correlationId,
    sessionId: input.sessionId,
    eventType: "operator.override_recorded",
    actor: input.actorId,
    metadata: {
      actorId: input.actorId,
      escalationId: input.escalationId,
      previousState: input.previousState,
      nextState: input.nextState,
      ...(input.note !== undefined ? { note: input.note } : {}),
    },
    createdAt: input.createdAt ?? new Date().toISOString(),
  });
}

/**
 * Converts a middleware `AuthDeniedAuditEntry` into a persisted `AuditLogRecord`.
 */
export function buildAuthDeniedAuditRecord(
  entry: AuthDeniedAuditEntry,
): AuditLogRecord {
  return sanitizeAuditLogRecord({
    auditId: entry.auditId,
    correlationId: entry.correlationId,
    eventType: "auth.denied",
    actor: "anonymous",
    metadata: {
      path: entry.path,
      reason: entry.reason,
      statusCode: entry.statusCode,
      durationMs: roundDurationMs(entry.durationMs),
    },
    createdAt: entry.timestamp,
  });
}

/**
 * Emits a sanitized audit record to an optional structured log sink.
 */
export function emitStructuredAudit(
  record: AuditLogRecord,
  onLog?: StructuredAuditSink,
): AuditLogRecord {
  const sanitized = sanitizeAuditLogRecord(record);
  onLog?.(sanitized);
  return sanitized;
}
