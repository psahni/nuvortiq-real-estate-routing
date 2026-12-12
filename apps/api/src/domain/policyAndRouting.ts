/**
 * Deterministic backend policy gate and routing engine (`apps/api`, `T-08`, `T-09`).
 *
 * Implements `evaluatePolicyAndGrounding` and `decideRoutingAction` with strict
 * routing precedence:
 *   `ESCALATE_TO_HUMAN` -> `SAFE_DEFLECTION` -> `ANSWER_GROUNDED` -> `QUALIFY_AND_CAPTURE`
 *
 * Layer boundary rules (`AGENTS.md` §2):
 * - Consumes `@nuvortiq/ai` strictly via its public entrypoint (types only; no internal paths).
 * - Performs ZERO database mutations (pure backend authority logic).
 * - Strips/isolates `rawContact` from public `QualificationSignals` and redacts PII
 *   from all handoff brief fields (`NFR-03`).
 */

import crypto from "node:crypto";
import type {
  AiErrorCode,
  AiErrorDetail,
  ClassificationResult,
  ClassifyTurnResponse,
  DraftEscalationContext,
  RestrictedTopic,
  RetrievalResult,
  RetrieveApprovedSourcesResponse,
  RetrievedCitation,
  TurnIntent,
} from "@nuvortiq/ai";
import {
  HandoffBriefSchema,
  redactPii,
  type ApprovedSourceDoc,
  type Citation,
  type HandoffBrief,
  type LeadPriority,
  type PersonaRole,
  type QualificationSignals,
  type RoutingAction,
} from "@nuvortiq/shared";
import {
  mergeQualificationSignals,
  scoreLeadPriority,
  type QualificationFieldName,
  type ScoreLeadPriorityResult,
} from "./scoring.js";

/** Deterministic business rule identifiers mapped to `02-non-technical-design.md §6`. */
export type RoutingRuleId =
  | "DR-01"
  | "DR-02"
  | "DR-03"
  | "DR-04"
  | "DR-07";

/** Structured reason codes for policy gate and escalation attribution. */
export type EscalationTriggerReason =
  | "AI_OR_RETRIEVAL_FALLBACK"
  | "RESTRICTED_LEGAL_PROBATE"
  | "RESTRICTED_UNVERIFIED_PRICE_AVAILABILITY"
  | "SPECIALIST_SELLER_PROBATE"
  | "SPECIALIST_PARTNER_BROKER"
  | "EXPLICIT_HUMAN_HANDOFF_REQUEST"
  | "VIEWING_REQUEST";

/** Input for `evaluatePolicyAndGrounding` (`T-08`). */
export interface EvaluatePolicyAndGroundingInput {
  /** Raw visitor message (redacted before appearing in any brief/context). */
  message: string;
  /** Optional direct advisory classification output from `@nuvortiq/ai`. */
  classification?: ClassificationResult | null;
  /** Optional safe error detail when `classifyTurn` failed (`EC-07`). */
  classificationError?: AiErrorDetail | null;
  /** Optional full `ClassifyTurnResponse` from `ai.classifyTurn(...)`. */
  classificationResponse?: ClassifyTurnResponse;
  /** Optional direct read-only retrieval output from `@nuvortiq/ai`. */
  retrieval?: RetrievalResult | null;
  /** Optional safe error detail when `retrieveApprovedSources` failed (`EC-07`). */
  retrievalError?: AiErrorDetail | null;
  /** Optional full `RetrieveApprovedSourcesResponse` from `ai.retrieveApprovedSources(...)`. */
  retrievalResponse?: RetrieveApprovedSourcesResponse;
  /** Prior session/lead qualification signals to merge non-destructively. */
  existingSignals?: QualificationSignals | null;
  /** Prior session role used when classification fails (`EC-07`). */
  priorRole?: PersonaRole;
  /** Optional explicit override flag indicating the visitor asked for a human. */
  explicitHumanRequest?: boolean;
  /**
   * Optional approved source documents for defense-in-depth freshness & approval
   * re-verification against `nowIso` (`FR-02`, `EC-01`).
   */
  approvedSources?: ApprovedSourceDoc[];
  /** ISO-8601 UTC timestamp used when re-verifying `approvedSources` freshness. */
  nowIso?: string;
}

