/**
 * Bounded timeout, single transient retry, and safe error-code mapping (`T-05`, `LLD §6`).
 *
 * - LLM calls: `4000ms` hard cap, 1 fast retry with `250ms` jitter on network/5xx only.
 * - Retrieval calls: `500ms` hard cap, 0 retries.
 * - Zero PII leakage in errors or diagnostic logs (`NFR-03`).
 */

import { redactPii } from "@nuvortiq/shared";
import {
  LLM_MAX_RETRIES,
  LLM_RETRY_BASE_DELAY_MS,
  LLM_TIMEOUT_MS,
  RETRIEVAL_TIMEOUT_MS,
  type AiErrorCode,
  type AiErrorDetail,
  type AiLogSink,
  type AiStep,
} from "./contracts.js";

/** Error subclass thrown internally or by adapters with structured status/code metadata. */
export class AiUpstreamError extends Error {
  readonly code: AiErrorCode;
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(options: {
    code: AiErrorCode;
    message: string;
    statusCode?: number;
    retryable?: boolean;
  }) {
    super(redactPii(options.message));
    this.name = "AiUpstreamError";
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? false;
  }
}

export interface BoundedCallOptions {
  step: AiStep;
  correlationId: string;
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs?: number;
  random?: () => number;
  onLog?: AiLogSink;
  nowMs?: () => number;
}

export type BoundedCallResult<T> =
  | {
      ok: true;
      value: T;
      durationMs: number;
      attempts: number;
    }
  | {
      ok: false;
      error: AiErrorDetail;
      durationMs: number;
      attempts: number;
    };

class StepTimeoutError extends Error {
  readonly code: AiErrorCode;

  constructor(step: AiStep, timeoutMs: number) {
    super(`Step "${step}" timed out after ${timeoutMs}ms`);
    this.name = "StepTimeoutError";
    this.code = step === "retrieve" ? "RETRIEVAL_TIMEOUT" : "AI_TIMEOUT";
  }
}

/**
 * Clamps a configured timeout so it can never exceed the LLD hard cap.
 */
export function clampTimeoutMs(
  requestedMs: number | undefined,
  hardCapMs: number,
): number {
  if (requestedMs === undefined || !Number.isFinite(requestedMs) || requestedMs <= 0) {
    return hardCapMs;
  }
  return Math.min(requestedMs, hardCapMs);
}

/**
 * Classifies an unknown error into a safe, PII-free `AiErrorDetail`.
 */
export function mapToSafeAiError(
  err: unknown,
  step: AiStep,
  correlationId: string,
): AiErrorDetail {
  const safeCorrelationId = redactPii(correlationId);

  if (err instanceof StepTimeoutError) {
    return {
      code: err.code,
      message:
        err.code === "RETRIEVAL_TIMEOUT"
          ? "Approved source retrieval timed out."
          : "AI provider call timed out.",
      retryable: false,
      correlationId: safeCorrelationId,
    };
  }

  if (err instanceof AiUpstreamError) {
    return {
      code: err.code,
      message: safeMessageForCode(err.code),
      retryable: err.retryable,
      correlationId: safeCorrelationId,
    };
  }

  const record =
    err !== null && typeof err === "object"
      ? (err as Record<string, unknown>)
      : undefined;
  const status =
    typeof record?.status === "number"
      ? record.status
      : typeof record?.statusCode === "number"
        ? record.statusCode
        : undefined;
  const errCode = typeof record?.code === "string" ? record.code : undefined;

  if (step === "retrieve") {
    return {
      code: "RETRIEVAL_ERROR",
      message: safeMessageForCode("RETRIEVAL_ERROR"),
      retryable: false,
      correlationId: safeCorrelationId,
    };
  }

  if (status === 429 || errCode === "RATE_LIMITED") {
    return {
      code: "AI_RATE_LIMITED",
      message: safeMessageForCode("AI_RATE_LIMITED"),
      retryable: false,
      correlationId: safeCorrelationId,
    };
  }

  if (
    (status !== undefined && status >= 500 && status <= 599) ||
    isTransientNetworkError(errCode, err)
  ) {
    return {
      code: "AI_UPSTREAM_ERROR",
      message: safeMessageForCode("AI_UPSTREAM_ERROR"),
      retryable: true,
      correlationId: safeCorrelationId,
    };
  }

  return {
    code: "AI_UPSTREAM_ERROR",
    message: safeMessageForCode("AI_UPSTREAM_ERROR"),
    retryable: false,
    correlationId: safeCorrelationId,
  };
}

