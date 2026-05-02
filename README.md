# Content-Mediasoup-bandwidth

Minimal but practical Mediasoup-based echo testbed to study **video bitrate
behavior** across codecs, resolutions, frame rates, and sender-side bitrate
caps.

The project mirrors the goal of
[Content-PeerConnection-bandwidth](https://github.com/piranna/Content-PeerConnection-bandwidth),
but routes media through a Mediasoup SFU pipeline instead of direct peer-to-peer
WebRTC.

## Why this project exists

This repository is designed to answer a simple but useful question:

> “How much bitrate does a given codec/resolution/framerate combination actually
> consume under controlled conditions?”

It does this with:

- A tiny Node.js + Mediasoup signaling/server setup
- A browser client that sends one video track and receives it back (echo)
- Runtime WebRTC stats collection (bitrate + packets)
- A CSV-friendly output line for later analysis
- An offline plotting script that builds a comparative chart

## What it does

- Creates a Mediasoup worker and router with video codecs (VP8, VP9, H264, AV1)
- Creates two WebRTC transports in the browser:
  - **Send transport** for outbound video
  - **Receive transport** for echoed inbound video
- Produces a local video track to Mediasoup and immediately consumes it back
- Lets you change sender `maxBitrate` while the session is running
- Displays live charts for:
  - Outbound bitrate (payload + header rate)
  - Packets sent per second
- Computes summary metrics (max/avg bitrate and max/avg packets)
- Exposes one CSV row in the UI to copy into `stats.csv`

## High-level architecture

```text
Browser (mediasoup-client)
 ├─ getUserMedia() or synthetic canvas stream
 ├─ createSendTransport()
 ├─ createRecvTransport()
 ├─ produce(video)
 ├─ consume(echoed video)
 └─ collect outbound-rtp stats each second
     │
     ▼
Node.js HTTP server (no Express)
 ├─ /api/rtpCapabilities
 ├─ /api/createTransport
 ├─ /api/connectTransport
 └─ /api/produce
     │
     ▼
Mediasoup Worker + Router
 ├─ stores transports/producers/consumers in memory maps
 └─ performs server-side echo path by consuming producer on recv transport
```

## Repository structure

```text
.
├── server.js                  # HTTP server + Mediasoup worker/router + signaling endpoints
├── stats.csv                  # Dataset of benchmark runs
├── scripts/
│   └── plot_bitrate.js        # Builds public/bitrate_chart.html from stats.csv
├── public/
│   ├── index.html             # UI (controls, video elements, graph canvases)
│   ├── main.js                # Browser logic (Mediasoup client, stats, CSV row)
│   ├── main.css               # Basic styling
│   ├── graph.js               # Timeline graph utility from WebRTC samples
│   └── bitrate_chart.html     # Generated comparative chart (Chart.js)
├── package.json
└── LICENSE
```

## Tech stack

- **Node.js** native `http` server (no web framework)
- **mediasoup** (server-side SFU primitives)
- **mediasoup-client** loaded in browser via ESM CDN
- **Canvas captureStream** for synthetic video generation
- **WebRTC sender stats** (`producer.getStats()`) for measurement
- **csv-parse/sync** for offline CSV parsing
- **Chart.js** for generated static analytics page

## How it works internally

### 1) Server bootstrap

`server.js`:

1. Creates a Mediasoup worker with RTP port range `10000-10100`
2. Builds a router configured with video codecs:
   - VP8
   - VP9
   - H264 (packetization/profile params)
   - AV1
3. Starts HTTP server on port `3000`
4. Serves static files under `/public/*`

### 2) Signaling API (HTTP JSON)

All signaling is plain POST endpoints:

- `POST /api/rtpCapabilities`
  - Returns router RTP capabilities for client device loading.

- `POST /api/createTransport`
  - Creates one `WebRtcTransport` on server.
  - Returns `{ id, iceParameters, iceCandidates, dtlsParameters }`.

- `POST /api/connectTransport`
  - Input: `{ transportId, dtlsParameters }`
  - Calls `transport.connect(...)`.

- `POST /api/produce`
  - Input includes:
    - producer transport id
    - consumer transport id
    - kind + rtpParameters
    - client rtpCapabilities
  - Creates producer on send transport.
  - Immediately creates consumer on receive transport for echo.
  - Returns IDs + consumer parameters so browser can attach remote track.

### 3) Browser call lifecycle

In `public/main.js`, when **Call** is pressed:

1. Fetch router RTP capabilities
2. Create and load `mediasoup-client` `Device`
3. Create send/recv transports via API
4. Capture local video:
   - Camera (`getUserMedia`) or
   - Synthetic stream (`canvas.captureStream`)
5. Enforce explicit codec selection (no automatic fallback)
6. `produce()` with initial encoding cap (`maxBitrate: 2000000`)
7. Create and attach consumer stream to remote video element
8. Start graphs + per-second stats loop

When **Hang Up** is pressed, tracks/transports/producers/consumers are closed in
browser UI state.

### 4) Codec handling strategy

The client:

- Populates codec selector only with supported **video codecs**
- Excludes helper formats (`video/rtx`, `video/red`, `video/ulpfec`)
- Requires explicit codec selection
- Verifies negotiated codec after producing
- Raises an error and tears down call on mismatch

This makes experiments deterministic and easier to compare.

### 5) Runtime metrics and CSV output

Each second, the app reads `outbound-rtp` reports from producer stats and
computes:

- Instant payload bitrate (bps)
- Header bitrate (bps)
- Packets sent per second

It also accumulates session totals to compute:

- `max_bps`
- `avg_bps`
- `max_packets`
- `avg_packets`

These are shown in the on-page CSV line in this format:

```csv
codec,width,height,framerate,max_bps,avg_bps,max_packets,avg_packets
```

## Offline analysis workflow

The benchmarking workflow is:

1. Run sessions in browser with chosen parameters
2. Copy resulting CSV lines from UI into `stats.csv`
3. Generate comparative chart:

```bash
npm run plot
```

1. Open generated `public/bitrate_chart.html`

`scripts/plot_bitrate.js` groups entries by codec and resolution, then plots:

- Solid line: average bitrate
- Dashed line: max bitrate

for each codec, in kbps.

## Installation and quick start

### Prerequisites

- Node.js 18+
- npm
- A modern browser with WebRTC support

### Install

```bash
npm install
```

### Run

```bash
npm start
```

Open:

```text
http://localhost:3000
```

## How to use the UI

1. Choose codec, resolution, and framerate
2. Optionally enable **Use synthetic video**
3. Click **Call**
4. Adjust **Bandwidth** (`unlimited`, `2000`, `1000`, `500`, `250`, `125`, `75`
   kbps)
5. Observe local/remote video and live charts
6. Copy the generated CSV row for your dataset
7. Click **Hang Up** to end the run

## Reproducible benchmarking tips

For cleaner comparisons across codecs:

- Keep scene type constant (prefer synthetic video for repeatability)
- Keep framerate fixed (e.g., 1 fps for low-motion dataset sweeps)
- Run each configuration multiple times and average offline
- Test one variable at a time (codec or resolution or cap)
- Start with `unlimited`, then apply caps to observe saturation behavior

## Design decisions (and why)

- **Native Node HTTP server**: fewer moving parts, easier to inspect signaling
  path
- **Explicit codec selection**: avoids hidden browser fallback behavior
- **Two transports (send/recv)**: mirrors typical Mediasoup usage and simplifies
  echo consume path
- **In-browser metrics first**: immediate feedback loop for experiments
- **CSV + generated HTML chart**: easy handoff into reports/blog posts

## Current limitations

- Single-user/single-stream focus (not a multi-peer conference app)
- In-memory transport/producer/consumer maps (no persistence)
- No auth, TLS, or production hardening
- Manual CSV capture from UI (not auto-appended server-side)
- Server listen IP is set to loopback (`127.0.0.1`) for local use

## Troubleshooting

- **No camera stream**: grant camera permission or enable synthetic mode
- **Codec errors**: selected codec may not be supported by your browser build
- **No remote video**: check browser console for transport connect/produce
  failures
- **Blank generated chart**: ensure `stats.csv` has valid non-comment rows
- **Port conflicts**: verify port `3000` and RTP range `10000-10100` are free

## Scripts

- `npm start` → run Node server
- `npm run plot` → generate `public/bitrate_chart.html` from `stats.csv`

## License

MIT. See [LICENSE](LICENSE).
