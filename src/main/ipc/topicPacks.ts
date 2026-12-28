import { z } from 'zod'
import { MAX_TOPIC, MAX_TOPIC_INSTRUCTIONS, MAX_TOPIC_MATERIALS } from '../../shared/topicPrompt'
import type { TopicPackRequest, TopicPackRow } from '../../shared/types'
import { TOPIC_TOOLS } from '../claudeCode'
import { runClaudeTask } from '../claudeRun'
import { requireDb } from '../context'
import { writePermissions } from '../mcp/permissions'
import { withInstructions } from '../services/claudeTasks'
import { UserError } from '../services/rows'
import * as topics from '../services/topicPacks'
import { handle } from './handle'

const id = z.number().int().positive()

const request: z.ZodType<TopicPackRequest> = z
  .object({
    moduleId: id,
    topic: z.string().max(MAX_TOPIC),
    materialIds: z.array(id).max(MAX_TOPIC_MATERIALS),
    length: z.enum(['short', 'standard', 'detailed']),
    instructions: z.string().max(MAX_TOPIC_INSTRUCTIONS),
    question: z.object({ attemptId: id, questionId: id }).strict().nullable()
  })
  .strict()

/** Have Claude Code write the pack, and find what it saved. */
async function make(asked: TopicPackRequest): Promise<TopicPackRow> {
  const prompt = topics.plan(requireDb().db, asked)
  const before = topics.uids(requireDb().db, asked.moduleId)
  const saved = (): TopicPackRow | null => topics.addedSince(requireDb().db, before, asked)
  let reply: string
  try {
    reply = await runClaudeTask('topic', 'Making the topic explanation', prompt, TOPIC_TOOLS, () => writePermissions(requireDb().db, { studyHelp: true }), 25 * 60_000)
  } catch (e) {
    // Claude can save the pack and then run out of time or usage on its closing words.
    const kept = e instanceof UserError && e.code !== 'CANCELLED' && e.code !== 'BUSY' ? saved() : null
    if (kept) return kept
    throw e
  }
  const pack = saved()
  if (!pack) throw new UserError(`Claude finished without saving a topic pack. Try again. ${reply.replace(/\s+/g, ' ').slice(0, 240)}`.trim())
  return pack
}

export function registerTopicPacksIpc(): void {
  handle('topicPacks:list', z.object({ moduleId: id }).strict(), (req) => topics.list(requireDb().db, req.moduleId))
  handle('topicPacks:get', z.object({ id }).strict(), (req) => topics.get(requireDb().db, req.id))
  handle('topicPacks:prompt', request, (req) => ({ prompt: withInstructions(requireDb().db, 'topic', topics.plan(requireDb().db, req)) }))
  handle('topicPacks:make', request, make)
  handle('topicPacks:remove', z.object({ id }).strict(), (req) => topics.remove(requireDb().db, req.id))
}
