'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { PillButton } from './PillButton';

export interface MenuItem {
  label: string;
  icon: React.ReactNode;
  onSelect: () => void;
  danger?: boolean;
}

/** One "Manage" button per account that opens its actions (drawn over the page, so table scrolling never clips it). */
export function ActionsMenu({ label, items, disabled, text = 'Manage' }: { label: string; items: MenuItem[]; disabled?: boolean; text?: string }) {
  const [box, setBox] = useState<{ top: number; right: number; up: boolean } | null>(null);
  const button = React.useRef<HTMLSpanElement>(null);
  const menu = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!box) return;
    const close = (event: Event) => {
      if (event.type === 'keydown' && (event as KeyboardEvent).key !== 'Escape') return;
      if (event.type === 'mousedown' && (menu.current?.contains(event.target as Node) || button.current?.contains(event.target as Node))) return;
      setBox(null);
      if (event.type === 'keydown') button.current?.querySelector('button')?.focus();
    };
    const away = () => setBox(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus());
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', away);
    };
  }, [box]);

  const open = () => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const up = window.innerHeight - rect.bottom < 56 * items.length;
    setBox({ top: up ? rect.top : rect.bottom, right: window.innerWidth - rect.right, up });
  };

  return (
    <>
      <span ref={button} className="inline-flex">
        <PillButton type="button" size="sm" variant="outline" disabled={disabled} aria-haspopup="menu" aria-expanded={Boolean(box)}
          aria-label={label} onClick={() => (box ? setBox(null) : open())}>
          {text} <ChevronDown aria-hidden="true" className={`size-3.5 transition-transform ${box ? 'rotate-180' : ''}`} />
        </PillButton>
      </span>
      {box && createPortal(
        <div ref={menu} role="menu" aria-label={label}
          style={{ position: 'fixed', right: box.right, ...(box.up ? { bottom: window.innerHeight - box.top + 6 } : { top: box.top + 6 }) }}
          className="z-50 min-w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-left shadow-xl"
          onKeyDown={event => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
          }}>
          {items.map(item => (
            <button key={item.label} type="button" role="menuitem"
              onClick={() => { setBox(null); item.onSelect(); }}
              className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-sm font-medium focus:outline-none ${item.danger
                ? 'border-t border-slate-100 text-rose-700 hover:bg-rose-50 focus:bg-rose-50' : 'text-slate-700 hover:bg-slate-50 focus:bg-slate-50'}`}>
              {item.icon}{item.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
