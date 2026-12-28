"""
Ready-Made Gate Templates (Blueprint Page 5, Value Add #1):
1-click starter templates for Job Applications, Client/Sales Inquiries,
Vendor Pitches, and Partnerships so a company goes live in 3 minutes.
"""

GATE_TEMPLATES: list[dict] = [
    {
        "template_id": "job_senior_react",
        "label": "Job Applications — Senior Frontend / React",
        "tagline": "Screens resumes for React/TypeScript experience, auto-chases missing CVs, and runs a 4-question async screen.",
        "category": "hiring",
        "payload": {
            "name": "Senior Frontend Developer Hiring",
            "category": "hiring",
            "description": "Automated 3-block screening for Senior React / Next.js engineering applicants.",
            "intake_email": "careers@agenticmail.local",
            "trigger_keywords": ["frontend", "react", "next.js", "developer", "engineer", "application", "resume", "cv"],
            "require_document": True,
            "required_doc_type": "CV / Resume (PDF or DOCX)",
            "allow_portfolio_link": True,
            "block2_criteria": {
                "must_haves": ["React", "TypeScript", "REST API or GraphQL"],
                "nice_to_haves": ["Next.js", "Tailwind", "Startup experience", "Open-source portfolio", "Node.js"],
                "deal_breakers": ["No programming experience", "Requires visa sponsorship we cannot offer"],
                "minimum_experience_years": 2,
                "education_requirements": "Computer Science degree or equivalent production engineering experience",
                "pass_threshold": 75,
                "borderline_threshold": 60,
                "blind_screening": False,
            },
            "block3_questions": [
                {
                    "id": "q1",
                    "question": "What is your earliest start date and current notice period?",
                    "expected_criteria": "Available within 0 to 60 days or immediate availability",
                },
                {
                    "id": "q2",
                    "question": "What is your target annual compensation / monthly rate expectation?",
                    "expected_criteria": "Clear, reasonable compensation expectation within engineering range",
                },
                {
                    "id": "q3",
                    "question": "Describe one complex React/Next.js performance or architecture problem you personally solved.",
                    "expected_criteria": "Concrete technical ownership, measurable outcome, specific React/Next.js depth",
                },
                {
                    "id": "q4",
                    "question": "Why does this role and our team excite you?",
                    "expected_criteria": "Genuine interest and thoughtful motivation beyond a generic copy-paste",
                },
            ],
            "qa_pass_threshold": 65,
            "approval_email_subject": "Interview Invitation — {pipeline_name}",
            "approval_email_template": (
                "Hi {sender_name},\n\n"
                "Thank you for applying for {pipeline_name} and taking the time to share your background and Q&A responses. "
                "Our team was impressed with your experience and would love to invite you to a 30-minute technical conversation.\n\n"
                "{calendar_section}"
                "Looking forward to speaking with you soon!\n\n"
                "Best regards,\n"
                "Hiring Team"
            ),
            "rejection_email_template": (
                "Hi {sender_name},\n\n"
                "Thank you for your interest in {pipeline_name}. After carefully reviewing your application against our current role requirements, "
                "we won't be moving forward at this stage.\n\n"
                "We appreciate your time and wish you the very best in your search.\n\n"
                "Best regards,\n"
                "Hiring Team"
            ),
            "calendar_booking_link": "https://cal.com/company/30min-interview",
            "shadow_mode": False,
            "auto_reject_fails": False,
            "data_retention_days": 90,
        },
    },
    {
        "template_id": "client_sales_inquiry",
        "label": "Client / Sales Inquiries — Inbound Leads",
        "tagline": "Qualifies project briefs, checks budget & timeline fit, and books discovery calls automatically on approval.",
        "category": "client",
        "payload": {
            "name": "Client & Enterprise Project Inquiries",
            "category": "client",
            "description": "Screens inbound client inquiries for scope clarity, budget fit, and timeline readiness.",
            "intake_email": "sales@agenticmail.local",
            "trigger_keywords": ["project", "proposal", "quote", "inquiry", "build", "agency", "client", "budget"],
            "require_document": True,
            "required_doc_type": "Project Brief / RFP (PDF or DOCX)",
            "allow_portfolio_link": True,
            "block2_criteria": {
                "must_haves": ["Project scope", "Timeline", "Target platform or deliverable"],
                "nice_to_haves": ["Defined budget", "Enterprise", "Long-term retainer", "Technical architecture"],
                "deal_breakers": ["Unpaid spec work", "Crypto scam", "Budget under $1,000"],
                "minimum_experience_years": 0,
                "education_requirements": "",
                "pass_threshold": 70,
                "borderline_threshold": 55,
                "blind_screening": False,
            },
            "block3_questions": [
                {
                    "id": "q1",
                    "question": "What is your estimated budget range for this engagement?",
                    "expected_criteria": "Realistic commercial budget stated clearly",
                },
                {
                    "id": "q2",
                    "question": "What is your target launch deadline or key milestone date?",
                    "expected_criteria": "Clear timeline with realistic delivery window",
                },
                {
                    "id": "q3",
                    "question": "Who is the key decision-maker on your side and what does success look like 90 days post-launch?",
                    "expected_criteria": "Clear stakeholder alignment and measurable business goal",
                },
            ],
            "qa_pass_threshold": 65,
            "approval_email_subject": "Let's schedule your discovery call — {pipeline_name}",
            "approval_email_template": (
                "Hi {sender_name},\n\n"
                "Thanks for sharing your project brief and additional details! Your initiative looks like a great fit for our team, "
                "and we'd love to walk through approach, timeline, and pricing together.\n\n"
                "{calendar_section}"
                "Warm regards,\n"
                "Client Partnerships Team"
            ),
            "rejection_email_template": (
                "Hi {sender_name},\n\n"
                "Thank you for reaching out to us. Based on our current project focus and capacity, we aren't the right fit for this engagement right now.\n\n"
                "Wishing your team great success with the launch.\n\n"
                "Best regards,\n"
                "Client Partnerships Team"
            ),
            "calendar_booking_link": "https://cal.com/company/client-discovery",
            "shadow_mode": True,
            "auto_reject_fails": False,
            "data_retention_days": 90,
        },
    },
    {
        "template_id": "vendor_pitch_filter",
        "label": "Vendor Pitches — B2B SaaS & Services",
        "tagline": "Filters unsolicited vendor pitches for security compliance, clear pricing, and concrete ROI before bothering leadership.",
        "category": "vendor",
        "payload": {
            "name": "Vendor & Tooling Evaluation Desk",
            "category": "vendor",
            "description": "Screens inbound B2B vendor decks and proposals for compliance, ROI, and transparent pricing.",
            "intake_email": "vendors@agenticmail.local",
            "trigger_keywords": ["vendor", "demo", "saas", "pricing", "deck", "enterprise plan", "procurement"],
            "require_document": True,
            "required_doc_type": "Product Deck / Pricing Sheet (PDF)",
            "allow_portfolio_link": True,
            "block2_criteria": {
                "must_haves": ["Pricing", "Security or SOC2", "Case study or ROI"],
                "nice_to_haves": ["API integration", "SSO", "Free pilot", "GDPR compliant"],
                "deal_breakers": ["No pricing transparency", "Multi-year lock-in only", "Cold spam"],
                "minimum_experience_years": 0,
                "education_requirements": "",
                "pass_threshold": 75,
                "borderline_threshold": 60,
                "blind_screening": False,
            },
            "block3_questions": [
                {
                    "id": "q1",
                    "question": "What is your transparent annual pricing for a 25-seat team and do you offer a 14-day pilot?",
                    "expected_criteria": "Direct pricing numbers and pilot availability",
                },
                {
                    "id": "q2",
                    "question": "Are you SOC 2 Type II or ISO 27001 certified, and do you support zero-data-retention?",
                    "expected_criteria": "Concrete security and privacy compliance details",
                },
                {
                    "id": "q3",
                    "question": "Name one comparable customer and the measurable result they achieved in 60 days.",
                    "expected_criteria": "Specific, verifiable customer outcome",
                },
            ],
            "qa_pass_threshold": 65,
            "approval_email_subject": "Vendor Demo Request — {pipeline_name}",
            "approval_email_template": (
                "Hi {sender_name},\n\n"
                "Thanks for sending over your overview and answering our procurement questions. "
                "We'd like to schedule a focused 20-minute product walkthrough.\n\n"
                "{calendar_section}"
                "Best,\n"
                "Operations & Procurement"
            ),
            "rejection_email_template": (
                "Hi {sender_name},\n\n"
                "Thank you for sharing information about your product. We are not evaluating new tools in this category at the moment, "
                "but we will keep your details on file.\n\n"
                "Best regards,\n"
                "Operations Team"
            ),
            "calendar_booking_link": "https://cal.com/company/vendor-review",
            "shadow_mode": True,
            "auto_reject_fails": False,
            "data_retention_days": 60,
        },
    },
    {
        "template_id": "strategic_partnerships",
        "label": "Agency & Strategic Partnerships",
        "tagline": "Evaluates co-marketing, reseller, and ecosystem partnership proposals with mutual value verification.",
        "category": "partnership",
        "payload": {
            "name": "Strategic & Agency Partnerships",
            "category": "partnership",
            "description": "Screens inbound partnership proposals for audience overlap, shared goals, and execution readiness.",
            "intake_email": "partners@agenticmail.local",
            "trigger_keywords": ["partnership", "partner", "co-marketing", "affiliate", "reseller", "collaboration", "integration"],
            "require_document": True,
            "required_doc_type": "Partnership Proposal / Media Kit (PDF or DOCX)",
            "allow_portfolio_link": True,
            "block2_criteria": {
                "must_haves": ["Audience or distribution", "Partnership model", "Mutual value"],
                "nice_to_haves": ["Case studies", "API integration", "Co-selling", "Enterprise clients"],
                "deal_breakers": ["Link exchange spam", "Paid guest post", "Unrelated industry"],
                "minimum_experience_years": 0,
                "education_requirements": "",
                "pass_threshold": 72,
                "borderline_threshold": 58,
                "blind_screening": False,
            },
            "block3_questions": [
                {
                    "id": "q1",
                    "question": "What specific partnership model are you proposing (co-marketing, referral, integration, or reseller)?",
                    "expected_criteria": "Clear concrete model with mutual deliverables",
                },
                {
                    "id": "q2",
                    "question": "What is the size and profile of your active customer base or audience?",
                    "expected_criteria": "Relevant, quantified audience matching B2B/tech decision makers",
                },
                {
                    "id": "q3",
                    "question": "What would a fast 30-day pilot collaboration look like?",
                    "expected_criteria": "Actionable low-friction pilot proposal",
                },
            ],
            "qa_pass_threshold": 65,
            "approval_email_subject": "Let's explore a partnership — {pipeline_name}",
            "approval_email_template": (
                "Hi {sender_name},\n\n"
                "We loved reviewing your partnership proposal and pilot idea! Let's hop on a quick call to align on next steps.\n\n"
                "{calendar_section}"
                "Cheers,\n"
                "Partnerships Team"
            ),
            "rejection_email_template": (
                "Hi {sender_name},\n\n"
                "Thanks for reaching out with your partnership idea. While we appreciate the proposal, we're prioritizing other initiatives this quarter.\n\n"
                "Best regards,\n"
                "Partnerships Team"
            ),
            "calendar_booking_link": "https://cal.com/company/partnerships-intro",
            "shadow_mode": False,
            "auto_reject_fails": False,
            "data_retention_days": 90,
        },
    },
]
