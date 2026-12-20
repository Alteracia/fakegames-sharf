"""Build local motion tracks from Ohio State ACCAD and CMU BVH recordings."""
from pathlib import Path
import json
import argparse
import hashlib
import struct
import zipfile

import numpy as np
from scipy.spatial.transform import Rotation as R
from scipy.ndimage import gaussian_filter1d

BASE = Path(__file__).resolve().parents[1]
ARCHIVE = BASE / '.work/Male1_bvh.zip'
MODEL = BASE / 'boy-updated/boy character 3d model.glb'


def load_bvh(key, cmu=False):
    if cmu:
        name = key + '.bvh'
        raw = (BASE / '.work' / name).read_bytes()
    else:
        with zipfile.ZipFile(ARCHIVE) as z:
            name = next(n for n in z.namelist() if f'_{key}_' in n)
            raw = z.read(name)
    header, data = raw.decode().replace('\r', '').split('MOTION')
    assert header.count('ROOT') == 1
    _, period, samples = data.strip().split('\n', 2)
    dt = float(period.split(':')[1])
    rows = np.array([np.fromstring(line, sep=' ') for line in samples.splitlines() if line.strip()])
    pos, rot, parents = {}, {}, []
    offset = 0
    for line in header.splitlines():
        words = line.split()
        if not words:
            continue
        if words[0] in ('ROOT', 'JOINT', 'End'):
            joint = words[1] if words[0] != 'End' else parents[-1] + '_End'
        if words[0] == '{':
            parents.append(joint)
        elif words[0] == '}':
            parents.pop()
        elif words[0] == 'OFFSET':
            delta = np.array(words[1:], float)
            if len(parents)>1:
                parent = parents[-2]
                pos[joint] = pos[parent] + rot[parent].apply(delta)
        elif words[0] == 'CHANNELS':
            if words[1] == '6':
                pos[joint] = rows[:, :3]
                offset += 3
            order = ''.join(w[0] for w in words[-3:])
            local = R.from_euler(order, rows[:, offset:offset+3], degrees=True)
            rot[joint] = rot[parents[-2]] * local if len(parents)>1 else local
            offset += 3
    assert offset == rows.shape[1]
    return pos, rot, dt, name


def target():
    data = MODEL.read_bytes()
    nodes = json.loads(data[20:20+struct.unpack_from('<I', data, 12)[0]])['nodes']
    pos, rot, parents = {}, {}, {}
    def visit(i, parent):
        node = nodes[i]
        key = node['name'].split(':')[-1]
        q = R.from_quat(node.get('rotation', [0,0,0,1]))
        local = np.array(node.get('translation', [0,0,0]))
        if parent:
            q = rot[parent] * q
            local = pos[parent] + rot[parent].apply(local)
        pos[key], rot[key], parents[key] = local, q, parent
        for child in node.get('children', []):
            visit(child, key)
    visit(next(i for i,n in enumerate(nodes) if n['name'].endswith(':Hips')),None)
    return pos, rot, parents


def unit(v):
    return v / np.maximum(1e-8, np.linalg.norm(v, axis=-1, keepdims=True))


def body(side, up):
    x = unit(side)
    z = unit(np.cross(x, up))
    return R.from_matrix(np.stack([x, np.cross(z, x), z], axis=-1))


def swing(v, w):
    v, w = unit(v), unit(w)
    return R.from_quat(np.column_stack([np.cross(v, w), 1 + np.sum(v*w, axis=-1)]))


def yaw(v):
    return np.unwrap(np.arctan2(-v[:,2], v[:,0]))


# Inclusive source samples, with the two gait cycles starting on the left heel.
# Interior frame marks are opposite heel strikes. Contact windows were inspected
# in the source space, before removing forward travel.
TAKES = {
    'walk': ('B3', [81, 97, 114], 'forward'),
    'idle': ('A1', [3, 144], 'stationary'),
    'run': ('C03', [19, 29, 39], 'forward'),
    'start': ('B1', [79, 97, 118], 'forward'),
    'stop': ('B2', [126, 145, 169], 'forward'),
    'launch': ('C01', [30, 50, 65], 'forward'),
    'brake': ('C02', [45, 64, 82], 'forward'),
    'speedUp': ('C05', [20, 37, 48], 'forward'),
    'slowDown': ('C04', [27, 37, 47], 'forward'),
    'turnL': ('B9', [128, 147, 162], 'turn'),
    'turnR': ('B12', [128, 147, 166], 'turn'),
    'catchL': ('C24', [29, 44, 54], 'stationary'),
    'catchR': ('C25', [29, 44, 57], 'stationary'),
    'pushUp': ('A10', [68, 148], 'ground'),
    'standUp': ('A7', [103, 151], 'ground')
}


