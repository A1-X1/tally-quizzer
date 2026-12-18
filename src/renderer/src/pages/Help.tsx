import { useEffect } from 'react'
import { api, errorMessage } from '../api'
import { Icon } from '../components/Icon'
import { QuestionPreview } from '../components/QuestionView'
import { ChatGuides } from '../components/AiSetup'
import { useToast } from '../components/ui'
import { href } from '../lib/router'
import type { ParsedQuestion } from '../../../shared/types'
import { PRESETS, PRESET_IDS } from '../../../shared/presets'

const SECTIONS = [
  { id: 'start', label: 'Quick start' },
  { id: 'csv', label: 'CSV columns' },
  { id: 'files', label: 'Template and sample' },
  { id: 'errors', label: 'Import errors' },
  { id: 'presets', label: 'Exam presets' },
  { id: 'study', label: 'Sets, review and export' },
  { id: 'ai', label: 'Create quizzes with AI' },
  { id: 'data', label: 'Data and devices' }
]

const SINGLE_EXAMPLE: ParsedQuestion = {
  row: 2,
  prompt: 'Which connective is false only when the antecedent is true and the consequent is false?',
  type: 'single',
  marks: 1,
  topic: 'Propositional logic',
  explanation: 'An implication P → Q fails only when P is true and Q is false.',
  options: [
    { label: 'A', text: 'Conjunction', isCorrect: false },
    { label: 'B', text: 'Disjunction', isCorrect: false },
    { label: 'C', text: 'Implication', isCorrect: true },
    { label: 'D', text: 'Biconditional', isCorrect: false },
    { label: 'E', text: 'Exclusive or', isCorrect: false }
  ]
}

const MULTI_EXAMPLE: ParsedQuestion = {
  row: 3,
  prompt: 'Which of these are tautologies?',
  type: 'multi',
  marks: 2,
  topic: 'Propositional logic',
  explanation: 'A, C and E are true under every assignment; B is a contradiction and D is contingent.',
  options: [
    { label: 'A', text: '$P \\lor \\neg P$', isCorrect: true },
    { label: 'B', text: '$P \\land \\neg P$', isCorrect: false },
    { label: 'C', text: '$P \\to P$', isCorrect: true },
    { label: 'D', text: '$P \\to Q$', isCorrect: false },
    { label: 'E', text: '$\\neg(P \\land \\neg P)$', isCorrect: true }
  ]
}

const MARKS_EXAMPLE: ParsedQuestion = {
  row: 4,
  prompt: 'Which of these are prime? Each right tick earns 5 marks and each wrong tick loses 5.',
  type: 'multi',
  marks: 10,
  topic: 'Number theory',
  explanation: '2 and 11 are prime; $9 = 3^2$ and $15 = 3 \\times 5$.',
  options: [
    { label: 'A', text: '2', isCorrect: true, marks: 5 },
    { label: 'B', text: '9', isCorrect: false, marks: -5 },
    { label: 'C', text: '11', isCorrect: true, marks: 5 },
    { label: 'D', text: '15', isCorrect: false, marks: -5 }
  ]
}

const SHORT_EXAMPLE: ParsedQuestion = {
  row: 5,
  prompt: 'How many subsets does a set with 4 elements have?',
  type: 'short',
  marks: 1,
  topic: 'Sets',
  explanation: 'Each element is in or out: $2^4 = 16$.',
  answers: ['16'],
  options: []
}