/** Deterministic output of `evaluatePolicyAndGrounding` (`T-08`). */
export interface PolicyAndGroundingEvaluation {
  effectiveRole: PersonaRole;
  effectiveIntent: TurnIntent;
  restrictedTopic: RestrictedTopic;
  hasRestrictedTopic: boolean;
  isSpecialistPersona: boolean;
  isViewingRequest: boolean;
  explicitHumanRequest: boolean;
  aiFailureDetected: boolean;
  retrievalFailureDetected: boolean;
  fallbackUsed: boolean;
  errorCode?: AiErrorCode;
  groundingStatus: "GROUNDED" | "NO_APPROVED_EVIDENCE";
  /** Fresh, approved citations; always empty when `groundingStatus !== "GROUNDED"`. */
  groundedCitations: RetrievedCitation[];
  /** Strictly PII-safe merged signals (`rawContact` stripped). */
  mergedSignals: QualificationSignals;
  /**
   * Raw contact isolated exclusively for `leads.contact_value` persistence in Task 5.
   * Never logged or included in `HandoffBrief` / `audit_logs` / domain events.
   */
  isolatedRawContact?: string;
  /** PII-redacted snippet of the visitor's latest message for handoff context. */
  redactedMessageContext: string;
  policyFlags: string[];
}

/** Metadata used to construct a persisted `HandoffBrief` on `ESCALATE_TO_HUMAN`. */
export interface HandoffBriefMetadata {
  sessionId: string;
  escalationId?: string;
  createdAt?: string;
  /** Optional pre-drafted PII-safe summary override. */
  summary?: string;
}

/** Input for deterministic `decideRoutingAction` (`T-09`). */
export interface DecideRoutingActionInput {
  evaluation: PolicyAndGroundingEvaluation;
  /** Optional pre-computed lead scoring result (computed automatically if omitted). */
  scoring?: ScoreLeadPriorityResult;
  /** Optional metadata for constructing a validated `HandoffBrief` on escalation. */
  handoff?: HandoffBriefMetadata;
}

/** Deterministic backend routing decision returned by `decideRoutingAction` (`T-09`). */
export interface RoutingDecision {
  action: RoutingAction;
  ruleId: RoutingRuleId;
  priority: LeadPriority;
  scoring: ScoreLeadPriorityResult;
  handoffRequired: boolean;
  fallbackUsed: boolean;
  errorCode?: AiErrorCode;
  /** Public citations (`sourceId`, `title`); populated ONLY for `ANSWER_GROUNDED`. */
  citations: Citation[];
  /** Full grounded citations with excerpts for `draftResponse`; populated ONLY for `ANSWER_GROUNDED`. */
  retrievedCitations: RetrievedCitation[];
  /** Missing buyer/investor qualification fields; populated for `QUALIFY_AND_CAPTURE`. */
  missingFields: QualificationFieldName[];
  /** Present whenever `action === "ESCALATE_TO_HUMAN"`. */
  escalationTrigger?: EscalationTriggerReason;
  escalationReason?: string;
  /** Structured escalation context ready for `ai.draftResponse` (`DraftEscalationContext`). */
  escalationContext?: DraftEscalationContext;
  /** Validated, PII-safe `HandoffBrief` constructed whenever `action === "ESCALATE_TO_HUMAN"`. */
  handoffBrief?: HandoffBrief;
}

const EXPLICIT_HUMAN_HANDOFF_PATTERN =
  /\b(?:speak\s+(?:to|with)\s+(?:a\s+)?(?:human|person|agent|advisor|specialist|representative|someone)|talk\s+(?:to|with)\s+(?:a\s+)?(?:human|person|agent|advisor|specialist|representative|someone)|connect\s+me\s+(?:to|with)\s+(?:a\s+)?(?:human|agent|advisor|specialist)|human\s+(?:agent|advisor|handoff|support|representative)|call\s+me\s+back|transfer\s+me\s+to\s+(?:an?\s+)?(?:agent|human|specialist))\b/i;

