"use client";

import React, { useState, useEffect } from "react";
import * as Checkbox from "@radix-ui/react-checkbox";
import { Check } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useNotificationPreferences } from "@/app/lib/hooks/useNotificationPreferences";
import { notificationCategoryDescription, notificationCategoryLabel } from "@/app/lib/helpers/notificationCategories";
import { useSetAtom } from "jotai";
import {
  refreshEnabledTypesAtom,
  refreshNotificationsAtom,
} from "@/components/page-sections/notifications/notificationStore";

interface NotificationsSettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

const NotificationsSettingsDialog: React.FC<NotificationsSettingsDialogProps> = ({
  open,
  onClose,
}) => {
  const { preferences, savePreferences } = useNotificationPreferences();
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const [isSaving, setIsSaving] = useState(false);
  const refreshEnabledTypes = useSetAtom(refreshEnabledTypesAtom);
  const refreshNotifications = useSetAtom(refreshNotificationsAtom);

  useEffect(() => {
    if (preferences.length > 0) {
      const initial = preferences.reduce(
        (acc, item) => ({ ...acc, [item.id]: item.enabled }),
        {} as Record<string, boolean>
      );
      setCheckedItems(initial);
    }
  }, [preferences]);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const success = await savePreferences(checkedItems);
      if (success) {
        await refreshEnabledTypes();
        await refreshNotifications();
        toast.success("Notification preferences saved");
        onClose();
      } else {
        toast.error("Failed to save notification preferences");
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Notification settings"
      subtitle="Choose which updates you want in your inbox."
      size="lg"
      footer={
        <>
          <Button type="button" variant="plain" size="compact" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="compact"
            onClick={handleSave}
            disabled={isSaving}
          >
            {isSaving ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col divide-y divide-drive-border">
        {preferences.map((item) => (
          <label
            key={item.id}
            htmlFor={item.id}
            className="flex cursor-pointer items-start gap-3 py-3 first:pt-0 last:pb-0"
          >
            <Checkbox.Root
              id={item.id}
              className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border border-drive-text-subtle/80 bg-drive-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 data-[state=checked]:border-drive-accent data-[state=checked]:bg-drive-accent"
              checked={checkedItems[item.id] ?? false}
              onCheckedChange={() =>
                setCheckedItems((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
              }
            >
              <Checkbox.Indicator>
                <Check className="size-2.5 text-drive-on-accent" />
              </Checkbox.Indicator>
            </Checkbox.Root>

            <div className="min-w-0 flex-1">
              <span className="block text-body-03 text-drive-text">
                {notificationCategoryLabel(item.label)}
              </span>
              {notificationCategoryDescription(item.label, item.description) ? (
                <p className="text-body-04 text-drive-text-muted">
                  {notificationCategoryDescription(item.label, item.description)}
                </p>
              ) : null}
            </div>
          </label>
        ))}
      </div>
    </Dialog>
  );
};

export default NotificationsSettingsDialog;
