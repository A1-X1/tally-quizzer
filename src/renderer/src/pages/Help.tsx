import { useEffect } from 'react'
import { api, errorMessage } from '../api'
import { Icon } from '../components/Icon'
import { QuestionPreview } from '../components/QuestionView'
import { RichText } from '../components/RichText'
import { ChatGuides } from '../components/AiSetup'
import { useToast } from '../components/ui'
import { href } from '../lib/router'
import type { ParsedQuestion } from '../../../shared/types'

const GRAPH_EXAMPLE = 'x: -1..5\ny: -2..8\ny = x^2 - 4x + 3 "$f$"\npoint (1, 0) "A"\nshade under y = x^2 - 4x + 3 for 1..3'

const SECTIONS = [
  { id: 'start', label: 'Quick start' },
  { id: 'csv', label: 'CSV columns' },
  { id: 'files', label: 'Template and sample' },
  { id: 'errors', label: 'Import errors' },
  { id: 'graphs', label: 'Graphs and charts' },
  { id: 'settings', label: 'Quiz settings files' },
  { id: 'revise', label: 'Last-minute revision' },
  { id: 'reading', label: 'Reading and notes' },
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
    rule: 'A name for the question that stays the same when you edit it, such as logic-2023-q7; unique in the file. History follows a question by its id across versions and quizzes. Without one, Tally makes one from the text and warns.'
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
  { name: 'hint', required: false, rule: 'A nudge towards the idea or first step that doesn’t give the answer away, up to 300 characters. You only see hints if you turn them on in Settings.' },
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
  { name: 'model_answer', required: false, rule: 'Written questions: a full-mark answer, shown after marking. Short answers with a mark scheme: a worked solution.' },
  {
    name: 'mark_scheme',
    required: false,
    rule: 'Written questions: each creditworthy point as [marks] description, separated by semicolons, e.g. [2] Names the mitochondrion; [1] Mentions ATP. Add (accept: …) or (do not accept: …) inside a point. Short answers can have one too: the student can then show working, which earns method marks when the final answer is wrong.'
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
  { problem: 'exam.json: "time_limit" must be a number of minutes from 1 to 600.', fix: 'Fix the settings file next to the CSV; its problems are listed by key.' },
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

          <section id="help-graphs" className="help-section" aria-labelledby="h-graphs">
            <h2 id="h-graphs">Graphs and charts</h2>
            <p>
              Put a <span className="mono">```graph</span> block in a question, option, explanation or model answer and Tally draws it exactly, in the
              current theme. One thing per line:
            </p>
            <div className="help-graph-example">
              <pre className="rich-code">
                <code>{GRAPH_EXAMPLE}</code>
              </pre>
              <RichText text={'```graph\n' + GRAPH_EXAMPLE + '\n```'} />
            </div>
            <ul className="help-list">
              <li>
                <strong>Curves:</strong> <span className="mono">y = …</span>, <span className="mono">f(x) = …</span>, <span className="mono">x = …</span>,{' '}
                <span className="mono">r = …</span> (polar) and <span className="mono">(f(t), g(t)) for 0..2pi</span> (parametric). Add{' '}
                <span className="mono">for a..b</span> to draw only part, and <span className="mono">dashed</span>, <span className="mono">dotted</span> or{' '}
                <span className="mono">thick</span>.
              </li>
              <li>
                <strong>Ranges and axes:</strong> <span className="mono">x: -2..5</span>, <span className="mono">y: -1..8</span>,{' '}
                <span className="mono">step pi/2</span> for trig axes, <span className="mono">xlabel:</span>, <span className="mono">ylabel:</span> and{' '}
                <span className="mono">equal</span> for the same scale on both.
              </li>
              <li>
                <strong>Marks:</strong> <span className="mono">point (1, 0) "A"</span> (add <span className="mono">open</span> for a hollow point),{' '}
                <span className="mono">segment</span>, <span className="mono">arrow</span> and <span className="mono">line (a, b) (c, d)</span>,{' '}
                <span className="mono">circle (0, 0) 2</span>, <span className="mono">polygon (…) (…) (…)</span>, <span className="mono">asymptote x = 2</span>,{' '}
                <span className="mono">label (2, 3) "text"</span>, <span className="mono">shade under y = … for a..b</span> and{' '}
                <span className="mono">shade between y = … and y = … for a..b</span>.
              </li>
              <li>
                <strong>Charts:</strong> a <span className="mono">```chart</span> block starting <span className="mono">bar</span>,{' '}
                <span className="mono">line</span>, <span className="mono">histogram</span> or <span className="mono">box</span>, then lines such as{' '}
                <span className="mono">Mon: 3</span>, or <span className="mono">categories: A, B</span> with one line per series. Histograms take{' '}
                <span className="mono">bins:</span> and <span className="mono">frequency:</span>; box plots one <span className="mono">name: min, Q1, median, Q3, max</span>{' '}
                line per box.
              </li>
            </ul>
            <p className="muted">Formulas are written as by hand (2x^2 + 3x, 3sin(2x), |x − 1|) or in LaTeX (<span className="mono">{"\\frac{1}{x}"}</span>). Every graph is checked when you import.</p>
          </section>

          <section id="help-settings" className="help-section" aria-labelledby="h-settings">
            <h2 id="h-settings">Quiz settings files</h2>
            <p>
              A quiz can bring its own settings in a JSON file named <span className="mono">&lt;name&gt;.tally.json</span>,{' '}
              <span className="mono">&lt;name&gt;.json</span> or <span className="mono">tally.json</span>, beside the CSV or in the same .zip, e.g.{' '}
              <span className="mono">{'{ "scoring": "partial", "time_limit": 120, "show_pace": true }'}</span>. Keys: scoring, time_limit, time_warning,
              shuffle_options, warn_unanswered, show_pace. You can change any of them later in the quiz’s settings.
            </p>
          </section>

          <section id="help-revise" className="help-section" aria-labelledby="h-revise">
            <h2 id="h-revise">Last-minute revision</h2>
            <ul className="help-list">
              <li>
                <strong>Cram</strong> on a module page: choose 15, 30, 45 or 60 minutes, or no limit. Short rounds ask your weakest questions first and show each answer straight away. Questions you miss come back until you get them right. At the end, see what you fixed and what is still weak.
              </li>
              <li>
                <strong>I don’t know</strong> (or the <kbd>?</kbd> key) scores zero and marks the question as weak, and Claude explains the idea from the start. Changed your mind? Answer it, or press it again, any time before the answer is shown.
              </li>
              <li>
                <strong>Hints</strong> are off until you turn on Show hints, on the page where you start a quiz, a cram or a practice set. Tally remembers your choice. A hint doesn’t change your mark, but a right answer with one doesn’t move the question towards Secure. Quizzes Claude makes have a hint for every question.
              </li>
              <li>
                <strong>Topic map</strong> on a module page shows each topic as weak, learning, secure or not seen. Press one to practise up to 20 of its questions, weakest first. Questions need a topic to appear on it.
              </li>
              <li>
                <strong>Exam date</strong> on a module page shows the days left, how many questions aren’t secure yet, and about how long one pass takes at your pace, once you’ve answered 5. Coming exams are on the dashboard. A date never locks or schedules anything.
              </li>
              <li>
                <strong>Search</strong> with Ctrl+K (Cmd+K on a Mac) finds modules, quizzes, questions, words inside materials, study and topic packs, notes and pages. It never shows answers or hints, and is off while you take a quiz.
              </li>
            </ul>
          </section>

          <section id="help-reading" className="help-section" aria-labelledby="h-reading">
            <h2 id="h-reading">Reading and notes</h2>
            <ul className="help-list">
              <li>
                <strong>Highlight</strong> by selecting text in a material and picking a colour, and add a note if you like. The Notes list jumps to each one. Highlights are saved in Tally, not in the file, and sync between your computers.
              </li>
              <li>
                <strong>Ask Claude</strong> about selected text: press Explain this, or type your own question. The answer appears beside the page and is kept with your notes. Claude reads the text, so it can’t see pictures or diagrams.
              </li>
              <li>
                <strong>Quiz me</strong> on selected text, a page or your highlights: choose how many questions, and Claude writes a draft quiz that waits in the module. Each question links back to its page.
              </li>
              <li>
                These need text you can select. Scanned pages are pictures, so they don’t work there.
              </li>
            </ul>
          </section>

          <section id="help-study" className="help-section" aria-labelledby="h-study">
            <h2 id="h-study">Practice sets, review and export</h2>
            <ul className="help-list">
              <li>
                <strong>Generate a set</strong> on a module page draws N questions from all its quizzes, optionally by topic, source or trap and weighted to
                your weak topics. Questions sharing a stem stay together.
              </li>
              <li>
                <strong>Cross out an option</strong> with the ✕ beside it, or Shift and its number, to rule it out while you think. It never changes your answer
                or your score.
              </li>
              <li>
                <strong>Redo my mistakes</strong> asks every question whose latest answer was wrong or partly wrong.
              </li>
              <li>
                <strong>Weakest first</strong> asks questions you get wrong first, then ones you’re still learning, then ones you haven’t seen, then
                ones you know. Nothing is held back. Three right answers make a question <strong>Secure</strong>; a wrong one takes it back to weak.
              </li>
              <li>
                <strong>Make a study pack</strong>, beside the quizzes on a module page: tick the quizzes to cover, or all of them, and Claude writes a report on your
                mistakes and a slide per concept, as PDFs that open in Tally. New practice questions wait in the module’s Drafts. A result has the same
                button for that attempt.
              </li>
              <li>
                <strong>Create topic explanation</strong>, under Topic packs on a module page: name a topic, tick the study materials to base it on if you like, and
                Claude writes slides that explain it, work through examples and then set you questions, each with its solution on the next slide. It opens in
                Tally, where you can present it or save it as a PDF. The same button sits beside Explain with Claude when you go over a finished quiz.
              </li>
              <li>
                <strong>Explain with Claude</strong>, under an answer that lost marks, says why it was wrong and how to spot it next time. Written answers
                need marking first. Type in the box under the explanation to ask follow-up questions (this needs Claude Code). Claude does one
                task at a time, and a turning ring in the sidebar shows when it is working.
              </li>
              <li>
                <strong>Open the source</strong> shows the page a question came from beside your results. Click any material in a module to open it: PDFs
                can be searched, zoomed and presented; Word, PowerPoint and text files show as text.
              </li>
              <li>
                <strong>Pace</strong>: with a time limit, results compare your time per question and per topic with the target: the time limit spread
                over the questions (2 h for 10 questions is 12 minutes each). Turn on “Show whether I’m on pace” for a note by the clock.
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
                  uses your Claude plan, with no key. Press <strong>Make with Claude</strong> on a module’s page, choose the
                  number of questions, the materials and anything specific, and the quiz arrives in the module as a draft for you
                  to review. In the same form you can reuse a share of the module’s own questions, and turn on negative marking. You can also ask Claude itself. It can draw diagrams for questions and use every question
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
