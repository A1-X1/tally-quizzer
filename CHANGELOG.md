# Changes

Each version's section becomes its release notes, which Tally shows under **What's new** when it offers the update.

## 1.12.0

**Negative marking.** Turn it on in **Make with Claude**, and every multiple-choice question is “select all that apply”, worth 10 marks. Right options share the 10, a wrong one is −5, and a tempting trap is −10. A question never scores below 0. The marks stay hidden until you answer; then every option shows its mark, and every wrong one says why it’s wrong.

**Reuse your own questions.** Slide **Reuse questions from this module** to choose how much of a new quiz comes from the module's quizzes. Claude picks the best fit, starting with ones you got wrong, and they keep their history.

**Drafts with negative marking hide their answers** when you look them over, until you press **Show answers**.

## 1.11.1

Fixed: a study pack covering many mistakes, with practice questions ticked, could stop with “Claude finished without saving a study pack”. Tally sent Claude more than it could be shown at once. It now sends it in smaller pages.

## 1.11.0

**A calculator in quizzes.** Turn on **Calculator** in a quiz's settings before you start, and choose GCSE scientific, A Level scientific or Graphing. Drag it anywhere, change its size, or hide it to the side; your working stays while you move between questions.

- **GCSE:** exact fractions and surds, trig, prime factors, recurring decimals, statistics, tables and ratio.
- **A Level:** adds calculus, equations and inequalities, complex numbers, matrices, vectors, number bases and distributions.
- **Graphing:** draws up to ten functions and finds roots, turning points, intersections and areas, with tables, statistics and equations.

**Topic packs.** **Create topic explanation**, on a module page or beside **Explain with Claude** after a quiz, has Claude write a slideshow that teaches a topic: the explanation with diagrams, worked examples, then questions, each with its solution on the next slide. From a question, its topic and the lecture it came from are already chosen, and you can add more. Base it on your own lectures, choose how long it is, and open it in Tally or save it as a PDF. This changes Tally's data format, so update Tally on every computer you sync.

## 1.10.4

Fixed: quitting Tally while Claude was working left Claude to finish in the background, using your limit. Quitting now stops it.

## 1.10.3

**A Drafts section on each module.** Quizzes from Claude, such as the practice questions from a study pack, now wait under **Drafts** below your quizzes, until you add or discard them. It folds away, and opens by itself when something new arrives.

**Keep as draft.** Look through a draft, rename it if you like, and decide later.

**Save as draft on New quiz.** Import or generate a quiz and add it to the module another day. Its settings are kept.

**Latest Opus, Sonnet and Haiku.** Choose these under **Settings → Claude** to follow new models without changing the setting.

Fixed: the menus in matching questions showed maths as code, such as `$\neg A$`. They now show it properly.

## 1.10.2

**Cross out answers.** Press the ✕ beside an option to rule it out, and again to bring it back. Or press Shift and the option's number. It's only a visual aid: it never changes your answer or your score, and choosing a crossed-out option brings it back.

**Choose the model for each task.** In **Settings → Claude**, pick Opus, Sonnet, Haiku, Fable or any other model for each thing Claude does: explaining mistakes, study packs, quizzes, marking, and questions about your materials.

**Your own instructions.** Under each task, add instructions to Claude's system prompt, such as “start with an everyday analogy”. They also apply in Claude Desktop and with an AI key.

**Ask follow-ups about a mistake.** An explanation from Claude is now a small conversation under the question. Type in the box below it to ask more, and the answers stay with the question. This needs Claude Code.

**The source in its own window.** Press **Open the source**, then **New window**, to keep the document beside your questions, or on another screen. It opens at the page you were reading.

**See when Claude is working.** A small turning ring with the time so far shows at the foot of the sidebar, whichever page you're on. If something goes wrong, the reason stays there until you dismiss it.

Fixed: on Windows, **Stop** could leave Claude working in the background.

## 1.10.1

**Make with Claude.** A new button beside the quizzes on every module page. Choose how many questions, the type, the difficulty, what to cover and which study materials to use, and add anything specific. Claude writes the quiz and it waits in the module as a draft, with tables, graphs and diagrams where they help. With Claude Code installed there's nothing to paste. It's in **New quiz** too.

- **Show hints** has moved out of Settings to where you start: a quiz's page, **Cram** and practice sets. Tally remembers your last choice. A quiz without hints now says so.
- **Make a study pack** is now beside the Quizzes heading on a module page too. Press it to choose which quizzes to cover. Choose **Ones I still get wrong** or **Every mistake I’ve made**.
- Settings now makes clear that Claude's switches are permissions.

## 1.10.0

**Sync between computers?** Update them all: 1.9.0 can't open data from this version.

**Cram mode.** Press **Cram** on a module and choose 15, 30, 45 or 60 minutes, or no limit. Short rounds ask your weakest questions first and show each answer straight away. Questions you miss come back until you get them right.

**Highlights and notes.** Select text in a course material, pick a colour and add a note. They're saved in Tally, not in your file, and sync between your computers.

**Ask Claude.** Select text and press **Explain this**, or ask your own question. The answer appears beside the page and stays with your notes.

