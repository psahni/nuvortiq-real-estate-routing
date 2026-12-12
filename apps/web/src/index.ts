export {
  ApiClientError,
  createApiClient,
  generateClientUuid,
  type ApiClient,
  type ApiClientOptions,
  type EscalationsFilter,
  type FetchLike,
  type LeadsFilter,
  type OperatorQueryResult,
  type RequestCallOptions,
  type TurnSubmitResult,
} from "./apiClient.js";

export {
  LEAD_PRIORITY_META,
  ROUTING_ACTION_META,
  createChatState,
  createIdempotencyKey,
  createSessionId,
  prepareSendAttempt,
  replayLastSuccessfulAttempt,
  retryFailedAttempt,
  sanitizeForDisplay,
  sendChatMessage,
  type ChatTurnEntry,
  type ChatWidgetState,
  type CreateChatStateOptions,
  type SendAttempt,
  type SendMessageOptions,
} from "./chatState.js";

export {
  mountChatWidget,
  renderChatWidgetHtml,
  type MountedChatWidget,
} from "./ChatWidget.js";

export {
  classifyOperatorError,
  createOperatorQueueState,
  loadOperatorQueue,
  updateOperatorEscalation,
  type CreateOperatorStateOptions,
  type OperatorAuthError,
  type OperatorAuthErrorKind,
  type OperatorQueueState,
} from "./operatorState.js";

export {
  mountOperatorQueueView,
  renderOperatorQueueHtml,
  type MountedOperatorQueueView,
} from "./OperatorQueueView.js";
