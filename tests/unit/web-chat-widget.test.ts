import { describe, expect, it, vi } from "vitest";
import type { RoutingAction, TurnRequest, TurnResponse } from "@nuvortiq/shared";
import {
  ApiClientError,
  createChatState,
  renderChatWidgetHtml,
  retryFailedAttempt,
  sendChatMessage,
  type ApiClient,
} from "@nuvortiq/web";

const TIMINGS = {
  validateAndDedupeMs: 1,
  classifyMs: 2,
  retrieveAndGateMs: 2,
  scoreAndRouteMs: 1,
  draftMs: 2,
  persistAndEmitMs: 1,
  totalMs: 9,
};

function createStubClient(
  submitTurn: ApiClient["submitTurn"],
): ApiClient {
  return {
    submitTurn,
    listEscalations: vi.fn(),
    listLeads: vi.fn(),
    patchEscalation: vi.fn(),
  };
}

describe("apps/web ChatWidget & chatState (LLD §5.4, EC-06, NFR-03)", () => {
  it("generates a stable idempotencyKey per send attempt and reuses the exact key on retry", async () => {
    const sentRequests: TurnRequest[] = [];
    let attemptNum = 0;

    const client = createStubClient(async (req) => {
      sentRequests.push(req);
      attemptNum += 1;
      if (attemptNum === 1) {
        throw new ApiClientError({
          status: 503,
          code: "INTERNAL_ERROR",
          message: "Temporary upstream failure",
          correlationId: "corr-fail-1",
        });
      }
      return {
        data: {
          sessionId: req.sessionId,
          action: "ANSWER_GROUNDED",
          priority: "NURTURE",
          replyText: "Viewing hours are Tue-Sun 10 AM to 6 PM.",
          citations: [{ sourceId: "doc-viewing-hours", title: "Viewing Hours" }],
          handoffRequired: false,
          timingsMs: TIMINGS,
        },
        correlationId: "corr-ok-1",
        idempotentReplay: false,
      };
    });

    let idSeq = 0;
    const nextId = () => `fixed-${++idSeq}`;

    const initial = createChatState({
      sessionId: "sess-stable-1",
      channel: "WHATSAPP",
    });

    const failedState = await sendChatMessage(
      initial,
      client,
      "What are the viewing hours?",
      { createId: nextId },
    );

    expect(failedState.errorMessage).toContain("Temporary upstream failure");
    expect(failedState.failedAttempt).not.toBeNull();
    expect(failedState.failedAttempt?.idempotencyKey).toBe("idem-fixed-1");
    expect(failedState.failedAttempt?.sessionId).toBe("sess-stable-1");
    expect(failedState.failedAttempt?.channel).toBe("WHATSAPP");

    const retriedState = await retryFailedAttempt(failedState, client);

    expect(sentRequests).toHaveLength(2);
    expect(sentRequests[0]?.idempotencyKey).toBe("idem-fixed-1");
    expect(sentRequests[1]?.idempotencyKey).toBe("idem-fixed-1");
    expect(sentRequests[1]?.sessionId).toBe("sess-stable-1");
    expect(sentRequests[1]?.channel).toBe("WHATSAPP");
    expect(retriedState.failedAttempt).toBeNull();
    expect(retriedState.errorMessage).toBeNull();
    expect(retriedState.messages).toHaveLength(2);
  });

  it("renders all 4 routingAction badges, citations, priority indicators, and handoff notice without exposing raw PII", async () => {
    const actions: Array<{ action: RoutingAction; response: TurnResponse }> = [
      {
        action: "ANSWER_GROUNDED",
        response: {
          sessionId: "sess-ui-1",
          action: "ANSWER_GROUNDED",
          priority: "NURTURE",
          replyText:
            "Skyline Residency offers 2BHK and 3BHK units. [Sources: Skyline Residency Fact Sheet (doc-skyline)]",
          citations: [
            { sourceId: "doc-skyline", title: "Skyline Residency Fact Sheet" },
          ],
          handoffRequired: false,
          timingsMs: TIMINGS,
        },
      },
      {
        action: "QUALIFY_AND_CAPTURE",
        response: {
          sessionId: "sess-ui-1",
          action: "QUALIFY_AND_CAPTURE",
          priority: "WARM",
          replyText: "What is your preferred budget range and timeline?",
          citations: [],
          handoffRequired: false,
          timingsMs: TIMINGS,
        },
      },
      {
        action: "SAFE_DEFLECTION",
        response: {
          sessionId: "sess-ui-1",
          action: "SAFE_DEFLECTION",
          priority: "NURTURE",
          replyText: "I do not have verified current pricing for that promo.",
          citations: [],
          handoffRequired: false,
          timingsMs: TIMINGS,
        },
      },
      {
        action: "ESCALATE_TO_HUMAN",
        response: {
          sessionId: "sess-ui-1",
          action: "ESCALATE_TO_HUMAN",
          priority: "HOT",
          replyText: "A specialist will review your probate enquiry directly.",
          citations: [],
          handoffRequired: true,
          handoffBrief: {
            escalationId: "esc-ui-42",
            sessionId: "sess-ui-1",
            role: "SELLER_PROBATE",
            priority: "HOT",
            reason: "LEGAL_PROBATE_RESTRICTED",
            summary: "Visitor asked about probate title transfer.",
            capturedSignals: {
              intent: "SELL_PROBATE",
              contactProvided: true,
            },
            latestMessageContext:
              "Please call me about probate title transfer [REDACTED_PHONE]",
            status: "OPEN",
            createdAt: "2026-12-11T10:00:00.000Z",
          },
          timingsMs: TIMINGS,
        },
      },
    ];

    let idx = 0;
    const client = createStubClient(async () => ({
      data: actions[idx++]!.response,
      correlationId: `corr-${idx}`,
      idempotentReplay: false,
    }));

    let state = createChatState({ sessionId: "sess-ui-1", channel: "WEB_CHAT" });
    state = await sendChatMessage(
      state,
      client,
      "Tell me about Skyline Residency. Email me at secret.buyer@example.com or +91-9876543210",
    );
    state = await sendChatMessage(state, client, "Looking for 3BHK");
    state = await sendChatMessage(state, client, "2024 discount?");
    state = await sendChatMessage(state, client, "Probate legal transfer help");

    const html = renderChatWidgetHtml(state);

    // All 4 human-friendly routingAction badges rendered with canonical data-action attributes
    expect(html).toContain("Verified Answer");
    expect(html).toContain('data-action="ANSWER_GROUNDED"');
    expect(html).toContain("Lead Qualification");
    expect(html).toContain('data-action="QUALIFY_AND_CAPTURE"');
    expect(html).toContain("Guidance Notice");
    expect(html).toContain('data-action="SAFE_DEFLECTION"');
    expect(html).toContain("Specialist Handoff");
    expect(html).toContain('data-action="ESCALATE_TO_HUMAN"');

    // Source citations rendered cleanly in default view (inline [Sources: ...] stripped; technical ID hidden behind Diagnostics)
    expect(html).toContain('data-source-id="doc-skyline"');
    expect(html).toContain("Skyline Residency Fact Sheet");
    expect(html).not.toContain("[Sources:");
    expect(html).not.toContain('class="citation-id"');

    // Priority pills shown selectively (High Priority / Warm Lead shown, routine NURTURE omitted)
    expect(html).toContain("High Priority");
    expect(html).toContain("Warm Lead");
    expect(html).not.toContain('data-priority="NURTURE"');

    // Structured PII-safe handoff notice rendered with human-friendly labels
    expect(html).toContain("esc-ui-42");
    expect(html).toContain("Legal Probate Restricted");
    expect(html).toContain('data-reason="LEGAL_PROBATE_RESTRICTED"');
    expect(html).toContain("Protected");

    // Prototype / reference-demo footer disclaimer rendered
    expect(html).toContain('data-testid="demo-disclaimer"');
    expect(html).toContain("not a licensed brokerage");

    // Diagnostics drawer is collapsed by default (no raw IDs, replay, preset chips, or StepTimingsMs latency)
    expect(state.diagnosticsOpen).toBe(false);
    expect(html).not.toContain('data-testid="diagnostics-drawer"');
    expect(html).not.toContain("sess-ui-1");
    expect(html).not.toContain('data-testid="idempotency-key"');
    expect(html).not.toContain("Replay Last Turn");
    expect(html).not.toContain("data-sample-index");
    expect(html).not.toContain('data-testid="turn-latency"');
    expect(html).not.toContain("9.0 ms");

    // Empty visitor state hides scenario preset chips and session divider by default
    const emptyHtml = renderChatWidgetHtml(createChatState({ sessionId: "sess-empty-1" }));
    expect(emptyHtml).not.toContain("data-sample-index");
    expect(emptyHtml).not.toContain("sess-empty-1");
    expect(emptyHtml).not.toContain("session-divider");
    expect(emptyHtml).toContain("not a licensed brokerage");

    // When Diagnostics drawer is opened, scenarios, raw IDs, citation IDs, replay, and StepTimingsMs latency appear
    const openHtml = renderChatWidgetHtml({ ...state, diagnosticsOpen: true });
    expect(openHtml).toContain('data-testid="diagnostics-drawer"');
    expect(openHtml).toContain('class="citation-id"');
    expect(openHtml).toContain("sess-ui-1");
    expect(openHtml).toContain('data-testid="idempotency-key"');
    expect(openHtml).toContain("Replay Last Turn");
    expect(openHtml).toContain("Grounded FAQ (Skyline Amenities)");
    expect(openHtml).toContain('data-testid="turn-latency"');
    expect(openHtml).toContain("9.0 ms");
    expect(openHtml).toContain("Validate &amp; Dedupe");

    // Raw contact PII must NEVER appear in rendered HTML (closed or open)
    expect(html).not.toContain("secret.buyer@example.com");
    expect(html).not.toContain("+91-9876543210");
    expect(openHtml).not.toContain("secret.buyer@example.com");
    expect(openHtml).not.toContain("+91-9876543210");
  });

  it("preserves composer draftMessage when Demo & Diagnostics drawer is toggled closed", () => {
    const draft = "What amenities and unit types does Skyline Residency offer?";
    const stateWithDraft = {
      ...createChatState({ sessionId: "sess-draft-1", diagnosticsOpen: true }),
      draftMessage: draft,
    };

    const openHtml = renderChatWidgetHtml(stateWithDraft);
    expect(openHtml).toContain(draft);

    const closedHtml = renderChatWidgetHtml({
      ...stateWithDraft,
      diagnosticsOpen: false,
    });
    expect(closedHtml).not.toContain('data-testid="diagnostics-drawer"');
    expect(closedHtml).toContain(draft);
  });
});
