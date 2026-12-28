#!/usr/bin/env python3
"""Serve-protocol test: spawns `yous-engine serve` and exercises the
binary framing (uint32 LE header length + JSON header + payload),
including error handling that must not kill the server."""
import json
import struct
import subprocess
import sys


def send(proc, header, payload=b""):
    header = dict(header)
    header["payloadBytes"] = len(payload)
    raw = json.dumps(header).encode()
    proc.stdin.write(struct.pack("<I", len(raw)) + raw + payload)
    proc.stdin.flush()


def send_raw_payload_len(proc, header, payload, declared_len):
    header = dict(header)
    header["payloadBytes"] = declared_len
    raw = json.dumps(header).encode()
    proc.stdin.write(struct.pack("<I", len(raw)) + raw + payload)
    proc.stdin.flush()


def recv(proc):
    head = proc.stdout.read(4)
    assert len(head) == 4, "EOF while reading header length"
    (length,) = struct.unpack("<I", head)
    raw = proc.stdout.read(length)
    assert len(raw) == length, "EOF while reading header"
    header = json.loads(raw.decode())
    payload = proc.stdout.read(header.get("payloadBytes", 0))
    assert len(payload) == header.get("payloadBytes", 0), "short payload"
    return header, payload


def main():
    exe = sys.argv[1]
    proc = subprocess.Popen(
        [exe, "serve", "--threads", "2"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    try:
        # info
        send(proc, {"cmd": "info"})
        header, payload = recv(proc)
        assert header["ok"] is True, header
        assert header["engine"] == "yous-engine", header
        assert "simd" in header and "backends" in header, header
        assert payload == b""
        print("info ok, simd =", header["simd"])

        # processFrame color: 4x2, brightness only
        w, h = 4, 2
        frame = bytes([100, 100, 100, 255] * (w * h))
        send(proc, {"cmd": "processFrame", "op": "color", "width": w,
                    "height": h, "params": {"brightness": 0.1}}, frame)
        header, payload = recv(proc)
        assert header["ok"] is True, header
        assert len(payload) == w * h * 4
        # 100/255 + 0.1 = 0.492 -> ~125/126
        assert abs(payload[0] - 126) <= 1, payload[0]
        assert payload[3] == 255, "alpha preserved"
        assert header["checksum"].startswith("0x")
        print("processFrame color ok")

        # processFrame blend: multiply grey 128 over grey 128 -> ~64
        base = bytes([128, 128, 128, 255] * 4)
        top = bytes([128, 128, 128, 255] * 4)
        send(proc, {"cmd": "processFrame", "op": "blend", "width": 2,
                    "height": 2, "params": {"mode": "multiply",
                                            "opacity": 1.0}}, base + top)
        header, payload = recv(proc)
        assert header["ok"] is True, header
        assert abs(payload[0] - 64) <= 1, payload[0]
        print("processFrame blend ok")

        # processFrame denoise: flat field with single-pixel noise.
        w, h = 33, 19
        noisy = bytearray()
        for y in range(h):
            for x in range(w):
                v = 255 if (x + y) % 7 == 0 else 128
                noisy += bytes([v, v, v, 173])
        send(proc, {"cmd": "processFrame", "op": "denoise", "width": w,
                    "height": h, "params": {"strength": 0.8}}, bytes(noisy))
        header, payload = recv(proc)
        assert header["ok"] is True, header
        assert header["op"] == "denoise", header
        assert len(payload) == w * h * 4
        assert payload != bytes(noisy), "denoise must change noisy pixels"
        assert all(payload[i + 3] == 173 for i in range(0, len(payload), 4)), \
            "denoise preserves alpha"
        print("processFrame denoise ok")

        # processAudio: limiter ceiling -6 dB (~0.501)
        frames, channels = 1000, 2
        samples = struct.pack("<%df" % (frames * channels),
                              *([0.95, -0.95] * frames))
        send(proc, {"cmd": "processAudio", "frames": frames,
                    "channels": channels, "gainDb": 6.0, "pan": 0.0,
                    "ceilingDb": -6.0}, samples)
        header, payload = recv(proc)
        assert header["ok"] is True, header
        out = struct.unpack("<%df" % (frames * channels), payload)
        peak = max(abs(v) for v in out)
        assert peak <= 0.502, peak
        print("processAudio ok, peak =", round(peak, 4))

        # bench via protocol
        send(proc, {"cmd": "bench", "width": 320, "height": 180,
                    "frames": 5, "threads": 2, "op": "color"})
        header, _ = recv(proc)
        assert header["ok"] is True and header["fps"] > 0, header
        print("bench ok, fps =", header["fps"])

        # bench denoise must run and report the denoise operation.
        send(proc, {"cmd": "bench", "width": 320, "height": 180,
                    "frames": 3, "threads": 2, "op": "denoise"})
        header, _ = recv(proc)
        assert header["ok"] is True and header["fps"] > 0, header
        assert header["op"] == "denoise", header
        print("bench denoise ok, fps =", header["fps"])

        # Payload size mismatch -> error, server stays alive.
        send_raw_payload_len(
            proc,
            {"cmd": "processFrame", "op": "color", "width": 10,
             "height": 10},
            b"\x00" * 10, 10)  # declares 10, needs 400
        header, _ = recv(proc)
        assert header["ok"] is False and "error" in header, header
        print("payload mismatch error ok:", header["error"])

        # Oversized frame (>64MP) -> error, server stays alive. The
        # payload declared matches what we actually send (0 bytes), so
        # the stream stays in sync; the size check fires first.
        send(proc, {"cmd": "processFrame", "op": "color", "width": 10000,
                    "height": 10000})
        header, _ = recv(proc)
        assert header["ok"] is False, header
        print("oversize frame error ok:", header["error"])

        # Unknown command -> error, server stays alive.
        send(proc, {"cmd": "frobnicate"})
        header, _ = recv(proc)
        assert header["ok"] is False, header
        print("unknown cmd error ok")

        # Still alive after all those errors.
        send(proc, {"cmd": "info"})
        header, _ = recv(proc)
        assert header["ok"] is True, header
        print("server still alive after errors")

        # shutdown -> ok, clean exit 0.
        send(proc, {"cmd": "shutdown"})
        header, _ = recv(proc)
        assert header["ok"] is True, header
        rc = proc.wait(timeout=10)
        assert rc == 0, rc
        print("shutdown ok, exit code 0")
    finally:
        if proc.poll() is None:
            proc.kill()
    print("PASS protocol")


if __name__ == "__main__":
    main()