function isTransientNetworkError(errCode: string | undefined, err: unknown): boolean {
  const networkCodes = new Set([
    "ECONNRESET",
    "ECONNREFUSED",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "ENOTFOUND",
    "EPIPE",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_SOCKET",
  ]);
  if (errCode && networkCodes.has(errCode)) {
    return true;
  }
  if (err instanceof Error) {
    const lower = err.message.toLowerCase();
    return (
      lower.includes("network") ||
      lower.includes("fetch failed") ||
      lower.includes("socket hang up") ||
      lower.includes("502") ||
      lower.includes("503") ||
      lower.includes("504")
    );
  }
  return false;
}

function safeMessageForCode(code: AiErrorCode): string {
  switch (code) {
    case "AI_TIMEOUT":
      return "AI provider call timed out.";
    case "RETRIEVAL_TIMEOUT":
      return "Approved source retrieval timed out.";
    case "AI_RATE_LIMITED":
      return "AI provider rate limit exceeded.";
    case "AI_INVALID_OUTPUT":
      return "AI provider returned an invalid structured output.";
    case "RETRIEVAL_ERROR":
      return "Approved source retrieval failed.";
    case "AI_UPSTREAM_ERROR":
      return "AI provider request failed.";
  }
}

/**
 * Runs a single async operation bounded by `timeoutMs`, aborting via `AbortController`
 * and always cleaning up the timer so no dangling timers remain.
 */
export async function runWithTimeout<T>(
  step: AiStep,
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new StepTimeoutError(step, timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Executes an AI or retrieval operation with strict timeout enforcement, optional
 * single transient retry (network/5xx only), monotonic `durationMs` measurement,
 * and PII-redacted diagnostic logging.
 */
export async function executeBoundedStep<T>(
  options: BoundedCallOptions,
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<BoundedCallResult<T>> {
  const clock = options.nowMs ?? (() => performance.now());
  const start = clock();
  const safeCorrelationId = redactPii(options.correlationId);
  const hardCap =
    options.step === "retrieve" ? RETRIEVAL_TIMEOUT_MS : LLM_TIMEOUT_MS;
  const effectiveTimeoutMs = clampTimeoutMs(options.timeoutMs, hardCap);
  const maxRetries =
    options.step === "retrieve" ? 0 : Math.min(Math.max(options.maxRetries, 0), LLM_MAX_RETRIES);
  const baseDelayMs = options.retryBaseDelayMs ?? LLM_RETRY_BASE_DELAY_MS;
  const random = options.random ?? Math.random;

  let attempts = 0;
  let lastError: AiErrorDetail | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    attempts += 1;
    try {
      const value = await runWithTimeout(options.step, effectiveTimeoutMs, operation);
      const durationMs = Math.max(0, roundMs(clock() - start));

      options.onLog?.({
        correlationId: safeCorrelationId,
        step: options.step,
        status: "OK",
        durationMs,
        attempts,
      });

      return {
        ok: true,
        value,
        durationMs,
        attempts,
      };
    } catch (err) {
      const mapped = mapToSafeAiError(err, options.step, safeCorrelationId);
      lastError = mapped;

      const canRetry =
        attempt < maxRetries &&
        mapped.retryable &&
        mapped.code === "AI_UPSTREAM_ERROR";

      if (canRetry) {
        const jitterFactor = 0.5 + random() * 0.5; // [0.5x, 1.0x] of baseDelayMs
        const delayMs = Math.max(0, Math.round(baseDelayMs * jitterFactor));
        await sleep(delayMs);
        continue;
      }

      const durationMs = Math.max(0, roundMs(clock() - start));
      const rawDetail =
        err instanceof Error ? redactPii(err.message) : undefined;

      options.onLog?.({
        correlationId: safeCorrelationId,
        step: options.step,
        status: "ERROR",
        durationMs,
        attempts,
        errorCode: mapped.code,
        detail: rawDetail,
      });

      return {
        ok: false,
        error: mapped,
        durationMs,
        attempts,
      };
    }
  }

  const durationMs = Math.max(0, roundMs(clock() - start));
  const fallbackError: AiErrorDetail = lastError ?? {
    code: options.step === "retrieve" ? "RETRIEVAL_ERROR" : "AI_UPSTREAM_ERROR",
    message: safeMessageForCode(
      options.step === "retrieve" ? "RETRIEVAL_ERROR" : "AI_UPSTREAM_ERROR",
    ),
    retryable: false,
    correlationId: safeCorrelationId,
  };

  return {
    ok: false,
    error: fallbackError,
    durationMs,
    attempts,
  };
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}
