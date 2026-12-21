<!--
Title: Conventional Commits, for example `feat(ai): ...`, `fix(backend): ...`, `docs: ...`.
One concern per pull request. Aim for under 400 changed lines; above 1 000 the size check fails.
Open as a draft until the checks are green.
-->

## What changed and why

<!-- What this does, and the reason for it. A reviewer should not need to read the code to know. -->

## Ticket

<!-- The work item or issue, for example AI-13, or a link. -->

## How to test

<!-- Exact steps: commands to run and what to expect. -->

1.

## Context

<!-- Decisions taken, alternatives left out, anything not obvious. What is NOT in this pull request. -->

## Proof

<!-- For a change of behaviour: logs, test output or screenshots. -->

## Checklist

- [ ] Tests added or updated, and I saw a new test fail before it passed
- [ ] Documentation updated where behaviour, commands or configuration changed
- [ ] No secrets, keys, tokens or personal data in the diff, the logs or the screenshots
- [ ] Lockfile, recorded fixtures and datasets are in their own commit
- [ ] The contract (`backend/packages/shared/src/ai-contract.ts` and `backend/docs/ai-contract.md`) is unchanged, or both files changed together and the other side agreed

<!--
Reviewers: start each comment with `blocking:`, `suggestion:`, `nitpick:` or `question:`.
-->
