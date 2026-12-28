import { Icons } from "@/components/ui";
import Panel from "@/components/ui/Panel";
import PanelState from "@/components/ui/PanelState";

/** The server this app talks to does not make share links. */
export default function FeatureUnavailable() {
  return (
    <Panel label="Your links" icon={<Icons.Link />}>
      <PanelState
        icon={<Icons.Link />}
        title="File sharing unavailable"
        description="This server doesn't support share links."
      />
    </Panel>
  );
}
