'use client';

import { OperationsHeader } from '../common/OperationsHeader';

import React, { useEffect, useMemo, useState } from 'react';
import { isOfficeId, OFFICES, type OfficeId } from '@/core/domain/offices';
import { OfficePicker } from './OfficePicker';
import { CustomSelect } from '../common/CustomSelect';
import { PillButton } from '../common/PillButton';
import { useAuth } from '@/auth/AuthProvider';
import type { UserRole } from '@/core/domain/entities/user.entity';
import type { PolicePrintScope } from '@/core/domain/police-print-scope';
import { PolicePrintScopePicker } from './PolicePrintScopePicker';
import { useOptionalScheme } from '../projects/SchemeProvider';
import { Ban, Check, CheckCircle2, Copy, KeyRound, Pencil, RefreshCw, Search, Trash2, UserPlus } from 'lucide-react';
import {
  ActionsMenu, ChangePasswordDialog, EditAccountDialog, generatePassword, ResetPasswordDialog, useCopy, type AccountRecord,
} from './AccountDialogs';

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Administrator',
  PRINT_TEAM: 'Print team',
  POLICE_PRINT: 'Police print operator',
  BANDOBAST_OFFICER: 'Zone / sector officer',
};
const isScoped = (role: UserRole) => role === 'POLICE_PRINT' || role === 'BANDOBAST_OFFICER';

