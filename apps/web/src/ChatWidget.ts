/**
 * Visitor Chat & Routing UI (`ChatWidget`, `LLD §5.4`).
 *
 * Renders:
 * - Visitor conversation turns with stable `sessionId`, `channel`, and `idempotencyKey`
 * - Routing action badges (`ANSWER_GROUNDED`, `QUALIFY_AND_CAPTURE`, `ESCALATE_TO_HUMAN`, `SAFE_DEFLECTION`)
 * - Source citations (`sourceId`, `title`)
 * - Qualification / priority indicators (strictly PII-free: never exposes raw contact details)
 * - Structured handoff notices on `ESCALATE_TO_HUMAN`
 */

import {
  TURN_CHANNELS,
  type Citation,
  type HandoffBrief,
  type LeadPriority,
  type QualificationSignals,
  type RoutingAction,
  type StepTimingsMs,
  type TurnChannel,
} from "@nuvortiq/shared";
import type { ApiClient } from "./apiClient.js";
import {
  ROUTING_ACTION_META,
  createChatState,
  replayLastSuccessfulAttempt,
  retryFailedAttempt,
  sanitizeForDisplay,
  sendChatMessage,
  type ChatTurnEntry,
  type ChatWidgetState,
} from "./chatState.js";
import { escapeHtml } from "./htmlEscape.js";

const SAMPLE_PROMPTS: ReadonlyArray<{ label: string; text: string }> = [
  {
    label: "Grounded FAQ (Skyline Amenities)",
    text: "What amenities and unit types does Skyline Residency offer?",
  },
  {
    label: "Buyer Qualification",
    text: "I want to buy a 3BHK in Whitefield within 2 months, budget 1.8 Cr. Reach me at buyer@example.com.",
  },
  {
    label: "Viewing Request",
    text: "Can I schedule a property viewing for Skyline Residency this weekend?",
  },
  {
    label: "Legal / Probate Escalation",
    text: "I inherited a property in probate and need legal title transfer advice.",
  },
  {
    label: "Expired / Unsupported Info",
    text: "What was the 2024 festive discount pricing?",
  },
];

function renderRoutingBadge(action: RoutingAction): string {
  const meta = ROUTING_ACTION_META[action];
  return `<span class="badge badge-action badge-${meta.tone}" data-testid="routing-action-badge" title="${escapeHtml(meta.description)}">${escapeHtml(meta.label)}</span>`;
}

function renderPriorityBadge(priority: LeadPriority): string {
  const tone = priority.toLowerCase();
  return `<span class="badge badge-priority badge-priority-${tone}" data-testid="priority-badge">Priority: ${escapeHtml(priority)}</span>`;
}

function renderCitations(citations: Citation[]): string {
  if (citations.length === 0) {
    return "";
  }
  const items = citations
    .map(
      (citation) =>
        `<li class="citation-item" data-testid="citation-item"><span class="citation-id">${escapeHtml(citation.sourceId)}</span> <span class="citation-title">${escapeHtml(citation.title)}</span></li>`,
    )
    .join("");
  return `
    <div class="citations-box" data-testid="citations-box">
      <div class="section-mini-title">Approved Sources</div>
      <ul class="citation-list">${items}</ul>
    </div>
  `;
}

function renderSignalsSummary(signals: QualificationSignals): string {
  const chips: string[] = [];
  if (signals.intent) {
    chips.push(`Intent: ${escapeHtml(signals.intent)}`);
  }
  if (signals.budgetRange) {
    chips.push(`Budget: ${escapeHtml(sanitizeForDisplay(signals.budgetRange))}`);
  }
  if (signals.areaOrType) {
    chips.push(`Area/Type: ${escapeHtml(sanitizeForDisplay(signals.areaOrType))}`);
  }
  if (signals.timeline) {
    chips.push(`Timeline: ${escapeHtml(sanitizeForDisplay(signals.timeline))}`);
  }
  if (signals.contactProvided !== undefined) {
    chips.push(
      `Contact Captured: ${signals.contactProvided ? "Yes (Protected)" : "No"}`,
    );
  }
  if (chips.length === 0) {
    return `<span class="muted">No qualification signals captured yet</span>`;
  }
  return chips
    .map((chip) => `<span class="signal-chip">${chip}</span>`)
    .join("");
}

