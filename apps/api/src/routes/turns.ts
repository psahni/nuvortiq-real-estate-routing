/**
 * `POST /api/v1/turns` orchestrator (`T-12`, `FR-01`–`FR-05`, `NFR-02`, `NFR-03`,
 * `EC-01`–`EC-07`, `AC-01`–`AC-07`, `LLD §3.1`, `§5.3`, `§6`, `§7`).
 *
 * Strictly backend-authoritative pipeline:
 *   1. `validateTurnRequest` (`EC-05`) + `acquireIdempotencyLock` (`EC-06`)
 *   2. `ai.classifyTurn` (`classifyMs`)
 *   3. `ai.retrieveApprovedSources` + `evaluatePolicyAndGrounding` (`retrieveAndGateMs`)
 *   4. `scoreLeadPriority` + `decideRoutingAction` (`scoreAndRouteMs`)
 *   5. `ai.draftResponse` with deterministic safe fallback on `EC-07` (`draftMs`)
 *   6. Atomic persistence (`sessions`, `leads`, `escalations`, `event_outbox`,
 *      PII-redacted `audit_logs`) + idempotency completion + non-blocking webhook
 *      dispatch (`persistAndEmitMs` + `totalMs`).
 */

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type {
  AiErrorCode,
  AiService,
  ClassifyTurnResponse,
  DraftReplyResponse,
  RetrieveApprovedSourcesResponse,
} from "@nuvortiq/ai";
import {
  HandoffBriefSchema,
  TurnResponseSchema,
  redactPii,
  type ApiErrorResponse,
  type Citation,
  type DomainEvent,
  type HandoffBrief,
  type LeadPriority,
  type RoutingAction,
  type TurnResponse,
} from "@nuvortiq/shared";
import {
  decideRoutingAction,
  evaluatePolicyAndGrounding,
  type RoutingRuleId,
} from "../domain/policyAndRouting.js";
import { scoreLeadPriority } from "../domain/scoring.js";
import {
  buildLeadQualifiedEvent,
  buildQueryEscalatedEvent,
  buildViewingRequestedEvent,
  domainEventToOutboxRecord,
  type OutboxDispatcher,
} from "../events/outboxDispatcher.js";
import {
  acquireIdempotencyLock,
  type AcquireIdempotencyLockOptions,
} from "../middleware/idempotency.js";
import {
  validateTurnRequest,
  type HeaderMap,
  type ValidationLogSink,
} from "../middleware/validateTurnRequest.js";
import {
  buildDecisionRoutedAudit,
  buildEventEnqueuedAudit,
  createTurnStepTimer,
  emitStructuredAudit,
  type StructuredAuditSink,
} from "../observability/auditLogger.js";
import {
  leadRecordToSignals,
  type AuditLogRecord,
  type AuditedEmittedEvent,
  type EscalationRecord,
  type LeadRecord,
  type OutboxEventRecord,
  type SessionRecord,
  type SessionStatus,
  type Store,
} from "../store/types.js";

/** User-safe fallback message when AI/LLM fails or times out (`LLD §6`, `EC-07`). */
export const AI_FALLBACK_REPLY_TEXT =
  "Our assistant is taking longer than expected. I've passed your enquiry to our team so a specialist can help you directly.";

const PRIORITY_RANK: Record<LeadPriority, number> = {
  NURTURE: 0,
  WARM: 1,
  HOT: 2,
};

export interface TurnHandlerDependencies {
  store: Store;
  ai: AiService;
  outboxDispatcher?: OutboxDispatcher;
  /** Feature kill switch (`05-implementation-plan.md §5`). Defaults to `process.env.ENABLE_LLM_ADVISORY !== "false"`. */
  enableLlmAdvisory?: boolean;
  idempotencyOptions?: AcquireIdempotencyLockOptions;
  onValidationLog?: ValidationLogSink;
  onAuditLog?: StructuredAuditSink;
  nowMs?: () => number;
  nowDate?: () => Date;
}

export type TurnHandlerResult =
  | {
      statusCode: 200;
      headers: Record<string, string>;
      body: TurnResponse;
      replayed: boolean;
    }
  | {
      statusCode: 400 | 500;
      headers: Record<string, string>;
      body: ApiErrorResponse;
      replayed: false;
    };

