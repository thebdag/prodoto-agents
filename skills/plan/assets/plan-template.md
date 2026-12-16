---
feature: [folder-name]
size: standard # small, standard or high-risk; the same as in intent.md
created: [YYYY-MM-DD]
---

# Plan: [Name of the feature]

## In short
[Two or three sentences: what will be built, and how.]

<!-- Only for a small change, which has no spec.md. Delete this section otherwise. -->
## Requirements
- **REQ-001** [MUST]: The [actor] MUST [what one can observe] when [condition].
  - *Acceptance Criteria*: Given [state], when [event], then [result with an exact value].

## Tasks

### T1: [What this task adds]
- **Covers:** REQ-001
- **Files:** `path/to/new-file` (new), `path/to/changed-file`, `path/to/its-test` (new)
- **Depends on:** none
- **Do:**
  1. [Exact step, with names and values.]
  2. [Next step.]
- **Check:** `[one command that fails before this task and passes after it]`
- **Already there?:** `[the search]` found [what it found].

### T2: [What this task adds]
- **Covers:** REQ-001
- **Files:** `path/to/file`
- **Depends on:** T1
- **Do:**
  1. [Exact step.]
- **Check:** `[command]`
- **Already there?:** `[the search]` found [what it found].

## Checked against

| Source | Overlap | Conflict? | Resolution |
| :--- | :--- | :--- | :--- |
| [feature, spec, DEC-001 or L-001] | [what both touch, or "nothing"] | no | |
| [another one] | [what both touch] | yes | [how it was settled, and by whom] |

## Needs a person
none

## Risks
- [What could go wrong, how one would notice, and what to do then.]

## Real-world proof
<!-- One command that ends by itself, and nothing else in backticks. Or, without backticks: by hand: and the steps. -->
- **Run:** `[the real thing the person will look at]`
- **Pass when:** [what one sees when it is right]

## How to undo it
[The steps that put things back.]
