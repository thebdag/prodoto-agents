# Learnings

What using Prodoto has taught us about Prodoto. Each learning names the part of the plugin that
answers it. To propose one, open an issue with the same five lines. No project names, please.

## Results

Filled in from builds whose owners chose to share their row. Nothing is sent by the plugin.

| Date | Version | Size | Worked first time | Failed checks | Surprises | Unplanned files | Review: found / fixed | Waivers |
| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: |

## Learnings

The first eight come from work done before the plugin was written. They are why the checks are what they are.
The ones after that come from testing the plugin.

### L-001: Passing tests are not a working product

- **What was missed:** A generator's whole test suite passed. The files it made were refused by the tool they were made for. Another time, an app passed every automated check and crashed each time it was opened.
- **Step that should have caught it:** Readiness check 7, the real-world proof.
- **Why:** The tests looked at the code from the inside. Nobody ran the real thing.
- **How to apply:** The plan names the real thing the person gets, and it is run on the final code before release.

### L-002: A tidy document can still describe an impossible order

- **What was missed:** A PRD passed its wording check, and held two requirements that each waited for the other.
- **Step that should have caught it:** Readiness check 3.
- **Why:** The check looked at sentences, not at what depends on what.
- **How to apply:** Loops, unknown tasks and two tasks that change one file without an order are found by code, not by reading.

### L-003: New plans break old promises

- **What was missed:** A PRD asked for what an earlier one had ruled out on purpose.
- **Step that should have caught it:** Readiness check 4.
- **Why:** Nobody is able to remember every earlier document.
- **How to apply:** The plan answers for every earlier spec, decision and learning, one row each.

### L-004: The same number for two decisions

- **What was missed:** Two branches gave the same ID to different decisions, and both were merged.
- **Step that should have caught it:** Readiness check 4.
- **Why:** Each branch was right by itself.
- **How to apply:** Double IDs are found by code. An ID is never used again, also not after it was withdrawn.

### L-005: Work that was already done

- **What was missed:** In a long list of open tickets, some had been finished for months.
- **Step that should have caught it:** Readiness check 6.
- **Why:** The list was trusted more than the code.
- **How to apply:** Each task shows the search that was run, and a file marked (new) must not exist.

### L-006: "Ready" while waiting for a person

- **What was missed:** Tasks were marked as ready, and then stood still because someone had to decide or buy something.
- **Step that should have caught it:** Readiness check 5.
- **Why:** Only other tasks counted as a blocker.
- **How to apply:** The plan has a "Needs a person" section, and every item in it is settled before the build.

### L-007: A check that was green yesterday

- **What was missed:** A result from before the last change was shown as proof.
- **Step that should have caught it:** Verify.
- **Why:** A result was not tied to the code it was about.
- **How to apply:** Every recorded result carries a fingerprint of the code. Change the code, and the result no longer counts.

### L-008: A check whose exit code was hidden

- **What was missed:** A failing test run looked like a pass, because its output went through another command.
- **Step that should have caught it:** Build.
- **Why:** The shell reports the last command's result, not the test's.
- **How to apply:** Only a check that runs on its own is recorded as passed.

### L-009: A command line that changes what it is checked against

- **What was missed:** `git switch main && git merge feature` was checked as if it ran on the feature branch, and the merge went through without an approval.
- **Step that should have caught it:** The release gate.
- **Why:** The gate looked at git once, before the first command of the line had run.
- **How to apply:** Commands on one line are followed in order. Where the outcome cannot be told beforehand, the command has to run on its own.

### L-010: A person's work taken for a stray change

- **What was missed:** A file that the person saved while a command ran looked like a change by that command, and Claude was told to put it back.
- **Step that should have caught it:** Build.
- **Why:** The plugin sees that a file changed, not who changed it.
- **How to apply:** Putting back a file outside the plan needs a yes from the person.

### L-011: A review that never ends

- **What was missed:** In a trial, the plan of a small export feature was reviewed four times. The last two rounds were about one line on how to undo it.
- **Step that should have caught it:** The review.
- **Why:** Nothing said how bad a point has to be before it holds up the work.
- **How to apply:** A defect stops the build, gives a wrong result, misses a requirement or lets a bad check pass. Everything else is a note.
