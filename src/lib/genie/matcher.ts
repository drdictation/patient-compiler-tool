import { normalizePatientName } from '../patient-name';

export type PatientIndexEntry = {
  name: string;
  surname: string;
  firstname: string;
  dob: string;
  sex: string;
  urn: string;
  phone: string;
  suburb: string;
  file: string;
  filePath: string; // Google Drive File ID
};

export type LetterIndexEntry = {
  fileId: string;
  fileName: string;
  mimeType: string;
};

export type GenieMatchType = 'linked' | 'dob_match' | 'exact' | 'similar';

export type GenieMatchCandidate = {
  entry: PatientIndexEntry;
  score: number;
  matchType: GenieMatchType;
};

export type GenieMatchResult = {
  configured: boolean;
  linked: PatientIndexEntry | null;
  candidates: GenieMatchCandidate[];
  autoLoadEntry: PatientIndexEntry | null;
};

function normalizeDob(dob: string | null | undefined): string | null {
  if (!dob) return null;
  const trimmed = dob.trim();
  if (!trimmed || trimmed.startsWith('0000-00-00')) return null;

  // YYYY-MM-DD (or ISO prefix)
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const auMatch = trimmed.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (auMatch) {
    const day = auMatch[1].padStart(2, '0');
    const month = auMatch[2].padStart(2, '0');
    return `${auMatch[3]}-${month}-${day}`;
  }

  return null;
}

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) {
      prev[j] = curr[j];
    }
  }

  return prev[b.length];
}

function splitNameParts(normalized: string): { first: string; last: string; parts: string[] } {
  const parts = normalized.split(' ').filter(Boolean);
  if (parts.length === 0) return { first: '', last: '', parts: [] };
  if (parts.length === 1) return { first: parts[0], last: '', parts };
  return {
    first: parts[0],
    last: parts[parts.length - 1],
    parts,
  };
}

/**
 * Matches a Patient Compiler Tool patient against the frozen Genie patient index.
 * Returns ranked candidates and sets `autoLoadEntry` only when linked or unambiguously matched.
 */
export function matchGeniePatients(
  patientName: string,
  patientDob: string | null | undefined,
  index: PatientIndexEntry[],
  linkedFileId?: string | null,
): Omit<GenieMatchResult, 'configured'> {
  if (linkedFileId) {
    const linkedEntry = index.find(
      (entry) => entry.filePath === linkedFileId || entry.file === linkedFileId,
    );
    if (linkedEntry) {
      return {
        linked: linkedEntry,
        candidates: [{ entry: linkedEntry, score: 100, matchType: 'linked' }],
        autoLoadEntry: linkedEntry,
      };
    }
  }

  const targetFull = normalizePatientName(patientName);
  const targetClean = targetFull.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!targetClean || targetClean === 'unknown patient') {
    return { linked: null, candidates: [], autoLoadEntry: null };
  }

  const targetParts = splitNameParts(targetClean);
  const targetFirst = normalizeToken(targetParts.first);
  const targetLast = normalizeToken(targetParts.last);
  const targetSwapped =
    targetParts.parts.length >= 2
      ? `${targetParts.last} ${targetParts.parts.slice(0, -1).join(' ')}`
      : targetClean;
  const targetDob = normalizeDob(patientDob);

  const scored: GenieMatchCandidate[] = [];

  for (const entry of index) {
    const entryFull = normalizePatientName(entry.name || `${entry.firstname} ${entry.surname}`);
    const entryFirstLast = normalizePatientName(`${entry.firstname} ${entry.surname}`);
    const entryDob = normalizeDob(entry.dob);

    const isExactName =
      entryFull === targetClean ||
      entryFirstLast === targetClean ||
      entryFull === targetSwapped ||
      entryFirstLast === targetSwapped;

    let score = 0;
    let matchType: GenieMatchType = 'similar';

    if (isExactName) {
      score = 100;
      matchType = 'exact';
      if (targetDob && entryDob) {
        if (targetDob === entryDob) {
          score = 120;
          matchType = 'dob_match';
        } else {
          score = 70;
          matchType = 'similar';
        }
      }
    } else {
      const entryFirst = normalizeToken(entry.firstname || splitNameParts(entryFull).first);
      const entryLast = normalizeToken(entry.surname || splitNameParts(entryFull).last);

      if (targetLast && entryLast && targetFirst && entryFirst) {
        const sameLast = targetLast === entryLast;
        const sameFirst = targetFirst === entryFirst;
        const swappedMatch = targetFirst === entryLast && targetLast === entryFirst;

        if (swappedMatch) {
          score = 92;
        } else if (sameLast) {
          const firstDist = levenshtein(targetFirst, entryFirst);
          const prefixMatch =
            (targetFirst.length >= 3 && entryFirst.startsWith(targetFirst)) ||
            (entryFirst.length >= 3 && targetFirst.startsWith(entryFirst));
          if (prefixMatch) {
            score = 86;
          } else if (firstDist <= 2) {
            score = 84 - firstDist * 3;
          }
        } else if (sameFirst) {
          const lastDist = levenshtein(targetLast, entryLast);
          if (lastDist <= 2) {
            score = 76 - lastDist * 4;
          }
        }
      }

      if (score === 0) {
        const a = normalizeToken(targetClean);
        const b = normalizeToken(entryFirstLast || entryFull);
        const maxLen = Math.max(a.length, b.length);
        if (maxLen > 0) {
          const similarity = 1 - levenshtein(a, b) / maxLen;
          if (similarity >= 0.72) {
            score = Math.round(55 + (similarity - 0.72) * 50);
          }
        }
      }

      if (score > 0 && targetDob && entryDob) {
        if (targetDob === entryDob) {
          score += 18;
        } else {
          score -= 20;
        }
      }
    }

    if (score >= 55) {
      scored.push({ entry, score, matchType });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.entry.name.localeCompare(b.entry.name);
  });

  const candidates = scored.slice(0, 8);
  const strongMatches = candidates.filter(
    (c) => c.matchType === 'exact' || c.matchType === 'dob_match',
  );
  const autoLoadEntry = strongMatches.length === 1 ? strongMatches[0].entry : null;

  return {
    linked: null,
    candidates,
    autoLoadEntry,
  };
}
