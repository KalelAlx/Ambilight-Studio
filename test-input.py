"""Exercise both input streams without authorizing an output destination."""
import json, math, pathlib, struct, subprocess, tempfile, time
root = pathlib.Path(__file__).resolve().parent
config = {v['key']:v['default'] for v in json.loads((root/'controls.json').read_text())}
config.update(Wled='192.168.1.20',Lighting='screen-audio',AudioBlend=50,SampleMode='extension')
image = struct.pack('<HH', 5120, 1440) + bytes([128])*(5120*1440*3//2)
pcm = bytes(4) + b''.join(struct.pack('<hh',*[int(14000*math.sin(i*math.pi/24))]*2) for i in range(480))
with tempfile.TemporaryDirectory() as directory:
    path = pathlib.Path(directory)
    (path/'config.json').write_text(json.dumps(config))
    (path/'capture-heartbeat').touch()
    with subprocess.Popen(['dotnet',root/'bin/Release/net8.0/Engine.dll','--status-dir',path],
                          cwd=path,stdin=subprocess.PIPE) as engine:
        for i in range(160):
            engine.stdin.write((image if i%12==0 else b'') + pcm)
            engine.stdin.flush()
            time.sleep(.01)
        status=(path/'rate.txt').read_text()
        print(status)
        assert '5120x1440' in status and 'audio input receiving' in status and 'audio rms 0,' not in status
