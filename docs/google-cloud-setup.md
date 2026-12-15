# Setting up Google sign-in for Drive sync

Tally's Google Drive sync signs in with an OAuth client that belongs to whoever builds Tally. You set this up once. People who use Tally just click **Sign in with Google**; they don't need a Google Cloud project of their own.

Tally asks for three scopes:

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/drive.file` | Create the `Tally sync` folder and read and write only the files Tally made. Tally cannot see anything else in the person's Drive. |
| `openid` | Sign-in. |
| `email` | Show which account is connected in Settings. |

All three are non-sensitive scopes, so the app needs no security assessment.

## 1. Create a project

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in with the Google account that should own the app.
2. Open the project picker at the top of the page and choose **New project**.
3. Name it `Tally` (any name works; people don't see it), then choose **Create**.
4. Make sure the new project is selected in the project picker.

## 2. Turn on the Google Drive API

1. Go to **APIs & Services → Library**.
2. Search for **Google Drive API**, open it and choose **Enable**.

## 3. Set up the consent screen

This is the page people see when they sign in. In current versions of the console it is under **Google Auth Platform**; older versions call it **OAuth consent screen**.

1. Go to **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Branding**) and choose **Get started** if asked.
2. **App information:** app name `Tally`, and a user support email (yours).
3. **Audience:** choose **External**, so any Google account can sign in.
4. **Contact information:** your email address.
5. Agree to the user data policy and choose **Create**.
6. Under **Data access** (or **Scopes**), choose **Add or remove scopes** and add:
   - `.../auth/drive.file`
   - `openid`
   - `.../auth/userinfo.email`

   Save.
7. Optional but recommended before publishing, under **Branding**: an app logo, a home page (for example the GitHub repository), a privacy policy link, and the authorised domain for those links.

### Testing or in production

A new app starts in **Testing**:

- Only the accounts listed under **Audience → Test users** can sign in. Add your own accounts there to try sync.
- Google expires a test user's sign-in after 7 days, so Tally will ask them to sign in again weekly. This is expected while testing.

When you are ready for anyone to use it, go to **Audience** and choose **Publish app**. With only non-sensitive scopes, Google may ask for brand verification (checking the app name, logo and links), which usually takes a few days. Until it's verified, people may see an "unverified app" notice, but sign-in still works. There is no limit on users for non-sensitive scopes.

## 4. Create the OAuth client

1. Go to **APIs & Services → Credentials** (or **Google Auth Platform → Clients**).
2. Choose **Create credentials → OAuth client ID** (or **Create client**).
3. **Application type:** **Desktop app**. This matters: Tally signs in through the browser and receives the answer on `http://127.0.0.1` on a random port, which Google allows only for Desktop app clients. You don't add any redirect URIs.
4. Name it `Tally desktop` and choose **Create**.
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`) and the **Client secret**.

For desktop apps the client secret can't be kept secret, because it ships inside the app. Google expects this; Tally also uses PKCE, which is what actually protects the sign-in. Still, keep it out of the repository, so that forks don't use your client by accident.

## 5. Give the client to the build

### GitHub Actions releases

1. In the repository, go to **Settings → Secrets and variables → Actions**.
2. Add two repository secrets:
   - `TALLY_GOOGLE_CLIENT_ID`
   - `TALLY_GOOGLE_CLIENT_SECRET`

The release workflow passes them to `npm run build`, which builds them into the app. If they're missing, the build still succeeds and Tally offers folder sync only.

### Building on your own computer

macOS or Linux:

```bash
export TALLY_GOOGLE_CLIENT_ID="your-id.apps.googleusercontent.com"
```

```bash
export TALLY_GOOGLE_CLIENT_SECRET="your-secret"
```

```bash
npm run dist
```

Windows (PowerShell):

```powershell
$env:TALLY_GOOGLE_CLIENT_ID = "your-id.apps.googleusercontent.com"
$env:TALLY_GOOGLE_CLIENT_SECRET = "your-secret"
npm run dist
```

With `npm run dev`, setting the same two variables before starting works too.

## 6. Check it

1. Open Tally, go to **Settings → Sync**, choose **Google Drive** and **Sign in with Google**.
2. Your browser opens Google's sign-in page. Choose an account (a test user, while the app is in Testing) and allow access.
3. The browser says you can return to Tally, and Settings shows **Up to date** with your email address.
4. In Google Drive, a `Tally sync` folder now holds `state.json` and a `snapshot-….sqlite.gz` file.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Access blocked: Tally has not completed the Google verification process" | The account isn't a test user while the app is in Testing. Add it under **Audience → Test users**, or publish the app. |
| `redirect_uri_mismatch` | The client isn't a **Desktop app** client. Create a Desktop app client and use its ID and secret. |
| "Google Drive API has not been used in project … or it is disabled" | Turn on the Google Drive API (step 2) in the same project as the client. |
| Tally says **Sync paused** and asks to sign in again | The sign-in was removed in the Google account, expired (weekly, while in Testing), or the password changed. Sign in again from the sidebar. |
| No Google option in Settings → Sync | This copy of Tally was built without the client ID and secret. |

People can remove Tally's access at any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions). **Stop syncing** in Tally also revokes it.
