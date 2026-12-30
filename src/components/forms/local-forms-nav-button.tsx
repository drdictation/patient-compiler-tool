'use client';

import Link from 'next/link';
import { FilePlus2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsLocalMode } from '@/components/local-mode-ui';

export function LocalFormsNavButton() {
    const isLocal = useIsLocalMode();
    if (!isLocal) return null;

    return (
        <Button variant="outline" size="sm" asChild title="Local Referral & Request Forms (Pathology, Radiology, Endoscopy, Iron, IUS, Manometry)">
            <Link href="/forms" className="gap-1.5 border-sky-200 bg-sky-50/70 text-sky-800 hover:bg-sky-100">
                <FilePlus2 className="h-3.5 w-3.5" />
                Forms
            </Link>
        </Button>
    );
}
