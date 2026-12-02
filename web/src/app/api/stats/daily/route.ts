import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { managesAccounts, officeScope } from '@/core/domain/offices';
import { currentProject } from '@/core/domain/scheme';
import { query } from '@/infrastructure/db/pool';
import { withProject } from '@/modules/projects/project-context';

type DayRow = { day: string; registered: number; printed: number };
const DAYS = 180;

/**
 * Registered vs printed per hour (India time, "YYYY-MM-DDTHH"; the dashboard adds them up per day for long ranges) for the dashboard: police force, campus and, for the SP, other
 * departments. "Printed" counts a card on the day it was last printed (a reprint moves it to that day).
 * GET -> { from, to, police, campus, departments | null }
 */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN', 'PRINT_TEAM']);
  if (auth.errorResponse) return auth.errorResponse;
  const scope = officeScope(auth.user);
  const projectId = currentProject()?.id ?? null;

  const daily = (table: string, where: string, params: unknown[]) => query<DayRow>(
    `WITH events AS (
       SELECT date_trunc('hour', created_at AT TIME ZONE 'Asia/Kolkata') AS slot, 1 AS registered, 0 AS printed FROM ${table} WHERE ${where}
       UNION ALL
       SELECT date_trunc('hour', last_printed_at AT TIME ZONE 'Asia/Kolkata'), 0, 1 FROM ${table} WHERE ${where} AND last_printed_at IS NOT NULL
     )
     SELECT to_char(slot, 'YYYY-MM-DD"T"HH24') AS day, SUM(registered)::int AS registered, SUM(printed)::int AS printed
       FROM events WHERE slot >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - ${DAYS}
      GROUP BY slot ORDER BY slot`, params).then(res => res.rows);

  try {
    const [police, campus, departments] = await Promise.all([
      daily('passes', `pass_type = 'POLICE_FORCE' AND pass_office_visible($1, office_id) AND project_id IS NOT DISTINCT FROM $2::int`, [scope, projectId]),
      daily('passes', `pass_type = 'CAMPUS' AND pass_office_visible($1, office_id)`, [scope]),
      managesAccounts(auth.user) && projectId !== null
        ? daily('department_staff', 'project_id = $1', [projectId])
        : Promise.resolve(null),
    ]);
    return NextResponse.json({ police, campus, departments }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Daily stats error:', error);
    return NextResponse.json({ error: 'Could not load the daily figures.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET, { guardWrites: false });
