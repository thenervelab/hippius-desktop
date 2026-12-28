import { extendTailwindMerge } from "tailwind-merge";
import { type ClassValue, clsx } from "clsx";

import { Z_LAYERS } from "../z-layers";

/**
 * The Drive type sizes, z-index layers, shadows and radii from
 * tailwind.config.ts. tailwind-merge does not read the config, so without
 * this it takes `text-body-03` for a colour and drops it beside any
 * `text-drive-*` colour in the same `cn()` call, keeps `z-float` beside a
 * caller's `z-raised`, and reads `shadow-raised` as a shadow colour.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        {
          text: [
            "title",
            "body-02",
            "body-03",
            "body-04",
            "cell",
            "mono-label",
            "mono-stat",
            "mono-group",
          ],
        },
      ],
      z: [{ z: [...Z_LAYERS] }],
      shadow: [
        {
          shadow: [
            "bevel",
            "inset-bevel",
            "raised",
            "raised-bevel",
            "bevel-both",
            "button",
            "overlay",
            "popover",
            "popover-strong",
            "confirm",
          ],
        },
      ],
      rounded: [{ rounded: ["chip", "field", "panel", "card"] }],
    },
  },
});

export default function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
