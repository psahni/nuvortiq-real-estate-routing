/**
 * Protected operator endpoints (`T-13`, `NFR-03`, `EC-08`, `AC-08`, `LLD §3.2`, `§3.3`):
 * - `GET /api/v1/operator/escalations`
 * - `GET /api/v1/operator/leads`
 * - `PATCH /api/v1/operator/escalations/:escalationId`
 *
 * Every endpoint enforces server-side RBAC via `authorizeOperatorAccess` (`AGENT` | `ADMIN`)
 * and records `auth.denied` / `operator.override_recorded` audit logs in the `Store`.
 */

import {
  EscalationStatusSchema,
  LeadPrioritySchema,
  OperatorPatchSchema,
  redactPii,
  type ApiErrorResponse,
  type HandoffBrief,
} from "@nuvortiq/shared";
import {
  authorizeOperatorAccess,
  type OperatorTokenVerifier,
} from "../middleware/operatorAuth.js";
import type { HeaderMap } from "../middleware/validateTurnRequest.js";
import {
  buildAuthDeniedAuditRecord,
  buildOperatorOverrideAudit,
  emitStructuredAudit,
  type StructuredAuditSink,
} from "../observability/auditLogger.js";
import {
  toHandoffBrief,
  type LeadSummary,
  type Store,
} from "../store/types.js";

export interface OperatorHandlerDependencies {
  store: Store;
  verifyToken: OperatorTokenVerifier;
  onAuditLog?: StructuredAuditSink;
  nowDate?: () => Date;
}

export interface OperatorRouteResult {
  statusCode: 200 | 400 | 401 | 403 | 404;
  headers: Record<string, string>;
  body:
    | { items: HandoffBrief[] | LeadSummary[]; correlationId: string }
    | HandoffBrief
    | ApiErrorResponse;
}

async function guardOperator(
  path: string,
  headers: HeaderMap | undefined,
  deps: OperatorHandlerDependencies,
) {
  return authorizeOperatorAccess(
    { path, headers },
    {
      verifyToken: deps.verifyToken,
      onAuditDenied: async (entry) => {
        const record = buildAuthDeniedAuditRecord(entry);
        await deps.store.appendAuditLog(record);
        emitStructuredAudit(record, deps.onAuditLog);
      },
    },
  );
}

/**
 * `GET /api/v1/operator/escalations` (`LLD §3.2`).
 */
export async function handleListEscalations(
  input: { path: string; headers?: HeaderMap; query?: URLSearchParams },
  deps: OperatorHandlerDependencies,
): Promise<OperatorRouteResult> {
  const auth = await guardOperator(input.path, input.headers, deps);
  if (!auth.ok) {
    return {
      statusCode: auth.statusCode,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: auth.errorResponse,
    };
  }

  const statusParam = input.query?.get("status") ?? undefined;
  const priorityParam = input.query?.get("priority") ?? undefined;

  const statusParsed = statusParam
    ? EscalationStatusSchema.safeParse(statusParam)
    : undefined;
  const priorityParsed = priorityParam
    ? LeadPrioritySchema.safeParse(priorityParam)
    : undefined;

  if (
    (statusParsed && !statusParsed.success) ||
    (priorityParsed && !priorityParsed.success)
  ) {
    return {
      statusCode: 400,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid query parameters",
          correlationId: auth.correlationId,
        },
      },
    };
  }

  const records = await deps.store.listEscalations({
    ...(statusParsed?.success ? { status: statusParsed.data } : {}),
    ...(priorityParsed?.success ? { priority: priorityParsed.data } : {}),
  });

  return {
    statusCode: 200,
    headers: {
      "content-type": "application/json",
      "x-correlation-id": auth.correlationId,
    },
    body: {
      items: records.map(toHandoffBrief),
      correlationId: auth.correlationId,
    },
  };
}

/**
 * `GET /api/v1/operator/leads` (`LLD §3.2`).
 */
