# Page Configuration Rebase for IFS Cloud

Finds IFS Cloud Aurena page configurations that are out of date with core (Behind / conflicts),
shows what changed, lets you decide the real conflicts, and produces an App Configuration
Package XML that you import and publish in IFS. It only reads from IFS.

## Run

```powershell
node server.js
```

Open http://localhost:8080. Node.js 18+ is the only requirement (no `npm install`).
`--port <n>` changes the port; the redirect URI then changes with it.

The same app is also available as a Chrome/Edge extension (no Node.js, no server):
[`../PageConfigRebaseExtension`](../PageConfigRebaseExtension/README.md). This folder's `public/` is the
shared source for both; after changing it, run `node sync.js` in the extension folder.

**Exporting the backup:** if the uploaded export is rejected as "differs from the current published layout",
the browser may have re-served an earlier download of the same export. Export again in an InPrivate/Incognito
window and check `<VERSION>` (line 14) and the content before uploading.

## One-time IFS setup

1. **IAM client** (Solution Manager › Users and Permissions › IAM Client Management):
   public client, Authorization Code + PKCE (S256), redirect URI `http://localhost:8080/`.
   No secret.
2. **Quick report**: create a SQL quick report with the title **`PAGECONFIG_REBASE_HEALTH`**
   and the SQL from [`public/report.sql`](public/report.sql). The app finds it by that
   title and compares its SQL with `report.sql`. If they differ it shows the SQL to
   paste, with a copy button. When a new version of this tool changes `report.sql`, the app
   tells you to update the quick report.
3. Users need access to the `SqlQuickReports` and `QuickReports` projections and the quick
   report itself. They sign in as themselves; nothing else is granted to the tool.

## How it works

