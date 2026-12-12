/**
 * Typed HTTP client for `apps/web` (`LLD §5.4`).
 *
 * Layer boundary rule (AGENTS.md §2 / NFR-01):
 * Imports contracts exclusively from `@nuvortiq/shared`; never imports `apps/api` or `apps/ai`.
 */

import {
  ApiErrorResponseSchema,
  HandoffBriefSchema,
  OperatorEscalationsResponseSchema,
  OperatorLeadsResponseSchema,
  OperatorPatchSchema,
  TurnRequestSchema,
  TurnResponseSchema,
  type ApiErrorCode,
  type ApiErrorDetail,
  type EscalationStatus,
  type HandoffBrief,
  type LeadPriority,
  type OperatorEscalationsResponse,
  type OperatorLeadsResponse,
  type OperatorPatchRequest,
  type TurnRequest,
  type TurnResponse,
} from "@nuvortiq/shared";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface ApiClientOptions {
  /** Base URL for the API (e.g. `""` for same-origin/Vite proxy or `"http://127.0.0.1:3001"`). */
  baseUrl?: string;
  fetchImpl?: FetchLike;
  createCorrelationId?: () => string;
}

export interface TurnSubmitResult {
  data: TurnResponse;
  correlationId: string;
  idempotentReplay: boolean;
}

export interface OperatorQueryResult<TData> {
  data: TData;
  correlationId: string;
}

export interface EscalationsFilter {
  status?: EscalationStatus;
  priority?: LeadPriority;
}

export interface LeadsFilter {
  priority?: LeadPriority;
}

export interface RequestCallOptions {
  correlationId?: string;
}

/**
 * Structured error thrown by `ApiClient` for HTTP 4xx/5xx, contract violations, or network failures.
 */
export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "NETWORK_ERROR" | "CONTRACT_ERROR";
  readonly correlationId: string;
  readonly details?: ApiErrorDetail[];

  constructor(params: {
    status: number;
    code: ApiErrorCode | "NETWORK_ERROR" | "CONTRACT_ERROR";
    message: string;
    correlationId: string;
    details?: ApiErrorDetail[];
  }) {
    super(params.message);
    this.name = "ApiClientError";
    this.status = params.status;
    this.code = params.code;
    this.correlationId = params.correlationId;
    this.details = params.details;
  }
}

export interface ApiClient {
  submitTurn(
    request: TurnRequest,
    options?: RequestCallOptions,
  ): Promise<TurnSubmitResult>;

  listEscalations(
    bearerToken: string,
    filter?: EscalationsFilter,
    options?: RequestCallOptions,
  ): Promise<OperatorQueryResult<OperatorEscalationsResponse>>;

  listLeads(
    bearerToken: string,
    filter?: LeadsFilter,
    options?: RequestCallOptions,
  ): Promise<OperatorQueryResult<OperatorLeadsResponse>>;

  patchEscalation(
    bearerToken: string,
    escalationId: string,
    patch: OperatorPatchRequest,
    options?: RequestCallOptions,
  ): Promise<OperatorQueryResult<HandoffBrief>>;
}

