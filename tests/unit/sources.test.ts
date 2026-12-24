import { describe, expect, it } from 'vitest'
import { citationsOf, parseCitation, resolveSource, type MadeFrom, type SourceMaterial, type SourceQuestion } from '../../src/main/services/sources'

const deck = (pages: string[], word = 'Page'): string => pages.map((t, i) => `[${word} ${i + 1}]\n${t}`).join('\n\n')

const induction: SourceMaterial = {
  id: 1,
  label: 'Lecture 3: Induction',
  filename: 'lecture_03_induction.pdf',
  text: deck([
    'Lecture 3\nMathematical induction\nDiscrete Mathematics',
    'Outline\nThe principle of induction\nStrong induction\nStructural induction',
    'The principle of induction\nTo prove a claim for every natural number, prove the base case, then the inductive step.\nThe inductive hypothesis assumes the claim holds for k.',
    'Strong induction\nThe inductive hypothesis assumes the claim for all smaller values, not only the previous one.\nExample: every integer above 1 has a prime factorisation.',
    'Structural induction\nUsed for recursively defined sets such as binary trees and formulas.\nProve the claim for each constructor.'
  ])
}
const graphs: SourceMaterial = {
  id: 2,
  label: 'Lecture 13 – Graphs',
  filename: 'L13.pptx',
  text: deck(
    [
      'Lecture 13\nGraph theory',
      'Definitions\nA graph is a set of vertices joined by edges. The degree of a vertex is the number of edges at it.',
      'Handshaking lemma\nThe sum of the degrees of all vertices equals twice the number of edges.\nSo the number of odd-degree vertices is even.',
      'Trees\nA tree is a connected graph with no cycles. A tree with n vertices has n minus 1 edges.',
      'Euler circuits\nA connected graph has an Euler circuit exactly when every vertex has even degree.'
    ],
    'Slide'
  )
}
const notes: SourceMaterial = {
  id: 3,
  label: 'Revision notes',
  filename: 'revision.docx',
  text: 'Sorting\n\nMerge sort splits the list in half, sorts each half and merges the sorted halves. Its running time is linearithmic.\n\nQuick sort picks a pivot and partitions the list around it.'
}
const all = [induction, graphs, notes]
const none: MadeFrom = { ids: [], only: false }

const q = (o: Partial<SourceQuestion>): SourceQuestion => ({ prompt: 'Is this true?', explanation: null, topic: null, source: null, answer: 'Yes', ...o })

describe('reading a citation', () => {
  it.each([
    ['Lecture 3, page 12', 'Lecture 3,', 12],
    ['Lecture 3 p. 12', 'Lecture 3', 12],
    ['Lecture 3 p12', 'Lecture 3', 12],
    ['Lecture 3, pp. 12-14', 'Lecture 3,', 12],
    ['Lecture 3 (pages 12 – 14)', 'Lecture 3 ( )', 12],
    ['Week 2 deck, slide 5', 'Week 2 deck,', 5],
    ['Slides 3, page 4', 'Slides 3,', 4],
    ['Lecture 3', 'Lecture 3', null],
    ['Past paper 2023 Q5', 'Past paper 2023 Q5', null]
  ])('%s', (raw, name, page) => {
    expect(parseCitation(raw)).toEqual({ name, page })
  })

  it('takes the source column first, then the end of the explanation', () => {
    expect(citationsOf({ source: 'Lecture 3', explanation: 'Because. (Source: Lecture 3 (lecture3.pdf), page 4)' })).toEqual([
      'Lecture 3',
      'Lecture 3 (lecture3.pdf), page 4'
    ])
    expect(citationsOf({ source: null, explanation: 'See (Source: a) in the middle of a sentence' })).toEqual([])
    expect(citationsOf({ source: 'General knowledge', explanation: null })).toEqual([])
  })
})

