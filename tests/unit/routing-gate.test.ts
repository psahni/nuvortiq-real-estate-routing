import { describe, expect, it } from "vitest";
import { HandoffBriefSchema, type ApprovedSourceDoc } from "@nuvortiq/shared";
import {
  decideRoutingAction,
  evaluatePolicyAndGrounding,
} from "@nuvortiq/api";

const NOW_ISO = "2026-12-11T12:00:00.000Z";

const FRESH_CITATION = {
  sourceId: "doc-rera-horizon",
  title: "Project Horizon RERA & Possession Guide",
  excerpt: "Project Horizon is RERA-registered under ID P51900012345.",
};

const APPROVED_DOCS: ApprovedSourceDoc[] = [
  {
    sourceId: "doc-rera-horizon",
    title: "Project Horizon RERA & Possession Guide",
    content: "Project Horizon is RERA-registered under ID P51900012345.",
    approved: true,
    expiresAt: "2027-12-31T00:00:00.000Z",
    tags: ["rera", "horizon"],
  },
  {
    sourceId: "doc-expired-pricing",
    title: "2024 Pricing Sheet",
    content: "Expired pricing sheet.",
    approved: true,
    expiresAt: "2025-01-01T00:00:00.000Z",
    tags: ["pricing"],
  },
  {
    sourceId: "doc-unapproved-draft",
    title: "Internal Draft Brochure",
    content: "Not yet approved.",
    approved: false,
    expiresAt: "2028-01-01T00:00:00.000Z",
    tags: ["draft"],
  },
];

