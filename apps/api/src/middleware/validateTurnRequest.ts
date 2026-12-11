import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  TurnRequestSchema,
  redactPii,
  type ApiErrorDetail,
  type ApiErrorResponse,
  type TurnRequest,
} from "@nuvortiq/shared";

export type HeaderMap = Record<string, string | string[] | undefined>;

export interface ValidationLogEvent {
  correlationId: string;
  step: "validateTurnRequest";
  status: "OK" | "FAILED";
  durationMs: number;
  issueCount?: number;
  fields?: string[];
}

export type ValidationLogSink = (event: ValidationLogEvent) => void;

export interface ValidateTurnRequestOptions {
  headers?: HeaderMap;
  onLog?: ValidationLogSink;
}

export type ValidateTurnRequestResult =
  | {
      ok: true;
      data: TurnRequest;
      correlationId: string;
      durationMs: number;
    }
  | {
      ok: false;
      statusCode: 400;
      correlationId: string;
      durationMs: number;
      errorResponse: ApiErrorResponse;
    };

/**
 * Extracts `x-correlation-id` case-insensitively from headers or generates a UUIDv4.
 * Sanitizes any caller-supplied value to prevent header injection or PII leakage.
 */
export function resolveCorrelationId(headers?: HeaderMap): string {
  if (!headers) {
    return randomUUID();
  }

  for (const [key, rawValue] of Object.entries(headers)) {
    if (key.toLowerCase() !== "x-correlation-id") {
      continue;
    }
    const firstValue = Array.isArray(rawValue) ? rawValue[0] : rawValue;
    const trimmed = firstValue?.trim();
    if (trimmed && trimmed.length > 0 && trimmed.length <= 128 && !/[\r\n]/.test(trimmed)) {
      return redactPii(trimmed);
    }
  }

  return randomUUID();
}

/**
 * Boundary validator for `POST /api/v1/turns` (`T-03`, `EC-05`, `AC-05`).
 *
 * Validates against `TurnRequestSchema` from `@nuvortiq/shared`, propagates or generates
 * `correlationId`, records `durationMs`, and returns a structured `400 VALIDATION_ERROR`
 * with zero state mutations and zero raw PII in errors or logs.
 */
export function validateTurnRequest(
  rawBody: unknown,
  options: ValidateTurnRequestOptions = {},
): ValidateTurnRequestResult {
  const startedAt = performance.now();
  const correlationId = resolveCorrelationId(options.headers);

  const parsed = TurnRequestSchema.safeParse(rawBody);
  const durationMs = Number((performance.now() - startedAt).toFixed(3));

  if (!parsed.success) {
    const details: ApiErrorDetail[] = parsed.error.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join(".") : "body",
      issue: redactPii(issue.message),
    }));

    const errorResponse: ApiErrorResponse = {
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid turn request payload",
        correlationId,
        details,
      },
    };

    options.onLog?.({
      correlationId,
      step: "validateTurnRequest",
      status: "FAILED",
      durationMs,
      issueCount: details.length,
      fields: details.map((detail) => detail.field),
    });

    return {
      ok: false,
      statusCode: 400,
      correlationId,
      durationMs,
      errorResponse,
    };
  }

  options.onLog?.({
    correlationId,
    step: "validateTurnRequest",
    status: "OK",
    durationMs,
  });

  return {
    ok: true,
    data: parsed.data,
    correlationId,
    durationMs,
  };
}
