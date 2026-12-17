# Page Configuration Rebase for IFS Cloud

Finds IFS Cloud Aurena page configurations that are out of date with core, shows what changed, lets you
decide the real conflicts, and builds an App Configuration Package XML that you import and publish in IFS.
It only reads from IFS.

![Reviewing a page configuration that is behind core](docs/images/review.png)

## Get started

1. **Install the extension.** In Chrome, add it from the [Chrome Web Store](https://chromewebstore.google.com/detail/hfbbdhkjilmjinpigjkjnnebffmoadcj) and pin the icon.
   For Edge, or to load it yourself: download [PageConfigRebase.zip](https://github.com/erp-config-tools/ifs-page-config-tool/releases/latest/download/PageConfigRebase.zip)
   and unzip it to a folder you will keep. In `chrome://extensions` or `edge://extensions`, turn on
   **Developer mode**, click **Load unpacked** and select that folder. Pin the icon.
2. **Create the quick report in IFS (once per environment).** Create a SQL quick report titled
   `PAGECONFIG_REBASE_HEALTH` with the SQL from [`report.sql`](PageConfigRebase/public/report.sql).
   It is a single read-only `SELECT` over the page configuration views. If it is missing or out of date,
   the extension shows the SQL to paste, with a copy button.
3. **Check your pages.** Open IFS Cloud in a tab and click the extension icon. A small panel shows how many
   page configurations are behind core or need attention, using the IFS session you already have.
   Click **Open full review** to see each page.
4. **Rebase a page.** Make the decisions the review asks for, upload the page's IFS export as a backup,
   download the rebased XML, then import and publish it in IFS yourself. The tool never writes to IFS.

**Expert mode** (the switch in the top bar, on by default) shows every page configuration with all details:
overrides, layouts and change tables. Switch it off for **simple mode**: only the pages that need attention,
each fixed in five steps that open one after another.

To sign in without an open IFS tab, add an IAM client with PKCE (see the
[extension README](PageConfigRebaseExtension/README.md#set-up-an-environment-once-per-environment)).

<img src="PageConfigRebaseExtension/store/images/screenshot-1-sign-in-1280x800.png" alt="Sign-in screen" width="480">

## What it reads and sends

- Only `GET` requests, and only to `QuickReports.svc`, `SqlQuickReports.svc/QuickReportSet` and
  `<Projection>.svc/$metadata` in the IFS environment you choose.
- Sign-in tokens are kept in memory only. Nothing is sent to the developer or to any third party, and no
  code is loaded from a server. See the [privacy policy](PRIVACY.md).
- To report a security problem, see [SECURITY.md](SECURITY.md).

## What is in this repository

| Folder | What it is |
|---|---|
| [`PageConfigRebaseExtension/`](PageConfigRebaseExtension/README.md) | Chrome / Edge extension (no server needed) |
| [`PageConfigRebase/`](PageConfigRebase/README.md) | The same app as a local web app (`node server.js`), the shared app source in `public/`, a CLI and tests |
| [`docs/`](docs/) | Public pages (privacy policy), served with GitHub Pages |

- **Privacy policy:** [PRIVACY.md](PRIVACY.md) (web version: [privacy-policy.html](https://erp-config-tools.github.io/ifs-page-config-tool/privacy-policy.html))
- **Chrome Web Store:** [Page Configuration Rebase for IFS Cloud](https://chromewebstore.google.com/detail/hfbbdhkjilmjinpigjkjnnebffmoadcj)
- **Download the latest version:** [PageConfigRebase.zip](https://github.com/erp-config-tools/ifs-page-config-tool/releases/latest/download/PageConfigRebase.zip) (all versions: [Releases](https://github.com/erp-config-tools/ifs-page-config-tool/releases))
- **Build the store zip yourself:** `cd PageConfigRebaseExtension && node build-store.js`
- **Changes:** [CHANGELOG.md](CHANGELOG.md)
- **Support:** [GitHub issues](https://github.com/erp-config-tools/ifs-page-config-tool/issues)

Free and open source (MIT). Tested with IFS Cloud 26R1; other releases may work but have not been tested yet.

This is an independent tool. It is not affiliated with, made, endorsed or supported by IFS. IFS and IFS Cloud are
trademarks of their owner.

## License

[MIT](LICENSE)
