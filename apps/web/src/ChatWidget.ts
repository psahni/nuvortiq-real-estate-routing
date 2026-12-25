/**
 * Visitor Chat & Routing UI (`ChatWidget`, `002-simplified-demo-ui`).
 *
 * Renders:
 * - Default-clean 800px conversation rail with soft rose-blush visitor bubbles and white assistant cards
 * - Plain-language status badges (`Verified Answer`, `Lead Qualification`, `Specialist Handoff`, `Guidance Notice`)
 * - Selective elevated priority pills (`High Priority`, `Warm Lead`) without noisy `NURTURE` pills on routine FAQs
 * - Recessed `SOURCES` citation strip and PII-safe qualification/handoff footer (`Contact: Protected`)
 * - Concise prototype/reference-demo footer note (not a licensed brokerage)
 * - Collapsible `Diagnostics` drawer (closed by default) housing scenario presets, channel, replay, raw IDs, and `StepTimingsMs` latency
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
  LEAD_PRIORITY_META,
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

const CHECK_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 8.2L7.1 10.1L10.8 6.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const HANDOFF_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6" cy="5.5" r="2.25" stroke="currentColor" stroke-width="1.4"/><path d="M2.2 13c.4-2.1 2-3.4 3.8-3.4s3.4 1.3 3.8 3.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="11.5" cy="6.2" r="1.7" stroke="currentColor" stroke-width="1.3"/><path d="M10.5 9.8c1.4.2 2.7 1.2 3.1 2.9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
const SHIELD_ICON_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.8L13 3.8V7.8C13 11 10.8 13.4 8 14.3C5.2 13.4 3 11 3 7.8V3.8L8 1.8Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
const SEND_ARROW_SVG = `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 8H13M13 8L9 4M13 8L9 12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function renderRoutingBadge(action: RoutingAction): string {
  const meta = ROUTING_ACTION_META[action];
  const icon =
    action === "ANSWER_GROUNDED"
      ? CHECK_ICON_SVG
      : action === "ESCALATE_TO_HUMAN"
        ? HANDOFF_ICON_SVG
        : "";
  return `<span class="badge badge-${meta.tone}" data-testid="routing-action-badge" data-action="${escapeHtml(action)}" title="${escapeHtml(meta.description)}">${icon}${escapeHtml(meta.label)}</span>`;
}

function shouldShowVisitorPriority(
  priority: LeadPriority | undefined,
  handoffRequired: boolean | undefined,
): boolean {
  if (!priority) {
    return false;
  }
  return priority === "HOT" || priority === "WARM" || Boolean(handoffRequired);
}

function renderPriorityBadge(priority: LeadPriority): string {
  const meta = LEAD_PRIORITY_META[priority];
  return `<span class="badge badge-priority-${meta.tone}" data-testid="priority-badge" data-priority="${escapeHtml(priority)}"><span class="badge-dot" aria-hidden="true"></span>${escapeHtml(meta.label)}</span>`;
}

function renderCitationsFooter(
  citations: Citation[],
  showDiagnostics: boolean,
): string {
  if (citations.length === 0) {
    return "";
  }
  const items = citations
    .map((citation) => {
      const idPrefix = showDiagnostics
        ? `<span class="citation-id">${escapeHtml(citation.sourceId)}</span><span>&middot;</span>`
        : "";
      return `<span class="citation-tag" data-testid="citation-item" data-source-id="${escapeHtml(citation.sourceId)}">${idPrefix}<span>${escapeHtml(citation.title)}</span></span>`;
    })
    .join("");
  return `
    <div class="card-footer-strip" data-testid="citations-box">
      <span class="footer-micro-label">Sources</span>
      ${items}
    </div>
  `;
}

function formatReplyText(text: string, hasCitations: boolean): string {
  if (!hasCitations) {
    return text;
  }
  return text
    .replace(/\s*\[Sources:[^\]]*\]/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function formatEnumLabel(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

function renderSignalsChips(signals: QualificationSignals): string {
  const chips: string[] = [];
  if (signals.intent) {
    chips.push(
      `<span class="signal-chip"><strong>Intent:</strong> ${escapeHtml(formatEnumLabel(signals.intent))}</span>`,
    );
  }
  if (signals.areaOrType) {
    chips.push(
      `<span class="signal-chip"><strong>Area:</strong> ${escapeHtml(sanitizeForDisplay(signals.areaOrType))}</span>`,
    );
  }
  if (signals.budgetRange) {
    chips.push(
      `<span class="signal-chip"><strong>Budget:</strong> ${escapeHtml(sanitizeForDisplay(signals.budgetRange))}</span>`,
    );
  }
  if (signals.timeline) {
    chips.push(
      `<span class="signal-chip"><strong>Timeline:</strong> ${escapeHtml(sanitizeForDisplay(signals.timeline))}</span>`,
    );
  }
  if (signals.contactProvided !== undefined) {
    chips.push(
      signals.contactProvided
        ? `<span class="signal-chip signal-chip-protected">${SHIELD_ICON_SVG}<strong>Contact:</strong> Protected</span>`
        : `<span class="signal-chip"><strong>Contact:</strong> Not provided</span>`,
    );
  }
  return chips.join("");
}

function renderHandoffFooter(brief?: HandoffBrief): string {
  if (!brief) {
    return `
      <div class="card-footer-strip" data-testid="handoff-notice" role="status">
        <div class="handoff-summary-block">
          <div class="handoff-meta-line">
            <span><strong>Specialist Handoff Queued</strong> — A specialist has been notified to review your enquiry directly.</span>
          </div>
        </div>
      </div>
    `;
  }

  const signalChips = renderSignalsChips(brief.capturedSignals);

  return `
    <div class="card-footer-strip" data-testid="handoff-notice" data-reason="${escapeHtml(brief.reason)}" role="status">
      <div class="handoff-summary-block">
        <div class="handoff-meta-line">
          <span><strong>Specialist Handoff</strong> &middot; Ref <code>${escapeHtml(brief.escalationId)}</code> &middot; ${escapeHtml(formatEnumLabel(brief.role))}</span>
          <span class="muted">${escapeHtml(formatEnumLabel(brief.reason))}</span>
        </div>
        ${signalChips ? `<div class="handoff-signals-row">${signalChips}</div>` : ""}
      </div>
    </div>
  `;
}

function renderMessageBubble(
  entry: ChatTurnEntry,
  showDiagnostics: boolean,
): string {
  if (entry.sender === "VISITOR") {
    return `
      <article class="chat-bubble-visitor" data-testid="visitor-message">
        <p class="bubble-text">${escapeHtml(entry.text)}</p>
      </article>
    `;
  }

  const badges = [
    entry.action ? renderRoutingBadge(entry.action) : "",
    shouldShowVisitorPriority(entry.priority, entry.handoffRequired) && entry.priority
      ? renderPriorityBadge(entry.priority)
      : "",
    entry.idempotentReplay
      ? `<span class="badge badge-replay" data-testid="replay-badge">Idempotent Replay</span>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  const latencyHtml =
    showDiagnostics && entry.timingsMs
      ? `<span class="turn-latency tabular" data-testid="turn-latency" title="Total routing latency">${entry.timingsMs.totalMs.toFixed(1)} ms</span>`
      : "";

  const hasCitations = Boolean(entry.citations && entry.citations.length > 0);
  const displayReplyText = formatReplyText(entry.text, hasCitations);

  return `
    <article class="chat-bubble-assistant" data-testid="assistant-message">
      <div class="assistant-card-body">
        <div class="bubble-header">
          <div class="badge-row">${badges}</div>
          ${latencyHtml}
        </div>
        <p class="bubble-text">${escapeHtml(displayReplyText)}</p>
      </div>
      ${hasCitations && entry.citations ? renderCitationsFooter(entry.citations, showDiagnostics) : ""}
      ${entry.handoffRequired ? renderHandoffFooter(entry.handoffBrief) : ""}
    </article>
  `;
}

function getLatestAssistantTimings(state: ChatWidgetState): StepTimingsMs | null {
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const entry = state.messages[i];
    if (entry?.sender === "ASSISTANT" && entry.timingsMs) {
      return entry.timingsMs;
    }
  }
  return null;
}

function renderStepTimingsList(timings: StepTimingsMs | null): string {
  if (!timings) {
    return `<p class="muted small">Send a turn to inspect per-step latency timings.</p>`;
  }

  const steps: ReadonlyArray<{ label: string; ms: number }> = [
    { label: "Validate & Dedupe", ms: timings.validateAndDedupeMs },
    { label: "Classify Intent", ms: timings.classifyMs },
    { label: "Retrieve & Gate", ms: timings.retrieveAndGateMs },
    { label: "Score & Route", ms: timings.scoreAndRouteMs },
    { label: "Draft Reply", ms: timings.draftMs },
    { label: "Persist & Emit", ms: timings.persistAndEmitMs },
  ];

  const denom = Math.max(timings.totalMs, 0.1);
  const rows = steps
    .map((step) => {
      const pct = Math.min(100, Math.max(6, Math.round((step.ms / denom) * 100)));
      return `
        <div class="timing-row">
          <span>${escapeHtml(step.label)}</span>
          <div class="timing-bar-track"><div class="timing-bar-fill" style="width:${pct}%"></div></div>
          <span class="timing-ms">${step.ms.toFixed(1)} ms</span>
        </div>
      `;
    })
    .join("");

  return `<div class="timing-list" data-testid="step-timings-list">${rows}</div>`;
}

function renderDiagnosticsDrawer(state: ChatWidgetState): string {
  if (!state.diagnosticsOpen) {
    return "";
  }

  const channelOptions = TURN_CHANNELS.map(
    (ch) =>
      `<option value="${ch}" ${ch === state.channel ? "selected" : ""}>${ch}</option>`,
  ).join("");

  const sampleButtons = SAMPLE_PROMPTS.map(
    (sample, idx) =>
      `<button type="button" class="chip-btn" data-sample-index="${idx}">${escapeHtml(sample.label)}</button>`,
  ).join("");

  const latestIdem =
    state.lastSuccessfulAttempt?.idempotencyKey ??
    state.failedAttempt?.idempotencyKey ??
    "—";
  const latestTimings = getLatestAssistantTimings(state);

  return `
    <div class="diagnostics-backdrop" data-action="close-diagnostics"></div>
    <aside
      id="diagnostics-drawer"
      class="diagnostics-drawer"
      data-testid="diagnostics-drawer"
      data-open="true"
      aria-label="Diagnostics"
    >
      <div class="drawer-header">
        <h3>Diagnostics</h3>
        <button
          type="button"
          class="btn btn-ghost btn-icon"
          data-action="close-diagnostics"
          aria-label="Close Diagnostics"
        >
          &times;
        </button>
      </div>

      <div class="drawer-section">
        <h4 class="drawer-section-title">Scenario Presets</h4>
        <div class="scenario-chips" aria-label="Sample scenarios">
          ${sampleButtons}
        </div>
      </div>

      <div class="drawer-section" data-testid="qualification-indicator">
        <h4 class="drawer-section-title">Session &amp; Controls</h4>
        <div class="diag-kv-list">
          <div class="diag-kv-row">
            <span class="muted">Session ID</span>
            <code data-testid="session-id">${escapeHtml(state.sessionId)}</code>
          </div>
          <div class="diag-kv-row">
            <span class="muted">Idempotency</span>
            <code data-testid="idempotency-key">${escapeHtml(latestIdem)}</code>
          </div>
          <div class="diag-kv-row">
            <span class="muted">Correlation</span>
            <code>${escapeHtml(state.lastCorrelationId ?? "—")}</code>
          </div>
        </div>
        <div class="diag-controls-row">
          <select id="diagnostics-channel" name="channel" data-field="channel" aria-label="Channel" ${state.isSending ? "disabled" : ""}>
            ${channelOptions}
          </select>
          <button
            type="button"
            class="btn btn-outline"
            data-action="replay-last"
            ${state.isSending || !state.lastSuccessfulAttempt ? "disabled" : ""}
            title="Re-send last turn with the same idempotencyKey"
          >
            Replay Last Turn
          </button>
        </div>
      </div>

      <div class="drawer-section">
        <h4 class="drawer-section-title">
          <span>Last Turn Timings</span>
          ${latestTimings ? `<span class="tabular">${latestTimings.totalMs.toFixed(1)} ms</span>` : ""}
        </h4>
        ${renderStepTimingsList(latestTimings)}
      </div>
    </aside>
  `;
}

/**
 * Pure HTML renderer for `ChatWidget` so both browser DOM and unit tests can inspect exact markup.
 */
