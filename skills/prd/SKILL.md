---
name: prd
description: Writes a Product Requirements Document with requirements that can each pass or fail (RFC 2119 - MUST, SHOULD, MAY), after a short interview that settles what is unclear. Use for a PRD, a product or feature spec, or the PRD stage of a Prodoto feature. Not for code, quick bug fixes or brainstorm notes.
argument-hint: "[feature]"
---

# Write the PRD

A PRD says what the product does and how anyone can tell. It does not say how the code is built.

**Model and effort:** this stage needs `opus` with `high` effort, or `xhigh` for high-risk work. You cannot change your own. If your model is smaller and you have not asked for this feature yet, say so in one line, give the person `/model opus` and `/effort high` (or `xhigh`), and wait until they have switched or told you to go on.

1. **Read.** `references/requirements-guide.md` holds the wording rules and the interview. Read the feature's `intent.md`, the code it touches, earlier specs, `DECISIONS.md` and `LEARNINGS.md`.
2. **Interview.** Go through the five topics in the guide: problem and measures, scope, behaviour, quality limits, failures. Two to five questions a round, each with a recommended answer that "yes" accepts. Ask only what the code and the records cannot tell you. Go on until no topic holds a guess.
3. **Agree.** Show a short summary: goal and number, what is left out, the planned requirements with their levels, how each will be tested. Wait for a yes. Skip this only if the person said to write it straight away, or nobody is there to ask; then each gap becomes an assumption (`ASM-001`) or an open question (`OQ-001`).
4. **Write** `<records>/<feature>/spec.md` from `assets/prd-template.md`. Outside a Prodoto project, write to the path the person names, or to the project's own spec folder.
   - Level: MUST or MUST NOT when breaking it breaks correctness, safety, data or a contract. SHOULD for a strong default, with its exception written down. MAY for what can be left out.
   - One rule for each ID, with a named actor: "The exporter MUST…".
   - Every requirement has acceptance criteria someone can run or watch. "Works well" is not one.
   - IDs are kept for good. A dropped requirement stays, marked `[WITHDRAWN]`, and its ID is not used again.
   - A decision made here that later work has to respect goes in `<records>/DECISIONS.md` as `- **DEC-012** (date, feature): what was decided. Why: …`, with the next free number.
5. **Check.** Call `mcp__prodoto__check`. Fix everything under check 1, and every open question under check 5 that blocks something. What is said about `plan.md` waits for the plan. An open question that has its answer gets `Resolved:` and the answer on its line. Outside a Prodoto project, go through the guide's last section by hand.
6. **High-risk:** run the `prodoto:advocate-adversary` skill with `Gate: spec`.
7. Give the person the link, the number of requirements at each level, and the open questions and risks. Go on with the `prodoto:plan` skill.
