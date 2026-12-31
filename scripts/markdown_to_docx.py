#!/usr/bin/env python3
"""Convert Markdown letter text into a clean A4 Arial 10pt .docx for Genie Import Transcribed Letters."""

import json
import os
import re
import sys
from docx import Document
from docx.shared import Cm, Pt


INLINE_RE = re.compile(r"(\*\*[^*]+\*\*|__[^_]+__|(?<!\*)\*[^*\n]+\*(?!\*))")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+)$")
UL_RE = re.compile(r"^[-*•]\s+(.+)$")
OL_RE = re.compile(r"^\d+\.\s+(.+)$")
CLOSING_RE = re.compile(r"^(kind regards|yours sincerely|best regards|regards|warm regards|many thanks)\b", re.IGNORECASE)
SIGNATURE_NAME = "CHAMARA BASNAYAKE"


def add_inline_runs(paragraph, text: str, force_bold: bool = False) -> None:
    parts = INLINE_RE.split(text)
    for part in parts:
        if not part:
            continue
        bold = force_bold
        italic = False
        content = part
        if (part.startswith("**") and part.endswith("**")) or (part.startswith("__") and part.endswith("__")):
            content = part[2:-2]
            bold = True
        elif part.startswith("*") and part.endswith("*") and len(part) >= 2:
            content = part[1:-1]
            italic = True
        run = paragraph.add_run(content)
        run.font.name = "Arial"
        run.font.size = Pt(10)
        run.bold = bold
        run.italic = italic


def build_docx(markdown: str, output_path: str) -> None:
    doc = Document()

    # A4 page with clean clinical margins
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(1.8)
    section.bottom_margin = Cm(1.8)
    section.left_margin = Cm(2.0)
    section.right_margin = Cm(2.0)

    # Set default Normal style to Arial 10pt
    normal_style = doc.styles["Normal"]
    normal_style.font.name = "Arial"
    normal_style.font.size = Pt(10)

    lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    for raw_line in lines:
        trimmed = raw_line.strip()
        if not trimmed:
            continue

        heading_match = HEADING_RE.match(trimmed)
        if heading_match:
            heading_text = heading_match.group(2).replace("**", "").replace("__", "")
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(10)
            p.paragraph_format.space_after = Pt(4)
            add_inline_runs(p, heading_text, force_bold=True)
            continue

        ul_match = UL_RE.match(trimmed)
        if ul_match:
            p = doc.add_paragraph(style="List Bullet")
            p.paragraph_format.space_before = Pt(1)
            p.paragraph_format.space_after = Pt(2)
            add_inline_runs(p, ul_match.group(1))
            continue

        ol_match = OL_RE.match(trimmed)
        if ol_match:
            p = doc.add_paragraph(style="List Number")
            p.paragraph_format.space_before = Pt(1)
            p.paragraph_format.space_after = Pt(2)
            add_inline_runs(p, ol_match.group(1))
            continue

        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(4)
        add_inline_runs(p, trimmed)

    # Auto-append signature if not already present in the last 3 non-empty lines
    non_empty_lines = [line.strip() for line in lines if line.strip()]
    tail = non_empty_lines[-3:] if non_empty_lines else []
    has_signature = any("chamara basnayake" in line.lower() for line in tail)
    if not has_signature:
        has_closing = bool(non_empty_lines and CLOSING_RE.match(non_empty_lines[-1]))
        if not has_closing:
            closing_p = doc.add_paragraph()
            closing_p.paragraph_format.space_before = Pt(8)
            closing_p.paragraph_format.space_after = Pt(12)
            closing_run = closing_p.add_run("Kind regards,")
            closing_run.font.name = "Arial"
            closing_run.font.size = Pt(10)
        else:
            if doc.paragraphs:
                doc.paragraphs[-1].paragraph_format.space_after = Pt(12)
        sig_p = doc.add_paragraph()
        sig_p.paragraph_format.space_before = Pt(10)
        sig_p.paragraph_format.space_after = Pt(0)
        sig_run = sig_p.add_run(SIGNATURE_NAME)
        sig_run.font.name = "Arial"
        sig_run.font.size = Pt(10)
        sig_run.bold = True
        sig_run.italic = True

    out_dir = os.path.dirname(os.path.abspath(output_path))
    os.makedirs(out_dir, exist_ok=True)
    tmp_path = os.path.join(out_dir, f".{os.path.basename(output_path)}.{os.getpid()}.tmp")
    doc.save(tmp_path)
    os.replace(tmp_path, output_path)


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw)
        markdown = payload.get("markdown", "")
        output_path = payload.get("outputPath", "")
        if not isinstance(markdown, str) or not output_path:
            raise ValueError("Both markdown and outputPath are required")
        build_docx(markdown, output_path)
        print(json.dumps({"ok": True, "outputPath": output_path}))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
