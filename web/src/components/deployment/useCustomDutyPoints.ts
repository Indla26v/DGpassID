'use client';

import { useMemo } from 'react';
import { allDutyPoints } from '@/core/domain/police-zones';
import { useScheme } from '../projects/SchemeProvider';

/**
 * Duty points added in the app. They are part of the project's scheme, so dutyPointsFor / findDutyPoint
 * already include them; `reload` fetches the scheme again after adding or removing one and `version`
 * changes so screens re-read their point lists.
 */
export function useCustomDutyPoints() {
  const { version, reload } = useScheme();
  const points = useMemo(() => allDutyPoints().filter(point => point.custom), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  return { version, points, reload };
}
