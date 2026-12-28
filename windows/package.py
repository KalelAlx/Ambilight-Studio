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
    for name in ('panel.html','controls.json'):
        path=folder/name
        content=path.read_text().replace('macOS sends','Windows sends').replace('HDR requires macOS 15','Windows capture uses SDR').replace('Mac','Windows').replace('live TV sound','system sound')
        content=content.replace('your Windows.', 'your PC.').replace('/Windows audio sync active/', '/audio sync active/')
        if name=='controls.json':
            controls=json.loads(content)
            for item in controls:
                if item['key']=='Hdr':
                    item.update(options={'off':'SDR'},hint='Windows capture supports SDR.')
            content=json.dumps(controls,ensure_ascii=False)
        path.write_text(content)