**Quiz me on this page.** Claude writes a draft quiz from a page, some selected text or your highlights. Each question links back to its page.

**I don't know.** A button under every answer, or press `?`. It scores zero and marks the question as weak, and Claude explains the idea from the start.

**Hints.** Quizzes Claude makes now come with a hint for every question. They stay hidden until you turn on **Show hints** in Settings, or for one attempt. A right answer with a hint keeps its mark but doesn't count towards **Secure**.

**Quick search.** Ctrl+K (Cmd+K on a Mac) finds any module, quiz, question, material, study pack, note or page.

**Topic map and exam countdown.** See which topics are weak, learning, secure or not seen, and press one to practise it. Set an exam date to see the days left and roughly how long the rest takes at your pace. Nothing is held back.

**Fixed**

- Working typed for a short answer looked empty when you came back to the question, though it was saved.
- Topics that differed only in capitals were listed twice in the Study panel.
- Text Claude writes for study packs and explanations can no longer load pictures from the web, however they're written.

## 1.9.0

**Study packs.** Tick the quizzes to cover, or all of them, and press **Make a study pack**. Claude goes through the questions you lost marks on and writes a report and a slide for each concept you missed: definitions, why your answer was wrong, the right idea and an example. Tally makes them into PDFs, and new practice questions wait in the module as a draft quiz. A result has the same button for one attempt. It uses your own Claude plan.

**A PDF viewer.** Course materials and study packs open inside Tally, with search, zoom, thumbnails, selectable text and a full-window presentation mode. Word, PowerPoint and text files show as text.

**Open the source.** In your results, see the page a question came from beside the question. New quizzes made by AI name the page; for older ones Tally finds the closest page by its words.

**Explain with Claude.** Under any answer that lost marks: why it was wrong, the right idea and how to spot it next time, with similar questions if you want them.

**Weakest first replaces Review due.** Tally no longer holds questions back for days. Every question is always available: the ones you get wrong first, then ones you're learning, then new ones, then ones you know.

**Fixed**

- **Add questions** failed on quizzes with short answers or without exactly five options, and lost ids, sources, pictures and mark schemes.
- The last words typed just before submitting could be lost.
- Combining two computers could lose or change matching answers.
- An accepted answer of 1/2 marked "1" as right.
- Written answers waiting for marks counted as wrong in statistics.
- The **Mark written answers** switch in Settings didn't save.
- Claude can now see your typed answers, working and matches.
- **Practise it** on the dashboard now practises that topic, and most-missed questions are tracked by question rather than by wording.
- AI quizzes with graphs or code sometimes failed to import, and a correct answer of "4" could be read as option D.
- PowerPoint slides are numbered in the order they're shown.

## 1.8.0

**Updates install inside Tally.** Click **Update now**, then **Restart and update**: Tally downloads the new version, checks it and replaces itself, on Windows and on Macs. No installer or .dmg to download. Tally 1.5.0 and older can't update themselves, so install 1.8.0 by hand once; after that it updates itself.

**Graphs and charts, drawn by Tally.** A question, option or explanation can contain a `graph` block (functions, points, lines, shading, asymptotes, polar and parametric curves) or a `chart` block (bar, line, histogram, box plot). Tally works out every point itself, so the curves are exact, the labels are typeset and the colours suit light and dark mode. See **Help → Graphs and charts**.

**Maths is always LaTeX.** Quizzes Claude writes must put maths in LaTeX, in the question text as well as the options and answers, or Tally sends them back to fix. When you import a CSV with maths written as plain text (x^2, sqrt(x), <=), Tally warns you, and **Write maths as LaTeX** fixes it in one click.

**Working and method marks.** A short-answer question can have a mark scheme. A **Working** box then appears under the answer: a right final answer gets full marks, and if it is wrong, the working is marked against the scheme for method marks, by **Mark with Claude**, by the AI or by you. This suits graph-reading questions ("find $x$ when $y = 6$").

**Topic progress.** Each module page charts your score in its main topics day by day or week by week.

**Studying a module.** A module's **Study** panel makes practice sets weighted towards your weak topics, has **Redo my mistakes**, and brings questions back for review after 1, 3, 7, 14, 30 and 60 days. Every answer can be exported as CSV or JSON.

**More kinds of question:** short typed answers (with tolerances, units, bases and logic), matching, any number of options, per-option marks and feedback, questions that share a passage or picture, and Markdown, code and images. Import a .zip of a CSV and its images; Claude can draw diagrams as SVG. A `<name>.tally.json` file beside a CSV can set its scoring and time limit. Older CSVs import and score as before.

**Also new:**
- **Pause** next to the quiz clock stops it and hides the questions until you press **Resume**.
- **Change data folder** in Settings, under Data, switches Tally to another data folder.

**Fixes:**
- Sync no longer leaves one computer empty while both say **Up to date**. Each computer keeps its own record in the sync folder, and an empty computer takes your data the next time it syncs.
- The quiz clock keeps running when you switch to another window, as in an exam, and stops only when you pause or leave the quiz.
- Practice sets made on two synced computers stay together after **Combine both**.

**Builds:** Tally is now released for Windows and for Macs with Apple silicon. 1.5.0 is the last version for Linux and Intel Macs.
