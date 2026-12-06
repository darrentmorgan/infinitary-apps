# Cloud runs

A project's Cloud runs setting decides which cloud services a crewmate may hand a task's coding to.
This page owns the setting.
The crewmate's tool reads it; the runner behind the tool is separate work, so a start that passes every refusal says the build has no runner yet.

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
