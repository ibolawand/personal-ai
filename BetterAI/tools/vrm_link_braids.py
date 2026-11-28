"""Link VRoid braid lobes (separate 2-bone chains, each hung from the head) into one spring chain per braid.

Each lobe k+1 starts where lobe k's second joint is. We hang lobe k+1's two joints from lobe k's second joint
(rest pose unchanged, so skin weights and inverse bind matrices stay valid) and replace the lobe springs with one
chain: L0.j1 -> L0.j2 -> L1.j2 -> ... -> Ln.j2 -> Ln.end.
usage: .venv/bin/python tools/vrm_link_braids.py IN.vrm OUT.vrm   (re-run after every VRoid re-export)
"""
import os, sys, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vrm_glb as glb

BRAIDS = [['10', '12', '07', '05', '04', '17', '18'],      # her left braid (x > 0), top to bottom
          ['14', '22', '20', '19', '21', '08', '15']]      # her right braid

def quat(m):
    r = m[:3, :3] / np.linalg.norm(m[:3, :3], axis=0)
    t = np.trace(r)
    if t > 0:
        s = np.sqrt(t + 1) * 2; return [(r[2,1]-r[1,2])/s, (r[0,2]-r[2,0])/s, (r[1,0]-r[0,1])/s, s/4]
    i = int(np.argmax(np.diag(r)))
    if i == 0:
        s = np.sqrt(1 + r[0,0] - r[1,1] - r[2,2]) * 2; return [s/4, (r[0,1]+r[1,0])/s, (r[0,2]+r[2,0])/s, (r[2,1]-r[1,2])/s]
    if i == 1:
        s = np.sqrt(1 + r[1,1] - r[0,0] - r[2,2]) * 2; return [(r[0,1]+r[1,0])/s, s/4, (r[1,2]+r[2,1])/s, (r[0,2]-r[2,0])/s]
    s = np.sqrt(1 + r[2,2] - r[0,0] - r[1,1]) * 2; return [(r[0,2]+r[2,0])/s, (r[1,2]+r[2,1])/s, s/4, (r[1,0]-r[0,1])/s]

def reweight(j, binb, braids, name):
    """Part of every lobe is weighted to the head (it hung from there). Once a lobe hangs lower in the chain, that part
    must follow the joint the lobe now hangs from, or it stays at the head and stretches into spikes: move each
    lobe's head weight onto the lobe's own top joint (which rides on the joint above)."""
    head = name['J_Bip_C_Head']
    for mesh in j['meshes']:
        seen = set()
        for prim in mesh['primitives']:
            a = prim['attributes']
            if 'JOINTS_0' not in a or (a['JOINTS_0'], a['WEIGHTS_0']) in seen:
                continue
            seen.add((a['JOINTS_0'], a['WEIGHTS_0']))
            skin = next(j['skins'][n['skin']]['joints'] for n in j['nodes'] if n.get('mesh') == j['meshes'].index(mesh))
            slot = {node: i for i, node in enumerate(skin)}
            if head not in slot:
                continue
            J = glb.acc(j, binb, a['JOINTS_0']); W = glb.acc(j, binb, a['WEIGHTS_0'])
            moved = 0
            for braid in braids:
                for k, lobe in braid:
                    if k == 0:
                        continue                      # the top lobe still hangs from the head
                    top = slot[name['J_Sec_Hair1_' + lobe]]
                    mine = {slot[name[f'J_Sec_Hair{x}_' + lobe]] for x in (1, 2)}
                    rows = np.where((np.isin(J, list(mine)) & (W > 0)).any(1))[0]
                    for r in rows:
                        for c in range(4):
                            if J[r, c] == slot[head] and W[r, c] > 0:
                                same = [d for d in range(4) if J[r, d] == top and d != c]
                                if same:
                                    W[r, same[0]] += W[r, c]; W[r, c] = 0
                                else:
                                    J[r, c] = top
                                moved += 1
            # Some braid vertices are weighted to the head alone. Give each the weights of a braid vertex it shares a
            # triangle with (repeat for vertices further in), or they stay put and stretch into spikes.
            braid_slots = [slot[name[f'J_Sec_Hair{x}_' + lobe]] for b in braids for _, lobe in b for x in (1, 2)]
            tris = np.vstack([glb.acc(j, binb, p['indices']).reshape(-1, 3) for p in mesh['primitives']
                              if p['attributes'].get('JOINTS_0') == a['JOINTS_0']])
            adopted = 0
            for _ in range(8):
                inb = (np.isin(J, braid_slots) & (W > 0)).any(1)
                head_only = (J[:, 0] == slot[head]) & (W[:, 0] > 0.999)
                mixed = tris[inb[tris].any(1) & head_only[tris].any(1)]
                if not len(mixed):
                    break
                for t in mixed:
                    src = next(v for v in t if inb[v])
                    for v in t:
                        if head_only[v] and not inb[v]:
                            J[v], W[v] = J[src], W[src]; adopted += 1
            write(j, binb, a['JOINTS_0'], J); write(j, binb, a['WEIGHTS_0'], W)
            print(f'{mesh["name"]}: moved {moved} head weights onto their lobes, {adopted} head-only vertices joined the braid')

