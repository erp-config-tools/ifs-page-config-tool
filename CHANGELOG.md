# Changelog

All notable changes to Page Configuration Rebase for IFS Cloud. Versions match `version` in
`PageConfigRebaseExtension/manifest.json` and the [Releases](https://github.com/erp-config-tools/ifs-page-config-tool/releases).

## 1.7.7 - 2026-12-17

- Renamed to **Page Configuration Rebase for IFS Cloud** (extension name, toolbar tooltip and page titles), so it
  is easier to find when searching for IFS Cloud. The extension ID is unchanged.
- States that the tool is not affiliated with or endorsed by IFS.

## 1.7.6 - 2026-12-16

- The downloaded file is now called the **rebased XML** everywhere in the app (it was "import XML").
- Simple mode: steps 2 to 5 fold. The current step is open, a finished step folds to a one-line summary, and you
  can open or fold any step.
- Simple mode, Decisions: shows every change, with the automatic ones marked, and highlights the rows that need a
  choice. The summary counts the changes applied automatically and the choices made.
- Simple mode, Your IFS export: after the check you can still choose another file.

## 1.7.3 - 2026-12-16

- **Expert mode** switch in the top bar, on by default and remembered in the browser.
- **Simple mode** (Expert mode off): the list shows only the pages that need attention, and each page is fixed in
  five steps that open one after another: everything published, decisions (only the rows that need a choice),
  your IFS export, download the import XML, then import and publish in IFS and Recheck. Overrides are not shown
  or restored in simple mode.
- The health panel on an IFS tab explains that overridden items are shown only in Expert mode.
- Import step wording: import the file in IFS as a configuration file, publish it, then Recheck.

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
