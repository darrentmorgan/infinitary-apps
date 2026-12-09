import type { FrameRead } from "@shared/plugins/bridge";
import { createContext } from "react";

/**
 * Where a card's body sends a long text box's whole text to be read
 * (docs/card-authoring.md, "Long text"; `TextReader`). The stage offers it
 * to every card it draws, as it offers a part full screen (`./expandPart`),
 * because a frame hears once, as it is born, that it may ask. A body with
 * no stage around it - a record, a past card - has none: its boxes keep
 * their scrollbar and grow with no room.
 */
export const ReadTextContext = createContext<
  ((read: FrameRead, opener: HTMLIFrameElement | null) => void) | null
>(null);
