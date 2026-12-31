#!/usr/bin/env python3
"""
Self-contained CLI runner for Patient Compiler local referral forms.
Reads a single JSON request from stdin, writes a single JSON response to stdout.
All stdout from helper operations is routed to stderr so stdout remains clean JSON.
"""
import contextlib
import html
import io
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile
from datetime import datetime
from xml.etree import ElementTree as ET

import fitz  # PyMuPDF
from reportlab.lib.pagesizes import A4

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_DIR = os.path.join(BASE_DIR, "templates")
PROJECT_ROOT = os.path.abspath(os.path.join(BASE_DIR, "..", ".."))
DEFAULT_XML_DIR = "/Volumes/Chamara Bac/FINAL 09042026"

PATHOLOGY_TEMPLATE = os.path.join(TEMPLATE_DIR, "pathology.pdf")
RADIOLOGY_TEMPLATE_PDF = os.path.join(TEMPLATE_DIR, "radioltemplate.pdf")
RADIOLOGY_TEMPLATE_JPEG = os.path.join(TEMPLATE_DIR, "radioltemplate.jpeg")
IUS_TEMPLATE = os.path.join(TEMPLATE_DIR, "IUS_template.pdf")
MANOMETRY_TEMPLATE = os.path.join(TEMPLATE_DIR, "Manometry_Referral_Form.docx")
PRIVATE_IRON_TEMPLATE = os.path.join(TEMPLATE_DIR, "private Iron infusion.pdf")
PUBLIC_IRON_TEMPLATE = os.path.join(TEMPLATE_DIR, "Iron Infusion Referral Form.pdf")

ENDOSCOPY_PAGE_1_TEMPLATES = {
    "gastroscopy": os.path.join(TEMPLATE_DIR, "1st_gas.pdf"),
    "colonoscopy": os.path.join(TEMPLATE_DIR, "1st_colon.pdf"),
    "gascolon": os.path.join(TEMPLATE_DIR, "1st_gascolon.pdf"),
}

ENDOSCOPY_PAGE_2_TEMPLATES = {
    "mains": {
        "gastroscopy": os.path.join(TEMPLATE_DIR, "2nd_mains_gas.pdf"),
        "colonoscopy": os.path.join(TEMPLATE_DIR, "2nd_mains_colon.pdf"),
        "gascolon": os.path.join(TEMPLATE_DIR, "2nd_mains_gascolon.pdf"),
    },
    "svop": {
        "gastroscopy": os.path.join(TEMPLATE_DIR, "2nd_svop_gas.pdf"),
        "colonoscopy": os.path.join(TEMPLATE_DIR, "2nd_svop_colon.pdf"),
        "gascolon": os.path.join(TEMPLATE_DIR, "2nd_svop_gas_and_colon.pdf"),
    },
}

SENDER_EMAIL = os.environ.get("REFERRAL_SENDER_EMAIL", "")
IRON_SENDER_EMAIL = "chamara.basnayake@svha.org.au"
PRACTICE_CC = "office@focusgastro.com.au"
PUBLIC_IRON_RECIPIENT = "infusioncentre.AAU@svha.org.au"
PRIVATE_IRON_RECIPIENT = {
    "name": "SVPHM Onc.infusion - SVPHM",
    "email": "SVPHM.onc.infusion@svha.org.au",
}
PUBLIC_ENDOSCOPY_RECIPIENT = "Endoscopy.Waitinglist@svhm.org.au"

sys.path.insert(0, BASE_DIR)
from public_iron_form import FIELDS as PUBLIC_IRON_FIELDS, fill_public_iron  # noqa: E402

PATHOLOGY_LAYOUT = {
    "top_last_address": (14, 93, 140, 157),
    "top_given_names": (142, 93, 346, 121),
    "top_sex": (350, 93, 379, 121),
    "top_dob": (383, 93, 470, 121),
    "top_phone_home": (384, 123, 489, 152),
    "top_phone_bus": (497, 123, 580, 152),
    "top_tests": (14, 171, 430, 314),
    "top_notes": (14, 309, 366, 369),
    "top_copy_reports": (14, 494, 208, 540),
    "top_request_date_point": (438, 357),
    "bottom_surname": (14, 641, 140, 665),
    "bottom_given_names": (144, 641, 348, 665),
    "bottom_sex": (350, 641, 379, 665),
    "bottom_dob": (383, 641, 470, 665),
    "bottom_address": (14, 677, 350, 706),
    "bottom_phone_home": (384, 677, 489, 706),
    "bottom_phone_bus": (497, 677, 580, 706),
    "bottom_tests": (14, 742, 350, 787),
}

RADIOLOGY_IMAGE_SIZE = (2138, 1487)
RADIOLOGY_LAYOUT = {
    "name": (330, 300, 1340, 350),
    "dob": (1650, 300, 2080, 350),
    "address": (330, 410, 1340, 505),
    "medicare": (1650, 410, 2080, 465),
    "phone": (330, 560, 1040, 615),
    "request_for": (90, 655, 990, 905),
    "clinical_details": (1080, 655, 1865, 905),
    "date": (1090, 1260, 1450, 1320),
    "category_private": (1484, 942),
    "category_wc": (1484, 992),
    "category_pension": (1484, 1041),
    "category_vet_aff": (1622, 942),
    "category_tac": (1622, 992),
}

IUS_LAYOUT = {
    "date": (132, 236, 289, 256),
    "urgent_yes": (454, 250),
    "urgent_no": (499, 250),
    "patient_sticker": (72, 291, 539, 367),
    "reason_symptoms": (79, 512),
    "reason_ibd": (228, 512),
    "reason_incomplete_colonoscopy": (410, 512),
    "medical_history": (74, 544, 535, 621),
    "abnormal_markers_result": (340, 650, 535, 670),
    "faecal_calprotectin_result": (340, 673, 535, 693),
    "pregnant_yes": (173, 691),
    "pregnant_no": (213, 691),
    "gestation_weeks": (326, 692, 535, 713),
}

WORD_NAMESPACE = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}


def clean_text(value):
    if value is None:
        return ""
    return html.unescape(str(value)).replace("\r", "").strip()


def extract_tag(block, tag):
    match = re.search(f"<{tag}>(.*?)</{tag}>", block, re.IGNORECASE | re.DOTALL)
    return clean_text(match.group(1)) if match else ""


def normalize_iso_date(value):
    text = clean_text(value)
    if not text or text.startswith("0000"):
        return ""
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return text


def format_display_date(value):
    iso_value = normalize_iso_date(value)
    if not iso_value:
        return ""
    try:
        return datetime.strptime(iso_value, "%Y-%m-%d").strftime("%d/%m/%Y")
    except ValueError:
        return iso_value


def format_medicare_value(number, ref_number=""):
    base = clean_text(number)
    ref = clean_text(ref_number)
    if base and ref:
        return f"{base} / {ref}"
    return base or ref


def compact_lines(value):
    lines = [line.strip() for line in clean_text(value).splitlines()]
    return "\n".join(line for line in lines if line)


def compact_single_line(value):
    return " ".join(compact_lines(value).split())


def build_safe_filename(stem, suffix, extension):
    name = re.sub(r"[^\w\s-]", "", stem or "Unknown").strip().replace(" ", "_")
    if not name:
        name = "Unknown"
    ts = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    return f"{name}_{suffix}_{ts}.{extension}"


def infer_name_parts(full_name):
    name = clean_text(full_name)
    if not name:
        return "", ""
    parts = name.split()
    if parts and parts[0].rstrip(".").lower() in {
        "mr", "mrs", "ms", "miss", "dr", "prof", "doctor", "a/prof",
    }:
        parts = parts[1:]
    if not parts:
        return "", ""
    if len(parts) == 1:
        return parts[0], parts[0]
    return " ".join(parts[:-1]), parts[-1]


def split_patient_name(patient):
    firstname = clean_text(patient.get("firstname"))
    surname = clean_text(patient.get("surname"))
    if firstname or surname:
        return firstname, surname
    return infer_name_parts(patient.get("name"))


