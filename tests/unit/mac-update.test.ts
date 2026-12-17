import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  INSTALL_SCRIPT,
  installMacUpdate,
  macBundleOf,
  macSelfUpdateBlocker,
  macShaName,
  macZipName,
  parseSha512,
  sha512File,
  STAGING_NAME,
  stageMacUpdate
} from '../../src/main/macUpdate'
import { tmpDir } from './helpers'

const root = path.join(__dirname, '..', '..')
const version = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version

/** Wait until check() is true, or fail after a while. */
async function until(check: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** A process standing in for Tally, which quits after a moment. */
const fakeTally = () => spawn(process.platform === 'win32' ? 'timeout' : 'sleep', ['1'], { stdio: 'ignore' })

describe('macOS in-app updates', () => {
  it('names the release files for each Mac', () => {
    expect(macZipName('1.7.0', 'arm64')).toBe('Tally-1.7.0-arm64-mac.zip')
    expect(macZipName('1.7.0', 'x64')).toBe('Tally-1.7.0-x64-mac.zip')
    expect(macShaName('1.7.0', 'x64')).toBe('Tally-1.7.0-x64-mac.zip.sha512')
  })

  it('finds the app bundle from its executable', () => {
    expect(macBundleOf('/Applications/Tally.app/Contents/MacOS/Tally')).toBe('/Applications/Tally.app')
    expect(macBundleOf('/Users/me/Apps/My Tally.app/Contents/MacOS/Tally')).toBe('/Users/me/Apps/My Tally.app')
    expect(macBundleOf('/usr/local/bin/tally')).toBeNull()
  })

  it('reads a checksum as shasum writes it', () => {
    const hex = 'ab'.repeat(64)
    expect(parseSha512(`${hex}  Tally-1.7.0-arm64-mac.zip\n`)).toBe(hex)
    expect(parseSha512(hex.toUpperCase())).toBe(hex)
    expect(parseSha512('not a checksum')).toBeNull()
    expect(parseSha512('ab'.repeat(32))).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('updates in place only where it can', () => {
    expect(macSelfUpdateBlocker(null)).toMatch(/not running from an app bundle/)
    expect(macSelfUpdateBlocker('/Volumes/Tally 1.7.0/Tally.app')).toMatch(/disk image/)
    expect(macSelfUpdateBlocker('/private/var/folders/x/AppTranslocation/ABC/d/Tally.app')).toMatch(/temporary location/)
    const apps = tmpDir()
    const app = path.join(apps, 'Tally.app')
    fs.mkdirSync(app)
    expect(macSelfUpdateBlocker(app)).toBeNull()
    fs.chmodSync(apps, 0o555)
    try {
      // Root can write anywhere, so this only means something for an ordinary user.
      if (process.getuid?.() !== 0) expect(macSelfUpdateBlocker(app)).toMatch(/can't change/)
    } finally {
      fs.chmodSync(apps, 0o755)
    }
  })

  it.skipIf(process.platform === 'win32')('the install script waits for Tally to quit, swaps the apps and tidies up', async () => {
    const apps = tmpDir()
    const target = path.join(apps, 'Tally.app')
    const staging = path.join(apps, STAGING_NAME)
    fs.mkdirSync(path.join(target, 'Contents'), { recursive: true })
    fs.writeFileSync(path.join(target, 'Contents', 'version'), 'old')
    fs.mkdirSync(path.join(staging, 'Tally.app', 'Contents'), { recursive: true })
    fs.writeFileSync(path.join(staging, 'Tally.app', 'Contents', 'version'), 'new')
    const tally = fakeTally()
    installMacUpdate({ next: path.join(staging, 'Tally.app'), bundle: target, pid: tally.pid!, relaunch: false })
    // Nothing moves while Tally is still running.
    await new Promise((r) => setTimeout(r, 300))
    expect(fs.readFileSync(path.join(target, 'Contents', 'version'), 'utf8')).toBe('old')
    await until(() => !fs.existsSync(staging))
    expect(fs.readFileSync(path.join(target, 'Contents', 'version'), 'utf8')).toBe('new')
    expect(fs.readdirSync(apps)).toEqual(['Tally.app'])
  })

  it.skipIf(process.platform === 'win32')('the install script puts the old app back if the new one cannot be moved in', () => {
    const apps = tmpDir()
    const target = path.join(apps, 'Tally.app')
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, 'marker'), 'old')
    const script = path.join(tmpDir(), 'install.sh')
    fs.writeFileSync(script, INSTALL_SCRIPT)
    // The new app is missing, so moving it in fails: the old one must end up where it was.
    execFileSync('/bin/bash', [script, '999999', path.join(apps, STAGING_NAME, 'Tally.app'), target, '0'])
    expect(fs.readFileSync(path.join(target, 'marker'), 'utf8')).toBe('old')
    expect(fs.readdirSync(apps)).toEqual(['Tally.app'])
  })

  // On the macOS release runners: the packaged app, its update .zip, ditto, codesign and plutil.
  const macApp = process.env.TALLY_MAC_APP
  const macZip = process.env.TALLY_MAC_ZIP
  it.runIf(process.platform === 'darwin' && !!macApp && !!macZip)(
    'on a Mac: the release .zip unpacks, passes its checks and replaces the installed app',
    async () => {
      const apps = tmpDir()
      const installed = path.join(apps, 'Tally.app')
      execFileSync('/usr/bin/ditto', [macApp!, installed])
      const sha512 = await sha512File(macZip!)

      // A checksum or version that doesn't match is refused, and nothing is left behind.
      await expect(stageMacUpdate({ zip: macZip!, sha512: 'ab'.repeat(64), bundle: installed, version })).rejects.toThrow(/checksum/)
      await expect(stageMacUpdate({ zip: macZip!, sha512, bundle: installed, version: '0.0.1' })).rejects.toThrow(/not 0\.0\.1/)
      expect(fs.readdirSync(apps)).toEqual(['Tally.app'])

      const next = await stageMacUpdate({ zip: macZip!, sha512, bundle: installed, version })
      expect(next).toBe(path.join(apps, STAGING_NAME, 'Tally.app'))
      const tally = fakeTally()
      installMacUpdate({ next, bundle: installed, pid: tally.pid!, relaunch: false })
      await until(() => !fs.existsSync(path.join(apps, STAGING_NAME)))
      expect(fs.readdirSync(apps)).toEqual(['Tally.app'])
      execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', installed])
      const plist = path.join(installed, 'Contents', 'Info.plist')
      expect(execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim()).toBe(version)
    },
    120_000
  )
})
