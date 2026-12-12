import { describe, expect, it, vi } from "vitest";
import type { ApprovedSourceDoc } from "@nuvortiq/shared";
import {
  InMemoryDocumentSearchReader,
  classifyTurn,
  createPostgresDocumentSearchReader,
  isApprovedAndFresh,
  retrieveApprovedSources,
  type DocumentSearchReader,
  type LlmProviderAdapter,
} from "@nuvortiq/ai";

const NOW_ISO = "2026-12-11T12:00:00.000Z";

const CORPUS: ApprovedSourceDoc[] = [
  {
    sourceId: "doc-rera-active",
    title: "Project Horizon RERA Registration",
    content:
      "Project Horizon is RERA-registered under ID P51900012345 with completion scheduled for Q4 2027.",
    approved: true,
    expiresAt: "2027-06-01T00:00:00.000Z",
    tags: ["rera", "horizon", "compliance"],
  },
  {
    sourceId: "doc-rera-expired",
    title: "Legacy Horizon Brochure (Expired)",
    content: "Legacy RERA brochure for Project Horizon with outdated pricing.",
    approved: true,
    expiresAt: "2026-01-01T00:00:00.000Z",
    tags: ["rera", "horizon"],
  },
  {
    sourceId: "doc-rera-unapproved",
    title: "Draft Horizon RERA Sheet (Unapproved)",
    content: "Unapproved internal draft mentioning Project Horizon RERA numbers.",
    approved: false,
    expiresAt: "2028-01-01T00:00:00.000Z",
    tags: ["rera", "horizon"],
  },
  {
    sourceId: "doc-amenities-active",
    title: "Project Horizon Amenities Guide",
    content: "Includes EV charging bays, rooftop pool, and 24/7 security.",
    approved: true,
    expiresAt: "2027-03-01T00:00:00.000Z",
    tags: ["amenities", "horizon"],
  },
];

