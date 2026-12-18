---
version: 1.1.0.0
---

# Relay (texting your DA over iMessage or Telegram)

Status: `bun LIFEOS/RELAY/bridge/Install.ts --status` · optional

## What it does

Tex is how you talk to your DA by text. You send an iMessage to your DA's line from your own phone and the real DA answers, with the same identity, skills and memory it has in the terminal. It shows it saw your message, reports progress on long jobs, takes a thumbs-up or thumbs-down as yes or no, and understands voice notes and photos. It also texts you when something needs you right away. The full feature list is in `LIFEOS/DOCUMENTATION/Tex/TexSystem.md`.

Relay is the small background program on your Mac that carries it. It starts a guarded DA session for each text and sends the reply. Only the numbers you list in its config can drive it. A text from you runs under the same permission rules as the terminal, and a guard hook asks in the thread before deleting, deploying, spending or messaging other people.

No iPhone? The same line runs over Telegram, on macOS, Linux or Windows; see § Telegram below and skip the Photon parts.

You need this only if you want to text your DA. Nothing else in LifeOS depends on it, except that other systems (Location pairing, urgent alerts) use it to reach your phone when it is set up.

## How the pieces fit

Three parts carry a text, and each one is something you set up below:

1. **Linq** gives your DA an iMessage number. You text that number from your iPhone.
2. **The Tex Worker** (`LIFEOS/RELAY/worker/`) runs on your own Cloudflare account. Linq delivers each text to it, it checks Linq's signature, and it holds the text until your Mac picks it up. While your Mac is off, nothing is lost: the Worker keeps the text and sends you one "Mac offline, queued" reply.
3. **The bridge** (`LIFEOS/RELAY/bridge/`) runs on your Mac as the launchd service `com.lifeos.relay`. It holds one connection to the Worker, decides who may drive the DA, runs the DA, and sends the reply back through Linq.

## Choosing a Linq plan

Linq (linqapp.com) is a hosted iMessage API. LifeOS ships only the code that talks to it, not the service. These terms are Linq's own, from its CLI page and its support team:

| Plan | Cost | Number | Fits |
|---|---|---|---|
| **Hobby** | Free, permanently | A **shared** iMessage number: several Linq customers send from the same number, and Linq routes each incoming reply to the account it belongs to | Personal use, up to **20 contacts** |
| **Pro** | Paid, arranged with Linq | A **dedicated** number that is only yours | Anyone who wants their own number, or more than 20 contacts |
| Sandbox | Free for 7 days | A dedicated test number that stops working after 7 days and does not move to Hobby | Trying Linq out; not for a line you rely on |

Hobby is the place to start. Your contacts count toward the 20: you, plus anyone in Ring 1 you let chat with the DA. Because the number is shared, other businesses may text people from it too, so save it in your phone under your DA's name and don't treat the number itself as private. Moving to a dedicated number later means a new number and running `LinqSetup.ts` again; nothing else in LifeOS changes.

Linq's API runs on its own servers, so Linq itself needs no Mac. The bridge does: its installer uses launchd, so Relay is macOS only.

## Accounts and secrets

- A Mac that stays on, to run the bridge.
- An iPhone with iMessage, to text from.
- A Linq account (Hobby is free).
- A Cloudflare account and the `cf` CLI with a `CLOUDFLARE_API_TOKEN` in `.env` (see `skills/LifeOS/GETTING-STARTED.md` § Cloudflare).
- Optional: `ELEVENLABS_API_KEY` for voice notes back in the DA's voice; a Twilio number and `TWILIO_AUTH_TOKEN` for phone calls (§ Phone calls).

Every secret goes into `~/.claude/.env` with `bun LIFEOS/TOOLS/Secrets.ts set <NAME>`, which reads the value with echo off. Never paste a value anywhere else. Check that a name is set without printing it: `bun LIFEOS/TOOLS/Secrets.ts has LINQ_API_KEY`.

## Fill in and set up

### 1. Get a Linq line and its API key

```bash
bun add -g @linqapp/cli
linq signup        # creates your account and its free shared Hobby line
linq tokens        # list or create an API token
bun LIFEOS/TOOLS/Secrets.ts set LINQ_API_KEY
```

`linq phonenumbers` shows your line's number.

### 2. Write the bridge config

