# Prodoto

**Plan the whole feature before any code is written. Then build it once.**

Prodoto is a Claude Code plugin for product work. It takes an idea through intent, PRD, plan, build, review and release. While its gates are on, Claude cannot change your code until seven checks show that the plan is complete and a person has approved it.

Most rework starts with something nobody noticed in the plan: a file that was forgotten, a decision that was still open, a test that passed while the product did not work. Prodoto looks for those before the build.

## Install

In Claude Code:

```
/plugin install prodoto --marketplace thebdag/prodoto-agents
```

Then open your project and type `/prodoto:setup`. It asks five things: where the records live, whether the gates are on, who can approve, your test command, and which commands deploy.

You need Claude Code and git. It was built and tested with Claude Code 2.1.350 on Linux. macOS and Windows have not been tried yet. Git 2.38 or newer is best: with an older one, a merge of the default branch needs a new approval. Merging pull requests uses the GitHub command line tool, `gh`.

## Three things to try

1. `/prodoto:next Let people export their orders to a CSV file`
2. `/prodoto:next The date on the invoice page is one day off for users in Japan`
3. `/prodoto:advocate-adversary Check docs/migration-plan.md against our current database schema`

## How it works

| Stage | You get | Who decides |
| :--- | :--- | :--- |
| Intent | One page: the problem, the wanted outcome, the limits | you, in a short interview |
| PRD | Requirements that can each pass or fail | you, in a short interview |
| Plan | Tasks with files, steps and checks | **you approve** |
| Build | The code, one checked task at a time | Claude follows the plan |
| Verify | Every check run again on the final code, and a review | **you approve** |
| Ship | A merged pull request, and the deploy commands for you | you deploy |
| Maintain | An incident or a number becomes the next intent | you bring it |

`/prodoto:next` finds out where a feature stands and does the next step. You rarely need another command.

Work comes in three sizes. A **small** change needs only a short plan. A **standard** feature has every stage, and two agents argue over the plan and the finished code: one has to prove that it is right, the other that it is wrong. **High-risk** work gets that review at every stage. Claude suggests the size, and you see it again when you approve.

### Pick the right model and effort

**Every stage and every agent has to run on a model and an effort level that fit the work.** Effort is how much Claude thinks before it answers. Too little in the plan is the expensive mistake: what the plan misses, the build runs into. Too much on simple work costs time and usage, and gains nothing.

| Work | Model | Effort | Who sets it |
| :--- | :--- | :--- | :--- |
| Intent, PRD and plan | Opus | high; xhigh for high-risk | **you**, with `/model opus` and `/effort high` |
| A small change, and everything after the plan is approved | Sonnet is enough | medium | **you** |
| Advocate, adversary, reconciler | Opus | high; xhigh for high-risk | Claude, when it starts them |
| Executor, for one task of the plan | Haiku, Sonnet or Opus, by how hard the task is | low, medium or high | Claude, when it starts it |

- Claude cannot change the model or effort of your own session. If the model is too small for the stage, it says so before it starts, and waits until you switch or tell it to go on.
- An agent that finds its work too big for it reports that, and Claude starts it again one step higher.
- Claude uses Fable for an agent only if you ask for it.
- Your own settings come first. If `CLAUDE_CODE_EFFORT_LEVEL` is set, it replaces the effort levels above, and your organisation may limit the models.

