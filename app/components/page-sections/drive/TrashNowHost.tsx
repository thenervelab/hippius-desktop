"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { selectionKey, useFileSelection } from "@/app/contexts/FileSelectionContext";
import useDeleteFile from "@/app/lib/hooks/use-delete-file";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/**
 * Runs Move to Trash for the drive view it is mounted in, with its Undo: for
 * one row from its menu (`useDeleteMenuAction` decides when), or for all that
 * is picked.
 *
 * Each move is a job of its own, so a second can go while the first is still
 * running: one hook cannot hold two deletes, and its toast and the rows it
 * brings back would be the wrong one's. Leaving the page does not stop a job
 * that has started.
 */
export default function TrashNowHost() {
  const { trashNowRef, removeFilesFromSelection } = useFileSelection();
  const [jobs, setJobs] = useState<FormattedUserFile[][]>([]);

  useEffect(() => {
    const trashNow = (...files: FormattedUserFile[]) => {
      // A picked row that leaves must not stay in the selection.
      removeFilesFromSelection(files);
      setJobs((prev) => {
        const moving = new Set(prev.flat().map(selectionKey));
        const fresh = files.filter((f) => !moving.has(selectionKey(f)));
        return fresh.length > 0 ? [...prev, fresh] : prev;
      });
    };
    trashNowRef.current = trashNow;
    return () => {
      if (trashNowRef.current === trashNow) trashNowRef.current = null;
    };
  }, [trashNowRef, removeFilesFromSelection]);

  const finish = useCallback((files: FormattedUserFile[]) => {
    setJobs((prev) => prev.filter((job) => job !== files));
  }, []);

  // No row is in two jobs, so the first names the job.
  return jobs.map((files) => <TrashJob key={selectionKey(files[0])} files={files} onSettled={finish} />);
}

function TrashJob({
  files,
  onSettled,
}: {
  files: FormattedUserFile[];
  onSettled: (files: FormattedUserFile[]) => void;
}) {
  const { mutate } = useDeleteFile({ files });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    // On a timer so StrictMode's mount, unmount, mount starts it once, after
    // the last of them is listening for the result.
    const timer = setTimeout(() => {
      started.current = true;
      mutate({ mode: "trash" }, { onSettled: () => onSettled(files) });
    }, 0);
    return () => clearTimeout(timer);
  }, [mutate, files, onSettled]);

  return null;
}
