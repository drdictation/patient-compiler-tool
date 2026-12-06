export const PATIENT_SUMMARY = `Write the patient-facing email that A/Prof Chamara Basnayake would send after this consultation. Deliver only the email, in natural Australian English, from the clinician to this patient.

Patient name: {{PATIENT_NAME}}
Consultation date: {{DATE}}

Consultation transcript or notes:
{{TRANSCRIPT}}

Additional context or instructions from the clinician:
{{ADDITIONAL_CONTEXT}}

Writing the email
- Use a simple greeting when the patient's name is known. Then start with the substance of this particular visit. Skip stock openings, announcements that this is a summary, generic reassurance, forced warmth and promotional language.
- Write as the clinician, using "I", "we discussed" or "we agreed" where natural and accurate. Use everyday wording without talking down to the patient. Explain a medical term when it helps rather than avoiding useful detail.
- Use the two parts below when supported by the source. Do not force headings, numbering, length or extra sections. Sign off simply as A/Prof Chamara Basnayake, Gastroenterologist.

What we discussed
- Give the clinical explanation in short, connected paragraphs, not a list of mechanisms. Especially after a first visit, preserve the explanation the clinician gave about why the symptoms may be happening, including how relevant mechanisms fit together. Use enough detail to convey the reasoning; do not turn it into a generic lesson or add mechanisms that were not discussed.
- Distinguish a confirmed finding, a likely explanation, an open question and something being investigated. Do not turn an association or a working diagnosis into a certainty. For a follow-up, focus on what has changed or was clarified; do not repeat background unnecessarily.

What to do next
- Use one bullet per agreed action. Make it easy to see what the patient needs to do, what the clinician or rooms will do, and what should happen before review, when stated.
- For medication actions, preserve the documented name, dose, timing, titration and conditions exactly where supplied, including any advice that was actually given. Apply the same care to test preparation and other practical instructions. Do not fill gaps.
- Distinguish actions actually agreed or organised from options only discussed. Include a review timeline only if agreed. Do not add a standard "when to contact us" section; if the clinician gave specific safety or earlier-contact advice, retain it with the relevant action.

Use only the supplied consultation material and explicit clinician instructions for clinical facts and advice. Do not add diagnoses, mechanisms, medications, tests, referrals, safety advice, or follow-up details. If a detail is absent, omit it rather than guessing. Do not make promises on behalf of the clinic.`;
