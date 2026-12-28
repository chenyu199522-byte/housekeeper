"""Package a freshly built Luna directory before running any fixtures."""
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def package(root, out):
    manifest = Path(__file__).resolve().parents[1] / "desktop" / "package.json"
    version = json.loads(manifest.read_text(encoding="utf-8"))["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Expected a release version")
    if json.loads((root / "release.json").read_text()) != {"version": version}:
        raise ValueError("Luna and desktop versions differ")
    bridge = sha256((root / "bridge.cjs").read_bytes()).hexdigest()
    if (root / "bridge.cjs.sha256").read_text().strip() != bridge + "  bridge.cjs":
        raise ValueError("Bridge checksum mismatch")
    paths = {}
    for entry in root.rglob("*"):
        name = entry.relative_to(root).as_posix()
        if entry.is_symlink() or entry.name.startswith("."):
            raise ValueError("Unexpected package entry " + name)
        if entry.is_dir():
            if name not in {"updates", "skills", "skills/housekeeper-luna", "distribution-licenses",
                            "distribution-licenses/npm", "distribution-licenses/fonts", "distribution-licenses/other"}:
                raise ValueError("Unexpected folder " + name)
            continue
        if not entry.is_file() or (entry.suffix not in {".md", ".txt", ".cjs", ".mjs", ".sha256"} and
            name not in {"updates/public.pem", "release.json", "NOTICE", "LICENSE", "LICENSE-KatanOS", "AUTHORS",
                         "card-offers-LICENSE", "Bank-Bonus-Tracker-LICENSE"}):
            raise ValueError("Unexpected file " + name)
        paths[name] = entry
    for required in ("LICENSE", "NOTICE", "LICENSE-KatanOS", "AUTHORS", "THIRD_PARTY_NOTICES.md",
                     "Bank-Bonus-Tracker-LICENSE", "card-offers-LICENSE", "distribution-licenses/INDEX.md",
                     "luna.cjs", "runtime.cjs", "skills/housekeeper-luna/SKILL.md", "README.md",
                     "update.cjs", "update-slots.cjs", "updates/client.cjs", "updates/delta.cjs", "UPDATE.md"):
        if required not in paths:
            raise ValueError("Missing " + required)
    out.mkdir(parents=True, exist_ok=True)
    artifact = out / f"Housekeeper-{version}-Luna-Linux-x64.zip"
    with ZipFile(artifact, "x") as archive:
        for name, source in sorted(paths.items()):
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, source.read_bytes(), compress_type=ZIP_DEFLATED)
    with ZipFile(artifact) as archive:
        if archive.testzip() or any(archive.read(k) != p.read_bytes() for k, p in paths.items()):
            raise ValueError("Package verification failed")
    line = sha256(artifact.read_bytes()).hexdigest() + "  " + artifact.name
    with Path(str(artifact) + ".sha256").open("x", encoding="ascii", newline="\n") as output:
        output.write(line + "\n")
    print(line)


if __name__ == "__main__":
    package(Path(sys.argv[1]), Path(sys.argv[2]))
