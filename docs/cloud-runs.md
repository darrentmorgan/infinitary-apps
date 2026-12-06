# Cloud runs

A project's Cloud runs setting decides which cloud services a crewmate may hand a task's coding to.
This page owns the setting. Nothing reads it yet: a crewmate's tool for starting a run, and the runner behind it, are separate pieces of work.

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
