/**
 * Protected Operator Queue View (`OperatorQueueView`, `LLD §5.4`, `EC-08`, `AC-08`).
 *
 * Displays:
 * - Bearer token authentication bar with clean `401` / `403` error handling
 * - Escalated handoffs (`HandoffBrief`) with status/priority update controls (`PATCH /api/v1/operator/escalations/:escalationId`)
 * - Qualified leads (`LeadSummary`, strictly PII-safe: shows `contactProvided` only, never raw contact PII)
 */

import {
  ESCALATION_STATUSES,
  LEAD_PRIORITIES,
  redactPii,
  type EscalationStatus,
  type HandoffBrief,
  type LeadPriority,
  type LeadSummary,
  type OperatorPatchRequest,
} from "@nuvortiq/shared";
import type { ApiClient } from "./apiClient.js";
import { escapeHtml } from "./htmlEscape.js";
import {
  createOperatorQueueState,
  loadOperatorQueue,
  updateOperatorEscalation,
  type OperatorQueueState,
} from "./operatorState.js";

function renderPriorityPill(priority: LeadPriority): string {
  return `<span class="badge badge-priority badge-priority-${priority.toLowerCase()}">${escapeHtml(priority)}</span>`;
}

function renderStatusPill(status: EscalationStatus | undefined): string {
  const value = status ?? "OPEN";
  return `<span class="badge badge-status badge-status-${value.toLowerCase()}">${escapeHtml(value)}</span>`;
}

function renderEscalationCard(
  brief: HandoffBrief,
  isUpdating: boolean,
): string {
  const signalTags = [
    brief.capturedSignals.intent ? `Intent: ${brief.capturedSignals.intent}` : "",
    brief.capturedSignals.budgetRange
      ? `Budget: ${redactPii(brief.capturedSignals.budgetRange)}`
      : "",
    brief.capturedSignals.areaOrType
      ? `Area/Type: ${redactPii(brief.capturedSignals.areaOrType)}`
      : "",
    brief.capturedSignals.timeline
      ? `Timeline: ${redactPii(brief.capturedSignals.timeline)}`
      : "",
    brief.capturedSignals.contactProvided !== undefined
      ? `Contact: ${brief.capturedSignals.contactProvided ? "Captured (Protected)" : "Not Provided"}`
      : "",
  ]
    .filter(Boolean)
    .map((tag) => `<span class="signal-chip">${escapeHtml(tag)}</span>`)
    .join("");

  const priorityOptions = LEAD_PRIORITIES.map(
    (p) =>
      `<option value="${p}" ${p === brief.priority ? "selected" : ""}>${p}</option>`,
  ).join("");

  const currentStatus = brief.status ?? "OPEN";

  return `
    <article class="escalation-card" data-testid="escalation-card" data-escalation-id="${escapeHtml(brief.escalationId)}">
      <div class="escalation-card-head">
        <div class="escalation-ids">
          <code class="mono-pill">${escapeHtml(brief.escalationId)}</code>
          <span class="muted small">Session: <code>${escapeHtml(brief.sessionId)}</code></span>
          <span class="muted small">Role: <strong>${escapeHtml(brief.role)}</strong></span>
        </div>
        <div class="badge-row">
          ${renderStatusPill(brief.status)}
          ${renderPriorityPill(brief.priority)}
        </div>
      </div>

      <div class="escalation-reason">
        <strong>Reason:</strong> ${escapeHtml(brief.reason)}
        ${brief.assignedTo ? `<span class="muted small"> · Assigned to <code>${escapeHtml(brief.assignedTo)}</code></span>` : ""}
      </div>

      <p class="escalation-summary">${escapeHtml(redactPii(brief.summary))}</p>

      <div class="handoff-signals">
        ${signalTags || `<span class="muted small">No qualification signals captured</span>`}
      </div>

      <div class="handoff-context">
        <span class="muted small">Latest visitor context (PII-redacted):</span>
        <span>${escapeHtml(redactPii(brief.latestMessageContext))}</span>
      </div>

      <div class="escalation-actions" data-escalation-controls="${escapeHtml(brief.escalationId)}">
        <button
          type="button"
          class="btn btn-secondary"
          data-patch-action="CLAIMED"
          data-escalation-id="${escapeHtml(brief.escalationId)}"
          ${isUpdating || currentStatus === "CLAIMED" ? "disabled" : ""}
        >
          ${isUpdating ? "Saving..." : "Claim"}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          data-patch-action="RESOLVED"
          data-escalation-id="${escapeHtml(brief.escalationId)}"
          ${isUpdating || currentStatus === "RESOLVED" ? "disabled" : ""}
        >
          ${isUpdating ? "Saving..." : "Resolve"}
        </button>

        <label class="field-inline">
          <span>Priority</span>
          <select data-priority-select="${escapeHtml(brief.escalationId)}" ${isUpdating ? "disabled" : ""}>
            ${priorityOptions}
          </select>
        </label>

        <input
          type="text"
          class="note-input"
          data-note-input="${escapeHtml(brief.escalationId)}"
          placeholder="Optional operator note..."
          maxlength="300"
          ${isUpdating ? "disabled" : ""}
        />

        <button
          type="button"
          class="btn btn-ghost"
          data-patch-custom="${escapeHtml(brief.escalationId)}"
          ${isUpdating ? "disabled" : ""}
        >
          Save Override
        </button>
      </div>
    </article>
  `;
}

