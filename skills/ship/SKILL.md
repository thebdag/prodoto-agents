---
name: ship
description: Opens and merges the pull request for a Prodoto feature whose release a person has approved, and hands the deploy to the person. Use after the release approval.
argument-hint: "[feature]"
---

# Ship it

The person approved one exact state of the code. Only that can be merged.

1. Call `mcp__prodoto__check`. The stage has to be Ship.
2. Write `<records>/<feature>/ship.md` from `assets/ship-template.md`. It is also the text of the pull request. Commit the records. That does not change the approved code.
3. Push the branch and open the pull request with `gh pr create --body-file <records>/<feature>/ship.md`. Follow the project's own rules on what a pull request holds and how it looks.
4. Wait for the project's own checks.
   - A check failed for a reason outside the code, such as a lost connection: run it again with `gh run rerun <id>`.
   - The default branch moved on: merge it into the feature branch. A merge without conflicts needs no new approval. With conflicts, the code has to change.

   If the code has to change:
   - Tell the person why. Change the plan if the plan has to change.
   - They type `/prodoto:approve plan <feature>`, which opens the code again. Then build and verify as before, and they approve the release again.
5. Ask the person whether to merge now, unless they have already said so. Merge with `gh pr merge <number> --squash`, or `--merge` or `--rebase` if that is how the project does it. Run it on its own, without `--auto`.
6. Switch to the default branch and pull. Change the first line of `ship.md` to `<!-- state: merged -->`, commit the records there, and push. Records alone need no approval. If the default branch is protected, open a small pull request with them.
7. **The deploy is the person's.** Give them the exact commands from `ship.md`, what they will see when it worked, and how to undo it. The same goes for a tag or a release.
8. **Look back.** What did this build show that an earlier step should have caught? Propose it with `mcp__prodoto__learn`, one learning at a time, and only what would change a later plan. Often there is nothing, and that is fine.
