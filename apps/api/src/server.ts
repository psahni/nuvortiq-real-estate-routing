/**
 * Local development HTTP server for `@nuvortiq/api`.
 *
 * Seeds approved (and one intentionally expired) real estate knowledge documents
 * plus local dev operator tokens so `apps/web` can be exercised end-to-end.
 */

import type { ApprovedSourceDoc } from "@nuvortiq/shared";
import { createApiApp } from "./app.js";
import { createStaticOperatorTokenVerifier } from "./middleware/operatorAuth.js";
import { MemoryStore } from "./store/memoryStore.js";

const DEFAULT_DEV_DOCS: ApprovedSourceDoc[] = [
  {
    sourceId: "doc-viewing-hours",
    title: "Property Viewing Hours & Scheduling Policy",
    content:
      "Guided property viewings are available Tuesday through Sunday from 10:00 AM to 6:00 PM local time. Private weekend tours can be arranged with a licensed specialist upon confirmation.",
    approved: true,
    expiresAt: "2028-12-31T23:59:59.000Z",
    tags: ["viewing", "hours", "schedule", "tour", "appointment"],
  },
  {
    sourceId: "doc-skyline-residency",
    title: "Skyline Residency — Approved Project Fact Sheet",
    content:
      "Skyline Residency offers 2BHK and 3BHK modern residences in Whitefield with landscaped courtyard gardens, EV charging bays, 24/7 security, and RERA-registered project documentation.",
    approved: true,
    expiresAt: "2028-12-31T23:59:59.000Z",
    tags: ["skyline", "residency", "2bhk", "3bhk", "whitefield", "amenities", "rera"],
  },
  {
    sourceId: "doc-nri-buyer-guide",
    title: "Cross-Border & NRI Property Purchase Overview",
    content:
      "Non-resident buyers can purchase residential properties using standard NRE/NRO banking channels and eligible home-loan pre-approvals. Specific tax or legal structuring questions are handled by an advisor.",
    approved: true,
    expiresAt: "2028-12-31T23:59:59.000Z",
    tags: ["nri", "cross-border", "financing", "buyer", "mortgage", "loan"],
  },
  {
    sourceId: "doc-expired-promo-2024",
    title: "2024 Festive Discount Brochure (Expired)",
    content:
      "Historical 2024 promotional pricing sheet. Expired and excluded from grounded responses.",
    approved: true,
    expiresAt: "2024-01-01T00:00:00.000Z",
    tags: ["discount", "promo", "pricing", "expired"],
  },
];

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? "127.0.0.1";
const corsOrigin = process.env.CORS_ORIGIN ?? "*";

const agentToken = process.env.OPERATOR_AGENT_TOKEN ?? "dev-agent-token";
const adminToken = process.env.OPERATOR_ADMIN_TOKEN ?? "dev-admin-token";
const viewerToken = process.env.OPERATOR_VIEWER_TOKEN ?? "dev-viewer-token";

const store = new MemoryStore({ initialDocuments: DEFAULT_DEV_DOCS });

const app = createApiApp({
  store,
  corsOrigin,
  enableWebhookDispatch: process.env.ENABLE_WEBHOOK_DISPATCH !== "false",
  enableLlmAdvisory: process.env.ENABLE_LLM_ADVISORY !== "false",
  verifyOperatorToken: createStaticOperatorTokenVerifier({
    [agentToken]: { actorId: "agent-dev-1", role: "AGENT" },
    [adminToken]: { actorId: "admin-dev-1", role: "ADMIN" },
    [viewerToken]: { actorId: "viewer-dev-1", role: "VIEWER" },
  }),
  onAuditLog: (record) => {
    console.log(JSON.stringify({ level: "info", kind: "audit", ...record }));
  },
});

const server = app.createServer();
server.listen(port, host, () => {
  console.log(
    `[nuvortiq-api] Listening on http://${host}:${port} (seeded ${DEFAULT_DEV_DOCS.length} docs)`,
  );
  console.log(
    `[nuvortiq-api] Dev operator tokens -> AGENT: "${agentToken}" | ADMIN: "${adminToken}" | VIEWER (403): "${viewerToken}"`,
  );
});
