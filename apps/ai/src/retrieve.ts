/**
 * Read-only approved source retrieval (`T-06`, `FR-02`, `EC-01`, `LLD §5.2`, `§6`).
 *
 * Strictly enforces:
 * - `approved === true` AND `new Date(expiresAt) > new Date(nowIso)`
 * - `500ms` hard timeout cap with 0 retries
 * - Read-only access (never mutates `approved_documents` or any backend table)
 * - Returns `NO_APPROVED_EVIDENCE` when zero approved, non-expired records match
 */

import {
  ApprovedSourceDocSchema,
  redactPii,
  type ApprovedSourceDoc,
} from "@nuvortiq/shared";
import {
  RETRIEVAL_TIMEOUT_MS,
  type AiLogSink,
  type DocumentSearchReader,
  type RetrieveApprovedSourcesInput,
  type RetrieveApprovedSourcesResponse,
  type RetrievedCitation,
} from "./contracts.js";
import { executeBoundedStep } from "./timeout.js";

const DEFAULT_RETRIEVAL_LIMIT = 3;
const MAX_EXCERPT_LENGTH = 280;

const STOP_WORDS = new Set([
  "a",
  "about",
  "am",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "did",
  "do",
  "does",
  "for",
  "from",
  "has",
  "have",
  "how",
  "i",
  "in",
  "is",
  "it",
  "looking",
  "me",
  "my",
  "of",
  "on",
  "or",
  "please",
  "pm",
  "tell",
  "that",
  "the",
  "their",
  "there",
  "this",
  "to",
  "want",
  "was",
  "we",
  "what",
  "when",
  "where",
  "which",
  "who",
  "will",
  "with",
  "you",
  "your",
]);

export interface RetrieveSourcesConfig {
  documentReader: DocumentSearchReader;
  retrievalTimeoutMs?: number;
  onLog?: AiLogSink;
  nowMs?: () => number;
}

/**
 * Pure freshness and approval invariant (`FR-02`, `EC-01`, `LLD §5.2`).
 * Returns `true` ONLY if the document matches `ApprovedSourceDocSchema`,
 * has `approved === true`, and `Date.parse(doc.expiresAt) > Date.parse(nowIso)`.
 */
export function isApprovedAndFresh(
  doc: ApprovedSourceDoc,
  nowIso: string,
): boolean {
  const parsed = ApprovedSourceDocSchema.safeParse(doc);
  if (!parsed.success) {
    return false;
  }
  if (!parsed.data.approved) {
    return false;
  }

  const expiresMs = Date.parse(parsed.data.expiresAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) {
    return false;
  }

  return expiresMs > nowMs;
}

/**
 * Tokenizes a query or document field into lowercase searchable terms.
 */
export function tokenizeSearchText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

function scoreDocumentMatch(
  doc: ApprovedSourceDoc,
  queryTerms: string[],
  filterTags?: string[],
): number {
  const normalizedDocTags = new Set(doc.tags.map((tag) => tag.toLowerCase()));

  if (filterTags && filterTags.length > 0) {
    const hasRequestedTag = filterTags.some((tag) =>
      normalizedDocTags.has(tag.toLowerCase()),
    );
    if (!hasRequestedTag) {
      return 0;
    }
  }

  if (queryTerms.length === 0) {
    return 0;
  }

  const titleLower = doc.title.toLowerCase();
  const contentLower = doc.content.toLowerCase();

  let score = 0;
  for (const term of queryTerms) {
    if (normalizedDocTags.has(term)) {
      score += 4;
    }
    if (titleLower.includes(term)) {
      score += 3;
    }
    if (contentLower.includes(term)) {
      score += 1;
    }
  }

  return score;
}

