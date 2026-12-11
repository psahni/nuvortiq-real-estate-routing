/**
 * Constrained reply and handoff brief drafting (`T-07`, `FR-02`, `FR-03`, `FR-04`, `LLD §5.2`).
 *
 * Strictly obeys the backend-decided `RoutingAction`:
 * - `ANSWER_GROUNDED`: grounded strictly in retrieved approved citations; refuses to fabricate if empty.
 * - `QUALIFY_AND_CAPTURE`: concise clarifying prompt for missing qualification fields.
 * - `SAFE_DEFLECTION`: transparent deflection without unverified claims.
 * - `ESCALATE_TO_HUMAN`: calm handoff reply + PII-safe `handoffSummary` and optional structured `HandoffBrief`.
 */

import {
  HandoffBriefSchema,
  redactPii,
  type Citation,
  type HandoffBrief,
} from "@nuvortiq/shared";
import {
  LLM_MAX_RETRIES,
  LLM_RETRY_BASE_DELAY_MS,
  LLM_TIMEOUT_MS,
  type AiLogSink,
  type DraftReplyInput,
  type DraftReplyResponse,
  type DraftReplyResult,
  type LlmProviderAdapter,
  type RetrievedCitation,
} from "./contracts.js";
import { AiUpstreamError, executeBoundedStep } from "./timeout.js";

export interface DraftReplyConfig {
  llmAdapter?: LlmProviderAdapter;
  llmTimeoutMs?: number;
  llmRetryBaseDelayMs?: number;
  random?: () => number;
  onLog?: AiLogSink;
  nowMs?: () => number;
}

const MISSING_FIELD_PROMPTS: Record<string, string> = {
  budgetRange: "your approximate budget range",
  areaOrType: "your preferred area or property type",
  timeline: "your target move-in or purchase timeline",
  contact: "the best email or phone number to reach you",
  contactProvided: "the best email or phone number to reach you",
  intent: "whether you are looking to buy, invest, or explore options",
};

/**
 * Deterministic constrained draft generator used when no external LLM adapter is configured.
 */
export function heuristicDraftReply(input: DraftReplyInput): {
  replyText: string;
  citations: Citation[];
  handoffSummary?: string;
} {
  const retrievedCitations: Citation[] = input.citations.map((c) => ({
    sourceId: c.sourceId,
    title: c.title,
  }));

  switch (input.action) {
    case "ANSWER_GROUNDED": {
      if (input.citations.length === 0) {
        throw new AiUpstreamError({
          code: "AI_INVALID_OUTPUT",
          message: "Cannot draft ANSWER_GROUNDED without approved citations.",
          retryable: false,
        });
      }
      const primary = input.citations[0]!;
      const sourceList = input.citations
        .map((c) => `${c.title} (${c.sourceId})`)
        .join("; ");
      const replyText = `${primary.excerpt} [Sources: ${sourceList}] Let me know if you would like to schedule a viewing or speak with a specialist.`;
      return {
        replyText,
        citations: retrievedCitations,
      };
    }

    case "QUALIFY_AND_CAPTURE": {
      const focusFields = input.missingFields.slice(0, 2);
      const questions = focusFields.map(
        (field) => MISSING_FIELD_PROMPTS[field] ?? field,
      );
      const promptPart =
        questions.length > 0
          ? `To share the most relevant options, could you share ${questions.join(" and ")}?`
          : "Could you share a bit more about what you are looking for so I can match the right options?";
      return {
        replyText: promptPart,
        citations: [],
      };
    }

    case "SAFE_DEFLECTION": {
      return {
        replyText:
          "I don't have verified information on that right now. I can connect you with a specialist who can provide accurate details.",
        citations: [],
      };
    }

    case "ESCALATE_TO_HUMAN": {
      const safeContext = redactPii(input.message.trim());
      const reason = input.escalationContext?.reason ?? "Specialist review required";
      const handoffSummary = redactPii(
        `Role: ${input.role}. Reason: ${reason}. Visitor enquiry: ${safeContext}`,
      );
      return {
        replyText:
          "A specialist will review your enquiry directly so you receive accurate guidance.",
        citations: [],
        handoffSummary,
      };
    }
  }
}

/**
 * Validates adapter output and enforces strict grounding, citation allow-listing,
 * and PII-safe `HandoffBrief` construction.
 */
