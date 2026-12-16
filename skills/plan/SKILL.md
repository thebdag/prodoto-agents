---
name: plan
description: Writes the build plan for a Prodoto feature so completely that the build works the first time, then gets it through the seven readiness checks to a person's approval. Use after the PRD, for a small change that needs only a plan, or when the plan has to change during a build.
argument-hint: "[feature]"
---

# Write the plan

The hard thinking happens here, so that building is only doing. The test for a finished plan: someone who never saw this conversation could build each task from `plan.md` alone, and it would work the first time.

**Model and effort:** this stage needs `opus` with `high` effort, or `xhigh` for high-risk work. For a small change, `sonnet` with `medium` is enough. You cannot change your own. If your model is smaller and you have not asked for this feature yet, say so in one line, give the person `/model opus` and `/effort high` (or `xhigh`), and wait until they have switched or told you to go on.

1. **Read** the intent, the spec, `DECISIONS.md` and `LEARNINGS.md`. Each learning is something an earlier plan got wrong. Then read the code itself: every file you expect to change, what calls it, and how it is tested. Do not plan from file names.
2. **Search for what is already there.** For each piece, look for code that does it, or half of it. Work that exists is extended, not written again. Keep the search you ran and what it found.
3. **Cut it into tasks** (`T1`, `T2`, …). Each one leaves the project working, and can be checked by itself.
   - Tasks that change the same file need an order. Better still, make them one task.
   - Put the riskiest guess first, so that a surprise comes early.
4. **Write** `<records>/<feature>/plan.md` from `assets/plan-template.md`.
   - **Files:** every file, with `(new)` after the ones that do not exist. Think of tests, lock files, generated files, migrations, config, translations and docs. A file that is not listed cannot be changed later without a new approval.
   - **Do:** exact steps, with names, signatures, values and messages. No "handle errors properly".
   - **Check:** one command that fails before the task and passes after it. It runs by itself, from the project's top folder, ends by itself, and its exit code is the answer. Put nothing else in backticks on that line: the text in backticks is what gets run.
   - **Already there?:** the search, in backticks, and its result.
   - **Checked against:** one row for each earlier spec, decision and learning that the check lists. Read each one; do not write "no" from the title. In a small plan, one row with the source `all others` can stand for those that have nothing to do with it.
   - **Needs a person:** every account, key, purchase, choice or permission that has to exist first. Open items block the build, so get them answered now.
   - **Real-world proof:** what the person said they will look at. Run the real thing: start the built app, open the made file in its real program, apply the made config. Tests that pass are not this proof. The command has to end by itself with exit code 0. For something that keeps running, such as a server or an app, write a short script in the plan that starts it, tries it and stops it. If only a person can do it, write *by hand:* and the steps, without backticks.
5. **Check** with `mcp__prodoto__check` until all seven pass. Fix the plan, not the wording: each gap it names is something that would have stopped the build. A check that truly does not fit is for the person to waive; tell them why and give them the command.
6. **Try to break it.** Standard and high-risk: run the `prodoto:advocate-adversary` skill with `Gate: plan`. It covers the intent, the spec and the plan together.
7. **Hand over.** In a few lines: what will be built, the number of tasks and files, what the review found, the biggest risk. Then the command: `/prodoto:approve plan <feature>`. Stop there.

## When the plan changes during a build

Change only what the surprise needs. Run the check again. Standard and high-risk: have `prodoto:reconciler` look at the changed plan, on `opus` with `high` effort (`xhigh` for high-risk), with the lines `Feature: <name>` and `Gate: plan` at the start of its text, and write the new fingerprint into `review-plan.md`. Tell the person what changed and why, and give them the approve command again.
