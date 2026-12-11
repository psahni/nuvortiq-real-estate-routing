import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  MemoryStore,
  createApiApp,
  createStaticOperatorTokenVerifier,
} from "@nuvortiq/api";

const FIXED_NOW = new Date("2026-12-11T12:00:00.000Z");

describe("Protected Operator Endpoints integration (Task 5 / T-13 / AC-08 / EC-08)", () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server!.close((err) => (err ? reject(err) : resolve()));
      });
      server = undefined;
    }
  });

  it("AC-08: rejects 401/403 without leaking data, logs auth.denied, and allows AGENT to view & override escalations with operator.override_recorded", async () => {
    const store = new MemoryStore();
    const app = createApiApp({
      store,
      nowDate: () => FIXED_NOW,
      verifyOperatorToken: createStaticOperatorTokenVerifier({
        "agent-secret-token": { actorId: "agent-007", role: "AGENT" },
        "visitor-token": { actorId: "visitor-1", role: "VISITOR" },
      }),
    });

    server = app.createServer();
    await new Promise<void>((resolve) => {
      server!.listen(0, "127.0.0.1", () => resolve());
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Seed an escalation + lead with raw contact via POST /api/v1/turns
    const turnRes = await fetch(`${baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "sess-op-1",
        idempotencyKey: "idem-op-1",
        message:
          "We need legal advice on probate sale. Contact me at owner@example.com.",
        channel: "WEB_CHAT",
      }),
    });
    expect(turnRes.status).toBe(200);
    const turnBody = await turnRes.json();
    const escalationId: string = turnBody.handoffBrief.escalationId;

    // 1. Unauthenticated -> 401 UNAUTHORIZED
    const unauth = await fetch(`${baseUrl}/api/v1/operator/escalations`);
    expect(unauth.status).toBe(401);
    const unauthText = await unauth.text();
    expect(unauthText).not.toContain(escalationId);
    expect(unauthText).not.toContain("owner@example.com");

    // 2. Non-operator role -> 403 FORBIDDEN
    const forbidden = await fetch(`${baseUrl}/api/v1/operator/leads`, {
      headers: {
        authorization: "Bearer visitor-token",
        "x-operator-role": "ADMIN", // ignored client header
      },
    });
    expect(forbidden.status).toBe(403);
    const forbiddenText = await forbidden.text();
    expect(forbiddenText).not.toContain("sess-op-1");

    const authDeniedAudits = await store.listAuditLogs({
      eventType: "auth.denied",
    });
    expect(authDeniedAudits).toHaveLength(2);

    // 3. Authorized AGENT lists escalations and leads (no raw contactValue)
    const listEsc = await fetch(`${baseUrl}/api/v1/operator/escalations?status=OPEN`, {
      headers: { authorization: "Bearer agent-secret-token" },
    });
    expect(listEsc.status).toBe(200);
    const escBody = await listEsc.json();
    expect(escBody.items).toHaveLength(1);
    expect(escBody.items[0].escalationId).toBe(escalationId);

    const listLeads = await fetch(`${baseUrl}/api/v1/operator/leads`, {
      headers: { authorization: "Bearer agent-secret-token" },
    });
    expect(listLeads.status).toBe(200);
    const leadsBody = await listLeads.json();
    expect(leadsBody.items).toHaveLength(1);
    expect(leadsBody.items[0].contactProvided).toBe(true);
    expect("contactValue" in leadsBody.items[0]).toBe(false);
    expect(JSON.stringify(leadsBody)).not.toContain("owner@example.com");

    // 4. Authorized AGENT patches escalation -> operator.override_recorded
    const patchRes = await fetch(
      `${baseUrl}/api/v1/operator/escalations/${encodeURIComponent(escalationId)}`,
      {
        method: "PATCH",
        headers: {
          authorization: "Bearer agent-secret-token",
          "content-type": "application/json",
          "x-correlation-id": "corr-patch-1",
        },
        body: JSON.stringify({
          status: "CLAIMED",
          priorityOverride: "HOT",
          note: "Specialist callback scheduled for owner@example.com",
        }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.status).toBe("CLAIMED");
    expect(patched.priority).toBe("HOT");
    expect(patched.assignedTo).toBe("agent-007");

    const overrideAudits = await store.listAuditLogs({
      eventType: "operator.override_recorded",
    });
    expect(overrideAudits).toHaveLength(1);
    expect(overrideAudits[0]?.actor).toBe("agent-007");
    expect(JSON.stringify(overrideAudits[0])).not.toContain("owner@example.com");
    expect(JSON.stringify(overrideAudits[0])).toContain("[REDACTED_EMAIL]");
  });
});
