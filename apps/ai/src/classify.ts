/**
 * Advisory turn classification (`T-06`, `FR-01`, `FR-02`, `LLD §5.2`).
 *
 * Returns advisory `PersonaRole`, `TurnIntent`, `RestrictedTopic`, and extracted
 * `QualificationSignals` (plus optional `rawContact` for `apps/api` to isolate).
 * Never mutates state or selects `RoutingAction`.
 */

import {
  PersonaRoleSchema,
  QualificationSignalsSchema,
  redactPii,
  type PersonaRole,
  type QualificationIntent,
} from "@nuvortiq/shared";
import {
  LLM_MAX_RETRIES,
  LLM_RETRY_BASE_DELAY_MS,
  LLM_TIMEOUT_MS,
  RESTRICTED_TOPICS,
  TURN_INTENTS,
  type AiLogSink,
  type ClassificationResult,
  type ClassifyTurnInput,
  type ClassifyTurnResponse,
  type ExtractedQualificationSignals,
  type LlmProviderAdapter,
  type RestrictedTopic,
  type TurnIntent,
} from "./contracts.js";
import { AiUpstreamError, executeBoundedStep } from "./timeout.js";

export interface ClassifyTurnConfig {
  llmAdapter?: LlmProviderAdapter;
  llmTimeoutMs?: number;
  llmRetryBaseDelayMs?: number;
  random?: () => number;
  onLog?: AiLogSink;
  nowMs?: () => number;
}

const LEGAL_PROBATE_PATTERN =
  /\b(probate|estate\s+settlement|inherited\s+property|title\s+dispute|legal\s+advice|solicitor|lawyer|attorney|litigation|court\s+order|power\s+of\s+attorney|lien|encumbrance|contract\s+clause|tax\s+advice)\b/i;

const UNVERIFIED_PRICE_PATTERN =
  /\b(guarantee\s+(?:the\s+)?price|guaranteed\s+(?:roi|return|returns|price)|lock\s+in\s+(?:a\s+)?price|promise\s+availability|exact\s+lowest\s+price|confirm\s+unit\s+availability\s+right\s+now|off-market\s+discount)\b/i;

const SELLER_PROBATE_PATTERN =
  /\b(probate|inherited|sell\s+my\s+(?:home|house|property|flat|apartment|villa)|selling\s+a\s+(?:home|house|property)|estate\s+sale|list\s+my\s+property)\b/i;

const PARTNER_BROKER_PATTERN =
  /\b(broker|co-?broke|channel\s+partner|referral\s+fee|agency\s+partnership|commission\s+split|brokerage\s+partner)\b/i;

const INVESTOR_PATTERN =
  /\b(invest|investor|investment|rental\s+yield|cap\s+rate|roi|portfolio|cash\s+flow|commercial\s+property|buy-to-let)\b/i;

const VIEWING_PATTERN =
  /\b(viewing|schedule\s+(?:a\s+)?(?:visit|tour|viewing)|book\s+(?:a\s+)?(?:visit|tour|viewing)|site\s+visit|tour\s+the\s+property)\b/i;

const BUYER_PATTERN =
  /\b(buy|buying|purchase|looking\s+for\s+(?:a\s+)?(?:home|house|flat|apartment|villa|condo|townhouse|\d+\s*(?:bhk|br|bed|bedroom))|mortgage|first-time\s+buyer)\b/i;

const RENT_PATTERN = /\b(rent|renting|lease|tenant)\b/i;

const EMAIL_EXTRACT_PATTERN =
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;

const PHONE_EXTRACT_PATTERN =
  /(?<![A-Za-z0-9-])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,5}[\s.-]?)\d{3,5}[\s.-]?\d{3,5}(?![A-Za-z0-9-])/;

const BUDGET_PATTERN =
  /(?:[$£€₹]\s*\d[\d,]*(?:\.\d+)?\s*(?:k|m|cr|crore|l|lakh|lakhs|million)?|\b\d+(?:\.\d+)?\s*(?:k|m|cr|crore|l|lakh|lakhs|million|usd|inr|gbp|eur)\b)(?:\s*(?:-|to)\s*(?:[$£€₹]?\s*\d[\d,]*(?:\.\d+)?\s*(?:k|m|cr|crore|l|lakh|lakhs|million)?))?/i;

