"""
aria_vision.py — Face Recognition using DB-backed profiles
===========================================================
All face data stored in aria_memory.db via AriaMemory.
No more separate model.yml / labels.pkl files.

Requires:
    pip install opencv-contrib-python
"""
import base64

import cv2
import numpy as np
import os
import threading
import time
from collections import Counter

import ollama
from llm_engine import vision_chat

from Engines.ScreenEngine import VISION_MODEL

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FACES_DIR    = os.path.join(PROJECT_ROOT, "aria_faces")
MODEL_PATH   = os.path.join(FACES_DIR, "model.yml")
CONFIDENCE_THRESHOLD = 75   # lower = stricter match
# Set CAMERA_INDEX in Engines/.env to force a camera; otherwise the first one that
# actually delivers frames is used. (On Linux a webcam usually shows up as two
# nodes: /dev/video0 = picture, /dev/video1 = metadata, which can't be read.)
CAMERA_INDEX = os.environ.get("CAMERA_INDEX")


def camera_on() -> bool:
    """The camera is off unless ARIA_CAMERA=1 is set in Engines/.env: then nothing opens it, so Aria never wakes
    because someone sat down, never greets or recognises a face, and takes no pictures for posture or mood."""
    return os.environ.get("ARIA_CAMERA", "0") == "1"
# DirectShow on Windows, V4L2 on Linux (CAP_ANY also tries the Orbbec backend,
# which is what prints "Camera index out of range")
if os.name == "nt":
    CAMERA_BACKEND = cv2.CAP_DSHOW
elif hasattr(cv2, "CAP_V4L2") and os.path.isdir("/sys/class/video4linux"):
    CAMERA_BACKEND = cv2.CAP_V4L2
else:
    CAMERA_BACKEND = cv2.CAP_ANY


def _candidate_indexes():
    idx = CAMERA_INDEX if CAMERA_INDEX not in (None, "") else os.environ.get("CAMERA_INDEX")
    if idx not in (None, ""):
        return [int(idx)]
    sysfs = "/sys/class/video4linux"
    if os.path.isdir(sysfs):
        found = sorted(int(d[5:]) for d in os.listdir(sysfs) if d.startswith("video") and d[5:].isdigit())
        if found:
            return found
    return [0, 1, 2]


def open_camera():
    """Return (cap, index) for the first camera that gives a real frame, or (None, None)."""
    for idx in _candidate_indexes():
        cap = cv2.VideoCapture(idx, CAMERA_BACKEND)
        if cap.isOpened():
            for _ in range(5):              # first frames can be empty while it warms up
                ok, _frame = cap.read()
                if ok:
                    return cap, idx
                time.sleep(0.1)
        cap.release()
    return None, None

# How many consecutive frames must agree before we fire a callback
RECOGNITION_CONFIRM_FRAMES = 8
# Seconds without any face before we decide the person left. The face detector loses
# you whenever you look down at the keyboard, so this must be generous.
GONE_AFTER_SECONDS = 20
DETECT_WIDTH = 320          # faces are looked for in a picture this wide: a face at the desk is big, and the full
                            # picture at 94 sizes took 81 ms on up to 16 threads, 5x a second, slowing her replies
cv2.setNumThreads(2)        # OpenCV's pool otherwise takes every core the language model needs


