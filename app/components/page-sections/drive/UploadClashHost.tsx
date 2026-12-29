"use client";

import { useEffect, useState } from "react";
import NameClashDialog from "@/components/page-sections/drive/move/NameClashDialog";
import type { Clash, ClashAnswers } from "@/app/lib/drive-move/runMove";
import { setUploadClashAsker } from "@/app/lib/tauri/uploadClashes";

type Request = {
  clashes: Clash[];
  destinationName: string;
  resolve: (answers: ClashAnswers | null) => void;
};

/**
 * The one "Name already used" question for every upload: drops on Overview
 * and on folders, the New menus, the upload dialogs, drives synced here and
 * drives only online. Mounted once in the protected layout; the uploads ask
 * through `resolveUploadClashes`. The same dialog a move asks with, so the
 * words and the buttons are the same everywhere.
 */
export default function UploadClashHost() {
  const [request, setRequest] = useState<Request | null>(null);

  useEffect(() => {
    setUploadClashAsker(
      (clashes, destinationName) =>
        new Promise<ClashAnswers | null>((resolve) => {
          setRequest((previous) => {
            // A second upload asking while one waits: the first is answered
            // as closed (nothing of it uploads) rather than left hanging.
            previous?.resolve(null);
            return { clashes, destinationName, resolve };
          });
        }),
    );
    return () => setUploadClashAsker(null);
  }, []);

  return (
    <NameClashDialog
      request={request}
      layer="gate"
      onDone={(answers) => {
        request?.resolve(answers);
        setRequest(null);
      }}
    />
  );
}
