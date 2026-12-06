# Cloud runs

A project's Cloud runs setting decides which cloud services a crewmate may hand a task's coding to.
This page owns the setting.
The crewmate's tool reads it, Claude cloud's runner sits behind the tool, and a watch wakes the crewmate once when a run ends.
The Codex Cloud runner is separate work, so a start naming it is refused with what passes.

## The setting

Settings, Projects shows a Cloud runs row on each project, never on the personal workspace: Off, Claude cloud, Codex Cloud or Both.
Off is the default for every project, so a project that never set it keeps every task's coding on the person's own computers.
`CLOUD_RUNS` in `src/shared/cloudRuns.ts` holds the values, `cloudRunsOf` reads a saved value, and `cloudRunsAllow(setting, vendor)` says whether a value lets a crewmate use one service.
A missing or unknown saved value reads Off.

- It is saved in `repos.cloud_runs` and written only by `RepoRegistry.configure` (`inf:repos:configure`'s `cloudRuns`).
- Only Settings and the first mate on the captain's exact words write it; a repository's own settings file never does, and a file naming `cloudRuns` is refused as a grant (`PROJECT_FILE_GRANTS`).
- The first mate sets it through `app_change` project-settings, which words the change as a Before and After like any other project setting.
- The row is a group of radio pills, so it is reached with Tab and changed with the arrow keys (`docs/keyboard.md`).
- Its words are in the catalog in every language (`settingsProjectsCloudRuns*`); the vendors' names stay as written.

## The crewmate's tool

`cloud_run` (`CLOUD_RUN_TOOL` in `src/core/pi/crewmateTaskTools.ts`) has four actions: `start`, `read`, `follow_up` and `stop`.
Every crewmate that is not an unsafe data reader holds it, served by the home only (`HOME_ONLY_TOOLS`): the services' sign-ins, allowance and watch are the home's own.
A start names `runner`, `brief`, `base` (a branch already pushed to GitHub) and `branch` (the result branch the run pushes).
`CloudRuns` in `src/core/orchestrator/cloudRuns.ts` answers each call and hands a passing one to the `CloudRunner` the supervisor holds (`cloudRunner`).

A start and a follow-up are refused by the first fact that fails, each refusal naming what passes:

1. The project does not allow the runner: its Cloud runs setting must read that service or Both.
   A task in no project, and the personal workspace, are refused the same way.
2. The build cannot run that service: the refusal lists the ones it can.
3. The project's origin is not on GitHub (`RepoView.host`), so the run could not read its starting point.
4. The allowance behind the run is spent: the account the runner names has a `no_headroom` cut-off (`AccountServeability.cutOff`), and the refusal says when it resets.

A read and a stop pass whatever the setting now says, so a run can always come home or end.
The brief carries no secrets, and when a task goes to the cloud is the crewmate's judgment, never the host's.

## Claude cloud's runner

`ClaudeRunner` (`src/core/cloud/claudeRunner.ts`) is the `CloudRunner` the home holds (`src/core/cloud/homeCloud.ts`), and only the home: it reads the run and holds the branches.
It runs on the routed account's own Claude sign-in, read the way the quota sensor reads it, and falls back to the first enabled Claude account when the task's account is another provider's.
A start finds or creates the project's routine, named `Infinitary: <project name>`, fires it with the crewmate's brief and the base and result branch, and keeps the run on the task's delivery record with one timeline line carrying the run's link.
A routine found by name is updated to the same body before it is fired, so one made by hand or by an older app gets it too.
The body (`claudeRoutineBody`) holds:

- The account's first environment of the kind that runs in Claude's own cloud, from its environment list; the vendor refuses a routine without one.
  The app makes none, so an account with none is refused with what passes: the person makes one once at claude.ai/code.
- The GitHub repository the project pushes to as the routine's one repository (`pushedGithubRepository`): the project's push address, or its origin when it has none, so a fork whose origin fetches from upstream names the fork.
- No connectors (`clear_mcp_connections`): left out, the vendor attaches every connector the account has to the routine, and each run could reach them.
- Its own prompt, `CLAUDE_ROUTINE_PROMPT`: the vendor hands a fire's text to the run as data, to be followed only when the routine's prompt says so, and the prompt says to follow it.
- The vendor's own list of tools a run may use without asking, and no phone push tool (`CLAUDE_CLOUD_DENIED_TOOLS`), so a run that cannot do the work says why in its last message instead of reaching the person's phone.
- No notices (`notifications` with email and push off): left unset, the vendor pushes each run's end to the person's phone, beside the wake the app gives the crewmate.

A run's name for the crewmate is its session id, which the vendor writes `cse_…`; its page is `claude.ai/code/session_…` with the same rest (`claudeRunPage`).
A follow-up goes through `claude -p --cloud` under the account's own folder.
The vendor has no stop call, so a stop sends a follow-up asking the run to stop and ends the watch, and its answer says so.
Cancel, settle and a stronger-model takeover end every watched run the same way and write a timeline line saying whether it was reached.
The crewmate fetches the result branch and deletes the branches it pushed with its own git.

## The watch

`CloudWatcher` (`src/core/cloud/cloudWatch.ts`) reads each watched run on the supervisor's 60 second check tick with no model turn, as the CI run watch does.
A routine's run keeps the status `active` after its turn is over, so its worker's word decides, read as the vendor's own client reads it: `idle` or `requires_action` ends the run, `running` keeps it working, and an unset worker is a run still being set up (`claudeRunReading`).
A run is bound at 6 hours, then ends as timed out.
A transient answer waits for the next tick, a run the vendor no longer lists ends as gone, and a refused sign-in ends as unreadable.
The end writes one timeline line with the run's link, steers the crewmate once under the inbox name `cloud-run:<session>:<since>:end`, and only then records the end, so a restart between the two never loses or repeats the wake.
While a run is watched the task's posture is working in Claude cloud, so the idle ladder stays quiet, and its Tasks row and card name the place; its crewmate on the center crew animation wears a cloud beside its solid (`docs/crew-orbits.md`, "Cloud mark"), on the phone's scene too.
The card's checks cell reads the run as a watched wait (`TaskWait.url`, set from `CloudRun.url`) and links the run's page, opened through the same handler as a pull request's link.

## The vendor's side

`src/core/cloud/claudeCloudApi.ts` reads Claude's code-session routes on `api.anthropic.com` with the account's own sign-in: it lists the account's environments, lists, makes and updates routines, fires one, lists sessions and reads a session's events.
The environment list is asked for the organization the account's own client saved beside its login, as that client asks it.
The routine list is read five routines a page, following the vendor's cursor and leaving out one-shot routines bound to a session as the vendor's client does, because one routine a person makes on the vendor's site can pass half a megabyte.
A page past 8 MiB, or a search past 100 pages, is refused in words and makes nothing.
An answer that cannot be read (a timeout, the network, or one past its bound) is a transient failure: a start is refused in words, and the watch reads again on the next tick.
A run's log is its newest 50 events, which the vendor sends newest first; `claudeLogLines` gives them oldest first as what the run said, each tool it called and its answer, its setup steps and its result, and leaves out events with no words.
Those routes are not published, so every parser is one function over a vendor answer and the wire format lives in that file alone.
