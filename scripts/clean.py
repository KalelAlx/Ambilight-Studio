"""Review or remove completed, disposable desktop packaging stages only."""
from pathlib import Path
import argparse, re, shutil, time

root = Path(__file__).resolve().parents[1]
cache = root / '.cache'

def stages():
    if cache.is_symlink():
        raise ValueError('Expected a project-local cache directory')
    for parent, prefix, app in [(cache, 'release', 'Ambilight Studio.app'),
                                (cache / 'windows', 'build', 'Ambilight Studio')]:
        if not parent.is_dir() or parent.is_symlink():
            continue
        for stage in parent.iterdir():
            if not re.fullmatch(prefix + r'\.[A-Za-z0-9]{8}', stage.name):
                continue
            if stage.is_symlink() or not stage.is_dir():
                continue
            if time.time() - stage.stat().st_mtime < 1800:
                continue
            items = {p.name for p in stage.iterdir()} - {'.DS_Store'}
            if prefix == 'release' and 'profile' in items:
                profile = stage / 'profile'
                if profile.is_symlink() or not profile.is_dir() or any(profile.iterdir()):
                    continue
                items.remove('profile')
            if items and items != {app}:
                continue
            if app in items:
                bundle = stage / app
                marker = 'Contents/Info.plist' if prefix == 'release' else 'Ambilight Studio.exe'
                if bundle.is_symlink() or not (bundle / marker).is_file():
                    continue
            yield stage

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    count = 0
    for stage in stages():
        if args.apply:
            shutil.rmtree(stage)
        count += 1
    print(('Removed' if args.apply else 'Eligible for removal'), count, 'old packaging stages')
