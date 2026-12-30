'use client';

import { useState } from 'react';
import { Play } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useIsLocalMode } from '@/components/local-mode-ui';

export function HealthlinkRunButton() {
    const isLocal = useIsLocalMode();
    const [launching, setLaunching] = useState(false);

    const handleRun = async () => {
        if (isLocal) {
            setLaunching(true);
            try {
                const res = await fetch('/api/healthlink/run', { method: 'POST' });
                if (!res.ok) {
                    const data = (await res.json().catch(() => null)) as { error?: string } | null;
                    throw new Error(data?.error || 'Failed to launch script');
                }
                toast.info('Opening HealthLink Lookup in Terminal...');
            } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Failed to launch HealthLink Lookup');
            } finally {
                setLaunching(false);
            }
            return;
        }

        window.location.href = 'healthlinklookup://run';
        toast.info('Launching HealthLink Lookup on your Mac...');
    };

    return (
        <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRun}
            disabled={launching}
            className="gap-1.5"
            title="Run HealthLink EDI lookup script on your Mac"
        >
            <Play className="h-3.5 w-3.5" />
            Run HealthLink
        </Button>
    );
}