def build_patient_name(patient):
    explicit_name = clean_text(patient.get("name"))
    if explicit_name:
        return explicit_name
    firstname, surname = split_patient_name(patient)
    return " ".join(part for part in [firstname, surname] if part).strip()


def escape_applescript_string(value):
    return clean_text(value).replace("\\", "\\\\").replace('"', '\\"')


def normalize_email_recipient(recipient):
    if isinstance(recipient, dict):
        return clean_text(recipient.get("name")), clean_text(recipient.get("email") or recipient.get("address"))
    return "", clean_text(recipient)


def write_outlook_draft(subject, output_path, *, to_recipients=None, cc_recipients=None, sender_email=SENDER_EMAIL):
    applescript_path = os.path.join(BASE_DIR, "send_email.applescript")
    to_recipients = to_recipients or []
    cc_recipients = cc_recipients or []

    with open(applescript_path, "w", encoding="utf-8") as fh:
        fh.write(
            f'''
tell application "Microsoft Outlook"
    set newMessage to make new outgoing message with properties {{subject:"{escape_applescript_string(subject)}"}}
    try
        set theAccount to (first account whose email address is "{escape_applescript_string(sender_email)}")
        set account of newMessage to theAccount
    end try
'''
        )
        for recipient in to_recipients:
            name, address = normalize_email_recipient(recipient)
            if not address:
                continue
            if name:
                fh.write(
                    f'    make new recipient at newMessage with properties {{email address:{{name:"{escape_applescript_string(name)}", address:"{escape_applescript_string(address)}"}}}}\n'
                )
            else:
                fh.write(
                    f'    make new recipient at newMessage with properties {{email address:{{address:"{escape_applescript_string(address)}"}}}}\n'
                )
        for recipient in cc_recipients:
            name, address = normalize_email_recipient(recipient)
            if not address:
                continue
            if name:
                fh.write(
                    f'    make new cc recipient at newMessage with properties {{email address:{{name:"{escape_applescript_string(name)}", address:"{escape_applescript_string(address)}"}}}}\n'
                )
            else:
                fh.write(
                    f'    make new cc recipient at newMessage with properties {{email address:{{address:"{escape_applescript_string(address)}"}}}}\n'
                )
        fh.write(
            f'''
    make new attachment at newMessage with properties {{file:POSIX file "{escape_applescript_string(output_path)}"}}
    open newMessage
end tell
'''
        )
    subprocess.run(["osascript", applescript_path], check=True)


def get_default_email_config(form_type, patient_name):
    if form_type == "public-iron":
        return {
            "subject": f"{patient_name} iron infusion",
            "to_recipients": [PUBLIC_IRON_RECIPIENT],
            "cc_recipients": [PRACTICE_CC],
            "sender_email": IRON_SENDER_EMAIL,
        }
    if form_type == "private-iron":
        return {
            "subject": f"{patient_name} iron infusion",
            "to_recipients": [PRIVATE_IRON_RECIPIENT],
            "cc_recipients": [PRACTICE_CC],
            "sender_email": IRON_SENDER_EMAIL,
        }
    if form_type == "endoscopy":
        return {
            "subject": f"{patient_name} - SVHM Endoscopy Referral",
            "to_recipients": [PUBLIC_ENDOSCOPY_RECIPIENT],
            "cc_recipients": [PRACTICE_CC],
            "sender_email": IRON_SENDER_EMAIL,
        }
    label_map = {
        "pathology": "Pathology Request",
        "radiology": "Radiology Request",
        "ius": "IUS Referral",
        "manometry": "Manometry Referral",
    }
    label = label_map.get(form_type, "Referral Form")
    return {
        "subject": f"{patient_name} - {label}",
        "to_recipients": [],
        "cc_recipients": [PRACTICE_CC],
        "sender_email": SENDER_EMAIL,
    }


def draw_textbox(page, rect_key, text, *, fontsize=9.0, min_fontsize=6.0, align=0):
    value = compact_lines(text)
    if not value:
        return
    rect = fitz.Rect(*PATHOLOGY_LAYOUT[rect_key])
    size = fontsize
    while size >= min_fontsize:
        result = page.insert_textbox(rect, value, fontsize=size, fontname="helv", color=(0, 0, 0), align=align)
        if result >= 0:
            return
        size -= 0.5
    page.insert_textbox(rect, value, fontsize=min_fontsize, fontname="helv", color=(0, 0, 0), align=align)


def draw_text(page, point_key, text, *, fontsize=9.0):
    value = clean_text(text)
    if not value:
        return
    x, y = PATHOLOGY_LAYOUT[point_key]
    page.insert_text(fitz.Point(x, y), value, fontsize=fontsize, fontname="helv", color=(0, 0, 0))


def radiology_page_width():
    return A4[1]


def radiology_page_height():
    return A4[0]


def radiology_scale_x(value):
    return value * radiology_page_width() / RADIOLOGY_IMAGE_SIZE[0]


def radiology_scale_y(value):
    return value * radiology_page_height() / RADIOLOGY_IMAGE_SIZE[1]


def radiology_rect(layout_key):
    x0, y0, x1, y1 = RADIOLOGY_LAYOUT[layout_key]
    return fitz.Rect(
        radiology_scale_x(x0),
        radiology_scale_y(y0),
        radiology_scale_x(x1),
        radiology_scale_y(y1),
    )


def radiology_point(layout_key):
    x, y = RADIOLOGY_LAYOUT[layout_key]
    return fitz.Point(radiology_scale_x(x), radiology_scale_y(y))


def draw_radiology_textbox(page, layout_key, text, *, fontsize=12.0, min_fontsize=7.0, align=0):
    value = compact_lines(text)
    if not value:
        return
    rect = radiology_rect(layout_key)
    size = fontsize
    while size >= min_fontsize:
        result = page.insert_textbox(rect, value, fontsize=size, fontname="helv", color=(0, 0, 0), align=align)
        if result >= 0:
            return
        size -= 0.5
    page.insert_textbox(rect, value, fontsize=min_fontsize, fontname="helv", color=(0, 0, 0), align=align)


def draw_radiology_checkbox(page, layout_key, checked):
    if not checked:
        return
    point = radiology_point(layout_key)
    page.insert_text(fitz.Point(point.x - 4, point.y + 5), "X", fontsize=12.0, fontname="helv", color=(0, 0, 0))


def draw_filled_rect(page, rect, *, fill=(1, 1, 1), border=(0.85, 0.85, 0.85)):
    shape = page.new_shape()
    shape.draw_rect(rect)
    shape.finish(color=border, fill=fill, width=0.8)
    shape.commit()


def draw_rect_textbox(page, rect, text, *, fontsize=10.0, min_fontsize=7.0, align=0, rotate=0):
    value = compact_lines(text)
    if not value:
        return
    size = fontsize
    while size >= min_fontsize:
        shape = page.new_shape()
        result = shape.insert_textbox(rect, value, fontsize=size, fontname="helv", color=(0, 0, 0), align=align, rotate=rotate)
        if result >= 0:
            shape.commit()
            return
        size -= 0.5
    shape = page.new_shape()
    shape.insert_textbox(rect, value, fontsize=min_fontsize, fontname="helv", color=(0, 0, 0), align=align, rotate=rotate)
    shape.commit()


def draw_checkbox_at(page, point, checked, *, fontsize=11.0):
    if not checked:
        return
    x, y = point
    page.insert_text(fitz.Point(x - 2, y + 4), "X", fontsize=fontsize, fontname="helv", color=(0, 0, 0))


