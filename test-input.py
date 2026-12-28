"""Exercise both input streams without authorizing an output destination."""
import base64, json, math, pathlib, struct, subprocess, tempfile, time
root = pathlib.Path(__file__).resolve().parent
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
    with (path/'synthetic').open('wb') as samples, subprocess.Popen(['dotnet',root/'bin/Release/net8.0/Engine.dll','--status-dir',path],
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

    lines=(path/'synthetic').read_bytes().splitlines()
    strips=[json.loads(line[1:]) for line in lines if line.startswith(b'S')]
    assert len(strips)>15 and any(len(base64.b64decode(s['rgb']))==144 and s['bands'] for s in strips)
    frames=[json.loads(line) for line in lines if not line.startswith(b'S')]
    assert len(frames)>1
    for frame in frames:
        assert frame['band']==14 and len(frame['edges'])==4
        assert (frame['thumbWidth'],frame['thumbHeight'],frame['thumbBand'])==(960,270,3)
        for i,edge in enumerate(frame['edges']):
            assert len(base64.b64decode(edge))==(270 if i%2 else 960)*3*3
