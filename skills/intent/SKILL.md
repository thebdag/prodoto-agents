---
name: intent
description: Turns an idea, a complaint or an incident into a one-page intent - the problem, the wanted outcome, who it touches, and the limits - before any requirements are written. Use at the start of a standard or high-risk feature.
argument-hint: "<the idea>"
---

# Write the intent

The intent is what everything later is judged against. If it is wrong, a perfect build is still wrong.

**Model and effort:** this stage needs `opus` with `high` effort, or `xhigh` for high-risk work. You cannot change your own. If your model is smaller and you have not asked for this feature yet, say so in one line, give the person `/model opus` and `/effort high` (or `xhigh`), and wait until they have switched or told you to go on.

1. Look first. Read the code, the docs, the decisions (`DECISIONS.md`) and the learnings (`LEARNINGS.md`) in the records folder that touch this. Never ask for something you can look up.
2. Ask what only the person knows, two to four questions at a time, each with the answer you recommend. Word them so that "yes" takes your recommendation. Questions that depend on an answer wait for the next round. Stop asking when nothing important is a guess. Always settle:
   - whose problem this is, and what happens today because of it;
   - what will be true when it is solved, as something one can see or count;
   - **what the person will look at to judge it**: the app on a phone, a file opened in its real program, a command's output. The plan's real-world proof comes from this answer;
   - what must not change, and what is left out on purpose.
3. Write `<records>/<feature>/intent.md` from `assets/intent-template.md`. One page. Facts carry their source; what nobody knows is an open question, never a guess.
4. High-risk: run the `prodoto:advocate-adversary` skill with `Gate: intent`.
5. Go on with the `prodoto:prd` skill.
