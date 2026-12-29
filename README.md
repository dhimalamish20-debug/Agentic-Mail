# AI-Powered Agentic Mail

An automated **3-Block email screening and human-in-the-loop approval assistant** built with **FastAPI + PostgreSQL** and **Next.js 16 + Tailwind CSS**, secured with **Invite-Only Team Authentication**, **Protected CV Downloads**, **Webhook Secret Verification**, and **Live Automated IMAP + SMTP Mailbox Sync**.

> **Core Formula:** Every incoming email passes **Block 1 (CV / Document Check)** → **Block 2 (Company Criteria Check)** → **Block 3 (Automated Q&A Check)**. Once cleared, an authenticated team member clicks **Approve & Send** and the backend automatically sends the final email in-thread.

---

## Security Architecture
- **Invite-Only Team Access:** The first founder creates an Admin account once; public registration is permanently disabled. Co-founders join only via single-use Admin invite links (`Admin` or `Reviewer` roles).
- **Strong Auth:** PBKDF2-HMAC-SHA256 salted password hashing (260,000 iterations) + HS256 signed Bearer session tokens.
- **Protected Private CVs:** `/applications/{id}/resume` requires authentication or a 5-minute HMAC-signed download token.
- **Webhook Secret Guard:** `/webhooks/inbound/*` validates `X-Webhook-Secret` (or `?secret=...`) to block spoofed inbound emails.
- **Prompt Injection Defense & Loop Guard:** Untrusted CVs are isolated inside `<untrusted_applicant_data>` delimiters, AI has zero send privileges, and automated AI outbound replies are hard-capped at `MAX_AI_OUTBOUND_PER_THREAD=2`.
- **Zero Secrets in Git:** `.env`, `uploads/`, `venv/`, and `node_modules/` are strictly gitignored.

---

## Quick Start (Local)

### 1. Backend
```powershell
cd backend
copy .env.example .env   # Fill DATABASE_URL, APP_SECRET_KEY, WEBHOOK_SECRET
.\venv\Scripts\uvicorn.exe main:app --reload --port 8000
```

### 2. Frontend
```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` → complete the one-time **Founder Admin Setup** → configure your company inbox in **Connect Email** and your Gemini/OpenAI key in **Team & Security**.

---

## Deploying 24/7 for Your Startup Team
- **Backend + PostgreSQL (Render):** Deploy `backend/` using Python 3 (`pip install -r requirements.txt` / `uvicorn main:app --host 0.0.0.0 --port $PORT`) or the included `render.yaml` Blueprint. Configure `DATABASE_URL`, `ENVIRONMENT=production`, `APP_SECRET_KEY`, `WEBHOOK_SECRET`, `FRONTEND_URL`, and `CORS_ORIGINS`.
- **Frontend (Vercel):** Import this private repository, set Root Directory to `frontend`, and set `NEXT_PUBLIC_API_URL` to your Render backend URL.
