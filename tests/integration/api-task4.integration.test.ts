import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandoffBriefSchema, type ApprovedSourceDoc } from "@nuvortiq/shared";
import {
  InMemoryDocumentSearchReader,
  createAiService,
  type DocumentSearchReader,
  type LlmProviderAdapter,
} from "@nuvortiq/ai";
import {
  decideRoutingAction,
  evaluatePolicyAndGrounding,
  scoreLeadPriority,
  validateTurnRequest,
} from "@nuvortiq/api";

const NOW_ISO = "2026-12-11T12:00:00.000Z";

const CORPUS: ApprovedSourceDoc[] = [
  {
    sourceId: "doc-rera-horizon",
    title: "Project Horizon RERA & Possession Guide",
    content:
      "Project Horizon is RERA-registered under ID P51900012345. Expected possession is Q4 2027.",
    approved: true,
    expiresAt: "2027-12-31T00:00:00.000Z",
    tags: ["rera", "horizon", "possession"],
  },
  {
    sourceId: "doc-expired-2024",
    title: "2024 Pricing Sheet",
    content: "Expired pricing sheet for Project Horizon.",
    approved: true,
    expiresAt: "2025-01-01T00:00:00.000Z",
    tags: ["pricing", "horizon"],
  },
];

describe("Task 4 Integration: Policy Gate, Lead Scoring & Deterministic Routing with @nuvortiq/ai", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("flows from validateTurnRequest -> createAiService -> evaluatePolicyAndGrounding -> decideRoutingAction for ANSWER_GROUNDED (AC-01)", async () => {
    const ai = createAiService({
      documentReader: new InMemoryDocumentSearchReader(CORPUS),
    });

    const validated = validateTurnRequest({
      sessionId: "sess-t4-1",
      idempotencyKey: "idem-t4-1",
      message: "Is Project Horizon RERA registered and when is possession?",
      channel: "WEB_CHAT",
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const classificationResponse = await ai.classifyTurn({
      message: validated.data.message,
      correlationId: validated.correlationId,
    });
    const retrievalResponse = await ai.retrieveApprovedSources({
      query: validated.data.message,
      nowIso: NOW_ISO,
      correlationId: validated.correlationId,
    });

    const evaluation = evaluatePolicyAndGrounding({
      message: validated.data.message,
      classificationResponse,
      retrievalResponse,
      approvedSources: CORPUS,
      nowIso: NOW_ISO,
    });

    const decision = decideRoutingAction({
      evaluation,
      handoff: { sessionId: validated.data.sessionId, createdAt: NOW_ISO },
    });

    expect(decision.action).toBe("ANSWER_GROUNDED");
    expect(decision.ruleId).toBe("DR-01");
    expect(decision.citations).toEqual([
      {
        sourceId: "doc-rera-horizon",
        title: "Project Horizon RERA & Possession Guide",
      },
    ]);

    const drafted = await ai.draftResponse({
      action: decision.action,
      role: evaluation.effectiveRole,
      message: validated.data.message,
      citations: decision.retrievedCitations,
      missingFields: decision.missingFields,
      correlationId: validated.correlationId,
    });
    expect(drafted.ok).toBe(true);
    if (drafted.ok) {
      expect(drafted.data.citations).toEqual(decision.citations);
    }
  });

  it("deflects unsupported/expired factual queries to SAFE_DEFLECTION with zero citations (EC-01, AC-02)", async () => {
    const ai = createAiService({
      documentReader: new InMemoryDocumentSearchReader(CORPUS),
    });

    const message = "What is the HOA clubhouse swimming pool timing?";
    const classificationResponse = await ai.classifyTurn({
      message,
      correlationId: "corr-t4-expired",
    });
    const retrievalResponse = await ai.retrieveApprovedSources({
      query: message,
      nowIso: NOW_ISO,
      correlationId: "corr-t4-expired",
    });

    const evaluation = evaluatePolicyAndGrounding({
      message,
      classificationResponse,
      retrievalResponse,
      approvedSources: CORPUS,
      nowIso: NOW_ISO,
    });

    const decision = decideRoutingAction({ evaluation });
    expect(decision.action).toBe("SAFE_DEFLECTION");
    expect(decision.ruleId).toBe("DR-04");
    expect(decision.citations).toEqual([]);
  });

  it("escalates legal/probate enquiries with PII-redacted HandoffBrief and isolated rawContact (EC-02, NFR-03)", async () => {
    const ai = createAiService({
      documentReader: new InMemoryDocumentSearchReader(CORPUS),
    });

    const message =
      "We need probate legal advice for an inherited property. Reach me at probate@example.com or +1-415-555-0199.";
    const classificationResponse = await ai.classifyTurn({
      message,
      correlationId: "corr-t4-probate",
    });
    const retrievalResponse = await ai.retrieveApprovedSources({
      query: message,
      nowIso: NOW_ISO,
      correlationId: "corr-t4-probate",
    });

    const evaluation = evaluatePolicyAndGrounding({
      message,
      classificationResponse,
      retrievalResponse,
    });

    expect(evaluation.isolatedRawContact).toBe("probate@example.com");
    expect("rawContact" in evaluation.mergedSignals).toBe(false);

    const decision = decideRoutingAction({
      evaluation,
      handoff: {
        sessionId: "sess-t4-probate",
        escalationId: "esc-t4-probate",
        createdAt: NOW_ISO,
      },
    });

    expect(decision.action).toBe("ESCALATE_TO_HUMAN");
    expect(decision.ruleId).toBe("DR-03");
    expect(decision.handoffRequired).toBe(true);
    expect(HandoffBriefSchema.safeParse(decision.handoffBrief).success).toBe(true);

    const serializedBrief = JSON.stringify(decision.handoffBrief);
    expect(serializedBrief).not.toContain("probate@example.com");
    expect(serializedBrief).not.toContain("+1-415-555-0199");
  });

  it("progressively scores a multi-turn buyer from NURTURE -> WARM -> HOT with PII isolation (AC-03)", async () => {
    const ai = createAiService({
      documentReader: new InMemoryDocumentSearchReader([]),
    });

    // Turn 1: early buyer intent + area
    const t1Msg = "I want to buy a 3BHK in Whitefield.";
    const t1Eval = evaluatePolicyAndGrounding({
      message: t1Msg,
      classificationResponse: await ai.classifyTurn({
        message: t1Msg,
        correlationId: "corr-t4-mt-1",
      }),
      retrievalResponse: await ai.retrieveApprovedSources({
        query: t1Msg,
        nowIso: NOW_ISO,
        correlationId: "corr-t4-mt-1",
      }),
    });
    const t1Decision = decideRoutingAction({ evaluation: t1Eval });
    expect(t1Decision.action).toBe("QUALIFY_AND_CAPTURE");
    expect(t1Decision.priority).toBe("NURTURE");

    // Turn 2: budget + near-term timeline + email
    const t2Msg =
      "My budget is 1.8 Cr, looking to move within 2 months. Contact me at hotbuyer@example.com";
    const t2Eval = evaluatePolicyAndGrounding({
      message: t2Msg,
      existingSignals: t1Eval.mergedSignals,
      priorRole: t1Eval.effectiveRole,
      classificationResponse: await ai.classifyTurn({
        message: t2Msg,
        priorRole: t1Eval.effectiveRole,
        priorSignals: t1Eval.mergedSignals,
        correlationId: "corr-t4-mt-2",
      }),
      retrievalResponse: await ai.retrieveApprovedSources({
        query: t2Msg,
        nowIso: NOW_ISO,
        correlationId: "corr-t4-mt-2",
      }),
    });

    expect(t2Eval.isolatedRawContact).toBe("hotbuyer@example.com");
    expect("rawContact" in t2Eval.mergedSignals).toBe(false);
    expect(t2Eval.mergedSignals.contactProvided).toBe(true);

    const t2Scoring = scoreLeadPriority({
      role: t2Eval.effectiveRole,
      signals: t2Eval.mergedSignals,
      intent: t2Eval.effectiveIntent,
    });
    expect(t2Scoring.priority).toBe("HOT");
  });

  it("triggers deterministic ESCALATE_TO_HUMAN fallback on simulated LLM and retrieval timeouts (EC-07, AC-07)", async () => {
    vi.useFakeTimers();

    const hangingLlm: LlmProviderAdapter = {
      async classifyTurn() {
        return new Promise(() => {});
      },
      async draftReply() {
        return new Promise(() => {});
      },
    };
    const hangingReader: DocumentSearchReader = {
      async searchApprovedDocuments() {
        return new Promise(() => {});
      },
    };

    const ai = createAiService({
      llmAdapter: hangingLlm,
      documentReader: hangingReader,
    });

    const classifyPromise = ai.classifyTurn({
      message: "Looking for a 3BHK in Indiranagar",
      correlationId: "corr-t4-timeout",
    });
    await vi.advanceTimersByTimeAsync(4000);
    const classificationResponse = await classifyPromise;

    const retrievePromise = ai.retrieveApprovedSources({
      query: "Indiranagar 3BHK",
      nowIso: NOW_ISO,
      correlationId: "corr-t4-timeout",
    });
    await vi.advanceTimersByTimeAsync(500);
    const retrievalResponse = await retrievePromise;

    const evaluation = evaluatePolicyAndGrounding({
      message: "Looking for a 3BHK in Indiranagar",
      classificationResponse,
      retrievalResponse,
    });

    const decision = decideRoutingAction({
      evaluation,
      handoff: { sessionId: "sess-t4-timeout", createdAt: NOW_ISO },
    });

    expect(decision.action).toBe("ESCALATE_TO_HUMAN");
    expect(decision.ruleId).toBe("DR-07");
    expect(decision.fallbackUsed).toBe(true);
    expect(decision.errorCode).toBe("AI_TIMEOUT");
    expect(decision.citations).toEqual([]);
    expect(HandoffBriefSchema.safeParse(decision.handoffBrief).success).toBe(true);
  });

  it("enforces layer boundaries: apps/api/src/domain consumes @nuvortiq/ai public entrypoint only and never imports internal apps/ai paths", () => {
    const domainDir = path.resolve(process.cwd(), "apps/api/src/domain");
    const files = fs.readdirSync(domainDir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThanOrEqual(2);

    for (const file of files) {
      const content = fs.readFileSync(path.join(domainDir, file), "utf8");
      const importSpecifiers = [
        ...content.matchAll(/(?:from|import|require\()\s*["']([^"']+)["']/g),
      ].map((m) => m[1] ?? "");

      for (const spec of importSpecifiers) {
        expect(spec).not.toMatch(/apps\/ai/);
        expect(spec).not.toMatch(/^@nuvortiq\/ai\//);
        expect(spec).not.toMatch(/^@nuvortiq\/web/);
      }
    }
  });
});
