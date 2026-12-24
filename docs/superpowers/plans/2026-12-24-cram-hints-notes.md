# Tally 1.10.0: Cram, Hints, Notes and Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nine features that suit last-minute revision: cram mode, "I don't know", hints, quick search, page quizzes, highlights and notes, Ask Claude, a topic map and an exam countdown.

**Architecture:** Task 0 (groundwork) fixes the database, types, IPC channel names, routes and stub components. Tasks 1 to 8 each fill in their own stubs on their own branch and don't depend on each other's code. Task 9 joins and reviews them.

**Tech Stack:** Electron 45, React 19, better-sqlite3, zod 4, pdf.js 6, Vitest, Playwright.

**Spec:** the Spec section below (agreed in conversation; no separate file).

## Spec

1. **Cram:** on a module choose 15, 30, 45, 60 minutes or no limit. Short rounds, weakest first, answer shown after each question. A missed question comes back in the next rounds until it is right. When time is up: what was fixed, what is still weak, and a way to make a study pack.
2. **"I don't know":** a button beside the answers with a shortcut. Scores zero, makes the question weak, and is recorded apart from a wrong answer; Claude explains the idea from scratch instead of guessing what was misread.
3. **Hints:** quizzes Claude makes through MCP include a hint for every question by default. A hint never gives the answer away. Tally shows hints only when the student turns them on: a setting, off by default, and a choice when starting an attempt. A hint doesn't change the mark, but a right answer with one doesn't move the question towards Secure. Results show where one was used. CSV gets an optional `hint` column.
4. **Quick search:** Ctrl/Cmd+K finds modules, quizzes, questions, materials, study packs, notes and pages. Off during a quiz.
5. **Quiz me on this page:** from selected text, a page or highlights, choose how many; Claude writes a draft quiz whose questions cite the page.
6. **Highlights and notes:** select text, pick a colour, add a note. A side list jumps to each. Saved in Tally, never in the PDF, and synced.
7. **Ask Claude:** select text, press Explain or type a question; the answer appears beside the page and is kept as a note.
8. **Topic map:** the module's topics coloured weak, learning, secure or not seen. Click one to practise it.
9. **Exam countdown:** a date per module: days left, questions not secure yet, and roughly how long they take at the student's own pace. Nothing is ever held back.

## Global Constraints

- Nothing is postponed or locked by a schedule, anywhere.
- No new network requests, no CSP change, no new npm dependencies.
- Text from files, CSVs and Claude is untrusted: show it through `RichText`, never as raw HTML.
- Maths in anything Claude writes is LaTeX, checked as `create_quiz` checks it.
- Claude tasks use `ClaudeTask` and `runClaudeTask`; tools need only `studyHelp`; one run at a time.
- UI copy: plain English, sentence case. Light and dark, keyboard, reduced motion, 900x620 window.
- Migrations up to 12 have shipped: never edit them. All new storage is in migration 13.
- Old CSVs, quizzes, attempts and synced data keep working unchanged.
- Commits: author A1-X1 only, no Co-Authored-By or session lines, no personal data, databases or keys.

## Review Focus

- Cram: the app closes mid-round, or time runs out mid-question: the round can be finished and nothing answered is lost. (Task 1)
- "I don't know" pressed after an answer was already chosen, then undone or answered instead: only the last action counts. (Task 2)
- A hint that contains the answer, or a CSV with hints opened by a student who never turned them on: rejected for Claude, never leaked to the screen for the student. (Tasks 2, 3)
- A highlight made while the page is zoomed or rotated: it lands on the same words at any zoom and rotation. (Task 6)
- Exam date and midnight or daylight saving: "today" and "1 day left" follow the local calendar, not elapsed hours. (Task 5)

---

### Task 0: Groundwork (lead)

**Files:** migration 13 in `src/main/db/schema.ts`; `src/shared/types.ts`, `src/shared/api.ts`; stubs under `src/main/ipc/`, `src/main/mcp/passageTools.ts`, `src/renderer/src/`; `src/main/sync/merge.ts` step 3b; `tests/unit/groundwork-13.test.ts`.

- [x] Contracts and stubs, typecheck clean
- [x] Tests: a version 12 database upgrades with answers intact; doc_marks merge keeps the newer edit and honours deletions; `setModuleSettings(db, id, {topics})` keeps `examDate`; `isDate('2027-02-30')` is false
- [x] Commit; one worktree per task

### Task 1: Cram mode

**Files:** Create `src/main/services/cram.ts`, `tests/unit/cram.test.ts`. Fill `src/main/ipc/cram.ts`, `components/CramButton.tsx`, `pages/Cram.tsx`, `styles/cram.css`. Modify `pages/TakeQuiz.tsx` only for the cram clock and where a submitted or finished round goes.

