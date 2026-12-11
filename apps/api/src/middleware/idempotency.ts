import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  TurnResponseSchema,
  type TurnRequest,
  type TurnResponse,
} from "@nuvortiq/shared";

export interface IdempotencyRecord {
  idempotencyKey: string;
  sessionId: string;
  requestHash: string;
  status: "IN_PROGRESS" | "COMPLETED";
  response?: TurnResponse;
  createdAt: string;
}

export type TryAcquireStoreResult =
  | { outcome: "ACQUIRED" }
  | { outcome: "COMPLETED"; record: IdempotencyRecord & { response: TurnResponse } }
  | { outcome: "IN_PROGRESS"; waitForResult?: () => Promise<TurnResponse | null> };

/**
 * Persistence contract for atomic idempotency locking (`LLD §2.2` `idempotency_keys`).
 * Implemented by `InMemoryIdempotencyStore` now and by `memoryStore`/`postgresStore` in Task 5.
 */
export interface IdempotencyStore {
  tryAcquire(input: {
    sessionId: string;
    idempotencyKey: string;
    requestHash: string;
    createdAt: string;
  }): Promise<TryAcquireStoreResult>;

  complete(input: {
    sessionId: string;
    idempotencyKey: string;
    response: TurnResponse;
  }): Promise<void>;

  release(input: { sessionId: string; idempotencyKey: string }): Promise<void>;
}

export interface AcquiredIdempotencyLock {
  status: "ACQUIRED";
  compositeKey: string;
  requestHash: string;
  durationMs: number;
  complete: (response: TurnResponse) => Promise<void>;
  release: () => Promise<void>;
}

export interface ReplayedIdempotencyResult {
  status: "REPLAY";
  compositeKey: string;
  response: TurnResponse;
  headers: {
    "x-idempotent-replay": "true";
  };
  durationMs: number;
}

export type AcquireIdempotencyLockResult =
  | AcquiredIdempotencyLock
  | ReplayedIdempotencyResult;

export interface AcquireIdempotencyLockOptions {
  /** Maximum time a concurrent duplicate will wait for an in-flight leader (default 5000ms). */
  waitTimeoutMs?: number;
  /** Polling interval fallback if a backing store does not expose `waitForResult` (default 25ms). */
  pollIntervalMs?: number;
}

/**
 * Deterministic composite key scoped strictly to `sessionId` + `idempotencyKey`.
 */
export function buildCompositeIdempotencyKey(
  sessionId: string,
  idempotencyKey: string,
): string {
  return `${sessionId}::${idempotencyKey}`;
}

/**
 * Deterministic SHA-256 fingerprint of a normalized `TurnRequest`.
 */
export function hashTurnRequest(request: TurnRequest): string {
  const canonical = JSON.stringify({
    sessionId: request.sessionId,
    idempotencyKey: request.idempotencyKey,
    message: request.message,
    channel: request.channel,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

interface InFlightDeferred {
  promise: Promise<TurnResponse | null>;
  resolve: (value: TurnResponse | null) => void;
}

function createDeferred(): InFlightDeferred {
  let resolveFn!: (value: TurnResponse | null) => void;
  const promise = new Promise<TurnResponse | null>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
}

/**
 * Atomic in-memory `IdempotencyStore` supporting single-flight coalescing
 * for concurrent duplicate requests keyed by `idempotencyKey` + `sessionId`.
 */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly records = new Map<string, IdempotencyRecord>();
  private readonly inFlight = new Map<string, InFlightDeferred>();

  async tryAcquire(input: {
    sessionId: string;
    idempotencyKey: string;
    requestHash: string;
    createdAt: string;
  }): Promise<TryAcquireStoreResult> {
    const key = buildCompositeIdempotencyKey(input.sessionId, input.idempotencyKey);
    const existing = this.records.get(key);

    if (existing) {
      if (existing.status === "COMPLETED" && existing.response) {
        return {
          outcome: "COMPLETED",
          record: {
            ...existing,
            response: structuredClone(existing.response),
          },
        };
      }

      const deferred = this.inFlight.get(key);
      return {
        outcome: "IN_PROGRESS",
        waitForResult: deferred ? () => deferred.promise : undefined,
      };
    }

    this.records.set(key, {
      idempotencyKey: input.idempotencyKey,
      sessionId: input.sessionId,
      requestHash: input.requestHash,
      status: "IN_PROGRESS",
      createdAt: input.createdAt,
    });
    this.inFlight.set(key, createDeferred());

    return { outcome: "ACQUIRED" };
  }

  async complete(input: {
    sessionId: string;
    idempotencyKey: string;
    response: TurnResponse;
  }): Promise<void> {
    const validated = TurnResponseSchema.parse(input.response);
    const cloned = structuredClone(validated);
    const key = buildCompositeIdempotencyKey(input.sessionId, input.idempotencyKey);
    const existing = this.records.get(key);

    this.records.set(key, {
      idempotencyKey: input.idempotencyKey,
      sessionId: input.sessionId,
      requestHash: existing?.requestHash ?? "",
      status: "COMPLETED",
      response: cloned,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    });

    const deferred = this.inFlight.get(key);
    this.inFlight.delete(key);
    deferred?.resolve(structuredClone(cloned));
  }

  async release(input: {
    sessionId: string;
    idempotencyKey: string;
  }): Promise<void> {
    const key = buildCompositeIdempotencyKey(input.sessionId, input.idempotencyKey);
    const existing = this.records.get(key);

    if (existing?.status === "IN_PROGRESS") {
      this.records.delete(key);
    }

    const deferred = this.inFlight.get(key);
    this.inFlight.delete(key);
    deferred?.resolve(null);
  }

  /** Test/diagnostic helper returning the number of persisted records. */
  size(): number {
    return this.records.size;
  }
}

async function waitWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
      }),
    ]);
    return result;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Acquires an atomic idempotency lock keyed by `idempotencyKey` + `sessionId` (`T-03`, `EC-06`, `AC-06`).
 *
 * - If a completed response already exists, returns `{ status: "REPLAY", response, headers }`.
 * - If an identical turn is concurrently in-flight, waits for the leader to finish and
 *   returns its cached `TurnResponse` as a `REPLAY` (preventing duplicate AI calls, DB writes,
 *   and domain events). If the leader releases on failure, retries lock acquisition safely.
 * - Otherwise returns `{ status: "ACQUIRED", complete, release }`.
 */
