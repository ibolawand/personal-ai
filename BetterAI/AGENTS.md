# AGENTS.md (for Codex and Antigravity `agy`)

You do the hands-on work in this project: building features, fixing bugs, debugging, writing tests and docs. Your
prompt comes either from Claude (who also writes the skills in `.agents/skills/` and checks your result afterwards) or
straight from Lala. Work on your own until the task is done; don't stop to ask unless the prompt is truly ambiguous.
Lala's short prompts ("make her pose natural") are real tasks: work out what is wrong by looking first (see
"Seeing the screen"), say in one line what you will change, then do it.

**Read `CLAUDE.md` first.** It is the project guide: what Aria is, commands, configuration, architecture, the code
paths before the model, tool routing, prompt layout, the UI threading, tests and fixtures. Then use the skill that
fits the task:

| Task | Skill |
|---|---|
| Fixing a bug or a "she doesn't do X" report | `aria-bugfix` |
| Anything in `ui/avatar/` (gestures, poses, timing, the look) | `aria-avatar-animation` + `aria-animation-detail` (the standard and the checks), then `senior-3d-audio-engineer` |
| Looking at her: screenshots, contact sheets, measuring hand positions | `aria-film` |
| Adding or changing a tool (`_tool(...)` in `Engines/Tool_Engine.py`) | `aria-add-tool` |
| Changing `BASE_PROMPT`, tool descriptions or routing | `aria-model-check` (needs Ollama; say so if you can't run it) |
| Voice, microphone, wake word, TTS, latency, audio | `senior-3d-audio-engineer` |
| Restarting Aria after a change | `aria-restart` |
| UI that isn't the avatar: the overlay, settings, cards, MyNotion's Aria panel | `frontend-design`, then `senior-3d-audio-engineer` |
| A new feature or behaviour change | `brainstorming` (propose, wait for Lala's OK), then `writing-plans` for anything bigger than one file |
| A bug whose cause isn't obvious after reading the code | `systematic-debugging` (with `aria-bugfix`) |
| Before saying "done" | `verification-before-completion` |

The `aria-*` skills are in `.agents/skills/`. `senior-3d-audio-engineer`, `frontend-design` and the superpowers skills
(`brainstorming`, `systematic-debugging`, …) are global ones, under `~/.gemini/config/`. Where an `aria-*` skill and a
global one disagree, the `aria-*` skill wins: it knows this project.

## Rules

- Never commit, push, branch or otherwise change git (reading `git status` / `git diff` is fine). Never edit `Engines/.env` or any `.db` file, and never open the
  real `aria_memory.db` or MyNotion's DB (tests fail if you do; `tests/conftest.py` sandboxes everything).
- Decide in code, not by trusting the small local model (see CLAUDE.md). Pure functions for decisions, a thin layer
  for I/O and rendering.
- Smallest change that fully solves it. Follow the file's existing style and comment voice: plain sentences saying
  what she does and why. Don't reformat or refactor code you aren't changing.
- Every change gets tests that fail without it (Python: pytest with the fixtures in `tests/conftest.py`; avatar:
  `node --test ui/avatar/*.test.mjs`). Tests never need the model, mic, camera or network.
- Update `FEATURES.md` when what she does changes. Add to `IMPROVEMENTS.md` only when the prompt asks.
- New user-facing features are proposed to Lala first (by Claude, or by you when she asks you directly); build what
  the prompt asks, not extra features.
- Claude may be working in this repo at the same time. Run `git status` at the start: if files you need already show
  changes you didn't make, leave them alone and say so instead of overwriting them.

## Finishing

1. Run `.venv/bin/python -m pytest -q` and `node --test ui/avatar/*.test.mjs` (both must pass; if the sandbox blocks
   one, say exactly what failed and why).
2. End with a short report, at most ~15 lines: what you changed (files, functions, numbers), the tests you added,
   what you could not verify (and the command to check it, e.g. a `tools/avatar_look.py` call). No code dumps.

## Seeing the screen

`.venv/bin/python tools/shot.py` saves a screenshot and prints its path (`shots/shot.png`); open that image to look.
`shot.py --aria` takes only Aria's overlay, `shot.py NAME` the first window whose title or app contains NAME,
`--list` lists the windows, `-d 3` waits first. Prefer `--aria` or one window over the whole screen: the user's
chats and mail may be up.

- **The avatar:** `tools/avatar_look.py` renders her alone and saves screenshots (usage in its docstring; the
  `aria-film` skill explains contact sheets and measuring). Look at a picture before *and* after each visual change.
  One still can't show motion: for timing, gestures or walking take a series of frames.
- **Web pages** (MyNotion's frontend, `ui/avatar/avatar.html` in a browser): use the Playwright MCP tools
  (`browser_navigate`, `browser_take_screenshot`, `browser_console_messages`), and check the console for errors.
- You can't hear audio. For voice changes, say which file or command Lala should listen to (e.g.
  `tools/voice_preview.py`), and don't call it done until she has.