def write(j, binb, i, arr):
    acc = j['accessors'][i]; bv = j['bufferViews'][acc['bufferView']]
    assert not bv.get('byteStride') or bv['byteStride'] == arr.dtype.itemsize * arr.shape[1]
    off = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    data = np.ascontiguousarray(arr).tobytes()
    binb[off:off + len(data)] = data

def main(src, dst):
    j, binb = glb.load(src)
    N = j['nodes']; W, parent = glb.worlds(j)
    name = {n['name']: i for i, n in enumerate(N)}
    sb = j['extensions']['VRMC_springBone']
    spring_of = {s['joints'][0]['node']: k for k, s in enumerate(sb['springs'])}

    def reparent(i, p):
        old = parent[i]
        N[old]['children'].remove(i)
        N[p].setdefault('children', []).append(i)
        parent[i] = p
        loc = np.linalg.inv(W[p]) @ W[i]
        N[i]['translation'] = [float(x) for x in loc[:3, 3]]
        N[i]['rotation'] = [float(x) for x in quat(loc)]
        N[i]['scale'] = [1.0, 1.0, 1.0]

    drop, new = set(), []
    for braid in BRAIDS:
        lobes = []
        for k in braid:
            j1 = name['J_Sec_Hair1_' + k]; j2 = name['J_Sec_Hair2_' + k]
            end = [c for c in N[j2].get('children', []) if N[c]['name'].endswith('_end')][0]
            lobes.append((j1, j2, end, spring_of[j1]))
        for (a1, a2, _, _), (b1, b2, _, _) in zip(lobes, lobes[1:]):
            gap = np.linalg.norm(W[a2][:3, 3] - W[b1][:3, 3])
            assert gap < 0.03, f'{N[b1]["name"]} is {gap:.3f} m from {N[a2]["name"]}'
            reparent(b2, a2)               # the lobe's lower joint continues the chain
            reparent(b1, a2)               # its top joint rides along (same place, keeps its skin weights)
        first = sb['springs'][lobes[0][3]]
        tmpl = {k: v for k, v in first['joints'][0].items() if k != 'node'}
        chain = [lobes[0][0]] + [l[1] for l in lobes] + [lobes[-1][2]]
        joints = [dict(tmpl, node=n) for n in chain[:-1]] + [{'node': chain[-1]}]
        groups = sorted({g for l in lobes for g in sb['springs'][l[3]].get('colliderGroups', [])})
        new.append({'name': 'Braid', 'joints': joints, 'colliderGroups': groups, 'center': first.get('center', 0)})
        drop |= {l[3] for l in lobes}
        print('braid', [N[n]['name'] for n in chain])
    sb['springs'] = [s for k, s in enumerate(sb['springs']) if k not in drop] + new
    reweight(j, binb, [list(enumerate(b)) for b in BRAIDS], name)

    # the rest pose must be exactly what it was (skin weights and bind matrices depend on it)
    W2, _ = glb.worlds(j)
    err = max(np.abs(W2[i] - W[i]).max() for i in W)
    print('max rest-pose change', err); assert err < 1e-5
    glb.save(dst, j, binb)

if __name__ == '__main__':
    main(*sys.argv[1:3])
