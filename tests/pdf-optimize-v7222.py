"""Exercise the real local PDF export API on an isolated synthetic shelf."""
from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
from random import Random
from shutil import copyfile
from statistics import median
from subprocess import run
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.parse import urlencode

import pymupdf as fitz
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

from isolated import BUILD, launch, sha, stop


API = '/api/reading/pdf-optimize'
SCAN = '扫描 样书.pdf'


def scan_image():
    size = (1000, 1400)
    page = Image.new('RGB', size, (234, 223, 193))
    ink = ImageDraw.Draw(page)
    font = ImageFont.load_default(size=32)
    for y in range(80, 1280, 48):
        ink.text((45, y), 'Fine print   128   12.8%   3.14159', font=font, fill=(168, 158, 137))
        for x in range(640, 920, 42):
            ink.rectangle((x, y, x+29, y+30), outline=(170, 162, 143), width=2)
            ink.line((x, y+15, x+29, y+15), fill=(170, 162, 143), width=2)
    ink.rectangle((790, 1290, 880, 1360), fill=(187, 46, 33))
    noise = Image.frombytes('L', size, Random(7222).randbytes(size[0] * size[1]))
    noise = noise.point([124+i//32 for i in range(256)])
    return ImageChops.add(page.filter(ImageFilter.GaussianBlur(.85)), noise.convert('RGB'), offset=-128)


def fixture(lib):
    scan = scan_image()
    with fitz.open() as doc:
        for fmt in ('PNG', 'JPEG'):
            buf = BytesIO()
            scan.save(buf, fmt, quality=98)
            p = doc.new_page(width=500, height=700)
            p.insert_image(p.rect, stream=buf.getvalue())
            p.insert_text((22, 54), 'Searchable layer 128', render_mode=3)
            if fmt == 'PNG':
                p.add_text_annot((350, 18), 'Review this page')
            else:
                p.set_rotation(90)
        p = doc.new_page(width=610, height=430)
        p.insert_text((100, 100), 'Vector appendix')
        doc.set_toc([[1, 'Scan', 1], [1, 'Appendix', 3]])
        doc.save(lib / SCAN, deflate=True)
        doc.save(lib / 'locked.pdf', encryption=fitz.PDF_ENCRYPT_AES_256,
                 owner_pw='fixture-owner', user_pw='fixture-user')
    with fitz.open() as doc:
        doc.new_page().insert_text((100, 60), 'Pure vector text')
        doc.save(lib / 'vector.pdf')
    (lib / 'text.txt').write_text('Plain text', encoding='utf-8')


def other_scans(lib):
    # Two-bit rows require padding after the 719th sample. Three narrow
    # vertical rules make even a single drifting column easy to detect.
    gray = Image.new('L', (719, 937), 232)
    ink = ImageDraw.Draw(gray)
    for x in (22, 641, 709):
        ink.line((x, 18, x, 917), fill=145, width=3)
    font = ImageFont.load_default(size=25)
    for y in range(30, 900, 40):
        ink.text((40, y), 'Grayscale page 128    12.8    3.14159', font=font, fill=141)
    compressed = BytesIO()
    gray.filter(ImageFilter.GaussianBlur(.85)).save(compressed, 'JPEG', quality=79)
    with fitz.open() as doc:
        p = doc.new_page(width=gray.width, height=gray.height)
        p.insert_image(p.rect, stream=compressed.getvalue())
        doc.save(lib / 'gray.pdf')
        # A signature marker is enough to forbid rewriting. No actual key.
        ref = doc.get_new_xref()
        doc.update_object(ref, '<< /Type /Sig /ByteRange [0 20 40 50] >>')
        doc.xref_set_key(doc.pdf_catalog(), 'Perms', f'<< /DocMDP {ref} 0 R >>')
        doc.save(lib / 'signed.pdf')
    with fitz.open() as doc:
        p = doc.new_page(width=gray.width, height=gray.height)
        p.insert_text((40, 40), 'Vector page with a small illustration')
        p.insert_image(fitz.Rect(25, 70, 25 + gray.width*.31, 70 + gray.height*.31),
                       stream=compressed.getvalue())
        doc.save(lib / 'illustration.pdf')
    with fitz.open() as doc:
        buf = BytesIO()
        Image.new('RGB', (640, 900), (234, 223, 193)).save(buf, 'PNG')
        p = doc.new_page(width=320, height=450)
        p.insert_image(p.rect, stream=buf.getvalue())
        doc.save(lib / 'tiny.pdf', deflate=True)


def verify_gray(path, data):
    def rules(page):
        pix = page.get_pixmap(colorspace=fitz.csGRAY)
        assert (pix.width, pix.height) == (719, 937)
        image = Image.frombytes('L', (pix.width, pix.height), pix.samples)
        return [min(image.getpixel((x-7, y)), image.getpixel((x+7, y))) - image.getpixel((x, y))
                for x in (22, 641, 709) for y in range(35, 910, 17)]

    with fitz.open(path) as src, fitz.open(stream=data, filetype='pdf') as dst:
        assert src[0].get_images()[0][8] == 'DCTDecode'
        image, = dst[0].get_images()
        assert image[2:6] == (719, 937, 2, 'Indexed') and image[8] == 'FlateDecode', image
        assert '/DeviceGray' in dst.xref_get_key(image[0], 'ColorSpace')[1]
        assert len(dst.xref_stream(image[0])) == ((719+3)//4) * 937
        before, after = rules(src[0]), rules(dst[0])
        assert min(after) > 60 and median(after) >= median(before), 'Shifted or faded gray rules'
        print('PASS compact two-bit gray row padding, rule contrast', median(before), median(after))


def contrast(page):
    # Compare the centres of the same blurred strokes with nearby paper,
    # using the actual PDF renderer so broken image transforms also fail.
    pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), annots=False)
    rendered = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    if page.rotation == 90:
        rendered = rendered.transpose(Image.Transpose.ROTATE_90)
    red, green, blue = rendered.getpixel((836, 1320))
    assert red > green + 80 and red > blue + 80, 'Missing or displaced seal'
    gray = rendered.convert('L')
    centres = [gray.getpixel((x+14, y+15)) for y in range(80, 1280, 48)
               for x in range(640, 920, 42)]
    paper = gray.crop((927, 100, 978, 1280))
    return median(paper.tobytes()) - median(centres)


def verify_pdf(path, data, mode):
    with fitz.open(path) as src, fitz.open(stream=data, filetype='pdf') as dst:
        assert len(src) == len(dst) == 3
        assert src.get_toc() == dst.get_toc()
        for a, b in zip(src, dst):
            assert (a.mediabox, a.cropbox, a.rotation) == (b.mediabox, b.cropbox, b.rotation)
            assert a.get_text() == b.get_text() and b.get_text().strip()
            assert [(n.info['content'], n.rect) for n in a.annots()] == [
                (n.info['content'], n.rect) for n in b.annots()]
        assert dst[1].search_for('Searchable layer 128')
        assert not dst[2].get_images()
        assert src[2].get_pixmap().samples == dst[2].get_pixmap().samples
        for index in (0, 1):
            before, after = contrast(src[index]), contrast(dst[index])
            print(mode, index + 1, 'stroke contrast', before, after)
            # The smaller-only modes can retain an already compressed JPEG.
            if index == 0 or mode == 'clear':
                assert after > before * 1.2, 'No measurable scan enhancement'


def exercise(port, lib):
    def request(method, url, payload=None, origin=None):
        conn = HTTPConnection('127.0.0.1', port, timeout=15)
        try:
            headers = {'Content-Type': 'application/json'}
            if origin:
                headers['Origin'] = origin
            conn.request(method, url, None if payload is None else json.dumps(payload), headers)
            response = conn.getresponse()
            body = response.read()
            if response.status == 200 and url.startswith(API+'/file?'):
                assert response.getheader('Content-Type').startswith('application/pdf')
                assert 'attachment' in response.getheader('Content-Disposition', '').lower()
                return response.status, body
            return response.status, json.loads(body) if body else {}
        finally:
            conn.close()

    def endpoint(job, download=False):
        return API + ('/file' if download else '') + '?' + urlencode({'job': job['id']})

    def start(book, mode):
        status, result = request('POST', API, {'id': book, 'mode': mode})
        assert status == 202 and result['ok'], (status, result)
        job = result['job']
        assert job['id'] and job['mode'] == mode and job['bookId'] == book
        return job

    def finish(job):
        deadline = monotonic()+90
        while job['status'] == 'running' and monotonic() < deadline:
            sleep(.1)
            status, result = request('GET', endpoint(job))
            assert status == 200 and result['ok'], (status, result)
            update = result['job']
            assert update['id'] == job['id']
            assert job['page'] <= update['page'] <= update['total'], update
            job = update
        assert job['status'] != 'running', job
        return job

    def reject(response):
        status, result = response
        assert 400 <= status < 500 and not result['ok'] and result['error'], response

    status, shelf = request('GET', '/api/books?refresh=1')
    assert status == 200 and shelf['ok']
    books = {b['name']: b['id'] for b in shelf['books']}
    target = books[SCAN]
    job = start(target, 'balanced')
    assert request('POST', API, {'id': target, 'mode': 'clear'})[0] in (409, 429)
    reject(request('GET', endpoint(job, True)))
    status, result = request('DELETE', endpoint(job))
    assert status in (200, 204) and (not result or result['ok']), result
    status, result = request('GET', endpoint(job))
    assert status in (404, 410) or result['job']['status'] == 'cancelled', result
    reject(request('GET', endpoint(job, True)))
    print('PASS single active worker, unavailable partial output, cancellation')

    for book, mode in [('0000000000000000', 'clear'), (books['text.txt'], 'balanced'),
                       (target, 'unknown')]:
        reject(request('POST', API, {'id': book, 'mode': mode}))
    cross_site = request('POST', API, {'id': target, 'mode': 'clear'}, 'https://example.invalid')
    assert cross_site[0] == 403, cross_site
    print('PASS book identity, mode and cross-origin checks')

    for name in ['vector.pdf', 'locked.pdf', 'signed.pdf']:
        response = request('POST', API, {'id': books[name], 'mode': 'clear'})
        if response[0] == 202:
            job = finish(response[1]['job'])
            assert job['status'] == 'failed' and job['error'], job
            if name == 'signed.pdf':
                assert '签名' in job['error'], job
            reject(request('GET', endpoint(job, True)))
        else:
            reject(response)
    print('PASS text-only, signature-marked and encrypted documents have no downloadable result')

    for name, message in [('illustration.pdf', '未找到'), ('tiny.pdf', '未能缩小')]:
        job = finish(start(books[name], 'balanced'))
        assert job['status'] == 'failed' and message in job['error'], job
        reject(request('GET', endpoint(job, True)))
    print('PASS small illustration skipped, no larger copy for a tiny warm paper scan')

    job = finish(start(books['gray.pdf'], 'compact'))
    assert job['status'] == 'ready' and job['images'] == job['enhanced'] == 1, job
    status, data = request('GET', endpoint(job, True))
    assert status == 200 and len(data) == job['outputBytes'] < job['sourceBytes']
    verify_gray(lib / 'gray.pdf', data)
    assert request('DELETE', endpoint(job))[0] in (200, 204)

    for mode in ['balanced', 'compact', 'clear']:
        job = finish(start(target, mode))
        assert job['status'] == 'ready' and job['page'] == job['total'] == 3, job
        assert job['images'] >= job['enhanced'] >= 1, job
        status, data = request('GET', endpoint(job, True))
        assert status == 200 and data.startswith(b'%PDF-')
        assert job['sourceBytes'] == (lib / SCAN).stat().st_size
        assert len(data) == job['outputBytes']
        if mode != 'clear':
            assert len(data) < job['sourceBytes'] * .8, job
        verify_pdf(lib / SCAN, data, mode)
        print('PASS', mode, job['sourceBytes'], 'to', len(data), 'bytes, PDF layers retained')
        assert request('DELETE', endpoint(job))[0] in (200, 204)
        reject(request('GET', endpoint(job, True)))

    # Use the real Node client against the standalone server and save outside
    # the library. A duplicate argument must never overwrite a previous file.
    cli = ['node', str(Path(__file__).resolve().parents[1] / 'scripts/export-pdfs.mjs'),
           f'http://127.0.0.1:{port}']
    folder = lib.parent / 'downloads'
    folder.mkdir()
    listed = run(cli, capture_output=True, cwd=folder, check=True, timeout=20)
    assert target.encode() in listed.stdout and books['text.txt'].encode() not in listed.stdout
    run([*cli, 'compact', books['gray.pdf'], target, target], cwd=folder, check=True, timeout=90)
    outputs = list(folder.glob('*.pdf'))
    assert len(outputs) == 2 and all(f.read_bytes().startswith(b'%PDF-') for f in outputs)
    gray = next(f for f in outputs if books['gray.pdf'] in f.name)
    gray.write_bytes(b'keep previous download')
    duplicate = run([*cli, 'compact', books['gray.pdf']], cwd=folder, capture_output=True, timeout=45)
    assert duplicate.returncode == 1 and gray.read_bytes() == b'keep previous download'
    retained = [j for j in request('GET', API)[1]['jobs'] if j['status'] == 'ready']
    assert len(retained) == 1 and retained[0]['bookId'] == books['gray.pdf']
    # A finished job must not serve an old book after removal.
    moved = (lib / 'gray.pdf').rename(folder / 'moved.pdf')
    try:
        reject(request('GET', endpoint(retained[0], True)))
    finally:
        moved.rename(lib / 'gray.pdf')
    assert request('DELETE', endpoint(retained[0]))[0] == 200
    print('PASS batch selection, no overwrite, retained task list and stale book rejection')


def main():
    with TemporaryDirectory(prefix='jf-architecture-test-pdf-optimize-') as tmp:
        root = Path(tmp)
        lib = root / 'library'
        lib.mkdir()
        fixture(lib)
        other_scans(lib)
        original = {p.name: sha(p) for p in lib.iterdir()}
        # The deployed single file must not rely on a project node_modules.
        standalone = root / 'standalone.js'
        copyfile(BUILD, standalone)
        proc, port, log = launch(standalone, lib, root/'home')
        try:
            exercise(port, lib)
        finally:
            stop(proc, log)
        assert {p.name: sha(p) for p in lib.iterdir() if p.is_file()} == original
        print('PASS standalone deployment, original files unchanged')


if __name__ == '__main__':
    main()
