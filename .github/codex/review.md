# Your task

You are an independent senior reviewer giving a second opinion on this pull request. Another AI model (Claude) wrote and already reviewed the code, so look especially for anything it might have missed or rationalized. Review **only the changes in this PR**, using the diff and commit commands above. Read the surrounding code wherever you need context.

## Read first

- `AGENTS.md` / `CLAUDE.md` for the repo's conventions and workflow.
- The spec this PR implements, if the PR description links to it or it's in the repo (`docs/`, spec or ticket files).
- `docs/ARCHITECTURE.md`, `README.md`, and any docs the change touches.

## What to look for, most important first

1. **Correctness:** logic errors, broken edge cases, race conditions, error handling, data loss.
2. **Security:** injection, authn/authz gaps, secrets in code, unsafe handling of user input, SSRF, XSS, overly broad permissions.
3. **Spec conformance:** behavior the spec requires that's missing or wrong, and scope creep beyond the spec.
4. **Tests:** missing or weak tests at the spec's test seams, tests that don't actually assert the behavior, untested edge cases.
5. **Design:** leaky abstractions, needless complexity, duplication that will hurt soon, type-safety holes (`any`, unchecked casts).
6. **Docs and architecture:** behavior, setup, config or env-var changes that aren't reflected in the docs. If the PR changes modules or their boundaries, data flow, the data model, external services, auth or deployment, check that `docs/ARCHITECTURE.md` is updated to match, diagrams and changelog both. Flag drift as `major`.

Skip formatting and lint-style issues. Biome enforces those. Don't pad the review: if something is fine, leave it out.

## Output format (Markdown, posted verbatim as a PR comment)

Start with a one-line verdict: **Approve**, **Approve with suggestions** or **Changes requested**.

Then list the findings, most severe first, each like this:

### [severity] Short title

- **Where:** `path/to/file.ts:123`
- **Problem:** what's wrong and why it matters, with a concrete failure scenario.
- **Suggested fix:** specific and brief.

Severity is one of: `blocker` (must fix before merge), `major` (should fix), `minor` (worth fixing), `question` (needs the author's input).

If you find nothing worth raising, say so in one line after the verdict. Never invent issues to have something to report.
