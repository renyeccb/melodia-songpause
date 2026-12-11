#!/usr/bin/env python3
"""把插件打包成 Melodia 可导入的 .melodiaplugin（zip）。

只打包白名单内的 plugin.json / main.js / ui/*.json，避免导入时出现“忽略文件”的提示。
"""
import hashlib
import json
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
FILES = ["plugin.json", "main.js", "ui/panel.json"]

LIMITS = {
    "plugin.json": 256 * 1024,
    "main.js": 2 * 1024 * 1024,
    "ui/panel.json": 256 * 1024,
}


def main() -> int:
    manifest_path = os.path.join(ROOT, "plugin.json")
    with open(manifest_path, encoding="utf-8") as fh:
        manifest = json.load(fh)

    version = manifest["version"]
    out = os.path.join(ROOT, f"songpause-{version}.melodiaplugin")

    for name in FILES:
        path = os.path.join(ROOT, name)
        size = os.path.getsize(path)
        if size > LIMITS[name]:
            print(f"{name} 超过大小上限：{size} > {LIMITS[name]}")
            return 1

    if os.path.exists(out):
        os.remove(out)

    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for name in FILES:
            zf.write(os.path.join(ROOT, name), arcname=name)

    data = open(out, "rb").read()
    digest = hashlib.sha256(data).hexdigest()
    print(f"已生成 {out}")
    print(f"大小 {len(data)} 字节")
    print(f"sha256 {digest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
