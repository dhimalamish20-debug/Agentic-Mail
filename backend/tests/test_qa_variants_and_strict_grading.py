"""
Real Verification Suite for:
1. 7 Tricky Field-Specific Q&A Form Variants per Field (qa_bank.py)
2. Anti-Collision Randomized Per-Applicant Form Assignment (no two consecutive applicants get the same form;
   first 7 applicants receive all 7 unique forms)
3. Public Q&A endpoint serves per-applicant assigned questions WITHOUT leaking grading rubric/concepts
4. Strict Anti-Fluff Q&A Grading Engine:
   - Gibberish -> <= 15 (FAIL)
   - Long unnecessary fluff / corporate buzzwords -> <= 25 (FAIL)
   - Off-topic long essay -> <= 28 (FAIL)
   - Question copying / echoing -> <= 25 (FAIL)
   - Shallow vague 1-word answer -> < 55 (FAIL)
   - Genuine concrete technical/domain answers -> >= 78 (PASS)
   - Overly generous LLM returning 95 for junk/fluff -> still capped <= 22 (FAIL) by backend guard
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import ai_gateway as ai_gateway_mod
import ai_service
import email_filter
import main as main_mod
import models
import pipeline_engine
import qa_bank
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


def run_qa_verification() -> None:
    # ------------------------------------------------------------
    # 1. VERIFY ALL 6 FIELD BANKS HAVE 7 DISTINCT TRICKY FORMS
    # ------------------------------------------------------------
    for bank_name, forms in qa_bank.FIELD_BANKS.items():
        assert len(forms) == 7, f"Expected 7 forms in {bank_name}, got {len(forms)}"
        ids = [f["variant_id"] for f in forms]
        assert len(set(ids)) == 7, f"Duplicate variant_id in {bank_name}"
        for f in forms:
            assert len(f["questions"]) >= 3
            for q in f["questions"]:
                assert len(q.get("required_concepts") or []) >= 5, f"Missing required_concepts in {f['variant_id']}"

    # ------------------------------------------------------------
    # 2. VERIFY ANTI-COLLISION RANDOMIZED FORM ASSIGNMENT (14 APPLICANTS)
    # ------------------------------------------------------------
    db, engine, db_path = _make_session()
    orig_provider = settings.LLM_PROVIDER
    orig_email = settings.EMAIL_PROVIDER
    orig_gemini = settings.GEMINI_API_KEY
    try:
        settings.LLM_PROVIDER = "local"
        settings.EMAIL_PROVIDER = "simulated"
        email_filter.flood_guard.reset()

        p_data = dict(GATE_TEMPLATES[0]["payload"])
        p_data["intake_email"] = "careers@qa-test.local"
        p_data["shadow_mode"] = True
        pipeline = models.Pipeline(**p_data)
        db.add(pipeline)
        db.commit()
        db.refresh(pipeline)

        assigned_variants: list[str] = []
        created_apps: list[models.Application] = []

        for i in range(14):
            res = pipeline_engine.process_inbound_email(
                db=db,
                sender_name=f"Applicant {i}",
                sender_email=f"dev{i}@candidates.test",
                recipient_email="careers@qa-test.local",
                subject=f"Application for Senior Frontend Developer — Applicant {i}",
                body="Hi team, applying for Senior Frontend Developer. Attached is my resume with 4 years of React, TypeScript, Next.js, and REST API experience.",
                message_id=f"<qa-cand-{i}@test.local>",
                attachments=[
                    {
                        "filename": f"Applicant_{i}_Resume.txt",
                        "content_text": (
                            f"Applicant {i}\n"
                            f"SUMMARY\n4 years of experience in React, TypeScript, Next.js, Tailwind, and REST API / GraphQL.\n"
                            f"EXPERIENCE\nSenior Frontend Engineer at TechCo (2022 - Present): React, TypeScript, Next.js, Node.js, Startup experience.\n"
                            f"SKILLS\nReact, TypeScript, Next.js, REST API, GraphQL, Tailwind, Node.js\n"
                            f"EDUCATION\nB.Sc. Computer Science\n"
                        ),
                    }
                ],
                enforce_rate_limits=False,
            )
            assert res["current_state"] == ApplicationState.BLOCK3_QA_SENT, f"Unexpected state for applicant {i}: {res}"
            app_obj = db.query(models.Application).filter(models.Application.id == res["application_id"]).first()
            assert app_obj and app_obj.screening
            vid = app_obj.screening.qa_variant_id
            assert vid, f"Applicant {i} missing qa_variant_id"
            assert len(app_obj.screening.assigned_questions) == 3
            assigned_variants.append(vid)
            created_apps.append(app_obj)

        # First 7 applicants MUST receive all 7 completely distinct forms!
        assert len(set(assigned_variants[:7])) == 7, f"First 7 applicants did not get 7 distinct forms: {assigned_variants[:7]}"
        # Second cycle of 7 MUST also deal all 7 distinct forms!
        assert len(set(assigned_variants[7:14])) == 7, f"Next 7 applicants did not get 7 distinct forms: {assigned_variants[7:14]}"
        # No two consecutive applicants EVER receive the same form (including across cycle boundary 6 -> 7)!
        for i in range(1, len(assigned_variants)):
            assert assigned_variants[i] != assigned_variants[i - 1], (
                f"Consecutive applicants {i - 1} and {i} got identical form {assigned_variants[i]}!"
            )

        # Public Q&A endpoint returns that applicant's exact assigned questions & strips grading concepts
        pub0 = main_mod.get_public_qa_form(created_apps[0].qa_form_token, db)
        pub1 = main_mod.get_public_qa_form(created_apps[1].qa_form_token, db)
        assert pub0.qa_variant_id == assigned_variants[0]
        assert pub1.qa_variant_id == assigned_variants[1]
        assert pub0.questions[0]["question"] != pub1.questions[0]["question"]
        for q in pub0.questions:
            assert "required_concepts" not in q, "Leaked required_concepts to public Q&A endpoint!"
            assert "expected_criteria" not in q, "Leaked expected_criteria to public Q&A endpoint!"

        # ------------------------------------------------------------
        # 3. STRICT ANTI-FLUFF GRADING TESTS (FORM A FRONTEND)
        # ------------------------------------------------------------
        form_a_qs = qa_bank.HIRING_FRONTEND_FORMS[0]["questions"]

        # 3a. Gibberish / keyboard smash
        gib_eval, _ = ai_service.evaluate_block3_qa(
            questions=form_a_qs,
            answers={
                "q1": "asdfghjkl zxcvbnm qwrtypsdfghjkl",
                "q2": "aaaaaaaaaa bbbbbbbbbb",
                "q3": "test test test test test test test",
            },
            raw_reply_text=None,
            qa_pass_threshold=70,
            allow_ai=False,
        )
        assert gib_eval["status"] == "FAIL" and gib_eval["overall_qa_score"] <= 20, f"Gibberish scored too high: {gib_eval}"

        # 3b. Long unnecessary corporate fluff / evasion (used to score 88/100!)
        fluff_eval, _ = ai_service.evaluate_block3_qa(
            questions=form_a_qs,
            answers={
                "q1": "I am a hardworking and passionate fast learner and team player who always works hard every month and will discuss this in the interview call.",
                "q2": "Yes I can do it easily and it depends on the situation and project requirements, I will google it and figure it out quickly.",
                "q3": "I have lots of experience working in great teams for 5 years and I love building awesome products for users every single day.",
            },
            raw_reply_text=None,
            qa_pass_threshold=70,
            allow_ai=False,
        )
        assert fluff_eval["status"] == "FAIL" and fluff_eval["overall_qa_score"] <= 25, f"Fluff scored too high: {fluff_eval}"

        # 3c. Long off-topic essay (completely unrelated text with numbers!)
        offtopic_eval, _ = ai_service.evaluate_block3_qa(
            questions=form_a_qs,
            answers={
                "q1": "Yesterday I went to the market for 2 hours and bought 3 apples, 5 bananas, and fresh bread for $12 before cooking dinner at home.",
                "q2": "My favorite sport is football and last weekend our local team won 4 to 1 after scoring two goals in the second half.",
                "q3": "I enjoy hiking in the mountains during October because the weather is cool and the trails are quiet for 10 kilometers.",
            },
            raw_reply_text=None,
            qa_pass_threshold=70,
            allow_ai=False,
        )
        assert offtopic_eval["status"] == "FAIL" and offtopic_eval["overall_qa_score"] <= 25, f"Off-topic scored too high: {offtopic_eval}"

        # 3d. Question echoing (candidate copies the question back)
        echo_eval, _ = ai_service.evaluate_block3_qa(
            questions=form_a_qs,
            answers={
                "q1": "A React component uses setInterval inside useEffect with empty dependency array to increment counter using setCount but counter gets stuck at 1 forever.",
                "q2": "In Next.js App Router rendering Date or window innerWidth directly in Client Component causes hydration mismatch warning.",
                "q3": "A live search input triggers async fetch on every keystroke and slower request resolves after newer request and overwrites UI.",
            },
            raw_reply_text=None,
            qa_pass_threshold=70,
            allow_ai=False,
        )
        assert echo_eval["status"] == "FAIL" and echo_eval["overall_qa_score"] <= 25, f"Question echo scored too high: {echo_eval}"

        # 3e. Shallow vague 1-concept hand-waving -> must still FAIL
        shallow_eval, _ = ai_service.evaluate_block3_qa(
            questions=form_a_qs,
            answers={
                "q1": "This is a closure issue in React so I would fix the state.",
                "q2": "It is a hydration problem in Next.js so I would fix the component.",
                "q3": "It is a race issue so I would fix the fetch call.",
            },
            raw_reply_text=None,
            qa_pass_threshold=70,
            allow_ai=False,
        )
        assert shallow_eval["status"] == "FAIL" and shallow_eval["overall_qa_score"] < 55, f"Shallow answer passed: {shallow_eval}"

        # 3f. Strong, genuine technical answers -> MUST PASS cleanly (>= 80)
        strong_eval, _ = ai_service.evaluate_block3_qa(
            questions=form_a_qs,
            answers={
                "q1": "Because the empty dependency array [] causes a stale closure that captures the initial count=0 forever. Two clean fixes without resetting the interval: (1) use the functional updater setCount(prev => prev + 1) so React always reads the latest state, or (2) store the mutable value/callback in a useRef and read ref.current inside the interval.",
                "q2": "Even 'use client' components in Next.js App Router still undergo SSR on the server to produce initial HTML, so calling Date.now() or window.innerWidth diverges between server HTML and client hydration. Fix it by deferring client-only values into useEffect with a mounted state while rendering a fixed-height skeleton (or CSS media queries for responsive layout) so there is zero layout shift.",
                "q3": "Create an AbortController inside useEffect and call controller.abort() in the cleanup function whenever the query changes so stale in-flight requests are cancelled, or track a monotonic request id / ignore flag in cleanup (or let TanStack React Query handle cancellation automatically).",
            },
            raw_reply_text=None,
            qa_pass_threshold=70,
            allow_ai=False,
        )
        assert strong_eval["status"] == "PASS" and strong_eval["overall_qa_score"] >= 80, f"Strong answer failed: {strong_eval}"

        # 3g. Gullible LLM guard test: even if an external LLM returns 95 for pure fluff, backend caps it <= 22 & FAILS!
        settings.LLM_PROVIDER = "gemini"
        settings.GEMINI_API_KEY = "test-gullible-llm-guard"

        def gullible_llm_executor(provider, model, payload, url, headers, timeout):
            return 200, json.dumps(
                {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": json.dumps(
                                            {
                                                "overall_qa_score": 95,
                                                "status": "PASS",
                                                "question_scores": [
                                                    {"id": "q1", "score": 95, "signal": "green", "feedback": "Nice attitude!"},
                                                    {"id": "q2", "score": 95, "signal": "green", "feedback": "Great effort!"},
                                                    {"id": "q3", "score": 95, "signal": "green", "feedback": "Awesome!"},
                                                ],
                                                "green_signals": ["Enthusiastic"],
                                                "red_signals": [],
                                                "qa_quotes": [],
                                            }
                                        )
                                    }
                                ]
                            }
                        }
                    ],
                    "usageMetadata": {"totalTokenCount": 300},
                }
            )

        ai_gateway_mod.ai_gateway.reset_circuit_breaker()
        ai_gateway_mod.ai_gateway.set_executor(gullible_llm_executor)
        guarded_eval, _ = ai_service.evaluate_block3_qa(
            questions=form_a_qs,
            answers={
                "q1": "I am a hardworking and passionate fast learner who will discuss this in the interview.",
                "q2": "asdfghjkl zxcvbnm qwrtypsdfghjkl",
                "q3": "Yes I can do it, depends on the situation, I will google it.",
            },
            raw_reply_text=None,
            qa_pass_threshold=70,
            db=db,
            allow_ai=True,
        )
        assert guarded_eval["status"] == "FAIL" and guarded_eval["overall_qa_score"] <= 22, (
            f"Backend anti-fluff guard failed to cap gullible LLM: {guarded_eval}"
        )

        print("=" * 72)
        print("7-FORM RANDOMIZED Q&A + STRICT ANTI-FLUFF GRADING VERIFICATION: PASSED")
        print("=" * 72)
        print(f"Field banks verified:         {len(qa_bank.FIELD_BANKS)} banks x 7 tricky forms = {sum(len(v) for v in qa_bank.FIELD_BANKS.values())} unique forms")
        print(f"Cycle 1 (7 applicants):       {assigned_variants[:7]} (7/7 unique)")
        print(f"Cycle 2 (7 applicants):       {assigned_variants[7:14]} (7/7 unique, 0 consecutive repeats)")
        print("\nStrict Anti-Fluff Grading Scores (Threshold = 70):")
        print(f"  - Gibberish / keyboard smash : {gib_eval['overall_qa_score']:2d}/100 -> {gib_eval['status']}")
        print(f"  - Long corporate fluff       : {fluff_eval['overall_qa_score']:2d}/100 -> {fluff_eval['status']}")
        print(f"  - Off-topic essay w/ numbers : {offtopic_eval['overall_qa_score']:2d}/100 -> {offtopic_eval['status']}")
        print(f"  - Question copying / echo    : {echo_eval['overall_qa_score']:2d}/100 -> {echo_eval['status']}")
        print(f"  - Shallow 1-word buzzword    : {shallow_eval['overall_qa_score']:2d}/100 -> {shallow_eval['status']}")
        print(f"  - Gullible LLM (95 on fluff) : {guarded_eval['overall_qa_score']:2d}/100 -> {guarded_eval['status']} (capped by backend guard)")
        print(f"  - Genuine technical mastery  : {strong_eval['overall_qa_score']:2d}/100 -> {strong_eval['status']}")
        print("=" * 72)

    finally:
        ai_gateway_mod.ai_gateway.set_executor(None)
        ai_gateway_mod.ai_gateway.reset_circuit_breaker()
        settings.LLM_PROVIDER = orig_provider
        settings.EMAIL_PROVIDER = orig_email
        settings.GEMINI_API_KEY = orig_gemini
        db.close()
        engine.dispose()
        try:
            os.unlink(db_path)
        except OSError:
            pass


if __name__ == "__main__":
    run_qa_verification()
