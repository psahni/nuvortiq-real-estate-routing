import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MemoryStore,
  POSTGRES_SCHEMA_DDL,
  leadRecordToSignals,
  toLeadSummary,
} from "@nuvortiq/api";

describe("Store repository & PII isolation (T-10)", () => {
  it("isolates raw contact exclusively in leads.contact_value and omits it from LeadSummary and QualificationSignals", async () => {
    const store = new MemoryStore();
    const now = "2026-12-11T10:00:00.000Z";

    await store.upsertLead({
      leadId: "lead-1",
      sessionId: "sess-1",
      intent: "BUY",
      budgetRange: "$500k-$750k",
      areaOrType: "Downtown 2BR",
      timeline: "2 months",
      contactValue: "buyer.secret@example.com / +1-415-555-0199",
      contactProvided: true,
      priority: "HOT",
      updatedAt: now,
    });

    const persisted = await store.getLeadBySessionId("sess-1");
    expect(persisted?.contactValue).toBe(
      "buyer.secret@example.com / +1-415-555-0199",
    );
    expect(persisted?.contactProvided).toBe(true);

    const signals = leadRecordToSignals(persisted);
    expect(signals).toEqual({
      intent: "BUY",
      budgetRange: "$500k-$750k",
      areaOrType: "Downtown 2BR",
      timeline: "2 months",
      contactProvided: true,
    });
    expect(JSON.stringify(signals)).not.toContain("buyer.secret@example.com");
    expect(JSON.stringify(signals)).not.toContain("415-555-0199");

    const leads = await store.listLeads({ priority: "HOT" });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toEqual(toLeadSummary(persisted!));
    expect("contactValue" in leads[0]!).toBe(false);
    expect(JSON.stringify(leads)).not.toContain("buyer.secret@example.com");
  });

  it("enforces uniqueness on outbox eventId and rolls back commitTurnTransaction cleanly on duplicate eventId", async () => {
    const store = new MemoryStore();
    const now = "2026-12-11T10:00:00.000Z";
    const dupEventId = randomUUID();

    await store.enqueueOutboxEvents([
      {
        eventId: dupEventId,
        eventName: "query.escalated",
        schemaVersion: "1.0",
        correlationId: "corr-1",
        sessionId: "sess-existing",
        payload: { reason: "test" },
        deliveryStatus: "PENDING",
        attemptCount: 0,
        createdAt: now,
      },
    ]);

    await expect(
      store.commitTurnTransaction({
        session: {
          sessionId: "sess-atomic-fail",
          channel: "WEB_CHAT",
          role: "BUYER",
          turnCount: 1,
          status: "ACTIVE",
          createdAt: now,
          updatedAt: now,
        },
        lead: {
          leadId: "lead-atomic-fail",
          sessionId: "sess-atomic-fail",
          contactProvided: false,
          priority: "NURTURE",
          updatedAt: now,
        },
        outboxEvents: [
          {
            eventId: dupEventId,
            eventName: "query.escalated",
            schemaVersion: "1.0",
            correlationId: "corr-2",
            sessionId: "sess-atomic-fail",
            payload: { reason: "dup" },
            deliveryStatus: "PENDING",
            attemptCount: 0,
            createdAt: now,
          },
        ],
        auditLogs: [],
      }),
    ).rejects.toThrow(/Duplicate outbox eventId/);

    // Atomic rollback: neither session nor lead was written
    expect(await store.getSession("sess-atomic-fail")).toBeNull();
    expect(await store.getLeadBySessionId("sess-atomic-fail")).toBeNull();
  });

  it("filters approved_documents strictly to approved === true && expiresAt > nowIso", async () => {
    const store = new MemoryStore({
      initialDocuments: [
        {
          sourceId: "doc-fresh",
          title: "Riverside HOA Fees",
          content: "Monthly HOA fees at Riverside are $350 including water.",
          approved: true,
          expiresAt: "2027-01-01T00:00:00.000Z",
          tags: ["hoa", "riverside"],
        },
        {
          sourceId: "doc-expired",
          title: "Old Riverside HOA Fees",
          content: "Monthly HOA fees at Riverside were $290.",
          approved: true,
          expiresAt: "2026-01-01T00:00:00.000Z",
          tags: ["hoa", "riverside"],
        },
        {
          sourceId: "doc-unapproved",
          title: "Draft Riverside HOA Fees",
          content: "Draft HOA fees at Riverside $400.",
          approved: false,
          expiresAt: "2027-01-01T00:00:00.000Z",
          tags: ["hoa", "riverside"],
        },
      ],
    });

    const docs = await store.searchApprovedDocuments({
      query: "Riverside HOA fees",
      nowIso: "2026-12-11T10:00:00.000Z",
      limit: 5,
    });

    expect(docs.map((d) => d.sourceId)).toEqual(["doc-fresh"]);
  });

  it("defines idempotent Postgres DDL for all 7 tables and GIN full-text index", () => {
    for (const table of [
      "sessions",
      "leads",
      "escalations",
      "idempotency_keys",
      "event_outbox",
      "audit_logs",
      "approved_documents",
    ]) {
      expect(POSTGRES_SCHEMA_DDL).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    expect(POSTGRES_SCHEMA_DDL).toContain("USING GIN (to_tsvector");
  });
});
