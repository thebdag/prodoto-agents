# Changelog

## 0.1.1

- The right model and effort for each stage and each agent: a section in the README, and rules in the skills and agents. Claude says so when your session's model is too small for planning, and chooses both for every agent it starts.

## 0.1.0

First version.

- Seven stages of work as commands: intent, PRD, plan, build, verify, ship, maintain, and `/prodoto:next` to go from one to the next.
- A lock on the code until seven readiness checks pass and a person approves the plan.
- Release approval for one exact version of the code. Deploys, tags and releases are left to a person.
- Advocate, adversary, reconciler and executor agents.
- A status panel beside the chat.
- A learnings file for each project, with a results row for every release.
