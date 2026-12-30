import logging
from urllib.parse import urlparse
from sqlalchemy import create_engine, text
from sqlalchemy.orm import declarative_base, sessionmaker
from config import redact_database_url, settings

logger = logging.getLogger("agentic_mail.database")

DATABASE_URL = settings.DATABASE_URL

engine_kwargs: dict = {
    "pool_pre_ping": True,
    "pool_size": 5,
    "max_overflow": 10,
    "pool_recycle": 300,
    "pool_timeout": 30,
}

if DATABASE_URL.startswith("postgresql+psycopg://"):
    connect_args: dict = {"connect_timeout": 10}
    parsed_db = urlparse(DATABASE_URL)
    db_host = (parsed_db.hostname or "").lower()
    # Supabase Transaction/Session Pooler (PgBouncer) compatibility with psycopg v3:
    # Disable server-side prepared statements to prevent DuplicatePreparedStatement errors on port 6543.
    if db_host.endswith(".pooler.supabase.com") or parsed_db.port == 6543:
        connect_args["prepare_threshold"] = None
    engine_kwargs["connect_args"] = connect_args

engine = create_engine(DATABASE_URL, **engine_kwargs)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)

Base = declarative_base()


def check_database_health() -> tuple[bool, str | None]:
    """Verifies live database connectivity without exposing credentials."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True, None
    except Exception as exc:
        logger.error(
            "Database health check failed for %s: %s",
            redact_database_url(DATABASE_URL),
            type(exc).__name__,
        )
        return False, f"Database connection unavailable ({type(exc).__name__})"


def init_database() -> None:
    """
    Safely creates missing tables and applies non-destructive additive column upgrades.
    Never drops tables or deletes existing data.
    """
    import models  # noqa: F401 — ensure all ORM models are registered on Base.metadata

    try:
        Base.metadata.create_all(bind=engine)
        # Non-destructive additive schema upgrades for existing databases (zero data loss)
        if DATABASE_URL.startswith("postgresql"):
            with engine.begin() as conn:
                conn.execute(
                    text(
                        "ALTER TABLE applications "
                        "ADD COLUMN IF NOT EXISTS document_id INTEGER REFERENCES stored_documents(id)"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE applicants "
                        "ADD COLUMN IF NOT EXISTS document_id INTEGER REFERENCES stored_documents(id)"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE pipelines "
                        "ADD COLUMN IF NOT EXISTS block3_question_sets JSONB NOT NULL DEFAULT '[]'::jsonb"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE screenings "
                        "ADD COLUMN IF NOT EXISTS qa_variant_id VARCHAR(64)"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE screenings "
                        "ADD COLUMN IF NOT EXISTS qa_variant_label VARCHAR(160)"
                    )
                )
                conn.execute(
                    text(
                        "ALTER TABLE screenings "
                        "ADD COLUMN IF NOT EXISTS assigned_questions JSONB NOT NULL DEFAULT '[]'::jsonb"
                    )
                )
        logger.info("Database initialized successfully (%s)", redact_database_url(DATABASE_URL))
    except Exception as exc:
        logger.error(
            "Failed to initialize database (%s): %s",
            redact_database_url(DATABASE_URL),
            type(exc).__name__,
        )
        raise RuntimeError(
            f"Could not connect to PostgreSQL at {redact_database_url(DATABASE_URL)}. "
            "Verify DATABASE_URL is configured correctly and the database service is running."
        ) from exc