def build_radiology_background():
    doc = fitz.open()
    page = doc.new_page(width=radiology_page_width(), height=radiology_page_height())
    if os.path.exists(RADIOLOGY_TEMPLATE_PDF):
        template_doc = fitz.open(RADIOLOGY_TEMPLATE_PDF)
        page.show_pdf_page(page.rect, template_doc, 0, rotate=270, overlay=False)
        template_doc.close()
        return doc
    if os.path.exists(RADIOLOGY_TEMPLATE_JPEG):
        page.insert_image(page.rect, filename=RADIOLOGY_TEMPLATE_JPEG, overlay=False)
        return doc
    raise FileNotFoundError("Could not find radioltemplate.pdf or radioltemplate.jpeg")


def normalize_radiology_category(value):
    category = clean_text(value).lower().replace("/", "_").replace(" ", "_")
    aliases = {
        "private": "category_private",
        "w_c": "category_wc",
        "wc": "category_wc",
        "pension": "category_pension",
        "vet_aff": "category_vet_aff",
        "vetaff": "category_vet_aff",
        "tac": "category_tac",
    }
    return aliases.get(category, "")


def normalize_yes_no(value):
    option = clean_text(value).lower()
    if option in {"yes", "y", "true"}:
        return "yes"
    if option in {"no", "n", "false"}:
        return "no"
    return ""


def build_copy_reports_text(copy_doctor, fallback_name):
    lines = []
    if isinstance(copy_doctor, dict):
        name = clean_text(copy_doctor.get("name"))
        clinic = clean_text(copy_doctor.get("clinic"))
        if name:
            lines.append(name)
        if clinic:
            lines.append(clinic)
    if not lines and fallback_name:
        lines.append(clean_text(fallback_name))
    return "\n".join(line for line in lines if line)


def build_ius_patient_sticker_text(patient):
    patient_name = build_patient_name(patient)
    dob = format_display_date(patient.get("dob"))
    urn = clean_text(patient.get("urn"))
    medicare = clean_text(patient.get("medicare_number")) or clean_text(patient.get("medicare"))
    address = clean_text(patient.get("full_address")) or clean_text(patient.get("address"))
    phone = clean_text(patient.get("phone")) or clean_text(patient.get("home_phone")) or clean_text(patient.get("mobile_phone"))
    email = clean_text(patient.get("email"))

    lines = []
    if patient_name:
        lines.append(f"Name: {patient_name}")
    second_line_parts = []
    if dob:
        second_line_parts.append(f"DOB: {dob}")
    if urn:
        second_line_parts.append(f"URN: {urn}")
    if medicare:
        second_line_parts.append(f"Medicare: {medicare}")
    if second_line_parts:
        lines.append("   ".join(second_line_parts))
    if address:
        lines.append(f"Address: {address}")
    contact_parts = []
    if phone:
        contact_parts.append(f"Phone: {phone}")
    if email:
        contact_parts.append(f"Email: {email}")
    if contact_parts:
        lines.append("   ".join(contact_parts))
    return "\n".join(lines)


def get_patient_address_lines(patient):
    address = compact_lines(patient.get("full_address") or patient.get("address") or "")
    if not address:
        return "", ""
    lines = [line.strip() for line in address.splitlines() if line.strip()]
    if len(lines) >= 2:
        return lines[0], " ".join(lines[1:])
    single = lines[0]
    if len(single) <= 42:
        return single, ""
    parts = single.split(",")
    if len(parts) > 1:
        return parts[0].strip(), ", ".join(part.strip() for part in parts[1:] if part.strip())
    return single[:42].rstrip(), single[42:].lstrip()


def iter_word_paragraphs(root):
    yield from root.findall(".//w:p", WORD_NAMESPACE)


def get_word_paragraph_text(paragraph):
    return "".join(node.text or "" for node in paragraph.findall(".//w:t", WORD_NAMESPACE))


def set_word_paragraph_text(paragraph, text):
    text_nodes = paragraph.findall(".//w:t", WORD_NAMESPACE)
    if text_nodes:
        text_nodes[0].text = text
        for node in text_nodes[1:]:
            node.text = ""
        return
    run = paragraph.find("w:r", WORD_NAMESPACE)
    if run is None:
        run = ET.SubElement(paragraph, "{%s}r" % WORD_NAMESPACE["w"])
    text_node = ET.SubElement(run, "{%s}t" % WORD_NAMESPACE["w"])
    if text.startswith(" ") or text.endswith(" "):
        text_node.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    text_node.text = text


def update_word_checkbox_label(paragraphs, label, checked):
    marker = "☒" if checked else "☐"
    for paragraph in paragraphs:
        if get_word_paragraph_text(paragraph).strip() == label.strip():
            set_word_paragraph_text(paragraph, f"{marker} {label.strip()}")
            return True
    return False


def update_word_contains(paragraphs, needle, value):
    for paragraph in paragraphs:
        if needle in get_word_paragraph_text(paragraph):
            set_word_paragraph_text(paragraph, value)
            return True
    return False


def update_word_exact_line(paragraphs, expected_text, value):
    for paragraph in paragraphs:
        if get_word_paragraph_text(paragraph).strip() == expected_text.strip():
            set_word_paragraph_text(paragraph, value)
            return True
    return False


def generate_pathology(payload, out_dir):
    if not os.path.exists(PATHOLOGY_TEMPLATE):
        raise FileNotFoundError("Could not find pathology.pdf")
    patient = payload.get("patient") or {}
    tests_required = clean_text(payload.get("tests_required"))
    if not build_patient_name(patient):
        raise ValueError("Please enter the patient name.")
    if not tests_required:
        raise ValueError("Please enter the requested tests.")

    doc = fitz.open(PATHOLOGY_TEMPLATE)
    page = doc[0]
    firstname, surname = split_patient_name(patient)
    surname_or_name = surname or clean_text(patient.get("name"))
    full_address = clean_text(patient.get("full_address")) or clean_text(patient.get("address"))
    sex = clean_text(patient.get("sex"))
    dob = format_display_date(patient.get("dob"))
    home_phone = clean_text(patient.get("home_phone")) or clean_text(patient.get("mobile_phone")) or clean_text(patient.get("phone"))
    request_date_text = format_display_date(payload.get("request_date")) or datetime.now().strftime("%d/%m/%Y")
    copy_reports_text = build_copy_reports_text(payload.get("copy_doctor") or {}, payload.get("copy_reports_to") or patient.get("referring_doctor"))

    top_last_address = "\n".join(part for part in [surname_or_name, full_address] if part)
    draw_textbox(page, "top_last_address", top_last_address, fontsize=8.3)
    draw_textbox(page, "top_given_names", firstname, fontsize=8.8)
    draw_textbox(page, "top_sex", sex, fontsize=9.0, min_fontsize=8.0, align=1)
    draw_textbox(page, "top_dob", dob, fontsize=8.8, min_fontsize=8.0, align=1)
    draw_textbox(page, "top_phone_home", home_phone, fontsize=8.0)
    draw_textbox(page, "top_tests", tests_required, fontsize=10.0, min_fontsize=7.0)
    draw_textbox(page, "top_notes", clean_text(payload.get("clinical_notes")), fontsize=8.0, min_fontsize=6.0)
    draw_textbox(page, "top_copy_reports", copy_reports_text, fontsize=8.0, min_fontsize=6.0)
    draw_text(page, "top_request_date_point", request_date_text, fontsize=9.0)

    draw_textbox(page, "bottom_surname", surname_or_name, fontsize=8.5)
    draw_textbox(page, "bottom_given_names", firstname, fontsize=8.5)
    draw_textbox(page, "bottom_sex", sex, fontsize=9.0, min_fontsize=8.0, align=1)
    draw_textbox(page, "bottom_dob", dob, fontsize=8.5, min_fontsize=8.0, align=1)
    draw_textbox(page, "bottom_address", full_address, fontsize=8.0, min_fontsize=6.5)
    draw_textbox(page, "bottom_phone_home", home_phone, fontsize=8.0)
    draw_textbox(page, "bottom_tests", tests_required, fontsize=9.2, min_fontsize=6.5)

    os.makedirs(out_dir, exist_ok=True)
    output_name = build_safe_filename(build_patient_name(patient), "pathology", "pdf")
    output_path = os.path.join(out_dir, output_name)
    doc.save(output_path)
    doc.close()
    return output_name, output_path, "application/pdf"


