# takeone

Record your screen, camera and voice, edit the video by editing its text, and share it without a
server. takeone is a web page: no account, no upload, no subscription, no watermark. Everything,
from recording to the 4K export, happens in your browser.

**→ [takeone.maxgfr.fr](https://takeone.maxgfr.fr/)**

[![Demo: a recorded screen with a camera bubble is edited by deleting a sentence and an "um" from its text, then played with captions and exported](docs/demo.webp)](https://takeone.maxgfr.fr/)

## What it does

1. **Record.** The screen (with the tab's or system's sound), a camera and a microphone, each
   into its own file on this device (Origin Private File System), on one clock. A countdown,
   pause, and floating controls with a teleprompter in a Picture-in-Picture window that a shared
   tab does not show. While you record, where the screen changes is noted for zooms. Add as many
   takes as you want.
2. **Edit by text.** Each take is transcribed, timed to the word, on this device by NVIDIA
   Parakeet (25 European languages, fillers kept, downloaded once), NVIDIA Canary (lighter) or
   Whisper (other languages), or by your AI provider (OpenAI, Gemini, Mistral, Groq), or you type
   it. Select words and press Delete to cut them; click a struck-out word to bring it back;
   double-click one to correct it. Filler words (in 14 languages) and long pauses go in one click
   each.
3. **Your voice, now or later.** Speak while you record, or only for the transcript and mute the
   take afterwards. Then record a voice-over over the edited video, from the playhead, with your
   text highlighted as a prompter: it is transcribed in turn, and its text becomes the one you edit.
   It belongs to the takes, so a cut made afterwards cuts it too; switch any take back to its own
   voice and its own text whenever you like.
4. **Make it look finished.** Layouts per part (screen with a camera bubble, screen only, camera
   only, side by side) that slide from one to the next; zooms placed where you clicked, editable;
   blurred regions over time; backgrounds, padding, rounded corners, shadows; 16:9, 9:16, 1:1 or
   4:3; captions with the word being said lit up, in other languages too.
5. **Tell the AI what you want, if you want.** With your own key, say it in plain words, in any
   language: "cut the intro", "make it 45 seconds", "zoom when I click Save", "bring back the
   sentence about pricing", "blur the emails". The model reads the whole transcript (cut words
   too, so it can bring them back) and looks at stills of your screen, then cuts, restores,
   zooms, changes layouts, blurs, adds chapters or corrects the words the speech recognition got
   wrong. Each answer is one undo step, with its changes listed to drop one by one and the length
   before and after; ask again to refine it. One click does the common ones: the full edit,
   fixing the transcript, tightening, a 30-second version, zooms, chapters. It also writes the
   title, summary and description, posts for LinkedIn and X, and translates the captions.
6. **Share.** Export MP4 (H.264, up to 4K at 60 fps), WebM, GIF, the sound alone, the transcript,
   SRT/VTT captions, or one HTML file that plays offline with chapters, captions and a searchable
   transcript. Or send a **live link**, with no file to export first: the video streams from your tab, peer
   to peer, and you see who is watching, how far they got and their reactions.

The sound is cleaned up on export: noise removed with RNNoise, the voice levelled to −16 LUFS
(EBU R128), the screen's own sound mixed in at the volume you set.

|               |                                                                                                                                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recording     | `getDisplayMedia` + `getUserMedia`, one `MediaRecorder` per source writing chunk by chunk to OPFS, remuxed afterwards by [mediabunny](https://mediabunny.dev) so the editor seeks fast.                                 |
| Editing       | Cuts, layouts, zooms and blurs are ranges on each take's own clock: the output timeline is derived, so cutting a sentence moves everything after it and undo always works.                                              |
| Compositor    | One canvas function draws any instant of the edit, for the preview and every export, at any size and shape.                                                                                                             |
| Transcription | [llm-connect](https://github.com/maxgfr/llm-models/tree/main/packages/llm-connect): NVIDIA Parakeet or Canary (onnxruntime-web) or Whisper (transformers.js) in a worker, on several threads; or your provider's model. |
| Exports       | WebCodecs through mediabunny (H.264/HEVC + AAC/Opus, VP9/AV1 + Opus), gifenc for GIFs.                                                                                                                                  |
| Live links    | WebRTC data channels; peers meet via public Nostr relays and WebTorrent trackers; signaling is encrypted and signed with [pqbox](https://github.com/maxgfr/pqbox) (ML-DSA-87 + P-384) under a key in the link.          |
| AI            | Bring your own key (or a local OpenAI-compatible server such as Ollama); calls go straight from the browser to the provider. The key is encrypted at rest with pqbox (XChaCha20-Poly1305, through llm-connect).         |
| Storage       | Projects in IndexedDB, media in OPFS. Nothing leaves the device unless you export it, share it, or send audio and text to the AI provider you chose.                                                                    |

Shortcuts in the editor: `Space` play/pause, `←` `→` one second (`⇧` five), drag across the
video row to select, `Delete` cuts the selection or the selected words, `⌘Z` / `⇧⌘Z` undo and redo,
`Esc` deselects. In the player: `Space`/`K`, `J`/`L` ten seconds, `←` `→` five, `F` full screen,
`C` captions.

![The exported HTML page: the player with captions, chapters and a searchable transcript](docs/player.png)

## Privacy

- The page's Content-Security-Policy allows no inline script, no eval and no third-party script.
  It connects only to `https:` APIs (your AI provider, the model catalog, Hugging Face for the speech
  models' weights) and `wss:` relays and trackers for live links.
- A take is written to disk every few seconds: when the storage fills up it is kept up to there, and
  when the tab closes on it, it comes back at the next visit.
- Recordings stay in your browser's storage. A live link sends the exported file to the people
  who open it, directly from your tab; relays and trackers only see sealed signaling messages.
- The live links' signaling goes through [pqbox](https://github.com/maxgfr/pqbox) (WebAssembly)
  and its default suite `pqbox-max`. Each message is encrypted with XChaCha20-Poly1305 under a key
  derived with HKDF-SHA-256 from a random 256-bit room key, and signed with a hybrid post-quantum
  signature (ML-DSA-87 + ECDSA P-384, both must verify). The room key travels only in the link's
  fragment, which browsers never send to a server. There is no password or Argon2id. A peer's id is the SHA-256 fingerprint of its signing
  key, and the link pins the author's, so another viewer cannot pose as the author.
- The video and control messages are also encrypted at the application layer, in PQBox
  XChaCha20-Poly1305 frames, independently of the browser's DTLS. A fresh random media key
  is sealed with PQBox's hybrid ML-KEM-1024 + P-384 KEM to each viewer's ephemeral public key.
  The signed signaling exchanges authenticate the key exchange. Separate keys bind each direction
  to the signed peer identities and fresh negotiation; an authenticated counter rejects replay
  and reordering. Version 4 links require this transport and do not fall back to plaintext frames;
  recreate ephemeral links made with older versions.
- The room key protects against external observers; anyone who has that link can join and read signaling, but cannot derive other connections' media keys from the link alone.
  Nostr requires secp256k1 Schnorr signatures over already sealed messages, and pages and external
  APIs still use the browser's TLS. Neither is a PQ transport guarantee.
- The AI key is encrypted at rest by llm-connect with pqbox (XChaCha20-Poly1305 under a random
  256-bit key kept in IndexedDB). That key sits next to the ciphertext, so script running in the
  page can still decrypt it: the Content-Security-Policy is what keeps foreign script out.
- Speech to text on the device sends nothing anywhere once the model is downloaded. A service
  worker (`sw.js`) only adds the headers that isolate the page, so the model can run on several
  threads; it caches nothing.

## For AI agents

A project is one JSON document described by a [JSON Schema](https://takeone.maxgfr.fr/schema.json)
and [llms.txt](https://takeone.maxgfr.fr/llms.txt): clips (takes) with their files and
transcripts, and the edit as ranges on each take's clock.

## Develop

```bash
bun install
bun run dev        # http://localhost:5173/, rebuilt on change
bun run test       # unit tests
bun run test:e2e   # Playwright: fake screen, camera and mic; mocked AI; local relay and tracker
bun run lint && bun run typecheck
bun run build      # dist/, deployed to GitHub Pages by .github/workflows/pages.yml
bun run catalog    # refresh public/models.json, the offline fallback of the model catalog
```

Stack: Bun, TypeScript, Preact with signals, Zod, mediabunny, llm-connect and the AI SDK,
transformers.js, RNNoise (WebAssembly), gifenc, pqbox for the signaling crypto. MIT license.
