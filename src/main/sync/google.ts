import http from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { AuthError, OfflineError, SYNC_FOLDER_NAME, type RemoteFile, type RemoteStore } from './store'

/**
 * Google sign-in and Google Drive storage for sync.
 *
 * Sign-in uses the flow Google recommends for desktop apps: the system browser opens Google's
 * page, and Google sends the browser back to a one-off server on 127.0.0.1 with a code, which
 * is exchanged for tokens using PKCE. Tally only asks for `drive.file`, so it can see the files
 * it made and nothing else in the person's Drive.
 */

declare const __GOOGLE_CLIENT_ID__: string
declare const __GOOGLE_CLIENT_SECRET__: string

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface GoogleConfig {
  clientId: string
  clientSecret: string
  authUrl: string
  tokenUrl: string
  revokeUrl: string
  apiBase: string
  uploadBase: string
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

/** The sign-in client built into this copy of Tally, or null if this build has none. */
export function googleConfig(env: NodeJS.ProcessEnv = process.env): GoogleConfig | null {
  const built = (v: string | undefined): string => (typeof v === 'string' ? v : '')
  const clientId = env.TALLY_GOOGLE_CLIENT_ID || built(typeof __GOOGLE_CLIENT_ID__ === 'string' ? __GOOGLE_CLIENT_ID__ : undefined)
  const clientSecret = env.TALLY_GOOGLE_CLIENT_SECRET || built(typeof __GOOGLE_CLIENT_SECRET__ === 'string' ? __GOOGLE_CLIENT_SECRET__ : undefined)
  if (!clientId) return null
  return {
    clientId,
    clientSecret,
    authUrl: env.TALLY_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: env.TALLY_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    revokeUrl: env.TALLY_GOOGLE_REVOKE_URL || 'https://oauth2.googleapis.com/revoke',
    apiBase: env.TALLY_GOOGLE_API || 'https://www.googleapis.com',
    uploadBase: env.TALLY_GOOGLE_API || 'https://www.googleapis.com'
  }
}

const b64url = (b: Buffer): string => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export interface GoogleTokens {
  refreshToken: string
  accessToken: string
  expiresAt: number
  email: string | null
}

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  id_token?: string
  error?: string
  error_description?: string
}

function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64').toString('utf8')) as { email?: string }
    return typeof payload.email === 'string' ? payload.email : null
  } catch {
    return null
  }
}

async function postForm(fetch: Fetch, url: string, form: Record<string, string>): Promise<{ status: number; body: TokenResponse }> {
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString()
    })
  } catch {
    throw new OfflineError('Tally could not reach Google. Check your internet connection.')
  }
  let body: TokenResponse = {}
  try {
    body = (await res.json()) as TokenResponse
  } catch {
    /* empty */
  }
  return { status: res.status, body }
}

const PAGE = (title: string, text: string): string => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#EEF1F3;color:#14171F;display:grid;place-items:center;height:100vh;margin:0}
main{background:#fff;border:1px solid #D5DAE0;border-radius:16px;padding:32px 36px;max-width:420px}h1{font-size:22px;margin:0 0 8px}p{margin:0;color:#3B4150}</style>
</head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`

/**
 * Sign in with Google in the system browser and return tokens.
 * Rejects if the person cancels in the browser, `signal` aborts, or ten minutes pass.
 */
export async function signIn(cfg: GoogleConfig, fetch: Fetch, openUrl: (url: string) => Promise<void>, signal: AbortSignal): Promise<GoogleTokens> {
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(16))

  const server = http.createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const port = (server.address() as { port: number }).port
  const redirectUri = `http://127.0.0.1:${port}`

  try {
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Signing in took too long. Try again.')), 10 * 60_000)
      const stop = (): void => {
        clearTimeout(timer)
        reject(new Error('Signing in was cancelled.'))
      }
      if (signal.aborted) return stop()
      signal.addEventListener('abort', stop, { once: true })
      server.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', redirectUri)
        if (url.pathname !== '/') {
          res.writeHead(404).end()
          return
        }
        const got = url.searchParams.get('state')
        const error = url.searchParams.get('error')
        const value = url.searchParams.get('code')
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        })
        if (got !== state) {
          res.end(PAGE('Something went wrong', 'This sign-in link did not come from Tally. Go back to Tally and try again.'))
          return
        }
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        if (error || !value) {
          res.end(PAGE('Not signed in', 'You did not allow access, so nothing was set up. You can close this tab.'))
          reject(
            new Error(
              error === 'access_denied' ? 'You did not allow Tally to use Google Drive, so sync was not set up.' : 'Google did not sign you in.'
            )
          )
          return
        }
        res.end(PAGE('Signed in', 'Tally is now syncing with Google Drive. You can close this tab and go back to Tally.'))
        resolve(value)
      })
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: `openid email ${DRIVE_SCOPE}`,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        prompt: 'consent'
      })
      openUrl(`${cfg.authUrl}?${params.toString()}`).catch(reject)
    })

    const { status, body } = await postForm(fetch, cfg.tokenUrl, {
      code,
      client_id: cfg.clientId,
      ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    })
    if (status !== 200 || !body.access_token || !body.refresh_token) {
      throw new Error(`Google did not finish signing you in (${body.error_description || body.error || status}). Try again.`)
    }
    return {
      refreshToken: body.refresh_token,
      accessToken: body.access_token,
      expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
      email: emailFromIdToken(body.id_token)
    }
  } finally {
    server.close()
    server.closeAllConnections?.()
  }
}

