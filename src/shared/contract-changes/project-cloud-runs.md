Adds an optional `cloudRuns` field to a project (`RepoView`): which cloud services a crewmate may hand a task's coding to, `off`, `claude`, `codex` or `both`.
`inf:repos:configure` takes an optional `cloudRuns` with the same four values.
A home without the change sends no `cloudRuns`, so a view shows no Cloud runs row, as that home never starts a cloud run.
A home without the change reads the patch strictly, so it refuses a view's `cloudRuns` with its reason and changes nothing.
A view without the change ignores `cloudRuns` and shows no row for it.
