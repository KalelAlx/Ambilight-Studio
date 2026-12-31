import struct, sys, json
from pathlib import Path
if sys.argv[1]=='icon':
    data=bytearray(struct.pack('<HHH',0,1,5))
    pixels=bytearray()
    for n in (16,32,64,128,256):
        p=Path('.cache/windows/icons.iconset')/f'icon_{n}x{n}.png'
        if n==64:p=p.with_name('icon_32x32@2x.png')
        png=p.read_bytes()
        data.extend(struct.pack('<BBBBHHII',n%256,n%256,0,0,1,32,len(png),86+len(pixels)))
        pixels.extend(png)
    Path('.cache/windows/Studio.ico').write_bytes(data+pixels)
else:
    folder=Path(sys.argv[1])
    import subprocess
    subprocess.run(['node','scripts/ui.cjs',str(folder),'windows'],check=True)
