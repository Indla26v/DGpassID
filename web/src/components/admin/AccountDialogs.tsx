'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Eye, EyeOff, KeyRound, RefreshCw, X } from 'lucide-react';
import { PillButton } from '../common/PillButton';
import { useDialog } from '../common/useDialog';
import { isOfficeId, type OfficeId } from '@/core/domain/offices';
import type { UserRole } from '@/core/domain/entities/user.entity';
import type { PolicePrintScope } from '@/core/domain/police-print-scope';
import { OfficePicker } from './OfficePicker';
import { PolicePrintScopePicker } from './PolicePrintScopePicker';
import { DatePicker } from '../common/DatePicker';

/** 12-character password with upper, lower, digit and symbol; ambiguous characters (0/O, 1/l/I) left out. */
const PASSWORD_SETS = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '@#$%&*?!'];
function randomIndex(max: number) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  do { crypto.getRandomValues(buffer); } while (buffer[0] >= limit);
  return buffer[0] % max;
}
export function generatePassword(length = 12) {
  const all = PASSWORD_SETS.join('');
  const chars = PASSWORD_SETS.map(set => set[randomIndex(set.length)]);
  while (chars.length < length) chars.push(all[randomIndex(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied(current => (current === key ? null : current)), 1500);
    } catch { /* clipboard unavailable: the text stays visible to copy by hand */ }
  };
  return { copied, copy };
}

export interface AccountRecord {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  policePrintScope?: PolicePrintScope[];
  is_active: boolean;
  officeId: OfficeId | null;
  projectId?: number | null;
  projectName?: string | null;
  /** Access dates (YYYY-MM-DD, inclusive); null = no limit. */
  accessFrom?: string | null;
  accessTo?: string | null;
  lastSignIn?: string | null;
}

/** Where a time-limited login stands today: not started, open until a date, or ended. */
export function accessState(account: Pick<AccountRecord, 'accessFrom' | 'accessTo'>, today: string): { label: string; tone: 'wait' | 'open' | 'ended' } | null {
  const dmy = (iso: string) => iso.split('-').reverse().join('-');
  if (account.accessTo && account.accessTo < today) return { label: `Expired ${dmy(account.accessTo)}`, tone: 'ended' };
  if (account.accessFrom && account.accessFrom > today) return { label: `Starts ${dmy(account.accessFrom)}`, tone: 'wait' };
  if (account.accessTo) return { label: `Until ${dmy(account.accessTo)}`, tone: 'open' };
  return null;
}

