import { describe, expect, it, vi } from "vitest";
import type { HandoffBrief, LeadSummary } from "@nuvortiq/shared";
import {
  ApiClientError,
  createOperatorQueueState,
  loadOperatorQueue,
  renderOperatorQueueHtml,
  updateOperatorEscalation,
  type ApiClient,
} from "@nuvortiq/web";

const SAMPLE_BRIEF: HandoffBrief = {
  escalationId: "esc-100",
  sessionId: "sess-55",
  role: "BUYER",
  priority: "HOT",
  reason: "VIEWING_REQUESTED",
  summary: "High-intent buyer requested weekend tour of Skyline Residency.",
  capturedSignals: {
    intent: "BUY",
    budgetRange: "1.8 Cr",
    areaOrType: "3BHK Whitefield",
    timeline: "2 months",
    contactProvided: true,
  },
  latestMessageContext: "Book viewing this Saturday [REDACTED_EMAIL]",
  status: "OPEN",
  createdAt: "2026-12-11T10:00:00.000Z",
};

const SAMPLE_LEAD: LeadSummary = {
  leadId: "lead-200",
  sessionId: "sess-55",
  intent: "BUY",
  budgetRange: "1.8 Cr",
  areaOrType: "3BHK Whitefield",
  timeline: "2 months",
  contactProvided: true,
  priority: "HOT",
  updatedAt: "2026-12-11T10:00:00.000Z",
};

describe("apps/web OperatorQueueView & operatorState (LLD §5.4, EC-08, AC-08)", () => {
  it("handles 401 UNAUTHORIZED and 403 FORBIDDEN cleanly and clears queue data", async () => {
    const client401: ApiClient = {
      submitTurn: vi.fn(),
      listEscalations: vi.fn().mockRejectedValue(
        new ApiClientError({
          status: 401,
          code: "UNAUTHORIZED",
          message: "Missing token",
          correlationId: "corr-401",
        }),
      ),
      listLeads: vi.fn().mockRejectedValue(
        new ApiClientError({
          status: 401,
          code: "UNAUTHORIZED",
          message: "Missing token",
          correlationId: "corr-401",
        }),
      ),
      patchEscalation: vi.fn(),
    };

    const preloaded = {
      ...createOperatorQueueState({ authToken: "" }),
      escalations: [SAMPLE_BRIEF],
      leads: [SAMPLE_LEAD],
    };

    const unauthState = await loadOperatorQueue(preloaded, client401);
    expect(unauthState.escalations).toEqual([]);
    expect(unauthState.leads).toEqual([]);
    expect(unauthState.authError?.kind).toBe("UNAUTHORIZED");
    const unauthHtml = renderOperatorQueueHtml(unauthState);
    expect(unauthHtml).toContain("Unauthorized (401)");
    expect(unauthHtml).not.toContain("esc-100");
    expect(unauthHtml).not.toContain("lead-200");

    const client403: ApiClient = {
      submitTurn: vi.fn(),
      listEscalations: vi.fn().mockRejectedValue(
        new ApiClientError({
          status: 403,
          code: "FORBIDDEN",
          message: "Insufficient role",
          correlationId: "corr-403",
        }),
      ),
      listLeads: vi.fn().mockRejectedValue(
        new ApiClientError({
          status: 403,
          code: "FORBIDDEN",
          message: "Insufficient role",
          correlationId: "corr-403",
        }),
      ),
      patchEscalation: vi.fn(),
    };

    const forbiddenState = await loadOperatorQueue(
      createOperatorQueueState({ authToken: "dev-viewer-token" }),
      client403,
    );
    expect(forbiddenState.authError?.kind).toBe("FORBIDDEN");
    const forbiddenHtml = renderOperatorQueueHtml(forbiddenState);
    expect(forbiddenHtml).toContain("Forbidden (403)");
    expect(forbiddenHtml).toContain("AGENT or ADMIN");
  });

  it("displays escalations (handoffBrief) and leads, and updates escalation status via PATCH", async () => {
    const client: ApiClient = {
      submitTurn: vi.fn(),
      listEscalations: vi.fn().mockResolvedValue({
        data: { items: [SAMPLE_BRIEF], correlationId: "corr-1" },
        correlationId: "corr-1",
      }),
      listLeads: vi.fn().mockResolvedValue({
        data: { items: [SAMPLE_LEAD], correlationId: "corr-1" },
        correlationId: "corr-1",
      }),
      patchEscalation: vi.fn().mockResolvedValue({
        data: {
          ...SAMPLE_BRIEF,
          status: "CLAIMED",
          assignedTo: "agent-dev-1",
        },
        correlationId: "corr-2",
      }),
    };

    const initial = createOperatorQueueState({ authToken: "dev-agent-token" });
    const loaded = await loadOperatorQueue(initial, client);

    expect(loaded.authError).toBeNull();
    expect(loaded.escalations).toHaveLength(1);
    expect(loaded.leads).toHaveLength(1);

    const loadedHtml = renderOperatorQueueHtml(loaded);
    expect(loadedHtml).toContain('data-testid="escalation-card"');
    expect(loadedHtml).toContain("esc-100");
    expect(loadedHtml).toContain("Viewing Requested");
    expect(loadedHtml).toContain("High Priority");
    expect(loadedHtml).toContain("Open");
    expect(loadedHtml).toContain('data-testid="lead-card"');
    expect(loadedHtml).toContain("lead-200");
    expect(loadedHtml).toContain("Protected");

    const updated = await updateOperatorEscalation(loaded, client, "esc-100", {
      status: "CLAIMED",
    });

    expect(updated.escalations[0]?.status).toBe("CLAIMED");
    expect(updated.escalations[0]?.assignedTo).toBe("agent-dev-1");
    expect(updated.feedbackMessage).toContain("CLAIMED");

    const updatedHtml = renderOperatorQueueHtml(updated);
    expect(updatedHtml).toContain("Claimed");
    expect(updatedHtml).toContain('data-status="CLAIMED"');
    expect(updatedHtml).toContain("agent-dev-1");
  });
});
