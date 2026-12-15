import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DriveStore, GoogleAuth, googleConfig, signIn, type GoogleConfig } from '../../src/main/sync/google'
import { AuthError, FolderStore, OfflineError, folderSyncApp } from '../../src/main/sync/store'
import { fakeGoogleEnv, startFakeGoogle, type FakeGoogle } from '../fake-google'
import { tmpDir } from './helpers'

let google: FakeGoogle
let cfg: GoogleConfig
const fetchFn = (url: string, init?: RequestInit): Promise<Response> => fetch(url, init)
// The "browser": follows Google's redirect back to Tally's sign-in server.
const browser = async (url: string): Promise<void> => {
  void fetch(url).catch(() => undefined)
}

beforeAll(async () => {
  google = await startFakeGoogle()
  cfg = googleConfig(fakeGoogleEnv(google))!
})
afterAll(() => google.close())

describe('Google sign-in', () => {
  it('has no client unless the build or environment provides one', () => {
    expect(googleConfig({})).toBeNull()
  })

  it('signs in with PKCE through a loopback address and reads the account email', async () => {
    const tokens = await signIn(cfg, fetchFn, browser, new AbortController().signal)
    expect(tokens.refreshToken).toBeTruthy()
    expect(tokens.email).toBe('student@example.com')
  })

  it('can be cancelled while waiting for the browser', async () => {
    const ctrl = new AbortController()
    const pending = signIn(cfg, fetchFn, async () => undefined, ctrl.signal)
    ctrl.abort()
    await expect(pending).rejects.toThrow('cancelled')
  })
})

describe('Drive store', () => {
  async function connect(): Promise<{ store: DriveStore; auth: GoogleAuth }> {
    const t = await signIn(cfg, fetchFn, browser, new AbortController().signal)
    const auth = new GoogleAuth(cfg, fetchFn, t.refreshToken)
    const store = (await DriveStore.open(cfg, fetchFn, auth, true))!
    return { store, auth }
  }

  it('makes one Tally sync folder, found again from another computer', async () => {
    const a = await connect()
    const b = await connect()
    expect(b.store.folderId).toBe(a.store.folderId)
    const folders = [...google.files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.folder')
    expect(folders).toHaveLength(1)
  })

  it('writes, overwrites, lists, reads and removes files', async () => {
    const { store } = await connect()
    const other = (await DriveStore.open(cfg, fetchFn, (await connect()).auth, false))!
    await store.write('state.json', Buffer.from('{"rev":1}'))
    await store.write('state.json', Buffer.from('{"rev":2}'))
    const bytes = Buffer.from([0, 1, 2, 255, 13, 10, 45, 45])
    await store.write('snapshot-a.sqlite.gz', bytes)
    expect((await other.read('state.json'))?.toString()).toBe('{"rev":2}')
    expect(await other.read('snapshot-a.sqlite.gz')).toEqual(bytes)
    expect((await other.list()).map((f) => f.name).sort()).toEqual(['snapshot-a.sqlite.gz', 'state.json'])
    await store.remove('snapshot-a.sqlite.gz')
    expect(await other.read('snapshot-a.sqlite.gz')).toBeNull()
    expect(await other.read('missing.json')).toBeNull()
  })

  it('reports Google being unavailable as offline, and a removed sign-in as needing sign-in', async () => {
    const { store } = await connect()
    google.failNext(1)
    await expect(store.list()).rejects.toBeInstanceOf(OfflineError)
    await expect(store.list()).resolves.toBeDefined()
    google.revokeAll()
    await expect(new GoogleAuth(cfg, fetchFn, 'stale').token()).rejects.toBeInstanceOf(AuthError)
  })
})

describe('folder store', () => {
  it('writes whole files only, and hides half-written ones', async () => {
    const dir = tmpDir()
    const store = new FolderStore(dir)
    await store.write('state.json', Buffer.from('{}'))
    fs.writeFileSync(path.join(dir, 'snapshot-x.sqlite.gz.partial'), 'half')
    fs.writeFileSync(path.join(dir, 'state (conflicted copy).json'), '{}')
    expect((await store.list()).map((f) => f.name)).toEqual(['state.json'])
    expect(await store.read('nope.json')).toBeNull()
    await expect(store.read('../escape')).rejects.toThrow()
  })

  it('is offline when the folder is not there', async () => {
    const store = new FolderStore(path.join(tmpDir(), 'unplugged'))
    await expect(store.list()).rejects.toBeInstanceOf(OfflineError)
  })

  it('recognises common sync apps from the folder path', () => {
    expect(folderSyncApp('/Users/sam/Dropbox/Tally sync')).toBe('Dropbox')
    expect(folderSyncApp('C:\\Users\\sam\\OneDrive - Uni\\Tally sync')).toBe('OneDrive')
    expect(folderSyncApp('/Users/sam/Library/Mobile Documents/com~apple~CloudDocs/Tally sync')).toBe('iCloud Drive')
    expect(folderSyncApp('/Users/sam/Library/CloudStorage/GoogleDrive-sam@x.com/My Drive/Tally sync')).toBe('Google Drive for desktop')
    expect(folderSyncApp('/home/sam/Documents/Tally sync')).toBeNull()
  })
})
