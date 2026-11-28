"""
Screen & clipboard awareness.

- look_at_screen: screenshot → local vision model in Ollama (nothing leaves the machine)
- read_clipboard / copy_to_clipboard: via Qt, because the overlay already runs a Qt app

Needs a vision model:  ollama pull qwen2.5vl:3b   (or set VISION_MODEL in Engines/.env)

Speed: the chat model and the vision model don't fit on an 8 GB card together, so every look swaps them.
The 3B vision model loads fast, screenshots are shrunk to 1280 px (bigger was 4x slower, smaller no faster),
and the vision model's answer goes straight to Lala ("FINAL ANSWER") while the chat model reloads in the
background — about 8 s instead of ~13 s (and ~40 s with the 7B model at 1600 px).
"""

import base64
import io
import os
import re
import shutil
import subprocess
import threading

import ollama
from PIL import ImageGrab

# One vision model for everything that looks at images (screen, camera, mood)
VISION_MODEL = os.environ.get("VISION_MODEL", "qwen2.5vl:3b")
# 1024 px keeps UI text crisp with ~36% fewer vision tokens than 1280 px; when a close-up of the front window is
# also sent, the full-monitor overview only needs 768 px (text is read from the close-up).
MAX_SIDE = int(os.environ.get("VISION_MAX_SIDE", "1024"))
OVERVIEW_MAX_SIDE = int(os.environ.get("VISION_OVERVIEW_MAX_SIDE", "768"))
JPEG_QUALITY = 80
from llm_engine import FINAL_PREFIX  # noqa: E402  (llm_engine returns such results to Lala as is)
MAX_CLIPBOARD_CHARS = 8000
MAX_SELECTION_CHARS = 3000
MAX_OCR_CHARS = 4000

# Questions that genuinely need pixels (layout, colour, diagrams, images) rather than source files or OCR text
VISUAL_QUESTION_RE = re.compile(
    r"\b(?:image|picture|photo|diagram|chart|graph|plot|colou?r|layout|design|looks? like|appearance|"
    r"icon|align(?:ed|ment)?|spacing|screenshot|draw(?:ing)?|video|face|meme|thumbnail|avatar|"
    r"describe (?:what'?s|the)|what (?:is this|am i looking at|do you see|'?s on (?:my |the )?screen))\b",
    re.I,
)
TEXT_CODE_QUESTION_RE = re.compile(
    r"\b(?:error|exception|traceback|stack ?trace|bug|crash|fail(?:ed|ing|s)?|warning|compile|syntax|"
    r"code|function|method|class|variable|line \d+|file|diff|fix|refactor|explain (?:this|the) (?:code|error|file|method|function)|"
    r"null ?(?:pointer|reference)|typeerror|valueerror|keyerror|import|terminal|output|log|what does (?:this|it) say)\b",
    re.I,
)


def is_visual_question(question: str) -> bool:
    """True when the question needs the vision model (images, layout, general screen description) rather than
    crisp source code or CPU OCR text."""
    q = (question or "").strip()
    if not q:
        return True
    if TEXT_CODE_QUESTION_RE.search(q) and not re.search(
        r"\b(?:image|picture|photo|diagram|chart|graph|colou?r|layout|align(?:ed|ment)?|looks? like)\b", q, re.I
    ):
        return False
    if VISUAL_QUESTION_RE.search(q):
        return True
    return True


def ocr_image(img, run=None, max_chars: int = MAX_OCR_CHARS) -> str | None:
    """Fast local CPU OCR via `tesseract` on a cropped window image (zero VRAM swap). Returns None if tesseract is
    not installed or yields no usable text."""
    if img is None:
        return None
    if run is None and not shutil.which("tesseract"):
        return None
    buf = io.BytesIO()
    img.convert("L").save(buf, format="PNG")
    png_bytes = buf.getvalue()
    try:
        if run is not None:
            text = run(["tesseract", "stdin", "stdout", "--psm", "6"], png_bytes)
        else:
            proc = subprocess.run(
                ["tesseract", "stdin", "stdout", "--psm", "6"],
                input=png_bytes, capture_output=True, timeout=4.0, shell=False,
            )
            if proc.returncode != 0:
                return None
            text = proc.stdout.decode("utf-8", errors="replace")
    except Exception:
        return None
    cleaned = re.sub(r"\n{3,}", "\n\n", (text or "").replace("\x0c", "").strip())
    if len(cleaned) < 12:
        return None
    if len(cleaned) > max_chars:
        cleaned = cleaned[:max_chars].rstrip() + "\n…[truncated]"
    return cleaned


def _jpeg(img, max_side: int = None):
    side = max_side or MAX_SIDE
    img = img.copy()
    img.thumbnail((side, side))
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=JPEG_QUALITY)
    return base64.b64encode(buf.getvalue()).decode()


