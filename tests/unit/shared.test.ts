import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ApiErrorResponseSchema,
  ApprovedSourceDocSchema,
  DomainEventSchema,
  EVENT_NAMES,
  EVENT_SCHEMA_VERSION,
  EventDeliveryRecordSchema,
  HandoffBriefSchema,
  LEAD_PRIORITIES,
  LeadPrioritySchema,
  OperatorPatchSchema,
  PERSONA_ROLES,
  PersonaRoleSchema,
  QualificationSignalsSchema,
  ROUTING_ACTIONS,
  RoutingActionSchema,
  StepTimingsMsSchema,
  TurnRequestSchema,
  TurnResponseSchema,
  VersionedEventEnvelopeSchema,
  redactPii,
  redactPiiDeep,
  type DomainEvent,
  type HandoffBrief,
  type StepTimingsMs,
  type TurnResponse,
} from "@nuvortiq/shared";

const SAMPLE_TIMINGS: StepTimingsMs = {
  validateAndDedupeMs: 1.2,
  classifyMs: 42.5,
  retrieveAndGateMs: 12.8,
  scoreAndRouteMs: 0.9,
  draftMs: 65.1,
  persistAndEmitMs: 8.4,
  totalMs: 130.9,
};

const SAMPLE_HANDOFF_BRIEF: HandoffBrief = {
  escalationId: "esc-001",
  sessionId: "sess-001",
  role: "SELLER_PROBATE",
  priority: "WARM",
  reason: "RESTRICTED_LEGAL_PROBATE",
  summary: "Visitor asked about probate sale transfer timeline.",
  capturedSignals: {
    intent: "SELL_PROBATE",
    areaOrType: "3BR Condo, Bandra",
    contactProvided: true,
  },
  latestMessageContext: "Please reach me at [REDACTED_EMAIL] regarding probate.",
  status: "OPEN",
  createdAt: "2026-12-11T12:00:00.000Z",
};

describe("@nuvortiq/shared domain enums and primitives", () => {
  it("exports exact PersonaRole, RoutingAction, LeadPriority, and EventName sets", () => {
    expect(PERSONA_ROLES).toEqual([
      "BUYER",
      "INVESTOR",
      "SELLER_PROBATE",
      "PARTNER_BROKER",
      "GENERAL_FAQ",
    ]);
    expect(ROUTING_ACTIONS).toEqual([
      "ESCALATE_TO_HUMAN",
      "SAFE_DEFLECTION",
      "ANSWER_GROUNDED",
      "QUALIFY_AND_CAPTURE",
    ]);
    expect(LEAD_PRIORITIES).toEqual(["HOT", "WARM", "NURTURE"]);
    expect(EVENT_NAMES).toEqual([
      "lead.qualified",
      "query.escalated",
      "viewing.requested",
    ]);
    expect(EVENT_SCHEMA_VERSION).toBe("1.0");

    for (const role of PERSONA_ROLES) {
      expect(PersonaRoleSchema.safeParse(role).success).toBe(true);
    }
    for (const action of ROUTING_ACTIONS) {
      expect(RoutingActionSchema.safeParse(action).success).toBe(true);
    }
    for (const priority of LEAD_PRIORITIES) {
      expect(LeadPrioritySchema.safeParse(priority).success).toBe(true);
    }
  });

  it("validates StepTimingsMs and rejects negative or non-finite durations", () => {
    expect(StepTimingsMsSchema.safeParse(SAMPLE_TIMINGS).success).toBe(true);

    expect(
      StepTimingsMsSchema.safeParse({
        ...SAMPLE_TIMINGS,
        classifyMs: -1,
      }).success,
    ).toBe(false);

    expect(
      StepTimingsMsSchema.safeParse({
        ...SAMPLE_TIMINGS,
        totalMs: Number.NaN,
      }).success,
    ).toBe(false);
  });

  it("validates QualificationSignals and rejects unknown PII fields", () => {
    const valid = QualificationSignalsSchema.safeParse({
      intent: "BUY",
      budgetRange: "$500k - $700k",
      areaOrType: "2BR Downtown",
      timeline: "1-3 months",
      contactProvided: true,
    });
    expect(valid.success).toBe(true);

    // Raw contact must never be accepted inside QualificationSignals
    const withRawContact = QualificationSignalsSchema.safeParse({
      intent: "BUY",
      rawContact: "buyer@example.com",
    });
    expect(withRawContact.success).toBe(false);
  });
});

