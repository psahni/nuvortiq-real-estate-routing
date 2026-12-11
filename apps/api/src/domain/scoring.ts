/**
 * Non-destructive qualification signal merging, PII contact isolation, and
 * deterministic lead priority scoring (`apps/api`, `T-08`, `FR-03`, `NFR-03`, `LLD §5.3`).
 *
 * Pure domain module: performs ZERO database mutations and imports `@nuvortiq/ai`
 * types strictly via its public entrypoint.
 */

import type { ExtractedQualificationSignals, TurnIntent } from "@nuvortiq/ai";
import type {
  LeadPriority,
  PersonaRole,
  QualificationIntent,
  QualificationSignals,
} from "@nuvortiq/shared";

/** Buyer/investor fields tracked during incremental conversational qualification. */
export const BUYER_QUALIFICATION_FIELDS = [
  "budgetRange",
  "areaOrType",
  "timeline",
  "contact",
] as const;

export type QualificationFieldName = (typeof BUYER_QUALIFICATION_FIELDS)[number];

/**
 * Result of merging prior and incoming qualification signals while isolating
 * any `rawContact` PII away from the public `QualificationSignals` object.
 */
export interface MergeQualificationSignalsResult {
  /** Strictly PII-safe qualification signals (never contains `rawContact`). */
  signals: QualificationSignals;
  /**
   * Raw contact value isolated exclusively for `leads.contact_value` persistence
   * in Task 5. Never log or attach to `HandoffBrief`, `audit_logs`, or domain events.
   */
  isolatedRawContact?: string;
}

/** Input for deterministic `scoreLeadPriority` (`LLD §5.3`). */
export interface ScoreLeadPriorityInput {
  role: PersonaRole;
  signals: QualificationSignals;
  intent?: TurnIntent;
  isViewingRequest?: boolean;
}

/** Deterministic scoring output with explicit reason attribution for auditability. */
export interface ScoreLeadPriorityResult {
  priority: LeadPriority;
  reason:
    | "SPECIALIST_ROLE_BYPASS"
    | "VIEWING_WITH_CONTACT"
    | "NEAR_TERM_QUALIFIED_WITH_CONTACT"
    | "PARTIAL_BUYER_SIGNALS"
    | "GENERAL_FAQ_DEFAULT"
    | "INSUFFICIENT_SIGNALS";
  consumerScoringSkipped: boolean;
  matchedSignals: QualificationFieldName[];
  missingFields: QualificationFieldName[];
}

const VALID_QUALIFICATION_INTENTS = new Set<QualificationIntent>([
  "BUY",
  "INVEST",
  "SELL_PROBATE",
  "RENT",
  "PARTNER",
]);

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeQualificationIntent(
  value: unknown,
): QualificationIntent | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toUpperCase() as QualificationIntent;
  return VALID_QUALIFICATION_INTENTS.has(normalized) ? normalized : undefined;
}

/**
 * Strips `rawContact` (and any unknown properties) from extracted signals,
 * returning a strictly PII-safe `QualificationSignals` snapshot plus the
 * isolated raw contact value (if present).
 */
export function isolateRawContact(
  incoming?: ExtractedQualificationSignals | null,
): MergeQualificationSignalsResult {
  if (!incoming) {
    return { signals: {} };
  }

  const isolatedRawContact = normalizeOptionalString(incoming.rawContact);
  const intent = normalizeQualificationIntent(incoming.intent);
  const budgetRange = normalizeOptionalString(incoming.budgetRange);
  const areaOrType = normalizeOptionalString(incoming.areaOrType);
  const timeline = normalizeOptionalString(incoming.timeline);
  const contactProvided =
    incoming.contactProvided === true || Boolean(isolatedRawContact);

  const signals: QualificationSignals = {};
  if (intent !== undefined) signals.intent = intent;
  if (budgetRange !== undefined) signals.budgetRange = budgetRange;
  if (areaOrType !== undefined) signals.areaOrType = areaOrType;
  if (timeline !== undefined) signals.timeline = timeline;
  if (contactProvided) signals.contactProvided = true;

  return isolatedRawContact !== undefined
    ? { signals, isolatedRawContact }
    : { signals };
}

