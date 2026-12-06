import { z } from "zod";
import {
  cloudClipSchema,
  cloudTranscriptSchema,
  cloudVoiceEditSchema,
  cloudVoiceViewSchema,
} from "../cloudVoice";
import type { ChannelDeclaration } from "./common";

/** Dictation through OpenAI (docs/composer.md, "Voice"). */
export const cloudVoiceChannels = {
  "inf:voice:cloud:get": {
    effect: "read",
    surface: "core",
    reach: "views",
    request: z.tuple([]),
    response: cloudVoiceViewSchema,
  },
  "inf:voice:cloud:edit": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([cloudVoiceEditSchema]),
    response: cloudVoiceViewSchema,
  },
  // The key is entered on this computer only, never from a phone.
  "inf:voice:cloud:key": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([z.string().max(400)]),
    response: cloudVoiceViewSchema,
  },
  // The Mac's own local dictation text, tidied with the same index and cleanup.
  "inf:voice:cloud:tidy": {
    effect: "change",
    surface: "core",
    reach: "home",
    request: z.tuple([z.string().max(20_000)]),
    response: z.string(),
  },
  "inf:voice:cloud:transcribe": {
    effect: "change",
    surface: "core",
    reach: "views",
    request: z.tuple([cloudClipSchema]),
    response: cloudTranscriptSchema,
  },
} as const satisfies Record<string, ChannelDeclaration>;
