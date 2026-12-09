# `apps/ai` — AI Layer

Owns retrieval (RAG), classification, grounding checks, prompt templates, agent workflows, structured output parsing, confidence scoring, and AI evaluators.

## Layer Rules
- **Allowed Imports**: `packages/shared`.
- **Forbidden Coupling**: Never directly mutate backend transactional tables or bypass `apps/api` authorization rules.
- **Resilience & Safety**: Every LLM/retrieval call must define explicit timeouts, retry/backoff rules, schema validation on outputs, PII redaction rules, and deterministic fallback/HITL routing on low confidence or errors.
- **Observability**: Instrument every retrieval, prompt execution, and grounding step with `correlationId`, `step`, `durationMs`, `status`, and model metadata.
- **Initialization**: Choose your AI stack (e.g., Python, TypeScript AI SDK, LangGraph, etc.) during Project Stage 3 (HLD) and scaffold code only after Stage 5 approval.
