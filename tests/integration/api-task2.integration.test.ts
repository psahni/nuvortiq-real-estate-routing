import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TurnResponse } from "@nuvortiq/shared";
import {
  InMemoryIdempotencyStore,
  acquireIdempotencyLock,
  authorizeOperatorAccess,
  createStaticOperatorTokenVerifier,
  validateTurnRequest,
  type AuthDeniedAuditEntry,
} from "@nuvortiq/api";

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve("__MALFORMED_JSON__");
      }
    });
    req.on("error", reject);
  });
}

describe("Task 2 HTTP boundary integration (validateTurnRequest, acquireIdempotencyLock, authorizeOperatorAccess)", () => {
  const idempotencyStore = new InMemoryIdempotencyStore();
  const deniedAudits: AuthDeniedAuditEntry[] = [];
  const verifyToken = createStaticOperatorTokenVerifier({
    "op-agent-token": { actorId: "agent-42", role: "AGENT" },
    "visitor-token": { actorId: "visitor-9", role: "VISITOR" },
  });

  let turnExecutions = 0;
  let server: http.Server;
  let baseUrl = "";

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const url = req.url ?? "/";

      if (req.method === "POST" && url === "/api/v1/turns") {
        const rawBody = await readJsonBody(req);
        const validation = validateTurnRequest(rawBody, {
          headers: req.headers,
        });

        res.setHeader("content-type", "application/json");
        res.setHeader("x-correlation-id", validation.correlationId);

        if (!validation.ok) {
          res.statusCode = validation.statusCode;
          res.end(JSON.stringify(validation.errorResponse));
          return;
        }

        const lock = await acquireIdempotencyLock(validation.data, idempotencyStore);
        if (lock.status === "REPLAY") {
          res.statusCode = 200;
          res.setHeader("x-idempotent-replay", lock.headers["x-idempotent-replay"]);
          res.end(JSON.stringify(lock.response));
          return;
        }

        try {
          turnExecutions += 1;
          await new Promise((resolve) => setTimeout(resolve, 35));
          const turnResponse: TurnResponse = {
            sessionId: validation.data.sessionId,
            action: "QUALIFY_AND_CAPTURE",
            priority: "NURTURE",
            replyText: "Could you share your preferred budget range and timeline?",
            citations: [],
            handoffRequired: false,
            timingsMs: {
              validateAndDedupeMs: validation.durationMs + lock.durationMs,
              classifyMs: 0,
              retrieveAndGateMs: 0,
              scoreAndRouteMs: 0,
              draftMs: 0,
              persistAndEmitMs: 0,
              totalMs: validation.durationMs + lock.durationMs,
            },
          };
          await lock.complete(turnResponse);
          res.statusCode = 200;
          res.end(JSON.stringify(turnResponse));
        } catch {
          await lock.release();
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error: {
                code: "INTERNAL_ERROR",
                message: "Unexpected error",
                correlationId: validation.correlationId,
              },
            }),
          );
        }
        return;
      }

      if (req.method === "GET" && url.startsWith("/api/v1/operator/escalations")) {
        const auth = await authorizeOperatorAccess(
          { path: url, headers: req.headers },
          {
            verifyToken,
            onAuditDenied: (entry) => {
              deniedAudits.push(entry);
            },
          },
        );

        res.setHeader("content-type", "application/json");
        res.setHeader("x-correlation-id", auth.correlationId);

        if (!auth.ok) {
          res.statusCode = auth.statusCode;
          res.end(JSON.stringify(auth.errorResponse));
          return;
        }

        res.statusCode = 200;
        res.end(
          JSON.stringify({
            items: [{ escalationId: "esc-1", role: "SELLER_PROBATE", priority: "HOT" }],
            actorId: auth.principal.actorId,
            correlationId: auth.correlationId,
          }),
        );
        return;
      }

      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("rejects invalid turn payloads with 400 VALIDATION_ERROR and zero turn executions (AC-05)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": "corr-bad-1",
      },
      body: JSON.stringify({
        sessionId: "sess-bad",
        idempotencyKey: "idem-bad",
        message: "   ",
        channel: "WEB_CHAT",
      }),
    });

    expect(res.status).toBe(400);
    expect(res.headers.get("x-correlation-id")).toBe("corr-bad-1");
    const body = (await res.json()) as { error: { code: string; correlationId: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.correlationId).toBe("corr-bad-1");
    expect(turnExecutions).toBe(0);
  });

  it("deduplicates concurrent and sequential replays by idempotencyKey + sessionId (AC-06)", async () => {
    const payload = JSON.stringify({
      sessionId: "sess-concurrent",
      idempotencyKey: "idem-concurrent-1",
      message: "Looking for a 2BR investment flat",
      channel: "WEB_CHAT",
    });

    const concurrentResponses = await Promise.all(
      Array.from({ length: 4 }, () =>
        fetch(`${baseUrl}/api/v1/turns`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload,
        }),
      ),
    );

    expect(turnExecutions).toBe(1);
    const replayHeaderCount = concurrentResponses.filter(
      (r) => r.headers.get("x-idempotent-replay") === "true",
    ).length;
    expect(replayHeaderCount).toBe(3);

    const sequentialReplay = await fetch(`${baseUrl}/api/v1/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    expect(sequentialReplay.status).toBe(200);
    expect(sequentialReplay.headers.get("x-idempotent-replay")).toBe("true");
    expect(turnExecutions).toBe(1);
  });

  it("enforces server-side operator auth with 401/403 denials and 200 for authorized AGENT (AC-08)", async () => {
    // 1. Unauthenticated with spoofed role header -> 401
    const unauth = await fetch(`${baseUrl}/api/v1/operator/escalations`, {
      headers: { "x-role": "ADMIN" },
    });
    expect(unauth.status).toBe(401);
    const unauthBody = (await unauth.json()) as { items?: unknown; error: { code: string } };
    expect(unauthBody.items).toBeUndefined();
    expect(unauthBody.error.code).toBe("UNAUTHORIZED");

    // 2. Non-operator role -> 403
    const forbidden = await fetch(`${baseUrl}/api/v1/operator/escalations`, {
      headers: {
        authorization: "Bearer visitor-token",
        "x-role": "ADMIN",
      },
    });
    expect(forbidden.status).toBe(403);
    const forbiddenBody = (await forbidden.json()) as { items?: unknown; error: { code: string } };
    expect(forbiddenBody.items).toBeUndefined();
    expect(forbiddenBody.error.code).toBe("FORBIDDEN");

    // 3. Authorized AGENT -> 200
    const allowed = await fetch(`${baseUrl}/api/v1/operator/escalations`, {
      headers: { authorization: "Bearer op-agent-token" },
    });
    expect(allowed.status).toBe(200);
    const allowedBody = (await allowed.json()) as { items: unknown[]; actorId: string };
    expect(allowedBody.actorId).toBe("agent-42");
    expect(allowedBody.items).toHaveLength(1);

    // Confirm auth.denied audit entries recorded for both denials without leaking tokens
    expect(deniedAudits).toHaveLength(2);
    expect(JSON.stringify(deniedAudits)).not.toContain("visitor-token");
  });
});
