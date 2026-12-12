import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MemoryStore,
  createApiApp,
  createStaticOperatorTokenVerifier,
} from "@nuvortiq/api";
import {
  createApiClient,
  createChatState,
  createOperatorQueueState,
  loadOperatorQueue,
  replayLastSuccessfulAttempt,
  sendChatMessage,
  updateOperatorEscalation,
} from "@nuvortiq/web";

describe("apps/web <-> apps/api HTTP end-to-end integration", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const store = new MemoryStore({
      initialDocuments: [
        {
          sourceId: "doc-skyline-residency",
          title: "Skyline Residency — Approved Project Fact Sheet",
          content:
            "Skyline Residency offers 2BHK and 3BHK modern residences in Whitefield with landscaped courtyard gardens, EV charging bays, and 24/7 security.",
          approved: true,
          expiresAt: "2028-12-31T23:59:59.000Z",
          tags: ["skyline", "residency", "amenities", "whitefield", "2bhk", "3bhk"],
        },
      ],
    });

    const app = createApiApp({
      store,
      corsOrigin: "*",
      enableWebhookDispatch: false,
      verifyOperatorToken: createStaticOperatorTokenVerifier({
        "agent-secret-token": { actorId: "agent-e2e", role: "AGENT" },
        "viewer-secret-token": { actorId: "viewer-e2e", role: "VIEWER" },
      }),
    });

    server = app.createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("drives grounded FAQ, idempotent replay, escalation handoff, operator 401/403, and PATCH over live HTTP", async () => {
    const client = createApiClient({ baseUrl });

    // 1. Visitor grounded FAQ turn
    let chat = createChatState({ sessionId: "sess-web-e2e-1", channel: "WEB_CHAT" });
    chat = await sendChatMessage(
      chat,
      client,
      "What amenities does Skyline Residency offer?",
    );
    expect(chat.errorMessage).toBeNull();
    expect(chat.latestAction).toBe("ANSWER_GROUNDED");
    expect(chat.messages[1]?.citations?.[0]?.sourceId).toBe("doc-skyline-residency");

    // 2. Idempotent replay reuses the exact same idempotencyKey
    const replayedChat = await replayLastSuccessfulAttempt(chat, client);
    expect(replayedChat.messages.at(-1)?.idempotentReplay).toBe(true);

    // 3. Escalation turn creates a structured handoffBrief
    const escalatedChat = await sendChatMessage(
      replayedChat,
      client,
      "I inherited a property in probate and need legal title advice. Email me at owner@example.com",
    );
    expect(escalatedChat.latestAction).toBe("ESCALATE_TO_HUMAN");
    expect(escalatedChat.handoffRequired).toBe(true);
    const escalationId = escalatedChat.messages.at(-1)?.handoffBrief?.escalationId;
    expect(escalationId).toBeTruthy();

    // 4. Operator auth: 401 without token & 403 with VIEWER token
    const unauthQueue = await loadOperatorQueue(
      createOperatorQueueState({ authToken: "" }),
      client,
    );
    expect(unauthQueue.authError?.kind).toBe("UNAUTHORIZED");
    expect(unauthQueue.escalations).toEqual([]);

    const forbiddenQueue = await loadOperatorQueue(
      createOperatorQueueState({ authToken: "viewer-secret-token" }),
      client,
    );
    expect(forbiddenQueue.authError?.kind).toBe("FORBIDDEN");
    expect(forbiddenQueue.escalations).toEqual([]);

    // 5. Authorized AGENT loads queue and resolves escalation via PATCH
    const agentQueue = await loadOperatorQueue(
      createOperatorQueueState({ authToken: "agent-secret-token" }),
      client,
    );
    expect(agentQueue.authError).toBeNull();
    expect(
      agentQueue.escalations.some((item) => item.escalationId === escalationId),
    ).toBe(true);

    const patchedQueue = await updateOperatorEscalation(
      agentQueue,
      client,
      escalationId!,
      { status: "RESOLVED", note: "Specialist contacted visitor" },
    );
    expect(patchedQueue.actionError).toBeNull();
    const updatedItem = patchedQueue.escalations.find(
      (item) => item.escalationId === escalationId,
    );
    expect(updatedItem?.status).toBe("RESOLVED");
    expect(updatedItem?.assignedTo).toBe("agent-e2e");
  });
});