def generate_radiology(payload, out_dir):
    patient = payload.get("patient") or {}
    request_for = clean_text(payload.get("request_for"))
    if not build_patient_name(patient):
        raise ValueError("Please enter the patient name.")
    if not request_for:
        raise ValueError("Please enter what the scan is requested for.")

    doc = build_radiology_background()
    page = doc[0]
    patient_name = build_patient_name(patient)
    dob = format_display_date(patient.get("dob"))
    address = clean_text(patient.get("full_address")) or clean_text(patient.get("address"))
    phone = clean_text(patient.get("phone")) or clean_text(patient.get("home_phone")) or clean_text(patient.get("mobile_phone"))
    medicare = clean_text(patient.get("medicare_number")) or clean_text(patient.get("medicare"))
    request_date_text = format_display_date(payload.get("request_date")) or datetime.now().strftime("%d/%m/%Y")
    category_key = normalize_radiology_category(payload.get("patient_category"))

    draw_radiology_textbox(page, "name", patient_name, fontsize=13.0, min_fontsize=8.0)
    draw_radiology_textbox(page, "dob", dob, fontsize=13.0, min_fontsize=8.0)
    draw_radiology_textbox(page, "address", address, fontsize=12.0, min_fontsize=7.0)
    draw_radiology_textbox(page, "medicare", medicare, fontsize=12.0, min_fontsize=8.0)
    draw_radiology_textbox(page, "phone", phone, fontsize=12.0, min_fontsize=8.0)
    draw_radiology_textbox(page, "request_for", request_for, fontsize=14.0, min_fontsize=8.0)
    draw_radiology_textbox(page, "clinical_details", clean_text(payload.get("clinical_details")), fontsize=12.0, min_fontsize=7.0)
    draw_radiology_textbox(page, "date", request_date_text, fontsize=12.0, min_fontsize=8.0)
    draw_radiology_checkbox(page, category_key, bool(category_key))

    os.makedirs(out_dir, exist_ok=True)
    output_name = build_safe_filename(patient_name, "radiology", "pdf")
    output_path = os.path.join(out_dir, output_name)
    doc.save(output_path)
    doc.close()
    return output_name, output_path, "application/pdf"


def generate_ius(payload, out_dir):
    if not os.path.exists(IUS_TEMPLATE):
        raise FileNotFoundError("Could not find IUS_template.pdf")
    patient = payload.get("patient") or {}
    if not build_patient_name(patient):
        raise ValueError("Please enter the patient name.")

    doc = fitz.open(IUS_TEMPLATE)
    page = doc[0]
    sticker_rect = fitz.Rect(*IUS_LAYOUT["patient_sticker"])
    draw_filled_rect(page, sticker_rect)
    draw_rect_textbox(
        page,
        fitz.Rect(sticker_rect.x0 + 10, sticker_rect.y0 + 8, sticker_rect.x1 - 10, sticker_rect.y1 - 8),
        build_ius_patient_sticker_text(patient),
        fontsize=9.6,
        min_fontsize=7.0,
    )
    request_date_text = format_display_date(payload.get("request_date")) or datetime.now().strftime("%d/%m/%Y")
    draw_rect_textbox(page, fitz.Rect(*IUS_LAYOUT["date"]), request_date_text, fontsize=10.0, min_fontsize=8.0)
    urgent_option = normalize_yes_no(payload.get("urgent_referral"))
    draw_checkbox_at(page, IUS_LAYOUT["urgent_yes"], urgent_option == "yes")
    draw_checkbox_at(page, IUS_LAYOUT["urgent_no"], urgent_option == "no")
    reason_values = {clean_text(r).lower() for r in (payload.get("reasons") or [])}
    draw_checkbox_at(page, IUS_LAYOUT["reason_symptoms"], "symptoms" in reason_values)
    draw_checkbox_at(page, IUS_LAYOUT["reason_ibd"], "ibd" in reason_values)
    draw_checkbox_at(page, IUS_LAYOUT["reason_incomplete_colonoscopy"], "incomplete_colonoscopy" in reason_values)
    draw_rect_textbox(page, fitz.Rect(*IUS_LAYOUT["medical_history"]), clean_text(payload.get("medical_history")), fontsize=10.0, min_fontsize=7.0)
    abnormal_line = " | ".join(p for p in [clean_text(payload.get("abnormal_markers")), clean_text(payload.get("abnormal_markers_result"))] if p)
    draw_rect_textbox(page, fitz.Rect(*IUS_LAYOUT["abnormal_markers_result"]), abnormal_line, fontsize=9.4, min_fontsize=7.0)
    calp_line = " | ".join(p for p in [clean_text(payload.get("faecal_calprotectin")), clean_text(payload.get("faecal_calprotectin_result"))] if p)
    draw_rect_textbox(page, fitz.Rect(*IUS_LAYOUT["faecal_calprotectin_result"]), calp_line, fontsize=9.4, min_fontsize=7.0)
    pregnant_option = normalize_yes_no(payload.get("pregnant"))
    draw_checkbox_at(page, IUS_LAYOUT["pregnant_yes"], pregnant_option == "yes")
    draw_checkbox_at(page, IUS_LAYOUT["pregnant_no"], pregnant_option == "no")
    draw_rect_textbox(page, fitz.Rect(*IUS_LAYOUT["gestation_weeks"]), clean_text(payload.get("gestation_weeks")), fontsize=9.4, min_fontsize=7.0)

    os.makedirs(out_dir, exist_ok=True)
    output_name = build_safe_filename(build_patient_name(patient), "ius", "pdf")
    output_path = os.path.join(out_dir, output_name)
    doc.save(output_path)
    doc.close()
    return output_name, output_path, "application/pdf"


