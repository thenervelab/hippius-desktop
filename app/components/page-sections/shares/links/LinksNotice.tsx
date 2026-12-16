import { AlertCircle } from "lucide-react";

import { Button } from "@/components/ui/button";

/** One line over the list when part of it could not load, with Try again. */
export default function LinksNotice({
  message,
  onRetry,
  testId,
}: {
  message: string;
  onRetry: () => void;
  testId?: string;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className="flex items-center gap-2 rounded-panel border border-drive-danger/30 bg-drive-danger-soft py-2 pl-3 pr-2 text-body-03 text-drive-danger"
    >
      <AlertCircle className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">{message}</p>
      <Button type="button" variant="plain" size="mini" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
