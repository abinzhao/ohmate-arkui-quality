"""仅下载公开、固定版本、safe tensors模型作为本机验收输入；不进入插件ZIP。"""
import hashlib
import json
from pathlib import Path
import sys
import urllib.request

repository = "Qwen/Qwen2.5-1.5B-Instruct"
revision = "989aa7980e4cf806f80c7fef2b1adb7bc71aa306"
target = Path(sys.argv[1]).resolve()
if not target.parent.is_dir():
    raise ValueError("先确认下载目录的父目录存在")
target.mkdir(exist_ok=True)
with urllib.request.urlopen(f"https://huggingface.co/api/models/{repository}/revision/{revision}?blobs=true", timeout=30) as response:
    metadata = json.load(response)
assert metadata["sha"] == revision and metadata["cardData"]["license"] == "apache-2.0"
allowed = {"LICENSE", "README.md", "config.json", "generation_config.json", "merges.txt",
           "model.safetensors", "tokenizer.json", "tokenizer_config.json", "vocab.json"}
files = []
for entry in metadata["siblings"]:
    name = entry["rfilename"]
    if name not in allowed:
        continue
    destination = target / name
    expected = entry.get("lfs", {}).get("sha256")
    if destination.is_file() and destination.stat().st_size == entry["size"]:
        digest = hashlib.sha256(destination.read_bytes()).hexdigest()
        if expected and digest != expected:
            raise ValueError("已有模型文件校验失败")
    else:
        pending = target / (name + ".pending")
        digestor = hashlib.sha256()
        size = 0
        with urllib.request.urlopen(f"https://huggingface.co/{repository}/resolve/{revision}/{name}", timeout=60) as response, pending.open("wb") as output:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)
                digestor.update(chunk)
                size += len(chunk)
        digest = digestor.hexdigest()
        assert size == entry["size"] and (not expected or digest == expected), name
        pending.rename(destination)
    files.append({"name": name, "bytes": entry["size"], "sha256": digest})
    print(f"{name}: verified", flush=True)
(target / "verification.json").write_text(json.dumps({"repository": repository, "revision": revision,
    "license": "Apache-2.0", "files": files, "purpose": "isolated local IDE development verification"}, indent=2))
