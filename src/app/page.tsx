import Link from 'next/link';
import { getAllPatientDirectory, getRecordCountEstimate } from '@/lib/data';
import { SyncButton } from '@/components/sync-button';
import { Button } from '@/components/ui/button';
import { Users, Search, Inbox, ExternalLink, Brain } from 'lucide-react';
import { PatientList } from '@/components/patient-list';
import { AddPatientDialog } from '@/components/add-patient-dialog';
import { LLMCostDisplay } from '@/components/llm-cost-display';
import { TasksSidebar } from '@/components/tasks-sidebar';
import { GlobalSearch } from '@/components/global-search';
import { EndoscopyListDialog } from '@/components/endoscopy-list-dialog';
import { MobileHeaderActions } from '@/components/mobile-header-actions';
import { LocalModeAction } from '@/components/local-mode-ui';
import { HealthlinkRunButton } from '@/components/healthlink-run-button';
import { LocalFormsNavButton } from '@/components/forms/local-forms-nav-button';
import { getTodayRoster } from '@/app/actions';
import { getGenieAppointments } from '@/app/actions/genie-schedule';
import { getMelbourneDate } from '@/lib/date-time';

export const dynamic = 'force-dynamic';

function getDaysAgoDate(baseDateStr: string, days: number): string {
  const d = new Date(`${baseDateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export default async function Dashboard() {
  const sevenDaysAgoMelbourne = getDaysAgoDate(getMelbourneDate(), 7);
  const [allDirectoryPatients, totalRecords, initialRoster, genieResult] = await Promise.all([
    getAllPatientDirectory(),
    getRecordCountEstimate(),
    getTodayRoster(),
    getGenieAppointments({ startDate: sevenDaysAgoMelbourne, includeCancelled: true }),
  ]);

  return (
    <div className="container mx-auto py-4 md:py-8 px-4">
      {/* Mobile: Stack header vertically. Desktop: Side-by-side */}
      <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-6">

        {/* Title Row */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold flex items-center gap-2 flex-wrap">
              <Users className="h-6 w-6 md:h-8 md:w-8" />
              Patient Compiler
              <LocalModeAction />
            </h1>
            <p className="text-xs text-muted-foreground mt-1 ml-8 md:ml-11 font-mono">
              {totalRecords || 0} records synced
            </p>
          </div>

          {/* Mobile-only clean overflow header */}
          <MobileHeaderActions patients={allDirectoryPatients} />
        </div>

        {/* Desktop: LLM Cost Widget + Actions Row (100% UNCHANGED) */}
        <div className="hidden md:flex items-center gap-4">
          <div className="w-64 h-24">
            <LLMCostDisplay />
          </div>
          <div className="flex items-center gap-2">
            <LocalFormsNavButton />
            <HealthlinkRunButton />
            <Button variant="outline" size="sm" asChild title="Open HealthLink EDI Report">
              <a href="/api/healthlink/report" target="_blank" rel="noopener noreferrer" className="gap-1.5">
                <ExternalLink className="h-3.5 w-3.5" />
                HealthLink
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild title="Pre-Consult Briefs Reader">
              <Link href="/prep" className="gap-1.5 border-violet-200 text-violet-800 hover:bg-violet-50">
                <Brain className="h-3.5 w-3.5 text-violet-600" />
                Briefs
              </Link>
            </Button>
            <EndoscopyListDialog patients={allDirectoryPatients} />
            <AddPatientDialog />
            <GlobalSearch />
            <TasksSidebar />
            <Link href="/inbox">
              <Button variant="outline" size="icon" title="Inbox">
                <Inbox className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/search">
              <Button variant="outline" size="icon" title="Search Everything">
                <Search className="h-4 w-4" />
              </Button>
            </Link>
            <SyncButton />
          </div>
        </div>
      </div>

      <PatientList
        initialPatients={allDirectoryPatients}
        initialTodayPatientIds={initialRoster?.patientIds || []}
        initialTodayUpdatedAt={initialRoster?.updatedAt || null}
        initialGenieAppointments={genieResult.appointments}
        genieTableMissing={genieResult.tableMissing}
      />
    </div>
  );
}