def generate_manometry(payload, out_dir):
    if not os.path.exists(MANOMETRY_TEMPLATE):
        raise FileNotFoundError("Could not find Manometry_Referral_Form.docx")
    patient = payload.get("patient") or {}
    if not build_patient_name(patient):
        raise ValueError("Please enter the patient name.")

    with zipfile.ZipFile(MANOMETRY_TEMPLATE, "r") as src:
        archive_entries = {name: src.read(name) for name in src.namelist()}
    document_xml = archive_entries.get("word/document.xml")
    if not document_xml:
        raise ValueError("Manometry template is missing word/document.xml")

    root = ET.fromstring(document_xml)
    paragraphs = list(iter_word_paragraphs(root))
    patient_name = build_patient_name(patient)
    patient_phone = clean_text(patient.get("home_phone") or patient.get("mobile_phone") or patient.get("phone"))
    patient_email = clean_text(patient.get("email"))
    patient_urn = clean_text(patient.get("urn"))
    address_line_1, address_line_2 = get_patient_address_lines(patient)
    referral_date_text = format_display_date(payload.get("request_date")) or format_display_date(datetime.now().strftime("%Y-%m-%d"))

    update_word_exact_line(paragraphs, "URN………………………………………………………………", f"URN {patient_urn}")
    update_word_exact_line(paragraphs, "NAME……………………………………………………………", f"NAME {patient_name}")
    update_word_exact_line(paragraphs, "Date of Birth………………………………………………….", f"Date of Birth {format_display_date(patient.get('dob'))}")
    update_word_exact_line(paragraphs, "Address………………………………………………………….", f"Address {address_line_1}")
    update_word_exact_line(paragraphs, "Phone: ………………………………………………………….", f"Phone: {patient_phone}")
    update_word_exact_line(paragraphs, "Email……………………………………………………………..", f"Email {patient_email}")
    update_word_exact_line(paragraphs, "Date of Referral:  .............................................", f"Date of Referral: {referral_date_text}")
    update_word_exact_line(paragraphs, "………………………………………………………………………", address_line_2)

    test_values = {clean_text(item).lower() for item in (payload.get("tests") or [])}
    update_word_checkbox_label(paragraphs, "OESOPHAGEAL MANOMETRY", "oesophageal_manometry" in test_values)
    update_word_checkbox_label(paragraphs, "24 HOUR PH STUDY (WITH MANOMETRY)", "24_hour_ph_study" in test_values)
    on_ppi = clean_text(payload.get("on_ppi")).lower()
    update_word_contains(paragraphs, "ON PPI", f"{'☒' if on_ppi == 'on' else '☐'} ON PPI")
    update_word_contains(paragraphs, "OFF PPI", f"{'☒' if on_ppi == 'off' else '☐'} OFF PPI")
    update_word_checkbox_label(paragraphs, "24 PH IMPEDENCE", "24_ph_impedance" in test_values)

    indication_values = {clean_text(item).lower() for item in (payload.get("indications") or [])}
    indication_labels = {
        "dysphagia": "Dysphagia",
        "consideration_for_poem": "Consideration for POEM",
        "hx_of_oesophageal_spasm": "Hx of Oesophageal Spasm",
        "heart_burn": "Heart burn",
        "erosive_oesophagitis_despite_ppi": "Erosive Oesophagitis despite PPI",
        "hx_of_achalasia": "Hx of Achalasia",
        "regurgitation": "Regurgitation",
        "consideration_for_fundoplication": "Consideration for fundoplication",
        "hx_of_motility_disorder": "Hx of “Motility Disorder”",
        "atypical_chest_pain": "Atypical Chest pain",
        "consideration_for_hellers_myotomy": "Consideration for Hellers Myotomy",
        "post_fundoplication": "POST Fundoplication",
    }
    for key, label in indication_labels.items():
        update_word_contains(paragraphs, label, f"{'☒' if key in indication_values else '☐'} {label}")

    other_text = clean_text(payload.get("other_indication"))
    update_word_contains(paragraphs, "Other", f"{'☒' if other_text else '☐'} Other {other_text}".rstrip())
    update_word_contains(paragraphs, "CLINICAL DETAILS:", f"CLINICAL DETAILS: {compact_single_line(payload.get('clinical_details'))}")
    update_word_contains(paragraphs, "When was the last Gastroscopy?", f"When was the last Gastroscopy? {clean_text(payload.get('last_gastroscopy'))}")
    update_word_contains(paragraphs, "What were the results?", f"What were the results? {compact_single_line(payload.get('gastroscopy_results'))}")
    update_word_contains(paragraphs, "Prior Gastric or Oesophageal Surgery details:", f"Prior Gastric or Oesophageal Surgery details: {compact_single_line(payload.get('surgery_details'))}")

    referrer = payload.get("referrer") or {}
    update_word_contains(paragraphs, "NAME:", f"NAME: {clean_text(referrer.get('name')) or 'Dr Chamara Basnayake'}")
    update_word_contains(paragraphs, "ADDRESS", f"ADDRESS {compact_single_line(referrer.get('clinic') or referrer.get('address'))}")
    update_word_contains(paragraphs, "PHONE", f"PHONE {clean_text(referrer.get('phone'))}")
    update_word_contains(paragraphs, "DEPARTMENT", f"DEPARTMENT {clean_text(referrer.get('department')) or 'Gastroenterology'}")
    update_word_contains(paragraphs, "PROVIDER NUMBER", f"PROVIDER NUMBER {clean_text(referrer.get('provider_number'))}")
    update_word_contains(paragraphs, "FAX", f"FAX {clean_text(referrer.get('fax'))}")
    update_word_contains(paragraphs, "SIGNATURE & DATE", f"SIGNATURE & DATE {clean_text(referrer.get('signature_date')) or referral_date_text}")
    update_word_contains(paragraphs, "Medication name:", f"Medication name: {compact_single_line(payload.get('medications'))}")

    archive_entries["word/document.xml"] = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    os.makedirs(out_dir, exist_ok=True)
    output_name = build_safe_filename(patient_name, "manometry", "docx")
    output_path = os.path.join(out_dir, output_name)
    with zipfile.ZipFile(output_path, "w", compression=zipfile.ZIP_DEFLATED) as dest:
        for name, content in archive_entries.items():
            dest.writestr(name, content)
    return output_name, output_path, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def build_iron_patient_sticker_text(patient, is_small=False):
    patient_name = build_patient_name(patient)
    dob = format_display_date(patient.get("dob"))
    urn = clean_text(patient.get("urn"))
    medicare = clean_text(patient.get("medicare_number")) or clean_text(patient.get("medicare"))
    address = clean_text(patient.get("full_address")) or clean_text(patient.get("address"))
    phone = clean_text(patient.get("phone")) or clean_text(patient.get("home_phone")) or clean_text(patient.get("mobile_phone"))
    email = clean_text(patient.get("email"))
    private_health = clean_text(patient.get("private_health"))

    lines = []
    if is_small:
        if patient_name:
            lines.append(f"Name: {patient_name}")
        if dob or urn:
            lines.append(f"DOB: {dob or 'N/A'}  URN: {urn or 'N/A'}")
        if medicare:
            lines.append(f"Medicare: {medicare}")
        if private_health:
            lines.append(f"Private Health: {private_health}")
        if phone:
            lines.append(f"Phone: {phone}")
        if email:
            lines.append(f"Email: {email}")
        if address:
            lines.append(f"Address: {address}")
    else:
        if patient_name:
            lines.append(f"Patient Name: {patient_name}")
        second_line = []
        if dob:
            second_line.append(f"DOB: {dob}")
        if urn:
            second_line.append(f"URN: {urn}")
        if second_line:
            lines.append("   |   ".join(second_line))
        third_line = []
        if medicare:
            third_line.append(f"Medicare No: {medicare}")
        if private_health:
            third_line.append(f"Private Health: {private_health}")
        if third_line:
            lines.append("   |   ".join(third_line))
        if phone:
            lines.append(f"Phone: {phone}")
        if email:
            lines.append(f"Email: {email}")
        if address:
            lines.append(f"Address: {address}")
    return "\n".join(lines)


def generate_public_iron(payload, out_dir):
    if not os.path.exists(PUBLIC_IRON_TEMPLATE):
        raise FileNotFoundError("Could not find Iron Infusion Referral Form.pdf")
    patient = payload.get("patient") or {}
    if not build_patient_name(patient):
        raise ValueError("Please enter the patient name.")
    form = payload.get("form") or {}
    if not isinstance(form, dict):
        raise ValueError("Invalid referral fields.")
    values = dict(form)
    name_parts = re.sub(r"^(?:Mr|Mrs|Ms|Miss|Dr)\.?\s+", "", build_patient_name(patient), flags=re.I).split()
    defaults = {
        "urn": patient.get("urn", ""),
        "surname": patient.get("surname") or (name_parts[-1] if name_parts else ""),
        "given_name": patient.get("firstname") or " ".join(name_parts[:-1]),
        "dob": patient.get("dob", ""),
        "date": payload.get("request_date") or "",
    }
    for key, value in defaults.items():
        if not values.get(key):
            values[key] = value
    doc = fitz.open(PUBLIC_IRON_TEMPLATE)
    fill_public_iron(doc, values, payload.get("signature_image"))

    os.makedirs(out_dir, exist_ok=True)
    output_name = build_safe_filename(build_patient_name(patient), "public_iron", "pdf")
    output_path = os.path.join(out_dir, output_name)
    doc.save(output_path)
    doc.close()
    return output_name, output_path, "application/pdf"


