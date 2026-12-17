import { app, net, session } from 'electron'
import { autoUpdater, type AppUpdater } from 'electron-updater'
import { REPO_NAME, REPO_OWNER, REPO_URL } from '../shared/api'
import type { UpdateInfo, UpdateProgress } from '../shared/types'

export const RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`

/** Only URLs on GitHub that belong to this project's releases may be opened from an update check. */
const ALLOWED_DOWNLOAD = new RegExp(`^${REPO_URL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/(releases/|releases$)`)

/** electron-updater makes its requests through this session (see its ElectronHttpExecutor). */
const UPDATER_PARTITION = 'electron-updater'

/** Hosts GitHub serves release files from, after redirecting from github.com. */
const RELEASE_FILE_HOSTS = new Set(['objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com'])

let checkInFlight = 0
let updaterInFlight = 0
let lastDownloads = new Set<string>()

/** The request filter consults this so that only an explicit update check reaches the network. */
export function isAllowedUpdateRequest(url: string): boolean {
  return checkInFlight > 0 && url === RELEASE_API
}

/**
 * While an in-app update runs, electron-updater may read this project's release feed and
 * release files, and nothing else. At any other time its session reaches nothing.
 */
export function isAllowedUpdaterRequest(url: string, active = updaterInFlight > 0): boolean {
  if (!active) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  if (u.host === 'github.com') return u.pathname.startsWith(`/${REPO_OWNER}/${REPO_NAME}/releases`)
  return RELEASE_FILE_HOSTS.has(u.host)
}

/** Block everything on electron-updater's session except an update in progress. */
export function hardenUpdaterSession(onBlocked: (url: string) => void): void {
  const ses = session.fromPartition(UPDATER_PARTITION, { cache: false })
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, cb) => {
    if (isAllowedUpdaterRequest(details.url)) return cb({})
    onBlocked(details.url)
    cb({ cancel: true })
  })
}

export function isOfferedDownload(url: string): boolean {
  return lastDownloads.has(url) && ALLOWED_DOWNLOAD.test(url)
}

/** Compare dotted versions numerically; a pre-release suffix sorts below its release. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): [number[], string] => {
    const [core, pre = ''] = v.replace(/^v/i, '').split('-', 2)
    return [core.split('.').map((x) => Number.parseInt(x, 10) || 0), pre]
  }
  const [ca, pa] = parse(a)
  const [cb, pb] = parse(b)
  for (let i = 0; i < Math.max(ca.length, cb.length); i++) {
    const d = (ca[i] ?? 0) - (cb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  if (pa === pb) return 0
  if (!pa) return 1
  if (!pb) return -1
  return pa < pb ? -1 : 1
}

interface ReleaseAsset {
  name: string
  browser_download_url: string
  size: number
}

/** Which release file suits this computer. */
export function pickAsset(assets: ReleaseAsset[], platform = process.platform, arch = process.arch): ReleaseAsset | null {
  const test =
    platform === 'win32'
      ? (n: string) => /^Tally-Setup-.*\.exe$/i.test(n)
      : platform === 'darwin'
        ? (n: string) => n.endsWith(`-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`)
        : (n: string) => /\.AppImage$/i.test(n)
  return assets.find((a) => test(a.name)) ?? null
}

/**
 * The update description electron-updater reads for this computer, or null where Tally
 * cannot update itself: macOS replaces only apps signed with a paid Apple certificate, and on
 * Linux only the AppImage (not a copy run from elsewhere) can swap itself for the new one.
 */
export function inAppChannelFile(platform = process.platform, env: NodeJS.ProcessEnv = process.env, packaged = app.isPackaged): string | null {
  if (!packaged) return null
  if (platform === 'win32') return 'latest.yml'
  if (platform === 'linux' && env.APPIMAGE) return 'latest-linux.yml'
  return null
}

export async function checkForUpdates(): Promise<UpdateInfo> {
  const current = app.getVersion()
  checkInFlight++
  try {
    const res = await net.fetch(RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Tally/${current}` }
    })
    if (res.status === 404) {
      return { current, latest: null, newer: false, notes: null, publishedAt: null, pageUrl: null, download: null, inApp: false }
    }
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
    const body = (await res.json()) as {
      tag_name?: string
      body?: string
      published_at?: string
      html_url?: string
      assets?: ReleaseAsset[]
    }
    const latest = (body.tag_name ?? '').replace(/^v/i, '')
    if (!/^\d+\.\d+\.\d+/.test(latest)) throw new Error('The release information was not in the expected format.')
    const assets = Array.isArray(body.assets) ? body.assets : []
    const asset = pickAsset(assets)
    const pageUrl = typeof body.html_url === 'string' && ALLOWED_DOWNLOAD.test(body.html_url) ? body.html_url : null
    lastDownloads = new Set([asset?.browser_download_url, pageUrl].filter((u): u is string => !!u))
    const channel = inAppChannelFile()
    return {
      current,
      latest,
      newer: compareVersions(latest, current) > 0,
      notes: typeof body.body === 'string' ? body.body.slice(0, 4000) : null,
      publishedAt: body.published_at ?? null,
      pageUrl,
      download: asset && ALLOWED_DOWNLOAD.test(asset.browser_download_url)
        ? { name: asset.name, url: asset.browser_download_url, bytes: asset.size }
        : null,
      // Older releases carry no update description, so they can only be downloaded.
      inApp: !!channel && !!asset && assets.some((a) => a.name === channel)
    }
  } catch (e) {
    throw new Error(friendly(e))
  } finally {
    checkInFlight--
  }
}