const MAX_MESSAGE_CONTEXT_LENGTH = 500;

/**
 * Deterministically detects whether a visitor explicitly requested a human
 * advisor, agent, or callback.
 */
export function detectExplicitHumanRequest(message: string): boolean {
  return EXPLICIT_HUMAN_HANDOFF_PATTERN.test(message);
}

function isDocApprovedAndFresh(doc: ApprovedSourceDoc, nowMs: number): boolean {
  if (doc.approved !== true) {
    return false;
  }
  const expiresMs = Date.parse(doc.expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return false;
  }
  return expiresMs > nowMs;
}

function filterFreshApprovedCitations(
  retrieval: RetrievalResult | null | undefined,
  approvedSources: ApprovedSourceDoc[] | undefined,
  nowIso: string | undefined,
): RetrievedCitation[] {
  if (!retrieval || retrieval.status !== "GROUNDED" || retrieval.citations.length === 0) {
    return [];
  }

  // Filter out malformed citations lacking required identifiers.
  const structurallyValid = retrieval.citations.filter(
    (c) => c.sourceId.trim().length > 0 && c.title.trim().length > 0,
  );
  if (structurallyValid.length === 0) {
    return [];
  }

  // Defense-in-depth: when raw approvedSources are supplied, verify every cited
  // source is still approved and unexpired against `nowIso`.
  if (approvedSources !== undefined) {
    const nowMs = Date.parse(nowIso ?? new Date().toISOString());
    if (!Number.isFinite(nowMs)) {
      return [];
    }
    const freshById = new Map<string, ApprovedSourceDoc>();
    for (const doc of approvedSources) {
      if (isDocApprovedAndFresh(doc, nowMs)) {
        freshById.set(doc.sourceId, doc);
      }
    }
    return structurallyValid.filter((c) => freshById.has(c.sourceId));
  }

  return structurallyValid;
}

/**
 * Evaluates policy boundaries, grounding freshness/approval, AI/retrieval
 * error/timeout flags (`EC-07`), and PII-safe signal merging (`T-08`).
 */
