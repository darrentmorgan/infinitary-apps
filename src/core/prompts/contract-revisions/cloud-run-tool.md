# Cloud runs: the crewmate's cloud_run tool

INA-17's approved plan, part cloud-runs-claude, slice 2, adds the crewmate's typed tool for a cloud run.
The plan's spec says the host "refuses with what passes (project disallows it, allowance spent, base not on GitHub)".

What a crewmate is now told: the `cloud_run` tool's description says how to call it (start, read, follow_up, stop; a start's runner, brief, base and result branch), that the brief carries no secrets, that the app wakes it once when the run ends, and that the host refuses a start with what passes.
When a task goes to the cloud is left to the crewmate's judgment; the host holds only the typed facts.
No runner is behind the tool yet, so a start that passes every refusal answers that the build has no runner.

The first mate's tool surface is unchanged.
A crewmate's fixed context grows by about 150 tokens, the tool's description and parameters.
