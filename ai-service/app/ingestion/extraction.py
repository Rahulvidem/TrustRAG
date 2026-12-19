from dataclasses import dataclass
from io import BytesIO
from pathlib import PurePath
import re
import zipfile

from docx import Document as WordDocument
from docx.table import Table
from docx.text.paragraph import Paragraph
from pypdf import PdfReader

MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
MAX_PDF_PAGES = 500
MAX_DOCX_ENTRIES = 5_000
MAX_DOCX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
MAX_DOCX_COMPRESSION_RATIO = 200
MAX_CHUNKS_PER_DOCUMENT = 10_000
DEFAULT_CHUNK_SIZE = 1_200
DEFAULT_CHUNK_OVERLAP = 200


class DocumentExtractionError(ValueError):
    """Raised when an uploaded document cannot be safely extracted."""


@dataclass(frozen=True)
class ExtractedPage:
    page_number: int | None
    text: str


@dataclass(frozen=True)
class DocumentChunk:
    chunk_index: int
    page_number: int | None
    text: str


def _normalize_text(text: str) -> str:
    lines = (re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines())
    return "\n".join(line for line in lines if line)


def _extract_pdf(data: bytes) -> list[ExtractedPage]:
    if not data.startswith(b"%PDF-"):
        raise DocumentExtractionError("The uploaded file does not have a valid PDF signature.")

    try:
        reader = PdfReader(BytesIO(data), strict=False)
        if reader.is_encrypted:
            raise DocumentExtractionError("Encrypted PDF files are not supported.")
        if len(reader.pages) > MAX_PDF_PAGES:
            raise DocumentExtractionError(
                f"PDF files are limited to {MAX_PDF_PAGES} pages."
            )

        pages = []
        for page_number, page in enumerate(reader.pages, start=1):
            text = _normalize_text(page.extract_text() or "")
            pages.append(ExtractedPage(page_number=page_number, text=text))
    except DocumentExtractionError:
        raise
    except Exception as error:
        raise DocumentExtractionError("The PDF could not be read.") from error

    if not any(page.text for page in pages):
        raise DocumentExtractionError(
            "The PDF contains no extractable text. Scanned PDFs need OCR support."
        )
    return pages


def _validate_docx_archive(data: bytes) -> None:
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_DOCX_ENTRIES:
                raise DocumentExtractionError("The DOCX archive contains too many files.")

            total_uncompressed_bytes = 0
            required_parts = {"[Content_Types].xml", "word/document.xml"}
            for entry in entries:
                normalized_name = entry.filename.replace("\\", "/")
                if normalized_name.startswith("/") or ".." in PurePath(normalized_name).parts:
                    raise DocumentExtractionError("The DOCX archive contains an unsafe path.")
                if entry.flag_bits & 0x1:
                    raise DocumentExtractionError("Encrypted DOCX files are not supported.")

                total_uncompressed_bytes += entry.file_size
                if total_uncompressed_bytes > MAX_DOCX_UNCOMPRESSED_BYTES:
                    raise DocumentExtractionError(
                        "The expanded DOCX archive exceeds the processing size limit."
                    )

                if entry.file_size and not entry.compress_size:
                    raise DocumentExtractionError("The DOCX archive contains an invalid entry.")
                if (
                    entry.compress_size
                    and entry.file_size / entry.compress_size > MAX_DOCX_COMPRESSION_RATIO
                ):
                    raise DocumentExtractionError(
                        "The DOCX archive compression ratio exceeds the safety limit."
                    )
                required_parts.discard(normalized_name)

            if required_parts:
                raise DocumentExtractionError(
                    "The uploaded file is not a valid DOCX document."
                )
    except DocumentExtractionError:
        raise
    except (OSError, zipfile.BadZipFile, RuntimeError) as error:
        raise DocumentExtractionError(
            "The uploaded file is not a valid DOCX document."
        ) from error


def _extract_docx(data: bytes) -> list[ExtractedPage]:
    _validate_docx_archive(data)
    try:
        document = WordDocument(BytesIO(data))
        parts: list[str] = []
        for item in document.iter_inner_content():
            if isinstance(item, Paragraph):
                if item.text.strip():
                    parts.append(item.text)
            elif isinstance(item, Table):
                for row in item.rows:
                    cell_text = [
                        _normalize_text(cell.text)
                        for cell in row.cells
                        if _normalize_text(cell.text)
                    ]
                    if cell_text:
                        parts.append(" | ".join(cell_text))
    except Exception as error:
        raise DocumentExtractionError("The DOCX document could not be read.") from error

    text = _normalize_text("\n".join(parts))
    if not text:
        raise DocumentExtractionError("The DOCX document contains no extractable text.")
    return [ExtractedPage(page_number=None, text=text)]


def extract_document(data: bytes, filename: str) -> list[ExtractedPage]:
    if not data:
        raise DocumentExtractionError("The uploaded document is empty.")
    if len(data) > MAX_DOCUMENT_BYTES:
        raise DocumentExtractionError("Documents must be 20 MB or smaller.")

    extension = PurePath(filename.replace("\\", "/")).suffix.lower()
    if extension == ".pdf":
        return _extract_pdf(data)
    if extension == ".docx":
        return _extract_docx(data)
    raise DocumentExtractionError("Only PDF and DOCX documents are supported.")


def chunk_text(
    text: str,
    *,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    overlap: int = DEFAULT_CHUNK_OVERLAP,
    page_number: int | None = None,
    start_index: int = 0,
) -> list[DocumentChunk]:
    if chunk_size < 1:
        raise ValueError("chunk_size must be greater than zero.")
    if overlap < 0 or overlap >= chunk_size:
        raise ValueError("overlap must be at least zero and smaller than chunk_size.")

    normalized_text = text.strip()
    if not normalized_text:
        return []

    chunks: list[DocumentChunk] = []
    start = 0
    while start < len(normalized_text):
        end = min(start + chunk_size, len(normalized_text))
        if end < len(normalized_text):
            word_boundary = normalized_text.rfind(" ", start, end)
            if word_boundary > start:
                end = word_boundary

        chunk = normalized_text[start:end].strip()
        if chunk:
            chunks.append(
                DocumentChunk(
                    chunk_index=start_index + len(chunks),
                    page_number=page_number,
                    text=chunk,
                )
            )
            if len(chunks) > MAX_CHUNKS_PER_DOCUMENT:
                raise DocumentExtractionError(
                    f"Documents are limited to {MAX_CHUNKS_PER_DOCUMENT} text chunks."
                )

        if end >= len(normalized_text):
            break
        start = max(start + 1, end - overlap)

    return chunks


def chunk_pages(
    pages: list[ExtractedPage],
    *,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    overlap: int = DEFAULT_CHUNK_OVERLAP,
) -> list[DocumentChunk]:
    chunks: list[DocumentChunk] = []
    for page in pages:
        page_chunks = chunk_text(
            page.text,
            chunk_size=chunk_size,
            overlap=overlap,
            page_number=page.page_number,
            start_index=len(chunks),
        )
        chunks.extend(page_chunks)
        if len(chunks) > MAX_CHUNKS_PER_DOCUMENT:
            raise DocumentExtractionError(
                f"Documents are limited to {MAX_CHUNKS_PER_DOCUMENT} text chunks."
            )
    return chunks