function resolveNextSessionStatus(
  previousStatus: SessionStatus | undefined,
  action: RoutingAction,
  priority: LeadPriority,
): SessionStatus {
  if (action === "ESCALATE_TO_HUMAN") {
    return "ESCALATED";
  }
  if (priority === "WARM" || priority === "HOT") {
    return "QUALIFIED";
  }
  return previousStatus ?? "ACTIVE";
}

function shouldEmitLeadQualified(input: {
  consumerScoringSkipped: boolean;
  nextPriority: LeadPriority;
  previousPriority?: LeadPriority;
}): boolean {
  if (input.consumerScoringSkipped) {
    return false;
  }
  if (input.nextPriority !== "WARM" && input.nextPriority !== "HOT") {
    return false;
  }
  if (!input.previousPriority) {
    return true;
  }
  return PRIORITY_RANK[input.nextPriority] > PRIORITY_RANK[input.previousPriority];
}

/**
 * Processes a single `POST /api/v1/turns` request through all 6 timed steps.
 */
export async function handleTurnRequest(
  rawBody: unknown,
  headers: HeaderMap | undefined,
  deps: TurnHandlerDependencies,
): Promise<TurnHandlerResult> {
  const nowMs = deps.nowMs ?? (() => performance.now());
  const nowDate = deps.nowDate ?? (() => new Date());
  const timer = createTurnStepTimer(nowMs);

  // Step 1a: Boundary Zod validation (`EC-05`)
  const validation = validateTurnRequest(rawBody, {
    headers,
    onLog: deps.onValidationLog,
  });

  if (!validation.ok) {
    return {
      statusCode: 400,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": validation.correlationId,
      },
      body: validation.errorResponse,
      replayed: false,
    };
  }

  const turnReq = validation.data;
  const { correlationId } = validation;

  // Step 1b: Atomic idempotency lock / replay (`EC-06`)
  let lock: Awaited<ReturnType<typeof acquireIdempotencyLock>>;
  try {
    lock = await acquireIdempotencyLock(
      turnReq,
      deps.store,
      deps.idempotencyOptions,
    );
  } catch {
    return {
      statusCode: 500,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": correlationId,
      },
      body: {
        error: {
          code: "INTERNAL_ERROR",
          message: "Unable to process your request right now. Please try again.",
          correlationId,
        },
      },
      replayed: false,
    };
  }

  timer.setStep("validateAndDedupeMs", validation.durationMs + lock.durationMs);

  if (lock.status === "REPLAY") {
    return {
      statusCode: 200,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": correlationId,
        "x-idempotent-replay": lock.headers["x-idempotent-replay"],
      },
      body: lock.response,
      replayed: true,
    };
  }

  let transactionCommitted = false;
  try {
    const nowIso = nowDate().toISOString();

    // Load existing session & lead state cleanly
    const [existingSession, existingLead] = await Promise.all([
      deps.store.getSession(turnReq.sessionId),
      deps.store.getLeadBySessionId(turnReq.sessionId),
    ]);
    const existingSignals = leadRecordToSignals(existingLead);

    const llmAdvisoryEnabled =
      deps.enableLlmAdvisory !== undefined
        ? deps.enableLlmAdvisory
        : process.env.ENABLE_LLM_ADVISORY !== "false";

    // Step 2: Advisory classification (`classifyMs`)
    const classificationResponse: ClassifyTurnResponse = await timer.measureAsync(
      "classifyMs",
      async () => {
        if (!llmAdvisoryEnabled) {
          return {
            ok: false,
            error: {
              code: "AI_UPSTREAM_ERROR",
              message: "LLM advisory layer disabled by kill switch",
              retryable: false,
              correlationId,
            },
            classifyMs: 0,
            durationMs: 0,
            attempts: 0,
            correlationId,
          };
        }

        try {
          return await deps.ai.classifyTurn({
            message: turnReq.message,
            priorRole: existingSession?.role,
            priorSignals: existingSignals,
            correlationId,
          });
        } catch {
          return {
            ok: false,
            error: {
              code: "AI_UPSTREAM_ERROR",
              message: "Classification step failed unexpectedly",
              retryable: false,
              correlationId,
            },
            classifyMs: 0,
            durationMs: 0,
            attempts: 1,
            correlationId,
          };
        }
      },
    );

    // Step 3: Approved source retrieval + deterministic policy/grounding gate (`retrieveAndGateMs`)
    const evaluation = await timer.measureAsync("retrieveAndGateMs", async () => {
      let retrievalResponse: RetrieveApprovedSourcesResponse | undefined;
      if (classificationResponse.ok) {
        try {
          retrievalResponse = await deps.ai.retrieveApprovedSources({
            query: turnReq.message,
            nowIso,
            correlationId,
          });
        } catch {
          retrievalResponse = {
            ok: false,
            error: {
              code: "RETRIEVAL_ERROR",
              message: "Approved source retrieval failed unexpectedly",
              retryable: false,
              correlationId,
            },
            retrieveMs: 0,
            durationMs: 0,
            attempts: 1,
            correlationId,
          };
        }
      }

      return evaluatePolicyAndGrounding({
        message: turnReq.message,
        classificationResponse,
        retrievalResponse,
        existingSignals,
        priorRole: existingSession?.role,
        nowIso,
      });
    });

    // Step 4: Deterministic lead scoring & routing decision (`scoreAndRouteMs`)
    const decision = timer.measureSync("scoreAndRouteMs", () => {
      const scoring = scoreLeadPriority({
        role: evaluation.effectiveRole,
        signals: evaluation.mergedSignals,
        intent: evaluation.effectiveIntent,
        isViewingRequest: evaluation.isViewingRequest,
      });

      return decideRoutingAction({
        evaluation,
        scoring,
        handoff: {
          sessionId: turnReq.sessionId,
          createdAt: nowIso,
        },
      });
    });

    // Step 5: Constrained response drafting with deterministic safe fallback (`draftMs`, `EC-07`)
    let finalAction: RoutingAction = decision.action;
    let finalRuleId: RoutingRuleId = decision.ruleId;
    let finalPriority: LeadPriority = decision.priority;
    let finalCitations: Citation[] = decision.citations;
    let finalHandoffRequired = decision.handoffRequired;
    let finalHandoffBrief: HandoffBrief | undefined = decision.handoffBrief;
    let finalFallbackUsed = decision.fallbackUsed;
    let finalErrorCode: AiErrorCode | undefined = decision.errorCode;
    let replyText = AI_FALLBACK_REPLY_TEXT;

    await timer.measureAsync("draftMs", async () => {
      if (decision.fallbackUsed) {
        replyText = AI_FALLBACK_REPLY_TEXT;
        return;
      }

      let draftRes: DraftReplyResponse;
      try {
        draftRes = await deps.ai.draftResponse({
          action: decision.action,
          role: evaluation.effectiveRole,
          message: turnReq.message,
          citations: decision.retrievedCitations,
          missingFields: decision.missingFields,
          correlationId,
          escalationContext: decision.escalationContext,
        });
      } catch {
        draftRes = {
          ok: false,
          error: {
            code: "AI_UPSTREAM_ERROR",
            message: "Drafting step failed unexpectedly",
            retryable: false,
            correlationId,
          },
          draftMs: 0,
          durationMs: 0,
          attempts: 1,
          correlationId,
        };
      }

      if (draftRes.ok) {
        replyText = draftRes.data.replyText;
        if (
          finalAction === "ESCALATE_TO_HUMAN" &&
          finalHandoffBrief &&
          draftRes.data.handoffSummary
        ) {
          finalHandoffBrief = HandoffBriefSchema.parse({
            ...finalHandoffBrief,
            summary: redactPii(draftRes.data.handoffSummary),
          });
        }
        return;
      }

      // EC-07 deterministic safe fallback on draft failure: never fabricate grounded facts
      finalFallbackUsed = true;
      finalErrorCode = draftRes.error.code;
      finalAction = "ESCALATE_TO_HUMAN";
      finalRuleId = "DR-07";
      finalCitations = [];
      finalHandoffRequired = true;
      replyText = AI_FALLBACK_REPLY_TEXT;

      if (!finalHandoffBrief) {
        const fallbackReason = `Deterministic human fallback triggered due to draft failure (${draftRes.error.code})`;
        finalHandoffBrief = HandoffBriefSchema.parse({
          escalationId: `esc-${randomUUID()}`,
          sessionId: turnReq.sessionId,
          role: evaluation.effectiveRole,
          priority: finalPriority,
          reason: fallbackReason,
          summary: redactPii(
            `[${evaluation.effectiveRole} | ${finalPriority}] ${fallbackReason}.`,
          ),
          capturedSignals: evaluation.mergedSignals,
          latestMessageContext:
            evaluation.redactedMessageContext.length > 0
              ? evaluation.redactedMessageContext
              : "[empty message]",
          status: "OPEN",
          createdAt: nowIso,
        });
      }
    });

    // Step 6: Persist state, audit logs, and versioned domain events (`persistAndEmitMs` + `totalMs`)
    const persistStartedAt = nowMs();

    const nextSession: SessionRecord = {
      sessionId: turnReq.sessionId,
      channel: turnReq.channel,
      role: evaluation.effectiveRole,
      turnCount: (existingSession?.turnCount ?? 0) + 1,
      status: resolveNextSessionStatus(
        existingSession?.status,
        finalAction,
        finalPriority,
      ),
      createdAt: existingSession?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    const isolatedContact =
      evaluation.isolatedRawContact ?? existingLead?.contactValue;

    const nextLead: LeadRecord = {
      leadId: existingLead?.leadId ?? `lead-${randomUUID()}`,
      sessionId: turnReq.sessionId,
      ...(evaluation.mergedSignals.intent !== undefined
        ? { intent: evaluation.mergedSignals.intent }
        : {}),
      ...(evaluation.mergedSignals.budgetRange !== undefined
        ? { budgetRange: evaluation.mergedSignals.budgetRange }
        : {}),
      ...(evaluation.mergedSignals.areaOrType !== undefined
        ? { areaOrType: evaluation.mergedSignals.areaOrType }
        : {}),
      ...(evaluation.mergedSignals.timeline !== undefined
        ? { timeline: evaluation.mergedSignals.timeline }
        : {}),
      ...(isolatedContact !== undefined ? { contactValue: isolatedContact } : {}),
      contactProvided: Boolean(
        evaluation.mergedSignals.contactProvided || isolatedContact,
      ),
      priority: finalPriority,
      ...(existingLead?.priorityOverrideBy !== undefined
        ? { priorityOverrideBy: existingLead.priorityOverrideBy }
        : {}),
      updatedAt: nowIso,
    };

    let escalationRecord: EscalationRecord | undefined;
    if (finalAction === "ESCALATE_TO_HUMAN" && finalHandoffBrief) {
      escalationRecord = {
        escalationId: finalHandoffBrief.escalationId,
        sessionId: turnReq.sessionId,
        role: finalHandoffBrief.role,
        priority: finalHandoffBrief.priority,
        reason: finalHandoffBrief.reason,
        summary: finalHandoffBrief.summary,
        capturedSignals: finalHandoffBrief.capturedSignals,
        latestMessageContext: finalHandoffBrief.latestMessageContext,
        status: finalHandoffBrief.status ?? "OPEN",
        ...(finalHandoffBrief.assignedTo !== undefined
          ? { assignedTo: finalHandoffBrief.assignedTo }
          : {}),
        createdAt: finalHandoffBrief.createdAt,
        updatedAt: nowIso,
      };
    }

    // Build versioned domain events (`FR-05`)
    const domainEvents: DomainEvent[] = [];

    if (
      shouldEmitLeadQualified({
        consumerScoringSkipped: decision.scoring.consumerScoringSkipped,
        nextPriority: finalPriority,
        previousPriority: existingLead?.priority,
      })
    ) {
      domainEvents.push(
        buildLeadQualifiedEvent({
          correlationId,
          sessionId: turnReq.sessionId,
          leadId: nextLead.leadId,
          role: evaluation.effectiveRole,
          priority: finalPriority,
          previousPriority: existingLead?.priority,
          capturedSignals: evaluation.mergedSignals,
          occurredAt: nowIso,
        }),
      );
    }

    if (finalAction === "ESCALATE_TO_HUMAN" && finalHandoffBrief) {
      if (
        evaluation.isViewingRequest ||
        decision.escalationTrigger === "VIEWING_REQUEST"
      ) {
        domainEvents.push(
          buildViewingRequestedEvent({
            correlationId,
            sessionId: turnReq.sessionId,
            escalationId: finalHandoffBrief.escalationId,
            role: evaluation.effectiveRole,
            priority: finalPriority,
            ...(evaluation.mergedSignals.areaOrType !== undefined
              ? { propertyReference: evaluation.mergedSignals.areaOrType }
              : {}),
            ...(evaluation.mergedSignals.timeline !== undefined
              ? { preferredWindow: evaluation.mergedSignals.timeline }
              : {}),
            capturedSignals: evaluation.mergedSignals,
            handoffBrief: finalHandoffBrief,
            occurredAt: nowIso,
          }),
        );
      } else {
        domainEvents.push(
          buildQueryEscalatedEvent({
            correlationId,
            sessionId: turnReq.sessionId,
            escalationId: finalHandoffBrief.escalationId,
            role: evaluation.effectiveRole,
            priority: finalPriority,
            reason: finalHandoffBrief.reason,
            handoffBrief: finalHandoffBrief,
            fallbackUsed: finalFallbackUsed,
            occurredAt: nowIso,
          }),
        );
      }
    }

    const outboxRecords: OutboxEventRecord[] = domainEvents.map(
      domainEventToOutboxRecord,
    );

    const emittedEventsSummary: AuditedEmittedEvent[] = outboxRecords.map((e) => ({
      eventId: e.eventId,
      eventName: e.eventName,
      deliveryStatus: e.deliveryStatus,
    }));

    // Capture Step 6 elapsed duration and total monotonic latency
    timer.setStep("persistAndEmitMs", nowMs() - persistStartedAt);
    const timingsMs = timer.snapshot();

    const auditLogs: AuditLogRecord[] = [
      buildDecisionRoutedAudit({
        correlationId,
        sessionId: turnReq.sessionId,
        role: evaluation.effectiveRole,
        action: finalAction,
        priority: finalPriority,
        ruleId: finalRuleId,
        citedSourceIds: finalCitations.map((c) => c.sourceId),
        emittedEvents: emittedEventsSummary,
        fallbackUsed: finalFallbackUsed,
        ...(finalErrorCode !== undefined ? { errorCode: finalErrorCode } : {}),
        timingsMs,
        createdAt: nowIso,
      }),
      ...outboxRecords.map((evt) =>
        buildEventEnqueuedAudit({
          correlationId,
          sessionId: turnReq.sessionId,
          eventId: evt.eventId,
          eventName: evt.eventName,
          schemaVersion: evt.schemaVersion,
          deliveryStatus: evt.deliveryStatus,
          attemptCount: evt.attemptCount,
          createdAt: nowIso,
        }),
      ),
    ];

    const turnResponse: TurnResponse = TurnResponseSchema.parse({
      sessionId: turnReq.sessionId,
      action: finalAction,
      priority: finalPriority,
      replyText,
      citations: finalCitations,
      handoffRequired: finalHandoffRequired,
      ...(finalHandoffBrief !== undefined
        ? { handoffBrief: finalHandoffBrief }
        : {}),
      timingsMs,
    });

    // Atomic store commit (`sessions`, `leads`, `escalations`, `event_outbox`, `audit_logs`)
    await deps.store.commitTurnTransaction({
      session: nextSession,
      lead: nextLead,
      ...(escalationRecord !== undefined ? { escalation: escalationRecord } : {}),
      outboxEvents: outboxRecords,
      auditLogs,
    });
    transactionCommitted = true;

    // Emit structured PII-redacted audit logs to optional log sink
    for (const logEntry of auditLogs) {
      emitStructuredAudit(logEntry, deps.onAuditLog);
    }

    // Complete idempotency lock with cached `TurnResponse` (`EC-06`).
    // If completion fails after DB commit, keep the lock unreleased so replays cannot duplicate side effects.
    try {
      await lock.complete(turnResponse);
    } catch {
      // Transaction is already committed; do not release lock or fail the visitor turn.
    }

    // Trigger non-blocking webhook dispatch (`EC-04`)
    deps.outboxDispatcher?.dispatchEventsNonBlocking(outboxRecords);

    return {
      statusCode: 200,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": correlationId,
      },
      body: turnResponse,
      replayed: false,
    };
  } catch {
    if (!transactionCommitted) {
      await lock.release();
    }
    return {
      statusCode: 500,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": correlationId,
      },
      body: {
        error: {
          code: "INTERNAL_ERROR",
          message: "Unable to process your request right now. Please try again.",
          correlationId,
        },
      },
      replayed: false,
    };
  }
}
