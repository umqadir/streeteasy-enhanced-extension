# SleepEasy

Chrome extension (Manifest V3) for StreetEasy listing pages in New York City. It adds two things to a listing:

- **Neighborhood crime statistics.** The listing's map coordinates, read from the page, are matched to its NYC Neighborhood Tabulation Area (NTA). A panel in the listing details shows felony assault, robbery, property crime (burglary, grand larceny and vehicle theft) and murder for that NTA, ranked against the 197 NTAs in the data and compared with the citywide rate. An NTA with fewer than 10 incidents of a type in the period shows its count without a rank. Rape is not included.
- **Floor area from a photo.** A row under the photo gallery estimates the floor area of the photo on screen and says whether the number covers the whole room or only the floor visible in the photo. Results and optional room labels are listed in the extension's side panel.

## Install

Download `sleepeasy-extension.zip` from the [latest release](https://github.com/umqadir/streeteasy-enhanced-extension/releases/latest), unzip it, open `chrome://extensions`, turn on Developer mode, click Load unpacked and select the `extension` folder.

## What leaves your computer

- **Crime statistics:** nothing. The data ships with the extension.
- **Floor area:** the first estimate downloads two model files from Hugging Face (`huggingface.co`, served from `*.hf.co`): MoGe-2 ViT-S (141 MB) and SegFormer-B0 ADE20K (15 MB). They are cached in the browser. Each estimate downloads the listing photo from `photos.zillowstatic.com`, the image server StreetEasy uses, and analyzes it in the side panel with onnxruntime-web (WebGPU, or WebAssembly on the CPU). Nothing else is sent.
- **Optional local backend:** contacted only if you select it in the side panel settings (see below).

No accounts, analytics or tracking. Photo labels and estimates are kept in `chrome.storage.local`.

## How the numbers are computed

**Crime.** NYPD complaints (NYC Open Data) are counted per NTA for the last 3, 12 or 24 months of the compiled data (currently through 2026-09-30). Counts are not annualized. Measures:

- Ambient risk index (default): incidents per 100,000 people present on an average day, where people present = (16 × residents + 8 × workers) / 24. Residents are 2020 Census population; workers are Census LODES workplace jobs (2023).
- Per 100,000 residents, per square mile of NTA area, and raw counts.

Rank 1 is the lowest value among NTAs. "× NYC rate" divides the NTA's value by the citywide value computed from citywide totals. Data is compiled by `scripts/compile-data.js` (crime, boundaries) and `scripts/compile-nta-exposure.py` (residents and workers).

**Floor area.** SegFormer-B0 segments the floor, MoGe-2 predicts metric 3D points, a plane is fitted to the floor, and the room layout is completed out to the walls when the walls can be fitted with enough confidence; otherwise the estimate is the visible floor area. It only makes sense for photos of a room's interior; exteriors, terraces and floor plans produce meaningless numbers. No accuracy benchmark is included in this repository; treat estimates as approximate.

## Optional local backend

`selfhost/` contains a Python server that runs the single-photo estimate on your computer instead of in the browser. It needs [uv](https://docs.astral.sh/uv/getting-started/installation/) and downloads its own model weights; see [selfhost/README.md](selfhost/README.md).

```bash
cd selfhost
bash scripts/install.sh
bash scripts/start_backend.sh   # http://127.0.0.1:8787
```

Then open the side panel settings and choose "Local backend". The extension sends the backend the photo's URL; the backend downloads the photo and returns an estimate.

## Building the packages

```bash
bash scripts/build-extension.sh
```

Writes two zips to `dist/`: `sleepeasy-extension.zip` (an `extension/` folder for Load unpacked) and `sleepeasy-chrome-store-v<version>.zip` (manifest at the root, without the `localhost` host permissions, for the Chrome Web Store).

## License

MIT. The models keep their own licenses. Not affiliated with StreetEasy, Zillow Group, the NYPD, or the City of New York.