def plan_look(windows, screens):
    """What to photograph, decided in code: {"monitor": box or None (everything), "close_up": box or None}.
    `windows`: the app windows, the one in front first (ui.desktop_windows.Shown); `screens`: the monitors as
    (left, top, right, bottom).

    Only the monitor with the window in front is photographed: two monitors side by side shrunk into one picture
    leave the text on both too small to read. And when that window fills less than 60% of its monitor, it is
    photographed again on its own, so its text is larger for the model."""
    if not windows:
        return {"monitor": screens[0] if len(screens) == 1 else None, "close_up": None}
    r = windows[0].rect
    cx, cy = (r.left + r.right) / 2, (r.top + r.bottom) / 2
    monitor = next((m for m in screens if m[0] <= cx < m[2] and m[1] <= cy < m[3]), screens[0] if screens else None)
    if not monitor:
        return {"monitor": None, "close_up": None}
    box = (max(r.left, monitor[0]), max(r.top, monitor[1]), min(r.right, monitor[2]), min(r.bottom, monitor[3]))
    area = max(0, box[2] - box[0]) * max(0, box[3] - box[1])
    whole = (monitor[2] - monitor[0]) * (monitor[3] - monitor[1])
    small = 200 * 150 <= area < 0.6 * whole
    return {"monitor": monitor, "close_up": box if small else None}


def _name(w):
    title = " ".join((w.title or "").split())[:90]
    app = (w.app or "").split(".")[-1]
    return f'"{title}" ({app})' if title and app else f'"{title}"' if title else app or "an untitled window"


def look_prompt(question, windows, plan):
    """What the picture model is told along with the picture(s): the question, and the facts about the screen that
    are known for certain (which window is in front, what else is open), so it doesn't have to guess them."""
    lines = [f"This is a screenshot of Lala's computer screen. Lala asks: {question}"]
    if windows:
        lines.append(f"The window in front, the one Lala is using, is {_name(windows[0])}. "
                     "Unless Lala asks about something else, the question is about that window.")
        if len(windows) > 1:
            lines.append("Also open behind it: " + ", ".join(_name(w) for w in windows[1:5]) + ".")
        if plan.get("close_up"):
            lines.append("The first picture is the whole screen; the second is a close-up of the window in front. "
                         "Read text from the close-up.")
    lines.append("A small animated girl or a glowing orb on the screen is Aria, Lala's assistant: that is you, "
                 "not part of what Lala is looking at. Don't describe her.")
    lines.append("Answer Lala directly, in one to three short spoken sentences, like a friend looking over their "
                 "shoulder. Say only what you can actually see; if something is too small to read, say so instead "
                 "of guessing. Quote exact error messages or text when that's what they ask about. No markdown.")
    return "\n".join(lines)


