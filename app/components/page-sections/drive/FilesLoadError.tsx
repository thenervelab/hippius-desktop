import { Button } from "@/components/ui/button";
import { errorMessage, hasUserFacingCopy } from "@/app/lib/utils/errorUtils";

/**
 * A list of files that could not be read: says so, why when that is
 * something the reader can act on, and tries again.
 * Never an empty list, which would say there are no files.
 */
export default function FilesLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 px-4 py-12 text-center"
    >
      <p className="text-body-02 text-drive-text">Couldn&apos;t load your files right now.</p>
      {hasUserFacingCopy(error) && (
        <p className="max-w-md text-body-04 text-drive-text-muted">{errorMessage(error)}</p>
      )}
      <Button variant="secondary" size="mini" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