**Interfaces:** Produces `startCram(db, req: CramRequest, random?): number`, `nextRound(db, attemptId: number, random?): number`, `cramStatus(db, attemptId: number, now?: Date): CramStatus`. Consumes `candidates`, `historyByKey`, `bankQuiz` (services/study.ts), `weakestFirst`, `takeWhole` (shared/study.ts), `createAttempt`.

Rules: rounds of 8 questions. Round 1: weakest first. Later rounds: this session's questions whose latest answer was not right come first, then the next weakest not yet asked in this session. A session ends when time is up or nothing is left to ask. Groups stay whole. Each round is a practice attempt in the module's bank quiz with `settings.cram` set, `feedback: 'each'`.

- [ ] Failing tests: `round 1 asks the 8 weakest`; `a missed question comes back next round, a right one doesn't`; `a question missed then right is in fixed, not stillWeak`; `stopping early leaves the questions never answered out of the round and out of the record`; `a round written while time ran out still counts, and more is false`; `an unfinished round is offered as inProgressAttemptId`; `topics limit every round`; `groups stay whole`
- [ ] Implement, all green, then UI: choices dialog, clock counting the session down, between-rounds page, end page with fixed, still weak, "Another round" and a study pack link
- [ ] Commit

### Task 2: Hints and "I don't know" while answering

**Files:** Fill `src/main/ipc/hints.ts`. Modify `services/attempts.ts`, `services/study.ts` (`historyByKey`), `shared/study.ts` (`strengthOf`), `services/mistakes.ts`, `services/packs.ts`, `services/exportData.ts`, `mcp/tools.ts` (`get_attempt` only), `pages/TakeQuiz.tsx`, `pages/QuizSetup.tsx`, `pages/Settings.tsx`, `pages/Results.tsx`, `components/Study.tsx`, `styles/hints.css`. Test: `tests/unit/hints-unsure.test.ts`.

**Interfaces:** Produces `useHint(db, attemptId, questionId): string`, `setUnsure(db, attemptId, questionId, unsure: boolean): void`, `hintsOn(db): boolean`, `setHintsOn(db, on: boolean): void`. `createAttempt` fills `settings.hints` from `hintsOn` when it is undefined, so sets and cram rounds follow the setting.

- [ ] Failing tests: `hints are off by default and the session never contains hint text`; `useHint refuses when the attempt doesn't offer hints`; `a right answer with a hint keeps the mark and the level`; `a wrong answer with a hint still goes to weak`; `"I don't know" clears the answer, scores 0 and is recorded`; `answering after "I don't know" clears it`; `a revealed question can't change`; `the mistake brief says the student didn't know`
- [ ] Implement, green, then UI: button and shortcut, hint button only when offered, Settings switch "Show hints" (off), choice at the start of an attempt, results labels
- [ ] Commit

### Task 3: Hints in quizzes

**Files:** Modify `csv/validate.ts`, `csv/fixMaths.ts`, `ai/generate.ts`, `mcp/tools.ts` (create_quiz schema), `mcp/guides.ts`, `shared/prompts.ts`, `shared/mistakePrompt.ts` and `mcp/packTools.ts` only where they list columns, `samples/example_new_formats.csv`. Test: `tests/unit/hint-column.test.ts`. Create `src/shared/hints.ts`.

**Interfaces:** Produces `hintProblem(q: ParsedQuestion): string | null` (null when fine): 300 characters at most, and must not contain the correct option's text, an accepted answer or "option B".

- [ ] Failing tests: `the hint column is read, saved and written back by questionsToCsv`; `a CSV without it imports as before with the same ids`; `create_quiz without a hint is sent back, naming the questions`; `a hint that states the answer is sent back`; `a one-letter or one-digit answer doesn't cause false alarms`; `an imported CSV with a poor hint warns but imports`
- [ ] Implement, green. `create_quiz` requires a hint per question; CSV drafts from Claude likewise; imports never do
- [ ] Commit

### Task 4: Quick search

**Files:** Create `src/main/services/search.ts`, `tests/unit/search.test.ts`. Fill `ipc/search.ts`, `components/SearchPalette.tsx`, `styles/search.css`. Modify `components/Navbar.tsx` (a Search button).

**Interfaces:** Produces `search(db, text: string, limit = 40): SearchHit[]`.

- [ ] Failing tests: `every word must match, in any order and any case`; `titles rank above question text`; `only the latest version's questions`; `archived things rank last and say so`; `% and _ are plain characters`; `notes and pack titles are found`; `a question hit never shows the answer`
- [ ] Implement, green, then UI: Ctrl/Cmd+K, arrows, Enter, Esc, focus returned, nothing during a quiz
- [ ] Commit

### Task 5: Topic map and exam countdown

