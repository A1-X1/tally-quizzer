# Calculator and Topic Packs: implementation plan

**Goal:** an on-screen calculator inside quizzes (three models), and Claude-written topic slideshows ("Topic packs").

**Architecture:** two features on two local branches, `feature/calculator` and `feature/topic-packs`, each in its own worktree. The calculator is pure reducers in `src/shared/calc` with a thin React shell. Topic packs mirror study packs: request, MCP brief, MCP save (validated), SQLite row, printed to PDF, shown in Tally's viewer.

**Tech stack:** what is already there (Electron, React 19, TypeScript, better-sqlite3, zod, KaTeX, pdf.js, Vitest, Playwright). No new dependencies.

## What the student asked for
- Quiz settings page: a calculator toggle, off by default, with a drop-down: GCSE, A Level, Graphing. Modelled on the usual Casio exam calculators (fx-83GTX, fx-991EX, fx-CG50): same key places and shifted functions, no branding.
- In the quiz the calculator can be dragged, and hidden to the side.
- "Topic pack" section on the module page, like Study packs. "Create topic explanation" makes a detailed slideshow like the student's own lecture slides: explanation, then examples, then questions, with solutions.
- "Create topic explanation" also sits directly to the right of "Explain with Claude" when going over a finished quiz.
- Screenshots of all new UI. Nothing goes to main until approved.

## Global constraints
- Never use the names Casio, ClassWiz, fx or cg-50 in the app, its files or its docs. Say GCSE, A Level (scientific) and Graphing.
- British English, plain words, sentence case. Follow the existing design tokens; both themes; visible keyboard focus.
- Never use `eval` or `new Function`. No new network access. Never edit a shipped migration (1 to 13).
- Everything Claude sends is data: validate it with zod, refuse the whole save on any problem and list every problem.
- Tests first. Strict TypeScript, no `any`. Comments only for what the code can't say.

## Review focus
1. Typing in the calculator must never answer, flag or move the quiz, and typing in an answer box must never reach the calculator.
2. Dragging off screen, a small window or a resize: the calculator always stays reachable.
3. Exam-style arithmetic: 0.1+0.2 shows 0.3; -3² is -9; 1/3+1/6 is 1/2; √8 is 2√2; sin 30 in degrees is 1/2; tan 90 is a Math ERROR.
4. Claude's SVG can't run scripts or load anything, and a slide with too much text continues on another slide instead of being cut off.
5. A topic pack made on one computer syncs once and survives a restore; an older Tally is not handed a database it can't read.

## Feature A: calculator (`feature/calculator`)

| Task | Owns | Depends on |
|---|---|---|
| A1 Engine | `src/shared/calc/{types,editor,evaluate,exact,format,numeric,stats}.ts`, `tests/unit/calc-*.test.ts` | |
| A2 Shell and quiz settings | `src/renderer/src/components/calc/*`, `styles/calculator.css`, `QuizSetup.tsx`, `TakeQuiz.tsx`, settings plumbing, `tests/e2e/calculator.spec.ts` | machine contract |
| A3 GCSE and A Level | `src/shared/calc/{scientific,layouts}.ts` and tests | A1 |
| A4 Graphing | `src/shared/calc/{graphic,graphing}.ts` and tests, `components/calc/GraphScreen.tsx` | A1 |

Contract (`src/shared/calc/types.ts`): `Machine<S> { init(): S; press(s: S, key: string): S; screen(s: S): Screen; layout: KeyDef[] }`. Pure, so states can be tested by pressing keys, and survive hiding the calculator and moving between questions.

GCSE: fractions, mixed numbers, powers, roots, trig and inverses, surds, π, S⇔D, FACT, sexagesimal, standard form, Ans, A–F/M/x/y memories, percentages, Ran#; modes Calculate, Statistics (1-variable and y = a + bx), Table.
A Level adds: log to any base, ln, e, hyperbolics, ∫, d/dx, Σ, nPr/nCr, CALC and SOLVE, complex, matrix and vector, base-n, equation (simultaneous 2 to 4, polynomial 2 to 4), inequality, distribution (normal PD/CD/inverse, binomial and Poisson PD/CD), constants.
Graphing: main menu with Run-Matrix, Statistics, Graph, Table, Equation; F1–F6 soft keys; V-Window, zoom, trace, G-Solve (root, max, min, y-intercept, intersect, y-calc, x-calc, ∫dx).

## Feature B: topic packs (`feature/topic-packs`)

| Task | Owns | Depends on |
|---|---|---|
| B1 Backend | migration 14, `services/{topicPacks,topicContent}.ts`, `mcp/topicPackTools.ts`, `ipc/topicPacks.ts`, `shared/topicPrompt.ts`, PDF, viewer IPC, sync, search, Claude task settings, fake Claude, unit tests | contract |
| B2 Interface and slides | `components/TopicPacks.tsx`, `pages/PrintTopic.tsx`, `styles/topic-packs.css`, `ModulePage.tsx`, results button, `Viewer.tsx`, router, `tests/e2e/topic-packs.spec.ts` | contract, then B1 |

Slide order: title and outcomes; explanation; worked examples; each question followed by its solution on the next slide; recap.

## After both
1. Whole-branch review of each feature by a fresh reviewer, then fixes.
2. Merge both locally, run every suite, take the screenshots, show the student.
3. Only after approval: version bump, changelog, README, Windows and Mac tests on the branch, main, release, verify the downloads.
