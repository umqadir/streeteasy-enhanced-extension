# SleepEasy local backend

`extension/` is the Chrome extension. It does both features on its own: crime statistics from bundled data, and floor-area estimates in the browser (models downloaded once from Hugging Face).

`backend/` is an optional Python HTTP server that runs the floor-area estimate on your computer instead of in the browser. The extension calls only its single-photo endpoint (`POST /estimate/single`, single-image method). The backend also has a multi-photo endpoint (`POST /estimate/multi`, DUSt3R) that the extension does not use.

## Requirements

- [uv](https://docs.astral.sh/uv/getting-started/installation/) (manages Python and dependencies)
- Disk space for model weights, downloaded once to `~/.cache/cv_pipeline/models/` (about 4 GB including the DUSt3R weights)

## Setup

1. Install the Python environment and download models:

```bash
cd selfhost
bash scripts/install.sh
```

2. Start the backend and leave it running:

```bash
bash scripts/start_backend.sh
```

3. Load the extension: open `chrome://extensions`, turn on Developer mode, click Load unpacked and select `selfhost/extension`.

4. Open the SleepEasy side panel (toolbar icon), open Settings, set "Where estimates run" to "Local backend" and click Save.

## Side panel settings

- Where estimates run: this browser (default), local backend, or local backend if running
- Local backend URL (default `http://127.0.0.1:8787`)
- Local backend device (`auto`, `mps`, `cpu`)

## What the backend contacts

For each estimate the extension sends the backend the listing photo's URL; the backend downloads that photo from the photo server. Installing downloads the model weights and the DUSt3R and MoGe code (see `scripts/bootstrap_models.py`).

## Scripts

- `scripts/install.sh`: installs the Python env and downloads model assets
- `scripts/start_backend.sh`: runs the backend
- `scripts/doctor.sh`: environment and asset checks; run this first if anything misbehaves
- `scripts/bootstrap_models.py`: model and vendor download helper (called by install)

## Troubleshooting

- **Backend won't start / import errors**: `bash scripts/doctor.sh` checks uv, Python 3.11 and model assets.
- **Extension can't reach the backend**: confirm `curl http://127.0.0.1:8787/health` returns `"ok": true`, then use "Check backend" in the side panel settings.
- **Estimates are slow**: the first request loads models into memory; later requests are faster. CPU is slower than MPS or CUDA.
