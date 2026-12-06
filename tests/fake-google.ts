import http from 'node:http'
import { createHash, randomBytes } from 'node:crypto'

/**
 * A small stand-in for Google's sign-in and Drive v3 endpoints, enough for Tally's sync.
 * Files live in memory, so two copies of Tally pointed at it share one "Drive".
 */
export interface FakeGoogle {
  url: string
  files: Map<
    string,
    {
      id: string
      name: string
      parents: string[]
      mimeType: string
      data: Buffer
      modifiedTime: string
      createdTime: string
      trashed: boolean
    }
  >
  /** Make the next n Drive calls fail as if offline (connection refused is simulated with a 503). */
  failNext(n: number): void
  /** Invalidate every refresh token, as when access is removed in the Google account. */
  revokeAll(): void
  requests: string[]
  close(): Promise<void>
}

export async function startFakeGoogle(email = 'student@example.com'): Promise<FakeGoogle> {
  const files: FakeGoogle['files'] = new Map()
  const codes = new Map<string, { challenge: string; redirect: string }>()
  const refresh = new Set<string>()
  const access = new Set<string>()
  const requests: string[] = []
  let failures = 0
  let clock = Date.now()
  const now = (): string => new Date((clock += 1000)).toISOString()
  const id = (): string => randomBytes(8).toString('hex')

  const json = (res: http.ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const readBody = (req: http.IncomingMessage): Promise<Buffer> =>
    new Promise((resolve) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => resolve(Buffer.concat(chunks)))
    })
  const meta = (f: FakeGoogle['files'] extends Map<string, infer V> ? V : never) => ({
    id: f.id,
    name: f.name,
    size: String(f.data.length),
    modifiedTime: f.modifiedTime,
    createdTime: f.createdTime
  })

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    requests.push(`${req.method} ${url.pathname}`)
    const body = await readBody(req)

    // ----- Sign-in -----
    if (url.pathname === '/auth') {
      const code = id()
      codes.set(code, {
        challenge: url.searchParams.get('code_challenge') ?? '',
        redirect: url.searchParams.get('redirect_uri') ?? ''
      })
      const back = new URL(url.searchParams.get('redirect_uri') ?? '')
      back.searchParams.set('code', code)
      back.searchParams.set('state', url.searchParams.get('state') ?? '')
      res.writeHead(302, { Location: back.toString() })
      res.end()
      return
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(body.toString('utf8'))
      if (form.get('grant_type') === 'authorization_code') {
        const c = codes.get(form.get('code') ?? '')
        const verifier = form.get('code_verifier') ?? ''
        const challenge = createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
        if (!c || c.challenge !== challenge || c.redirect !== form.get('redirect_uri')) return json(res, 400, { error: 'invalid_grant' })
        codes.delete(form.get('code') ?? '')
        const r = id()
        const a = id()
        refresh.add(r)
        access.add(a)
        const idToken = `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`
        return json(res, 200, {
          access_token: a,
          refresh_token: r,
          expires_in: 3600,
          id_token: idToken
        })
      }
      if (form.get('grant_type') === 'refresh_token') {
        if (!refresh.has(form.get('refresh_token') ?? '')) return json(res, 400, { error: 'invalid_grant' })
        const a = id()
        access.add(a)
        return json(res, 200, { access_token: a, expires_in: 3600 })
      }
      return json(res, 400, { error: 'unsupported_grant_type' })
    }
    if (url.pathname === '/revoke') {
      refresh.delete(new URLSearchParams(body.toString('utf8')).get('token') ?? '')
      return json(res, 200, {})
    }

    // ----- Drive -----
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '')
    if (!access.has(token)) return json(res, 401, { error: { code: 401 } })
    if (failures > 0) {
      failures--
      return json(res, 503, { error: { code: 503 } })
    }
    const fileMatch = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname)
    if (!fileMatch) return json(res, 404, {})
    const [, upload, fileId] = fileMatch

    if (req.method === 'GET' && !fileId) {
      const q = url.searchParams.get('q') ?? ''
      let list = [...files.values()].filter((f) => !f.trashed)
      const name = /name = '([^']*)'/.exec(q)
      const parent = /'([^']*)' in parents/.exec(q)
      if (name) list = list.filter((f) => f.name === name[1])
      if (/mimeType = '([^']*)'/.test(q)) list = list.filter((f) => f.mimeType === /mimeType = '([^']*)'/.exec(q)![1])
      if (parent) list = list.filter((f) => f.parents.includes(parent[1]))
      list.sort((a, b) =>
        (url.searchParams.get('orderBy') === 'createdTime' ? a.createdTime : a.modifiedTime).localeCompare(
          url.searchParams.get('orderBy') === 'createdTime' ? b.createdTime : b.modifiedTime
        )
      )
      return json(res, 200, { files: list.map(meta) })
    }
    if (req.method === 'GET' && fileId) {
      const f = files.get(fileId)
      if (!f || f.trashed) return json(res, 404, {})
      if (url.searchParams.get('alt') === 'media') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
        res.end(f.data)
        return
      }
      return json(res, 200, meta(f))
    }
    if (req.method === 'POST' && !upload && !fileId) {
      const m = JSON.parse(body.toString('utf8')) as {
        name: string
        mimeType?: string
        parents?: string[]
      }
      const f = {
        id: id(),
        name: m.name,
        parents: m.parents ?? [],
        mimeType: m.mimeType ?? 'application/octet-stream',
        data: Buffer.alloc(0),
        modifiedTime: now(),
        createdTime: now(),
        trashed: false
      }
      files.set(f.id, f)
      return json(res, 200, { id: f.id })
    }
    if (req.method === 'POST' && upload && url.searchParams.get('uploadType') === 'multipart') {
      const boundary = /boundary=([^;]+)/.exec(req.headers['content-type'] ?? '')?.[1] ?? ''
      const text = body.toString('latin1')
      const parts = text.split(`--${boundary}`)
      const metaPart = parts[1].split('\r\n\r\n')[1].trim()
      const dataPart = parts[2].slice(parts[2].indexOf('\r\n\r\n') + 4, parts[2].length - 2)
      const m = JSON.parse(metaPart) as { name: string; parents?: string[] }
      const f = {
        id: id(),
        name: m.name,
        parents: m.parents ?? [],
        mimeType: 'application/octet-stream',
        data: Buffer.from(dataPart, 'latin1'),
        modifiedTime: now(),
        createdTime: now(),
        trashed: false
      }
      files.set(f.id, f)
      return json(res, 200, { id: f.id })
    }
    if (req.method === 'PATCH' && upload && fileId) {
      const f = files.get(fileId)
      if (!f) return json(res, 404, {})
      f.data = body
      f.modifiedTime = now()
      return json(res, 200, { id: f.id })
    }
    if (req.method === 'DELETE' && fileId) {
      if (!files.delete(fileId)) return json(res, 404, {})
      res.writeHead(204).end()
      return
    }
    json(res, 400, { error: 'unsupported' })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  return {
    url,
    files,
    requests,
    failNext: (n) => {
      failures = n
    },
    revokeAll: () => {
      refresh.clear()
      access.clear()
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}

/** Environment variables that point Tally at the fake. */
export const fakeGoogleEnv = (g: FakeGoogle): Record<string, string> => ({
  TALLY_GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
  TALLY_GOOGLE_CLIENT_SECRET: 'test-secret',
  TALLY_GOOGLE_AUTH_URL: `${g.url}/auth`,
  TALLY_GOOGLE_TOKEN_URL: `${g.url}/token`,
  TALLY_GOOGLE_REVOKE_URL: `${g.url}/revoke`,
  TALLY_GOOGLE_API: g.url
})
