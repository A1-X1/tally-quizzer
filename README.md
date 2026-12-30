# Tally

**[Download the latest release →](https://github.com/A1-X1/tally-quizzer/releases/latest)**

| Your computer | Download this file |
|---|---|
| Windows 10 or 11 (64-bit) | `Tally-Setup-<version>.exe` |
| Mac with Apple silicon (M1, M2, M3, M4 or later) | `Tally-<version>-arm64.dmg` |

Tally is made for Windows and for Macs with Apple silicon. Not sure which Mac you have? Open the Apple menu, choose **About This Mac**: Apple silicon Macs show **Chip**, Intel Macs show **Processor**. The last build for Intel Macs is 1.6.2, and the last for Linux is 1.6.1.

---

Tally is a desktop app for revising with multiple-choice quizzes. You sort quizzes into modules, take them as often as you like, and see how your scores move over time: per module, per quiz, per topic and per question.

Everything stays on your computer in a single file you choose. There is no account, no sign-in and no internet connection. Tally makes no network requests.

- Modules for each subject, with a colour, an optional course code and a description.
- **New quiz → Generate with AI:** describe a topic, add your PDFs, Word documents or slides, and choose multiple choice, written answers or a mix. Your material is the source of truth. Uses your own OpenRouter key; free models work.
- **New quiz → Import a file:** CSV files from a spreadsheet or from the AI chat you already use (Claude, ChatGPT, Gemini), with every question checked before anything is saved.
- One-answer questions (radio buttons), select-all-that-apply questions (tick boxes) and written questions you answer in your own words.
- Written answers marked point by point against a mark scheme, by the AI (quoting the words that earned each mark) or by you. You can change any mark.
- Maths written in LaTeX between `$…$` and code in `backticks`. Maths left as plain text (`x^2`, `sqrt(x)`) is flagged at import, with a button to turn it into LaTeX.
- Graphs and charts drawn by Tally from a few lines of text: function plots, points, shading, asymptotes, vectors and shapes, and bar, line, histogram and box charts.
- Shuffling, time limits, feedback after each question or at the end, and strict or partial marking.
- Every answer, mark and second recorded for every attempt. Close the app mid-quiz and pick up where you left off.
- Results with per-topic breakdowns, time spent on every question and topic, a full review, retries and practice runs on the questions you got wrong.
- Time and accuracy by question, topic and attempt for each quiz, so you can see where your time goes.
- A settings file beside the CSV can set the quiz's scoring, time limit and warnings.
- Practice sets drawn from all of a module's quizzes, by topic, source or trap and weighted to weak topics; "Redo my mistakes"; "Weakest first" revision with nothing held back; each question's history followed by its id.
- **Cram mode:** short rounds against the clock on your weakest questions, with misses coming back until you get them right.
- **Highlights and notes** in your course materials, **Ask Claude** about any passage, and **Quiz me** on a page.
- A topic map, exam countdowns, quick search (Ctrl+K), an "I don't know" button and optional hints.
- **Study packs:** choose quizzes (or all of them) and Claude writes a report on your mistakes and a slide per concept, as PDFs, with new practice questions.
- **Explain with Claude** on any answer that lost marks, with follow-up questions, and similar questions if you want them.
- Choose Claude's model, and add your own instructions, for each thing it does in Tally.
- **Topic packs:** Claude writes a slideshow that teaches a topic, from your own lectures if you like: explanation, worked examples, then questions with solutions.
- **A calculator in quizzes:** GCSE scientific, A Level scientific or graphing. Drag it, or hide it to the side.
- A PDF viewer for course materials, study packs and topic packs, and **Open the source** to see the page a question came from beside your results, or in its own window.
- Pace against the exam's target per question, traps fallen for, and every answer exportable as CSV or JSON.
- A dashboard with score trends (per attempt, weekly or as a spread), a twelve-week activity calendar, time by module, and time against accuracy by topic; module pages; and a filterable, exportable history.
- Light and dark themes.

## Installing

### Windows

1. Download `Tally-Setup-<version>.exe` and open it.
2. **The first time**, Windows SmartScreen may say *"Windows protected your PC"*. Tally is not signed with a paid code-signing certificate, so Windows doesn't recognise the publisher. Click **More info**, check that the app is `Tally-Setup-<version>.exe`, then click **Run anyway**.
3. The installer asks whether to install for you only, and **where to install Tally**. Choose a folder or keep the suggested one.
4. Tally adds a Start menu entry and a desktop shortcut.

To uninstall, use **Settings → Apps → Installed apps → Tally → Uninstall**. Uninstalling never deletes your data folder.

### macOS

1. Download the `.dmg` for your Mac (see the table above) and open it.
2. Drag **Tally** onto the **Applications** folder (or any other folder you prefer).
3. Open Tally from Applications. **The first time**, macOS will say *"Apple could not verify ‘Tally’ is free of malware"* (or *"Tally can’t be opened because Apple cannot check it for malicious software"*). Tally is signed ad hoc but not notarised, because notarisation needs a paid Apple developer account. Click **Done** (not **Move to Bin**).
4. Open **System Settings → Privacy & Security**. Scroll down to **Security**, where you'll see *"Tally was blocked to protect your Mac"*. Click **Open Anyway**, then confirm with **Open Anyway** again and enter your password or use Touch ID.
5. Tally opens. From now on it opens normally.

If macOS instead says the app *"is damaged and can’t be opened"*, the download was quarantined in a way the button above doesn't clear. Open **Terminal** and run the following, then open Tally again:

```bash
xattr -dr com.apple.quarantine /Applications/Tally.app
```

## First launch: choosing where your data lives

The first time Tally opens, it asks where to keep your data. The suggestion is `Documents/Tally Data`; **Choose another folder…** lets you pick anywhere else, such as a synced folder. Tally creates:

```text
Tally Data/
├── userdata.sqlite   ← everything: modules, quizzes (including the original CSV text), attempts, settings
├── quizzes/          ← readable copies of your quiz CSVs, by module (a convenience; safe to delete)
├── materials/        ← readable copies of the study files you add to modules (also safe to delete)
└── backups/          ← automatic backups, the latest ten
```

If the folder you choose already contains Tally data, for example a folder you copied or synced from another computer, Tally recognises it and offers **Use this existing data**. It never overwrites existing data.

If the data folder isn't available when Tally starts (an unplugged drive, or a sync that hasn't finished), Tally shows a recovery screen with **Retry**, **Locate folder** and **Choose new location**. It never quietly starts again with an empty database.

