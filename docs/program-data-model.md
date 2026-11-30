# Program Data Model — Participants, Projects & MSME Learners (Samhita DWH)

This document describes the **Samhita data warehouse (dbt) model** that brings together program projects, implementing entities, enrolled participants, MSME applications, and per-learner progress for the **AI Enablement for MSMEs** program. It complements the chatbot architecture in [`technical-architecture.md`](technical-architecture.md) and the usage-log sharing flow in [`usage-logs-data-flow.md`](usage-logs-data-flow.md).

> The model below is the **warehouse / reporting view** of the program. It is separate from the Udyog Saathi application database (PostgreSQL, 10 tables) documented in [Section 6 of the technical architecture](technical-architecture.md#6-database-schema-redis-keys--storage-layout).

---

## 1. Participant, Project & MSME ER Diagram

![Participant, Project & MSME Data Model ER Diagram](../diagrams/png/06-participant-project-msme-dwh-er.png)

> Source & downloads: [Vector PDF](../diagrams/pdf/participant_project_msme_er_diagram.pdf) · [PNG (3x High-Res)](../diagrams/png/06-participant-project-msme-dwh-er.png)

The relationships in the diagram were deduced from the dbt model SQL (generated 30 Nov 2026).

---

## 2. Tables at a Glance

| Table | Grain | Columns | Purpose |
| --- | --- | --- | --- |
| `dim_project` | One row per active project | 26 | Project master: dates, status, funders, partners, MOU counts, funds committed/allocated, planned vs enrolled participants (male/female), focus area, key/sub intervention |
| `base_project_entity_mapper` | One row per project × entity link | 4 | Links each project to the entities (funders, implementation partners) engaged on it |
| `base_entity_details` | One row per entity engagement on a project | 36 | One organisation's engagement on one project: budget, number of participants, MOU, and the approval chain (technology, MEL, comms, strategic, implementation, finance) |
| `base_signed_mou_master` | One row per signed MOU | source columns | Signed MOU records per entity (`entity_id`, `signed_mou_category`) |
| `dim_participant_master` | One row per participant × project enrolment | 87 | Participant profile and enrolment details (demographics, location, household and livelihood indicators, enrolling partner, project) |
| `report_msme_learner` | One row per MSME application × learner | 56 | MSME enterprise application details plus the individual learner decision/approval status and cohort |
| `report_msme_participant_progress` | One row per MSME LMS user | 40 | Moodle course progress (live sessions, self-paced weeks, quizzes, capstone) and chatbot usage indicators |

---

## 3. How the Tables Relate

| Relationship | Cardinality | Notes |
| --- | --- | --- |
| `dim_project.id` → `dim_participant_master.project` | 1 : N | A project has many participant enrolments. Non-enrolled participants have `project = NULL`. |
| `dim_project.id` → `base_project_entity_mapper.project_id` | 1 : N | A project links to many entities. |
| `base_project_entity_mapper.entity_id` → `base_entity_details.id` | 1 : 1 | One `base_entity_details` row is one organisation's engagement on one project, so it is not N : 1. Not enforced in the schema. |
| `base_entity_details.id` → `base_signed_mou_master.entity_id` | 1 : N | Project to signed MOU is effectively 1 : N through the mapper and entity details. |
| `dim_participant_master.samhita_id` → `report_msme_learner.samhita_id` | 1 : N | Joins the participant to their MSME learner record. |
| `dim_participant_master.samhita_id` → `report_msme_participant_progress.samhita_id` | 1 : 0..1 | Joins the participant to their LMS progress record. |
| `report_msme_learner.partner_samhita_id` → `base_entity_details.entity_samhita_id` | inferred | Inferred only; no model joins on it today, so confirm before relying on it. |

### Practical Notes from the Model

- **Fan-out when joining the MSME reports**: `dim_participant_master` repeats `id` and `samhita_id` for participants enrolled in multiple projects. Use `DISTINCT samhita_id` before joining to the MSME reports.
- **Active projects only**: `dim_project` holds only `is_active = true` projects, so participant rows for inactive projects will not find a match.
- **Unmapped users do not join**: LMS users or learners without a participant record have a `NULL` `samhita_id` and do not join.
- **Key notation** used in the diagram: `PK` primary key (two PKs = composite), `UK` unique key, `FK` foreign key.

---

## 4. Where This Fits in the Playbook

| Area | Connection to this model |
| --- | --- |
| **Moodle LMS** ([`lms-moodle-integration.md`](lms-moodle-integration.md)) | `report_msme_participant_progress` carries the Moodle-side progress per learner: live session enrolment and quiz grades (`s1`–`s4`), self-paced week status and quizzes (`spweek1`–`spweek5`), self-paced hours, and capstone project status and score. |
| **Udyog Saathi usage** ([`usage-logs-data-flow.md`](usage-logs-data-flow.md)) | The same progress table includes chatbot usage indicators: `chatbot_usage_status`, `chatbot_threads`, `chatbot_courses_used`, `chatbot_first_used_at`, and `chatbot_last_used_at`. This is where chatbot adoption surfaces next to learner progress in program reporting. |
| **Shared learner identity** | `samhita_id` is the join key across participant, MSME learner, and LMS progress tables. Moodle SSO binds the same `samhita_id` to the learner profile (see the Moodle integration doc). |

> **Scope note**: The ER diagram documents the warehouse tables and their relationships. How the `chatbot_*` fields are populated is outside the scope of this repository and is not described by the diagram.
