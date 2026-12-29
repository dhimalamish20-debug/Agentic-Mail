import base64
import hashlib
import hmac
import logging
import os
import secrets
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse
from dotenv import load_dotenv

logger = logging.getLogger("agentic_mail.config")

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE_PATH = BASE_DIR / ".env"

PERSISTABLE_SETTING_KEYS = {
    "LLM_PROVIDER",
    "GEMINI_API_KEY",
    "OPENAI_API_KEY",
    "SLACK_WEBHOOK_URL",
    "WEBHOOK_SECRET",
    "IMAP_ENABLED",
    "IMAP_HOST",
    "IMAP_PORT",
    "IMAP_USER",
    "IMAP_PASSWORD",
    "IMAP_POLL_SECONDS",
    "EMAIL_PROVIDER",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "SMTP_USE_TLS",
    "EMAIL_FROM_ADDRESS",
    "EMAIL_FROM_NAME",
    "INBOUND_DOMAIN",
    "RESEND_API_KEY",
    "POSTMARK_API_KEY",
    "BREVO_API_KEY",
    "AI_DAILY_REQUEST_LIMIT",
    "AI_DAILY_TOKEN_LIMIT",
    "AI_MONTHLY_BUDGET_CENTS",
    "FILTER_REJECT_THRESHOLD",
    "FILTER_AUTO_ACCEPT_THRESHOLD",
}


def _derive_stream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
    out = bytearray()
    counter = 0
    while len(out) < length:
        block = hashlib.sha256(enc_key + nonce + counter.to_bytes(4, "big")).digest()
        out.extend(block)
        counter += 1
    return bytes(out[:length])


def encrypt_setting_value(plaintext: str, secret_key: str) -> str:
    """Authenticated encryption (SHA-256 stream + Encrypt-then-MAC HMAC-SHA256) with random nonce."""
    enc_key = hashlib.sha256(f"enc:{secret_key}".encode("utf-8")).digest()
    mac_key = hashlib.sha256(f"mac:{secret_key}".encode("utf-8")).digest()
    nonce = secrets.token_bytes(16)
    pt_bytes = plaintext.encode("utf-8")
    stream = _derive_stream(enc_key, nonce, len(pt_bytes))
    ct_bytes = bytes(a ^ b for a, b in zip(pt_bytes, stream))
    tag = hmac.new(mac_key, nonce + ct_bytes, hashlib.sha256).digest()
    blob = base64.urlsafe_b64encode(nonce + tag + ct_bytes).decode("ascii")
    return f"v1:{blob}"


def decrypt_setting_value(stored: str, secret_key: str) -> str | None:
    try:
        if not stored.startswith("v1:"):
            return None
        raw = base64.urlsafe_b64decode(stored[3:].encode("ascii"))
        if len(raw) < 48:
            return None
        nonce, tag, ct_bytes = raw[:16], raw[16:48], raw[48:]
        enc_key = hashlib.sha256(f"enc:{secret_key}".encode("utf-8")).digest()
        mac_key = hashlib.sha256(f"mac:{secret_key}".encode("utf-8")).digest()
        expected_tag = hmac.new(mac_key, nonce + ct_bytes, hashlib.sha256).digest()
        if not hmac.compare_digest(tag, expected_tag):
            return None
        stream = _derive_stream(enc_key, nonce, len(ct_bytes))
        pt_bytes = bytes(a ^ b for a, b in zip(ct_bytes, stream))
        return pt_bytes.decode("utf-8")
    except Exception:
        return None

INSECURE_SECRET_PLACEHOLDERS = {
    "",
    "change-me-in-backend-env-before-deploying",
    "replace-with-a-long-random-secret",
    "change-this-to-a-long-random-secret",
    "agentic-mail-dev-secret-change-in-production",
}

DEFAULT_VERCEL_FRONTEND = "https://agentic-mail-ashy.vercel.app"
DEFAULT_DEV_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"]


def normalize_database_url(raw_url: str) -> str:
    """
    Normalizes Render / Railway / Supabase / Neon PostgreSQL URLs for SQLAlchemy + psycopg v3.
    - Converts postgres:// and postgresql:// -> postgresql+psycopg://
    - Adds sslmode=require automatically for external Render PostgreSQL hostnames (*.render.com)
      if sslmode is not already present.
    """
    url = (raw_url or "").strip()
    if not url:
        return ""

    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host.endswith((".render.com", ".supabase.co", ".pooler.supabase.com", ".neon.tech")):
        query_params = dict(parse_qsl(parsed.query, keep_blank_values=True))
        if "sslmode" not in query_params:
            query_params["sslmode"] = "require"
            url = urlunparse(parsed._replace(query=urlencode(query_params)))

    return url