/**
 * Non-destructively merges existing session/lead `QualificationSignals` with
 * newly extracted turn signals (`FR-03`, `LLD §5.3`).
 *
 * - Non-empty incoming fields update existing values; empty/undefined incoming
 *   fields never erase previously captured signals.
 * - `rawContact` is stripped from `signals` and returned separately in
 *   `isolatedRawContact` for isolated persistence in `leads.contact_value`.
 */
export function mergeQualificationSignals(
  existing?: QualificationSignals | null,
  incoming?: ExtractedQualificationSignals | null,
): MergeQualificationSignalsResult {
  const safeExisting = isolateRawContact(existing).signals;
  const { signals: safeIncoming, isolatedRawContact } =
    isolateRawContact(incoming);

  const merged: QualificationSignals = {};

  const intent = safeIncoming.intent ?? safeExisting.intent;
  const budgetRange = safeIncoming.budgetRange ?? safeExisting.budgetRange;
  const areaOrType = safeIncoming.areaOrType ?? safeExisting.areaOrType;
  const timeline = safeIncoming.timeline ?? safeExisting.timeline;
  const contactProvided =
    Boolean(safeExisting.contactProvided) ||
    Boolean(safeIncoming.contactProvided) ||
    Boolean(isolatedRawContact);

  if (intent !== undefined) merged.intent = intent;
  if (budgetRange !== undefined) merged.budgetRange = budgetRange;
  if (areaOrType !== undefined) merged.areaOrType = areaOrType;
  if (timeline !== undefined) merged.timeline = timeline;
  if (contactProvided) merged.contactProvided = true;

  return isolatedRawContact !== undefined
    ? { signals: merged, isolatedRawContact }
    : { signals: merged };
}

/**
 * Deterministically checks whether a captured timeline string indicates a
 * near-term horizon (`<= 3 months`) for `HOT` lead scoring (`LLD §5.3`).
 */
export function isNearTermTimeline(timeline?: string): boolean {
  const normalized = normalizeOptionalString(timeline)?.toLowerCase();
  if (!normalized) {
    return false;
  }

  // Explicit longer-horizon phrases are never near-term.
  if (
    /\b(?:6\+|6\s*to\s*12|6-12|next\s+year|1\s+year|one\s+year|2\s+years|later|browsing|undecided|flexible)\b/.test(
      normalized,
    )
  ) {
    return false;
  }

  // Immediate / urgent keywords.
  if (
    /\b(?:immediate|immediately|asap|urgent|urgently|right\s+now|this\s+week|next\s+week|this\s+month|next\s+month|ready\s+to\s+move)\b/.test(
      normalized,
    )
  ) {
    return true;
  }

  // Range in months (e.g., "1-3 months", "2 to 3 months") -> check upper bound <= 3.
  const monthRangeMatch = normalized.match(
    /\b(\d+)\s*(?:-|to)\s*(\d+)\s*months?\b/,
  );
  if (monthRangeMatch) {
    const upper = Number(monthRangeMatch[2]);
    return Number.isFinite(upper) && upper > 0 && upper <= 3;
  }

  // Single month count (e.g., "within 3 months", "in 2 months", "<= 3 months", "3 months").
  const singleMonthMatch = normalized.match(/\b(\d+)\s*months?\b/);
  if (singleMonthMatch) {
    const months = Number(singleMonthMatch[1]);
    return Number.isFinite(months) && months > 0 && months <= 3;
  }

  // Days (<= 90 days) or weeks (<= 12 weeks).
  const dayMatch = normalized.match(/\b(\d+)\s*days?\b/);
  if (dayMatch) {
    const days = Number(dayMatch[1]);
    return Number.isFinite(days) && days > 0 && days <= 90;
  }

  const weekMatch = normalized.match(/\b(\d+)\s*weeks?\b/);
  if (weekMatch) {
    const weeks = Number(weekMatch[1]);
    return Number.isFinite(weeks) && weeks > 0 && weeks <= 12;
  }

  return false;
}

/**
 * Returns the consumer buyer/investor qualification fields still missing.
 * Always returns `[]` for specialist roles (`SELLER_PROBATE`, `PARTNER_BROKER`)
 * and `GENERAL_FAQ` so they are never forced through a buyer form (`FR-03`, `EC-03`).
 */
