import { Fragment } from 'react';
import { referralHighlights } from '@/lib/referral-text';

export function ReferralHighlightedText({ text }: { text: string }) {
    let cursor = 0;
    const highlights = referralHighlights(text);
    return (
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {highlights.map(({ start, end }) => {
                const prefix = text.slice(cursor, start);
                cursor = end;
                return <Fragment key={start}>{prefix}<mark className="rounded-sm bg-amber-100 text-amber-950">{text.slice(start, end)}</mark></Fragment>;
            })}
            {text.slice(cursor)}
        </div>
    );
}
