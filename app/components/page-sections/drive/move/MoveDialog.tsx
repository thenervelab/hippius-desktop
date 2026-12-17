"use client";

import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronDown, ChevronRight, FolderPlus, HardDrive } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search } from "@/components/ui/icons";
import { Folder2 as Folder } from "@/components/ui/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { MoveDestination } from "@/app/lib/drive-move/driveMoves";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useNestedFolderListing } from "@/app/lib/hooks/use-nested-folder-listing";
import { useCreateFolder } from "@/app/lib/hooks/useCreateFolder";
import { parseSharedDriveLabel } from "@/app/lib/shared-drives/sharedDriveLabel";
import { notifyFilesMutated } from "@/app/lib/utils/fileMutationEvents";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import {
  basenameOf,
  isSameOrInside,
  moveProblem,
  moveTitle,
  normalizePath,
  type MoveItem,
} from "@/app/lib/drive-move/moveLogic";
import { cn } from "@/lib/utils";
import type { MoveTarget } from "./DriveMoveProvider";

// A folder in the list: the design's 36px row, grey under the pointer.
const rowClassName = cn(
  "flex h-9 w-full min-w-0 items-center gap-1.5 rounded-panel px-2 text-left text-body-03 text-drive-text-menu outline-none transition-colors",
  "hover:bg-drive-shell focus-visible:bg-drive-shell focus-visible:ring-2 focus-visible:ring-drive-accent/40",
  "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
);

const crumbClassName =
  "max-w-[12rem] truncate rounded px-1 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40";

/**
 * The Move to… picker: the current drive, opened at the folder on screen,
 * with a breadcrumb, its subfolders (click to enter), New folder, and
 * "Move to <folder>". When the server moves between drives, a drive picker
 * sits at the top (`destinations`): picking another drive opens its top
 * level and everything below works the same there.
 *
 * New folder is a state of its own: while a name is typed the footer is
 * Cancel / Create folder (Escape is Cancel and leaves the dialog open),
 * and once made the picker opens the new folder, ready to move into it.
 *
 * With `upload` it is the same picker for files dropped outside a drive:
 * nothing is moved, so nothing can be "already here", and the button says
 * "Upload to <folder>".
 */
