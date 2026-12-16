# Chrome Web Store submission - Page Configuration Rebase

Everything to paste into the Chrome Web Store Developer Dashboard, in the order the dashboard asks for it.
Edge Add-ons asks for nearly the same; see the end.

## 0. Before the first upload

1. Developer account: <https://chrome.google.com/webstore/devconsole> (one-time registration fee). If you
   publish for a company, register or switch to a group publisher for it, and verify the contact email.
2. Privacy policy URL: in the public repo `erp-config-tools/ifs-page-config-tool`, turn on GitHub Pages
   (Settings › Pages › Deploy from a branch › `main`, folder `/docs`). The policy is then at
   **https://erp-config-tools.github.io/ifs-page-config-tool/privacy-policy.html**
   (source: `/PRIVACY.md` and `/docs/privacy-policy.html`; keep both in step).
3. Upload zip: every version bump in `manifest.json` publishes a GitHub Release with the zip; the latest is
   always at https://github.com/erp-config-tools/ifs-page-config-tool/releases/latest/download/PageConfigRebase.zip
   To build it yourself: `node build-store.js` in `PageConfigRebaseExtension`. Output:
   `dist/PageConfigRebase-<version>.zip`. It contains only runtime files and no `"key"` in
   `manifest.json` (the store refuses that field and signs the extension with its own key).

## 1. Extension ID and redirect URI change

The store gives the extension a **new ID**, so the PKCE redirect URI becomes
`https://<store-id>.chromiumapp.org/`. The sign-in screen shows the correct URI with a Copy button.
Add it to the IAM client of every environment. Session mode (clicking the icon on an IFS tab) needs no
redirect URI and works unchanged.

To give developer copies the same ID as the store version, after the first upload: Package tab ›
**View public key**, put that key (one line) in `manifest.json` as `"key"`, and stop using the old
`PageConfigRebaseExtension-private-key.pem`.

## 2. Package

Upload `dist/PageConfigRebase-1.6.2.zip`. Bump `version` in `manifest.json` for every later upload.

## 3. Store listing

**Name:** Page Configuration Rebase

**Summary (max 132 characters):**
> Rebase IFS Cloud page configurations easily: see what is behind core, review the changes and build the import XML. Read-only.

**Description:**
> Page Configuration Rebase helps IFS Cloud administrators keep Aurena page configurations in line with core after updates.
>
> • Click the icon on an IFS Cloud tab to see how many page configurations are behind, need attention, or override core, using the session you already have.
> • Open the full review to see each changed page side by side: what core changed, what your configuration changed, and where they conflict.
> • Changes that do not conflict are applied automatically. For real conflicts you choose: keep your configuration or take core.
> • See what each configuration hides, removes, moves or changes compared with core, and restore parts of it if you want.
> • Upload the page's IFS export as your backup. The extension checks it, then builds the import XML from it, changing only the rebased layouts.
> • Import and publish the XML in IFS yourself. The extension never writes to IFS.
>
> Read-only and private: the extension only reads quick reports and projection metadata from the IFS environment you choose, and sends nothing anywhere else.
>
> Setup: a SQL quick report titled PAGECONFIG_REBASE_HEALTH (the extension shows the SQL to paste). For sign-in without an open IFS tab, an IAM client with PKCE.
>
> Free and open source (MIT license). The source code is on GitHub, and you can review it or build your own copy: https://github.com/erp-config-tools/ifs-page-config-tool
>
> Tested with IFS Cloud 26R1. Other releases may work but have not been tested yet.
>
> This is an independent tool. It is not made, endorsed or supported by IFS. IFS and IFS Cloud are trademarks of their owner.

**Category:** Developer Tools  **Language:** English

**Images** (in `store/images/`):
| Dashboard field | File |
|---|---|
| Store icon (128x128) | `icon128-store.png` (same as `icons/icon128.png`: 96px artwork with 16px transparent padding) |
| Screenshots (1280x800, 1 to 5) | `screenshot-1-sign-in-1280x800.png`, plus **real screenshots you take** (see below) |
| Small promo tile (440x280) | `promo-small-440x280.png` |
| Marquee promo tile (1400x560, optional) | `promo-marquee-1400x560.png` |

Screenshots worth adding, taken at a 1280x800 window in a test environment, with customer names hidden:
the health panel on an IFS tab, the page list, a page review with a conflict, and the overrides view.

**Homepage URL:** https://erp-config-tools.github.io/ifs-page-config-tool/  **Support URL:** https://github.com/erp-config-tools/ifs-page-config-tool/issues

## 4. Privacy practices tab

**Single purpose:**
> Review IFS Cloud page configurations that are out of date with core and build an import XML that rebases them onto the current core version.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `identity` | Opens the IFS Cloud sign-in window (OAuth 2.0 Authorization Code with PKCE) with chrome.identity.launchWebAuthFlow when the user signs in from the extension's app page. |
| `activeTab` | When the user clicks the toolbar icon on an IFS Cloud tab, the extension shows its health panel in that tab and reads data through the user's existing IFS session. Access ends when the tab navigates away. |
| `scripting` | Injects the health panel script into the active IFS tab after the user clicks the toolbar icon (used together with activeTab). No script is injected without that click. |
| `declarativeNetRequestWithHostAccess` | Adds one session rule that removes the Origin header from the extension's own token requests to the user's IFS sign-in server, which otherwise rejects extension origins. Limited to the signed-in IFS host and to requests the extension makes; it ends when the browser closes. |
| Host permissions (optional: `https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) | Each customer runs IFS Cloud on its own domain, so the address cannot be listed in advance. At sign-in the extension asks for access to the one address the user entered, and uses it only for read-only calls to that IFS environment. localhost is for testing against a local test server. |

**Remote code:** No, I am not using remote code. (All scripts are in the package; there is no eval and nothing is loaded from a server.)

**Data usage** - tick:
- **Authentication information** (sign-in tokens, kept in memory, sent only to the user's IFS environment)
- **Website content** (page configuration data read from the user's IFS environment, processed locally)

Leave every other category unticked. Tick all three certifications: not sold or transferred to third
parties outside the approved uses; not used for unrelated purposes; not used for creditworthiness or lending.

**Privacy policy URL:** https://erp-config-tools.github.io/ifs-page-config-tool/privacy-policy.html

## 5. Distribution

- **Visibility:** Public, Unlisted (only people with the link), or Private (only your Google Workspace domain or listed testers). For an internal or customer tool, Unlisted or Private avoids public reviews and support requests.
- **Regions:** all, unless you want to limit them.

Submit for review. Reviews usually take a few days. Broad host permissions can make the review take longer;
the justifications above explain why they are needed.

## Edge Add-ons (next)

Partner Center: <https://partner.microsoft.com/dashboard/microsoftedge/>. Free. Upload the same zip.
Reuse the description, images, privacy policy URL and justifications. Edge also gives the extension its own
ID, so add a third redirect URI, `https://<edge-id>.chromiumapp.org/`, to the IAM clients.
