#!/usr/bin/env python3
"""Assemble a deployable CopyLive bundle (zip or directory) from web/, api/, data/, and cl-data/."""
import argparse
import os
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def assemble(out_dir: Path, keys_file: Path | None = None) -> None:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. Copy web/ contents to bundle root
    shutil.copytree(ROOT / "web", out_dir, dirs_exist_ok=True)

    # 2. Copy api/
    shutil.copytree(ROOT / "api", out_dir / "api", dirs_exist_ok=True)

    # 3. Copy data/ (exclude schema from runtime bundle)
    data_dst = out_dir / "data"
    data_dst.mkdir(parents=True, exist_ok=True)
    for name in (".htaccess", "streamers.json"):
        src = ROOT / "data" / name
        if src.is_file():
            shutil.copy2(src, data_dst / name)

    # 4. Copy cl-data/ protection and optional local keys.php (never committed)
    cl_dst = out_dir / "cl-data"
    cl_dst.mkdir(parents=True, exist_ok=True)
    ht = ROOT / "cl-data" / ".htaccess"
    if ht.is_file():
        shutil.copy2(ht, cl_dst / ".htaccess")
    if keys_file and keys_file.is_file():
        shutil.copy2(keys_file, cl_dst / "keys.php")


def make_zip(src_dir: Path, zip_path: Path) -> None:
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for root, dirs, files in os.walk(src_dir):
            rel_root = os.path.relpath(root, src_dir)
            dirs[:] = [
                d for d in dirs
                if os.path.normpath(os.path.join(rel_root, d)) != os.path.join("cl-data", "cache")
            ]
            for f in files:
                full = Path(root) / f
                arc = os.path.normpath(os.path.relpath(full, src_dir))
                zf.write(full, arc)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build CopyLive deployable bundle.")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "dist-site", help="Assembled directory output")
    parser.add_argument("--zip", type=Path, default=None, help="Optional zip archive output path")
    parser.add_argument("--keys", type=Path, default=None, help="Optional local cl-data/keys.php to include")
    args = parser.parse_args()

    assemble(args.out_dir, args.keys)
    print(f"Assembled {args.out_dir}")
    if args.zip:
        make_zip(args.out_dir, args.zip)
        print(f"Packaged {args.zip} ({args.zip.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