describe("TurnRequestSchema & TurnResponseSchema validation", () => {
  it("accepts and trims valid TurnRequest payloads", () => {
    const parsed = TurnRequestSchema.parse({
      sessionId: "  sess-123  ",
      idempotencyKey: "  idem-456  ",
      message: "  What is the RERA registration number for Project Horizon?  ",
      channel: "WEB_CHAT",
    });

    expect(parsed).toEqual({
      sessionId: "sess-123",
      idempotencyKey: "idem-456",
      message: "What is the RERA registration number for Project Horizon?",
      channel: "WEB_CHAT",
    });
  });

  it("rejects empty, oversized, malformed, or extra-field TurnRequest payloads (EC-05)", () => {
    expect(
      TurnRequestSchema.safeParse({
        sessionId: "sess-1",
        idempotencyKey: "idem-1",
        message: "   ",
        channel: "WEB_CHAT",
      }).success,
    ).toBe(false);

    expect(
      TurnRequestSchema.safeParse({
        sessionId: "sess-1",
        idempotencyKey: "idem-1",
        message: "a".repeat(2001),
        channel: "WEB_CHAT",
      }).success,
    ).toBe(false);

    expect(
      TurnRequestSchema.safeParse({
        sessionId: "",
        idempotencyKey: "idem-1",
        message: "Hello",
        channel: "WHATSAPP",
      }).success,
    ).toBe(false);

    expect(
      TurnRequestSchema.safeParse({
        sessionId: "sess-1",
        idempotencyKey: "idem-1",
        message: "Hello",
        channel: "SMS",
      }).success,
    ).toBe(false);

    expect(
      TurnRequestSchema.safeParse({
        sessionId: "sess-1",
        idempotencyKey: "idem-1",
        message: "Hello",
        channel: "WEB_CHAT",
        unexpectedField: true,
      }).success,
    ).toBe(false);
  });

  it("validates ANSWER_GROUNDED TurnResponse and enforces citation invariant (SM-01)", () => {
    const grounded: TurnResponse = {
      sessionId: "sess-001",
      action: "ANSWER_GROUNDED",
      priority: "NURTURE",
      replyText: "Project Horizon is RERA-registered under ID P51900012345.",
      citations: [{ sourceId: "doc-rera-01", title: "Project Horizon Fact Sheet" }],
      handoffRequired: false,
      timingsMs: SAMPLE_TIMINGS,
    };
    expect(TurnResponseSchema.safeParse(grounded).success).toBe(true);

    const groundedWithoutCitations = TurnResponseSchema.safeParse({
      ...grounded,
      citations: [],
    });
    expect(groundedWithoutCitations.success).toBe(false);
  });

  it("validates ESCALATE_TO_HUMAN TurnResponse with HandoffBrief and enforces handoffRequired", () => {
    const escalated: TurnResponse = {
      sessionId: "sess-001",
      action: "ESCALATE_TO_HUMAN",
      priority: "WARM",
      replyText:
        "A specialist will review your probate enquiry directly so you receive accurate guidance.",
      citations: [],
      handoffRequired: true,
      handoffBrief: SAMPLE_HANDOFF_BRIEF,
      timingsMs: SAMPLE_TIMINGS,
    };
    expect(TurnResponseSchema.safeParse(escalated).success).toBe(true);

    const invalidEscalation = TurnResponseSchema.safeParse({
      ...escalated,
      handoffRequired: false,
    });
    expect(invalidEscalation.success).toBe(false);
  });
});

