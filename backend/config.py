import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE_PATH = BASE_DIR / ".env"


class Settings:
    def __init__(self) -> None:
        self.reload()

    def reload(self) -> None:
        load_dotenv(ENV_FILE_PATH, override=True)

        # Database URL — auto-normalizes Railway/Render/Neon/Supabase postgres:// URLs for psycopg v3
        raw_db_url = os.getenv(
            "DATABASE_URL",
            "postgresql+psycopg://postgres:CHANGE_ME@localhost:5432/agentic_mail",
        ).strip()
        if raw_db_url.startswith("postgres://"):
            raw_db_url = "postgresql+psycopg://" + raw_db_url[len("postgres://") :]
        elif raw_db_url.startswith("postgresql://"):
            raw_db_url = "postgresql+psycopg://" + raw_db_url[len("postgresql://") :]
        self.DATABASE_URL: str = raw_db_url
        self.FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
        self.BACKEND_URL: str = os.getenv("BACKEND_URL", "http://localhost:8000").rstrip("/")
        self.CORS_ORIGINS: list[str] = [
            o.strip().rstrip("/")
            for o in os.getenv(
                "CORS_ORIGINS",
                f"http://localhost:3000,http://127.0.0.1:3000,{self.FRONTEND_URL}",
            ).split(",")
            if o.strip()
        ]

        # Security Secrets (stored in .env / Railway env vars)
        self.APP_SECRET_KEY: str = os.getenv(
            "APP_SECRET_KEY", "change-me-in-backend-env-before-deploying"
        )
        self.WEBHOOK_SECRET: str = os.getenv("WEBHOOK_SECRET", "").strip()
        self.AUTH_TOKEN_TTL_HOURS: int = int(os.getenv("AUTH_TOKEN_TTL_HOURS", "168"))  # 7 days

        # AI / LLM Tiered Configuration (Setback #8)
        self.LLM_PROVIDER: str = os.getenv("LLM_PROVIDER", "auto").lower()
        self.GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY", "")
        self.GEMINI_FAST_MODEL: str = os.getenv("GEMINI_FAST_MODEL", "gemini-2.5-flash")
        self.GEMINI_REASONING_MODEL: str = os.getenv("GEMINI_REASONING_MODEL", "gemini-2.5-pro")

        self.OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY", "")
        self.OPENAI_FAST_MODEL: str = os.getenv("OPENAI_FAST_MODEL", "gpt-4o-mini")
        self.OPENAI_REASONING_MODEL: str = os.getenv("OPENAI_REASONING_MODEL", "gpt-4o")

        # Live IMAP Auto-Inbox Sync
        self.IMAP_HOST: str = os.getenv("IMAP_HOST", "")
        self.IMAP_PORT: int = int(os.getenv("IMAP_PORT", "993"))
        self.IMAP_USER: str = os.getenv("IMAP_USER", "")
        self.IMAP_PASSWORD: str = os.getenv("IMAP_PASSWORD", "")
        self.IMAP_FOLDER: str = os.getenv("IMAP_FOLDER", "INBOX")
        self.IMAP_POLL_SECONDS: int = max(5, int(os.getenv("IMAP_POLL_SECONDS", "15")))
        self.IMAP_ENABLED: bool = os.getenv("IMAP_ENABLED", "auto").lower() in {"true", "1", "yes"} or (
            os.getenv("IMAP_ENABLED", "auto").lower() == "auto"
            and bool(self.IMAP_HOST and self.IMAP_USER and self.IMAP_PASSWORD)
        )

        # Outbound Email Delivery
        self.EMAIL_PROVIDER: str = os.getenv("EMAIL_PROVIDER", "auto").lower()
        self.RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "")
        self.POSTMARK_API_KEY: str = os.getenv("POSTMARK_API_KEY", "")

        self.SMTP_HOST: str = os.getenv("SMTP_HOST", "")
        self.SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
        self.SMTP_USER: str = os.getenv("SMTP_USER", "") or self.IMAP_USER
        self.SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "") or self.IMAP_PASSWORD
        self.SMTP_USE_TLS: bool = os.getenv("SMTP_USE_TLS", "true").lower() == "true"

        default_from = self.SMTP_USER or self.IMAP_USER or "intake@agenticmail.local"
        env_from = os.getenv("EMAIL_FROM_ADDRESS", "").strip()
        self.EMAIL_FROM_ADDRESS: str = (
            env_from if (env_from and env_from != "intake@agenticmail.local") else default_from
        )
        self.EMAIL_FROM_NAME: str = os.getenv("EMAIL_FROM_NAME", "Agentic Mail Assistant")
        default_domain = (
            self.EMAIL_FROM_ADDRESS.split("@")[1]
            if "@" in self.EMAIL_FROM_ADDRESS
            else "agenticmail.local"
        )
        env_domain = os.getenv("INBOUND_DOMAIN", "").strip()
        self.INBOUND_DOMAIN: str = (
            env_domain if (env_domain and env_domain != "agenticmail.local") else default_domain
        )

        # Notifications
        self.SLACK_WEBHOOK_URL: str = os.getenv("SLACK_WEBHOOK_URL", "")
        self.DIGEST_RECIPIENT_EMAIL: str = os.getenv("DIGEST_RECIPIENT_EMAIL", "")

        # Safety & Storage Limits
        self.MAX_AI_OUTBOUND_PER_THREAD: int = int(os.getenv("MAX_AI_OUTBOUND_PER_THREAD", "2"))
        self.MAX_FILE_SIZE: int = int(os.getenv("MAX_FILE_SIZE", str(10 * 1024 * 1024)))
        self.UPLOAD_DIR: Path = BASE_DIR / "uploads" / "resumes"
        self.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

    def active_llm_provider(self) -> str:
        if self.LLM_PROVIDER in {"gemini", "openai", "local"}:
            if self.LLM_PROVIDER == "gemini" and not self.GEMINI_API_KEY:
                return "local"
            if self.LLM_PROVIDER == "openai" and not self.OPENAI_API_KEY:
                return "local"
            return self.LLM_PROVIDER
        if self.GEMINI_API_KEY:
            return "gemini"
        if self.OPENAI_API_KEY:
            return "openai"
        return "local"

    def active_email_provider(self) -> str:
        if self.EMAIL_PROVIDER in {"resend", "postmark", "smtp", "simulated"}:
            if self.EMAIL_PROVIDER == "resend" and not self.RESEND_API_KEY:
                return "simulated"
            if self.EMAIL_PROVIDER == "postmark" and not self.POSTMARK_API_KEY:
                return "simulated"
            if self.EMAIL_PROVIDER == "smtp" and not self.SMTP_HOST:
                return "simulated"
            return self.EMAIL_PROVIDER
        if self.RESEND_API_KEY:
            return "resend"
        if self.POSTMARK_API_KEY:
            return "postmark"
        if self.SMTP_HOST and self.SMTP_USER and self.SMTP_PASSWORD:
            return "smtp"
        return "simulated"

    def save_env_updates(self, updates: dict[str, str]) -> None:
        """Persist configuration updates cleanly to backend/.env (gitignored) and reload settings."""
        existing_lines: list[str] = []
        if ENV_FILE_PATH.exists():
            existing_lines = ENV_FILE_PATH.read_text(encoding="utf-8").splitlines()

        remaining = dict(updates)
        new_lines: list[str] = []
        for line in existing_lines:
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                new_lines.append(line)
                continue
            key = stripped.split("=", 1)[0].strip()
            if key in remaining:
                new_lines.append(f"{key}={remaining.pop(key)}")
            else:
                new_lines.append(line)

        for key, val in remaining.items():
            new_lines.append(f"{key}={val}")

        ENV_FILE_PATH.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
        self.reload()


settings = Settings()
