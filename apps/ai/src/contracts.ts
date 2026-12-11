/**
 * Advisory AI layer contracts (`apps/ai`, `T-05`, `LLD §5.2`, `§6`, `§7.1`).
 *
 * Layer boundary rule (`AGENTS.md` §2):
 * `apps/ai` depends ONLY on `@nuvortiq/shared`. It is strictly read-only and
 * advisory—it never mutates backend transactional tables, bypasses authz, or
 * selects the final `RoutingAction`.
 */

import type {
  ApprovedSourceDoc,
  Citation,
  HandoffBrief,
  LeadPriority,
  PersonaRole,
  QualificationSignals,
  RoutingAction,
} from "@nuvortiq/shared";

/** Hard timeout cap for every LLM call (`LLD §6`, `EC-07`). */
export const LLM_TIMEOUT_MS = 4000;

/** Hard timeout cap for read-only approved source retrieval (`LLD §6`, `EC-01`). */
export const RETRIEVAL_TIMEOUT_MS = 500;

/** Base jitter delay for a single transient LLM retry (`LLD §6`). */
export const LLM_RETRY_BASE_DELAY_MS = 250;

/** Maximum transient retries for LLM calls (network / 5xx only). */
export const LLM_MAX_RETRIES = 1;

/** Advisory turn intents detected by `classifyTurn` (`LLD §5.2`). */
export const TURN_INTENTS = [
  "FAQ",
  "BUY",
  "INVEST",
  "SELL_PROBATE",
  "PARTNER",
  "VIEWING",
  "UNCLEAR",
] as const;

export type TurnIntent = (typeof TURN_INTENTS)[number];

/** Advisory restricted-topic flags evaluated deterministically by `apps/api` (`EC-02`). */
export const RESTRICTED_TOPICS = [
  "NONE",
  "LEGAL_PROBATE",
  "UNVERIFIED_PRICE_AVAILABILITY",
] as const;

export type RestrictedTopic = (typeof RESTRICTED_TOPICS)[number];

/** Safe, non-PII error codes emitted by `apps/ai` (`T-05`, `EC-07`). */
export const AI_ERROR_CODES = [
  "AI_TIMEOUT",
  "RETRIEVAL_TIMEOUT",
  "AI_RATE_LIMITED",
  "AI_UPSTREAM_ERROR",
  "AI_INVALID_OUTPUT",
  "RETRIEVAL_ERROR",
] as const;

export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

export type AiStep = "classify" | "retrieve" | "draft";

/** Structured, PII-safe error detail returned on any AI or retrieval failure. */
export interface AiErrorDetail {
  code: AiErrorCode;
  message: string;
  retryable: boolean;
  correlationId: string;
}

/** Structured, PII-redacted diagnostic log entry (`NFR-02`, `NFR-03`). */
export interface AiLogEvent {
  correlationId: string;
  step: AiStep;
  status: "OK" | "ERROR";
  durationMs: number;
  attempts: number;
  errorCode?: AiErrorCode;
  detail?: string;
}

export type AiLogSink = (event: AiLogEvent) => void;

/**
 * Qualification signals extracted by `classifyTurn` (`LLD §5.2`).
 * `rawContact` is isolated by `apps/api` into `leads.contact_value` and never logged.
 */
export type ExtractedQualificationSignals = QualificationSignals & {
  rawContact?: string;
};

/** Advisory output of `classifyTurn` (`LLD §5.2`). */
export interface ClassificationResult {
  role: PersonaRole;
  intent: TurnIntent;
  restrictedTopic: RestrictedTopic;
  extractedSignals: ExtractedQualificationSignals;
  /** Confidence score bounded to `[0, 1]`. */
  confidence: number;
}

/** Approved, non-expired document citation with a concise grounding excerpt. */
export interface RetrievedCitation {
  sourceId: string;
  title: string;
  excerpt: string;
}

/** Output of read-only `retrieveApprovedSources` (`LLD §5.2`, `EC-01`). */
export interface RetrievalResult {
  status: "GROUNDED" | "NO_APPROVED_EVIDENCE";
  citations: RetrievedCitation[];
}

/** Input for advisory `classifyTurn` (`LLD §5.2`). */
export interface ClassifyTurnInput {
  message: string;
  priorRole?: PersonaRole;
  priorSignals?: QualificationSignals;
  correlationId: string;
}

