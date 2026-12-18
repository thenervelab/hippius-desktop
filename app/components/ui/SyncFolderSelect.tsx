"use client";

import { FC, useCallback, useEffect, useId, useState, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { Check, Cloud, Folder, Users } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useAtomValue } from "jotai";
import {
  driveStatusesAtom,
  driveStatusesLoadedAtom,
} from "@/app/lib/global-atoms/unpinAtoms";
import { useQuery } from "@tanstack/react-query";
import { SELECT_CONTENT_CLASS, SELECT_TRIGGER_CLASS } from "@/components/ui/select/selectClasses";
import { cn } from "@/lib/utils";
import { Icons } from "@/components/ui";
import { listRemoteFolders } from "@/app/lib/utils/restoreUtils";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useSharedDriveRoles } from "@/app/lib/hooks/useSharedDriveRoles";
import { canWriteToDrive, type DriveRole } from "@/app/lib/shared-drives/roles";
import { parseSharedDriveLabel } from "@/app/lib/shared-drives/sharedDriveLabel";
import type { MoveDestination } from "@/app/lib/drive-move/driveMoves";

/** Drives on the account that this computer does not sync. */
export const REMOTE_UPLOAD_TARGETS_QUERY_KEY = "remoteUploadTargets";

/** The account's drives as the server lists them, for the picker and what asks before it. */
export function useRemoteUploadTargets(enabled: boolean) {
  const { polkadotAddress } = useWalletAuth();
  return useQuery({
    queryKey: [REMOTE_UPLOAD_TARGETS_QUERY_KEY, polkadotAddress],
    queryFn: () => listRemoteFolders(polkadotAddress as string),
    enabled: enabled && Boolean(polkadotAddress),
    staleTime: 60_000,
  });
}

/** Drives shared with this account that take its files but are not synced here. */
export const SHARED_UPLOAD_TARGETS_QUERY_KEY = "sharedUploadTargets";

/** A drive shared with this account, not synced here, that takes its files. */
export interface SharedUploadTarget {
  /** The browse label, `shared:<owner>~<hash>`: the remote upload routes by it. */
  label: string;
  /** The drive's name as its owner gave it. */
  name: string;
}

/**
 * Pure: the drives shared with this account that it can add files to but
 * does not sync here, from the drives Rust lists for Move to. Rust leaves
 * out a drive shared as Viewer and a frozen one. A drive synced here is in
 * the list of drives on this computer already, and a label that does not
 * name its owner could only be uploaded into this account's own namespace,
 * so neither is offered here.
 */
export function sharedUploadTargets(drives: readonly MoveDestination[]): SharedUploadTarget[] {
  return drives
    .filter((d) => d.shared && d.remote && !d.syncPath && parseSharedDriveLabel(d.label) !== null)
    .map((d) => ({ label: d.label, name: d.name || d.label }));
}

/** The shared drives an upload can go to without syncing them here. */
export function fetchSharedUploadTargets(accountId: string): Promise<SharedUploadTarget[]> {
  return invoke<MoveDestination[]>("list_move_destinations", { accountId, currentLabel: null }).then(
    sharedUploadTargets,
  );
}

/** `fetchSharedUploadTargets`, cached for the picker and what asks before it. */
export function useSharedUploadTargets(enabled: boolean) {
  const { polkadotAddress } = useWalletAuth();
  return useQuery({
    queryKey: [SHARED_UPLOAD_TARGETS_QUERY_KEY, polkadotAddress],
    queryFn: () => fetchSharedUploadTargets(polkadotAddress as string),
    enabled: enabled && Boolean(polkadotAddress),
    staleTime: 60_000,
  });
}

/**
 * Pure: whether a drive synced here takes new files and folders: the
 * account's own, or one shared with it as Editor or Manager. A Viewer's drive
 * is synced here too, but anything put in it would be refused.
 */
export function takesFiles(label: string, roles: ReadonlyMap<string, DriveRole>): boolean {
  const role = roles.get(label);
  return role === undefined || canWriteToDrive({ isOwner: false, role });
}

/**
 * Hover text for one option. Names what a remote folder IS rather than
 * what it lacks — the files go straight to the server, which is an
 * ordinary destination, not a limitation.
 */
function optionTitle(sp: { name: string; remote: boolean; shared?: boolean }): string {
  if (sp.shared) return `${sp.name}: shared with you, stored on Hippius but not synced to this computer`;
  return sp.remote
    ? `${sp.name}: a remote folder, stored on Hippius but not synced to this computer`
    : sp.name;
}

/** Pure: what an option says at its right end. */
function optionKind(sp: { remote: boolean; shared?: boolean }): string {
  if (sp.shared) return "Shared with you";
  return sp.remote ? "Remote folder" : "On this computer";
}

