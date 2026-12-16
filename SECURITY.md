# Security policy

## Reporting a vulnerability

Please do not report security problems in public issues.

Use GitHub's private reporting instead: open the
[Security tab](https://github.com/erp-config-tools/ifs-page-config-tool/security) of this repository and click
**Report a vulnerability**. Include the version (shown in `chrome://extensions` or `edge://extensions`), what you
found, and the steps to reproduce it. You will get an answer as soon as possible, and a fix is released as a new
version on the [Releases](https://github.com/erp-config-tools/ifs-page-config-tool/releases) page.

If the **Report a vulnerability** button is not shown, open an issue that only asks for a private contact,
without any details of the problem.

## Supported versions

Only the latest release is supported. Update to it before reporting.

## Design, in short

- Read-only: `GET` requests only, and only to `QuickReports.svc`, `SqlQuickReports.svc/QuickReportSet` and
  `<Projection>.svc/$metadata` of the IFS environment you choose. The path is normalised before it is checked.
- Sign-in uses OAuth 2.0 Authorization Code with PKCE (S256) and no client secret. Tokens are kept in memory only.
- Nothing is sent to the developer or to third parties, and no code is loaded from a server
  (see the [privacy policy](PRIVACY.md)).
- The local web version (`PageConfigRebase/server.js`) listens on 127.0.0.1 only and accepts requests only from
  its own pages.
