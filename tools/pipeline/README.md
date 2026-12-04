# Pipeline

Offline Python + DuckDB scripts that build the data bundles from Lichess's published CC0 datasets (`DIRECTIVES.md` §9): move frequencies per rating band and time control, joined to engine evaluations, written as compressed SQLite bundles for the app.

Position keys must follow the same rules as `packages/core` (`DIRECTIVES.md` §4.1); the shared golden cases are in `fixtures/position-keys.json`.

Empty until Phase 1.