export function renderChatWidgetHtml(state: ChatWidgetState): string {
  const messagesHtml =
    state.messages.length === 0
      ? `
        <div class="empty-state-hero">
          <h2>How can I help with your property search?</h2>
          <p>Ask about amenities, viewing hours, or share your budget and timeline to speak with an advisor.</p>
        </div>
      `
      : state.messages
          .map((entry) => renderMessageBubble(entry, state.diagnosticsOpen))
          .join("");

  const sessionDividerHtml =
    state.messages.length > 0
      ? `<div class="session-divider" aria-hidden="true">Live Session &middot; Protected</div>`
      : "";

  const errorBannerHtml = state.errorMessage
    ? `
      <div class="alert alert-error" role="alert" data-testid="chat-error">
        <div>
          <strong>Unable to send message:</strong> ${escapeHtml(state.errorMessage)}
        </div>
        ${
          state.failedAttempt
            ? `<button type="button" class="btn btn-outline" data-action="retry-send">Retry Same Attempt</button>`
            : ""
        }
      </div>
    `
    : "";

  return `
    <section class="chat-workspace" aria-label="Visitor Chat Widget">
      <div class="chat-column">
        ${sessionDividerHtml}

        <div class="chat-timeline" data-testid="chat-timeline">
          ${messagesHtml}
        </div>

        ${errorBannerHtml}

        <div class="composer-dock">
          <form class="chat-composer" data-form="chat-send">
            <textarea
              id="chat-message-input"
              name="message"
              rows="1"
              maxlength="2000"
              placeholder="Ask about a property, viewing hours, or your budget..."
              ${state.isSending ? "disabled" : ""}
            >${escapeHtml(state.draftMessage)}</textarea>
            <button type="submit" class="btn btn-primary composer-send-btn" ${state.isSending ? "disabled" : ""}>
              <span>${state.isSending ? "Sending..." : "Send"}</span>
              ${SEND_ARROW_SVG}
            </button>
          </form>
          <footer class="demo-disclaimer" data-testid="demo-disclaimer" role="note">
            Reference demo only &middot; Informational assistant — not a licensed brokerage or legal advisor.
          </footer>
        </div>
      </div>

      ${renderDiagnosticsDrawer(state)}
    </section>
  `;
}

