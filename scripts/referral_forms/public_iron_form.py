"""Field map for the SV 1239 07/26 public iron referral (990 x 1400 reference)."""
import base64
import re

# Coordinates follow the printed form. Shared schema keeps browser and PDF fields aligned.
FIELDS = []


def field(name, label, group, rect, kind="text", options=None):
    FIELDS.append(dict(name=name, label=label, group=group, rect=rect, kind=kind, options=options or []))


field("urn", "URN / Patient ID", "Patient", [640, 37, 933, 61])
field("surname", "Surname", "Patient", [650, 70, 933, 94])
field("given_name", "Given name", "Patient", [670, 103, 933, 127])
field("dob", "Date of birth", "Patient", [640, 137, 933, 161])
field("admitting_unit", "Admitting unit", "Referral", [225, 315, 397, 343])
field("date", "Referral date", "Referral", [453, 315, 608, 343])
field("weight", "Weight (kg)", "Referral", [713, 315, 938, 343])
field("indication", "Clinical indication for iron infusion", "Referral", [100, 378, 608, 407], "multiline")
field("previous_infusion", "Previous iron infusion", "History", [842, 348, 938, 376], "choice", ["Yes", "No"])
field("issues", "Any issues with previous infusion", "History", [768, 380, 938, 407], "choice", ["Yes", "No"])
field("pregnant", "Pregnant", "History", [235, 412, 395, 439], "choice", ["Yes", "No"])
field("weeks", "Pregnancy weeks", "History", [463, 412, 608, 439])
field("issue_details", "If issues, please list", "History", [755, 412, 938, 439])
field("ferinject", "Ferinject", "Product", [112, 481, 134, 503], "checkbox")
field("ferinject_dose", "Ferinject dose (grams)", "Product", [662, 478, 720, 504])
field("monofer", "Monofer", "Product", [112, 513, 134, 535], "checkbox")
field("monofer_dose", "Monofer dose (grams)", "Product", [662, 510, 720, 536])
field("staff_notes", "Notes to infusion centre (pre-meds, history, current medications)", "Referral", [100, 622, 608, 687], "multiline")
# Separate checkboxes retain the original printed urgency options.
field("urgent", "1 to 2 weeks", "Clinical urgency", [733, 626, 754, 650], "checkbox")
field("next_available", "Next available", "Clinical urgency", [733, 662, 754, 684], "checkbox")
field("svha_pathology", "SVHA Pathology", "Pathology", [112, 780, 134, 802], "checkbox")
field("external_pathology", "External pathology", "Pathology", [616, 780, 638, 802], "checkbox")
field("fluid_order", "Fluid Order chart", "Paperwork", [112, 862, 134, 884], "checkbox")
field("prescription", "PBS / Private prescription ($)", "Paperwork", [404, 862, 426, 884], "checkbox")
field("attached_pathology", "Attach external pathology", "Paperwork", [733, 862, 754, 884], "checkbox")
consents = ["Need for IV replacement therapy and alternatives", "Clinical expectations following infusion", "Infusion reactions, including hypophosphataemia", "Risk of extravasation (long lasting skin staining)", "Infusion triage and location (Infusion Centre or HITH)", "Post-infusion follow-up appointment made (if required)", "Invoice if not PBS eligible"]
for index, label in enumerate(consents):
    y = 958 + index * 32.3
    field(f"consent_{index + 1}", label, "Consent", [112, y, 134, y + 23], "checkbox")
field("invoice_na", "Invoice not applicable", "Consent", [733, 1151, 754, 1175], "checkbox")
field("referrer_name", "Referrer's name", "Referrer", [100, 1215, 396, 1265])
field("signature", "Signature (typed, drawn or uploaded)", "Referrer", [405, 1215, 608, 1265])
field("designation", "Designation", "Referrer", [617, 1215, 726, 1265])
field("contact", "Contact details", "Referrer", [735, 1215, 938, 1265], "multiline")
field("appointment_date", "Appointment date", "AAU Use Only", [229, 1306, 394, 1337])
field("letter_method", "Letter delivery", "AAU Use Only", [405, 1340, 608, 1358], "choice", ["Email", "Posted and SMS"])
field("hith_referred", "HITH referred", "AAU Use Only", [616, 1307, 638, 1330], "checkbox")
field("referrer_notified", "Referrer notified", "AAU Use Only", [733, 1307, 754, 1330], "checkbox")


