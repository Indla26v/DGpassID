'use client';

import React from 'react';
import { Lock } from 'lucide-react';
import { useOptionalScheme } from './SchemeProvider';

/** Header title: the open project's name and venue. */
export function ProjectTitle() {
  const ctx = useOptionalScheme();
  const project = ctx?.project;
  return (
    <h1 className="truncate text-sm font-semibold tracking-tight sm:text-lg">
      {project?.name ?? 'Police bandobast management'}
      {project?.venue && <span className="text-slate-300"> · {project.venue}</span>}
      {ctx?.readOnly && (
        <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-0.5 align-middle text-[11px] font-bold uppercase tracking-wide text-amber-200">
          <Lock className="size-3" aria-hidden="true" /> Completed
        </span>
      )}
    </h1>
  );
}
