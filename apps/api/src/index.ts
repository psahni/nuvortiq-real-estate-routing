export {
  resolveCorrelationId,
  validateTurnRequest,
  type HeaderMap,
  type ValidateTurnRequestOptions,
  type ValidateTurnRequestResult,
  type ValidationLogEvent,
  type ValidationLogSink,
} from "./middleware/validateTurnRequest.js";

export {
  InMemoryIdempotencyStore,
  acquireIdempotencyLock,
  buildCompositeIdempotencyKey,
  hashTurnRequest,
  type AcquireIdempotencyLockOptions,
  type AcquireIdempotencyLockResult,
  type AcquiredIdempotencyLock,
  type IdempotencyRecord,
  type IdempotencyStore,
  type ReplayedIdempotencyResult,
  type TryAcquireStoreResult,
} from "./middleware/idempotency.js";

export {
  authorizeOperatorAccess,
  createStaticOperatorTokenVerifier,
  type AuthDeniedAuditEntry,
  type AuthDeniedAuditSink,
  type AuthDeniedReason,
  type AuthorizeOperatorOptions,
  type AuthorizeOperatorRequest,
  type AuthorizeOperatorResult,
  type OperatorPrincipal,
  type OperatorTokenVerifier,
  type VerifiedPrincipal,
} from "./middleware/operatorAuth.js";

export {
  BUYER_QUALIFICATION_FIELDS,
  getMissingQualificationFields,
  isNearTermTimeline,
  isolateRawContact,
  mergeQualificationSignals,
  scoreLeadPriority,
  type MergeQualificationSignalsResult,
  type QualificationFieldName,
  type ScoreLeadPriorityInput,
  type ScoreLeadPriorityResult,
} from "./domain/scoring.js";

export {
  decideRoutingAction,
  detectExplicitHumanRequest,
  evaluatePolicyAndGrounding,
  type DecideRoutingActionInput,
  type EscalationTriggerReason,
  type EvaluatePolicyAndGroundingInput,
  type HandoffBriefMetadata,
  type PolicyAndGroundingEvaluation,
  type RoutingDecision,
  type RoutingRuleId,
} from "./domain/policyAndRouting.js";
