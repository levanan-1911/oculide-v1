import os
import shutil
import ctypes
from typing import Dict, Any

class MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_ulong),
        ("dwMemoryLoad", ctypes.c_ulong),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]

def _read_linux_ram_mb():
    meminfo: Dict[str, int] = {}
    with open("/proc/meminfo", "r", encoding="utf-8") as f:
        for line in f:
            parts = line.split()
            if len(parts) >= 2 and parts[0].endswith(":"):
                meminfo[parts[0][:-1]] = int(parts[1])
    total_kb = meminfo.get("MemTotal", 0)
    avail_kb = meminfo.get("MemAvailable", meminfo.get("MemFree", 0))
    total_mb = total_kb // 1024
    avail_mb = avail_kb // 1024
    used_mb = max(0, total_mb - avail_mb)
    ram_pct = round((used_mb / total_mb) * 100) if total_mb > 0 else 0
    return total_mb, used_mb, ram_pct


def _read_linux_uptime_sec() -> int:
    with open("/proc/uptime", "r", encoding="utf-8") as f:
        return int(float(f.read().split()[0]))


def get_real_host_metrics() -> Dict[str, Any]:
    """Lấy các chỉ số tài nguyên thực tế của hệ điều hành máy chủ (RAM, Disk, Uptime) hỗ trợ cả Linux/Docker & Windows"""
    # 1. RAM thực tế (Linux /proc/meminfo hoặc Windows Kernel32)
    try:
        if os.name == "nt":
            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
            total_ram_mb = stat.ullTotalPhys // (1024 * 1024)
            avail_ram_mb = stat.ullAvailPhys // (1024 * 1024)
            used_ram_mb = total_ram_mb - avail_ram_mb
            ram_percent = stat.dwMemoryLoad
        else:
            total_ram_mb, used_ram_mb, ram_percent = _read_linux_ram_mb()
    except Exception:
        total_ram_mb, used_ram_mb, ram_percent = 0, 0, 0

    # 2. Ổ cứng thực tế qua shutil
    try:
        total_b, used_b, free_b = shutil.disk_usage(".")
        disk_total_gb = round(total_b / (1024 ** 3), 1)
        disk_used_gb = round(used_b / (1024 ** 3), 1)
        disk_free_gb = round(free_b / (1024 ** 3), 1)
        disk_percent = round((used_b / total_b) * 100, 1) if total_b > 0 else 0
    except Exception:
        disk_total_gb, disk_used_gb, disk_free_gb, disk_percent = 0.0, 0.0, 0.0, 0.0

    # 3. Uptime hệ thống thực tế (Linux /proc/uptime hoặc Windows GetTickCount64)
    try:
        if os.name == "nt":
            uptime_sec = ctypes.windll.kernel32.GetTickCount64() // 1000
        else:
            uptime_sec = _read_linux_uptime_sec()
        days = uptime_sec // 86400
        hours = (uptime_sec % 86400) // 3600
        minutes = (uptime_sec % 3600) // 60
        uptime_str = f"{days}d {hours}h {minutes}m" if days > 0 else f"{hours}h {minutes}m"
    except Exception:
        uptime_str = "N/A"

    return {
        "ram_total_mb": total_ram_mb,
        "ram_used_mb": used_ram_mb,
        "ram_percent": ram_percent,
        "disk_total_gb": disk_total_gb,
        "disk_used_gb": disk_used_gb,
        "disk_free_gb": disk_free_gb,
        "disk_percent": disk_percent,
        "uptime": uptime_str,
    }
