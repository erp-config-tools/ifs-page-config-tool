# Page Configuration Rebase for IFS Cloud

Finds IFS Cloud Aurena page configurations that are out of date with core, shows what changed, lets you
decide the real conflicts, and builds an App Configuration Package XML that you import and publish in IFS.
It only reads from IFS.

| Folder | What it is |
|---|---|
| [`PageConfigRebaseExtension/`](PageConfigRebaseExtension/README.md) | Chrome / Edge extension (no server needed) |
| [`PageConfigRebase/`](PageConfigRebase/README.md) | The same app as a local web app (`node server.js`), the shared app source in `public/`, a CLI and tests |
| [`docs/`](docs/) | Public pages (privacy policy), served with GitHub Pages |

- **Privacy policy:** [PRIVACY.md](PRIVACY.md) (web version: `docs/privacy-policy.html`)
- **Store submission:** [PageConfigRebaseExtension/store/LISTING.md](PageConfigRebaseExtension/store/LISTING.md)
- **Download the latest store zip:** [PageConfigRebase.zip](https://github.com/erp-config-tools/ifs-page-config-tool/releases/latest/download/PageConfigRebase.zip) (all versions: [Releases](https://github.com/erp-config-tools/ifs-page-config-tool/releases))
- **Build the store zip yourself:** `cd PageConfigRebaseExtension && node build-store.js`
- **Support:** [GitHub issues](https://github.com/erp-config-tools/ifs-page-config-tool/issues)

Free and open source (MIT). Tested with IFS Cloud 26R1; other releases may work but have not been tested yet.

This is an independent tool. It is not made, endorsed or supported by IFS. IFS and IFS Cloud are
trademarks of their owner.

## License

[MIT](LICENSE)