More about both is in [Claude Code's documentation](https://code.claude.com/docs/en/model-config).

### The seven checks

1. Every requirement has a pass/fail check.
2. Every task names its files, steps, check and order.
3. There are no dependency loops.
4. Nothing conflicts with earlier specs, decisions or learnings.
5. No open question or person blocks the work.
6. None of it is already built.
7. The final check runs the real thing, not only the tests.

The plugin's own code does these checks, not the model. What it checks is that each answer is there and fits together. Whether an answer is *true* is what the review agents and you are for.

### The commands only you can run

| Command | What it does |
| :--- | :--- |
| `/prodoto:approve plan <feature>` | Opens the code, for the files in the plan |
| `/prodoto:approve release <feature>` | Lets Claude merge this exact version of the code |
| `/prodoto:waive 4 <feature> until 2030-01-31 because <reason>` | Skips one check, with your name, a reason and an end date |
| `/prodoto:status` | Opens the panel and shows where things stand |

### What stops a build

- A file changes that the plan does not name.
- The same check fails three times in a row.
- Claude reports a surprise that needs a new file, a new requirement or a risk decision.

Work goes on when the plan is right again and you have approved it. Claude tells you about small surprises too, and does not stop for them.

### What Prodoto refuses while the gates are on

- The deploy commands you listed, and well-known ones such as `vercel --prod` or `npm run deploy`.
- Tags, releases and publishing a package, with the usual commands for them.
- A merge or a push to the default branch, if it brings code that you have not approved. Records alone may go there.
- Approvals and waivers. Only you can type those.
- A change to the gates' settings, or putting back a file that may be yours, unless you say yes.

## What ends up in your project

```
.prodoto.json              the settings
docs/aisdlc/
  DECISIONS.md             decisions later work has to respect
  LEARNINGS.md             what was missed, and a results row for each release
  csv-export/
    intent.md  spec.md  plan.md  review-plan.md  review-code.md  ship.md
    ledger.json            approvals, waivers and check results, written by the plugin
```

Every release adds a row to `LEARNINGS.md`: whether it worked the first time, how many checks failed, how many surprises there were. Claude proposes a learning when a step should have caught something, and you decide whether it goes in. Every later plan is checked against it.

## Good to know

- **The lock holds Claude, not people.** You can always edit files yourself, or turn the gates off in `.prodoto.json`.
- **It is a guard rail, not a security boundary.** It reads commands before they run and looks at what changed after. A script that the plan allows can still do things the plugin does not see. Keep your branch protection and your access rights.
- **Quick edits are blocked too.** That is what "on" means. A small fix needs a short plan. If that does not suit a project, leave the gates off: you keep the steps, the checks and the panel, and nothing is blocked.
- **Approvals belong to one computer.** An approval that a colleague gave on theirs is in the records for you to read. To let Claude go on from it on yours, approve again. The checks and reviews run again there too.
- **Files that git ignores are not seen**, such as `.env` or a build folder. Changes to them do not stop a build.
- **A pull request that is behind the default branch** was checked without the newest code there. Let your code host require up-to-date branches, or run the tests on the merged code.
- **Bringing the default branch in** needs no new approval when git merges it without conflicts. A conflict that somebody solved does.
- **Moving code through a server** (a web editor, a bot, another AI tool) is outside of what it can see.

## Privacy

Prodoto sends nothing anywhere. It has no server and collects nothing. It runs `git` on your computer. When Claude wants to merge a pull request, it also asks your code host about that pull request, with `gh pr view` and `git fetch`. In Claude Code's own folder it keeps the paths of your projects that use it, the names of features, and a copy of their approvals and check results. Everything else is in your project. The review agents use your Claude plan, as any agent does.

## Working on the plugin

The lock and the checks are in `hooks/`, the stages in `skills/`, the reviewers in `agents/`.

```
claude --plugin-dir .
claude plugin validate .
```

Tests are kept out of this repository. Say in a pull request what you ran. What we learn about the plugin goes in [LEARNINGS.md](LEARNINGS.md).

## Thanks

The stages follow the idea of an AI-native software lifecycle, as described in Anthropic's [playbook](https://claude.com/blog/the-ai-native-sdlc-playbook). The interview in rounds, and several other habits, were learned from [Matt Pocock's skills](https://github.com/mattpocock/skills) (MIT). The wording rules for requirements are [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) and [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174). None of them made or endorsed this plugin.

## Licence

[MIT](LICENSE)
