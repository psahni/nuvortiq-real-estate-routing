/**
 * Protected Operator Queue View (`OperatorQueueView`, `002-simplified-demo-ui`).
 *
 * Displays:
 * - Warm Ivory + Deep Maroon / Rose-Crimson operator console
 * - Bearer token authentication & filter bar with clean `401` / `403` error handling and state clearing
 * - Escalated handoffs (`HandoffBrief`) with human-friendly status/priority pills and PATCH controls
 * - Qualified leads (`LeadSummary`, strictly PII-safe lead cards: shows `Protected` only, never raw contact PII)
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
import { LEAD_PRIORITY_META } from "./chatState.js";
import { escapeHtml } from "./htmlEscape.js";
import {
  createOperatorQueueState,
  loadOperatorQueue,
  updateOperatorEscalation,
  type OperatorQueueState,
} from "./operatorState.js";

const STATUS_LABELS: Record<EscalationStatus, string> = {
  OPEN: "Open",
  CLAIMED: "Claimed",
  RESOLVED: "Resolved",
};

const SHIELD_ICON_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.8L13 3.8V7.8C13 11 10.8 13.4 8 14.3C5.2 13.4 3 11 3 7.8V3.8L8 1.8Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

function renderPriorityPill(priority: LeadPriority): string {
  const meta = LEAD_PRIORITY_META[priority];
  return `<span class="badge badge-priority-${meta.tone}" data-priority="${escapeHtml(priority)}"><span class="badge-dot" aria-hidden="true"></span>${escapeHtml(meta.label)}</span>`;
}

function renderStatusPill(status: EscalationStatus | undefined): string {
  const value = status ?? "OPEN";
  return `<span class="badge badge-status-${value.toLowerCase()}" data-status="${escapeHtml(value)}">${escapeHtml(STATUS_LABELS[value])}</span>`;
}

function formatReasonTitle(reason: string): string {
  return reason
    .toLowerCase()
    .split("_")
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

function renderEscalationCard(
  brief: HandoffBrief,
  isUpdating: boolean,
): string {
  const signalChips: string[] = [];
  if (brief.capturedSignals.intent) {
    signalChips.push(
      `<span class="signal-chip"><strong>Intent:</strong> ${escapeHtml(formatReasonTitle(brief.capturedSignals.intent))}</span>`,
    );
  }
  if (brief.capturedSignals.areaOrType) {
    signalChips.push(
      `<span class="signal-chip"><strong>Area:</strong> ${escapeHtml(redactPii(brief.capturedSignals.areaOrType))}</span>`,
    );
  }
  if (brief.capturedSignals.budgetRange) {
    signalChips.push(
      `<span class="signal-chip"><strong>Budget:</strong> ${escapeHtml(redactPii(brief.capturedSignals.budgetRange))}</span>`,
    );
  }
  if (brief.capturedSignals.timeline) {
    signalChips.push(
      `<span class="signal-chip"><strong>Timeline:</strong> ${escapeHtml(redactPii(brief.capturedSignals.timeline))}</span>`,
    );
  }
  if (brief.capturedSignals.contactProvided !== undefined) {
    signalChips.push(
      brief.capturedSignals.contactProvided
        ? `<span class="signal-chip signal-chip-protected">${SHIELD_ICON_SVG}<strong>Contact:</strong> Protected</span>`
        : `<span class="signal-chip"><strong>Contact:</strong> Not provided</span>`,
    );
  }

  const priorityOptions = LEAD_PRIORITIES.map(
    (p) =>
      `<option value="${p}" ${p === brief.priority ? "selected" : ""}>${escapeHtml(LEAD_PRIORITY_META[p].label)}</option>`,
  ).join("");

  const currentStatus = brief.status ?? "OPEN";

  return `
    <article class="escalation-card" data-testid="escalation-card" data-escalation-id="${escapeHtml(brief.escalationId)}">
      <div class="escalation-card-body">
        <div class="escalation-card-head">
          <div class="escalation-heading-group">
            <h4 class="escalation-title">${escapeHtml(formatReasonTitle(brief.reason))}</h4>
            <div class="escalation-submeta">
              <span>Role: <strong>${escapeHtml(formatReasonTitle(brief.role))}</strong></span>
              <span>&middot;</span>
              <span>Ref <code>${escapeHtml(brief.escalationId)}</code></span>
              <span>&middot;</span>
              <span>Session <code>${escapeHtml(brief.sessionId)}</code></span>
              ${brief.assignedTo ? `<span>&middot;</span><span>Assigned to <code>${escapeHtml(brief.assignedTo)}</code></span>` : ""}
            </div>
          </div>
          <div class="badge-row">
            ${renderPriorityPill(brief.priority)}
            ${renderStatusPill(brief.status)}
          </div>
        </div>

        <p class="escalation-summary">${escapeHtml(redactPii(brief.summary))}</p>

        <div class="handoff-signals-row">
          ${signalChips.length > 0 ? signalChips.join("") : `<span class="muted small">No qualification signals captured</span>`}
        </div>

        <div class="escalation-context">
          <span class="context-label">Latest visitor context (PII-redacted)</span>
          <p class="context-body">${escapeHtml(redactPii(brief.latestMessageContext))}</p>
        </div>
      </div>

      <div class="escalation-actions" data-escalation-controls="${escapeHtml(brief.escalationId)}">
        <div class="escalation-status-actions">
          <button
            type="button"
            class="btn btn-outline"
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
        </div>

        <div class="escalation-override-actions">
          <select
            id="priority-override-${escapeHtml(brief.escalationId)}"
            name="priorityOverride"
            aria-label="Priority override"
            data-priority-select="${escapeHtml(brief.escalationId)}"
            ${isUpdating ? "disabled" : ""}
          >
            ${priorityOptions}
          </select>

          <input
            type="text"
            id="operator-note-${escapeHtml(brief.escalationId)}"
            name="operatorNote"
            class="note-input"
            data-note-input="${escapeHtml(brief.escalationId)}"
            placeholder="Add operator note..."
            maxlength="300"
            ${isUpdating ? "disabled" : ""}
          />

          <button
            type="button"
            class="btn btn-outline"
            data-patch-custom="${escapeHtml(brief.escalationId)}"
            ${isUpdating ? "disabled" : ""}
          >
            Save Override
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderLeadCards(leads: LeadSummary[]): string {
  if (leads.length === 0) {
    return `<div class="empty-state">No qualified leads match the current filter.</div>`;
  }

  const cards = leads
    .map(
      (lead) => `
      <article class="lead-card" data-testid="lead-card" data-lead-id="${escapeHtml(lead.leadId)}">
        <div class="lead-card-head">
          <div class="lead-card-identity">
            <code class="lead-id" title="${escapeHtml(lead.leadId)}">${escapeHtml(lead.leadId)}</code>
            <span class="lead-intent">${escapeHtml(lead.intent ? formatReasonTitle(lead.intent) : "General Enquiry")}</span>
          </div>
          ${renderPriorityPill(lead.priority)}
        </div>

        <dl class="lead-card-grid">
          <div class="lead-metric">
            <dt>Area / Type</dt>
            <dd>${escapeHtml(lead.areaOrType ? redactPii(lead.areaOrType) : "—")}</dd>
          </div>
          <div class="lead-metric">
            <dt>Budget</dt>
            <dd class="tabular">${escapeHtml(lead.budgetRange ? redactPii(lead.budgetRange) : "—")}</dd>
          </div>
          <div class="lead-metric">
            <dt>Timeline</dt>
            <dd class="tabular">${escapeHtml(lead.timeline ? redactPii(lead.timeline) : "—")}</dd>
          </div>
          <div class="lead-metric">
            <dt>Session</dt>
            <dd><code>${escapeHtml(lead.sessionId)}</code></dd>
          </div>
        </dl>

        <div class="lead-card-footer">
          ${
            lead.contactProvided
              ? `<span class="signal-chip signal-chip-protected">${SHIELD_ICON_SVG}<strong>Contact:</strong> Protected</span>`
              : `<span class="signal-chip"><strong>Contact:</strong> Not provided</span>`
          }
        </div>
      </article>
    `,
    )
    .join("");

  return `<div class="leads-grid" data-testid="leads-grid">${cards}</div>`;
}

/**
 * Pure HTML renderer for `OperatorQueueView`.
 */