def generate_private_iron(payload, out_dir):
    if not os.path.exists(PRIVATE_IRON_TEMPLATE):
        raise FileNotFoundError("Could not find private Iron infusion.pdf")
    patient = payload.get("patient") or {}
    if not build_patient_name(patient):
        raise ValueError("Please enter the patient name.")

    doc = fitz.open(PRIVATE_IRON_TEMPLATE)
    page1 = doc[0]
    sticker_rect1 = fitz.Rect(230, 470, 1600, 715)
    draw_filled_rect(page1, sticker_rect1)
    draw_rect_textbox(
        page1,
        fitz.Rect(sticker_rect1.x0 + 15, sticker_rect1.y0 + 10, sticker_rect1.x1 - 15, sticker_rect1.y1 - 10),
        build_iron_patient_sticker_text(patient, is_small=False),
        fontsize=20.0,
        min_fontsize=12.0,
    )
    page2 = doc[1]
    sticker_rect2 = fitz.Rect(1000, 1850, 1420, 2250)
    draw_filled_rect(page2, sticker_rect2)
    draw_rect_textbox(
        page2,
        fitz.Rect(sticker_rect2.x0 + 10, sticker_rect2.y0 + 10, sticker_rect2.x1 - 10, sticker_rect2.y1 - 10),
        build_iron_patient_sticker_text(patient, is_small=True),
        fontsize=18.0,
        min_fontsize=12.0,
        rotate=270,
    )
    os.makedirs(out_dir, exist_ok=True)
    output_name = build_safe_filename(build_patient_name(patient), "private_iron", "pdf")
    output_path = os.path.join(out_dir, output_name)
    doc.save(output_path)
    doc.close()
    return output_name, output_path, "application/pdf"


def build_endoscopy_patient_sticker_text(patient):
    patient_name = build_patient_name(patient)
    dob = format_display_date(patient.get("dob"))
    phone = clean_text(patient.get("mobile_phone")) or clean_text(patient.get("phone")) or clean_text(patient.get("home_phone"))
    urn = clean_text(patient.get("urn"))
    medicare = clean_text(patient.get("medicare_number")) or clean_text(patient.get("medicare"))
    lines = []
    if patient_name:
        lines.append(f"Name: {patient_name}")
    dob_line_parts = []
    if dob:
        dob_line_parts.append(f"DOB: {dob}")
    if urn:
        dob_line_parts.append(f"URN: {urn}")
    if dob_line_parts:
        lines.append("  ".join(dob_line_parts))
    if phone:
        lines.append(f"Mob: {phone}")
    if medicare:
        lines.append(f"Medicare: {medicare}")
    return "\n".join(lines)


def generate_endoscopy(payload, out_dir):
    patient = payload.get("patient") or {}
    if not build_patient_name(patient):
        raise ValueError("Please enter the patient name.")
    category = str(payload.get("category") or "").strip()
    if category not in ("1", "2", "3"):
        raise ValueError("Please select a triage category (1, 2, or 3).")

    loc_key = (payload.get("location") or "mains").strip().lower()
    proc_key = (payload.get("procedure") or "colonoscopy").strip().lower()
    if proc_key not in ENDOSCOPY_PAGE_1_TEMPLATES:
        proc_key = "colonoscopy"
    if loc_key not in ENDOSCOPY_PAGE_2_TEMPLATES:
        loc_key = "mains"

    p1_template = ENDOSCOPY_PAGE_1_TEMPLATES[proc_key]
    p2_template = ENDOSCOPY_PAGE_2_TEMPLATES[loc_key][proc_key]
    if not os.path.exists(p1_template):
        raise FileNotFoundError(f"Could not find template {p1_template}")
    if not os.path.exists(p2_template):
        raise FileNotFoundError(f"Could not find template {p2_template}")

    doc1 = fitz.open(p1_template)
    doc2 = fitz.open(p2_template)
    page1 = doc1[0]
    page2 = doc2[0]

    sticker_text = build_endoscopy_patient_sticker_text(patient)
    sticker_rect = fitz.Rect(440, 36, 575, 140)
    sticker_text_rect = fitz.Rect(445, 41, 570, 135)

    draw_filled_rect(page1, sticker_rect)
    draw_rect_textbox(page1, sticker_text_rect, sticker_text, fontsize=8.5, min_fontsize=6.0)

    formatted_date = format_display_date(payload.get("request_date")) or datetime.now().strftime("%d/%m/%Y")
    ref_date_rect = fitz.Rect(355, 175, 450, 192)
    draw_filled_rect(page1, ref_date_rect, fill=(1, 1, 1), border=(1, 1, 1))
    draw_rect_textbox(page1, ref_date_rect, formatted_date, fontsize=9.0)

    category_coords = {"1": (150, 220), "2": (269, 220), "3": (407, 221)}
    cx, cy = category_coords[category]
    page1.insert_text((cx, cy), "X", fontsize=11, fontname="hebo", color=(0, 0, 0))

    if loc_key == "mains":
        draw_filled_rect(page1, fitz.Rect(296, 798, 309, 811), fill=(1, 1, 1), border=(1, 1, 1))
        draw_filled_rect(page1, fitz.Rect(297, 799, 307, 809), fill=(1, 1, 1), border=(0.2, 0.2, 0.2))
        page1.insert_text((327, 809), "X", fontsize=11, fontname="hebo", color=(0, 0, 0))

    diabetes_plan = clean_text(payload.get("diabetes_plan"))
    if diabetes_plan:
        diab_rect = fitz.Rect(80, 715, 348, 746)
        draw_filled_rect(page1, diab_rect)
        draw_rect_textbox(page1, fitz.Rect(diab_rect.x0 + 4, diab_rect.y0 + 3, diab_rect.x1 - 4, diab_rect.y1 - 3), diabetes_plan, fontsize=8.0, min_fontsize=5.5)

    blood_thinners_plan = clean_text(payload.get("blood_thinners_plan"))
    if blood_thinners_plan:
        blood_rect = fitz.Rect(362, 693, 578, 796)
        draw_filled_rect(page1, blood_rect)
        draw_rect_textbox(page1, fitz.Rect(blood_rect.x0 + 5, blood_rect.y0 + 5, blood_rect.x1 - 5, blood_rect.y1 - 5), blood_thinners_plan, fontsize=8.0, min_fontsize=5.5)

    draw_filled_rect(page2, sticker_rect)
    draw_rect_textbox(page2, sticker_text_rect, sticker_text, fontsize=8.5, min_fontsize=6.0)
    patient_name = build_patient_name(patient)
    draw_rect_textbox(page2, fitz.Rect(110, 680, 280, 698), patient_name, fontsize=9.5)
    draw_rect_textbox(page2, fitz.Rect(455, 740, 550, 756), formatted_date, fontsize=9.5)

    doc1.insert_pdf(doc2)
    os.makedirs(out_dir, exist_ok=True)
    output_name = build_safe_filename(patient_name, "SVHM_endoscopy", "pdf")
    output_path = os.path.join(out_dir, output_name)
    doc1.save(output_path)
    doc1.close()
    doc2.close()
    return output_name, output_path, "application/pdf"


