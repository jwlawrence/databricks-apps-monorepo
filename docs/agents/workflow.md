# Dev workflow

How a feature goes from an idea to a merged pull request in this repo. It is
written for a coding agent and the person working with it ("the owner" below
means that person). The root `CLAUDE.md` points here.

A small change (a bug fix, a copy tweak, a one-file change) skips the workflow:
make the change, and say that is what you are doing. It still goes through a
branch, the pre-merge checks and a pull request, because `main` is protected.

## What you need

- **The engineering skills** from `mattpocock/skills`, installed as the
  `mattpocock-skills` plugin. `docs/agents/issue-tracker.md`,
  `docs/agents/triage-labels.md` and `docs/agents/domain.md` configure them for
  this repo.
- **The `impeccable` skill** (`pbakaus/impeccable`), for work that has a UI.
- **The `ticket-implementer` agent**, in `.claude/agents/ticket-implementer.md`.
- **A reviewer model** for step 6: a stronger model than the one writing the
  code. In Claude Code this is the advisor, set in the person's own settings.
  Where there is none, use a fresh review agent on the strongest model
  available.

If a skill is not installed, say so. Do not improvise a stand-in for it.

The commands written `/mattpocock-skills:...` below can only be started by the
owner. Ask them to run each one; do not call it yourself, and do not report it
as missing.

## The steps

Stop after each step and check with the owner before starting the next. Do not
skip or merge steps unless they ask.

1. **Grill.** The owner runs `/mattpocock-skills:grill-me`, which interviews
   them about the idea until every branch of the decision tree is settled.
   Write no code during this step.
2. **Spec.** The owner runs `/mattpocock-skills:to-spec`, which turns the
   grilling session into a spec and publishes it as a GitHub issue. The spec
   must define its **test seams**: where the code gets tested, at what level
   (unit, integration, end to end), and what each seam has to prove.
3. **Visual design round.** For anything with a UI, use the `impeccable` skill
   to set the visual direction before any tickets are cut, and add the design
   decisions to the spec. Skip this step only for work with no UI, and say
   that you are skipping it.
4. **Tickets.** The owner runs `/mattpocock-skills:to-tickets`, which breaks
   the spec, design decisions included, into tickets (sub-issues of the spec)
   with their blockers listed.
