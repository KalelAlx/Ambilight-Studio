"""Exercise both input streams without authorizing an output destination."""
import base64, json, math, pathlib, struct, subprocess, tempfile, time
root = pathlib.Path(__file__).resolve().parents[1]
config = {v['key']:v['default'] for v in json.loads((root/'controls.json').read_text())}
config.update(Wled='192.168.1.20',Lighting='screen-audio',AudioBlend=50,SampleMode='extension')
image = struct.pack('<4H',5120,1440,14,15) + bytes([128])*((5120+1440)*2*14*3//2)
pcm = bytes(4) + b''.join(struct.pack('<hh',*[int(14000*math.sin(i*math.pi/24))]*2) for i in range(480))
with tempfile.TemporaryDirectory() as directory:
    path = pathlib.Path(directory)
    (path/'config.json').write_text(json.dumps(config))
    (path/'capture-heartbeat').touch()
    (path/'preview-fps').write_text('30')
    (path/'strip-fps').write_text('30')
    with (path/'synthetic').open('wb') as samples, subprocess.Popen([root/'.cache/dev/studio-engine','--status-dir',path],
                          cwd=path,stdin=subprocess.PIPE,stdout=samples) as engine:
        for i in range(160):
            engine.stdin.write((image if i%12==0 else b'') + pcm)
            engine.stdin.flush()
            time.sleep(.012)
        status=(path/'rate.txt').read_text()
        rgb=base64.b64decode((path/'preview.b64').read_text().splitlines()[0])
        assert len(rgb)==144 and any(rgb) and not (path/'output-target').exists()
        print(status)
        assert '5120x1440' in status and 'audio input receiving' in status and 'audio rms 0,' not in status

        for idle in [12,0]:
            for _ in range(3):
                (path/'capture-heartbeat').touch()
                engine.stdin.write(struct.pack('<7I',0xffffffff,1000,0,idle,0,0,0))
                engine.stdin.flush()
                time.sleep(.8)
            status=(path/'rate.txt').read_text()
            assert 'capture 0.0/s' in status and ('idle callbacks 12' if idle else 'no callbacks') in status,status
    lines=(path/'synthetic').read_bytes().splitlines()
    assert not any(b'picture feed gap' in line for line in lines)
    strips=[json.loads(line[1:]) for line in lines if line.startswith(b'S')]
    assert len(strips)>15 and any(len(base64.b64decode(s['rgb']))==144 and s['bands'] for s in strips)
    frames=[json.loads(line) for line in lines if line.startswith(b'{')]
    assert len(frames)>1
    for frame in frames:
        zones = config['Leds'] if config['ZonesMode']=='match' else config['Zones']
        samples = base64.b64decode(frame['samples'], validate=True)
        assert len(samples)==3*min(538,zones) and all(129<=x<=131 for x in samples)
        assert frame['band']==14 and len(frame['edges'])==4
        assert (frame['thumbWidth'],frame['thumbHeight'],frame['thumbBand'])==(960,270,3)
        for i,edge in enumerate(frame['edges']):
            assert len(base64.b64decode(edge))==(270 if i%2 else 960)*3*3

# Independent segment sources with the main mode set to screen sync.
config={f['key']:f['default'] for f in json.loads((root/'controls.json').read_text())}
segments=json.loads(subprocess.check_output(['node','-e',"console.log(JSON.stringify(require('./ui/desk').deskPreset({BottomCount:224})))"],cwd=root))
for s in segments:s['source']='Audio only' if s['icon']=='Speaker' else 'Screen only'
config.update(Wled='192.168.1.20',Lighting='screen',AudioBlend=0,AudioSmoothing=0,AudioReaction='beat',StartCorner='bottom-left',Direction='reverse',TopCount=173,BottomCount=224,LeftCount=49,RightCount=49,Leds=495,Segments=segments,Smooth=0,Blend=0,Glow=0,SampleMode='extension')
with tempfile.TemporaryDirectory() as d:
    p=pathlib.Path(d)
    (p/'config.json').write_text(json.dumps(config))
    (p/'strip-fps').write_text('30')
    with (p/'frames').open('wb') as out,subprocess.Popen([root/'.cache/dev/studio-engine','--status-dir',p],cwd=d,stdin=subprocess.PIPE,stdout=out) as engine:
        for luma,sound in [(164,False),(16,True)]:
            start=out.tell()
            img=struct.pack('<4H',320,180,14,15)+b"".join(bytes([luma])*(n*14)+bytes([128])*(n*7) for n in [320,180,320,180])
            for j in range(110):
                (p/'capture-heartbeat').touch()
                engine.stdin.write((img if j%3==0 else b'')+(pcm if sound and j%30<15 else bytes(len(pcm))))
                engine.stdin.flush()
                time.sleep(.011)
            rows=[base64.b64decode(json.loads(line[1:])['leds']) for line in (p/'frames').read_bytes()[start:].splitlines() if line.startswith(b'S')]
            assert rows and all(len(frame)==495*3 for frame in rows)
            # Sample left speaker, desk, right speaker and monitor after settling.
            peaks=[max(max(frame[i*3:i*3+3]) for frame in rows[-18:]) for i in [10,120,215,310]]
            assert all((x>0)==expected for x,expected in zip(peaks,[sound,not sound,sound,not sound])), peaks
