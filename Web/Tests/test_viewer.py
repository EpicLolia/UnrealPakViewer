import argparse
import base64
import csv
import functools
import hashlib
import http.server
import io
import json
import os
import pathlib
import shutil
import struct
import subprocess
import tempfile
import threading
import zipfile

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description='Exercise the release site using real UE containers and Chrome.')
parser.add_argument('--site', type=pathlib.Path, required=True)
parser.add_argument('--unrealpak', type=pathlib.Path, required=True)
parser.add_argument('--asset', type=pathlib.Path, required=True, help='A loose .uasset with imports')
parser.add_argument('--paks', type=pathlib.Path, help='Packaged UE directory with a named IoStore, its companion Pak and global files')
parser.add_argument('--registry', type=pathlib.Path)
parser.add_argument('--encrypted-iostore', type=pathlib.Path, help='Optional directory containing one encrypted IoStore')
parser.add_argument('--crypto', type=pathlib.Path, help='UnrealPak keychain matching --encrypted-iostore')
args = parser.parse_args()
if bool(args.encrypted_iostore) != bool(args.crypto):
    parser.error('--encrypted-iostore and --crypto must be provided together')
if args.registry and not args.paks:
    parser.error('--registry requires --paks')


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        super().end_headers()

    def log_message(self, *args):
        pass


