'use client';

import { useEffect, useMemo, useState } from 'react';
import { useDebounce } from 'use-debounce';
import { toast } from 'sonner';
import {
  Archive,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  FolderClock,
  Link2,
  Loader2,
  Mail,
  Paperclip,
  Search,
  Stethoscope,
  Unlink,
  UserCheck,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  formatAustralianDate,
  isBinaryLikeField,
  isDateField,
  parseGenieXml,
  type EmbeddedPreview,
  type ParsedGenieXml,
  type ParsedRecord,
} from '@/lib/genie/genie-xml';
import type {
  GenieMatchCandidate,
  GenieMatchResult,
  LetterIndexEntry,
  PatientIndexEntry,
} from '@/lib/genie/matcher';
import {
  findGenieMatchesForPatient,
  getGenieLetterDownload,
  getGenieLetterPreview,
  getGeniePatientXml,
  linkGeniePatient,
  searchGeniePatients,
} from '@/app/actions/genie';

interface GenieArchiveDrawerProps {
  patientId: string;
  patientName: string;
  patientDob?: string | null;
  genieFileId?: string | null;
  initialMatch?: GenieMatchResult;
  compact?: boolean;
}

const GENIE_TABS = [
  { key: 'outgoingletter_list', label: 'Letters', icon: Mail },
  { key: 'consult_list', label: 'Consults', icon: Stethoscope },
  { key: 'appt_list', label: 'Appointments', icon: Calendar },
  { key: 'downloadedresult_list', label: 'Results', icon: FlaskConical },
  { key: 'graphic_list', label: 'Documents', icon: Paperclip },
] as const;

type GenieTabKey = (typeof GENIE_TABS)[number]['key'];

const SECTION_PRIMARY_FIELDS: Record<string, string[]> = {
  consult_list: ['doctorname', 'creator', 'diagnosis', 'history', 'plan', 'examination'],
  downloadedresult_list: ['test', 'providername', 'resultstatus', 'status', 'specimen', 'result'],
  outgoingletter_list: ['addresseename', 'creator', 'documenttype', 'readytosend', 'reviewed'],
  appt_list: ['apptstarttime', 'apptprovidername', 'apptreason', 'apptroomname', 'eventtype'],
  graphic_list: ['description', 'realname', 'windocumenttype', 'reviewed', 'reviewby'],
};

const FIELD_PRIORITY = [
  'consultdate',
  'reportdate',
  'letterdate',
  'imagedate',
  'datecreated',
  'description',
  'note',
  'history',
  'examination',
  'plan',
  'diagnosis',
  'document_content',
  'result',
  'graphic',
];

const TECHNICAL_FIELD_PATTERN =
  /(^id$|uuid|_id_fk$|^pt_id_fk$|^ab_id_fk$|^apt_id_fk$|^prfusr_id_fk$|^graphic_id_fk$|^pathname$|^createdat$|^gcs_|^lastupdated$|^lastupdatedby$|^externalid$|^sync$|^archived$|^deleted$)/i;

