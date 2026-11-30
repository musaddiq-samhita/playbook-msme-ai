# Open-Source Moodle LMS — Architecture & Chatbot Integration

The **AI Enablement for MSMEs** learning curriculum is hosted on **Moodle**, an open-source Learning Management System (LMS) distributed under the **GNU General Public License v3.0 (GPLv3)**.

---

## 1. Open-Source Moodle Links

| Resource | URL |
| --- | --- |
| **Official Moodle Project Website** | [https://moodle.org](https://moodle.org) |
| **Official Open-Source GitHub Repository** | [https://github.com/moodle/moodle](https://github.com/moodle/moodle) |
| **Moodle Developer Documentation** | [https://moodledev.io](https://moodledev.io) |
| **Moodle 4.1 LTS Release Notes** | [https://moodledev.io/general/releases/4.1](https://moodledev.io/general/releases/4.1) |
| **License** | [GNU GPL v3.0 or later](https://github.com/moodle/moodle/blob/main/COPYING.txt) |

---

## 2. Deployment & Runtime Stack

Our LMS deployment runs **Moodle 4.1 LTS** (`Build: 20221128`, `$branch = '401'`, `MATURITY_STABLE`) as a containerized stack:

- **Web & Reverse Proxy Tier (`moodle_nginx_prod`)**: Nginx serving HTTP/2 + TLS 1.3 (Certbot / Let's Encrypt) and forwarding PHP requests over FastCGI (`moodle_php_prod:9000`).
- **Application Tier (`moodle_php_prod`)**: Custom PHP-FPM container mounting the Moodle codebase (`/var/www/html`) and persistent file store (`/var/www/moodledata`).
- **Database Tier (`PostgreSQL`)**: Managed PostgreSQL database (`$CFG->dbtype = 'pgsql'`) storing courses, cohorts, enrollments, activity completion states, and custom user profile fields.

---

## 3. Custom Moodle Plugins Built for the Program

To integrate open-source Moodle seamlessly into the broader Samhita MSME ecosystem without modifying Moodle core files unnecessarily, three lightweight local plugins (`local/*`) are deployed:

### 3.1 `local_login_redirect` — Signed JWT Single Sign-On & Deep Course Redirect

- **Path**: `local/login_redirect/`
- **Purpose**: Enables one-click authenticated transitions from Samhita learner portals directly into a learner's enrolled Moodle course (`/local/login_redirect/index.php?token=<JWT>`).
- **Mechanism**:
  1. Validates the incoming `HS256` JWT signature using a shared server secret.
  2. Extracts `email`, `courseid`, and `samhita_id` from the verified payload.
  3. Resolves the Moodle user by `email`, falling back to the custom Moodle user profile field `samhita_id` (`{user_info_field}` / `{user_info_data}`) and backfilling `samhita_id` if missing.
  4. Establishes the authenticated Moodle session via `\core\session\manager::login_user($user)` and redirects directly to `/course/view.php?id=<courseid>`.

### 3.2 `local_custom_course_data` — Structured Course Catalog Web Service

- **Path**: `local/custom_course_data/`
- **Purpose**: Exposes a clean Moodle External API (`get_filtered_courses`) returning course IDs, names, sanitized plain-text descriptions, category metadata, and course overview media URLs for upstream learner dashboards.

### 3.3 `local_custom_course_progress` — Cohort-Aware Course Completion API

- **Path**: `local/custom_course_progress/`
- **Purpose**: Exposes a Moodle External API (`get_user_course_progress`) computing accurate per-learner completion percentages (`0`–`100%`) and generating ready-to-use SSO launch links.
- **Cohort-Aware Live-Session Deduplication**:
  - Multi-cohort MSME courses contain one live-session section per regional cohort (e.g., `Cohort 1 : Delhi : Live session-1`, `Cohort 22 : Karnataka : Live session-1`).
  - Because each MSME learner attends only their own cohort's live session, `is_cohort_session_activity()` collapses all per-cohort live-session sections into a single logical completion slot — preventing new cohorts from diluting existing learners' progress percentages.

---

## 4. How Moodle Connects to Udyog Saathi (MSME AI Chatbot)

```mermaid
flowchart LR
    Onboarding["MSME Learner Onboarding<br/>& Cohort Approval"] -->|Provisions Samhita Identity| AuthSAM["Samhita Auth SAM / UIM<br/>(Unified Identity & OAuth 2.0)"]
    AuthSAM -->|Signed JWT SSO<br/>(local_login_redirect)| Moodle["Open-Source Moodle 4.1 LTS<br/>(AI Enablement Modules H1-Hn)"]
    AuthSAM -->|OAuth 2.0 Code Flow<br/>(/auth/oauth/callback)| Chatbot["Udyog Saathi AI Chatbot<br/>(udyogsaathi.in)"]
    Moodle -.->|Module H1-Hn Prompt Templates<br/>Localized in 12 Indian Languages| Chatbot
```

1. **Shared Samhita Identity**: Learners approved into an MSME cohort receive a unified Samhita identity (`samhita_id` / email) backed by **Samhita Auth SAM / UIM**, giving them seamless access to both **Moodle LMS** (for structured training and live cohort sessions) and **Udyog Saathi** (`udyogsaathi.in`, for hands-on AI practice and daily business operations).
2. **Module-Aligned Prompt Library (`H1`–`Hn`)**: Every practical exercise and business template taught in Moodle (`Module H1` through `Module Hn`) is mirrored inside Udyog Saathi's **Prompt Library** and `/` slash-command menu across **12 Indian languages**, allowing MSME owners to move directly from learning a concept in Moodle to applying it on their own business documents and workflows in Udyog Saathi.
3. **Program Reporting**: Moodle progress per learner (live sessions, self-paced weeks, quizzes, capstone) is joined with participant and project data through `samhita_id` in the Samhita data warehouse. See [`program-data-model.md`](program-data-model.md) for the ER diagram.