function Modal({ title, subtitle, onClose, busy, children, footer, onSubmit, wide }: {
  title: string; subtitle?: string; onClose: () => void; busy?: boolean; children: React.ReactNode; footer: React.ReactNode;
  onSubmit?: (event: React.FormEvent) => void; wide?: boolean;
}) {
  const ref = useDialog(true, () => { if (!busy) onClose(); });
  return createPortal(
    <div className="no-print fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-3 sm:p-5"
      onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="account-dialog-title"
        className={`flex max-h-[92dvh] w-full ${wide ? 'max-w-2xl' : 'max-w-md'} flex-col overflow-hidden rounded-3xl bg-white shadow-xl outline-none`}>
        <form onSubmit={event => { event.preventDefault(); onSubmit?.(event); }} className="flex min-h-0 flex-1 flex-col">
          <header className="flex items-center justify-between gap-3 bg-police-navy px-5 py-4 text-white">
            <div className="min-w-0">
              {subtitle && <p className="text-xs text-slate-300">{subtitle}</p>}
              <h3 id="account-dialog-title" className="truncate text-lg font-semibold">{title}</h3>
            </div>
            <button type="button" onClick={onClose} disabled={busy} aria-label="Close"
              className="grid size-9 shrink-0 place-items-center rounded-full bg-white/10 hover:bg-white/20">
              <X className="size-4" aria-hidden="true" />
            </button>
          </header>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">{children}</div>
          <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-4 py-3 sm:px-5">{footer}</footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}

const fieldClass = 'operations-input mt-1.5 px-3.5';
const labelClass = 'block text-xs font-medium text-slate-600';

async function send(method: string, url: string, body?: unknown) {
  const response = await fetch(url, {
    method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

/** Edit name, login ID, office (administrators) and, for zone / print logins of the open project, their zones. */
export function EditAccountDialog({ account, canEditScope, allowSystemAdmin, onClose, onSaved }: {
  account: AccountRecord; canEditScope: boolean; allowSystemAdmin: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(account.name);
  const [email, setEmail] = useState(account.email);
  const [officeId, setOfficeId] = useState<OfficeId | ''>(account.officeId ?? '');
  const [scope, setScope] = useState<PolicePrintScope[]>(account.policePrintScope ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scoped = account.role === 'POLICE_PRINT' || account.role === 'BANDOBAST_OFFICER';

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await send('PATCH', '/api/users', {
        id: account.id, action: 'details', name, email,
        ...(account.role === 'ADMIN' ? { officeId: officeId || null } : {}),
      });
      if (scoped && canEditScope) await send('PATCH', '/api/users', { id: account.id, policePrintScope: scope });
      onSaved(`Saved changes to ${name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
      setBusy(false);
    }
  };

  return (
    <Modal title={account.name} subtitle="Edit account" onClose={onClose} busy={busy} onSubmit={() => void save()} wide={scoped}
      footer={<>
        <PillButton type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</PillButton>
        <PillButton type="submit" variant="crimson" disabled={busy || !name.trim() || !email.trim() || (scoped && canEditScope && !scope.length)}>
          {busy ? 'Saving…' : 'Save changes'}
        </PillButton>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>Full name
          <input required maxLength={100} value={name} onChange={event => setName(event.target.value)} className={fieldClass} />
        </label>
        <label className={labelClass}>Login ID (email or username)
          <input required maxLength={254} value={email} autoComplete="off" spellCheck={false} onChange={event => setEmail(event.target.value)} className={fieldClass} />
        </label>
        {account.role === 'ADMIN' && (
          <OfficePicker label="Office" value={officeId} onChange={value => setOfficeId(isOfficeId(value) ? value : '')}
            emptyLabel={allowSystemAdmin ? 'System administrator' : undefined} />
        )}
      </div>
      {email.trim().toLowerCase() !== account.email && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">They will sign in with the new login ID from now on. Their password does not change.</p>
      )}
      {scoped && (canEditScope ? (
        <div className="space-y-1.5">
          <p className={labelClass}>Zones, sectors and sub-sectors</p>
          <PolicePrintScopePicker value={scope} onChange={setScope} />
          {!scope.length && <p className="text-xs text-amber-800">Add at least one zone, sector or sub-sector.</p>}
        </div>
      ) : (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          This login belongs to {account.projectName ?? 'another project'}. Open that project from the header to change its zones.
        </p>
      ))}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </Modal>
  );
}

function PasswordField({ id, label, value, onChange, generated, autoComplete }: {
  id: string; label: string; value: string; onChange: (value: string) => void; generated?: boolean; autoComplete: string;
}) {
  const [shown, setShown] = useState(Boolean(generated));
  const { copied, copy } = useCopy();
  return (
    <div className={labelClass}>
      <label htmlFor={id}>{label}</label>
      <div className="relative mt-1.5">
        <input id={id} required type={shown ? 'text' : 'password'} spellCheck={false} autoComplete={autoComplete} minLength={generated !== undefined ? 12 : undefined}
          maxLength={128} value={value} onChange={event => onChange(event.target.value)}
          className="operations-input pl-3.5 pr-24 font-mono tracking-wide" />
        <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 gap-0.5">
          <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} title={shown ? 'Hide' : 'Show'} onClick={() => setShown(value => !value)}
            className="grid size-7 place-items-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-police-navy">
            {shown ? <EyeOff aria-hidden="true" className="size-3.5" /> : <Eye aria-hidden="true" className="size-3.5" />}
          </button>
          {generated !== undefined && (
            <>
              <button type="button" aria-label="Generate a new password" title="Generate" onClick={() => { onChange(generatePassword()); setShown(true); }}
                className="grid size-7 place-items-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-police-navy">
                <RefreshCw aria-hidden="true" className="size-3.5" />
              </button>
              <button type="button" aria-label="Copy password" title="Copy" disabled={!value} onClick={() => void copy(value, id)}
                className="grid size-7 place-items-center rounded-full text-slate-500 hover:bg-slate-200 hover:text-police-navy disabled:opacity-40">
                {copied === id ? <Check aria-hidden="true" className="size-3.5 text-emerald-600" /> : <Copy aria-hidden="true" className="size-3.5" />}
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}

/** Admin: set a new password for someone (generated by default). Shows it once to copy and share. */
export function ResetPasswordDialog({ account, onClose, onSaved }: { account: AccountRecord; onClose: () => void; onSaved: (message: string) => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const { copied, copy } = useCopy();
  useEffect(() => { setPassword(generatePassword()); }, []);

  const save = async () => {
    if (done) { onSaved(`New password set for ${account.name}.`); return; }
    setBusy(true);
    setError('');
    try {
      await send('PATCH', '/api/users', { id: account.id, action: 'password', password });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={account.name} subtitle="Reset password" onClose={done ? () => onSaved(`New password set for ${account.name}.`) : onClose} busy={busy}
      onSubmit={() => void save()}
      footer={done ? (
        <PillButton type="submit" variant="crimson">Done</PillButton>
      ) : (<>
        <PillButton type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</PillButton>
        <PillButton type="submit" variant="crimson" disabled={busy || password.length < 12} icon={<KeyRound aria-hidden="true" className="size-4" />}>
          {busy ? 'Saving…' : 'Set new password'}
        </PillButton>
      </>)}>
      {done ? (
        <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <p>Password changed. {account.name} was signed out everywhere and must sign in with the new password.</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{account.email}</span>
            <code className="rounded-full bg-white px-3 py-1 font-mono tracking-wide text-slate-900 ring-1 ring-emerald-200">{password}</code>
            <PillButton type="button" variant="outline" size="sm"
              icon={copied === 'login' ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
              onClick={() => void copy(`${account.email}\n${password}`, 'login')}>{copied === 'login' ? 'Copied' : 'Copy login'}</PillButton>
          </div>
          <p className="text-xs text-emerald-700">Shown once; it is not stored in readable form. Share it securely.</p>
        </div>
      ) : (<>
        <PasswordField id="reset-password" label="New password" value={password} onChange={setPassword} generated autoComplete="new-password" />
        <p className="text-xs text-slate-500">A strong password is generated for you; you can type your own (12–128 characters). They are signed out on every device.</p>
      </>)}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </Modal>
  );
}

/** Any signed-in user: change your own password. */
export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const mismatch = again.length > 0 && again !== next;

  const save = async () => {
    if (done) { onClose(); return; }
    if (next !== again) { setError('The two new passwords do not match.'); return; }
    setBusy(true);
    setError('');
    try {
      await send('POST', '/api/auth/password', { currentPassword: current, newPassword: next });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Change my password" onClose={onClose} busy={busy} onSubmit={() => void save()}
      footer={done ? <PillButton type="submit" variant="crimson">Done</PillButton> : (<>
        <PillButton type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</PillButton>
        <PillButton type="submit" variant="crimson" disabled={busy || !current || next.length < 12 || mismatch}>{busy ? 'Saving…' : 'Change password'}</PillButton>
      </>)}>
      {done ? (
        <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          Your password was changed. You stay signed in here; other devices were signed out.
        </p>
      ) : (<>
        <PasswordField id="current-password" label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" />
        <PasswordField id="new-password" label="New password (12–128 characters)" value={next} onChange={setNext} autoComplete="new-password" />
        <PasswordField id="repeat-password" label="New password again" value={again} onChange={setAgain} autoComplete="new-password" />
        {mismatch && <p className="text-xs text-amber-800">The two new passwords do not match.</p>}
        {next.length > 0 && next.length < 12 && <p className="text-xs text-amber-800">Use at least 12 characters.</p>}
      </>)}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </Modal>
  );
}

export { ActionsMenu, type MenuItem } from '../common/ActionsMenu';

/** SP: the days a project login may be used (it is signed out at once when the new dates exclude today). */
export function AccessDialog({ account, defaults, onClose, onSaved }: {
  account: AccountRecord; defaults: { from: string | null; to: string | null }; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [from, setFrom] = useState(account.accessFrom ?? '');
  const [to, setTo] = useState(account.accessTo ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await send('PATCH', '/api/users', { id: account.id, action: 'access', accessFrom: from, accessTo: to });
      onSaved(from || to ? `${account.name} can sign in ${from ? `from ${from.split('-').reverse().join('-')}` : ''}${to ? ` until the end of ${to.split('-').reverse().join('-')}` : ''}.` : `${account.name}'s access has no date limit now.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the access dates.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={account.name} subtitle="Access dates" onClose={onClose} busy={busy} onSubmit={() => void save()}
      footer={<>
        <PillButton type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</PillButton>
        <PillButton type="submit" variant="crimson" disabled={busy}>{busy ? 'Saving…' : 'Save access'}</PillButton>
      </>}>
      <p className="text-sm text-slate-600">
        The login works from the start of the first day to the end of the last day (India time), and stops on its own after that.
        Leave a date empty for no limit on that side.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="text-xs font-medium text-slate-600">First day
          <div className="mt-1.5"><DatePicker ariaLabel="First day of access" value={from} max={to || undefined} onChange={setFrom} /></div>
        </div>
        <div className="text-xs font-medium text-slate-600">Last day
          <div className="mt-1.5"><DatePicker ariaLabel="Last day of access" value={to} min={from || undefined} onChange={setTo} /></div>
        </div>
      </div>
      {(defaults.from || defaults.to) && (
        <PillButton type="button" size="sm" variant="ghost" onClick={() => { setFrom(defaults.from ?? ''); setTo(defaults.to ?? ''); }}>
          Use the project&rsquo;s dates
        </PillButton>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-rose-700">{error}</p>}
    </Modal>
  );
}
