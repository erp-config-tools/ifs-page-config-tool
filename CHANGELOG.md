# Changelog

All notable changes to Page Configuration Rebase. Versions match `version` in
`PageConfigRebaseExtension/manifest.json` and the [Releases](https://github.com/erp-config-tools/ifs-page-config-tool/releases).

## 1.6.2 - 2026-12-16

First public release.

- Chrome / Edge extension and local web app (`node server.js`) that find IFS Cloud page configurations that are
  behind core, show what changed, and build an import XML to rebase them.
- Health panel on an IFS tab, using your existing IFS session.
- 3-way merge with decisions for real conflicts, detection of moved elements, and a read-only view of what each
  configuration hides, removes or changes, with optional restore.
- Required backup upload (IFS export XML or App Configuration Package zip), checked before the import XML can be
  downloaded.
- Tested with IFS Cloud 26R1.
