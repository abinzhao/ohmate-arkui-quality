"""通过真实 PTY 给验收进程解锁。只转发 CLI 的 JSON 输出。"""
import os
import pty
import selectors
import subprocess
import sys
import time


def main():
    limit = float(sys.argv[1]) / 1000
    phrase = bytearray(sys.stdin.buffer.read(1025))
    if not 12 <= len(phrase) <= 1024:
        return 2
    master, slave = pty.openpty()
    with subprocess.Popen(sys.argv[2:], stdin=slave, stdout=subprocess.PIPE, stderr=slave) as cli:
        os.close(slave)
        deadline = time.monotonic() + limit
        try:
            with selectors.DefaultSelector() as selector:
                selector.register(master, selectors.EVENT_READ)
                selector.register(cli.stdout, selectors.EVENT_READ)
                prompt = b""
                submitted = False
                while selector.get_map() and time.monotonic() < deadline:
                    for event, _ in selector.select(max(0, deadline - time.monotonic())):
                        if event.fileobj == master:
                            try:
                                chunk = os.read(master, 4096)
                            except OSError:
                                chunk = b""
                            if not chunk:
                                selector.unregister(master)
                            elif not submitted:
                                prompt = (prompt + chunk)[-1024:]
                                if "模型加密库口令：".encode() in prompt:
                                    os.write(master, phrase + b"\r")
                                    submitted = True
                        else:
                            chunk = os.read(cli.stdout.fileno(), 65536)
                            if chunk:
                                sys.stdout.buffer.write(chunk)
                                sys.stdout.buffer.flush()
                            else:
                                selector.unregister(cli.stdout)
            return cli.wait(timeout=max(0.1, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            return 124
        finally:
            phrase[:] = bytes(len(phrase))
            os.close(master)
            if cli.poll() is None:
                cli.kill()


if __name__ == "__main__":
    raise SystemExit(main())
