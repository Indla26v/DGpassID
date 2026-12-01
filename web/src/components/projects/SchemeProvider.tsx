'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { EMPTY_SCHEME, isProjectReadOnly, setClientScheme, type ProjectInfo, type SchemeData } from '@/core/domain/scheme';

interface SchemeContextValue {
  scheme: SchemeData;
  project: ProjectInfo | null;
  readOnly: boolean;
  /** Changes after every load, so screens can re-read point lists. */
  version: number;
  reload: () => Promise<void>;
}

const SchemeContext = createContext<SchemeContextValue | null>(null);

/**
 * Loads the current project and its scheme, and makes them the scheme that policeZones(), dutyPointsFor(),
 * schemeRequirement() etc. read in the browser. Children render once it has loaded.
 */
export function SchemeProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ scheme: SchemeData } | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  const reload = useCallback(async () => {
    try {
      // 'no-cache' revalidates with the ETag: an unchanged scheme comes back as an empty 304.
      const response = await fetch('/api/projects/current', { cache: 'no-cache' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load the project.');
      const scheme: SchemeData = data.scheme ?? EMPTY_SCHEME;
      setClientScheme(scheme);
      setState({ scheme });
      setVersion(value => value + 1);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the project.');
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);


  const value = useMemo<SchemeContextValue | null>(() => state && ({
    scheme: state.scheme,
    project: state.scheme.project,
    readOnly: isProjectReadOnly(state.scheme.project),
    version,
    reload,
  }), [state, version, reload]);

  if (!value) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center p-8 text-sm text-slate-600">
        {error ? (
          <div className="space-y-3 text-center">
            <p className="font-semibold text-red-700">{error}</p>
            <button type="button" onClick={() => void reload()} className="rounded-full border border-slate-300 px-4 py-1.5 font-semibold hover:bg-slate-50">
              Try again
            </button>
          </div>
        ) : 'Loading project…'}
      </div>
    );
  }

  return (
    <SchemeContext.Provider value={value}>
      <React.Fragment key={value.project?.id ?? 0}>{children}</React.Fragment>
    </SchemeContext.Provider>
  );
}

export function useScheme(): SchemeContextValue {
  const value = useContext(SchemeContext);
  if (!value) throw new Error('useScheme() must be used inside <SchemeProvider>.');
  return value;
}

/** Like useScheme(), but null outside a provider (for shared components also used on campus screens). */
export function useOptionalScheme(): SchemeContextValue | null {
  return useContext(SchemeContext);
}