export function GenieArchiveDrawer({
  patientId,
  patientName,
  patientDob = null,
  genieFileId = null,
  initialMatch,
  compact = false,
}: GenieArchiveDrawerProps) {
  const [open, setOpen] = useState(false);
  const [match, setMatch] = useState<GenieMatchResult>(
    initialMatch ?? {
      configured: true,
      linked: null,
      autoLoadEntry: null,
      candidates: [],
    },
  );
  const [matchLoaded, setMatchLoaded] = useState(Boolean(initialMatch));
  const [linkedEntry, setLinkedEntry] = useState<PatientIndexEntry | null>(match.linked);
  const [activeEntry, setActiveEntry] = useState<PatientIndexEntry | null>(
    match.linked ?? match.autoLoadEntry,
  );
  const [showPicker, setShowPicker] = useState(
    !(match.linked ?? match.autoLoadEntry),
  );

  // Lazy non-blocking Genie match lookup so patient page SSR stays fast
  useEffect(() => {
    if (matchLoaded) return;
    let cancelled = false;
    findGenieMatchesForPatient(patientName, patientDob, genieFileId)
      .then((res) => {
        if (cancelled) return;
        setMatch(res);
        setMatchLoaded(true);
        setLinkedEntry(res.linked);
        const preferred = res.linked ?? res.autoLoadEntry;
        setActiveEntry(preferred);
        setShowPicker(!preferred);
      })
      .catch(() => {
        if (!cancelled) setMatchLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [matchLoaded, patientName, patientDob, genieFileId]);
  const [parsedXml, setParsedXml] = useState<ParsedGenieXml | null>(null);
  const [matchedLetters, setMatchedLetters] = useState<Record<string, LetterIndexEntry>>({});
  const [loadedFilePath, setLoadedFilePath] = useState<string | null>(null);
  const [loadingXml, setLoadingXml] = useState(false);
  const [xmlError, setXmlError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<GenieTabKey>('outgoingletter_list');
  const [tabQuery, setTabQuery] = useState('');

  // Manual search state
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery] = useDebounce(searchQuery, 250);
  const [searchResults, setSearchResults] = useState<PatientIndexEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [savingLink, setSavingLink] = useState(false);

  async function loadPatientRecord(entry: PatientIndexEntry) {
    if (!match.configured) return;
    setLoadingXml(true);
    setXmlError(null);
    try {
      const { content, matchedLetters: letters } = await getGeniePatientXml(entry.filePath);
      const parsed = parseGenieXml(content, entry.file);
      setParsedXml(parsed);
      setMatchedLetters(letters);
      setLoadedFilePath(entry.filePath);
      setTabQuery('');

      // Default to first non-empty tab among the 5 core tabs
      const firstNonEmpty = GENIE_TABS.find((t) =>
        parsed.sections.some((s) => s.key === t.key && s.records.length > 0),
      );
      setActiveTab(firstNonEmpty?.key ?? 'outgoingletter_list');
    } catch (err) {
      setXmlError(err instanceof Error ? err.message : 'Failed to load Genie XML record.');
    } finally {
      setLoadingXml(false);
    }
  }

  useEffect(() => {
    if (!open || !match.configured || !matchLoaded) return;
    if (activeEntry && !showPicker && loadedFilePath !== activeEntry.filePath && !loadingXml) {
      void loadPatientRecord(activeEntry);
    }
  }, [open, activeEntry, showPicker, loadedFilePath, match.configured, matchLoaded]);

  useEffect(() => {
    if (!open || !showPicker) return;
    let cancelled = false;
    setSearching(true);
    searchGeniePatients(debouncedQuery)
      .then((results) => {
        if (!cancelled) setSearchResults(results);
      })
      .catch(() => {
        if (!cancelled) setSearchResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, showPicker, debouncedQuery]);

  async function handleSelectEntry(entry: PatientIndexEntry, persist = true) {
    setActiveEntry(entry);
    setShowPicker(false);
    setLoadedFilePath(null);
    await loadPatientRecord(entry);

    if (persist) {
      await handlePersistLink(entry);
    }
  }

  async function handlePersistLink(entry: PatientIndexEntry) {
    setSavingLink(true);
    try {
      const res = await linkGeniePatient(patientId, entry.filePath);
      if (res.ok) {
        setLinkedEntry(entry);
        toast.success(`Linked to Genie record: ${entry.name}`);
      } else {
        toast.warning(res.error || 'Could not save link.');
      }
    } finally {
      setSavingLink(false);
    }
  }

  async function handleUnlink() {
    setSavingLink(true);
    try {
      const res = await linkGeniePatient(patientId, null);
      if (res.ok) {
        setLinkedEntry(null);
        setActiveEntry(null);
        setParsedXml(null);
        setLoadedFilePath(null);
        setShowPicker(true);
        toast.success('Unlinked Genie record');
      } else {
        toast.warning(res.error || 'Could not unlink.');
      }
    } finally {
      setSavingLink(false);
    }
  }

  const sectionCounts = useMemo(() => {
    const counts: Record<GenieTabKey, number> = {
      outgoingletter_list: 0,
      consult_list: 0,
      appt_list: 0,
      downloadedresult_list: 0,
      graphic_list: 0,
    };
    if (!parsedXml) return counts;
    for (const tab of GENIE_TABS) {
      counts[tab.key] =
        parsedXml.sections.find((s) => s.key === tab.key)?.records.length ?? 0;
    }
    return counts;
  }, [parsedXml]);

  const activeRecords = useMemo(() => {
    if (!parsedXml) return [];
    const section = parsedXml.sections.find((s) => s.key === activeTab);
    if (!section) return [];
    const q = tabQuery.trim().toLowerCase();
    if (!q) return section.records;
    return section.records.filter((record) =>
      [record.title, record.subtitle ?? '', ...Object.values(record.fields)]
        .join('\n')
        .toLowerCase()
        .includes(q),
    );
  }, [parsedXml, activeTab, tabQuery]);

  const matchCount = match.candidates.length;
  const isLinked = Boolean(linkedEntry);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {compact ? (
          <Button
            variant="outline"
            size="sm"
            className="relative h-8 px-2 gap-1 text-xs border-amber-200 bg-amber-50/60 text-amber-900 hover:bg-amber-100/70"
            title="Old Practice Notes (Genie)"
          >
            <FolderClock className="h-3.5 w-3.5 text-amber-700" />
            <span className="hidden xs:inline">Genie</span>
            {isLinked ? (
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
            ) : matchCount > 0 ? (
              <span className="rounded-full bg-indigo-600 px-1.5 text-[10px] font-semibold text-white">
                {matchCount}
              </span>
            ) : null}
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 text-xs font-medium border-amber-200 bg-amber-50/50 text-amber-900 hover:bg-amber-100/70"
          >
            <FolderClock className="h-3.5 w-3.5 text-amber-700" />
            <span>Old Notes</span>
            {isLinked ? (
              <Badge className="h-4 px-1.5 text-[10px] bg-emerald-600 text-white hover:bg-emerald-600">
                Linked
              </Badge>
            ) : matchCount > 0 ? (
              <Badge className="h-4 px-1.5 text-[10px] bg-indigo-600 text-white hover:bg-indigo-600">
                {matchCount}
              </Badge>
            ) : (
              <Badge variant="outline" className="h-4 px-1.5 text-[10px] text-slate-500">
                0
              </Badge>
            )}
          </Button>
        )}
      </SheetTrigger>

      <SheetContent
        side="right"
        className="w-full sm:max-w-2xl lg:max-w-3xl p-0 flex flex-col h-full overflow-hidden bg-slate-50"
      >
        <SheetHeader className="bg-white border-b px-5 py-4 pr-12 shrink-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <SheetTitle className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <Archive className="h-4 w-4 text-amber-700" />
                Old Practice Notes (Genie)
              </SheetTitle>
              <SheetDescription className="text-xs text-slate-500 mt-0.5">
                Historical records matched for <span className="font-medium text-slate-700">{patientName}</span>
              </SheetDescription>
            </div>

            {activeEntry && !showPicker && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {linkedEntry?.filePath === activeEntry.filePath ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleUnlink}
                    disabled={savingLink}
                    className="h-7 text-xs gap-1 text-slate-600"
                  >
                    <Unlink className="h-3 w-3" />
                    Unlink
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handlePersistLink(activeEntry)}
                    disabled={savingLink}
                    className="h-7 text-xs gap-1 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                  >
                    <Link2 className="h-3 w-3" />
                    Save Link
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPicker(true)}
                  className="h-7 text-xs"
                >
                  Switch Patient
                </Button>
              </div>
            )}
          </div>

          {activeEntry && !showPicker && (
            <div className="mt-2 rounded-lg border border-amber-200/80 bg-amber-50/50 px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-slate-900">{activeEntry.name}</span>
                {activeEntry.dob && (
                  <span className="text-slate-600">
                    DOB: {formatAustralianDate(activeEntry.dob, 'dob') ?? activeEntry.dob}
                  </span>
                )}
                {activeEntry.suburb && (
                  <span className="text-slate-500">• {activeEntry.suburb}</span>
                )}
                {activeEntry.urn && (
                  <span className="text-slate-500">• URN {activeEntry.urn}</span>
                )}
              </div>
              {linkedEntry?.filePath === activeEntry.filePath && (
                <Badge className="bg-emerald-600 text-white text-[10px] h-5">
                  <UserCheck className="h-3 w-3 mr-1" />
                  Linked
                </Badge>
              )}
            </div>
          )}
        </SheetHeader>

        {matchLoaded && !match.configured && (
          <div className="m-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 flex gap-3">
            <AlertCircle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
            <div>
              <p className="font-semibold">Google Drive credentials not configured</p>
              <p className="text-xs mt-1 text-amber-800">
                Add <code className="font-mono bg-amber-100 px-1 rounded">GOOGLE_SERVICE_ACCOUNT_KEY</code>,{' '}
                <code className="font-mono bg-amber-100 px-1 rounded">GOOGLE_DRIVE_FOLDER_ID</code>, and{' '}
                <code className="font-mono bg-amber-100 px-1 rounded">GOOGLE_DRIVE_LETTERS_FOLDER_ID</code> to your environment variables (and Vercel project settings).
              </p>
            </div>
          </div>
        )}

        {showPicker || !activeEntry ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {activeEntry && (
              <div className="flex justify-end">
                <Button variant="ghost" size="sm" onClick={() => setShowPicker(false)} className="text-xs">
                  ← Back to {activeEntry.name}
                </Button>
              </div>
            )}

            {match.candidates.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Suggested Matches ({match.candidates.length})
                </h3>
                <div className="space-y-2">
                  {match.candidates.map((candidate) => (
                    <CandidateRow
                      key={candidate.entry.filePath}
                      candidate={candidate}
                      onSelect={() => handleSelectEntry(candidate.entry, true)}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Search All Genie Records
              </h3>
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name, DOB (YYYY-MM-DD), suburb, or URN..."
                  className="pl-9 bg-white"
                />
              </div>

              {searching ? (
                <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Searching archive...
                </div>
              ) : (
                <div className="space-y-1.5 pt-1">
                  {searchResults.map((entry) => (
                    <button
                      key={entry.filePath}
                      type="button"
                      onClick={() => handleSelectEntry(entry, true)}
                      className="w-full text-left rounded-lg border bg-white px-3 py-2.5 hover:border-indigo-300 hover:bg-indigo-50/40 transition flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-sm text-slate-900 truncate">{entry.name}</div>
                        <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                          {entry.dob && (
                            <span>DOB: {formatAustralianDate(entry.dob, 'dob') ?? entry.dob}</span>
                          )}
                          {entry.suburb && <span>• {entry.suburb}</span>}
                          {entry.urn && <span>• URN {entry.urn}</span>}
                        </div>
                      </div>
                      <span className="text-xs font-medium text-indigo-600 shrink-0">Open →</span>
                    </button>
                  ))}
                  {searchResults.length === 0 && (
                    <p className="text-xs text-slate-500 py-4 text-center">No matching Genie patients found.</p>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : loadingXml ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-500 p-8">
            <Loader2 className="h-6 w-6 animate-spin text-amber-600" />
            <p className="text-sm font-medium">Loading Genie record from Google Drive...</p>
          </div>
        ) : xmlError ? (
          <div className="m-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 space-y-2">
            <p className="font-semibold">Could not load Genie record</p>
            <p className="text-xs">{xmlError}</p>
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => loadPatientRecord(activeEntry)}>
                Retry
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setShowPicker(true)}>
                Choose different patient
              </Button>
            </div>
          </div>
        ) : parsedXml ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="bg-white border-b px-4 py-2.5 space-y-2.5 shrink-0">
              <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as GenieTabKey)}>
                <TabsList className="w-full h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
                  {GENIE_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const count = sectionCounts[tab.key];
                    return (
                      <TabsTrigger
                        key={tab.key}
                        value={tab.key}
                        className="text-xs gap-1.5 px-2.5 py-1.5 data-[state=active]:bg-white"
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{tab.label}</span>
                        <span className="rounded-full bg-slate-200/80 px-1.5 py-0.2 text-[10px] font-semibold text-slate-700">
                          {count}
                        </span>
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
              </Tabs>

              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <Input
                  value={tabQuery}
                  onChange={(e) => setTabQuery(e.target.value)}
                  placeholder={`Filter ${GENIE_TABS.find((t) => t.key === activeTab)?.label.toLowerCase()}...`}
                  className="h-8 pl-8 text-xs bg-slate-50"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {activeRecords.length === 0 ? (
                <div className="text-center py-12 text-sm text-slate-500 border border-dashed rounded-lg bg-white">
                  No records in this section{tabQuery ? ` matching "${tabQuery}"` : ''}.
                </div>
              ) : (
                activeRecords.map((record) => (
                  <GenieRecordCard
                    key={record.id}
                    record={record}
                    sectionKey={activeTab}
                    matchedLetters={matchedLetters}
                  />
                ))
              )}
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function CandidateRow({
  candidate,
  onSelect,
}: {
  candidate: GenieMatchCandidate;
  onSelect: () => void;
}) {
  const { entry, matchType } = candidate;
  const badgeLabel =
    matchType === 'linked'
      ? 'Linked'
      : matchType === 'dob_match'
        ? 'DOB Match'
        : matchType === 'exact'
          ? 'Exact Name'
          : 'Similar Name';
  const badgeClass =
    matchType === 'dob_match' || matchType === 'linked'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : matchType === 'exact'
        ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
        : 'bg-amber-100 text-amber-800 border-amber-200';

  return (
    <button
      type="button"
      onClick={onSelect}
      className="w-full text-left rounded-lg border bg-white px-3.5 py-2.5 hover:border-indigo-300 hover:bg-indigo-50/40 transition flex items-center justify-between gap-2"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-sm text-slate-900">{entry.name}</span>
          <Badge variant="outline" className={`text-[10px] h-5 ${badgeClass}`}>
            {badgeLabel}
          </Badge>
        </div>
        <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
          {entry.dob && <span>DOB: {formatAustralianDate(entry.dob, 'dob') ?? entry.dob}</span>}
          {entry.suburb && <span>• {entry.suburb}</span>}
          {entry.urn && <span>• URN {entry.urn}</span>}
        </div>
      </div>
      <span className="text-xs font-medium text-indigo-600 shrink-0">Load →</span>
    </button>
  );
}

function GenieRecordCard({
  record,
  sectionKey,
  matchedLetters,
}: {
  record: ParsedRecord;
  sectionKey: GenieTabKey;
  matchedLetters: Record<string, LetterIndexEntry>;
}) {
  const [isOpen, setIsOpen] = useState(record.isFuture === true);
  const [copied, setCopied] = useState(false);

  const isFutureAppt = record.isFuture === true;
  const isResult = sectionKey === 'downloadedresult_list';
  const primaryFieldOrder = SECTION_PRIMARY_FIELDS[sectionKey] ?? [];
  const allEntries = Object.entries(record.fields)
    .filter(([key, value]) => value && !isBinaryLikeField(key, value, record.preview))
    .sort(([leftKey], [rightKey]) => fieldRank(leftKey) - fieldRank(rightKey));

  const primaryEntries = [
    ...primaryFieldOrder
      .map((fieldName) => [fieldName, record.fields[fieldName]] as const)
      .filter((entry): entry is readonly [string, string] => Boolean(entry[1])),
    ...allEntries.filter(
      ([key, value]) =>
        !primaryFieldOrder.includes(key) &&
        !TECHNICAL_FIELD_PATTERN.test(key) &&
        !isLongBlockField(key, value),
    ),
  ].slice(0, 6);

  const compactMeta = primaryEntries.filter(([key]) => !isNarrativeField(key)).slice(0, 3);
  const technicalEntries = allEntries.filter(
    ([key]) => !primaryEntries.some(([primaryKey]) => primaryKey === key),
  );
  const narrativeEntry =
    primaryEntries.find(([key]) => isNarrativeField(key)) ??
    allEntries.find(([key]) => isNarrativeField(key));
  const resultEntry = isResult
    ? primaryEntries.find(([key]) => key === 'result') ?? allEntries.find(([key]) => key === 'result')
    : undefined;
  const primaryGridEntries =
    isResult && resultEntry
      ? primaryEntries.filter(([key]) => key !== resultEntry[0])
      : primaryEntries;

  const summaryText = narrativeEntry ? formatFieldValue(narrativeEntry[0], narrativeEntry[1]) : null;
  const formattedDate = record.primaryDate
    ? formatAustralianDate(record.primaryDate, 'record_date') ?? record.primaryDate
    : null;

  const copyPayload = useMemo(() => buildRecordCopyText(sectionKey, record, formattedDate), [
    sectionKey,
    record,
    formattedDate,
  ]);

  async function handleCopyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Copied to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Failed to copy');
    }
  }

  return (
    <article
      className={`rounded-lg border bg-white p-3.5 shadow-2xs transition ${
        isFutureAppt ? 'border-l-4 border-l-emerald-600 bg-emerald-50/40' : 'border-slate-200'
      }`}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          {isFutureAppt && (
            <Badge className="bg-emerald-600 text-white text-[10px] h-5">UPCOMING</Badge>
          )}
          <h4 className="font-semibold text-sm text-slate-900 leading-snug">{record.title}</h4>
          {record.subtitle && (
            <p className="text-xs text-slate-600 line-clamp-1">{record.subtitle}</p>
          )}
          {summaryText && !isOpen && (
            <p className="text-xs text-slate-600 leading-relaxed pt-0.5">
              {truncateText(summaryText, isResult ? 360 : 200)}
            </p>
          )}
          {compactMeta.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {record.exportReadability && (
                <span
                  className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    record.exportReadability.status === 'metadata_only'
                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                      : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  }`}
                >
                  {record.exportReadability.label}
                </span>
              )}
              {compactMeta.map(([key, value]) => (
                <span
                  key={key}
                  className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600"
                >
                  {toLabel(key)}: {formatFieldValue(key, value)}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {formattedDate && (
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
              {formattedDate}
            </span>
          )}
          <div className="flex items-center gap-1">
            {copyPayload && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-slate-600"
                onClick={() => handleCopyText(copyPayload)}
                title="Copy text"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs gap-1"
              onClick={() => setIsOpen((v) => !v)}
            >
              {isOpen ? (
                <>
                  Hide <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Open <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </Button>
          </div>
        </div>
      </header>

      {isOpen && (
        <div className="mt-3 pt-3 border-t border-slate-100 space-y-3">
          {isResult && resultEntry && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {toLabel(resultEntry[0])}
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 leading-relaxed">
                {formatFieldValue(resultEntry[0], resultEntry[1])}
              </pre>
            </div>
          )}

          {primaryGridEntries.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {primaryGridEntries.map(([key, value]) => (
                <div
                  key={key}
                  className={`rounded-md bg-slate-50/80 px-2.5 py-2 border border-slate-100 ${
                    isLongBlockField(key, value) ? 'sm:col-span-2' : ''
                  }`}
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {toLabel(key)}
                  </div>
                  <div className="text-xs text-slate-800 whitespace-pre-wrap mt-0.5 leading-relaxed">
                    {formatFieldValue(key, value)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {record.preview && (
            <EmbeddedPreviewSection record={record} onCopyText={handleCopyText} />
          )}

          {sectionKey === 'outgoingletter_list' && !record.preview && (
            <LinkedLetterPreviewSection
              record={record}
              lettersIndex={matchedLetters}
              onCopyText={handleCopyText}
            />
          )}

          {technicalEntries.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-slate-500 hover:text-slate-700 font-medium">
                Show all fields ({technicalEntries.length})
              </summary>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                {technicalEntries.map(([key, value]) => (
                  <div key={key} className="rounded bg-slate-50 px-2 py-1.5 border border-slate-100">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      {toLabel(key)}
                    </div>
                    <div className="text-xs text-slate-700 whitespace-pre-wrap break-words mt-0.5">
                      {formatFieldValue(key, value)}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </article>
  );
}

function EmbeddedPreviewSection({
  record,
  onCopyText,
}: {
  record: ParsedRecord;
  onCopyText: (text: string) => void;
}) {
  const preview = record.preview;
  const [isPreviewOpen, setIsPreviewOpen] = useState(preview?.type === 'html' || preview?.type === 'text');
  const previewUrl = useObjectUrl(isPreviewOpen ? preview : undefined);

  if (!preview) return null;

  return (
    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          <FileText className="h-3.5 w-3.5" />
          Embedded Document
        </span>
        {(preview.type === 'html' || preview.type === 'text') && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs gap-1 bg-white"
            onClick={() =>
              onCopyText(
                preview.type === 'html' ? stripHtmlForCopy(preview.content) : preview.content,
              )
            }
          >
            <Copy className="h-3 w-3" />
            Copy text
          </Button>
        )}
      </div>

      {preview.type === 'html' && (
        <iframe
          className="w-full h-96 rounded border bg-white"
          srcDoc={preview.content}
          title={record.title}
        />
      )}

      {preview.type === 'text' && (
        <pre className="whitespace-pre-wrap rounded border bg-white p-3 text-xs text-slate-800 max-h-96 overflow-y-auto font-sans">
          {preview.content}
        </pre>
      )}

      {preview.type === 'binary' && (
        <>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs bg-white"
              onClick={() => setIsPreviewOpen((v) => !v)}
            >
              {isPreviewOpen ? 'Hide preview' : 'Preview document'}
            </Button>
            {previewUrl && (
              <a
                className="inline-flex items-center gap-1 rounded-md border bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-100"
                href={previewUrl}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink className="h-3 w-3" />
                Open {preview.displayMode === 'pdf' ? 'PDF' : preview.displayMode === 'image' ? 'Image' : 'File'}
              </a>
            )}
            {previewUrl && (
              <a
                className="inline-flex items-center gap-1 rounded-md border bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-100"
                href={previewUrl}
                download={preview.fileName || `${record.id}.${getFileExtension(preview.mimeType)}`}
              >
                <Download className="h-3 w-3" />
                Download
              </a>
            )}
            {preview.fileName && (
              <span className="text-[11px] text-slate-500 truncate">{preview.fileName}</span>
            )}
          </div>
          {isPreviewOpen && preview.displayMode === 'image' && previewUrl && (
            <img className="max-w-full rounded border bg-white" src={previewUrl} alt={record.title} />
          )}
          {isPreviewOpen && preview.displayMode === 'pdf' && previewUrl && (
            <iframe className="w-full h-[500px] rounded border bg-white" src={previewUrl} title={record.title} />
          )}
          {isPreviewOpen && preview.displayMode === 'download' && (
            <p className="text-xs text-slate-500">
              Preview is not available for this format. Use Download to open the file.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function LinkedLetterPreviewSection({
  record,
  lettersIndex,
  onCopyText,
}: {
  record: ParsedRecord;
  lettersIndex: Record<string, LetterIndexEntry>;
  onCopyText: (text: string) => void;
}) {
  const linkedLetterId = findLinkedLetterId(record.fields, lettersIndex);
  const letter = linkedLetterId ? lettersIndex[linkedLetterId] : undefined;

  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<EmbeddedPreview>();
  const [plainText, setPlainText] = useState<string | null>(null);
  const previewUrl = useObjectUrl(isPreviewOpen ? preview : undefined);

  if (!letter) return null;

  async function loadPreview() {
    if (isLoading || !letter) return;
    if (preview) {
      setIsPreviewOpen((v) => !v);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const result = await getGenieLetterPreview(letter.fileId, letter.fileName, letter.mimeType);
      if (result.type === 'html') {
        setPreview({ type: 'html', content: result.content, sourceField: 'google_drive_letter' });
        setPlainText(result.plainText);
      } else {
        setPreview({
          type: 'binary',
          mimeType: 'application/pdf',
          base64: result.base64,
          fileName: letter.fileName.replace(/\.[^.]+$/, '.pdf'),
          sourceField: 'google_drive_letter',
          displayMode: 'pdf',
        });
      }
      setIsPreviewOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load letter preview.');
    } finally {
      setIsLoading(false);
    }
  }

  async function downloadOriginal() {
    if (!letter) return;
    try {
      const base64 = await getGenieLetterDownload(letter.fileId);
      downloadBase64File(base64, letter.mimeType, letter.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download letter.');
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-indigo-200/80 bg-indigo-50/40 p-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-semibold text-indigo-950 flex items-center gap-1.5">
          <FileText className="h-3.5 w-3.5 text-indigo-600" />
          Linked Letter ({letter.fileName})
        </span>
        <div className="flex items-center gap-1.5 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs bg-white"
            onClick={loadPreview}
            disabled={isLoading}
          >
            {isLoading ? (
              <>
                <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                Loading...
              </>
            ) : isPreviewOpen ? (
              'Hide letter'
            ) : (
              'View letter'
            )}
          </Button>
          {plainText && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1 bg-white"
              onClick={() => onCopyText(plainText)}
            >
              <Copy className="h-3 w-3" />
              Copy letter
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1 bg-white"
            onClick={downloadOriginal}
          >
            <Download className="h-3 w-3" />
            Download
          </Button>
          {previewUrl && (
            <a
              className="inline-flex items-center gap-1 rounded-md border bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-100"
              href={previewUrl}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink className="h-3 w-3" />
              Open PDF
            </a>
          )}
        </div>
      </div>

      {error && <p className="text-xs text-red-700">{error}</p>}

      {isPreviewOpen && preview?.type === 'html' && (
        <iframe
          className="w-full h-[460px] rounded border bg-white"
          srcDoc={preview.content}
          title={record.title}
        />
      )}
      {isPreviewOpen && previewUrl && (
        <iframe
          className="w-full h-[500px] rounded border bg-white"
          src={previewUrl}
          title={record.title}
        />
      )}
    </div>
  );
}

function useObjectUrl(preview?: EmbeddedPreview) {
  const [previewUrl, setPreviewUrl] = useState<string>();

  useEffect(() => {
    if (!preview || preview.type !== 'binary') {
      setPreviewUrl(undefined);
      return;
    }

    const binaryString = window.atob(preview.base64);
    const bytes = Uint8Array.from(binaryString, (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: preview.mimeType });
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [preview]);

  return previewUrl;
}

function buildRecordCopyText(
  sectionKey: GenieTabKey,
  record: ParsedRecord,
  formattedDate: string | null,
): string | null {
  if (sectionKey === 'consult_list') {
    const parts = [
      formattedDate ? `Date: ${formattedDate}` : null,
      record.fields.doctorname ? `Doctor: ${record.fields.doctorname}` : null,
      record.fields.diagnosis ? `Diagnosis: ${record.fields.diagnosis}` : null,
      record.fields.history ? `History:\n${record.fields.history}` : null,
      record.fields.examination ? `Examination:\n${record.fields.examination}` : null,
      record.fields.plan ? `Plan:\n${record.fields.plan}` : null,
      record.fields.note ? `Note:\n${record.fields.note}` : null,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join('\n\n') : null;
  }

  if (sectionKey === 'downloadedresult_list') {
    const parts = [
      record.fields.test ? `Test: ${record.fields.test}` : record.title,
      formattedDate ? `Date: ${formattedDate}` : null,
      record.fields.providername ? `Provider: ${record.fields.providername}` : null,
      record.fields.result ? `Result:\n${record.fields.result}` : null,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join('\n\n') : null;
  }

  if (sectionKey === 'outgoingletter_list') {
    if (record.preview?.type === 'html') {
      return stripHtmlForCopy(record.preview.content);
    }
    if (record.preview?.type === 'text') {
      return record.preview.content;
    }
    return null;
  }

  return null;
}

function stripHtmlForCopy(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findLinkedLetterId(
  fields: Record<string, string>,
  lettersIndex: Record<string, LetterIndexEntry>,
): string | undefined {
  const preferredKeys = [
    'letterid',
    'letter_id',
    'outgoingletterid',
    'outgoingletter_id',
    'documentid',
    'document_id',
    'graphicid',
    'graphic_id',
    'id',
  ];

  for (const key of preferredKeys) {
    const value = fields[key]?.trim();
    if (value && lettersIndex[value]) {
      return value;
    }
  }

  for (const value of Object.values(fields)) {
    if (!value) continue;
    const matches = value.match(/\b\d{4,}\b/g);
    if (!matches) continue;
    const matchedId = matches.find((candidate) => lettersIndex[candidate]);
    if (matchedId) return matchedId;
  }

  return undefined;
}

function downloadBase64File(base64: string, mimeType: string, fileName: string) {
  const binaryString = window.atob(base64);
  const bytes = Uint8Array.from(binaryString, (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function formatFieldValue(fieldName: string | undefined, value: string): string {
  if (fieldName && isDateField(fieldName)) {
    return formatAustralianDate(value, fieldName) ?? value;
  }
  if (value === 'true') return 'Yes';
  if (value === 'false') return 'No';
  return value;
}

function toLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function fieldRank(key: string): number {
  const foundIndex = FIELD_PRIORITY.indexOf(key);
  return foundIndex === -1 ? FIELD_PRIORITY.length + key.charCodeAt(0) : foundIndex;
}

function getFileExtension(mimeType: string): string {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/gif') return 'gif';
  return 'bin';
}

function isNarrativeField(fieldName: string): boolean {
  return ['message', 'note', 'history', 'plan', 'examination', 'result', 'description', 'reason'].includes(
    fieldName,
  );
}

function isLongBlockField(fieldName: string, value: string): boolean {
  return isNarrativeField(fieldName) && value.length > 160;
}

function truncateText(value: string, length: number): string {
  if (value.length <= length) return value;
  return `${value.slice(0, length).trimEnd()}...`;
}
