"""
Real End-to-End Verification Suite for Zero-AI-Cost Email Pre-Filtering & AI Budget Protection
(Rules 1-8).

Runs 1,000 realistic incoming emails through the ACTUAL production modules:
  - email_filter.py
  - ai_gateway.py
  - ai_service.py
  - pipeline_engine.py
  - main._compute_filter_metrics
backed by a real isolated SQLite SQLAlchemy database (so live PostgreSQL/Supabase data is untouched).

Verifies:
  1. Deterministically rejected emails (spam, newsletters, Alibaba, Brevo, malicious attachments,
     non-pipeline recipients) trigger ZERO AI calls.
  2. Duplicate emails (Message-ID and content fingerprint) trigger ZERO additional AI calls.
  3. Strongly validated genuine job applications with valid CVs are preserved & processed with ZERO AI calls.
  4. Only uncertain/ambiguous emails (e.g., unknown human senders without CV) reach the AI gateway.
  5. Daily AI request budget is strictly enforced: 0 provider calls past the cap, and every
     over-budget email is persisted in WAITING_FOR_AI_BUDGET (never silently lost).
  6. Raising the budget replays WAITING_FOR_AI_BUDGET applications cleanly.
  7. Per-pipeline versioned caching does NOT leak decisions across different pipelines.
  8. Rate limiting blocks sender/account flood bursts with 0 AI calls.
  9. HTTP 429 opens the AI gateway circuit breaker immediately.
 10. All 9 dashboard monitoring metrics match real database rows.
"""

from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import time
from pathlib import Path

# Ensure backend directory is on sys.path
BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import ai_gateway as ai_gateway_mod
import email_filter
import main as main_mod
import models
import pipeline_engine
from config import settings
from models import ApplicationState, Base
from templates import GATE_TEMPLATES


