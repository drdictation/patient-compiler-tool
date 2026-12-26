export type HandoutCategory = 'neuromodulator' | 'treatment';

export interface ClinicianHandout {
    slug: string;
    title: string;
    shortLabel: string;
    category: HandoutCategory;
    content_markdown: string;
    sort_order: number;
    is_custom?: boolean;
    updated_at?: string;
}

export const DEFAULT_HANDOUTS: ClinicianHandout[] = [
    {
        slug: 'nortriptyline',
        title: 'Nortriptyline (Gut-Brain Neuromodulator)',
        shortLabel: 'Nortriptyline',
        category: 'neuromodulator',
        sort_order: 10,
        content_markdown: `### Nortriptyline for Gut Symptoms

Nortriptyline was originally used over 50 years ago at high doses (100 mg or more daily) to treat depression and anxiety. At the low doses used in gastroenterology (typically 5–25 mg at night), it does not have an antidepressant or anti-anxiety effect. Instead, it acts on the autonomic nerve pathways connecting your gut and brain to quiet visceral hypersensitivity, abdominal pain, and bloating.

**How to start and titrate**
- Start low as prescribed — often half of a 10 mg tablet (5 mg), or one 10 mg tablet at night.
- Only increase the dose (for example, 1 → 2 → 3 tablets nightly) if advised and well tolerated, giving each step time to settle.
- Avoid starting a new dose right before holidays or travel when it is harder to troubleshoot side effects.

**How long it takes and how long to continue**
- Allow **4 to 6 weeks** at a stable dose to fairly assess how well it is working.
- If it helps your symptoms, it is typically continued for **6 to 9 months (and sometimes up to 12 months)** to allow the gut-brain nerve pathways to reset.

**Common side effects and troubleshooting**
- **Dry mouth or whitish tongue in the morning:** Usually mild and settles over time. Sip water, or use sugar-free lozenges (note that sugar-free mints containing polyols can sometimes trigger bloating).
- **Mild constipation:** Usually manageable with adequate hydration, soluble fibre, or 1–2 green kiwifruit daily.
- **Morning drowsiness or grogginess:** Take the tablet **1 to 2 hours earlier** in the evening rather than right at bedtime.

**Important safety notes**
- **If you also take an SSRI or SNRI** (such as fluoxetine, sertraline, escitalopram, citalopram, or venlafaxine): the risk of serotonin syndrome is very low when nortriptyline is kept below 37.5 mg/day. However, stop the medication immediately and seek medical review if you develop confusion, unusual sweating, shivering, agitation, or worsening nausea.
- **Stopping:** Do not stop abruptly after prolonged use. When the time comes to come off, taper down gradually with medical guidance.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'amitriptyline',
        title: 'Amitriptyline (Gut-Brain Neuromodulator)',
        shortLabel: 'Amitriptyline',
        category: 'neuromodulator',
        sort_order: 20,
        content_markdown: `### Amitriptyline for Gut Symptoms

Amitriptyline is a closely related low-dose gut-brain neuromodulator. Although used historically at much higher doses for depression, at gastroenterology doses (typically **10 mg at night**, sometimes titrating up to **25–50 mg** if needed) it works on gut nerve signalling rather than mood. It calms visceral hypersensitivity and gently slows bowel transit, making it especially useful for diarrhoea-predominant IBS, bowel urgency, cramping or abdominal pain, and faecal urgency or leakage. Many patients also notice improved sleep quality.

**How to take it and what to expect**
- Take your prescribed dose in the **evening**.
- Allow **4 to 6 weeks** at a stable dose to assess benefit; if it helps, plan to continue for **6 to 9+ months** to reset gut-brain nerve pathways.
- Avoid starting right before travel or holidays if you want easy access to follow-up advice.

**Common side effects and troubleshooting**
- **Morning grogginess or heavy sleep:** Shift the dose **1 to 2 hours earlier** in the evening (for example, around dinner time). Early drowsiness often improves within 1 to 2 weeks.
- **Dry mouth:** Keep water nearby; avoid sugar-free mints containing polyols if you are prone to bloating.
- **Constipation:** If stools become overly firm or infrequent, let us know — dose adjustment or gentle fibre support can balance this.

**Important safety notes**
- **If you also take an SSRI or SNRI** (such as fluoxetine, sertraline, escitalopram, or venlafaxine): while serotonin syndrome risk is low at low tricyclic doses, stop immediately and seek medical review if you develop confusion, unusual sweating, shivering, agitation, or worsening nausea.
- **Stopping:** Do not stop abruptly after prolonged use; taper gradually under medical guidance.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'mirtazapine',
        title: 'Mirtazapine (Nausea, Appetite & Gut-Brain Support)',
        shortLabel: 'Mirtazapine',
        category: 'neuromodulator',
        sort_order: 30,
        content_markdown: `### Mirtazapine for Nausea, Appetite & Gut-Brain Symptoms

Mirtazapine is a targeted gut-brain neuromodulator that is particularly helpful for persistent nausea, feeling full quickly (early satiety), poor appetite, functional dyspepsia, and disrupted sleep.

**How to take it**
- Take at **night / bedtime** at the dose prescribed (commonly starting at **7.5 mg to 15 mg** nightly).
- Give it several weeks to assess full benefit on nausea, appetite, and meal tolerance.

**Common side effects and troubleshooting**
- **Drowsiness / sedation:** Most noticeable during the **first 1 to 2 weeks** and usually eases. Paradoxically, lower doses of mirtazapine can feel more sedating than slightly higher doses. Avoid driving if you feel drowsy in the morning, and let us know if grogginess persists.
- **Increased appetite and weight gain:** Mirtazapine frequently stimulates appetite. This can be very helpful if you have lost weight or struggle to eat enough; if unwanted weight gain becomes an issue, discuss this with me or your GP.
- **Dry mouth or mild light-headedness on standing:** Typically mild and early; stand up slowly and stay well hydrated.

**Important safety notes**
- **Other serotonergic medications:** If combined with an SSRI, SNRI, or other serotonergic medication, seek prompt medical review if you develop confusion, unusual sweating, shivering, agitation, or worsening nausea.
- **Stopping:** Do not stop suddenly without medical guidance — taper down gradually to avoid rebound nausea or poor sleep.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'duloxetine-ssris',
        title: 'Duloxetine & SSRIs (Gut-Brain Neuromodulators)',
        shortLabel: 'Duloxetine / SSRIs',
        category: 'neuromodulator',
        sort_order: 40,
        content_markdown: `### Duloxetine & SSRIs for Gut-Brain Symptoms

**Duloxetine** (an SNRI) and **SSRIs** (such as escitalopram, sertraline, or citalopram) are gut-brain neuromodulators that work along both gut and central nerve pathways. Duloxetine is particularly useful for persistent visceral or central abdominal pain. SSRIs can be helpful when gut symptoms overlap with stress or anxiety, or when bowel habits lean towards constipation (as SSRIs can gently speed up bowel transit).

**What to expect in the first 1 to 2 weeks**
- Mild **nausea or stomach upset**, transient **looser stools**, **headache**, or a shift in **sleep** (either sleepiness or feeling more alert) can occur early on.
- These initial effects usually settle within **1 to 2 weeks** as your body adjusts. Taking the tablet with food can ease nausea.
- If it makes you drowsy, evening dosing often works better; if it wakes you up, morning dosing is usually preferable.

**Time to full benefit**
- Allow **4 to 8 weeks** at a stable dose to assess the full gut-brain benefit.

**Important safety notes**
- **Never stop abruptly:** Stopping duloxetine or SSRIs suddenly can cause dizziness, irritability, nausea, or "brain zaps" (discontinuation symptoms). Always taper gradually with your doctor.
- **Drug interactions / serotonin syndrome:** Tell your doctor and pharmacist about any other serotonergic medicines or supplements (including tramadol or St John's wort). Seek medical review immediately for confusion, heavy sweating, shivering, agitation, or worsening nausea.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'h-pylori',
        title: 'Helicobacter pylori Eradication & Follow-Up',
        shortLabel: 'H. pylori',
        category: 'treatment',
        sort_order: 50,
        content_markdown: `### Helicobacter pylori Treatment & Confirming Clearance

*Helicobacter pylori* (*H. pylori*) is a bacterium that lives in the stomach lining and can contribute to gastritis, ulcers, or upper abdominal discomfort. Clearing it requires a dedicated antibiotic course combined with acid suppression (commonly **14 days**, such as Nexium Hp7 or a tailored/quadruple regimen).

**Completing the course**
- Take every dose as prescribed and **finish the entire course**, even if you start feeling better early. Stopping early makes the bacteria harder to clear and increases antibiotic resistance.

**Common side effects and troubleshooting**
- **Metallic or altered taste** (common with clarithromycin or metronidazole).
- **Mild nausea, abdominal cramping, or looser stools.**
- **Oral or vaginal thrush (candidiasis):** Treat promptly with standard pharmacy antifungal therapy if this occurs.
- **Alcohol:** If your regimen contains **metronidazole**, avoid all alcohol during the course and for at least 48 hours after finishing (combining them causes severe nausea and flushing).
- **When to seek prompt review:** Severe rash, swelling/allergic reaction, or severe persistent watery diarrhoea.

**Confirming clearance (critical step)**
- A **urea breath test** is the most reliable way to confirm the infection has gone (more accurate than repeat stomach biopsy).
- Do the breath test **at least 4 weeks after finishing your antibiotics** (and any bismuth).
- **Important:** You must be **off acid-suppressing PPIs** (e.g. Nexium/esomeprazole, Somac/pantoprazole, Losec/omeprazole, Pariet/rabeprazole, Zoton/lansoprazole) for **at least 2 weeks** before the breath test. Testing while still on a PPI or too soon after antibiotics can produce a **false-negative result**.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'rifaximin',
        title: 'Rifaximin (Bloating & Gut Microbiota Therapy)',
        shortLabel: 'Rifaximin',
        category: 'treatment',
        sort_order: 60,
        content_markdown: `### Rifaximin for Bloating & Distension

Rifaximin is a minimally absorbed, gut-selective antibiotic (typically taken as a **2-week course**). Because very little enters the bloodstream, it works locally inside the gut to modify gut bacteria and reduce gas production and bloating. It is generally very well tolerated with minimal systemic side effects.

**Cost and compounding pharmacies in Australia**
- Rifaximin is **not PBS-subsidised** for IBS or bloating. A standard private prescription at a regular retail pharmacy typically costs around **$500**.
- Having your script made up through a **compounding pharmacy** substantially reduces the out-of-pocket cost.
- Preferred Melbourne mail-order compounding pharmacy: *[Edit this handout to add your preferred pharmacy name, phone, and email — patients may also use any local compounding pharmacy of their choice.]*

**After you finish the course**
- You do **not** need a special probiotic or supplement to "rebuild" your gut afterwards.
- Maintaining a varied, minimally processed diet with appropriate amounts of fibre is the best way to support a healthy gut microbiota.
- If your bloating improves significantly and later recurs down the track, we can discuss whether a repeat course makes sense.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'fibre-kiwifruit',
        title: 'Soluble Fibre & Kiwifruit',
        shortLabel: 'Fibre & Kiwi',
        category: 'treatment',
        sort_order: 70,
        content_markdown: `### Soluble Fibre & Kiwifruit Guide

Soluble fibre helps regulate bowel movements in both directions — it absorbs excess water to thicken loose stools and softens hard stools so they are easier to pass.

**Two well-tolerated fibre options**
1. **Psyllium husk** — readily available at Coles and Woolworths (the common branded version is Metamucil; plain psyllium husk works equally well).
2. **Partially Hydrolysed Guar Gum (PHGG)** — available at chemists; generally causes less gas and bloating than other fibres.

**How to start and titrate**
- Start with **1 teaspoon daily for 1 week**.
- Increase by **1 teaspoon every week**, guided by your stool consistency until your bowels settle into a comfortable rhythm.
- Drink plenty of water alongside your fibre supplement.

**Kiwifruit**
- Green kiwifruit acts as a gentle, natural stimulant that encourages the colon to contract and reduces straining.
- Aim for **1 to 2 green kiwifruit per day**. (Clinical trials studied kiwifruit with the skin on, though peeling them is completely fine.)

**Two simple extras for bloating and toileting**
- **Cut hidden sweeteners:** Avoid sugar-free mints and zero-sugar drinks — the sugar alcohols (polyols/FODMAPs) in them drive gas production and bloating.
- **Toileting posture:** Use a small footstool to elevate your knees slightly above your hips on the toilet, helping relax and open the pelvic floor.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'jorveza',
        title: 'How to Take Jorveza (Budesonide Orodispersible Tablet)',
        shortLabel: 'Jorveza',
        category: 'treatment',
        sort_order: 80,
        content_markdown: `### How to Take Jorveza (Budesonide Orodispersible Tablet)

Jorveza is a targeted topical steroid for Eosinophilic Oesophagitis (EoE), with clinical studies showing around **90% effectiveness** in achieving remission. Around **99% is cleared by the liver** on its first pass, meaning minimal steroid reaches the rest of your body — avoiding the typical side effects of conventional oral steroids such as bone thinning, weight gain, or insomnia.

**Step-by-step technique**
1. Take your tablet **after a meal** (or after brushing/rinsing if taken at night).
2. Place the tablet on the **tip of your tongue** and gently press it against the **roof of your mouth**.
3. Let it **completely dissolve** (usually about 2 minutes), swallowing your saliva slowly as it melts so it coats the oesophagus.
4. **Do NOT chew, crush, swallow the tablet whole, or wash it down with water.**

**The 30-minute rule**
- Do **not eat, drink, rinse your mouth, or brush your teeth for at least 30 minutes** after taking Jorveza. This allows the medication to stay in contact with the oesophageal lining.

**Preventing oral thrush**
- Once the 30 minutes have passed, rinse your mouth thoroughly with water and **spit it out** (do not swallow).
- Let us know if you develop white patches in your mouth or persistent mouth soreness, as mild oral thrush (candidiasis) can occur occasionally and is easily treated.

**Australian PBS note**
- Ongoing PBS-subsidised supply of Jorveza requires a **follow-up gastroscopy** to confirm that the inflammation in the oesophagus has responded to treatment.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
    {
        slug: 'budesonide-slurry',
        title: 'How to Take Budesonide Oral Slurry',
        shortLabel: 'Budesonide Slurry',
        category: 'treatment',
        sort_order: 90,
        content_markdown: `### How to Take Budesonide Oral Slurry

Budesonide oral slurry is a targeted topical steroid mixed into a thick paste so that it coats the oesophageal lining to treat Eosinophilic Oesophagitis (EoE). Around **99% is cleared by the liver** on its first pass, meaning minimal absorption into the bloodstream and avoiding conventional oral steroid side effects such as bone loss, weight gain, or insomnia.

**How to mix the slurry**
1. Twist open your prescribed budesonide nebulising respule(s) (e.g. Pulmicort) and squeeze the liquid into a small, clean cup.
2. Mix thoroughly with a **thick carrier** until it forms a smooth, honey-like paste. Common options:
   - **3 to 5 sachets of sucralose (Splenda)**, or
   - **1 to 2 teaspoons of honey, maple syrup, or smooth applesauce**.

**How to take it**
- Swallow the slurry slowly in small spoonfuls or sips **without water** so it gently coats the full length of your oesophagus.

**The 30-minute rule & thrush prevention**
- Do **not eat, drink, rinse your mouth, or brush your teeth for at least 30 minutes** afterwards.
- Once 30 minutes have passed, rinse your mouth thoroughly with water and **spit it out** (do not swallow) to prevent oral thrush (candidiasis).
- Let us know if you notice white patches in your mouth or mouth soreness.

*A/Prof Chamara Basnayake, Gastroenterologist*`,
    },
];

const HANDOUT_MATCHERS: Array<{ slug: string; regex: RegExp }> = [
    { slug: 'nortriptyline', regex: /\b(nortriptyline|allegron)\b/i },
    { slug: 'amitriptyline', regex: /\b(amitriptyline|endep)\b/i },
    { slug: 'mirtazapine', regex: /\b(mirtazapine|avanza)\b/i },
    {
        slug: 'duloxetine-ssris',
        regex: /\b(duloxetine|cymbalta|escitalopram|lexapro|citalopram|sertraline|zoloft|fluoxetine|venlafaxine)\b/i,
    },
    {
        slug: 'h-pylori',
        regex: /\b(helicobacter|h\.?\s*pylori|pylori|hp7|nexium hp7|bismuth quadruple)\b/i,
    },
    { slug: 'rifaximin', regex: /\b(rifaximin|xifaxan)\b/i },
    {
        slug: 'fibre-kiwifruit',
        regex: /\b(kiwi\s*fruit|kiwifruit|psyllium|metamucil|phgg|guar\s*gum|soluble\s*fib(re|er)|benefiber)\b/i,
    },
    { slug: 'jorveza', regex: /\b(jorveza|joveza|jovisa|orodispersible\s+budesonide)\b/i },
    {
        slug: 'budesonide-slurry',
        regex: /\b(budesonide\s+(oral\s+)?slurry|pulmicort|viscous\s+budesonide|oral\s+slurry)\b/i,
    },
];

export function detectSuggestedHandoutSlugs(text: string): string[] {
    if (!text) return [];
    const seen = new Set<string>();
    const matches: string[] = [];
    for (const matcher of HANDOUT_MATCHERS) {
        if (matcher.regex.test(text) && !seen.has(matcher.slug)) {
            seen.add(matcher.slug);
            matches.push(matcher.slug);
        }
    }
    return matches;
}

export function isBuiltInHandoutSlug(slug: string): boolean {
    return DEFAULT_HANDOUTS.some((h) => h.slug === slug);
}

export function slugifyHandoutTitle(title: string): string {
    return title
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || `custom-${Date.now()}`;
}