def redact_database_url(url: str) -> str:
    """Returns a safe log representation of DATABASE_URL with password stripped."""
    if not url:
        return "<unset>"
    try:
        parsed = urlparse(url)
        host = parsed.hostname or "unknown-host"
        port = f":{parsed.port}" if parsed.port else ""
        db = parsed.path or ""
        return f"{parsed.scheme}://{host}{port}{db}"
    except Exception:
        return "<invalid-database-url>"


class Settings:
    def __init__(self) -> None:
        self.reload()

    def reload(self) -> None:
        # Production environment variables (Render, Railway, etc.) ALWAYS take priority.
        # Only load local backend/.env in non-production environments (and never override explicit OS env vars).
        is_cloud_prod = bool(
            os.getenv("RENDER")
            or os.getenv("RAILWAY_ENVIRONMENT")
            or os.getenv("ENVIRONMENT", "").strip().lower() == "production"
        )
        if not is_cloud_prod and ENV_FILE_PATH.exists():
            load_dotenv(ENV_FILE_PATH, override=False)

        self.ENVIRONMENT: str = os.getenv(
            "ENVIRONMENT",
            "production" if is_cloud_prod else "development",
        ).strip().lower()
        self.IS_PRODUCTION: bool = self.ENVIRONMENT == "production" or bool(os.getenv("RENDER"))

        # Database URL — NEVER silently fall back to localhost in production
        raw_db_url = os.getenv("DATABASE_URL", "").strip()
        if not raw_db_url:
            if self.IS_PRODUCTION:
                raise RuntimeError(
                    "DATABASE_URL environment variable is required in production. "
                    "Attach a Render PostgreSQL database and set DATABASE_URL in Render Environment Variables."
                )
            # Local development fallback only
            raw_db_url = "postgresql+psycopg://postgres:CHANGE_ME@localhost:5432/agentic_mail"

        self.DATABASE_URL: str = normalize_database_url(raw_db_url)
        if self.IS_PRODUCTION:
            parsed_host = (urlparse(self.DATABASE_URL).hostname or "").lower()
            if parsed_host in {"localhost", "127.0.0.1", "::1"}:
                raise RuntimeError(
                    "DATABASE_URL points to localhost in production. "
                    "Configure Render's PostgreSQL Internal/External Database URL in DATABASE_URL."
                )

        # Public URLs (Render automatically provides RENDER_EXTERNAL_URL)
        self.FRONTEND_URL: str = os.getenv(
            "FRONTEND_URL",
            DEFAULT_VERCEL_FRONTEND if self.IS_PRODUCTION else "http://localhost:3000",
        ).strip().rstrip("/")
        self.BACKEND_URL: str = (
            os.getenv("BACKEND_URL")
            or os.getenv("RENDER_EXTERNAL_URL")
            or "http://localhost:8000"
        ).strip().rstrip("/")

        # Strict CORS allowlist (never '*' in production)
        cors_env = os.getenv("CORS_ORIGINS", "").strip()
        origins: list[str] = []
        if cors_env:
            for item in cors_env.split(","):
                cleaned = item.strip().rstrip("/")
                if cleaned and cleaned != "*":
                    origins.append(cleaned)
        else:
            origins.extend([DEFAULT_VERCEL_FRONTEND, *DEFAULT_DEV_ORIGINS])

        if self.FRONTEND_URL and self.FRONTEND_URL != "*":
            origins.append(self.FRONTEND_URL)
        if not self.IS_PRODUCTION:
            origins.extend(DEFAULT_DEV_ORIGINS)
        if DEFAULT_VERCEL_FRONTEND not in origins:
            origins.append(DEFAULT_VERCEL_FRONTEND)

        # Deduplicate while preserving order
        self.CORS_ORIGINS: list[str] = list(dict.fromkeys(origins))

        # Security Secrets — fail fast in production if missing or placeholder
        self.APP_SECRET_KEY: str = os.getenv("APP_SECRET_KEY", "").strip()
        if self.IS_PRODUCTION and (
            self.APP_SECRET_KEY in INSECURE_SECRET_PLACEHOLDERS or len(self.APP_SECRET_KEY) < 24
        ):
            raise RuntimeError(
                "APP_SECRET_KEY must be set to a strong random secret (at least 24 characters) "
                "in production environment variables."
            )
        if not self.APP_SECRET_KEY:
            self.APP_SECRET_KEY = "local-dev-only-secret-key-do-not-use-in-prod"

        self.WEBHOOK_SECRET: str = os.getenv("WEBHOOK_SECRET", "").strip()
        self.AUTH_TOKEN_TTL_HOURS: int = int(os.getenv("AUTH_TOKEN_TTL_HOURS", "168"))  # 7 days

        # AI / LLM Tiered Configuration (Setback #8)
        self.LLM_PROVIDER: str = os.getenv("LLM_PROVIDER", "auto").strip().lower()
        self.GEMINI_API_KEY: str = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY", "")).strip()
        self.GEMINI_FAST_MODEL: str = os.getenv("GEMINI_FAST_MODEL", "gemini-2.5-flash").strip()
        self.GEMINI_REASONING_MODEL: str = os.getenv("GEMINI_REASONING_MODEL", "gemini-2.5-pro").strip()

        self.OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY", "").strip()
        self.OPENAI_FAST_MODEL: str = os.getenv("OPENAI_FAST_MODEL", "gpt-4o-mini").strip()
        self.OPENAI_REASONING_MODEL: str = os.getenv("OPENAI_REASONING_MODEL", "gpt-4o").strip()

        # Live IMAP Auto-Inbox Sync (optional — missing credentials never crash startup)
        self.IMAP_HOST: str = os.getenv("IMAP_HOST", "").strip()
        self.IMAP_PORT: int = int(os.getenv("IMAP_PORT", "993"))
        self.IMAP_USER: str = os.getenv("IMAP_USER", "").strip()
        self.IMAP_PASSWORD: str = os.getenv("IMAP_PASSWORD", "").strip()
        self.IMAP_FOLDER: str = os.getenv("IMAP_FOLDER", "INBOX").strip()
        self.IMAP_POLL_SECONDS: int = max(5, int(os.getenv("IMAP_POLL_SECONDS", "15")))
        imap_flag = os.getenv("IMAP_ENABLED", "auto").strip().lower()
        self.IMAP_ENABLED: bool = (
            imap_flag in {"true", "1", "yes"}
            and bool(self.IMAP_HOST and self.IMAP_USER and self.IMAP_PASSWORD)
        ) or (
            imap_flag == "auto"
            and bool(self.IMAP_HOST and self.IMAP_USER and self.IMAP_PASSWORD)
        )

        # Outbound Email Delivery
        self.EMAIL_PROVIDER: str = os.getenv("EMAIL_PROVIDER", "auto").strip().lower()
        self.BREVO_API_KEY: str = os.getenv("BREVO_API_KEY", "").strip()
        self.RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "").strip()
        self.POSTMARK_API_KEY: str = os.getenv("POSTMARK_API_KEY", "").strip()

        self.SMTP_HOST: str = os.getenv("SMTP_HOST", "").strip()
        self.SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
        self.SMTP_USER: str = (os.getenv("SMTP_USER", "") or self.IMAP_USER).strip()
        self.SMTP_PASSWORD: str = (os.getenv("SMTP_PASSWORD", "") or self.IMAP_PASSWORD).strip()
        self.SMTP_USE_TLS: bool = os.getenv("SMTP_USE_TLS", "true").strip().lower() == "true"

        default_from = self.SMTP_USER or self.IMAP_USER or "intake@agenticmail.local"
        env_from = os.getenv("EMAIL_FROM_ADDRESS", "").strip()
        self.EMAIL_FROM_ADDRESS: str = (
            env_from if (env_from and env_from != "intake@agenticmail.local") else default_from
        )
        self.EMAIL_FROM_NAME: str = os.getenv("EMAIL_FROM_NAME", "Agentic Mail Assistant").strip()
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
        self.SLACK_WEBHOOK_URL: str = os.getenv("SLACK_WEBHOOK_URL", "").strip()
        self.DIGEST_RECIPIENT_EMAIL: str = os.getenv("DIGEST_RECIPIENT_EMAIL", "").strip()

        # Safety & Storage Limits
        self.MAX_AI_OUTBOUND_PER_THREAD: int = int(os.getenv("MAX_AI_OUTBOUND_PER_THREAD", "2"))
        self.MAX_FILE_SIZE: int = int(os.getenv("MAX_FILE_SIZE", str(10 * 1024 * 1024)))
        self.UPLOAD_DIR: Path = Path(os.getenv("UPLOAD_DIR", str(BASE_DIR / "uploads" / "resumes")))
        self.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

        # Zero-AI Pre-Filtering Thresholds (Rule 3 — documented & empirically tested)
        # <= FILTER_REJECT_THRESHOLD: deterministic reject (0 AI calls)
        # >= FILTER_AUTO_ACCEPT_THRESHOLD: high-confidence relevant (proceed without LLM pre-classification)
        # Between thresholds: uncertain zone (eligible for centralized AI Gateway)
        self.FILTER_REJECT_THRESHOLD: int = int(os.getenv("FILTER_REJECT_THRESHOLD", "-15"))
        self.FILTER_AUTO_ACCEPT_THRESHOLD: int = int(os.getenv("FILTER_AUTO_ACCEPT_THRESHOLD", "35"))
        self.CLASSIFICATION_CACHE_TTL_HOURS: int = int(os.getenv("CLASSIFICATION_CACHE_TTL_HOURS", "168"))  # 7 days

        # Centralized AI API Budget & Gateway Protection (Rule 4)
        self.AI_DAILY_REQUEST_LIMIT: int = int(os.getenv("AI_DAILY_REQUEST_LIMIT", "200"))
        self.AI_DAILY_TOKEN_LIMIT: int = int(os.getenv("AI_DAILY_TOKEN_LIMIT", "500000"))
        self.AI_MONTHLY_BUDGET_CENTS: int = int(os.getenv("AI_MONTHLY_BUDGET_CENTS", "1000"))  # $10.00/mo
        self.AI_MAX_RETRIES: int = int(os.getenv("AI_MAX_RETRIES", "2"))

        # Spam Flood & Rate-Limiting Protection (Rule 6)
        self.RATE_LIMIT_PER_SENDER_PER_MIN: int = int(os.getenv("RATE_LIMIT_PER_SENDER_PER_MIN", "10"))
        self.RATE_LIMIT_PER_ACCOUNT_PER_MIN: int = int(os.getenv("RATE_LIMIT_PER_ACCOUNT_PER_MIN", "120"))
        self.MAX_ATTACHMENTS_PER_EMAIL: int = int(os.getenv("MAX_ATTACHMENTS_PER_EMAIL", "5"))
        self.MAX_CONCURRENT_INGEST_WORKERS: int = int(os.getenv("MAX_CONCURRENT_INGEST_WORKERS", "8"))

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
        if self.EMAIL_PROVIDER in {"brevo", "resend", "postmark", "smtp", "simulated"}:
            if self.EMAIL_PROVIDER == "brevo" and not self.BREVO_API_KEY:
                return "simulated"
            if self.EMAIL_PROVIDER == "resend" and not self.RESEND_API_KEY:
                return "simulated"
            if self.EMAIL_PROVIDER == "postmark" and not self.POSTMARK_API_KEY:
                return "simulated"
            if self.EMAIL_PROVIDER == "smtp" and not self.SMTP_HOST:
                return "simulated"
            return self.EMAIL_PROVIDER
        if self.BREVO_API_KEY:
            return "brevo"
        if self.RESEND_API_KEY:
            return "resend"
        if self.POSTMARK_API_KEY:
            return "postmark"
        if self.SMTP_HOST and self.SMTP_USER and self.SMTP_PASSWORD:
            return "smtp"
        return "simulated"

    def save_env_updates(self, updates: dict[str, str]) -> None:
        """
        Applies runtime updates to os.environ immediately, persists encrypted values into PostgreSQL
        (so UI-configured Gmail/Resend/Gemini settings survive Render restarts), and updates local .env in dev.
        """
        for key, val in updates.items():
            os.environ[key] = val

        # Persist encrypted copy in PostgreSQL (best-effort)
        try:
            from database import SessionLocal
            import models

            db = SessionLocal()
            try:
                for key, val in updates.items():
                    if key not in PERSISTABLE_SETTING_KEYS:
                        continue
                    encrypted = encrypt_setting_value(val, self.APP_SECRET_KEY)
                    row = db.query(models.SystemSetting).filter(models.SystemSetting.key == key).first()
                    if row:
                        row.value_encrypted = encrypted
                    else:
                        db.add(models.SystemSetting(key=key, value_encrypted=encrypted))
                db.commit()
            finally:
                db.close()
        except Exception as exc:
            logger.warning("Could not persist settings to database: %s", type(exc).__name__)

        # Persist to .env for local dev convenience
        if not self.IS_PRODUCTION:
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

    def load_persisted_db_settings(self) -> int:
        """
        Restores encrypted UI-configured settings from PostgreSQL on startup
        for any key not already explicitly set in Render/OS environment variables.
        """
        loaded = 0
        try:
            from database import SessionLocal
            import models

            db = SessionLocal()
            try:
                rows = db.query(models.SystemSetting).all()
                for row in rows:
                    if row.key not in PERSISTABLE_SETTING_KEYS:
                        continue
                    if os.getenv(row.key, "").strip():
                        # Explicit Render/OS environment variables always take precedence
                        continue
                    val = decrypt_setting_value(row.value_encrypted, self.APP_SECRET_KEY)
                    if val is not None:
                        os.environ[row.key] = val
                        loaded += 1
            finally:
                db.close()
        except Exception as exc:
            logger.warning("Could not restore persisted settings from database: %s", type(exc).__name__)
        if loaded > 0:
            self.reload()
        return loaded


settings = Settings()
