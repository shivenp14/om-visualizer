# Motion Review

> **Workflow status:** The unified-data workflow is outdated and is not currently in use. The current workflow is **Data Syncer → Data Visualizer**, loading the syncer's `aligned/` output directly. Support for unified ZIPs and folders remains available for legacy use; no functionality has been removed.

Open `index.html` in Safari or serve this folder with a small local web server:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000` and choose the synced `aligned/` folder or a ZIP containing it.

Keep `phone-data/`, `watch-data/`, and
`sync-record.json` together. The player uses `syncedUnixMilliseconds` for each
sensor stream and the synchronization record's phone video mapping for playback.
Original exports without synchronized columns continue to use their original
timestamps. Watch WAV recordings are intentionally ignored.

Timing regression checks (Node.js):

```sh
node --test tests/timing.test.cjs
```
