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

export {
  leadRecordToSignals,
  toEventDeliveryRecord,
  toHandoffBrief,
  toLeadSummary,
  type ApprovedDocumentRecord,
  type AuditLogFilter,
  type AuditLogRecord,
  type AuditedEmittedEvent,
  type EscalationListFilter,
  type EscalationPatch,
  type EscalationRecord,
  type LeadListFilter,
  type LeadRecord,
  type LeadSummary,
  type OutboxEventRecord,
  type OutboxEventUpdate,
  type SessionRecord,
  type SessionStatus,
  type Store,
  type TurnTransactionInput,
} from "./store/types.js";

export {
  MemoryStore,
  type MemoryStoreOptions,
} from "./store/memoryStore.js";

export {
  POSTGRES_SCHEMA_DDL,
  PostgresStore,
  type PgClientLike,
  type PgPoolLike,
  type PgQueryResult,
} from "./store/postgresStore.js";

export {
  buildAuthDeniedAuditRecord,
  buildDecisionRoutedAudit,
  buildEventEnqueuedAudit,
  buildOperatorOverrideAudit,
  buildWebhookDeliveryFailedAudit,
  createTurnStepTimer,
  emitStructuredAudit,
  roundDurationMs,
  sanitizeAuditLogRecord,
  type StepTimingKey,
  type StructuredAuditSink,
  type TurnStepTimer,
} from "./observability/auditLogger.js";

export {
  WEBHOOK_MAX_RETRIES,
  WEBHOOK_RETRY_DELAYS_SECONDS,
  WEBHOOK_TIMEOUT_MS,
  buildLeadQualifiedEvent,
  buildQueryEscalatedEvent,
  buildViewingRequestedEvent,
  computeRetryTransition,
  createOutboxDispatcher,
  defaultWebhookTransport,
  domainEventToOutboxRecord,
  type OutboxDispatcher,
  type OutboxDispatcherOptions,
  type WebhookTransport,
  type WebhookTransportResult,
} from "./events/outboxDispatcher.js";

export {
  AI_FALLBACK_REPLY_TEXT,
  handleTurnRequest,
  type TurnHandlerDependencies,
  type TurnHandlerResult,
} from "./routes/turns.js";

export {
  handleListEscalations,
  handleListLeads,
  handlePatchEscalation,
  type OperatorHandlerDependencies,
  type OperatorRouteResult,
} from "./routes/operator.js";

export {
  createApiApp,
  type ApiAppInstance,
  type ApiAppOptions,
} from "./app.js";
