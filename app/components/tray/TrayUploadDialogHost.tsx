"use client";

import { useCallback, useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { useCreditCheck } from "@/app/lib/hooks/useCreditCheck";
import { TRAY_OPEN_UPLOAD_EVENT } from "@/app/lib/tray/trayDrop";
import { OPEN_UPLOAD_DIALOG_EVENT, requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";

/**
 * Starts an upload of files over whatever page the main window shows, when
 * the tray popover's Upload tile is pressed (`TRAY_OPEN_UPLOAD_EVENT`) or the
 * main window asks for one (`OPEN_UPLOAD_DIALOG_EVENT`: the New menus outside
 * a drive folder, the empty states, the gift). Room to upload first (the plan
 * dialog explains a refusal), then the upload picker (`OsDropHost`): every
 * drive this account can add to, online or synced here, and a folder in it.
 * No folder needs to be synced on this computer. The popover is a separate,
 * provider-free webview, so it cannot open a main-window dialog itself.
 * Mounted once in the protected layout.
 */
export default function TrayUploadDialogHost() {
  const { requireUploadRoom } = useCreditCheck();

  const request = useCallback(async () => {
    if (!(await requireUploadRoom("file-upload"))) return;
    requestUploadPicker("files");
  }, [requireUploadRoom]);

  // Registered once; the latest gate is read through a ref so a change in it
  // never re-subscribes (an event sent meanwhile would be lost).
  const requestRef = useRef(request);
  requestRef.current = request;
  useEffect(() => {
    const unlisten = listen(TRAY_OPEN_UPLOAD_EVENT, () => {
      void requestRef.current();
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
  useEffect(() => {
    const onRequest = () => void requestRef.current();
    window.addEventListener(OPEN_UPLOAD_DIALOG_EVENT, onRequest);
    return () => window.removeEventListener(OPEN_UPLOAD_DIALOG_EVENT, onRequest);
  }, []);

  return null;
}
