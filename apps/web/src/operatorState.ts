/**
 * Pure state controller for `OperatorQueueView` (`LLD §5.4`, `EC-08`, `AC-08`).
 *
 * Responsibilities:
 * - Authenticates against `/api/v1/operator/*` using a Bearer token (`AGENT` / `ADMIN`).
 * - Handles `401 UNAUTHORIZED` and `403 FORBIDDEN` cleanly by clearing sensitive queue state
 *   and presenting clear, user-safe messages.
 * - Loads escalated handoffs (`HandoffBrief[]`) and PII-safe leads (`LeadSummary[]`).
 * - Updates escalation status / priority / note via `PATCH /api/v1/operator/escalations/:escalationId`.
 */

import type {
  EscalationStatus,
  HandoffBrief,
  LeadPriority,
  LeadSummary,
  OperatorPatchRequest,
} from "@nuvortiq/shared";
import { ApiClientError, type ApiClient } from "./apiClient.js";

export type OperatorAuthErrorKind = "UNAUTHORIZED" | "FORBIDDEN" | "OTHER";

export interface OperatorAuthError {
  kind: OperatorAuthErrorKind;
  status: number;
  message: string;
  correlationId?: string;
}

export interface OperatorQueueState {
  authToken: string;
  statusFilter: EscalationStatus | "";
  priorityFilter: LeadPriority | "";
  escalations: HandoffBrief[];
  leads: LeadSummary[];
  loading: boolean;
  updatingEscalationId: string | null;
  hasLoadedOnce: boolean;
  authError: OperatorAuthError | null;
  actionError: string | null;
  feedbackMessage: string | null;
  lastCorrelationId: string | null;
}

export interface CreateOperatorStateOptions {
  authToken?: string;
  statusFilter?: EscalationStatus | "";
  priorityFilter?: LeadPriority | "";
}

export function createOperatorQueueState(
  options: CreateOperatorStateOptions = {},
): OperatorQueueState {
  return {
    authToken: options.authToken ?? "",
    statusFilter: options.statusFilter ?? "",
    priorityFilter: options.priorityFilter ?? "",
    escalations: [],
    leads: [],
    loading: false,
    updatingEscalationId: null,
    hasLoadedOnce: false,
    authError: null,
    actionError: null,
    feedbackMessage: null,
    lastCorrelationId: null,
  };
}

export function classifyOperatorError(error: unknown): OperatorAuthError {
  if (error instanceof ApiClientError) {
    if (error.status === 401 || error.code === "UNAUTHORIZED") {
      return {
        kind: "UNAUTHORIZED",
        status: 401,
        message:
          "Unauthorized (401): Please enter a valid operator Bearer token (AGENT or ADMIN).",
        correlationId: error.correlationId,
      };
    }
    if (error.status === 403 || error.code === "FORBIDDEN") {
      return {
        kind: "FORBIDDEN",
        status: 403,
        message:
          "Forbidden (403): This token does not have AGENT or ADMIN permissions to view operator queues.",
        correlationId: error.correlationId,
      };
    }
    return {
      kind: "OTHER",
      status: error.status,
      message: `${error.message} (${error.code})`,
      correlationId: error.correlationId,
    };
  }
  return {
    kind: "OTHER",
    status: 0,
    message: "Failed to contact operator endpoints. Please try again.",
  };
}

/**
 * Fetches escalated handoffs and leads using the current Bearer token and filters.
 * Clears any previously loaded queue data if `401` or `403` is returned (`EC-08`).
 */
export async function loadOperatorQueue(
  state: OperatorQueueState,
  client: ApiClient,
): Promise<OperatorQueueState> {
  const escFilter = {
    ...(state.statusFilter ? { status: state.statusFilter } : {}),
    ...(state.priorityFilter ? { priority: state.priorityFilter } : {}),
  };
  const leadFilter = {
    ...(state.priorityFilter ? { priority: state.priorityFilter } : {}),
  };

  try {
    const [escResult, leadResult] = await Promise.all([
      client.listEscalations(state.authToken, escFilter),
      client.listLeads(state.authToken, leadFilter),
    ]);

    return {
      ...state,
      escalations: escResult.data.items,
      leads: leadResult.data.items,
      loading: false,
      hasLoadedOnce: true,
      authError: null,
      actionError: null,
      lastCorrelationId: escResult.correlationId,
    };
  } catch (error) {
    const classified = classifyOperatorError(error);
    const shouldClearSensitiveData =
      classified.kind === "UNAUTHORIZED" || classified.kind === "FORBIDDEN";

    return {
      ...state,
      escalations: shouldClearSensitiveData ? [] : state.escalations,
      leads: shouldClearSensitiveData ? [] : state.leads,
      loading: false,
      hasLoadedOnce: true,
      authError: classified,
      actionError: null,
      feedbackMessage: null,
      lastCorrelationId: classified.correlationId ?? state.lastCorrelationId,
    };
  }
}

/**
 * Updates an escalation via `PATCH /api/v1/operator/escalations/:escalationId`.
 */
export async function updateOperatorEscalation(
  state: OperatorQueueState,
  client: ApiClient,
  escalationId: string,
  patch: OperatorPatchRequest,
): Promise<OperatorQueueState> {
  try {
    const result = await client.patchEscalation(
      state.authToken,
      escalationId,
      patch,
    );
    const updatedBrief = result.data;

    const updatedEscalations = state.escalations.map((item) =>
      item.escalationId === updatedBrief.escalationId ? updatedBrief : item,
    );

    const statusLabel = updatedBrief.status ?? "UPDATED";
    return {
      ...state,
      escalations: updatedEscalations,
      updatingEscalationId: null,
      authError: null,
      actionError: null,
      feedbackMessage: `Escalation ${updatedBrief.escalationId} updated to ${statusLabel} (Priority: ${updatedBrief.priority}).`,
      lastCorrelationId: result.correlationId,
    };
  } catch (error) {
    const classified = classifyOperatorError(error);
    if (classified.kind === "UNAUTHORIZED" || classified.kind === "FORBIDDEN") {
      return {
        ...state,
        escalations: [],
        leads: [],
        updatingEscalationId: null,
        authError: classified,
        actionError: null,
        feedbackMessage: null,
        lastCorrelationId: classified.correlationId ?? state.lastCorrelationId,
      };
    }

    return {
      ...state,
      updatingEscalationId: null,
      actionError: classified.message,
      feedbackMessage: null,
      lastCorrelationId: classified.correlationId ?? state.lastCorrelationId,
    };
  }
}
