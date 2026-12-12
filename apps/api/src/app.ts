/**
 * HTTP server/app factory for `@nuvortiq/api` (`T-12`, `T-13`, `LLD §3`).
 *
 * Wires:
 * - `POST /api/v1/turns`
 * - `GET /api/v1/operator/escalations`
 * - `GET /api/v1/operator/leads`
 * - `PATCH /api/v1/operator/escalations/:escalationId`
 */

import http from "node:http";
import type { AiService } from "@nuvortiq/ai";
import { createAiService } from "@nuvortiq/ai";
import {
  createOutboxDispatcher,
  type OutboxDispatcher,
  type WebhookTransport,
} from "./events/outboxDispatcher.js";
import type { AcquireIdempotencyLockOptions } from "./middleware/idempotency.js";
import {
  createStaticOperatorTokenVerifier,
  type OperatorTokenVerifier,
} from "./middleware/operatorAuth.js";
import {
  resolveCorrelationId,
  type ValidationLogSink,
} from "./middleware/validateTurnRequest.js";
import type { StructuredAuditSink } from "./observability/auditLogger.js";
import {
  handleListEscalations,
  handleListLeads,
  handlePatchEscalation,
} from "./routes/operator.js";
import { handleTurnRequest } from "./routes/turns.js";
import { MemoryStore } from "./store/memoryStore.js";
import type { Store } from "./store/types.js";

export interface ApiAppOptions {
  store?: Store;
  ai?: AiService;
  outboxDispatcher?: OutboxDispatcher;
  webhookUrl?: string;
  webhookTransport?: WebhookTransport;
  enableWebhookDispatch?: boolean;
  enableLlmAdvisory?: boolean;
  verifyOperatorToken?: OperatorTokenVerifier;
  idempotencyOptions?: AcquireIdempotencyLockOptions;
  onValidationLog?: ValidationLogSink;
  onAuditLog?: StructuredAuditSink;
  corsOrigin?: string;
  nowMs?: () => number;
  nowDate?: () => Date;
}

export interface ApiAppInstance {
  store: Store;
  ai: AiService;
  outboxDispatcher: OutboxDispatcher;
  requestListener: http.RequestListener;
  createServer(): http.Server;
}

const MAX_BODY_BYTES = 256 * 1024;

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      const rawText = Buffer.concat(chunks).toString("utf8");
      if (!rawText.trim()) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(rawText));
      } catch {
        resolve("__MALFORMED_JSON__");
      }
    });

    req.on("error", reject);
  });
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  headers: Record<string, string>,
  body: unknown,
): void {
  for (const [key, value] of Object.entries(headers)) {
    res.setHeader(key, value);
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(body));
}

/**
 * Builds the backend HTTP request listener and server factory.
 */
