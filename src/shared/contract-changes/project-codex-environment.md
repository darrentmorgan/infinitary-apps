Adds an optional `codexEnvironment` field to a project (`RepoView`): the id of the project's Codex Cloud environment.
`inf:repos:configure` takes an optional `codexEnvironment`, a string, or null to clear it.
A home without the change sends no `codexEnvironment`, so a view shows none, as that home starts no Codex Cloud run.
A home without the change reads the patch strictly, so it refuses a view's `codexEnvironment` with its reason and changes nothing.
A view without the change ignores `codexEnvironment`.
