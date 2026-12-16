---
name: advocate-adversary
description: Has one agent prove that finished work is right and another prove that it is wrong, a third settle what is true, and a fourth fix it. Use at the review gates of a Prodoto feature, or to check any finished code, document or plan before it is accepted. Not for writing something new or for a tiny edit.
argument-hint: "[feature and gate, or what to review]"
---

# Advocate and adversary

Whoever made the work does not judge it. The advocate and the adversary never see each other's report, and you do not tell them what you think.

## 1. Say what is judged

- **A gate of a Prodoto feature:** the gate is `intent`, `spec`, `plan` or `code`.

| Gate | What is judged | Against |
| :--- | :--- | :--- |
| intent | `intent.md` | what the person asked for, and the facts |
| spec | `spec.md` | `intent.md` and earlier specs |
| plan | `intent.md`, `spec.md` and `plan.md` together | would this build work the first time, from these files alone? |
| code | everything the branch changes | every acceptance criterion, the plan, and the real-world proof |

- **Anything else:** name the files and what they have to meet. If the person did not say, ask.

## 2. Two agents at once

First choose the model and effort, by what a missed mistake would cost, and pass them as `model` and `effort` in the Agent call:

| What is judged | Model | Effort |
| :--- | :--- | :--- |
| A gate of a high-risk feature, or anything that is hard to undo | `opus` | `xhigh` |
| A gate of a standard feature, and most other work | `opus` | `high` |
| Outside a gate: something short that is easy to undo | `sonnet` | `high` |

The advocate and the adversary always get the same model and effort. Otherwise the stronger one wins, and not the one that is right. The reconciler never gets less than they had. If one of them reports that it could not go through everything, start it again one step higher, or split the work. Use `fable` only if the person asks for it.

Start `prodoto:advocate` and `prodoto:adversary` in the same message. Give both the same text. For a gate it has to begin with these two lines, because Prodoto records from them that the review took place:

```
Feature: <folder name>
Gate: <gate>
```

Then: the files to judge, what they have to meet, and the commands they can run. Nothing about what you expect. While the gates are on, reviewers can read, search, and run the project's test command. Once the plan has been approved, they can also run the checks it names, exactly as written there.

## 3. Settle it

Start `prodoto:reconciler` with the same first two lines, what was judged, and both reports in full. It looks at each disputed point itself. It answers with a verdict:

- **pass**: nothing has to change. Notes may be left. Take them along if you are in the file anyway before the last look, and otherwise leave them.
- **fix**: a list of fixes, in order.
- **person**: something only the person can decide, such as living with a risk. Ask them, with the options and what each one means. Write their answer into the document or the review, and give it to the reconciler for its second look.

## 4. Fix it

- Documents: make the fixes yourself.
- Code: give the list to `prodoto:executor`, on `sonnet` with `medium` effort, or `opus` with `high` when a fix is hard, or make small fixes yourself. Run the checks again.
- Make all the fixes first. Then start `prodoto:reconciler` once more, with the same first two lines, the list, and the changed files. It says whether each fix holds. Any change after that needs another look, because the review is for one exact version.

If the second look still says **fix**, go through it one more time. After that, stop and show the person what will not settle. They can decide it, or waive the reviews with `/prodoto:waive review`.

## 5. Write it down

For a gate, call `mcp__prodoto__check` for the fingerprint, and write `<records>/<feature>/review-<gate>.md` from `assets/review-template.md`. Copy the numbers from the reports. For anything else, answer in the chat.

Tell the person in a few lines: what was proven, what was found, what was fixed, and what risk is left. Findings first.