def check(fixtures):
    plain = fixtures / 'plain'
    plain.mkdir()
    (plain / 'contact,report.txt').write_bytes(b'UnrealPakViewer browser test\n' * 10000)
    shutil.copyfile(args.asset, plain / 'UI.uasset')
    key = base64.b64encode(os.urandom(32)).decode()
    crypto = fixtures / 'key.json'
    crypto.write_text(json.dumps({'EncryptionKey': {'Key': key}}))
    manifest = fixtures / 'input.txt'
    manifest.write_text(
        '\n'.join(f'"{file}" "../../../Fixture/Content/{file.name}" -compress -encrypt' for file in plain.iterdir()), encoding='utf-8'
    )

    def unrealpak(*params):
        proc = subprocess.run(
            [str(args.unrealpak.resolve()), *map(str, params)], cwd=fixtures, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
        )
        if proc.returncode:
            raise RuntimeError(f'UnrealPak failed with exit code {proc.returncode}')

    unrealpak(fixtures / 'secured.pak', f'-Create={manifest}', f'-cryptokeys={crypto}', '-encryptindex', '-compressionformats=Zlib')
    unrealpak(fixtures / 'secured.pak', '-test', f'-cryptokeys={crypto}')
    unrealpak(fixtures / 'payload.pak', f'-Create={manifest}', f'-cryptokeys={crypto}', '-compressionformats=Zlib')
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(args.site.resolve()))) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(channel='chrome', args=['--no-proxy-server'])
                page = browser.new_page()
                page.set_default_timeout(25000)
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto(f'http://127.0.0.1:{server.server_port}/')

                def download(id):
                    with page.expect_download(timeout=45000) as event:
                        page.click(id)
                    return pathlib.Path(event.value.path()).read_bytes()

                def load(id, paths):
                    page.set_input_files(id, paths)

                def visible(id):
                    page.locator(id).wait_for(state='visible')

                def status():
                    return ascii(page.locator('#status').inner_text())

                try:
                    load('#file', str(fixtures / 'secured.pak'))
                    visible('#password')
                    page.fill('#key', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
                    page.click('button[value=ok]')
                    visible('#password')
                    page.fill('#key', base64.b64encode(bytes(range(32))).decode())
                    page.click('button[value=ok]')
                    visible('#password')
                    page.fill('#key', key)
                    page.click('button[value=ok]')
                    visible('#results')
                    print('open', status(), flush=True)
                    report = json.loads(download('#json'))
                    assert len(report['Files']) == 2, report.keys()
                    records = list(csv.DictReader(io.StringIO(download('#csv').decode('utf-8-sig'))))
                    assert [row['Id'] for row in records] == ['1', '2']
                    assert any(row['Name'] == 'contact,report.txt' for row in records)
                    page.click('#files tbody .link', strict=False)
                    visible('#detail')
                    page.click('#locate')
                    assert page.locator('#mode').input_value() == 'tree'
                    page.click('#locate')
                    page.click('#closeDetail')
                    page.fill('#search', 'UI.uasset')
                    page.click('#files tbody .link')
                    visible('#detail')
                    assert page.locator('#detailBody').get_by_text('imports', exact=False).count()
                    page.click('#closeDetail')
                    page.fill('#search', '')
                    page.click('#selectAll')
                    page.evaluate("() => { document.querySelector('#extract').click(); document.querySelector('#cancel').click(); }")
                    page.wait_for_function("() => !document.querySelector('#extract').disabled")
                    archive = zipfile.ZipFile(io.BytesIO(download('#extract')))
                    assert len(archive.namelist()) == 2
                    for n in archive.namelist():
                        assert archive.read(n) == (fixtures / 'plain' / pathlib.Path(n).name).read_bytes(), n
                    page.evaluate('window.showDirectoryPicker = async () => navigator.storage.getDirectory()')
                    page.click('#toDisk')
                    page.wait_for_function("() => document.querySelector('#status').textContent.includes('到 UnrealPakViewer')")
                    for path in archive.namelist():
                        saved = page.evaluate(
                            """async path => {
                            let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('UnrealPakViewer');
                            const parts = path.split('/');
                            for (const p of parts.slice(0,-1)) dir = await dir.getDirectoryHandle(p);
                            const file = await (await dir.getFileHandle(parts.at(-1))).getFile();
                            const hash = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
                            return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
                        }""",
                            path,
                        )
                        assert saved == hashlib.sha256(archive.read(path)).hexdigest()
                    page.select_option('#recent', '0')
                    visible('#password')
                    page.click('button[value=cancel]')
                    print('PASS directory writes and recent item reopening', flush=True)
                    print('PASS encrypted Pak, wrong key retry, asset detail, list/tree, JSON, CSV, ZIP exact', flush=True)
                    load('#folder', str(fixtures / 'plain'))
                    visible('#results')
                    page.wait_for_function("()=>document.querySelector('#status').textContent.includes('2 个文件')")
                    assert len(json.loads(download('#json'))['Files']) == 2
                    print('PASS directory', flush=True)
                    # Real FileSystemFileHandle objects survive IndexedDB cloning and a page reload.
                    page.evaluate("""async () => {
                        const dir = await navigator.storage.getDirectory();
                        const handle = await dir.getFileHandle('recent.pak',{create:true});
                        const out = await handle.createWritable();
                        await out.write(document.querySelector('#file').files[0]);
                        await out.close();
                        window.showOpenFilePicker = async () => [handle];
                    }""")
                    page.click('#file')
                    visible('#password')
                    page.fill('#key', key)
                    page.click('button[value=ok]')
                    visible('#results')
                    page.reload()
                    page.locator('#recent option', has_text='recent.pak').wait_for(state='attached')
                    page.select_option('#recent', label='recent.pak')
                    visible('#password')
                    page.click('button[value=cancel]')
                    print('PASS persistent recent handle, keys requested again', flush=True)
                    load('#file', str(fixtures / 'payload.pak'))
                    visible('#password')
                    page.fill('#key', key)
                    page.click('button[value=ok]')
                    visible('#results')
                    page.fill('#search', 'contact,report.txt')
                    assert download('#extract') == (plain / 'contact,report.txt').read_bytes()
                    print('PASS clear Pak index with encrypted payload', flush=True)
                    if args.paks:
                        containers = args.paks.resolve()
                        toc = next(p for p in sorted(containers.glob('*.utoc')) if p.stem != 'global' and p.with_suffix('.pak').exists())
                        files = [toc.with_suffix('.pak'), toc, toc.with_suffix('.ucas'), *containers.glob(toc.stem + '_s*.ucas')]
                        files += [p for p in (containers / 'global.utoc', containers / 'global.ucas') if p.is_file()]
                        unrealpak('-Extract', toc, fixtures / 'native-io')
                        load('#file', list(map(str, files)))
                        visible('#results')
                        print('mixed', status(), flush=True)
                        assert page.locator('#owner option').count() == 3
                        if args.registry:
                            load('#registry', str(args.registry.resolve()))
                            page.wait_for_function(
                                "(name)=>document.querySelector('#status').textContent.includes(name)", arg=args.registry.name
                            )
                        page.select_option('#owner', '1')
                        page.fill('#search', '.uexp')
                        b = page.locator('#files tbody .link').first
                        b.click()
                        visible('#detail')
                        print('IoStore detail', ascii(page.locator('#detailTitle').inner_text()), flush=True)
                        page.locator('#files tbody input').first.check()
                        io_bytes = download('#extract')
                        name = pathlib.Path(page.locator('#detailTitle').inner_text()).name
                        reference = next((fixtures / 'native-io').rglob(name))
                        assert io_bytes == reference.with_suffix('.uheader').read_bytes() + reference.read_bytes()
                        print('PASS IoStore detail/extract, registry, mixed ownership', flush=True)
                        load('#file', str(toc))
                        visible('#results')
                        chunks = page.evaluate("""async () => {
                            const reader = await (await import('./reader.js')).openToc(document.querySelector('#file').files[0]);
                            const rows = [];
                            for(let i=0;i<reader.chunkCount;i+=reader.pageSize) rows.push(...await reader.readPage(i));
                            return rows;
                        }""")
                        raw = toc.read_bytes()
                        header, count = struct.unpack_from('<II', raw, 20)
                        assert len(chunks) == count
                        for i, chunk in enumerate(chunks):
                            chunk_id = raw[header + 12 * i : header + 12 * (i + 1)]
                            pos = header + 12 * count + 10 * i
                            assert chunk == dict(
                                id=chunk_id.hex(),
                                type=chunk_id[-1],
                                offset=int.from_bytes(raw[pos : pos + 5], 'big'),
                                size=int.from_bytes(raw[pos + 5 : pos + 10], 'big'),
                            )
                        for bad in [bytes(300), raw[:header]]:
                            load('#file', dict(name='invalid.utoc', mimeType='application/octet-stream', buffer=bad))
                            page.wait_for_function("() => /magic|Truncated/.test(document.querySelector('#status').textContent)")
                        print(f'PASS {count} raw chunk rows and invalid inputs', flush=True)
                    if args.encrypted_iostore:
                        load('#scan', str(args.encrypted_iostore.resolve()))
                        visible('#password')
                        page.fill('#key', json.loads(args.crypto.read_text(encoding='utf-8-sig'))['EncryptionKey']['Key'])
                        page.click('button[value=ok]')
                        visible('#results')
                        print('PASS encrypted IoStore folder scan', status(), flush=True)
                        page.fill('#search', '.uexp')
                        page.click('#selectAll')
                        selected = int(page.locator('#selected').inner_text().split()[0])
                        assert selected
                        blob = download('#extract')
                        output = fixtures / 'native-encrypted'
                        toc = next(p for p in args.encrypted_iostore.resolve().glob('*.utoc') if p.stem != 'global')
                        unrealpak('-Extract', toc, output, f'-cryptokeys={args.crypto.resolve()}')
                        reference = {}
                        for path in output.rglob('*.uexp'):
                            reference.setdefault(path.name, set()).add(
                                hashlib.sha256(path.with_suffix('.uheader').read_bytes() + path.read_bytes()).digest()
                            )
                        if selected > 1:
                            with zipfile.ZipFile(io.BytesIO(blob)) as z:
                                assert len(z.namelist()) == selected
                                for name in z.namelist():
                                    assert hashlib.sha256(z.read(name)).digest() in reference[pathlib.Path(name).name]
                        else:
                            assert any(hashlib.sha256(blob).digest() in values for values in reference.values())
                        print(f'PASS {selected} encrypted IoStore assets match UnrealPak', flush=True)
                    assert not errors, errors
                finally:
                    print('last status', status(), 'errors', ascii(errors)[:500], flush=True)
                    browser.close()
        finally:
            server.shutdown()


with tempfile.TemporaryDirectory() as scratch:
    check(pathlib.Path(scratch))