`LIFEOS/USER/RELAY/state/bridge-config.json` is the one file you create by hand. The folder `state/` must be mode 0700 and the file mode 0600. `state/bridge-config.example.json` is a placeholder copy with every optional key. The smallest working file:

```json
{
  "transport": "linq",
  "allowFrom": ["+15555550100"],
  "ownChannels": { "numbers": ["+15555550100"], "emails": [], "discordUserIds": [] },
  "chatFrom": []
}
```

| Field | Meaning |
|---|---|
| `transport` | `"linq"`. The bridge also still speaks Photon, the provider it used before Linq; any other value or none means Photon, which needs `PHOTON_PROJECT_ID` and `PHOTON_PROJECT_SECRET`. `LinqSetup.ts` sets `linq` for you when the field is missing and no Photon project is in `.env`. |
| `allowFrom` | Your own phone number in international format. Required, at least one. Only these numbers reach the DA. |
| `ownChannels.numbers` | Your own line, exactly one number. Texts to you go here. |
| `chatFrom` | Numbers that may chat with the DA but never reach tools or your data. Leave it `[]` at first. Each one counts toward Hobby's 20 contacts. |
| `linq` | Written by `LinqSetup.ts` (`inboxUrl`, `line`). Never edit it by hand. |
| `replyTimeoutMs` | How long one reply may take. Default 900000; the bridge refuses anything under 600000. |
| `interimAfterMs` | How long before the "still working" line. Default 120000. |
| `unlockIdleMs`, `challengeTtlMs`, `confirmTtlMs` | Texting lock timings. Defaults are 2 hours, 15 minutes and 24 hours (how long a held action waits for a yes; the yes itself must be used within 10 minutes). |

`LIFEOS/USER/RELAY/tool-map.json` is already in place from the template as `[]`. It is optional. Each row is a shortcut line you want your text sessions to know about, for example a private calendar tool. A row only counts if the file named in `path` exists:

```json
[{ "path": "skills/SkillName/Tools/ToolName.ts", "text": "label = bun ~/.claude/skills/SkillName/Tools/ToolName.ts <arguments>" }]
```

### 3. Deploy the Tex Worker

```bash
cd LIFEOS/RELAY/worker && bun install
bun deploy.ts first
```

`first` is the one-time deploy for a Worker that does not exist yet. Every Worker secret starts as a random value nobody holds, so the new Worker answers nothing until step 4 pushes the real ones; no real secret is ever written to a file. It refuses to run once `tex-worker.json` names a Worker, so it can never overwrite a live one. Later deploys use `bun deploy.ts deploy`; a texting-only Worker (no Twilio token in `.env`) adds `--calls-off`, so a missing token can never switch a live phone line off by accident.

The deploy prints the Worker's `workers.dev` address. Put it in `LIFEOS/USER/RELAY/tex-worker.json`:

```json
{ "url": "https://lifeos-tex.<your-subdomain>.workers.dev" }
```

Without `TWILIO_AUTH_TOKEN` in `.env` the phone line is off: each call-only secret is set to `off` and the Worker answers no `/voice/` address at all. Texting needs none of them.

### 4. Connect Linq to the Worker

```bash
bun LIFEOS/RELAY/worker/LinqSetup.ts
```

It finds your Linq line, subscribes the Worker to its webhooks, stores the signing secret as `LINQ_WEBHOOK_SECRET`, pushes the Worker's real secrets (the bridge token, your number, the Linq keys, the names it speaks), and writes `linq.inboxUrl` and `linq.line` into the bridge config. On a shared Hobby line it subscribes without a line filter, because Linq refuses one there. With several lines on the account it keeps the line the bridge config already names, or asks for one with `--line=<number>`; it never guesses. It creates the new subscription before removing the old one, and it replaces every subscription to the Worker's URL; if one carries lines other than Tex's, it changes nothing and tells you to split or remove it in Linq first. Run it again any time you change lines.

### 5. Pin the allowlist and set the countersign

Once `allowFrom` is right, pin it. `bun LIFEOS/RELAY/bridge/PinAllowlist.ts` applies nothing itself: it prints one `sudo` command that copies your `allowFrom` into a root-owned file. Run that printed line yourself (it asks for your password), then restart the bridge. Its startup log line should then read `allowFromPin: "pinned"`. From then on the pin is the whole principal allowlist for texts and calls, and no text session can change it. To change the list later, edit `allowFrom` and run both steps again.