const COLUMNS: { name: string; required: boolean; rule: string }[] = [
  {
    name: 'id',
    required: false,
    rule: 'A name for the question that stays the same when you edit it, such as cs1-2023-q7; unique in the file. History follows a question by its id across versions and quizzes. Without one, Tally makes one from the text and warns.'
  },
  { name: 'question', required: true, rule: 'The question text, in Markdown: tables, lists, code, images and line breaks. Maths in $…$.' },
  {
    name: 'option_a, option_b, …',
    required: false,
    rule: 'The options: at least two for single and multi. Add option_f, option_g, … for more than five. Empty options at the end are fine; an empty option before a filled one is not. Options must differ.'
  },
  {
    name: 'type',
    required: true,
    rule: 'single (one correct answer), multi (one or more), short (a short typed answer, marked automatically), match (match each item to an option) or written (a typed answer marked against a mark scheme).'
  },
  {
    name: 'correct',
    required: true,
    rule: 'single and multi: the correct letters, separated by semicolons: C, or A;C;E. short: every accepted answer, separated by semicolons: 0.5;1/2, each with optional rules such as 73.5 ns tol=0.05 or B2 base=16. match: item:letter pairs, 1:B;2:A. written: empty.'
  },
  { name: 'marks', required: false, rule: 'A positive number such as 1, 2 or 0.5. Empty means 1, or with option_marks the most the question can score.' },
  { name: 'explanation', required: false, rule: 'Shown after the question is marked. Say why the answer is right.' },
  { name: 'topic', required: false, rule: 'A short subtopic name, used for the per-topic breakdown and for picking practice sets.' },
  { name: 'source', required: false, rule: 'Where the question comes from, such as 2023 paper Q4. Shown in review; sets can be drawn from chosen sources.' },
  { name: 'traps', required: false, rule: 'The mistakes the question is built to catch, separated by semicolons: off-by-one;sign error. Wrong answers list them under Traps fallen for.' },
  { name: 'image', required: false, rule: 'An image above the question: a web address, or a path relative to the CSV such as images/fig1.png (import a .zip of the CSV and its images).' },
  {
    name: 'option_marks',
    required: false,
    rule: 'Marks per option, in order, separated by semicolons: 5;5;-5;-5. The score is the sum for the ticked options, never below 0 or above marks.'
  },
  {
    name: 'scoring',
    required: false,
    rule: 'This question’s scoring, overriding the quiz’s: all_or_nothing (exactly right or 0), partial (Moodle-style: + marks ÷ right options per right tick, − marks ÷ wrong options per wrong tick, never below 0) or custom (option_marks).'
  },
  {
    name: 'group, group_stem',
    required: false,
    rule: 'Rows with the same group share a stem (text, a table or an image), given in group_stem on the first row. A group’s rows must be next to each other; shuffling keeps them together.'
  },
  {
    name: 'option_feedback',
    required: false,
    rule: 'One comment per option, separated by semicolons, shown after answering: Yes;;No. Write \\; for a semicolon inside a comment.'
  },
  {
    name: 'pin',
    required: false,
    rule: 'Options that never move when answers are shuffled: E or D;E. “None of the other answers” and options that name other options are pinned automatically.'
  },
  {
    name: 'answer_rules',
    required: false,
    rule: 'Short answers: rules for all accepted answers: tol=0.05, tol=1%, unit=ns, base=16, zeros=keep, logic.'
  },
  { name: 'items', required: false, rule: 'Matching questions: the items to match, separated by semicolons. Each is matched to one of the options.' },
  { name: 'model_answer', required: false, rule: 'Written questions only: a full-mark answer, shown after marking.' },
  {
    name: 'mark_scheme',
    required: false,
    rule: 'Written questions only: each creditworthy point as [marks] description, separated by semicolons, e.g. [2] Names the mitochondrion; [1] Mentions ATP. Add (accept: …) or (do not accept: …) inside a point.'
  }
]