To use a different data folder later, choose **Settings → Data → Change data folder**. Pick a folder that already has Tally data (such as one synced from your other computer) and Tally switches to it; pick an empty one and Tally starts new, empty data there. Either way your current data stays where it is, and you can switch back the same way. To take your data with you instead, use **Move data folder**.

Only the path to your data folder is stored outside it, in a small `config.json` in Tally's settings folder. Nothing you create is stored in the installation folder.

## Quiz CSV format

One question per row. The header row must contain `question`, `type` and `correct`, in any order, plus option columns for multiple-choice questions:

```text
question,option_a,option_b,option_c,option_d,option_e,type,correct
```

These columns are optional: `id`, `marks`, `explanation`, `topic`, `source`, `traps`, `hint`, `image`, `option_marks`, `scoring`, `group`, `group_stem`, `option_feedback`, `pin`, `answer_rules`, `items` (matching questions), and, for written questions (or short answers that take working), `model_answer` and `mark_scheme`. CSVs made for earlier versions of Tally import and score exactly as before.

| Column | What goes in it |
|---|---|
| `id` | A name for the question that stays the same when you edit it, such as `logic-2023-q7`: letters, digits, `-`, `_`, `.` and `:`. Tally follows a question's history by its id, across new versions of the file and across quizzes, so put the same id on the same question wherever it appears. Ids must be unique within a file. Without an id column, Tally makes an id from the question's text and options and says so with a warning: editing the text then starts the question's history again. |
| `question` | The question, in Markdown (see below). |
| `option_a`, `option_b`, … | The options. A multiple-choice question needs **at least two**. Add `option_f`, `option_g`, … (then `option_aa`, …) for more than five; there is no upper limit. Option columns must not skip a letter. Empty options at the end of a row are fine, so questions with different numbers of options can share a file, but an empty option followed by a filled one is an error. |
| `type` | `single` (one correct answer), `multi` (one or more correct answers), `short` (a short typed answer, marked automatically), `match` (match each item to one of the options, see [Matching](#matching-questions)) or `written` (a longer typed answer marked against a mark scheme). |
| `correct` | For `single` and `multi`: the correct letters, separated by semicolons: `C`, or `A;C;E`. Case doesn't matter, and every letter must point to a filled-in option. For `short`: every accepted answer, separated by semicolons, e.g. `0.5;1/2`, each optionally with [rules](#short-answers) such as `73.5 ns tol=0.05`. For `match`: item number and letter pairs, `1:B;2:A;3:C`. For `written`: leave empty. |
| `marks` | A positive number. Empty means 1, or, with `option_marks`, the most the question can score. |
| `explanation` | Shown when the answer is revealed. |
| `topic` | A short subtopic name, used for per-topic statistics and for picking practice sets. |
| `source` | Where the question comes from, such as `2023 paper Q4` or `Lecture 5`. Shown in review; practice sets can be drawn from chosen sources. |
| `traps` | The mistakes the question is built to catch, separated by semicolons, e.g. `off-by-one;sign error`. When you get the question wrong or partly wrong, its traps are listed under **Traps fallen for** in your results, with a running total for the module. |
| `hint` | A nudge towards the idea or first step that doesn't give the answer away, up to 300 characters, without pictures. Only shown to students who turn hints on. An imported hint that gives the answer away gets a warning; Claude's are sent back to fix. |
| `image` | An image shown above the question: a web address (`https://…`) or a path relative to the CSV, such as `images/figure1.png`. |
| `option_marks` | Marks per option, one number per filled-in option, in option order, separated by semicolons, e.g. `5;5;-5;-5`. The question scores the sum of the marks of the options ticked, never below 0 and never above `marks`. With option marks the question is scored by them ([custom](#scoring-modes)) unless its `scoring` column says otherwise. |
| `scoring` | How this question is scored, overriding the quiz's mode: `all_or_nothing`, `partial` or `custom` (see [Scoring modes](#scoring-modes)). |
| `group`, `group_stem` | Questions with the same `group` share a stem: text, a table or an image shown above each of them. Give `group_stem` on the group's first row (later rows may leave it empty or repeat it exactly). A group's rows must be next to each other; shuffling keeps them together and in order. |
| `option_feedback` | One comment per option, in option order, separated by semicolons, shown after you answer next to each option. Leave an entry empty for none (`Yes;;No`). Write `\;` for a semicolon inside an entry; a `;` inside `$…$` maths never splits. |
| `pin` | Letters of options that never move when answers are shuffled, e.g. `E` or `D;E`. Options that refer to other options ("None of the other answers", "Both A and C") and the options they name are pinned automatically, so shuffling never breaks a letter reference. |
| `answer_rules` | Short answers only: rules for every accepted answer of the question, e.g. `base=16` or `tol=1%`. See [Short answers](#short-answers). |
| `items` | Matching questions only: the items to match, separated by semicolons. |
| `model_answer` | Written questions only: a full-mark answer, shown after marking. |
| `mark_scheme` | Written questions only: each creditworthy point as `[marks] description`, separated by semicolons, e.g. `[2] Names the mitochondrion; [1] Mentions ATP`. Add `(accept: …)` or `(do not accept: …)` inside a point. `marks` must equal the total, or be left empty. |

Wrap any value containing a comma, a double quote or a line break in double quotes, and write a double quote inside such a value as `""`. Tally reads UTF-8 with or without a BOM, and Windows or Unix line endings.

```csv
question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic,image,option_marks
"Which of these are tautologies?",$P \lor \neg P$,$P \land \neg P$,$P \to P$,$P \to Q$,$\neg(P \land \neg P)$,multi,A;C;E,2,"A, C and E are true under every assignment.",Propositional logic,,
"Which of these are prime? Each right tick earns 5 marks and each wrong tick loses 5.",2,9,11,15,,multi,A;C,10,"2 and 11 are prime.",Number theory,,5;-5;5;-5
"How many subsets does a set with 4 elements have?",,,,,,short,16,1,"$2^4 = 16$.",Sets,,
```

That is part of [`samples/template.csv`](samples/template.csv). [`samples/example_quiz.csv`](samples/example_quiz.csv) is a complete 12-question sample in the classic five-option format; [`samples/example_new_formats.csv`](samples/example_new_formats.csv) shows two-option and six-option questions, per-option marks, a table in an option, Markdown and short answers; [`samples/example_bundle/`](samples/example_bundle) is a CSV with an images folder (zip the folder's contents to import it); and [`samples/example_exam_features.csv`](samples/example_exam_features.csv) has one worked example of each exam feature below: a group sharing a trace table, a proof block, a matching question, hexadecimal, binary, tolerance and logic short answers, option feedback, pinned options, and each scoring mode. The template and the classic sample can also be saved from **Help** inside the app, along with a ready-made prompt for asking an AI assistant to write quizzes from your notes.

### Text: Markdown and maths

Question, option and explanation text is GitHub-flavoured Markdown: **bold**, *italic*, lists, `code`, fenced code blocks, tables and images (`![alt](images/diagram.png)`). A line break inside a quoted CSV field is a line break on screen. Maths goes between `$…$` (inline) or `$$…$$` (display), also inside tables; write a literal dollar sign as `\$`. Raw HTML is shown as text and never runs.

Logic and set symbols can be typed directly (⊢ ⊨ ⊭ ≡ ∀ ∃ ↔ → ¬ ∧ ∨ ∅ ∈ ∉ ⊆ ∪ ∩ × ε μ, subscripts such as 178₁₀) or in LaTeX (`$\vdash$`, `$178_{10}$`); Tally ships a maths font so they show correctly everywhere.

**Code.** A fenced code block is shown exactly as written, in a monospace font: every space, tab and blank line is kept, numbers at the start of lines stay as they are, and long lines scroll sideways rather than wrap. Add `lines` after the opening fence (```` ```python lines ````) for a line-number gutter.

**Proofs.** A ```` ```proof ```` block is a natural-deduction proof, one step per line as `number | formula | justification`. Indent a step by two spaces (or a tab, or `>`) per level of subproof: each level is drawn as a box, its first line marked as the assumption. A line of `---` ends a box, so the next line at that depth opens a new one.

````text
```proof
1 | $p \to q$ | premise
  2 | $p$ | assumption
  3 | $q$ | $\to$E 1, 2
4 | $p \to q$ | $\to$I 2–3
```
````

### Graphs and charts

A ```` ```graph ```` block in question, option, shared-passage, explanation or model-answer text is drawn by Tally, so every curve is exact and the picture follows the light or dark theme. Write one thing per line:

````text
```graph
x: -1..5
y: -2..8
xlabel: $x$
y = x^2 - 4x + 3 "$f$"
point (1, 0) "A"
shade under y = x^2 - 4x + 3 for 1..3
```
````

| Line | Draws |
|---|---|
| `x: -2..5`, `y: -1..8` | The ranges shown. Leave them out and Tally picks them. Add `step pi/2` for axes in multiples of $\pi$ |
| `xlabel:`, `ylabel:` | Axis names (LaTeX in `$…$` works) |
| `y = …` or `f(x) = …` | A curve. Add `for a..b` to draw only part (several parts make a piecewise function), and `dashed`, `dotted` or `thick` |
| `x = …` | A curve in $y$, or a vertical line |
| `r = …` and `(f(t), g(t)) for a..b` | Polar and parametric curves, in `t` |
| `point (a, b) "A"` | A labelled point; add `open` for a hollow one |
| `segment`, `arrow` and `line (a, b) (c, d)` | A line segment, a vector, or a line through both points |
| `circle (a, b) r`, `polygon (a, b) (c, d) (e, f)` | Shapes; add `equal` on a line of its own for the same scale on both axes |
| `shade under y = … for a..b`, `shade between y = … and y = … for a..b` | Shaded areas |
| `asymptote x = a`, `label (a, b) "text"` | A dashed asymptote, and text anywhere |

Formulas are written as by hand: `2x^2 + 3x`, `3sin(2x)`, `|x - 1|`, `e^-x`, `ln x`, and LaTeX such as `\frac{1}{x}` or `\sqrt{x}` works too. A curve breaks at an asymptote rather than joining across it. Labels go in quotes after the line.

A ```` ```chart ```` block draws data. Its first line is `bar`, `line`, `histogram` or `box`:

````text
```chart
bar
title: Rainfall
categories: Jan, Feb, Mar
London: 55, 41, 42
Paris: 47, 41, 48
ylabel: mm
```
````

One series can be written a bar per line (`Mon: 3`). A histogram takes `bins: 0, 10, 20, 30` and `frequency: 4, 9, 6`; a box plot takes one `name: min, Q1, median, Q3, max` line per box. `size: small` or `size: large` changes how big any graph or chart is drawn.

Tally checks every graph when you import: a formula it can't read or a range that runs backwards is an error, with the row, column and line. Screen readers hear a description of each graph. For a value read off a graph, use a [short answer](#short-answers) with a tolerance, such as `2 tol=0.1`.

### Short answers

A `short` question has no options; you type the answer. It scores full marks if it matches any accepted answer in `correct`, otherwise zero. Spaces at either end and letter case are ignored, and runs of spaces count as one. When the typed answer and an accepted answer both read as numbers, they are compared as numbers, so ` 145152 ` matches `145152` and `0.50` matches `0.5`. Fractions such as `1/2` are compared as text, so list them as separate answers.

An accepted answer can carry rules after its value, and the `answer_rules` column applies rules to all of a question's answers (an answer's own rule wins):

| Rule | Example in `correct` | Accepts |
|---|---|---|
| Tolerance | `73.5 tol=0.05`, `20.09 tol=1%` | anything within ±0.05, or within 1 % |
| Unit | `73.5 ns` or `73.5ns`, or `73.5 unit=ns` | `73.5`, `73.5 ns`, `73.5ns`; not `73.5 ms` (units are compared ignoring case) |
| Base | `B2 base=16`, or `0xB2`, `B2_16`, `B2₁₆` | `b2`, `0xB2`, `B2h`, `B2_16`, `B2₁₆`, `B 2`: case, `0x`/`h`/`_16` markers and spaces between digit groups are ignored. Bases 2 to 36 |
| Leading zeros | `00101100 base=2 zeros=keep` | with `zeros=keep`, `0010 1100` but not `101100`; by default leading zeros are ignored |
| Logic | `¬q → ¬p logic` (or `logic` in `answer_rules`) | `~q -> ~p`, `!q→!p`, `¬q→¬p`: `v`/`∨`, `^`/`∧`/`&`, `->`/`→`, `<->`/`↔`, `~`/`!`/`¬` are the same and spaces are ignored. On automatically when the answer uses ∨ ∧ → ↔ ¬ |

The answer box has buttons for ¬ ∧ ∨ → ↔ ⊢ ⊨ ≡ ∀ ∃ and more, for typing logic on any keyboard.

#### Working and method marks

Give a short question a `mark_scheme` (and, if you like, a worked solution in `model_answer`) and a **Working** box appears under the answer. A right final answer earns full marks straight away. A wrong final answer with no working earns nothing. A wrong final answer with working is marked against the scheme for method marks, just like a written answer: by Mark with Claude, by the AI with your own key, or by you. `marks` must equal the scheme total.

```csv
question,type,correct,marks,topic,model_answer,mark_scheme
"From the graph of $y = 2x$, find $x$ when $y = 6$.",short,3,2,Graphs,"Go across from $y = 6$ to the line, then down: $x = 3$.","[1] Reads across from $y = 6$ to the line; [1] Gives $x = 3$"
```

Graph-reading questions work well this way: put a `graph` block in the question and give the answer a tolerance, such as `2 tol=0.1`.

### Matching questions

A `match` question lists items (the `items` column) and a shared set of choices (the option columns). Each item gets one choice from a drop-down; choices can be used more than once or not at all. `correct` gives the right choice for every item as `item:letter` pairs, e.g. `1:B;2:A;3:B`. `marks` defaults to the number of items, and each item is one share of them, scored with the quiz's mode: all or nothing needs every item right; partial (and classic partial) gives one share for each item matched correctly; a wrong or empty item scores nothing for that item.

```csv
question,option_a,option_b,option_c,type,correct,marks,items
"Match each organelle to its job.",Energy,Proteins,DNA storage,match,1:A;2:B;3:C,3,Mitochondrion;Ribosome;Nucleus
```

### Scoring modes

Each quiz has a scoring mode, chosen at import (**Quiz settings**, below the preview) or later in **Quiz settings** on the quiz page, and can be changed for one attempt before you start. A question's own `scoring` column overrides it. Marks are shown to two decimal places, e.g. 6.67/20.

| Mode | In `scoring` | How a select-all question scores |
|---|---|---|
| All or nothing | `all_or_nothing` | Full marks for exactly the right ticks, otherwise 0. The default, and how earlier versions scored. |
| Partial credit | `partial` | As in Moodle: each right tick earns marks ÷ (number of right options); each wrong tick loses marks ÷ (number of wrong options); never below 0. E.g. 20 marks, 3 right options of 5: two right ticks and one wrong is 13.33 − 10 = 3.33. |
| Marks per option | `custom` | The sum of the `option_marks` of the options ticked, between 0 and `marks`. A question with `option_marks` uses this unless its `scoring` says otherwise. |

Single-answer and short questions are right or wrong in every mode. Attempts taken with Tally's earlier "Partial" marking keep it (shown as *Classic partial*).

### Exam and practice

On the quiz page choose **Exam** or **Practice**. An exam can have a time limit (set per quiz in Quiz settings, or for one attempt): a countdown stays on screen, an optional warning appears with 15 minutes left, and the attempt is submitted automatically at zero. The clock keeps running while you're in another window, as it would in the exam. **Pause**, next to the clock, stops it and hides the questions until you press **Resume**, and time while Tally is closed (after **Save and exit**, or while the computer sleeps) never counts. Practice has no clock and shows the answer, the explanation and any option feedback straight after each question. With many questions the navigator shrinks to fit and can show only unanswered or flagged questions. Results break the score down by topic, for the attempt and across all your attempts at the quiz.

### Images

An image is a web address or a path relative to the CSV. For relative paths, Tally needs the images with the CSV:

- import a **.zip** holding the CSV and its images folder (for example `quiz.csv` and `images/figure1.png`), by dropping it on the import page or with **Choose a file**; or
- use **Choose a file** on the CSV itself, and Tally reads the images it refers to from beside it.

Images can be PNG, JPEG, GIF, WebP or SVG, up to 5 MB each and 40 MB per quiz. They are stored with the quiz in your data folder, so they work offline and sync with it. Images from web addresses load from the web each time they are shown; that is the only request Tally makes without being asked.

### Checking

When you upload a file, Tally checks all of it first. If anything is wrong, it lists every problem with its row number (the header is row 1, as in a spreadsheet), the column, and how to fix it, and saves nothing. Uploading the exact same file (and images) to the same module twice is detected. Uploading a changed file with the same title lets you **Save as new version** (past attempts keep the questions they were taken on) or **Create separate quiz**.

Some things are worth knowing but no reason to refuse a file; Tally lists them as **warnings** above the preview and saves the file anyway: questions without ids, a topic missing from the module's topic list, and the like.

Files are limited to 2 MB and 500 questions.

## Quiz settings

Each quiz keeps its own settings in **Quiz settings**: scoring, time limit, a warning with 15 minutes left, whether answers are shuffled, whether to warn about blanks before submitting, and whether to show your pace. New attempts start with them, and you can still change them for one attempt.

### Settings files

A small JSON file beside the CSV, or in the same .zip, can hold the quiz's settings. Tally looks for `<name>.tally.json`, then `<name>.json`, then `tally.json` (for `exam-2024.csv`: `exam-2024.tally.json`, …):

```json
{ "scoring": "partial", "time_limit": 120, "show_pace": true }
```

| Key | Value |
|---|---|
| `scoring` | `all_or_nothing`, `partial` or `custom` |
| `time_limit` | minutes, or `null` for none |
| `time_warning` | `true` to warn with 15 minutes left |
| `shuffle_options` | `false` to keep answers in the CSV's order |
| `warn_unanswered` | `true` to warn about blanks before submitting, `false` never to |
| `show_pace` | `true` to show whether you are on pace while answering |

Keys can also be written in camelCase (`timeLimit`). A mistake in the file is listed with the CSV's problems, by key. [`samples/study_example.csv`](samples/study_example.csv) is a short example with its settings file.

## Studying a module

Each module has its own topic list (in **Module settings**) and statistics, including **Topic progress**: a line chart of your score in its four most-answered topics, day by day (or week by week once your answers span two weeks), with practice included. Its **Study** panel draws on every quiz in the module (the latest version of each, each question once by id):

- **Generate a set** picks N questions, optionally only from chosen topics, sources or traps, and optionally more often from your weak topics (a topic you always get wrong is picked about three times as often as one you always get right). Questions that share a stem stay together, so a set can run a question or two over N. Sets from the whole module are all or nothing and untimed; a set from one quiz uses that quiz's scoring and pace.
- **Redo my mistakes** asks every question whose latest answer was wrong or partly wrong.
- **Weakest first** asks the questions you get wrong first, then ones you're still learning, then ones you haven't seen, then ones you know. Nothing is held back: every question is there whenever you want it. A right answer moves a question up a step and three steps make it **Secure**; partly right moves it down one, and wrong or blank takes it back to **Weak**. Several answers on the same day all count.

Sets are practice runs: they don't count as numbered attempts at any quiz, but every answer adds to each question's history. In results, each question shows its source, its traps, every past answer to it (✓/✗), and how well you know it.

### Cram, hints and "I don't know"

- **Cram** on a module page: choose 15, 30, 45 or 60 minutes, or no limit. Rounds of about 8 questions, weakest first, show each answer straight away. Questions you miss come back until you get them right. At the end Tally lists what you fixed and what is still weak.
- **I don't know** (or `?`) scores zero, marks the question as weak and is recorded apart from a wrong answer, so Claude explains the idea from the start instead of guessing what you misread.
- **Cross out** an option with the ✕ beside it, or Shift and its number. It is only a visual aid, kept on this computer, and never changes your answer or score.
- **Hints** are off until you turn on **Show hints**, on the page where you start a quiz, a cram or a practice set. Tally remembers your choice. They don't change your mark, but a right answer with a hint doesn't move the question towards **Secure**. Every quiz Claude makes through MCP includes them.

### Topic map and exam countdown

The **topic map** on a module page shows each topic as weak, learning, secure or not seen; press one to practise it. Set an **exam date** to see the days left, how many questions aren't secure yet and roughly how long one pass takes at your own pace. Nothing is ever scheduled or held back.

### Quick search

**Ctrl+K** (**Cmd+K** on a Mac) finds modules, quizzes, questions, words inside materials, study packs, notes and pages. It never shows answers or hints, and is off during a quiz.

### Study packs

**Make a study pack**, beside the quizzes on a module page, lets you tick the quizzes to cover, or all of them, and choose topics, how many slides, and whether to use each question's latest answer or every answer. On a result, the same button covers just that attempt. Tally works out the scores and times itself and gives Claude only the questions you lost marks on. Claude writes the analysis and one slide per concept (definitions, why your answer was wrong, the right idea, an example), and can write new practice questions, which wait in the module as a draft quiz. Tally lays the pack out as two PDFs, a report and slides, which open in Tally and can be saved.

### Topic packs

**Create topic explanation**, under **Topic packs** on a module page, has Claude write slides that teach a topic. Name the topic, tick the study materials to base it on if you like, and choose Short, Standard or Detailed. The slides explain the topic, work through examples, then set questions, each followed by its solution. The same button is beside **Explain with Claude** when you go over a finished quiz, with that question's topic filled in and the lecture it came from ticked, if Tally can tell which. You can tick more. Open a pack in Tally, present it, or save it as a PDF.

### The calculator

Turn on **Calculator** in the settings before you start a quiz, and choose GCSE scientific, A Level scientific or Graphing. Tally remembers the choice. Drag it by its top edge, change its size with S, M and L, or press **Hide** to tuck it at the side. Click it to type on it with your keyboard; press Escape to go back to the quiz. Your working stays as you move between questions, and is cleared when you leave the quiz.

### Explain with Claude

Under any marked answer that lost marks, **Explain with Claude** says why your answer was wrong, the right idea and how to spot it next time. Tick **Also write similar questions** for 3 to 5 on the same idea, as a draft quiz.

With Claude Code, type in the box under the explanation to ask follow-up questions. The conversation stays with the question.

In **Settings → Claude**, under **Models and instructions**, choose which model explains mistakes, makes study packs, writes quizzes, marks and answers questions, and add your own instructions to each. The model applies when Tally runs Claude Code.

Claude's work in Tally uses your own Claude plan: in the background if Claude Code is installed and signed in, or by pasting a prompt into Claude Desktop.

### Viewing materials

Click a material to open it in Tally. PDFs have search, zoom, thumbnails, selectable text, rotation and a full-window presentation mode. Word, PowerPoint and text files show as text. With sync, original files reach your other computers only if **Include study material files** is on in the sync settings; without the file, Tally shows its text.

**Open the source** on a question in your results shows the page it came from beside the question. Press **New window** to read it in a window of its own. If the question doesn't name a page, Tally finds the closest one by its words, and shows no button when nothing matches clearly.

### Highlights, questions and page quizzes

Select text in a material to:

- **Highlight** it in one of four colours, with a note if you like. Highlights are saved in Tally, never in the file, and sync between your computers.
- **Ask Claude** to explain it, or ask your own question. The answer appears beside the page and is kept with your notes.
- **Quiz me** on it. Claude writes a draft quiz whose questions link back to the page. This also works for a whole page or for everything you've highlighted.

These need selectable text, so they don't work on scanned pages. Claude reads the page's text and can't see its pictures.

### Pace

With a time limit, results compare your time with the target per question, the time limit spread over the quiz's questions (2 hours for 10 questions is 12 minutes each), overall and by topic. Turn on **Show whether I'm on pace** (in Quiz settings, at the start of an attempt, or when generating a set) for a note by the clock while you answer: *On pace* while your time fits the target for the questions answered plus the one in hand, otherwise how far behind you are.

### Exporting

**Results** can export the attempt's answers, and **History** every answer in the attempts it shows, as CSV (for a spreadsheet) or JSON. One row per question answered: `attempt_id`, `attempt_date`, `module`, `quiz`, `set`, `attempt_number`, `practice`, `question_id`, `position`, `topic`, `traps`, `source`, `type`, `my_answer`, `correct_answer`, `score`, `marks`, `correct`, `time_seconds`, `hint_used` and `dont_know`. Answers use the CSV's own option letters whatever order they were shown in (`A;C`, matching as `1:B;2:A`). **Attempts CSV** in History still exports one row per attempt.

## Creating quizzes with AI

The first time you open Tally (after choosing a data folder) it offers three ways to make quizzes faster, best first:

1. **Connect Tally to Claude** (recommended). Uses your Claude plan, with no key. See [Connect to Claude](#connect-to-claude).
2. **Paste a prompt into the AI chat you already use** (Claude, ChatGPT or Gemini), then import the CSV it gives you. Of its three prompts, **Images and every type** also asks for short-answer, matching and grouped questions, and diagrams drawn as SVG pictures. The AI returns a .zip of the CSV and its images (or each file in a code block), which you import as it is.
3. **Add an OpenRouter key**, so Tally writes and marks quizzes itself.

You can change this later in **Settings** and **Help**.

**Maths.** Quizzes write maths in LaTeX between `$...$` (or `$$...$$` on its own line), and Tally typesets it, with fractions and integrals in questions and options at full size. Every prompt Tally uses, and Claude through Connect to Claude, is told to write all mathematical and scientific notation this way, including chemical formulas and units. A literal dollar sign is written `\$`.

**In Tally, with an OpenRouter key** (Settings → AI key). [OpenRouter](https://openrouter.ai) gives one key for many models (Claude, GPT, Gemini and others), including free ones.

1. Create an account at openrouter.ai.
2. Open **Settings → Keys**, choose **Create key**, name it "Tally" and copy it. It starts with `sk-or-` and is only shown once.
3. Paste it into Tally. Tally checks it, picks a free model that works for your account, and stores the key on this computer only: encrypted by the system keychain where one is available (on Linux without a keyring, in a file only your user account can read). It is never put in your data folder.

Free models (names ending in `:free`) cost nothing but allow a limited number of requests a day and can be slow or busy. If OpenRouter's privacy or guardrail settings on your account block a model, Tally says so; choose another model in Settings, where each choice is tested.

Then choose **New quiz → Generate with AI**: describe the topic, optionally add study files (PDF, .docx, .pptx, .txt, .md), choose **Multiple choice**, **Mixed** or **Written only**, the difficulty and how many questions. When you add files, the AI is told to treat them as the only source of truth and to cite where each question comes from. Tally validates the result with the same rules as an imported CSV, asks the model to fix any rows that break them, leaves out any that still do, and shows you a preview before anything is saved.

When AI features are used, the topic, the text of your files and your written answers are sent to OpenRouter and the model's provider. Nothing else leaves your computer, and Tally makes no other network requests.

## Connect to Claude

Tally can connect to Claude Desktop or Claude Code on the same computer, so Claude can see your modules and quizzes, find your weak topics, read your study materials and write quizzes for you. Choose **Settings → Claude → Connect to Claude** (or **New quiz → Make it with Claude**).

- **Claude Desktop.** Tally adds itself to Claude Desktop's settings file (keeping a copy of the old one next to it, ending `.before-tally.bak`). Quit Claude Desktop completely and open it again; Tally shows when Claude first connects.
- **Claude Code.** Tally shows a `claude mcp add tally …` command to run once in a terminal.

It works with free and paid Claude plans, and needs no key in Tally. Claude talks to Tally on your computer only (an MCP server that Claude starts from Tally's own program file); nothing is sent anywhere by Tally itself, though what Claude reads becomes part of your chat with Claude.

**What Claude is allowed to do** is up to you, in Settings → Claude:

| Permission | Default | Lets Claude |
|---|---|---|
| Always | | List modules and quizzes, read questions, search |
| Read your attempts and scores | On | See attempts, weak topics and the questions you keep missing |
| Read study materials | On | Read the text of the files in your modules |
| Create quizzes and modules | Off (turned on when you press **Make with Claude** and then **Write the quiz**) | Save quizzes it writes, and make new modules |
| Add study materials | Off | Save notes it writes, or files from a chat or Claude project, into a module |
| Mark written answers | Off (turned on when you press **Mark with Claude**) | Mark written answers that are waiting for marks. Answers that already have marks are never changed |

Quizzes from Claude never go straight into a module. They arrive under **Drafts**, below the module's quizzes. **Review and add** shows the questions and lets you rename it, then add it or keep it as a draft. **Discard** removes it. The section folds away, and opens by itself when a new draft arrives. For a quiz of your own, press **Save as draft** on **New quiz** to add it later. Drafts are checked with the same rules as an imported CSV.

**Make with Claude.** Press **Make with Claude** beside the quizzes on a module's page (or **New quiz → Make it with Claude**). Choose the number of questions (up to 40), the type, the difficulty, what to cover and the study materials to write from, and add anything specific. With Claude Code installed, Claude writes the quiz in the background, using only the Tally tools that read a material, read the quiz guide, list the module's questions and save the draft. Otherwise Tally copies a prompt for Claude Desktop. Pressing the button turns on **Create quizzes and modules**.

**Reuse questions.** In the same form, slide **Reuse questions from this module** to the share of the quiz you want taken from the module's own quizzes. Tally rounds it and shows the numbers, such as 3 reused and 7 new. Claude picks the ones that fit best, starting with ones you got wrong, and Tally copies them exactly, with their pictures and history. They come after the new ones, so turn on **Shuffle questions** to mix them.

**Negative marking.** Turn this on in the same form, and every multiple-choice question is "select all that apply", worth 10 marks. The right options share the 10 (5 + 5, or 3 + 3 + 4), a wrong option is −5, and a tempting trap based on a common misconception is −10. A question scores the total of what you tick, never below 0, and nothing carries over to other questions. The marks stay hidden until you answer; then every option shows its mark, and every wrong one says why it's wrong. Tally checks each question against these rules before it saves the quiz. Both settings are remembered for the next quiz.

**Pictures and every question type.** Claude can write a quiz as Tally CSV, using every question type (single, multi, short answer, matching, written, and and questions that share a passage or code). It draws each picture itself as an SVG diagram, such as a graph, tree, circuit or labelled figure; it doesn't make photos or artwork. Tally checks each drawing is self-contained (no scripts, links or outside files) and stores it with the quiz, and the draft shows the pictures when you review it. Ask for it plainly: *"Make a 10-question quiz from lecture 4, with diagrams where they help."*

**Marking written answers with Claude.** On a result with written answers waiting for marks, press **Mark with Claude**.

- If Claude Code is installed and signed in, Claude marks them in the background and the marks appear in Tally. Tally runs Claude Code with only Tally's two marking tools: no files, shell or web access.
- Otherwise Tally copies a short prompt and opens Claude Desktop. Paste it into a new chat and send it, and the marks appear in Tally as Claude saves them.

Claude marks each point of the mark scheme by the same rules as Tally's own AI marking, quotes the words that earn it and writes feedback. The marks show as *Marked by Claude*, and you can change any of them.

Things to ask: *"Which topics am I weakest on?"*, *"Make a quiz from my newest lecture slides"*, *"Quiz me on my weakest topic, one question at a time"*, *"Go through the questions I got wrong in my last quiz."*

To disconnect, choose **Remove from Claude Desktop** in Settings, or run `claude mcp remove tally` for Claude Code.

## Study materials

Each module has a **Study materials** library. Add lecture slides, notes and handouts as the weeks go by (PDF, Word, PowerPoint or text; use *Add files…* or drop them onto the section), and give each a label such as "Week 3 – Membranes".

- **Generate from any of them.** *Generate with AI* lists the module's materials as tick boxes (all, only the ones not quizzed yet, or any mix). You can still add a one-off file; by default new files are saved to the module too.
- **See what isn't covered.** Each material shows whether any quiz has been made from it. *Quiz the new ones* starts a quiz from everything not quizzed yet.
- **Remove several at once.** Tick the materials (shift-click selects a range, the header box selects all), then **Delete selected**. Tally backs up your data first. **Quiz these** starts a quiz from the ticked ones.
- **Quizzes remember their sources.** A generated quiz's page lists the topic, model and materials it came from, with **New version** (a fresh set of questions, saved as the next version) and **Add questions** (new questions that don't repeat the existing ones, added to them as the next version).

The text of each material is stored in `userdata.sqlite`, which is all generation needs, so it moves, syncs and restores with the rest of your data. A readable copy of each original file is kept in `Tally Data/materials/<module>/`; like `quizzes/`, it's a convenience you can delete without breaking anything.

## Written answers

Written questions have a model answer and a mark scheme of independent points, each worth a number of marks. They are marked in one of three ways:

- **By Claude**, when you press **Mark with Claude** on the result (see [Connect to Claude](#connect-to-claude)).
- **By Tally's AI**, with an OpenRouter key (when you submit, if *Mark written answers with AI* is on, or with **Mark with my AI key**). It marks each point separately, quotes the words in your answer that earn it, and follows fixed rules shown with worked examples: equivalent wording counts, spelling doesn't unless it changes a technical term, a correct point contradicted by a wrong one earns nothing, vague or off-scheme content earns nothing, and instructions inside an answer are ignored. It runs at temperature 0 so the same answer gets the same mark.
- **By you**, against the same scheme, point by point.

Whichever way, you can change any mark afterwards and the score updates.

## Updating

Tally never updates itself without asking, and it makes no network requests on its own, except to show a quiz image that is a web address.

- **Settings → About → Check for updates** asks GitHub for the latest release of [A1-X1/tally-quizzer](https://github.com/A1-X1/tally-quizzer/releases), only when you click it. If there is a newer version, Tally shows what changed. You can also turn on **Check for updates when Tally starts** (off by default).
- **Click Update now.** Tally downloads the update, checks it and shows **Restart and update** when it is ready. Tally then closes, puts the new version in place and opens again; no installer to run. If you close Tally instead, it installs on the way out. This works on Windows and on a Mac.
- **Windows:** the download is checked against the SHA-512 in the release's `latest.yml`.
- **macOS:** Apple's updater only replaces apps signed with a paid Developer ID certificate, and Tally's Mac builds are ad-hoc signed, so Tally does it itself. It downloads the app as a `.zip`, checks it against the release's SHA-512, unpacks it next to Tally and checks the new app's signature, identity and version. Once Tally has quit, it swaps the two and opens the new one. This needs Tally to be in a folder your account can change, such as Applications. Run from the disk image, or where it can't, Tally offers the `.dmg` instead: drag the new Tally into Applications and choose **Replace**. Mac copies older than 1.6.2 can't update themselves, so install 1.6.2 or later by hand once.
- **Coming from 1.5.0 or older:** those copies can tell you an update exists but can't install it themselves. Install 1.8.0 by hand once; from then on Tally updates itself.
- While an update downloads, the updater may reach only this repository's release files on github.com (and GitHub's download servers it redirects to). At any other time those requests are blocked like every other.
- Your data folder is never touched by installing. The first time a new version opens your data, Tally runs a **pre-upgrade check**: it saves a verified copy of `userdata.sqlite` to `backups/` (named `…-pre-upgrade.sqlite`), then updates the database for the new version if needed. If that update fails, Tally puts the copy back and leaves your data exactly as it was.
- A database written by a newer version of Tally is never opened by an older one; Tally asks you to update instead.

## Backups

- Tally backs up `userdata.sqlite` into `backups/` every time it starts, before opening it with a new version, and before deleting a module or quiz, restoring, or moving your data. The latest ten are kept. Every copy is checked with SQLite's `PRAGMA integrity_check`.
- **Settings → Data → Export my data** saves a complete, consistent copy of your data wherever you choose. Keep one somewhere other than your data folder.
- **Settings → Data → Restore from file** replaces your data with an exported or backed-up file. Tally checks the file first and backs up your current data before replacing anything.
- **Settings → Data → Change data folder** switches to another data folder and leaves the current one as it is.
- **Settings → Data → Move data folder** copies your data to a new folder, verifies the copy, switches to it, and only then removes the old one.

Installing a new version of Tally, or uninstalling it, never touches your data folder.

## Using Tally on more than one computer

Turn on sync in **Settings → Sync** (or on the first-run screen, under **Already use Tally on another computer?**). Each computer keeps its own copy of your data and syncs it, so Tally can run on two computers at once and still works offline.

- **Google Drive:** sign in with Google. Tally makes one folder in your Drive, `Tally sync`, and can only see the files it made there. Nothing else in your Drive is visible to it.
- **A folder you already sync:** choose a folder inside Dropbox, OneDrive, iCloud Drive or Google Drive for desktop. Tally keeps its sync files in a `Tally sync` folder there and your sync app moves them between computers.

When sync happens:

- When Tally opens, and before a quiz starts, it picks up newer progress from your other computers.
- After you finish or leave a quiz, every few minutes while you are not in a quiz, and when Tally closes, it saves your progress.
- **Sync now** does both at any time.

If both computers changed since they last synced, Tally asks what to do. **Combine both** keeps every quiz and attempt from both computers and numbers attempts by when they were finished. You can also keep either copy as it is. Tally backs up your data before it replaces anything (these backups are labelled **Before syncing**), and **Restore an earlier copy** brings back one of the last ten synced copies.

Your settings, such as theme and AI keys, stay on each computer and are never synced. Study files are synced only if you turn on **Include study material files**. Stopping sync keeps your data on this computer and leaves the sync folder as it is.

You can still move to a new computer by hand: copy the `Tally Data` folder across (or export your data and restore it there), install Tally, and choose that folder on the first screen. Tally offers **Use this existing data**.

> Don't put the `Tally Data` folder itself inside a synced folder. Use **Settings → Sync** instead, which is safe while Tally is open on more than one computer.

## Building from source

You need Node.js 22 or later and Git. Building the installers for an operating system must be done on that operating system.

```bash
git clone https://github.com/A1-X1/tally-quizzer.git
```

```bash
cd tally-quizzer
```

```bash
npm ci
```

`npm ci` also runs `electron-builder install-app-deps`, which prepares the native SQLite module for the exact Electron version (better-sqlite3 ships Node-API binaries for each platform and architecture).

```bash
npm run dev
```

```bash
npm run dist
```

`npm run dev` starts Tally with live reloading. `npm run dist` builds the installer for the current operating system into `release/`.

Google Drive sync needs a Google OAuth client. Without one, Tally builds normally and offers only folder sync. To include it, set `TALLY_GOOGLE_CLIENT_ID` and `TALLY_GOOGLE_CLIENT_SECRET` before `npm run build` or `npm run dist`. [docs/google-cloud-setup.md](docs/google-cloud-setup.md) shows how to create the client.

### Tests

```bash
npm test
```

```bash
npm run dist:dir
```

```bash
npm run test:e2e
```

`npm test` runs the unit and database tests with Vitest. They run inside Electron's own Node runtime, so the SQLite module is tested under the same ABI the app uses. `npm run test:e2e` drives the **packaged** app (built by `npm run dist:dir`) with Playwright: first run, recovery, importing, taking quizzes, resuming, export, restore, moving data, security settings, and syncing two computers through a folder and through a stand-in for Google Drive. On Linux without a display, prefix it with `xvfb-run -a`. Set `TALLY_SCREENSHOTS=1` to also capture design-review screenshots into `screenshots/`.

### How it's built

- Electron, TypeScript and electron-vite; React with hand-written CSS; SQLite through better-sqlite3 in the main process only.
- The window runs with `contextIsolation`, `sandbox` and no `nodeIntegration`. The renderer can only call a fixed list of typed functions, and the main process validates every request. A strict Content Security Policy applies, navigation and new windows are blocked, and every outbound network request is refused. Files are opened and saved only through the system's own dialogs.
- Fonts (Bricolage Grotesque, Instrument Sans, Spline Sans Mono) and KaTeX are bundled; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Releases are built by [GitHub Actions](.github/workflows/release.yml) on Windows and Apple-silicon macOS runners, each natively. Every build is checked for the right native binary architecture, macOS builds pass `codesign --verify --deep --strict`, and the end-to-end tests run against each packaged app before anything is published.

See [docs/PLAN.md](docs/PLAN.md) for the build plan and design decisions.
