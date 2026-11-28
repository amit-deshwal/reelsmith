# Reelsmith: notes for coding agents

Reelsmith is a private, personal fork of OpenChatCut (AGPL-3.0). Its goal is an Instagram Reels editor driven by recipes, with optional Claude/Codex chat edits.

- **The backlog is `ROADMAP.md`** ("Features we need to add", items RS-xxx). Work in milestone order (M0 first) unless the user says otherwise. Tick boxes in ROADMAP.md when an item's acceptance check passes. `README.md` is the public showcase and setup guide; keep it short.
- The background spec, schemas and example recipes are in `reelsmith-docs/plan/`. Where the plan and OpenChatCut's existing design differ, follow OpenChatCut unless ROADMAP.md says otherwise.
- The upstream project README is `UPSTREAM_README.md`. The `upstream` remote is https://github.com/0xsline/OpenChatCut.
- Put new code in our own folders (`src/reelsmith/`, `server/reelsmith/`, `shared/reelsmith/`, `recipes/`, `src/agent/skills/reels-*`). Keep edits to upstream files minimal, and log each modified upstream file in `reelsmith-docs/UPSTREAM_PATCHES.md`.
- Node 24.x only (`.nvmrc`). Dev: `npm run desktop:dev` or `npm run dev`. Tests: after an edit run `npm run verify:affected` (suites that import the changed files) or `npm test` (everything except the ~23 render/export suites, ~24 s clean). Before committing a batch of work or pushing, also run `npm run test:render` (those suites, ~75 s); CI runs `npm run test:all`. Runs skip suites that passed with an unchanged import closure (`scripts/verify-cache.mjs`), so a repeat takes seconds; `npm run test:clean` runs both tiers uncached. New logic gets a `*.verify.ts` next to it, following upstream convention.
- Never handle Claude.ai/ChatGPT credentials or tokens. Agents run only through the user's own `claude`/`codex` CLIs, with editor-only tools.