def load_env():
    env_path = os.path.join(PROJECT_ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip().strip("'\"")
                os.environ.setdefault(key, val)


def run_swift_ocr(image_path):
    binary_path = os.path.join(BASE_DIR, "ocr")
    swift_script = os.path.join(BASE_DIR, "ocr.swift")
    if os.path.exists(binary_path) and os.access(binary_path, os.X_OK):
        cmd = [binary_path, image_path]
    elif os.path.exists(swift_script):
        cmd = ["swift", swift_script, image_path]
    else:
        raise FileNotFoundError("OCR binary/script not found")
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return json.loads(result.stdout)


def parse_genie_demographics(ocr_data):
    if not isinstance(ocr_data, dict):
        return None
    items = ocr_data.get("items", [])
    raw_text = ocr_data.get("raw_text", "")
    labels_present = sum(1 for label in ["First Name:", "Surname:", "Address 1:", "DOB:", "Medicare No:"] if label in raw_text)
    if labels_present < 2:
        return None

    def get_right_of(label, max_ydiff=0.025, max_x=None):
        matches = [it for it in items if it["text"].startswith(label)]
        if not matches:
            return ""
        lbl = matches[0]
        lbl_right = lbl["x"] + lbl["w"]
        lbl_y = lbl["y"]
        limit_x = max_x if max_x is not None else (lbl_right + 0.22)
        candidates = [
            it for it in items
            if abs(it["y"] - lbl_y) <= max_ydiff
            and it["x"] >= (lbl["x"] + lbl["w"] - 0.01)
            and it["x"] <= limit_x
            and it["text"] != lbl["text"]
        ]
        candidates.sort(key=lambda it: it["x"])
        if candidates:
            val = candidates[0]["text"].strip()
            return "" if val.endswith(":") else val
        return ""

    first_name = get_right_of("First Name:", max_x=0.29)
    surname = get_right_of("Surname:", max_x=0.29)
    title = get_right_of("Title:", max_x=0.29)
    address1 = get_right_of("Address 1:", max_x=0.54)
    address2 = get_right_of("Address 2:", max_x=0.54)
    suburb = get_right_of("Suburb:", max_x=0.54)
    state = get_right_of("State:", max_x=0.45)
    dob_raw = get_right_of("DOB:", max_x=0.72)
    full_name = f"{first_name} {surname}".strip()

    postcode = ""
    state_matches = [it for it in items if it["text"].startswith("State:")]
    if state_matches:
        lbl = state_matches[0]
        same_line = [it for it in items if abs(it["y"] - lbl["y"]) <= 0.025 and it["x"] > lbl["x"]]
        for it in same_line:
            m = re.search(r"\b(\d{4})\b", it["text"])
            if m:
                postcode = m.group(1)
                break

    address_parts = [p for p in [address1, address2, suburb, state, postcode] if p]
    full_address = ", ".join(address_parts)

    dob = ""
    if dob_raw:
        m = re.search(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})", dob_raw)
        if m:
            d, mon, y = m.groups()
            dob = f"{y}-{int(mon):02d}-{int(d):02d}"

    phone = ""
    for it in items:
        m = re.search(r"(?:04\d{2}[\s.-]?\d{3}[\s.-]?\d{3}|0\d{9})", it["text"])
        if m:
            phone = m.group(0).replace(" ", "").replace("-", "")
            break

    email = ""
    for it in items:
        m = re.search(r"([a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+)", it["text"])
        if m:
            email = m.group(1)
            break

    medicare = get_right_of("Medicare No:")
    if medicare:
        m = re.search(r"(\d{4}\s?\d{5}\s?\d|\d{10})", medicare)
        if m:
            medicare = m.group(1)
    else:
        for it in items:
            m = re.search(r"\b(\d{4}\s\d{5}\s\d)\b", it["text"])
            if m:
                medicare = m.group(1)
                break

    medicare_ref = ""
    for it in items:
        m = re.search(r"Ref:\s*(\d+)", it["text"])
        if m:
            medicare_ref = m.group(1)
            break

    account_type = get_right_of("Account Type:", max_x=0.30)
    private_fund = get_right_of("Private Fund:", max_x=0.30)
    private_health = private_fund if (private_fund and not private_fund.startswith("Select") and not private_fund.startswith("UPI")) else account_type

    gp = ""
    gp_matches = [it for it in items if it["text"].startswith("Usual GP:")]
    if gp_matches:
        lbl = gp_matches[0]
        same_line = [it for it in items if abs(it["y"] - lbl["y"]) <= 0.03 and it["x"] > lbl["x"] and "Select" not in it["text"]]
        if same_line:
            gp = same_line[-1]["text"].strip()

    urn = get_right_of("Chart:")

    return {
        "name": full_name,
        "firstname": first_name,
        "surname": surname,
        "title": title,
        "dob": dob,
        "address": full_address,
        "full_address": full_address,
        "suburb": suburb,
        "phone": phone,
        "mobile_phone": phone,
        "email": email,
        "medicare": medicare,
        "medicare_number": medicare,
        "medicare_ref_number": medicare_ref,
        "private_health": private_health,
        "urn": urn,
        "referring_doctor": gp,
        "usual_gp": gp,
        "provider": "Apple Vision (Native)",
    }


