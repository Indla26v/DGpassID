'use client';

import React, { useMemo } from 'react';
import { CustomSelect } from '../common/CustomSelect';
import { allDutyPoints, findDutyPoint } from '@/core/domain/police-zones';
import { pointLabel, postingForPoint } from '@/core/domain/department-staff';

/**
 * Department staff are allotted straight to a duty point (no zone or sector to choose): the point's zone and sector
 * come from the scheme. '' = no duty point.
 */
export function DutyPointPicker({ value, onChange, noneLabel = 'No duty point', disabled = false, ariaLabel = 'Duty point' }: {
  value: string;
  onChange: (code: string) => void;
  noneLabel?: string;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const options = useDutyPointOptions();
  return (
    <CustomSelect ariaLabel={ariaLabel} value={value} disabled={disabled} searchable placeholder="Search duty point"
      onChange={onChange} options={[{ value: '', label: noneLabel }, ...options]} />
  );
}

/** Every duty point of the scheme as "name · Zone n · Sector n · sub-sector", sorted by name. */
export function useDutyPointOptions() {
  return useMemo(() => allDutyPoints()
    .map(point => ({ value: point.code, label: pointLabel(point) }))
    .sort((a, b) => a.label.localeCompare(b.label)), []);
}

/** The posting fields for a duty point code (all blank for none), as the department staff API and card take them. */
export function pointPosting(code: string) {
  const point = findDutyPoint(code);
  return point ? postingForPoint(point) : {
    police_zone: null, police_sector_number: null, police_sector_name: null, police_point_code: null, police_point_name: null,
  };
}