function renderHandoffNotice(brief?: HandoffBrief): string {
  if (!brief) {
    return `
      <div class="handoff-notice" data-testid="handoff-notice" role="status">
        <div class="handoff-header">Human Specialist Handoff Queued</div>
        <p class="handoff-summary">A licensed specialist has been notified to review your enquiry directly.</p>
      </div>
    `;
  }

  return `
    <div class="handoff-notice" data-testid="handoff-notice" role="status">
      <div class="handoff-header">
        <span>Specialist Handoff Notice</span>
        <span class="mono-pill">${escapeHtml(brief.escalationId)}</span>
      </div>
      <div class="handoff-meta">
        <span>Role: <strong>${escapeHtml(brief.role)}</strong></span>
        <span>Priority: <strong>${escapeHtml(brief.priority)}</strong></span>
        <span>Reason: <strong>${escapeHtml(brief.reason)}</strong></span>
      </div>
      <p class="handoff-summary">${escapeHtml(sanitizeForDisplay(brief.summary))}</p>
      <div class="handoff-signals">${renderSignalsSummary(brief.capturedSignals)}</div>
      <div class="handoff-context">
        <span class="muted">Redacted context:</span> ${escapeHtml(sanitizeForDisplay(brief.latestMessageContext))}
      </div>
    </div>
  `;
}

function renderTimings(timings?: StepTimingsMs): string {
  if (!timings) {
    return "";
  }
  return `
    <details class="timings-details">
      <summary>Turn latency: ${timings.totalMs.toFixed(1)} ms</summary>
      <div class="timings-grid">
        <span>Validate/Dedupe: ${timings.validateAndDedupeMs.toFixed(1)}ms</span>
        <span>Classify: ${timings.classifyMs.toFixed(1)}ms</span>
        <span>Retrieve/Gate: ${timings.retrieveAndGateMs.toFixed(1)}ms</span>
        <span>Score/Route: ${timings.scoreAndRouteMs.toFixed(1)}ms</span>
        <span>Draft: ${timings.draftMs.toFixed(1)}ms</span>
        <span>Persist/Emit: ${timings.persistAndEmitMs.toFixed(1)}ms</span>
      </div>
    </details>
  `;
}