interface SyncFolderSelectProps {
  value: string | null;
  /**
   * `path` is empty for a drive that is not synced on this computer, and
   * `remote` says so explicitly rather than leaving the caller to infer it
   * from the empty string — an upload routed to the wrong side either
   * lands in the wrong drive or fails.
   */
  onChange: (
    label: string,
    path: string,
    remote: boolean,
    /** The drive's name as the lists show it; the label is internal. */
    name?: string,
  ) => void;
  defaultLabel?: string | null;
  className?: string;
  /**
   * Whether drives that are NOT synced on this computer are offered: the
   * account's own, and the ones shared with it that it can add to.
   *
   * They upload straight to the server, so the destination is real — but
   * only where the caller can actually route there.
   */
  includeRemote?: boolean;
  /**
   * Field label. Defaults to the upload wording this was written for;
   * the New Folder dialog picks where to CREATE, not where to upload, and
   * "Upload to folder" there would describe the wrong action.
   */
  label?: string;
}

interface SyncFolderOption {
  label: string;
  /** What a person sees; `label` is the key the backend knows it by. */
  name: string;
  path: string;
  remote: boolean;
  /** Somebody else's drive, shared with this account. */
  shared?: boolean;
}

const SyncFolderSelect: FC<SyncFolderSelectProps> = ({
  value,
  onChange,
  defaultLabel,
  className,
  includeRemote = false,
  label = "Upload to",
}) => {
  // Read configured drives from the per-drive status atom (single source
  // of truth, hydrated by `useDriveStatuses`). No DB round-trip needed —
  // every entry already carries `label + path`.
  const driveStatuses = useAtomValue(driveStatusesAtom);
  const driveStatusesLoaded = useAtomValue(driveStatusesLoadedAtom);
  const roles = useSharedDriveRoles();
  const localPaths = useMemo<SyncFolderOption[]>(
    () =>
      Array.from(driveStatuses.entries())
        .filter(([label, entry]) => !!entry.path && takesFiles(label, roles))
        .map(([label, entry]) => ({
          label,
          name: entry.folderName || label,
          path: entry.path,
          remote: false,
        })),
    [driveStatuses, roles]
  );

  // Drives that exist on the account but are not synced here have no local
  // path, so they are absent from the drive-status map entirely. They are
  // still valid upload destinations — the files go straight to the server
  // — so they are fetched separately and listed under their own heading.
  const { data: remoteFolders } = useRemoteUploadTargets(includeRemote);

  const remotePaths = useMemo<SyncFolderOption[]>(() => {
    if (!includeRemote || !remoteFolders) return [];
    const local = new Set(localPaths.map((p) => p.label));
    return remoteFolders
      .map((f) => f.label)
      // A drive synced here appears in the local list already; listing it
      // twice would offer the same drive by two different routes.
      .filter((label) => label.length > 0 && !local.has(label))
      .map((label) => ({ label, name: label, path: "", remote: true }));
  }, [includeRemote, remoteFolders, localPaths]);

  // Drives shared with this account that it can add to but does not sync
  // here: the old drop picker offered them, so this select does too.
  const { data: sharedTargets } = useSharedUploadTargets(includeRemote);
  const sharedPaths = useMemo<SyncFolderOption[]>(() => {
    if (!includeRemote || !sharedTargets) return [];
    return sharedTargets.map((d) => ({ label: d.label, name: d.name, path: "", remote: true, shared: true }));
  }, [includeRemote, sharedTargets]);

  const syncPaths = useMemo<SyncFolderOption[]>(
    () => [...localPaths, ...remotePaths, ...sharedPaths],
    [localPaths, remotePaths, sharedPaths],
  );

  const labelId = useId();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Where to draw the menu, in viewport coordinates.
  //
  // The menu is portalled to `<body>` and positioned `fixed` rather than
  // absolutely inside this component. Every caller is a dialog, and an
  // absolutely-positioned child still counts toward its scroll
  // container's overflow — so opening the menu grew the dialog and gave
  // it a scrollbar instead of drawing over it.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  // Which element to portal into.
  //
  // `document.body` is the obvious answer and the wrong one inside a
  // dialog: Radix's Dialog runs `react-remove-scroll`, which calls
  // `preventDefault()` on every wheel event that lands outside the dialog
  // content. The menu appeared, showed a scrollbar, and refused to
  // scroll — there is no attribute to opt out of that lock, only a
  // `shards` prop Radix does not expose.
  //
  // Portalling into the dialog itself puts the menu inside the lock, so
  // the wheel works. Its `fixed` coordinates stay viewport-relative
  // because the dialog content sets no transform; one there would become
  // the containing block and shift the menu.
  const [container, setContainer] = useState<HTMLElement | null>(null);

  const openMenu = useCallback(() => {
    const trigger = triggerRef.current;
    const rect = trigger?.getBoundingClientRect();
    if (rect) setAnchor(rect);
    setContainer(trigger?.closest<HTMLElement>('[role="dialog"]') ?? document.body);
    setOpen((prev) => !prev);
  }, []);

  // Resolve initial selection: prefer the controlled `value`, then
  // `defaultLabel`, then the first drive. Runs whenever the drive list
  // or controlled value changes.
  useEffect(() => {
    if (!driveStatusesLoaded || syncPaths.length === 0) return;
    const match = value
      ? syncPaths.find((sp) => sp.label === value)
      : (syncPaths.find((sp) => sp.label === defaultLabel) ?? syncPaths[0]);
    // A remote drive has no path, so `match.path` cannot be the guard —
    // that is what kept remote destinations from ever being selected.
    if (match) {
      onChange(match.label, match.path, match.remote, match.name);
    }
    // `onChange` is intentionally excluded — callers commonly pass
    // inline functions and we don't want to thrash the selection on
    // every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveStatusesLoaded, syncPaths, value, defaultLabel]);

  // Close on outside click, Escape, or anything that moves the trigger.
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      // The menu lives in a portal, so it is NOT inside `containerRef`.
      // Checking only that one closed the menu on `mousedown` before the
      // option's `click` could fire, and the selection never happened.
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    // A fixed menu does not follow its trigger, so rather than track the
    // trigger on every frame it closes — the same choice the app's
    // right-click menu makes.
    const close = () => setOpen(false);
    // ...but NOT when the scroll came from inside the menu. The listener
    // is capturing, so it also sees the option list scrolling itself,
    // which closed the menu the moment the user tried to reach an option
    // below the fold.
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  if (!driveStatusesLoaded || syncPaths.length < 2) return null;

  const selectedLabel = syncPaths.find((sp) => sp.label === value)?.name;

  return (
    <div className={cn("flex flex-col gap-1.5", className)} ref={containerRef}>
      <span id={labelId} className="text-body-04 text-drive-text-muted">
        {label}
      </span>
      <div className="relative">
        <button
          ref={triggerRef}
          type="button"
          onClick={openMenu}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-labelledby={`${labelId} ${labelId}-value`}
          className={cn(SELECT_TRIGGER_CLASS, "h-[38px] cursor-pointer rounded-panel px-2 text-drive-text-menu focus-visible:ring-2 focus-visible:ring-drive-accent/40")}
        >
          <span id={`${labelId}-value`} className="truncate">
            {selectedLabel ?? "Choose a drive"}
          </span>
          <Icons.ChevronDown
            className={cn(
              "size-4 shrink-0 text-drive-icon transition-transform duration-200",
              open && "rotate-180"
            )}
          />
        </button>
      </div>

      {open &&
        anchor &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            // Fixed and portalled: inside the dialog this would add to the
            // scroll area instead of drawing over it. `z-[2000]` clears the
            // dialog's own layer.
            style={{
              position: "fixed",
              left: anchor.left,
              top: anchor.bottom + 4,
              width: anchor.width,
            }}
            className={cn("z-[2000]", SELECT_CONTENT_CLASS)}
          >
            <div className="flex max-h-[228px] flex-col gap-0.5 overflow-y-auto p-1">
              {syncPaths.map((sp) => {
                const isSelected = sp.label === value;
                return (
                  <div
                    key={sp.label}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(sp.label, sp.path, sp.remote, sp.name);
                      setOpen(false);
                    }}
                    title={optionTitle(sp)}
                    className={cn(
                      "flex h-[34px] shrink-0 cursor-pointer select-none items-center gap-2 rounded-lg px-2 text-drive-text-menu transition-colors hover:bg-drive-method-hover",
                      isSelected && "bg-drive-method-hover",
                    )}
                  >
                    {/* The icon says which kind of drive this is at a glance. */}
                    {sp.shared ? (
                      <Users aria-hidden className="size-4 shrink-0 text-drive-icon" />
                    ) : sp.remote ? (
                      <Cloud aria-hidden className="size-4 shrink-0 text-drive-icon" />
                    ) : (
                      <Folder aria-hidden className="size-4 shrink-0 text-drive-icon" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-body-03">{sp.name}</span>
                    <span className="shrink-0 text-body-04 text-drive-text-muted">{optionKind(sp)}</span>
                    <Check
                      aria-hidden
                      className={cn("size-4 shrink-0 text-drive-accent-link", !isSelected && "invisible")}
                    />
                  </div>
                );
              })}
            </div>
          </div>,
          container ?? document.body,
        )}
    </div>
  );
};

export default SyncFolderSelect;
