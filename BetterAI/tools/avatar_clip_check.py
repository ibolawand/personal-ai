"""Headless hand/forearm-vs-body clip check: steps the avatar page through moods, gestures, clips, the walk, a mood
blend and floor/window sits; for each, measures the deepest hand/forearm intrusion with the last-step guard OFF and
ON. It reuses tools/avatar_look.py for the QWebEngine page and parses its window.ariaLog lines.

    .venv/bin/python tools/avatar_clip_check.py [--model FILE.vrm] [--size 1.3]
Outputs ~/.cache/aria/clip_check/report.txt, report.json and README.txt.
"""
import argparse, json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MOODS = ['curious', 'uncertain', 'focused', 'amused', 'happy', 'excited', 'sad', 'surprised',
         'angry', 'sleepy', 'shy', 'thinking']
GESTURES = ['wave', 'hop', 'stretch', 'think', 'curious']


def js_step(label, setup, frames=12, dt=1 / 30):
    # setup runs once; the same pose is measured guard off and guard on. No `|` in the script except JS `||`.
    return f"""(() => {{
      const A = window.aria;
      const sample = () => {{
        let m = 0, part = '', side = '', cap = '';
        for (let i = 0; i < {frames}; i++) {{
          A.advance({dt:.6f});
          const s = A.clipStats();
          if (s.max > m) {{ m = s.max; part = s.part; side = s.side; cap = s.capsule; }}
        }}
        return {{ cm: +(m * 100).toFixed(2), part, side, cap }};
      }};
      A.guard(false);
      {setup}
      const before = sample();
      A.guard(true);
      A.advance(0.16);
      const after = sample();
      (window.ariaLog ||= []).push({{ label: {json.dumps(label)}, before, after }});
    }})()"""


def build_steps():
    steps = []
    t = 6500
    def add(label, setup):
        nonlocal t
        steps.append((js_step(label, setup), t, ''))
        t += 700

    for mood in MOODS:
        add(f'stand:{mood}', f"A.act('stand'); A.setState('idle'); A.setEngaged(false); A.setBodyMood({json.dumps(mood)}, 1, 4, true); A.advance(0.7);")
    add('walk', "A.setBodyMood('', 0, 0, true); A.act('stand'); A.advance(0.4); A.act('trip:1');")
    for g in GESTURES:
        add(f'gesture:{g}', f"A.setBodyMood('', 0, 0, true); A.act('stand'); A.advance(0.4); A.act('{g}'); A.advance(0.4);")
    for mood in MOODS:
        add(f'floor:{mood}', f"A.setBodyMood('', 0, 0, true); A.act('stand'); A.advance(0.4); A.act('sit:1'); A.advance(2.6); A.setBodyMood({json.dumps(mood)}, 1, 4, true); A.advance(0.8);")
    for mood in ['sad', 'happy', 'shy', 'sleepy']:
        add(f'perch:{mood}', f"A.setBodyMood('', 0, 0, true); A.act('stand'); A.advance(0.4); A.act('perch'); A.advance(2.4); A.setBodyMood({json.dumps(mood)}, 1, 4, true); A.advance(0.8);")
    add('blend:sad>happy', "A.setBodyMood('', 0, 0, true); A.act('stand'); A.advance(0.4); A.setBodyMood('sad', 1, 4, true); A.advance(0.7); A.setBodyMood('happy', 1, 4, true);")
    return steps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--model', default=str(ROOT / 'ui/avatar/aria_new.vrm'))
    ap.add_argument('--size', default='1.3')
    args = ap.parse_args()
    out = Path.home() / '.cache/aria/clip_check'
    out.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix='aria-clip-')) / 'aria_new.vrm'
    shutil.copy2(args.model, tmp)
    cmd = [str(ROOT / '.venv/bin/python'), str(ROOT / 'tools/avatar_look.py'), str(out / 'frames'),
           '--model', str(tmp), '--seat', 'max', '--size', args.size]
    for js, ms, name in build_steps():
        cmd.append(f'{js}|{ms}|{name}')
    env = dict(os.environ, ARIA_LOOK_SNAPSHOT='1')
    proc = subprocess.run(cmd, cwd=ROOT, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    rows = []
    for line in proc.stdout.splitlines():
        m = re.match(r'log: (.*?) \| link ready', line)
        if not m:
            continue
        try:
            for item in json.loads(m.group(1)):
                if 'label' in item:
                    rows.append(item)
        except Exception:
            pass
    rows.sort(key=lambda r: r['label'])
    lines = ['label, before_cm, after_cm, part, capsule', '---']
    for r in rows:
        b, a = r['before'], r['after']
        lines.append(f"{r['label']:<20} {b['cm']:7.2f}  {a['cm']:7.2f}  {a['part']:<8} {a['cap']}")
    (out / 'report.txt').write_text('\n'.join(lines) + '\n')
    (out / 'report.json').write_text(json.dumps({'size': args.size, 'rows': rows, 'stdout_tail': proc.stdout[-2000:]}, indent=2) + '\n')
    worst = sorted(rows, key=lambda r: -r['before']['cm'])[:12]
    readme = ['Hand/forearm body-clip check (guard off = before, guard on = after)',
              f'model: {args.model}', f'size: {args.size}', '', 'worst before:']
    for r in worst:
        readme.append(f"  {r['label']:<20} {r['before']['cm']:6.2f} cm  -> {r['after']['cm']:6.2f} cm  ({r['before']['part']} {r['before']['cap']})")
    readme += ['', 'Body capsules were measured from the skinned Body mesh: chest/upperChest radius about 11 cm, belly 7.5 cm, hips 10.7 cm, head 11.9 cm, thighs 7.8 cm, calves 4.8 cm.',
               'The guard turns the upper arm outward, then bends the elbow if the forearm/hand is still inside; it runs after the clips, moods and IK every frame.',
               'Frames in frames/ (none unless the tool was given named steps); report.txt has every pose.',
               f'process exit: {proc.returncode}']
    (out / 'README.txt').write_text('\n'.join(readme) + '\n')
    print('\n'.join(lines))
    print(f'\nwrote {out}/report.txt, report.json, README.txt')
    return proc.returncode


if __name__ == '__main__':
    sys.exit(main())
