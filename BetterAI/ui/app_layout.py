"""
The overlay's side of reading the front app's layout (tools/app_layout.py does the reading, under the system
Python). Never blocks the caller: request() hands the scan to a worker thread, latest() returns the last answer.
A helper that dies is started again at most once a minute; without the system Python or AT-SPI there's simply never
a layout (she keeps sitting on window tops).
"""
import json
import os
import subprocess
import threading
import time

HELPER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "app_layout.py")
SYSTEM_PYTHON = "/usr/bin/python3"
ANSWER_WITHIN_S = 2.0       # a scan that takes longer counts as no layout
RESTART_EVERY_S = 60.0


class AppLayout:
    def __init__(self, python=SYSTEM_PYTHON, helper=HELPER, spawn=None):
        self._python, self._helper = python, helper
        self._spawn = spawn                     # (None: subprocess.Popen, looked up when it's needed)
        self._proc = None
        self._started_at = None
        self._want = None                       # (pid, rect) waiting to be scanned
        self._latest = None
        self._cv = threading.Condition()
        self._closed = False
        threading.Thread(target=self._run, daemon=True, name="app-layout").start()

    def request(self, pid, rect):
        """Scan this window (pid, (x, y, w, h)) soon; a newer request replaces one still waiting."""
        with self._cv:
            self._want = (int(pid), tuple(int(v) for v in rect))
            self._cv.notify()

    def latest(self):
        """(pid, rect, elements, monotonic time) of the last good scan, or None."""
        with self._cv:
            return self._latest

    def close(self):
        with self._cv:
            self._closed = True
            self._cv.notify()
        self._stop()

    def _stop(self):
        proc, self._proc = self._proc, None
        if proc is not None:
            try:
                proc.kill()
                proc.wait(timeout=1)            # (no zombie left behind)
            except Exception:
                pass

    def _start(self):
        now = time.monotonic()
        if self._started_at is not None and now - self._started_at < RESTART_EVERY_S:
            return None
        self._started_at = now
        spawn = self._spawn or subprocess.Popen
        try:
            proc = spawn([self._python, "-I", self._helper], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, text=True, bufsize=1)
        except (OSError, ValueError):
            return None
        if proc is None or not hasattr(proc, "stdin"):
            return None                         # (the test sandbox records launches instead of running them)
        self._proc = proc
        return proc

    def _ask(self, proc, pid, rect):
        """One scan, or None (no answer in time, or the helper went away)."""
        answer = []

        def read():
            try:
                answer.append(proc.stdout.readline())
            except Exception:
                pass
        try:
            proc.stdin.write(json.dumps({"pid": pid, "rect": list(rect)}) + "\n")
            proc.stdin.flush()
        except (OSError, ValueError):
            return None
        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        reader.join(ANSWER_WITHIN_S)
        if reader.is_alive() or not answer or not answer[0]:
            self._stop()                        # hung or gone: a new one next time (at most once a minute)
            return None
        try:
            data = json.loads(answer[0])
        except ValueError:
            return None
        if not data.get("ok") or not isinstance(data.get("elements"), list):
            return None
        return [e for e in data["elements"] if isinstance(e, dict)]

    def _run(self):
        while True:
            with self._cv:
                while not self._closed and self._want is None:
                    self._cv.wait()
                if self._closed:
                    return
                pid, rect = self._want
                self._want = None
            proc = self._proc if self._proc is not None and self._proc.poll() is None else self._start()
            if proc is None:
                continue
            elements = self._ask(proc, pid, rect)
            with self._cv:
                self._latest = (pid, rect, elements, time.monotonic()) if elements is not None else None