export interface MountChatWidgetOptions {
  onStateChange?: (state: ChatWidgetState) => void;
}

export interface MountedChatWidget {
  getState(): ChatWidgetState;
  toggleDiagnostics(force?: boolean): void;
  resetSession(): void;
  destroy(): void;
}

/**
 * Mounts an interactive `ChatWidget` into a DOM container.
 */
export function mountChatWidget(
  container: HTMLElement,
  client: ApiClient,
  initialState?: ChatWidgetState,
  options?: MountChatWidgetOptions,
): MountedChatWidget {
  let state = initialState ?? createChatState();
  let lastRenderedMessageCount = state.messages.length;

  function notify(): void {
    options?.onStateChange?.(state);
  }

  function render(): void {
    const shouldScrollToLatest = state.messages.length > lastRenderedMessageCount;
    lastRenderedMessageCount = state.messages.length;
    container.innerHTML = renderChatWidgetHtml(state);
    bindEvents();
    notify();
    if (shouldScrollToLatest && typeof window !== "undefined") {
      requestAnimationFrame(() => {
        window.scrollTo({
          top: document.documentElement.scrollHeight,
          behavior: "smooth",
        });
      });
    }
  }

  function toggleDiagnostics(force?: boolean): void {
    const nextOpen = force !== undefined ? force : !state.diagnosticsOpen;
    if (nextOpen === state.diagnosticsOpen) {
      return;
    }
    state = { ...state, diagnosticsOpen: nextOpen };
    render();
  }

  function resetSession(): void {
    if (state.isSending) {
      return;
    }
    state = createChatState({
      channel: state.channel,
      diagnosticsOpen: state.diagnosticsOpen,
    });
    render();
  }

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && state.diagnosticsOpen) {
      toggleDiagnostics(false);
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("keydown", handleKeyDown);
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

    textarea?.addEventListener("input", () => {
      state = { ...state, draftMessage: textarea.value };
    });

    textarea?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        form?.requestSubmit();
      }
    });

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (state.isSending || !textarea) {
        return;
      }
      const message = textarea.value;
      if (!message.trim()) {
        return;
      }
      state = { ...state, draftMessage: "", isSending: true, errorMessage: null };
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
          if (sample) {
            state = { ...state, draftMessage: sample.text };
            if (textarea) {
              textarea.value = sample.text;
              textarea.focus();
            }
          }
        });
      });

    container
      .querySelectorAll<HTMLElement>('[data-action="close-diagnostics"]')
      .forEach((el) => {
        el.addEventListener("click", () => {
          toggleDiagnostics(false);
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
  }

  render();

  return {
    getState: () => state,
    toggleDiagnostics,
    resetSession,
    destroy: () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("keydown", handleKeyDown);
      }
      container.innerHTML = "";
    },
  };
}
