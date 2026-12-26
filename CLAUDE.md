# Reelsmith: notes for coding agents

Reelsmith is a private, personal fork of OpenChatCut (AGPL-3.0). Its goal is an Instagram Reels editor driven by recipes, with optional Claude/Codex chat edits.

- **The backlog is `ROADMAP.md`** ("Features we need to add", items RS-xxx). Work in milestone order (M0 first) unless the user says otherwise. Tick boxes in ROADMAP.md when an item's acceptance check passes. `README.md` is the public showcase and setup guide; keep it short.
- The background spec, schemas and example recipes are in `reelsmith-docs/plan/`. Where the plan and OpenChatCut's existing design differ, follow OpenChatCut unless ROADMAP.md says otherwise.
- The upstream project README is `UPSTREAM_README.md`. The `upstream` remote is https://github.com/0xsline/OpenChatCut.
- Put new code in our own folders (`src/reelsmith/`, `server/reelsmith/`, `shared/reelsmith/`, `recipes/`, `src/agent/skills/reels-*`). Keep edits to upstream files minimal, and log each modified upstream file in `reelsmith-docs/UPSTREAM_PATCHES.md`.
- Node 24.x only (`.nvmrc`). Dev: `npm run desktop:dev` or `npm run dev`.
- **Tests, in steps:** while editing, run the one suite you are working on (`node --import tsx <file>.verify.ts`); once per batch of edits, `npm run verify:affected` (suites that import the changed files, render tier left out) or `npm test` (everything except the render tier); once before committing or pushing, `npm run test:render`. CI runs `npm run test:all`. Both skip suites that passed with an unchanged import closure (`scripts/verify-cache.mjs`); `npm run test:clean` runs both tiers uncached. New logic gets a `*.verify.ts` next to it, following upstream convention.
- **One heavy job at a time (24 GB Mac).** Test runs, the headless render scripts and the local models share a lock (`server/reelsmith/heavyLock.mjs`): a second one prints "waiting for another heavy job" and starts by itself. Let it wait; do not kill the other job, start another copy or set `REELSMITH_HEAVY_HELD` to get past it. A new script that renders or loads a model calls `holdHeavyLock` first. Dev servers and browsers are not covered: run one test server at most, and stop the servers and browsers you started when done.
- **Subagents:** at most two that edit code at once, and only one of them (or the main session) runs tests, servers or renders.
- **Long runs** (director evals, batches of renders): start them with `caffeinate -i`, and tell the user to keep the Mac plugged in with the lid open.
- Never handle Claude.ai/ChatGPT credentials or tokens. Agents run only through the user's own `claude`/`codex` CLIs, with editor-only tools.
