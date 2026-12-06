"""Build private Worker assets from the exact Git revision, including case and LF."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import struct
import subprocess
import tarfile
import tempfile

UPSTREAM = "466cc680317df5cac828ee9a427801a6598177e0"
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PACK_TARGET = 2 * 1024 * 1024
CHUNK_SIZE = 8 * 1024 * 1024
LITURGICAL = {".pm", ".pl", ".ini", ".txt", ".setup", ".dialog", ".ind", ".gabc"}


def build(out, cgi):
    assets = out / "assets"
    packs = assets / "_packs"
    packs.mkdir(parents=True)
    sources = assets / "_sources"
    sources.mkdir()
    groups, large, files = {}, {}, {}
    browser_files = []
    stats = {"revision": UPSTREAM, "upstreamFiles": 0, "upstreamBytes": 0}

    def add(group, name, data):
        groups.setdefault(group, {})[name] = data

    with subprocess.Popen(["git", "-c", "core.autocrlf=false", "-c", "core.eol=lf", "archive", UPSTREAM, "web", "lexicon-tools", "standalone/tools/epubgen2/Ewebdia.pl", "standalone/tools/epubgen2/Emissa.setup", "standalone/tools/epubgen2/Ehoras.setup"],
                          stdout=subprocess.PIPE, cwd=ROOT) as git:
        with tarfile.open(fileobj=git.stdout, mode="r|", bufsize=1024*1024) as archive:
            for entry in archive:
                if not entry.isfile():
                    continue
                path = PurePosixPath(entry.name)
                if path.parts[0] == "lexicon-tools" and path.name not in {"latin_lexicon.json", "lexicon_overrides.json"}:
                    continue
                data = archive.extractfile(entry).read()
                stats["upstreamFiles"] += 1
                stats["upstreamBytes"] += len(data)
                if path.parts[0] == "lexicon-tools":
                    add("lexicon", "/" + entry.name, data)
                elif path.parts[0] == "standalone" or path.parts[1] == "cgi-bin":
                    add("program", "/" + entry.name, data)
                elif path.parts[1] == "www" and path.suffix in LITURGICAL and "Help" not in path.parts:
                    group = "tables"
                    if path.parts[2] in {"horas", "missa"} and len(path.parts) > 4:
                        group = path.parts[3]
                    add(group, "/" + entry.name, data)
                else:
                    url = "/" + str(path.relative_to("web"))
                    browser_files.append(["/" + entry.name, url, 0, len(data)])
                    if len(data) <= CHUNK_SIZE:
                        dest = assets / url[1:]
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(data)
                    else:
                        chunks = []
                        for start in range(0, len(data), CHUNK_SIZE):
                            name = f"large-{len(large)}-{len(chunks)}.bin"
                            (packs / name).write_bytes(data[start:start+CHUNK_SIZE])
                            chunks.append(name)
                        large[url] = {"chunks": chunks, "size": len(data)}
        if git.wait():
            raise RuntimeError("git archive failed")

    for lib in [cgi, *sorted((cgi.parent / "CGI").rglob("*.pm"))]:
        add("program", "/lib/" + lib.relative_to(cgi.parent).as_posix(), lib.read_bytes())

    count = 0
    for group, members in sorted(groups.items()):
        parts, entries, payload = [], [], bytearray()

        def flush():
            nonlocal count, entries, payload
            if not entries:
                return
            index = json.dumps(entries, ensure_ascii=False, separators=(",", ":")).encode()
            packed = struct.pack("<I", len(index)) + index + payload
            compressed = gzip.compress(packed, compresslevel=6, mtime=0)
            name = hashlib.sha256(compressed).hexdigest() + ".bin"
            (packs / name).write_bytes(compressed)
            if entries[0][0].startswith("/web/www/"):
                # Serve direct source URLs with a bounded index lookup and a
                # byte range, without inflating a whole language pack at the edge.
                offsets = {}
                start = 0
                for path, length in entries:
                    offsets[path] = [start, length]
                    start += length
                (sources / name).write_bytes(payload)
                (sources / (name + ".json")).write_text(json.dumps(offsets, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
            offset = len(index) + 4
            for path, length in entries:
                browser_files.append([path, "/_packs/" + name, offset, length])
                offset += length
            parts.append({"name": name, "first": entries[0][0], "last": entries[-1][0]})
            entries, payload = [], bytearray()
            count += 1

        for name, data in sorted(members.items()):
            if len(data) + len(payload) > PACK_TARGET:
                flush()
            entries.append([name, len(data)])
            payload.extend(data)
        flush()
        files[group] = parts
    manifest = {"revision": UPSTREAM, "groups": files, "large": large}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf8")
    runtime = HERE.parent / "node_modules/@webdyne/webdyne-zeroperl"
    shutil.copyfile(runtime / "js/zeroperl.js", out / "zeroperl.js")
    shutil.copyfile(next(runtime.glob("*.wasm")), out / "perl.wasm")
    engine = assets / "_engine"
    engine.mkdir()
    (engine / "perl.wasm.gz").write_bytes(gzip.compress((out / "perl.wasm").read_bytes(), mtime=0))
    for notice in ["LICENSE", "THIRD-PARTY-NOTICES.md", "THIRD-PARTY-LICENSES.txt"]:
        shutil.copyfile(runtime / notice, engine / ("zeroperl-" + notice))
    shutil.copyfile(HERE.parent / "licenses/CGI.txt", engine / "CGI-LICENSE.txt")
    shutil.copyfile(HERE.parent / "node_modules/fflate/LICENSE", engine / "fflate-LICENSE.txt")
    shutil.copyfile(ROOT / "LICENSE", engine / "Divinum-Officium-LICENSE.txt")
    index = json.dumps(browser_files, ensure_ascii=False, separators=(",", ":")).encode()
    (engine / "files.json.gz").write_bytes(gzip.compress(index, mtime=0))
    # Use the JS API so the same build works on Windows and Linux.
    subprocess.run(["node", HERE.parent / "browser/build.mjs", str(out)], cwd=HERE.parent, check=True)
    sizes = [p.stat().st_size for p in assets.rglob("*") if p.is_file()]
    stats.update(assets=len(sizes), assetBytes=sum(sizes), largestAsset=max(sizes),
                 packs=count, wasmBytes=(out / "perl.wasm").stat().st_size)
    if len(sizes) > 20000 or max(sizes) > 25*1024*1024:
        raise ValueError("Exceeded Workers Free Static Assets limits")
    print(json.dumps(stats))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--cgi", type=Path, help="Path to the CGI.pm used by native Perl")
    args = parser.parse_args()
    cgi = args.cgi or Path(subprocess.check_output(["perl", "-MCGI", "-e", 'print $INC{"CGI.pm"}'], text=True))
    dest = HERE / "generated"
    if dest.is_symlink():
        raise ValueError("Unexpected generated symlink")
    with tempfile.TemporaryDirectory(dir=HERE, prefix=".build-") as staging:
        staged = Path(staging) / "generated"
        build(staged, cgi.resolve(strict=True))
        if dest.is_dir():
            dest.rename(Path(staging) / "previous")
        staged.rename(dest)