export function createApiApp(options: ApiAppOptions = {}): ApiAppInstance {
  const store = options.store ?? new MemoryStore();
  const ai =
    options.ai ??
    createAiService({
      documentReader: store,
      nowMs: options.nowMs,
    });

  const outboxDispatcher =
    options.outboxDispatcher ??
    createOutboxDispatcher({
      store,
      webhookUrl: options.webhookUrl,
      transport: options.webhookTransport,
      enableWebhookDispatch: options.enableWebhookDispatch,
      onAuditLog: options.onAuditLog,
      nowMs: options.nowMs,
      nowDate: options.nowDate,
    });

  const verifyToken =
    options.verifyOperatorToken ?? createStaticOperatorTokenVerifier({});

  const requestListener: http.RequestListener = async (req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    const parsedUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = parsedUrl.pathname;

    if (options.corsOrigin) {
      res.setHeader("access-control-allow-origin", options.corsOrigin);
      res.setHeader(
        "access-control-allow-methods",
        "GET, POST, PATCH, OPTIONS",
      );
      res.setHeader(
        "access-control-allow-headers",
        "content-type, authorization, x-correlation-id",
      );
      res.setHeader(
        "access-control-expose-headers",
        "x-correlation-id, x-idempotent-replay",
      );
      if (method === "OPTIONS") {
        res.statusCode = 204;
        res.end();
        return;
      }
    }

    try {
      if (method === "POST" && pathname === "/api/v1/turns") {
        let rawBody: unknown;
        try {
          rawBody = await readJsonBody(req);
        } catch {
          const correlationId = resolveCorrelationId(req.headers);
          sendJson(
            res,
            400,
            {
              "content-type": "application/json",
              "x-correlation-id": correlationId,
            },
            {
              error: {
                code: "VALIDATION_ERROR",
                message: "Request body could not be read",
                correlationId,
              },
            },
          );
          return;
        }

        const result = await handleTurnRequest(rawBody, req.headers, {
          store,
          ai,
          outboxDispatcher,
          enableLlmAdvisory: options.enableLlmAdvisory,
          idempotencyOptions: options.idempotencyOptions,
          onValidationLog: options.onValidationLog,
          onAuditLog: options.onAuditLog,
          nowMs: options.nowMs,
          nowDate: options.nowDate,
        });
        sendJson(res, result.statusCode, result.headers, result.body);
        return;
      }

      if (method === "GET" && pathname === "/api/v1/operator/escalations") {
        const result = await handleListEscalations(
          { path: pathname, headers: req.headers, query: parsedUrl.searchParams },
          {
            store,
            verifyToken,
            onAuditLog: options.onAuditLog,
            nowDate: options.nowDate,
          },
        );
        sendJson(res, result.statusCode, result.headers, result.body);
        return;
      }

      if (method === "GET" && pathname === "/api/v1/operator/leads") {
        const result = await handleListLeads(
          { path: pathname, headers: req.headers, query: parsedUrl.searchParams },
          {
            store,
            verifyToken,
            onAuditLog: options.onAuditLog,
            nowDate: options.nowDate,
          },
        );
        sendJson(res, result.statusCode, result.headers, result.body);
        return;
      }

      const patchMatch = /^\/api\/v1\/operator\/escalations\/([^/]+)$/.exec(
        pathname,
      );
      if (method === "PATCH" && patchMatch && patchMatch[1]) {
        // If no Authorization header is present, delegate immediately so authorizeOperatorAccess
        // returns 401 UNAUTHORIZED + auth.denied audit without reading the request body (`EC-08`).
        if (!req.headers.authorization) {
          const result = await handlePatchEscalation(
            {
              escalationId: patchMatch[1],
              path: pathname,
              headers: req.headers,
              rawBody: undefined,
            },
            {
              store,
              verifyToken,
              onAuditLog: options.onAuditLog,
              nowDate: options.nowDate,
            },
          );
          sendJson(res, result.statusCode, result.headers, result.body);
          return;
        }

        let escalationId: string;
        let rawBody: unknown;
        try {
          escalationId = decodeURIComponent(patchMatch[1]);
          rawBody = await readJsonBody(req);
        } catch {
          const correlationId = resolveCorrelationId(req.headers);
          sendJson(
            res,
            400,
            {
              "content-type": "application/json",
              "x-correlation-id": correlationId,
            },
            {
              error: {
                code: "VALIDATION_ERROR",
                message: "Malformed escalation identifier or request body",
                correlationId,
              },
            },
          );
          return;
        }

        const result = await handlePatchEscalation(
          {
            escalationId,
            path: pathname,
            headers: req.headers,
            rawBody,
          },
          {
            store,
            verifyToken,
            onAuditLog: options.onAuditLog,
            nowDate: options.nowDate,
          },
        );
        sendJson(res, result.statusCode, result.headers, result.body);
        return;
      }

      const correlationId = resolveCorrelationId(req.headers);
      sendJson(
        res,
        404,
        {
          "content-type": "application/json",
          "x-correlation-id": correlationId,
        },
        {
          error: {
            code: "NOT_FOUND",
            message: "Route not found",
            correlationId,
          },
        },
      );
    } catch {
      const correlationId = resolveCorrelationId(req.headers);
      sendJson(
        res,
        500,
        {
          "content-type": "application/json",
          "x-correlation-id": correlationId,
        },
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Unexpected server error",
            correlationId,
          },
        },
      );
    }
  };

  return {
    store,
    ai,
    outboxDispatcher,
    requestListener,
    createServer: () => http.createServer(requestListener),
  };
}
