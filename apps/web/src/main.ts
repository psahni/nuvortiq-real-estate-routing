/**
 * Browser application entrypoint for `@nuvortiq/web`.
 *
 * Connects to `apps/api` via `/api/v1/*` (proxied by Vite dev server by default,
 * or configured via `VITE_API_BASE_URL`).
 */

import "./styles.css";
import { createApiClient } from "./apiClient.js";
import { mountChatWidget, type MountedChatWidget } from "./ChatWidget.js";
import {
  mountOperatorQueueView,
  type MountedOperatorQueueView,
} from "./OperatorQueueView.js";

type ActiveTab = "chat" | "operator";

const BRAND_LOGO_SVG = `
  <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
    <path d="M4 24V11L11.5 5.5V24H8.5V10.8L7 11.9V24H4Z" fill="#6D162B"/>
    <path d="M13 24V4L24 10.5V24H20.5V12.5L16.5 10.1V24H13Z" fill="#BE123C"/>
  </svg>
`;

const SLIDERS_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="5.5" cy="4.5" r="1.4" fill="#FFFFFF" stroke="currentColor" stroke-width="1.3"/><circle cx="10.5" cy="8" r="1.4" fill="#FFFFFF" stroke="currentColor" stroke-width="1.3"/><circle cx="6.5" cy="11.5" r="1.4" fill="#FFFFFF" stroke="currentColor" stroke-width="1.3"/></svg>`;
const REFRESH_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13.2 8A5.2 5.2 0 1 1 11.7 4.3M13.2 2.8V5.2H10.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function bootstrapApp(): void {
  const root = document.getElementById("app");
  if (!root) {
    return;
  }

  const configuredBaseUrl =
    (import.meta as ImportMeta & { env?: Record<string, string | undefined> })
      .env?.VITE_API_BASE_URL ?? "";
  const apiClient = createApiClient({ baseUrl: configuredBaseUrl });

  let activeTab: ActiveTab = "chat";
  let chatMount: MountedChatWidget | null = null;
  let operatorMount: MountedOperatorQueueView | null = null;

  root.innerHTML = `
    <div class="app-shell">
      <header class="app-topbar">
        <div class="app-topbar-inner">
          <div class="brand">
            <span class="brand-mark">${BRAND_LOGO_SVG}</span>
            <h1 class="brand-title">Nuvortiq</h1>
            <span class="brand-divider" aria-hidden="true"></span>
            <span class="brand-subtitle">Real Estate Routing</span>
          </div>

          <nav class="tab-nav" aria-label="Workspace Views">
            <button type="button" class="tab-btn active" data-tab="chat">Visitor</button>
            <button type="button" class="tab-btn" data-tab="operator">Operator</button>
          </nav>

          <div class="topbar-actions" data-actions-for="chat">
            <button
              type="button"
              class="btn btn-outline"
              data-header-action="toggle-diagnostics"
              aria-expanded="false"
              aria-controls="diagnostics-drawer"
            >
              ${SLIDERS_ICON_SVG}
              <span>Demo &amp; Diagnostics</span>
            </button>
            <button
              type="button"
              class="btn btn-outline"
              data-header-action="new-session"
            >
              ${REFRESH_ICON_SVG}
              <span>New Session</span>
            </button>
          </div>

          <div class="topbar-actions hidden" data-actions-for="operator">
            <span class="auth-pill" data-testid="operator-auth-pill">
              <span class="auth-pill-dot" aria-hidden="true"></span>
              <span data-auth-pill-label>Sign In Required</span>
            </span>
            <button
              type="button"
              class="btn btn-outline"
              data-header-action="refresh-queue"
            >
              ${REFRESH_ICON_SVG}
              <span>Refresh Queue</span>
            </button>
          </div>
        </div>
      </header>

      <main class="app-main">
        <div id="tab-chat" class="tab-pane"></div>
        <div id="tab-operator" class="tab-pane hidden"></div>
      </main>
    </div>
  `;

  const chatContainer = root.querySelector<HTMLElement>("#tab-chat");
  const operatorContainer = root.querySelector<HTMLElement>("#tab-operator");
  const tabButtons = root.querySelectorAll<HTMLButtonElement>("button[data-tab]");
  const chatHeaderActions = root.querySelector<HTMLElement>('[data-actions-for="chat"]');
  const operatorHeaderActions = root.querySelector<HTMLElement>('[data-actions-for="operator"]');
  const toggleDiagBtn = root.querySelector<HTMLButtonElement>(
    'button[data-header-action="toggle-diagnostics"]',
  );
  const newSessionBtn = root.querySelector<HTMLButtonElement>(
    'button[data-header-action="new-session"]',
  );
  const refreshQueueBtn = root.querySelector<HTMLButtonElement>(
    'button[data-header-action="refresh-queue"]',
  );
  const authPill = root.querySelector<HTMLElement>('[data-testid="operator-auth-pill"]');
  const authPillLabel = root.querySelector<HTMLElement>("[data-auth-pill-label]");

  if (chatContainer) {
    chatMount = mountChatWidget(chatContainer, apiClient, undefined, {
      onStateChange: (chatState) => {
        if (toggleDiagBtn) {
          toggleDiagBtn.classList.toggle("active", chatState.diagnosticsOpen);
          toggleDiagBtn.setAttribute(
            "aria-expanded",
            chatState.diagnosticsOpen ? "true" : "false",
          );
        }
        if (newSessionBtn) {
          newSessionBtn.disabled = chatState.isSending;
        }
      },
    });
  }

  if (operatorContainer) {
    operatorMount = mountOperatorQueueView(operatorContainer, apiClient, undefined, {
      onStateChange: (opState) => {
        const isAuthenticated =
          opState.hasLoadedOnce && !opState.authError && Boolean(opState.authToken.trim());
        authPill?.classList.toggle("authenticated", isAuthenticated);
        if (authPillLabel) {
          authPillLabel.textContent = isAuthenticated
            ? "Operator Authenticated"
            : "Sign In Required";
        }
        if (refreshQueueBtn) {
          refreshQueueBtn.disabled = opState.loading;
        }
      },
    });
  }

  function setTab(nextTab: ActiveTab): void {
    activeTab = nextTab;
    tabButtons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === activeTab);
    });
    chatContainer?.classList.toggle("hidden", activeTab !== "chat");
    operatorContainer?.classList.toggle("hidden", activeTab !== "operator");
    chatHeaderActions?.classList.toggle("hidden", activeTab !== "chat");
    operatorHeaderActions?.classList.toggle("hidden", activeTab !== "operator");
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab as ActiveTab | undefined;
      if (target === "chat" || target === "operator") {
        setTab(target);
      }
    });
  });

  toggleDiagBtn?.addEventListener("click", () => {
    chatMount?.toggleDiagnostics();
  });

  newSessionBtn?.addEventListener("click", () => {
    chatMount?.resetSession();
  });

  refreshQueueBtn?.addEventListener("click", () => {
    void operatorMount?.refresh();
  });
}

if (typeof document !== "undefined") {
  bootstrapApp();
}
