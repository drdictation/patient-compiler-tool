-- Editable GI patient handouts
CREATE TABLE IF NOT EXISTS clinician_handout (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    short_label TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'treatment',
    content_markdown TEXT NOT NULL,
    sort_order INT NOT NULL DEFAULT 100,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
