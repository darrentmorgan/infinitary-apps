A project's batch record adds the optional `repairSet`: one repair set holding a held batch's held versions, members, sent-back list, declared fixes (with bound commit, verified base, approved version, early run and refusal), awaited fix and declared pass.
Older records saved with the scattered fields (`fixes`, `fixHeads`, `fixBases`, `held`, `open.awaits`, `open.trial`, `open.passed`, `line[].fix`) map into `repairSet` on read.
An older side ignores `repairSet` and reads the open batch's hold and members as before.
