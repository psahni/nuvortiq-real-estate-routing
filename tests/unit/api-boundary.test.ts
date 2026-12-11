import { describe, expect, it, vi } from "vitest";
import type { TurnRequest, TurnResponse } from "@nuvortiq/shared";
import {
  InMemoryIdempotencyStore,
  acquireIdempotencyLock,
  validateTurnRequest,
  type ValidationLogEvent,
} from "@nuvortiq/api";

const VALID_REQUEST: TurnRequest = {
  sessionId: "sess-101",
  idempotencyKey: "idem-202",
  message: "What is the RERA registration status of Project Horizon?",
  channel: "WEB_CHAT",
};

const SAMPLE_RESPONSE: TurnResponse = {
  sessionId: "sess-101",
  action: "ANSWER_GROUNDED",
  priority: "NURTURE",
  replyText: "Project Horizon is RERA-registered under ID P51900012345.",
  citations: [{ sourceId: "doc-rera-01", title: "Project Horizon Fact Sheet" }],
  handoffRequired: false,
  timingsMs: {
    validateAndDedupeMs: 1.1,
    classifyMs: 25.0,
    retrieveAndGateMs: 8.4,
    scoreAndRouteMs: 0.7,
    draftMs: 42.3,
    persistAndEmitMs: 4.5,
    totalMs: 82.0,
  },
};

describe("validateTurnRequest (T-03, EC-05, AC-05)", () => {
  it("accepts valid payloads, trims fields, propagates x-correlation-id, and measures durationMs", () => {
    const logs: ValidationLogEvent[] = [];
    const result = validateTurnRequest(
      {
        sessionId: "  sess-101  ",
        idempotencyKey: "  idem-202  ",
        message: "  Interested in 3BR homes  ",
        channel: "WEB_CHAT",
      },
      {
        headers: { "X-Correlation-Id": "corr-abc-123" },
        onLog: (event) => logs.push(event),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.correlationId).toBe("corr-abc-123");
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.data).toEqual({
      sessionId: "sess-101",
      idempotencyKey: "idem-202",
      message: "Interested in 3BR homes",
      channel: "WEB_CHAT",
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.status).toBe("OK");
  });

  it("rejects empty, whitespace-only, oversized, missing key, and malformed payloads with 400 VALIDATION_ERROR", () => {
    const invalidPayloads: unknown[] = [
      null,
      {},
      { ...VALID_REQUEST, message: "   \n\t  " },
      { ...VALID_REQUEST, message: "x".repeat(2001) },
      { ...VALID_REQUEST, sessionId: "" },
      { ...VALID_REQUEST, idempotencyKey: "   " },
      { ...VALID_REQUEST, channel: "SMS" },
      { ...VALID_REQUEST, extraField: "not-allowed" },
    ];

    for (const payload of invalidPayloads) {
      const result = validateTurnRequest(payload);
      expect(result.ok).toBe(false);
      if (result.ok) continue;

      expect(result.statusCode).toBe(400);
      expect(result.errorResponse.error.code).toBe("VALIDATION_ERROR");
      expect(result.errorResponse.error.correlationId).toBe(result.correlationId);
      expect(result.errorResponse.error.details?.length).toBeGreaterThan(0);
    }
  });

  it("redacts raw PII from correlation headers and validation logs (NFR-03)", () => {
    const logs: ValidationLogEvent[] = [];
    const result = validateTurnRequest(
      {
        sessionId: "sess-1",
        idempotencyKey: "idem-1",
        message: "",
        channel: "WEB_CHAT",
      },
      {
        headers: { "x-correlation-id": "buyer@example.com-+91-9876543210" },
        onLog: (event) => logs.push(event),
      },
    );

    expect(result.ok).toBe(false);
    const serialized = JSON.stringify({ result, logs });
    expect(serialized).not.toContain("buyer@example.com");
    expect(serialized).not.toContain("9876543210");
  });
});

describe("acquireIdempotencyLock (T-03, EC-06, AC-06)", () => {
  it("acquires once and replays cached TurnResponse with x-idempotent-replay header", async () => {
    const store = new InMemoryIdempotencyStore();

    const first = await acquireIdempotencyLock(VALID_REQUEST, store);
    expect(first.status).toBe("ACQUIRED");
    if (first.status !== "ACQUIRED") return;

    await first.complete(SAMPLE_RESPONSE);

    const replay = await acquireIdempotencyLock(VALID_REQUEST, store);
    expect(replay.status).toBe("REPLAY");
    if (replay.status !== "REPLAY") return;

    expect(replay.headers["x-idempotent-replay"]).toBe("true");
    expect(replay.response).toEqual(SAMPLE_RESPONSE);
    expect(store.size()).toBe(1);
  });

  it("scopes locks by idempotencyKey + sessionId so different sessions do not collide", async () => {
    const store = new InMemoryIdempotencyStore();

    const lockA = await acquireIdempotencyLock(VALID_REQUEST, store);
    expect(lockA.status).toBe("ACQUIRED");
    if (lockA.status === "ACQUIRED") {
      await lockA.complete(SAMPLE_RESPONSE);
    }

    const otherSessionRequest: TurnRequest = {
      ...VALID_REQUEST,
      sessionId: "sess-999",
    };
    const lockB = await acquireIdempotencyLock(otherSessionRequest, store);
    expect(lockB.status).toBe("ACQUIRED");
    if (lockB.status === "ACQUIRED") {
      await lockB.complete({ ...SAMPLE_RESPONSE, sessionId: "sess-999" });
    }

    expect(store.size()).toBe(2);
  });

  it("coalesces concurrent duplicate requests so AI/state work executes exactly once", async () => {
    const store = new InMemoryIdempotencyStore();
    const executeWork = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return SAMPLE_RESPONSE;
    });

    const runTurn = async () => {
      const lock = await acquireIdempotencyLock(VALID_REQUEST, store);
      if (lock.status === "REPLAY") {
        return { replayed: true, response: lock.response };
      }
      try {
        const response = await executeWork();
        await lock.complete(response);
        return { replayed: false, response };
      } catch (error) {
        await lock.release();
        throw error;
      }
    };

    const results = await Promise.all([
      runTurn(),
      runTurn(),
      runTurn(),
      runTurn(),
      runTurn(),
    ]);

    expect(executeWork).toHaveBeenCalledTimes(1);
    const leaders = results.filter((r) => !r.replayed);
    const replays = results.filter((r) => r.replayed);
    expect(leaders).toHaveLength(1);
    expect(replays).toHaveLength(4);
    for (const r of results) {
      expect(r.response).toEqual(SAMPLE_RESPONSE);
    }
  });

  it("releases lock cleanly on leader failure so a retry can proceed", async () => {
    const store = new InMemoryIdempotencyStore();

    const first = await acquireIdempotencyLock(VALID_REQUEST, store);
    expect(first.status).toBe("ACQUIRED");
    if (first.status !== "ACQUIRED") return;

    await first.release();

    const retry = await acquireIdempotencyLock(VALID_REQUEST, store);
    expect(retry.status).toBe("ACQUIRED");
    if (retry.status === "ACQUIRED") {
      await retry.complete(SAMPLE_RESPONSE);
    }

    const afterRetry = await acquireIdempotencyLock(VALID_REQUEST, store);
    expect(afterRetry.status).toBe("REPLAY");
  });
});
