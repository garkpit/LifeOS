# Spike F — Fish `s2.1-pro-free` (ISC-9) · BLOCKED on Jay

**Status 2026-12-05:** not run.

- Mmm's `~/.claude/.env` has **no Fish API key**. `Secrets.ts doctor` lists `ELEVENLABS_API_KEY` and `LIFEOS_RELAY_TELEGRAM_BOT_TOKEN` but nothing for Fish. This matches the 5 Dec test, where spoken replies failed because there was no Fish key.
- The probe also needs Jay to read the Fish balance before and after, to confirm the free model costs nothing.

**Needed from Jay:** a Fish API key in Mmm's `.env` (name as FishTTS expects it), and the current Fish balance. With both, the spike is one call: FishTTS with model `s2.1-pro-free` and the DA reference voice, a check that the audio is over 1 kB, then a balance re-check.

**Not blocking Phase 1.** Fish is only the second voice engine (Phase 6). ElevenLabs is the default, and its key is present.