function friendly(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/net::|fetch failed|ENOTFOUND|ERR_NETWORK|ERR_INTERNET|ECONNRE|ETIMEDOUT/i.test(msg)) {
    return 'Tally could not reach GitHub. Check your internet connection and try again.'
  }
  if (/ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|ERR_UPDATER_LATEST_VERSION_NOT_FOUND|No published versions/i.test(msg)) {
    return 'This release cannot be installed from inside Tally. Download it from the release page instead.'
  }
  if (/sha512 checksum mismatch|ERR_CHECKSUM/i.test(msg)) {
    return 'The downloaded update did not match its checksum, so it was thrown away. Try again.'
  }
  return msg.split('\n')[0].slice(0, 300)
}

// ---------------------------------------------------------------------------
// In-app update: download in the background, then install on restart.

let progress: UpdateProgress = { state: 'idle', percent: 0, version: null, error: null }
let configured: AppUpdater | null = null

/** electron-updater, set up on first use (its autoUpdater is created lazily, for this platform). */
function updater(): AppUpdater {
  if (configured) return configured
  const u = autoUpdater
  u.autoDownload = false
  // If the update is downloaded but Tally is closed rather than restarted, install it then.
  u.autoInstallOnAppQuit = true
  u.allowDowngrade = false
  u.allowPrerelease = false
  u.logger = null
  u.setFeedURL({ provider: 'github', owner: REPO_OWNER, repo: REPO_NAME, releaseType: 'release' })
  u.on('download-progress', (p) => {
    if (progress.state === 'downloading') progress = { ...progress, percent: Math.max(0, Math.min(100, p.percent)) }
  })
  configured = u
  return u
}

export function updateProgress(): UpdateProgress {
  return progress
}

/** Start downloading the newest release. Returns at once; poll updateProgress for the outcome. */
export function startInAppUpdate(): UpdateProgress {
  if (!inAppChannelFile()) throw new Error('Tally cannot update itself on this computer. Download the new version instead.')
  if (progress.state === 'downloading' || progress.state === 'ready') return progress
  progress = { state: 'downloading', percent: 0, version: null, error: null }
  updaterInFlight++
  void (async () => {
    try {
      const u = updater()
      const found = await u.checkForUpdates()
      const version = found?.updateInfo.version ?? null
      if (!found || !version || compareVersions(version, app.getVersion()) <= 0) {
        progress = { state: 'idle', percent: 0, version: null, error: 'You already have the latest version.' }
        return
      }
      progress = { ...progress, version }
      await u.downloadUpdate()
      progress = { state: 'ready', percent: 100, version, error: null }
    } catch (e) {
      progress = { state: 'error', percent: 0, version: progress.version, error: friendly(e) }
    } finally {
      updaterInFlight--
    }
  })()
  return progress
}

/** Quit, install the downloaded update and open the new version. */
export function installUpdate(): void {
  if (progress.state !== 'ready') throw new Error('No update has been downloaded yet.')
  const u = updater()
  // Silent on Windows (no installer pages: the install folder is already known), then reopen Tally.
  setImmediate(() => u.quitAndInstall(true, true))
}