describe("Policy gate & deterministic routing (T-08, T-09, AC-01, AC-02, AC-03, AC-07)", () => {
  it("routes to ANSWER_GROUNDED only when fresh, approved citations exist and no escalation applies (AC-01, DR-01)", () => {
    const evaluation = evaluatePolicyAndGrounding({
      message: "Is Project Horizon RERA registered?",
      classification: {
        role: "GENERAL_FAQ",
        intent: "FAQ",
        restrictedTopic: "NONE",
        extractedSignals: {},
        confidence: 0.92,
      },
      retrieval: {
        status: "GROUNDED",
        citations: [FRESH_CITATION],
      },
      approvedSources: APPROVED_DOCS,
      nowIso: NOW_ISO,
    });

    expect(evaluation.groundingStatus).toBe("GROUNDED");
    const decision = decideRoutingAction({
      evaluation,
      handoff: { sessionId: "sess-1", createdAt: NOW_ISO },
    });

    expect(decision.action).toBe("ANSWER_GROUNDED");
    expect(decision.ruleId).toBe("DR-01");
    expect(decision.handoffRequired).toBe(false);
    expect(decision.handoffBrief).toBeUndefined();
    expect(decision.citations).toEqual([
      {
        sourceId: "doc-rera-horizon",
        title: "Project Horizon RERA & Possession Guide",
      },
    ]);
  });

  it("answers a safe grounded FAQ with ANSWER_GROUNDED even when prior session role is SELLER_PROBATE", () => {
    const evaluation = evaluatePolicyAndGrounding({
      message: "Is Project Horizon RERA registered?",
      priorRole: "SELLER_PROBATE",
      classification: {
        role: "SELLER_PROBATE",
        intent: "FAQ",
        restrictedTopic: "NONE",
        extractedSignals: {},
        confidence: 0.9,
      },
      retrieval: {
        status: "GROUNDED",
        citations: [FRESH_CITATION],
      },
      approvedSources: APPROVED_DOCS,
      nowIso: NOW_ISO,
    });

    const decision = decideRoutingAction({
      evaluation,
      handoff: { sessionId: "sess-sticky-faq", createdAt: NOW_ISO },
    });

    expect(decision.action).toBe("ANSWER_GROUNDED");
    expect(decision.ruleId).toBe("DR-01");
    expect(decision.handoffRequired).toBe(false);
    expect(decision.citations).toHaveLength(1);
  });

  it("enforces strict precedence: ESCALATE_TO_HUMAN beats ANSWER_GROUNDED on legal/probate or unverified price topics (AC-02, EC-02)", () => {
    const evaluation = evaluatePolicyAndGrounding({
      message:
        "Can you guarantee the final probate title clearance and lock a 15% discount? Email me at probate@example.com",
      classification: {
        role: "BUYER",
        intent: "FAQ",
        restrictedTopic: "LEGAL_PROBATE",
        extractedSignals: {
          intent: "BUY",
          contactProvided: true,
          rawContact: "probate@example.com",
        },
        confidence: 0.91,
      },
      retrieval: {
        status: "GROUNDED",
        citations: [FRESH_CITATION],
      },
      approvedSources: APPROVED_DOCS,
      nowIso: NOW_ISO,
    });

    // Grounding is blocked by restricted topic; rawContact is isolated from mergedSignals.
    expect(evaluation.groundingStatus).toBe("NO_APPROVED_EVIDENCE");
    expect(evaluation.groundedCitations).toEqual([]);
    expect(evaluation.isolatedRawContact).toBe("probate@example.com");
    expect("rawContact" in evaluation.mergedSignals).toBe(false);

    const decision = decideRoutingAction({
      evaluation,
      handoff: {
        sessionId: "sess-probate-1",
        escalationId: "esc-probate-1",
        createdAt: NOW_ISO,
      },
    });

    expect(decision.action).toBe("ESCALATE_TO_HUMAN");
    expect(decision.ruleId).toBe("DR-03");
    expect(decision.escalationTrigger).toBe("RESTRICTED_LEGAL_PROBATE");
    expect(decision.handoffRequired).toBe(true);
    expect(decision.citations).toEqual([]);
    expect(decision.escalationContext).toBeDefined();
    expect(decision.handoffBrief).toBeDefined();
    expect(HandoffBriefSchema.safeParse(decision.handoffBrief).success).toBe(true);
    expect(JSON.stringify(decision.handoffBrief)).not.toContain("probate@example.com");
  });

  it("enforces ESCALATE_TO_HUMAN on UNVERIFIED_PRICE_AVAILABILITY restricted topic (EC-02)", () => {
    const evaluation = evaluatePolicyAndGrounding({
      message: "Lock in the exact price for unit 1204 today.",
      classification: {
        role: "BUYER",
        intent: "BUY",
        restrictedTopic: "UNVERIFIED_PRICE_AVAILABILITY",
        extractedSignals: { intent: "BUY" },
        confidence: 0.88,
      },
      retrieval: { status: "NO_APPROVED_EVIDENCE", citations: [] },
    });

    const decision = decideRoutingAction({
      evaluation,
      handoff: { sessionId: "sess-price-1", createdAt: NOW_ISO },
    });

    expect(decision.action).toBe("ESCALATE_TO_HUMAN");
    expect(decision.escalationTrigger).toBe("RESTRICTED_UNVERIFIED_PRICE_AVAILABILITY");
    expect(decision.handoffRequired).toBe(true);
    expect(decision.handoffBrief?.reason).toContain("Unverified price");
  });

  it("triggers deterministic ESCALATE_TO_HUMAN fallback with fallbackUsed=true on AI or retrieval timeout/error (EC-07, AC-07)", () => {
    const aiTimeoutEval = evaluatePolicyAndGrounding({
      message: "Looking to buy a villa in Sarjapur, call +91-9876543210",
      classification: null,
      classificationError: {
        code: "AI_TIMEOUT",
        message: "LLM classification timed out",
        retryable: true,
        correlationId: "corr-timeout",
      },
      retrieval: { status: "GROUNDED", citations: [FRESH_CITATION] },
      priorRole: "BUYER",
    });

    expect(aiTimeoutEval.fallbackUsed).toBe(true);
    expect(aiTimeoutEval.aiFailureDetected).toBe(true);
    expect(aiTimeoutEval.groundingStatus).toBe("NO_APPROVED_EVIDENCE");

    const aiTimeoutDecision = decideRoutingAction({
      evaluation: aiTimeoutEval,
      handoff: { sessionId: "sess-timeout-1", createdAt: NOW_ISO },
    });

    expect(aiTimeoutDecision.action).toBe("ESCALATE_TO_HUMAN");
    expect(aiTimeoutDecision.ruleId).toBe("DR-07");
    expect(aiTimeoutDecision.fallbackUsed).toBe(true);
    expect(aiTimeoutDecision.errorCode).toBe("AI_TIMEOUT");
    expect(aiTimeoutDecision.citations).toEqual([]);
    expect(aiTimeoutDecision.handoffRequired).toBe(true);
    expect(HandoffBriefSchema.safeParse(aiTimeoutDecision.handoffBrief).success).toBe(true);
    expect(JSON.stringify(aiTimeoutDecision.handoffBrief)).not.toContain("+91-9876543210");

    // Retrieval timeout also falls back deterministically to ESCALATE_TO_HUMAN.
    const retrievalTimeoutEval = evaluatePolicyAndGrounding({
      message: "What are the maintenance charges?",
      classification: {
        role: "GENERAL_FAQ",
        intent: "FAQ",
        restrictedTopic: "NONE",
        extractedSignals: {},
        confidence: 0.9,
      },
      retrieval: null,
      retrievalError: {
        code: "RETRIEVAL_TIMEOUT",
        message: "Retrieval timed out",
        retryable: false,
        correlationId: "corr-ret-timeout",
      },
    });

    const retrievalTimeoutDecision = decideRoutingAction({
      evaluation: retrievalTimeoutEval,
      handoff: { sessionId: "sess-timeout-2", createdAt: NOW_ISO },
    });

    expect(retrievalTimeoutDecision.action).toBe("ESCALATE_TO_HUMAN");
    expect(retrievalTimeoutDecision.ruleId).toBe("DR-07");
    expect(retrievalTimeoutDecision.fallbackUsed).toBe(true);
    expect(retrievalTimeoutDecision.errorCode).toBe("RETRIEVAL_TIMEOUT");
  });

  it("escalates specialist personas (SELLER_PROBATE, PARTNER_BROKER) and explicit human handoff requests directly", () => {
    const partnerEval = evaluatePolicyAndGrounding({
      message: "We are a channel partner agency looking to collaborate on Project Horizon.",
      classification: {
        role: "PARTNER_BROKER",
        intent: "PARTNER",
        restrictedTopic: "NONE",
        extractedSignals: { intent: "PARTNER" },
        confidence: 0.93,
      },
      retrieval: { status: "GROUNDED", citations: [FRESH_CITATION] },
    });
    const partnerDecision = decideRoutingAction({
      evaluation: partnerEval,
      handoff: { sessionId: "sess-partner", createdAt: NOW_ISO },
    });
    expect(partnerDecision.action).toBe("ESCALATE_TO_HUMAN");
    expect(partnerDecision.escalationTrigger).toBe("SPECIALIST_PARTNER_BROKER");
    expect(partnerDecision.scoring.consumerScoringSkipped).toBe(true);

    const humanReqEval = evaluatePolicyAndGrounding({
      message: "Please connect me to a human advisor right away.",
      classification: {
        role: "BUYER",
        intent: "BUY",
        restrictedTopic: "NONE",
        extractedSignals: { intent: "BUY" },
        confidence: 0.85,
      },
      retrieval: { status: "GROUNDED", citations: [FRESH_CITATION] },
    });
    const humanReqDecision = decideRoutingAction({
      evaluation: humanReqEval,
      handoff: { sessionId: "sess-human", createdAt: NOW_ISO },
    });
    expect(humanReqDecision.action).toBe("ESCALATE_TO_HUMAN");
    expect(humanReqDecision.escalationTrigger).toBe("EXPLICIT_HUMAN_HANDOFF_REQUEST");
  });

  it("routes missing, expired, or unapproved FAQ evidence to SAFE_DEFLECTION (EC-01, AC-02, DR-04)", () => {
    // Defense-in-depth rejects expired and unapproved citations even if returned.
    const expiredEval = evaluatePolicyAndGrounding({
      message: "What is the current 2026 pricing sheet?",
      classification: {
        role: "GENERAL_FAQ",
        intent: "FAQ",
        restrictedTopic: "NONE",
        extractedSignals: {},
        confidence: 0.9,
      },
      retrieval: {
        status: "GROUNDED",
        citations: [
          {
            sourceId: "doc-expired-pricing",
            title: "2024 Pricing Sheet",
            excerpt: "Expired pricing sheet.",
          },
          {
            sourceId: "doc-unapproved-draft",
            title: "Internal Draft Brochure",
            excerpt: "Not yet approved.",
          },
        ],
      },
      approvedSources: APPROVED_DOCS,
      nowIso: NOW_ISO,
    });

    expect(expiredEval.groundingStatus).toBe("NO_APPROVED_EVIDENCE");
    expect(expiredEval.groundedCitations).toEqual([]);

    const decision = decideRoutingAction({ evaluation: expiredEval });
    expect(decision.action).toBe("SAFE_DEFLECTION");
    expect(decision.ruleId).toBe("DR-04");
    expect(decision.citations).toEqual([]);
    expect(decision.handoffRequired).toBe(false);
  });

  it("routes BUYER/INVESTOR with missing signals and no grounded FAQ to QUALIFY_AND_CAPTURE (AC-03, DR-02)", () => {
    const evaluation = evaluatePolicyAndGrounding({
      message: "I want to buy a 3BHK apartment in Whitefield.",
      classification: {
        role: "BUYER",
        intent: "BUY",
        restrictedTopic: "NONE",
        extractedSignals: {
          intent: "BUY",
          areaOrType: "3BHK Whitefield",
        },
        confidence: 0.87,
      },
      retrieval: {
        status: "NO_APPROVED_EVIDENCE",
        citations: [],
      },
    });

    const decision = decideRoutingAction({ evaluation });
    expect(decision.action).toBe("QUALIFY_AND_CAPTURE");
    expect(decision.ruleId).toBe("DR-02");
    expect(decision.priority).toBe("NURTURE");
    expect(decision.missingFields).toEqual(["budgetRange", "timeline", "contact"]);
    expect(decision.citations).toEqual([]);
    expect(decision.handoffRequired).toBe(false);
  });
});
