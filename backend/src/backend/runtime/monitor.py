"""Bounded operational counters. No names, biometric data, tokens or request bodies."""
from collections import Counter, deque
from datetime import datetime, timezone
import math
import os
from pathlib import Path
import shutil
from threading import Lock


class Monitor:
    def __init__(self):
        self.lock = Lock()
        self.day = None
        self.counts = Counter()
        self.latencies = deque(maxlen=1000)
        self.stations = {}
        self.started = datetime.now(timezone.utc)

    def record(self, path, code, ms, matched=False):
        if not path.startswith("/api/"):
            return
        with self.lock:
            day = datetime.now(timezone.utc).date()
            if self.day != day:
                self.day = day
                self.counts.clear()
                self.latencies.clear()
            self.counts["requests"] += 1
            if code == 429:
                self.counts["busy"] += 1
            if path in ("/api/identify", "/api/identify/batch", "/api/recognize"):
                self.counts["recognitions"] += 1
                self.counts["matches"] += int(matched and code == 200)
                self.latencies.append(ms)

    def pulse(self, device, camera):
        with self.lock:
            self.stations[device] = (datetime.now(timezone.utc), camera)

    def snapshot(self, devices):
        now = datetime.now(timezone.utc)
        with self.lock:
            times = sorted(self.latencies)
            data = {k: self.counts[k] for k in ("requests", "recognitions", "matches", "busy")}
            stations = []
            for row in devices:
                seen, active = self.stations.get(row["id"], (None, False))
                stations.append(dict(id=row["id"], label=row["label"], seen=seen,
                                     online=bool(seen and (now-seen).total_seconds() < 155), camera=active))
        disk = shutil.disk_usage("/app" if Path("/app").exists() else ".")
        return dict(**data, stations=stations, started=self.started,
                    version=os.getenv("CLOCK_REVISION", "local")[:12],
                    p95=round(times[math.ceil(len(times)*.95)-1]) if times else None,
                    mean=round(sum(times)/len(times)) if times else None,
                    disk_free=round(disk.free/2**30, 1), disk_percent=round(disk.used*100/disk.total),
                    load=round(os.getloadavg()[0], 2) if hasattr(os, "getloadavg") else None,
                    memory_mb=memory())


def memory():
    try:
        return int(Path("/sys/fs/cgroup/memory.current").read_text())//1048576
    except (OSError, ValueError):
        return None
