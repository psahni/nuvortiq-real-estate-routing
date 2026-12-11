/**
 * Public entrypoint for `@nuvortiq/ai` (`apps/ai`, Task 3: `T-05`, `T-06`, `T-07`).
 *
 * Strictly advisory and read-only; depends ONLY on `@nuvortiq/shared`.
 */

import { classifyTurn, heuristicClassifyTurn, validateClassificationResult } from "./classify.js";
import {
  AI_ERROR_CODES,
  LLM_MAX_RETRIES,
  LLM_RETRY_BASE_DELAY_MS,
  LLM_TIMEOUT_MS,
  RESTRICTED_TOPICS,
  RETRIEVAL_TIMEOUT_MS,
  TURN_INTENTS,
  type AiErrorCode,
  type AiErrorDetail,
  type AiLogEvent,
  type AiLogSink,
  type AiService,
  type AiServiceOptions,
  type AiStep,
  type ClassificationResult,
  type ClassifyTurnInput,
  type ClassifyTurnResponse,
  type DocumentSearchReader,
  type DraftEscalationContext,
  type DraftReplyInput,
  type DraftReplyResponse,
  type DraftReplyResult,
  type ExtractedQualificationSignals,
  type LlmProviderAdapter,
  type RestrictedTopic,
  type RetrievalResult,
  type RetrieveApprovedSourcesInput,
  type RetrieveApprovedSourcesResponse,
  type RetrievedCitation,
  type TurnIntent,
} from "./contracts.js";
import { draftReply, draftResponse, heuristicDraftReply } from "./draft.js";
import {
  InMemoryDocumentSearchReader,
  createPostgresDocumentSearchReader,
  isApprovedAndFresh,
  retrieveApprovedSources,
  tokenizeSearchText,
  type ReadOnlySqlExecutor,
} from "./retrieve.js";
import {
  AiUpstreamError,
  clampTimeoutMs,
  executeBoundedStep,
  mapToSafeAiError,
  runWithTimeout,
  type BoundedCallOptions,
  type BoundedCallResult,
} from "./timeout.js";

/**
 * Factory creating a bounded, read-only `AiService` instance for consumption by `apps/api`.
 */
export function createAiService(options: AiServiceOptions): AiService {
  const classifyConfig = {
    llmAdapter: options.llmAdapter,
    llmTimeoutMs: options.llmTimeoutMs,
    llmRetryBaseDelayMs: options.llmRetryBaseDelayMs,
    random: options.random,
    onLog: options.onLog,
    nowMs: options.nowMs,
  };

  const retrieveConfig = {
    documentReader: options.documentReader,
    retrievalTimeoutMs: options.retrievalTimeoutMs,
    onLog: options.onLog,
    nowMs: options.nowMs,
  };

  const draftConfig = {
    llmAdapter: options.llmAdapter,
    llmTimeoutMs: options.llmTimeoutMs,
    llmRetryBaseDelayMs: options.llmRetryBaseDelayMs,
    random: options.random,
    onLog: options.onLog,
    nowMs: options.nowMs,
  };

  const boundDraft = (input: DraftReplyInput): Promise<DraftReplyResponse> =>
    draftReply(input, draftConfig);

  return {
    classifyTurn: (input: ClassifyTurnInput) => classifyTurn(input, classifyConfig),
    retrieveApprovedSources: (input: RetrieveApprovedSourcesInput) =>
      retrieveApprovedSources(input, retrieveConfig),
    draftReply: boundDraft,
    draftResponse: boundDraft,
  };
}

export {
  AI_ERROR_CODES,
  AiUpstreamError,
  InMemoryDocumentSearchReader,
  LLM_MAX_RETRIES,
  LLM_RETRY_BASE_DELAY_MS,
  LLM_TIMEOUT_MS,
  RESTRICTED_TOPICS,
  RETRIEVAL_TIMEOUT_MS,
  TURN_INTENTS,
  clampTimeoutMs,
  classifyTurn,
  createPostgresDocumentSearchReader,
  draftReply,
  draftResponse,
  executeBoundedStep,
  heuristicClassifyTurn,
  heuristicDraftReply,
  isApprovedAndFresh,
  mapToSafeAiError,
  retrieveApprovedSources,
  runWithTimeout,
  tokenizeSearchText,
  validateClassificationResult,
  type AiErrorCode,
  type AiErrorDetail,
  type AiLogEvent,
  type AiLogSink,
  type AiService,
  type AiServiceOptions,
  type AiStep,
  type BoundedCallOptions,
  type BoundedCallResult,
  type ClassificationResult,
  type ClassifyTurnInput,
  type ClassifyTurnResponse,
  type DocumentSearchReader,
  type DraftEscalationContext,
  type DraftReplyInput,
  type DraftReplyResponse,
  type DraftReplyResult,
  type ExtractedQualificationSignals,
  type LlmProviderAdapter,
  type ReadOnlySqlExecutor,
  type RestrictedTopic,
  type RetrievalResult,
  type RetrieveApprovedSourcesInput,
  type RetrieveApprovedSourcesResponse,
  type RetrievedCitation,
  type TurnIntent,
};
