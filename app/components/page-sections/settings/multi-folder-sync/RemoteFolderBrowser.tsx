"use client";

import React from "react";
import { ChevronRight } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import { SearchInput } from "@/components/ui";
import { Button } from "@/components/ui/button";
import type { RemoteFolder } from "@/app/lib/types/sync-folder";
import { formatBytes } from "@/lib/utils/formatBytes";
import { cn } from "@/lib/utils";

import RemoteFilesTable, { RemoteFilesTableSkeleton } from "./remote-browser/RemoteFilesTable";
import { useRemoteFolderBrowser } from "./remote-browser/useRemoteFolderBrowser";

interface RemoteFolderBrowserProps {
  open: boolean;
  onClose: () => void;
  folder: RemoteFolder;
  accountId: string;
  /** Remote folders: passes excluded paths to the parent restore flow. */
  onSyncSelected: (folder: RemoteFolder, excludedPaths: string[]) => void;
  /** When true, the folder is already synced locally — apply exclusion patterns directly. */
  isLocal?: boolean;
}

/** A line in the middle of the list's box: nothing here, no match, an error. */
function ListNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-body-03 text-drive-text-muted">
      {children}
    </div>
  );
}

/**
 * Choose what syncs: a drive's files, folder by folder, each ticked or not.
 * For a drive that is only on the server the choice is taken on to the
 * destination step; for one synced here it is saved at once.
 */
export function RemoteFolderBrowser({
  open,
  onClose,
  folder,
  accountId,
  onSyncSelected,
  isLocal = false,
}: RemoteFolderBrowserProps) {
  const browser = useRemoteFolderBrowser({
    open,
    onClose,
    folder,
    accountId,
    onSyncSelected,
    isLocal,
  });
  const {
    isLoading,
    error,
    retry,
    selected,
    selectedCount,
    selectedSize,
    totalCount,
    filter,
    setFilter,
    isApplying,
    currentPath,
    breadcrumbSegments,
    visibleEntries,
  } = browser;

  const crumbClass = (current: boolean) =>
    cn(
      "max-w-[200px] shrink-0 truncate rounded text-body-03 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drive-accent/40",
      current ? "text-drive-text" : "text-drive-text-muted hover:text-drive-text",
    );

  return (
    <Dialog
      open={open}
      onClose={browser.handleClose}
      size="xl"
      title="Choose what syncs"
      subtitle={
        <span className="tabular-nums">
          {selectedCount.toLocaleString("en-US")} of {totalCount.toLocaleString("en-US")} files
          selected
          {selectedSize > 0 && ` (${formatBytes(selectedSize)})`}
        </span>
      }
      footer={
        <>
          <Button
            variant="secondary"
            size="xs"
            onClick={browser.handleClose}
            disabled={isApplying}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="xs"
            onClick={browser.handleSyncSelected}
            disabled={selectedCount === 0 || isApplying}
            loading={isApplying}
          >
            {isLocal ? "Save" : "Continue"}
          </Button>
        </>
      }
    >
      <section className="flex shrink-0 flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread">
        <div className="flex h-11 items-center gap-2 pl-3 pr-2">
          {/* One line whatever the depth: long names are cut, and a path that
              still does not fit scrolls sideways. */}
          <nav
            aria-label="Folder path"
            className="no-scrollbar flex min-w-0 flex-1 select-none items-center gap-1 overflow-x-auto"
          >
            <button
              type="button"
              onClick={() => browser.handleBreadcrumbClick("")}
              className={crumbClass(!currentPath)}
              title={folder.folderName}
            >
              {folder.folderName}
            </button>
            {breadcrumbSegments.map((segment, i) => {
              const isLast = i === breadcrumbSegments.length - 1;
              return (
                <React.Fragment key={segment.path}>
                  <ChevronRight aria-hidden className="size-3.5 shrink-0 text-drive-text-subtle" />
                  <button
                    type="button"
                    onClick={() => !isLast && browser.handleBreadcrumbClick(segment.path)}
                    className={crumbClass(isLast)}
                    title={segment.name}
                  >
                    {segment.name}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
          <SearchInput
            value={filter}
            onChange={setFilter}
            placeholder="Search files"
            className="w-[160px] shrink-0"
          />
          <Button
            variant="secondary"
            size="mini"
            onClick={browser.handleSelectAll}
            disabled={selectedCount === totalCount}
          >
            Select all
          </Button>
          <Button
            variant="secondary"
            size="mini"
            onClick={browser.handleDeselectAll}
            disabled={selectedCount === 0}
          >
            Clear
          </Button>
        </div>

        {/* A fixed height, so the dialog holds still as folders open, a
            search narrows the list and rows load. */}
        <div
          aria-busy={isLoading || undefined}
          className="custom-scrollbar-thin h-[336px] overflow-y-auto rounded-t-lg border-t border-drive-border bg-drive-surface"
        >
          {isLoading ? (
            <RemoteFilesTableSkeleton />
          ) : error ? (
            <ListNote>
              <p role="alert" className="text-drive-text">
                {error}
              </p>
              <Button variant="secondary" size="mini" onClick={retry}>
                Try again
              </Button>
            </ListNote>
          ) : visibleEntries.length === 0 ? (
            <ListNote>
              {filter.trim() ? `Nothing here matches “${filter.trim()}”.` : "This folder is empty."}
            </ListNote>
          ) : (
            <RemoteFilesTable
              entries={visibleEntries}
              selected={selected}
              sorting={browser.sorting}
              onSortingChange={browser.setSorting}
              onToggle={browser.handleToggleNode}
              onEnterFolder={browser.handleEnterFolder}
            />
          )}
        </div>
      </section>
    </Dialog>
  );
}
