# Page Configuration Rebase - Chrome / Edge extension

The same app as [`../PageConfigRebase`](../PageConfigRebase/README.md), packaged as a browser extension:
no Node.js and no local server. Click the toolbar icon and the app opens in its own tab.

Everything works as in the web version: PKCE sign-in with your own IFS user, the
`PAGECONFIG_REBASE_HEALTH` quick report check, issues, review and decisions, publish-first rule,
backup upload with its checks, import XML download, Recheck.

## Two ways to start

| Where you click the toolbar icon | What happens | Sign-in |
|---|---|---|
| **On an IFS tab** (`…/main/ifsapplications/…`) | A floating **Page config health** panel appears in that tab: it finds the `PAGECONFIG_REBASE_HEALTH` quick report, runs it and shows counts: pages that **are behind** / **need attention** (red), and whether there is **1 overridden item** or **multiple overridden items** (yellow; the check stops after two, so it stays quick - hover *overridden* for what it means). **Open full review** (enabled when either count is above 0) opens the app tab, which works through that IFS tab. | **None** - uses your existing IFS session (the browser's IFS session cookie). No client ID, no redirect URI. |
| **Anywhere else** | Opens the app tab | PKCE sign-in (client ID + redirect URI below) |

Session mode notes:
- The extension only gets access to the IFS tab you clicked in (`activeTab`), and only until that tab navigates away.
- Keep the IFS tab open while using **Open full review**; if it is closed or reloaded, the app asks you to click
  the icon in IFS again (or sign in with PKCE instead).
- If the IFS session times out, the panel/app say so: refresh the IFS page, sign in, then **Refresh**.
- The panel has **–** (minimise to a small button) and **×** (close). After closing, click the extension icon to show it again; an open review tab keeps working.
- Same read-only rules in both modes: GET only, and only `QuickReports.svc`, `SqlQuickReports.svc/QuickReportSet`
  and `<Projection>.svc/$metadata`, checked both in the IFS tab and in the app.

## Extension ID and redirect URI (PKCE mode)

> **Chrome Web Store / Edge Add-ons:** a store install gets the store's ID, not the one below, so its
> redirect URI is `https://<store-id>.chromiumapp.org/` (the sign-in screen shows it). Build the upload with
> `node build-store.js` (it removes `"key"`). See [store/LISTING.md](store/LISTING.md).

The extension has a fixed ID (the public key is in `manifest.json`), so these never change:

| | |
|---|---|
| Extension ID | `hfkbckejdhjjlbimefggndcmimonmkfp` |
| Redirect URI | `https://hfkbckejdhjjlbimefggndcmimonmkfp.chromiumapp.org/*` |

Add the redirect URI to the IAM client (Solution Manager › Users and Permissions › IAM Client
Management) of each environment, next to `http://localhost:8080/` for the web version. If the field
does not accept the `*` wildcard, use the exact form with the trailing slash:
`https://hfkbckejdhjjlbimefggndcmimonmkfp.chromiumapp.org/`. The app's sign-in screen shows the URI
with a **Copy** button. Nothing else is needed on the IAM client (there is no Web Origins setting there;
see "Invalid origin" below).

Check in `edge://extensions` / `chrome://extensions` that the extension shows this ID. If it shows a
different ID, the redirect URI is different too - remove the extension and load the folder again.

## Set up an environment (once per environment)

1. **IAM client** - public client with PKCE, redirect URI above.
2. **Quick report** - a SQL quick report titled `PAGECONFIG_REBASE_HEALTH`. If it is missing or out of date,
   the app shows the SQL to paste, with a **Copy SQL** button.
3. **User access** - users need the `SqlQuickReports` and `QuickReports` projections and the quick report.
   They sign in as themselves.

## Share it with someone

1. Run `node sync.js` so `app/` has the latest shared files.
2. Zip the whole `PageConfigRebaseExtension` folder. The private key is outside the folder, so it is never
   included.
3. The recipient unzips it to a **permanent** folder (not Downloads/Temp - the browser loads it from there
   every time), then: `edge://extensions` or `chrome://extensions` → **Developer mode** on →
   **Load unpacked** → select the folder → pin the icon.

Notes:
- Everyone gets the same extension ID, so the same redirect URI works for everyone.
- The browser may show a "developer mode extensions" warning at startup - expected for unpacked extensions.
- Company policy can block unpacked extensions. Then publish it privately (Edge Add-ons / Chrome Web Store)
  or ask IT to force-install it.
- **Updates are not automatic:** send a new zip; the recipient replaces the folder contents and clicks
  **reload** on the extension. The ID stays the same.

The matching private key (`PageConfigRebaseExtension-private-key.pem`) is not in this repository and must
never be committed (`*.pem` is in `.gitignore`). Keep it private.

## Install (developer mode)

1. `node sync.js` (copies the shared app files - see below)
2. Chrome: `chrome://extensions` · Edge: `edge://extensions` → turn on **Developer mode**
3. **Load unpacked** → select this `PageConfigRebaseExtension` folder
4. Pin the icon. Click it to open the app; on an IFS tab the URL is filled in for you.

On first sign-in to an environment, the browser asks to allow access to that IFS address only.

## Shared source

The app files are **not edited here**. They come from `../PageConfigRebase/public/`:

| Source | Copied to |
|---|---|
| `../PageConfigRebase/public/index.html, styles.css, app.js, merge.js, acp.js, report.sql` | `app/` |
| `src/auth.js` (extension-only: sign-in window + direct read-only IFS calls) | `app/auth.js` |

After changing anything in `../PageConfigRebase/public/` or `src/auth.js`, run `node sync.js` and click
the reload icon on the extension in `chrome://extensions`. `app/` is generated - edits there are lost.

## Differences from the web version

| | Web version | Extension |
|---|---|---|
| Start | `node server.js`, open localhost:8080 | toolbar icon |
| Sign-in | page redirect to IFS, `/api/token` relay | `chrome.identity.launchWebAuthFlow` sign-in window, direct token call |
| IFS calls | `/ifs/...` through `server.js` | direct, with host permission for the entered IFS address |
| Read-only allow-list | `server.js` | `src/auth.js` (same rules: GET only; `QuickReports.svc`, `SqlQuickReports.svc/QuickReportSet`, `<Projection>.svc/$metadata`; path normalised before the check) |

## Files

| Path | Purpose |
|---|---|
| `manifest.json` | Manifest V3: name, icon, fixed key, permissions (`identity`, `activeTab`, `scripting`, `declarativeNetRequestWithHostAccess`, optional host access) |
| `content/ifs-panel.js` | The panel injected into an IFS tab; makes the read-only calls with the IFS session (also for the app tab in session mode) |
| `background.js` | Toolbar click: on an IFS tab show the panel, elsewhere open the app tab; serves the expected report SQL; opens the app in session mode |
| `src/auth.js` | Extension sign-in (PKCE S256) and read-only IFS calls |
| `sync.js` | Copies the shared app into `app/` and checks there is no inline script |
| `app/` | Generated - the app page loaded by the extension |
| `icons/` | 16/32/48/128 px icons |

## Testing without installing

`../PageConfigRebase/test/serve-extension.js` serves `app/` on http://localhost:8082 with a stand-in for
the `chrome.*` APIs, against the mock IFS (`../PageConfigRebase/test/mock-ifs.js`, URL `http://localhost:8099`,
any client ID). This tests the extension's own `auth.js` and the app; the real Chrome sign-in window and
permission prompt can only be tested with the installed extension.

## "Invalid origin" at sign-in

Keycloak rejects a token request whose `Origin` header is not an allowed Web Origin of the client, and the
browser sends `Origin: chrome-extension://<id>` from the extension. IFS's IAM Client Management screen has
no Web Origins field, so the extension instead removes the `Origin` header from **its own** requests to the
**signed-in IFS host only** (a session rule via `declarativeNetRequest`, set at sign-in, cleared when the
browser closes). Requests made by IFS's own pages are not touched. This makes the extension's requests look
like the web version's, whose relay server sends no browser origin either.

The IAM client only needs the redirect URI above - nothing else.

After updating the extension files: `node sync.js`, then the reload arrow on the extension in
`edge://extensions` / `chrome://extensions`, then reopen the app tab. No need to remove the extension.

## Troubleshooting

| Message | Cause | What to do |
|---|---|---|
| **Sign-in was cancelled or failed: Authorization page could not be loaded** | Keycloak refused the sign-in request (HTTP 400), usually "Invalid parameter: redirect_uri" | Check the redirect URI above is on the IAM client of the **client ID you entered**, and that the extension ID in `edge://extensions` is `hfkbckejdhjjlbimefggndcmimonmkfp`. To see Keycloak's real message, open `https://<ifs-host>/auth/realms/<realm>/protocol/openid-connect/auth?response_type=code&scope=openid&client_id=<client-id>&redirect_uri=https%3A%2F%2Fhfkbckejdhjjlbimefggndcmimonmkfp.chromiumapp.org%2F` in a tab (realm: `issuer` in `https://<ifs-host>/.well-known/openid-configuration`). |
| **Invalid origin** after entering user name and password | Token request carried `Origin: chrome-extension://…` | Fixed in version 1.0.1 (the extension removes the header). Reload the extension; `edge://extensions` must show 1.0.1 or later. |
| **Access to … was not allowed** | The browser's permission prompt for the IFS address was declined | Sign in again and allow access. |
| **"…xml" cannot be used as the backup … differs from the current published layout** | The uploaded file is not a current export. A common cause: the browser re-served an earlier download of the same export (the file is saved as "… (1).xml" but has the old content). | Export again in an **InPrivate/Incognito** window (or Ctrl+F5 first). Before uploading, check `<VERSION>` (line 14) is recent and the content contains your latest changes. |
| **Not everything on this page is published** | A draft-only item, unpublished changes or a pending revert | Publish it in the page designer, or discard the draft, then **Recheck**. |
| **This tool is not up to date with this IFS version. Contact your administrator.** | The IFS export format or values differ from what the tool expects | Send the details shown to whoever maintains the tool. |