function renderMessageBubble(entry: ChatTurnEntry): string {
  if (entry.sender === "VISITOR") {
    return `
      <article class="chat-bubble chat-bubble-visitor" data-testid="visitor-message">
        <div class="bubble-meta">
          <strong>Visitor</strong>
          <span class="mono-pill" title="Idempotency key">${escapeHtml(entry.idempotencyKey)}</span>
        </div>
        <p class="bubble-text">${escapeHtml(entry.text)}</p>
      </article>
    `;
  }

  const badges = [
    entry.action ? renderRoutingBadge(entry.action) : "",
    entry.priority ? renderPriorityBadge(entry.priority) : "",
    entry.idempotentReplay
      ? `<span class="badge badge-replay" data-testid="replay-badge">Idempotent Replay</span>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  return `
    <article class="chat-bubble chat-bubble-assistant" data-testid="assistant-message">
      <div class="bubble-meta">
        <strong>Routing Assistant</strong>
        <div class="badge-row">${badges}</div>
      </div>
      <p class="bubble-text">${escapeHtml(entry.text)}</p>
      ${entry.citations ? renderCitations(entry.citations) : ""}
      ${entry.handoffRequired ? renderHandoffNotice(entry.handoffBrief) : ""}
      ${renderTimings(entry.timingsMs)}
    </article>
  `;
}

/**
 * Pure HTML renderer for `ChatWidget` so both browser DOM and unit tests can inspect exact markup.
 */
export function renderChatWidgetHtml(state: ChatWidgetState): string {
  const channelOptions = TURN_CHANNELS.map(
    (ch) =>
      `<option value="${ch}" ${ch === state.channel ? "selected" : ""}>${ch}</option>`,
  ).join("");

  const sampleButtons = SAMPLE_PROMPTS.map(
    (sample, idx) =>
      `<button type="button" class="chip-btn" data-sample-index="${idx}">${escapeHtml(sample.label)}</button>`,
  ).join("");

  const messagesHtml =
    state.messages.length === 0
      ? `<div class="empty-state">Ask a property question, share buying/investment criteria, or pick a sample scenario above to see grounded routing in action.</div>`
      : state.messages.map(renderMessageBubble).join("");

  const statusSummaryHtml = `
    <div class="qualification-bar" data-testid="qualification-indicator">
      <div class="qual-bar-item">
        <span class="muted">Session:</span>
        <code data-testid="session-id">${escapeHtml(state.sessionId)}</code>
      </div>
      <div class="qual-bar-item">
        <span class="muted">Latest Action:</span>
        ${state.latestAction ? renderRoutingBadge(state.latestAction) : `<span class="muted">—</span>`}
      </div>
      <div class="qual-bar-item">
        <span class="muted">Lead Priority:</span>
        ${state.latestPriority ? renderPriorityBadge(state.latestPriority) : `<span class="muted">Unscored</span>`}
      </div>
      ${
        state.latestSignals
          ? `<div class="qual-bar-signals">${renderSignalsSummary(state.latestSignals)}</div>`
          : ""
      }
    </div>
  `;

  const errorBannerHtml = state.errorMessage
    ? `
      <div class="alert alert-error" role="alert" data-testid="chat-error">
        <div>
          <strong>Send failed:</strong> ${escapeHtml(state.errorMessage)}
          ${
            state.failedAttempt
              ? `<div class="muted small">Retry will reuse idempotencyKey: <code>${escapeHtml(state.failedAttempt.idempotencyKey)}</code></div>`
              : ""
          }
        </div>
        ${
          state.failedAttempt
            ? `<button type="button" class="btn btn-secondary" data-action="retry-send">Retry Same Attempt</button>`
            : ""
        }
      </div>
    `
    : "";

  return `
    <section class="panel chat-panel" aria-label="Visitor Chat Widget">
      <header class="panel-header">
        <div>
          <h2>Visitor Enquiry &amp; Grounded Routing</h2>
          <p class="subtitle">Grounded real estate Q&amp;A, progressive qualification, and deterministic human handoff. Raw contact PII is protected and never echoed in indicators.</p>
        </div>
        <div class="toolbar-controls">
          <label class="field-inline">
            <span>Channel</span>
            <select data-field="channel" ${state.isSending ? "disabled" : ""}>${channelOptions}</select>
          </label>
          ${
            state.lastSuccessfulAttempt
              ? `<button type="button" class="btn btn-ghost" data-action="replay-last" ${state.isSending ? "disabled" : ""} title="Re-send last turn with the same idempotencyKey">Replay Last Turn</button>`
              : ""
          }
          <button type="button" class="btn btn-ghost" data-action="new-session" ${state.isSending ? "disabled" : ""}>New Session</button>
        </div>
      </header>

      ${statusSummaryHtml}

      <div class="sample-prompts" aria-label="Sample scenarios">
        <span class="muted small">Try a scenario:</span>
        ${sampleButtons}
      </div>

      <div class="chat-timeline" data-testid="chat-timeline">
        ${messagesHtml}
      </div>

      ${errorBannerHtml}

      <form class="chat-form" data-form="chat-send">
        <textarea
          name="message"
          rows="2"
          maxlength="2000"
          placeholder="Ask about Skyline Residency, viewing hours, NRI financing, or share your budget/timeline..."
          ${state.isSending ? "disabled" : ""}
        ></textarea>
        <button type="submit" class="btn btn-primary" ${state.isSending ? "disabled" : ""}>
          ${state.isSending ? "Routing..." : "Send Turn"}
        </button>
      </form>
    </section>
  `;
}

export interface MountedChatWidget {
  getState(): ChatWidgetState;
  destroy(): void;
}

/**
 * Mounts an interactive `ChatWidget` into a DOM container.
 */
export function mountChatWidget(
  container: HTMLElement,
  client: ApiClient,
  initialState?: ChatWidgetState,
): MountedChatWidget {
  let state = initialState ?? createChatState();

  function render(): void {
    container.innerHTML = renderChatWidgetHtml(state);
    bindEvents();
    const timeline = container.querySelector<HTMLElement>(".chat-timeline");
    if (timeline) {
      timeline.scrollTop = timeline.scrollHeight;
    }
  }

  function bindEvents(): void {
    const channelSelect = container.querySelector<HTMLSelectElement>(
      'select[data-field="channel"]',
    );
    channelSelect?.addEventListener("change", () => {
      const value = channelSelect.value as TurnChannel;
      if (TURN_CHANNELS.includes(value)) {
        state = { ...state, channel: value };
        render();
      }
    });

    const form = container.querySelector<HTMLFormElement>(
      'form[data-form="chat-send"]',
    );
    const textarea = form?.querySelector<HTMLTextAreaElement>(
      'textarea[name="message"]',
    );

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (state.isSending || !textarea) {
        return;
      }
      const message = textarea.value;
      state = { ...state, isSending: true, errorMessage: null };
      render();
      state = await sendChatMessage(state, client, message);
      render();
    });

    container
      .querySelectorAll<HTMLButtonElement>("button[data-sample-index]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.sampleIndex);
          const sample = SAMPLE_PROMPTS[idx];
          if (sample && textarea) {
            textarea.value = sample.text;
            textarea.focus();
          }
        });
      });

    container
      .querySelector<HTMLButtonElement>('button[data-action="retry-send"]')
      ?.addEventListener("click", async () => {
        if (state.isSending || !state.failedAttempt) {
          return;
        }
        state = { ...state, isSending: true, errorMessage: null };
        render();
        state = await retryFailedAttempt(state, client);
        render();
      });

    container
      .querySelector<HTMLButtonElement>('button[data-action="replay-last"]')
      ?.addEventListener("click", async () => {
        if (state.isSending || !state.lastSuccessfulAttempt) {
          return;
        }
        state = { ...state, isSending: true, errorMessage: null };
        render();
        state = await replayLastSuccessfulAttempt(state, client);
        render();
      });

    container
      .querySelector<HTMLButtonElement>('button[data-action="new-session"]')
      ?.addEventListener("click", () => {
        state = createChatState({ channel: state.channel });
        render();
      });
  }

  render();

  return {
    getState: () => state,
    destroy: () => {
      container.innerHTML = "";
    },
  };
}
