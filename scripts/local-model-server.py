"""真实本地Transformers推理验收服务；仅回环监听，不改写生成内容，不进入产品ZIP。"""
import json
import hashlib
import importlib.metadata
from pathlib import Path
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer
from lmformatenforcer import JsonSchemaParser, TokenEnforcer, TokenEnforcerTokenizerData

root = Path(sys.argv[1]).resolve()
manifest = json.loads((root / "verification.json").read_text())
model_id = manifest["repository"]
artifact_hashes = {}
for entry in manifest["files"]:
    file = root / entry["name"]
    if file.is_symlink() or file.resolve().parent != root or not file.is_file():
        raise ValueError("model artifact path")
    digest = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    actual = digest.hexdigest()
    if actual != entry["sha256"]:
        raise ValueError("model artifact changed")
    artifact_hashes[entry["name"]] = actual
tokenizer = AutoTokenizer.from_pretrained(root, local_files_only=True, trust_remote_code=False)
# 依据LMFE v0.10.6 MIT公开tokenizer adapter；只使用当前Transformers公开generate回调，
# 避开旧诊断适配器的已删除LogitsWarper，不修改第三方或模型输出。
zero = tokenizer.encode("0")[-1]
special = set(tokenizer.all_special_ids)
regular = []
for token_id in range(len(tokenizer)):
    if token_id not in special:
        after_zero = tokenizer.decode([zero, token_id])[1:]
        alone = tokenizer.decode([token_id])
        regular.append((token_id, after_zero, len(after_zero) > len(alone)))
tokenizer_data = TokenEnforcerTokenizerData(regular, lambda tokens: tokenizer.decode(tokens).rstrip("�"),
                                          tokenizer.eos_token_id)
device = "mps" if torch.backends.mps.is_available() else "cpu"
model = AutoModelForCausalLM.from_pretrained(root, local_files_only=True, trust_remote_code=False,
    dtype=torch.float16 if device == "mps" else torch.float32).to(device)
model.eval()
identity = {
    "model": model_id, "revision": manifest["revision"], "artifacts": artifact_hashes,
    "runtime": {"torch": torch.__version__, "transformers": importlib.metadata.version("transformers"),
                "lm-format-enforcer": importlib.metadata.version("lm-format-enforcer"),
                "device": device, "dtype": str(model.dtype)},
    "generation": {"do_sample": False, "max_new_tokens": 1500, "contextLimit": 8192,
                   "responseFormat": "json_object", "constraint": "JSON syntax only"},
    "serverHash": hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
}
lock = threading.Lock()
metrics = []
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass
    def do_GET(self):
        if self.path == "/v1/ohmate-identity":
            return self.send(identity)
        data = {"data": [{"id": model_id, "revision": manifest["revision"]}],
                "device": device, "formatConstraint": "lm-format-enforcer@" +
                importlib.metadata.version("lm-format-enforcer") + " · JSON object only",
                "inferences": metrics}
        self.send(data)
    def send(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
    def do_POST(self):
        if self.path != "/v1/chat/completions":
            return self.send({"error": "unknown endpoint"}, 404)
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= 256 * 1024:
            return self.send({"error": "request size"}, 400)
        request = json.loads(self.rfile.read(size))
        if request["model"] != model_id:
            return self.send({"error": "model id"}, 400)
        prompt = tokenizer.apply_chat_template(request["messages"], tokenize=False, add_generation_prompt=True)
        started = time.monotonic()
        with lock, torch.inference_mode():
            inputs = tokenizer(prompt, return_tensors="pt").to(device)
            if inputs["input_ids"].shape[1] > 8192:
                return self.send({"error": "context limit"}, 400)
            # 实现OpenAI json_object请求，仅限制语法；不固定键名、候选或证据值。
            enforcer = TokenEnforcer(tokenizer_data, JsonSchemaParser(None))
            prefix = (lambda _batch, tokens: enforcer.get_allowed_tokens(tokens.tolist())) \
                if request.get("response_format", {}).get("type") == "json_object" else None
            output = model.generate(**inputs, max_new_tokens=min(1500, int(request.get("max_tokens", 1500))),
                                    do_sample=False, prefix_allowed_tokens_fn=prefix)
            answer = tokenizer.decode(output[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True)
        elapsed = round(time.monotonic() - started, 3)
        metrics.append({"elapsedSeconds": elapsed, "inputTokens": inputs["input_ids"].shape[1],
                        "outputTokens": output.shape[1] - inputs["input_ids"].shape[1]})
        self.send({"model": model_id, "choices": [{"message": {"role": "assistant", "content": answer}}]})
print(json.dumps({"status": "ready", "device": device, "model": model_id,
                  "revision": manifest["revision"], "parameterCount": sum(p.numel() for p in model.parameters())}), flush=True)
HTTPServer(("127.0.0.1", 18691), Handler).serve_forever()
