# Privacy policy - Page Configuration Rebase for IFS Cloud (browser extension)

_Last updated: 15 December 2026_

Page Configuration Rebase helps IFS Cloud administrators find page configurations that are out of date
with core, review the changes, and build an import XML. This policy explains what data the extension
handles. In short: **the extension sends nothing to the developer or to any third party.** It talks only to
the IFS Cloud environment you choose.

## What the extension accesses

| Data | Why | Where it goes | How long it is kept |
|---|---|---|---|
| The IFS Cloud address, IAM client ID and scope you enter | To sign in to your environment | Stored in the extension's own local storage on your computer, so the form is filled in next time | Until you clear it or remove the extension |
| Sign-in tokens (OAuth 2.0 / OpenID Connect, PKCE) | To call your IFS environment as you | Kept in memory only; sent only to your IFS environment | Until the tab is closed or you sign out |
| Your IFS session (when you click the icon on an IFS tab) | To read data through the session you already have | Used only in that tab, for requests to that IFS environment | Not stored |
| Your IFS user name | Shown in the panel and app header | Not sent anywhere | Not stored |
| Page configuration data, quick report results and projection metadata from your IFS environment | To show what changed and build the import XML | Processed in your browser only | Not stored; gone when the tab is closed |
| Files you upload (an IFS export XML or package zip) | To check the backup and build the import XML | Processed in your browser only | Not stored |

The import XML the extension builds is saved to your computer only when you click Download.

## What the extension does not do

- It does not send any data to the developer, to analytics or advertising services, or to anyone other than the IFS Cloud environment you enter.
- It does not sell or share data, and does not use it for any purpose other than the single purpose described above.
- It does not write to IFS. It only reads, and only `QuickReports.svc`, `SqlQuickReports.svc/QuickReportSet` and `<Projection>.svc/$metadata`.
- It does not read your browsing history or any website other than the IFS environment you grant it access to.
- It does not load or run code from any server.

## Permissions

- **Access to your IFS address** is asked for when you sign in, for that address only. You can remove it at any time in the browser's extension settings.
- **activeTab and scripting** let the extension show its panel in the IFS tab where you click the extension icon, only after that click.
- **identity** opens the IFS sign-in window.
- **declarativeNetRequestWithHostAccess** removes the `Origin` header from the extension's own requests to your IFS sign-in server, which otherwise rejects them. The rule ends when the browser closes and does not affect any other requests.

## Use of Google user data (Chrome Web Store)

The use of information received from the extension complies with the Chrome Web Store User Data Policy,
including the Limited Use requirements.

## Changes and contact

If this policy changes, the updated version is published at this address with a new date.
Questions or concerns: open an issue at https://github.com/erp-config-tools/ifs-page-config-tool/issues
