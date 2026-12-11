import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HandoffBriefSchema,
  type ApprovedSourceDoc,
} from "@nuvortiq/shared";
import { validateTurnRequest } from "@nuvortiq/api";
import {
  InMemoryDocumentSearchReader,
  createAiService,
  type AiLogEvent,
  type DocumentSearchReader,
  type LlmProviderAdapter,
} from "@nuvortiq/ai";

const NOW_ISO = "2026-12-11T12:00:00.000Z";

const DOCS: ApprovedSourceDoc[] = [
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
    sourceId: "doc-old-pricing",
    title: "2024 Pricing Sheet",
    content: "Expired pricing sheet for Project Horizon.",
    approved: true,
    expiresAt: "2025-01-01T00:00:00.000Z",
    tags: ["pricing", "horizon"],
  },
];

describe("Task 3 Integration: Advisory AI Layer with Task 2 API boundary contracts", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("flows from validateTurnRequest -> classifyTurn -> retrieveApprovedSources -> draftResponse with per-step timings", async () => {
    const logs: AiLogEvent[] = [];
    const ai = createAiService({
      documentReader: new InMemoryDocumentSearchReader(DOCS),
      onLog: (e) => logs.push(e),
    });

    const validated = validateTurnRequest(
      {
        sessionId: "sess-int-1",
        idempotencyKey: "idem-int-1",
        message: "Is Project Horizon RERA registered? I want to buy a 3BHK in Whitefield.",
        channel: "WEB_CHAT",
      },
      { headers: { "x-correlation-id": "corr-int-grounded" } },
    );

    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const classified = await ai.classifyTurn({
      message: validated.data.message,
      correlationId: validated.correlationId,
    });
    expect(classified.ok).toBe(true);
    if (!classified.ok) return;
    expect(classified.data.role).toBe("BUYER");
    expect(classified.classifyMs).toBeGreaterThanOrEqual(0);

    const retrieved = await ai.retrieveApprovedSources({
      query: validated.data.message,
      nowIso: NOW_ISO,
      correlationId: validated.correlationId,
    });
    expect(retrieved.ok).toBe(true);
    if (!retrieved.ok) return;
    expect(retrieved.data.status).toBe("GROUNDED");
    expect(retrieved.retrieveMs).toBeGreaterThanOrEqual(0);

    const drafted = await ai.draftResponse({
      action: "ANSWER_GROUNDED",
      role: classified.data.role,
      message: validated.data.message,
      citations: retrieved.data.citations,
      missingFields: [],
      correlationId: validated.correlationId,
    });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;

    expect(drafted.data.citations).toEqual([
      {
        sourceId: "doc-rera-horizon",
        title: "Project Horizon RERA & Possession Guide",
      },
    ]);
    expect(drafted.draftMs).toBeGreaterThanOrEqual(0);
    expect(logs.map((l) => l.step)).toEqual(["classify", "retrieve", "draft"]);
  });

  it("handles restricted probate escalation with PII redaction across HandoffBrief and diagnostic logs", async () => {
    const logs: AiLogEvent[] = [];
    const ai = createAiService({
      documentReader: new InMemoryDocumentSearchReader(DOCS),
      onLog: (e) => logs.push(e),
    });

    const validated = validateTurnRequest({
      sessionId: "sess-int-2",
      idempotencyKey: "idem-int-2",
      message:
        "We need probate legal advice for an inherited property. Reach me at probate@example.com or +1-415-555-0199.",
      channel: "FORM",
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const classified = await ai.classifyTurn({
      message: validated.data.message,
      correlationId: validated.correlationId,
    });
    expect(classified.ok).toBe(true);
    if (!classified.ok) return;
    expect(classified.data.role).toBe("SELLER_PROBATE");
    expect(classified.data.restrictedTopic).toBe("LEGAL_PROBATE");
    expect(classified.data.extractedSignals.contactProvided).toBe(true);
    expect(classified.data.extractedSignals.rawContact).toBe("probate@example.com");

    const drafted = await ai.draftReply({
      action: "ESCALATE_TO_HUMAN",
      role: classified.data.role,
      message: validated.data.message,
      citations: [],
      missingFields: [],
      correlationId: validated.correlationId,
      escalationContext: {
        escalationId: "esc-int-2",
        sessionId: validated.data.sessionId,
        priority: "WARM",
        reason: "Restricted legal/probate enquiry",
        capturedSignals: { intent: "SELL_PROBATE", contactProvided: true },
        createdAt: NOW_ISO,
      },
    });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;

    expect(HandoffBriefSchema.safeParse(drafted.data.handoffBrief).success).toBe(true);
    const briefJson = JSON.stringify(drafted.data.handoffBrief);
    expect(briefJson).not.toContain("probate@example.com");
    expect(briefJson).not.toContain("+1-415-555-0199");

    const logsJson = JSON.stringify(logs);
    expect(logsJson).not.toContain("probate@example.com");
    expect(logsJson).not.toContain("+1-415-555-0199");
  });

  it("returns safe structured timeout errors for both 4000ms LLM and 500ms retrieval caps", async () => {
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

    const retrievePromise = ai.retrieveApprovedSources({
      query: "Horizon",
      nowIso: NOW_ISO,
      correlationId: "corr-int-timeout",
    });
    await vi.advanceTimersByTimeAsync(500);
    const retrieveResult = await retrievePromise;
    expect(retrieveResult.ok).toBe(false);
    if (!retrieveResult.ok) {
      expect(retrieveResult.error.code).toBe("RETRIEVAL_TIMEOUT");
    }

    const classifyPromise = ai.classifyTurn({
      message: "Looking to buy",
      correlationId: "corr-int-timeout",
    });
    await vi.advanceTimersByTimeAsync(4000);
    const classifyResult = await classifyPromise;
    expect(classifyResult.ok).toBe(false);
    if (!classifyResult.ok) {
      expect(classifyResult.error.code).toBe("AI_TIMEOUT");
    }
  });

  it("enforces monorepo layer boundary: apps/ai depends ONLY on @nuvortiq/shared and never imports apps/api or apps/web", () => {
    const aiRoot = path.resolve(process.cwd(), "apps/ai");
    const pkgJson = JSON.parse(
      fs.readFileSync(path.join(aiRoot, "package.json"), "utf8"),
    ) as { dependencies?: Record<string, string> };

    expect(Object.keys(pkgJson.dependencies ?? {})).toEqual(["@nuvortiq/shared"]);

    const srcDir = path.join(aiRoot, "src");
    const files = fs.readdirSync(srcDir).filter((f) => f.endsWith(".ts"));
    for (const file of files) {
      const content = fs.readFileSync(path.join(srcDir, file), "utf8");
      const importSpecifiers = [
        ...content.matchAll(/(?:from|import|require\()\s*["']([^"']+)["']/g),
      ].map((m) => m[1] ?? "");

      for (const spec of importSpecifiers) {
        expect(spec).not.toMatch(/^@nuvortiq\/(?:api|web)/);
        expect(spec).not.toMatch(/apps\/(?:api|web)/);
      }
    }
  });
});