const TIMELINE_PATTERN =
  /\b(immediately|asap|right\s+away|this\s+month|next\s+month|within\s+\d+\s*(?:weeks?|months?|days?)|in\s+\d+\s*(?:weeks?|months?)|\d+\s*-\s*\d+\s*months?|q[1-4]\s*\d{4}|next\s+year|this\s+quarter)\b/i;

const AREA_OR_TYPE_PATTERN =
  /\b(\d+\s*(?:bhk|br|bed|bedroom)(?:\s+(?:apartment|flat|villa|condo|home|house|townhouse))?(?:\s+in\s+[A-Za-z][A-Za-z\s-]{1,30})?|(?:apartment|flat|villa|condo|penthouse|townhouse|commercial\s+space)\s+in\s+[A-Za-z][A-Za-z\s-]{1,30})\b/i;

/**
 * Validates and normalizes a raw `ClassificationResult` returned by an LLM adapter.
 * Throws `AiUpstreamError("AI_INVALID_OUTPUT")` if the structure violates contract bounds.
 */
export function validateClassificationResult(raw: unknown): ClassificationResult {
  if (raw === null || typeof raw !== "object") {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification result must be an object.",
      retryable: false,
    });
  }

  const record = raw as Record<string, unknown>;
  const roleParsed = PersonaRoleSchema.safeParse(record.role);
  if (!roleParsed.success) {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification result has an invalid persona role.",
      retryable: false,
    });
  }

  const intent = record.intent;
  if (typeof intent !== "string" || !TURN_INTENTS.includes(intent as TurnIntent)) {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification result has an invalid intent.",
      retryable: false,
    });
  }

  const restrictedTopic = record.restrictedTopic;
  if (
    typeof restrictedTopic !== "string" ||
    !RESTRICTED_TOPICS.includes(restrictedTopic as RestrictedTopic)
  ) {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification result has an invalid restrictedTopic.",
      retryable: false,
    });
  }

  const confidence = record.confidence;
  if (
    typeof confidence !== "number" ||
    !Number.isFinite(confidence) ||
    confidence < 0 ||
    confidence > 1
  ) {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification confidence must be a finite number in [0, 1].",
      retryable: false,
    });
  }

  const rawSignals = record.extractedSignals;
  if (rawSignals === null || typeof rawSignals !== "object") {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification extractedSignals must be an object.",
      retryable: false,
    });
  }

  const signalsObj = rawSignals as Record<string, unknown>;
  const { rawContact, ...publicSignals } = signalsObj;
  const cleanedPublic: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(publicSignals)) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) {
        cleanedPublic[key] = trimmed;
      }
    } else if (value !== undefined) {
      cleanedPublic[key] = value;
    }
  }

  let normalizedRawContact: string | undefined;
  if (typeof rawContact === "string" && rawContact.trim().length > 0) {
    normalizedRawContact = rawContact.trim();
    cleanedPublic.contactProvided = true;
  } else if (rawContact !== undefined) {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification rawContact must be a non-empty string if provided.",
      retryable: false,
    });
  }

  const parsedSignals = QualificationSignalsSchema.safeParse(cleanedPublic);
  if (!parsedSignals.success) {
    throw new AiUpstreamError({
      code: "AI_INVALID_OUTPUT",
      message: "Classification extractedSignals failed schema validation.",
      retryable: false,
    });
  }

  const extractedSignals: ExtractedQualificationSignals = {
    ...parsedSignals.data,
    ...(normalizedRawContact !== undefined
      ? { rawContact: normalizedRawContact }
      : {}),
  };

  return {
    role: roleParsed.data,
    intent: intent as TurnIntent,
    restrictedTopic: restrictedTopic as RestrictedTopic,
    extractedSignals,
    confidence,
  };
}

/**
 * Deterministic advisory heuristic classifier used when no external LLM adapter
 * is configured (local dev and deterministic tests).
 */
