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
        <div class="brand">
          <span class="brand-mark">N</span>
          <div>
            <h1>Nuvortiq Real Estate Routing</h1>
            <span class="muted small">001-grounded-real-estate-routing · Visitor &amp; Operator Console</span>
          </div>
        </div>
        <nav class="tab-nav" aria-label="Workspace Views">
          <button type="button" class="tab-btn active" data-tab="chat">Visitor Chat</button>
          <button type="button" class="tab-btn" data-tab="operator">Operator Queue</button>
        </nav>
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

  if (chatContainer) {
    chatMount = mountChatWidget(chatContainer, apiClient);
  }
  if (operatorContainer) {
    operatorMount = mountOperatorQueueView(operatorContainer, apiClient);
  }

  function setTab(nextTab: ActiveTab): void {
    activeTab = nextTab;
    tabButtons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === activeTab);
    });
    chatContainer?.classList.toggle("hidden", activeTab !== "chat");
    operatorContainer?.classList.toggle("hidden", activeTab !== "operator");
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab as ActiveTab | undefined;
      if (target === "chat" || target === "operator") {
        setTab(target);
      }
    });
  });

  // Retain references on window for clean debugging if needed
  void chatMount;
  void operatorMount;
}

if (typeof document !== "undefined") {
  bootstrapApp();
}
