# Project status

SleepEasy (StreetEasy enhanced extension) is a completed portfolio project, first published on 2026-06-12. It is maintained, not under active development.

Published artifacts: the public repo (umqadir/streeteasy-enhanced-extension), the GitHub Pages landing site (https://umqadir.github.io/streeteasy-enhanced-extension/, including /privacy.html, deployed from `launch/`), and GitHub releases. Each release carries two zips built by `scripts/build-extension.sh`: `sleepeasy-extension.zip` (an `extension/` folder for Load unpacked) and `sleepeasy-chrome-store-v<version>.zip` (flat, manifest at the root, no localhost permissions, for store upload).

Version 2.4.1 (December 2026) is the latest GitHub release. It handles both StreetEasy listing galleries seen in December 2026: the full-width fading carousel and the older carousel in the left column.

The bundled crime data runs through 2026-09-30, the latest date in NYC Open Data when compiled on 2026-12-04. To refresh it, run `node scripts/compile-data.js`; the historic dataset (qgea-i56i) can take several minutes to answer.

## Chrome Web Store submission

A submission kit is staged in [chrome-web-store/](chrome-web-store/): `LISTING.md` has the paste-ready fields, `SUBMIT.md` is the checklist, and `screenshots/` holds four 1280x800 images (three show 2.4.0 on listing pages). Submission needs the account owner: Google sign-in, the one-time $5 developer registration, and the final Publish click.

## Local disk cleanup

Two large local-only, gitignored leftovers are safe to delete if disk space is needed:

- ~6 GB of research runs under `sqft-from-photos/v2-pipeline/runs/`
- ~3.4 GB of models in `~/.cache/cv_pipeline`