def extract_demographics_with_llm(ocr_text):
    gemini_key = os.environ.get("GEMINI_API_KEY")
    groq_key = os.environ.get("GROQ_API_KEY")
    prompt = f"""You are a precise data extraction tool. Extract the patient demographics and referral details from the following raw OCR or referral text.
Format the output as a JSON object with the following keys:
- "name" (Full Name of the patient)
- "dob" (Date of birth in YYYY-MM-DD format, null if not present)
- "sex" (M/F/Other, null if not present)
- "urn" (URN / Patient ID / MRN, null if not present)
- "medicare" (Medicare number, null if not present)
- "private_health" (Private Health Insurance provider or policy, null if not present)
- "phone" (Phone number, null if not present)
- "email" (Email address, null if not present)
- "address" (Full address, null if not present)
- "request_for" (Requested scan/procedure/test, null if not present)
- "clinical_details" (Clinical indication/symptoms/history, null if not present)

OCR Text:
---
{ocr_text}
---

Return ONLY the raw JSON object."""
    errors = []
    if gemini_key:
        try:
            model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}"
            req = urllib.request.Request(
                url,
                data=json.dumps({
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"responseMimeType": "application/json"},
                }).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=20) as res:
                response_data = json.loads(res.read().decode("utf-8"))
                text_content = response_data["candidates"][0]["content"]["parts"][0]["text"].strip()
                text_content = re.sub(r"^```(?:json)?\s*|\s*```$", "", text_content).strip()
                result = json.loads(text_content)
                result["provider"] = f"Gemini ({model})"
                return result
        except Exception as exc:
            errors.append(f"Gemini failed: {exc}")

    if groq_key:
        try:
            model = os.environ.get("GROQ_MODEL", "meta-llama/llama-4-scout-17b-16e-instruct")
            req = urllib.request.Request(
                "https://api.groq.com/openai/v1/chat/completions",
                data=json.dumps({
                    "model": model,
                    "messages": [{"role": "user", "content": prompt}],
                    "response_format": {"type": "json_object"},
                }).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {groq_key}",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=20) as res:
                response_data = json.loads(res.read().decode("utf-8"))
                text_content = response_data["choices"][0]["message"]["content"].strip()
                text_content = re.sub(r"^```(?:json)?\s*|\s*```$", "", text_content).strip()
                result = json.loads(text_content)
                result["provider"] = "Groq (Llama 4)"
                return result
        except Exception as exc:
            errors.append(f"Groq failed: {exc}")

    return {"error": "No LLM provider succeeded", "details": errors or ["No GEMINI_API_KEY or GROQ_API_KEY configured."]}


def parse_ocr_demographics(ocr_data):
    parsed = parse_genie_demographics(ocr_data)
    if parsed and parsed.get("name"):
        return parsed
    raw_text = ocr_data.get("raw_text", "") if isinstance(ocr_data, dict) else str(ocr_data or "")
    if not raw_text.strip():
        return {"error": "No text extracted from image"}
    return extract_demographics_with_llm(raw_text)


def scan_genie_xml_directory(xml_dir):
    target_dir = clean_text(xml_dir) or DEFAULT_XML_DIR
    if not os.path.exists(target_dir):
        raise FileNotFoundError(f"XML directory not found: {target_dir}")

    patients_list = []
    doctors_list = []
    seen_patients = set()
    seen_doctors = set()
    files_scanned = 0

    for root, _, files in os.walk(target_dir):
        for file_name in files:
            if not file_name.lower().endswith(".xml"):
                continue
            files_scanned += 1
            filepath = os.path.join(root, file_name)
            try:
                with open(filepath, "r", encoding="utf-8", errors="ignore") as fh:
                    content = fh.read()

                if "<addressbook>" in content:
                    for ab_block in re.finditer(r"<addressbook>(.*?)</addressbook>", content, re.IGNORECASE | re.DOTALL):
                        block = ab_block.group(1)
                        name = extract_tag(block, "fullname")
                        if not name:
                            title = extract_tag(block, "title")
                            fname = extract_tag(block, "firstname")
                            sname = extract_tag(block, "surname")
                            name = f"{title} {fname} {sname}".strip()
                        email = extract_tag(block, "emailaddress")
                        clinic = extract_tag(block, "clinic")
                        norm_doc = re.sub(r"\s+", " ", name.lower()).strip()
                        if name and norm_doc not in seen_doctors:
                            seen_doctors.add(norm_doc)
                            doctors_list.append({"name": name, "email": email, "clinic": clinic})

                if "<patient>" not in content and "<patient " not in content:
                    continue

                for pat_block in re.finditer(r"<patient>(.*?)</patient>", content, re.IGNORECASE | re.DOTALL):
                    block = pat_block.group(1)
                    fname = extract_tag(block, "firstname")
                    sname = extract_tag(block, "surname")
                    name = extract_tag(block, "fullname") or f"{fname} {sname}".strip()
                    if not name:
                        continue
                    dob = normalize_iso_date(extract_tag(block, "dob"))
                    norm_pat = re.sub(r"\s+", " ", name.lower()).strip()
                    key = f"{norm_pat}|{dob}"
                    if key in seen_patients:
                        continue
                    seen_patients.add(key)

                    suburb = extract_tag(block, "suburb")
                    full_address = ", ".join(
                        part for part in [
                            extract_tag(block, "addressline1"),
                            extract_tag(block, "addressline2"),
                            suburb,
                            extract_tag(block, "state"),
                            extract_tag(block, "postcode"),
                        ] if part
                    )
                    medicare_number = extract_tag(block, "medicarenum")
                    medicare_ref_number = extract_tag(block, "medicarerefnum")
                    mobile_phone = extract_tag(block, "mobilephone")
                    home_phone = extract_tag(block, "homephone")

                    patients_list.append({
                        "name": name,
                        "firstname": fname,
                        "surname": sname,
                        "dob": dob,
                        "sex": extract_tag(block, "sex"),
                        "address": full_address,
                        "full_address": full_address,
                        "suburb": suburb,
                        "mobile_phone": mobile_phone,
                        "home_phone": home_phone,
                        "phone": mobile_phone or home_phone,
                        "email": extract_tag(block, "emailaddress"),
                        "medicare_number": medicare_number,
                        "medicare_ref_number": medicare_ref_number,
                        "medicare": format_medicare_value(medicare_number, medicare_ref_number),
                        "urn": extract_tag(block, "urnum") or extract_tag(block, "urn") or extract_tag(block, "externalid"),
                        "usual_gp": extract_tag(block, "usualgp"),
                        "referring_doctor": extract_tag(block, "referringdoctor"),
                        "referral_date": normalize_iso_date(extract_tag(block, "referraldate")),
                    })
            except Exception as exc:
                print(f"Error reading {file_name}: {exc}", file=sys.stderr)

    patients_list.sort(key=lambda item: item["name"])
    doctors_list.sort(key=lambda item: item["name"])
    return patients_list, doctors_list, files_scanned


GENERATORS = {
    "pathology": generate_pathology,
    "radiology": generate_radiology,
    "ius": generate_ius,
    "manometry": generate_manometry,
    "public-iron": generate_public_iron,
    "private-iron": generate_private_iron,
    "endoscopy": generate_endoscopy,
}


def handle_request(req):
    action = req.get("action")
    if action == "public-iron-fields":
        return {"ok": True, "fields": PUBLIC_IRON_FIELDS}

    if action == "generate":
        form_type = req.get("formType")
        payload = req.get("payload") or {}
        output_dir = req.get("outputDir")
        if form_type not in GENERATORS:
            raise ValueError(f"Unsupported form type: {form_type}")
        if not output_dir:
            raise ValueError("outputDir is required")

        target_subdir = os.path.join(output_dir, form_type)
        output_name, output_path, mime_type = GENERATORS[form_type](payload, target_subdir)

        outlook_opened = False
        outlook_error = None
        if payload.get("open_outlook"):
            try:
                patient_name = build_patient_name(payload.get("patient") or {})
                cfg = get_default_email_config(form_type, patient_name)
                write_outlook_draft(
                    payload.get("email_subject") or cfg["subject"],
                    output_path,
                    to_recipients=payload.get("to_recipients") or cfg["to_recipients"],
                    cc_recipients=payload.get("cc_recipients") or cfg["cc_recipients"],
                    sender_email=payload.get("sender_email") or cfg["sender_email"],
                )
                outlook_opened = True
            except Exception as exc:
                outlook_error = str(exc)

        return {
            "ok": True,
            "filename": output_name,
            "relativePath": f"{form_type}/{output_name}",
            "filePath": output_path,
            "mimeType": mime_type,
            "outlookOpened": outlook_opened,
            "outlookError": outlook_error,
        }

    if action == "open-outlook":
        file_path = req.get("filePath")
        if not file_path or not os.path.exists(file_path):
            raise FileNotFoundError(f"Generated file not found: {file_path}")
        form_type = req.get("formType") or ""
        patient_name = req.get("patientName") or ""
        cfg = get_default_email_config(form_type, patient_name)
        recipient = req.get("recipient")
        to_recipients = [recipient] if recipient else cfg["to_recipients"]
        write_outlook_draft(
            req.get("subject") or cfg["subject"],
            file_path,
            to_recipients=to_recipients,
            cc_recipients=cfg["cc_recipients"],
            sender_email=cfg["sender_email"],
        )
        return {"ok": True}

    if action == "ocr-capture":
        load_env()
        temp_img = "/tmp/referral_screenshot.png"
        if os.path.exists(temp_img):
            try:
                os.remove(temp_img)
            except Exception:
                pass
        subprocess.run(["screencapture", "-i", temp_img], check=True)
        if not os.path.exists(temp_img):
            raise ValueError("No screenshot was taken")
        try:
            ocr_data = run_swift_ocr(temp_img)
        finally:
            try:
                os.remove(temp_img)
            except Exception:
                pass
        raw_text = ocr_data.get("raw_text", "")
        if not raw_text:
            raise ValueError("OCR failed to extract any text from screenshot")
        demographics = parse_ocr_demographics(ocr_data)
        if "error" in demographics:
            return {"ok": False, "error": demographics["error"], "details": demographics.get("details"), "rawText": raw_text}
        return {"ok": True, "rawText": raw_text, "demographics": demographics}

    if action == "ocr-upload":
        load_env()
        image_path = req.get("imagePath")
        if not image_path or not os.path.exists(image_path):
            raise FileNotFoundError("Image file not found")
        ocr_data = run_swift_ocr(image_path)
        raw_text = ocr_data.get("raw_text", "")
        if not raw_text:
            raise ValueError("OCR failed to extract any text from image")
        demographics = parse_ocr_demographics(ocr_data)
        if "error" in demographics:
            return {"ok": False, "error": demographics["error"], "details": demographics.get("details"), "rawText": raw_text}
        return {"ok": True, "rawText": raw_text, "demographics": demographics}

    if action == "ocr-text":
        load_env()
        text = clean_text(req.get("text"))
        if not text:
            raise ValueError("No text provided")
        demographics = extract_demographics_with_llm(text)
        if "error" in demographics:
            return {"ok": False, "error": demographics["error"], "details": demographics.get("details")}
        return {"ok": True, "rawText": text, "demographics": demographics}

    if action == "scan-genie-xml":
        xml_dir = req.get("xmlDir") or DEFAULT_XML_DIR
        patients, doctors, files_scanned = scan_genie_xml_directory(xml_dir)
        return {
            "ok": True,
            "xmlDir": xml_dir,
            "filesScanned": files_scanned,
            "patients": patients,
            "doctors": doctors,
        }

    raise ValueError(f"Unknown action: {action}")


def main():
    try:
        raw_input = sys.stdin.read()
        req = json.loads(raw_input) if raw_input.strip() else {}
        with contextlib.redirect_stdout(sys.stderr):
            response = handle_request(req)
        sys.stdout.write(json.dumps(response))
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
