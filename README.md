# Find the beat (找节拍)

A web page that finds the tempo, the beats, the bar lines and the time signature of a song, then counts along as the song plays.

Page: https://kmbrgandhi.github.io/transcription-gift/

You can give it music in two ways:

- **Listen**: the page records through the microphone, for example while a song plays on a speaker. It stops by itself after 60 seconds.
- **Choose a song file**: an MP3, M4A, WAV, FLAC or other audio file that the browser can play. You can also drop a file on the page.

The analysis runs on your device. The page doesn't upload your music and doesn't call any paid service.

## How it works

1. The browser decodes the audio and resamples it to 22,050 Hz mono.
2. `js/beatcore.js` makes the same log-mel spectrogram as Beat This! (128 bands, 50 frames a second).
3. `js/worker.js` runs the Beat This! network (`final0` checkpoint) with onnxruntime-web in WebAssembly, in 30-second chunks.
4. `js/beatcore.js` runs madmom's bar-tracking DBN, ported to JavaScript, which picks 3 or 4 beats a bar and places every beat and bar line.
5. The page plays the song with Web Audio and schedules a click on each beat, with a higher click on the first beat of each bar.

`sw.js` is a small service worker that adds the cross-origin isolation headers, which GitHub Pages can't set. With them, the analysis uses up to 4 processor cores. Without them, it uses one core and takes longer. The worker leaves the songs page alone.

The model file (43 MB) downloads on first use and is kept in the browser's cache storage for later visits.

## Accuracy

Tested on 300 GTZAN clips with hand-marked beats (30 from each of 10 genres), which Beat This! didn't see in training. On 301 of 304 test songs, this page placed exactly the same beats as the original Python version (Beat This! 1.1.0 with madmom's DBN); on the other 3, one beat moved by one 20 ms frame.

| Measure | Result |
|---|---|
| Tempo within 4% of the marked tempo | 83.0% of clips |
| Tempo right, or 2×, ½×, 3× or ⅓× | 94.7% |
| Time signature right (294 clips with marked bars) | 94.2% |
| Clips with at least 80% of beats within 70 ms | 73.3% |

Jazz and classical clips score lowest; hip-hop, disco and pop score highest.

## Also on this site

`songs/` has four classic Chinese songs (茉莉花, 送别, 康定情歌 and 两只老虎) in numbered notation (简谱) and staff notation, with playback that lights up each note. The notes and lyrics are adapted from Wikipedia under CC BY-SA 4.0; `songs/index.html` lists the source articles.

## Run it on your computer

The page must be served over HTTP; it doesn't work from a `file://` address. To run it, start a local server in this folder and open the address it prints:

```
python3 -m http.server 8791 --bind 127.0.0.1
```

## Files

| Path | What it is |
|---|---|
| `index.html` | The page and its styles. |
| `js/app.js` | Recording, file input, playback, clicks and drawing. |
| `js/worker.js` | Loads the model and runs the analysis off the main thread. |
| `js/beatcore.js` | Spectrogram, chunking, bar-tracking DBN and tempo. |
| `sw.js` | Service worker for cross-origin isolation. |
| `model/` | The Beat This! network (ONNX, weights stored as 16-bit floats) and its mel filterbank. |
| `vendor/` | onnxruntime-web 1.31.1 (WebAssembly build). |
| `audio/` | The sample song. |
| `songs/` | The Chinese songs page. |

Licenses and credits are in `LICENSES.md`.
