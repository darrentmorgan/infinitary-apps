# Cloud runs: a project's setting the first mate may set

INA-17's approved plan, part cloud-runs-claude, slice 1, adds Cloud runs to each project in Settings, Projects: Off (the default), Claude cloud, Codex Cloud or Both.
The plan's spec for the part says the setting is "also settable by the first mate through app_change".

What the first mate is now told: `app_change` project-settings' line names `cloudRuns` (off, claude, codex or both) and says to set it only on the captain's exact words.
The setting changes nothing a crewmate does until the later slices add the tool that reads it.

The fixed context grows by about 50 tokens: the project-settings line is read through `app_state`.
