// The icon of each kind of notification, by its stored key.
import { Link2, MessagesSquare } from "lucide-react";

import { Icons } from "@/components/ui";
import { IconComponent } from "@/app/lib/types";

export const iconMap: Record<string, IconComponent> = {
  Credits: Icons.WalletAdd,
  Files: Icons.DocumentText,
  Hippius: Icons.HippiusLogo,
  Chat: MessagesSquare as IconComponent,
  "Link Activity": Link2 as IconComponent,
};
