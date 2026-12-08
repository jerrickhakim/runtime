# NodeFS tree timing probe

Times `NodeFS.collectTree` (the walk), `JSONEncoder` and the whole `tree` answer for one folder, five times, and with
`DUMP=<prefix>` writes the `tree`, `tree-light`, `sources` and `list` answers for comparing two builds (compare them
parsed: `JSONEncoder` orders keys differently from one process to the next).

    swiftc -O -o /tmp/probe Sources/NodeFS/NodeFS.swift experiments/nodefs-tree/main.swift
    /tmp/probe "$PWD/apps/demo/examples/next-app" /node_modules/next

For the old build, compile `git show <commit>:Sources/NodeFS/NodeFS.swift` the same way.
