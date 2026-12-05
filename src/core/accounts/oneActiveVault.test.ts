import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { AccountVault } from "../pi/accountVault";
import type { AuthInteractionBridge } from "../pi/piAuth";
import type { AccountBackend } from "./accountBackend";

function fakeAntigravityBackend(): AccountBackend {
  return {
    id: "antigravity",
    authTypes: () => ["oauth"],
    login: async () => {},
    logout: async () => undefined,
    status: async () => ({ connected: true }),
    health: async () => ({ state: "healthy" }),
    runtimeFor: async () => {
      throw new Error("unused");
    },
    binding: () => ({ via: "antigravity-login" }),
  };
}

const bridge = (): AuthInteractionBridge => ({
  notify: () => {},
  prompt: async () => "",
  openExternal: async () => {},
});

// INF-9071 part 1: the first account connected for a one-active provider becomes
// active by itself (the only time the app picks one); pausing or removing the
// active account leaves none active.
describe("AccountVault one-active lifecycle (INF-9071 part 1)", () => {
  it("activates the first connected one-active account by itself and clears on pause or remove", async () => {
    const paths = appPathsFor(scratchDir("infinitary-one-active-vault-"));
    const vault = AccountVault.create(paths, {
      backends: [fakeAntigravityBackend()],
    });

    const first = await vault.add(ANTIGRAVITY_PROVIDER_ID, "oauth", bridge());
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBe(first.id);

    vault.setEnabled(first.id, false);
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBeUndefined();

    vault.setEnabled(first.id, true);
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBeUndefined();

    vault.setPin(ANTIGRAVITY_PROVIDER_ID, first.id);
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBe(first.id);

    await vault.remove(first.id);
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBeUndefined();
  });

  it("leaves none active when the active account is paused or removed with a sibling present", async () => {
    const paths = appPathsFor(scratchDir("infinitary-one-active-two-"));
    mkdirSync(paths.accountsDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(paths.accountsDir, "registry.json"),
      JSON.stringify({
        version: 1,
        accounts: [
          {
            id: "acct_ag1",
            providerId: ANTIGRAVITY_PROVIDER_ID,
            kind: "subscription_oauth",
            label: "Personal",
            enabled: true,
            createdAt: 1000,
          },
          {
            id: "acct_ag2",
            providerId: ANTIGRAVITY_PROVIDER_ID,
            kind: "subscription_oauth",
            label: "Work",
            enabled: true,
            createdAt: 2000,
          },
        ],
        pins: { [ANTIGRAVITY_PROVIDER_ID]: "acct_ag1" },
      }),
      { mode: 0o600 },
    );

    const vault = AccountVault.create(paths, {
      backends: [fakeAntigravityBackend()],
    });
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBe("acct_ag1");

    // Pausing the active account leaves none active (never auto-switches to Work).
    vault.setEnabled("acct_ag1", false);
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBeUndefined();

    // Captain explicitly activates Work; removing Work also leaves none active.
    vault.setPin(ANTIGRAVITY_PROVIDER_ID, "acct_ag2");
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBe("acct_ag2");
    await vault.remove("acct_ag2");
    expect(vault.pinnedAccount(ANTIGRAVITY_PROVIDER_ID)).toBeUndefined();
  });
});
