"""
Block 1 — 2-Step Document Extractor (Blueprint Page 3 & Page 6 Setback #3):
Supports both in-memory bytes (for persistent PostgreSQL storage on ephemeral cloud hosts like Render)
and local filesystem paths (backward compatible).
Step 1: Fast text extraction (pypdf / python-docx / plain text).
Step 2: If extracted text is empty or garbled (< 100 chars), automatically fall back
        to Vision/OCR via Gemini multimodal API when configured.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from docx import Document
from pypdf import PdfReader

from ai_gateway import ai_gateway
from config import settings


@dataclass
class ExtractionResult:
    text: str
    method: str  # text | vision_ocr | unreadable
    is_readable: bool
    char_count: int
    warning: str | None = None


def validate_uploaded_document(filename: str, content: bytes) -> tuple[bool, str | None]:
    """
    Security check: validates file extension, non-empty size, and file magic bytes
    so disguised executables or corrupt uploads are rejected early.
    """
    ext = Path(filename or "").suffix.lower()
    if ext not in {".pdf", ".docx", ".txt"}:
        return False, "Only PDF, DOCX, and TXT files are allowed."
    if not content:
        return False, "Uploaded file is empty."
    if len(content) > settings.MAX_FILE_SIZE:
        return False, f"File exceeds maximum allowed size ({settings.MAX_FILE_SIZE // (1024 * 1024)} MB)."

    if ext == ".pdf" and not content[:5].startswith(b"%PDF-"):
        return False, "Invalid PDF file signature."
    if ext == ".docx" and not content[:4].startswith(b"PK\x03\x04"):
        return False, "Invalid DOCX file signature."
    if ext == ".txt" and b"\x00" in content[:1024]:
        return False, "Invalid plain-text file (binary content detected)."

    return True, None


def _is_garbled_or_empty(text: str) -> bool:
    cleaned = re.sub(r"\s+", " ", text or "").strip()
    if len(cleaned) < 100:
        return True
    printable_ratio = sum(1 for ch in cleaned if ch.isalnum() or ch.isspace() or ch in ".,;:-/@()+") / max(len(cleaned), 1)
    return printable_ratio < 0.65


def _gemini_vision_ocr_pdf_bytes(raw_bytes: bytes, db: Any = None) -> str | None:
    """Fallback OCR for scanned PDFs routed strictly through the centralized AI Gateway."""
    gw = ai_gateway.request_vision_ocr(db=db, pdf_bytes=raw_bytes)
    if gw.ok and gw.raw_text:
        return gw.raw_text
    return None


def extract_document_bytes(raw_bytes: bytes, filename: str, db: Any = None, allow_ocr: bool = True) -> ExtractionResult:
    """Extracts text directly from raw document bytes (persistent cloud storage friendly)."""
    extension = Path(filename or "").suffix.lower()
    raw_text = ""

    try:
        if extension == ".pdf":
            reader = PdfReader(io.BytesIO(raw_bytes))
            if getattr(reader, "is_encrypted", False):
                return ExtractionResult(
                    text="",
                    method="unreadable",
                    is_readable=False,
                    char_count=0,
                    warning="PDF is password-protected or encrypted.",
                )
            pages = [page.extract_text() or "" for page in reader.pages]
            raw_text = "\n".join(pages).strip()
        elif extension == ".docx":
            document = Document(io.BytesIO(raw_bytes))
            paragraphs = [p.text for p in document.paragraphs if p.text.strip()]
            table_cells = [
                cell.text.strip()
                for table in document.tables
                for row in table.rows
                for cell in row.cells
                if cell.text.strip()
            ]
            raw_text = "\n".join(paragraphs + table_cells).strip()
        elif extension in {".txt", ".md"}:
            raw_text = raw_bytes.decode("utf-8", errors="ignore").strip()
        else:
            raise ValueError(f"Unsupported document format: {extension}")
    except ValueError:
        raise
    except Exception as exc:
        return ExtractionResult(
            text="",
            method="unreadable",
            is_readable=False,
            char_count=0,
            warning=f"Corrupted or unreadable document: {exc}",
        )

    if not _is_garbled_or_empty(raw_text):
        return ExtractionResult(
            text=raw_text,
            method="text",
            is_readable=True,
            char_count=len(raw_text),
        )

    if extension == ".pdf" and allow_ocr:
        ocr_text = _gemini_vision_ocr_pdf_bytes(raw_bytes, db=db)
        if ocr_text and not _is_garbled_or_empty(ocr_text):
            return ExtractionResult(
                text=ocr_text,
                method="vision_ocr",
                is_readable=True,
                char_count=len(ocr_text),
                warning="Extracted via Vision/OCR fallback (scanned PDF detected).",
            )

    return ExtractionResult(
        text=raw_text,
        method="unreadable",
        is_readable=False,
        char_count=len(raw_text),
        warning="Document appears to be a scanned image or contains fewer than 100 readable characters.",
    )


def extract_document(file_path: str) -> ExtractionResult:
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError("Document file not found")
    return extract_document_bytes(path.read_bytes(), path.name)


def extract_resume_text(file_path: str) -> str:
    """Backward-compatible helper used by existing /applicants endpoints."""
    result = extract_document(file_path)
    return result.text
