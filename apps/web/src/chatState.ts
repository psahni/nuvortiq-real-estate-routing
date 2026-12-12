/**
 * Pure state and idempotency controller for `ChatWidget` (`LLD §5.4`, `EC-06`).
 *
 * Guarantees:
 * - Generates a stable `idempotencyKey` per user send attempt alongside `sessionId` and `channel`.
 * - Reuses the exact same `idempotencyKey` when retrying a failed attempt (or replaying a turn).
 * - Never exposes raw contact PII (emails / phone numbers) in qualification indicators or UI summaries.
 */

import {
  redactPii,
  type Citation,
  type HandoffBrief,
  type LeadPriority,
  type QualificationSignals,
  type RoutingAction,
  type StepTimingsMs,
  type TurnChannel,
  type TurnRequest,
  type TurnResponse,
} from "@nuvortiq/shared";
import {
  ApiClientError,
  generateClientUuid,
  type ApiClient,
} from "./apiClient.js";

export interface SendAttempt {
  sessionId: string;
  idempotencyKey: string;
  channel: TurnChannel;
  message: string;
}

export interface ChatTurnEntry {
  id: string;
  sender: "VISITOR" | "ASSISTANT";
  /** PII-safe display text for assistant replies or visitor messages. */
  text: string;
  idempotencyKey: string;
  correlationId?: string;
  action?: RoutingAction;
  priority?: LeadPriority;
  citations?: Citation[];
  handoffRequired?: boolean;
  handoffBrief?: HandoffBrief;
  timingsMs?: StepTimingsMs;
  idempotentReplay?: boolean;
  createdAt: string;
}

export interface ChatWidgetState {
  sessionId: string;
  channel: TurnChannel;
  messages: ChatTurnEntry[];
  latestPriority: LeadPriority | null;
  latestAction: RoutingAction | null;
  latestSignals: QualificationSignals | null;
  handoffRequired: boolean;
  isSending: boolean;
  failedAttempt: SendAttempt | null;
  lastSuccessfulAttempt: SendAttempt | null;
  errorMessage: string | null;
  lastCorrelationId: string | null;
  diagnosticsOpen: boolean;
  draftMessage: string;
}

export interface CreateChatStateOptions {
  sessionId?: string;
  channel?: TurnChannel;
  createId?: () => string;
  diagnosticsOpen?: boolean;
}

export interface SendMessageOptions {
  createId?: () => string;
  nowIso?: () => string;
}

export const ROUTING_ACTION_META: Record<
  RoutingAction,
  { label: string; tone: "grounded" | "qualify" | "escalate" | "deflect"; description: string }
> = {
  ANSWER_GROUNDED: {
    label: "Verified Answer",
    tone: "grounded",
    description: "Answered from approved, non-expired knowledge sources",
  },
  QUALIFY_AND_CAPTURE: {
    label: "Lead Qualification",
    tone: "qualify",
    description: "Gathering preferences to qualify and capture enquiry",
  },
  ESCALATE_TO_HUMAN: {
    label: "Specialist Handoff",
    tone: "escalate",
    description: "Escalated to a licensed specialist with structured handoff brief",
  },
  SAFE_DEFLECTION: {
    label: "Guidance Notice",
    tone: "deflect",
    description: "Safely deflected outside verified knowledge boundaries",
  },
};

export const LEAD_PRIORITY_META: Record<
  LeadPriority,
  { label: string; tone: "hot" | "warm" | "nurture" }
> = {
  HOT: { label: "High Priority", tone: "hot" },
  WARM: { label: "Warm Lead", tone: "warm" },
  NURTURE: { label: "Standard", tone: "nurture" },
};

export function createSessionId(createId: () => string = generateClientUuid): string {
  return `sess-${createId().slice(0, 12)}`;
}

export function createIdempotencyKey(
  createId: () => string = generateClientUuid,
): string {
  return `idem-${createId()}`;
}

export function createChatState(
  options: CreateChatStateOptions = {},
): ChatWidgetState {
  const createId = options.createId ?? generateClientUuid;
  return {
    sessionId: options.sessionId ?? createSessionId(createId),
    channel: options.channel ?? "WEB_CHAT",
    messages: [],
    latestPriority: null,
    latestAction: null,
    latestSignals: null,
    handoffRequired: false,
    isSending: false,
    failedAttempt: null,
    lastSuccessfulAttempt: null,
    errorMessage: null,
    lastCorrelationId: null,
    diagnosticsOpen: options.diagnosticsOpen ?? false,
    draftMessage: "",
  };
}

/**
 * Redacts raw emails/phone numbers from visitor text displayed in the chat history
 * so rendered UI indicators and message bubbles never expose raw contact PII (`NFR-03`).
 */
export function sanitizeForDisplay(rawText: string): string {
  return redactPii(rawText);
}

/**
 * Prepares a new send attempt with a fresh, stable `idempotencyKey`.
 */
export function prepareSendAttempt(
  state: ChatWidgetState,
  rawMessage: string,
  createId: () => string = generateClientUuid,
): SendAttempt {
  return {
    sessionId: state.sessionId,
    idempotencyKey: createIdempotencyKey(createId),
    channel: state.channel,
    message: rawMessage.trim(),
  };
}

