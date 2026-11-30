# Data Flow Specification — Capturing, De-Identifying & Sharing Usage Logs

This document specifies the dedicated **Usage Logs Data Flow** for **Udyog Saathi** ([https://udyogsaathi.in](https://udyogsaathi.in)), detailing how operational usage metrics are captured in real time, governed by automated retention policies, stripped of Personally Identifiable Information (PII) and business content, and exported as anonymized datasets for program partners (such as **Microsoft Elevate**) and Samhita's **Monitoring, Evaluation & Learning (MEL)** team.

---

## 1. End-to-End Usage Logs Sharing Data Flow Diagram

![Usage Logs Sharing Data Flow Diagram](../diagrams/svg/04-usage-logs-sharing-dfd.svg)

> Full-size & interactive views: [Interactive Zoom / Pan (Mermaid)](../diagrams/src/04-usage-logs-sharing-dfd.mmd) · [PNG (3x High-Res)](../diagrams/png/04-usage-logs-sharing-dfd.png) · [Full-Scale Raw SVG](https://raw.githubusercontent.com/musaddiq-samhita/playbook-msme-ai/main/diagrams/svg/04-usage-logs-sharing-dfd.svg)

```mermaid
flowchart LR
    subgraph Z1["1. Runtime Telemetry Producers (Chatbot Backend)"]
        direction TB
        P1["Signed-In Chat & RAG<br/>(/conversations, /upload, /jobs)"]
        P2["Anonymous Guest Trial<br/>(/guest/session, /heartbeat, /messages, /files)"]
        P3["LLM & HTTP Instrumentation<br/>(LLMService + Request Middleware)"]
    end

    subgraph Z2["2. Operational Stores & Retention (Internal Private Boundary)"]
        direction TB
        subgraph PG["PostgreSQL 16 — Operational Telemetry Tables"]
            TUsage[("token_usage<br/>user_id, conversation_id, model,<br/>prompt/completion/total_tokens, cost, created_at")]
            TConv[("conversations & messages<br/>owner_id, model, token counts,<br/>file_ids, output_file_id, status, created_at")]
            TGuest[("guest_sessions & guest_messages<br/>fingerprint_hash, ip, active_seconds,<br/>message_count, tokens, end_reason, created_at")]
            TAudit[("guest_audit_events<br/>event_type, session_id, ip, fph,<br/>request_id, details, created_at")]
        end

        RedisLive[("Redis 7 Live Counters<br/>token-budget:{user_id}:{date}<br/>guest:tokens:{date} (25-48h TTL)")]
        AppLog[("Rotating App Logs (logs/app.log)<br/>llm_call latency/cost, HTTP status,<br/>request_id (10 MB x 5 files)")]
        BeatPurge["Celery Beat Daily Purge<br/>purge_guest_data (Deletes guest<br/>rows older than 90 days)"]
        AdminAPI["Internal Ops Endpoint<br/>GET /guest/admin/stats<br/>(Protected by secret-key)"]
    end

    subgraph Z3["3. De-Identification & Aggregation Pipeline (Privacy Boundary)"]
        direction TB
        ROExtract["Scheduled Read-Only Extract<br/>(SET default_transaction_read_only = on)"]

        DropPII["PII & Content Redaction Gate<br/>DROPPED: message content, prompts,<br/>filenames, snippets, email, raw IP,<br/>user_agent, fingerprint_hash"]

        Pseudonymize["Pseudonymization & Bucketing<br/>HMAC-SHA256(user_id | session_id, rotating_salt)<br/>UTC Date/Hour Buckets + k-Anonymity Filter"]

        Datasets["Curated Analytics Datasets (CSV / Parquet)<br/>1. daily_usage_summary<br/>2. pseudonymized_session_metrics<br/>3. model_and_token_consumption<br/>4. feature_adoption_stats (RAG / Exports)"]
    end

    subgraph Z4["4. Partner & Program Sharing Zone"]
        direction TB
        ExportStore[("Analytics Object Storage Bucket<br/>usage-exports/dt=YYYY-MM-DD/*.parquet & *.csv<br/>(Scoped IAM / Time-Limited Presigned URLs)")]
        MSElevate["Microsoft Elevate<br/>Program Impact & Adoption Reporting"]
        MEL["Samhita MEL & Product Analytics<br/>Cohort Engagement & Cost Monitoring"]
    end

    P1 -->|Write per turn| TUsage & TConv
    P1 -->|Update daily quota| RedisLive
    P2 -->|Write session & turn stats| TGuest & TAudit
    P2 -->|Update guest counters| RedisLive
    P3 -->|Structured events| AppLog

    BeatPurge -.->|90-day TTL cleanup| TGuest & TAudit
    TGuest & TAudit -->|Live ops check| AdminAPI

    TUsage & TConv & TGuest & TAudit -->|Nightly batch query| ROExtract
    ROExtract --> DropPII
    DropPII --> Pseudonymize
    Pseudonymize --> Datasets
    Datasets -->|Write partitioned files| ExportStore
    ExportStore -->|HTTPS Presigned / Scoped Read| MSElevate
    ExportStore -->|Dashboard & Cohort Analysis| MEL
```

---

## 2. Zone 1 & Zone 2 — Operational Telemetry Sources & Retention

During normal chatbot operation, telemetry is recorded across four internal mechanisms:

### 2.1 PostgreSQL Operational Tables

1. **`token_usage`** (`TokenBudgetService.record_usage()`):
   - Written after every completed signed-in turn (both synchronous and SSE streaming).
   - Columns: `id`, `user_id`, `conversation_id`, `prompt_tokens`, `completion_tokens`, `total_tokens`, `model`, `cost`, `created_at`.
2. **`conversations` & `messages` & `files`**:
   - Tracks conversation lifecycle, turn `status` (`completed` / `failed`), `model`, `prompt_tokens`, `completion_tokens`, attached `file_ids` count, and generated export `output_file_id` (`pdf`, `docx`, `pptx`, `xlsx`).
3. **`guest_sessions` & `guest_messages`** (`GuestService`):
   - Captures anonymous trial engagement: `active_seconds` (true page-visible time credited via 15s heartbeats), `message_count`, `prompt_tokens`, `completion_tokens` (with fallback `chars / 4` estimation on interrupted streams), `model`, `end_reason` (`expired`, `message_cap`, `revoked`), and attachment counts.
4. **`guest_audit_events`** (`GuestAuditService`):
   - Append-only operational and abuse-prevention event stream: `session_created`, `session_resumed`, `history_cleared`, `file_uploaded`, `message_sent`, `message_completed`, `message_failed`, plus denial events (`session_quota_denied`, `turnstile_failed`, `message_rejected`, `session_expired_access`, `token_invalid`, `fingerprint_mismatch`, `origin_rejected`, `blocked_ip`, `global_budget_exhausted`, `file_rejected`).

### 2.2 Redis Ephemeral Quotas & Application Logs

- **Redis Counters**: `token-budget:{user_id}:{YYYY-MM-DD}` (`25h` TTL) and `guest:tokens:{YYYY-MM-DD}` (`48h` TTL) enforce real-time daily token budgets; exposed to signed-in users via `GET /conversations/usage` and to operators via `GET /guest/admin/stats` (`secret-key`).
- **Structured Application Logs (`logs/app.log`)**: Loguru writes request-correlated (`X-Request-ID`) events (`HTTP method/path/status/duration_ms`, `llm_call` latency/tokens/cost, `token_usage`, `guest_audit`) with automatic `10 MB` rotation and `5`-file retention.

### 2.3 Automated Data Minimization & Retention

- **Guest Data Purge (`app.tasks.purge_guest_data`)**: Scheduled every 24 hours via Celery Beat, deleting `guest_messages`, `guest_sessions`, and `guest_audit_events` older than `GUEST_DATA_RETENTION_DAYS` (**90 days** default).
- **Guest File Uploads**: Extracted text lives solely in Redis (`guest:file:{sid}:{fid}`) and expires automatically when the session TTL elapses; raw guest files are deleted immediately after worker-thread parsing.

---

## 3. Zone 3 — Privacy Boundary: PII Redaction & Pseudonymization Rules

All external usage-log exports execute over a **strictly read-only database session** (`SET default_transaction_read_only = on;`) and enforce a deterministic redaction contract before any file leaves the internal database boundary.

| Field Category | Source Columns | Export Action | Rationale |
| --- | --- | --- | --- |
| **Business Prompts & Replies** | `messages.content`, `guest_messages.content`, `jobs.query` | **STRICTLY DROPPED** | Protects confidential MSME business data, pricing, customer details, and financial plans |
| **Document Names & Excerpts** | `files.filename`, `message_citations.snippet`, `guest_messages.attachments[].name` | **STRICTLY DROPPED** | Filenames and snippets frequently contain client names, PAN/GST numbers, or invoice IDs |
| **Direct User Identifiers** | UIM `email`, `full_name`, `phone` | **NEVER STORED IN USAGE TABLES / DROPPED** | Chat DB stores opaque `user_id` (`sub`), never raw email/phone |
| **Network & Device Identifiers** | `guest_sessions.ip`, `user_agent`, `fingerprint_hash`, `guest_audit_events.ip` | **STRICTLY DROPPED** | Prevents network/device re-identification in shared partner logs |
| **Internal Identifiers** | `user_id`, `conversation_id`, `guest_sessions.id` | **PSEUDONYMIZED (`HMAC-SHA256`)** | `HMAC-SHA256(id, PARTNER_EXPORT_SALT)` enables unique active-learner & repeat-session counting without exposing internal IDs |
| **Timestamps** | `created_at`, `ended_at` | **COARSENED TO UTC DATE / HOUR** | Prevents exact timestamp correlation attacks while preserving daily/hourly adoption trends |
| **Small-Group Slices** | Cohort / error breakdown rows with `< 5` distinct users | **SUPPRESSED (`k >= 5`)** | Enforces $k$-anonymity on low-volume slices |

---

## 4. Zone 4 — Exported Dataset Schemas & Partner Delivery

Nightly batch jobs materialize four clean **Apache Parquet / UTF-8 CSV** datasets into a dedicated Object Storage prefix (`usage-exports/dt=YYYY-MM-DD/`), shared with **Microsoft Elevate** and **Samhita MEL** via scoped read-only credentials or time-limited presigned URLs.

### Dataset 1: `daily_usage_summary` (Aggregate Program KPIs)

| Column | Type | Description |
| --- | --- | --- |
| `report_date_utc` | `DATE` | UTC calendar date (`YYYY-MM-DD`) |
| `user_segment` | `STRING` | `'authenticated_learner'` or `'guest_trial'` |
| `distinct_actors` | `INT64` | Count of unique pseudonymized `learner_hash` or `guest_session_hash` active on that date |
| `sessions_or_threads_active` | `INT64` | Active conversations (signed-in) or trial sessions (guest) |
| `user_messages_sent` | `INT64` | Total user prompts submitted |
| `assistant_replies_completed` | `INT64` | Completed assistant responses |
| `assistant_replies_failed` | `INT64` | Failed provider turns |
| `total_active_seconds` | `INT64` | Sum of page-visible `active_seconds` (for `guest_trial`) |
| `prompt_tokens` | `INT64` | Total input tokens consumed |
| `completion_tokens` | `INT64` | Total output tokens generated |
| `total_tokens` | `INT64` | Sum of prompt + completion tokens |

### Dataset 2: `pseudonymized_session_metrics` (Session-Level Engagement, Zero Content)

| Column | Type | Description |
| --- | --- | --- |
| `report_date_utc` | `DATE` | Session activity date (`YYYY-MM-DD`) |
| `session_type` | `STRING` | `'conversation'` or `'guest_session'` |
| `actor_hash` | `STRING` | `HMAC-SHA256(user_id, salt)` (or `NULL` for guest sessions) |
| `session_hash` | `STRING` | `HMAC-SHA256(conversation_id or guest_session_id, salt)` |
| `started_hour_utc` | `TIMESTAMP` | Truncated to hour (`YYYY-MM-DDTHH:00:00Z`) |
| `message_turns` | `INT64` | Number of user turns in the session on `report_date_utc` |
| `active_duration_seconds` | `INT64` | Verified active page-open time (`guest_sessions.active_seconds`) |
| `files_attached_count` | `INT64` | Count of files attached (no filenames) |
| `exports_generated_count` | `INT64` | Count of downloadable `PDF`/`DOCX`/`PPTX`/`XLSX` outputs generated |
| `primary_model` | `STRING` | Model identifier used (e.g., `anthropic/claude-sonnet-4-6`) |
| `total_tokens` | `INT64` | Total tokens consumed in the session |
| `end_reason` | `STRING` | `'active'`, `'expired'`, `'message_cap'`, or `'revoked'` (guests) |

### Dataset 3: `model_and_token_consumption`

| Column | Type | Description |
| --- | --- | --- |
| `report_date_utc` | `DATE` | UTC date |
| `user_segment` | `STRING` | `'authenticated_learner'` or `'guest_trial'` |
| `model` | `STRING` | Provider/model slug |
| `turn_count` | `INT64` | Number of turns served by this model |
| `prompt_tokens` | `INT64` | Input tokens |
| `completion_tokens` | `INT64` | Output tokens |
| `estimated_cost_usd` | `FLOAT64` | Aggregated LiteLLM `completion_cost` (signed-in `token_usage.cost`) |

### Dataset 4: `feature_adoption_stats`

| Column | Type | Description |
| --- | --- | --- |
| `report_date_utc` | `DATE` | UTC date |
| `documents_indexed_count` | `INT64` | Count of `files` with `processing_status = 'indexed'` |
| `rag_cited_turns_count` | `INT64` | Assistant turns backed by `message_citations` |
| `exports_pdf_count` | `INT64` | Generated `.pdf` files |
| `exports_docx_count` | `INT64` | Generated `.docx` files |
| `exports_pptx_count` | `INT64` | Generated `.pptx` presentations |
| `exports_xlsx_count` | `INT64` | Generated `.xlsx` spreadsheets |
| `guest_file_uploads_count` | `INT64` | Guest ephemeral document attachments (`event_type = 'file_uploaded'`) |

> **Related — program reporting model**: For how learner progress and chatbot usage indicators sit alongside participant and project data in the Samhita data warehouse, see [`program-data-model.md`](program-data-model.md).

---

## 5. Reference Read-Only Extraction SQL

Below is the reference read-only SQL query (matching `app/models/db.py`) used by the nightly export job to produce `daily_usage_summary` without reading any message text or PII columns:

```sql
BEGIN TRANSACTION READ ONLY;

-- Authenticated learner daily aggregate
SELECT
    DATE_TRUNC('day', m.created_at AT TIME ZONE 'UTC')::date AS report_date_utc,
    'authenticated_learner' AS user_segment,
    COUNT(DISTINCT c.owner_id) AS distinct_actors,
    COUNT(DISTINCT m.conversation_id) AS sessions_or_threads_active,
    COUNT(*) FILTER (WHERE m.role = 'user') AS user_messages_sent,
    COUNT(*) FILTER (WHERE m.role = 'assistant' AND m.status = 'completed') AS assistant_replies_completed,
    COUNT(*) FILTER (WHERE m.role = 'assistant' AND m.status = 'failed') AS assistant_replies_failed,
    NULL::bigint AS total_active_seconds,
    COALESCE(SUM(m.prompt_tokens), 0) AS prompt_tokens,
    COALESCE(SUM(m.completion_tokens), 0) AS completion_tokens,
    COALESCE(SUM(COALESCE(m.prompt_tokens, 0) + COALESCE(m.completion_tokens, 0)), 0) AS total_tokens
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
WHERE m.created_at >= :window_start_utc
  AND m.created_at <  :window_end_utc
GROUP BY 1

UNION ALL

-- Anonymous guest trial daily aggregate
SELECT
    DATE_TRUNC('day', gs.created_at AT TIME ZONE 'UTC')::date AS report_date_utc,
    'guest_trial' AS user_segment,
    COUNT(DISTINCT gs.id) AS distinct_actors,
    COUNT(DISTINCT gs.id) AS sessions_or_threads_active,
    COALESCE(SUM(gs.message_count), 0) AS user_messages_sent,
    (
        SELECT COUNT(*)
        FROM guest_messages gm
        WHERE gm.session_id = ANY(ARRAY_AGG(gs.id))
          AND gm.role = 'assistant'
          AND gm.status = 'completed'
    ) AS assistant_replies_completed,
    (
        SELECT COUNT(*)
        FROM guest_messages gm
        WHERE gm.session_id = ANY(ARRAY_AGG(gs.id))
          AND gm.role = 'assistant'
          AND gm.status = 'failed'
    ) AS assistant_replies_failed,
    COALESCE(SUM(gs.active_seconds), 0) AS total_active_seconds,
    COALESCE(SUM(gs.prompt_tokens), 0) AS prompt_tokens,
    COALESCE(SUM(gs.completion_tokens), 0) AS completion_tokens,
    COALESCE(SUM(gs.prompt_tokens + gs.completion_tokens), 0) AS total_tokens
FROM guest_sessions gs
WHERE gs.created_at >= :window_start_utc
  AND gs.created_at <  :window_end_utc
GROUP BY 1;

COMMIT;
```
