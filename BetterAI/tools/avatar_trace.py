"""
Record Aria's avatar frame by frame for a fixed scripted session, to prove a refactor of ui/avatar/ changed nothing
she does. Her page runs with a seeded Math.random, a frozen Date and a stepped clock, its own frame loop off; every
frame the script moves her on 1/60 s and keeps window.aria.trace() (a hash of everything drawn). Two runs of the
same code give the same list; a refactor that only moves code must too.

    .venv/bin/python tools/avatar_trace.py OUT.json [--figure]       # record
    .venv/bin/python tools/avatar_trace.py --compare A.json B.json   # the first frame where they differ

The session (SCENARIO below) goes through her states and most of what she does: listening, thinking, speaking with
a voice timeline, gestures, typing, the pointer, the test card, props, walking, sitting, perching, hiding, being
carried, music and the piano, the focus desk, the umbrella and a trip across the screen.
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Before any of the page's code: one seeded random stream (re-seeded just before the session, as loading her model
# and clips uses it in whatever order they arrive), a fixed date, a clock the session steps, no frame loop.
PRELUDE = r"""
(() => {
  let s = 1;
  const next = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let x = Math.imul(s ^ s >>> 15, 1 | s);
                       x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
  // three.js's object ids draw from it too: they get their own stream, so the order objects are made in (which
  // file builds what first) doesn't shift her own random draws
  let u = 7;
  const ids = () => { u = (Math.imul(u, 1103515245) + 12345) >>> 0; return u / 4294967296; };
  Math.random = () => (new Error().stack || '').includes('generateUUID') ? ids() : next();
  window.__seed = n => { s = n; };
  const RealDate = Date, FIXED = new RealDate(2026, 10, 28, 16, 30, 0).getTime();
  window.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [FIXED])); }
    static now() { return FIXED; }
  };
  window.__now = 1000;
  performance.now = () => window.__now;
  window.requestAnimationFrame = () => 0;
})();
"""

SEG = "[[0,0.12,'aa',0.8,1],[0.12,0.25,'ih',0.5,0],[0.25,0.4,null,0,0],[0.4,0.6,'ou',0.7,1],[0.6,0.8,'ee',0.6,0],[0.8,1.1,'oh',0.9,1],[1.1,1.4,'aa',0.5,0]]"

# [frame, JavaScript] (a = window.aria); frames at 60 per second
SCENARIO = [
    (0, "a.setState('idle'); a.lookAt(0.2, 0.1); a.setRoom(500, 500); a.setBox(372, 440);"
        "a.setProps([{kind:'clock',caption:'tea in 2 min'},{kind:'note',caption:'call'}]);"
        "a.setTest({subject:'Maths', days:2})"),
    (60, "a.setPointer(60, 300, true)"), (90, "a.setPointer(20, 330, true)"), (200, "a.setPointer(null, null, false)"),
    (240, "a.wave()"),
    (420, "a.setState('listening')"),
    *[(f, f"a.setLevel({0.25 if (f // 20) % 2 else 0.0}, 0)") for f in range(430, 700, 20)],
    (700, "a.setState('thinking'); a.setLevel(0, 0)"),
    (900, f"a.setState('speaking'); a.setLevel(0, 0.5); a.setSpeech({SEG}); a.setBodyMood('happy', 0.8, 4);"
          "a.setSpeechGesture('explain')"),
    (1000, f"a.setSpeech({SEG})"),
    (1150, "a.setState('idle'); a.setLevel(0, 0); a.react('noteSaved'); a.emote('curious')"),
    (1250, "a.act('showCard')"),
    (1600, "a.setTyping(true)"), *[(f, "a.typed()") for f in range(1610, 1720, 6)], (1900, "a.setTyping(false)"),
    (2000, "a.act('stroll:1')"),
    (2300, "a.act('sit:1')"), (2700, "a.act('stand')"),
    (2900, "a.setSeats([{x: 40, half: 160, y: -260, id: 7, corners: []}], 0); a.act('perch')"),
    (3400, "a.act('hopDown')"),
    (3700, "a.setHideouts([{id: 8, x: -170, out: -1}]); a.act('hide')"),
    (4300, "a.unhide()"),
    (4400, "a.carried(10, 10)"), (4440, "a.carried(30, -20)"), (4500, "a.carried(null, null)"),
    *[(f, "a.setBeat(118, 0.3, 0.9)") for f in range(4600, 5300, 60)], (4620, "a.setPiano(true)"),
    (5300, "a.setPiano(false); a.setBeat(0, 0, 0)"),
    (6200, "a.setFocus('work')"), (6700, "a.setFocus('break')"), (6900, "a.setFocus('off')"),
    (7050, "a.setRain(true); a.act('umbrella')"),
    (7600, "a.tapped(); a.startle(1)"),
    (7700, "a.act('dance')"),
    (8200, "a.act('trip:-1')"),
]
FRAMES = 8800


def record(out, figure=False):
    from PySide6.QtCore import Qt, QTimer
    from PySide6.QtWebEngineCore import QWebEngineScript
    from PySide6.QtWidgets import QApplication, QWidget
    from ui import avatar_view
    app = QApplication(sys.argv[:1])
    win = QWidget(None, Qt.FramelessWindowHint | Qt.Tool)
    win.setStyleSheet("background: #4a5568")
    view = avatar_view.make_view(win, "" if figure else (avatar_view.avatar_path() or ""))
    script = QWebEngineScript()
    script.setName("trace-prelude")
    script.setSourceCode(PRELUDE)
    script.setInjectionPoint(QWebEngineScript.DocumentCreation)
    script.setWorldId(QWebEngineScript.MainWorld)
    view.page().scripts().insert(script)
    view.load(view.page().requestedUrl())          # load again, with the prelude in place
    w, h = 372, 440
    win.setGeometry(40, 40, w, h)
    view.setGeometry(0, 0, w, h)
    view.show()
    win.show()
    result, started = {}, time.monotonic()
    plan = json.dumps(sorted([[f, js] for f, js in SCENARIO], key=lambda s: s[0]))   # (stable: same-frame order kept)

    def run():
        js = f"""(() => {{
          const a = window.aria, plan = {plan}, hashes = [], states = [];
          window.__seed(12345);
          let k = 0;
          for (let f = 0; f < {FRAMES}; f++) {{
            while (k < plan.length && plan[k][0] === f) {{ new Function('a', plan[k][1])(a); k++; }}
            window.__now += 1000 / 60;
            a.advance(1 / 60);
            hashes.push(a.trace());
            if (f % 60 === 0) states.push(a.debug());
          }}
          return JSON.stringify({{ model: window.ariaModel || 'figure', hashes, states }});
        }})()"""
        view.page().runJavaScript(js, done)

    def done(text):
        result.update(json.loads(text or "{}"))
        app.quit()

    def wait():
        def check(text):
            status = json.loads(text) if text else None
            if status and status[0]:
                QTimer.singleShot(500, run)
            elif time.monotonic() - started > 60:
                print("the page never got ready:", status)
                app.quit()
            else:
                QTimer.singleShot(200, wait)
        view.page().runJavaScript("JSON.stringify([window.ariaStatus === 'ready' && !!window.aria && (window.ariaModel !== 'loaded' "
                                  "|| !!window.aria.clipTiming('walk')), String(window.ariaStatus), "
                                  "String(window.ariaModel), String(location.href).slice(-60)])", check)
    QTimer.singleShot(500, wait)
    app.exec()
    if not result.get("hashes"):
        return 1
    with open(out, "w") as f:
        json.dump(result, f)
    print(f"{len(result['hashes'])} frames ({result['model']}) -> {out}")
    return 0


def compare(a, b):
    A, B = (json.load(open(p)) for p in (a, b))
    for i, (x, y) in enumerate(zip(A["hashes"], B["hashes"])):
        if x != y:
            at = max(f for f, _ in SCENARIO if f <= i)
            print(f"differ from frame {i} ({i / 60:.2f} s), after the step at frame {at}: "
                  f"{next(js for f, js in SCENARIO if f == at)[:90]}")
            return 1
    if len(A["hashes"]) != len(B["hashes"]):
        print("same frames, different lengths")
        return 1
    print(f"identical: {len(A['hashes'])} frames")
    return 0


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["--compare"]:
        sys.exit(compare(*args[1:3]))
    if not args:
        print(__doc__)
        sys.exit(2)
    sys.exit(record(args[0], figure="--figure" in args))
