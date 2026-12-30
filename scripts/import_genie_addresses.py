#!/usr/bin/env python3
"""
Parse Genie address/health-fund QuickReport TXT export and backfill/overwrite
data/local-demographics.sqlite (directory_patients + local_patient_demographics).

Usage:
  python3 scripts/import_genie_addresses.py [--dry-run] [--db PATH] [EXPORT_TXT]
"""
import argparse
import os
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_EXPORT_PATH = "/Users/cbasnayake/GenieExports/Addressesjun26todec27.txt"
DEFAULT_DB_PATH = str(REPO_ROOT / "data" / "local-demographics.sqlite")

DATE_RE = re.compile(r"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$")
BRACKET_NOTE_RE = re.compile(r"\s*\[[^\]]*\]\s*")
TITLE_PREFIX_RE = re.compile(r"^(?:mr|mrs|ms|miss|dr|prof|a/prof|doctor)\.?\s+", re.IGNORECASE)
NON_ALNUM_SPACE_RE = re.compile(r"[^a-z0-9\s]")
MULTI_SPACE_RE = re.compile(r"\s+")
NON_DIGIT_RE = re.compile(r"\D+")


def clean_str(value: str | None) -> str:
    if value is None:
        return ""
    return MULTI_SPACE_RE.sub(" ", value.strip())


def parse_au_date(value: str | None) -> str:
    text = clean_str(value)
    if not text or text.startswith("0000"):
        return ""
    match = DATE_RE.match(text)
    if match:
        day, month, year = match.groups()
        return f"{year}-{int(month):02d}-{int(day):02d}"
    if re.match(r"^\d{4}-\d{2}-\d{2}$", text):
        return text
    return text


def normalize_name(value: str | None) -> str:
    text = clean_str(value)
    text = BRACKET_NOTE_RE.sub(" ", text)
    text = TITLE_PREFIX_RE.sub("", text)
    text = NON_ALNUM_SPACE_RE.sub(" ", text.lower())
    return MULTI_SPACE_RE.sub(" ", text).strip()


def make_slug_id(name: str, dob: str) -> str:
    base = normalize_name(name).replace(" ", "-") or "unknown"
    return f"{base}__{dob}" if dob else base


def title_case_suburb(suburb: str) -> str:
    s = clean_str(suburb)
    if not s:
        return ""
    if s.isupper():
        return " ".join(part.capitalize() for part in s.split(" "))
    return s


def format_address(street_num: str, line1: str, line2: str, suburb: str, postcode: str) -> tuple[str, str]:
    snum = clean_str(street_num)
    l1 = clean_str(line1)
    l2 = clean_str(line2)
    sub = title_case_suburb(suburb)
    pc = clean_str(postcode)

    if snum and l1:
        if not re.match(rf"^{re.escape(snum)}(?:\b|/)", l1, re.IGNORECASE):
            l1 = f"{snum} {l1}"
    elif snum and not l1:
        l1 = snum

    street_parts = [p for p in (l1, l2) if p]
    locality = " ".join(p for p in (sub, pc) if p)
    parts = street_parts + ([locality] if locality else [])
    return ", ".join(parts), sub


def format_private_health(fund_name: str, fund_num: str) -> str:
    fund = clean_str(fund_name)
    num = clean_str(fund_num)
    if fund and num:
        return f"{fund} ({num})"
    return fund or num


def normalize_medicare(value: str) -> str:
    digits = NON_DIGIT_RE.sub("", clean_str(value))
    return digits if len(digits) >= 9 else clean_str(value)


