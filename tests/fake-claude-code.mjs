#!/usr/bin/env node
// A stand-in for the `claude` command in tests. Like `claude -p`, it reads the prompt from
// stdin, starts the MCP servers from --mcp-config, and marks written answers through Tally's
// tools (full marks for any answer containing a word from the point). FAKE_CLAUDE_MODE=signed-out
// answers as Claude Code does when nobody is signed in.
import { spawn } from 'node:child_process'
import fs from 'node:fs'

const args = process.argv.slice(2)
const result = (isError, text, code = 0) => {
  process.stdout.write(`${JSON.stringify({ type: 'result', subtype: isError ? 'error' : 'success', is_error: isError, result: text })}\n`)
  process.exit(code)
}
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

// Tally must allow only the tools for the task, and no built-in tools.
if (!args.includes('-p') || !args.includes('--strict-mcp-config') || flag('--tools') !== '') result(true, `unexpected arguments: ${args.join(' ')}`, 2)
const allowed = (flag('--allowedTools') ?? '').split(',').sort().join()
const TASKS = {
  '': './fake-claude/followUp.mjs',
  'mcp__tally__create_quiz_from_csv,mcp__tally__get_quiz_csv_guide,mcp__tally__read_material,mcp__tally__reusable_questions': './fake-claude/makeQuiz.mjs',
  'mcp__tally__save_marking,mcp__tally__unmarked_answers': './fake-claude/marking.mjs',
  'mcp__tally__save_study_pack,mcp__tally__study_pack_brief': './fake-claude/pack.mjs',
  'mcp__tally__read_material,mcp__tally__save_topic_pack,mcp__tally__topic_pack_brief': './fake-claude/topicPack.mjs',
  'mcp__tally__get_mistake,mcp__tally__save_mistake_explanation': './fake-claude/mistake.mjs',
  'mcp__tally__get_passage,mcp__tally__save_passage_answer': './fake-claude/ask.mjs',
  'mcp__tally__passage_quiz_guide,mcp__tally__save_passage_quiz': './fake-claude/passageQuiz.mjs'
}
if (!TASKS[allowed]) result(true, `unexpected tools: ${allowed}`, 2)

const prompt = await new Promise((resolve) => {
  let text = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (d) => (text += d))
  process.stdin.on('end', () => resolve(text))
})
// FAKE_CLAUDE_LOG names a file that gets each run's model and system prompt, a line each.
const model = flag('--model') ?? ''
const systemFile = flag('--append-system-prompt-file')
if (process.env.FAKE_CLAUDE_LOG) {
  fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ task: TASKS[allowed], model, system: systemFile ? fs.readFileSync(systemFile, 'utf8') : '' })}\n`)
}
if (model === 'no-such-model') result(true, "There's an issue with the selected model (no-such-model). It may not exist or you may not have access to it.", 1)
if (process.env.FAKE_CLAUDE_MODE === 'signed-out') result(false, 'Not logged in · Please run /login', 1)
const server = JSON.parse(fs.readFileSync(flag('--mcp-config'), 'utf8')).mcpServers.tally

// A follow-up question gets no tools and no servers: the reply is the answer.
if (!server) result(false, await (await import(TASKS[''])).default(prompt))

const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'inherit'] })
let buf = ''
const waiting = new Map()
child.stdout.on('data', (d) => {
  buf += d.toString('utf8')
  let nl
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl)
    buf = buf.slice(nl + 1)
    if (!line.trim()) continue
    const msg = JSON.parse(line)
    waiting.get(msg.id)?.(msg)
  }
})
let n = 0
const rpc = (method, params) =>
  new Promise((resolve) => {
    const id = ++n
    waiting.set(id, resolve)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
const tool = async (name, args) => {
  const r = await rpc('tools/call', { name, arguments: args })
  if (r.result.isError) result(true, `${name}: ${r.result.content[0].text}`, 1)
  const { text } = r.result.content[0]
  // The quiz guide is plain text; everything else is JSON.
  return name === 'get_quiz_csv_guide' ? text : JSON.parse(text)
}

await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code', version: 'fake' }, capabilities: {} })
// Each task is a module: (prompt, tool) => the final reply.
const { default: task } = await import(TASKS[allowed])
const reply = await task(prompt, tool)
child.kill()
result(false, reply)
