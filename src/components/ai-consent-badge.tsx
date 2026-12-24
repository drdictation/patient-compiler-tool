'use client';

import { CheckSquare, Square, HelpCircle } from 'lucide-react';
import { AiConsentResult } from '@/lib/ai-consent';
import { cn } from '@/lib/utils';

interface AiConsentBadgeProps {
    result: AiConsentResult;
    className?: string;
    dateLabel?: string;
}

export function AiConsentBadge({ result, className, dateLabel }: AiConsentBadgeProps) {
    const config = {
        consented: {
            label: 'AI consent',
            dot: 'bg-emerald-500',
            container: 'bg-emerald-50 text-emerald-800 border-emerald-200',
            Icon: CheckSquare,
            iconClass: 'text-emerald-600',
        },
        unclear: {
            label: 'AI consent?',
            dot: 'bg-amber-500',
            container: 'bg-amber-50 text-amber-800 border-amber-200',
            Icon: HelpCircle,
            iconClass: 'text-amber-600',
        },
        missing: {
            label: 'No AI consent',
            dot: 'bg-rose-500',
            container: 'bg-rose-50 text-rose-700 border-rose-200',
            Icon: Square,
            iconClass: 'text-rose-500',
        },
    }[result.status];

    const { Icon } = config;
    const tooltip = result.snippet
        ? `${dateLabel ? `[${dateLabel}] ` : ''}${result.snippet}`
        : `${dateLabel ? `[${dateLabel}] ` : ''}AI consent phrase not detected in first 3000 characters`;

    return (
        <span
            title={tooltip}
            className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap select-none',
                config.container,
                className
            )}
        >
            <span className={cn('h-2 w-2 rounded-full shrink-0', config.dot)} aria-hidden="true" />
            <Icon className={cn('h-3.5 w-3.5 shrink-0', config.iconClass)} aria-hidden="true" />
            <span>{config.label}</span>
        </span>
    );
}
