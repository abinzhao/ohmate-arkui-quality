"""Install a checksum-bound vendor ETS SDK into an ignored CI directory, never a product package."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import sys
import urllib.parse
import urllib.request
import zipfile

url = os.environ.get('DEVECO_CI_SDK_URL', '')
expected = os.environ.get('DEVECO_CI_SDK_SHA256', '')
if not url or not re.fullmatch(r'[0-9a-fA-F]{64}', expected):
    sys.exit('CI_SDK_CONFIG: explicit SDK installation requires a URL and SHA256; leave both unset to use portable CI')
parsed = urllib.parse.urlsplit(url)
if parsed.scheme != 'https' or parsed.username or parsed.password:
    sys.exit('CI_SDK_URL: an HTTPS download without embedded credentials is required')
stage = Path('.ci/sdk-install')
destination = Path('.ci/sdk')
if destination.exists():
    sys.exit('CI_SDK_OUTPUT_EXISTS: use a clean CI workspace')
stage.mkdir(parents=True, exist_ok=False)
archive = stage / 'sdk.zip'
digest = hashlib.sha256()
size = 0
try:
    with urllib.request.urlopen(url, timeout=60) as response, archive.open('xb') as output:
        if urllib.parse.urlsplit(response.url).scheme != 'https':
            raise ValueError('CI_SDK_REDIRECT')
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > 3 * 1024 * 1024 * 1024:
                raise ValueError('CI_SDK_ARCHIVE_LIMIT')
            digest.update(chunk)
            output.write(chunk)
    if digest.hexdigest().lower() != expected.lower():
        raise ValueError('CI_SDK_SHA256_MISMATCH')
    with zipfile.ZipFile(archive) as sdk:
        candidates = [name for name in sdk.namelist() if name.endswith('openharmony/ets/oh-uni-package.json')]
        if len(candidates) != 1:
            raise ValueError('CI_SDK_LAYOUT: archive must contain a single embedded OpenHarmony ETS SDK')
        sdk_prefix = candidates[0][:-len('openharmony/ets/oh-uni-package.json')]
        metadata = json.loads(sdk.read(candidates[0]))
        if str(metadata.get('apiVersion', '')).split('.')[0] != '26':
            raise ValueError('CI_SDK_API26_REQUIRED')
        extracted = stage / 'extracted'
        extracted.mkdir(parents=True, exist_ok=False)
        total = 0
        for entry in sdk.infolist():
            if not entry.filename.startswith(sdk_prefix):
                continue
            relative = entry.filename[len(sdk_prefix):]
            if not relative.startswith(('openharmony/ets/', 'hms/ets/')):
                continue
            parts = PurePosixPath(relative)
            if parts.is_absolute() or '..' in parts.parts or '\\' in relative or '\x00' in relative:
                raise ValueError('CI_SDK_PATH')
            if stat.S_ISLNK(entry.external_attr >> 16):
                # Executable .bin links are not used by the read-only ETS tests.
                if '/node_modules/.bin/' in relative:
                    continue
                raise ValueError('CI_SDK_SYMLINK')
            total += entry.file_size
            if total > 2 * 1024 * 1024 * 1024:
                raise ValueError('CI_SDK_EXPANSION_LIMIT')
            target = extracted / 'default' / relative
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with sdk.open(entry) as source, target.open('xb') as output:
                shutil.copyfileobj(source, output, 1024 * 1024)
    parser = extracted / 'default/openharmony/ets/build-tools/ets-loader/node_modules/typescript/package.json'
    if not parser.is_file():
        raise ValueError('CI_SDK_PARSER_REQUIRED')
    (extracted / 'receipt.json').write_text(json.dumps({'schemaVersion': 1, 'archiveSha256': digest.hexdigest(),
        'apiVersion': metadata['apiVersion'], 'bytes': size, 'parserVersion': json.loads(parser.read_text())['version']}, indent=2))
    extracted.rename(destination)
    print('Installed checksum-verified API26 ETS SDK for CI; not included in distribution')
finally:
    shutil.rmtree(stage)
