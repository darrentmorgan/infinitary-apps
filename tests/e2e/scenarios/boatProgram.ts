import type { Scenario } from "../mockProvider";

export const BOAT_PROGRAM_MARKER = "run my boat program";
export const BOAT_PROGRAM_READY = ".boat-program-ready";
export const BOAT_PROGRAM_RELEASE = ".boat-program-release";

/**
 * INA-110 part boat-mark: a real background job whose program file is named boat, so the host's
 * own boat reader finds it under the task, with no boat.dev sign-in or spend. It is a copy of
 * node (a copied /bin/sleep is killed on launch by macOS; the executable itself, not a version
 * manager's shim that picks its tool by its own file name) that ends when its release file arrives,
 * the way `resourceUse` ends its job.
 */
export const boatProgram: Scenario =
  () =>
  ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (
      isFirstmate ||
      !wantsStream ||
      hasToolResults ||
      !latestUserTail.includes(BOAT_PROGRAM_MARKER)
    )
      return undefined;
    const release = JSON.stringify(BOAT_PROGRAM_RELEASE);
    const program = `const fs=require('node:fs');const release=()=>{fs.unwatchFile(${release});console.log('released')};fs.watchFile(${release},{interval:50},(now)=>{if(now.isFile())release()});fs.writeFileSync(${JSON.stringify(BOAT_PROGRAM_READY)},'ready');if(fs.existsSync(${release}))release();console.log('sailing')`;
    return {
      calls: [
        {
          name: "bash",
          args: {
            command: `cp ${JSON.stringify(process.execPath)} ./boat && ./boat -e ${JSON.stringify(program)}`,
            background: true,
          },
        },
      ],
    };
  };
