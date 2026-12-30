'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { PublicIronFieldSpec } from './types';

export interface PublicIronFormState {
    fields: Record<string, string | boolean>;
    signatureImage: string | null;
}

export function PublicIronFormFields({
    schema,
    state,
    onChange,
}: {
    schema: PublicIronFieldSpec[];
    state: PublicIronFormState;
    onChange: (next: PublicIronFormState) => void;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawingRef = useRef(false);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#111827';
    }, []);

    const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        return {
            x: (e.clientX - rect.left) * (e.currentTarget.width / rect.width),
            y: (e.clientY - rect.top) * (e.currentTarget.height / rect.height),
        };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const ctx = canvasRef.current?.getContext('2d');
        if (!ctx) return;
        drawingRef.current = true;
        const pos = getPos(e);
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
        e.currentTarget.setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawingRef.current) return;
        const ctx = canvasRef.current?.getContext('2d');
        if (!ctx) return;
        const pos = getPos(e);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
    };

    const handlePointerUp = () => {
        if (!drawingRef.current) return;
        drawingRef.current = false;
        const canvas = canvasRef.current;
        if (canvas) {
            onChange({ ...state, signatureImage: canvas.toDataURL('image/png') });
        }
    };

    const clearSignature = () => {
        const canvas = canvasRef.current;
        if (canvas) {
            const ctx = canvas.getContext('2d');
            ctx?.clearRect(0, 0, canvas.width, canvas.height);
        }
        onChange({ ...state, signatureImage: null });
    };

    const handleSigUpload = (file: File) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                onChange({ ...state, signatureImage: reader.result });
            }
        };
        reader.readAsDataURL(file);
    };

    // Group fields excluding Patient (handled in right-side demographics card)
    const groups = new Map<string, PublicIronFieldSpec[]>();
    for (const f of schema) {
        if (f.group === 'Patient') continue;
        const list = groups.get(f.group) || [];
        list.push(f);
        groups.set(f.group, list);
    }

    const setField = (name: string, val: string | boolean) => {
        onChange({ ...state, fields: { ...state.fields, [name]: val } });
    };

    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-2.5 text-xs text-amber-900">
                Uses SV 1239 07/26 editable PDF. Consent and PBS/Private prescription boxes default to ticked — review before generating.
            </div>

            {Array.from(groups.entries()).map(([groupName, fields]) => (
                <div key={groupName} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">{groupName}</h3>
                    <div className="grid sm:grid-cols-2 gap-3">
                        {fields.map((f) => {
                            const val = state.fields[f.name] ?? f.default ?? '';
                            if (f.kind === 'checkbox') {
                                return (
                                    <label
                                        key={f.name}
                                        className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs cursor-pointer hover:bg-slate-100"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={Boolean(val)}
                                            onChange={(e) => setField(f.name, e.target.checked)}
                                            className="mt-0.5"
                                        />
                                        <span>{f.label}</span>
                                    </label>
                                );
                            }
                            if (f.kind === 'choice') {
                                return (
                                    <div key={f.name}>
                                        <Label className="text-xs">{f.label}</Label>
                                        <select
                                            value={String(val)}
                                            onChange={(e) => setField(f.name, e.target.value)}
                                            className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                                        >
                                            <option value="">Not specified</option>
                                            {f.options.map((opt) => (
                                                <option key={opt} value={opt}>{opt}</option>
                                            ))}
                                        </select>
                                    </div>
                                );
                            }
                            if (f.kind === 'multiline') {
                                return (
                                    <div key={f.name} className="sm:col-span-2">
                                        <Label className="text-xs">{f.label}</Label>
                                        <Textarea
                                            value={String(val)}
                                            onChange={(e) => setField(f.name, e.target.value)}
                                            rows={3}
                                            className="mt-1 text-sm"
                                        />
                                    </div>
                                );
                            }
                            return (
                                <div key={f.name}>
                                    <Label className="text-xs">{f.label}</Label>
                                    <Input
                                        value={String(val)}
                                        onChange={(e) => setField(f.name, e.target.value)}
                                        className="mt-1 text-sm"
                                    />
                                </div>
                            );
                        })}
                    </div>
                </div>
            ))}

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900">Signature (Optional)</h3>
                        <p className="text-xs text-slate-500">Draw or upload PNG/JPEG signature to override typed initials.</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={clearSignature} className="h-7 text-xs">
                        Clear
                    </Button>
                </div>
                <canvas
                    ref={canvasRef}
                    width={600}
                    height={140}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerLeave={handlePointerUp}
                    className="w-full h-32 rounded-lg border border-slate-300 bg-white touch-none cursor-crosshair"
                />
                <div className="flex items-center gap-3 text-xs">
                    <input
                        type="file"
                        accept="image/png,image/jpeg"
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleSigUpload(file);
                        }}
                    />
                    {state.signatureImage && <span className="text-emerald-700 font-medium">Signature attached</span>}
                </div>
            </div>
        </div>
    );
}