function PoliceAssignments({ scope }: { scope: PolicePrintScope[] }) {
  if (!scope.length) return <span className="text-slate-500">Unassigned</span>;

  const byZone = new Map<string, string[]>();
  for (const { zone, sector, subSector } of scope) {
    const sectors = byZone.get(zone) ?? [];
    sectors.push(sector ? (subSector ? `${sector} · ${subSector}` : sector) : 'All sectors');
    byZone.set(zone, sectors);
  }

  return (
    <ul className="divide-y divide-slate-100">
      {[...byZone].map(([zone, sectors]) => (
        <li key={zone} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 first:pt-0 last:pb-0">
          <span className="text-sm font-medium text-slate-800">{zone}</span>
          <div className="flex flex-wrap gap-1">
            {sectors.map(sector => (
              <span key={sector} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{sector}</span>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

const signInLabel = (value?: string | null) => {
  if (!value) return 'Never signed in';
  const date = new Date(value);
  return `Last sign-in ${date.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}`;
};

export const UserManagement: React.FC = () => {
  const { user } = useAuth();
  const openProject = useOptionalScheme()?.project ?? null;
  const [users, setUsers] = useState<AccountRecord[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  // New account form
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { copied, copy } = useCopy();
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  useEffect(() => { setPassword(generatePassword()); }, []);
  const [role, setRole] = useState<UserRole>('PRINT_TEAM');
  const [policePrintScope, setPolicePrintScope] = useState<PolicePrintScope[]>([]);
  const [officeId, setOfficeId] = useState<OfficeId | ''>(user.officeId === 'district' ? 'district' : '');

  // List filters and the open dialog
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'' | UserRole>('');
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'disabled'>('');
  const [editing, setEditing] = useState<AccountRecord | null>(null);
  const [resetting, setResetting] = useState<AccountRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [changingOwn, setChangingOwn] = useState(false);

  const loadUsers = async () => {
    try {
      const res = await fetch('/api/users', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load users');
      setUsers(data.users || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load accounts.');
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter(u => (!roleFilter || u.role === roleFilter)
      && (!statusFilter || (statusFilter === 'active') === u.is_active)
      && (!query || [u.name, u.email, OFFICES.find(office => office.id === u.officeId)?.name, u.projectName,
        ...(u.policePrintScope ?? []).flatMap(item => [item.zone, item.sector, item.subSector])]
        .some(value => (value ?? '').toLowerCase().includes(query))));
  }, [users, search, roleFilter, statusFilter]);
  const counts = useMemo(() => ({
    active: users.filter(u => u.is_active).length,
    disabled: users.filter(u => !u.is_active).length,
  }), [users]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setSuccess('');
    setCreated(null);

    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, role, officeId: role === 'ADMIN' ? officeId || null : null, policePrintScope }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create user');

      setCreated({ email: email.trim().toLowerCase(), password });
      setName('');
      setEmail('');
      setPassword(generatePassword());
      setPolicePrintScope([]);
      setSuccess('Account created. Share the credentials with the operator securely.');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setLoading(false);
    }
  };

  const act = async (run: () => Promise<Response>, message: string) => {
    setLoading(true);
    setError('');
    setSuccess('');
    setCreated(null);
    try {
      const res = await run();
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not change the account.');
      setSuccess(message);
      await loadUsers();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the account.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const toggleActive = (target: AccountRecord) => act(() => fetch('/api/users', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: target.id, is_active: !target.is_active }),
  }), target.is_active ? `${target.name} was disabled and signed out.` : `${target.name} can sign in again.`);

  const remove = async (target: AccountRecord) => {
    const ok = await act(() => fetch(`/api/users?id=${encodeURIComponent(target.id)}`, { method: 'DELETE' }), `${target.name}'s account was deleted.`);
    if (ok) setConfirmDelete(null);
  };

  const done = async (message: string) => {
    setEditing(null);
    setResetting(null);
    setError('');
    setCreated(null);
    setSuccess(message);
    await loadUsers();
  };

  /** Your own account and (for the SP) the system administrator are not changed from this list. */
  const lockedReason = (u: AccountRecord) => (u.id === user.id ? 'Your account'
    : user.officeId === 'district' && u.role === 'ADMIN' && !u.officeId ? 'System administrator' : null);

  return (
    <section className="min-w-0 space-y-4">
      <OperationsHeader
        title="Team & permissions"
        description="Add, edit, disable or delete accounts and reset passwords. Disabling, deleting or resetting a password signs the account out at once."
      />

      <div className="operations-enter grid gap-3 sm:grid-cols-2">
        <div className="operations-panel p-4">
          <h3 className="font-semibold text-[#0B2545]">Administrator</h3>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            Manage passes, approve or revoke access, configure departments and signatures, manage accounts and view audit logs.
          </p>
        </div>
        <div className="operations-panel p-4">
          <h3 className="font-semibold text-[#0B2545]">Print team</h3>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            Submit and edit pending passes, view the print queue, print approved cards and record reprints.
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800 border border-rose-200">
          {error}
        </p>
      )}

      {success && (
        <div role="status" className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <p>{success}</p>
          {created && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{created.email}</span>
              <code className="rounded-full bg-white px-3 py-1 font-mono text-sm tracking-wide text-slate-900 ring-1 ring-emerald-200">{created.password}</code>
              <PillButton type="button" variant="outline" size="sm"
                icon={copied === 'created' ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
                onClick={() => void copy(`${created.email}\n${created.password}`, 'created')}>
                {copied === 'created' ? 'Copied' : 'Copy login'}
              </PillButton>
              <span className="text-xs text-emerald-700">Shown once; it is not stored in readable form.</span>
            </div>
          )}
        </div>
      )}

      <form className="operations-panel space-y-3 p-4 sm:p-5" onSubmit={handleCreateUser}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold text-[#0B2545]"><UserPlus aria-hidden="true" className="size-4" /> Add a team member</h3>
          <PillButton type="button" size="sm" variant="ghost" icon={<KeyRound aria-hidden="true" className="size-3.5" />} onClick={() => setChangingOwn(true)}>
            Change my password
          </PillButton>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-medium text-slate-600">
            Full name
            <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className="operations-input mt-1.5 px-3.5" />
          </label>
          <label className="text-xs font-medium text-slate-600">
            Login ID (email or username)
            <input required maxLength={254} value={email} autoComplete="off" spellCheck={false} placeholder="name@example.com or zone2officer"
              onChange={(e) => setEmail(e.target.value)} className="operations-input mt-1.5 px-3.5" />
          </label>
          <div className="text-xs font-medium text-slate-600">
            <label htmlFor="initial-password">Initial password</label>
            <div className="relative mt-1.5">
              <input id="initial-password" required type="text" spellCheck={false} autoComplete="new-password" minLength={12} maxLength={128}
                value={password} onChange={(e) => setPassword(e.target.value)} className="operations-input pl-3.5 pr-[4.5rem] font-mono tracking-wide" />
              <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 gap-0.5">
                <button type="button" title="Generate a new password" aria-label="Generate a new password"
                  onClick={() => setPassword(generatePassword())}
                  className="grid size-7 place-items-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-police-navy">
                  <RefreshCw aria-hidden="true" className="size-3.5" />
                </button>
                <button type="button" title="Copy password" aria-label="Copy password" disabled={!password}
                  onClick={() => void copy(password, 'form')}
                  className="grid size-7 place-items-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-police-navy disabled:opacity-40">
                  {copied === 'form' ? <Check aria-hidden="true" className="size-3.5 text-emerald-600" /> : <Copy aria-hidden="true" className="size-3.5" />}
                </button>
              </span>
            </div>
            <span className="mt-1 block text-[11px] text-slate-400">Generated automatically (12 characters). You can change it.</span>
          </div>
          <div className="min-w-0">
            <span aria-hidden="true" className="block text-xs font-medium text-slate-600">Permission role</span>
            <CustomSelect
              ariaLabel="Permission role"
              value={role}
              onChange={(value) => setRole(value as UserRole)}
              options={[{ value: 'PRINT_TEAM', label: 'Print team' }, { value: 'POLICE_PRINT', label: 'Police print operator' }, { value: 'BANDOBAST_OFFICER', label: 'Zone / sector officer (duty points)' }, { value: 'ADMIN', label: 'Administrator' }]}
              className="mt-1.5"
            />
          </div>
          {role === 'ADMIN' && (
            <OfficePicker label="Office" value={officeId} onChange={value => setOfficeId(isOfficeId(value) ? value : '')}
              emptyLabel={user.officeId ? undefined : 'System administrator'} />
          )}
        </div>
        {isScoped(role) && (
          <>
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              This login belongs to the open project, <span className="font-semibold">{openProject?.name ?? 'none'}</span>, and stops working when that project is completed.
            </p>
            <PolicePrintScopePicker value={policePrintScope} onChange={setPolicePrintScope} />
          </>
        )}
        <PillButton type="submit" variant="crimson" disabled={loading || (isScoped(role) && !policePrintScope.length)}>
          {loading ? 'Saving…' : 'Create account'}
        </PillButton>
      </form>

      {/* Find accounts */}
      <div className="operations-panel flex flex-wrap items-end gap-2.5 p-3 sm:p-4">
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Search accounts</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
          <input type="search" value={search} onChange={event => setSearch(event.target.value)}
            placeholder="Search name, login, office, zone or sector" className="operations-input bg-white pl-9 pr-3" />
        </label>
        <div className="w-52">
          <CustomSelect ariaLabel="Role" value={roleFilter} onChange={value => setRoleFilter(value as '' | UserRole)}
            options={[{ value: '', label: 'All roles' }, ...(Object.keys(ROLE_LABELS) as UserRole[]).map(value => ({ value, label: ROLE_LABELS[value] }))]} />
        </div>
        <div role="group" aria-label="Status" className="flex gap-1">
          {([['', `All (${users.length})`], ['active', `Active (${counts.active})`], ['disabled', `Disabled (${counts.disabled})`]] as const).map(([value, label]) => (
            <PillButton key={value} type="button" size="sm" variant={statusFilter === value ? 'secondary' : 'outline'} aria-pressed={statusFilter === value}
              onClick={() => setStatusFilter(value)}>{label}</PillButton>
          ))}
        </div>
      </div>

      <div role="region" aria-label="Team accounts" tabIndex={0} className="operations-panel overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="p-4">Team member</th>
              <th className="p-4">Role</th>
              <th className="p-4">Office / assigned zones</th>
              <th className="p-4">Status</th>
              <th className="p-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((u) => {
              const locked = lockedReason(u);
              return (
                <React.Fragment key={u.id}>
                  <tr className={u.is_active ? '' : 'bg-slate-50/70 text-slate-500'}>
                    <td className="p-4 align-top">
                      <p className="font-medium text-slate-800">{u.name}{u.id === user.id && <span className="ml-1.5 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">You</span>}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{u.email}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">{signInLabel(u.lastSignIn)}</p>
                    </td>
                    <td className="p-4 align-top text-slate-700">{ROLE_LABELS[u.role]}</td>
                    <td className="p-4 align-top">{isScoped(u.role)
                      ? <>
                          <p className="mb-1 text-xs font-semibold text-slate-500">{u.projectName ?? 'No project'}</p>
                          <PoliceAssignments scope={u.policePrintScope ?? []} />
                        </>
                      : OFFICES.find(office => office.id === u.officeId)?.name ?? (u.role === 'ADMIN' ? 'System-wide' : 'Unassigned')}</td>
                    <td className="p-4 align-top">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                        {u.is_active ? <CheckCircle2 aria-hidden="true" className="size-3" /> : <Ban aria-hidden="true" className="size-3" />}
                        {u.is_active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td className="p-4 align-top text-right">
                      {u.id === user.id ? (
                        <PillButton type="button" size="sm" variant="outline" icon={<KeyRound aria-hidden="true" className="size-3.5" />} onClick={() => setChangingOwn(true)}>
                          Change my password
                        </PillButton>
                      ) : locked ? (
                        <span className="text-xs text-slate-400">{locked}</span>
                      ) : (
<ActionsMenu label={`Manage ${u.name}`} disabled={loading} items={[
                          { label: 'Edit details', icon: <Pencil aria-hidden="true" className="size-4 text-slate-500" />, onSelect: () => setEditing(u) },
                          { label: 'Reset password', icon: <KeyRound aria-hidden="true" className="size-4 text-slate-500" />, onSelect: () => setResetting(u) },
                          u.is_active
                            ? { label: 'Disable account', icon: <Ban aria-hidden="true" className="size-4 text-slate-500" />, onSelect: () => void toggleActive(u) }
                            : { label: 'Enable account', icon: <CheckCircle2 aria-hidden="true" className="size-4 text-emerald-600" />, onSelect: () => void toggleActive(u) },
                          { label: 'Delete account', icon: <Trash2 aria-hidden="true" className="size-4" />, onSelect: () => setConfirmDelete(u.id), danger: true },
                        ]} />
                      )}
                    </td>
                  </tr>
                  {confirmDelete === u.id && (
                    <tr className="bg-rose-50">
                      <td colSpan={5} className="px-4 py-3">
                        <div role="alertdialog" aria-label={`Confirm deleting ${u.name}`} className="flex flex-wrap items-center justify-between gap-3 text-sm text-rose-900">
                          <p>
                            <span className="font-semibold">Delete {u.name} ({u.email}) permanently?</span> They are signed out and cannot sign in again;
                            the audit history keeps their login ID. This cannot be undone{u.is_active ? '. To stop access for now, use Disable instead.' : '.'}
                          </p>
                          <div className="flex gap-2">
                            <PillButton type="button" size="sm" variant="ghost" disabled={loading} onClick={() => setConfirmDelete(null)}>Cancel</PillButton>
                            <PillButton type="button" size="sm" variant="danger" disabled={loading} icon={<Trash2 aria-hidden="true" className="size-3.5" />}
                              onClick={() => void remove(u)}>{loading ? 'Deleting…' : 'Yes, delete account'}</PillButton>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {!shown.length && (
              <tr><td colSpan={5} className="p-6 text-center text-sm text-slate-500">{users.length ? 'No accounts match these filters.' : 'Loading accounts…'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <EditAccountDialog account={editing} canEditScope={editing.projectId === openProject?.id} allowSystemAdmin={!user.officeId}
          onClose={() => setEditing(null)} onSaved={message => void done(message)} />
      )}
      {resetting && <ResetPasswordDialog account={resetting} onClose={() => setResetting(null)} onSaved={message => void done(message)} />}
      {changingOwn && <ChangePasswordDialog onClose={() => setChangingOwn(false)} />}
    </section>
  );
};
