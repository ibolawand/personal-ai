"""Small helpers to read a .vrm (glb) and compute node world matrices."""
import json, struct, numpy as np

CT = {5126: np.float32, 5123: np.uint16, 5121: np.uint8, 5125: np.uint32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

def load(path):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    o = 20 + n
    bl = struct.unpack('<I', b[o:o + 4])[0]
    return j, bytearray(b[o + 8:o + 8 + bl])

def acc(j, binb, i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    dt = CT[a['componentType']]; k = NC[a['type']]
    off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride')
    isz = np.dtype(dt).itemsize * k
    if stride and stride != isz:
        raw = np.frombuffer(binb, np.uint8, count=stride * a['count'], offset=off).reshape(a['count'], stride)[:, :isz]
        return np.frombuffer(raw.tobytes(), dt).reshape(a['count'], k)
    return np.frombuffer(binb, dt, count=a['count'] * k, offset=off).reshape(a['count'], k).copy()

def qmat(q):
    x, y, z, w = q
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                     [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                     [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])

def local(nd):
    m = np.eye(4)
    s = np.array(nd.get('scale', [1, 1, 1]))
    m[:3, :3] = qmat(nd.get('rotation', [0, 0, 0, 1])) * s
    m[:3, 3] = nd.get('translation', [0, 0, 0])
    return m

def worlds(j):
    N = j['nodes']; parent = {}
    for i, nd in enumerate(N):
        for c in nd.get('children', []): parent[c] = i
    W = {}
    def w(i):
        if i not in W:
            W[i] = (w(parent[i]) if i in parent else np.eye(4)) @ local(N[i])
        return W[i]
    for i in range(len(N)): w(i)
    return W, parent

def save(path, j, binb):
    while len(binb) % 4: binb.append(0)
    j['buffers'][0]['byteLength'] = len(binb)
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb))
    out += struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(binb), b'BIN\x00') + bytes(binb)
    open(path, 'wb').write(out)
