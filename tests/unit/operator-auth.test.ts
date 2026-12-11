import { describe, expect, it } from "vitest";
import {
  authorizeOperatorAccess,
  createStaticOperatorTokenVerifier,
  type AuthDeniedAuditEntry,
} from "@nuvortiq/api";

const verifyToken = createStaticOperatorTokenVerifier({
  "token-agent-secret-123": { actorId: "agent-01", role: "AGENT" },
  "token-admin-secret-456": { actorId: "admin-01", role: "ADMIN" },
  "token-visitor-secret-789": { actorId: "visitor-01", role: "VISITOR" },
});

describe("authorizeOperatorAccess (T-04, EC-08, AC-08)", () => {
  it("allows valid AGENT and ADMIN Bearer tokens", async () => {
    const agentRes = await authorizeOperatorAccess(
      {
        path: "/api/v1/operator/escalations",
        headers: {
          authorization: "Bearer token-agent-secret-123",
          "x-correlation-id": "corr-op-1",
        },
      },
      { verifyToken },
    );

    expect(agentRes.ok).toBe(true);
    if (!agentRes.ok) return;
    expect(agentRes.principal).toEqual({ actorId: "agent-01", role: "AGENT" });
    expect(agentRes.correlationId).toBe("corr-op-1");
    expect(agentRes.durationMs).toBeGreaterThanOrEqual(0);

    const adminRes = await authorizeOperatorAccess(
      {
        path: "/api/v1/operator/leads",
        headers: { Authorization: "Bearer token-admin-secret-456" },
      },
      { verifyToken, allowedRoles: ["ADMIN"] },
    );
    expect(adminRes.ok).toBe(true);
  });

  it("rejects missing, non-Bearer, or invalid tokens with 401 UNAUTHORIZED and ignores client-supplied role headers", async () => {
    const audits: AuthDeniedAuditEntry[] = [];

    const missingAuth = await authorizeOperatorAccess(
      {
        path: "/api/v1/operator/escalations",
        headers: {
          "x-role": "ADMIN",
          "x-operator-role": "AGENT",
        },
      },
      { verifyToken, onAuditDenied: (entry) => audits.push(entry) },
    );

    expect(missingAuth.ok).toBe(false);
    if (!missingAuth.ok) {
      expect(missingAuth.statusCode).toBe(401);
      expect(missingAuth.errorResponse.error.code).toBe("UNAUTHORIZED");
      expect(missingAuth.auditEntry.reason).toBe("MISSING_AUTH_HEADER");
    }

    const wrongScheme = await authorizeOperatorAccess(
      {
        path: "/api/v1/operator/escalations",
        headers: { authorization: "Basic dXNlcjpwYXNz" },
      },
      { verifyToken, onAuditDenied: (entry) => audits.push(entry) },
    );
    expect(wrongScheme.ok).toBe(false);
    if (!wrongScheme.ok) {
      expect(wrongScheme.statusCode).toBe(401);
      expect(wrongScheme.auditEntry.reason).toBe("INVALID_AUTH_SCHEME");
    }

    const invalidToken = await authorizeOperatorAccess(
      {
        path: "/api/v1/operator/escalations",
        headers: { authorization: "Bearer bad-secret-token-value" },
      },
      { verifyToken, onAuditDenied: (entry) => audits.push(entry) },
    );
    expect(invalidToken.ok).toBe(false);
    if (!invalidToken.ok) {
      expect(invalidToken.statusCode).toBe(401);
      expect(invalidToken.auditEntry.reason).toBe("INVALID_OR_EXPIRED_TOKEN");
    }

    expect(audits).toHaveLength(3);
    expect(JSON.stringify(audits)).not.toContain("bad-secret-token-value");
  });

  it("rejects authenticated non-operator roles with 403 FORBIDDEN even if x-role header claims ADMIN", async () => {
    const audits: AuthDeniedAuditEntry[] = [];

    const forbidden = await authorizeOperatorAccess(
      {
        path: "/api/v1/operator/leads?email=buyer@example.com",
        headers: {
          authorization: "Bearer token-visitor-secret-789",
          "x-role": "ADMIN",
        },
      },
      { verifyToken, onAuditDenied: (entry) => audits.push(entry) },
    );

    expect(forbidden.ok).toBe(false);
    if (forbidden.ok) return;

    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.errorResponse.error.code).toBe("FORBIDDEN");
    expect(forbidden.errorResponse.error.message).toBe("Access denied.");
    expect(forbidden.auditEntry.eventType).toBe("auth.denied");
    expect(forbidden.auditEntry.reason).toBe("INSUFFICIENT_ROLE");
    expect(forbidden.auditEntry.path).toBe("/api/v1/operator/leads");

    const serialized = JSON.stringify({ forbidden, audits });
    expect(serialized).not.toContain("buyer@example.com");
    expect(serialized).not.toContain("token-visitor-secret-789");
  });

  it("enforces restricted allowedRoles subsets (e.g. ADMIN-only action rejects AGENT)", async () => {
    const res = await authorizeOperatorAccess(
      {
        path: "/api/v1/operator/admin-action",
        headers: { authorization: "Bearer token-agent-secret-123" },
      },
      { verifyToken, allowedRoles: ["ADMIN"] },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.statusCode).toBe(403);
      expect(res.auditEntry.reason).toBe("INSUFFICIENT_ROLE");
    }
  });
});
