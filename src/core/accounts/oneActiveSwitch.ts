import { isOneActiveProvider } from "@shared/providers";
import type { ComputerPort } from "../computers/computers";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import { accountKeyOn, accountOnKey } from "../placed/placedAccounts";

/**
 * Make `accountKey` (an account id on the home, or `id@deviceId` on a
 * computer that runs work) the active account of its one-active provider:
 * sets the provider's pin on the computer that holds it, and updates the
 * first mate's seat at its next idle boundary when the seat's model is on
 * that provider on the home computer. Returns true when the account belongs
 * to a one-active provider.
 */
export async function activateOneActiveAccount(deps: {
  accountKey: string;
  port: Pick<ComputerPort, "at">;
  settings: {
    getFirstmateModel(): { provider: string; id: string } | null;
    setFirstmateAccount(accountId: string | null): void;
  };
  firstmate: Pick<FirstmateAgent, "applyAccountSetting">;
}): Promise<boolean> {
  const { deviceId, accountId } = accountOnKey(deps.accountKey);
  const computer = deps.port.at(deviceId);
  const account = computer.signIns.now()?.accounts.find((row) => row.id === accountId);
  if (!account || !isOneActiveProvider(account.providerId)) return false;
  await computer.signIns.set({
    kind: "pin",
    providerId: account.providerId,
    accountId,
  });
  if (
    computer.place === undefined &&
    deps.settings.getFirstmateModel()?.provider === account.providerId
  ) {
    deps.settings.setFirstmateAccount(accountId);
    void deps.firstmate.applyAccountSetting();
  }
  return true;
}

/**
 * Move every started task on `computer` whose bound account belongs to
 * `providerId` (other than `toAccountId`) onto `toAccountId`, queueing any
 * mid-turn task for after its turn ends.
 */
export function switchOneActiveProviderTasks(deps: {
  computer: string | null;
  providerId: string;
  toAccountId: string;
  otherAccounts: ReadonlySet<string>;
  tasks: { listActive(): readonly { id: string; deviceId?: string | null }[] };
  boundAccount: (taskId: string) => string | undefined;
  switchAccount: (
    taskId: string,
    toKey: string,
    options: { queueIfBusy: boolean },
  ) => Promise<unknown>;
}): void {
  const toKey = accountKeyOn(deps.computer, deps.toAccountId);
  for (const record of deps.tasks.listActive()) {
    if ((record.deviceId ?? null) !== deps.computer) continue;
    const bound = deps.boundAccount(record.id);
    if (!bound || !deps.otherAccounts.has(bound)) continue;
    void deps.switchAccount(record.id, toKey, { queueIfBusy: true }).catch(() => undefined);
  }
}
