import { Icons } from "@/components/ui";
import SharedState, { SHARED_LIST_CARD } from "@/components/page-sections/shared-drives/SharedState";

/** The server this app talks to does not make share links. */
export default function FeatureUnavailable() {
  return (
    <div className={SHARED_LIST_CARD}>
      <SharedState
        icon={<Icons.Link />}
        title="File sharing unavailable"
        description="This server doesn't support share links."
      />
    </div>
  );
}
