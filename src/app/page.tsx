import Link from 'next/link';
import { getAllPatientDirectory, getRecordCountEstimate } from '@/lib/data';
import { SyncButton } from '@/components/sync-button';
import { Button } from '@/components/ui/button';
import { Users, Search, Inbox } from 'lucide-react';
import { PatientList } from '@/components/patient-list';
import { AddPatientDialog } from '@/components/add-patient-dialog';
import { LLMCostDisplay } from '@/components/llm-cost-display';
import { TasksSidebar } from '@/components/tasks-sidebar';
import { GlobalSearch } from '@/components/global-search';
import { EndoscopyListDialog } from '@/components/endoscopy-list-dialog';
import { MobileHeaderActions } from '@/components/mobile-header-actions';
import { LocalModeAction } from '@/components/local-mode-ui';
import { getTodayRoster } from '@/app/actions';

export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  const [allDirectoryPatients, totalRecords, initialRoster] = await Promise.all([
    getAllPatientDirectory(),
    getRecordCountEstimate(),
    getTodayRoster(),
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
      />
    </div>
  );
}
