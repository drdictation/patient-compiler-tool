'use client';

export function PrivateIronFormFields() {
    return (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">Private Iron Infusion Referral (SVPHM)</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
                Places patient sticker blocks onto <strong>Page 1 (middle-top)</strong> and <strong>Page 2 (top right)</strong> of the
                St Vincent&apos;s Private Hospital Melbourne Iron Infusion form, using the demographics on the right.
            </p>
            <p className="text-xs text-slate-500">
                When <strong>Generate &amp; Open Outlook</strong> is clicked, an Outlook draft is addressed to{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">SVPHM.onc.infusion@svha.org.au</code>{' '}
                (CC: <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">office@focusgastro.com.au</code>).
            </p>
        </div>
    );
}
