import { z } from "zod";
import {
  API_ERROR_CODES,
  AUDIT_EVENT_TYPES,
  ESCALATION_STATUSES,
  EVENT_DELIVERY_STATUSES,
  EVENT_NAMES,
  EVENT_SCHEMA_VERSION,
  LEAD_PRIORITIES,
  OPERATOR_ROLES,
  PERSONA_ROLES,
  QUALIFICATION_INTENTS,
  ROUTING_ACTIONS,
  TURN_CHANNELS,
  type ApiErrorResponse,
  type ApprovedSourceDoc,
  type Citation,
  type DomainEvent,
  type EventDeliveryRecord,
  type HandoffBrief,
  type LeadQualifiedEvent,
  type LeadQualifiedPayload,
  type LeadSummary,
  type OperatorEscalationsResponse,
  type OperatorLeadsResponse,
  type OperatorPatchRequest,
  type QualificationSignals,
  type QueryEscalatedEvent,
  type QueryEscalatedPayload,
  type StepTimingsMs,
  type TurnRequest,
  type TurnResponse,
  type VersionedEventEnvelope,
  type ViewingRequestedEvent,
  type ViewingRequestedPayload,
} from "./types.js";

/** Non-empty trimmed string helper. */
const nonEmptyTrimmedString = (maxLength?: number) => {
  const base = z.string().trim().min(1, "Must not be empty");
  return maxLength !== undefined ? base.max(maxLength) : base;
};

/** ISO-8601 UTC timestamp string validator. */
const isoUtcTimestampSchema = z
  .string()
  .datetime({ offset: true, message: "Must be a valid ISO-8601 timestamp" });

/** Non-negative finite duration in milliseconds (`NFR-02`). */
const durationMsSchema = z
  .number()
  .finite("Duration must be a finite number")
  .nonnegative("Duration must be >= 0");

export const PersonaRoleSchema = z.enum(PERSONA_ROLES);
export const RoutingActionSchema = z.enum(ROUTING_ACTIONS);
export const LeadPrioritySchema = z.enum(LEAD_PRIORITIES);
export const EventNameSchema = z.enum(EVENT_NAMES);
export const EventSchemaVersionSchema = z.literal(EVENT_SCHEMA_VERSION);
export const QualificationIntentSchema = z.enum(QUALIFICATION_INTENTS);
export const TurnChannelSchema = z.enum(TURN_CHANNELS);
export const EscalationStatusSchema = z.enum(ESCALATION_STATUSES);
export const OperatorRoleSchema = z.enum(OPERATOR_ROLES);
export const EventDeliveryStatusSchema = z.enum(EVENT_DELIVERY_STATUSES);
export const ApiErrorCodeSchema = z.enum(API_ERROR_CODES);
export const AuditEventTypeSchema = z.enum(AUDIT_EVENT_TYPES);

export const QualificationSignalsSchema: z.ZodType<QualificationSignals> = z
  .object({
    intent: QualificationIntentSchema.optional(),
    budgetRange: nonEmptyTrimmedString(200).optional(),
    areaOrType: nonEmptyTrimmedString(200).optional(),
    timeline: nonEmptyTrimmedString(200).optional(),
    contactProvided: z.boolean().optional(),
  })
  .strict();

export const StepTimingsMsSchema: z.ZodType<StepTimingsMs> = z
  .object({
    validateAndDedupeMs: durationMsSchema,
    classifyMs: durationMsSchema,
    retrieveAndGateMs: durationMsSchema,
    scoreAndRouteMs: durationMsSchema,
    draftMs: durationMsSchema,
    persistAndEmitMs: durationMsSchema,
    totalMs: durationMsSchema,
  })
  .strict();

export const CitationSchema: z.ZodType<Citation> = z
  .object({
    sourceId: nonEmptyTrimmedString(128),
    title: nonEmptyTrimmedString(300),
  })
  .strict();

/**
 * Runtime boundary schema for `POST /api/v1/turns` (`LLD §3.1`, `EC-05`).
 */
export const TurnRequestSchema: z.ZodType<TurnRequest> = z
  .object({
    sessionId: nonEmptyTrimmedString(128),
    idempotencyKey: nonEmptyTrimmedString(128),
    message: nonEmptyTrimmedString(2000),
    channel: TurnChannelSchema,
  })
  .strict();

