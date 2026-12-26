import 'server-only';

import fs from 'fs/promises';
import path from 'path';
import { supabase } from '@/lib/supabase';
import {
    ClinicianHandout,
    DEFAULT_HANDOUTS,
    HandoutCategory,
    isBuiltInHandoutSlug,
} from '@/lib/handouts';

const LOCAL_HANDOUTS_PATH = path.join(process.cwd(), 'data', 'handouts.json');

interface HandoutRow {
    slug: string;
    title: string;
    short_label: string;
    category: string;
    content_markdown: string;
    sort_order: number;
    updated_at?: string;
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
    if (!error) return false;
    const code = error.code || '';
    const msg = (error.message || '').toLowerCase();
    return (
        code === 'PGRST205' ||
        code === '42P01' ||
        msg.includes('clinician_handout') && (msg.includes('does not exist') || msg.includes('schema cache'))
    );
}

function normalizeCategory(category?: string): HandoutCategory {
    return category === 'neuromodulator' ? 'neuromodulator' : 'treatment';
}

function rowToHandout(row: HandoutRow): ClinicianHandout {
    return {
        slug: row.slug,
        title: row.title,
        shortLabel: row.short_label,
        category: normalizeCategory(row.category),
        content_markdown: row.content_markdown,
        sort_order: typeof row.sort_order === 'number' ? row.sort_order : 100,
        is_custom: !isBuiltInHandoutSlug(row.slug),
        updated_at: row.updated_at,
    };
}

function mergeWithDefaults(overrides: ClinicianHandout[]): ClinicianHandout[] {
    const bySlug = new Map<string, ClinicianHandout>();
    for (const def of DEFAULT_HANDOUTS) {
        bySlug.set(def.slug, { ...def, is_custom: false });
    }
    for (const item of overrides) {
        bySlug.set(item.slug, {
            ...item,
            is_custom: !isBuiltInHandoutSlug(item.slug),
        });
    }
    return [...bySlug.values()].sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title));
}

async function readLocalHandouts(): Promise<ClinicianHandout[]> {
    try {
        const raw = await fs.readFile(LOCAL_HANDOUTS_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter((item) => item && typeof item.slug === 'string' && typeof item.content_markdown === 'string')
            .map((item) => ({
                slug: item.slug,
                title: String(item.title || item.slug),
                shortLabel: String(item.shortLabel || item.short_label || item.title || item.slug),
                category: normalizeCategory(item.category),
                content_markdown: item.content_markdown,
                sort_order: typeof item.sort_order === 'number' ? item.sort_order : 100,
                is_custom: !isBuiltInHandoutSlug(item.slug),
                updated_at: typeof item.updated_at === 'string' ? item.updated_at : undefined,
            }));
    } catch {
        return [];
    }
}

async function writeLocalHandouts(items: ClinicianHandout[]): Promise<void> {
    await fs.mkdir(path.dirname(LOCAL_HANDOUTS_PATH), { recursive: true });
    await fs.writeFile(LOCAL_HANDOUTS_PATH, JSON.stringify(items, null, 2), 'utf8');
}

export async function getClinicianHandouts(): Promise<ClinicianHandout[]> {
    try {
        const { data, error } = await supabase
            .from('clinician_handout')
            .select('slug, title, short_label, category, content_markdown, sort_order, updated_at')
            .order('sort_order', { ascending: true });

        if (!error && Array.isArray(data)) {
            return mergeWithDefaults((data as HandoutRow[]).map(rowToHandout));
        }

        if (isMissingTableError(error)) {
            const local = await readLocalHandouts();
            return mergeWithDefaults(local);
        }

        console.warn('[handouts-store] Supabase read error, falling back to local file:', error?.message);
        const local = await readLocalHandouts();
        return mergeWithDefaults(local);
    } catch (err) {
        console.warn('[handouts-store] Unexpected read error, falling back to local file:', err);
        const local = await readLocalHandouts();
        return mergeWithDefaults(local);
    }
}

export async function saveClinicianHandout(
    handout: Pick<ClinicianHandout, 'slug' | 'title' | 'shortLabel' | 'category' | 'content_markdown'> & {
        sort_order?: number;
    }
): Promise<ClinicianHandout> {
    const defaultMatch = DEFAULT_HANDOUTS.find((d) => d.slug === handout.slug);
    const now = new Date().toISOString();
    const normalized: ClinicianHandout = {
        slug: handout.slug.trim(),
        title: handout.title.trim(),
        shortLabel: handout.shortLabel.trim() || handout.title.trim().slice(0, 24),
        category: normalizeCategory(handout.category),
        content_markdown: handout.content_markdown,
        sort_order: handout.sort_order ?? defaultMatch?.sort_order ?? 100,
        is_custom: !isBuiltInHandoutSlug(handout.slug.trim()),
        updated_at: now,
    };

    try {
        const { data, error } = await supabase
            .from('clinician_handout')
            .upsert(
                {
                    slug: normalized.slug,
                    title: normalized.title,
                    short_label: normalized.shortLabel,
                    category: normalized.category,
                    content_markdown: normalized.content_markdown,
                    sort_order: normalized.sort_order,
                    updated_at: now,
                },
                { onConflict: 'slug' }
            )
            .select('slug, title, short_label, category, content_markdown, sort_order, updated_at')
            .single();

        if (!error && data) {
            return rowToHandout(data as HandoutRow);
        }

        if (!isMissingTableError(error)) {
            console.warn('[handouts-store] Supabase upsert error, falling back to local file:', error?.message);
        }
    } catch (err) {
        console.warn('[handouts-store] Unexpected upsert error, falling back to local file:', err);
    }

    const local = await readLocalHandouts();
    const next = local.filter((h) => h.slug !== normalized.slug);
    next.push(normalized);
    await writeLocalHandouts(next);
    return normalized;
}

export async function resetClinicianHandout(slug: string): Promise<ClinicianHandout | null> {
    const trimmed = slug.trim();
    const defaultMatch = DEFAULT_HANDOUTS.find((d) => d.slug === trimmed) || null;

    try {
        const { error } = await supabase
            .from('clinician_handout')
            .delete()
            .eq('slug', trimmed);

        if (!error) {
            return defaultMatch ? { ...defaultMatch, is_custom: false } : null;
        }

        if (!isMissingTableError(error)) {
            console.warn('[handouts-store] Supabase delete error, falling back to local file:', error.message);
        }
    } catch (err) {
        console.warn('[handouts-store] Unexpected delete error, falling back to local file:', err);
    }

    const local = await readLocalHandouts();
    const next = local.filter((h) => h.slug !== trimmed);
    await writeLocalHandouts(next);
    return defaultMatch ? { ...defaultMatch, is_custom: false } : null;
}
