#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave2 fixed-rate database load generator.

Standard library only (Python 3.9+). Runs on the driver VM and speaks the
native wire protocols, so no extra client package is downloaded and the
generator is pinned by the measurement commit:

  postgres  frontend/backend protocol v3, SCRAM-SHA-256, simple queries
  redis     RESP2
  mongo     OP_MSG + BSON, SCRAM-SHA-256

Modes:
  seed  wait until the server accepts an authenticated connection, then load
        the fixed dataset (idempotent). Run before the idle window.
  load  open --clients connections and issue operations on a fixed open-loop
        schedule (rate operations per second in total) for --duration seconds.
        Writes a JSON summary. Exit 0 when the summary is written and the
        failure rate is at most 1% and at least 95% of the scheduled
        operations completed; otherwise exit 99 (the same code k6 uses).

Profiles are in ../images.json.
"""
import argparse
import base64
import hashlib
import hmac
import json
import os
import random
import socket
import struct
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SPEC = os.path.join(os.path.dirname(HERE), "images.json")
USER = "cwmbench"
# Fixed benchmark-only value for a throwaway server on an isolated network.
BENCH_SECRET = "cwm-bench-only-not-a-secret"
DB = "bench"
MAX_FAILED_RATE = 0.01
MIN_ACHIEVED = 0.95


class Conn:
    def __init__(self, host, port, timeout=30):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.buf = self.sock.makefile("rb")

    def send(self, data):
        self.sock.sendall(data)

    def recv(self, n):
        data = self.buf.read(n)
        if len(data) != n:
            raise ConnectionError("connection closed")
        return data

    def line(self):
        data = self.buf.readline()
        if not data:
            raise ConnectionError("connection closed")
        return data.rstrip(b"\r\n")

    def close(self):
        try:
            self.buf.close()
            self.sock.close()
        except OSError:
            pass


class Scram:
    """SCRAM-SHA-256 client (RFC 5802 / 7677)."""

    def __init__(self, user, secret, nonce=None):
        self.secret = secret.encode()
        self.nonce = nonce or base64.b64encode(os.urandom(18)).decode()
        self.bare = f"n={user},r={self.nonce}"
        self.server_sig = None

    def first(self):
        return ("n,," + self.bare).encode()

    def final(self, server_first):
        text = server_first.decode()
        attrs = dict(item.split("=", 1) for item in text.split(","))
        if not attrs["r"].startswith(self.nonce):
            raise RuntimeError("SCRAM nonce mismatch")
        salted = hashlib.pbkdf2_hmac("sha256", self.secret, base64.b64decode(attrs["s"]), int(attrs["i"]))
        client_key = hmac.new(salted, b"Client Key", "sha256").digest()
        stored = hashlib.sha256(client_key).digest()
        without_proof = f"c=biws,r={attrs['r']}"
        auth = f"{self.bare},{text},{without_proof}".encode()
        sig = hmac.new(stored, auth, "sha256").digest()
        proof = bytes(a ^ b for a, b in zip(client_key, sig))
        server_key = hmac.new(salted, b"Server Key", "sha256").digest()
        self.server_sig = base64.b64encode(hmac.new(server_key, auth, "sha256").digest()).decode()
        return f"{without_proof},p={base64.b64encode(proof).decode()}".encode()

    def verify(self, server_final):
        if server_final.decode().split(",")[0] != f"v={self.server_sig}":
            raise RuntimeError("SCRAM server signature mismatch")


# ---------------------------------------------------------------- postgres
class Postgres(Conn):
    def __init__(self, host, port):
        super().__init__(host, port)
        body = struct.pack("!I", 196608) + b"user\0" + USER.encode() + b"\0database\0" + DB.encode() + b"\0\0"
        self.send(struct.pack("!I", len(body) + 4) + body)
        scram = Scram("", BENCH_SECRET)
        while True:
            kind, payload = self.msg()
            if kind == b"E":
                raise RuntimeError("postgres: " + self.err(payload))
            if kind == b"R":
                code = struct.unpack("!I", payload[:4])[0]
                if code == 10:
                    if b"SCRAM-SHA-256" not in payload[4:].split(b"\0"):
                        raise RuntimeError("postgres: SCRAM-SHA-256 not offered")
                    first = scram.first()
                    self.out(b"p", b"SCRAM-SHA-256\0" + struct.pack("!i", len(first)) + first)
                elif code == 11:
                    self.out(b"p", scram.final(payload[4:]))
                elif code == 12:
                    scram.verify(payload[4:])
                elif code != 0:
                    raise RuntimeError(f"postgres: unsupported auth method {code}")
            elif kind == b"Z":
                break

    def msg(self):
        head = self.recv(5)
        return head[:1], self.recv(struct.unpack("!I", head[1:])[0] - 4)

    def out(self, kind, payload):
        self.send(kind + struct.pack("!I", len(payload) + 4) + payload)

    @staticmethod
    def err(payload):
        fields = {f[:1]: f[1:].decode(errors="replace") for f in payload.split(b"\0") if f}
        return f"{fields.get(b'C', '')} {fields.get(b'M', '')}".strip()

    def query(self, sql):
        """Run one simple-query message (one implicit transaction). Return rows."""
        self.out(b"Q", sql.encode() + b"\0")
        rows, error = [], None
        while True:
            kind, payload = self.msg()
            if kind == b"D":
                n = struct.unpack("!H", payload[:2])[0]
                pos, row = 2, []
                for _ in range(n):
                    size = struct.unpack("!i", payload[pos:pos + 4])[0]
                    pos += 4
                    if size < 0:
                        row.append(None)
                    else:
                        row.append(payload[pos:pos + size].decode())
                        pos += size
                rows.append(row)
            elif kind == b"E":
                error = self.err(payload)
            elif kind == b"Z":
                if error:
                    raise RuntimeError("postgres: " + error)
                return rows


# ---------------------------------------------------------------- redis
def resp(*args):
    out = [b"*%d\r\n" % len(args)]
    for arg in args:
        b = arg if isinstance(arg, bytes) else str(arg).encode()
        out.append(b"$%d\r\n%s\r\n" % (len(b), b))
    return b"".join(out)


class Redis(Conn):
    def reply(self):
        line = self.line()
        kind, rest = line[:1], line[1:]
        if kind == b"+":
            return rest
        if kind == b"-":
            raise RuntimeError("redis: " + rest.decode(errors="replace"))
        if kind == b":":
            return int(rest)
        if kind == b"$":
            n = int(rest)
            return None if n < 0 else self.recv(n + 2)[:-2]
        if kind == b"*":
            return [self.reply() for _ in range(int(rest))]
        raise RuntimeError(f"redis: unexpected reply {line[:40]!r}")

    def cmd(self, *args):
        self.send(resp(*args))
        return self.reply()


# ---------------------------------------------------------------- mongo
class Int64(int):
    pass


def bson_encode(doc):
    out = []
    for key, val in doc.items():
        k = key.encode() + b"\0"
        if isinstance(val, bool):
            out.append(b"\x08" + k + (b"\x01" if val else b"\x00"))
        elif isinstance(val, Int64):
            out.append(b"\x12" + k + struct.pack("<q", val))
        elif isinstance(val, int):
            out.append(b"\x10" + k + struct.pack("<i", val))
        elif isinstance(val, float):
            out.append(b"\x01" + k + struct.pack("<d", val))
        elif isinstance(val, str):
            b = val.encode()
            out.append(b"\x02" + k + struct.pack("<i", len(b) + 1) + b + b"\0")
        elif isinstance(val, bytes):
            out.append(b"\x05" + k + struct.pack("<i", len(val)) + b"\x00" + val)
        elif isinstance(val, dict):
            out.append(b"\x03" + k + bson_encode(val))
        elif isinstance(val, list):
            out.append(b"\x04" + k + bson_encode({str(i): v for i, v in enumerate(val)}))
        elif val is None:
            out.append(b"\x0a" + k)
        else:
            raise TypeError(type(val))
    body = b"".join(out)
    return struct.pack("<i", len(body) + 5) + body + b"\0"


def bson_decode(data, pos=0):
    end = pos + struct.unpack_from("<i", data, pos)[0] - 1
    pos += 4
    doc = {}
    while pos < end:
        t = data[pos]
        z = data.index(b"\0", pos + 1)
        key = data[pos + 1:z].decode()
        pos = z + 1
        if t == 0x01:
            val, = struct.unpack_from("<d", data, pos); pos += 8
        elif t in (0x02, 0x0D, 0x0E):
            n, = struct.unpack_from("<i", data, pos)
            val = data[pos + 4:pos + 3 + n].decode(errors="replace"); pos += 4 + n
        elif t in (0x03, 0x04):
            n, = struct.unpack_from("<i", data, pos)
            val = bson_decode(data, pos); pos += n
            if t == 0x04:
                val = list(val.values())
        elif t == 0x05:
            n, = struct.unpack_from("<i", data, pos)
            val = data[pos + 5:pos + 5 + n]; pos += 5 + n
        elif t == 0x07:
            val = data[pos:pos + 12].hex(); pos += 12
        elif t == 0x08:
            val = data[pos] == 1; pos += 1
        elif t in (0x09, 0x11, 0x12):
            val, = struct.unpack_from("<q", data, pos); pos += 8
        elif t in (0x0A, 0x06, 0x7F, 0xFF):
            val = None
        elif t == 0x10:
            val, = struct.unpack_from("<i", data, pos); pos += 4
        elif t == 0x13:
            val = data[pos:pos + 16]; pos += 16
        else:
            raise RuntimeError(f"bson: unsupported type {t:#x}")
        doc[key] = val
    return doc


class Mongo(Conn):
    def __init__(self, host, port):
        super().__init__(host, port)
        self.rid = 0
        scram = Scram(USER, BENCH_SECRET)
        r = self.cmd("admin", {"saslStart": 1, "mechanism": "SCRAM-SHA-256", "payload": scram.first(),
                               "autoAuthorize": 1, "options": {"skipEmptyExchange": True}})
        r = self.cmd("admin", {"saslContinue": 1, "conversationId": r["conversationId"],
                               "payload": scram.final(r["payload"])})
        scram.verify(r["payload"])
        if not r.get("done"):
            r = self.cmd("admin", {"saslContinue": 1, "conversationId": r["conversationId"], "payload": b""})
            if not r.get("done"):
                raise RuntimeError("mongo: authentication did not finish")

    def cmd(self, db, command):
        self.rid += 1
        doc = dict(command)
        doc["$db"] = db
        body = struct.pack("<I", 0) + b"\x00" + bson_encode(doc)
        self.send(struct.pack("<iiii", 16 + len(body), self.rid, 0, 2013) + body)
        length, _, _, opcode = struct.unpack("<iiii", self.recv(16))
        reply = self.recv(length - 16)
        if opcode != 2013 or reply[4] != 0:
            raise RuntimeError("mongo: unexpected reply")
        r = bson_decode(reply, 5)
        if r.get("ok") != 1 or r.get("writeErrors") or r.get("writeConcernError"):
            raise RuntimeError(f"mongo: {r.get('errmsg') or r.get('writeErrors') or r.get('writeConcernError')}")
        return r


# ---------------------------------------------------------------- profiles
def filler(n, size):
    """Deterministic, poorly compressible text so storage cost is realistic."""
    out = ""
    i = 0
    while len(out) < size:
        out += hashlib.sha256(f"{n}:{i}".encode()).hexdigest()
        i += 1
    return out[:size]


class PostgresProfile:
    connect = Postgres
    # pgbench-shaped schema at scale 1 (100,000 accounts, 10 tellers, 1 branch).
    ACCOUNTS = 100000

    def seed(self, c):
        c.query("DROP TABLE IF EXISTS pgbench_accounts, pgbench_branches, pgbench_tellers, pgbench_history")
        c.query("CREATE TABLE pgbench_branches(bid int PRIMARY KEY, bbalance int, filler char(88));"
                "CREATE TABLE pgbench_tellers(tid int PRIMARY KEY, bid int, tbalance int, filler char(84));"
                "CREATE TABLE pgbench_accounts(aid int PRIMARY KEY, bid int, abalance int, filler char(84));"
                "CREATE TABLE pgbench_history(tid int, bid int, aid int, delta int, mtime timestamp, filler char(22))")
        c.query("INSERT INTO pgbench_branches VALUES (1, 0, NULL);"
                "INSERT INTO pgbench_tellers SELECT g, 1, 0, NULL FROM generate_series(1, 10) g;"
                f"INSERT INTO pgbench_accounts SELECT g, 1, 0, '' FROM generate_series(1, {self.ACCOUNTS}) g")
        c.query("VACUUM ANALYZE")
        n = int(c.query("SELECT count(*) FROM pgbench_accounts")[0][0])
        if n != self.ACCOUNTS:
            raise RuntimeError(f"postgres seed count {n}")
        return {"accounts": n}

    def op(self, c, rng, i):
        # The pgbench default (TPC-B-like) transaction, sent as one message.
        aid, tid, delta = rng.randint(1, self.ACCOUNTS), rng.randint(1, 10), rng.randint(-5000, 5000)
        rows = c.query(
            f"UPDATE pgbench_accounts SET abalance = abalance + {delta} WHERE aid = {aid};"
            f"SELECT abalance FROM pgbench_accounts WHERE aid = {aid};"
            f"UPDATE pgbench_tellers SET tbalance = tbalance + {delta} WHERE tid = {tid};"
            f"UPDATE pgbench_branches SET bbalance = bbalance + {delta} WHERE bid = 1;"
            f"INSERT INTO pgbench_history (tid, bid, aid, delta, mtime) VALUES ({tid}, 1, {aid}, {delta}, CURRENT_TIMESTAMP)")
        if len(rows) != 1:
            raise RuntimeError("postgres: no row")


class RedisProfile:
    connect = Redis
    KEYS = 100000
    EXTRA = 100000
    VALUE = b"v" * 256

    def seed(self, c):
        c.cmd("FLUSHALL")
        for start in range(0, self.KEYS, 1000):
            c.send(b"".join(resp("SET", f"key:{k}", self.VALUE) for k in range(start, start + 1000)))
            for _ in range(1000):
                c.reply()
        n = c.cmd("DBSIZE")
        if n != self.KEYS:
            raise RuntimeError(f"redis seed count {n}")
        return {"keys": n}

    def op(self, c, rng, i):
        # 60% GET on the seeded keys, 40% SET into a bounded second key space.
        if i % 5 < 2:
            c.cmd("SET", f"new:{((i // 5) * 2 + i % 5) % self.EXTRA}", self.VALUE)
        elif c.cmd("GET", f"key:{rng.randrange(self.KEYS)}") is None:
            raise RuntimeError("redis: missing key")


class MongoProfile:
    connect = Mongo
    DOCS = 10000
    EXTRA = 50000
    TEXT = [filler(n, 256) for n in range(64)]

    def doc(self, n):
        return {"_id": n, "group": n % 100, "value": n % 1000, "payload": self.TEXT[n % 64]}

    def event(self, n):
        # Unique bytes, so inserted documents are not compressed away in cache.
        return {"_id": n, "group": n % 100, "value": n % 1000, "payload": random.Random(n).randbytes(2048)}

    def seed(self, c):
        for coll in ("items", "events"):
            try:
                c.cmd(DB, {"drop": coll})
            except RuntimeError:
                pass
        c.cmd(DB, {"create": "events"})
        c.cmd(DB, {"createIndexes": "items", "indexes": [{"key": {"group": 1}, "name": "group_1"}]})
        for start in range(0, self.DOCS, 1000):
            c.cmd(DB, {"insert": "items", "documents": [self.doc(n) for n in range(start, start + 1000)]})
        n = c.cmd(DB, {"count": "items"})["n"]
        if n != self.DOCS:
            raise RuntimeError(f"mongo seed count {n}")
        return {"documents": n}

    def op(self, c, rng, i):
        # 60% find by _id on the seeded documents, 40% insert (in-place update past EXTRA).
        if i % 5 < 2:
            n = (i // 5) * 2 + i % 5
            if n < self.EXTRA:
                c.cmd(DB, {"insert": "events", "documents": [self.event(n)]})
            else:
                c.cmd(DB, {"update": "events", "updates": [{"q": {"_id": n % self.EXTRA}, "u": {"$inc": {"value": 1}}}]})
        else:
            r = c.cmd(DB, {"find": "items", "filter": {"_id": rng.randrange(self.DOCS)}, "limit": 1, "singleBatch": True})
            if not r["cursor"]["firstBatch"]:
                raise RuntimeError("mongo: missing document")


PROFILES = {"postgres": PostgresProfile, "redis": RedisProfile, "mongo": MongoProfile}


def connect_retry(profile, host, port, wait):
    deadline = time.monotonic() + wait
    while True:
        try:
            return profile.connect(host, port)
        except Exception:
            if time.monotonic() >= deadline:
                raise
            time.sleep(2)


def percentile(values, q):
    if not values:
        return None
    return round(values[min(len(values) - 1, int(q * len(values)))], 3)


def run_load(profile, host, port, rate, clients, duration):
    conns = [connect_retry(profile, host, port, 60) for _ in range(clients)]
    total = int(round(rate * duration))
    results = [None] * clients
    t0 = time.monotonic()
    started = time.time()

    def worker(w):
        c = conns[w]
        rng = random.Random(1000 + w)
        lat, failed, errors, max_lag = [], 0, [], 0.0
        for i in range(w, total, clients):
            due = t0 + i / rate
            now = time.monotonic()
            if due > now:
                time.sleep(due - now)
                now = time.monotonic()
            if now - t0 > duration + 10:
                break
            max_lag = max(max_lag, now - due)
            try:
                if c is None:
                    c = profile.connect(host, port)
                profile.op(c, rng, i)
                lat.append((time.monotonic() - now) * 1000.0)
            except Exception as err:
                failed += 1
                if len(errors) < 3:
                    errors.append(str(err)[:200])
                if c is not None:
                    c.close()
                c = None
        if c is not None:
            c.close()
        results[w] = (lat, failed, errors, max_lag)

    threads = [threading.Thread(target=worker, args=(w,)) for w in range(clients)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    rest = t0 + duration - time.monotonic()
    if rest > 0:
        time.sleep(rest)
    elapsed = time.monotonic() - t0
    lat = sorted(v for r in results for v in r[0])
    failed = sum(r[1] for r in results)
    attempted = len(lat) + failed
    return {
        "tool": "db-load.py",
        "targetRate": rate,
        "clients": clients,
        "durationSeconds": duration,
        "startedEpochS": round(started, 3),
        "endedEpochS": round(time.time(), 3),
        "scheduled": total,
        "operations": attempted,
        "succeeded": len(lat),
        "failed": failed,
        "failedRate": round(failed / attempted, 6) if attempted else 1.0,
        "achievedRate": round(len(lat) / elapsed, 3),
        "maxScheduleLagSeconds": round(max(r[3] for r in results), 3),
        "latencyMs": {"med": percentile(lat, 0.5), "p95": percentile(lat, 0.95), "p99": percentile(lat, 0.99),
                      "max": round(lat[-1], 3) if lat else None},
        "errors": [e for r in results for e in r[2]][:5],
    }


def load_ok(summary):
    return (summary["scheduled"] > 0 and summary["failedRate"] <= MAX_FAILED_RATE
            and summary["succeeded"] >= MIN_ACHIEVED * summary["scheduled"])


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("mode", choices=["seed", "load"])
    p.add_argument("--image", required=True, choices=sorted(PROFILES))
    p.add_argument("--host", required=True)
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--duration", type=float, default=660)
    p.add_argument("--rate", type=float, default=None, help="override for local experiments only")
    p.add_argument("--out", required=True)
    a = p.parse_args(argv)
    with open(SPEC) as handle:
        spec = {i["key"]: i for i in json.load(handle)["images"]}[a.image]["load"]
    profile = PROFILES[a.image]()
    if a.mode == "seed":
        c = connect_retry(profile, a.host, a.port, 180)
        c.sock.settimeout(300)
        doc = {"image": a.image, "seeded": profile.seed(c), "atEpochS": round(time.time(), 3)}
        c.close()
        code = 0
    else:
        doc = run_load(profile, a.host, a.port, a.rate or spec["rate"], spec["clients"], a.duration)
        doc["image"] = a.image
        code = 0 if load_ok(doc) else 99
    with open(a.out, "w") as handle:
        json.dump(doc, handle, indent=2, sort_keys=True)
    return code


if __name__ == "__main__":
    sys.exit(main())
