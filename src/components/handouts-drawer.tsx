'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import { toast } from 'sonner';
import {
    BookOpen,
    Copy,
    Check,
    Pencil,
    Eye,
    Plus,
    RotateCcw,
    Save,
    Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@/components/ui/dialog';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    ClinicianHandout,
    DEFAULT_HANDOUTS,
    HandoutCategory,
    isBuiltInHandoutSlug,
    slugifyHandoutTitle,
} from '@/lib/handouts';
import {
    fetchClinicianHandouts,
    saveClinicianHandoutAction,
    resetClinicianHandoutAction,
} from '@/app/actions';
import { copyMarkdownAsRichHtml } from '@/lib/clipboard';

interface HandoutsDrawerProps {
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    trigger?: React.ReactNode;
    suggestedSlugs?: string[];
    initialSlug?: string | null;
    handoutsOverride?: ClinicianHandout[];
    onHandoutsUpdated?: (handouts: ClinicianHandout[]) => void;
}

export function HandoutsDrawer({
    open: controlledOpen,
    onOpenChange: controlledOnOpenChange,
    trigger,
    suggestedSlugs = [],
    initialSlug = null,
    handoutsOverride,
    onHandoutsUpdated,
}: HandoutsDrawerProps) {
    const isControlled = controlledOpen !== undefined;
    const [internalOpen, setInternalOpen] = useState(false);
    const open = isControlled ? controlledOpen : internalOpen;

    const setOpen = useCallback(
        (next: boolean) => {
            if (!isControlled) setInternalOpen(next);
            controlledOnOpenChange?.(next);
        },
        [isControlled, controlledOnOpenChange]
    );

    const [handouts, setHandouts] = useState<ClinicianHandout[]>(handoutsOverride || DEFAULT_HANDOUTS);
    const [selectedSlug, setSelectedSlug] = useState<string>(
        initialSlug || suggestedSlugs[0] || DEFAULT_HANDOUTS[0].slug
    );
    const [isEditing, setIsEditing] = useState(false);
    const [isCreatingNew, setIsCreatingNew] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

    // Editor draft fields
    const [draftTitle, setDraftTitle] = useState('');
    const [draftShortLabel, setDraftShortLabel] = useState('');
    const [draftCategory, setDraftCategory] = useState<HandoutCategory>('treatment');
    const [draftMarkdown, setDraftMarkdown] = useState('');

    useEffect(() => {
        if (handoutsOverride && handoutsOverride.length > 0) {
            setHandouts(handoutsOverride);
        }
    }, [handoutsOverride]);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        fetchClinicianHandouts()
            .then((loaded) => {
                if (cancelled || !Array.isArray(loaded) || loaded.length === 0) return;
                setHandouts(loaded);
                onHandoutsUpdated?.(loaded);
            })
            .catch(() => {
                // Keep defaults on transient error
            });
        return () => {
            cancelled = true;
        };
    }, [open, onHandoutsUpdated]);

    useEffect(() => {
        if (!open) return;
        if (initialSlug) {
            setSelectedSlug(initialSlug);
            setIsEditing(false);
            setIsCreatingNew(false);
        } else if (suggestedSlugs.length > 0) {
            setSelectedSlug(suggestedSlugs[0]);
            setIsEditing(false);
            setIsCreatingNew(false);
        }
    }, [open, initialSlug, suggestedSlugs]);

    const suggestedSet = useMemo(() => new Set(suggestedSlugs), [suggestedSlugs]);

    const selectedHandout = useMemo(
        () => handouts.find((h) => h.slug === selectedSlug) || handouts[0] || null,
        [handouts, selectedSlug]
    );

    const neuromodulators = useMemo(
        () => handouts.filter((h) => h.category === 'neuromodulator'),
        [handouts]
    );
    const treatments = useMemo(
        () => handouts.filter((h) => h.category === 'treatment'),
        [handouts]
    );

    const startEditing = () => {
        if (!selectedHandout) return;
        setIsCreatingNew(false);
        setDraftTitle(selectedHandout.title);
        setDraftShortLabel(selectedHandout.shortLabel);
        setDraftCategory(selectedHandout.category);
        setDraftMarkdown(selectedHandout.content_markdown);
        setIsEditing(true);
    };

    const startNewHandout = () => {
        setIsCreatingNew(true);
        setDraftTitle('');
        setDraftShortLabel('');
        setDraftCategory('treatment');
        setDraftMarkdown('### Title\n\nWrite clear patient-friendly instructions here.\n\n*A/Prof Chamara Basnayake, Gastroenterologist*');
        setIsEditing(true);
    };

    const handleCopy = async (handout: ClinicianHandout) => {
        try {
            const copyMode = await copyMarkdownAsRichHtml(handout.content_markdown);
            setCopiedSlug(handout.slug);
            toast.success(`${handout.shortLabel} handout copied${copyMode === 'rich' ? ' with formatting' : ''}`);
            setTimeout(() => setCopiedSlug((prev) => (prev === handout.slug ? null : prev)), 2000);
        } catch {
            toast.error('Failed to copy handout');
        }
    };

    const handleSave = async () => {
        const title = draftTitle.trim();
        const content_markdown = draftMarkdown.trim();
        if (!title || !content_markdown) {
            toast.error('Title and handout content are required');
            return;
        }

        const slug = isCreatingNew
            ? slugifyHandoutTitle(title)
            : selectedHandout?.slug || slugifyHandoutTitle(title);

        setIsSaving(true);
        try {
            const saved = await saveClinicianHandoutAction({
                slug,
                title,
                shortLabel: draftShortLabel.trim() || title.slice(0, 24),
                category: draftCategory,
                content_markdown,
                sort_order: isCreatingNew ? 200 + handouts.length : selectedHandout?.sort_order,
            });
            const nextList = (() => {
                const exists = handouts.some((h) => h.slug === saved.slug);
                const updated = exists
                    ? handouts.map((h) => (h.slug === saved.slug ? saved : h))
                    : [...handouts, saved];
                return updated.sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title));
            })();
            setHandouts(nextList);
            onHandoutsUpdated?.(nextList);
            setSelectedSlug(saved.slug);
            setIsEditing(false);
            setIsCreatingNew(false);
            toast.success(`Saved "${saved.shortLabel}" handout`);
        } catch (err: any) {
            toast.error(`Save failed: ${err?.message || 'Unknown error'}`);
        } finally {
            setIsSaving(false);
        }
    };

    const handleReset = async () => {
        if (!selectedHandout) return;
        setIsSaving(true);
        try {
            const restored = await resetClinicianHandoutAction(selectedHandout.slug);
            const nextList = restored
                ? handouts.map((h) => (h.slug === selectedHandout.slug ? restored : h))
                : handouts.filter((h) => h.slug !== selectedHandout.slug);
            setHandouts(nextList);
            onHandoutsUpdated?.(nextList);
            if (restored) {
                setSelectedSlug(restored.slug);
                toast.success(`Reset "${restored.shortLabel}" to default`);
            } else {
                setSelectedSlug(nextList[0]?.slug || DEFAULT_HANDOUTS[0].slug);
                toast.success('Deleted custom handout');
            }
            setIsEditing(false);
            setIsCreatingNew(false);
        } catch (err: any) {
            toast.error(`Reset failed: ${err?.message || 'Unknown error'}`);
        } finally {
            setIsSaving(false);
        }
    };

    const renderGroup = (label: string, items: ClinicianHandout[]) => {
        if (items.length === 0) return null;
        return (
            <div className="space-y-1">
                <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {label}
                </p>
                {items.map((h) => {
                    const active = !isCreatingNew && selectedHandout?.slug === h.slug;
                    const isSuggested = suggestedSet.has(h.slug);
                    return (
                        <button
                            key={h.slug}
                            type="button"
                            onClick={() => {
                                setSelectedSlug(h.slug);
                                setIsEditing(false);
                                setIsCreatingNew(false);
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 ${
                                active
                                    ? 'bg-indigo-50 text-indigo-900 font-semibold border border-indigo-200'
                                    : 'text-slate-700 hover:bg-slate-100 border border-transparent'
                            }`}
                        >
                            <span className="truncate">{h.shortLabel}</span>
                            {isSuggested && (
                                <Badge
                                    variant="outline"
                                    className="text-[9px] px-1.5 py-0 h-4 border-emerald-300 bg-emerald-50 text-emerald-700 shrink-0"
                                >
                                    Suggested
                                </Badge>
                            )}
                        </button>
                    );
                })}
            </div>
        );
    };

    const defaultTrigger = (
        <Button type="button" variant="outline" size="sm" className="gap-1.5 bg-white">
            <BookOpen className="h-4 w-4 text-emerald-600" />
            <span>Handouts</span>
        </Button>
    );

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            {!isControlled && (
                <DialogTrigger asChild>{trigger ?? defaultTrigger}</DialogTrigger>
            )}
            <DialogContent className="sm:max-w-[920px] w-[95vw] h-[82vh] max-h-[820px] flex flex-col gap-0 p-0 overflow-hidden">
                <DialogHeader className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex-shrink-0">
                    <div className="flex items-center justify-between gap-3 pr-6">
                        <div className="min-w-0">
                            <DialogTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
                                <BookOpen className="h-4 w-4 text-emerald-600" />
                                Patient Handouts Library
                            </DialogTitle>
                            <DialogDescription className="text-xs text-slate-500 mt-0.5">
                                Copy any handout separately into your email, or edit wording (e.g. your preferred compounding pharmacy).
                            </DialogDescription>
                        </div>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={startNewHandout}
                            className="h-8 text-xs gap-1.5 bg-white shrink-0"
                        >
                            <Plus className="h-3.5 w-3.5" />
                            New Handout
                        </Button>
                    </div>
                </DialogHeader>

                <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[240px_1fr]">
                    {/* Sidebar list */}
                    <aside className="border-r border-slate-200 bg-slate-50/40 p-3 overflow-y-auto space-y-4">
                        {renderGroup('Neuromodulators', neuromodulators)}
                        {renderGroup('GI Treatments & Prep', treatments)}
                    </aside>

                    {/* Preview / Editor pane */}
                    <div className="flex flex-col min-h-0 bg-white">
                        {!isEditing && selectedHandout ? (
                            <>
                                <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-3 flex-shrink-0">
                                    <div className="min-w-0">
                                        <h3 className="text-sm font-semibold text-slate-900 truncate">
                                            {selectedHandout.title}
                                        </h3>
                                        {suggestedSet.has(selectedHandout.slug) && (
                                            <p className="text-[11px] text-emerald-700 font-medium">
                                                Mentioned in this consultation
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={startEditing}
                                            className="h-8 px-2.5 text-xs gap-1.5"
                                        >
                                            <Pencil className="h-3.5 w-3.5" />
                                            Edit
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            onClick={() => handleCopy(selectedHandout)}
                                            className="h-8 px-3 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                                        >
                                            {copiedSlug === selectedHandout.slug ? (
                                                <Check className="h-3.5 w-3.5" />
                                            ) : (
                                                <Copy className="h-3.5 w-3.5" />
                                            )}
                                            {copiedSlug === selectedHandout.slug ? 'Copied' : 'Copy Handout'}
                                        </Button>
                                    </div>
                                </div>
                                <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
                                    <article className="prose prose-sm max-w-none text-slate-800">
                                        <ReactMarkdown>{selectedHandout.content_markdown}</ReactMarkdown>
                                    </article>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-3 flex-shrink-0">
                                    <h3 className="text-sm font-semibold text-slate-900">
                                        {isCreatingNew ? 'New Custom Handout' : `Editing: ${selectedHandout?.shortLabel}`}
                                    </h3>
                                    <div className="flex items-center gap-2">
                                        {!isCreatingNew && selectedHandout && (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                onClick={handleReset}
                                                disabled={isSaving}
                                                className="h-8 px-2.5 text-xs gap-1 text-slate-600 hover:text-red-700"
                                            >
                                                <RotateCcw className="h-3.5 w-3.5" />
                                                {isBuiltInHandoutSlug(selectedHandout.slug) ? 'Reset Default' : 'Delete'}
                                            </Button>
                                        )}
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={() => {
                                                setIsEditing(false);
                                                setIsCreatingNew(false);
                                            }}
                                            disabled={isSaving}
                                            className="h-8 px-2.5 text-xs gap-1"
                                        >
                                            <Eye className="h-3.5 w-3.5" />
                                            Cancel
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            onClick={handleSave}
                                            disabled={isSaving}
                                            className="h-8 px-3 text-xs gap-1.5"
                                        >
                                            {isSaving ? (
                                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            ) : (
                                                <Save className="h-3.5 w-3.5" />
                                            )}
                                            Save
                                        </Button>
                                    </div>
                                </div>
                                <div className="flex-1 min-h-0 flex flex-col gap-3 px-5 py-4">
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-shrink-0">
                                        <div className="sm:col-span-2 space-y-1">
                                            <Label className="text-xs font-medium">Title</Label>
                                            <Input
                                                value={draftTitle}
                                                onChange={(e) => setDraftTitle(e.target.value)}
                                                placeholder="e.g. Rifaximin (Bloating Therapy)"
                                                className="h-8 text-xs"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <Label className="text-xs font-medium">Button Label</Label>
                                            <Input
                                                value={draftShortLabel}
                                                onChange={(e) => setDraftShortLabel(e.target.value)}
                                                placeholder="e.g. Rifaximin"
                                                className="h-8 text-xs"
                                            />
                                        </div>
                                    </div>
                                    <div className="w-48 space-y-1 flex-shrink-0">
                                        <Label className="text-xs font-medium">Category</Label>
                                        <Select
                                            value={draftCategory}
                                            onValueChange={(v) => setDraftCategory(v as HandoutCategory)}
                                        >
                                            <SelectTrigger className="h-8 text-xs">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="neuromodulator">Neuromodulator</SelectItem>
                                                <SelectItem value="treatment">GI Treatment &amp; Prep</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="flex-1 min-h-0 flex flex-col gap-1">
                                        <Label className="text-xs font-medium">Handout Content (Markdown)</Label>
                                        <Textarea
                                            value={draftMarkdown}
                                            onChange={(e) => setDraftMarkdown(e.target.value)}
                                            className="flex-1 min-h-0 resize-none font-mono text-xs leading-relaxed"
                                        />
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
