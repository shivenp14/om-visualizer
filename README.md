# Motion Review

View synchronized phone and watch sensor data alongside recorded video.

## Run

Requires Python 3. From the project directory:

### macOS

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

### Windows

```powershell
py -3 -m http.server 8000 --bind 127.0.0.1
```

Alternatively, use `python -m http.server 8000 --bind 127.0.0.1` if Python 3 is available as `python`.

Open [http://localhost:8000](http://localhost:8000), then choose an aligned recording folder or ZIP containing `phone-data/`, `watch-data/`, and `sync-record.json`. Use the video controls and the **Watch** and **Phone** tabs to review the recording. Press **Ctrl+C** in the terminal to stop the server.

After opening a recording, select **Add transcript** and choose its matching Excel workbook. Captions follow the video timeline, and you can turn them off in the player's caption menu. Select **Replace transcript** to load a different file.

Excel transcripts use `start_time` and `end_time` in seconds from the start of the video, a `text` column, and an optional `speaker` column. To add a transcript format, register its file extension and reader in `transcripts.js`. Readers return `{ start, end, text, speaker }` cues in the same video-relative time units.

Video playback requires browser support for the recording's codec. ZIP and Excel loading require internet access for JSZip.

## Tests

Requires Node.js:

```sh
node --test tests/timing.test.cjs
```
