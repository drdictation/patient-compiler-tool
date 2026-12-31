#!/usr/bin/env python3
"""Safe Staging Mode HL7 v2.4 (REF^I12) + A4 PDF generator and round-trip verifier.

Uses fake patient data only. Never writes to live HealthLink folders automatically.
Run with: scripts/referral_forms/.venv/bin/python3 scripts/hl7_staging_test.py
"""

import argparse
import base64
import datetime
import hashlib
import os
import sys
import uuid

import fitz  # PyMuPDF
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.pdfgen import canvas


def generate_test_pdf(pdf_path: str, control_id: str, ts_display: str) -> bytes:
    c = canvas.Canvas(pdf_path, pagesize=A4)
    width, height = A4

    # Header block
    y = height - 2.2 * cm
    c.setFont("Helvetica-Bold", 15)
    c.drawString(2.0 * cm, y, "A/Prof Chamara Basnayake")
    c.setFont("Helvetica-Bold", 13)
    c.drawRightString(width - 2.0 * cm, y, "Focus Gastroenterology")

    y -= 0.55 * cm
    c.setFont("Helvetica", 9.5)
    c.drawString(2.0 * cm, y, "MBBS (Hons), PhD, FRACP, FGESA | Gastroenterologist & Endoscopist")
    y -= 0.45 * cm
    c.drawString(2.0 * cm, y, "Provider number: 421926PK | 201/100 Victoria Parade, East Melbourne VIC 3002 | Ph (03) 9650 7917")

    y -= 0.35 * cm
    c.setLineWidth(0.75)
    c.line(2.0 * cm, y, width - 2.0 * cm, y)

    # Letter metadata
    y -= 1.0 * cm
    c.setFont("Helvetica", 10)
    c.drawString(2.0 * cm, y, f"Date: {ts_display}")
    y -= 0.5 * cm
    c.drawString(2.0 * cm, y, f"Control ID: {control_id}")

    y -= 0.9 * cm
    c.setFont("Helvetica-Bold", 10.5)
    c.drawString(2.0 * cm, y, "RE: TEST, PATIENT (DOB: 01/01/1980, Medicare: 2123456701)")

    y -= 1.0 * cm
    c.setFont("Helvetica", 10)
    body_lines = [
        "Dear Colleague,",
        "",
        "This is a SAFE STAGING TEST correspondence generated with fake patient data only.",
        "It verifies HL7 v2.4 (REF^I12) packaging, CR-only segment terminators, and",
        "Base64-encoded A4 PDF round-trip integrity for HealthLink delivery testing.",
        "",
        "No clinical information or real patient identifiers are included in this file.",
        "",
        "Kind regards,",
        "",
        "CHAMARA BASNAYAKE",
    ]
    for line in body_lines:
        c.drawString(2.0 * cm, y, line)
        y -= 0.55 * cm

    c.showPage()
    c.save()

    with open(pdf_path, "rb") as f:
        return f.read()


def build_ref_i12(
    pdf_bytes: bytes,
    sender_edi: str,
    recipient_edi: str,
    recipient_name: str,
    control_id: str,
    hl7_ts: str,
    doc_date: str,
) -> bytes:
    b64_pdf = base64.b64encode(pdf_bytes).decode("ascii")

    segments = [
        f"MSH|^~\\&|FOCUS_GASTRO|{sender_edi}|HEALTHLINK|{recipient_edi}|{hl7_ts}||REF^I12|{control_id}|P|2.4|||NE|AL|AUS",
        f"RF1|P|R|GRF|AM^Allied Medical|{control_id}|{doc_date}||||E^Email/EDI^HL70282",
        f"PRD|RP^Referring Provider^HL70286|BASNAYAKE^CHAMARA^^^A/PROF|201/100 Victoria Parade^^EAST MELBOURNE^VIC^3002^AUS||^WPN^PH^^^03^96507917||421926PK^AUSHICPR",
        f"PRD|RT^Referred To Provider^HL70286|{recipient_name}||||||{recipient_edi}^EDI",
        "PID|1||TEST0001^^^FOCUS_GASTRO^MR~2123456701^^^AUSHIC^MC||TEST^PATIENT||19800101|U",
        f"OBR|1|{control_id}||{control_id}^Specialist Letter^L|||{hl7_ts}",
        f"OBX|1|ED|PDF^Specialist Letter^L||^Application^PDF^Base64^{b64_pdf}||||||F",
    ]

    # Strict HL7 CR-only (0x0D) segment terminators including trailing CR
    hl7_text = "\r".join(segments) + "\r"
    return hl7_text.encode("ascii")


