---
name: next
description: Does the next step for a feature, from idea to merged code. Use when the person wants to build, change or fix something in a project that uses Prodoto, asks what comes next, or says "go on" during a Prodoto feature. Also use when the Prodoto lock refuses a change.
argument-hint: "[feature or idea]"
---

# The next step

Do one step well, say what comes after it, and stop where a person has to decide.

1. Call `mcp__prodoto__check` (with the feature's folder name, if the person named one).
   - It says Prodoto is not set up: run the `prodoto:setup` skill, then come back here.
2. Decide which feature this is about.
   - The request fits a feature that exists: go on with that one.
   - It is something new: pick a short folder name (`csv-export`) and a size from the table, and start at step 3. Say the name and the size in one line. The person can change both.
3. Do what the answer's **Next** line says, with the skill for that stage:

| Stage | Skill | It ends when |
| :--- | :--- | :--- |
| Intent | `prodoto:intent` | `intent.md` says what is wanted and why |
| PRD | `prodoto:prd` | `spec.md` has requirements that can each pass or fail |
| Plan | `prodoto:plan` | all seven checks pass, the review is done, and a person has approved |
| Build | `prodoto:build` | every task's check has passed |
| Verify | `prodoto:verify` | every check passed on the finished code, and a person has approved the release |
| Ship | `prodoto:ship` | the pull request is merged |

A small change starts at Plan: its requirements go in `plan.md`.

4. Keep going through the stages in the same turn until something needs the person: a question only they can answer, an approval, or a stop. Then stop, and give them the exact command to type.

## Sizes

| Size | When | What it adds |
| :--- | :--- | :--- |
| small | One behaviour, a few files, easy to undo, and none of the high-risk topics | `plan.md` only, no review agents |
| standard | Everything else | Intent, PRD and plan; the advocate and adversary look at the plan and at the finished code |
| high-risk | Touches sign-in, permissions, money, personal data, deleting or migrating data, a public API, or infrastructure; or is hard to undo | The advocate and adversary look at the intent, the PRD, the plan and the code |

The size is written as `size:` at the top of `intent.md` and `plan.md`: `small`, `standard` or `high-risk`. If the two differ, the larger one counts. When two sizes fit, take the larger one and say why. The person sees the size again when they approve.

## Model and effort

Every stage and every agent has to run on a model and an effort level that fit the work. Too little in the plan comes back as a failed build. Too much on simple work is wasted.

| Work | Model | Effort |
| :--- | :--- | :--- |
| Intent, PRD and plan of a standard feature | `opus` | `high` |
| The same for a high-risk one | `opus` | `xhigh` |
| A small change, and everything after the plan is approved | `sonnet` or larger | `medium` |

- **Your own session:** you cannot change your model or effort; the person can. Before the first stage in the table, compare. If your model is smaller, say so in one line, give them `/model opus` and `/effort high` (or what the table says), and wait until they have switched or told you to go on. Ask once for each feature. You may not be able to see your effort level: then name the one that fits, and go on.
- **Agents:** you choose for each one, when you start it. The `prodoto:build` and `prodoto:advocate-adversary` skills say how.
- A larger model than the table says is fine. Do not ask the person to go down.

## How to talk

- Short, in plain words. Explain a technical term the first time you use it.
- Say what you found, what it means for them, and what they do next. Leave out what you did along the way.
- Approving, waiving and deploying are the person's. Never ask them to turn the gates off so that you can go on.