const ERRORS: { problem: string; fix: string }[] = [
  {
    problem: 'This row has 12 fields but the header has 11.',
    fix: 'A value contains a comma but is not in double quotes. Wrap it: "Paris, France".'
  },
  {
    problem: 'A single-answer question must have exactly one correct letter.',
    fix: 'Keep one letter in correct, or change type to multi.'
  },
  {
    problem: '"A,C" uses the wrong separator.',
    fix: 'Use semicolons between letters: A;C.'
  },
  { problem: 'Option D is the same as option B.', fix: 'Every option in a question must be different. Replace one.' },
  { problem: 'Option C is empty, but option D after it is filled in.', fix: 'Fill in option C, or move the later options up so there are no gaps.' },
  { problem: '"D" points to option D, which is empty.', fix: 'Point correct at a filled-in option, or fill in option D.' },
  { problem: '"5;5;-5" gives 3 marks, but the question has 4 options.', fix: 'Give one number per option in option_marks, in order A to D.' },
  { problem: 'The image "images/fig1.png" is a file next to the CSV, but this import has no images with it.', fix: 'Import a .zip of the CSV and its images folder, or use Choose a file on the CSV.' },
  { problem: '"0.5;1;2" gives 3 entries, but the question has 4 options.', fix: 'In option_feedback, give one entry per option; leave one empty as ;; and write \\; for a semicolon inside an entry.' },
  { problem: 'Custom scoring needs per-option marks.', fix: 'Fill in option_marks, or set scoring to all_or_nothing or partial.' },
  { problem: 'No match is given for item 3.', fix: 'In a match question, correct needs one item:letter pair for every item: 1:B;2:A;3:C.' },
  { problem: 'Group "trace1" continues here, but its earlier rows end at row 4.', fix: 'Keep a group’s rows next to each other, or give the later rows another group name.' },
  { problem: '"tol=five" needs a number such as tol=0.05, or a percentage such as tol=1%.', fix: 'Write the tolerance as a number or a percentage after tol=.' },
  { problem: 'The id "q7" is already used on row 4.', fix: 'Give every question its own id, or leave the id empty to have one made from the text.' },
  { problem: 'CS1 questions have exactly 5 options; this one has 4.', fix: 'Give it options A to E, with E reading “None of the other answers”, or import without the CS1 preset.' },
  { problem: 'In CS1, option E is always “None of the other answers”.', fix: 'Write that in option E and move the option’s text elsewhere.' },
  { problem: 'cs1.json: "time_limit" must be a number of minutes from 1 to 600.', fix: 'Fix the settings file next to the CSV; its problems are listed by key.' },
  {
    problem: 'The required column "correct" is missing.',
    fix: 'Check the header row is exactly the one in the template, spelled the same way.'
  },
  {
    problem: 'A quoted field is never closed.',
    fix: 'A field that starts with " must end with ". Write a quote inside a field as "".'
  },
  {
    problem: 'Odd characters such as Ã© instead of é.',
    fix: 'Save from your spreadsheet as "CSV UTF-8". Tally reads UTF-8 with or without a BOM.'
  }
]

