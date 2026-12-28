// Writes a topic explanation the way Claude is asked to: reads every page of the chosen
// materials, gets the brief with the scope from the prompt, then saves a standard-length pack
// on epsilon-NFAs. Sources are cited only when materials were chosen. One slide is long on
// purpose, so the layout has something to continue.

// ---------------------------------------------------------------------------
// Drawings

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="Arial, sans-serif" font-size="16" text-anchor="middle">` +
  '<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#111"/></marker></defs>' +
  `<rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`
const text = (x, y, s) => `<text x="${x}" y="${y}" fill="#111">${s}</text>`
const state = (x, y, name, accepting = false) =>
  `<circle cx="${x}" cy="${y}" r="22" fill="#fff" stroke="#111" stroke-width="2"/>${accepting ? `<circle cx="${x}" cy="${y}" r="17" fill="none" stroke="#111" stroke-width="1.5"/>` : ''}${text(x, y + 5, name)}`
const path = (d, dashed = false) => `<path d="${d}" fill="none" stroke="#111" stroke-width="2" ${dashed ? 'stroke-dasharray="6 4" ' : ''}marker-end="url(#tip)"/>`
const loop = (x, y, label) => path(`M${x - 11} ${y - 20}C${x - 30} ${y - 62} ${x + 30} ${y - 62} ${x + 11} ${y - 20}`) + text(x, y - 58, label)

// The running example: a*b*c*.
const CHAIN = svg(
  420,
  130,
  path('M10 85H46') +
    path('M92 85H186', true) +
    text(139, 76, 'ε') +
    path('M232 85H326', true) +
    text(279, 76, 'ε') +
    loop(70, 85, 'a') +
    loop(210, 85, 'b') +
    loop(350, 85, 'c') +
    state(70, 85, 'q0') +
    state(210, 85, 'q1') +
    state(350, 85, 'q2', true)
)

// The union of a* and b*.
const UNION = svg(
  360,
  240,
  path('M10 120H48') +
    path('M89 108L229 75', true) +
    text(152, 80, 'ε') +
    path('M89 132L229 165', true) +
    text(152, 170, 'ε') +
    loop(252, 70, 'a') +
    path('M241 190C222 232 282 232 263 190') +
    text(292, 224, 'b') +
    state(70, 120, 's') +
    state(252, 70, 'p', true) +
    state(252, 170, 'r', true)
)

// The DFA the subset construction gives, without its dead state.
const SUBSETS = svg(
  420,
  190,
  path('M10 80H40') +
    path('M92 80H184') +
    text(138, 72, 'b') +
    path('M232 80H324') +
    text(278, 72, 'c') +
    path('M84 101C150 180 270 180 336 101') +
    text(210, 176, 'c') +
    loop(68, 80, 'a') +
    loop(210, 80, 'b') +
    loop(350, 80, 'c') +
    state(68, 80, 'A', true) +
    state(210, 80, 'B', true) +
    state(350, 80, 'C', true)
)

// ---------------------------------------------------------------------------
// Slides. `from` is the page of the lecture a slide is cited to.

const slides = [
  {
    from: 2,
    title: 'Why let a machine move for free?',
    body: '- Some languages are easiest to describe in **pieces**\n- A free move lets us glue small machines together\n- Union: a new start state that jumps silently into either machine\n- This one accepts $a^* \\cup b^*$: all $a$s, or all $b$s',
    diagram: { svg: UNION, alt: 'A start state s with epsilon arrows to two accepting states: p, which loops on a, and r, which loops on b.' },
    remember: 'An $\\varepsilon$-move changes state without reading a symbol.'
  },
  {
    from: 3,
    title: 'The definition',
    body: 'An $\\varepsilon$-NFA is a 5-tuple $(Q, \\Sigma, \\delta, q_0, F)$\n\n$$\\delta : Q \\times (\\Sigma \\cup \\{\\varepsilon\\}) \\to \\mathcal{P}(Q)$$\n\n- Only $\\delta$ differs from an ordinary NFA\n- $\\varepsilon$ is **not** a letter of $\\Sigma$: it never appears in the input',
    terms: [
      { term: '$\\varepsilon$', meaning: 'The empty word, of length $0$.' },
      { term: '$\\mathcal{P}(Q)$', meaning: 'The set of all subsets of $Q$, so a move can lead to several states, or none.' }
    ]
  },
  {
    from: 4,
    title: 'Our running example',
    body: '- Loops read letters; dashed arrows are $\\varepsilon$-moves\n- $q_0$ is the start state, $q_2$ the only accepting state\n- Language: $a^*b^*c^*$, some $a$s, then some $b$s, then some $c$s',
    diagram: { svg: CHAIN, alt: 'States q0, q1 and q2 in a row, looping on a, b and c, joined left to right by epsilon arrows. q2 is accepting.' }
  },
  {
    from: 5,
    title: 'The same machine as a table',
    body: '| State | $a$ | $b$ | $c$ | $\\varepsilon$ |\n| --- | --- | --- | --- | --- |\n| $\\to q_0$ | $\\{q_0\\}$ | $\\emptyset$ | $\\emptyset$ | $\\{q_1\\}$ |\n| $q_1$ | $\\emptyset$ | $\\{q_1\\}$ | $\\emptyset$ | $\\{q_2\\}$ |\n| $* q_2$ | $\\emptyset$ | $\\emptyset$ | $\\{q_2\\}$ | $\\emptyset$ |\n\n- $\\to$ marks the start state, $*$ an accepting state\n- The extra column is the only new thing'
  },
  {
    from: 6,
    title: '$\\varepsilon$-closure: everywhere you can reach for free',
    body: 'To find $E(q)$:\n\n1. Start with $\\{q\\}$ itself\n2. Add every state one $\\varepsilon$-arrow from a state in the set\n3. Repeat step 2 until nothing new appears\n\nIn the running example:\n\n$$E(q_0) = \\{q_0, q_1, q_2\\},\\quad E(q_1) = \\{q_1, q_2\\},\\quad E(q_2) = \\{q_2\\}$$',
    terms: [{ term: '$\\varepsilon$-closure $E(q)$', meaning: 'The states reachable from $q$ using zero or more $\\varepsilon$-arrows. It always contains $q$.' }],
    remember: 'Closure follows chains of arrows, and only forwards.'
  },
  {
    from: 7,
    title: 'Reading a word: move, then close',
    body: [
      'Keep the **set** of states the machine could be in.',
      '',
      '- **Start** with $S_0 = E(q_0)$, not just $\\{q_0\\}$: free moves can happen before the first letter is read',
      '- **Move**: for the next letter $x$, follow every arrow labelled $x$ out of every state in the set. States with no such arrow simply drop out',
      '- **Close**: take the $\\varepsilon$-closure of everything you landed on',
      '- **Accept** if, after the last letter, the set contains at least one state of $F$',
      '',
      '$$S_i = E\\big(\\mathrm{move}(S_{i-1}, x_i)\\big)$$',
      '',
      'Reading the word $ac$:',
      '',
      '| Read | After the move | After closing |',
      '| --- | --- | --- |',
      '| start | $\\{q_0\\}$ | $\\{q_0, q_1, q_2\\}$ |',
      '| $a$ | $\\{q_0\\}$ | $\\{q_0, q_1, q_2\\}$ |',
      '| $c$ | $\\{q_2\\}$ | $\\{q_2\\}$ |',
      '',
      '- $q_2 \\in \\{q_2\\}$ and $q_2$ is accepting, so $ac$ is **accepted**',
      '- Once the set is empty it stays empty, so you can stop early and reject',
      '- The empty word is accepted exactly when $E(q_0)$ contains an accepting state',
      '- Check acceptance only at the end: passing through $F$ halfway through a word means nothing'
    ].join('\n')
  },
  {
    from: 9,
    title: 'No extra power: the subset construction',
    body: '- Make each **set** of states one state of a DFA\n- Start state $E(q_0)$; accepting if the set meets $F$\n\n| DFA state | $a$ | $b$ | $c$ |\n| --- | --- | --- | --- |\n| $A = \\{q_0,q_1,q_2\\}$ | $A$ | $B$ | $C$ |\n| $B = \\{q_1,q_2\\}$ | $\\emptyset$ | $B$ | $C$ |\n| $C = \\{q_2\\}$ | $\\emptyset$ | $\\emptyset$ | $C$ |',
    diagram: { svg: SUBSETS, alt: 'A DFA with accepting states A, B and C. A loops on a, goes to B on b and to C on c; B loops on b and goes to C on c; C loops on c.' },
    remember: '$\\varepsilon$-NFAs, NFAs and DFAs accept exactly the regular languages.'
  },
  {
    from: 10,
    title: 'What the free moves buy you',
    body: '- Not power, but **size** and convenience\n- An $\\varepsilon$-NFA with $n$ states may need up to $2^n$ DFA states\n- The straight line below is the NFA; the curve is the worst case for the DFA\n\n```graph\nx: 0..5\ny: 0..32\nxlabel: states $n$ in the NFA\nylabel: states\ny = x "NFA"\ny = 2^x "DFA, at worst"\n```'
  }
]

const examples = [
  {
    title: 'Finding closures with a cycle',
    question: 'A machine has $\\varepsilon$-arrows $1 \\to 2$, $2 \\to 3$ and $3 \\to 1$, and an arrow $3 \\to 4$ labelled $a$. Find $E(1)$ and $E(4)$.',
    steps: [
      '$E(1)$ starts as $\\{1\\}$, because every state can reach itself with no moves.',
      'Follow $1 \\to 2$, then $2 \\to 3$: the set is $\\{1, 2, 3\\}$.',
      'The arrow $3 \\to 1$ leads to a state already in the set, so nothing new appears and we stop.',
      'The arrow $3 \\to 4$ reads $a$, so it is not free and $4$ stays out. State $4$ has no $\\varepsilon$-arrows.'
    ],
    answer: '$E(1) = \\{1,2,3\\}$ and $E(4) = \\{4\\}$'
  },
  {
    title: 'Running a word through the union machine',
    question: 'Does the machine for $a^* \\cup b^*$ accept $aa$?',
    steps: [
      'Start with $E(s) = \\{s, p, r\\}$: both branches are available before reading anything.',
      'Read $a$. Only $p$ has an $a$-arrow, giving $\\{p\\}$; its closure is $\\{p\\}$.',
      'Read $a$ again: $\\{p\\}$ once more.',
      'The word is finished and $p$ is accepting.'
    ],
    answer: '$aa$ is accepted.',
    diagram: { svg: UNION, alt: 'The union machine: s with epsilon arrows to p, looping on a, and r, looping on b.' }
  },
  {
    title: 'Removing the $\\varepsilon$-arrows',
    question: 'Give an NFA without $\\varepsilon$-arrows that accepts the same language as the running example.',
    steps: [
      'Keep the same states. Define $\\delta\'(q, x) = E(\\mathrm{move}(E(q), x))$: free moves, one letter, free moves.',
      'For $q_0$: $\\delta\'(q_0,a) = \\{q_0,q_1,q_2\\}$, $\\delta\'(q_0,b) = \\{q_1,q_2\\}$ and $\\delta\'(q_0,c) = \\{q_2\\}$.',
      'For $q_1$: $\\delta\'(q_1,a) = \\emptyset$, $\\delta\'(q_1,b) = \\{q_1,q_2\\}$ and $\\delta\'(q_1,c) = \\{q_2\\}$. For $q_2$ only $c$ works: $\\delta\'(q_2,c) = \\{q_2\\}$.',
      'A state now accepts if its closure meets $F$. All three closures contain $q_2$.'
    ],
    answer: 'The three states with $\\delta\'$ as above, start $q_0$, and accepting states $\\{q_0,q_1,q_2\\}$.'
  }
]

const questions = [
  {
    question: 'In the running example, what is $E(q_1)$?',
    marks: 2,
    diagram: { svg: CHAIN, alt: 'The running example: q0, q1 and q2 joined by epsilon arrows.' },
    solution: 'Start with $\\{q_1\\}$. There is an $\\varepsilon$-arrow $q_1 \\to q_2$, so add $q_2$. No $\\varepsilon$-arrow leaves $q_2$, and arrows are one way, so $q_0$ is not reachable.',
    answer: '$E(q_1) = \\{q_1, q_2\\}$'
  },
  {
    question: 'Show whether the running example accepts $bbc$.',
    marks: 3,
    solution: 'Start: $E(q_0) = \\{q_0,q_1,q_2\\}$.\n\n| Read | Set after closing |\n| --- | --- |\n| $b$ | $\\{q_1,q_2\\}$ |\n| $b$ | $\\{q_1,q_2\\}$ |\n| $c$ | $\\{q_2\\}$ |\n\nThe last set contains the accepting state $q_2$.',
    answer: 'Accepted.'
  },
  {
    question: 'Show that the union machine rejects $ab$.',
    marks: 3,
    solution: 'Start with $\\{s,p,r\\}$. Reading $a$ leaves $\\{p\\}$. State $p$ has no $b$-arrow and no $\\varepsilon$-arrow, so reading $b$ gives $\\emptyset$. The empty set contains no accepting state.\n\nNote that there is no way back from $p$ to $s$ to take the other branch.',
    answer: 'Rejected, as $ab$ is not in $a^* \\cup b^*$.'
  },
  {
    question: 'A student says: "to get an NFA, just delete the $\\varepsilon$-arrows". Use the running example to explain why this is wrong.',
    marks: 4,
    solution: 'Without its two $\\varepsilon$-arrows there is no path at all from $q_0$ to $q_2$. No word could reach an accepting state, so the new machine accepts $\\emptyset$, yet the original accepts $abc$ and even $\\varepsilon$.\n\nThe arrows carry information, which must be moved into $\\delta\'$ and into the set of accepting states before they are removed.',
    answer: 'Deleting them changes the language, here from $a^*b^*c^*$ to $\\emptyset$.'
  },
  {
    question: 'An $\\varepsilon$-NFA has $4$ states. What is the largest number of states the subset construction can give, and why?',
    marks: 2,
    solution: 'Each DFA state is a subset of the $4$ NFA states. Each state is either in or out, giving $2 \\times 2 \\times 2 \\times 2 = 2^4$ subsets, including $\\emptyset$. Often far fewer are reachable.',
    answer: '$2^4 = 16$'
  }
]

export default async function (prompt, tool) {
  const scope = JSON.parse(prompt.split('\n').find((l) => l.startsWith('{')))
  // Time for a test to look at Tally while Claude works.
  if (process.env.FAKE_CLAUDE_DELAY) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CLAUDE_DELAY)))
  let lecture
  for (const id of scope.material_ids ?? []) {
    for (let page = 1; ; page++) {
      const m = await tool('read_material', { material_id: id, page })
      lecture ??= m.label
      if (page >= m.pages) break
    }
  }
  await tool('topic_pack_brief', { scope })
  const saved = await tool('save_topic_pack', {
    scope,
    title: 'Epsilon-NFAs',
    overview: 'An $\\varepsilon$-NFA is a finite automaton that may change state without reading any input. It makes machines much easier to build, without recognising any new languages.',
    outcomes: [
      'Define an $\\varepsilon$-NFA and read its transition table',
      'Work out the $\\varepsilon$-closure of a state',
      'Decide whether a word is accepted',
      'Turn an $\\varepsilon$-NFA into a machine without free moves'
    ],
    explain: slides.map(({ from, ...s }) => ({ ...s, ...(lecture ? { source: `${lecture}, page ${from}` } : {}) })),
    examples,
    questions,
    recap: [
      'An $\\varepsilon$-move reads nothing',
      'Start from $E(q_0)$, and close after every letter',
      'Accept if the final set contains a state of $F$',
      'The subset construction turns any $\\varepsilon$-NFA into a DFA, so the languages are the regular ones'
    ]
  })
  return `Saved ${saved.title} with ${saved.slides} slides.`
}