function renderLeadsTable(leads: LeadSummary[]): string {
  if (leads.length === 0) {
    return `<div class="empty-state">No qualified leads match the current filter.</div>`;
  }

  const rows = leads
    .map(
      (lead) => `
      <tr data-testid="lead-row">
        <td><code>${escapeHtml(lead.leadId)}</code></td>
        <td><code>${escapeHtml(lead.sessionId)}</code></td>
        <td>${renderPriorityPill(lead.priority)}</td>
        <td>${escapeHtml(lead.intent ?? "—")}</td>
        <td>${escapeHtml(lead.budgetRange ? redactPii(lead.budgetRange) : "—")}</td>
        <td>${escapeHtml(lead.areaOrType ? redactPii(lead.areaOrType) : "—")}</td>
        <td>${escapeHtml(lead.timeline ? redactPii(lead.timeline) : "—")}</td>
        <td>${lead.contactProvided ? `<span class="badge badge-grounded">Yes (Protected)</span>` : `<span class="muted">No</span>`}</td>
      </tr>
    `,
    )
    .join("");

  return `
    <div class="table-wrap">
      <table class="leads-table" data-testid="leads-table">
        <thead>
          <tr>
            <th>Lead ID</th>
            <th>Session</th>
            <th>Priority</th>
            <th>Intent</th>
            <th>Budget</th>
            <th>Area / Type</th>
            <th>Timeline</th>
            <th>Contact</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

/**
 * Pure HTML renderer for `OperatorQueueView`.
 */
export function renderOperatorQueueHtml(state: OperatorQueueState): string {
  const statusOptions = [
    `<option value="" ${state.statusFilter === "" ? "selected" : ""}>All Statuses</option>`,
    ...ESCALATION_STATUSES.map(
      (s) =>
        `<option value="${s}" ${state.statusFilter === s ? "selected" : ""}>${s}</option>`,
    ),
  ].join("");

  const priorityOptions = [
    `<option value="" ${state.priorityFilter === "" ? "selected" : ""}>All Priorities</option>`,
    ...LEAD_PRIORITIES.map(
      (p) =>
        `<option value="${p}" ${state.priorityFilter === p ? "selected" : ""}>${p}</option>`,
    ),
  ].join("");

  const authErrorBanner = state.authError
    ? `
      <div
        class="alert ${state.authError.kind === "FORBIDDEN" ? "alert-warning" : "alert-error"}"
        role="alert"
        data-testid="operator-auth-error"
        data-error-kind="${escapeHtml(state.authError.kind)}"
      >
        <div>
          <strong>${escapeHtml(state.authError.kind === "UNAUTHORIZED" ? "Authentication Required" : state.authError.kind === "FORBIDDEN" ? "Access Forbidden" : "Request Error")}</strong>
          <p>${escapeHtml(state.authError.message)}</p>
          ${state.authError.correlationId ? `<div class="muted small">Correlation ID: <code>${escapeHtml(state.authError.correlationId)}</code></div>` : ""}
        </div>
      </div>
    `
    : "";

  const actionErrorBanner = state.actionError
    ? `<div class="alert alert-error" role="alert" data-testid="operator-action-error">${escapeHtml(state.actionError)}</div>`
    : "";

  const feedbackBanner = state.feedbackMessage
    ? `<div class="alert alert-success" role="status" data-testid="operator-feedback">${escapeHtml(state.feedbackMessage)}</div>`
    : "";

  const escalationsContent =
    state.authError &&
    (state.authError.kind === "UNAUTHORIZED" ||
      state.authError.kind === "FORBIDDEN")
      ? `<div class="empty-state">Sign in with an authorized <code>AGENT</code> or <code>ADMIN</code> bearer token to view escalations and leads.</div>`
      : state.escalations.length === 0
        ? `<div class="empty-state">${state.hasLoadedOnce ? "No escalations match the current filter." : "Enter an operator bearer token and click Load Queue."}</div>`
        : state.escalations
            .map((brief) =>
              renderEscalationCard(
                brief,
                state.updatingEscalationId === brief.escalationId,
              ),
            )
            .join("");

  const leadsContent =
    state.authError &&
    (state.authError.kind === "UNAUTHORIZED" ||
      state.authError.kind === "FORBIDDEN")
      ? ""
      : `
        <div class="queue-section">
          <h3>Qualified Leads (${state.leads.length})</h3>
          ${renderLeadsTable(state.leads)}
        </div>
      `;

  return `
    <section class="panel operator-panel" aria-label="Operator Queue View">
      <header class="panel-header">
        <div>
          <h2>Operator Escalation &amp; Lead Queue</h2>
          <p class="subtitle">Server-side RBAC protected (<code>AGENT</code> / <code>ADMIN</code>). Review structured handoff briefs, claim or resolve escalations, and monitor qualified leads without exposing raw contact PII.</p>
        </div>
      </header>

      <form class="operator-auth-bar" data-form="operator-auth">
        <label class="field-grow">
          <span>Operator Bearer Token</span>
          <input
            type="password"
            name="bearerToken"
            value="${escapeHtml(state.authToken)}"
            placeholder="e.g. dev-agent-token (local dev)"
            autocomplete="off"
          />
        </label>

        <label class="field-inline">
          <span>Status</span>
          <select name="statusFilter" ${state.loading ? "disabled" : ""}>${statusOptions}</select>
        </label>

        <label class="field-inline">
          <span>Priority</span>
          <select name="priorityFilter" ${state.loading ? "disabled" : ""}>${priorityOptions}</select>
        </label>

        <button type="submit" class="btn btn-primary" ${state.loading ? "disabled" : ""}>
          ${state.loading ? "Loading..." : "Load Queue"}
        </button>
      </form>

      ${authErrorBanner}
      ${actionErrorBanner}
      ${feedbackBanner}

      <div class="queue-section">
        <h3>Escalated Handoffs (${state.escalations.length})</h3>
        <div class="escalations-list" data-testid="escalations-list">
          ${escalationsContent}
        </div>
      </div>

      ${leadsContent}
    </section>
  `;
}

export interface MountedOperatorQueueView {
  getState(): OperatorQueueState;
  refresh(): Promise<void>;
  destroy(): void;
}

/**
 * Mounts an interactive `OperatorQueueView` into a DOM container.
 */
export function mountOperatorQueueView(
  container: HTMLElement,
  client: ApiClient,
  initialState?: OperatorQueueState,
): MountedOperatorQueueView {
  let state = initialState ?? createOperatorQueueState();

  function render(): void {
    container.innerHTML = renderOperatorQueueHtml(state);
    bindEvents();
  }

  async function refresh(): Promise<void> {
    if (state.loading) {
      return;
    }
    state = { ...state, loading: true, actionError: null, feedbackMessage: null };
    render();
    state = await loadOperatorQueue(state, client);
    render();
  }

  async function submitPatch(
    escalationId: string,
    patch: OperatorPatchRequest,
  ): Promise<void> {
    if (state.updatingEscalationId) {
      return;
    }
    state = {
      ...state,
      updatingEscalationId: escalationId,
      actionError: null,
      feedbackMessage: null,
    };
    render();
    state = await updateOperatorEscalation(state, client, escalationId, patch);
    render();
  }

  function bindEvents(): void {
    const authForm = container.querySelector<HTMLFormElement>(
      'form[data-form="operator-auth"]',
    );
    const readFormControls = () => {
      const tokenInput = authForm?.querySelector<HTMLInputElement>(
        'input[name="bearerToken"]',
      );
      const statusSelect = authForm?.querySelector<HTMLSelectElement>(
        'select[name="statusFilter"]',
      );
      const prioritySelect = authForm?.querySelector<HTMLSelectElement>(
        'select[name="priorityFilter"]',
      );
      state = {
        ...state,
        authToken: tokenInput?.value ?? state.authToken,
        statusFilter: (statusSelect?.value ?? "") as EscalationStatus | "",
        priorityFilter: (prioritySelect?.value ?? "") as LeadPriority | "",
      };
    };

    authForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      readFormControls();
      await refresh();
    });

    const autoRefreshOnFilterChange = async () => {
      readFormControls();
      if (state.hasLoadedOnce && !state.authError && state.authToken.trim()) {
        await refresh();
      }
    };

    authForm
      ?.querySelector<HTMLSelectElement>('select[name="statusFilter"]')
      ?.addEventListener("change", autoRefreshOnFilterChange);
    authForm
      ?.querySelector<HTMLSelectElement>('select[name="priorityFilter"]')
      ?.addEventListener("change", autoRefreshOnFilterChange);

    container
      .querySelectorAll<HTMLButtonElement>("button[data-patch-action]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const escalationId = button.dataset.escalationId;
          const nextStatus = button.dataset.patchAction as
            | "CLAIMED"
            | "RESOLVED"
            | undefined;
          if (!escalationId || !nextStatus) {
            return;
          }
          await submitPatch(escalationId, { status: nextStatus });
        });
      });

    container
      .querySelectorAll<HTMLButtonElement>("button[data-patch-custom]")
      .forEach((button) => {
        button.addEventListener("click", async () => {
          const escalationId = button.dataset.patchCustom;
          if (!escalationId) {
            return;
          }
          const prioritySelect = container.querySelector<HTMLSelectElement>(
            `select[data-priority-select="${CSS.escape(escalationId)}"]`,
          );
          const noteInput = container.querySelector<HTMLInputElement>(
            `input[data-note-input="${CSS.escape(escalationId)}"]`,
          );

          const patch: OperatorPatchRequest = {};
          if (prioritySelect?.value) {
            patch.priorityOverride = prioritySelect.value as LeadPriority;
          }
          const trimmedNote = noteInput?.value.trim();
          if (trimmedNote) {
            patch.note = trimmedNote;
          }
          await submitPatch(escalationId, patch);
        });
      });
  }

  render();

  return {
    getState: () => state,
    refresh,
    destroy: () => {
      container.innerHTML = "";
    },
  };
}
