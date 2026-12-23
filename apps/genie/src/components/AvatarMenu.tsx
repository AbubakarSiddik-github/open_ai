import { LogOut, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { UserProfile } from '../types';
import { Avatar } from '../ui';

interface AvatarMenuProps {
  user: UserProfile;
  onOpenProfile: () => void;
  onLogout: () => void;
}

export function AvatarMenu({ user, onOpenProfile, onLogout }: AvatarMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const closeAndReturnFocus = () => {
    setOpen(false);
    window.setTimeout(() => {
      triggerRef.current?.focus();
    }, 0);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAndReturnFocus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Account menu for ${user.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-pill hover:bg-brand-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1"
      >
        <Avatar name={user.name} size="sm" tone="brand" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Account options"
          className="absolute right-0 top-[calc(100%+6px)] z-40 w-56 max-w-[calc(100vw-1rem)] rounded-card bg-surface border border-border shadow-md p-1.5"
        >
          <div className="px-3 py-2 border-b border-border mb-1">
            <p className="text-sm font-bold text-ink truncate">{user.name}</p>
            <p className="text-xs text-muted truncate">{user.email}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenProfile();
            }}
            className="w-full min-h-[44px] sm:min-h-[38px] px-3 rounded-input text-left text-sm font-medium text-ink hover:bg-canvas flex items-center gap-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            <UserRound className="h-4 w-4 text-muted shrink-0" aria-hidden="true" />
            <span>Profile</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            className="w-full min-h-[44px] sm:min-h-[38px] px-3 rounded-input text-left text-sm font-medium text-danger-text hover:bg-red-50 flex items-center gap-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>
      )}
    </div>
  );
}
