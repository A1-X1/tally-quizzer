Fixes for the problems people hit most often, with links to the full explanation.

## Windows says "Windows protected your PC"

Tally isn't signed with a paid code-signing certificate, so SmartScreen doesn't recognise the publisher. Click **More info**, check that the file is `Tally-Setup-<version>.exe`, then click **Run anyway**. You only need to do this once. See [Installing](Installing#windows).

## macOS won't open Tally

The first time, macOS says Apple couldn't verify Tally. Click **Done** (not **Move to Bin**). Then open **System Settings → Privacy & Security**, scroll to **Security**, and click **Open Anyway** next to *"Tally was blocked to protect your Mac"*.

If macOS says the app *"is damaged and can't be opened"*, run this in Terminal, then open Tally again:

```bash
xattr -dr com.apple.quarantine /Applications/Tally.app
```

See [Installing](Installing#macos).

## The Linux AppImage doesn't start

AppImages need FUSE 2. On Ubuntu 22.04 or later:

```bash
sudo apt install libfuse2t64
```

On Ubuntu 22.04 itself the package is called `libfuse2`. Also check the file is executable (`chmod +x Tally-*-x86_64.AppImage`).

## "Check for updates" finds nothing new

- Copies of Tally released before updates moved to this repository check the original project instead. Install one release from [this repository's releases](https://github.com/aditya-66s/tally-quizzer/releases) by hand; after that, Tally checks here.
- On a Mac, Tally can't replace itself: it offers the new `.dmg`, and you drag Tally into Applications and choose **Replace**.

## Tally shows a recovery screen when it starts

Your data folder wasn't there: an unplugged drive, or a sync app that hasn't finished. Plug the drive in or wait for the sync, then click **Retry**. **Locate folder** finds a folder that moved. Tally never starts over with an empty database on its own.

## My CSV won't import

Tally lists every problem with its row number (the header is row 1, as in a spreadsheet), the column and how to fix it, and saves nothing until the whole file is right. The usual causes:

- A value with a comma, a double quote or a line break that isn't wrapped in double quotes.
- A `correct` letter that points at an empty option, or an empty option followed by a filled one.
- With the **CS1** preset, a row without exactly five options and one right answer, or whose option E isn't "None of the other answers". Choose *None* as the preset to import it without the CS1 rules.

Warnings, such as questions without an `id`, never stop an import. See [Quiz CSV format](Quiz-CSV-format#checking) and [Exam presets](Exam-presets).

## Both computers changed and sync asks what to do

Choose **Combine both** to keep every quiz and attempt from both computers. Tally backs up your data before it replaces anything, and **Settings → Sync → Restore an earlier copy** brings back any of the last ten synced copies. See [Sync and backups](Sync-and-backups).

## I need an old copy of my data

Tally keeps its ten latest backups in the `backups/` folder inside your data folder. Use **Settings → Data → Restore from file** and choose one. Tally checks it and backs up your current data first. See [Sync and backups](Sync-and-backups#backups).