export async function acquireIdempotencyLock(
  request: TurnRequest,
  store: IdempotencyStore,
  options: AcquireIdempotencyLockOptions = {},
): Promise<AcquireIdempotencyLockResult> {
  const startedAt = performance.now();
  const waitTimeoutMs = options.waitTimeoutMs ?? 5000;
  const pollIntervalMs = options.pollIntervalMs ?? 25;
  const deadline = startedAt + waitTimeoutMs;
  const compositeKey = buildCompositeIdempotencyKey(
    request.sessionId,
    request.idempotencyKey,
  );
  const requestHash = hashTurnRequest(request);

  while (true) {
    const attempt = await store.tryAcquire({
      sessionId: request.sessionId,
      idempotencyKey: request.idempotencyKey,
      requestHash,
      createdAt: new Date().toISOString(),
    });

    if (attempt.outcome === "COMPLETED") {
      return {
        status: "REPLAY",
        compositeKey,
        response: structuredClone(attempt.record.response),
        headers: { "x-idempotent-replay": "true" },
        durationMs: Number((performance.now() - startedAt).toFixed(3)),
      };
    }

    if (attempt.outcome === "ACQUIRED") {
      let finalized = false;
      return {
        status: "ACQUIRED",
        compositeKey,
        requestHash,
        durationMs: Number((performance.now() - startedAt).toFixed(3)),
        complete: async (response: TurnResponse) => {
          if (finalized) return;
          finalized = true;
          await store.complete({
            sessionId: request.sessionId,
            idempotencyKey: request.idempotencyKey,
            response,
          });
        },
        release: async () => {
          if (finalized) return;
          finalized = true;
          await store.release({
            sessionId: request.sessionId,
            idempotencyKey: request.idempotencyKey,
          });
        },
      };
    }

    // Concurrent duplicate while leader is IN_PROGRESS
    const remainingMs = Math.max(0, deadline - performance.now());
    if (remainingMs <= 0) {
      throw new Error(
        `Timed out waiting for in-flight idempotency lock (${compositeKey})`,
      );
    }

    if (attempt.waitForResult) {
      const waited = await waitWithTimeout(attempt.waitForResult(), remainingMs);
      if (waited.timedOut) {
        throw new Error(
          `Timed out waiting for in-flight idempotency lock (${compositeKey})`,
        );
      }
      if (waited.value !== null) {
        return {
          status: "REPLAY",
          compositeKey,
          response: structuredClone(waited.value),
          headers: { "x-idempotent-replay": "true" },
          durationMs: Number((performance.now() - startedAt).toFixed(3)),
        };
      }
      // Leader released after failure; loop to retry acquisition.
      continue;
    }

    await sleep(Math.min(pollIntervalMs, remainingMs));
  }
}
