How to publish a new version of Tally, so installed copies are offered the update.

A release is built and published by GitHub Actions. Every installer is built natively on its own system (Windows, Apple-silicon Mac, Intel Mac), checked, and tested end to end before anything is published. If any of them fails, nothing is published.

## 1. Prepare the version on `main`

1. Raise `version` in `package.json` (and in `package-lock.json`, with `npm version 1.7.0 --no-git-tag-version`). Copies of Tally only offer an update with a higher version than their own.
2. Add a section for it at the top of `CHANGELOG.md`, headed `## 1.7.0`. This becomes the release's description, which Tally shows under **What's new** when it offers the update. The release fails if the section is missing.
3. Commit and push to `main`.

## 2. Run the release

1. Open the repository's **Actions** tab, choose **Test and release** on the left, then **Run workflow**.
2. Choose the `main` branch.
3. Tick **Also publish a GitHub release**, then click **Run workflow**.

The run takes about 20 minutes. When it finishes, the release `v<version>` is on the [releases page](https://github.com/aditya-66s/tally-quizzer/releases) with the Windows installer, both Mac disk images and the files Tally updates itself from, and the commit is tagged.

To test the installers without publishing, run it with **Also publish a GitHub release** unticked: the installers are kept for a week as the run's artifacts.

## Google Drive sync in releases

Google Drive sync is built in only when the repository has the `TALLY_GOOGLE_CLIENT_ID` and `TALLY_GOOGLE_CLIENT_SECRET` secrets (**Settings → Secrets and variables → Actions**). Without them, releases offer folder sync only. [docs/google-cloud-setup.md](https://github.com/aditya-66s/tally-quizzer/blob/main/docs/google-cloud-setup.md) shows how to create them.

## The wiki

The wiki is made from `README.md` and the pages in `docs/wiki/` by `scripts/build-wiki.mjs`, and published by the **Wiki** workflow whenever they change on `main`. Edit those files, not the wiki itself: the next update replaces edits made on the wiki.
