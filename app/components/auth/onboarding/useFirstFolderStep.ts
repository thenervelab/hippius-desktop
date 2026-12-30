"use client";

import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

import {
  chooseFirstFolder,
  getFirstFolderLocation,
  getFirstFolderOffer,
  type FirstFolderOffer,
} from "@/app/lib/tauri/firstFolder";
import { isValidationError } from "@/app/lib/utils/dispatchTauriError";
import { errorMessage } from "@/app/lib/utils/errorUtils";

export const FIRST_FOLDER_PICKER_TITLE = "Choose where your Hippius Drive folder goes";

/** What the Sync step of the tour shows about the first folder. */
export interface FirstFolderStep {
  /** The folder offered, or null: not offered (an account with a drive) or not known yet. */
  offer: FirstFolderOffer | null;
  /** The user said Not now. */
  declined: boolean;
  /** Why the last Change or answer was refused, in Rust's words. */
  error: string | null;
  change: () => Promise<void>;
  notNow: () => void;
  useIt: () => void;
  /**
   * Keep the answer as the step is left. False when Rust refused the folder,
   * so the step stays and says why.
   */
  commit: () => Promise<boolean>;
}

/**
 * The tour's Sync step offers a new account its first drive: a Hippius Drive
 * folder, filled in, with Change and Not now. Rust decides who is offered it
 * and where it goes; the drive is made after the unlock password, by
 * `FirstFolderHost`, since a drive cannot upload before it.
 */
export function useFirstFolderStep(): FirstFolderStep {
  const [offer, setOffer] = useState<FirstFolderOffer | null>(null);
  const [declined, setDeclined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getFirstFolderOffer()
      .then((answer) => {
        if (live) setOffer(answer);
      })
      .catch((e) => {
        // No offer is the quiet answer: the empty Overview still offers
        // Sync a folder.
        console.warn("[first folder] not offered:", e);
      });
    return () => {
      live = false;
    };
  }, []);

  const refused = (e: unknown) => {
    setError(
      isValidationError(e) && errorMessage(e).trim()
        ? errorMessage(e)
        : "Couldn't use that folder. Choose another.",
    );
  };

  const change = useCallback(async () => {
    let picked: string | null = null;
    try {
      let defaultPath: string | undefined;
      try {
        const { homeDir } = await import("@tauri-apps/api/path");
        defaultPath = await homeDir();
      } catch {
        // The system picker's own default.
      }
      const answer = await openDialog({
        directory: true,
        multiple: false,
        title: FIRST_FOLDER_PICKER_TITLE,
        defaultPath,
      });
      if (typeof answer === "string") picked = answer;
    } catch (e) {
      console.error("[first folder] picker failed:", e);
      setError("Couldn't open the folder picker. Try again.");
      return;
    }
    if (!picked) return;
    try {
      setOffer(await getFirstFolderLocation(picked));
      setDeclined(false);
      setError(null);
    } catch (e) {
      refused(e);
    }
  }, []);

  const commit = useCallback(async () => {
    if (!offer) return true;
    try {
      await chooseFirstFolder(declined ? null : offer.path);
      setError(null);
      return true;
    } catch (e) {
      if (isValidationError(e)) {
        refused(e);
        return false;
      }
      // Anything else (signed out meanwhile) is not the user's to fix here:
      // the tour goes on and the empty Overview offers Sync a folder.
      console.warn("[first folder] answer not kept:", e);
      return true;
    }
  }, [offer, declined]);

  return {
    offer,
    declined,
    error,
    change,
    notNow: useCallback(() => {
      setDeclined(true);
      setError(null);
    }, []),
    useIt: useCallback(() => setDeclined(false), []),
    commit,
  };
}
