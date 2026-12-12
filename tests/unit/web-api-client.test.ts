import { describe, expect, it, vi } from "vitest";
import type { HandoffBrief, LeadSummary, TurnResponse } from "@nuvortiq/shared";
import { ApiClientError, createApiClient } from "@nuvortiq/web";

const SAMPLE_TIMINGS = {
  validateAndDedupeMs: 1.2,
  classifyMs: 4.5,
  retrieveAndGateMs: 3.1,
  scoreAndRouteMs: 0.8,
  draftMs: 2.0,
  persistAndEmitMs: 1.4,
  totalMs: 13.0,
};

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

describe("apps/web apiClient (LLD §5.4)", () => {
  it("submits POST /api/v1/turns with x-correlation-id and detects x-idempotent-replay", async () => {
    const turnResponse: TurnResponse = {
      sessionId: "sess-1",
      action: "ANSWER_GROUNDED",
      priority: "NURTURE",
      replyText: "Viewings are open Tuesday to Sunday, 10 AM to 6 PM.",
      citations: [{ sourceId: "doc-viewing-hours", title: "Viewing Hours" }],
      handoffRequired: false,
      timingsMs: SAMPLE_TIMINGS,
    };

    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(turnResponse, 200, {
        "x-correlation-id": "corr-server-1",
        "x-idempotent-replay": "true",
      }),
    );

    const client = createApiClient({
      baseUrl: "http://127.0.0.1:3001/",
      fetchImpl: fetchMock,
      createCorrelationId: () => "corr-client-1",
    });

    const result = await client.submitTurn({
      sessionId: "sess-1",
      idempotencyKey: "idem-1",
      channel: "WEB_CHAT",
      message: "What are the viewing hours?",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3001/api/v1/turns");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-correlation-id"]).toBe(
      "corr-client-1",
    );
    expect(result.correlationId).toBe("corr-server-1");
    expect(result.idempotentReplay).toBe(true);
    expect(result.data.action).toBe("ANSWER_GROUNDED");
  });

  it("rejects invalid TurnRequest client-side with VALIDATION_ERROR without calling fetch", async () => {
    const fetchMock = vi.fn();
    const client = createApiClient({ fetchImpl: fetchMock });

    await expect(
      client.submitTurn({
        sessionId: "sess-1",
        idempotencyKey: "idem-1",
        channel: "WEB_CHAT",
        message: "   ",
      }),
    ).rejects.toMatchObject({
      name: "ApiClientError",
      status: 400,
      code: "VALIDATION_ERROR",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps 401 UNAUTHORIZED and 403 FORBIDDEN on operator endpoints cleanly", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "Missing or invalid operator credentials",
              correlationId: "corr-401",
            },
          },
          401,
          { "x-correlation-id": "corr-401" },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: "FORBIDDEN",
              message: "Insufficient operator role",
              correlationId: "corr-403",
            },
          },
          403,
          { "x-correlation-id": "corr-403" },
        ),
      );

    const client = createApiClient({ fetchImpl: fetchMock });

    await expect(client.listEscalations("")).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
      correlationId: "corr-401",
    });

    await expect(client.listLeads("viewer-token")).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
      correlationId: "corr-403",
    });
  });

  it("lists escalations/leads with Bearer auth and patches escalation status", async () => {
    const brief: HandoffBrief = {
      escalationId: "esc-1",
      sessionId: "sess-9",
      role: "SELLER_PROBATE",
      priority: "WARM",
      reason: "LEGAL_PROBATE_RESTRICTED",
      summary: "Probate title transfer question escalated to specialist.",
      capturedSignals: { intent: "SELL_PROBATE", contactProvided: true },
      latestMessageContext: "Inherited property in probate [REDACTED_EMAIL]",
      status: "OPEN",
      createdAt: "2026-12-11T10:00:00.000Z",
    };
    const lead: LeadSummary = {
      leadId: "lead-1",
      sessionId: "sess-9",
      intent: "BUY",
      budgetRange: "1.8 Cr",
      areaOrType: "3BHK Whitefield",
      timeline: "2 months",
      contactProvided: true,
      priority: "HOT",
      updatedAt: "2026-12-11T10:05:00.000Z",
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ items: [brief], correlationId: "corr-e1" }, 200, {
          "x-correlation-id": "corr-e1",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ items: [lead], correlationId: "corr-l1" }, 200, {
          "x-correlation-id": "corr-l1",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { ...brief, status: "RESOLVED", assignedTo: "agent-1" },
          200,
          { "x-correlation-id": "corr-p1" },
        ),
      );

    const client = createApiClient({ fetchImpl: fetchMock });

    const escRes = await client.listEscalations("dev-agent-token", {
      status: "OPEN",
      priority: "WARM",
    });
    expect(escRes.data.items).toHaveLength(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/v1/operator/escalations?status=OPEN&priority=WARM",
    );
    expect(
      (fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>)
        .authorization,
    ).toBe("Bearer dev-agent-token");

    const leadsRes = await client.listLeads("dev-agent-token", {
      priority: "HOT",
    });
    expect(leadsRes.data.items).toHaveLength(1);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/v1/operator/leads?priority=HOT",
    );

    const patchRes = await client.patchEscalation("dev-agent-token", "esc-1", {
      status: "RESOLVED",
      note: "Handled with specialist",
    });
    expect(patchRes.data.status).toBe("RESOLVED");
    expect(patchRes.data.assignedTo).toBe("agent-1");
  });

  it("wraps fetch rejections in ApiClientError(NETWORK_ERROR)", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const client = createApiClient({ fetchImpl: fetchMock });

    try {
      await client.listEscalations("dev-agent-token");
      expect.unreachable("Should have thrown ApiClientError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiClientError);
      expect((err as ApiClientError).code).toBe("NETWORK_ERROR");
    }
  });
});
