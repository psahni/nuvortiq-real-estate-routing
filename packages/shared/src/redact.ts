/**
 * Pure, deterministic PII and secret redaction helpers (`NFR-03`, `LLD §5.1`, `§7.2`).
 *
 * Ensures raw emails, phone numbers, bearer tokens, and common API keys never leak
 * into audit logs, handoff briefs, event payloads, or error messages.
 */

const EMAIL_PATTERN =
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/**
 * Matches bearer tokens and common secret key prefixes (e.g., `sk-...`, `pk_live_...`, `ghp_...`).
 */
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi;
const SECRET_KEY_PATTERN =
  /\b(?:sk|pk|rk|whsec|ghp|gho|xoxb|xoxp)[-_][A-Za-z0-9_-]{12,}\b/g;

/**
 * Matches international and domestic phone numbers while avoiding ISO dates (YYYY-MM-DD)
 * and UUID segments. Matches candidates with optional leading `+`, grouping separators,
 * and 10 to 15 total digits.
 */
const PHONE_CANDIDATE_PATTERN =
  /(?<![A-Za-z0-9-])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,5}[\s.-]?)\d{3,5}[\s.-]?\d{3,5}(?![A-Za-z0-9-])/g;

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function countDigits(value: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      count += 1;
    }
  }
  return count;
}

/**
 * Masks emails, phone numbers, bearer tokens, and common API keys in a string.
 */
export function redactPii(input: string): string {
  if (!input) {
    return input;
  }

  let output = input
    .replace(BEARER_TOKEN_PATTERN, "Bearer [REDACTED_SECRET]")
    .replace(SECRET_KEY_PATTERN, "[REDACTED_SECRET]")
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]");

  output = output.replace(PHONE_CANDIDATE_PATTERN, (match) => {
    const trimmed = match.trim();
    if (ISO_DATE_PATTERN.test(trimmed)) {
      return match;
    }
    const digits = countDigits(trimmed);
    if (digits >= 10 && digits <= 15) {
      return "[REDACTED_PHONE]";
    }
    return match;
  });

  return output;
}

/**
 * Recursively applies `redactPii` to all string values inside plain objects and arrays.
 * Returns a new structure without mutating the input.
 */
export function redactPiiDeep<T>(value: T): T {
  if (typeof value === "string") {
    return redactPii(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactPiiDeep(item)) as T;
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      result[key] = redactPiiDeep(val);
    }
    return result as T;
  }
  return value;
}
