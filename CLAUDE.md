# Grocery

## Workflow

Follow this for every change to the project. The main session coordinates; the subagents are in `.claude/agents/`.

1. **Plan first.** Break the work into small tasks, show me the plan, and wait for my approval. Change no files before I approve.
2. **Build.** Give `builder` one approved task at a time.
3. **Test.** Have `tester` write and run tests for the change.
4. **Review.** Have `reviewer` check the change. It cannot run git, so give it the task's requirements, the changed files and the full diff, including new files.
5. **Fix, at most 2 rounds.** Send real problems from `tester` or `reviewer` back to `builder`, then test and review again. That is one round, whichever of them found the problem. After 2 rounds, stop.
6. **Commit and push** each task once it works: tests pass and no real problems remain. Do this before starting the next task. If problems remain after 2 rounds, do not commit; tell me and ask how to proceed.
7. **Summarize for me:** what changed, the test results, what the review found, and anything still open.

If the work turns out to need something outside the approved plan, stop and ask me.
