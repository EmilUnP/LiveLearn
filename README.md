# LiveLearn

Real-time, zero-prep teaching. The host opens a room, shares a link and password, and puts pictures,
screen snapshots, notes and questions on everyone's device the moment they need them.

## What it does today

- **Rooms**: room name, 6-character code (`/r/K7MQ2P`) and password. QR code for the projector. Around 20–25
  people is the target; the hard cap is 60 (`MAX_PARTICIPANTS` in `src/lib/config.ts`).
- **Pictures**: drop files anywhere, paste a screenshot (`Win+Shift+S`, then `Ctrl+V`), or pick files.
  "Show new pictures right away" sends them live instantly.
- **Screen as pictures, not video**: share a screen or window, then *Snap and show*, or turn on
  *Keep updating every N seconds*. A new picture is only sent when the screen actually changed.
- **Questions**: multiple choice (with an optional correct answer) or open answer. Answers arrive live with
  names; you choose when people see the results and when answers close.
- **Text sheets** for quick notes or tasks. Editing a live sheet updates everyone as you type.
- Everything you create is a *sheet* in the left column. Click any sheet, then **Show to everyone**.
  Duplicate a sheet to make another version of it.
- **Learners keep the board**: every sheet a learner sees collects in a timeline under the stage. They can
  look back at earlier sheets while the class continues, open *All notes*, and **Save PDF**: every sheet with
  their own answers and marks. Notes live only on the learner's device (deleted after 30 days, or on request),
  and stay available after the host ends the room.
- **"I'm lost" / "Got it"**: learners mark any sheet anonymously. The host sees the counts per sheet in the
  sheet list and editor, in the header for the live sheet, and in the browser tab title ("(3 lost) …") while
  presenting from another window.

## How it works (and why there is no database)

```
participants ──WebRTC data channel──► host browser (the "server")
       ▲                                     │
       └──────── PeerJS signalling ──────────┘   (only to find each other)
Vercel serves the static files.
```

- The host's browser tab **is the room server**. It claims a PeerJS id built from the room code, checks
  passwords, keeps the sheets and answers, and pushes the current stage to everyone.
- Sheets and answers are saved in the host browser (IndexedDB), so reloading the host tab loses nothing, and
  participants reconnect on their own.
- **The host tab must stay open** while teaching. Closing it pauses the room; reopening `/host` resumes it.
- "End room" disconnects everyone and deletes the room from that computer.

## Run locally

```powershell
npm install
npm run dev
```

Open http://localhost:5173, start a room, and open the join link in another browser window.

## Deploy to Vercel

1. Push this folder to a GitHub repository.
2. In Vercel: **Add New → Project**, import the repo. Vercel detects Vite (build `npm run build`,
   output `dist`). No environment variables are needed.
3. `vercel.json` already rewrites every path to `index.html`, so `/r/CODE` links work.

Or from this folder: `npx vercel` (preview) and `npx vercel --prod`.

## Known limits

- **Signalling server**: by default the free public PeerJS server (`0.peerjs.com`) introduces devices to each
  other. It is fine for testing; for real classes, run your own (one command, see below).
- **Strict networks**: some school or company networks block direct WebRTC. PeerJS includes public TURN relays
  as a fallback, but for reliability add your own TURN server via `VITE_ICE_SERVERS` (see `.env.example`).
- **Upload bandwidth**: each picture is sent once to each person. A 400 KB screenshot to 25 people is about 10 MB
  from the host laptop, which is quick on normal Wi-Fi.

## Moving to Render later

- **Own signalling server**: create a Render web service running `npx -p peer peerjs --port $PORT`, then set
  `VITE_PEER_HOST`, `VITE_PEER_PORT=443`, `VITE_PEER_SECURE=true` in Vercel.
- **Server-side rooms + SQLite**: all messages are defined in `src/lib/protocol.ts`. A WebSocket server on
  Render can speak the same messages, replacing `HostRoom`'s PeerJS wiring without changing the UI.

## Code map

| Path | What it is |
| --- | --- |
| `src/lib/protocol.ts` | Message types and the chunking that lets pictures fit through data channels |
| `src/host/HostRoom.ts` | Host engine: connections, passwords, sheets, answers, saving |
| `src/client/ClientRoom.ts` | Participant engine: join, reconnect, image cache |
| `src/client/Stage.tsx` | What sits on screen, used by participants and the host preview |
| `src/host/HostConsole.tsx` | Admin console: drop/paste, sheets, editor, people |
| `src/lib/screen.ts` | Screen snapshots and change detection |
| `src/client/Notes.tsx` | Learner dock (signals, timeline, save) and the notes page |
| `src/client/notesPdf.ts`, `src/lib/pdf.ts` | Notes PDF: pages drawn on canvas (any language), packed by a tiny PDF writer |