/** Hands out access tokens, refreshing them as they expire. */
export class GoogleAuth {
  private access: { token: string; expiresAt: number } | null = null
  constructor(
    private cfg: GoogleConfig,
    private fetch: Fetch,
    private refreshToken: string
  ) {}

  seed(accessToken: string, expiresAt: number): void {
    this.access = { token: accessToken, expiresAt }
  }

  async token(force = false): Promise<string> {
    if (!force && this.access && this.access.expiresAt - 60_000 > Date.now()) return this.access.token
    const { status, body } = await postForm(this.fetch, this.cfg.tokenUrl, {
      client_id: this.cfg.clientId,
      ...(this.cfg.clientSecret ? { client_secret: this.cfg.clientSecret } : {}),
      refresh_token: this.refreshToken,
      grant_type: 'refresh_token'
    })
    if (status === 400 || status === 401) throw new AuthError('Google needs you to sign in again.')
    if (status !== 200 || !body.access_token) throw new OfflineError('Google did not answer. Tally will try again.')
    this.access = {
      token: body.access_token,
      expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000
    }
    return this.access.token
  }

  async revoke(): Promise<void> {
    try {
      await postForm(this.fetch, this.cfg.revokeUrl, {
        token: this.refreshToken
      })
    } catch {
      /* best effort */
    }
  }
}

interface DriveFile {
  id: string
  name: string
  size?: string
  modifiedTime?: string
  createdTime?: string
}

const FOLDER_MIME = 'application/vnd.google-apps.folder'

/** The "Tally sync" folder in the person's Drive. */
export class DriveStore implements RemoteStore {
  readonly kind = 'drive' as const
  private ids = new Map<string, string>()

  constructor(
    private cfg: GoogleConfig,
    private fetch: Fetch,
    private auth: GoogleAuth,
    readonly folderId: string
  ) {}

