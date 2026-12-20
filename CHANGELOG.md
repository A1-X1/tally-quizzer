# Changes

Each version's section becomes its release notes, which Tally shows under **What's new** when it offers the update.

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