class AriaVision:
    def __init__(self, on_known_user, on_unknown_user, on_user_gone, memory, is_user_known=False):
        self.on_known_user   = on_known_user
        self.on_unknown_user = on_unknown_user
        self.on_user_gone    = on_user_gone
        self.memory          = memory
        self._present        = False
        self._running        = False
        self._thread         = None
        self._current_user   = None
        self._frame          = None          # latest frame from the loop, shared with snapshot()
        self._frame_lock     = threading.Lock()
        self._camera_index   = None
        self._camera_missing = False         # opening it was tried and found nothing (Health tells this apart)
        self._last_face_at   = 0.0
        self._unknown_fired  = False
        self.on_face_sample  = None          # fn(width_share, centre_y_share) per frame with a face (posture)
        self.on_face_at      = None          # fn(centre_x_share, centre_y_share, width_share): where the face is
        # Whether the camera may be on right now (main.py: the Camera setting, and only after school). While it
        # returns False the camera is released (its light goes off) and nothing is looked at.
        self.allowed         = camera_on

        os.makedirs(FACES_DIR, exist_ok=True)

        self._detector   = cv2.CascadeClassifier(
            cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        )
        self._recogniser = cv2.face.LBPHFaceRecognizer_create()
        self._trained    = False
        self._label_map  = {}

        self._load_model()

    # ── Model ─────────────────────────────────────────────────────────────────

    def _load_model(self):
        profiles = self.memory.get_face_profiles()
        if not profiles:
            print("[Vision] No face profiles in DB yet — run learn_face() first")
            return

        self._label_map = profiles

        all_faces  = []
        all_labels = []

        for label_id, name in profiles.items():
            profile    = self.memory.get_face_profile_by_name(name)
            sample_dir = profile[1] if profile else os.path.join(FACES_DIR, name)
            if not os.path.exists(sample_dir):
                print(f"[Vision] ⚠  Sample dir missing for {name}: {sample_dir}")
                continue
            for fname in os.listdir(sample_dir):
                img_path = os.path.join(sample_dir, fname)
                img      = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)
                if img is not None:
                    all_faces.append(cv2.resize(img, (200, 200)))
                    all_labels.append(label_id)

        if all_faces:
            self._recogniser.train(all_faces, np.array(all_labels, dtype=np.int32))
            self._trained = True
            print(f"[Vision] Loaded {len(profiles)} profile(s): {list(profiles.values())}")
        else:
            print("[Vision] ⚠  No sample images found — re-run learn_face()")

    def _save_model(self):
        os.makedirs(FACES_DIR, exist_ok=True)
        self._recogniser.write(MODEL_PATH)

    # ── Learning ──────────────────────────────────────────────────────────────

    def learn_face(self, name: str, samples: int = 40, show_window: bool = False, timeout: float = 45):
        """Takes `samples` face pictures and trains the recogniser. Returns how many were taken.
        show_window: an OpenCV preview, only for vision/setupface.py — inside Aria it would mix OpenCV's Qt with
        the overlay's Qt. Gives up after `timeout` seconds (nobody in front of the camera)."""
        print(f"\n[Vision] Learning face for '{name}'")

        existing = self.memory.get_face_profile_by_name(name)
        if existing:
            label_id   = existing[0]
            sample_dir = existing[1]
        else:
            label_id   = self.memory.get_next_label_id()
            sample_dir = os.path.join(FACES_DIR, name)

        os.makedirs(sample_dir, exist_ok=True)

        # Only one process/thread can hold the webcam, so pause the background loop
        was_running = self._running
        if was_running:
            self.stop()
            if self._thread:
                self._thread.join(timeout=3)

        cap, _ = open_camera()
        if cap is None:
            print("[Vision] ⚠  No working camera found — can't learn a face")
            if was_running:
                self.start()
            return 0
        count = 0
        started = time.time()

        while count < samples and time.time() - started < timeout:
            ret, frame = cap.read()
            if not ret:
                time.sleep(0.1)
                continue

            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            gray = cv2.equalizeHist(gray)

            dets = self._detector.detectMultiScale(
                gray, scaleFactor=1.03, minNeighbors=2, minSize=(30, 30)
            )

            if show_window:
                for (x, y, w, h) in dets:
                    cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
                cv2.putText(frame, f"Samples: {count}/{samples}", (10, 30),
                            cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 0), 2)
                cv2.imshow("Learning face - press Q to cancel", frame)
                if cv2.waitKey(1) & 0xFF == ord('q'):
                    break
            if len(dets) > 1:
                dets = [max(dets, key=lambda d: d[2])]      # only the person at the desk, not someone behind

            for (x, y, w, h) in dets:
                face     = cv2.resize(gray[y:y + h, x:x + w], (200, 200))
                img_path = os.path.join(sample_dir, f"{count:04d}.jpg")
                cv2.imwrite(img_path, face)
                count   += 1
                print(f"  Sample {count}/{samples} captured ✓")
                if count >= samples:
                    break

            time.sleep(0.05)

        cap.release()
        if show_window:
            cv2.destroyAllWindows()
        if count < 10:
            print(f"[Vision] Only {count} face samples, not saving '{name}'")
            if was_running:
                self.start()
            return count
        self.memory.save_face_profile(name, label_id, sample_dir)
        self._label_map[label_id] = name
        self._load_model()
        print(f"\n[Vision] ✅ Face '{name}' saved with {count} samples")
        if was_running:
            self.start()
        return count

    def forget_face(self, name: str):
        profile = self.memory.delete_face_profile(name)
        if profile:
            sample_dir = profile[1]
            if os.path.exists(sample_dir):
                import shutil
                shutil.rmtree(sample_dir)
                print(f"[Vision] Deleted samples for '{name}'")
        self._label_map = self.memory.get_face_profiles()
        self._load_model()
        print(f"[Vision] Profile '{name}' removed")

    def list_known_faces(self) -> list:
        return list(self.memory.get_face_profiles().values())

    # ── Detection Loop ────────────────────────────────────────────────────────

    def start(self):
        if self._running:
            return
        # Let a previous loop finish releasing the camera before reopening it
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2)
        self._running = True
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()
        print("👁  Vision started")

    def stop(self):
        self._running = False

    def _may_look(self) -> bool:
        try:
            return bool(self.allowed())
        except Exception as e:
            print(f"[Vision] allowed check failed: {e}")
            return False

    def _pause(self, cap):
        """Not allowed now (setting off, or school): let go of the camera and forget who is here, quietly."""
        if cap is not None:
            cap.release()
            print("[Vision] Camera off (not allowed right now)")
        self._camera_index = None
        self._present = False
        self._current_user = None
        with self._frame_lock:
            self._frame = None

    def _loop(self):
        cap = None
        failed_reads = 0
        consecutive_full    = 0
        CONFIRM_PRESENT     = 4
        recent_results = []         # rolling buffer of recent recognition results for stability
        missing_logged = False

        while self._running:
            if not self._may_look():
                if cap is not None or self._camera_index is not None:
                    self._pause(cap)
                    cap = None
                    consecutive_full = 0
                    recent_results.clear()
                time.sleep(15)
                continue
            if cap is None:
                cap, idx = open_camera()
                if cap is None:
                    self._camera_missing = True
                    if not missing_logged:
                        print("⚠  No working camera found — trying again in a minute "
                              "(set CAMERA_INDEX in Engines/.env if you have one)")
                        missing_logged = True
                    time.sleep(60)
                    continue
                missing_logged = False
                self._camera_missing = False
                self._camera_index = idx
                print(f"👁  Using camera {idx}")
            ret, frame = cap.read()
            if not ret:
                failed_reads += 1
                if failed_reads >= 10:          # camera unplugged / grabbed by another app
                    print("[Vision] ⚠  Camera stopped giving frames — reconnecting")
                    cap.release()
                    time.sleep(2)
                    cap = None
                    self._camera_index = None
                    failed_reads = 0
                time.sleep(0.5)
                continue
            failed_reads = 0
            with self._frame_lock:
                self._frame = frame

            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            dets = self._faces(gray)

            if len(dets) > 0:
                self._last_face_at = time.time()   # any face counts as still here (looking down loses it)
                if self.on_face_sample:
                    fx, fy, fw, fh = max(dets, key=lambda d: d[2])     # the biggest face is the one at the desk
                    try:
                        self.on_face_sample(fw / frame.shape[1], (fy + fh / 2) / frame.shape[0])
                    except Exception as e:
                        print(f"[Vision] face sample: {e}")
                if self.on_face_at:
                    fx, fy, fw, fh = max(dets, key=lambda d: d[2])
                    try:
                        self.on_face_at((fx + fw / 2) / frame.shape[1], (fy + fh / 2) / frame.shape[0],
                                        fw / frame.shape[1])
                    except Exception as e:
                        print(f"[Vision] face position: {e}")
                consecutive_full  += 1

                if consecutive_full >= CONFIRM_PRESENT:
                    self._face_seen(time.time())
                    x, y, w, h = max(dets, key=lambda d: d[2])
                    face = cv2.resize(gray[y:y + h, x:x + w], (200, 200))
                    name = self._recognise(face)

                    # Add to rolling buffer
                    recent_results.append(name)
                    if len(recent_results) > RECOGNITION_CONFIRM_FRAMES:
                        recent_results.pop(0)

                    # Only fire callback when buffer is full and majority agree
                    if len(recent_results) == RECOGNITION_CONFIRM_FRAMES:
                        counts  = Counter(recent_results)
                        top_name, top_count = counts.most_common(1)[0]

                        # Need 75% agreement to be confident
                        if top_count >= RECOGNITION_CONFIRM_FRAMES * 0.75:
                            self._recognised(top_name)

            else:
                consecutive_full   = 0
                recent_results.clear()  # reset buffer when face disappears
                self._no_face(time.time())

            time.sleep(0.2)

        if cap is not None:
            cap.release()
        with self._frame_lock:
            self._frame = None

    # ── presence and recognition (kept apart: someone can be here without being recognised) ──
    # Before, presence was only set when a NAME was recognised, so with no face learned the camera never reported
    # anyone: Aria never started conversations, focus never paused, and "what's your name?" never came.

    def _face_seen(self, now):
        """A face has been in view for a moment: someone is at the desk."""
        self._last_face_at = now
        if not self._present:
            self._present = True
            self._unknown_fired = False

    def _faces(self, gray):
        """Faces in a grey frame, as (x, y, w, h) in its own pixels, found on a small copy (2 ms instead of 81)."""
        h, w = gray.shape[:2]
        k = DETECT_WIDTH / w if w > DETECT_WIDTH else 1.0
        small = cv2.resize(gray, (round(w * k), round(h * k)), interpolation=cv2.INTER_AREA) if k < 1 else gray
        found = self._detector.detectMultiScale(small, scaleFactor=1.1, minNeighbors=4, minSize=(24, 24))
        return [tuple(int(round(v / k)) for v in d) for d in found]

    def _recognised(self, top_name):
        """The last frames agree on who it is (a name) or that it's nobody known (None)."""
        if top_name:
            # A name sticks for the visit: with two learnt profiles of one person it flipped Lala/lawand every few
            # seconds, and each flip re-saved the name and counted as someone arriving.
            if self._current_user is None:
                self._current_user = top_name
                label_id = self._get_label_id(top_name)
                if label_id:
                    self.memory.record_face_seen(label_id)
                    self.memory.forget_like("User's name is%")
                    self.memory.save_memory(f"User's name is {top_name}")
                if self.on_known_user:
                    self.on_known_user(top_name)
        # A known person doesn't turn into a stranger because one recognition was shaky; and a stranger is
        # announced once per visit, not on every frame.
        elif self._current_user is None and not self._unknown_fired:
            self._unknown_fired = True
            if self.on_unknown_user:
                self.on_unknown_user()

    def _no_face(self, now):
        if self._present and now - self._last_face_at >= GONE_AFTER_SECONDS:
            self._present = False
            self._current_user = None
            if self.on_user_gone:
                self.on_user_gone()

    def snapshot(self):
        """Latest camera frame (BGR) or None. Reuses the running loop's camera instead of
        opening it a second time — Linux webcams can't be opened twice."""
        if not self._may_look():
            return None
        if self._running:
            for _ in range(10):
                with self._frame_lock:
                    if self._frame is not None:
                        return self._frame.copy()
                time.sleep(0.2)
            return None
        cap, _ = open_camera()
        if cap is None:
            return None
        ok, frame = cap.read()
        cap.release()
        return frame if ok else None

    def describe_current_frame(self) -> str:
        frame = self.snapshot()
        if frame is None:
            return "I can't access the camera right now."

        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        dets = self._detector.detectMultiScale(gray, scaleFactor=1.03, minNeighbors=2, minSize=(30, 30))

        recognized_name = None
        if len(dets) > 0 and self._trained:
            x, y, w, h  = max(dets, key=lambda d: d[2])
            face         = cv2.resize(gray[y:y + h, x:x + w], (200, 200))
            recognized_name = self._recognise(face)

        _, buffer   = cv2.imencode('.jpg', frame)
        img_base64  = base64.b64encode(buffer).decode('utf-8')

        try:
            response = vision_chat(
                VISION_MODEL,
                [{
                    "role": "user",
                    "content": "Describe what you see briefly. If there's a person, describe their appearance.",
                    "images": [img_base64]
                }]
            )
            description = response['message']['content']
        except Exception as e:
            return f"Vision error: {e}"

        if recognized_name:
            return f"I can see {recognized_name}. {description}"
        else:
            return f"I don't recognize who this is. {description}"

    def _recognise(self, face_gray) -> str | None:
        """Returns name if recognised with enough confidence, else None."""
        if not self._trained or not self._label_map:
            return None
        try:
            label, confidence = self._recogniser.predict(face_gray)
            if confidence < CONFIDENCE_THRESHOLD:
                return self._label_map.get(label)
            return None
        except Exception:
            return None

    def _get_label_id(self, name: str):
        for lid, n in self._label_map.items():
            if n == name:
                return lid
        return None

    @property
    def current_user(self):
        return self._current_user

    @property
    def is_present(self):
        return self._present