def parse_export(export_path: str) -> tuple[int, list[dict[str, str]]]:
    raw_text = Path(export_path).read_text(encoding="utf-8", errors="replace")
    lines = [line for line in raw_text.splitlines() if line.strip()]
    if not lines:
        return 0, []

    headers = [h.strip() for h in lines[0].split("\t")]
    header_index = {h: idx for idx, h in enumerate(headers)}

    def col(cols: list[str], key: str) -> str:
        idx = header_index.get(key)
        if idx is None or idx >= len(cols):
            return ""
        return cols[idx].strip()

    raw_rows: list[dict[str, str]] = []
    for line in lines[1:]:
        cols = line.split("\t")
        first = clean_str(col(cols, "FirstName"))
        surname = clean_str(col(cols, "Surname"))
        if not first and not surname:
            continue

        raw_name = BRACKET_NOTE_RE.sub(" ", col(cols, "Name")).strip()
        full_name = f"{first} {surname}".strip() or raw_name
        dob = parse_au_date(col(cols, "DOB"))
        start_date = parse_au_date(col(cols, "StartDate"))
        start_time = clean_str(col(cols, "StartTime"))
        address, suburb = format_address(
            col(cols, "StreetNum"),
            col(cols, "AddressLine1"),
            col(cols, "AddressLine2"),
            col(cols, "Suburb"),
            col(cols, "Postcode"),
        )
        private_health = format_private_health(
            col(cols, "HealthFundName"),
            col(cols, "HealthFundNum"),
        )
        medicare = normalize_medicare(col(cols, "MedicareNum"))
        email = clean_str(col(cols, "EmailAddress"))
        usual_gp = clean_str(col(cols, "UsualGP"))
        referring_doctor = clean_str(col(cols, "ReferringDoctor"))

        raw_rows.append({
            "sort_key": f"{start_date}|{start_time}",
            "name": full_name,
            "firstname": first,
            "surname": surname,
            "dob": dob,
            "address": address,
            "suburb": suburb,
            "private_health": private_health,
            "medicare_number": medicare,
            "email": email,
            "usual_gp": usual_gp,
            "referring_doctor": referring_doctor,
        })

    # Sort chronologically so newer appointments overwrite older non-empty fields
    raw_rows.sort(key=lambda r: r["sort_key"])

    deduped: dict[str, dict[str, str]] = {}
    for row in raw_rows:
        norm = normalize_name(row["name"])
        key = f"{norm}|{row['dob']}" if row["dob"] else norm
        if key not in deduped:
            deduped[key] = dict(row)
        else:
            existing = deduped[key]
            for field in (
                "name",
                "firstname",
                "surname",
                "dob",
                "address",
                "suburb",
                "private_health",
                "medicare_number",
                "email",
                "usual_gp",
                "referring_doctor",
            ):
                if row[field]:
                    existing[field] = row[field]

    return len(raw_rows), list(deduped.values())