function buildValidatedDraftResult(
  input: DraftReplyInput,
  raw: {
    replyText: string;
    citations?: Citation[];
    handoffSummary?: string;
  },
): DraftReplyResult {
  if (typeof raw.replyText !== "string" || raw.replyText.trim().length === 0) {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Draft replyText must be a non-empty string.",
      retryable: false,
    });
  }

  const replyText = redactPii(raw.replyText.trim());
  const allowedById = new Map<string, RetrievedCitation>(
    input.citations.map((c) => [c.sourceId, c]),
  );

  let citations: Citation[] = [];
  if (input.action === "ANSWER_GROUNDED") {
    if (input.citations.length === 0) {
      throw new AiUpstreamError({
        code: "AI_INVALID_OUTPUT",
        message: "ANSWER_GROUNDED requires at least one approved citation.",
        retryable: false,
      });
    }

    // Strict allow-list: only citations present in the retrieved approved sources may be emitted.
    const candidateCitations = raw.citations ?? [];
    const verified: Citation[] = [];
    const seen = new Set<string>();

    for (const c of candidateCitations) {
      const matched = allowedById.get(c.sourceId);
      if (matched && !seen.has(matched.sourceId)) {
        seen.add(matched.sourceId);
        verified.push({ sourceId: matched.sourceId, title: matched.title });
      }
    }

    // If the adapter omitted citations or cited only unknown IDs, ground strictly to retrieved sources.
    citations =
      verified.length > 0
        ? verified
        : input.citations.map((c) => ({
            sourceId: c.sourceId,
            title: c.title,
          }));
  }

  if (input.action !== "ESCALATE_TO_HUMAN") {
    return {
      replyText,
      citations,
    };
  }

  const rawSummary =
    typeof raw.handoffSummary === "string" && raw.handoffSummary.trim().length > 0
      ? raw.handoffSummary.trim()
      : `Role: ${input.role}. Escalated enquiry: ${input.message.trim()}`;
  const handoffSummary = redactPii(rawSummary).slice(0, 2000);

  let handoffBrief: HandoffBrief | undefined;
  if (input.escalationContext) {
    const ctx = input.escalationContext;
    const candidateBrief: HandoffBrief = {
      escalationId: ctx.escalationId,
      sessionId: ctx.sessionId,
      role: input.role,
      priority: ctx.priority,
      reason: redactPii(ctx.reason),
      summary: handoffSummary,
      capturedSignals: ctx.capturedSignals,
      latestMessageContext: redactPii(input.message.trim()).slice(0, 2000),
      status: "OPEN",
      createdAt: ctx.createdAt,
    };

    const parsedBrief = HandoffBriefSchema.safeParse(candidateBrief);
    if (!parsedBrief.success) {
      throw new AiUpstreamError({
        code: "AI_INVALID_OUTPUT",
        message: "Constructed HandoffBrief failed schema validation.",
        retryable: false,
      });
    }
    handoffBrief = parsedBrief.data;
  }

  return {
    replyText,
    citations: [],
    handoffSummary,
    ...(handoffBrief ? { handoffBrief } : {}),
  };
}

/**
 * Executes constrained reply/handoff drafting bounded by the `4000ms` LLM timeout cap
 * and single transient retry policy (`T-07`, `EC-07`).
 */
export async function draftReply(
  input: DraftReplyInput,
  config: DraftReplyConfig = {},
): Promise<DraftReplyResponse> {
  const safeCorrelationId = redactPii(input.correlationId);
  const timeoutMs = config.llmTimeoutMs ?? LLM_TIMEOUT_MS;

  const result = await executeBoundedStep(
    {
      step: "draft",
      correlationId: safeCorrelationId,
      timeoutMs,
      maxRetries: LLM_MAX_RETRIES,
      retryBaseDelayMs: config.llmRetryBaseDelayMs ?? LLM_RETRY_BASE_DELAY_MS,
      random: config.random,
      onLog: config.onLog,
      nowMs: config.nowMs,
    },
    async (signal) => {
      if (input.action === "ANSWER_GROUNDED" && input.citations.length === 0) {
        throw new AiUpstreamError({
          code: "AI_INVALID_OUTPUT",
          message: "Cannot draft ANSWER_GROUNDED without approved citations.",
          retryable: false,
        });
      }

      const raw = config.llmAdapter
        ? await config.llmAdapter.draftReply(input, { signal })
        : heuristicDraftReply(input);

      return buildValidatedDraftResult(input, raw);
    },
  );

  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      draftMs: result.durationMs,
      durationMs: result.durationMs,
      attempts: result.attempts,
      correlationId: safeCorrelationId,
    };
  }

  return {
    ok: true,
    data: result.value,
    draftMs: result.durationMs,
    durationMs: result.durationMs,
    attempts: result.attempts,
    correlationId: safeCorrelationId,
  };
}

/** Alias for `draftReply` matching `05-implementation-plan.md` (`T-07`). */
export const draftResponse = draftReply;
