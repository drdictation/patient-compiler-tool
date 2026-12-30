import { notFound } from 'next/navigation';
import { isLocalFormsEnabled } from '@/lib/local-forms-runner';
import { ReferralFormsWorkspace } from '@/components/forms/referral-forms-workspace';
import { FORM_TABS, type FormTabKey } from '@/components/forms/types';

export const dynamic = 'force-dynamic';

export default async function LocalFormsPage({
    searchParams,
}: {
    searchParams: Promise<{ patientId?: string; tab?: string }>;
}) {
    if (!isLocalFormsEnabled()) {
        notFound();
    }

    const params = await searchParams;
    const rawTab = params.tab || 'endoscopy';
    const validTab = FORM_TABS.some((t) => t.key === rawTab) ? (rawTab as FormTabKey) : 'endoscopy';

    return (
        <ReferralFormsWorkspace
            initialPatientId={params.patientId || undefined}
            initialTab={validTab}
        />
    );
}
