// In-app updates on macOS. Apple's own updater (Squirrel.Mac, used by electron-updater) only
// replaces apps signed with a paid Developer ID certificate, and Tally is signed ad hoc. So Tally
// updates itself: it downloads the new app as a .zip, checks it against the release's SHA-512,
// unpacks it beside the installed app, checks the new app's signature, version and identity,
// and once Tally has quit, a small script swaps the two and opens the new version.
//
// Nothing here imports Electron, so it can be tested on a Mac against the packaged app.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** The release file holding the macOS app for one architecture, and its checksum beside it. */
export const macZipName = (version: string, arch: string): string => `Tally-${version}-${arch === 'arm64' ? 'arm64' : 'x64'}-mac.zip`
export const macShaName = (version: string, arch: string): string => `${macZipName(version, arch)}.sha512`

/** The folder the update is unpacked into: beside the app, so the swap is a rename on one disk. */
export const STAGING_NAME = '.Tally-update'

/** The .app bundle that holds an executable: /Applications/Tally.app/Contents/MacOS/Tally → /Applications/Tally.app. */
export function macBundleOf(exe: string): string | null {
  const bundle = path.resolve(exe, '..', '..', '..')
  return bundle.endsWith('.app') && path.basename(path.dirname(exe)) === 'MacOS' ? bundle : null
}

/**
 * Why Tally can't replace itself here, or null if it can: it must be a normal copy in a folder
 * this user can write to, not the disk image or a copy macOS is running from a hidden location.
 */
export function macSelfUpdateBlocker(bundle: string | null): string | null {
  if (!bundle) return 'Tally is not running from an app bundle.'
  if (bundle.startsWith('/Volumes/')) return 'Tally is running from its disk image. Drag it into Applications first.'
  if (bundle.includes('/AppTranslocation/')) return 'macOS is running Tally from a temporary location. Move it into Applications and open it from there.'
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK)
    fs.accessSync(bundle, fs.constants.W_OK)
  } catch {
    return `Your account can't change ${path.dirname(bundle)}.`
  }
  return null
}

/** The SHA-512 of a file, in hex. */
export async function sha512File(file: string): Promise<string> {
  const hash = createHash('sha512')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** The hex digest from a checksum file as `shasum` writes it ("<hex>  <name>", or the hex alone). */
export function parseSha512(text: string): string | null {
  const hex = text.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  return /^[0-9a-f]{128}$/.test(hex) ? hex : null
}

async function plistValue(app: string, key: string): Promise<string> {
  const { stdout } = await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')])
  return stdout.trim()
}

/**
 * Unpack a downloaded update beside the installed app and check it. Returns the new app's path,
 * ready for installMacUpdate. Throws, leaving nothing behind, if anything doesn't match.
 */
export async function stageMacUpdate(opts: { zip: string; sha512: string; bundle: string; version: string }): Promise<string> {
  const actual = await sha512File(opts.zip)
  if (actual !== opts.sha512.toLowerCase()) throw new Error('The downloaded update did not match its checksum, so it was thrown away. Try again.')
  const staging = path.join(path.dirname(opts.bundle), STAGING_NAME)
  fs.rmSync(staging, { recursive: true, force: true })
  fs.mkdirSync(staging)
  try {
    // ditto keeps the bundle exactly as it was packed: symlinks, permissions and signatures.
    await run('/usr/bin/ditto', ['-x', '-k', opts.zip, staging])
    const apps = fs.readdirSync(staging).filter((n) => n.endsWith('.app'))
    if (apps.length !== 1) throw new Error('The update did not contain the Tally app.')
    const next = path.join(staging, apps[0])
    const [id, wantId, version] = await Promise.all([
      plistValue(next, 'CFBundleIdentifier'),
      plistValue(opts.bundle, 'CFBundleIdentifier'),
      plistValue(next, 'CFBundleShortVersionString')
    ])
    if (id !== wantId) throw new Error('The update is not Tally.')
    if (version !== opts.version) throw new Error(`The update is version ${version}, not ${opts.version}.`)
    try {
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next])
    } catch {
      throw new Error('The update’s signature did not check out, so it was thrown away. Try again.')
    }
    // Downloaded by Tally itself, so normally unmarked; make sure macOS won't hold it back.
    await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', next]).catch(() => undefined)
    return next
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true })
    throw e
  }
}

/**
 * Waits for Tally (its process id) to quit, moves the installed app aside, moves the new one
 * into its place, puts the old one back if that fails, tidies up and, if asked, opens Tally.
 */
export const INSTALL_SCRIPT = `#!/bin/bash
pid="$1"; next="$2"; target="$3"; relaunch="$4"
for _ in $(seq 1 600); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
if kill -0 "$pid" 2>/dev/null; then exit 1; fi
previous="$(dirname "$target")/.Tally-previous.app"
rm -rf "$previous"
if mv "$target" "$previous"; then
  if mv "$next" "$target"; then
    rm -rf "$previous"
  else
    mv "$previous" "$target"
  fi
fi
rm -rf "$(dirname "$next")"
if [ "$relaunch" = 1 ]; then open "$target"; fi
`

/** Start the swap in the background; it waits for process `pid` (Tally) to quit first. */
export function installMacUpdate(opts: { next: string; bundle: string; pid: number; relaunch: boolean }): void {
  const script = path.join(path.dirname(opts.next), 'install.sh')
  fs.writeFileSync(script, INSTALL_SCRIPT, { mode: 0o700 })
  const child = spawn('/bin/bash', [script, String(opts.pid), opts.next, opts.bundle, opts.relaunch ? '1' : '0'], {
    detached: true,
    stdio: 'ignore'
  })
  child.unref()
}