describe("classifyTurn (T-06, FR-01, FR-03)", () => {
  it("classifies BUYER turns and extracts budget, area/type, timeline, and rawContact", async () => {
    const result = await classifyTurn({
      message:
        "I want to buy a 3BHK apartment in Whitefield within 2 months, budget $500k. Reach me at buyer@example.com.",
      correlationId: "corr-buyer-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.role).toBe("BUYER");
    expect(result.data.intent).toBe("BUY");
    expect(result.data.restrictedTopic).toBe("NONE");
    expect(result.data.extractedSignals.intent).toBe("BUY");
    expect(result.data.extractedSignals.budgetRange).toContain("$500k");
    expect(result.data.extractedSignals.areaOrType).toMatch(/3BHK/i);
    expect(result.data.extractedSignals.timeline).toMatch(/within 2 months/i);
    expect(result.data.extractedSignals.contactProvided).toBe(true);
    expect(result.data.extractedSignals.rawContact).toBe("buyer@example.com");
    expect(result.classifyMs).toBeGreaterThanOrEqual(0);
  });

  it("classifies INVESTOR, SELLER_PROBATE, PARTNER_BROKER, and GENERAL_FAQ roles", async () => {
    const investor = await classifyTurn({
      message: "Looking to invest for 7% rental yield in commercial property.",
      correlationId: "corr-inv",
    });
    expect(investor.ok && investor.data.role).toBe("INVESTOR");
    expect(investor.ok && investor.data.intent).toBe("INVEST");

    const sellerProbate = await classifyTurn({
      message: "We need legal advice on selling an inherited property in probate.",
      correlationId: "corr-probate",
    });
    expect(sellerProbate.ok && sellerProbate.data.role).toBe("SELLER_PROBATE");
    expect(sellerProbate.ok && sellerProbate.data.restrictedTopic).toBe(
      "LEGAL_PROBATE",
    );

    const partner = await classifyTurn({
      message: "Hi, I am a channel partner broker asking about co-broke commission split.",
      correlationId: "corr-partner",
    });
    expect(partner.ok && partner.data.role).toBe("PARTNER_BROKER");
    expect(partner.ok && partner.data.intent).toBe("PARTNER");

    const faq = await classifyTurn({
      message: "What are your office hours on Saturdays?",
      correlationId: "corr-faq",
    });
    expect(faq.ok && faq.data.role).toBe("GENERAL_FAQ");
    expect(faq.ok && faq.data.intent).toBe("FAQ");
  });

  it("rejects malformed LLM adapter output with AI_INVALID_OUTPUT", async () => {
    const badAdapter: LlmProviderAdapter = {
      async classifyTurn() {
        return {
          role: "INVALID_ROLE" as never,
          intent: "BUY",
          restrictedTopic: "NONE",
          extractedSignals: {},
          confidence: 0.9,
        };
      },
      async draftReply() {
        return { replyText: "unused" };
      },
    };

    const result = await classifyTurn(
      { message: "Hello", correlationId: "corr-invalid-out" },
      { llmAdapter: badAdapter },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("AI_INVALID_OUTPUT");
    expect(result.attempts).toBe(1);
  });
});

describe("retrieveApprovedSources (T-06, FR-02, EC-01, AC-01, AC-02)", () => {
  it("enforces approved === true and expiresAt > nowIso strictly", () => {
    expect(isApprovedAndFresh(CORPUS[0]!, NOW_ISO)).toBe(true);
    expect(isApprovedAndFresh(CORPUS[1]!, NOW_ISO)).toBe(false); // expired
    expect(isApprovedAndFresh(CORPUS[2]!, NOW_ISO)).toBe(false); // unapproved

    // Exact boundary: expiresAt === nowIso must be treated as expired
    expect(
      isApprovedAndFresh({ ...CORPUS[0]!, expiresAt: NOW_ISO }, NOW_ISO),
    ).toBe(false);
  });

  it("retrieves only approved, non-expired matching documents and returns GROUNDED", async () => {
    const reader = new InMemoryDocumentSearchReader(CORPUS);
    const result = await retrieveApprovedSources(
      {
        query: "What is the RERA registration of Project Horizon?",
        nowIso: NOW_ISO,
        correlationId: "corr-ret-1",
      },
      { documentReader: reader },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.status).toBe("GROUNDED");
    expect(result.data.citations.map((c) => c.sourceId)).toContain(
      "doc-rera-active",
    );
    expect(result.data.citations.map((c) => c.sourceId)).not.toContain(
      "doc-rera-expired",
    );
    expect(result.data.citations.map((c) => c.sourceId)).not.toContain(
      "doc-rera-unapproved",
    );
    expect(result.retrieveMs).toBeGreaterThanOrEqual(0);
  });

  it("applies defense-in-depth filtering even if a custom reader returns unapproved or expired docs", async () => {
    const leakyReader: DocumentSearchReader = {
      async searchApprovedDocuments() {
        return [CORPUS[1]!, CORPUS[2]!]; // expired + unapproved only
      },
    };

    const result = await retrieveApprovedSources(
      {
        query: "Horizon RERA",
        nowIso: NOW_ISO,
        correlationId: "corr-ret-leaky",
      },
      { documentReader: leakyReader },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.status).toBe("NO_APPROVED_EVIDENCE");
    expect(result.data.citations).toEqual([]);
  });

  it("returns RETRIEVAL_ERROR when the read-only document store throws", async () => {
    const failingReader: DocumentSearchReader = {
      async searchApprovedDocuments() {
        throw new Error("DB connection lost for user@example.com");
      },
    };

    const result = await retrieveApprovedSources(
      {
        query: "Horizon amenities",
        nowIso: NOW_ISO,
        correlationId: "corr-ret-err",
      },
      { documentReader: failingReader },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.error.code).toBe("RETRIEVAL_ERROR");
    expect(result.error.message).not.toContain("user@example.com");
  });

  it("builds a read-only Postgres full-text/metadata SQL query enforcing approved = TRUE AND expires_at > $2", async () => {
    const querySpy = vi.fn().mockResolvedValue({
      rows: [
        {
          source_id: "doc-pg-1",
          title: "PG RERA Sheet",
          content: "Verified RERA compliance.",
          approved: true,
          expires_at: "2027-06-01T00:00:00.000Z",
          tags_json: ["rera"],
        },
      ],
    });

    const pgReader = createPostgresDocumentSearchReader({ query: querySpy });
    const result = await retrieveApprovedSources(
      {
        query: "RERA compliance",
        nowIso: NOW_ISO,
        correlationId: "corr-pg-1",
      },
      { documentReader: pgReader },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("GROUNDED");
    expect(result.data.citations[0]?.sourceId).toBe("doc-pg-1");

    const [sql, params] = querySpy.mock.calls[0]!;
    expect(sql).toContain("WHERE approved = TRUE");
    expect(sql).toContain("expires_at > $2::timestamptz");
    expect(sql).toContain("to_tsvector");
    expect(sql).toContain("plainto_tsquery");
    expect(sql).toContain("tags_json");
    expect(params[1]).toBe(NOW_ISO);
  });

  it("ignores common stop-words like 'am' so 'I am looking for a villa in Goa' does not match '10:00 AM'", async () => {
    const reader = new InMemoryDocumentSearchReader([
      {
        sourceId: "doc-viewing-hours",
        title: "Property Viewing Hours & Scheduling Policy",
        content: "Guided property viewings are available from 10:00 AM to 6:00 PM.",
        approved: true,
        expiresAt: "2028-12-31T23:59:59.000Z",
        tags: ["viewing", "hours", "schedule"],
      },
    ]);

    const result = await retrieveApprovedSources(
      {
        query: "I am looking for a villa in Goa",
        nowIso: NOW_ISO,
        correlationId: "corr-stopword-am",
      },
      { documentReader: reader },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("NO_APPROVED_EVIDENCE");
    expect(result.data.citations).toEqual([]);
  });
});
