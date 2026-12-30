'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText, Mail, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useIsLocalMode } from '@/components/local-mode-ui';
import type { GeneratedFormItem } from './types';

export function PatientGeneratedForms({ patientId }: { patientId: string }) {
    const isLocal = useIsLocalMode();
    const [forms, setForms] = useState<GeneratedFormItem[]>([]);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        if (!isLocal) return;
        let active = true;
        void (async () => {
            try {
                const res = await fetch(`/api/local-forms/history?patientId=${encodeURIComponent(patientId)}&limit=20`);
                const data = (await res.json()) as { ok?: boolean; forms?: GeneratedFormItem[] };
                if (active && data.ok && Array.isArray(data.forms)) {
                    setForms(data.forms);
                }
            } catch {
                // ignore
            } finally {
                if (active) setLoaded(true);
            }
        })();
        return () => {
            active = false;
        };
    }, [isLocal, patientId]);

    if (!isLocal || !loaded) return null;

    const handleEmail = async (id: string) => {
        try {
            const res = await fetch(`/api/local-forms/history/${encodeURIComponent(id)}/email`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });
            const data = (await res.json()) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to open Outlook');
            toast.success('Opened Outlook draft');
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to open Outlook');
        }
    };

    return (
        <section className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 print:hidden">
            <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-sky-600" />
                    Generated Forms (Local)
                    <span className="text-slate-400 font-normal">({forms.length})</span>
                </span>
                <Button asChild variant="outline" size="sm" className="h-7 px-2 text-xs gap-1">
                    <Link href={`/forms?patientId=${encodeURIComponent(patientId)}`}>
                        <Plus className="h-3 w-3" />
                        New Form
                    </Link>
                </Button>
            </div>
            {forms.length === 0 ? (
                <p className="text-xs text-slate-400">No local referral forms generated for this patient yet.</p>
            ) : (
                <div className="divide-y divide-slate-100">
                    {forms.map((f) => (
                        <div key={f.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                                <div className="font-medium text-slate-800 truncate">{f.title || f.filename}</div>
                                <div className="text-[11px] text-slate-400">{new Date(f.created_at).toLocaleString()}</div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <a href={f.downloadUrl} target="_blank" rel="noopener noreferrer">
                                    <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]">
                                        Open
                                    </Button>
                                </a>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleEmail(f.id)}
                                    className="h-6 px-2 text-[11px] gap-1"
                                >
                                    <Mail className="h-3 w-3" />
                                    Email
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </section>
    );
}