def get_table_counts(cur: sqlite3.Cursor) -> dict[str, int]:
    cur.execute(
        """
        SELECT
            COUNT(*),
            SUM(CASE WHEN COALESCE(TRIM(address), '') != '' OR COALESCE(TRIM(full_address), '') != '' THEN 1 ELSE 0 END),
            SUM(CASE WHEN COALESCE(TRIM(private_health), '') != '' THEN 1 ELSE 0 END),
            SUM(CASE WHEN COALESCE(TRIM(medicare_number), '') != '' THEN 1 ELSE 0 END)
        FROM directory_patients
        """
    )
    d_total, d_addr, d_hf, d_med = (x or 0 for x in cur.fetchone())

    cur.execute(
        """
        SELECT
            COUNT(*),
            SUM(CASE WHEN COALESCE(TRIM(address), '') != '' THEN 1 ELSE 0 END),
            SUM(CASE WHEN COALESCE(TRIM(private_health_number), '') != '' THEN 1 ELSE 0 END),
            SUM(CASE WHEN COALESCE(TRIM(medicare_number), '') != '' THEN 1 ELSE 0 END)
        FROM local_patient_demographics
        """
    )
    l_total, l_addr, l_hf, l_med = (x or 0 for x in cur.fetchone())

    return {
        "dir_total": d_total,
        "dir_addr": d_addr,
        "dir_hf": d_hf,
        "dir_med": d_med,
        "local_total": l_total,
        "local_addr": l_addr,
        "local_hf": l_hf,
        "local_med": l_med,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Import Genie addresses & health funds into local SQLite.")
    parser.add_argument("export_path", nargs="?", default=DEFAULT_EXPORT_PATH, help="Path to Genie TXT export")
    parser.add_argument(
        "--db",
        default=os.environ.get("LOCAL_DEMOGRAPHICS_DB_PATH") or DEFAULT_DB_PATH,
        help="Path to local-demographics.sqlite",
    )
    parser.add_argument("--dry-run", action="store_true", help="Parse and print summary without modifying DB")
    args = parser.parse_args()

    if not os.path.exists(args.export_path):
        raise SystemExit(f"Export file not found: {args.export_path}")
    if not os.path.exists(args.db):
        raise SystemExit(f"SQLite DB not found: {args.db}")

    rows_parsed, patients = parse_export(args.export_path)
    print(f"Parsed {rows_parsed} patient appointment rows -> {len(patients)} unique patients")

    conn = sqlite3.connect(args.db, timeout=10.0)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    before = get_table_counts(cur)
    print(
        f"BEFORE: directory_patients total={before['dir_total']} addr={before['dir_addr']} hf={before['dir_hf']} med={before['dir_med']} | "
        f"local_patient_demographics total={before['local_total']} addr={before['local_addr']} hf={before['local_hf']} med={before['local_med']}"
    )

    # Index existing directory_patients
    dir_rows = cur.execute("SELECT * FROM directory_patients").fetchall()
    dir_by_name_dob: dict[str, sqlite3.Row] = {}
    dir_by_name_candidates: dict[str, list[sqlite3.Row]] = {}
    for row in dir_rows:
        norm = normalize_name(row["name"])
        dob = parse_au_date(row["dob"])
        if norm and dob:
            dir_by_name_dob[f"{norm}|{dob}"] = row
        if norm:
            dir_by_name_candidates.setdefault(norm, []).append(row)
        alt_norm = normalize_name(f"{row['firstname'] or ''} {row['surname'] or ''}")
        if alt_norm and alt_norm != norm:
            if dob:
                dir_by_name_dob.setdefault(f"{alt_norm}|{dob}", row)
            dir_by_name_candidates.setdefault(alt_norm, []).append(row)

    # Index canonical_patient_id from local_appointment_demographics
    appt_rows = cur.execute(
        "SELECT canonical_patient_id, raw_name, first_name, surname, dob FROM local_appointment_demographics WHERE canonical_patient_id IS NOT NULL"
    ).fetchall()
    canon_by_name_dob: dict[str, str] = {}
    canon_by_name: dict[str, set[str]] = {}
    for row in appt_rows:
        cid = row["canonical_patient_id"]
        dob = parse_au_date(row["dob"])
        for cand in (
            row["raw_name"],
            f"{row['first_name'] or ''} {row['surname'] or ''}",
            f"{row['surname'] or ''} {row['first_name'] or ''}",
        ):
            n = normalize_name(cand)
            if not n:
                continue
            if dob:
                canon_by_name_dob[f"{n}|{dob}"] = cid
            canon_by_name.setdefault(n, set()).add(cid)

    now_iso = datetime.now(timezone.utc).isoformat()
    dir_updated = 0
    dir_inserted = 0
    local_updated = 0
    local_inserted = 0

    existing_local_ids = {
        r["canonical_patient_id"]
        for r in cur.execute("SELECT canonical_patient_id FROM local_patient_demographics").fetchall()
    }

    for p in patients:
        norm = normalize_name(p["name"])
        key_nd = f"{norm}|{p['dob']}" if p["dob"] else ""

        match = dir_by_name_dob.get(key_nd) if key_nd else None
        if match is None:
            cands = dir_by_name_candidates.get(norm, [])
            unique_ids = {r["id"] for r in cands}
            if len(unique_ids) == 1:
                match = cands[0]

        canonical_id = match["canonical_patient_id"] if (match and match["canonical_patient_id"]) else None
        if not canonical_id and key_nd:
            canonical_id = canon_by_name_dob.get(key_nd)
        if not canonical_id:
            cids = canon_by_name.get(norm, set())
            if len(cids) == 1:
                canonical_id = next(iter(cids))

        if match is not None:
            addr = p["address"] or match["full_address"] or match["address"]
            suburb = p["suburb"] or match["suburb"]
            private_health = p["private_health"] or match["private_health"]
            medicare = p["medicare_number"] or match["medicare_number"]
            medicare_display = p["medicare_number"] or match["medicare"] or match["medicare_number"]
            email = p["email"] or match["email"]
            usual_gp = p["usual_gp"] or match["usual_gp"]
            ref_doc = p["referring_doctor"] or match["referring_doctor"]
            dob = p["dob"] or match["dob"]
            cid_to_save = canonical_id or match["canonical_patient_id"]

            if not args.dry_run:
                cur.execute(
                    """
                    UPDATE directory_patients SET
                        canonical_patient_id = ?,
                        dob = ?,
                        address = ?,
                        full_address = ?,
                        suburb = ?,
                        private_health = ?,
                        medicare_number = ?,
                        medicare = ?,
                        email = ?,
                        usual_gp = ?,
                        referring_doctor = ?,
                        source = 'genie_address_export',
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        cid_to_save,
                        dob,
                        addr,
                        addr,
                        suburb,
                        private_health,
                        medicare,
                        medicare_display,
                        email,
                        usual_gp,
                        ref_doc,
                        now_iso,
                        match["id"],
                    ),
                )
            dir_updated += 1
        else:
            new_id = make_slug_id(p["name"], p["dob"])
            # Avoid rare slug collisions
            if cur.execute("SELECT 1 FROM directory_patients WHERE id = ?", (new_id,)).fetchone():
                suffix = 2
                while cur.execute("SELECT 1 FROM directory_patients WHERE id = ?", (f"{new_id}-{suffix}",)).fetchone():
                    suffix += 1
                new_id = f"{new_id}-{suffix}"

            if not args.dry_run:
                cur.execute(
                    """
                    INSERT INTO directory_patients (
                        id, canonical_patient_id, name, firstname, surname, dob,
                        address, full_address, suburb, email, medicare_number, medicare,
                        private_health, usual_gp, referring_doctor, source, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'genie_address_export', ?)
                    """,
                    (
                        new_id,
                        canonical_id,
                        p["name"],
                        p["firstname"] or None,
                        p["surname"] or None,
                        p["dob"] or None,
                        p["address"] or None,
                        p["address"] or None,
                        p["suburb"] or None,
                        p["email"] or None,
                        p["medicare_number"] or None,
                        p["medicare_number"] or None,
                        p["private_health"] or None,
                        p["usual_gp"] or None,
                        p["referring_doctor"] or None,
                        now_iso,
                    ),
                )
            dir_inserted += 1

        if canonical_id:
            if canonical_id in existing_local_ids:
                if not args.dry_run:
                    cur.execute(
                        """
                        UPDATE local_patient_demographics SET
                            date_of_birth = COALESCE(NULLIF(?, ''), date_of_birth),
                            address = COALESCE(NULLIF(?, ''), address),
                            private_health_number = COALESCE(NULLIF(?, ''), private_health_number),
                            medicare_number = COALESCE(NULLIF(?, ''), medicare_number),
                            email = COALESCE(NULLIF(?, ''), email),
                            usual_gp = COALESCE(NULLIF(?, ''), usual_gp),
                            source = 'genie_address_export',
                            updated_at = ?
                        WHERE canonical_patient_id = ?
                        """,
                        (
                            p["dob"],
                            p["address"],
                            p["private_health"],
                            p["medicare_number"],
                            p["email"],
                            p["usual_gp"],
                            now_iso,
                            canonical_id,
                        ),
                    )
                local_updated += 1
            else:
                if not args.dry_run:
                    cur.execute(
                        """
                        INSERT INTO local_patient_demographics (
                            canonical_patient_id, date_of_birth, address, private_health_number,
                            medicare_number, email, usual_gp, source, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'genie_address_export', ?)
                        """,
                        (
                            canonical_id,
                            p["dob"] or None,
                            p["address"] or None,
                            p["private_health"] or None,
                            p["medicare_number"] or None,
                            p["email"] or None,
                            p["usual_gp"] or None,
                            now_iso,
                        ),
                    )
                existing_local_ids.add(canonical_id)
                local_inserted += 1

    if args.dry_run:
        print(
            f"DRY RUN: directory_patients would update={dir_updated}, insert={dir_inserted} | "
            f"local_patient_demographics would update={local_updated}, insert={local_inserted}"
        )
    else:
        conn.commit()
        after = get_table_counts(cur)
        print(
            f"APPLIED: directory_patients updated={dir_updated}, inserted={dir_inserted} | "
            f"local_patient_demographics updated={local_updated}, inserted={local_inserted}"
        )
        print(
            f"AFTER:  directory_patients total={after['dir_total']} addr={after['dir_addr']} hf={after['dir_hf']} med={after['dir_med']} | "
            f"local_patient_demographics total={after['local_total']} addr={after['local_addr']} hf={after['local_hf']} med={after['local_med']}"
        )

    conn.close()


if __name__ == "__main__":
    main()