export function HelpPage({ section }: { section: string | null }) {
  const toast = useToast()

  useEffect(() => {
    if (section) document.getElementById(`help-${section}`)?.scrollIntoView({ block: 'start' })
  }, [section])

  const save = async (which: 'template' | 'example'): Promise<void> => {
    try {
      const r = await api('help:saveSample', { which })
      if (r.saved) toast('Saved.', 'good')
    } catch (e) {
      toast(errorMessage(e), 'bad')
    }
  }

  return (
    <div className="page help">
      <header className="page-head">
        <div>
          <h1 className="page-title">Help</h1>
          <p className="lede">How to get quizzes into Tally, and how your data is kept.</p>
        </div>
      </header>

      <div className="help-layout">
        <nav className="help-toc" aria-label="Help sections">
          <ol>
            {SECTIONS.map((s, i) => (
              <li key={s.id}>
                <a href={href({ name: 'help', section: s.id })} className={section === s.id ? 'is-current' : ''}>
                  <span className="num faint">{String(i + 1).padStart(2, '0')}</span> {s.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="help-body">
          <section id="help-start" className="help-section" aria-labelledby="h-start">
            <h2 id="h-start">Quick start</h2>
            <ol className="steps steps-compact">
              <li>
                <span className="step-n num">1</span>
                <p>
                  <strong>Create a module</strong> for each subject, in <a href={href({ name: 'modules' })}>Modules</a>.
                </p>
              </li>
              <li>
                <span className="step-n num">2</span>
                <p>
                  <strong>Upload a quiz</strong> as a CSV file into that module. Write it in a spreadsheet, start from the
                  template below, or ask an AI to write one from your notes.
                </p>
              </li>
              <li>
                <span className="step-n num">3</span>
                <p>
                  <strong>Take it.</strong> Choose shuffling, when to see answers, a time limit and the marking mode.
                  Close the app mid-quiz and you can resume from the dashboard.
                </p>
              </li>
              <li>
                <span className="step-n num">4</span>
                <p>
                  <strong>Review.</strong> Every attempt keeps your answers, marks and time per question. Practise the
                  ones you got wrong; practice runs never count towards your statistics.
                </p>
              </li>
            </ol>
          </section>

          <section id="help-csv" className="help-section" aria-labelledby="h-csv">
            <h2 id="h-csv">CSV columns</h2>
            <p className="muted">
              One question per row, below a header row. Multiple-choice questions have two or more options; short
              answers have none. Columns can be in any order, and CSVs from earlier versions still work.
            </p>
            <table className="table col-table">
              <caption className="sr-only">CSV columns</caption>
              <thead>
                <tr>
                  <th scope="col">Column</th>
                  <th scope="col">Required</th>
                  <th scope="col">What goes in it</th>
                </tr>
              </thead>
              <tbody>
                {COLUMNS.map((c) => (
                  <tr key={c.name}>
                    <td className="mono nowrap">{c.name}</td>
                    <td>{c.required ? 'Yes' : <span className="faint">Optional</span>}</td>
                    <td>{c.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="example-pair">
              <div>
                <h3 className="mini-h">Single answer</h3>
                <pre className="csv-raw">
                  <code>{`...,Conjunction,Disjunction,Implication,Biconditional,Exclusive or,single,C,1,...`}</code>
                </pre>
                <QuestionPreview q={SINGLE_EXAMPLE} />
              </div>
              <div>
                <h3 className="mini-h">Multiple answers</h3>
                <pre className="csv-raw">
                  <code>{`...,$P \\lor \\neg P$,$P \\land \\neg P$,$P \\to P$,$P \\to Q$,$\\neg(P \\land \\neg P)$,multi,A;C;E,2,...`}</code>
                </pre>
                <QuestionPreview q={MULTI_EXAMPLE} />
              </div>
              <div>
                <h3 className="mini-h">Marks per option (option_marks)</h3>
                <pre className="csv-raw">
                  <code>{`...,2,9,11,15,,multi,A;C,10,...,5;-5;5;-5`}</code>
                </pre>
                <QuestionPreview q={MARKS_EXAMPLE} />
              </div>
              <div>
                <h3 className="mini-h">Short answer</h3>
                <pre className="csv-raw">
                  <code>{`"How many subsets does a set with 4 elements have?",,,,,,short,16,1,...`}</code>
                </pre>
                <QuestionPreview q={SHORT_EXAMPLE} />
                <p className="muted small">
                  Case and surrounding spaces are ignored; numbers are compared as numbers, so 0.50 matches 0.5.
                  Separate several accepted answers with semicolons.
                </p>
              </div>
            </div>
            <p className="muted small">
              Images: write a web address, or a path relative to the CSV and import a .zip that holds the CSV and its
              images folder. Markdown images such as <code>![tree](images/tree.png)</code> work in questions and options.
            </p>
          </section>

          <section id="help-files" className="help-section" aria-labelledby="h-files">
            <h2 id="h-files">Template and sample</h2>
            <div className="file-rows">
              <div className="file-row">
                <div>
                  <p className="file-name mono">tally-template.csv</p>
                  <p className="muted small">The header and the example questions above. Replace them with your own; delete any optional columns you do not need.</p>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => save('template')}>
                  <Icon name="download" size={16} /> Save template
                </button>
              </div>
              <div className="file-row">
                <div>
                  <p className="file-name mono">tally-example-quiz.csv</p>
                  <p className="muted small">A 12-question quiz on logic, sets and complexity, with maths and code.</p>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => save('example')}>
                  <Icon name="download" size={16} /> Save sample quiz
                </button>
              </div>
            </div>
          </section>

          <section id="help-errors" className="help-section" aria-labelledby="h-errors">
            <h2 id="h-errors">Common import errors</h2>
            <p className="muted">
              Tally checks the whole file before saving and lists every problem with its row and column. The header is
              row 1, as in a spreadsheet.
            </p>
            <table className="table">
              <caption className="sr-only">Common import errors</caption>
              <thead>
                <tr>
                  <th scope="col">You see</th>
                  <th scope="col">Fix</th>
                </tr>
              </thead>
              <tbody>
                {ERRORS.map((e) => (
                  <tr key={e.problem}>
                    <td>{e.problem}</td>
                    <td className="muted">{e.fix}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section id="help-presets" className="help-section" aria-labelledby="h-presets">
            <h2 id="h-presets">Exam presets</h2>
            <p className="muted">
              A preset sets a quiz up like the real exam (scoring, time limit, whether to warn about blanks) and checks the file at import. It comes from
              the import page, a settings file next to the CSV, or the module’s preset in Module settings, in that order.
            </p>
            <table className="table">
              <caption className="sr-only">Exam presets</caption>
              <thead>
                <tr>
                  <th scope="col">Preset</th>
                  <th scope="col">Exam and scoring</th>
                </tr>
              </thead>
              <tbody>
                {PRESET_IDS.map((p) => (
                  <tr key={p}>
                    <td className="mono">{p}</td>
                    <td>{PRESETS[p].summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              CS1 refuses a row without exactly five options, without exactly one right answer, or whose E isn’t “None of the other answers”. Other
              differences (a question count below the exam’s, other marks, FC1 questions without option_marks, ELA questions worth different marks) are
              warnings. With penalties (FC1, ELA) Tally doesn’t nag about blanks; without them (CS1) it warns before you submit.
            </p>
            <p>
              A settings file is JSON named <span className="mono">&lt;name&gt;.tally.json</span>, <span className="mono">&lt;name&gt;.json</span> or{' '}
              <span className="mono">tally.json</span>, beside the CSV or in the same .zip, e.g.{' '}
              <span className="mono">{'{ "preset": "CS1", "time_limit": 120, "show_pace": true }'}</span>. Keys: preset, scoring, time_limit, time_warning,
              shuffle_options, warn_unanswered, show_pace.
            </p>
          </section>

          <section id="help-study" className="help-section" aria-labelledby="h-study">
            <h2 id="h-study">Practice sets, review and export</h2>
            <ul className="help-list">
              <li>
                <strong>Generate a set</strong> on a module page draws N questions from all its quizzes, optionally by topic, source or trap and weighted to
                your weak topics. Questions sharing a stem stay together; the module’s preset sets the scoring and, in exam mode, the time.
              </li>
              <li>
                <strong>Redo my mistakes</strong> asks every question whose latest answer was wrong or partly wrong.
              </li>
              <li>
                <strong>Review due</strong> is spaced repetition: right answers come back after 1, 3, 7, 14, 30 and 60 days; a wrong answer brings the
                question back at once.
              </li>
              <li>
                <strong>Pace</strong>: with a time limit, results compare your time per question and per topic with the exam’s target (2 h ÷ 10 = 12 min
                for FC1, 2 h ÷ 25 = 4.8 min for CS1). Turn on “Show whether I’m on pace” for a note by the clock.
              </li>
              <li>
                <strong>Export</strong> an attempt from its results, or every answer from History, as CSV or JSON: question id, topic, traps, source, your
                answer, the right answer, score, time and date.
              </li>
            </ul>
          </section>

          <section id="help-ai" className="help-section help-ai" aria-labelledby="h-ai">
            <div className="ai-head">
              <div>
                <p className="eyebrow">Fastest way to a quiz</p>
                <h2 id="h-ai">Create quizzes with AI</h2>
              </div>
            </div>
            <div className="ai-ways">
              <div>
                <h3 className="h-small">Best: connect Tally to Claude</h3>
                <p className="muted">
                  Connect Claude Desktop or Claude Code once in <a href={href({ name: 'settings' })}>Settings → Claude</a>. It
                  uses your Claude plan, with no key. Ask Claude to make a quiz from a module’s materials and it arrives in
                  the module as a draft for you to review. It can draw diagrams for questions and use every question
                  type. On a result, <strong>Mark with Claude</strong> marks written
                  answers against their mark schemes. Claude can also find your weak topics and go through questions you
                  missed.
                </p>
              </div>
              <div>
                <h3 className="h-small">Next best: the AI chat you already use</h3>
                <p className="muted">No key needed. Copy the prompt, follow the steps for your assistant, and import the CSV it gives you.</p>
              </div>
              <div>
                <h3 className="h-small">Or: in Tally, with an OpenRouter key</h3>
                <p className="muted">
                  Add your PDFs, Word files and slides to a module’s <strong>Study materials</strong>, then choose{' '}
                  <strong>New quiz → Generate with AI</strong>, tick the materials to use, describe the topic and pick
                  multiple choice, written or mixed. Tally checks every question before you save it, and marks written
                  answers against their mark schemes. Set it up in <a href={href({ name: 'settings' })}>Settings → AI key</a>.
                </p>
              </div>
            </div>
            <ChatGuides />
          </section>

          <section id="help-data" className="help-section" aria-labelledby="h-data">
            <h2 id="h-data">Data, backups and moving devices</h2>
            <dl className="qa">
              <dt>Where is my data?</dt>
              <dd>
                In the <span className="mono">Tally Data</span> folder you chose on first launch. Everything is in one
                file, <span className="mono">userdata.sqlite</span>: modules, every version of every quiz (including
                the original CSV), and every attempt. The <span className="mono">quizzes</span> folder holds readable
                copies of your CSVs; it is a convenience and can be deleted. See the path in{' '}
                <a href={href({ name: 'settings' })}>Settings</a>.
              </dd>
              <dt>Backups</dt>
              <dd>
                Tally copies the database into <span className="mono">backups</span> each time it starts, before a new
                version uses it, and before deleting, restoring or moving anything, keeping the latest ten. Use <em>Export my data</em> in Settings
                for a copy you keep elsewhere.
              </dd>
              <dt>Moving to another computer</dt>
              <dd>
                Copy the <span className="mono">Tally Data</span> folder across (or export your data and restore it).
                On the new computer, install Tally and choose that folder on the first screen; Tally offers{' '}
                <em>Use this existing data</em> and never overwrites it.
              </dd>
              <dt>Using a synced folder</dt>
              <dd>
                You can keep <span className="mono">Tally Data</span> in Dropbox, OneDrive, iCloud Drive or similar.{' '}
                <strong>Only run Tally on one computer at a time</strong> against the same folder, and let syncing
                finish before opening it elsewhere. Two copies writing to one file can lose work.
              </dd>
              <dt>Updating Tally</dt>
              <dd>
                Use <em>Check for updates</em> in <a href={href({ name: 'settings' })}>Settings</a>, then choose{' '}
                <em>Update now</em> and <em>Restart and update</em>: Tally installs the new version itself, on Windows and
                on a Mac. If it can&apos;t (say, on a Mac where Tally isn&apos;t in Applications), download the new version
                and install it over this one. Updating never touches your
                data folder. The first time the new version opens
                your data it saves a pre-upgrade backup, then updates the data if needed; if anything goes wrong, the
                backup is put back.
              </dd>
              <dt>Uninstalling</dt>
              <dd>Never touches your data folder.</dd>
            </dl>
          </section>
        </div>
      </div>
    </div>
  )
}
