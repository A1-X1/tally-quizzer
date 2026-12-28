const WORDS: Record<string, string> = {
  times: 'times',
  div: 'divided by',
  cdot: 'times',
  pm: 'plus or minus',
  pi: 'pi',
  le: 'is at most',
  ge: 'is at least',
  sin: 'sine',
  cos: 'cos',
  tan: 'tan',
  ln: 'natural log',
  log: 'log',
  int: 'integral',
  sum: 'sum',
  infty: 'infinity',
  theta: 'theta',
  circ: 'degrees',
  angle: 'angle'
}

/** A result's TeX in words, for the screen reader. */
export function texToSpeech(tex: string): string {
  let s = tex.replace(/\\htmlClass\{[^}]*\}/g, '')
  // Innermost first, so fractions inside roots inside fractions unwind.
  for (let before = ''; before !== s; ) {
    before = s
    s = s
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, ' $1 over $2 ')
      .replace(/\\sqrt\[([^\]]*)\]\{([^{}]*)\}/g, ' root $1 of $2 ')
      .replace(/\\sqrt\{([^{}]*)\}/g, ' square root of $1 ')
      .replace(/\^\{([^{}]*)\}/g, ' to the power of $1 ')
      .replace(/_\{([^{}]*)\}/g, ' sub $1 ')
      .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, ' $1 ')
  }
  return s
    .replace(/\^(\S)/g, ' to the power of $1 ')
    .replace(/_(\S)/g, ' sub $1 ')
    .replace(/\\([a-zA-Z]+)/g, (_, c: string) => ` ${WORDS[c] ?? ''} `)
    .replace(/\\./g, ' ')
    .replace(/-/g, ' minus ')
    .replace(/=/g, ' equals ')
    .replace(/\+/g, ' plus ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
