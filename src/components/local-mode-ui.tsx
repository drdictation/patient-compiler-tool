'use client';

import { useEffect, useState } from 'react';
import { Laptop } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

export function useIsLocalMode(): boolean | null {
    const [isLocal, setIsLocal] = useState<boolean | null>(null);

    useEffect(() => {
        const host = window.location.hostname;
        setIsLocal(host === '127.0.0.1' || host === 'localhost');
    }, []);

    return isLocal;
}

export function LocalModeChrome() {
    const isLocal = useIsLocalMode();

    useEffect(() => {
        const root = document.documentElement;
        if (isLocal) {
            root.classList.add('local-mode');
        } else {
            root.classList.remove('local-mode');
        }
        return () => {
            root.classList.remove('local-mode');
        };
    }, [isLocal]);

    if (!isLocal) return null;

    return (
        <div
            aria-hidden="true"
            className="fixed top-0 left-0 right-0 h-[3px] bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 z-50 pointer-events-none print:hidden"
        />
    );
}

export function LocalModeAction() {
    const isLocal = useIsLocalMode();

    if (isLocal === null) return null;

    if (isLocal) {
        return (
            <span
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 text-white px-2.5 py-1 text-xs font-semibold shadow-xs shrink-0 select-none print:hidden"
                title="Running locally on your Mac (same live Supabase database)"
            >
                <span className="h-2 w-2 rounded-full bg-emerald-200 animate-pulse" />
                Local Mac
            </span>
        );
    }

    const handleOpenLocal = () => {
        const currentPath = window.location.pathname + window.location.search;
        window.location.href = `patientcompiler://open?path=${encodeURIComponent(currentPath)}`;
        toast.info('Launching Local Mac version in Chrome...');
    };

    return (
        <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleOpenLocal}
            className="hidden md:inline-flex items-center gap-1.5 border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900 font-semibold text-xs shrink-0 print:hidden"
            title="Launch this exact page on your local Mac server in Chrome"
        >
            <Laptop className="h-3.5 w-3.5" />
            Open Local
        </Button>
    );
}