export async function handleListLeads(
  input: { path: string; headers?: HeaderMap; query?: URLSearchParams },
  deps: OperatorHandlerDependencies,
): Promise<OperatorRouteResult> {
  const auth = await guardOperator(input.path, input.headers, deps);
  if (!auth.ok) {
    return {
      statusCode: auth.statusCode,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: auth.errorResponse,
    };
  }

  const priorityParam = input.query?.get("priority") ?? undefined;
  const priorityParsed = priorityParam
    ? LeadPrioritySchema.safeParse(priorityParam)
    : undefined;

  if (priorityParsed && !priorityParsed.success) {
    return {
      statusCode: 400,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid priority filter",
          correlationId: auth.correlationId,
        },
      },
    };
  }

  const items = await deps.store.listLeads({
    ...(priorityParsed?.success ? { priority: priorityParsed.data } : {}),
  });

  return {
    statusCode: 200,
    headers: {
      "content-type": "application/json",
      "x-correlation-id": auth.correlationId,
    },
    body: {
      items,
      correlationId: auth.correlationId,
    },
  };
}

/**
 * `PATCH /api/v1/operator/escalations/:escalationId` (`LLD §3.3`).
 */
export async function handlePatchEscalation(
  input: {
    escalationId: string;
    path: string;
    headers?: HeaderMap;
    rawBody: unknown;
  },
  deps: OperatorHandlerDependencies,
): Promise<OperatorRouteResult> {
  const auth = await guardOperator(input.path, input.headers, deps);
  if (!auth.ok) {
    return {
      statusCode: auth.statusCode,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: auth.errorResponse,
    };
  }

  const parsed = OperatorPatchSchema.safeParse(input.rawBody);
  if (!parsed.success) {
    return {
      statusCode: 400,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid operator update payload",
          correlationId: auth.correlationId,
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.length > 0 ? issue.path.join(".") : "body",
            issue: redactPii(issue.message),
          })),
        },
      },
    };
  }

  const existing = await deps.store.getEscalation(input.escalationId);
  if (!existing) {
    return {
      statusCode: 404,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: {
        error: {
          code: "NOT_FOUND",
          message: "Escalation not found",
          correlationId: auth.correlationId,
        },
      },
    };
  }

  const nowIso = (deps.nowDate ?? (() => new Date()))().toISOString();
  const safeNote =
    parsed.data.note !== undefined ? redactPii(parsed.data.note) : undefined;

  const updated = await deps.store.updateEscalation(input.escalationId, {
    ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
    ...(parsed.data.priorityOverride !== undefined
      ? { priorityOverride: parsed.data.priorityOverride }
      : {}),
    assignedTo: auth.principal.actorId,
    ...(safeNote !== undefined ? { note: safeNote } : {}),
    updatedAt: nowIso,
  });

  if (!updated) {
    return {
      statusCode: 404,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": auth.correlationId,
      },
      body: {
        error: {
          code: "NOT_FOUND",
          message: "Escalation not found",
          correlationId: auth.correlationId,
        },
      },
    };
  }

  const overrideAudit = buildOperatorOverrideAudit({
    correlationId: auth.correlationId,
    sessionId: existing.sessionId,
    actorId: auth.principal.actorId,
    escalationId: existing.escalationId,
    previousState: {
      status: existing.status,
      priority: existing.priority,
      assignedTo: existing.assignedTo ?? null,
    },
    nextState: {
      status: updated.status,
      priority: updated.priority,
      assignedTo: updated.assignedTo ?? null,
    },
    ...(safeNote !== undefined ? { note: safeNote } : {}),
    createdAt: nowIso,
  });

  await deps.store.appendAuditLog(overrideAudit);
  emitStructuredAudit(overrideAudit, deps.onAuditLog);

  return {
    statusCode: 200,
    headers: {
      "content-type": "application/json",
      "x-correlation-id": auth.correlationId,
    },
    body: toHandoffBrief(updated),
  };
}
