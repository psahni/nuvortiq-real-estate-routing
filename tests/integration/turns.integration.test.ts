import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createAiService, type LlmProviderAdapter } from "@nuvortiq/ai";
import {
  StepTimingsMsSchema,
  TurnResponseSchema,
  type ApprovedSourceDoc,
  type TurnResponse,
} from "@nuvortiq/shared";
import {
  AI_FALLBACK_REPLY_TEXT,
  MemoryStore,
  createApiApp,
  type ApiAppInstance,
  type AuditLogRecord,
  type WebhookTransport,
} from "@nuvortiq/api";

const FIXED_NOW = new Date("2026-12-11T12:00:00.000Z");

const SAMPLE_APPROVED_DOCS: ApprovedSourceDoc[] = [
  {
    sourceId: "doc-hoa-riverside",
    title: "Riverside Towers HOA & Amenities Guide",
    content:
      "Riverside Towers monthly HOA dues are $350 and cover water, landscaping, fitness center, and 24/7 security.",
    approved: true,
    expiresAt: "2027-06-01T00:00:00.000Z",
    tags: ["hoa", "riverside", "amenities"],
  },
  {
    sourceId: "doc-expired-tax",
    title: "2024 Property Tax Estimate",
    content: "Legacy property tax estimate was 1.1%.",
    approved: true,
    expiresAt: "2025-12-31T00:00:00.000Z",
    tags: ["tax", "property"],
  },
];

async function startTestServer(app: ApiAppInstance): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const server = app.createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function stopServer(server?: http.Server): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

