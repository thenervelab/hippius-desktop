"use client";

import { SettingsToggle } from "@/app/components/page-sections/settings/SettingsToggle";

import { CHAT_PREVIEW, CHAT_PREVIEW_NOTE } from "./copy";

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
    <div className="mt-3 flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-grey-30 dark:text-grey-dark-700">
          {CHAT_PREVIEW}
        </span>
        <SettingsToggle
          ariaLabel={CHAT_PREVIEW}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onChange}
        />
      </div>
      <p className="text-xs text-grey-50 dark:text-grey-dark-600">
        {CHAT_PREVIEW_NOTE}
      </p>
    </div>
  );
}