export const HandoffBriefSchema: z.ZodType<HandoffBrief> = z
  .object({
    escalationId: nonEmptyTrimmedString(128),
    sessionId: nonEmptyTrimmedString(128),
    role: PersonaRoleSchema,
    priority: LeadPrioritySchema,
    reason: nonEmptyTrimmedString(500),
    summary: nonEmptyTrimmedString(2000),
    capturedSignals: QualificationSignalsSchema,
    latestMessageContext: nonEmptyTrimmedString(2000),
    status: EscalationStatusSchema.optional(),
    assignedTo: nonEmptyTrimmedString(128).optional(),
    createdAt: isoUtcTimestampSchema,
  })
  .strict();

/**
 * Runtime schema for `TurnResponse` enforcing core routing invariants:
 * - `ANSWER_GROUNDED` must include at least one citation (`SM-01`, `FR-02`).
 * - `ESCALATE_TO_HUMAN` must set `handoffRequired: true` (`FR-04`).
 */
export const TurnResponseSchema: z.ZodType<TurnResponse> = z
  .object({
    sessionId: nonEmptyTrimmedString(128),
    action: RoutingActionSchema,
    priority: LeadPrioritySchema,
    replyText: nonEmptyTrimmedString(4000),
    citations: z.array(CitationSchema),
    handoffRequired: z.boolean(),
    handoffBrief: HandoffBriefSchema.optional(),
    timingsMs: StepTimingsMsSchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.action === "ANSWER_GROUNDED" && data.citations.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["citations"],
        message: "ANSWER_GROUNDED responses must include at least one approved citation",
      });
    }
    if (data.action === "ESCALATE_TO_HUMAN" && !data.handoffRequired) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["handoffRequired"],
        message: "ESCALATE_TO_HUMAN responses must set handoffRequired to true",
      });
    }
  });

export const ApprovedSourceDocSchema: z.ZodType<ApprovedSourceDoc> = z
  .object({
    sourceId: nonEmptyTrimmedString(128),
    title: nonEmptyTrimmedString(300),
    content: nonEmptyTrimmedString(),
    approved: z.boolean(),
    expiresAt: isoUtcTimestampSchema,
    tags: z.array(nonEmptyTrimmedString(64)),
  })
  .strict();

/**
 * Runtime schema for `PATCH /api/v1/operator/escalations/:escalationId` (`LLD §3.3`).
 */
