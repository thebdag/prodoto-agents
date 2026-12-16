---
name: maintain
description: Turns an incident, an error, a number or user feedback into a new intent, and into a learning if an earlier step should have caught it. Use when something is wrong or worth changing after a feature was shipped, or to look back over the results in LEARNINGS.md.
argument-hint: "<what happened>"
---

# After it shipped

Prodoto does not watch live systems. The person brings what happened: an error, a number, a complaint.

1. **Get the facts.** What was seen, when, by whom, since when? Read the logs or numbers they give you. Reproduce it if you can. Keep what is known apart from what is guessed.
2. **Make it safe first.** If people are hurt by it now, say so, and give the undo steps from the feature's `ship.md`. Undoing a live change is the person's to run.
3. **Trace it.** Find the feature, the requirement and the task it belongs to. Was the requirement missing, wrong, or not met?
4. **Write a new intent** with the `prodoto:intent` skill: what happened is the problem, and the source goes with it. A small fix goes straight to the `prodoto:plan` skill. The first task is a check that fails because of this problem.
5. **Learn from it.** Which step should have caught this? Propose a learning with `mcp__prodoto__learn`: what was missed, where, why, and what every later plan does differently.

## Looking back

When asked how things are going, read the results table in `LEARNINGS.md`:

- How many builds worked the first time, and is it getting better?
- What do the ones that did not have in common: the size, the kind of surprise, the files nobody planned for?
- Which learnings have done their work? Name them to the person, who can write `[retired]` behind the title in `LEARNINGS.md`. Later plans then leave them out.

Give numbers from the table only. With fewer than five rows, say that it is too early to tell.