class ScreenEngine:
    def __init__(self, clipboard=None, model: str = None):
        """clipboard: object with get_text() / set_text(text), or None for a direct Qt fallback."""
        self.model = model or VISION_MODEL
        self.clipboard = clipboard or _DirectClipboard()

    def _model_available(self) -> bool:
        if getattr(self, "_verified_model", None) == self.model:
            return True
        try:
            names = {m.model for m in ollama.list().models}
        except Exception:
            return True  # let the chat call report the real error
        want = self.model if ":" in self.model else self.model + ":latest"
        ok = want in names
        if ok:
            self._verified_model = self.model
        return ok

    def read_selection(self) -> str:
        """Currently highlighted text in X11 primary selection (even without Ctrl+C), or '' when empty/unavailable."""
        fn = getattr(self.clipboard, "get_selection", None)
        if not fn:
            return ""
        try:
            text = (fn() or "").strip()
        except Exception:
            return ""
        if len(text) > MAX_SELECTION_CHARS:
            text = text[:MAX_SELECTION_CHARS] + "\n…[truncated]"
        return text

    def read_active_code(self, roots=None) -> str:
        """Read the real source file + git diff + highlighted selection for an open VS Code / IntelliJ / Rider window."""
        windows, _ = self._desktop()
        if not windows:
            return "No active code editor window detected."
        front = windows[0]
        from Engines.AppContext import format_active_code, read_active_code_context
        sel = self.read_selection()
        ctx = read_active_code_context(front.app, front.title, roots=roots, selection=sel)
        if not ctx:
            return f'Could not locate an open source file for "{front.title}" inside your allowed project folders.'
        return format_active_code(ctx)

    def read_screen_text(self, question: str = "", *, roots=None, ocr_run=None) -> str:
        """Fast, zero-VRAM-swap reading of the front app: real file + diff for IDEs, or X11 selection + CPU OCR
        (when `tesseract` is installed) for browsers, terminals, PDFs and error dialogs."""
        windows, screens = self._desktop()
        sel = self.read_selection()
        if windows:
            front = windows[0]
            from Engines.AppContext import format_active_code, read_active_code_context
            code_ctx = read_active_code_context(front.app, front.title, roots=roots, selection=sel)
            if code_ctx:
                return format_active_code(code_ctx)
            plan = plan_look(windows, screens)
            box = plan["close_up"] or plan["monitor"]
            ocr_text = None
            try:
                if ocr_run is not None or shutil.which("tesseract"):
                    ocr_text = ocr_image(self.grab(box), run=ocr_run)
            except Exception:
                ocr_text = None
            parts = [f'Front window: {_name(front)}']
            if sel:
                parts.append(f"Highlighted selection:\n{sel}")
            if ocr_text:
                parts.append(f"Visible window text (OCR):\n{ocr_text}")
            if sel or ocr_text:
                return "\n\n".join(parts)
            return (f'No highlighted text or local OCR available for {_name(front)} '
                    '(install `tesseract-ocr` for fast CPU text reading, or use look_at_screen).')
        if sel:
            return f"Highlighted selection:\n{sel}"
        return "No active window text or selection available."

    def look_at_screen(self, question: str = "Describe what's on the screen.", *, roots=None, ocr_run=None):
        windows, screens = self._desktop()
        sel = self.read_selection()
        # Fast path for code/error/text questions: answer through the main 30B LLM without swapping VRAM
        if windows and not is_visual_question(question):
            front = windows[0]
            from Engines.AppContext import format_active_code, read_active_code_context
            code_ctx = read_active_code_context(front.app, front.title, roots=roots, selection=sel)
            if code_ctx:
                return format_active_code(code_ctx)
            if ocr_run is not None or shutil.which("tesseract"):
                plan_fast = plan_look(windows, screens)
                box = plan_fast["close_up"] or plan_fast["monitor"]
                try:
                    ocr_text = ocr_image(self.grab(box), run=ocr_run)
                except Exception:
                    ocr_text = None
                if ocr_text:
                    parts = [f"Front window: {_name(front)}"]
                    if sel:
                        parts.append(f"Highlighted selection:\n{sel}")
                    parts.append(f"Visible window text (OCR):\n{ocr_text}")
                    return "\n\n".join(parts)

        if not self._model_available():
            return (f"I can't see the screen yet: the vision model '{self.model}' isn't installed. "
                    f"Run: ollama pull {self.model}")
        plan = plan_look(windows, screens)
        try:
            if plan["close_up"]:
                encoded = [_jpeg(self.grab(plan["monitor"]), OVERVIEW_MAX_SIDE),
                           _jpeg(self.grab(plan["close_up"]), MAX_SIDE)]
            else:
                encoded = [_jpeg(self.grab(plan["monitor"]), MAX_SIDE)]
        except Exception as e:
            return f"Couldn't take a screenshot: {e}"
        try:
            from llm_engine import vision_chat
            prompt = look_prompt(question, windows, plan)
            if sel:
                prompt += f"\nText currently highlighted by Lala:\n{sel[:600]}"
            response = vision_chat(self.model, [{"role": "user", "content": prompt,
                                                 "images": encoded}])
            answer = response["message"]["content"].strip()
        except Exception as e:
            return f"Screen analysis failed: {e}"
        return FINAL_PREFIX + answer

    def _desktop(self):
        """(the app windows, front first; the monitors): what is known for certain about the screen, read from
        the window manager and not guessed from the picture. Both empty when that can't be read."""
        try:
            from ui import desktop_windows
            return desktop_windows.shown_windows(own_pid=os.getpid()), desktop_windows.monitors()
        except Exception:
            return [], []

    @staticmethod
    def grab(box=None):
        """A screenshot of `box` (left, top, right, bottom), or of everything."""
        return ImageGrab.grab(bbox=box) if box else ImageGrab.grab()

    def read_clipboard(self):
        try:
            text = self.clipboard.get_text() or ""
        except Exception as e:
            return f"Couldn't read the clipboard: {e}"
        if not text.strip():
            return "The clipboard is empty (or holds something that isn't text)."
        if len(text) > MAX_CLIPBOARD_CHARS:
            text = text[:MAX_CLIPBOARD_CHARS] + "\n…[truncated]"
        return f"Clipboard contents:\n{text}"

    def copy_to_clipboard(self, text: str):
        try:
            self.clipboard.set_text(text)
            return "Copied to your clipboard."
        except Exception as e:
            return f"Couldn't write to the clipboard: {e}"


class _DirectClipboard:
    """Fallback for --no-ui mode: a Qt app on the calling thread. Reading works;
    copied text only stays available while Aria is running."""

    _lock = threading.Lock()

    def _cb(self):
        from PySide6.QtGui import QGuiApplication
        app = QGuiApplication.instance() or QGuiApplication([])
        return app.clipboard()

    def get_text(self):
        with self._lock:
            return self._cb().text()

    def get_selection(self):
        from PySide6.QtGui import QClipboard
        with self._lock:
            cb = self._cb()
            return cb.text(QClipboard.Selection) if cb.supportsSelection() else ""

    def set_text(self, text):
        with self._lock:
            self._cb().setText(text)