| Step | What happens |
|---|---|
| Connect | App URL + client ID. The token endpoint comes from `<URL>/.well-known/openid-configuration`. PKCE sign-in; tokens are kept in memory only. |
| Expert mode | Switch in the top bar, **on** by default (remembered in the browser). **Off = simple mode**: the list shows only pages that need attention (no overrides, no up-to-date or custom pages), and a page is fixed in five steps that open one after another: **1** everything published, **2** decisions (only the rows that need a choice; "nothing to decide" when all is automatic; problems the tool can't get past stop here with their To fix), **3** your IFS export (same checks as expert mode), **4** download the rebased XML, **5** import and publish in IFS, then Recheck (warnings to fix after publishing are listed here). Overrides are never restored in simple mode. Switching the mode reloads the list and starts the open page again. |
| Report check | Finds `PAGECONFIG_REBASE_HEALTH` and requires its SQL to match `report.sql` exactly (only line endings and trailing spaces are ignored). |
| Page configurations | Lists **every** configured page, sorted by colour: **red** = needs attention (Behind, not published, …), **yellow** = healthy but **overridden**: at least one configured item hides, removes or changes core/cust (`OVERRIDDEN 2/3` = 2 of 3 items), **green** = up to date, nothing overridden. The page header shows the same count (**overridden items**). The list first reads only small columns (`$select`), then checks each page's layouts in the background; if IFS does not accept `$select`, it reads everything at once. Click a colour chip to show only those pages. |
| Overrides (read-only) | Each item shows what its configuration hides or changes compared with what it is based on (core/cust, or global for other contexts): **hidden** (`"visible": false`), **removed** (an element the base has and the configuration doesn't), **changed** (a different value), shown as rows of chips; hover a chip for both values. For items being rebased, it shows the planned result, so a "Keep configuration" choice appears there at once. Elements the configuration only adds are not listed. |
| Review | For each published item that is behind: 3-way merge of *old base → current baseline* onto the configuration. Layout lanes for lists/groups/cards, and a change table. Field check against the projection `$metadata`. |
| Decisions | Applied automatically: core-only changes, configuration-only changes, identical changes. You choose **Keep configuration** or **Take core** for: both changed the same value, core removed something the configuration changed, the configuration removed something core changed, elements that can't be matched (shown as only the items that differ: **+** added, **−** removed, **~** changed at the same position, then how many are the same). |
| Restore (optional) | Each Overrides row has **Keep <context>** (default) / **Restore core/cust** (or **Restore global** for contexts based on global). Restored rows are put back to that version in the rebased XML; nothing is restored unless chosen. Works on items being rebased (on top of the merge result) and on up-to-date items - then the page gets the normal upload/download steps and only that item's `CONTENT` changes (its `BASED_ON_CONTENT` stays, and the self-check verifies both). Engine: `Merge.restore(base, config, ids)`. |
| Matching list items | Elements are matched by name (`field:X`, `commandgroup:ClockTime`). Unnamed command groups (IFS leaves single-command groups unnamed) are matched by their first command; any other unnamed item gets a key from its content, so one unnamed item no longer turns the whole list into a single change. Only lists where no item has a name are compared as a whole (and then shown as only the items that differ). |
| Order (moves) | Fields, groups, tabs and commands are matched by name, so a move is detected separately: **Moved by core/cust** (the configuration kept the order) is applied automatically - the result takes core/cust's order and configuration-added elements stay right after the element they followed; **Moved by the configuration** (core/cust kept the order) is kept and listed; **both changed the order differently** is a decision: **Keep <context> order** / **Take core/cust order**. Rows show where each moved element sits on each side ("field LineNo: after field Price"). Unit tests: `node test/merge-moves.test.js`. |
| Backup (required) | The user exports the page configuration **from IFS** and uploads it with **1. Upload IFS export (backup)** - either the page's layout XML, or a whole **App Configuration Package `.zip`** that contains it (the tool reads the package list, finds the `AURENA_PAGE_GROUP` item whose `MODEL_ID` is this page, and uses that file; if the package has no such item it says which pages it does contain). The tool never generates a backup itself. The upload is checked (see below). The backup stays valid across Recheck only while the published layout is unchanged. To roll back, import the backup and publish. |
| Download | **2. Download rebased XML** (enabled once the upload passes all checks). The rebased XML **is the uploaded IFS export** with only `CONTENT` and `BASED_ON_CONTENT` of the rebased items replaced; everything else (header, row keys, version, line endings, any tags IFS adds) stays exactly as IFS wrote it. Self-check before download: structure unchanged, rebased items carry the merged content and a `BASED_ON_CONTENT` whose SHA-1 equals the baseline hash, all other items still match their published hash. |

### Checks on the uploaded IFS export

| # | Check | On failure |
|---|---|---|
| 1 | Same page; every published item present; each item's `CONTENT` hash equals the current published hash; no extra items | **User**: "Export the page configuration again in IFS and upload the new file." |
| 2 | Structure: tag names and order at the top level, in `WEB_PAGE_BUNDLE` and in each `DATA_ROW` equal what this tool expects (the format of `buildCurrentXml`, which mirrors IFS's `Get_Standard_Page_export`) | **Blocked**: "This tool is not up to date with this IFS version. Contact your administrator." with details |
| 3 | Values: `NAME`, `TYPE`, `DESCRIPTION`; page `MODEL_ID` … `PROFILED`; item `OBJKEY`, `ARTIFACT`, `NAME`, `LINE_NO`, `LAYER_NO`, `VISIBILITY`, `REFERENCE`, `DEPENDENCIES`, and the `BASED_ON_CONTENT` hash equal what the quick report returns | **Blocked**: same administrator message |
| – | `VERSION` differs | Note only (any draft save changes it) |

Checks 2 and 3 only run when check 1 passed, so a failure there means the export is current but
this tool's SQL or format no longer matches this IFS version.
| Recheck | Runs the report again and shows each item's issues before → after. |

After downloading: in IFS, import the file as a configuration file and publish it, then click **Recheck**.

### Merge rules worth knowing

- **Added by the configuration** (`BASELINE_STATUS = ConfigAdded`): artifacts the page designer creates
  for custom fields, entities, commands and reports (typically `CPEGEN_…`) have no core version and an
  empty "based on" content by design. They are healthy and included unchanged.
- **Repeated names**: a list can show the same field more than once (core does this too). The n-th
  occurrence is matched with the n-th occurrence on the other side.
- **Configuration context in labels**: labels added by configuration carry the context in their
  translation key (`…:[global].Page…` vs `…:[production].Page…`). The same label added in two contexts
  is treated as the same change, and the configuration's own key is kept.
- **Non-global contexts** are based on the published global configuration (when one exists), so a change
  to the global configuration makes the other contexts Behind. If they already contain the change, the
  app reports "Nothing to merge" and only moves the "based on" reference.

### Publish first

The tool only fixes **published** page configurations: the IFS export contains only the published
version, and importing replaces all drafts of the page. If any item of a page is a draft only, has
unpublished changes, or has a revert waiting, the page shows "Not everything on this page is published",
the upload step is locked, and the user is told to publish it or discard the draft in the page designer
and click Recheck.

### Warnings shown

- **Draft only (never published)**: not in the package; importing the package deletes the draft.
- **Unpublished draft changes**: the package carries the published version; the draft changes are discarded.
- **CORE_REMOVED**: the configuration was based on a core artifact that no longer exists; it is included unchanged, review it in the designer.
- **No based-on content**: cannot be merged; download is blocked for that page.
- **Field check**: a configured attribute no longer exists on its entity in the projection.

## Files

| Path | Purpose |
|---|---|
| `server.js` | Local relay: static files, OIDC discovery, PKCE token relay, read-only GET relay to `QuickReports.svc`, `SqlQuickReports.svc/QuickReportSet`, `<Projection>.svc/$metadata`. Listens on 127.0.0.1 only; keeps no tokens. Only this app's own pages can use it (`X-PCR` header, Host and Origin checks); each call names its IFS environment, so several environments can be open in different tabs. A tab left open from an older version is told to refresh. |
| `public/` | The app (`index.html`, `app.js`, `auth.js`, `merge.js`, `acp.js` - zip/package reader, `styles.css`) and `report.sql`. |
| `public/merge.js` | The rebase engine, shared with the CLI. |
| `cli/pageconfig-rebase.js` | Same rebase from the command line: `--xml <export.xml> --report <quick report JSON> --out <file>` |
| `test/mock-ifs.js` | Mock IFS (discovery, PKCE, quick reports, metadata) with fixtures in `test/fixtures/` for testing without an environment: `node test/mock-ifs.js`, then connect to `http://localhost:8099`. `/mock/report?mode=missing|outdated|ok` switches the quick report state. |

## Limits

- **Custom pages are not supported.** IFS exports them with extra custom-page data
  (`CUSTPAGE_*`, `TEMPLATE`) and they have no core version to rebase onto. The report marks
  them with `PAGE_TYPE = Custom` (same rule as IFS's `CONFIGURED_PAGES` view); the app lists
  them with a "Custom page" badge and does not build an XML for them.
- The layout lanes are a sketch of the artifact's `content` array, not the Aurena rendering.
- Elements that come from core get no `@[DIFF]` id until the page is saved in the designer.
- The tool does not import or publish; that stays in IFS.
