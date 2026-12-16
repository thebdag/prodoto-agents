---
name: build
description: Builds an approved Prodoto plan task by task, with each task's check recorded as proof. Use once a person has approved the plan. Not for writing or changing the plan.
argument-hint: "[feature]"
---

# Build the plan

The plan has been thought through, reviewed and approved. Follow it.

1. Call `mcp__prodoto__check`. The code has to be open. If it is locked, do what its **Next** line says.
2. Work on a fresh branch, made from the default branch for this feature. Commit the records first. Anything else on the branch that no plan names holds up the release.
3. Take the tasks in the order their **Depends on** lines give. For each one:
   1. Read the task and the requirements it covers.
   2. Write the check or the test first where that makes sense, and see it fail for the right reason. That first failure does not count as a try.
   3. Do the steps. Change only the files the task names.
   4. Run the task's **Check** exactly as written, on its own. Prodoto records the result. With `| tail` or `&& …` around it, it is not recorded.
   5. Commit, with the task and requirement IDs in the message: `T1: add the CSV exporter (REQ-001)`.
4. Tasks that do not depend on each other can go to `prodoto:executor` agents at the same time. Give each one its whole task, the requirements it covers, and this rule: anything unexpected is reported, not worked around.
5. When every task's check has passed, go on with the `prodoto:verify` skill.

## Surprises

A surprise is anything the plan did not say: a function that works differently, a missing package, a better idea, a file that also needs a change.

- Report each one with `mcp__prodoto__surprise`, and tell the person in your next message. Also the small ones.
- Small, and inside the planned files: `needs` is `nothing`. Go on.
- It needs a new file, a new requirement or a risk decision: say which. The code locks. Stop, explain it, and change the plan with the `prodoto:plan` skill.
- The same check failed three times: work stops by itself. Say what you tried and what each try showed. Do not try a fourth way.

## Never

- Make a check pass by weakening it: deleting or skipping a test, loosening a value, catching the error.
- Change a file outside the plan through a script or another tool.
- Add something the plan does not ask for, however useful.