Then set the countersign, a phrase you text to unlock sensitive actions. It is read from standard input, and only a salted hash is stored. Type it at the prompt rather than on the command line, so it never lands in shell history or a chat:

```bash
stty -echo; bun LIFEOS/RELAY/bridge/Countersign.ts set; stty echo
```

Type the phrase (nothing shows on screen), press Return, then Ctrl-D. If you interrupt it and the terminal stops showing what you type, run `stty echo`. Never pass the phrase inline, as in `printf '%s' 'phrase' | …`: the whole command line, phrase included, goes into shell history.

### 6. Install the bridge service

The guard hook `hooks/TextingGuard.hook.ts` is registered by the bridge itself on every text session it starts; the bridge checks it before it answers and logs `guard_not_ready` and refuses to reply if it cannot.

```bash
cd LIFEOS/RELAY/bridge && bun install
bun ./Install.ts     # writes the launchd job com.lifeos.relay and starts it
```

`Install.ts --uninstall` removes the service.

## Telegram (Android and everyone else)

Use this instead of Photon when you have no iPhone. The bridge talks to one Telegram bot that only you drive. Nothing else changes: the guard, the countersign, Security Rings and Vigil work as above. What the line does differently on Telegram is in `LIFEOS/DOCUMENTATION/Tex/TexSystem.md` § Telegram.

1. **Create the bot.** In Telegram, open a chat with **@BotFather** (the official bot for making bots; check the blue tick), send `/newbot`, and pick a name and a username ending in `bot`. BotFather replies with a token shaped like `123456789:AA…`. Treat it like a password: anyone with it can read and send your texts.
2. **Save the token.** Put it in `~/.claude/.env` as `LIFEOS_RELAY_TELEGRAM_BOT_TOKEN=<token from BotFather>`, and nowhere else. Check it is set without printing it: `bun LIFEOS/TOOLS/Secrets.ts has LIFEOS_RELAY_TELEGRAM_BOT_TOKEN`.
3. **Find your user id.** Open your new bot in Telegram, press Start, and send it any text. Then, with the bridge not running, run:

   ```bash
   bun --env-file ~/.claude/.env LIFEOS/RELAY/bridge/telegram.ts ids
   ```

   It prints `tg:<digits>` and the name of everyone who has written to the bot. Yours is the `tg:` handle next to your name. The id is a number Telegram gives your account; it is not your phone number and it never changes.
4. **Write the bridge config.** `state/bridge-config.telegram.example.json` is a placeholder copy. The smallest working `state/bridge-config.json` (mode 0600) is:

   ```json
   {
     "transport": "telegram",
     "allowFrom": ["tg:<your numeric Telegram user id>"],
     "ownChannels": { "numbers": ["tg:<your numeric Telegram user id>"], "emails": [], "discordUserIds": [] },
     "chatFrom": []
   }
   ```

   Replace both placeholders with the same handle, for example `tg:123456789`. `ownChannels.numbers` makes it your own line, so urgent texts from Vigil and other jobs reach you on Telegram. The bridge refuses to start without the token or without a `tg:` handle in `allowFrom`.
5. **Put yourself in Ring 0.** In your `ring-0.yaml` (Security Rings), uncomment the `telegram:` line under your member entry and put in the same handle: `telegram: ["tg:123456789"]`. Someone you want in Ring 1 (contacts chat) gets a `telegram:` line in `ring-1.yaml`, after they have pressed Start on your bot; `bun LIFEOS/RINGS/Rings.ts relay --apply` then adds their handle to `chatFrom`. Check with `bun LIFEOS/RINGS/Rings.ts validate` and `bun LIFEOS/RINGS/Rings.ts relay`, which should report `allowFrom: 1 handle(s), all in Ring 0`.
6. **Pin the allowlist and set the countersign**, exactly as in § Fill in. `PinAllowlist.ts` accepts `tg:` handles, and on Linux it prints the `root` group instead of macOS's `wheel`.
7. **Start the bridge.** Install its dependency first: `cd LIFEOS/RELAY/bridge && bun install`.
   - **macOS:** `bun ./Install.ts`, as above.
   - **Linux:** run it as a systemd user service. Save this as `~/.config/systemd/user/com.lifeos.relay.service`, adjusting the two paths if bun or your install live elsewhere:

     ```ini
     [Unit]
     Description=LifeOS Relay bridge (Telegram)

     [Service]
     ExecStart=%h/.bun/bin/bun %h/.claude/LIFEOS/RELAY/bridge/index.ts
     WorkingDirectory=%h/.claude/LIFEOS/RELAY/bridge
     Restart=always
     RestartSec=10

     [Install]
     WantedBy=default.target
     ```

     Then `systemctl --user daemon-reload && systemctl --user enable --now com.lifeos.relay`, and `loginctl enable-linger $USER` so it keeps running when you are logged out.
   - **Windows:** run `bun <install>\LIFEOS\RELAY\bridge\index.ts` from Task Scheduler at log-on, set to restart on failure.

   Run exactly one bridge. Do not start it from a terminal you will close: the bridge exits when the process that started it goes away, so a second copy never answers the same texts. `Install.ts --status` and the Relay status tools read launchd and work only on macOS; on Linux use `systemctl --user status com.lifeos.relay` instead.
