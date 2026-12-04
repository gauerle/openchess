# Kickoff prompt

Paste the text below as the first message of a new Claude Code session opened in this folder.

---

We're starting the open-source chess opening trainer described in `DIRECTIVES.md` (v1.1) in this folder. Read it in full before doing anything. It is the source of truth: don't reopen the decisions in §3 unless I ask.

Today's goal is **Phase 0 — Foundations** (§13), nothing beyond it:

1. **Set up the repository.**
   - `git init`, an AGPL-3.0 `LICENSE`, a short `README.md` and a `.gitignore`.
   - A pnpm workspace with `packages/core` (TypeScript, Vitest, fast-check) and an empty `apps/web` (React + Vite).
   - A `pipeline/` folder for the Python + DuckDB scripts. Leave it empty apart from a README for now.
2. **Write `CLAUDE.md`.** Keep it short: the stack, commands, folder layout, the "how we work" rules from §14, and a pointer to `DIRECTIVES.md`.
3. **Build the `core` skeleton, test first (`/tdd`):**
   - Position keys as specified in the directives, using chessops.
   - Property tests: normalising a key twice changes nothing, and transposed move orders give the same key.
4. **Load the ECO tree** from lichess-org/chess-openings (CC0) into `core`:
   - Tests that the ~3,865 lines load.
   - Every line resolves to a position key.
   - Transpositions merge into one node.

How to work:
- Start with `/shaping` for Phase 0 only, then `writing-plans` to turn it into steps. Show me the plan before writing code.
- First check that `pnpm`, `duckdb` and `typescript-language-server` are installed. If any are missing, tell me the install command; don't install them yourself.
- Small commits, one per step, on a `phase-0` branch. Run the tests and show me the output before saying a step is done (`verification-before-completion`).
- No AI-generated chess explanations anywhere, ever (principle 3).
- Ask me before any choice the directives don't settle.