  /** Find the folder Tally made earlier (on this or another computer), or make it. */
  static async open(cfg: GoogleConfig, fetch: Fetch, auth: GoogleAuth, create: boolean): Promise<DriveStore | null> {
    const q = `name = '${SYNC_FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false`
    const res = await driveRequest(
      fetch,
      auth,
      `${cfg.apiBase}/drive/v3/files?${new URLSearchParams({ q, spaces: 'drive', fields: 'files(id,name,createdTime)', orderBy: 'createdTime' })}`
    )
    const found = ((await res.json()) as { files?: DriveFile[] }).files ?? []
    if (found.length > 0) return new DriveStore(cfg, fetch, auth, found[0].id)
    if (!create) return null
    const made = await driveRequest(fetch, auth, `${cfg.apiBase}/drive/v3/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: SYNC_FOLDER_NAME, mimeType: FOLDER_MIME })
    })
    return new DriveStore(cfg, fetch, auth, ((await made.json()) as { id: string }).id)
  }

  async list(): Promise<RemoteFile[]> {
    const out: RemoteFile[] = []
    this.ids.clear()
    let pageToken: string | undefined
    do {
      const params = new URLSearchParams({
        q: `'${this.folderId}' in parents and trashed = false`,
        spaces: 'drive',
        fields: 'nextPageToken,files(id,name,size,modifiedTime)',
        pageSize: '1000',
        orderBy: 'modifiedTime'
      })
      if (pageToken) params.set('pageToken', pageToken)
      const res = await driveRequest(this.fetch, this.auth, `${this.cfg.apiBase}/drive/v3/files?${params}`)
      const body = (await res.json()) as {
        files?: DriveFile[]
        nextPageToken?: string
      }
      for (const f of body.files ?? []) {
        // Oldest first, so if two computers made the same name at once the newest wins.
        this.ids.set(f.name, f.id)
        out.push({
          name: f.name,
          bytes: Number(f.size ?? 0),
          modifiedAt: f.modifiedTime ?? new Date(0).toISOString()
        })
      }
      pageToken = body.nextPageToken
    } while (pageToken)
    const seen = new Set<string>()
    return out.reverse().filter((f) => (seen.has(f.name) ? false : (seen.add(f.name), true)))
  }

  private async idOf(name: string): Promise<string | null> {
    if (!this.ids.has(name)) await this.list()
    return this.ids.get(name) ?? null
  }

  async read(name: string): Promise<Buffer | null> {
    const id = await this.idOf(name)
    if (!id) return null
    const res = await driveRequest(this.fetch, this.auth, `${this.cfg.apiBase}/drive/v3/files/${encodeURIComponent(id)}?alt=media`, {}, [404])
    if (res.status === 404) {
      this.ids.delete(name)
      return null
    }
    return Buffer.from(await res.arrayBuffer())
  }

  async write(name: string, data: Buffer): Promise<void> {
    const id = await this.idOf(name)
    if (id) {
      const res = await driveRequest(
        this.fetch,
        this.auth,
        `${this.cfg.uploadBase}/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media&fields=id`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(data)
        },
        [404]
      )
      if (res.status !== 404) return
      this.ids.delete(name)
    }
    const boundary = `tally${b64url(randomBytes(12))}`
    const meta = JSON.stringify({ name, parents: [this.folderId] })
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`
      ),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ])
    const res = await driveRequest(this.fetch, this.auth, `${this.cfg.uploadBase}/upload/drive/v3/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body
    })
    this.ids.set(name, ((await res.json()) as { id: string }).id)
  }

  async remove(name: string): Promise<void> {
    const id = await this.idOf(name)
    if (!id) return
    await driveRequest(this.fetch, this.auth, `${this.cfg.apiBase}/drive/v3/files/${encodeURIComponent(id)}`, { method: 'DELETE' }, [404])
    this.ids.delete(name)
  }
}

/** One Drive API call with the access token, refreshing it once if Google says it expired. */
async function driveRequest(fetch: Fetch, auth: GoogleAuth, url: string, init: RequestInit = {}, allow: number[] = []): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const token = await auth.token(attempt > 0)
    let res: Response
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string>),
          Authorization: `Bearer ${token}`
        }
      })
    } catch {
      throw new OfflineError('Tally could not reach Google Drive. Check your internet connection.')
    }
    if (res.ok || allow.includes(res.status)) return res
    if (res.status === 401 && attempt === 0) continue
    const text = await res.text().catch(() => '')
    if (res.status === 401) throw new AuthError('Google needs you to sign in again.')
    if (res.status === 403 && /storageQuotaExceeded/.test(text))
      throw new Error('Your Google Drive is full, so Tally could not save a copy. Free up some space in Drive.')
    if (res.status === 403 && /insufficient|scope/i.test(text))
      throw new AuthError('Tally needs permission to use Google Drive. Sign in again and allow access.')
    if (res.status === 429 || res.status === 403 || res.status >= 500) throw new OfflineError('Google Drive is busy. Tally will try again shortly.')
    throw new Error(`Google Drive refused the request (${res.status}).`)
  }
}

export const driveFolderUrl = (folderId: string): string => `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`
