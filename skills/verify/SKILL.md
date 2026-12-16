---
name: verify
description: Proves that a finished Prodoto feature works - every check run again on the final code, the real thing tried, and the code reviewed by an advocate and an adversary - then hands it to a person for release approval. Use when all tasks are built.
argument-hint: "[feature]"
---

# Verify the result

A check that passed before the last change proves nothing about the code as it is now. Not knowing is not passing.

1. Commit everything. The release approval is for exactly this code.
2. Call `mcp__prodoto__check`. It lists every check and whether it has passed on the code as it stands.
3. Run each one that has not, exactly as written, one at a time.
4. Do the **Real-world proof** and look at what comes out, with your own eyes: open the file, read the output, take a screenshot. Compare it with **Pass when** and with the intent. An exit code of 0 with the wrong result is a failure.
   - `by hand:` is for the person. Give them the steps, ready to follow.
5. Go through the acceptance criteria one by one, and note what shows that each one holds.
6. Standard and high-risk: run the `prodoto:advocate-adversary` skill with `Gate: code`.
7. Anything that had to be fixed changed the code. Commit, and start again at step 2. For the review, only the reconciler has to look again.
8. Hand over: what works now, what the review found and what came of it, and what is still a risk. If something failed, say so first. Then the command: `/prodoto:approve release <feature>`. Stop there.

A fix that needs a file outside the plan is a surprise. The `prodoto:build` skill says what to do.
