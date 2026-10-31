"""Compare untouched official HAR builds; only tar metadata and map key order may vary."""
import hashlib
import io
import json
import sys
import tarfile
import zipfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def har_payload(data):
    result = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        for entry in archive.getmembers():
            assert entry.name not in result, "Duplicate HAR entry"
            assert entry.isfile() or entry.isdir(), "Unexpected HAR entry type"
            content = archive.extractfile(entry).read() if entry.isfile() else b""
            # JSON object order has no SourceMap meaning; arrays and every field remain exact.
            if entry.name == "package/ets/sourceMaps.map":
                content = json.dumps(json.loads(content), sort_keys=True, ensure_ascii=False,
                                     separators=(",", ":")).encode()
            result[entry.name] = [entry.mode, "file" if entry.isfile() else "directory", sha(content)]
    return result


def entries(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        result = {}
        for item in archive.infolist():
            assert item.filename not in result, "Duplicate ZIP entry"
            result[item.filename] = [item.external_attr, archive.read(item)]
        return result


original, rebuilt = (open(file, "rb").read() for file in sys.argv[1:3])
left, right = entries(original), entries(rebuilt)
assert left.keys() == right.keys(), "Distribution entry names differ"
har_name = "ohmate/core/ohmate-debug-kit.har"
manifest_name = "ohmate/core/manifest.json"
jar_name = next(name for name in left if name.endswith(".jar"))
assert len([name for name in left if name.endswith(".jar")]) == 1
payload = har_payload(left[har_name][1])
assert payload == har_payload(right[har_name][1]), "HAR compiled content differs"
assert any(name.endswith(".abc") for name in payload), "Missing compiled bytecode"
for bundle in [left, right]:
    manifest = json.loads(bundle[manifest_name][1])
    for name, identity in manifest["files"].items():
        assert sha(bundle["ohmate/core/" + name][1]) == identity, "Distribution manifest mismatch"
    jar = entries(bundle[jar_name][1])
    for name in [har_name, manifest_name]:
        assert bundle[name][1] == jar[name.removeprefix("ohmate/")][1], "JAR payload differs from distribution"
for name in left:
    assert left[name][0] == right[name][0], "ZIP permissions differ"
    if name not in [har_name, manifest_name, jar_name]:
        assert left[name][1] == right[name][1], "Distribution bytes differ: " + name
for name in [manifest_name, "core/manifest.json"]:
    a, b = (left, right) if name == manifest_name else (entries(left[jar_name][1]), entries(right[jar_name][1]))
    ma, mb = json.loads(a[name][1]), json.loads(b[name][1])
    ma["files"].pop("ohmate-debug-kit.har")
    mb["files"].pop("ohmate-debug-kit.har")
    assert ma == mb, "Non-HAR manifest identity differs"
ja, jb = entries(left[jar_name][1]), entries(right[jar_name][1])
assert ja.keys() == jb.keys(), "JAR entry names differ"
for name in ja:
    assert ja[name][0] == jb[name][0], "JAR permissions differ"
    if name not in ["core/ohmate-debug-kit.har", "core/manifest.json"]:
        assert ja[name][1] == jb[name][1], "JAR compiled bytes differ: " + name
print(json.dumps({
    "status": "passed",
    "zipByteIdentical": original == rebuilt,
    "harPayloadIdentity": sha(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()),
    "harEntries": len(payload),
    "sourceMapComparison": "All fields and arrays exact; JSON object key order ignored",
    "tarComparison": "Entry names, types, modes and contents exact; owner/time/container metadata ignored",
    "otherEntries": "Byte-for-byte identical, including compiled JVM/Ark bytecode",
}))