describe('cited sources', () => {
  it('finds a material by label or filename, whatever the case, extension and punctuation', () => {
    for (const source of ['Lecture 3, page 4', 'lecture_03_induction.PDF p. 4', 'LECTURE 03 – induction, pp. 4-5', 'Lec 3 slide 4', 'L3, p4', 'Lecture 3: Induction (lecture_03_induction.pdf), page 4']) {
      expect(resolveSource(q({ source }), all), source).toMatchObject({ materialId: 1, page: 4, how: 'cited', label: 'Lecture 3: Induction' })
    }
  })

  it('reads the source older AI quizzes left at the end of the explanation', () => {
    expect(resolveSource(q({ explanation: 'Twice the edges. (Source: Lecture 13, slide 3)' }), all)).toMatchObject({ materialId: 2, page: 3, unit: 'slide', how: 'cited' })
  })

  it('does not confuse numbers: 3 with 13, or a week with a lecture', () => {
    expect(resolveSource(q({ source: 'Lecture 13, page 2' }), all)).toMatchObject({ materialId: 2 })
    expect(resolveSource(q({ source: 'Week 3 Lecture 2, page 4' }), all)).toBeNull()
    expect(resolveSource(q({ source: 'Lecture 30, page 4' }), all)).toBeNull()
  })

  it('does not open a different book with a similar name', () => {
    const maths = { ...notes, id: 9, label: 'Discrete Mathematics', filename: 'dm.pdf', text: induction.text }
    expect(resolveSource(q({ source: 'Rosen, Handbook of Discrete Mathematics Applications, page 4' }), [maths])).toBeNull()
  })

  it('gives nothing when a name fits several materials, unless the quiz was made from one of them', () => {
    const a = { ...induction, id: 5, label: 'Logic week 1', filename: 'a.pdf' }
    const b = { ...induction, id: 6, label: 'Logic week 2', filename: 'b.pdf' }
    expect(resolveSource(q({ source: 'Logic, page 4' }), [a, b])).toBeNull()
    expect(resolveSource(q({ source: 'Logic, page 4' }), [a, b], { ids: [6], only: false })).toMatchObject({ materialId: 6, page: 4, how: 'cited' })
  })

  it('uses the only material a quiz was made from when the page has no name', () => {
    const made = { ids: [1], only: true }
    expect(resolveSource(q({ source: 'p. 4' }), all, made)).toMatchObject({ materialId: 1, page: 4, how: 'cited' })
    expect(resolveSource(q({ source: 'Strong induction, page 4' }), all, made)).toMatchObject({ materialId: 1, page: 4, how: 'cited' })
    expect(resolveSource(q({ source: 'p. 4' }), all, { ids: [1], only: false })).toBeNull()
    expect(resolveSource(q({ source: 'p. 4' }), all, none)).toBeNull()
    // It names some other document, so its page number means nothing here.
    expect(resolveSource(q({ source: 'Lecture 7, page 4' }), all, made)).toBeNull()
    expect(resolveSource(q({ source: 'Rosen, page 4' }), all, made)).toBeNull()
  })

  it('still finds a material that was renamed after the quiz was made', () => {
    const renamed = { ...induction, label: 'Proofs', filename: 'x.pdf', aliases: ['Lecture 3'] }
    expect(resolveSource(q({ source: 'Lecture 3, page 4' }), [renamed, graphs])).toMatchObject({ materialId: 1, page: 4, label: 'Proofs' })
  })

  it('finds the page by words when only the material is named, and says it did', () => {
    const r = resolveSource(
      q({ source: 'Lecture 13', prompt: 'What does the handshaking lemma say about the sum of the degrees of the vertices of a graph?', answer: 'It equals twice the number of edges' }),
      all
    )
    expect(r).toMatchObject({ materialId: 2, page: 3, how: 'matched' })
    expect(resolveSource(q({ source: 'Lecture 13', prompt: 'Compute $\\sum_v d(v)$.', answer: '$2m$' }), all)).toEqual({
      materialId: 2,
      label: 'Lecture 13 – Graphs',
      page: null,
      how: 'cited',
      quote: null
    })
  })

  it('ignores a page the material does not have', () => {
    expect(resolveSource(q({ source: 'Lecture 3, page 400' }), all)).toMatchObject({ materialId: 1, page: null })
  })

  it('gives no page number for files without pages', () => {
    const r = resolveSource(q({ source: 'Revision notes, page 2', prompt: 'How does merge sort work on a list?', answer: 'It splits the list, sorts each half and merges them' }), all)
    expect(r).toMatchObject({ materialId: 3, page: null, how: 'cited' })
    expect(notes.text).toContain(r!.quote!)
  })
})

describe('matching by words', () => {
  it('finds the page a question is clearly about, with a phrase that is really on it', () => {
    const r = resolveSource(
      q({ prompt: 'When does a connected graph have an Euler circuit?', answer: 'When every vertex has even degree' }),
      all
    )
    expect(r).toMatchObject({ materialId: 2, page: 5, how: 'matched' })
    expect(graphs.text).toContain(r!.quote!)
    expect(r!.quote!.split(' ').length).toBeGreaterThan(2)
    expect(r!.quote).not.toContain('\n')
  })

  it('looks in the materials the quiz was made from first', () => {
    const copy = { ...graphs, id: 7, label: 'Old slides' }
    const question = q({ prompt: 'When does a connected graph have an Euler circuit?', answer: 'When every vertex has even degree' })
    expect(resolveSource(question, [copy, graphs], { ids: [2], only: true })).toMatchObject({ materialId: 2, page: 5 })
  })

  it.each([
    ['a question on something else', { prompt: 'Which organelle carries out aerobic respiration in animal cells?', answer: 'The mitochondrion' }],
    ['only common words in common', { prompt: 'What is the number of the claim that holds for every set?', answer: 'The previous one' }],
    ['the module’s subject but no page of it', { prompt: 'What is the chromatic number of a planar graph at most?', answer: 'Four, by the four colour theorem' }],
    ['one shared rare word', { prompt: 'Which prime is the largest below twenty?', answer: 'Nineteen' }],
    ['a question that is all maths', { prompt: '$$\\forall n \\in \\mathbb{N}: P(n)$$ holds. Which follows?', answer: '$P(0)$' }],
    ['an empty question', { prompt: '', answer: '' }]
  ])('gives nothing for %s', (_name, o) => {
    expect(resolveSource(q(o), all)).toBeNull()
  })

  it('gives nothing when two distant pages fit equally well', () => {
    const page = 'Bubble sort compares neighbours and swaps them. Its worst case is quadratic.'
    const twice = { ...induction, id: 8, text: deck([page, 'Trees and heaps', 'Hashing and buckets', `${page} See also insertion sort.`]) }
    expect(resolveSource(q({ prompt: 'What does bubble sort do with neighbours?', answer: 'Compares and swaps them; quadratic in the worst case' }), [twice])).toBeNull()
  })

  it('accepts a slide that builds on the one before', () => {
    const build = { ...induction, id: 8, text: deck(['Hashing and buckets', 'Bubble sort compares neighbours', 'Bubble sort compares neighbours and swaps them until sorted, in quadratic time', 'Trees and heaps', 'Graphs']) }
    expect(resolveSource(q({ prompt: 'What does bubble sort do with neighbours?', answer: 'Compares and swaps them, in quadratic time' }), [build])).toMatchObject({ page: 3 })
  })

  it('gives nothing without materials', () => {
    expect(resolveSource(q({ source: 'Lecture 3, page 4' }), [])).toBeNull()
  })
})