8. **Optional, for a group.** Telegram lets you keep the line in a group that holds only you and the bot. In BotFather, `/setprivacy` → your bot → Disable, so the bot sees every message there and not only replies to it, and make the bot an admin of the group if you want reactions to count. Once a third person joins, the bot stops answering in that group.

To prove it works, send your bot a text: a 👀 reaction appears within seconds and a reply follows. Then `bun LIFEOS/RELAY/bridge/send.ts "tg:<your id>" "test"` sends a one-way test through the bot. If nothing comes back, read the end of `state/bridge.log` (the command in `LIFEOS/USER/RELAY/state/README.md`); `telegram_conflict_exit` means another program is polling the same bot.

### Phrase doors: your own commands, answered before the assistant

Optional, and off until you turn it on. A **phrase door** is a program on your computer that takes some of your Telegram messages for itself, before the assistant is asked. Use one for things you say often and want done the same way every time, with no model in the middle: "note buy more coffee" filed straight into your notes, "status" answered by a script. Everything a door does not take goes to the assistant exactly as before.

**Turn it on.** Write the list of doors in `LIFEOS/USER/RELAY/state/doors.json` (`state/doors.example.json` is a placeholder copy), and make it yours alone: `chmod 600` on the file. No file, or an empty list `[]`, means no doors and nothing extra runs. The bridge reads the file again whenever it changes, so there is no restart. A door looks like this:

```json
[
  { "name": "notes", "match": "^\\s*note\\b", "flags": "i", "command": ["bun", "~/bin/notes-door.ts"] }
]
```

| Key | Meaning |
|---|---|
| `name` | A short word for this door. It appears in the log and in the message you get if the door breaks. |
| `command` | The program to run, as a list of words with the program first. It is started directly, not through a shell, so pipes, `&&` and quotes mean nothing here. `~` and `$HOME` at the start of a word become your home folder. |
| `match` | Optional. A regular expression (a text pattern) tried on your message first. When it does not match, the program is never started, so ordinary messages cost nothing. Without it, the door is asked about every message. |
| `flags` | Optional, with `match`: any of `i` (ignore upper and lower case), `m`, `s`, `u`. |
| `timeoutMs` | Optional. How long the program may take, in milliseconds. 45000 (45 seconds) when left out. |
| `repliesOnly` | Optional. `true` makes the door run only when your message is a reply to an earlier message (a swipe-reply on a phone). |

Doors are tried in the order they are written, and the first one to answer wins.

**What a door program must do.** The bridge gives it your message on standard input, exactly as you typed it, or the transcript when you sent a voice note. It adds these words to the command: `--source telegram` (or `--source telegram-voice`), `--message-id <number>`, and, when your message is a reply, `--reply-to <number of the message you replied to>`. For a reply, the text of that earlier message is in the environment variable `RELAY_DOOR_REPLY_TEXT` when Telegram sent it, and `RELAY_DOOR_REPLY_FROM_BOT` is `1` when the bot wrote it. The bridge puts a time line above everything it sends, a door's reply included ("[Fri 18 Dec 2026, 08:10:37 (UTC+00:00)]"); it takes that line off again here, so a door that looks for a swipe-reply to its own earlier answer sees that answer exactly as it wrote it. The program runs as you, with the bridge's own environment; the bridge does not put the keys from `.env` into that, so a door that needs a key reads it for itself. It starts in the bridge's state folder (`LIFEOS/USER/RELAY/state`), so give full paths to any file it reads or writes. The program answers with its exit code:

