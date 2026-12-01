'use client';

import { useCallback, useEffect, useState } from 'react';
import { DEPARTMENTS } from '@/core/domain/department-staff';

const EVENT = 'department-list-changed';

/**
 * The department choices for every list in the Departments tab: the standard ones, those the SP added, and any others
 * staff already have — "Others" last. `added` are the ones that can be removed. Lists refresh together after a change.
 */
export function useDepartments() {
  const [added, setAdded] = useState<string[]>([]);
  const [used, setUsed] = useState<string[]>([]);
  const load = useCallback(async () => {
    const response = await fetch('/api/department-staff/departments', { cache: 'no-store' }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (response?.ok && data) { setAdded(data.added ?? []); setUsed(data.used ?? []); }
  }, []);
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener(EVENT, reload);
    return () => window.removeEventListener(EVENT, reload);
  }, [load]);
  const standard = DEPARTMENTS.filter(item => item !== 'Others') as string[];
  const lower = new Set(standard.map(item => item.toLowerCase()));
  const extra: string[] = [];
  for (const item of [...added, ...used]) {
    if (item !== 'Others' && !lower.has(item.toLowerCase())) { lower.add(item.toLowerCase()); extra.push(item); }
  }
  extra.sort((a, b) => a.localeCompare(b));
  return { all: [...standard, ...extra, 'Others'], added, reload: load };
}

/** Tells every department list on the page to reload. */
export const departmentsChanged = () => window.dispatchEvent(new Event(EVENT));
