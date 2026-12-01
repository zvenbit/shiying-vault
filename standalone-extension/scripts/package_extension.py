"""Create a self-contained extension ZIP from an explicit source allowlist."""
from pathlib import Path
import hashlib
import json
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FILES = ('manifest.json', 'settings.js', 'service-worker.js', 'collector.js', 'storage.js',
         'douyin-hook.js', 'douyin-content.js', 'offscreen.html', 'offscreen.js', 'zip.js',
         'popup.html', 'popup.css', 'popup.js', 'README.md', 'LICENSE', 'THIRD_PARTY.md', 'VALIDATION.md',
         'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png', 'icons/icon128.png')


def package():
    contents = {}
    for name in FILES:
        path = ROOT/name
        if path.is_symlink() or not path.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError('Package path must stay within the extension directory')
        data = path.read_bytes()
        if path.suffix != '.png' and re.search(rb'-----BEGIN (?:[A-Z ]+)?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}|(?i:sessionid|sid_guard)["\x27]?\s*[=:]\s*["\x27]?[A-Za-z0-9%_/-]{24,}', data):
            raise ValueError(f'Credential-like content in {name}')
        contents[name] = data
    manifest = json.loads(contents['manifest.json'])
    assert 'cookies' not in manifest['permissions']
    assert 'externally_connectable' not in manifest
    output = ROOT.parent/f'shiying-direct-extension-v{manifest["version"]}.zip'
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, data in contents.items():
            archive.writestr(name, data)
    with zipfile.ZipFile(output) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist()) == set(FILES)
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix('.zip.sha256').write_text(f'{digest}  {output.name}\n')
    print(f'{len(FILES)} files; {output.stat().st_size} bytes')
    print(output)
    print(f'SHA-256: {digest}')


if __name__ == '__main__':
    package()