export function evaluatePolicyAndGrounding(
  input: EvaluatePolicyAndGroundingInput,
): PolicyAndGroundingEvaluation {
  const classification =
    input.classificationResponse !== undefined
      ? input.classificationResponse.ok
        ? input.classificationResponse.data
        : null
      : (input.classification ?? null);

  const classificationError =
    input.classificationResponse !== undefined
      ? input.classificationResponse.ok
        ? null
        : input.classificationResponse.error
      : (input.classificationError ?? null);

  const retrieval =
    input.retrievalResponse !== undefined
      ? input.retrievalResponse.ok
        ? input.retrievalResponse.data
        : null
      : (input.retrieval ?? null);

  const retrievalError =
    input.retrievalResponse !== undefined
      ? input.retrievalResponse.ok
        ? null
        : input.retrievalResponse.error
      : (input.retrievalError ?? null);

  const aiFailureDetected = classificationError !== null || classification === null;
  const retrievalFailureDetected = retrievalError !== null;
  const fallbackUsed = aiFailureDetected || retrievalFailureDetected;
  const errorCode = classificationError?.code ?? retrievalError?.code;

  const effectiveRole: PersonaRole =
    classification?.role ?? input.priorRole ?? "GENERAL_FAQ";
  const effectiveIntent: TurnIntent = classification?.intent ?? "UNCLEAR";
  const restrictedTopic: RestrictedTopic =
    classification?.restrictedTopic ?? "NONE";
  const hasRestrictedTopic = restrictedTopic !== "NONE";
  const isSpecialistPersona =
    effectiveRole === "SELLER_PROBATE" || effectiveRole === "PARTNER_BROKER";
  const isViewingRequest = effectiveIntent === "VIEWING";
  const explicitHumanRequest =
    input.explicitHumanRequest === true ||
    detectExplicitHumanRequest(input.message);

  // Isolate rawContact away from public QualificationSignals (`NFR-03`).
  const { signals: mergedSignals, isolatedRawContact } = mergeQualificationSignals(
    input.existingSignals,
    classification?.extractedSignals,
  );

  // Grounding is valid ONLY when no AI/retrieval failure and no restricted topic
  // block apply AND fresh, approved citations back the response (`FR-02`, `EC-01`).
  const verifiedCitations =
    fallbackUsed || hasRestrictedTopic
      ? []
      : filterFreshApprovedCitations(retrieval, input.approvedSources, input.nowIso);

  const groundingStatus: "GROUNDED" | "NO_APPROVED_EVIDENCE" =
    verifiedCitations.length > 0 ? "GROUNDED" : "NO_APPROVED_EVIDENCE";

  const policyFlags: string[] = [];
  if (aiFailureDetected) {
    policyFlags.push(`AI_FAILURE:${classificationError?.code ?? "MISSING_CLASSIFICATION"}`);
  }
  if (retrievalFailureDetected) {
    policyFlags.push(`RETRIEVAL_FAILURE:${retrievalError.code}`);
  }
  if (hasRestrictedTopic) {
    policyFlags.push(`RESTRICTED_TOPIC:${restrictedTopic}`);
  }
  if (isSpecialistPersona) {
    policyFlags.push(`SPECIALIST_PERSONA:${effectiveRole}`);
  }
  if (explicitHumanRequest) {
    policyFlags.push("EXPLICIT_HUMAN_REQUEST");
  }
  if (isViewingRequest) {
    policyFlags.push("VIEWING_REQUEST");
  }
  if (groundingStatus === "NO_APPROVED_EVIDENCE") {
    policyFlags.push("NO_APPROVED_EVIDENCE");
  }

  const redactedMessageContext = redactPii(input.message)
    .trim()
    .slice(0, MAX_MESSAGE_CONTEXT_LENGTH);

  return {
    effectiveRole,
    effectiveIntent,
    restrictedTopic,
    hasRestrictedTopic,
    isSpecialistPersona,
    isViewingRequest,
    explicitHumanRequest,
    aiFailureDetected,
    retrievalFailureDetected,
    fallbackUsed,
    ...(errorCode !== undefined ? { errorCode } : {}),
    groundingStatus,
    groundedCitations: verifiedCitations,
    mergedSignals,
    ...(isolatedRawContact !== undefined ? { isolatedRawContact } : {}),
    redactedMessageContext,
    policyFlags,
  };
}

function resolveEscalationTrigger(
  evaluation: PolicyAndGroundingEvaluation,
): { trigger: EscalationTriggerReason; ruleId: RoutingRuleId; reason: string } | null {
  if (evaluation.fallbackUsed) {
    const codeSuffix = evaluation.errorCode ? ` (${evaluation.errorCode})` : "";
    return {
      trigger: "AI_OR_RETRIEVAL_FALLBACK",
      ruleId: "DR-07",
      reason: `Deterministic human fallback triggered due to AI/retrieval failure${codeSuffix}`,
    };
  }

  if (evaluation.restrictedTopic === "LEGAL_PROBATE") {
    return {
      trigger: "RESTRICTED_LEGAL_PROBATE",
      ruleId: "DR-03",
      reason: "Restricted legal or probate advice enquiry requires specialist review",
    };
  }

  if (evaluation.restrictedTopic === "UNVERIFIED_PRICE_AVAILABILITY") {
    return {
      trigger: "RESTRICTED_UNVERIFIED_PRICE_AVAILABILITY",
      ruleId: "DR-03",
      reason: "Unverified price, discount, or live availability commitment requires specialist review",
    };
  }

  // Allow safe, non-restricted general FAQs backed by fresh approved citations
  // to be answered directly even if an earlier turn in the session set a
  // specialist persona (`SELLER_PROBATE` / `PARTNER_BROKER`).
  const isSafeGroundedFaq =
    evaluation.effectiveIntent === "FAQ" &&
    evaluation.groundingStatus === "GROUNDED" &&
    evaluation.restrictedTopic === "NONE";

  if (evaluation.effectiveRole === "SELLER_PROBATE" && !isSafeGroundedFaq) {
    return {
      trigger: "SPECIALIST_SELLER_PROBATE",
      ruleId: "DR-03",
      reason: "Seller/probate enquiry routed directly to specialist team",
    };
  }

  if (evaluation.effectiveRole === "PARTNER_BROKER" && !isSafeGroundedFaq) {
    return {
      trigger: "SPECIALIST_PARTNER_BROKER",
      ruleId: "DR-03",
      reason: "Partner/broker enquiry routed directly to partnerships specialist",
    };
  }

  if (evaluation.explicitHumanRequest) {
    return {
      trigger: "EXPLICIT_HUMAN_HANDOFF_REQUEST",
      ruleId: "DR-03",
      reason: "Visitor explicitly requested to speak with a human specialist",
    };
  }

  if (evaluation.isViewingRequest) {
    return {
      trigger: "VIEWING_REQUEST",
      ruleId: "DR-03",
      reason: "Visitor requested a property viewing requiring agent coordination",
    };
  }

  return null;
}

