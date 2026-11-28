'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Lock } from 'lucide-react';
import { useOptionalScheme } from './SchemeProvider';

/**
 * Header title: the open project's name and venue. Admins can switch projects from it; zone / sector logins
 * only see their own project.
 */
export function ProjectTitle() {
  const ctx = useOptionalScheme();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);

  const project = ctx?.project;
  const title = (
    <>
      {project?.name ?? 'No project open'}
      {project?.venue && <span className="text-slate-300"> · {project.venue}</span>}
      {ctx?.readOnly && (
        <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-0.5 align-middle text-[11px] font-bold uppercase tracking-wide text-amber-200">
          <Lock className="size-3" aria-hidden="true" /> Completed
        </span>
      )}
    </>
  );

  if (!ctx?.canSwitch || ctx.projects.length < 2) {
    return <h1 className="truncate text-sm font-semibold tracking-tight sm:text-lg">{title}</h1>;
  }

  return (
    <div ref={box} className="relative min-w-0">
      <h1 className="text-sm font-semibold tracking-tight sm:text-lg">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen(value => !value)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-md text-left hover:text-white/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        >
          <span className="truncate">{title}</span>
          <ChevronDown className="size-4 shrink-0 text-slate-300" aria-hidden="true" />
          <span className="sr-only">Switch project</span>
        </button>
      </h1>
      {open && (
        <div role="listbox" aria-label="Projects" className="absolute left-0 top-full z-50 mt-2 w-[min(28rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl">
          <p className="border-b border-slate-100 px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Open project</p>
          <ul className="max-h-80 overflow-y-auto py-1">
            {ctx.projects.map(item => (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={item.id === project?.id}
                  onClick={async () => {
                    setOpen(false);
                    if (item.id === project?.id) return;
                    try { setError(''); await ctx.switchProject(item.id); } catch (err) { setError(err instanceof Error ? err.message : 'Could not open that project.'); }
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50"
                >
                  <Check className={`size-4 shrink-0 ${item.id === project?.id ? 'text-emerald-600' : 'invisible'}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${item.status === 'ONGOING' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                    {item.status === 'ONGOING' ? 'Ongoing' : 'Completed'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-red-200">{error}</p>}
    </div>
  );
}
