import json
import os
import re
import threading

import ollama
from types import SimpleNamespace

# ~56 tool definitions alone are ~3k tokens; Ollama's default window would silently truncate.
# 8192 fits tools + history + a read file and stays within an 8 GB GPU next to the TTS model.
NUM_CTX = int(os.environ.get("LLM_NUM_CTX", 14336))    # all-tools retry hit 12.4k tokens after adding dev/screen tools (2026-11-28)
# Her brain (Engines/.env ARIA_MODEL; "qwen3:8b" is the old one). The 30 B mixture-of-experts model uses ~3 B
# parameters per word, so it runs at the 8 B's speed almost fully on the 8 GB card, and it reasons much better
# (docs/superpowers/specs/2026-11-14-aria-bigger-brain-design.md has the measurements).
LLM_MODEL_DEFAULT = os.environ.get("ARIA_MODEL", "qwen3:30b-a3b-instruct-2507-q4_K_M")
# A tool result starting with this is already the answer for Lala (e.g. the vision model describing the screen):
# it's returned as is, skipping another round with the chat model (which would first have to reload).
FINAL_PREFIX = "FINAL ANSWER: "
# After a tool, a reply that only announces the next step ("Packet Tracer is installed! I'll open it for you now.")
# means it isn't done: she gets one more round, told to do it. (The 30 B model checks first, then narrates.)
ANNOUNCE_RE = re.compile(r"\b(?:i'?ll|i will|let me|i'?m going to)\s+(?:now\s+|go ahead and\s+|quickly\s+)?"
                         r"(?:open|start|launch|draft|write|reply|send|check|tick|add|edit|organi[sz]e|tidy|fix|"
                         r"translate|quiz|test|play|set|create|make|put|read|look|turn|move|change)\b", re.I)
FOLLOW_THROUGH = "[Do it now with the right tool. Don't announce it, don't ask.]"
# The 30 B model now and then writes a call as text instead of making it; it is carried out like a real one (and
# never shown or spoken as JSON).
LEAKED_CALL_RE = re.compile(r"<tool_call>\s*(\{.*?\})\s*(?:</tool_call>|$)", re.S)


def _salvage_calls(msg):
    """A message whose text holds "<tool_call>{json}" blocks: the calls made real, the text cut before them."""
    text = msg.content or ""
    if msg.tool_calls or "<tool_call>" not in text:
        return msg
    calls = []
    for raw in LEAKED_CALL_RE.findall(text):
        try:
            d = json.loads(raw)
            calls.append(SimpleNamespace(function=SimpleNamespace(name=d["name"], arguments=d.get("arguments") or {})))
        except (ValueError, KeyError, TypeError):
            continue
    return SimpleNamespace(content=text.split("<tool_call>")[0].strip(), tool_calls=calls or None)
# Every call to the chat model must use the same context size and keep-alive: a call with a different num_ctx makes
# Ollama reload the model (~3 s), and one without keep_alive lets it unload after 5 idle minutes (~3 s cold start).
# Measured: both happened on most turns (the mood check runs on every turn). The vision model still evicts it when
# it needs the memory; ScreenEngine loads it back afterwards.
KEEP_ALIVE = int(os.environ.get("ARIA_KEEP_ALIVE", -1))     # seconds; -1 = keep it loaded


def chat_options(**extra) -> dict:
    """Options for any call to the chat model (temperature etc. on top)."""
    return {"num_ctx": NUM_CTX, **extra}


# The chat model has to sit fully on the graphics card: squeezed partly onto the CPU it wrote 31 instead of 46
# tokens/s. That happened when it was loaded back while the picture model (screen, camera) was still in memory,
# which by default stays 5 minutes; and once split it stays split, since the chat model is kept loaded forever.
# Whisper needs ~1.9 GB at its peak next to it, which Ollama can't know about: see "Graphics card memory" in
# FEATURES.md for the Ollama settings (smaller KV cache, memory kept free) that make both fit.


def _in_background(fn):
    threading.Thread(target=fn, daemon=True).start()


def load_chat_model():
    """Load the chat model now (in the background), so the next reply doesn't wait for it."""
    def load():
        try:
            ollama.generate(model=LLM_MODEL_DEFAULT, prompt="", options=chat_options(), keep_alive=KEEP_ALIVE)
        except Exception as e:
            print(f"[LLM] chat model preload failed: {e}")
    _in_background(load)


def vision_chat(model, messages):
    """A call to the picture model. It leaves memory right after answering, then the chat model is loaded back."""
    try:
        return ollama.chat(model=model, messages=messages, think=False, options={"num_predict": 160}, keep_alive=0)
    finally:
        load_chat_model()


