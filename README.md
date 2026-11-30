# Playbook MSME AI — Udyog Saathi Technical Architecture

Technical architecture, data flows, telemetry sharing design, and Learning Management System (LMS) integration for **Udyog Saathi** ([https://udyogsaathi.in](https://udyogsaathi.in)) — the multilingual AI assistant built by **Samhita–Collective Good Foundation** for Indian micro, small, and medium enterprises (MSMEs) participating in the **AI Enablement for MSMEs** program, supported by **Microsoft Elevate**.

---

## Quick Navigation

| Document / Asset | Purpose |
| --- | --- |
| **[Technical Architecture Specification](docs/technical-architecture.md)** | Complete deep-dive across Frontend (Angular 20 + NgRx + 12 Indian languages), Backend (FastAPI + Celery), Dual Auth & Guest Trial modes, Multi-Modal Document Parsing & RAG (Qdrant MMR), Multi-Provider LLM routing (LiteLLM), Structured File Exports (`PDF`/`DOCX`/`PPTX`/`XLSX`), and PostgreSQL/Redis data models |
| **[Usage Logs Sharing — Data Flow Specification](docs/usage-logs-data-flow.md)** | Dedicated specification & **Data Flow Diagram (DFD)** for capturing runtime telemetry, enforcing 90-day retention, stripping PII/chat content, pseudonymizing identifiers (`HMAC-SHA256`), and exporting aggregated CSV/Parquet usage logs for program partners |
| **[Open-Source Moodle LMS Integration](docs/lms-moodle-integration.md)** | Overview of **Open-Source Moodle 4.1 LTS** used as the program LMS, custom JWT SSO & cohort-aware progress plugins, and curriculum alignment (`H1`–`Hn` modules) with Udyog Saathi's prompt library |
| **[Program Data Model — Participants, Projects & MSME Learners](docs/program-data-model.md)** | Samhita data warehouse (dbt) ER diagram linking projects, implementing entities, MOUs, enrolled participants, MSME learner applications, and Moodle/chatbot progress via `samhita_id` |
| **[Diagram Sources & Rendered Assets](diagrams/)** | Editable Mermaid sources (`diagrams/src/*.mmd`) plus rendered vector (`diagrams/svg/*.svg`) and high-resolution raster (`diagrams/png/*.png`) diagrams |

---

## 1. End-to-End Chatbot Technical Architecture

Udyog Saathi combines a mobile-first, 12-language **Angular 20** single-page application with an asynchronous **Python 3.12 / FastAPI** backend, **Qdrant** vector search, **PostgreSQL 16**, **Redis 7**, **Celery** workers, and **LiteLLM** multi-model routing across Anthropic Claude, OpenAI GPT-4o, and Google Gemini.

![End-to-End System Architecture](diagrams/svg/01-system-architecture.svg)

> Full-size & interactive views: [Interactive Zoom / Pan (Mermaid)](diagrams/src/01-system-architecture.mmd) · [PNG (3x High-Res)](diagrams/png/01-system-architecture.png) · [Full-Scale Raw SVG](https://raw.githubusercontent.com/musaddiq-samhita/playbook-msme-ai/main/diagrams/svg/01-system-architecture.svg)

### Core Capabilities at a Glance

- **Multilingual Indian MSME Experience**: UI and curated **MSME Module Prompt Library (`H1`–`Hn`)** translated across **12 Indian languages** — English, Hindi, Bengali, Marathi, Telugu, Tamil, Gujarati, Urdu (RTL), Kannada, Odia, Malayalam, and Punjabi — accessible via quick-starts, a browseable drawer, and an inline `/` slash-command menu.
- **Two Isolated Access Modes**:
  1. **Signed-In MSME Learners (`/chats`)**: Authenticated via **Samhita Auth SAM OAuth 2.0** (confidential backend code exchange) or **Google SSO**, providing persistent conversations, multi-document RAG (`<= 5` files/turn), inline source citations, per-turn model switching, downloadable generated documents (`PDF`, `DOCX`, `PPTX`, `XLSX`), and a 500,000 tokens/day per-user budget.
  2. **Anonymous Guest Trial (`/try` $\rightarrow$ `/guest/*`)**: Zero-friction **30-minute active-time trial** protected by Cloudflare Turnstile, origin allowlists, HMAC-SHA256 browser fingerprinting, and Fernet-encrypted tokens (`X-Guest-Token`). Tracks **only page-visible time** via 15-second heartbeats (pausing automatically when the browser tab is hidden or closed) and supports ephemeral session-scoped file attachments stored exclusively as extracted text in Redis.
- **Conversation-Aware RAG & Safe Grounding**: Multi-format ingestion (`PyMuPDF` + `Tesseract OCR` + Vision LLM fallback, `python-docx`, `python-pptx`, `openpyxl`, `pandas`, `trafilatura`), 512-char boundary-aware chunking, **Maximal Marginal Relevance (MMR)** retrieval from **Qdrant**, untrusted XML prompt sandboxing (`<uploaded_document_context_untrusted>`), and chunk-level citations.
- **Structured & Indic-Ready File Generation**: Tool-calling intent router (`OutputIntentService`) + **`instructor` Pydantic schemas** for multi-sheet Excel workbooks (`xlsxwriter`) and slide decks (`python-pptx`), alongside Markdown-to-PDF rendering (`fpdf2` with **Noto Sans Devanagari, Bengali, and Tamil** Unicode fallback fonts) and Word export (`python-docx`).

For the full component-by-component breakdown, sequence diagrams, API catalog, and ER schema, see **[`docs/technical-architecture.md`](docs/technical-architecture.md)**.

---

## 2. Separate Data Flow Diagram — Sharing Usage Logs

To measure program adoption, cohort engagement, and token utilization with stakeholders such as **Microsoft Elevate** and Samhita's **Monitoring, Evaluation & Learning (MEL)** team — **without ever exposing MSME business conversations, uploaded documents, or personal identifiers** — usage telemetry passes through a strict de-identification and aggregation boundary before export.

![Usage Logs Sharing Data Flow Diagram](diagrams/svg/04-usage-logs-sharing-dfd.svg)

> Full-size & interactive views: [Interactive Zoom / Pan (Mermaid)](diagrams/src/04-usage-logs-sharing-dfd.mmd) · [PNG (3x High-Res)](diagrams/png/04-usage-logs-sharing-dfd.png) · [Full-Scale Raw SVG](https://raw.githubusercontent.com/musaddiq-samhita/playbook-msme-ai/main/diagrams/svg/04-usage-logs-sharing-dfd.svg)

### Summary of the 4-Zone Usage Log Pipeline

1. **Runtime Telemetry Capture**: Every chat turn and guest session records structured token, model, latency, active-duration, and attachment counters into PostgreSQL (`token_usage`, `conversations`, `messages`, `guest_sessions`, `guest_messages`, `guest_audit_events`), Redis daily quota keys, and rotating application logs (`logs/app.log`).
2. **Operational Retention Enforcement**: A daily Celery Beat job (`purge_guest_data`) purges guest sessions, messages, and audit rows older than **90 days**, while Redis live session keys expire automatically via TTL.
3. **Privacy & De-Identification Gate**: Scheduled read-only extraction (`SET default_transaction_read_only = on`) drops **all** free-text prompts, assistant responses, filenames, citations, emails, names, raw IPs, User-Agents, and device fingerprints. User and session IDs are one-way hashed using `HMAC-SHA256` with a rotating partner export salt, timestamps are coarsened to UTC date/hour buckets, and small slices (`k < 5`) are suppressed.
4. **Partner Delivery**: Curated **Parquet / CSV** datasets (`daily_usage_summary`, `pseudonymized_session_metrics`, `model_and_token_consumption`, `feature_adoption_stats`) are written to partitioned Object Storage (`usage-exports/dt=YYYY-MM-DD/`) and shared via scoped read-only access or time-limited presigned URLs.

See **[`docs/usage-logs-data-flow.md`](docs/usage-logs-data-flow.md)** for field-level redaction rules, exported table schemas, and reference read-only SQL queries.

---

## 3. Open-Source LMS Used — Moodle

The **AI Enablement for MSMEs** learning journey is delivered on **Moodle**, the world's leading open-source Learning Management System (licensed under **GNU GPLv3**):

- **Official Open-Source Moodle Website**: [https://moodle.org](https://moodle.org)
- **Official Open-Source Moodle Source Repository (GitHub)**: [https://github.com/moodle/moodle](https://github.com/moodle/moodle)
- **Moodle Developer & Web Services Documentation**: [https://moodledev.io](https://moodledev.io)

### How Moodle Integrates with Udyog Saathi

- **Core Platform**: Self-hosted **Moodle 4.1 LTS** (`PHP-FPM` + `Nginx` + `PostgreSQL`), customized with lightweight local plugins (`local_login_redirect`, `local_custom_course_data`, and cohort-aware `local_custom_course_progress`).
- **Unified Learner Identity**: Learners onboarded into Samhita's identity platform (`Samhita Auth SAM / UIM`) access Moodle courses seamlessly via signed JWT SSO (`local_login_redirect`) and sign into **Udyog Saathi** using the same Samhita credentials.
- **Curriculum-to-Chatbot Continuity**: Practical prompt templates taught across Moodle modules (`Module H1`–`Hn`) are embedded directly inside Udyog Saathi's **12-language Prompt Library** and `/` slash-command menu so MSME owners can immediately apply course lessons to real business workflows (marketing, GST/invoicing basics, inventory, customer communication, and document analysis).

See **[`docs/lms-moodle-integration.md`](docs/lms-moodle-integration.md)** for full details on the Moodle deployment and custom plugins.

---

## Repository Layout

```text
playbook-msme-ai/
├── README.md                              # Executive summary, architecture overview & Moodle links
├── docs/
│   ├── technical-architecture.md          # Complete frontend, backend, RAG, guest & DB specification
│   ├── usage-logs-data-flow.md            # Separate usage-log sharing specification & schemas
│   ├── lms-moodle-integration.md          # Open-source Moodle 4.1 LMS architecture & plugins
│   └── program-data-model.md              # Samhita DWH participant, project & MSME ER model
└── diagrams/
    ├── src/                               # Authoritative Mermaid (.mmd) diagram sources (interactive on GitHub)
    │   ├── 01-system-architecture.mmd
    │   ├── 02-chat-rag-sequence.mmd
    │   ├── 03-guest-trial-flow.mmd
    │   ├── 04-usage-logs-sharing-dfd.mmd
    │   └── 05-database-er-schema.mmd
    ├── svg/                               # Rendered vector diagrams (.svg)
    ├── png/                               # Rendered 3x high-resolution diagrams (.png)
    └── pdf/                               # Source PDF of the participant/project/MSME DWH ER diagram
```
