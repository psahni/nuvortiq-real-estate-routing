import { describe, expect, it } from "vitest";
import {
  MemoryStore,
  WEBHOOK_RETRY_DELAYS_SECONDS,
  buildLeadQualifiedEvent,
  buildQueryEscalatedEvent,
  buildViewingRequestedEvent,
  computeRetryTransition,
  createOutboxDispatcher,
  domainEventToOutboxRecord,
  type WebhookTransport,
} from "@nuvortiq/api";

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("Versioned domain events & outbox webhook dispatcher (T-11, FR-05, EC-04)", () => {
  it("generates unique UUIDv4 eventIds with schemaVersion 1.0 and redacts PII in payloads", () => {
    const baseBrief = {
      escalationId: "esc-1",
      sessionId: "sess-1",
      role: "BUYER" as const,
      priority: "HOT" as const,
      reason: "Contact buyer@example.com or +1-415-555-0199",
      summary: "Summary mentioning buyer@example.com",
      capturedSignals: {
        intent: "BUY" as const,
        budgetRange: "$600k",
        contactProvided: true,
      },
      latestMessageContext: "Call me at +1-415-555-0199 or buyer@example.com",
      status: "OPEN" as const,
      createdAt: "2026-12-11T10:00:00.000Z",
    };

    const e1 = buildLeadQualifiedEvent({
      correlationId: "corr-1",
      sessionId: "sess-1",
      leadId: "lead-1",
      role: "BUYER",
      priority: "HOT",
      previousPriority: "WARM",
      capturedSignals: { intent: "BUY", contactProvided: true },
    });

    const e2 = buildQueryEscalatedEvent({
      correlationId: "corr-1",
      sessionId: "sess-1",
      escalationId: "esc-1",
      role: "BUYER",
      priority: "HOT",
      reason: baseBrief.reason,
      handoffBrief: baseBrief,
      fallbackUsed: false,
    });

    const e3 = buildViewingRequestedEvent({
      correlationId: "corr-1",
      sessionId: "sess-1",
      escalationId: "esc-2",
      role: "BUYER",
      priority: "HOT",
      propertyReference: "Oakridge 3BR",
      preferredWindow: "Saturday 10am",
      capturedSignals: { intent: "BUY", contactProvided: true },
      handoffBrief: { ...baseBrief, escalationId: "esc-2" },
    });

    expect(e1.eventId).toMatch(UUID_V4_REGEX);
    expect(e2.eventId).toMatch(UUID_V4_REGEX);
    expect(e3.eventId).toMatch(UUID_V4_REGEX);
    expect(new Set([e1.eventId, e2.eventId, e3.eventId]).size).toBe(3);

    expect(e1.schemaVersion).toBe("1.0");
    expect(e2.schemaVersion).toBe("1.0");
    expect(e3.schemaVersion).toBe("1.0");

    const serialized = JSON.stringify([e1, e2, e3]);
    expect(serialized).not.toContain("buyer@example.com");
    expect(serialized).not.toContain("415-555-0199");
    expect(serialized).toContain("[REDACTED_EMAIL]");
    expect(serialized).toContain("[REDACTED_PHONE]");
  });

  it("computes exponential retry backoff (10s, 60s, 300s) and transitions to DEAD_LETTER after 3 retries", () => {
    const base = new Date("2026-12-11T10:00:00.000Z");

    const r1 = computeRetryTransition(1, base);
    expect(r1.deliveryStatus).toBe("FAILED_RETRYABLE");
    expect(r1.nextRetryAt).toBe(
      new Date(base.getTime() + WEBHOOK_RETRY_DELAYS_SECONDS[0] * 1000).toISOString(),
    );

    const r2 = computeRetryTransition(2, base);
    expect(r2.deliveryStatus).toBe("FAILED_RETRYABLE");
    expect(r2.nextRetryAt).toBe(
      new Date(base.getTime() + WEBHOOK_RETRY_DELAYS_SECONDS[1] * 1000).toISOString(),
    );

    const r3 = computeRetryTransition(3, base);
    expect(r3.deliveryStatus).toBe("FAILED_RETRYABLE");
    expect(r3.nextRetryAt).toBe(
      new Date(base.getTime() + WEBHOOK_RETRY_DELAYS_SECONDS[2] * 1000).toISOString(),
    );

    const r4 = computeRetryTransition(4, base);
    expect(r4.deliveryStatus).toBe("DEAD_LETTER");
    expect(r4.nextRetryAt).toBeUndefined();
  });

  it("delivers events non-blockingly and marks DELIVERED on 2xx", async () => {
    const store = new MemoryStore();
    const receivedIds: string[] = [];

    const transport: WebhookTransport = async (event) => {
      receivedIds.push(event.eventId);
      return { ok: true, httpStatus: 200 };
    };

    const dispatcher = createOutboxDispatcher({
      store,
      webhookUrl: "https://hooks.example.test/nuvortiq",
      transport,
    });

    const evt = buildLeadQualifiedEvent({
      correlationId: "corr-ok",
      sessionId: "sess-ok",
      leadId: "lead-ok",
      role: "BUYER",
      priority: "WARM",
      capturedSignals: { intent: "BUY", budgetRange: "$500k" },
    });
    const outboxRecord = domainEventToOutboxRecord(evt);
    await store.enqueueOutboxEvents([outboxRecord]);

    dispatcher.dispatchEventsNonBlocking([outboxRecord]);
    await dispatcher.flushPendingDispatches();

    expect(receivedIds).toEqual([evt.eventId]);
    const updated = await store.getOutboxEvent(evt.eventId);
    expect(updated?.deliveryStatus).toBe("DELIVERED");
    expect(updated?.attemptCount).toBe(1);
  });

  it("records FAILED_RETRYABLE -> DEAD_LETTER and logs webhook.delivery_failed audits on persistent 5xx", async () => {
    const store = new MemoryStore();
    const fixedDate = new Date("2026-12-11T10:00:00.000Z");

    const failingTransport: WebhookTransport = async () => ({
      ok: false,
      httpStatus: 503,
      errorCode: "HTTP_503",
    });

    const dispatcher = createOutboxDispatcher({
      store,
      webhookUrl: "https://hooks.example.test/fail",
      transport: failingTransport,
      nowDate: () => fixedDate,
    });

    const evt = buildLeadQualifiedEvent({
      correlationId: "corr-fail",
      sessionId: "sess-fail",
      leadId: "lead-fail",
      role: "BUYER",
      priority: "HOT",
      capturedSignals: { intent: "BUY", contactProvided: true },
    });
    await store.enqueueOutboxEvents([domainEventToOutboxRecord(evt)]);

    // Attempts 1, 2, 3 -> FAILED_RETRYABLE
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const delivery = await dispatcher.dispatchEvent(evt.eventId);
      expect(delivery?.deliveryStatus).toBe("FAILED_RETRYABLE");
      expect(delivery?.attemptCount).toBe(attempt);
      expect(delivery?.lastErrorCode).toBe("HTTP_503");
      expect(delivery?.nextRetryAt).toBeDefined();
    }

    // Attempt 4 -> DEAD_LETTER
    const dead = await dispatcher.dispatchEvent(evt.eventId);
    expect(dead?.deliveryStatus).toBe("DEAD_LETTER");
    expect(dead?.attemptCount).toBe(4);
    expect(dead?.nextRetryAt).toBeUndefined();

    const failedAudits = await store.listAuditLogs({
      eventType: "webhook.delivery_failed",
    });
    expect(failedAudits).toHaveLength(4);
    expect(failedAudits[3]?.metadata?.deliveryStatus).toBe("DEAD_LETTER");
    expect(typeof failedAudits[3]?.metadata?.durationMs).toBe("number");
  });

  it("respects enableWebhookDispatch=false kill switch leaving events PENDING", async () => {
    const store = new MemoryStore();
    let calls = 0;

    const dispatcher = createOutboxDispatcher({
      store,
      webhookUrl: "https://hooks.example.test/disabled",
      enableWebhookDispatch: false,
      transport: async () => {
        calls += 1;
        return { ok: true, httpStatus: 200 };
      },
    });

    const evt = buildLeadQualifiedEvent({
      correlationId: "corr-ks",
      sessionId: "sess-ks",
      leadId: "lead-ks",
      role: "BUYER",
      priority: "WARM",
      capturedSignals: { intent: "BUY" },
    });
    const record = domainEventToOutboxRecord(evt);
    await store.enqueueOutboxEvents([record]);

    dispatcher.dispatchEventsNonBlocking([record]);
    await dispatcher.flushPendingDispatches();

    expect(calls).toBe(0);
    const persisted = await store.getOutboxEvent(evt.eventId);
    expect(persisted?.deliveryStatus).toBe("PENDING");
    expect(persisted?.attemptCount).toBe(0);
  });
});