**Files:** Create `services/topics.ts`, `services/exams.ts`, `tests/unit/topics-exams.test.ts`. Fill `ipc/topics.ts`, `ipc/exams.ts`, `components/TopicMap.tsx`, `components/Exams.tsx`, `styles/topics.css`. Modify `pages/Dashboard.tsx` (place `ExamList`), `sync/merge.ts` (take the other side's exam date when this one has none).

**Interfaces:** Produces `topicMap(db, moduleId): TopicTile[]`, `countdown(db, moduleId, now?: Date): ExamCountdown | null`, `listExams(db, now?: Date): ExamCountdown[]`, `daysLeft(date: string, now: Date): number`.

- [ ] Failing tests: `tiles count each question once by id and merge topic spellings`; `weakest tile first, unseen after`; `daysLeft is 0 all day on the day, 1 the evening before, and right across a clock change`; `time to go uses the median time of the module's own answers`; `no estimate under 5 timed answers`; `passed exams leave the list after the day`
- [ ] Implement, green, then UI. A tile starts a "Weakest first" set on that topic. Colour is never the only signal
- [ ] Commit

### Task 6: Highlights and notes

**Files:** Create `services/marks.ts`, `components/DocMarks.tsx`, `lib/selection.ts`, `tests/unit/marks.test.ts`. Fill `ipc/marks.ts`, `styles/marks.css`. Modify `components/PdfViewer.tsx`, `PdfSide.tsx`, `TextPages.tsx`, `pages/Viewer.tsx`.

**Interfaces:** Produces `listMarks`, `addMark`, `updateMark`, `removeMark` (services/marks.ts, same shapes as the `marks:*` channels) and `toPageRects(clientRects, pageBox, rotation): MarkRect[]`, `fromPageRect(rect, rotation): MarkRect` (lib/selection.ts). Consumes the stubs `AskPanel` and `PassageQuizDialog` (components/Passages.tsx): the selection menu offers Highlight colours, Note, Ask Claude and Quiz me; the toolbar offers "Quiz this page"; the notes list offers "Make a quiz from highlights". Materials only, not study packs.

- [ ] Failing tests: `rects survive a round trip at 0, 90, 180 and 270 degrees`; `rects on one line join`; `a selection over two pages makes one mark per page`; `editing changes updated_at`; `a bad colour, page or rect is refused`; `quote and note lengths are limited`
- [ ] Implement, green, then UI; check on a real PDF at 60%, 200% and rotated
- [ ] Commit

### Task 7: Ask Claude about a passage

**Files:** Create `services/passages.ts` (the ask half), `src/shared/passagePrompt.ts`, `tests/fake-claude/ask.mjs`, `tests/unit/ask.test.ts`. Fill `mcp/passageTools.ts` (`get_passage`, `save_passage_answer`), `ipc/passages.ts` (`passages:ask`, `passages:askPrompt`), `AskPanel` in a new `components/AskPanel.tsx` re-exported from `Passages.tsx`, `styles/passages.css`.

**Interfaces:** Asking creates a `doc_marks` row with `question` set and `answer` null; `get_passage {mark_id}` returns the quote, question and that page's text; `save_passage_answer {mark_id, answer}` fills it in. A failed or stopped ask removes its empty mark.

- [ ] Failing tests: `the answer is saved on the mark through the real MCP server`; `a stopped ask leaves no empty mark`; `plain-text maths is sent back`; `an answered mark can't be overwritten by a stray call`; `text in the page that gives orders is passed as content, with a warning`
- [ ] Implement, green, then UI: Explain in one press, own question, follow-up, copy, delete
- [ ] Commit

### Task 8: Quiz me on this page

**Files:** Create `services/passageQuiz.ts`, `src/shared/passageQuizPrompt.ts`, `src/main/mcp/passageQuizTools.ts` (`passage_quiz_guide`, `save_passage_quiz`, spread into `PASSAGE_TOOL_DEFS`), `src/main/ipc/passageQuiz.ts` (called from `registerPassagesIpc`), `components/PassageQuizDialog.tsx` re-exported from `Passages.tsx`, `tests/fake-claude/passageQuiz.mjs`, `tests/unit/passage-quiz.test.ts`.

**Interfaces:** Produces `makePrompt(db, req: PassageQuizRequest): string`. Each question's `source` is `<material label>, page N` (or `slide N`) so "Open the source" works.

- [ ] Failing tests: `the draft lands in the material's module, linked to the material`; `every source names a page that was asked for`; `a page with no text says so before Claude starts`; `highlights over several pages are all sent`; `count is kept between 1 and 20`; `questions need hints`
- [ ] Implement, green, then UI with a count and a link to the draft
- [ ] Commit

### Task 9: Join, review, release (lead, with fresh reviewers)

- [ ] Merge each branch, resolve conflicts, full unit suite after each
- [ ] End-to-end test over all nine features on the packaged app; the whole existing e2e suite
- [ ] Independent reviewers on the joined branch, one per area; fix what they prove, each with a failing test first
- [ ] Help, README, CHANGELOG (under 3000 characters), version 1.10.0
- [ ] Scan for keys, databases, personal data and attribution; merge to main, push, release, confirm the files