function buildDefaultHandoffSummary(
  evaluation: PolicyAndGroundingEvaluation,
  priority: LeadPriority,
  reason: string,
): string {
  const signalParts: string[] = [];
  if (evaluation.mergedSignals.intent) {
    signalParts.push(`intent=${evaluation.mergedSignals.intent}`);
  }
  if (evaluation.mergedSignals.areaOrType) {
    signalParts.push(`area=${evaluation.mergedSignals.areaOrType}`);
  }
  if (evaluation.mergedSignals.budgetRange) {
    signalParts.push(`budget=${evaluation.mergedSignals.budgetRange}`);
  }
  if (evaluation.mergedSignals.timeline) {
    signalParts.push(`timeline=${evaluation.mergedSignals.timeline}`);
  }
  if (evaluation.mergedSignals.contactProvided) {
    signalParts.push("contact=provided_in_lead_store");
  }
  const signalsSuffix =
    signalParts.length > 0 ? ` Captured signals: ${signalParts.join(", ")}.` : "";

  return redactPii(
    `[${evaluation.effectiveRole} | ${priority}] ${reason}.${signalsSuffix}`,
  );
}

/**
 * Deterministically selects the authoritative `RoutingAction` (`T-09`, `FR-04`,
 * `LLD §5.3`) enforcing strict precedence:
 *
 *   1. `ESCALATE_TO_HUMAN` (`DR-07`, `DR-03`) — AI/retrieval timeout or failure,
 *      restricted legal/probate/price topics, specialist personas (`SELLER_PROBATE`,
 *      `PARTNER_BROKER`), explicit human handoff request, or viewing request.
 *      Always produces structured `escalationContext` and a PII-safe `handoffBrief`.
 *   2. `SAFE_DEFLECTION` (`DR-04`) — Unsupported factual/FAQ queries lacking fresh,
 *      approved evidence (`NO_APPROVED_EVIDENCE`).
 *   3. `ANSWER_GROUNDED` (`DR-01`) — ONLY when fresh, approved citations back the
 *      response and no escalation or policy block applies.
 *   4. `QUALIFY_AND_CAPTURE` (`DR-02`) — Buyer/investor persona with missing key
 *      qualification fields (`budgetRange`, `areaOrType`, `timeline`, `contact`).
 *   5. Default fallback -> `SAFE_DEFLECTION` (`DR-04`).
 */
