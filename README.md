# Motion Review

> **Workflow status:** The unified-data workflow is outdated and is not currently in use. The current workflow is **Data Syncer → Data Visualizer**, loading the syncer's `aligned/` output directly. Support for unified ZIPs and folders remains available for legacy use; no functionality has been removed.

## Download the visualizer and data

1. On [GitHub](https://github.com/shivenp14/om-visualizer), click **Code → Download ZIP** and extract the ZIP. On Windows, right-click the downloaded ZIP and choose **Extract All**.
2. Download an entire aligned scenario folder from the shared OneDrive folder, such as `scenario_1_aligned`. If OneDrive downloads a ZIP, extract it first. Make sure all files are downloaded locally.
3. Keep `phone-data/`, `watch-data/`, and `sync-record.json` together inside that scenario folder.

## Start on macOS

1. Open **Terminal**.
2. Type `cd ` (including the space), drag the extracted visualizer folder from Finder into Terminal, and press Return. This must be the folder containing `index.html`, `app.js`, and `styles.css`.
3. Run:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

If `python3` is unavailable, install Python 3 from [python.org](https://www.python.org/downloads/), reopen Terminal, and try again.

## Start on Windows

1. Open the extracted visualizer folder in **File Explorer**. This must be the folder containing `index.html`, `app.js`, and `styles.css`.
2. Click the File Explorer address bar, type `powershell`, and press Enter. PowerShell opens in that folder.
3. Run:

```powershell
py -3 -m http.server 8000 --bind 127.0.0.1
```

If `py` is unavailable but Python 3 is installed, try:

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

If neither command works, install Python 3 from [python.org](https://www.python.org/downloads/), reopen PowerShell in the visualizer folder, and try again. No additional Python packages are needed.

## Open a recording (both platforms)

1. Leave Terminal or PowerShell running and open [http://localhost:8000](http://localhost:8000) in your browser. Use Safari on macOS, or try Edge or Chrome on Windows.
2. Click **Choose folder** and select one entire `scenario_#_aligned` folder. Confirm the browser's file-selection prompt if one appears. Select one scenario at a time, rather than the parent folder containing all scenarios. The page may still describe the input as a "unified" folder; aligned folders are supported.
3. Play or seek the video and switch between the **Watch** and **Phone** tabs to view the sensor charts.

You can also click **Choose ZIP** and select a ZIP containing one complete aligned scenario. ZIP loading requires internet access to load the JSZip library; if it is unavailable, extract the ZIP and use **Choose folder**.

The selected recording is read in your browser; it is not uploaded to GitHub or a remote server. The local server only serves the visualizer files. When finished, press **Ctrl+C** in Terminal or PowerShell to stop it.

## Troubleshooting

- **The browser shows a list of files:** Open the folder containing `index.html` in Terminal or PowerShell and start the server there.
- **Port 8000 is already in use:** Replace `8000` with `8001` in the command, then open `http://localhost:8001`.
- **Missing motion, timestamps, or video:** Select the complete aligned scenario folder, including both device folders and `sync-record.json`. Select the extracted folder rather than browsing inside a ZIP.
- **Charts load but the video does not play:** The scenario recordings use HEVC video in MOV files. Playback depends on your browser and operating system's codec support. Try Safari on a Mac if playback is unavailable on Windows.
- **Scenario 1 has almost no phone motion:** Its original iPhone recording contains only one motion sample. The visualizer cannot reconstruct the missing samples.

## Data format

The player uses `syncedUnixMilliseconds` for each
sensor stream and the synchronization record's phone video mapping for playback.
Original exports without synchronized columns continue to use their original
timestamps. Watch WAV recordings are intentionally ignored.

## Developer checks

Timing regression checks require Node.js; Node.js is not needed to use the visualizer:

```sh
node --test tests/timing.test.cjs
```
