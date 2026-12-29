# Agentic Mail — Team Walkthrough & Technical Architecture Guide

> **Use this guide to explain Agentic Mail to your co-founders in 5 minutes** — what problem it solves, how the 3-block system works end-to-end, how it was engineered, and how we keep it secure.

---

## 1. The 30-Second Pitch (What We Built)

Companies get flooded with incoming emails every day — job applications, client project inquiries, vendor pitches, and partnership requests. Reading every email, opening every CV, chasing missing attachments, asking screening questions, and writing replies wastes hours of leadership time.

**Agentic Mail** is an automated **AI front-desk gatekeeper with a strict Human Approval Gate**:
- **AI screens, extracts, scores, and chases** every incoming email through **3 structured requirement blocks**.
- **Only qualified people** reach the founder's screen as a **10-second decision card** with exact verbatim proof quotes.
- **A human clicks `Approve & Send`** (1 click), and the system **automatically sends the final reply** (with our calendar booking link) in the exact same email thread.

---

## 2. How an Email Flows Through the System

```text
Incoming Real Email (Gmail IMAP / Webhook)
   │
   ▼
Stage 0: Free Pre-Filter (Drops Spam, Newsletters & Out-of-Office Loops)
   │
   ▼
Block 1: CV / Document Gate (PDF/DOCX Parser + Vision OCR Fallback)
   ├── Missing CV? ──► Polite Auto-Reminder (Max 1; resumes automatically on reply)
   ▼
Block 2: Company Criteria Gate (Must-Haves, Nice-to-Haves, Deal-Breakers + Exact Quotes)
   ├── Near-Miss (60–74)? ──► Borderline / Maybe Tab (1-Click Promote)
   ├── Clear Fail?        ──► Screened Out Archive
   ▼
Block 3: Automated Q&A Gate (Emails 3–5 Questions + 60-Second Web Form Link)
   │
   ▼
Final Gate: Human Approval Dashboard (10-Second Card + 3 Verbatim Quotes + Pre-Drafted Reply)
   │   [Approve & Send]  /  [Edit & Send]  /  [Reject]
   ▼
Autonomous Send: Sends Final Email In-Thread + Calendar Booking Link + Immutable Audit Log
```

---

## 3. How We Built It (Tech Stack & Code Map)

**Core Engineering Rule:** The system is **state-driven in backend code**. The AI only *reads, scores, and drafts* — it has **zero** ability to send emails or change states on its own.

- **Frontend (`frontend/`):** Next.js 16 + React 19 + Tailwind CSS v4
  - `src/app/page.tsx` — Radically simple 3-tab Approval Queue (`Waiting for My Approval`, `In Progress`, `Screened Out / Borderline`)
  - `src/components/ApplicationDrawer.tsx` — Full dossier, verbatim quotes, email thread, and Shadow Mode preview
  - `src/components/PipelineBuilder.tsx` — 4 ready-made 1-click Gate Templates + Block 1/2/3 rule builder
  - `src/components/EmailConnectPanel.tsx` — Live Gmail/Outlook/Custom IMAP+SMTP sync & activity log
  - `src/components/EmailSimulator.tsx` — Built-in test lab (PDF upload + 5 edge-case scenarios)
  - `src/components/AuthGate.tsx` & `TeamSecurityPanel.tsx` — Invite-only login, co-founder invites, AI key settings, webhook secret
  - `src/app/qa/[token]/page.tsx` — Public 60-second candidate Q&A web form
- **Backend (`backend/`):** Python FastAPI + SQLAlchemy 2 + PostgreSQL
  - `main.py` — 48+ secured REST API endpoints, webhooks, auth routes, and background startup lifecycle
  - `pipeline_engine.py` — Complete state machine (`RECEIVED` → `APPROVED_AND_SENT`), Stage 0 pre-filter, GDPR cleanup
  - `ai_service.py` — Prompt-injection defense, Blind Screening PII redaction, tiered Gemini/OpenAI + local fallback
  - `resume_parser.py` — 2-step PDF/DOCX text extractor + Gemini Vision/OCR fallback
  - `imap_worker.py` & `mailer_service.py` — Live 15-second IMAP poller, SMTP/Resend/Postmark sender, Shadow Mode, hard loop guard, Slack & 1-click approval links
  - `auth.py` — PBKDF2-SHA256 salted password auth, HS256 signed tokens, RBAC (`admin`/`reviewer`), signed 5-minute CV download links, webhook secret guard
  - `models.py` — PostgreSQL tables: `pipelines`, `applications`, `messages`, `screenings`, `approval_logs`, `users`, `team_invites`

---

## 4. Security & Real-World Safeguards Built In

1. **Invite-Only Access:** Public registration is locked after the Founder Admin signs up; co-founders join only via single-use Admin invite links.
2. **Private CVs:** Unauthenticated CV downloads return `401 Unauthorized`; CVs download only via signed 5-minute tokens.
3. **Prompt Injection Defense:** All untrusted CV/email text is isolated inside `<untrusted_applicant_data>` tags, suspicious instructions are flagged for humans, and AI never has direct email-send tools.
4. **Loop Prevention:** Stage 0 OOO header filter + hard cap (`MAX_AI_OUTBOUND_PER_THREAD = 2`) makes auto-reply loops impossible.
5. **Shadow Mode & GDPR:** Dry-run Shadow Mode for safe testing, polite AI disclosure footer, immutable human audit logs, and 90-day rejected CV cleanup.
6. **Private GitHub Hygiene:** Stored in a private repository (`dhimalamish20-debug/Agentic-Mail`) with `.env`, uploads, and secrets strictly excluded.

---

## 5. Next Startup Milestones

1. Add a **Gemini API Key** in **Team & Security** for deep AI scoring & scanned PDF OCR.
2. Add a real **Cal.com / Google Calendar** booking link to pipelines for zero-friction interview booking.
3. Deploy 24/7 on **Vercel (Frontend)** + **Railway (Backend + Postgres)** and send invite links to co-founders.
4. Connect a custom company domain (`careers@company.com`) via **Postmark / Resend** and cloud CV storage (**Cloudflare R2 / Supabase**).
