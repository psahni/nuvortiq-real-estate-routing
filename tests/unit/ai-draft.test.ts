import { describe, expect, it } from "vitest";
import { HandoffBriefSchema } from "@nuvortiq/shared";
import {
  draftReply,
  draftResponse,
  type LlmProviderAdapter,
  type RetrievedCitation,
} from "@nuvortiq/ai";

const SAMPLE_CITATIONS: RetrievedCitation[] = [
  {
    sourceId: "doc-rera-01",
    title: "Project Horizon Fact Sheet",
    excerpt: "Project Horizon is RERA-registered under ID P51900012345.",
  },
];

describe("draftReply / draftResponse (T-07, FR-02, FR-04, AC-01, AC-02, AC-03)", () => {
  it("drafts a grounded ANSWER_GROUNDED reply backed strictly by retrieved citations", async () => {
    const result = await draftResponse({
      action: "ANSWER_GROUNDED",
      role: "BUYER",
      message: "Is Project Horizon RERA registered?",
      citations: SAMPLE_CITATIONS,
      missingFields: [],
      correlationId: "corr-draft-grounded",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.replyText).toContain("P51900012345");
    expect(result.data.citations).toEqual([
      { sourceId: "doc-rera-01", title: "Project Horizon Fact Sheet" },
    ]);
    expect(result.draftMs).toBeGreaterThanOrEqual(0);
  });

  it("refuses to draft ANSWER_GROUNDED when no approved citations are provided", async () => {
    const result = await draftReply({
      action: "ANSWER_GROUNDED",
      role: "GENERAL_FAQ",
      message: "What is the secret discount?",
      citations: [],
      missingFields: [],
      correlationId: "corr-draft-no-cite",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("AI_INVALID_OUTPUT");
  });

  it("filters out fabricated citations invented by an LLM adapter", async () => {
    const hallucinatingAdapter: LlmProviderAdapter = {
      async classifyTurn() {
        throw new Error("unused");
      },
      async draftReply() {
        return {
          replyText: "Project Horizon is RERA-registered under ID P51900012345.",
          citations: [
            { sourceId: "doc-fabricated-999", title: "Made Up Doc" },
            { sourceId: "doc-rera-01", title: "Modified Title" },
          ],
        };
      },
    };

    const result = await draftReply(
      {
        action: "ANSWER_GROUNDED",
        role: "BUYER",
        message: "RERA status?",
        citations: SAMPLE_CITATIONS,
        missingFields: [],
        correlationId: "corr-draft-allowlist",
      },
      { llmAdapter: hallucinatingAdapter },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Fabricated citation dropped; title anchored to approved retrieved metadata
    expect(result.data.citations).toEqual([
      { sourceId: "doc-rera-01", title: "Project Horizon Fact Sheet" },
    ]);
  });

  it("drafts a focused QUALIFY_AND_CAPTURE clarifying question for missing fields", async () => {
    const result = await draftReply({
      action: "QUALIFY_AND_CAPTURE",
      role: "BUYER",
      message: "I am looking for a home.",
      citations: [],
      missingFields: ["budgetRange", "areaOrType", "timeline"],
      correlationId: "corr-draft-qualify",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.citations).toEqual([]);
    expect(result.data.replyText).toContain("budget");
    expect(result.data.replyText).toContain("area or property type");
  });

  it("drafts a PII-safe ESCALATE_TO_HUMAN reply, handoffSummary, and schema-valid HandoffBrief", async () => {
    const result = await draftReply({
      action: "ESCALATE_TO_HUMAN",
      role: "SELLER_PROBATE",
      message:
        "I inherited a probate house. Call me at +91-9876543210 or email heir@example.com.",
      citations: [],
      missingFields: [],
      correlationId: "corr-draft-escalate",
      escalationContext: {
        escalationId: "esc-001",
        sessionId: "sess-001",
        priority: "WARM",
        reason: "Restricted legal/probate enquiry (EC-02)",
        capturedSignals: { intent: "SELL_PROBATE", contactProvided: true },
        createdAt: "2026-12-11T12:00:00.000Z",
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.citations).toEqual([]);
    expect(result.data.handoffSummary).toBeDefined();
    expect(result.data.handoffSummary).not.toContain("heir@example.com");
    expect(result.data.handoffSummary).not.toContain("+91-9876543210");

    expect(result.data.handoffBrief).toBeDefined();
    const parsed = HandoffBriefSchema.safeParse(result.data.handoffBrief);
    expect(parsed.success).toBe(true);
    expect(result.data.handoffBrief?.latestMessageContext).not.toContain(
      "heir@example.com",
    );
    expect(result.data.handoffBrief?.latestMessageContext).not.toContain(
      "+91-9876543210",
    );
  });
});