5. **Implement.** The owner runs `/mattpocock-skills:implement-spec`, which
   works through the tickets. Follow [Branching](#branching) and
   [Testing](#testing) below.
6. **Review of the whole branch.** Once every ticket is merged into the spec
   branch, have the reviewer model review the branch's full diff against
   `main` for correctness, security, conformance to the spec, test coverage at
   the seams, and whether `docs/ARCHITECTURE.md` reflects any architectural
   change. Fix what it finds, and review again if the fixes were significant.
7. **Docs.** Update the documentation for everything the spec changed
   ([Documentation](#documentation)).
8. **Pre-merge checks, then the pull request.** Run `pnpm run check`. Open a
   pull request only once it passes. Link the spec in the description, and
   summarize the reviewer's findings and how each was resolved.
9. **External review.** Opening the pull request starts an independent review
   by a model from another vendor (`.github/workflows/codex-review.yml`,
   working from `.github/codex/review.md`). It posts a comment marked
   `<!-- codex-review -->`.
   - Wait for it, then read it with `gh pr view --comments`. If the workflow
     is missing or fails, tell the owner; do not skip the step.
   - Handle every finding: fix it, or reply on the pull request saying why
     not. Fixes go through the pre-merge checks before they are pushed.
   - Bring a finding to the owner if you disagree with it on a judgment call
     (product, design, architecture). Never dismiss a `blocker` or `major`
     without their OK.
   - After pushing fixes for a `blocker` or `major`, add the `re-review` label
     (`gh pr edit --add-label re-review`) to run the review again. Repeat
     until none is open.
   - Finish with a comment on the pull request that lists each finding and
     its resolution. The owner decides when to merge. Once the repo has more
     than one contributor, a merge also needs an approving review from a
     person other than the author; the AI reviews do not count as one.

## Sessions and context

Start a fresh session at each phase boundary: after the spec (when a design
round follows), after the design round, after the tickets, and after the
implementation. At each one:

1. Make sure everything the next phase needs is written down, not only said in
   the chat: the spec, the design decisions, the tickets, branch names, status
   and open questions.
2. Ask the owner to run `/mattpocock-skills:handoff`, which writes a short
   handoff: what was done, where the results live (issue links, branch), and
   the exact next step and skill to run.
3. Stop, and tell the owner to start a fresh session, with the line to paste
   to resume.

The next phase works from what was written down, not from memory of the
earlier conversation. Work in pieces small enough to stay well inside the
context window; if a session is getting long before a natural boundary, say so
and suggest a handoff.

## Who does what

| Role                   | Does                                                 | Default                                    |
| ---------------------- | ---------------------------------------------------- | ------------------------------------------ |
| Main session           | Grilling, spec, design round, tickets, merging, docs | Claude Opus                                |
| Ticket implementation  | One ticket each, in its own worktree                 | `ticket-implementer` agent (Claude Sonnet) |
| Reviewer of the branch | Hard calls while planning, and the review in step 6  | A stronger model, where one is available   |
| External reviewer      | The review in step 9                                 | A model from another vendor, in CI         |

- Do not implement tickets in the main session unless the owner asks.
- If a ticket implementer comes back blocked (an ambiguity, a design question,
  or checks still failing after two attempts), handle that ticket in the main
  session or bring it to the owner. Do not start another implementer on it.

## Branching

- **One branch per spec**, cut from `main`: `spec/<short-name>`.
- **One worktree and one branch per ticket**, cut from the spec branch:
  `spec/<short-name>--<ticket-id>-<slug>`. Not `spec/<short-name>/...`: git
  cannot create a branch under the name of an existing branch. Tickets with no blocker between them
  can run at the same time.
- When a ticket is done and its checks pass, merge it into the spec branch and
  remove its worktree. Cut dependent tickets from the updated spec branch.
- Never commit to `main`. Never push or open a pull request before the review
  in step 6 and a passing `pnpm run check`.

## Testing

- Test seams are decided in the spec, not improvised during implementation.
- Every ticket ships with tests at its seams, written alongside the code
  (test first where the seam allows it). A ticket is not done until its tests
  exist and pass.
- Cover behavior and edge cases at the seam, not implementation details. Do
  not chase a coverage number.
- `pnpm run check` restores unchanged tasks from the task cache. When you are
  relying on a result, for example after a change the cache's inputs may not
  see, run the task with `--force`:
  `pnpm run turbo run test:scripts test:app-folder --force`.

## Checks

- **Pre-commit:** lefthook runs Biome on staged files and re-stages what it
  fixes. Never bypass it with `--no-verify`.
- **Pre-merge:** `pnpm run check` (lint and format, type check, tests, library
  and app builds). CI runs the same command.
- **A change to a shared library** (`packages/*`) needs a changeset in the
  same pull request: `pnpm changeset`, or `pnpm changeset --empty` when no
  release is needed. The first form asks questions in the terminal; an agent
  that cannot answer them writes the file in `.changeset/` by hand, in the
  same format as the ones there.
- Use pnpm only, never npm or yarn.

## Documentation

- Any change to a feature's behavior, setup, configuration or commands is
  reflected in the docs that cover it: `README.md`, `docs/`, the glossaries,
  the ADRs and the spec. For a change outside the full workflow, update the
  docs in the same change.
- `docs/ARCHITECTURE.md` is updated in the same pull request as any change to
  modules or their boundaries, data flow, the data model, external services,
  sign-in or deployment, with a changelog line (date, what changed and why,
  links to the pull request and any ADR). Keep its diagrams at the level of
  routes, services, data and external systems.
- If no doc covers what changed, say so and offer to add one.

## Credentials and the public repo

- An agent never handles a token, key or password, and none is committed or
  printed. The owner sets secrets themself.
- This repo is public. Keep workspace hosts, profile names, user names, app
  URLs and anything specific to an organization out of tracked files, commit
  messages, issues and pull requests.
- Deploying (`deploy:app`, `rollback:app`) is the owner's decision. Run it
  only when they ask, with the profile name they give.