describe("Versioned domain event contracts", () => {
  const baseEnvelope = {
    eventId: "550e8400-e29b-41d4-a716-446655440000",
    schemaVersion: "1.0" as const,
    correlationId: "corr-001",
    occurredAt: "2026-12-11T12:00:00.000Z",
    sessionId: "sess-001",
  };

  it("validates lead.qualified, query.escalated, and viewing.requested events", () => {
    const leadQualified: DomainEvent = {
      ...baseEnvelope,
      eventName: "lead.qualified",
      payload: {
        leadId: "lead-001",
        role: "BUYER",
        priority: "HOT",
        previousPriority: "WARM",
        capturedSignals: {
          intent: "BUY",
          budgetRange: "$600k",
          areaOrType: "3BR Villa",
          timeline: "within 2 months",
          contactProvided: true,
        },
      },
    };

    const queryEscalated: DomainEvent = {
      ...baseEnvelope,
      eventId: "660e8400-e29b-41d4-a716-446655440001",
      eventName: "query.escalated",
      payload: {
        escalationId: "esc-001",
        role: "SELLER_PROBATE",
        priority: "WARM",
        reason: "RESTRICTED_LEGAL_PROBATE",
        handoffBrief: SAMPLE_HANDOFF_BRIEF,
        fallbackUsed: false,
      },
    };

    const viewingRequested: DomainEvent = {
      ...baseEnvelope,
      eventId: "770e8400-e29b-41d4-a716-446655440002",
      eventName: "viewing.requested",
      payload: {
        escalationId: "esc-002",
        role: "INVESTOR",
        priority: "HOT",
        propertyReference: "Project Horizon Tower B",
        preferredWindow: "Saturday 11:00 AM",
        capturedSignals: {
          intent: "INVEST",
          budgetRange: "$1M+",
          timeline: "immediate",
          contactProvided: true,
        },
        handoffBrief: {
          ...SAMPLE_HANDOFF_BRIEF,
          escalationId: "esc-002",
          role: "INVESTOR",
          priority: "HOT",
          reason: "VIEWING_REQUESTED",
        },
      },
    };

    expect(DomainEventSchema.safeParse(leadQualified).success).toBe(true);
    expect(DomainEventSchema.safeParse(queryEscalated).success).toBe(true);
    expect(DomainEventSchema.safeParse(viewingRequested).success).toBe(true);

    // Also conforms to generic VersionedEventEnvelopeSchema
    expect(VersionedEventEnvelopeSchema.safeParse(leadQualified).success).toBe(true);
  });

  it("rejects mismatched eventName/payload, non-UUID eventId, and unsupported schemaVersion", () => {
    // Non-UUID eventId
    expect(
      DomainEventSchema.safeParse({
        ...baseEnvelope,
        eventId: "not-a-uuid",
        eventName: "lead.qualified",
        payload: {
          leadId: "lead-001",
          role: "BUYER",
          priority: "WARM",
          capturedSignals: {},
        },
      }).success,
    ).toBe(false);

    // Unsupported schemaVersion
    expect(
      DomainEventSchema.safeParse({
        ...baseEnvelope,
        schemaVersion: "2.0",
        eventName: "lead.qualified",
        payload: {
          leadId: "lead-001",
          role: "BUYER",
          priority: "WARM",
          capturedSignals: {},
        },
      }).success,
    ).toBe(false);

    // Mismatched payload for query.escalated (missing handoffBrief)
    expect(
      DomainEventSchema.safeParse({
        ...baseEnvelope,
        eventName: "query.escalated",
        payload: {
          leadId: "lead-001",
          role: "BUYER",
          priority: "HOT",
          capturedSignals: {},
        },
      }).success,
    ).toBe(false);
  });

  it("validates HandoffBrief, ApprovedSourceDoc, OperatorPatch, EventDeliveryRecord, and ApiErrorResponse", () => {
    expect(HandoffBriefSchema.safeParse(SAMPLE_HANDOFF_BRIEF).success).toBe(true);

    expect(
      ApprovedSourceDocSchema.safeParse({
        sourceId: "doc-001",
        title: "Pricing & Payment Schedule",
        content: "Standard payment schedule is 20/80.",
        approved: true,
        expiresAt: "2027-01-01T00:00:00.000Z",
        tags: ["pricing", "buyer"],
      }).success,
    ).toBe(true);

    expect(OperatorPatchSchema.safeParse({ status: "CLAIMED" }).success).toBe(true);
    expect(OperatorPatchSchema.safeParse({}).success).toBe(false);

    expect(
      EventDeliveryRecordSchema.safeParse({
        eventId: "550e8400-e29b-41d4-a716-446655440000",
        eventName: "lead.qualified",
        deliveryStatus: "FAILED_RETRYABLE",
        attemptCount: 1,
        lastErrorCode: "WEBHOOK_TIMEOUT",
        nextRetryAt: "2026-12-11T12:00:10.000Z",
      }).success,
    ).toBe(true);

    expect(
      ApiErrorResponseSchema.safeParse({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid turn request payload",
          correlationId: "corr-001",
          details: [{ field: "message", issue: "Must not be empty" }],
        },
      }).success,
    ).toBe(true);
  });
});

describe("redactPii & redactPiiDeep (NFR-03)", () => {
  it("masks emails, international/local phone numbers, bearer tokens, and secret keys", () => {
    const raw =
      "Contact buyer@example.com or +91-9876543210 / (415) 555-0199 with Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig and sk-live_1234567890abcdef";
    const redacted = redactPii(raw);

    expect(redacted).not.toContain("buyer@example.com");
    expect(redacted).not.toContain("9876543210");
    expect(redacted).not.toContain("555-0199");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("sk-live_1234567890abcdef");
    expect(redacted).toContain("[REDACTED_EMAIL]");
    expect(redacted).toContain("[REDACTED_PHONE]");
    expect(redacted).toContain("[REDACTED_SECRET]");
  });

  it("preserves non-PII domain strings like budgets, ISO timestamps, and UUIDs", () => {
    const safe =
      "Session 550e8400-e29b-41d4-a716-446655440000 at 2026-12-11T12:00:00.000Z budget $650,000 for 3BR";
    expect(redactPii(safe)).toBe(safe);
  });

  it("deeply redacts nested objects and arrays without mutating the input", () => {
    const input = {
      message: "Email me at lead@nuvortiq.io",
      nested: [{ note: "Call +1 415 555 0144" }],
      count: 2,
    };
    const result = redactPiiDeep(input);

    expect(result.message).toBe("Email me at [REDACTED_EMAIL]");
    expect(result.nested[0]?.note).toBe("Call [REDACTED_PHONE]");
    expect(result.count).toBe(2);
    // Input remains unmutated
    expect(input.message).toContain("lead@nuvortiq.io");
  });
});

describe("packages/shared layer boundary (AGENTS.md §2)", () => {
  it("contains zero imports from apps/api, apps/ai, or apps/web", () => {
    const sharedSrcDir = path.resolve(__dirname, "../../packages/shared/src");
    const files = fs
      .readdirSync(sharedSrcDir)
      .filter((file) => file.endsWith(".ts"));

    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(path.join(sharedSrcDir, file), "utf8");
      expect(content).not.toMatch(/from\s+["'].*apps\/(api|ai|web)/);
      expect(content).not.toMatch(/from\s+["']@nuvortiq\/(api|ai|web)/);
    }
  });
});