export function getMissingQualificationFields(
  role: PersonaRole,
  signals: QualificationSignals,
): QualificationFieldName[] {
  if (role !== "BUYER" && role !== "INVESTOR") {
    return [];
  }

  const missing: QualificationFieldName[] = [];
  if (!normalizeOptionalString(signals.budgetRange)) {
    missing.push("budgetRange");
  }
  if (!normalizeOptionalString(signals.areaOrType)) {
    missing.push("areaOrType");
  }
  if (!normalizeOptionalString(signals.timeline)) {
    missing.push("timeline");
  }
  if (signals.contactProvided !== true) {
    missing.push("contact");
  }
  return missing;
}

function getPresentBuyerSignals(
  signals: QualificationSignals,
): QualificationFieldName[] {
  const present: QualificationFieldName[] = [];
  if (normalizeOptionalString(signals.budgetRange)) {
    present.push("budgetRange");
  }
  if (normalizeOptionalString(signals.areaOrType)) {
    present.push("areaOrType");
  }
  if (normalizeOptionalString(signals.timeline)) {
    present.push("timeline");
  }
  if (signals.contactProvided === true) {
    present.push("contact");
  }
  return present;
}

/**
 * Deterministically computes `LeadPriority` (`HOT` / `WARM` / `NURTURE`) from
 * merged `QualificationSignals` and persona/intent context (`T-08`, `LLD §5.3`).
 *
 * Rules:
 * - `SELLER_PROBATE` and `PARTNER_BROKER` skip consumer buyer scoring (`WARM`
 *   specialist triage priority, `consumerScoringSkipped: true`).
 * - `HOT`:
 *   - Explicit viewing request (`intent === "VIEWING"` or `isViewingRequest`)
 *     with `contactProvided === true`, OR
 *   - Buyer/Investor context with near-term timeline (`<= 3 months`) AND
 *     (`budgetRange` OR `areaOrType`) AND `contactProvided === true`.
 * - `WARM`:
 *   - Buyer/Investor context with at least 2 of (`budgetRange`, `areaOrType`,
 *     `timeline`, `contactProvided`).
 * - `NURTURE`:
 *   - Default for early browsing, `GENERAL_FAQ`, or insufficient signals.
 */
export function scoreLeadPriority(
  input: ScoreLeadPriorityInput,
): ScoreLeadPriorityResult {
  const { role, signals, intent, isViewingRequest } = input;
  const matchedSignals = getPresentBuyerSignals(signals);
  const missingFields = getMissingQualificationFields(role, signals);

  // Specialist roles bypass consumer buyer scoring (`FR-03`, `T-08`).
  if (role === "SELLER_PROBATE" || role === "PARTNER_BROKER") {
    return {
      priority: "WARM",
      reason: "SPECIALIST_ROLE_BYPASS",
      consumerScoringSkipped: true,
      matchedSignals: [],
      missingFields: [],
    };
  }

  const viewingTriggered = isViewingRequest === true || intent === "VIEWING";
  if (viewingTriggered && signals.contactProvided === true) {
    return {
      priority: "HOT",
      reason: "VIEWING_WITH_CONTACT",
      consumerScoringSkipped: false,
      matchedSignals,
      missingFields,
    };
  }

  const isBuyerOrInvestorContext =
    role === "BUYER" ||
    role === "INVESTOR" ||
    intent === "BUY" ||
    intent === "INVEST" ||
    signals.intent === "BUY" ||
    signals.intent === "INVEST";

  if (!isBuyerOrInvestorContext) {
    return {
      priority: "NURTURE",
      reason: "GENERAL_FAQ_DEFAULT",
      consumerScoringSkipped: false,
      matchedSignals,
      missingFields,
    };
  }

  const hasBudgetOrArea =
    Boolean(normalizeOptionalString(signals.budgetRange)) ||
    Boolean(normalizeOptionalString(signals.areaOrType));

  if (
    isNearTermTimeline(signals.timeline) &&
    hasBudgetOrArea &&
    signals.contactProvided === true
  ) {
    return {
      priority: "HOT",
      reason: "NEAR_TERM_QUALIFIED_WITH_CONTACT",
      consumerScoringSkipped: false,
      matchedSignals,
      missingFields,
    };
  }

  if (matchedSignals.length >= 2) {
    return {
      priority: "WARM",
      reason: "PARTIAL_BUYER_SIGNALS",
      consumerScoringSkipped: false,
      matchedSignals,
      missingFields,
    };
  }

  return {
    priority: "NURTURE",
    reason: "INSUFFICIENT_SIGNALS",
    consumerScoringSkipped: false,
    matchedSignals,
    missingFields,
  };
}
