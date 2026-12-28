"use client";

import ToggleSwitch from "@/components/ui/ToggleSwitch";

import { CHAT_PREVIEW, CHAT_PREVIEW_NOTE } from "./copy";
import SettingRow from "./SettingRow";

/**
 * "Show a preview in chats": with it on, chat apps show a picture of the
 * file when its link is pasted, instead of a generic Hippius card. The
 * picture and the name are readable by the server, which the line under
 * the switch says.
 */
export default function ChatPreviewSwitch({
  checked,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex flex-col">
      <SettingRow label={CHAT_PREVIEW}>
        <ToggleSwitch ariaLabel={CHAT_PREVIEW} checked={checked} disabled={disabled} onChange={onChange} />
      </SettingRow>
      <p className="-mt-1 pb-1 text-body-04 text-drive-text-subtle">{CHAT_PREVIEW_NOTE}</p>
    </div>
  );
}
