'use client';

import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
    AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { scanLetterRiskPhrases, type RiskPhraseMatch } from '@/lib/generation/letter-risk-phrases';

type PendingCopy = {
    text: string;
    matches: RiskPhraseMatch[];
    copy: (reviewed: boolean) => void;
};

export function useLetterCopyWarning() {
    const [pending, setPending] = useState<PendingCopy | null>(null);
    return {
        pending,
        cancel: () => setPending(null),
        request(text: string, copy: PendingCopy['copy']) {
            if (pending) return;
            const matches = scanLetterRiskPhrases(text);
            if (matches.length > 0) setPending({ text, matches, copy });
            else copy(false);
        },
    };
}

export function LetterCopyWarning({ pending, cancel, currentText, onEdit }: {
    pending: PendingCopy | null;
    cancel: () => void;
    currentText?: string;
    onEdit?: () => void;
}) {
    const changed = currentText !== undefined && currentText !== pending?.text;
    return (
        <AlertDialog open={!!pending} onOpenChange={open => { if (!open) cancel(); }}>
            <AlertDialogContent onClick={event => event.stopPropagation()}>
                <AlertDialogHeader>
                    <AlertDialogTitle className="flex items-center gap-2 text-red-800">
                        <AlertTriangle className="h-5 w-5 text-red-600" />
                        Letter flagged for review
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        {changed ? 'The letter changed. Cancel and copy again to review the latest version.'
                            : 'Check the flagged phrases below. Nothing has been copied yet.'}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                {!changed && (
                    <ul className="max-h-[40dvh] space-y-2 overflow-y-auto">
                        {pending?.matches.map(match => (
                            <li key={match.startIndex} className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-900">
                                <p className="font-semibold">{match.label}</p>
                                <p className="break-words">“{match.snippet}”</p>
                            </li>
                        ))}
                    </ul>
                )}
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    {onEdit && <AlertDialogAction onClick={onEdit}>Open patient to edit</AlertDialogAction>}
                    <AlertDialogAction className="bg-red-700 text-white hover:bg-red-800"
                        disabled={changed} onClick={() => { if (!changed) pending?.copy(true); }}>
                        Copy anyway
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
