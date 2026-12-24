import type { DB } from '../db/connection'
import { strengthBand, strengthOf } from '../../shared/study'
import { weakestTopicFirst } from '../../shared/topics'
import type { TopicTile } from '../../shared/types'
import { getModule } from './modules'
import { candidates, historyByKey, topicAccuracy } from './study'

/**
 * How well each topic in a module is known, weakest first. Counted from the same questions and
 * history as the Study panel, so the two always agree. Questions without a topic come last, in a
 * tile whose topic is empty; a topic in the module's list that no question has is left out.
 */
export function topicMap(db: DB, moduleId: number): TopicTile[] {
  const declared = getModule(db, moduleId).settings.topics
  const history = historyByKey(db, moduleId)
  const accuracy = topicAccuracy(db, moduleId)
  const tiles = new Map<string, TopicTile>()
  for (const q of candidates(db, moduleId)) {
    const topic = q.topic ?? ''
    const key = topic.toLowerCase()
    let t = tiles.get(key)
    if (!t) {
      t = {
        topic: declared.find((d) => d.toLowerCase() === key) ?? topic,
        questions: 0,
        weak: 0,
        learning: 0,
        secure: 0,
        unseen: 0,
        percentage: accuracy.get(key) ?? null
      }
      tiles.set(key, t)
    }
    t.questions++
    t[strengthBand(strengthOf(history.get(q.key) ?? []))]++
  }
  return [...tiles.values()].sort((a, b) => Number(a.topic === '') - Number(b.topic === '') || weakestTopicFirst(a, b))
}