export function heuristicClassifyTurn(
  input: ClassifyTurnInput,
): ClassificationResult {
  const message = input.message.trim();

  let restrictedTopic: RestrictedTopic = "NONE";
  if (LEGAL_PROBATE_PATTERN.test(message)) {
    restrictedTopic = "LEGAL_PROBATE";
  } else if (UNVERIFIED_PRICE_PATTERN.test(message)) {
    restrictedTopic = "UNVERIFIED_PRICE_AVAILABILITY";
  }

  let role: PersonaRole = input.priorRole ?? "GENERAL_FAQ";
  let intent: TurnIntent = "FAQ";
  let signalIntent: QualificationIntent | undefined;

  if (SELLER_PROBATE_PATTERN.test(message)) {
    role = "SELLER_PROBATE";
    intent = "SELL_PROBATE";
    signalIntent = "SELL_PROBATE";
  } else if (PARTNER_BROKER_PATTERN.test(message)) {
    role = "PARTNER_BROKER";
    intent = "PARTNER";
    signalIntent = "PARTNER";
  } else if (INVESTOR_PATTERN.test(message)) {
    role = "INVESTOR";
    intent = VIEWING_PATTERN.test(message) ? "VIEWING" : "INVEST";
    signalIntent = "INVEST";
  } else if (VIEWING_PATTERN.test(message)) {
    role = input.priorRole && input.priorRole !== "GENERAL_FAQ" ? input.priorRole : "BUYER";
    intent = "VIEWING";
    signalIntent = role === "INVESTOR" ? "INVEST" : "BUY";
  } else if (BUYER_PATTERN.test(message)) {
    role = "BUYER";
    intent = "BUY";
    signalIntent = "BUY";
  } else if (RENT_PATTERN.test(message)) {
    role = input.priorRole ?? "BUYER";
    intent = "BUY";
    signalIntent = "RENT";
  } else if (message.endsWith("?")) {
    intent = "FAQ";
  } else if (role === "GENERAL_FAQ") {
    intent = "UNCLEAR";
  }

  const extractedSignals: ExtractedQualificationSignals = {};
  if (signalIntent) {
    extractedSignals.intent = signalIntent;
  }

  const budgetMatch = message.match(BUDGET_PATTERN);
  if (budgetMatch?.[0]) {
    extractedSignals.budgetRange = budgetMatch[0].trim();
  }

  const areaMatch = message.match(AREA_OR_TYPE_PATTERN);
  if (areaMatch?.[0]) {
    extractedSignals.areaOrType = areaMatch[0].trim();
  }

  const timelineMatch = message.match(TIMELINE_PATTERN);
  if (timelineMatch?.[0]) {
    extractedSignals.timeline = timelineMatch[0].trim();
  }

  const rawContact = extractRawContact(message);
  if (rawContact) {
    extractedSignals.rawContact = rawContact;
    extractedSignals.contactProvided = true;
  }

  const confidence =
    restrictedTopic !== "NONE" || role !== "GENERAL_FAQ" ? 0.85 : 0.65;

  return {
    role,
    intent,
    restrictedTopic,
    extractedSignals,
    confidence,
  };
}

function extractRawContact(message: string): string | undefined {
  const emailMatch = message.match(EMAIL_EXTRACT_PATTERN);
  if (emailMatch?.[0]) {
    return emailMatch[0].trim();
  }

  const phoneMatch = message.match(PHONE_EXTRACT_PATTERN);
  if (phoneMatch?.[0]) {
    const digits = phoneMatch[0].replace(/\D/g, "");
    if (digits.length >= 10 && digits.length <= 15) {
      return phoneMatch[0].trim();
    }
  }

  return undefined;
}

/**
 * Executes advisory turn classification bounded by the `4000ms` LLM timeout cap
 * and single transient retry policy (`T-06`, `EC-07`).
 */
export async function classifyTurn(
  input: ClassifyTurnInput,
  config: ClassifyTurnConfig = {},
): Promise<ClassifyTurnResponse> {
  const safeCorrelationId = redactPii(input.correlationId);
  const timeoutMs = config.llmTimeoutMs ?? LLM_TIMEOUT_MS;

  const result = await executeBoundedStep(
    {
      step: "classify",
      correlationId: safeCorrelationId,
      timeoutMs,
      maxRetries: LLM_MAX_RETRIES,
      retryBaseDelayMs: config.llmRetryBaseDelayMs ?? LLM_RETRY_BASE_DELAY_MS,
      random: config.random,
      onLog: config.onLog,
      nowMs: config.nowMs,
    },
    async (signal) => {
      const raw = config.llmAdapter
        ? await config.llmAdapter.classifyTurn(input, { signal })
        : heuristicClassifyTurn(input);
      return validateClassificationResult(raw);
    },
  );

  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      classifyMs: result.durationMs,
      durationMs: result.durationMs,
      attempts: result.attempts,
      correlationId: safeCorrelationId,
    };
  }

  return {
    ok: true,
    data: result.value,
    classifyMs: result.durationMs,
    durationMs: result.durationMs,
    attempts: result.attempts,
    correlationId: safeCorrelationId,
  };
}
