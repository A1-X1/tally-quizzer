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

// Tally must allow only its own marking tools and no built-in tools.
if (!args.includes('-p') || !args.includes('--strict-mcp-config') || flag('--tools') !== '') result(true, `unexpected arguments: ${args.join(' ')}`, 2)
const allowed = (flag('--allowedTools') ?? '').split(',')
if (allowed.sort().join() !== 'mcp__tally__save_marking,mcp__tally__unmarked_answers') result(true, `unexpected tools: ${allowed}`, 2)

const prompt = await new Promise((resolve) => {
  let text = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (d) => (text += d))
  process.stdin.on('end', () => resolve(text))
})
if (process.env.FAKE_CLAUDE_MODE === 'signed-out') result(false, 'Not logged in · Please run /login', 1)
const attemptId = Number(/attempt_id (\d+)/.exec(prompt)?.[1])
const server = JSON.parse(fs.readFileSync(flag('--mcp-config'), 'utf8')).mcpServers.tally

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
  return JSON.parse(r.result.content[0].text)
}

await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code', version: 'fake' }, capabilities: {} })
const got = await tool('unmarked_answers', { attempt_id: attemptId })
for (const a of got.answers) {
  const answer = a.student_answer.toLowerCase()
  const points = a.mark_scheme.map((p) => {
    const hit = p.text
      .toLowerCase()
      .split(/\W+/)
      .find((w) => w.length > 4 && answer.includes(w))
    return { awarded: hit ? p.marks : 0, evidence: hit ?? '', reason: hit ? 'Mentions it.' : 'Missing.' }
  })
  await tool('save_marking', { attempt_id: attemptId, question_id: a.question_id, points, feedback: 'Marked by the test stand-in, with $x^2$.' })
}
child.kill()
result(false, `Marked ${got.answers.length} answers.`)
