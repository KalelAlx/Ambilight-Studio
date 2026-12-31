"""Compare deterministic synthetic output with the previous .NET engine.

Run dotnet build -c Release, npm run dev and then python3 tests/parity.py.
No controller or output-target file is provided.
"""
import base64
import json
import pathlib
import random
import struct
import subprocess
import tempfile
import time

root = pathlib.Path(__file__).resolve().parents[1]
defaults = {f['key']: f['default'] for f in json.loads((root / 'controls.json').read_text())}
reference = ['dotnet', root / 'bin/Release/net8.0/Engine.dll']
native = [root / '.cache/dev/studio-engine']


def run(command, mode, width, height, depth, combined):
    config = dict(defaults, Wled='192.168.1.20', SampleMode=mode, Depth=depth,
                  Segments=[dict(edge='Bottom', start=1, count=12, mode='Full edge')],
                  Smooth=0, Direction='reverse', Offset=12, CornerGap=2, Bars='off')
    frame = struct.pack('<4H', width, height, depth, 15)
    frame += random.Random(45).randbytes((width + height) * 3 * (depth + depth % 2))
    if combined:
        config.update(Blend=45, Glow=15, Red=118, Green=95, Blue=142, Gamma=114,
                      Brightness=83, Saturation=75, Lighting='screen-audio',
                      AudioSmoothing=0, PictureAudioReaction='beat')
        frame += 2 * (bytes(4) + struct.pack('<hh', 11500, 11500) * 480)
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp)
        (path / 'capture-heartbeat').touch()
        (path / 'strip-fps').write_text('30')
        (path / 'preview-fps').write_text('30')
        (path / 'config.json').write_text(json.dumps(config))
        with (path / 'out').open('wb') as out, subprocess.Popen(
            [*command, '--status-dir', tmp], cwd=tmp, stdin=subprocess.PIPE, stdout=out
        ) as engine:
            for _ in range(26):
                engine.stdin.write(frame)
                engine.stdin.flush()
                time.sleep(.02)
            # Sample after the last audio block and before the 350 ms silence timeout.
            time.sleep(.12)
        assert engine.returncode == 0
        lines = (path / 'out').read_bytes().splitlines()
        strip = next(json.loads(line[1:]) for line in reversed(lines) if line.startswith(b'S'))
        if combined:
            # Window identifiers are opaque and process-specific.
            assert int(strip['meter'].pop('id')) > 0
        preview = next(json.loads(line) for line in reversed(lines) if line.startswith(b'{'))
        return base64.b64decode(strip['leds']), preview, strip['bands'], strip['meter']


for mixed in (False, True):
    for i, sampler in enumerate(['extension', 'average', 'inner', 'accent', 'highlight', 'side']):
        size = [(5120, 1440, 14), (320, 180, 11), (1920, 1080, 16)][i % 3]
        case = (sampler, *size, mixed)
        expected = run(reference, *case)
        actual = run(native, *case)
        assert len(expected[0]) == 1614 and any(expected[0]), case
        for name, old, new in zip(['channels', 'preview', 'bands', 'meter'], expected, actual):
            assert old == new, (case, name)
        print('Matched', sampler, *size, 'combined' if mixed else 'screen')