| The program ends with | What the bridge does |
|---|---|
| Exit code 3 | "Not mine." The next door is tried. After the last door, the assistant gets the message as usual. |
| Exit code 0, printing `{ "reply": "…" }` | Sends you `reply`. The assistant never sees the message. Add `"html": true` and the reply is sent as Telegram HTML (`<b>`, `<i>`, `<code>`, `<a href>`) with link previews off. An empty `reply` means the program has already answered you itself, and the bridge sends nothing. |
| Anything else: another exit code, no answer in time, or output that is not that JSON | The door has failed. You get one line saying which door failed and that your message was not passed on to anything else, and the assistant is **not** asked. Your message is still in the chat to send again. A door that runs out of time is stopped together with every program it started, so nothing it began carries on in the background and finishes after you were told it failed (a helper that deliberately detaches itself from the door is the one thing this cannot reach). The bridge does not guess whether the program half-finished its work before it was stopped. |

A complete door in TypeScript, saved as `~/bin/notes-door.ts`:

```ts
import { appendFileSync } from "node:fs";
import { homedir } from "node:os";

const text = (await Bun.stdin.text()).trim();
const note = text.replace(/^\s*note\b[\s:,.-]*/i, "");
if (note === text) process.exit(3);            // did not start with "note": not mine
appendFileSync(`${homedir()}/notes.txt`, `${new Date().toISOString()} ${note}\n`);
console.log(JSON.stringify({ reply: `Noted: ${note}` }));
```

**Try it without your phone.** `bun LIFEOS/RELAY/bridge/doors.ts check` reads the file as the bridge does and lists the doors, or says what is wrong with it. `bun LIFEOS/RELAY/bridge/doors.ts try note buy more coffee` runs the doors on a message and shows what would be sent. Nothing goes to Telegram, but the door's program really runs.

**Who can reach a door.** Only you, on your own direct line: the sender must be your own `tg:` handle (Ring 0), writing to the bot directly. A contact in `chatFrom` never reaches a door, and neither does a group with other people in it, whoever is speaking. (The group from step 8, which holds only you and the bot, is your direct line in another window, so doors work there too, until anyone else joins.) Typed text and voice notes are offered; photos, files and reactions are not. A door sees a message only after the lock has let it through: while the line is locked nothing reaches a door, and a passphrase or a yes or no to a held action goes to the guard, never to a door. A message that arrives while the assistant is still working on your last one waits its turn like any other, so a door does not jump the queue.

**Security: read this before adding a door.** A door runs **outside the texting guard**. The guard exists because a model reads text that other people wrote and might be talked into something; it holds risky actions for your yes. A door has no model in it: it is a fixed command that you chose, started with your own words as its input, so nothing it does is held for a yes, and the guard's rules, the countersign and Security Rings do not apply to what the program does. That is the point of a door, and it is also the risk, so three things keep it safe. First, the list lives in the bridge's state folder, which the guard already refuses to let a texting session write: the assistant cannot add or change a door from a text, by any tool, so a door is added only by you at the computer (a terminal session). Second, the bridge refuses the file unless it is a plain file owned by you that no other user can write; a file it refuses turns doors off and is logged as `doors_config_invalid`. Third, the bridge never passes your message through a shell, so nothing in a message can become a command. What the guard does not watch is the program itself and any file it reads: keep door programs somewhere a texting session cannot write either, and give a door only work you would be happy for anyone holding your unlocked phone to set off with a text. A door's reply is sent to you with the same secret redaction as any other reply.

**The log.** Each door that runs writes one `door` line to `state/bridge.log` with its name, how it ended (`answered`, `not_mine` or `failed`), how long it took and, for a failure, the reason and the end of the program's error output. Your message and the reply are never logged there. A door's message and reply are also kept out of the conversation the assistant remembers.

## Prove it works

```bash
bun LIFEOS/RELAY/bridge/Install.ts --status
bun -e 'import { readRelayStatus } from "./LIFEOS/TOOLS/RelayStatus.ts"; const s = await readRelayStatus(); console.log(s.service, "config ok:", s.configOk, "senders:", s.senders); process.exit(s.service === "up" && s.configOk ? 0 : 1)'
```