export default function MoveDialog({
  items,
  target,
  onClose,
  onMove,
  destinations = null,
  upload = null,
}: {
  items: MoveItem[] | null;
  target: MoveTarget;
  onClose: () => void;
  /** `drive` is null for the drive on screen. */
  onMove: (destination: string, destinationName: string, drive: MoveDestination | null) => void;
  /** Drives a move can go to; null hides the drive picker (moves stay in this drive). */
  destinations?: MoveDestination[] | null;
  /** Picking where an upload goes: open while set, under this title. */
  upload?: { title: string } | null;
}) {
  const open = upload !== null || (items !== null && items.length > 0);
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useQueryClient();
  const createFolderCall = useCreateFolder();
  const [path, setPath] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [filter, setFilter] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const creatingRef = useRef(false);
  const naming = newName !== null;
  // Another drive picked in the drive picker; null is the drive on screen.
  const [otherDrive, setOtherDrive] = useState<MoveDestination | null>(null);
  const here = useMemo(
    () =>
      otherDrive ?? {
        label: target.label,
        name: target.driveName,
        remote: target.remote,
        syncPath: target.syncPath,
        shared: false,
      },
    [otherDrive, target.label, target.driveName, target.remote, target.syncPath],
  );
  const pickable = useMemo(
    () => (destinations ?? []).filter((d) => d.label !== target.label),
    [destinations, target.label],
  );

  useEffect(() => {
    if (!open) return;
    setPath(normalizePath(target.parentPath));
    setNewName(null);
    setCreateError(null);
    setOtherDrive(null);
    setFilter("");
  }, [open, target.parentPath]);

  const pickDrive = (drive: MoveDestination | null) => {
    if (creatingRef.current) return;
    setOtherDrive(drive);
    setPath(drive ? "" : normalizePath(target.parentPath));
    setNewName(null);
    setCreateError(null);
  };

  const stopNaming = () => {
    if (creatingRef.current) return;
    setNewName(null);
    setCreateError(null);
  };

  const listing = useNestedFolderListing({
    accountId: polkadotAddress,
    syncPath: here.remote ? null : here.syncPath,
    subfolder: path || null,
    label: here.label,
    refreshKey,
    enabled: open,
    remote: here.remote,
    sharedDrive: here.remote ? parseSharedDriveLabel(here.label) : null,
  });

  const folders = useMemo(
    () =>
      listing.data
        .filter((row) => row.isFolder)
        .map((row) => {
          const name = basenameOf(normalizePath(row.actualFileName || row.name));
          return { name, path: path ? `${path}/${name}` : name };
        }),
    [listing.data, path],
  );

  useEffect(() => {
    setFilter("");
  }, [path]);

  const couldNotList = !listing.isLoading && folders.length === 0 && Boolean(listing.error);

  const query = filter.trim().toLocaleLowerCase();
  const shownFolders = query
    ? folders.filter((folder) => folder.name.toLocaleLowerCase().includes(query))
    : folders;

  const segments = path ? path.split("/") : [];
  // Another drive is one the person can write to (Rust lists only those),
  // and nothing there is "already here" or "inside itself".
  const problem = upload
    ? otherDrive
      ? null
      : target.readOnlyReason
    : items && !otherDrive
      ? moveProblem(items, path, target.readOnlyReason)
      : null;
  const verb = upload ? "Upload to" : "Move to";
  const destinationName = segments.length ? segments[segments.length - 1] : here.name;

  const trimmedName = (newName ?? "").trim();
  // Only the folders already on screen: Rust refuses any other clash, and
  // every naming rule, in its own words (shown in the same place).
  const nameTaken = Boolean(trimmedName) && folders.some((folder) => folder.name === trimmedName);
  const nameError = nameTaken ? `"${trimmedName}" already exists here.` : createError;
  const canCreate = Boolean(trimmedName) && !nameTaken && !creating;

  const createFolder = async () => {
    const name = trimmedName;
    if (!canCreate || !polkadotAddress || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setCreateError(null);
    try {
      // The New Folder dialog's own commands: a synced drive gets a real
      // directory, a browsed one a registered folder.
      await createFolderCall({
        accountId: polkadotAddress,
        destination: {
          kind: here.remote ? "remote" : "local",
          label: here.label,
          parentPath: path || undefined,
        },
        name,
      });
      setNewName(null);
      setPath(path ? `${path}/${name}` : name);
      setRefreshKey((k) => k + 1);
      await notifyFilesMutated(queryClient, polkadotAddress);
    } catch (error) {
      // Rust validates the name and owns the sentence.
      setCreateError(errorMessage(error));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const title = upload ? upload.title : items ? moveTitle(items) : "Move";

  return (
    <Dialog
      header="band"
      size="panel"
      open={open}
      onClose={onClose}
      title={<span title={title}>{title}</span>}
      onEscapeKeyDown={(event) => {
        // Escape while naming leaves naming, never the dialog.
        if (!naming && !creatingRef.current) return;
        event.preventDefault();
        stopNaming();
      }}
      footer={
        naming ? (
          <>
            <Button type="button" variant="secondary" size="xs" onClick={stopNaming} disabled={creating}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="xs"
              disabled={!canCreate}
              loading={creating}
              onClick={() => void createFolder()}
            >
              Create folder
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="secondary" size="xs" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="xs"
              disabled={Boolean(problem)}
              onClick={() => onMove(path, destinationName, otherDrive)}
              className="min-w-0 max-w-[220px]"
              title={`${verb} ${destinationName}`}
            >
              <span className="min-w-0 truncate">
                {verb} {destinationName}
              </span>
            </Button>
          </>
        )
      }
    >
      {destinations !== null && pickable.length > 0 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Drive: ${here.name}`}
              disabled={naming}
              className="flex h-[38px] w-full min-w-0 items-center justify-between gap-2 rounded-panel border border-drive-border bg-drive-surface px-2 text-body-03 text-drive-text-menu shadow-inset-bevel outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="flex min-w-0 items-center gap-2">
                <HardDrive aria-hidden className="size-4 shrink-0 text-drive-icon" />
                <span className="min-w-0 truncate" title={here.name}>
                  {here.name}
                </span>
              </span>
              <ChevronDown aria-hidden className="size-4 shrink-0 text-drive-icon" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-[min(320px,50vh)] w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
          >
            {[null, ...pickable].map((drive) => {
              const name = drive ? drive.name : target.driveName;
              const selected = (drive?.label ?? null) === (otherDrive?.label ?? null);
              return (
                <DropdownMenuItem key={drive?.label ?? "here"} onSelect={() => pickDrive(drive)}>
                  <span className="min-w-0 flex-1 truncate" title={name}>
                    {name}
                  </span>
                  {drive?.shared && <span className="shrink-0 text-body-04 text-drive-text-muted">Shared</span>}
                  <Check aria-hidden className={cn("size-4 shrink-0 text-drive-accent", !selected && "invisible")} />
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Only this level: there is no folder search across the drive. */}
      <Input
        fieldSize="dialog"
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Search folders"
        aria-label="Search folders here"
        startAdornment={<Search aria-hidden className="size-4" />}
        disabled={naming}
        spellCheck={false}
        autoComplete="off"
      />

      {/* Where the picker is, and a way back up. */}
      <div className="flex min-w-0 items-center gap-1">
        {segments.length > 0 && (
          <button
            type="button"
            aria-label="Back"
            title="Back"
            onClick={() => setPath(segments.slice(0, -1).join("/"))}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-drive-icon outline-none hover:bg-drive-shell hover:text-drive-text focus-visible:ring-2 focus-visible:ring-drive-accent/40"
          >
            <ArrowLeft className="size-4" aria-hidden />
          </button>
        )}
        <nav aria-label="Folder" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-body-04">
          <button
            type="button"
            className={cn(
              crumbClassName,
              segments.length === 0 ? "text-drive-text" : "text-drive-text-muted hover:text-drive-accent-link",
            )}
            onClick={() => setPath("")}
            title={here.name}
          >
            {here.name}
          </button>
          {segments.map((segment, index) => (
            <Fragment key={`${index}-${segment}`}>
              <ChevronRight aria-hidden className="size-3.5 shrink-0 text-drive-text-subtle" />
              <button
                type="button"
                className={cn(
                  crumbClassName,
                  index === segments.length - 1
                    ? "text-drive-text"
                    : "text-drive-text-muted hover:text-drive-accent-link",
                )}
                onClick={() => setPath(segments.slice(0, index + 1).join("/"))}
                title={segment}
              >
                {segment}
              </button>
            </Fragment>
          ))}
        </nav>
      </div>

      <ul
        aria-label="Folders"
        // A fixed height, so the footer stays put while moving between a
        // full folder and an empty one.
        className="flex h-[min(240px,34vh)] min-h-0 min-w-0 shrink flex-col overflow-y-auto"
      >
        {naming && (
          <li className="flex flex-col gap-1 pb-1">
            <Input
              autoFocus
              fieldSize="dialog"
              value={newName}
              placeholder="Untitled folder"
              aria-label="New folder name"
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? "move-new-folder-error" : undefined}
              disabled={creating}
              startAdornment={<FolderPlus aria-hidden className="size-4" />}
              onChange={(e) => {
                setNewName(e.target.value);
                setCreateError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void createFolder();
                }
              }}
            />
            {nameError && (
              <p id="move-new-folder-error" role="alert" className="px-1 text-body-04 text-drive-danger">
                {nameError}
              </p>
            )}
          </li>
        )}
        {shownFolders.map((folder) => {
          // A folder being moved cannot be opened as a destination.
          const moving =
            !otherDrive && (items?.some((i) => i.isFolder && isSameOrInside(folder.path, i.path)) ?? false);
          return (
            <li key={folder.path}>
              <button
                type="button"
                className={rowClassName}
                disabled={moving}
                onClick={() => setPath(folder.path)}
              >
                <Folder aria-hidden className="size-5 shrink-0 text-drive-type-folder" />
                <span className="min-w-0 flex-1 truncate" title={folder.name}>
                  {folder.name}
                </span>
                <ChevronRight className="size-4 shrink-0 text-drive-text-subtle" aria-hidden />
              </button>
            </li>
          );
        })}
        {listing.hasMore && (
          <li>
            <button
              type="button"
              className={cn(rowClassName, "justify-center text-drive-text-muted")}
              onClick={listing.loadMore}
            >
              {listing.isLoadingMore ? "Loading…" : "Show more"}
            </button>
          </li>
        )}
        {couldNotList && !naming && (
          <li role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 text-body-03 text-drive-text-muted">
            Couldn&apos;t load the folders here.
            <Button type="button" variant="secondary" size="compact" onClick={listing.refresh} disabled={listing.isRefreshing}>
              Try again
            </Button>
          </li>
        )}
        {!listing.isLoading && !couldNotList && shownFolders.length === 0 && !naming && (
          <li className="flex flex-1 items-center justify-center text-body-03 text-drive-text-muted">
            {query ? "No folders match" : "No folders here"}
          </li>
        )}
      </ul>

      {/* New folder, and why the current folder cannot take the move, in
          one row so the buttons never shift. */}
      <div className="flex min-h-5 items-center justify-between gap-3">
        {!naming ? (
          <Button
            type="button"
            variant="link"
            size="compact"
            onClick={() => setNewName("")}
            disabled={Boolean(target.readOnlyReason) && !otherDrive}
          >
            <FolderPlus className="size-4" aria-hidden />
            New folder
          </Button>
        ) : (
          <span />
        )}
        <p role="status" className="min-w-0 truncate text-body-04 text-drive-text-muted" title={naming ? undefined : (problem ?? undefined)}>
          {naming ? null : problem}
        </p>
      </div>
    </Dialog>
  );
}
