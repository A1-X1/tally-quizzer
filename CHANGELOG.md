# Changes

Each version's section becomes its release notes, which Tally shows under **What's new** when it offers the update.

## 1.7.2

**Fixes:**
- After updating from 1.7.0, a computer with no data could still say **Up to date** and stay empty. This happened when it had saved its empty copy to the sync folder after the other computer's last save. An empty copy no longer hides one with your data, so the empty computer now takes your modules, quizzes and results the next time it syncs.

## 1.7.1

**Pause a quiz.** A **Pause** button next to the clock stops it and hides the questions until you press **Resume**.

**Fixes:**
- The quiz clock no longer stops when you switch to another window. It runs while the quiz is open, as it would in an exam, and stops only when you pause or leave the quiz.
- Sync could leave one computer empty while both said **Up to date**. This happened when both computers saved to the sync folder before the sync app (such as Google Drive for desktop) had passed the first one's save to the other. Each computer now keeps its own record in the folder, so neither can hide the other's save. A computer with no data takes the other's data when it next syncs, without asking.

## 1.7.0

**Claude can draw pictures for your quizzes.** Connected to Tally, Claude can now make quizzes with diagrams it draws (graphs, trees, circuits, labelled figures) and with every question type: short answer, matching, questions that share a passage or code, and exam presets. The draft shows the pictures when you review it.

**Change data folder.** In Settings, under Data, switch Tally to another data folder, such as a copy synced from your other computer, or start new data somewhere else. Your current data stays where it is.

**Intel Macs.** Tally is now built for Windows and Macs with Apple silicon. 1.6.2 is the last version for Intel Macs.

## 1.6.2

**Macs update inside Tally too.** Click **Update now**, then **Restart and update**: Tally downloads the new version, checks it, and replaces itself in Applications. No .dmg to download. This copy has to be installed by hand once; from then on it updates itself, as on Windows.

**Fixes:**
- Typing straight after a symbol button (¬, →, ∧ and the rest) under a short answer carries on after the symbol, instead of sometimes jumping back in front of what you typed.

**Linux builds have stopped.** Tally is released for Windows and macOS only. 1.6.1 is the last Linux AppImage.

## 1.6.1

**Fixes:**
- A question whose per-option marks are thirds written as decimals (3.33 or 3.3333 for each of three right options) imports instead of being refused for falling just short of its marks. Ticking all the right options scores full marks.
- The **Images and every type** prompt now asks for FC1 option marks that add up to exactly 10.

## 1.6.0

**Updates now come from this repository and install inside Tally.** On Windows and with the Linux AppImage, click **Update now**, then **Restart and update**: no installer to download. On a Mac, Tally offers the new `.dmg`. Copies older than 1.6.0 still check the original project, so install this one by hand.

**Exam presets.** Choose **FC1**, **CS1** or **ELA** when you import (or per module, or in a settings file beside the CSV) to set the quiz up like the real exam: scoring, time limit and a warning about blank answers. Tally checks the file against the exam's rules as it imports.

**Studying a module.** A module's **Study** panel draws on all its quizzes:
- **Generate a set** of N questions by topic, source or trap, weighted towards your weak topics.
- **Redo my mistakes** asks every question you last got wrong or partly wrong.
- **Review due** brings questions back after 1, 3, 7, 14, 30 and 60 days.

Results show each question's past answers, the traps you fell for, and your pace against the exam's target. Every answer can be exported as CSV or JSON.

**More kinds of question:**
- Any number of options.
- Short typed answers, with tolerances, units, number bases and logic.
- Matching questions.
- Questions that share a stem, such as a table or a trace.
- Per-option marks and feedback, and pinned options.
- Partial credit as in Moodle.
- Markdown, tables, code, natural-deduction proofs and images in questions.

Import a .zip of a CSV and its images. In **Help**, the new **Images and every type** prompt asks Claude, ChatGPT or Gemini for all of these, drawing diagrams as pictures, and for your exam's rules; it returns a .zip you import as it is. New optional CSV columns: `id`, `source` and `traps`. Every CSV from earlier versions imports and scores exactly as before.

**Fixes:**
- Practice sets made on two synced computers stay together after **Combine both**.
- Some page styles that weren't being applied now are.