function buildTurnRequest(attempt: SendAttempt): TurnRequest {
  return {
    sessionId: attempt.sessionId,
    idempotencyKey: attempt.idempotencyKey,
    channel: attempt.channel,
    message: attempt.message,
  };
}

function applyTurnSuccess(
  state: ChatWidgetState,
  attempt: SendAttempt,
  response: TurnResponse,
  correlationId: string,
  idempotentReplay: boolean,
  nowIso: string,
  appendVisitorBubble: boolean,
): ChatWidgetState {
  const nextMessages = [...state.messages];
  if (appendVisitorBubble) {
    nextMessages.push({
      id: `visitor-${attempt.idempotencyKey}`,
      sender: "VISITOR",
      text: sanitizeForDisplay(attempt.message),
      idempotencyKey: attempt.idempotencyKey,
      createdAt: nowIso,
    });
  }

  nextMessages.push({
    id: `assistant-${attempt.idempotencyKey}-${nextMessages.length}`,
    sender: "ASSISTANT",
    text: sanitizeForDisplay(response.replyText),
    idempotencyKey: attempt.idempotencyKey,
    correlationId,
    action: response.action,
    priority: response.priority,
    citations: response.citations,
    handoffRequired: response.handoffRequired,
    handoffBrief: response.handoffBrief,
    timingsMs: response.timingsMs,
    idempotentReplay,
    createdAt: nowIso,
  });

  return {
    ...state,
    messages: nextMessages,
    latestPriority: response.priority,
    latestAction: response.action,
    latestSignals:
      response.handoffBrief?.capturedSignals ?? state.latestSignals,
    handoffRequired: state.handoffRequired || response.handoffRequired,
    isSending: false,
    failedAttempt: null,
    lastSuccessfulAttempt: attempt,
    errorMessage: null,
    lastCorrelationId: correlationId,
    draftMessage: "",
  };
}

function formatChatError(error: unknown): {
  message: string;
  correlationId: string | null;
} {
  if (error instanceof ApiClientError) {
    return {
      message: `${error.message} (${error.code})`,
      correlationId: error.correlationId,
    };
  }
  return {
    message: "Unable to send your message right now. Please retry.",
    correlationId: null,
  };
}

/**
 * Executes a new visitor turn with a freshly generated `idempotencyKey`.
 * On failure, preserves `failedAttempt` so `retryFailedAttempt` reuses the exact same `idempotencyKey`.
 */
export async function sendChatMessage(
  state: ChatWidgetState,
  client: ApiClient,
  rawMessage: string,
  options: SendMessageOptions = {},
): Promise<ChatWidgetState> {
  const trimmed = rawMessage.trim();
  if (!trimmed) {
    return {
      ...state,
      errorMessage: "Please enter a message before sending.",
    };
  }

  const attempt = prepareSendAttempt(state, trimmed, options.createId);
  const nowIso = (options.nowIso ?? (() => new Date().toISOString()))();

  try {
    const result = await client.submitTurn(buildTurnRequest(attempt));
    return applyTurnSuccess(
      state,
      attempt,
      result.data,
      result.correlationId,
      result.idempotentReplay,
      nowIso,
      true,
    );
  } catch (error) {
    const formatted = formatChatError(error);
    return {
      ...state,
      isSending: false,
      failedAttempt: attempt,
      errorMessage: formatted.message,
      lastCorrelationId: formatted.correlationId ?? state.lastCorrelationId,
    };
  }
}

/**
 * Retries `state.failedAttempt` reusing the EXACT same `idempotencyKey`, `sessionId`, and `channel` (`EC-06`).
 */
export async function retryFailedAttempt(
  state: ChatWidgetState,
  client: ApiClient,
  options: SendMessageOptions = {},
): Promise<ChatWidgetState> {
  if (!state.failedAttempt) {
    return state;
  }

  const attempt = state.failedAttempt;
  const nowIso = (options.nowIso ?? (() => new Date().toISOString()))();

  try {
    const result = await client.submitTurn(buildTurnRequest(attempt));
    return applyTurnSuccess(
      state,
      attempt,
      result.data,
      result.correlationId,
      result.idempotentReplay,
      nowIso,
      true,
    );
  } catch (error) {
    const formatted = formatChatError(error);
    return {
      ...state,
      isSending: false,
      failedAttempt: attempt,
      errorMessage: formatted.message,
      lastCorrelationId: formatted.correlationId ?? state.lastCorrelationId,
    };
  }
}

/**
 * Replays the last successful attempt with its exact `idempotencyKey` to demonstrate/verify `EC-06`.
 */
export async function replayLastSuccessfulAttempt(
  state: ChatWidgetState,
  client: ApiClient,
  options: SendMessageOptions = {},
): Promise<ChatWidgetState> {
  if (!state.lastSuccessfulAttempt) {
    return state;
  }

  const attempt = state.lastSuccessfulAttempt;
  const nowIso = (options.nowIso ?? (() => new Date().toISOString()))();

  try {
    const result = await client.submitTurn(buildTurnRequest(attempt));
    return applyTurnSuccess(
      state,
      attempt,
      result.data,
      result.correlationId,
      result.idempotentReplay,
      nowIso,
      false,
    );
  } catch (error) {
    const formatted = formatChatError(error);
    return {
      ...state,
      isSending: false,
      errorMessage: formatted.message,
      lastCorrelationId: formatted.correlationId ?? state.lastCorrelationId,
    };
  }
}
