"use client";

import { useId } from "react";
import { useAtomValue } from "jotai";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { driveTrashEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { useSkipTrash } from "@/app/lib/trash/deleteMode";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { SettingGroup, SettingRow } from "./SettingRow";

const TITLE = "Skip Trash when deleting";

/**
 * "Skip Trash when deleting", per account, off by default. On, Delete in
 * the account's own drives removes items for good and always asks first,
 * and Rust has the sync engine delete for good what is deleted in those
 * drives' folders too (`set_skip_trash`). Drives shared with the account
 * keep Trash. Shown only while the server keeps a Trash (`drive_trash`).
 */
export default function SkipTrashSetting() {
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  const { skipTrash, loaded, setSkipTrash } = useSkipTrash();
  const descriptionId = useId();
  if (!trashEnabled) return null;
  return (
    <SettingGroup label="Trash" icon={<Trash2 aria-hidden strokeWidth={1.5} />}>
      <SettingRow
        title={TITLE}
        description="Items you delete from your own drives are removed for good."
        descriptionId={descriptionId}
        control={
          <ToggleSwitch
            ariaLabel={TITLE}
            ariaDescribedBy={descriptionId}
            checked={skipTrash}
            disabled={!loaded}
            onChange={(value) =>
              void setSkipTrash(value).catch((err) => toast.error(errorMessage(err) || "Couldn't save that."))
            }
          />
        }
      />
    </SettingGroup>
  );
}