export const OperatorPatchSchema: z.ZodType<OperatorPatchRequest> = z
  .object({
    status: z.enum(["CLAIMED", "RESOLVED"]).optional(),
    priorityOverride: LeadPrioritySchema.optional(),
    note: nonEmptyTrimmedString(1000).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.status !== undefined ||
      data.priorityOverride !== undefined ||
      data.note !== undefined,
    {
      message: "At least one of status, priorityOverride, or note must be provided",
    },
  );

export const LeadSummarySchema: z.ZodType<LeadSummary> = z
  .object({
    leadId: nonEmptyTrimmedString(128),
    sessionId: nonEmptyTrimmedString(128),
    intent: QualificationIntentSchema.optional(),
    budgetRange: nonEmptyTrimmedString(200).optional(),
    areaOrType: nonEmptyTrimmedString(200).optional(),
    timeline: nonEmptyTrimmedString(200).optional(),
    contactProvided: z.boolean(),
    priority: LeadPrioritySchema,
    priorityOverrideBy: nonEmptyTrimmedString(128).optional(),
    updatedAt: isoUtcTimestampSchema,
  })
  .strict();

export const OperatorEscalationsResponseSchema: z.ZodType<OperatorEscalationsResponse> = z
  .object({
    items: z.array(HandoffBriefSchema),
    correlationId: nonEmptyTrimmedString(128),
  })
  .strict();

export const OperatorLeadsResponseSchema: z.ZodType<OperatorLeadsResponse> = z
  .object({
    items: z.array(LeadSummarySchema),
    correlationId: nonEmptyTrimmedString(128),
  })
  .strict();

export const EventDeliveryRecordSchema: z.ZodType<EventDeliveryRecord> = z
  .object({
    eventId: z.string().uuid("eventId must be a valid UUID"),
    eventName: EventNameSchema,
    deliveryStatus: EventDeliveryStatusSchema,
    attemptCount: z.number().int().nonnegative(),
    lastErrorCode: nonEmptyTrimmedString(128).optional(),
    nextRetryAt: isoUtcTimestampSchema.optional(),
  })
  .strict();

/** Base envelope fields shared by all versioned domain events (`FR-05`). */
const baseEventEnvelopeFields = {
  eventId: z.string().uuid("eventId must be a valid UUIDv4"),
  schemaVersion: EventSchemaVersionSchema,
  correlationId: nonEmptyTrimmedString(128),
  occurredAt: isoUtcTimestampSchema,
  sessionId: nonEmptyTrimmedString(128),
};

/**
 * Generic versioned event envelope schema when payload shape is validated separately.
 */
export const VersionedEventEnvelopeSchema: z.ZodType<VersionedEventEnvelope> = z
  .object({
    ...baseEventEnvelopeFields,
    eventName: EventNameSchema,
    payload: z.record(z.unknown()),
  })
  .strict();

export const LeadQualifiedPayloadSchema: z.ZodType<LeadQualifiedPayload> = z
  .object({
    leadId: nonEmptyTrimmedString(128),
    role: PersonaRoleSchema,
    priority: LeadPrioritySchema,
    previousPriority: LeadPrioritySchema.optional(),
    capturedSignals: QualificationSignalsSchema,
  })
  .strict();

export const QueryEscalatedPayloadSchema: z.ZodType<QueryEscalatedPayload> = z
  .object({
    escalationId: nonEmptyTrimmedString(128),
    role: PersonaRoleSchema,
    priority: LeadPrioritySchema,
    reason: nonEmptyTrimmedString(500),
    handoffBrief: HandoffBriefSchema,
    fallbackUsed: z.boolean().optional(),
  })
  .strict();

export const ViewingRequestedPayloadSchema: z.ZodType<ViewingRequestedPayload> = z
  .object({
    escalationId: nonEmptyTrimmedString(128),
    role: PersonaRoleSchema,
    priority: LeadPrioritySchema,
    propertyReference: nonEmptyTrimmedString(200).optional(),
    preferredWindow: nonEmptyTrimmedString(200).optional(),
    capturedSignals: QualificationSignalsSchema,
    handoffBrief: HandoffBriefSchema,
  })
  .strict();

export const LeadQualifiedEventSchema: z.ZodType<LeadQualifiedEvent> = z
  .object({
    ...baseEventEnvelopeFields,
    eventName: z.literal("lead.qualified"),
    payload: LeadQualifiedPayloadSchema,
  })
  .strict();

export const QueryEscalatedEventSchema: z.ZodType<QueryEscalatedEvent> = z
  .object({
    ...baseEventEnvelopeFields,
    eventName: z.literal("query.escalated"),
    payload: QueryEscalatedPayloadSchema,
  })
  .strict();

export const ViewingRequestedEventSchema: z.ZodType<ViewingRequestedEvent> = z
  .object({
    ...baseEventEnvelopeFields,
    eventName: z.literal("viewing.requested"),
    payload: ViewingRequestedPayloadSchema,
  })
  .strict();

/**
 * Discriminated union schema validating any concrete versioned domain event.
 */
export const DomainEventSchema: z.ZodType<DomainEvent> = z.discriminatedUnion(
  "eventName",
  [
    z
      .object({
        ...baseEventEnvelopeFields,
        eventName: z.literal("lead.qualified"),
        payload: LeadQualifiedPayloadSchema,
      })
      .strict(),
    z
      .object({
        ...baseEventEnvelopeFields,
        eventName: z.literal("query.escalated"),
        payload: QueryEscalatedPayloadSchema,
      })
      .strict(),
    z
      .object({
        ...baseEventEnvelopeFields,
        eventName: z.literal("viewing.requested"),
        payload: ViewingRequestedPayloadSchema,
      })
      .strict(),
  ],
);

export const ApiErrorDetailSchema = z
  .object({
    field: nonEmptyTrimmedString(200),
    issue: nonEmptyTrimmedString(500),
  })
  .strict();

export const ApiErrorResponseSchema: z.ZodType<ApiErrorResponse> = z
  .object({
    error: z
      .object({
        code: ApiErrorCodeSchema,
        message: nonEmptyTrimmedString(1000),
        correlationId: nonEmptyTrimmedString(128),
        details: z.array(ApiErrorDetailSchema).optional(),
      })
      .strict(),
  })
  .strict();