TERRAIN = {
    'beam': ('89_06', [2806, 2827, 2862], 'forward'),
    'rough': ('36_01', [397, 466, 539], 'forward'),
    'stepL': ('36_01', [100, 195, 323], 'forward'),
    'stepR': ('36_01', [100, 195, 323], 'forward'),
}


def prepare(label, target_pose):
    cmu = label in TERRAIN
    key, marks, mode = (TERRAIN if cmu else TAKES)[label]
    source, _, dt, file = load_bvh(key, cmu)
    if cmu:
        assert abs(dt*120-1) < .001 and len(source['Hips']) > marks[-1]
    bind, basis, parent = target_pose
    a, b = marks[0], marks[-1]
    root = source['Hips']
    travel = root[b] - root[a]
    distance = np.linalg.norm(travel[::2])
    leg = sum(np.linalg.norm(bind[n]-bind[parent[n]]) for n in ('LeftLeg','LeftFoot'))
    scale = leg / sum(np.linalg.norm(source[n][0]-source[parent[n]][0]) for n in ('LeftLeg','LeftFoot'))
    n = 96 if label=='idle' else 48
    phase = np.linspace(0, 1, n+1)
    times = np.interp(phase, np.linspace(0,1,len(marks)), marks)
    sample = lambda x: np.stack([np.interp(times,np.arange(len(y)),y) for y in x.T], axis=1)
    heading = yaw(source['LeftUpLeg'] - source['RightUpLeg'])
    if mode=='ground':
        face = np.zeros(n+1)
    elif mode=='turn':
        face = np.interp(times, np.arange(len(heading)), gaussian_filter1d(heading, 8))
    elif mode=='forward':
        face = np.full(n+1, np.arctan2(travel[0],travel[2]))
    else:
        face = np.full(n+1, np.mean(heading[a:b]))
    world = R.from_euler('y', -face[:,None])
    p = {k: world.apply(sample(v-root)) for k,v in source.items()}
    # Keep sway and bounce. Detrend the varying floor height in the capture.
    hip = world.apply(sample(root)-root[a]-phase[:,None]*travel)*scale
    hip[:,1] = (sample(root)[:,1] - np.mean(root[a:b,1]))*scale
    hip[:,[0,2]] -= hip[:,[0,2]].mean(axis=0)
    if cmu:
        # Remove the overall climb and long acceleration of a transfer.
        # The runtime handles travel and keeps the actor's small weight shifts.
        hip[:,1] -= (phase-.5)*travel[1]*scale
        hip[:,1] = np.clip(hip[:,1], -.045, .045)
        hip[:,2] = np.clip(hip[:,2], -.04, .04)
        if label == 'stepR':
            hip[:,0] *= -1
            p = {k:v*np.array([-1,1,1]) for k,v in p.items()}
            for name in list(p):
                if name.startswith('Left'):
                    other = 'Right'+name[4:]
                    p[name], p[other] = p[other], p[name]
    elif mode != 'forward' or label not in ('walk','run'):
        hip[:,[0,2]] *= 0.12
    hip[:,2] *= 0.52
    if mode=='ground':
        # Preserve the actor's retreat as he draws his feet under his hips.
        # Skin contact determines the vertical position after retargeting.
        hip = (sample(root)-root[a])*scale
        hip[:,1] = 0
    side = p['LeftUpLeg'] - p['RightUpLeg']
    up = np.broadcast_to([0,1,0],side.shape)
    hips = body(side, up)
    chest = body(p['LeftArm']-p['RightArm'], p['Neck'])
    if mode=='ground':
        hips = body(side, p['Neck']*0.72 + up*0.28*np.linalg.norm(p['Neck'],axis=1)[:,None])
    # Remove the actor's small yaw bias when walking a straight line.
    loop = label in ('walk','run','idle','rough','beam')
    if loop:
        align = R.from_euler('y', -0.5*(np.mean(yaw(side))+np.mean(yaw(p['LeftArm']-p['RightArm']))))
        hips, chest = align*hips, align*chest
        p = {k:align.apply(v) for k,v in p.items()}
    rotations = {'Hips':hips, 'Spine2':chest}
    for joint,weight in [('Spine',.36),('Spine1',.7)]:
        rotations[joint] = hips * R.from_rotvec((hips.inv()*chest).as_rotvec()*weight)
    head = swing(np.array([0,1,.17]),p['Head_End']-p['Neck'])
    rotations['Neck'] = R.from_rotvec(chest.as_rotvec()*.45 + head.as_rotvec()*.42)
    rotations['Head'] = R.from_rotvec(chest.as_rotvec()*.14 + head.as_rotvec()*.6)
    if mode=='ground':
        for key, weight in [('Neck', .65),('Head', .52)]:
            rotations[key] = chest * R.from_rotvec((chest.inv()*head).as_rotvec()*weight)
    for s,sign in [('Left',1),('Right',-1)]:
        rotations[s+'Shoulder'] = chest
        for joint,end in [('UpLeg','Leg'),('Leg','Foot'),('Arm','ForeArm'),('ForeArm','Hand')]:
            j,k = s+joint,s+end
            vec = unit(p[k]-p[j])
            if joint in ('Arm','ForeArm'):
                # The boy has narrower shoulder joints and a bulky jacket.
                vec[:,0] += sign*(.30 if joint=='Arm' else .095)
            else:
                vec[:,0] = vec[:,0]*.63 + sign*.024
            if mode=='ground':
                # Resolve arm twist relative to the chest as the shoulders pitch
                # through horizontal. A world-space swing can flip at 180 degrees.
                frame = chest if joint in ('Arm','ForeArm') else hips
                rotations[j] = frame * swing(bind[k]-bind[j], frame.inv().apply(vec))
            else:
                rotations[j] = swing(bind[k]-bind[j], vec)
        rotations[s+'Hand'] = rotations[s+'ForeArm']
        toe = unit(p[s+'ToeBase']-p[s+'Foot'])
        pitch = -np.arcsin(toe[:,1]) - .455
        turn = np.clip(np.arctan2(toe[:,0],np.maximum(.35,toe[:,2])), -.44,.44)
        rotations[s+'Foot'] = R.from_euler('YX',np.stack([turn*.63,pitch],axis=-1))
        if mode=='ground':
            delta = np.arctan2(-toe[:,1],toe[:,2]) - .455
            rotations[s+'Foot'] = R.from_euler('X',np.clip(delta,-.16,1.42)[:,None])
            rotations[s+'Hand'] = R.from_euler('X', np.full((n+1,1),-1.28))
    local = {}
    for joint,offset in rotations.items():
        q = offset * basis[joint]
        if parent[joint]:
            j = parent[joint]
            q = (rotations[j]*basis[j]).inv()*q
        seq = q.as_quat()
        for i in range(1,len(seq)):
            if seq[i-1] @ seq[i] < 0:
                seq[i] *= -1
        local[joint] = seq
    if loop:
        # Spread tiny loop closure errors over the seam without changing cadence.
        blend = np.minimum(1,phase*6)**2 * (3-2*np.minimum(1,phase*6))
        for seq in [hip,*local.values()]:
            seq += (1-blend[:,None])*(seq[-1]-seq[0])*.5
            seq += (1-blend[::-1,None])*(seq[0]-seq[-1])
            seq[-1] = seq[0]
    frames = np.concatenate([hip,*[unit(q) for q in local.values()]],axis=1)
    return list(local),dict(source=file,marks=marks,duration=round((b-a)*dt,5),
                            distance=round(distance*scale,5),frames=frames.round(6).tolist())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--terrain', action='store_true', help='Build the CMU terrain tracks')
    args = parser.parse_args()
    if not args.terrain and hashlib.sha256(ARCHIVE.read_bytes()).hexdigest() != '1cd26aeac2ee7f20e3c0fe5082e633201bb136a714ae8f684a4f34c4421f4627':
        raise ValueError('Unexpected ACCAD archive. Verify source and frame ranges.')
    target_pose = target()
    bank = {'clips':{}}
    if args.terrain:
        for key,digest in [
            ('36_01','e0dc3ff82cc4fc428c80b30c0f57f819d0df9f8100d65c42bd4d38aeea7ed4ce'),
            ('89_06','d0679e0582379b835b23e5d8a8b3683f3af2300105dbaf61e68ec87580b012a9')]:
            if hashlib.sha256((BASE / '.work' / (key+'.bvh')).read_bytes()).hexdigest() != digest:
                raise ValueError('Unexpected CMU capture '+key)
    for label in (TERRAIN if args.terrain else TAKES):
        joints,clip = prepare(label,target_pose)
        assert bank.setdefault('joints',joints) == joints
        bank['clips'][label] = clip
        print(label,clip['source'],clip['duration'],clip['distance'])
    output = BASE / ('motion/terrain.json' if args.terrain else 'motion/accad.json')
    output.write_text(json.dumps(bank,separators=(',',':'),allow_nan=False))