The first prints the launchd state and exits 1 with `not loaded` when the service is not running. The second prints `up config ok: true senders: 1` and exits 0 when the service is running and the config parses; it prints counts only, never a number or hash. Run the second from the LifeOS root.

Then the real test: text your DA's Linq number from your phone. You should see a 👀 reaction within seconds and a reply. For a one-way test from the Mac, `bun LIFEOS/RELAY/bridge/send.ts "<your number>" "test"` sends a real text to that number.

If nothing comes back, read the end of `state/bridge.log` through a filter that masks email addresses and numbers of 10 or more digits, never raw:

```bash
tail -20 state/bridge.log | sed -E 's/[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}/[EMAIL]/g; s/\+?[0-9]{10,}/[NUM]/g' | cut -c1-160
```

`inbox_connected` means the bridge reached the Worker; a Linq `401` means the API key was refused (create a new one with `linq tokens` and run step 4 again).

`LIFEOS/TOOLS/RelayStatus.ts` is a library, not a command, so running it directly prints nothing. The maintainer's private Relay skill, which wraps status, probes and unlocking, is not part of this release. Without it you operate Relay with the commands above, `bun LIFEOS/RELAY/bridge/Probe.ts <scenario>` for guard scenarios, and `bun LIFEOS/RELAY/bridge/Restart.ts` to restart it. `Restart.ts` sends the bridge SIGUSR1: the bridge stops taking texts, lets any turn it is running finish, then exits, and launchd starts the new one, so a restart never cuts a reply off. Texts that arrive meanwhile wait in the Worker for the new bridge. `--wait-min <n>` waits longer for a long turn (30 minutes by default). Exit code 2 means the turn is still running, and the script never forces it. The one exception is the first restart after you update from a bridge older than `Restart.ts`, because that bridge has no SIGUSR1 handler. Restart it once with `launchctl kickstart -k gui/$(id -u)/com.lifeos.relay`, which cuts off any turn still running, so do it while the line is idle.

## Text lock (optional)

The bridge can screen every text from you, and every voice note it transcribes, for an injection attempt, gibberish, or a second voice mixed into your message. When the screen flags one, nothing in it runs. The line locks, and only the call passphrase, typed as a text, reopens it. Each lock texts you and emails you, and the lock, the alert and every attempt land on Replay (without the attempt's words). Five wrong attempts make the line silent until you clear it at the terminal with `bun LIFEOS/RELAY/bridge/textlock.ts clear` (`status` shows the lock).

The lock only arms when it can be answered. It needs two things:

- A call passphrase, set with `bun LIFEOS/RELAY/worker/deploy.ts passphrase` (see Phone calls below; texting alone does not need Twilio for this).
- A `relay-screen` caller in `LIFEOS/USER/CONFIG/assay-callers.json`, with its three questions (`takeover`, `nonsense`, `twovoices`) in enforce mode. Assay acts on a caller only once your right/wrong labels have earned it or under a dated waiver from you.

Without either, the bridge starts with `textLock: false` and logs the reason. The screen fails closed, so once it is armed, a screen failure that the text could have caused always asks for the passphrase. An outage, meaning a fault the text cannot cause, also asks for it, except within 30 minutes of your last confirm. If the bridge config sets `screenOutage` to `"run"`, texts run during an outage instead, and you get an alert once a day.

## Phone calls (optional)

The same Worker can carry voice calls to your DA. Skip this unless you want calls; texting never needs it. Calls need a Twilio number whose incoming-call webhook points at `https://<your worker>/voice/incoming`, and these in `.env`: `TWILIO_AUTH_TOKEN`, `ANTHROPIC_API_KEY_LIFEOS` (a metered key for the voice talker) and `ELEVENLABS_API_KEY`. Set the spoken call passphrase with `bun LIFEOS/RELAY/worker/deploy.ts passphrase`, which asks at a hidden prompt and writes only a salted hash to `LIFEOS/USER/RELAY/call-passphrase.json`. Then `bun LIFEOS/RELAY/worker/deploy.ts secrets` pushes the call secrets, and calls speak in the DA's ElevenLabs voice (`[da.voices.main]` in `LIFEOS_CONFIG.toml`). Once `TWILIO_AUTH_TOKEN` is in `.env`, every later deploy requires the call secrets again.
