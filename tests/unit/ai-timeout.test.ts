import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LLM_TIMEOUT_MS,
  RETRIEVAL_TIMEOUT_MS,
  clampTimeoutMs,
  classifyTurn,
  draftReply,
  retrieveApprovedSources,
  type AiLogEvent,
  type DocumentSearchReader,
  type LlmProviderAdapter,
} from "@nuvortiq/ai";

describe("apps/ai timeout, retry & safe error mapping (T-05, EC-07, AC-07)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("clamps requested timeouts to hard LLD caps (4000ms LLM / 500ms retrieval)", () => {
    expect(clampTimeoutMs(9000, LLM_TIMEOUT_MS)).toBe(4000);
    expect(clampTimeoutMs(undefined, LLM_TIMEOUT_MS)).toBe(4000);
    expect(clampTimeoutMs(-10, LLM_TIMEOUT_MS)).toBe(4000);
    expect(clampTimeoutMs(2500, LLM_TIMEOUT_MS)).toBe(2500);

    expect(clampTimeoutMs(1500, RETRIEVAL_TIMEOUT_MS)).toBe(500);
    expect(clampTimeoutMs(300, RETRIEVAL_TIMEOUT_MS)).toBe(300);
  });

  it("enforces the 4000ms hard timeout cap on classifyTurn and returns AI_TIMEOUT without retries", async () => {
    vi.useFakeTimers();
    const logs: AiLogEvent[] = [];
    let calls = 0;

    const hangingAdapter: LlmProviderAdapter = {
      async classifyTurn() {
        calls += 1;
        return new Promise(() => {
          // Intentionally never resolves
        });
      },
      async draftReply() {
        return { replyText: "unused" };
      },
    };

    const promise = classifyTurn(
      {
        message: "Looking to buy a 3BHK",
        correlationId: "corr-timeout-classify",
      },
      {
        llmAdapter: hangingAdapter,
        llmTimeoutMs: 10_000, // Must be clamped to 4000ms
        onLog: (e) => logs.push(e),
      },
    );

    await vi.advanceTimersByTimeAsync(4000);
    const result = await promise;

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(calls).toBe(1);
    expect(result.attempts).toBe(1);
    expect(result.error.code).toBe("AI_TIMEOUT");
    expect(result.error.retryable).toBe(false);
    expect(result.classifyMs).toBeGreaterThanOrEqual(0);
    expect(result.durationMs).toBe(result.classifyMs);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.status).toBe("ERROR");
    expect(logs[0]?.errorCode).toBe("AI_TIMEOUT");
  });

  it("enforces the 4000ms hard timeout cap on draftReply", async () => {
    vi.useFakeTimers();

    const hangingAdapter: LlmProviderAdapter = {
      async classifyTurn() {
        throw new Error("unused");
      },
      async draftReply() {
        return new Promise(() => {
          // Intentionally never resolves
        });
      },
    };

    const promise = draftReply(
      {
        action: "SAFE_DEFLECTION",
        role: "GENERAL_FAQ",
        message: "Tell me something unverified",
        citations: [],
        missingFields: [],
        correlationId: "corr-timeout-draft",
      },
      {
        llmAdapter: hangingAdapter,
      },
    );

    await vi.advanceTimersByTimeAsync(4000);
    const result = await promise;

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.error.code).toBe("AI_TIMEOUT");
    expect(result.attempts).toBe(1);
    expect(result.draftMs).toBeGreaterThanOrEqual(0);
  });

  it("enforces the 500ms hard timeout cap on retrieveApprovedSources with zero retries", async () => {
    vi.useFakeTimers();
    const logs: AiLogEvent[] = [];
    let calls = 0;

    const slowReader: DocumentSearchReader = {
      async searchApprovedDocuments() {
        calls += 1;
        return new Promise(() => {
          // Intentionally never resolves
        });
      },
    };

    const promise = retrieveApprovedSources(
      {
        query: "RERA registration",
        nowIso: "2026-12-11T00:00:00Z",
        correlationId: "corr-timeout-retrieve",
      },
      {
        documentReader: slowReader,
        retrievalTimeoutMs: 2000, // Must be clamped to 500ms
        onLog: (e) => logs.push(e),
      },
    );

    await vi.advanceTimersByTimeAsync(500);
    const result = await promise;

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(calls).toBe(1);
    expect(result.attempts).toBe(1);
    expect(result.error.code).toBe("RETRIEVAL_TIMEOUT");
    expect(result.retrieveMs).toBeGreaterThanOrEqual(0);
    expect(logs[0]?.errorCode).toBe("RETRIEVAL_TIMEOUT");
  });

  it("performs exactly 1 fast retry with 250ms jitter on transient 5xx/network LLM errors", async () => {
    vi.useFakeTimers();
    let calls = 0;

    const flakyAdapter: LlmProviderAdapter = {
      async classifyTurn() {
        calls += 1;
        if (calls === 1) {
          const err = new Error("Upstream 503 service unavailable") as Error & {
            status: number;
          };
          err.status = 503;
          throw err;
        }
        return {
          role: "BUYER",
          intent: "BUY",
          restrictedTopic: "NONE",
          extractedSignals: { intent: "BUY", budgetRange: "$600k" },
          confidence: 0.9,
        };
      },
      async draftReply() {
        return { replyText: "unused" };
      },
    };

    const promise = classifyTurn(
      {
        message: "Looking to buy a home around $600k",
        correlationId: "corr-retry-ok",
      },
      {
        llmAdapter: flakyAdapter,
        llmRetryBaseDelayMs: 250,
        random: () => 0.5, // 250 * 0.75 = 188ms
      },
    );

    await vi.advanceTimersByTimeAsync(250);
    const result = await promise;

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(calls).toBe(2);
    expect(result.attempts).toBe(2);
    expect(result.data.role).toBe("BUYER");
  });

  it("does NOT retry on 429 rate-limit errors and redacts PII from error logs", async () => {
    const logs: AiLogEvent[] = [];
    let calls = 0;

    const rateLimitedAdapter: LlmProviderAdapter = {
      async classifyTurn() {
        calls += 1;
        const err = new Error(
          "Rate limited for buyer@example.com phone +91-9876543210 Bearer secretToken12345",
        ) as Error & { status: number };
        err.status = 429;
        throw err;
      },
      async draftReply() {
        return { replyText: "unused" };
      },
    };

    const result = await classifyTurn(
      {
        message: "Contact me at buyer@example.com",
        correlationId: "corr-buyer@example.com",
      },
      {
        llmAdapter: rateLimitedAdapter,
        onLog: (e) => logs.push(e),
      },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(calls).toBe(1);
    expect(result.error.code).toBe("AI_RATE_LIMITED");
    expect(result.error.message).not.toContain("buyer@example.com");
    expect(result.error.correlationId).not.toContain("buyer@example.com");

    const serializedLogs = JSON.stringify(logs);
    expect(serializedLogs).not.toContain("buyer@example.com");
    expect(serializedLogs).not.toContain("+91-9876543210");
    expect(serializedLogs).not.toContain("secretToken12345");
    expect(serializedLogs).toContain("[REDACTED_EMAIL]");
    expect(serializedLogs).toContain("[REDACTED_PHONE]");
  });
});