describe("POST /api/v1/turns end-to-end pipeline integration (Task 5 / T-12)", () => {
  let activeServer: http.Server | undefined;

  afterEach(async () => {
    await stopServer(activeServer);
    activeServer = undefined;
  });

  it("AC-01: answers factual question from approved non-expired doc with citations, StepTimingsMs, and decision.routed audit", async () => {
    const store = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    const emittedAudits: AuditLogRecord[] = [];
    const app = createApiApp({
      store,
      nowDate: () => FIXED_NOW,
      onAuditLog: (rec) => emittedAudits.push(rec),
    });
    const started = await startTestServer(app);
    activeServer = started.server;

    const res = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": "corr-ac01",
      },
      body: JSON.stringify({
        sessionId: "sess-ac01",
        idempotencyKey: "idem-ac01-1",
        message: "What are the monthly HOA fees and amenities at Riverside Towers?",
        channel: "WEB_CHAT",
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("x-correlation-id")).toBe("corr-ac01");
    expect(res.headers.get("x-idempotent-replay")).toBeNull();

    const body = TurnResponseSchema.parse(await res.json());
    expect(body.action).toBe("ANSWER_GROUNDED");
    expect(body.citations).toEqual([
      {
        sourceId: "doc-hoa-riverside",
        title: "Riverside Towers HOA & Amenities Guide",
      },
    ]);
    expect(body.handoffRequired).toBe(false);
    expect(() => StepTimingsMsSchema.parse(body.timingsMs)).not.toThrow();

    const session = await store.getSession("sess-ac01");
    expect(session?.turnCount).toBe(1);
    expect(session?.status).toBe("ACTIVE");

    const audits = await store.listAuditLogs({
      correlationId: "corr-ac01",
      eventType: "decision.routed",
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.ruleId).toBe("DR-01");
    expect(audits[0]?.citedSourceIds).toEqual(["doc-hoa-riverside"]);
    expect(audits[0]?.fallbackUsed).toBe(false);
    expect(audits[0]?.timingsMs).toEqual(body.timingsMs);
    expect(emittedAudits.length).toBeGreaterThanOrEqual(1);
  });

  it("AC-02 (EC-01 & EC-02): deflects expired/missing FAQ evidence and escalates legal/probate queries with persisted HandoffBrief and query.escalated event", async () => {
    const store = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    const app = createApiApp({
      store,
      nowDate: () => FIXED_NOW,
    });
    const started = await startTestServer(app);
    activeServer = started.server;

    // EC-01: expired document only -> SAFE_DEFLECTION
    const resExpired = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-ac02-faq",
        idempotencyKey: "idem-ac02-1",
        message: "What is the current property tax estimate?",
        channel: "WEB_CHAT",
      }),
    });
    expect(resExpired.status).toBe(200);
    const expiredBody = TurnResponseSchema.parse(await resExpired.json());
    expect(expiredBody.action).toBe("SAFE_DEFLECTION");
    expect(expiredBody.citations).toEqual([]);

    // EC-02: legal/probate query -> ESCALATE_TO_HUMAN + HandoffBrief + query.escalated
    const resProbate = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": "corr-probate",
      },
      body: JSON.stringify({
        sessionId: "sess-ac02-probate",
        idempotencyKey: "idem-ac02-2",
        message:
          "We need legal advice on selling an inherited probate estate property without a will.",
        channel: "WEB_CHAT",
      }),
    });
    expect(resProbate.status).toBe(200);
    const probateBody = TurnResponseSchema.parse(await resProbate.json());
    expect(probateBody.action).toBe("ESCALATE_TO_HUMAN");
    expect(probateBody.handoffRequired).toBe(true);
    expect(probateBody.citations).toEqual([]);
    expect(probateBody.handoffBrief).toBeDefined();

    const escalations = await store.listEscalations({ status: "OPEN" });
    expect(escalations).toHaveLength(1);
    expect(escalations[0]?.escalationId).toBe(probateBody.handoffBrief?.escalationId);

    const outbox = await store.listOutboxEvents({
      sessionId: "sess-ac02-probate",
    });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.eventName).toBe("query.escalated");
    expect(outbox[0]?.schemaVersion).toBe("1.0");
  });

  it("AC-03 & PII Isolation: merges buyer signals across turns (NURTURE -> WARM -> HOT), emits lead.qualified, isolates raw contact in leads.contact_value, and redacts PII everywhere else", async () => {
    const store = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    const capturedConsoleAudits: AuditLogRecord[] = [];
    const app = createApiApp({
      store,
      nowDate: () => FIXED_NOW,
      onAuditLog: (entry) => capturedConsoleAudits.push(entry),
    });
    const started = await startTestServer(app);
    activeServer = started.server;

    const rawEmail = "priya.investor@example.com";
    const rawPhone = "+91-9876543210";

    // Turn 1: Buyer shares area only -> NURTURE + QUALIFY_AND_CAPTURE
    const t1 = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-buyer-multi",
        idempotencyKey: "idem-t1",
        message: "I want to buy a 2BR apartment in Downtown.",
        channel: "WEB_CHAT",
      }),
    });
    expect(t1.status).toBe(200);
    const b1 = TurnResponseSchema.parse(await t1.json());
    expect(b1.priority).toBe("NURTURE");
    expect(b1.action).toBe("QUALIFY_AND_CAPTURE");

    // Turn 2: Buyer adds budget -> WARM + lead.qualified emitted
    const t2 = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-buyer-multi",
        idempotencyKey: "idem-t2",
        message: "My budget is $600k.",
        channel: "WEB_CHAT",
      }),
    });
    expect(t2.status).toBe(200);
    const b2 = TurnResponseSchema.parse(await t2.json());
    expect(b2.priority).toBe("WARM");

    // Turn 3: Buyer adds near-term timeline + raw contact PII + requests viewing -> HOT + lead.qualified + viewing.requested
    const t3 = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-buyer-multi",
        idempotencyKey: "idem-t3",
        message: `I want to move within 2 months and book a viewing. Reach me at ${rawEmail} or ${rawPhone}.`,
        channel: "WEB_CHAT",
      }),
    });
    expect(t3.status).toBe(200);
    const b3 = TurnResponseSchema.parse(await t3.json());
    expect(b3.priority).toBe("HOT");
    expect(b3.action).toBe("ESCALATE_TO_HUMAN");
    expect(b3.handoffBrief).toBeDefined();

    // Verify raw contact is isolated exclusively in leads.contact_value
    const lead = await store.getLeadBySessionId("sess-buyer-multi");
    expect(lead?.contactProvided).toBe(true);
    expect(lead?.contactValue).toBeDefined();
    expect(
      lead?.contactValue?.includes(rawEmail) || lead?.contactValue?.includes(rawPhone),
    ).toBe(true);
    expect(lead?.priority).toBe("HOT");

    // Verify ZERO raw PII in escalations, outbox events, audit logs, or structured log sink
    const escalations = await store.listEscalations();
    const outbox = await store.listOutboxEvents({ sessionId: "sess-buyer-multi" });
    const audits = await store.listAuditLogs({ sessionId: "sess-buyer-multi" });

    const serializedPublic = JSON.stringify({
      b3,
      escalations,
      outbox,
      audits,
      capturedConsoleAudits,
    });
    expect(serializedPublic).not.toContain(rawEmail);
    expect(serializedPublic).not.toContain(rawPhone);

    // Verify event types emitted: 2x lead.qualified (WARM, HOT) + 1x viewing.requested
    const eventNames = outbox.map((e) => e.eventName);
    expect(eventNames.filter((n) => n === "lead.qualified")).toHaveLength(2);
    expect(eventNames.filter((n) => n === "viewing.requested")).toHaveLength(1);
    expect(new Set(outbox.map((e) => e.eventId)).size).toBe(outbox.length);

    // EC-03 / FR-03: Partner/Broker enquiry is escalated without consumer buyer qualification form
    const partnerRes = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-partner-bypass",
        idempotencyKey: "idem-partner-1",
        message: "Hi, we are a real estate brokerage interested in an agency partnership.",
        channel: "WEB_CHAT",
      }),
    });
    expect(partnerRes.status).toBe(200);
    const partnerBody = TurnResponseSchema.parse(await partnerRes.json());
    expect(partnerBody.action).toBe("ESCALATE_TO_HUMAN");
    expect(partnerBody.handoffRequired).toBe(true);
    expect(partnerBody.handoffBrief?.role).toBe("PARTNER_BROKER");
  });

  it("AC-04 (EC-04): webhook 5xx failure marks outbox FAILED_RETRYABLE and logs webhook.delivery_failed without failing visitor turn", async () => {
    const store = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    const failingWebhook: WebhookTransport = async () => ({
      ok: false,
      httpStatus: 502,
      errorCode: "HTTP_502",
    });

    const app = createApiApp({
      store,
      webhookUrl: "https://n8n.example.test/webhook",
      webhookTransport: failingWebhook,
      nowDate: () => FIXED_NOW,
    });
    const started = await startTestServer(app);
    activeServer = started.server;

    const res = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-webhook-fail",
        idempotencyKey: "idem-wh-1",
        message: "Please schedule a property viewing for me next week.",
        channel: "WEB_CHAT",
      }),
    });

    // Visitor turn succeeds cleanly despite downstream webhook 502
    expect(res.status).toBe(200);
    const body = TurnResponseSchema.parse(await res.json());
    expect(body.action).toBe("ESCALATE_TO_HUMAN");

    await app.outboxDispatcher.flushPendingDispatches();

    const outbox = await store.listOutboxEvents({
      sessionId: "sess-webhook-fail",
    });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.eventName).toBe("viewing.requested");
    expect(outbox[0]?.deliveryStatus).toBe("FAILED_RETRYABLE");
    expect(outbox[0]?.attemptCount).toBe(1);
    expect(outbox[0]?.lastErrorCode).toBe("HTTP_502");
    expect(outbox[0]?.nextRetryAt).toBeDefined();

    const webhookFailAudits = await store.listAuditLogs({
      eventType: "webhook.delivery_failed",
    });
    expect(webhookFailAudits).toHaveLength(1);
  });

  it("AC-05 (EC-05): rejects invalid/empty payload with 400 VALIDATION_ERROR and zero DB writes or outbox events", async () => {
    const store = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    const app = createApiApp({ store, nowDate: () => FIXED_NOW });
    const started = await startTestServer(app);
    activeServer = started.server;

    const res = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": "corr-bad-payload",
      },
      body: JSON.stringify({
        sessionId: "sess-invalid",
        idempotencyKey: "idem-invalid",
        message: "   ",
        channel: "WEB_CHAT",
      }),
    });

    expect(res.status).toBe(400);
    expect(res.headers.get("x-correlation-id")).toBe("corr-bad-payload");
    const errBody = await res.json();
    expect(errBody.error.code).toBe("VALIDATION_ERROR");

    expect(await store.getSession("sess-invalid")).toBeNull();
    expect(await store.listOutboxEvents()).toHaveLength(0);
    expect(await store.listAuditLogs()).toHaveLength(0);
  });

  it("AC-06 (EC-06): replays cached TurnResponse with x-idempotent-replay=true without duplicating mutations/events, and releases lock on unexpected failure", async () => {
    const store = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    const app = createApiApp({ store, nowDate: () => FIXED_NOW });
    const started = await startTestServer(app);
    activeServer = started.server;

    const payload = {
      sessionId: "sess-idem",
      idempotencyKey: "idem-key-1",
      message: "I need to speak with a human agent about selling a probate estate.",
      channel: "WEB_CHAT",
    };

    const r1 = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(r1.status).toBe(200);
    expect(r1.headers.get("x-idempotent-replay")).toBeNull();
    const b1 = (await r1.json()) as TurnResponse;

    const r2 = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(r2.status).toBe(200);
    expect(r2.headers.get("x-idempotent-replay")).toBe("true");
    const b2 = (await r2.json()) as TurnResponse;

    expect(b2).toEqual(b1);
    expect((await store.getSession("sess-idem"))?.turnCount).toBe(1);
    expect(await store.listEscalations()).toHaveLength(1);
    expect(await store.listOutboxEvents({ sessionId: "sess-idem" })).toHaveLength(1);

    // Lock release on transient persistence failure allows retry to succeed
    const flakyStore = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    let failOnce = true;
    const origCommit = flakyStore.commitTurnTransaction.bind(flakyStore);
    flakyStore.commitTurnTransaction = async (tx) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("Simulated DB outage");
      }
      return origCommit(tx);
    };

    const flakyApp = createApiApp({ store: flakyStore, nowDate: () => FIXED_NOW });
    const flakyStarted = await startTestServer(flakyApp);
    try {
      const retryPayload = {
        sessionId: "sess-retry-lock",
        idempotencyKey: "idem-retry-1",
        message: "What are the Riverside Towers HOA fees?",
        channel: "WEB_CHAT",
      };

      const failRes = await fetch(`${flakyStarted.baseUrl}/api/v1/turns`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(retryPayload),
      });
      expect(failRes.status).toBe(500);

      // Lock was released cleanly -> retry with same key succeeds
      const okRes = await fetch(`${flakyStarted.baseUrl}/api/v1/turns`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(retryPayload),
      });
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("x-idempotent-replay")).toBeNull();
      const okBody = TurnResponseSchema.parse(await okRes.json());
      expect(okBody.action).toBe("ANSWER_GROUNDED");
    } finally {
      await stopServer(flakyStarted.server);
    }
  });

  it("AC-07 (EC-07): triggers deterministic ESCALATE_TO_HUMAN fallback with fallbackUsed=true when classifyTurn or draftResponse fails", async () => {
    const store = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });

    // Case A: draftResponse fails after grounded retrieval -> must NOT fabricate grounded reply
    const failingDraftAdapter: LlmProviderAdapter = {
      classifyTurn: async () => ({
        role: "GENERAL_FAQ",
        intent: "FAQ",
        restrictedTopic: "NONE",
        extractedSignals: {},
        confidence: 0.95,
      }),
      draftReply: async () => {
        const err = new Error("Upstream 503");
        (err as Error & { status?: number }).status = 503;
        throw err;
      },
    };

    const ai = createAiService({
      documentReader: store,
      llmAdapter: failingDraftAdapter,
      llmTimeoutMs: 200,
      llmRetryBaseDelayMs: 5,
    });

    const app = createApiApp({
      store,
      ai,
      nowDate: () => FIXED_NOW,
    });
    const started = await startTestServer(app);
    activeServer = started.server;

    const res = await fetch(`${started.baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": "corr-draft-fail",
      },
      body: JSON.stringify({
        sessionId: "sess-draft-fail",
        idempotencyKey: "idem-df-1",
        message: "What are the Riverside Towers HOA fees?",
        channel: "WEB_CHAT",
      }),
    });

    expect(res.status).toBe(200);
    const body = TurnResponseSchema.parse(await res.json());
    expect(body.action).toBe("ESCALATE_TO_HUMAN");
    expect(body.handoffRequired).toBe(true);
    expect(body.citations).toEqual([]);
    expect(body.replyText).toBe(AI_FALLBACK_REPLY_TEXT);
    expect(body.handoffBrief).toBeDefined();

    const audits = await store.listAuditLogs({
      correlationId: "corr-draft-fail",
      eventType: "decision.routed",
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.ruleId).toBe("DR-07");
    expect(audits[0]?.fallbackUsed).toBe(true);
    expect(audits[0]?.errorCode).toBe("AI_UPSTREAM_ERROR");

    const outbox = await store.listOutboxEvents({ sessionId: "sess-draft-fail" });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.eventName).toBe("query.escalated");

    // Case B: classifyTurn timeout -> deterministic ESCALATE_TO_HUMAN fallback with AI_TIMEOUT
    const timeoutStore = new MemoryStore({ initialDocuments: SAMPLE_APPROVED_DOCS });
    const timingOutClassifyAdapter: LlmProviderAdapter = {
      classifyTurn: async () =>
        new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                role: "GENERAL_FAQ",
                intent: "FAQ",
                restrictedTopic: "NONE",
                extractedSignals: {},
                confidence: 0.9,
              }),
            200,
          );
        }),
      draftReply: async () => ({
        replyText: "Should never be reached on classify timeout",
        citations: [],
      }),
    };
    const timeoutAi = createAiService({
      documentReader: timeoutStore,
      llmAdapter: timingOutClassifyAdapter,
      llmTimeoutMs: 25,
      llmRetryBaseDelayMs: 5,
    });
    const timeoutApp = createApiApp({
      store: timeoutStore,
      ai: timeoutAi,
      nowDate: () => FIXED_NOW,
    });
    const timeoutStarted = await startTestServer(timeoutApp);
    try {
      const timeoutRes = await fetch(`${timeoutStarted.baseUrl}/api/v1/turns`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-correlation-id": "corr-classify-timeout",
        },
        body: JSON.stringify({
          sessionId: "sess-classify-timeout",
          idempotencyKey: "idem-ct-1",
          message: "What are the Riverside Towers HOA fees?",
          channel: "WEB_CHAT",
        }),
      });
      expect(timeoutRes.status).toBe(200);
      const timeoutBody = TurnResponseSchema.parse(await timeoutRes.json());
      expect(timeoutBody.action).toBe("ESCALATE_TO_HUMAN");
      expect(timeoutBody.handoffRequired).toBe(true);
      expect(timeoutBody.citations).toEqual([]);
      expect(timeoutBody.replyText).toBe(AI_FALLBACK_REPLY_TEXT);

      const timeoutAudits = await timeoutStore.listAuditLogs({
        correlationId: "corr-classify-timeout",
        eventType: "decision.routed",
      });
      expect(timeoutAudits).toHaveLength(1);
      expect(timeoutAudits[0]?.ruleId).toBe("DR-07");
      expect(timeoutAudits[0]?.fallbackUsed).toBe(true);
      expect(timeoutAudits[0]?.errorCode).toBe("AI_TIMEOUT");
    } finally {
      await stopServer(timeoutStarted.server);
    }
  });
});