class LLMEngine:
    def __init__(self, model=None, think=False):
        self.model = model or LLM_MODEL_DEFAULT
        # qwen3 "thinking" adds seconds of latency per turn; off by default for a voice assistant
        self.think = think
        self.options = chat_options()

    def _messages(self, user_input, history, system_prompt):
        return [{"role": "system", "content": system_prompt}] + list(history) + \
               [{"role": "user", "content": user_input}]

    def chat_stream(self, user_input: str, history: list, system_prompt: str):
        messages = self._messages(user_input, history, system_prompt)
        for chunk in ollama.chat(model=self.model, messages=messages, stream=True, think=self.think, options=self.options, keep_alive=KEEP_ALIVE):
            tok = chunk["message"]["content"]
            if tok:
                yield tok

    def chat(self, user_input, history, system_prompt: str, stream=False, temperature=None):
        messages = self._messages(user_input, history, system_prompt)
        options = dict(self.options, **({"temperature": temperature} if temperature is not None else {}))
        try:
            if stream:
                return ollama.chat(model=self.model, messages=messages, stream=True, think=self.think, options=options, keep_alive=KEEP_ALIVE)
            response = ollama.chat(model=self.model, messages=messages, think=self.think, options=options, keep_alive=KEEP_ALIVE)
            return response["message"]["content"].strip()
        except Exception as e:
            return f"Error: {e}"

    def chat_with_tools(self, user_input, history, system_prompt, tools, execute, max_rounds=5, on_text=None):
        """
        One conversation turn with native tool calling.
        tools:   list of Ollama tool schemas
        execute: fn(name, args) -> str
        Returns (reply_text, [(tool_name, result), ...]).
        Also sets self.last_trace: this turn's assistant/tool messages (tool results shortened),
        to be replayed as history. Seeing its earlier tool calls is what keeps a small model
        calling tools instead of answering live questions from memory.
        on_text: optional fn(str) called with reply text as it streams in, so Aria can start
        speaking the first sentence while the rest is still being generated.
        """
        messages = self._messages(user_input, history, system_prompt)
        used, trace = [], []
        self.last_trace = trace
        try:
            pushed = False
            for _ in range(max_rounds):
                msg = _salvage_calls(self._round(messages, tools, on_text))
                if not msg.tool_calls:
                    reply = (msg.content or "").strip()
                    if used and not pushed and ANNOUNCE_RE.search(reply) and "?" not in reply:   # a question: let her ask
                        pushed = True               # once: "I'll open it now" after checking it exists
                        messages += [{"role": "assistant", "content": reply}, {"role": "user", "content": FOLLOW_THROUGH}]
                        continue
                    trace.append({"role": "assistant", "content": reply})
                    return reply, used

                calls = [{"function": {"name": c.function.name, "arguments": dict(c.function.arguments or {})}}
                         for c in msg.tool_calls]
                call_msg = {"role": "assistant", "content": msg.content or "", "tool_calls": calls}
                messages.append(call_msg)
                trace.append(call_msg)
                finals = []
                for call in calls:
                    name, args = call["function"]["name"], call["function"]["arguments"]
                    print(f"[Tools] {name}({args})")
                    result = execute(name, args)
                    actual_name = getattr(result, "tool_name", None) or name
                    actual_args = getattr(result, "tool_args", None)
                    if actual_name != name:
                        call["function"]["name"] = actual_name
                    if actual_args is not None:
                        call["function"]["arguments"] = dict(actual_args)
                    text = str(result)
                    if text.startswith(FINAL_PREFIX):
                        clean = text[len(FINAL_PREFIX):].strip()
                        used.append((actual_name, clean))
                        finals.append(clean)
                        trace.append({"role": "tool", "tool_name": actual_name, "content": clean[:300]})
                        messages.append({"role": "tool", "tool_name": actual_name, "content": clean})
                        continue
                    used.append((actual_name, text))
                    messages.append({"role": "tool", "tool_name": actual_name, "content": text})
                    short = text if len(text) <= 300 else text[:300] + " …[shortened]"
                    trace.append({"role": "tool", "tool_name": actual_name, "content": short})
                if finals and len(finals) == len(calls):
                    reply = " ".join(finals)
                    trace.append({"role": "assistant", "content": reply})
                    if on_text:
                        on_text(reply)
                    return reply, used

            # Ran out of rounds — ask for a final answer without tools. (5 rounds: the 30 B model looks things up
            # first.) A call it still writes as text is cut; with nothing left, the last tool's own words answer.
            reply = (_salvage_calls(self._round(messages, None, on_text)).content or "").strip()
            if not reply and used:
                reply = used[-1][1]
            trace.append({"role": "assistant", "content": reply})
            return reply, used
        except Exception as e:
            return f"Error: {e}", used

    def _round(self, messages, tools, on_text):
        """One model call. Streams when on_text is given; returns a message with .content/.tool_calls."""
        if not on_text:
            return ollama.chat(model=self.model, messages=messages, tools=tools or None,
                               think=self.think, options=self.options, keep_alive=KEEP_ALIVE).message
        content, calls, leaked, tail = [], [], False, ""
        for chunk in ollama.chat(model=self.model, messages=messages, tools=tools or None,
                                 think=self.think, options=self.options, keep_alive=KEEP_ALIVE, stream=True):
            m = chunk.message
            if m.content:
                content.append(m.content)
                tail = (tail + m.content)[-32:]
                if not leaked and "<tool_call>" in tail:
                    leaked = True
                if not leaked:   # a call written as text: never spoken
                    on_text(m.content)
            if m.tool_calls:
                calls.extend(m.tool_calls)
        return SimpleNamespace(content="".join(content), tool_calls=calls or None)

    def find_junk_facts(self, facts: list) -> list:
        """Indexes of saved 'facts' that aren't lasting facts about the user (commands, moods, one-off events,
        calendar contents, misheard text). Thinking mode: this runs rarely and nobody waits for it."""
        if not facts:
            return []
        listing = "\n".join(f"{i}. {f}" for i, f in enumerate(facts))
        prompt = f"""These are facts an assistant saved about its user. Find the ones that are NOT lasting, useful facts about the user:
- requests or commands ("asked to play a song", "set a timer")
- moods of a moment ("is bored", "feels sleepy")
- one-off events or appointments ("has a meeting tomorrow at 3"), or what was in their calendar or files
- anything garbled, unclear or probably misheard
Keep real lasting facts (name, people, hobbies, preferences, school/work, routines, birthdays), even if worded oddly.

{listing}

Reply ONLY with JSON: {{"junk": [numbers of the facts that are not lasting facts]}}"""
        try:
            response = ollama.chat(model=self.model, think=True, format="json", options=chat_options(), keep_alive=KEEP_ALIVE,
                                   messages=[{"role": "user", "content": prompt}])
            data = json.loads(response["message"]["content"])
            return sorted({int(i) for i in data.get("junk", []) if str(i).isdigit() and 0 <= int(i) < len(facts)})
        except Exception as e:
            print(f"[Memory] junk check failed: {e}")
            return []

    def extract_facts(self, conversation: list, known=(), think=True) -> tuple[list, list]:
        """After a conversation, pull out (facts, topics) worth remembering about the user."""
        if not conversation:
            return [], []
        convo_text = "\n".join(f"{m['role']}: {m['content']}" for m in conversation)
        known_text = "\n".join(f"- {f}" for f in known) or "(nothing yet)"
        prompt = f"""From this conversation, extract NEW lasting facts about the user that will still be true and useful in a month:
name, people in their life, hobbies, likes and dislikes, school or work, long-term plans, routines,
yearly dates (birthdays).

Do NOT save:
- requests or commands they gave (play a song, set a timer, add to a list, check the calendar)
- how they feel right now (tired, bored, sleepy) — only lasting things
- what's in their calendar, notes, files or on the screen (Aria can look those up)
- anything the assistant said or did, guesses, or anything unclear or possibly misheard
- facts already known (below), even if worded differently
- one-off upcoming or past events ("has an exam tomorrow", "had an interview yesterday")

Already known:
{known_text}

Conversation:
{convo_text}

Write each fact short, without "User", e.g. "Plays guitar", "Friend Sara likes climbing", "Prefers calm music to fall asleep".

Reply ONLY with JSON: {{"facts": ["...", ...], "topics": ["one or two word topic", ...]}}
Most conversations have no new facts: then use empty lists."""
        try:
            response = ollama.chat(model=self.model, think=think, format="json", options=chat_options(), keep_alive=KEEP_ALIVE,
                                   messages=[{"role": "user", "content": prompt}])
            data = json.loads(response["message"]["content"])
            facts = [f.strip() for f in data.get("facts", []) if isinstance(f, str) and f.strip()]
            topics = [t.strip().lower() for t in data.get("topics", []) if isinstance(t, str) and t.strip()]
            return facts, topics
        except Exception as e:
            print(f"[Memory] Fact extraction failed: {e}")
            return [], []
