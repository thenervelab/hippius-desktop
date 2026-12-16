"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { selectionKey, useFileSelection } from "@/app/contexts/FileSelectionContext";
import useDeleteFile from "@/app/lib/hooks/use-delete-file";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/**
 * Runs a menu's Move to Trash for the drive view it is mounted in: the same
 * delete the selection's own button runs, for the one row, with its Undo.
 * `useDeleteMenuAction` decides when a menu may use it.
 *
 * Each row is a job of its own, so a second row can go while the first is
 * still moving: one hook cannot hold two deletes, and its toast and the rows
 * it brings back would be the wrong one's. Leaving the page does not stop a
 * job that has started.
 */
export default function TrashNowHost() {
  const { trashNowRef, removeFilesFromSelection } = useFileSelection();
  const [jobs, setJobs] = useState<FormattedUserFile[]>([]);

  useEffect(() => {
    const trashNow = (file: FormattedUserFile) => {
      // A ticked row that leaves must not stay in the selection.
      removeFilesFromSelection([file]);
      const key = selectionKey(file);
      setJobs((prev) => (prev.some((f) => selectionKey(f) === key) ? prev : [...prev, file]));
    };
    trashNowRef.current = trashNow;
    return () => {
      if (trashNowRef.current === trashNow) trashNowRef.current = null;
    };
  }, [trashNowRef, removeFilesFromSelection]);

  const finish = useCallback((file: FormattedUserFile) => {
    setJobs((prev) => prev.filter((f) => f !== file));
  }, []);

  return jobs.map((file) => <TrashJob key={selectionKey(file)} file={file} onSettled={finish} />);
}

function TrashJob({
  file,
  onSettled,
}: {
  file: FormattedUserFile;
  onSettled: (file: FormattedUserFile) => void;
}) {
  const files = useMemo(() => [file], [file]);
  const { mutate } = useDeleteFile({ files });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    // On a timer so StrictMode's mount, unmount, mount starts it once, after
    // the last of them is listening for the result.
    const timer = setTimeout(() => {
      started.current = true;
      mutate({ mode: "trash" }, { onSettled: () => onSettled(file) });
    }, 0);
    return () => clearTimeout(timer);
  }, [mutate, file, onSettled]);

  return null;
}