/** Input for read-only `retrieveApprovedSources` (`LLD §5.2`). */
export interface RetrieveApprovedSourcesInput {
  query: string;
  /** ISO-8601 UTC timestamp used to enforce `expiresAt > nowIso`. */
  nowIso: string;
  correlationId: string;
  /** Maximum number of citations to return (defaults to 3). */
  limit?: number;
  /** Optional metadata tag filter. */
  tags?: string[];
}

/** Optional escalation metadata passed by `apps/api` when drafting a `HandoffBrief`. */
export interface DraftEscalationContext {
  escalationId: string;
  sessionId: string;
  priority: LeadPriority;
  reason: string;
  capturedSignals: QualificationSignals;
  /** ISO-8601 UTC timestamp. */
  createdAt: string;
}

/** Input for constrained `draftReply` / `draftResponse` (`LLD §5.2`). */
export interface DraftReplyInput {
  /** Authoritative routing action already decided by `apps/api`. */
  action: RoutingAction;
  role: PersonaRole;
  message: string;
  citations: RetrievedCitation[];
  missingFields: string[];
  correlationId: string;
  escalationContext?: DraftEscalationContext;
}

/** Output of constrained `draftReply` / `draftResponse`. */
export interface DraftReplyResult {
  replyText: string;
  citations: Citation[];
  handoffSummary?: string;
  handoffBrief?: HandoffBrief;
}

export type ClassifyTurnResponse =
  | {
      ok: true;
      data: ClassificationResult;
      classifyMs: number;
      durationMs: number;
      attempts: number;
      correlationId: string;
    }
  | {
      ok: false;
      error: AiErrorDetail;
      classifyMs: number;
      durationMs: number;
      attempts: number;
      correlationId: string;
    };

export type RetrieveApprovedSourcesResponse =
  | {
      ok: true;
      data: RetrievalResult;
      retrieveMs: number;
      durationMs: number;
      attempts: number;
      correlationId: string;
    }
  | {
      ok: false;
      error: AiErrorDetail;
      retrieveMs: number;
      durationMs: number;
      attempts: number;
      correlationId: string;
    };

export type DraftReplyResponse =
  | {
      ok: true;
      data: DraftReplyResult;
      draftMs: number;
      durationMs: number;
      attempts: number;
      correlationId: string;
    }
  | {
      ok: false;
      error: AiErrorDetail;
      draftMs: number;
      durationMs: number;
      attempts: number;
      correlationId: string;
    };

/** Pluggable LLM provider adapter interface (`T-05`). */
export interface LlmProviderAdapter {
  classifyTurn(
    input: ClassifyTurnInput,
    options?: { signal?: AbortSignal },
  ): Promise<ClassificationResult>;
  draftReply(
    input: DraftReplyInput,
    options?: { signal?: AbortSignal },
  ): Promise<{
    replyText: string;
    citations?: Citation[];
    handoffSummary?: string;
  }>;
}

/** Read-only document search reader interface (`T-05`, `T-06`). */
export interface DocumentSearchReader {
  searchApprovedDocuments(input: {
    query: string;
    nowIso: string;
    limit: number;
    tags?: string[];
    signal?: AbortSignal;
  }): Promise<ApprovedSourceDoc[]>;
}

/** Public advisory AI service interface consumed by `apps/api` (`LLD §5.2`). */
export interface AiService {
  classifyTurn(input: ClassifyTurnInput): Promise<ClassifyTurnResponse>;
  retrieveApprovedSources(
    input: RetrieveApprovedSourcesInput,
  ): Promise<RetrieveApprovedSourcesResponse>;
  draftReply(input: DraftReplyInput): Promise<DraftReplyResponse>;
  /** Alias for `draftReply` matching `05-implementation-plan.md` (`T-07`). */
  draftResponse(input: DraftReplyInput): Promise<DraftReplyResponse>;
}

/** Optional configuration overrides for `createAiService`. */
export interface AiServiceOptions {
  llmAdapter?: LlmProviderAdapter;
  documentReader: DocumentSearchReader;
  /** Capped at `LLM_TIMEOUT_MS` (4000ms). */
  llmTimeoutMs?: number;
  /** Capped at `RETRIEVAL_TIMEOUT_MS` (500ms). */
  retrievalTimeoutMs?: number;
  /** Base delay in ms for single transient LLM retry (defaults to 250ms). */
  llmRetryBaseDelayMs?: number;
  /** Deterministic jitter source in `[0, 1]` for tests (defaults to `Math.random`). */
  random?: () => number;
  /** Optional structured PII-redacted diagnostic log sink. */
  onLog?: AiLogSink;
  /** Optional monotonic clock for deterministic timing tests. */
  nowMs?: () => number;
}
