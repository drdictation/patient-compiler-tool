'use client';

import Link from 'next/link';
import { ChevronDown, FilePlus2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useIsLocalMode } from '@/components/local-mode-ui';
import { FORM_TABS } from './types';

export function PatientFormsLauncher({ patientId }: { patientId: string }) {
    const isLocal = useIsLocalMode();
    if (!isLocal) return null;

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5 border-sky-200 bg-sky-50/70 text-sky-800 hover:bg-sky-100"
                    title="Generate local referral / request form for this patient"
                >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    Forms
                    <ChevronDown className="h-3 w-3 opacity-70" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
                {FORM_TABS.map((tab) => (
                    <DropdownMenuItem key={tab.key} asChild>
                        <Link
                            href={`/forms?patientId=${encodeURIComponent(patientId)}&tab=${tab.key}`}
                            className="flex items-center justify-between w-full cursor-pointer"
                        >
                            <span>{tab.label}</span>
                            <span className="text-[10px] text-slate-400">{tab.badge}</span>
                        </Link>
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
