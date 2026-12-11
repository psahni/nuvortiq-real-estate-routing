import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  OperatorRoleSchema,
  redactPii,
  type ApiErrorResponse,
  type OperatorRole,
} from "@nuvortiq/shared";
import {
  resolveCorrelationId,
  type HeaderMap,
} from "./validateTurnRequest.js";

export interface VerifiedPrincipal {
  actorId: string;
  role: string;
}

export interface OperatorPrincipal {
  actorId: string;
  role: OperatorRole;
}

/**
 * Server-side token verifier contract. Implementations verify a Bearer token
 * cryptographically or against a trusted server-side session/IdP store.
 */
export type OperatorTokenVerifier = (
  token: string,
) => Promise<VerifiedPrincipal | null> | VerifiedPrincipal | null;

export type AuthDeniedReason =
  | "MISSING_AUTH_HEADER"
  | "INVALID_AUTH_SCHEME"
  | "INVALID_OR_EXPIRED_TOKEN"
  | "INSUFFICIENT_ROLE";

/**
 * Strictly PII-free `auth.denied` audit record (`LLD §7.2`, `EC-08`, `AC-08`).
 */
export interface AuthDeniedAuditEntry {
  auditId: string;
  correlationId: string;
  eventType: "auth.denied";
  path: string;
  reason: AuthDeniedReason;
  statusCode: 401 | 403;
  durationMs: number;
  timestamp: string;
}

export type AuthDeniedAuditSink = (
  entry: AuthDeniedAuditEntry,
) => Promise<void> | void;

export interface AuthorizeOperatorRequest {
  headers?: HeaderMap;
  path: string;
}

export interface AuthorizeOperatorOptions {
  verifyToken: OperatorTokenVerifier;
  allowedRoles?: readonly OperatorRole[];
  onAuditDenied?: AuthDeniedAuditSink;
}

export type AuthorizeOperatorResult =
  | {
      ok: true;
      principal: OperatorPrincipal;
      correlationId: string;
      durationMs: number;
    }
  | {
      ok: false;
      statusCode: 401 | 403;
      correlationId: string;
      durationMs: number;
      errorResponse: ApiErrorResponse;
      auditEntry: AuthDeniedAuditEntry;
    };

function readAuthorizationHeader(headers?: HeaderMap): string | undefined {
  if (!headers) {
    return undefined;
  }
  for (const [key, rawValue] of Object.entries(headers)) {
    if (key.toLowerCase() === "authorization") {
      return Array.isArray(rawValue) ? rawValue[0] : rawValue;
    }
  }
  return undefined;
}

function sha256Buffer(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Constant-time in-memory token verifier for MVP/local configuration and tests.
 * Never exposes or logs raw tokens.
 */
export function createStaticOperatorTokenVerifier(
  tokens: Record<string, VerifiedPrincipal>,
): OperatorTokenVerifier {
  const entries = Object.entries(tokens).map(([token, principal]) => ({
    digest: sha256Buffer(token),
    principal,
  }));

  return (candidateToken: string): VerifiedPrincipal | null => {
    if (!candidateToken) {
      return null;
    }
    const candidateDigest = sha256Buffer(candidateToken);
    for (const entry of entries) {
      if (timingSafeEqual(candidateDigest, entry.digest)) {
        return { ...entry.principal };
      }
    }
    return null;
  };
}

/**
 * Server-side RBAC authorization guard for `/api/v1/operator/*` (`T-04`, `EC-08`, `AC-08`).
 *
 * - Extracts `Authorization: Bearer <token>` and verifies it server-side via `verifyToken`.
 * - Ignores any client-supplied role headers (`x-role`, `x-operator-role`, etc.).
 * - Rejects missing/invalid tokens with `401 UNAUTHORIZED` and non-operator roles with `403 FORBIDDEN`.
 * - Emits a strictly PII-free `auth.denied` audit entry on every denial.
 */
export async function authorizeOperatorAccess(
  request: AuthorizeOperatorRequest,
  options: AuthorizeOperatorOptions,
): Promise<AuthorizeOperatorResult> {
  const startedAt = performance.now();
  const correlationId = resolveCorrelationId(request.headers);
  const safePath = redactPii(request.path.split("?")[0] ?? "/");
  const allowedRoles = options.allowedRoles ?? (["AGENT", "ADMIN"] as const);

  const deny = async (
    statusCode: 401 | 403,
    reason: AuthDeniedReason,
  ): Promise<AuthorizeOperatorResult> => {
    const durationMs = Number((performance.now() - startedAt).toFixed(3));
    const auditEntry: AuthDeniedAuditEntry = {
      auditId: randomUUID(),
      correlationId,
      eventType: "auth.denied",
      path: safePath,
      reason,
      statusCode,
      durationMs,
      timestamp: new Date().toISOString(),
    };

    await options.onAuditDenied?.(auditEntry);

    const errorResponse: ApiErrorResponse = {
      error: {
        code: statusCode === 401 ? "UNAUTHORIZED" : "FORBIDDEN",
        message: "Access denied.",
        correlationId,
      },
    };

    return {
      ok: false,
      statusCode,
      correlationId,
      durationMs,
      errorResponse,
      auditEntry,
    };
  };

  const authHeader = readAuthorizationHeader(request.headers)?.trim();
  if (!authHeader) {
    return deny(401, "MISSING_AUTH_HEADER");
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
  if (!match || !match[1]) {
    return deny(401, "INVALID_AUTH_SCHEME");
  }

  let verified: VerifiedPrincipal | null = null;
  try {
    verified = await options.verifyToken(match[1]);
  } catch {
    return deny(401, "INVALID_OR_EXPIRED_TOKEN");
  }

  if (!verified || !verified.actorId.trim()) {
    return deny(401, "INVALID_OR_EXPIRED_TOKEN");
  }

  const parsedRole = OperatorRoleSchema.safeParse(verified.role);
  if (!parsedRole.success || !allowedRoles.includes(parsedRole.data)) {
    return deny(403, "INSUFFICIENT_ROLE");
  }

  return {
    ok: true,
    principal: {
      actorId: verified.actorId.trim(),
      role: parsedRole.data,
    },
    correlationId,
    durationMs: Number((performance.now() - startedAt).toFixed(3)),
  };
}