export function decideRoutingAction(
  input: DecideRoutingActionInput,
): RoutingDecision {
  const { evaluation } = input;

  const scoring =
    input.scoring ??
    scoreLeadPriority({
      role: evaluation.effectiveRole,
      signals: evaluation.mergedSignals,
      intent: evaluation.effectiveIntent,
      isViewingRequest: evaluation.isViewingRequest,
    });

  // 1. Highest precedence: ESCALATE_TO_HUMAN (`DR-07`, `DR-03`).
  const escalation = resolveEscalationTrigger(evaluation);
  if (escalation !== null) {
    const escalationId = input.handoff?.escalationId ?? `esc-${crypto.randomUUID()}`;
    const sessionId = input.handoff?.sessionId ?? "unassigned-session";
    const createdAt = input.handoff?.createdAt ?? new Date().toISOString();
    const summary = redactPii(
      input.handoff?.summary ??
        buildDefaultHandoffSummary(evaluation, scoring.priority, escalation.reason),
    );

    const escalationContext: DraftEscalationContext = {
      escalationId,
      sessionId,
      priority: scoring.priority,
      reason: escalation.reason,
      capturedSignals: evaluation.mergedSignals,
      createdAt,
    };

    const handoffBrief: HandoffBrief = HandoffBriefSchema.parse({
      escalationId,
      sessionId,
      role: evaluation.effectiveRole,
      priority: scoring.priority,
      reason: escalation.reason,
      summary,
      capturedSignals: evaluation.mergedSignals,
      latestMessageContext:
        evaluation.redactedMessageContext.length > 0
          ? evaluation.redactedMessageContext
          : "[empty message]",
      status: "OPEN",
      createdAt,
    });

    return {
      action: "ESCALATE_TO_HUMAN",
      ruleId: escalation.ruleId,
      priority: scoring.priority,
      scoring,
      handoffRequired: true,
      fallbackUsed: evaluation.fallbackUsed,
      ...(evaluation.errorCode !== undefined ? { errorCode: evaluation.errorCode } : {}),
      citations: [],
      retrievedCitations: [],
      missingFields: [],
      escalationTrigger: escalation.trigger,
      escalationReason: escalation.reason,
      escalationContext,
      handoffBrief,
    };
  }

  // 2. Second precedence: SAFE_DEFLECTION for unsupported factual/FAQ queries (`DR-04`, `EC-01`).
  if (
    evaluation.effectiveIntent === "FAQ" &&
    evaluation.groundingStatus === "NO_APPROVED_EVIDENCE"
  ) {
    return {
      action: "SAFE_DEFLECTION",
      ruleId: "DR-04",
      priority: scoring.priority,
      scoring,
      handoffRequired: false,
      fallbackUsed: false,
      citations: [],
      retrievedCitations: [],
      missingFields: [],
    };
  }

  // 3. Third precedence: ANSWER_GROUNDED ONLY when fresh, approved sources back the reply (`DR-01`).
  if (
    evaluation.groundingStatus === "GROUNDED" &&
    evaluation.groundedCitations.length > 0
  ) {
    const publicCitations: Citation[] = evaluation.groundedCitations.map((c) => ({
      sourceId: c.sourceId,
      title: c.title,
    }));

    return {
      action: "ANSWER_GROUNDED",
      ruleId: "DR-01",
      priority: scoring.priority,
      scoring,
      handoffRequired: false,
      fallbackUsed: false,
      citations: publicCitations,
      retrievedCitations: evaluation.groundedCitations,
      missingFields: [],
    };
  }

  // 4. Fourth precedence: QUALIFY_AND_CAPTURE for buyers/investors with missing fields (`DR-02`).
  if (
    (evaluation.effectiveRole === "BUYER" || evaluation.effectiveRole === "INVESTOR") &&
    scoring.missingFields.length > 0
  ) {
    return {
      action: "QUALIFY_AND_CAPTURE",
      ruleId: "DR-02",
      priority: scoring.priority,
      scoring,
      handoffRequired: false,
      fallbackUsed: false,
      citations: [],
      retrievedCitations: [],
      missingFields: scoring.missingFields,
    };
  }

  // 5. Default safe fallback: SAFE_DEFLECTION (`DR-04`).
  return {
    action: "SAFE_DEFLECTION",
    ruleId: "DR-04",
    priority: scoring.priority,
    scoring,
    handoffRequired: false,
    fallbackUsed: false,
    citations: [],
    retrievedCitations: [],
    missingFields: [],
  };
}
