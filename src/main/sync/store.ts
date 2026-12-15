import fs from 'node:fs'
import path from 'node:path'

/**
 * Where synced copies live: a folder kept in sync by another app, or a folder in Google Drive.
 * Both hold a flat list of files, so the sync engine treats them the same.
 */
export interface RemoteFile {
  name: string
  bytes: number
  modifiedAt: string
}

export interface RemoteStore {
  readonly kind: 'folder' | 'drive'
  list(): Promise<RemoteFile[]>
  /** The file's contents, or null if it does not exist (yet). */
  read(name: string): Promise<Buffer | null>
  write(name: string, data: Buffer): Promise<void>
  remove(name: string): Promise<void>
}

/** A network or service failure that is worth retrying later, as opposed to a broken setup. */
export class OfflineError extends Error {}

/** The account needs signing in again. */
export class AuthError extends Error {}

export const SYNC_FOLDER_NAME = 'Tally sync'

const SAFE_NAME = /^[A-Za-z0-9._-]+$/

function checkName(name: string): string {
  if (!SAFE_NAME.test(name)) throw new Error(`Invalid sync file name: ${name}`)
  return name
}

export class FolderStore implements RemoteStore {
  readonly kind = 'folder' as const
  constructor(readonly dir: string) {}

  private available(): void {
    if (!fs.existsSync(this.dir)) {
      throw new OfflineError('The sync folder could not be found. It may be on a drive that is not connected.')
    }
  }

  async list(): Promise<RemoteFile[]> {
    this.available()
    const out: RemoteFile[] = []
    for (const name of fs.readdirSync(this.dir)) {
      // Skip half-written files from this app and from sync apps.
      if (name.endsWith('.partial') || name.startsWith('.') || !SAFE_NAME.test(name)) continue
      try {
        const st = fs.statSync(path.join(this.dir, name))
        if (st.isFile())
          out.push({
            name,
            bytes: st.size,
            modifiedAt: st.mtime.toISOString()
          })
      } catch {
        /* removed while listing */
      }
    }
    return out
  }

  async read(name: string): Promise<Buffer | null> {
    this.available()
    try {
      return fs.readFileSync(path.join(this.dir, checkName(name)))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  }

  async write(name: string, data: Buffer): Promise<void> {
    this.available()
    const dest = path.join(this.dir, checkName(name))
    const tmp = `${dest}.partial`
    fs.writeFileSync(tmp, data)
    fs.renameSync(tmp, dest)
  }

  async remove(name: string): Promise<void> {
    this.available()
    fs.rmSync(path.join(this.dir, checkName(name)), { force: true })
  }
}

/** Which app keeps a folder in sync, judged from where it is. */
export function folderSyncApp(dir: string): string | null {
  const p = dir.replace(/\\/g, '/')
  if (/\/Dropbox( \([^)]*\))?(\/|$)/i.test(p)) return 'Dropbox'
  if (/\/OneDrive( - [^/]*)?(\/|$)/i.test(p)) return 'OneDrive'
  if (/Mobile Documents\/com~apple~CloudDocs|\/iCloud Drive(\/|$)|\/iCloudDrive(\/|$)/i.test(p)) return 'iCloud Drive'
  if (/\/(Google Drive|GoogleDrive-[^/]*|My Drive)(\/|$)/i.test(p)) return 'Google Drive for desktop'
  if (/\/(Box|Box Sync)(\/|$)/i.test(p)) return 'Box'
  return null
}