export function renderOperatorQueueHtml(state: OperatorQueueState): string {
  const statusOptions = [
    `<option value="" ${state.statusFilter === "" ? "selected" : ""}>All Statuses</option>`,
    ...ESCALATION_STATUSES.map(
      (s) =>
        `<option value="${s}" ${state.statusFilter === s ? "selected" : ""}>${escapeHtml(STATUS_LABELS[s])}</option>`,
    ),
  ].join("");

  const priorityOptions = [
    `<option value="" ${state.priorityFilter === "" ? "selected" : ""}>All Priorities</option>`,
    ...LEAD_PRIORITIES.map(
      (p) =>
        `<option value="${p}" ${state.priorityFilter === p ? "selected" : ""}>${escapeHtml(LEAD_PRIORITY_META[p].label)}</option>`,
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

  const isAuthBlocked = Boolean(
    state.authError &&
      (state.authError.kind === "UNAUTHORIZED" ||
        state.authError.kind === "FORBIDDEN"),
  );

  const escalationsContent = isAuthBlocked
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

  const leadsContent = isAuthBlocked
    ? ""
    : `
      <div class="queue-section">
        <div class="section-heading-row">
          <h3 class="section-micro-heading">Qualified Leads</h3>
          <span class="section-count tabular">${state.leads.length}</span>
        </div>
        ${renderLeadCards(state.leads)}
      </div>
    `;

  const openCount = state.escalations.filter(
    (item) => (item.status ?? "OPEN") === "OPEN",
  ).length;

  return `
    <section class="operator-container" aria-label="Operator Queue View">
      <header class="operator-page-head">
        <div>
          <h2>Operator Queue</h2>
          <p>Review specialist handoffs and qualified leads (PII-protected).</p>
        </div>
        <div class="operator-counters tabular">
          <span><strong>${openCount}</strong> Open Escalation${openCount === 1 ? "" : "s"}</span>
          <span class="counter-sep" aria-hidden="true">&middot;</span>
          <span><strong>${state.leads.length}</strong> Qualified Lead${state.leads.length === 1 ? "" : "s"}</span>
        </div>
      </header>

      <form class="operator-auth-bar" data-form="operator-auth">
        <label class="field-stack field-grow" for="operator-bearer-token">
          <span>Operator Bearer Token</span>
          <input
            id="operator-bearer-token"
            type="password"
            name="bearerToken"
            value="${escapeHtml(state.authToken)}"
            placeholder="e.g. dev-agent-token (local dev)"
            autocomplete="off"
          />
        </label>

        <label class="field-stack" for="operator-status-filter">
          <span>Status</span>
          <select id="operator-status-filter" name="statusFilter" ${state.loading ? "disabled" : ""}>${statusOptions}</select>
        </label>

        <label class="field-stack" for="operator-priority-filter">
          <span>Priority</span>
          <select id="operator-priority-filter" name="priorityFilter" ${state.loading ? "disabled" : ""}>${priorityOptions}</select>
        </label>

        <button type="submit" class="btn btn-primary" ${state.loading ? "disabled" : ""}>
          ${state.loading ? "Loading..." : "Load Queue"}
        </button>
      </form>

      ${authErrorBanner}
      ${actionErrorBanner}
      ${feedbackBanner}

      <div class="queue-section">
        <div class="section-heading-row">
          <h3 class="section-micro-heading">Escalations &amp; Specialist Handoffs</h3>
          <span class="section-count tabular">${state.escalations.length}</span>
        </div>
        <div class="escalations-list" data-testid="escalations-list">
          ${escalationsContent}
        </div>
      </div>

      ${leadsContent}

      <footer class="demo-disclaimer" data-testid="operator-demo-disclaimer" role="note">
        Reference demo prototype &middot; Simulated operator handoff queue — not a licensed brokerage platform.
      </footer>
    </section>
  `;
}

export interface MountOperatorQueueOptions {
  onStateChange?: (state: OperatorQueueState) => void;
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
  options?: MountOperatorQueueOptions,
): MountedOperatorQueueView {
  let state = initialState ?? createOperatorQueueState();

  function notify(): void {
    options?.onStateChange?.(state);
  }

  function render(): void {
    container.innerHTML = renderOperatorQueueHtml(state);
    bindEvents();
    notify();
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