export function generateClientUuid(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  return `cid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeBaseUrl(baseUrl: string | undefined): string {
  if (!baseUrl) {
    return "";
  }
  return baseUrl.replace(/\/+$/, "");
}

async function safeParseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function buildHttpError(
  status: number,
  rawBody: unknown,
  fallbackCorrelationId: string,
): ApiClientError {
  const parsedError = ApiErrorResponseSchema.safeParse(rawBody);
  if (parsedError.success) {
    return new ApiClientError({
      status,
      code: parsedError.data.error.code,
      message: parsedError.data.error.message,
      correlationId: parsedError.data.error.correlationId,
      details: parsedError.data.error.details,
    });
  }

  const fallbackCode: ApiErrorCode =
    status === 400
      ? "VALIDATION_ERROR"
      : status === 401
        ? "UNAUTHORIZED"
        : status === 403
          ? "FORBIDDEN"
          : status === 404
            ? "NOT_FOUND"
            : "INTERNAL_ERROR";

  return new ApiClientError({
    status,
    code: fallbackCode,
    message:
      status === 401
        ? "Authentication required."
        : status === 403
          ? "Access denied."
          : `Request failed with status ${status}.`,
    correlationId: fallbackCorrelationId,
  });
}

function buildOperatorHeaders(
  bearerToken: string,
  correlationId: string,
  includeJsonContentType: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    "x-correlation-id": correlationId,
  };
  if (includeJsonContentType) {
    headers["content-type"] = "application/json";
  }
  const trimmedToken = bearerToken.trim();
  if (trimmedToken.length > 0) {
    headers.authorization = `Bearer ${trimmedToken}`;
  }
  return headers;
}

/**
 * Creates a typed HTTP client wrapping `POST /api/v1/turns` and `/api/v1/operator/*`.
 */
export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchFn: FetchLike =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const nextCorrelationId = options.createCorrelationId ?? generateClientUuid;

  async function executeFetch(
    path: string,
    init: RequestInit,
    correlationId: string,
  ): Promise<Response> {
    try {
      return await fetchFn(`${baseUrl}${path}`, init);
    } catch {
      throw new ApiClientError({
        status: 0,
        code: "NETWORK_ERROR",
        message: "Unable to reach the routing API. Please check your connection and retry.",
        correlationId,
      });
    }
  }

  return {
    async submitTurn(
      request: TurnRequest,
      callOptions?: RequestCallOptions,
    ): Promise<TurnSubmitResult> {
      const correlationId = callOptions?.correlationId ?? nextCorrelationId();
      const validatedReq = TurnRequestSchema.safeParse(request);
      if (!validatedReq.success) {
        throw new ApiClientError({
          status: 400,
          code: "VALIDATION_ERROR",
          message: "Please enter a valid message before sending.",
          correlationId,
          details: validatedReq.error.issues.map((issue) => ({
            field: issue.path.length > 0 ? issue.path.join(".") : "request",
            issue: issue.message,
          })),
        });
      }

      const response = await executeFetch(
        "/api/v1/turns",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-correlation-id": correlationId,
          },
          body: JSON.stringify(validatedReq.data),
        },
        correlationId,
      );

      const responseCorrelationId =
        response.headers.get("x-correlation-id") ?? correlationId;
      const rawBody = await safeParseJson(response);

      if (!response.ok) {
        throw buildHttpError(response.status, rawBody, responseCorrelationId);
      }

      const parsed = TurnResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new ApiClientError({
          status: response.status,
          code: "CONTRACT_ERROR",
          message: "Received an unexpected turn response from the server.",
          correlationId: responseCorrelationId,
        });
      }

      return {
        data: parsed.data,
        correlationId: responseCorrelationId,
        idempotentReplay: response.headers.get("x-idempotent-replay") === "true",
      };
    },

    async listEscalations(
      bearerToken: string,
      filter?: EscalationsFilter,
      callOptions?: RequestCallOptions,
    ): Promise<OperatorQueryResult<OperatorEscalationsResponse>> {
      const correlationId = callOptions?.correlationId ?? nextCorrelationId();
      const params = new URLSearchParams();
      if (filter?.status) {
        params.set("status", filter.status);
      }
      if (filter?.priority) {
        params.set("priority", filter.priority);
      }
      const query = params.toString();
      const path = `/api/v1/operator/escalations${query ? `?${query}` : ""}`;

      const response = await executeFetch(
        path,
        {
          method: "GET",
          headers: buildOperatorHeaders(bearerToken, correlationId, false),
        },
        correlationId,
      );

      const responseCorrelationId =
        response.headers.get("x-correlation-id") ?? correlationId;
      const rawBody = await safeParseJson(response);

      if (!response.ok) {
        throw buildHttpError(response.status, rawBody, responseCorrelationId);
      }

      const parsed = OperatorEscalationsResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new ApiClientError({
          status: response.status,
          code: "CONTRACT_ERROR",
          message: "Received an unexpected escalations payload from the server.",
          correlationId: responseCorrelationId,
        });
      }

      return {
        data: parsed.data,
        correlationId: responseCorrelationId,
      };
    },

    async listLeads(
      bearerToken: string,
      filter?: LeadsFilter,
      callOptions?: RequestCallOptions,
    ): Promise<OperatorQueryResult<OperatorLeadsResponse>> {
      const correlationId = callOptions?.correlationId ?? nextCorrelationId();
      const params = new URLSearchParams();
      if (filter?.priority) {
        params.set("priority", filter.priority);
      }
      const query = params.toString();
      const path = `/api/v1/operator/leads${query ? `?${query}` : ""}`;

      const response = await executeFetch(
        path,
        {
          method: "GET",
          headers: buildOperatorHeaders(bearerToken, correlationId, false),
        },
        correlationId,
      );

      const responseCorrelationId =
        response.headers.get("x-correlation-id") ?? correlationId;
      const rawBody = await safeParseJson(response);

      if (!response.ok) {
        throw buildHttpError(response.status, rawBody, responseCorrelationId);
      }

      const parsed = OperatorLeadsResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new ApiClientError({
          status: response.status,
          code: "CONTRACT_ERROR",
          message: "Received an unexpected leads payload from the server.",
          correlationId: responseCorrelationId,
        });
      }

      return {
        data: parsed.data,
        correlationId: responseCorrelationId,
      };
    },

    async patchEscalation(
      bearerToken: string,
      escalationId: string,
      patch: OperatorPatchRequest,
      callOptions?: RequestCallOptions,
    ): Promise<OperatorQueryResult<HandoffBrief>> {
      const correlationId = callOptions?.correlationId ?? nextCorrelationId();
      const validatedPatch = OperatorPatchSchema.safeParse(patch);
      if (!validatedPatch.success) {
        throw new ApiClientError({
          status: 400,
          code: "VALIDATION_ERROR",
          message: "Provide a status, priority override, or note to update.",
          correlationId,
          details: validatedPatch.error.issues.map((issue) => ({
            field: issue.path.length > 0 ? issue.path.join(".") : "patch",
            issue: issue.message,
          })),
        });
      }

      const encodedId = encodeURIComponent(escalationId);
      const response = await executeFetch(
        `/api/v1/operator/escalations/${encodedId}`,
        {
          method: "PATCH",
          headers: buildOperatorHeaders(bearerToken, correlationId, true),
          body: JSON.stringify(validatedPatch.data),
        },
        correlationId,
      );

      const responseCorrelationId =
        response.headers.get("x-correlation-id") ?? correlationId;
      const rawBody = await safeParseJson(response);

      if (!response.ok) {
        throw buildHttpError(response.status, rawBody, responseCorrelationId);
      }

      const parsed = HandoffBriefSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new ApiClientError({
          status: response.status,
          code: "CONTRACT_ERROR",
          message: "Received an unexpected escalation update payload.",
          correlationId: responseCorrelationId,
        });
      }

      return {
        data: parsed.data,
        correlationId: responseCorrelationId,
      };
    },
  };
}