def verify_hl7(hl7_bytes: bytes, original_pdf_bytes: bytes) -> dict:
    assert b"\n" not in hl7_bytes, "FAIL: Found LF (\\n) in HL7 output — must be CR (\\r) only!"
    hl7_str = hl7_bytes.decode("ascii")
    raw_segments = [s for s in hl7_str.split("\r") if s]
    assert len(raw_segments) == 7, f"FAIL: Expected 7 segments, got {len(raw_segments)}"

    obx_fields = raw_segments[-1].split("|")
    assert obx_fields[0] == "OBX", "FAIL: Last segment is not OBX"
    payload = obx_fields[5]
    prefix = "^Application^PDF^Base64^"
    assert payload.startswith(prefix), f"FAIL: Unexpected OBX-5 prefix: {payload[:40]}"

    b64_data = payload[len(prefix):]
    decoded_pdf = base64.b64decode(b64_data, validate=True)
    assert decoded_pdf.startswith(b"%PDF-"), "FAIL: Decoded payload does not start with %PDF-"

    orig_sha = hashlib.sha256(original_pdf_bytes).hexdigest()
    dec_sha = hashlib.sha256(decoded_pdf).hexdigest()
    assert orig_sha == dec_sha, f"FAIL: SHA-256 mismatch ({orig_sha} != {dec_sha})"

    doc = fitz.open(stream=decoded_pdf, filetype="pdf")
    try:
        assert doc.page_count == 1, f"FAIL: Expected 1 PDF page, got {doc.page_count}"
        text = doc[0].get_text()
        assert "Focus Gastroenterology" in text, "FAIL: Missing 'Focus Gastroenterology' in decoded PDF text"
        assert "TEST, PATIENT" in text, "FAIL: Missing 'TEST, PATIENT' in decoded PDF text"
    finally:
        doc.close()

    return {
        "segment_count": len(raw_segments),
        "pdf_bytes": len(original_pdf_bytes),
        "hl7_bytes": len(hl7_bytes),
        "sha256": orig_sha,
        "preview_segments": raw_segments[:-1] + [
            "|".join(obx_fields[:5] + [f"{prefix}<{len(b64_data)} base64 chars>"] + obx_fields[6:])
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate and verify a fake-patient HL7 v2.4 REF^I12 staging test file.")
    parser.add_argument("--out-dir", default=os.path.expanduser("~/GenieExports/HL7_Staging"))
    parser.add_argument("--sender-edi", default="ammiller")
    parser.add_argument("--recipient-edi", default="ammiller")
    parser.add_argument("--recipient-name", default="TEST^DOCTOR")
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    now = datetime.datetime.now()
    control_id = f"FG{now.strftime('%Y%m%d%H%M%S')}{uuid.uuid4().hex[:4].upper()}"
    hl7_ts = now.strftime("%Y%m%d%H%M%S")
    doc_date = now.strftime("%Y%m%d")
    ts_display = now.strftime("%d/%m/%Y %H:%M")

    pdf_path = os.path.join(args.out_dir, f"{control_id}_TEST_PATIENT.pdf")
    hl7_path = os.path.join(args.out_dir, f"{control_id}_TEST_PATIENT.hl7")

    pdf_bytes = generate_test_pdf(pdf_path, control_id, ts_display)
    hl7_bytes = build_ref_i12(
        pdf_bytes=pdf_bytes,
        sender_edi=args.sender_edi,
        recipient_edi=args.recipient_edi,
        recipient_name=args.recipient_name,
        control_id=control_id,
        hl7_ts=hl7_ts,
        doc_date=doc_date,
    )

    with open(hl7_path, "wb") as f:
        f.write(hl7_bytes)

    report = verify_hl7(hl7_bytes, pdf_bytes)

    print("HL7 STAGING TEST: PASS")
    print(f"PDF: {pdf_path} ({report['pdf_bytes']} bytes)")
    print(f"HL7: {hl7_path} ({report['hl7_bytes']} bytes, {report['segment_count']} CR-only segments, 0 LF bytes)")
    print(f"SHA-256 (orig == decoded): {report['sha256']}")
    print("Segments:")
    for seg in report["preview_segments"]:
        print(f"  {seg}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"HL7 STAGING TEST: FAIL - {exc}", file=sys.stderr)
        sys.exit(1)