DEFAULTS = {
    **{f"consent_{index}": True for index in range(1, 8)},
    "prescription": True,
    "referrer_name": "Chamara Basnayake",
    "signature": "CB",
    "designation": "FRACP",
}
for spec in FIELDS:
    spec["default"] = DEFAULTS.get(spec["name"], "")


def fill_public_iron(doc, values, signature_image=None):
    import fitz
    supplied = values
    values = {**DEFAULTS, **values}
    if signature_image:
        values["signature"] = ""
    if values.get("invoice_na") and "consent_7" not in supplied:
        values["consent_7"] = False
    page = doc[0]
    sx, sy = page.rect.width / 990, page.rect.height / 1400
    if values.get("urgent") and values.get("next_available"):
        raise ValueError("Select only one clinical urgency.")
    if values.get("consent_7") and values.get("invoice_na"):
        raise ValueError("Select invoice consent or N/A, not both.")
    for spec in FIELDS:
        widget = fitz.Widget()
        widget.field_name = spec["name"]
        widget.field_label = spec["label"]
        widget.rect = fitz.Rect(*[v * (sx if i % 2 == 0 else sy) for i, v in enumerate(spec["rect"])])
        widget.text_font = "Helv"
        widget.text_fontsize = 8
        widget.text_color = (0, 0, 0)
        widget.border_width = 0
        value = values.get(spec["name"], "")
        if spec["kind"] == "checkbox":
            if value not in (True, False, "", None):
                raise ValueError(f"{spec['label']} must be a checkbox value.")
            widget.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
            widget.field_value = "Yes" if value is True else "Off"
        else:
            if not isinstance(value, str) or len(value) > 4000:
                raise ValueError(f"Invalid value for {spec['label']}.")
            widget.field_value = value
            if spec["kind"] == "choice":
                if value and value not in spec["options"]:
                    raise ValueError(f"Invalid choice for {spec['label']}.")
                widget.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX
                widget.choice_values = [""] + spec["options"]
                widget.fill_color = (1, 1, 1)
            else:
                widget.field_type = fitz.PDF_WIDGET_TYPE_TEXT
                if spec["kind"] == "multiline":
                    widget.field_flags = fitz.PDF_TX_FIELD_IS_MULTILINE
                # Fit text to its visible area so printing does not hide overflow.
                size = 9.0
                while size > 4:
                    lines = 0
                    for paragraph in (value or " ").split("\n"):
                        width = fitz.get_text_length(paragraph, fontname="helv", fontsize=size)
                        lines += max(1, int(width / max(1, widget.rect.width - 4)) + 1)
                    if spec["kind"] == "multiline":
                        fits = lines * size * 1.25 <= widget.rect.height - 3
                    else:
                        fits = fitz.get_text_length(value, fontname="helv", fontsize=size) <= widget.rect.width - 4
                    if fits:
                        break
                    size -= 0.5
                widget.text_fontsize = size
        page.add_widget(widget)
    if signature_image:
        if not isinstance(signature_image, str) or len(signature_image) > 3_000_000:
            raise ValueError("Signature image is too large.")
        match = re.fullmatch(r"data:image/(?:png|jpeg);base64,([A-Za-z0-9+/=\s]+)", signature_image)
        if not match:
            raise ValueError("Signature must be a PNG or JPEG image.")
        raw = base64.b64decode(match.group(1), validate=True)
        image = fitz.Pixmap(raw)
        if image.width * image.height > 20_000_000:
            raise ValueError("Signature image dimensions are too large.")
        rect = next(w.rect for w in page.widgets() if w.field_name == "signature")
        page.insert_image(rect, stream=raw, keep_proportion=True)