function buildSafeExcerpt(content: string): string {
  const cleaned = redactPii(content.replace(/\s+/g, " ").trim());
  if (cleaned.length <= MAX_EXCERPT_LENGTH) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_EXCERPT_LENGTH - 3).trimEnd()}...`;
}

/**
 * Read-only in-memory `DocumentSearchReader` for deterministic unit/integration tests
 * and local development. Performs keyword + tag metadata matching and strictly
 * filters to `approved === true && expiresAt > nowIso`.
 */
export class InMemoryDocumentSearchReader implements DocumentSearchReader {
  private readonly documents: readonly ApprovedSourceDoc[];

  constructor(documents: readonly ApprovedSourceDoc[]) {
    this.documents = documents.map((doc) => ({
      ...doc,
      tags: [...doc.tags],
    }));
  }

  async searchApprovedDocuments(input: {
    query: string;
    nowIso: string;
    limit: number;
    tags?: string[];
    signal?: AbortSignal;
  }): Promise<ApprovedSourceDoc[]> {
    if (input.signal?.aborted) {
      throw new Error("Search aborted");
    }

    const queryTerms = tokenizeSearchText(input.query);
    if (queryTerms.length === 0) {
      return [];
    }

    const scored: { doc: ApprovedSourceDoc; score: number }[] = [];
    for (const doc of this.documents) {
      if (!isApprovedAndFresh(doc, input.nowIso)) {
        continue;
      }
      const score = scoreDocumentMatch(doc, queryTerms, input.tags);
      if (score > 0) {
        scored.push({ doc, score });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.doc.sourceId.localeCompare(b.doc.sourceId);
    });

    return scored.slice(0, Math.max(1, input.limit)).map((entry) => entry.doc);
  }
}

/** Minimal read-only SQL query executor interface for Postgres full-text search. */
export interface ReadOnlySqlExecutor {
  query<TRow = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[],
  ): Promise<{ rows: TRow[] }>;
}

interface ApprovedDocumentRow {
  source_id: string;
  title: string;
  content: string;
  approved: boolean;
  expires_at: string | Date;
  tags_json: string[] | string;
}

/**
 * Creates a read-only Postgres `DocumentSearchReader` backed by full-text search
 * (`to_tsvector` / `plainto_tsquery`) + `tags_json` metadata matching, strictly
 * filtered to `approved = TRUE AND expires_at > $2` (`T-06`).
 */
export function createPostgresDocumentSearchReader(
  executor: ReadOnlySqlExecutor,
): DocumentSearchReader {
  const SQL = `
    SELECT
      source_id,
      title,
      content,
      approved,
      expires_at,
      tags_json
    FROM approved_documents
    WHERE approved = TRUE
      AND expires_at > $2::timestamptz
      AND (
        to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))
          @@ plainto_tsquery('english', $1)
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(tags_json::jsonb) AS tag
          WHERE lower(tag) = ANY($3::text[])
        )
      )
    ORDER BY
      ts_rank(
        to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, '')),
        plainto_tsquery('english', $1)
      ) DESC,
      source_id ASC
    LIMIT $4
  `;

  return {
    async searchApprovedDocuments(input) {
      const normalizedTags = [
        ...new Set([
          ...tokenizeSearchText(input.query),
          ...(input.tags ?? []).map((t) => t.toLowerCase()),
        ]),
      ];

      const { rows } = await executor.query<ApprovedDocumentRow>(SQL, [
        input.query,
        input.nowIso,
        normalizedTags,
        Math.max(1, input.limit),
      ]);

      return rows.map((row) => ({
        sourceId: row.source_id,
        title: row.title,
        content: row.content,
        approved: Boolean(row.approved),
        expiresAt:
          row.expires_at instanceof Date
            ? row.expires_at.toISOString()
            : String(row.expires_at),
        tags: Array.isArray(row.tags_json)
          ? row.tags_json.map(String)
          : parseTagsJson(row.tags_json),
      }));
    },
  };
}

function parseTagsJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Executes read-only retrieval of approved, non-expired sources bounded by the
 * `500ms` timeout cap with zero retries (`T-06`, `EC-01`).
 */
export async function retrieveApprovedSources(
  input: RetrieveApprovedSourcesInput,
  config: RetrieveSourcesConfig,
): Promise<RetrieveApprovedSourcesResponse> {
  const safeCorrelationId = redactPii(input.correlationId);
  const timeoutMs = config.retrievalTimeoutMs ?? RETRIEVAL_TIMEOUT_MS;
  const limit = Math.max(1, Math.min(input.limit ?? DEFAULT_RETRIEVAL_LIMIT, 10));

  const result = await executeBoundedStep(
    {
      step: "retrieve",
      correlationId: safeCorrelationId,
      timeoutMs,
      maxRetries: 0,
      onLog: config.onLog,
      nowMs: config.nowMs,
    },
    async (signal) => {
      const candidates = await config.documentReader.searchApprovedDocuments({
        query: input.query,
        nowIso: input.nowIso,
        limit,
        tags: input.tags,
        signal,
      });

      // Defense-in-depth: strictly filter out any unapproved or expired record
      // even if a custom DocumentSearchReader returns unfiltered rows.
      const freshApproved = candidates
        .filter((doc) => isApprovedAndFresh(doc, input.nowIso))
        .slice(0, limit);

      const citations: RetrievedCitation[] = freshApproved.map((doc) => ({
        sourceId: doc.sourceId,
        title: redactPii(doc.title),
        excerpt: buildSafeExcerpt(doc.content),
      }));

      if (citations.length === 0) {
        return {
          status: "NO_APPROVED_EVIDENCE" as const,
          citations: [],
        };
      }

      return {
        status: "GROUNDED" as const,
        citations,
      };
    },
  );

  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      retrieveMs: result.durationMs,
      durationMs: result.durationMs,
      attempts: result.attempts,
      correlationId: safeCorrelationId,
    };
  }

  return {
    ok: true,
    data: result.value,
    retrieveMs: result.durationMs,
    durationMs: result.durationMs,
    attempts: result.attempts,
    correlationId: safeCorrelationId,
  };
}
