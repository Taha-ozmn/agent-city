<div align="center">

# ▟▙ Agent City

**Watch your AI coding agent work inside a living 3D city built from your repo.**

Folders become districts. Files become skyscrapers. Your agent is a little robot hopping across the rooftops —
reading, editing, running commands — and when the tests pass, the whole city lights up with fireworks.



https://github.com/user-attachments/assets/b6910ce2-b2fb-4d4d-bac9-747ac1b91849



**▶ Watch the 50-second demo below — then try it in one command:**

```bash
npx agent-city
```

[![GitHub stars](https://img.shields.io/github/stars/Taha-ozmn/agent-city?style=social)](https://github.com/Taha-ozmn/agent-city)
&nbsp;![License: MIT](https://img.shields.io/badge/license-MIT-blue)
&nbsp;![Works with Claude Code](https://img.shields.io/badge/works%20with-Claude%20Code-ff8a3d)

</div>

---

## Quick start

Run it in any repository, then start **Claude Code** in the same folder:

```bash
cd your-project
npx agent-city
```

> Can't find it on npm yet? Run it straight from GitHub: `npx github:Taha-ozmn/agent-city`

No agent handy? Try the simulated session over your own repo:

```bash
npx agent-city --demo
```

That's it. No config, no hooks, no API keys. Node 20+. Works on **macOS, Windows and Linux**.

### Or download and double-click

1. Install [Node.js](https://nodejs.org) (LTS) and, to command Claude from the city, [Claude Code](https://docs.claude.com/en/docs/claude-code) — logged in with your own account.
2. Download this repo (**Code → Download ZIP**) and unzip it — or `git clone https://github.com/Taha-ozmn/agent-city`.
3. Double-click **`Agent City.command`** (macOS) or **`Agent City.bat`** (Windows).
   On macOS the first time: right-click → **Open** (Gatekeeper asks once for downloaded scripts).
   If macOS says you don't have permission, run once in Terminal: `chmod +x "Agent City.command"`.
4. Your browser opens a **project picker** with your recent Claude Code projects — click one, or paste any folder path.

Switch projects any time with the **⇄** button next to the logo.

## Command center

Agent City isn't just a viewer — it's a cockpit. The built-in **Claude Code console** (right panel) runs
Claude Code for you, so you can drive everything from one screen:

- **Type a task** → Claude works on your repo while the robot hops across the matching buildings.
- **Click a building** → a file card with one-click actions: *Explain*, *Write tests*, *Find bugs*, *Diff*, *View*, or `@mention` it in your prompt.
- **Click any file path** in the conversation → the camera flies to that building.
- **Permission modes**: 🔍 *Plan* (read-only) · ✏️ *Edit files* · ⚡ *Full auto* (also runs commands).
- Sessions continue across prompts (`New` starts fresh). Live cost per session.

Uses your existing Claude Code install and login (`claude -p … --output-format stream-json`). Already running
Claude Code in a terminal? That works too — the city follows any session in the folder.

## What you're looking at

| In the city | In your repo |
|---|---|
| 🏙️ District | A folder (nested folders are raised plates) |
| 🏢 Building | A file — **height = lines of code**, **color = language** |
| 🤖 Robot | Your agent. Subagents spawn as new robots |
| 🔵 Cyan scan ring | The agent is **reading** a file |
| 🟠 Orange flash | The agent is **editing** a file |
| 🟢 A building rising from the ground | A **new file** was created |
| 🟣 Radar ping on a district | A **search** (grep / glob) |
| 📟 Terminal tower | Shell **commands** — the screen shows what ran |
| 🎆 Fireworks | **Tests passed** |
| 🚨 Red alarm | Tests failed — recently touched buildings glow red |
| 👻 "Someone" | A change made by anyone else (you, Cursor, Codex, a formatter…) |

The stats bar counts reads, edits, commands, **tokens burned**, and session time.

## Works with

- **Claude Code** — zero setup. Agent City tails Claude Code's local session transcripts
  (`~/.claude/projects/…`) and turns every tool call into city events, including subagents.
- **Any other agent or editor** — file changes are picked up by a file watcher, so Cursor, Codex,
  Aider, Copilot or your own hands show up as the "Someone" robot.
- **Your own tools** — POST events to the local server:

  ```bash
  curl -X POST localhost:4321/event \
    -d '{"agent":"codex","name":"Codex","action":"edit","path":"src/app.ts"}'
  ```

  Actions: `read` `edit` `write` `search` `bash` `test` `think` `plan` `web` `spawn` `tool`.
  Test results: `{"type":"test","agent":"codex","ok":true}`.

## Controls

| Key | |
|---|---|
| `K` | Show / hide the Claude console · `Enter` or `/` jumps to the prompt |
| `C` | **Cinematic camera** — orbits the active agent, hides the UI (made for screen recordings) |
| `F` | Follow the active agent |
| `H` | Hide UI |
| `R` | Reset camera |
| Mouse | Orbit / zoom / pan · click a building to inspect · double-click to fly there |

Open `http://localhost:4321/?cinematic` to start straight in cinematic mode.

## Options

```
npx agent-city [dir] [options]

  --demo          Simulated agent session over your repo
  --port <n>      Port (default 4321, auto-increments if busy)
  --no-open       Don't open the browser
  --no-claude     Don't watch Claude Code transcripts (file changes only)
```

## Privacy

Everything runs locally. The server binds to `127.0.0.1`, reads your files only to count lines,
and never sends anything anywhere. Transcripts are read, never modified.

## Roadmap

- [ ] **Time-lapse mode** — replay your git history and watch the city grow commit by commit
- [ ] Native transcript support for Codex CLI, Gemini CLI and Aider
- [ ] Multiple repos as a skyline / multiplayer city
- [ ] Export a 15-second clip straight from the app
- [ ] VS Code / Cursor panel

Ideas and PRs welcome.

## Support

If Agent City made you smile, **[give it a ⭐](https://github.com/Taha-ozmn/agent-city)** — it helps more people find it.

## License

MIT © [ozmnsoftware](https://github.com/Taha-ozmn)
