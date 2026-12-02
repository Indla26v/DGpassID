'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { EMPTY_SCHEME, isProjectReadOnly, setClientScheme, type ProjectInfo, type SchemeData } from '@/core/domain/scheme';

export interface ProjectOption {
  id: number;
  name: string;
  status: ProjectInfo['status'];
}

interface SchemeContextValue {
  scheme: SchemeData;
  project: ProjectInfo | null;
  readOnly: boolean;
  /** Projects an admin can switch to (empty for zone / sector logins). */
  projects: ProjectOption[];
  canSwitch: boolean;
  /** Changes after every load, so screens can re-read point lists. */
  version: number;
  reload: () => Promise<void>;
  switchProject: (id: number) => Promise<void>;
}

const SchemeContext = createContext<SchemeContextValue | null>(null);

/**
 * Loads the current project and its scheme, and makes them the scheme that policeZones(), dutyPointsFor(),
 * schemeRequirement() etc. read in the browser. Children render once it has loaded; switching projects
 * remounts them so no screen keeps the previous project's data.
 */
export function SchemeProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ scheme: SchemeData; projects: ProjectOption[]; canSwitch: boolean } | null>(null);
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
      setState({ scheme, projects: data.projects ?? [], canSwitch: Boolean(data.canSwitch) });
      setVersion(value => value + 1);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the project.');
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const switchProject = useCallback(async (id: number) => {
    const response = await fetch('/api/projects/current', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Could not open that project.');
    }
    await reload();
  }, [reload]);

  const value = useMemo<SchemeContextValue | null>(() => state && ({
    scheme: state.scheme,
    project: state.scheme.project,
    readOnly: isProjectReadOnly(state.scheme.project),
    projects: state.projects,
    canSwitch: state.canSwitch,
    version,
    reload,
    switchProject,
  }), [state, version, reload, switchProject]);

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
