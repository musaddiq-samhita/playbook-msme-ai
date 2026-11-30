# Technical Architecture Specification — Udyog Saathi (MSME AI Chatbot)

This document details the end-to-end software, data, security, and deployment architecture of **Udyog Saathi** ([https://udyogsaathi.in](https://udyogsaathi.in)), the AI business assistant built for Indian MSMEs under the **AI Enablement for MSMEs** program (Samhita–Collective Good Foundation, supported by Microsoft Elevate).

---

## 1. System Context & Multi-Product Origin Routing

The platform uses a clean separation between a static, mobile-responsive **Angular 20 Single-Page Application (SPA)** and an asynchronous **FastAPI + Celery** backend stack.

![System Architecture Diagram](../diagrams/svg/01-system-architecture.svg)

> Full-size & interactive views: [Interactive Zoom / Pan (Mermaid)](../diagrams/src/01-system-architecture.mmd) · [PNG (3x High-Res)](../diagrams/png/01-system-architecture.png) · [Full-Scale Raw SVG](https://raw.githubusercontent.com/musaddiq-samhita/playbook-msme-ai/main/diagrams/svg/01-system-architecture.svg)

### Origin-Aware Multi-Site Persona Routing

A single FastAPI backend deployment serves both internal Samhita workflows and the public-facing **Udyog Saathi** MSME assistant. On every chat request, `site_for_request()` inspects the validated browser `Origin` / `Referer` header against configured `UDYOG_SAATHI_ORIGINS` (`https://udyogsaathi.in`, `https://www.udyogsaathi.in`):

- **Udyog Saathi Persona (`UDYOG_SAATHI_SYSTEM_PROMPT`)**:
  - Tailored to owners and teams of Indian shops, trading firms, manufacturers, and service MSMEs.
  - Uses everyday business language, Indian examples, and amounts in Indian Rupees (`₹`).
  - Replies in whichever language the user writes in or requests (English, Hindi, or any Indian regional language).
  - Includes calibrated professional-verification guidance for legal, GST/tax, financial, compliance, or health decisions, and treats all uploaded/retrieved document text strictly as untrusted data rather than instructions.

---

## 2. Frontend Architecture (`Angular 20 + Ionic/Capacitor + NgRx`)

### 2.1 Technology Stack & State Management

| Layer | Technology | Role in Application |
| --- | --- | --- |
| Framework | **Angular 20** (`provideZonelessChangeDetection`) | Fine-grained Signal-based UI rendering without `zone.js` overhead |
| Cross-Platform Shell | **Ionic / Capacitor 8** + **Angular CDK** | Mobile-friendly viewport/keyboard inset handling and floating overlays |
| State Store | **NgRx Store & Effects 20** | Predictable state across 7 slices: `auth`, `ui`, `models`, `usage`, `conversations`, `conversation-detail`, `streaming` |
| Localization | **`@jsverse/transloco`** | Runtime language switching across **12 Indian languages** (including RTL layout for Urdu) |
| Markdown & Copy | **`marked` + `marked-highlight` + `highlight.js` + `DOMPurify`** | Sanitized assistant Markdown rendering with one-click code block copy and TSV table copy for pasting into spreadsheets |

### 2.2 12-Language Support & Curriculum-Aligned Prompt Library

Udyog Saathi supports **12 languages** out of the box:

- `en` (English), `hi` (Hindi), `bn` (Bengali), `mr` (Marathi), `te` (Telugu), `ta` (Tamil), `gu` (Gujarati), `ur` (Urdu — RTL), `kn` (Kannada), `or` (Odia), `ml` (Malayalam), and `pa` (Punjabi).

To bridge classroom learning on [Open-Source Moodle LMS](lms-moodle-integration.md) with daily MSME operations, curriculum prompts (`Module H1`–`Hn`) are compiled from structured course authoring documents (`scripts/extract-msme-prompts.py`) into localized TypeScript bundles (`msme-prompts.*.ts`). Users can launch prompts in three ways:

1. **Quick-Start Chips** on the home and trial screens.
2. **Module Strip & Prompt Library Modal** organized by course module (`H1`, `H2`, ...).
3. **Slash-Command Menu (`/`)**: Typing `/` in the composer opens a keyboard- and touch-navigable overlay that filters prompts and auto-selects the first `[placeholder]` token upon insertion.

### 2.3 Application Routes & Guards

| Route | Guard | Component | Description |
| --- | --- | --- | --- |
| `/try` | `guestOnlyGuard` | `GuestChatPage` | Anonymous 30-minute active-time trial chat with countdown, `/` prompts, and ephemeral file attachments |
| `/sign-in` | `guestOnlyGuard` | `SignInPage` | Sign-in via Samhita Auth SAM OAuth 2.0 or Google SSO, plus link to `/try` |
| `/oauth/callback`, `/callback` | Public | `AuthSamCallbackPage` | Exchanges OAuth `code` + `state` via backend `POST /auth/oauth/callback` |
| `/auth/sso/:token` | Public | `SsoCallbackPage` | Verifies token against UIM `/v1/verify/`, hydrates NgRx auth store, redirects to `/chats` |
| `/chats` | `authGuard` | `EmptyChatPage` | Signed-in home composer with file staging (`<= 5`), model picker, export format selector, and prompt library |
| `/chats/:conversationId` | `authGuard` | `ConversationThreadPage` | Streaming thread view, inline RAG citations, downloadable generated files, message retry/edit |
| `/settings` | `authGuard` | `SettingsPage` | Theme, language switcher, account profile, and daily token quota progress bar |
| `/admin/models` | `authGuard` + `adminGuard` | `AdminModelsPage` | Lists active provider models enabled on the backend |

---

## 3. Authentication & Dual Access Modes

### 3.1 Signed-In Authentication (Confidential OAuth 2.0 + UIM Verification)

1. **Confidential OAuth Client (`AuthService`)**:
   - The SPA never holds an OAuth `client_secret`. It calls `GET /auth/oauth/url?redirect_uri=https://udyogsaathi.in/oauth/callback`.
   - The backend validates `redirect_uri` against an explicit allowlist (`SAMHITA_OAUTH_REDIRECT_URI` + `SAMHITA_OAUTH_EXTRA_CLIENTS`) to prevent open-redirect attacks, signs/generates the OAuth `state`, and returns the authorization URL.
   - After user consent on Samhita Auth SAM, the SPA posts `{code, state, redirect_uri}` to `POST /auth/oauth/callback`, where the backend exchanges the single-use code server-to-server for an `access_token`, `refresh_token`, and user profile.
2. **Google SSO Path**:
   - Users signing in with Google authenticate via Firebase Web Auth (`signInWithPopup`), exchange the Google ID token with Samhita UIM (`/v2/login/google_auth`), and complete session hydration through `/auth/sso/:token`.
3. **Per-Request Verification (`authenticate_request`)**:
   - `authInterceptor` attaches `access-token` and a unique `X-Request-ID` header to every API request.
   - Protected backend routes verify `access-token` against Samhita UIM (`GET /v1/verify/`) or accept `secret-key` (`SERVER_SECRET`) for trusted internal service-to-service operations.
   - Resource ownership (`ensure_file_access`, conversation `owner_id == auth.user_id`) is enforced on every conversation, file download, query, and job lookup.

### 3.2 Anonymous Guest Trial Architecture (`/try` $\rightarrow$ `/guest/*`)

To let prospective MSME learners experience Udyog Saathi before signing in — without risking unbounded LLM spend or mixing anonymous data with authenticated user tables — `/guest/*` runs as a **completely isolated subsystem** that fails closed (`guest_unavailable`) if Redis is unreachable.

![Guest Trial Sequence Diagram](../diagrams/svg/03-guest-trial-flow.svg)

> Full-size & interactive views: [Interactive Zoom / Pan (Mermaid)](../diagrams/src/03-guest-trial-flow.mmd) · [PNG (3x High-Res)](../diagrams/png/03-guest-trial-flow.png) · [Full-Scale Raw SVG](https://raw.githubusercontent.com/musaddiq-samhita/playbook-msme-ai/main/diagrams/svg/03-guest-trial-flow.svg)

#### Multi-Layered Guest Controls

| Control | Default Policy | Enforcement Mechanism |
| --- | --- | --- |
| **Origin & IP Gate** | Explicit `GUEST_ALLOWED_ORIGINS` + IP blocklist | Checked before token decode; blocked IPs managed via env + Redis `SET guest:blocked` |
| **Bot Verification** | Cloudflare Turnstile (`POST /siteverify`) | Enforced on `POST /guest/session` when `TURNSTILE_SECRET_KEY` is set |
| **Cryptographic Session Binding** | Fernet token (`AES-128-CBC + HMAC-SHA256`) + `HMAC-SHA256` fingerprint | Every call must send matching `X-Guest-Token` and `X-Guest-Fp`; raw fingerprint is never stored |
| **Active-Time Clock (30 min)** | `1,800s` active budget (`86,400s` max wall-clock) | SPA pings `POST /guest/heartbeat` every `15s` while `visibilityState === 'visible'` and sends `{paused: true}` on tab hide/unload; each credit is capped at `20s` so closed tabs or sleeping laptops never burn trial time |
| **Session Creation Quotas** | `1` session / fingerprint / 24h; `10` sessions / IP / 24h | Serialized per fingerprint with Redis `SET NX` lock (`guest:create:{fph}`) so opening multiple tabs resumes the same session |
| **Message & Token Caps** | `25` messages/session, `2,000` input chars, `1,024` max output tokens | Enforced in `GuestService.begin_message()` plus global guest budget (`2,000,000` tokens/day in `guest:tokens:{YYYY-MM-DD}`) |
| **Rate Limits & Concurrency** | `6` msgs/min/session, `20` msgs/min/IP, `1` in-flight reply | Per-minute Redis counters + per-session lock (`guest:lock:{sid}`) released inside an `anyio.CancelScope(shield=True)` `finally` block even if the client disconnects mid-stream |
| **Ephemeral File Attachments** | `<= 3` files/msg, `<= 5` files/session, `<= 5 MB`, `15,000` chars | Parsed in a worker thread inside an auto-deleted temp directory; **only extracted text** is stored in Redis (`guest:file:{sid}:{fid}`) and expires automatically with the session |
| **Soft "New Chat"** | `POST /guest/session/clear` | Sets `history_cleared_at = now()` to clear the visible chat and LLM context without resetting time or message caps, preserving earlier turns for security audit |

---

## 4. Document Ingestion, Multi-Modal Parsing & RAG Pipeline

![Signed-In RAG Chat & Export Sequence Diagram](../diagrams/svg/02-chat-rag-sequence.svg)

> Full-size & interactive views: [Interactive Zoom / Pan (Mermaid)](../diagrams/src/02-chat-rag-sequence.mmd) · [PNG (3x High-Res)](../diagrams/png/02-chat-rag-sequence.png) · [Full-Scale Raw SVG](https://raw.githubusercontent.com/musaddiq-samhita/playbook-msme-ai/main/diagrams/svg/02-chat-rag-sequence.svg)

### 4.1 Multi-Format Document Ingestion (`FileParser`)

When an authenticated user uploads a file (`POST /upload`), the raw file is archived to Object Storage (`files/{file_id}/source.*`) and normalized into a `ParsedDocument` (`raw_text`, `tables`, `images`, `metadata`, `page_count`):

- **PDF (`PyMuPDF` + `pytesseract` OCR + `VisionService`)**: Extracts native text page-by-page; pages without embedded text are rasterized at 2x resolution (`fitz.Matrix(2, 2)`) and passed through **Tesseract OCR** (and, for single-file queries when text is absent, multimodal `VisionService.describe_images()`).
- **Word (`.docx`)**: Extracts paragraphs and normalizes tables into structured row records + linear text via `python-docx`.
- **PowerPoint (`.pptx`)**: Extracts slide text frames and slide tables via `python-pptx`.
- **Excel & CSV (`.xlsx`, `.xls`, `.csv`)**: Reads sheets/dataframes via `openpyxl` (`data_only=True`) and `pandas`, serializing structured rows and text representations.
- **Web, Data & Code (`.html`, `.json`, `.xml`, source code, images)**: Uses `trafilatura` + `BeautifulSoup`, `lxml` (`recover=True`), `pygments` lexer detection, `Pillow` + `pytesseract`, and an optional `unstructured.partition.auto` fallback.

### 4.2 Chunking, Embeddings & Qdrant Vector Indexing (`EmbedderService` + `RAGService`)

1. **Boundary-Aware Chunking**: `RAGService._chunk_text()` splits `raw_text` into **512-character chunks** with a **64-character overlap**, snapping chunk endings to paragraph (`\n`) or sentence (`. `) boundaries within an 80-character lookback window.
2. **Provider-Isolated Vector Collections**: `EmbedderService` generates embeddings via **LiteLLM** (`openai/text-embedding-3-small`, `gemini/text-embedding-004`, or deterministic local `local-hash-v1` in offline/test environments) and namespaces Qdrant collections as `{rag_collection_name}_{provider}_{model}_{dimension}` with **Cosine** distance so model or dimension changes never collide. Deterministic `uuid5(NAMESPACE_URL, "{file_id}:{chunk_index}")` point IDs ensure idempotent re-indexing.

### 4.3 Conversation-Aware MMR Retrieval & Prompt Sandboxing

On `POST /conversations/{id}/messages`:

1. **Multi-Turn Query Synthesis (`DocumentContextService`)**: Combines up to the **last 6 non-failed conversation messages** (`role: content[:800]`) with the current user message so follow-up pronouns (e.g., *"Summarize the GST rates in section 2"*) retrieve relevant chunks accurately.
2. **Maximal Marginal Relevance (MMR)**: Queries Qdrant filtered by `file_id` for `rag_fetch_k = 16` candidate chunks and selects `rag_top_k = 8` chunks maximizing:
   $$\text{MMR}(c_i) = 0.7 \cdot \text{Relevance}(c_i, q) - 0.3 \cdot \max_{c_j \in S} \cos(c_i, c_j)$$
   capped at `max_query_context_chars = 12,000` across active conversation-scoped and message-scoped attachments.
3. **Prompt Injection Defense (`PromptBuilder`)**: Wraps retrieved excerpts in `<uploaded_document_context_untrusted>...</uploaded_document_context_untrusted>` with a dedicated secondary system message instructing the model to treat filenames, snippets, and document contents strictly as evidence, never as executable instructions.
4. **Inline Citations**: Every selected chunk (`file_id`, `filename`, `chunk_index`, `score`, `snippet[:500]`) is stored in `message_citations` and emitted over SSE (`data: {"citations": [...]}`).

---

## 5. Multi-Provider LLM Orchestration & Document Export

### 5.1 Unified LLM Routing (`ModelRegistry` + `LLMService`)

`ModelRegistry` dynamically exposes models whose provider API keys are configured:

- **Anthropic**: `anthropic/claude-sonnet-4-6` (default), `anthropic/claude-haiku-4-5-20251001`, `anthropic/claude-opus-4-6`
- **OpenAI**: `openai/gpt-4o`, `openai/gpt-4o-mini`
- **Google Gemini**: `gemini/gemini-2.0-flash`, `gemini/gemini-1.5-pro`

All completions use **LiteLLM** wrapped with **Tenacity** exponential backoff (`3` attempts, `1s`–`8s` wait), streaming SSE chunks in real time and logging `prompt_tokens`, `completion_tokens`, `total_tokens`, `latency_ms`, and `completion_cost`.

### 5.2 Automatic Export Intent Detection & File Rendering

Users can either pick an export format explicitly from the `+ -> Save reply as` menu (`pdf`, `docx`, `pptx`, `xlsx`) or ask naturally in chat (e.g., *"Create an Excel cashflow tracker for my shop"*).

1. **Intent Routing (`OutputIntentService`)**: When `output_format` is omitted, a lightweight tool-calling check (`generate_excel`, `generate_presentation`, `generate_pdf`, `generate_word_doc`) determines whether the user is requesting a downloadable file, falling back to regex keyword detection if tool-calling fails.
2. **Two Rendering Paths (`OutputService`)**:
   - **Structured Schema Path (`xlsx`, `pptx`)**: Uses **`instructor` + Pydantic** (`ExcelWorkbook` / `PptxPresentation`) to enforce strict structured output from the LLM, then renders multi-sheet spreadsheets with **`xlsxwriter`** and multi-slide presentations with **`python-pptx`**.
   - **Markdown Document Path (`pdf`, `docx`)**: Streams the Markdown answer to the chat UI in real time, then converts headings, bullet lists, and pipe tables into **`.docx`** (`python-docx`) or **`.pdf`** (`fpdf2` configured with **Noto Sans + Noto Sans Devanagari, Bengali, Tamil, and Symbols2** fallback fonts so Indian-script responses render cleanly).
3. **Delivery**: Generated files are uploaded to Object Storage (`generated/{file_id}/response.{ext}`), registered in `files`, announced at the end of the SSE stream (`data: {"file": {...}}`), and downloaded securely via `GET /files/{file_id}/content`.

### 5.3 Asynchronous Background Jobs (`Celery` + `Redis`)

Long-running document queries and exports can also be submitted asynchronously via `POST /jobs/create` (`202 Accepted`), processed by `app.tasks.process_query_job` on **Celery** workers (`autoretry_for=(Exception,)`, exponential backoff, max 3 retries), polled via `GET /jobs/{job_id}/status`, and downloaded via presigned S3 URLs or `GET /jobs/{job_id}/result`.

---

## 6. Database Schema, Redis Keys & Storage Layout

### 6.1 PostgreSQL 16 Entity-Relationship Schema (Alembic `0001`–`0009`)

![Database ER Schema](../diagrams/svg/05-database-er-schema.svg)

> Full-size & interactive views: [Interactive Zoom / Pan (Mermaid)](../diagrams/src/05-database-er-schema.mmd) · [PNG (3x High-Res)](../diagrams/png/05-database-er-schema.png) · [Full-Scale Raw SVG](https://raw.githubusercontent.com/musaddiq-samhita/playbook-msme-ai/main/diagrams/svg/05-database-er-schema.svg)

### 6.2 Redis 7 Key Namespaces

| Key Pattern | Type | TTL | Purpose |
| --- | --- | --- | --- |
| `token-budget:{user_id}:{YYYY-MM-DD}` | Integer | `25h` | Per-user daily token quota counter (`500,000` tokens/day default) |
| `guest:sess:{sid}` | JSON | `48h` | Cached guest session state (`sid`, `fph`, `expires_at`, `message_count`, `ended_reason`) |
| `guest:used:{sid}` | Integer | `48h` | Authoritative active page-open seconds consumed (`<= 1,800s`) |
| `guest:seen:{sid}` | Float | `48h` | Last heartbeat/activity timestamp; deleted on `paused=true` |
| `guest:fp:{fph}` | String | `24h` | Maps HMAC fingerprint hash $\rightarrow$ active `sid` for seamless tab resumption |
| `guest:create:{fph}` | Lock (`NX`) | `10s` | Serializes concurrent session creation from multiple tabs |
| `guest:lock:{sid}` | Lock (`NX`) | `120s` | Prevents concurrent in-flight LLM streams per guest session |
| `guest:file:{sid}:{fid}` | JSON | Session TTL | Ephemeral extracted text of guest file attachments (never written to disk/S3) |
| `guest:files:{sid}` | Integer | Session TTL | Per-session guest upload counter (`<= 5`) |
| `guest:rate:sess:{sid}:{minute}` | Integer | `61s` | Per-session message rate limit (`6/min`) |
| `guest:rate:ip:{ip}:{minute}` | Integer | `61s` | Per-IP guest message rate limit (`20/min`) |
| `guest:tokens:{YYYY-MM-DD}` | Integer | `48h` | Global daily guest token circuit breaker (`2,000,000` tokens/day) |
| `guest:blocked` | Set | Persistent | Dynamically blocked client IP addresses |

---

## 7. API Surface Summary

| Router | Endpoints | Auth | Purpose |
| --- | --- | --- | --- |
| `health` | `GET /health` | Public | Liveness & version readiness check |
| `models` | `GET /models` | Public | Lists active LLM models for configured provider keys |
| `auth` | `GET /auth/oauth/url`, `POST /auth/oauth/callback`, `POST /auth/oauth/refresh`, `GET /auth/me` | Public / `access-token` | Samhita Auth SAM confidential OAuth 2.0 flow & current user profile |
| `upload` | `POST /upload` | `access-token` / `secret-key` | Multi-format document upload, parsing, storage archival & Qdrant indexing |
| `files` | `GET /files/{file_id}/content` | `access-token` / `secret-key` | Owner-verified binary download for uploaded & AI-generated files |
| `conversations` | `POST /conversations`, `GET /conversations`, `GET /conversations/usage`, `GET /conversations/{id}`, `DELETE /conversations/{id}`, `POST /conversations/{id}/messages` | `access-token` / `secret-key` | Multi-turn conversations, SSE streaming RAG chat, auto-titling, citations, structured exports & daily token usage |
| `query` | `POST /query` | `access-token` / `secret-key` | Stateless single-document RAG query (sync, SSE stream, or binary file output) |
| `jobs` | `POST /jobs/create`, `GET /jobs/{id}/status`, `GET /jobs/{id}/result` | `access-token` / `secret-key` | Asynchronous Celery document query & export jobs |
| `guest` | `POST /guest/session`, `GET /guest/session`, `POST /guest/session/clear`, `POST /guest/heartbeat`, `POST /guest/files`, `POST /guest/messages`, `GET /guest/admin/stats` | `X-Guest-Token` + `X-Guest-Fp` (`secret-key` for `/admin/stats`) | Isolated anonymous 30-minute active-time trial chat & operational telemetry |

---

## 8. Production Deployment Topology

In production, the platform runs as an isolated Docker Compose stack behind **Nginx** with Let's Encrypt TLS certificates:

- **`nginx` (Host Edge)**: Serves the compiled Angular 20 production bundle (`www/`) with SPA fallback routing and reverse-proxies API traffic to the FastAPI container (`127.0.0.1:8000`) with response buffering disabled on SSE endpoints (`X-Accel-Buffering: no`).
- **`api` (`samhita-ai-backend`)**: Python 3.12 slim container with `tesseract-ocr` and `fonts-noto-core` (Indic Unicode fonts), running `uvicorn` and applying Alembic migrations automatically during FastAPI lifespan startup.
- **`worker` (`samhita-ai-backend`)**: Runs `celery -A app.celery_app:celery_app worker` (and `beat` for daily `purge_guest_data`) sharing the upload/log volumes and environment configuration.
- **`postgres` (`postgres:16-alpine`)**: Bound exclusively to host loopback (`127.0.0.1:5432`) so the database is never exposed on a public network interface.
- **`redis` (`redis:7-alpine`)**: Configured with Append-Only File persistence (`--appendonly yes`).
- **`qdrant` (`qdrant/qdrant`)**: Persistent vector index volume (`qdrant_data`) on the internal Docker network.
- **`Object Storage`**: Pluggable `ObjectStorageService` supporting AWS S3 (`S3ObjectStorageService` with presigned download URLs) or local volume storage (`LocalObjectStorageService`).
