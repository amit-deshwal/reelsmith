# Agent eval

Replays real briefs from past sessions through the real `claude` CLI (your subscription, no API key), with the app's own
system prompt, skills, tools and rules, and scores what went wrong.

## Director suite

```
node --import tsx server/reelsmith/agentEval/run.mts --cases tune --trials 3 --parallel 10 --variants work
```

| Option | Meaning |
| --- | --- |
| `--cases` | `tune` (iterate on these), `held-out` (check at the end, do not tune on them), `all`, or ids from `cases.json` |
| `--variants` | `work` is this checkout as it stands; any other name is a checkout in `~/.reelsmith/agent-eval/<name>`; `baseline` is needed as the judge |
| `--trials`, `--parallel` | runs per case, runs at once |
| `--full` | go on after the first accepted build (fix round and report) |
| `--fresh` | reload each variant's code for every trial |
| `--effort`, `--model`, `--minutes`, `--label` | passed to the CLI, limit per run, name of the results folder |

To try a change, edit the skill, tool, rule or prompt in the repo and run `--variants work`. Nothing is copied: the eval
loads the checkout's files. To compare two ideas, put one in a second worktree.

**Score** = 60% calls (minus 0.3 for each refused build or tool error) + 40% reel (minus 0.25 for each rule the built plan
breaks). The reel half is judged by the frozen `baseline` checkout's rules, so loosening a rule in `work` earns nothing
there. One exception: `hook-posed` is not counted when every opener it recommends breaks another baseline rule. A run that
builds nothing scores 0. **Clean** means first build accepted and no rule broken. Three trials a case are noisy: read a
difference of a few points as no difference.

**Not covered:** the look of the finished reel. Timeline stills are source frames, and slow-motion, steadied and depth
copies are not made unless `--full`.

## Coding-agent suite

```
node --import tsx server/reelsmith/agentEval/coder.mts --roots work --trials 3 --model claude-opus-5-6
```

Read-only questions about this repo (`coder-cases.json`), run with its CLAUDE.md. It counts outputs that were too large,
zsh glob errors and other failed calls.

## Setup

- `git worktree add --detach ~/.reelsmith/agent-eval/baseline <commit>`, with a `node_modules` symlink to the repo's.
- `~/.reelsmith/agent-eval/worlds.json` names the footage folders (kept out of git).
- Results: `~/.reelsmith/agent-eval/runs/<time>-<label>/`, with every tool call (`*.tools.jsonl`), the CLI's transcript
  (`*.cli.jsonl`) and the system prompt used.
- Analysis answers are cached under `~/.reelsmith/agent-eval`, so only a case's first run is slow.