def _make_session():
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp.close()
    engine = create_engine(f"sqlite:///{tmp.name}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    return Session(), engine, tmp.name


def _make_sample_resume_text(idx: int) -> str:
    return (
        f"Candidate Person{idx}\n"
        f"Email: applicant{idx}@realhuman.dev | GitHub: https://github.com/devperson{idx}\n"
        f"Location: Remote (GMT+5:45)\n\n"
        f"SUMMARY\n"
        f"Senior Frontend Engineer with {3 + (idx % 5)} years of experience building production React, "
        f"Next.js, and TypeScript applications with Tailwind CSS and REST APIs.\n\n"
        f"WORK EXPERIENCE\n"
        f"- Senior Frontend Developer at SaaSWorks (2022 - Present): Led React + TypeScript + Next.js "
        f"dashboard architecture and GraphQL/REST API integration.\n"
        f"- Frontend Engineer at GrowthStartup (Startup experience, 2020 - 2022): Built Node.js + React web apps.\n\n"
        f"SKILLS\n"
        f"React, Next.js, TypeScript, JavaScript, Tailwind, Node.js, REST API, GraphQL, Git, CI/CD\n\n"
        f"EDUCATION\n"
        f"B.Sc. Computer Science, State University\n"
    )


def run_1000_email_simulation() -> None:
    db, engine, db_path = _make_session()
    gateway_http_calls: list[dict] = []

    # Save original settings so we restore cleanly
    orig_provider = settings.LLM_PROVIDER
    orig_gemini_key = settings.GEMINI_API_KEY
    orig_daily_req = settings.AI_DAILY_REQUEST_LIMIT
    orig_daily_tok = settings.AI_DAILY_TOKEN_LIMIT
    orig_monthly_cents = settings.AI_MONTHLY_BUDGET_CENTS
    orig_email_prov = settings.EMAIL_PROVIDER

    def counting_gemini_executor(provider, model, payload, url, headers, timeout):
        """
        Real gateway transport observer: counts every single outbound HTTP call that
        survives ALL pre-filter, cache, circuit-breaker, and DB budget checks.
        """
        gateway_http_calls.append({"provider": provider, "model": model, "url": url})
        resp = {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": json.dumps(
                                    {
                                        "relevant": True,
                                        "category": "application",
                                        "confidence": 82,
                                        "reason": "Human inquiry about open role",
                                    }
                                )
                            }
                        ]
                    }
                }
            ],
            "usageMetadata": {"totalTokenCount": 420},
        }
        return 200, json.dumps(resp)

    try:
        # Configure gateway with Gemini provider + strict daily budget of 35 requests
        settings.LLM_PROVIDER = "gemini"
        settings.GEMINI_API_KEY = "test-gateway-key-not-sent-to-network"
        settings.EMAIL_PROVIDER = "simulated"
        settings.AI_DAILY_REQUEST_LIMIT = 35
        settings.AI_DAILY_TOKEN_LIMIT = 500_000
        settings.AI_MONTHLY_BUDGET_CENTS = 1000

        ai_gateway_mod.ai_gateway.reset_circuit_breaker()
        ai_gateway_mod.ai_gateway.retry_base_delay_seconds = 0.0
        ai_gateway_mod.ai_gateway.set_executor(counting_gemini_executor)
        email_filter.flood_guard.reset()

        # Create 2 active pipelines (Job Applications + Sales Inquiries)
        p_hiring_data = dict(GATE_TEMPLATES[0]["payload"])
        p_hiring_data["intake_email"] = "careers@company.test"
        p_hiring_data["shadow_mode"] = True
        p_hiring = models.Pipeline(**p_hiring_data)

        p_sales_data = dict(GATE_TEMPLATES[1]["payload"])
        p_sales_data["intake_email"] = "sales@company.test"
        p_sales_data["shadow_mode"] = True
        p_sales = models.Pipeline(**p_sales_data)

        db.add_all([p_hiring, p_sales])
        db.commit()
        db.refresh(p_hiring)
        db.refresh(p_sales)

        t0 = time.perf_counter()
        category_stats: dict[str, dict[str, int]] = {}

        def _track(cat: str, res: dict, ai_before: int, ai_after: int):
            bucket = category_stats.setdefault(
                cat,
                {"total": 0, "ai_calls": 0, "rejected": 0, "duplicates": 0, "processed": 0, "deferred_budget": 0},
            )
            bucket["total"] += 1
            bucket["ai_calls"] += ai_after - ai_before
            st = res.get("status")
            if st in {"ignored_prefilter", "ignored_ai_irrelevant", "rate_limited"}:
                bucket["rejected"] += 1
            elif st == "duplicate_ignored":
                bucket["duplicates"] += 1
            elif st == "deferred_for_ai_budget":
                bucket["deferred_budget"] += 1
            elif st == "processed":
                bucket["processed"] += 1

        # ------------------------------------------------------------
        # 1) 200 SPAM EMAILS -> MUST MAKE 0 AI CALLS
        # ------------------------------------------------------------
        spam_templates = [
            ("promo@mailinator.com", "Congratulations! You have won $50000 lottery prize", "Claim your prize now with wire transfer urgent!", {}),
            ("deals@scam-promo.invalid", "Crypto doubler guaranteed returns", "Join our bitcoin airdrop giveaway today!", {}),
            ("seo@randomspammer.biz", "Rank #1 on Google guaranteed!", "Buy cheap backlinks and buy followers now! Click here for SEO backlink package.", {}),
            ("alerts@random-sender.org", "Special offer 80% off flash sale", "Limited time offer! Shop now with promo code SAVE80. Unsubscribe or opt out here.", {"X-Spam-Flag": "YES"}),
        ]
        for i in range(200):
            s_addr, subj, body, hdrs = spam_templates[i % len(spam_templates)]
            before = len(gateway_http_calls)
            res = pipeline_engine.process_inbound_email(
                db=db,
                sender_email=f"spam{i}_{s_addr}",
                recipient_email="careers@company.test",
                subject=f"{subj} #{i}",
                body=f"{body} Ref:{i}",
                message_id=f"<spam-{i}@test.local>",
                headers=hdrs,
                enforce_rate_limits=False,
            )
            _track("spam", res, before, len(gateway_http_calls))

        # ------------------------------------------------------------
        # 2) 150 NEWSLETTERS & PROMOTIONAL BULK -> MUST MAKE 0 AI CALLS
        # ------------------------------------------------------------
        for i in range(150):
            before = len(gateway_http_calls)
            use_header = (i % 2 == 0)
            res = pipeline_engine.process_inbound_email(
                db=db,
                sender_email=f"editor{i}@saasweekly.io",
                recipient_email="careers@company.test",
                subject=f"Weekly Digest #{i}: 50% off SaaS tools & Black Friday Flash Sale",
                body="",
                html_body=(
                    f"<html><body><h1>Weekly Newsletter #{i}</h1>"
                    f"<p>Limited time offer! 50% off with coupon code SAVE50. Shop now for free shipping!</p>"
                    f"<p>You are receiving this email because you subscribed. "
                    f"<a href='https://saasweekly.io/unsub'>Unsubscribe</a> or manage preferences.</p></body></html>"
                ),
                message_id=f"<newsletter-{i}@test.local>",
                headers={"List-Unsubscribe": "<mailto:unsub@saasweekly.io>", "Precedence": "bulk"} if use_header else {},
                enforce_rate_limits=False,
            )
            _track("newsletters", res, before, len(gateway_http_calls))

        # ------------------------------------------------------------
        # 3) 120 ALIBABA NOTIFICATIONS -> MUST MAKE 0 AI CALLS
        # ------------------------------------------------------------
        for i in range(120):
            before = len(gateway_http_calls)
            res = pipeline_engine.process_inbound_email(
                db=db,
                sender_email=f"notice{i}@service.alibaba.com" if i % 2 == 0 else f"trade{i}@alibaba.com",
                recipient_email="careers@company.test",
                subject=f"Alibaba Trade Assurance: Supplier quoted your order #{90000 + i}",
                body=f"Your Alibaba supplier alert for shipment tracking number TRK{i}. Manage your email preferences.",
                message_id=f"<alibaba-{i}@test.local>",
                enforce_rate_limits=False,
            )
            _track("alibaba_notifications", res, before, len(gateway_http_calls))

        # ------------------------------------------------------------
        # 4) 100 BREVO NOTIFICATIONS -> MUST MAKE 0 AI CALLS
        # ------------------------------------------------------------
        for i in range(100):
            before = len(gateway_http_calls)
            res = pipeline_engine.process_inbound_email(
                db=db,
                sender_email=f"notify{i}@brevo.com" if i % 2 == 0 else f"campaign{i}@sendinblue.com",
                recipient_email="careers@company.test",
                subject=f"Brevo Campaign Report #{i} — Delivery Summary",
                body=f"Your Brevo account SMTP quota report and campaign update #{i}.",
                message_id=f"<brevo-{i}@test.local>",
                headers={"X-Sib-Id": f"sib-{i}"},
                enforce_rate_limits=False,
            )
            _track("brevo_notifications", res, before, len(gateway_http_calls))

        # ------------------------------------------------------------
        # 5) 80 MALICIOUS ATTACHMENTS & INACTIVE PIPELINE RECIPIENTS -> 0 AI CALLS
        # ------------------------------------------------------------
        for i in range(80):
            before = len(gateway_http_calls)
            if i < 30:
                # Executable / double-extension malicious attachment
                res = pipeline_engine.process_inbound_email(
                    db=db,
                    sender_email=f"attacker{i}@unknown.net",
                    recipient_email="careers@company.test",
                    subject=f"Resume attached #{i}",
                    body="Please open my resume.",
                    message_id=f"<malatt-{i}@test.local>",
                    attachments=[
                        {
                            "filename": f"resume_{i}.pdf.exe",
                            "content_base64": base64.b64encode(b"MZ\x90\x00fake-exe").decode("ascii"),
                            "content_type": "application/x-msdownload",
                        }
                    ],
                    enforce_rate_limits=False,
                )
            elif i < 50:
                # Disguised MZ executable renamed as .pdf
                res = pipeline_engine.process_inbound_email(
                    db=db,
                    sender_email=f"spoof{i}@unknown.net",
                    recipient_email="careers@company.test",
                    subject=f"CV Application #{i}",
                    body="See attached CV.",
                    message_id=f"<disguised-{i}@test.local>",
                    attachments=[
                        {
                            "filename": f"cv_{i}.pdf",
                            "content_base64": base64.b64encode(b"MZ\x90\x00disguised-pe-binary").decode("ascii"),
                            "content_type": "application/pdf",
                        }
                    ],
                    enforce_rate_limits=False,
                )
            else:
                # Message NOT addressed to any active pipeline
                res = pipeline_engine.process_inbound_email(
                    db=db,
                    sender_email=f"someone{i}@partner.org",
                    recipient_email="random-inactive-dept@company.test",
                    subject=f"Hello from dept #{i}",
                    body="General unrelated office message.",
                    message_id=f"<wrongpipe-{i}@test.local>",
                    enforce_rate_limits=False,
                )
            _track("malicious_and_wrong_pipeline", res, before, len(gateway_http_calls))

        # ------------------------------------------------------------
        # 6) 120 GENUINE JOB APPLICATIONS WITH VALID CV SUBMISSIONS -> 0 AI CALLS!
        # ------------------------------------------------------------
        saved_genuine_samples: list[dict] = []
        for i in range(120):
            before = len(gateway_http_calls)
            resume_txt = _make_sample_resume_text(i)
            sender = f"applicant{i}@realhuman.dev"
            subj = f"Application for Senior Frontend Developer — Candidate Person{i}"
            body = (
                f"Hi Hiring Team,\n\nI am applying for the Senior Frontend Developer role. "
                f"Please find attached my resume with {3 + (i % 5)} years of experience in React, Next.js, and TypeScript.\n"
                f"GitHub: https://github.com/devperson{i}"
            )
            msg_id = f"<genuine-cv-{i}@test.local>"
            atts = [{"filename": f"Candidate_{i}_Resume.txt", "content_text": resume_txt, "content_type": "text/plain"}]
            res = pipeline_engine.process_inbound_email(
                db=db,
                sender_email=sender,
                sender_name=f"Candidate Person{i}",
                recipient_email="careers@company.test",
                subject=subj,
                body=body,
                message_id=msg_id,
                attachments=atts,
                enforce_rate_limits=False,
            )
            _track("genuine_cv_applications", res, before, len(gateway_http_calls))
            if i < 75:
                saved_genuine_samples.append(
                    {"sender": sender, "subject": subj, "body": body, "msg_id": msg_id, "atts": atts}
                )

        # ------------------------------------------------------------
        # 7) 150 DUPLICATE EMAILS (75 RFC Message-ID dups + 75 content-fingerprint dups) -> 0 AI CALLS
        # ------------------------------------------------------------
        for i in range(150):
            before = len(gateway_http_calls)
            if i < 75:
                # Exact RFC Message-ID replay of spam / genuine emails
                sample = saved_genuine_samples[i]
                res = pipeline_engine.process_inbound_email(
                    db=db,
                    sender_email=sample["sender"],
                    recipient_email="careers@company.test",
                    subject=sample["subject"],
                    body=sample["body"],
                    message_id=sample["msg_id"],  # duplicate Message-ID!
                    attachments=sample["atts"],
                    enforce_rate_limits=False,
                )
            else:
                # Different Message-ID, identical content fingerprint from same sender
                sample = saved_genuine_samples[i - 75]
                res = pipeline_engine.process_inbound_email(
                    db=db,
                    sender_email=sample["sender"],
                    recipient_email="careers@company.test",
                    subject=sample["subject"],
                    body=sample["body"],
                    message_id=f"<dup-fingerprint-{i}@test.local>",
                    attachments=sample["atts"],
                    enforce_rate_limits=False,
                )
            _track("duplicates", res, before, len(gateway_http_calls))

        # ------------------------------------------------------------
        # 8) 80 UNKNOWN SENDERS (UNCERTAIN ZONE) -> ONLY FIRST 35 CALL AI, NEXT 45 DEFERRED TO WAITING_FOR_AI_BUDGET!
        # ------------------------------------------------------------
        for i in range(80):
            before = len(gateway_http_calls)
            # Unknown human sender, brief ambiguous email (no CV, no spam headers, score ~15 -> uncertain band!)
            res = pipeline_engine.process_inbound_email(
                db=db,
                sender_email=f"person{i}@personalmail{i % 7}.org",
                sender_name=f"Unknown Human {i}",
                recipient_email="careers@company.test",
                subject=f"Quick question about your team #{i}",
                body=f"Hi there, I came across your company online and wanted to ask if you have any openings right now. Thanks, Human {i}.",
                message_id=f"<unknown-{i}@test.local>",
                enforce_rate_limits=False,
            )
            _track("unknown_senders_uncertain", res, before, len(gateway_http_calls))

        elapsed = time.perf_counter() - t0
        total_emails = sum(v["total"] for v in category_stats.values())
        assert total_emails == 1000, f"Expected 1000 emails, got {total_emails}"

        # ==========================================
        # CORE ASSERTIONS (RULE 8)
        # ==========================================
        assert category_stats["spam"]["ai_calls"] == 0, f"Spam triggered AI calls: {category_stats['spam']}"
        assert category_stats["spam"]["rejected"] == 200

        assert category_stats["newsletters"]["ai_calls"] == 0, f"Newsletters triggered AI calls: {category_stats['newsletters']}"
        assert category_stats["newsletters"]["rejected"] == 150

        assert category_stats["alibaba_notifications"]["ai_calls"] == 0
        assert category_stats["alibaba_notifications"]["rejected"] == 120

        assert category_stats["brevo_notifications"]["ai_calls"] == 0
        assert category_stats["brevo_notifications"]["rejected"] == 100

        assert category_stats["malicious_and_wrong_pipeline"]["ai_calls"] == 0
        assert category_stats["malicious_and_wrong_pipeline"]["rejected"] == 80

        assert category_stats["duplicates"]["ai_calls"] == 0
        assert category_stats["duplicates"]["duplicates"] == 150

        assert category_stats["genuine_cv_applications"]["ai_calls"] == 0, (
            f"Strongly validated genuine CVs should avoid AI calls: {category_stats['genuine_cv_applications']}"
        )
        assert category_stats["genuine_cv_applications"]["processed"] == 120

        # Budget cap of 35 strictly enforced on the 80 unknown senders!
        assert len(gateway_http_calls) == 35, f"Expected exact budget cap 35 AI calls, got {len(gateway_http_calls)}"
        assert category_stats["unknown_senders_uncertain"]["ai_calls"] == 35
        assert category_stats["unknown_senders_uncertain"]["processed"] == 35
        assert category_stats["unknown_senders_uncertain"]["deferred_budget"] == 45

        waiting_count = (
            db.query(models.Application)
            .filter(models.Application.current_state == ApplicationState.WAITING_FOR_AI_BUDGET)
            .count()
        )
        assert waiting_count == 45, f"Expected 45 preserved WAITING_FOR_AI_BUDGET apps, got {waiting_count}"

        # Verify Rule 7 real DB dashboard metrics
        metrics = main_mod._compute_filter_metrics(db)
        assert metrics["total_emails_received"] == 1000
        assert metrics["rejected_before_ai"] == 650  # 200+150+120+100+80
        assert metrics["duplicates_ignored"] == 150
        assert metrics["accepted_without_ai"] == 120
        assert metrics["sent_for_ai_classification"] == 35
        assert metrics["ai_requests_used"] == 35
        assert metrics["remaining_daily_ai_budget"] == 0
        assert metrics["emails_waiting_for_ai"] == 45
        assert metrics["ai_requests_avoided"] == 965  # 1000 - 35
        assert metrics["spam_detection_rate"] == 80.0  # (650+150)/1000

        # ==========================================
        # RULE 4 REPLAY TEST: INCREASE BUDGET & REPLAY WAITING EMAILS
        # ==========================================
        settings.AI_DAILY_REQUEST_LIMIT = 100
        replay_res = pipeline_engine.process_pending_budget_applications(db, limit=50)
        assert replay_res["processed"] == 45, f"Expected 45 replayed apps, got {replay_res}"
        assert replay_res["still_waiting_for_ai"] == 0
        assert len(gateway_http_calls) == 80  # 35 + 45 = 80 total

        # ==========================================
        # RULE 5 CACHE ISOLATION ACROSS PIPELINES
        # ==========================================
        # Same uncertain message sent to Hiring vs Sales must NOT share cached decision across pipelines
        calls_before_cache_test = len(gateway_http_calls)
        shared_body = "Hello team, wanted to discuss working together next quarter."
        pipeline_engine.process_inbound_email(
            db=db,
            sender_email="cachetest@independent.org",
            recipient_email="careers@company.test",
            subject="Quick hello",
            body=shared_body,
            message_id="<cache-pipe-a@test.local>",
            enforce_rate_limits=False,
        )
        assert len(gateway_http_calls) == calls_before_cache_test + 1

        # Send identical email to Sales pipeline -> different pipeline_id -> must NOT reuse Hiring cache!
        pipeline_engine.process_inbound_email(
            db=db,
            sender_email="cachetest@independent.org",
            recipient_email="sales@company.test",
            subject="Quick hello",
            body=shared_body,
            message_id="<cache-pipe-b@test.local>",
            enforce_rate_limits=False,
        )
        assert len(gateway_http_calls) == calls_before_cache_test + 2, (
            "Cache leaked across different pipelines!"
        )

        # ==========================================
        # RULE 6 FLOOD / RATE-LIMITING PROTECTION
        # ==========================================
        email_filter.flood_guard.reset()
        orig_sender_rl = settings.RATE_LIMIT_PER_SENDER_PER_MIN
        settings.RATE_LIMIT_PER_SENDER_PER_MIN = 5
        rl_blocked = 0
        calls_before_rl = len(gateway_http_calls)
        for i in range(12):
            r = pipeline_engine.process_inbound_email(
                db=db,
                sender_email="flooder@spamburst.org",
                recipient_email="careers@company.test",
                subject=f"Flood message #{i}",
                body=f"Hi quick question #{i}",
                message_id=f"<flood-{i}@test.local>",
                enforce_rate_limits=True,
            )
            if r.get("status") == "rate_limited":
                rl_blocked += 1
        settings.RATE_LIMIT_PER_SENDER_PER_MIN = orig_sender_rl
        assert rl_blocked == 7, f"Expected 7 rate-limited messages out of 12 (limit 5/min), got {rl_blocked}"
        assert len(gateway_http_calls) - calls_before_rl <= 5

        # ==========================================
        # RULE 4 CIRCUIT BREAKER ON HTTP 429
        # ==========================================
        calls_429 = {"n": 0}

        def quota_429_executor(provider, model, payload, url, headers, timeout):
            calls_429["n"] += 1
            return 429, '{"error": "RESOURCE_EXHAUSTED"}'

        ai_gateway_mod.ai_gateway.set_executor(quota_429_executor)
        ai_gateway_mod.ai_gateway.circuit_cooldown_seconds = 60.0
        settings.AI_DAILY_REQUEST_LIMIT = 200

        gw1 = ai_gateway_mod.ai_gateway.request_json(db, "sys", "usr", tier="fast", operation="cb_test_1")
        assert gw1.budget_exhausted is True
        assert calls_429["n"] == 1

        # Second call immediately after 429 MUST be blocked by circuit breaker (0 HTTP calls!)
        gw2 = ai_gateway_mod.ai_gateway.request_json(db, "sys", "usr", tier="fast", operation="cb_test_2")
        assert gw2.budget_exhausted is True
        assert calls_429["n"] == 1, f"Circuit breaker failed to block repeat call after 429! calls={calls_429['n']}"

        # Print exact verified summary
        print("=" * 72)
        print("1,000-EMAIL ZERO-AI PRE-FILTER & BUDGET PROTECTION VERIFICATION: PASSED")
        print("=" * 72)
        print(f"Elapsed time for 1,000 emails: {elapsed:.2f}s ({1000 / max(elapsed, 0.001):.0f} emails/sec)")
        print("\nCategory Breakdown (1,000 Emails):")
        for cat, st in category_stats.items():
            print(
                f"  - {cat:30s}: total={st['total']:3d} | rejected={st['rejected']:3d} | "
                f"dups={st['duplicates']:3d} | processed={st['processed']:3d} | "
                f"deferred_budget={st['deferred_budget']:2d} | ai_calls={st['ai_calls']:2d}"
            )
        print("\nReal DB Dashboard Metrics Snapshot (after 1,000 emails, daily cap=35):")
        for k in (
            "total_emails_received",
            "rejected_before_ai",
            "duplicates_ignored",
            "accepted_without_ai",
            "sent_for_ai_classification",
            "ai_requests_avoided",
            "ai_requests_used",
            "remaining_daily_ai_budget",
            "emails_waiting_for_ai",
            "spam_detection_rate",
        ):
            print(f"  - {k:30s}: {metrics[k]}")
        print("\nAdditional Production Checks:")
        print(f"  - Budget Replay (45 WAITING_FOR_AI_BUDGET -> replayed): PASSED (processed={replay_res['processed']}, remaining={replay_res['still_waiting_for_ai']})")
        print("  - Per-Pipeline Cache Isolation (Hiring vs Sales):       PASSED")
        print(f"  - Per-Sender Flood Rate Limiting (5/min on 12 burst):   PASSED (blocked={rl_blocked})")
        print("  - Provider HTTP 429 Circuit Breaker Cooldown:           PASSED")
        print("=" * 72)

    finally:
        ai_gateway_mod.ai_gateway.set_executor(None)
        ai_gateway_mod.ai_gateway.reset_circuit_breaker()
        email_filter.flood_guard.reset()
        settings.LLM_PROVIDER = orig_provider
        settings.GEMINI_API_KEY = orig_gemini_key
        settings.AI_DAILY_REQUEST_LIMIT = orig_daily_req
        settings.AI_DAILY_TOKEN_LIMIT = orig_daily_tok
        settings.AI_MONTHLY_BUDGET_CENTS = orig_monthly_cents
        settings.EMAIL_PROVIDER = orig_email_prov
        db.close()
        engine.dispose()
        try:
            os.unlink(db_path)
        except OSError:
            pass


if __name__ == "__main__":
    run_1000_email_simulation()
