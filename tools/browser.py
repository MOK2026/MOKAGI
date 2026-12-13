# ------------------------------------------------------------------------------------ #
# browser.py - 真實瀏覽器自動化工具
# 使用 Playwright + Chromium，透過 Xvfb 在 headless 主機上實現 headful 模式
# 模擬真人用戶的滑鼠和鍵盤操作，適合註冊/登入無 API 的網站
# 2026-07-21 衍 創建（2026-07-22 修正 Alpine/Docker 沙箱相容性）
# 2026-09-27 卓 進程鎖改為 per-profile + JSON 持有者資訊（pid/心跳），錯誤訊息顯示真正持有者
# 2026-09-27 卓 工具描述補上：侍女預設用自己的專屬 profile（可並行）；同 profile 並行時第二個約等 20 秒失敗
# 2026-09-28 衍 Xvfb 逐實例獨立：DISPLAY 改用 launch env 注入（不再改全域 os.environ）；編號改確定性掃描空閒；啟動前回收 PPID=1 孤兒
# 2026-11-20 卓 P1 拆除「第一個實例優先 :1」（跨進程看不到彼此 → 全部擠上 :1 互搶焦點）；改一律使用實例專屬 Xvfb，取號加跨進程 flock 防撞號
# 2026-11-26 卓 加全局併發上限 3（跨進程 flock semaphore，/tmp/mok_browser_slots）：第 4 支最多等 20 秒，逾時回「忙碌」不硬開；close／啟動失敗自動回滾名額
# 2026-09-28 衍 修正孤兒回收門檻 dn<10 → 只跳過 :0/:1（原 :2~:9 孤兒永遠清不掉）；實測已回收殘留 :2
# ------------------------------------------------------------------------------------ #

import contextvars   # 租戶隔離：per-呼叫 profile 綁定（必須在 _CTX_PROFILE 定義前載入）

PLUGIN_INFO = {
    "command": "/browser",
    "icon": "🖥️",
    "handler": "handle_browser",
    "description": "主機真實瀏覽器操作：安裝 Chromium + Playwright、啟動瀏覽器（支援 profile=xxx 獨立設定檔，隔離登入狀態）、導航、點擊、輸入、截圖、滾動、按鍵、執行 JS、取得內容、清理快取。模擬真人滑鼠鍵盤操作。",
    "intent_keywords": [
        ("打開瀏覽器", "/browser launch"),
        ("啟動瀏覽器", "/browser launch"),
        ("瀏覽器", "/browser"),
        ("截圖", "/browser screenshot"),
        ("點擊", "/browser click"),
        ("輸入文字", "/browser type"),
        ("關閉瀏覽器", "/browser close"),
        ("清理快取", "/browser clean_cache"),
    ],
    "naturalize_func": "naturalize_browser_result",
    "tool_schema": {
        "name": "browser",
        "description": "在主機操作真實 Chromium 瀏覽器，模擬真人滑鼠鍵盤操作。支援安裝瀏覽器環境、啟動、導航到 URL、點擊元素、輸入文字、截圖儲存、頁面滾動、鍵盤按鍵、等待元素/時間、執行 JavaScript、取得頁面文字內容、關閉瀏覽器等完整操作。適合需要模擬真人操作網站的場景（如註冊帳號、登入無 API 的網站、手動瀏覽）。瀏覽器以 headful 模式運行（透過 Xvfb 虛擬顯示器），支援持久化設定檔保存登入狀態。你（侍女）預設使用自己的專屬 Chromium profile（=侍女名），與其他侍女互不干擾、可並行；正常情況各侍女自己的 profile 不會撞，但同一侍女若同時開多個並行任務搶自己的 profile，第二個只等 20 秒就會失敗。",
        "parameters": {
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["install", "launch", "goto", "click", "type", "screenshot", "scroll", "wait", "press", "close", "status", "execute", "content", "clean_cache"],
                    "description": "操作類型：install(安裝 Chromium+Playwright 環境), launch(啟動瀏覽器，預設使用持久化設定檔，可加 'fresh' 用全新設定檔，或 'profile=xxx' 用獨立設定檔隔離登入狀態), goto(導航到指定 URL), click(點擊元素，支援 CSS 選擇器或 'text=文字'), type(在輸入框填入文字，格式: '選擇器 文字'), screenshot(截圖存檔), scroll(滾動頁面，格式: '方向 像素'), wait(等待毫秒或等待選擇器出現), press(按下鍵盤按鍵), close(關閉瀏覽器), status(查看瀏覽器運行狀態), execute(執行 JavaScript 代碼), content(取得頁面文字內容，可選 'full' 取得完整內容), clean_cache(清理瀏覽器 profile 快取，移入系統回收站、可反悔；可加 profile=xxx 指定或 all 清全部)"
                },
                "args": {
                    "type": "string",
                    "description": "操作參數，依據 action 不同：launch: 預設使用持久化設定檔，可加 'fresh' 用全新設定檔、'profile=xxx' 指定獨立設定檔（如 profile=wa 給 wa_auto 專用，徹底隔離登入狀態）；goto: 目標網址（可省略 https:// 前綴）；click: CSS 選擇器或 'text=按鈕文字'；type: '選擇器 要輸入的文字'（中間空格分隔）；screenshot: 可選檔名（預設存 /tmp/，省略自動命名）；scroll: '方向 像素'（方向: down/up/top/bottom）；wait: 毫秒數 或 'selector 選擇器'；press: 按鍵名稱（Enter/Tab/Escape/Control+A 等）；execute: JavaScript 代碼；content: 可選 'full'；clean_cache: 可選 profile=xxx 或 all；install/close/status: 無需參數"
                }
            },
            "required": ["action"]
        }
    }
}

# ------------------------------------------------------------------------------------ #
# 模組級狀態 —— 跨調用持久化瀏覽器實例
# 因為 mokagi 以模組方式加載工具，模組級變數在進程生命週期內持久存在
# ------------------------------------------------------------------------------------ #
_playwright = None       # Playwright 實例（鏡像：最近活躍實例，向後相容）
_browser = None          # Chromium 瀏覽器實例（鏡像）
_page = None             # 當前頁面（鏡像）
_context = None          # 瀏覽器上下文（鏡像）
_xvfb_proc = None        # Xvfb 進程（鏡像）
_display_num = None      # 虛擬顯示器編號（鏡像）
_persistent_dir = "/home/ubuntu/.mok/browser_profile2"  # 預設持久化設定檔目錄（相容舊版）
_profiles_root = "/home/ubuntu/.mok/browser_profiles"   # 各 profile 獨立設定檔根目錄
_active_profile = "default"                              # 最近活躍 profile 名稱
_default_profile = "default"                             # 由呼叫端侍女推導出的預設 profile（未指定 profile= 時使用）
_default_profile_agent = None                            # _default_profile 目前對應的侍女名稱

# ==================== 多實例並行支援（profile 各自獨立瀏覽器，互不關閉） ====================
# 每個 profile 擁有獨立的 Playwright/瀏覽器/頁面/Xvfb 顯示器，可同時並行運行。
# 例：ws客服用 profile=wa、b侍女用 profile=b，兩者同時存在、互不干擾。
_instances = {}          # profile -> {playwright, browser, context, page, xvfb_proc, display_num}
_last_profile = "default"  # 未指定 profile 時的操作目標（最近一次使用的 profile）

# ==================== 租戶（會員）隔離 2026-11-15 mokagi說明 ====================
# 問題：_default_profile / _last_profile 是模組全域，若用它傳遞「本次呼叫者的 profile」，
#       兩個會員並行時（await 之後）會互相覆蓋 → A 可能操作到 B 的瀏覽器。
# 解法：用 contextvars 綁定「本次呼叫」的 profile。它在同一 asyncio task（含其 await
#       出去的子呼叫）內自動傳遞、跨 task 互不可見，天然免疫競態。
# 值為 None ＝不是租戶會員（管理員／內部任務）→ 所有舊邏輯完全不變。
_CTX_PROFILE = contextvars.ContextVar("mok_browser_tenant_profile", default=None)


def _ctx_profile():
    """本次呼叫被鎖定的租戶 profile 名稱；非租戶會員回 None。"""
    try:
        return _CTX_PROFILE.get()
    except Exception:
        return None


def _agent_profile_name(agent_config) -> str:
    """由呼叫端侍女推導預設 profile 名稱（統一交由 mok_profile 模組，單一真相來源）。
    沒有可用名稱時回退為 "default"（沿用舊版 browser_profile2）。"""
    return mok_profile.agent_profile_name(agent_config)


def _seed_profile_if_needed(profile_name: str, profile_dir: str) -> str:
    """若侍女專屬 profile 尚未建立，則從 browser_profile2 複製一份種子。
    複製邏輯統一交由 mok_profile 模組（單一真相來源）。"""
    if profile_name == "default":
        return ""
    # 租戶（會員）profile 絕不播種：browser_profile2 內含管理員登入狀態，
    # 複製給會員即等於把主人的登入狀態送出去（2026-11-15 mokagi說明）
    if str(profile_name).startswith(mok_profile.TENANT_PREFIX) or _ctx_profile():
        return ""
    try:
        if mok_profile.seed_profile(profile_dir):
            return f"🌱 已從 {_persistent_dir} 複製種子，建立侍女專屬 profile：{profile_dir}"
    except Exception as e:
        return f"⚠️ 複製種子 profile 失敗（改用空白 profile 啟動）：{e}"
    return ""


import asyncio
import os
import json
import shutil
import time
import glob
import random
import subprocess
import fcntl
import logging
import re
import signal
from typing import Optional, Dict, Union
from urllib.parse import urlparse
import mok_profile as mok_profile  # 全系統統一的 profile 推導（單一真相來源）

# MOKAGI 沙箱：Chromium 存放在共享的 .mok/playwright-browsers
os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/home/ubuntu/.mok/playwright-browsers")

# ------------------------------------------------------------------------------------ #
# 內部輔助函數
# ------------------------------------------------------------------------------------ #

def _is_alpine() -> bool:
    """偵測是否在 Alpine Linux 容器中"""
    try:
        with open("/etc/os-release", "r") as f:
            return "alpine" in f.read().lower()
    except:
        return os.path.exists("/etc/alpine-release")


def _get_pkg_install_cmd() -> list:
    """取得系統套件安裝指令（Alpine → apk, Ubuntu → apt-get）"""
    if _is_alpine():
        return ["apk", "add"]
    else:
        return ["apt-get", "install", "-y"]


async def _ensure_python() -> str:
    """確保 Python3 可用；若無則透過系統套件管理器安裝。返回 python3 路徑或 \"python3\""""
    if shutil.which("python3"):
        return "python3"
    if shutil.which("python"):
        return "python"

    # 需要安裝 Python
    install_cmd = _get_pkg_install_cmd()
    if _is_alpine():
        install_cmd += ["python3", "py3-pip"]
    else:
        install_cmd += ["python3", "python3-pip"]

    proc = await asyncio.create_subprocess_exec(
        *install_cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError(f"無法安裝 Python3：{stderr.decode()[:500]}")
    return "python3"


def _check_playwright() -> bool:
    """檢查 playwright 是否已 pip 安裝"""
    try:
        import playwright
        return True
    except ImportError:
        return False


def _find_chromium_path() -> Optional[str]:
    """尋找 Playwright 安裝的 chromium 執行檔路徑"""
    patterns = [
        os.path.expanduser("~/.cache/ms-playwright/chromium-*/chrome-linux/chrome"),
        os.path.expanduser("~/.cache/ms-playwright/chromium_headless_shell-*/chrome-linux/headless_shell"),
        os.path.expanduser("~/.mok/playwright-browsers/chromium-*/chrome-linux/chrome"),
        os.path.expanduser("~/.mok/playwright-browsers/chromium_headless_shell-*/chrome-linux/headless_shell"),
    ]
    for pattern in patterns:
        matches = sorted(glob.glob(pattern), reverse=True)
        for m in matches:
            if os.path.isfile(m) and os.access(m, os.X_OK):
                return m

    # 系統 chromium
    for p in ["/usr/bin/chromium-browser", "/usr/bin/chromium", "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/snap/bin/chromium"]:
        if os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return None


def _browser_env(display_num: int) -> dict:
    """為單一瀏覽器進程準備獨立環境：DISPLAY 指向它自己的 Xvfb。

    重點：不再改動全域 os.environ["DISPLAY"]——同一主進程多實例並行時，
    全域變數會被後啟動的實例覆蓋，導致瀏覽器掛到錯的顯示器搶滑鼠/焦點。
    """
    return {**os.environ, "DISPLAY": f":{display_num}"}


def _reap_orphan_xvfb() -> None:
    """回收孤兒 Xvfb：父行程已死（PPID=1）、且未被 _instances 追蹤者。

    桌面 :0/:1 屬系統服務，永久保留（只跳過 :0/:1；:2 以上孤兒可回收）。
    """
    tracked = {i.get("display_num") for i in _instances.values()}
    try:
        out = subprocess.run(["ps", "-eo", "pid=,ppid=,args="],
                             capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return
    for line in out.splitlines():
        parts = line.strip().split(None, 2)
        if len(parts) < 3:
            continue
        pid, ppid, cmd = parts
        if not cmd.startswith("Xvfb :"):
            continue
        try:
            dn = int(cmd.split()[1].lstrip(":"))
        except Exception:
            continue
        if dn < 2 or dn in tracked or ppid != "1":
            continue
        try:
            os.kill(int(pid), signal.SIGTERM)
        except Exception:
            pass


# ------------------------------------------------------------------
# 孤兒瀏覽器回收 — 2026-10-11 卓
#   痛點：mokagi／驅動行程重啟後，先前開的 Chromium 會被 reparent 到 init（PPID=1），
#   但 Xvfb 與記憶體仍被吃著（實測曾殘留 2.8~3 天），久了就是資源瓶頸。
#   策略（保守，只清確定的孤兒）：
#     - 只回收 PPID=1 的 Chromium『主進程』（--type= 子進程不算）
#     - 主進程需存活超過 MOK_ORPHAN_BROWSER_MIN_AGE 秒（預設 1800）
#     - 連同其所有子孫進程一起收拾；被 _instances 追蹤中的 profile 一律跳過
#     - crashpad 孤兒另設更寬的門檻（預設 21600 秒）
#   呼叫點：browser launch（_start_xvfb）＋ cron 定期巡檢（python3 browser.py reap_orphans）
# ------------------------------------------------------------------
MOK_ORPHAN_REAP_V1 = True

logger = logging.getLogger("mok.browser")
MOK_ORPHAN_BROWSER_MIN_AGE = int(os.environ.get("MOK_ORPHAN_BROWSER_MIN_AGE", "1800"))
MOK_ORPHAN_CRASHPAD_MIN_AGE = int(os.environ.get("MOK_ORPHAN_CRASHPAD_MIN_AGE", "21600"))


def _ps_table() -> dict:
    """抓一次 ps 快照：{pid: (ppid, etimes, args)}。"""
    table = {}
    try:
        out = subprocess.run(["ps", "-eo", "pid=,ppid=,etimes=,args="],
                             capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return table
    for line in out.splitlines():
        parts = line.strip().split(None, 3)
        if len(parts) < 4:
            continue
        try:
            pid, ppid, etimes = int(parts[0]), int(parts[1]), int(parts[2])
        except ValueError:
            continue
        table[pid] = (ppid, etimes, parts[3])
    return table


def _is_chromium_main(args: str) -> bool:
    """是否為 Chromium/Chrome 主進程（非 renderer/gpu/crashpad 等 --type= 子進程）。

    同時涵蓋 Playwright 下載版（.../chrome-linux/chrome）與系統版
    （/opt/google/chrome/chrome 等）；被孤兒化後兩者一樣吃資源。
    """
    if "--type=" in args or "chrome_crashpad_handler" in args:
        return False
    toks = args.strip().split()
    if not toks or not toks[0].startswith("/"):
        return False
    base = os.path.basename(toks[0])
    return base in ("chrome", "chromium", "chromium-browser", "google-chrome",
                    "google-chrome-stable", "headless_shell")


def _descendant_pids(table: dict, root: int) -> list:
    """依 ps 快照回傳 root 的所有子孫 pid。"""
    kids = {}
    for pid, (ppid, _et, _a) in table.items():
        kids.setdefault(ppid, []).append(pid)
    out, stack = [], [root]
    while stack:
        for c in kids.get(stack.pop(), []):
            out.append(c)
            stack.append(c)
    return out


def _terminate_pids(pids) -> int:
    """先 SIGTERM、等 3 秒、再對殘留者 SIGKILL；沒有目標就不等待。"""
    pids = [int(p) for p in pids if p]
    if not pids:
        return 0
    sent = 0
    for pid in pids:
        try:
            os.kill(pid, signal.SIGTERM)
            sent += 1
        except Exception:
            pass
    if not sent:
        return 0
    time.sleep(3)
    for pid in pids:
        try:
            os.kill(pid, 0)
        except Exception:
            continue
        try:
            os.kill(pid, signal.SIGKILL)
        except Exception:
            pass
    return sent


def _tracked_profile_dirs() -> set:
    """目前 _instances 追蹤中的 profile 目錄（realpath），避免誤殺現役瀏覽器。"""
    dirs = set()
    for name in list(_instances.keys()):
        try:
            dirs.add(os.path.realpath(mok_profile.resolve_profile_dir(explicit=name, seed=False)))
        except Exception:
            pass
    return dirs


def _reap_orphan_browsers(verbose: bool = False) -> dict:
    """回收孤兒 Chromium 與孤兒 Xvfb（只動 PPID=1 且逾齡者），回傳統計。"""
    _reap_orphan_xvfb()
    table = _ps_table()
    if not table:
        return {"success": False, "error": "無法取得 ps 快照"}
    tracked = _tracked_profile_dirs()

    targets, crashpad, victims = [], [], []
    for pid, (ppid, etimes, args) in table.items():
        if ppid != 1:
            continue
        if "chrome_crashpad_handler" in args:
            if etimes >= MOK_ORPHAN_CRASHPAD_MIN_AGE:
                crashpad.append(pid)
                victims.append(pid)
            continue
        if not _is_chromium_main(args):
            continue
        if etimes < MOK_ORPHAN_BROWSER_MIN_AGE:
            continue
        m = re.search(r"--user-data-dir=(\S+)", args)
        udd = m.group(1) if m else ""
        if udd and os.path.realpath(udd) in tracked:
            continue
        group = [pid] + _descendant_pids(table, pid)
        targets.append({"pid": pid, "age_sec": etimes, "user_data_dir": udd, "procs": len(group)})
        victims.extend(group)

    killed = _terminate_pids(victims)
    result = {
        "success": True,
        "reaped_browsers": len(targets),
        "reaped_crashpad": len(crashpad),
        "reaped_procs": killed,
        "details": targets,
    }
    if killed:
        logger.warning("browser.py: 已回收孤兒瀏覽器 %d 個（連子孫共 %d 進程）、crashpad %d 個",
                       len(targets), killed, len(crashpad))
    if verbose:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return result


def _live_xvfb_displays() -> set:
    """回傳目前有活著 Xvfb 進程在服務的 display 編號（判斷空閒的權威來源）。"""
    live = set()
    try:
        out = subprocess.run(["ps", "-eo", "args="],
                             capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return live
    for line in out.splitlines():
        line = line.strip()
        if not line.startswith("Xvfb :"):
            continue
        try:
            live.add(int(line.split()[1].lstrip(":")))
        except Exception:
            pass
    return live


def _check_xvfb() -> bool:
    """檢查 Xvfb 是否可用"""
    return shutil.which("Xvfb") is not None

MOK_DISPLAY_ALLOC_LOCK = "/tmp/mok_xvfb_alloc.lock"


def _acquire_display_alloc_lock():
    """跨進程序列化「挑號 + 起 Xvfb」，避免兩個進程同時挑到同一編號。

    鎖只覆蓋取號與啟動（含 socket 就緒等待），拿到即放；瀏覽器本身不持此鎖，
    所以不同 agent 的瀏覽器仍是真並行。取鎖失敗（例如 /tmp 不可寫）不阻擋流程，
    退回原本「看運氣」的行為，不讓這把鎖變成新的單點故障。
    """
    try:
        fd = os.open(MOK_DISPLAY_ALLOC_LOCK, os.O_CREAT | os.O_RDWR, 0o644)
    except Exception:
        return None
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        return fd
    except Exception:
        try:
            os.close(fd)
        except Exception:
            pass
        return None


def _release_display_alloc_lock(fd) -> None:
    if fd is None:
        return
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except Exception:
        pass
    try:
        os.close(fd)
    except Exception:
        pass


def _start_xvfb(profile: str = "default") -> int:
    """啟動該 profile 專屬的 Xvfb 虛擬顯示器，返回 display number（多 profile 各自獨立）"""
    global _xvfb_proc, _display_num
    inst = _instances.get(profile)
    if inst and inst.get("display_num") is not None:
        return inst["display_num"]

    # 先回收上一輪行程重啟後遺留的孤兒 Xvfb／瀏覽器，避免編號被幽靈佔住、資源被吃光
    _reap_orphan_browsers()   # 內含 _reap_orphan_xvfb()

    # 2026-11-20 卓 P1：一律使用「本實例專屬」的 Xvfb，不再借用桌面 :1。
    # 拆除原因：_instances 只是『本進程內』的字典，不同 agent 是不同進程、互相看不到，
    # 每個進程都以為自己是「第一個實例」→ 全部擠上 :1 互搶焦點／互相遮擋
    # （實測：兩個獨立進程、兩個不同 profile，兩個都拿到 display 1）。
    # 取號＋起 Xvfb 包在跨進程 flock 內，避免兩進程同時挑到同一編號而啟動失敗。
    alloc_lock = _acquire_display_alloc_lock()
    try:
        # 確定性分配：依序挑「真正空閒」的編號（2-99），不與其他實例重複，
        # 且 /tmp/.X11-unix/X{n} 與 /tmp/.X{n}-lock 皆不存在（避免撞殘留/他人）
        used = {i.get("display_num") for i in _instances.values()}
        live = _live_xvfb_displays()
        display_num = None
        # 2026-11-22 衍：:61-:65 是 xvfb_display.py 的固定槽位（x_daily/ws_recruit/fb_approve/
        # fb_post/wa_auto）。若槽位一時熄機而被 browser.py 取走，ensure_display() 之後會誤用
        # 別人的顯示器（共用焦點、隨時被帶走）→ 取號上限收窄到 60，永不碰保留區。
        for n in range(2, 61):
            if n in used or n in live:
                continue
            display_num = n
            # 此號無活著的 Xvfb，清掉殘留鎖檔/socket（Xvfb 遇殘留鎖可能拒啟，
            # 而 SIGTERM 常留下 /tmp/.X{n}-lock），讓新顯示器能順利啟動
            for _stale in (f"/tmp/.X{n}-lock", f"/tmp/.X11-unix/X{n}"):
                if os.path.exists(_stale):
                    try:
                        os.unlink(_stale)
                    except Exception:
                        pass
            break
        if display_num is None:
            raise RuntimeError("找不到可用的 Xvfb 顯示器編號（2-60 皆被佔用；61-65 為 xvfb_display 保留槽位）")
        xvfb_proc = subprocess.Popen(
            ["Xvfb", f":{display_num}", "-screen", "0", "1920x1080x24", "-ac",
             "+extension", "RANDR"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        # 等 socket 就緒再交還，避免瀏覽器比 Xvfb 早起而連不上（最多 5 秒）
        for _ in range(50):
            if os.path.exists(f"/tmp/.X11-unix/X{display_num}"):
                break
            if xvfb_proc.poll() is not None:
                break
            time.sleep(0.1)
        # 不再改全域 DISPLAY；改由 _browser_env(display) 逐實例注入
    finally:
        _release_display_alloc_lock(alloc_lock)

    if profile not in _instances:
        _instances[profile] = {}
    _instances[profile]["xvfb_proc"] = xvfb_proc
    _instances[profile]["display_num"] = display_num
    if _active_profile == profile:
        _xvfb_proc = xvfb_proc
        _display_num = display_num
    return display_num


def _stop_xvfb(profile: str = "default"):
    """停止指定 profile 的 Xvfb（:1 為桌面服務所有，browser 不負責停止）"""
    global _xvfb_proc, _display_num
    inst = _instances.get(profile)
    if not inst:
        return
    xvfb_proc = inst.get("xvfb_proc")
    display_num = inst.get("display_num")
    if display_num == 1:
        inst["xvfb_proc"] = None
        inst["display_num"] = None
    elif xvfb_proc:
        try:
            xvfb_proc.terminate()
            xvfb_proc.wait(timeout=5)
        except:
            try:
                xvfb_proc.kill()
            except:
                pass
        inst["xvfb_proc"] = None
        inst["display_num"] = None
    if _active_profile == profile:
        _xvfb_proc = None
        _display_num = None


def _extract_profile(args):
    """從參數中提取 profile=xxx，返回 (clean_args, profile_or_None)。"""
    if isinstance(args, str) and "profile=" in args:
        prof = _ctx_profile() or _default_profile
        rest = []
        for t in args.split():
            if t.startswith("profile="):
                prof = _ctx_profile() or t.split("=", 1)[1].strip() or _default_profile
            else:
                rest.append(t)
        return " ".join(rest), prof
    return args, None


def _set_active(profile: str):
    """將指定 profile 設為活躍實例，並同步鏡像全域變數（向後相容）。"""
    global _active_profile, _last_profile, _page, _context, _browser, _playwright, _display_num, _xvfb_proc
    _active_profile = profile
    _last_profile = profile
    inst = _instances.get(profile, {})
    _page = inst.get("page")
    _context = inst.get("context")
    _browser = inst.get("browser")
    _playwright = inst.get("playwright")
    _display_num = inst.get("display_num")
    _xvfb_proc = inst.get("xvfb_proc")


async def _close_instance(profile: str):
    """關閉指定 profile 的瀏覽器實例（不影響其他 profile）。"""
    global _active_profile, _last_profile, _page, _context, _browser, _playwright
    inst = _instances.get(profile)
    if not inst:
        return []
    # 2026-11-26 卓：關實例即釋放全局名額（否則開開關關會漏名額，最後永遠「忙碌」）
    _release_global_slot(profile, inst)
    # 2026-11-22 衍：必須在 pop 之前停 Xvfb（_stop_xvfb 是靠 _instances 取實例的）。
    # 舊序：先 pop → _stop_xvfb 取不到 → 直接 return，Xvfb 永遠留在背景。
    # 實測一次開關就漏一個 :N，2-60 用完之後瀏覽器工具會徹底開不了。
    _stop_xvfb(profile)
    _instances.pop(profile, None)
    errors = []
    for obj, name in [("page", "page"), ("context", "context"), ("browser", "browser"), ("playwright", "playwright")]:
        o = inst.get(obj)
        if o:
            try:
                if hasattr(o, "close"):
                    await o.close()
                elif hasattr(o, "stop"):
                    await o.stop()
            except Exception as e:
                errors.append(f"{name}: {e}")
    if _active_profile == profile:
        _active_profile = _default_profile
        _last_profile = _default_profile
        _page = None
        _context = None
        _browser = None
        _playwright = None
    return errors


def naturalize_browser_result(user_text: str = "", raw_result: str = "", ollama_api: str = "", model_name: str = "", temp_msg=None, context=None) -> str:
    """將瀏覽器操作的 JSON 結果轉為自然語言"""
    try:
        data = json.loads(raw_result) if raw_result else {}
    except (json.JSONDecodeError, TypeError):
        return raw_result if raw_result else "（無回應）"

    if not isinstance(data, dict):
        return raw_result if raw_result else "（無回應）"

    if not data.get("success", False):
        return f"❌ 瀏覽器操作失敗：{data.get('error', '未知錯誤')}"

    action = data.get("action", "")

    if action == "install":
        return f"✅ 瀏覽器環境安裝完成！\n{data.get('message', '')}"

    elif action == "launch":
        return f"✅ 瀏覽器已啟動！（顯示器 :{data.get('display', '?')}）\n模式：{'持久化' if data.get('persistent') else '一般'}"

    elif action == "goto":
        return f"✅ 已導航至：{data.get('url', '')}\n📄 頁面標題：{data.get('title', '無標題')}"

    elif action == "click":
        return f"✅ 已點擊「{data.get('target', '')}」\n📄 當前頁面：{data.get('title', '')}"

    elif action == "type":
        return f"✅ 已在「{data.get('selector', '')}」中輸入 {data.get('text_length', 0)} 個字元"

    elif action == "screenshot":
        return f"📸 截圖已儲存：{data.get('path', '')}"

    elif action == "scroll":
        return f"✅ 已向{data.get('direction', '')}滾動 {data.get('pixels', 0)}px"

    elif action == "wait":
        return f"✅ 等待完成：{data.get('waited', '')}"

    elif action == "press":
        return f"✅ 已按下「{data.get('key', '')}」"

    elif action == "close":
        return f"✅ 瀏覽器已關閉"

    elif action == "clean_cache":
        lines = [f"🧹 瀏覽器快取清理完成，釋放約 {data.get('freed_mb', 0)} MB"]
        for row in data.get("report", []):
            if len(row) == 2:
                lines.append(f"  ⏭️ {row[0]}：{row[1]}")
            else:
                lines.append(f"  ✔ {row[0]}：清理 {row[2]}/{row[3]} 項，約 {row[1]} MB")
        return "\n".join(lines)

    elif action == "status":
        if data.get("running"):
            return f"🖥️ 瀏覽器運行中\n📍 當前網址：{data.get('url', '')}\n📄 頁面標題：{data.get('title', '')}"
        else:
            return "🖥️ 瀏覽器目前未啟動"

    elif action == "execute":
        r = data.get("result", "")
        return f"✅ JavaScript 執行完成\n📋 結果：{r[:300]}{'...(截斷)' if len(r) > 300 else ''}"

    elif action == "content":
        c = data.get("content", "")
        return f"📄 頁面文字內容：\n{c[:800]}{'...(截斷)' if len(c) > 800 else ''}"

    return f"✅ 操作完成：{data.get('message', '')}"


# ------------------------------------------------------------------------------------ #
# ------------------------------------------------------------------------------------ #
# 瀏覽器進程鎖（per-profile）：
#   - 鎖的粒度＝profile：不同侍女（各自專屬 profile）可並行，不再全機排隊
#   - 同一 profile 仍序列化，避免兩個呼叫同時操作同一個 Chromium
#   - 鎖檔以 JSON 記錄真正的持有者（agent/pid/chat/profile/ts=心跳時間）
#   - 成功上鎖即覆寫鎖檔 → 自動清掉殘留的舊持有者；錯誤訊息顯示真正的持有者
# ------------------------------------------------------------------------------------ #

BROWSER_LOCK_WAIT = 10       # 等待秒數
BROWSER_LOCK_MAX_TRIES = 3   # 最多嘗試次數
BROWSER_LOCK_STALE = 180     # 心跳超過此秒數視為疑似逾時（僅用於訊息標註）

# ==================== 全局瀏覽器併發上限（2026-11-26 主人指令）====================
# 背景：每個 profile 各自一支 Xvfb/Chromium，並行本身無問題；但此機只有 4 vCPU，
#       無上限並行會拖垮全機（實測 load 曾達 4.38）。故在 launch 前加「跨進程 semaphore」：
#       全局最多 BROWSER_MAX_CONCURRENT 支同時存活（指經 browser.py 啟動者），
#       第 N+1 支最多等 BROWSER_SLOT_WAIT 秒，逾時回報「忙碌，請稍後」而**不硬開**。
# 實作：每個名額 = 一個 flock 檔；不用 TTL／心跳——持有進程一死，核心自動釋放，
#       天然免疫殘留鎖（與 per-profile 鎖同一套機制，跨進程有效）。
BROWSER_MAX_CONCURRENT = 3
BROWSER_SLOT_WAIT = 20.0     # 第 4 支最多等 20 秒（主人指定）
BROWSER_SLOT_POLL = 0.25     # 重試間隔（秒）
BROWSER_SLOT_DIR = "/tmp/mok_browser_slots"


def _browser_lock_file(profile) -> str:
    """每個 profile 一條鎖檔：不同侍女（不同 profile）可並行。"""
    name = re.sub(r"[^\w\u4e00-\u9fff.-]", "_", str(profile or "default")).strip("._") or "default"
    return os.path.join("/tmp", f"mok_browser_{name}.lock")


def _pid_alive(pid) -> bool:
    """檢查 pid 是否仍存活（用於辨識已結束的殭屍鎖）。"""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def _read_lock_info(lock_file: str) -> dict:
    """讀取鎖檔中的持有者資訊；JSON 為主，舊格式（裸字串）向後相容。"""
    try:
        with open(lock_file, "r", encoding="utf-8", errors="ignore") as f:
            content = f.read().strip()
        if not content:
            return {}
        try:
            info = json.loads(content)
            return info if isinstance(info, dict) else {"agent": content}
        except Exception:
            return {"agent": content}
    except Exception:
        return {}


def _try_lock_browser(lock_file: str, holder_info: dict) -> Optional[int]:
    """嘗試非阻塞獲取指定 profile 的鎖，成功返回 fd，失敗返回 None。

    只有在真正拿到 flock 之後才寫入持有者資訊，因此不會有「沒搶到鎖卻蓋掉持有者名字」的情況；
    寫入前先 ftruncate，等同自動清掉殘留的舊持有者內容。
    """
    try:
        fd = os.open(lock_file, os.O_CREAT | os.O_RDWR, 0o644)
    except Exception:
        return None
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(fd)
            return None
        # 寫入「真正的」持有者（含心跳時間戳），方便其他侍女辨識
        try:
            payload = dict(holder_info)
            payload["ts"] = time.time()
            os.ftruncate(fd, 0)
            os.lseek(fd, 0, os.SEEK_SET)
            os.write(fd, json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass
        return fd
    except Exception:
        try:
            os.close(fd)
        except Exception:
            pass
        return None


def _get_lock_holder(lock_file: str) -> str:
    """讀取並格式化真正的鎖持有者資訊（含存活檢查與持有時間）。"""
    info = _read_lock_info(lock_file)
    if not info:
        return "未知進程"
    agent = info.get("agent") or "?"
    pid = info.get("pid")
    prof = info.get("profile")
    chat = info.get("chat")
    ts = info.get("ts")
    parts = [f"agent={agent}"]
    if pid:
        parts.append(f"pid={pid}" + ("" if _pid_alive(pid) else "(已結束)"))
    if prof:
        parts.append(f"profile={prof}")
    if chat:
        parts.append(f"chat={chat}")
    if ts:
        try:
            held = int(time.time() - float(ts))
            parts.append(f"已持有{held}秒" + ("(疑似逾時)" if held > BROWSER_LOCK_STALE else ""))
        except Exception:
            pass
    return " ".join(parts)


def _release_browser_lock(fd: int, lock_file: str = None) -> None:
    """釋放瀏覽器鎖並關閉 fd。"""
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except Exception:
        pass
    try:
        os.close(fd)
    except Exception:
        pass


async def _acquire_browser_lock(lock_file: str, holder_info: dict) -> Optional[int]:
    """
    獲取指定 profile 的瀏覽器鎖：先試一次，被佔用則等 10 秒再試，最多試 3 次。
    成功返回鎖 fd；3 次都失敗返回 None。
    """
    for attempt in range(BROWSER_LOCK_MAX_TRIES):
        fd = _try_lock_browser(lock_file, holder_info)
        if fd is not None:
            return fd
        if attempt < BROWSER_LOCK_MAX_TRIES - 1:
            await asyncio.sleep(BROWSER_LOCK_WAIT)
    return None


# ------------------------------------------------------------------------------------ #
# 全局併發名額（跨進程 semaphore：N 個 flock 槽，最多 N 支瀏覽器同時存活）
# 2026-11-26 卓：主人指定上限 3；第 4 支最多等 20 秒，逾時回「忙碌，請稍後」而不硬開
# ------------------------------------------------------------------------------------ #

def _slot_dir() -> str:
    os.makedirs(BROWSER_SLOT_DIR, exist_ok=True)
    return BROWSER_SLOT_DIR


def _slot_path(idx: int) -> str:
    return os.path.join(_slot_dir(), f"slot{idx}.lock")


def _slot_write(fd: int, info: dict) -> None:
    """只有真正搶到 flock 才寫持有者，故檔內內容一定是現任持有者。"""
    try:
        payload = dict(info)
        payload["ts"] = time.time()
        os.ftruncate(fd, 0)
        os.lseek(fd, 0, os.SEEK_SET)
        os.write(fd, json.dumps(payload, ensure_ascii=False).encode("utf-8"))
    except Exception:
        pass


def _slot_read(idx: int) -> dict:
    try:
        with open(_slot_path(idx), "r", encoding="utf-8") as f:
            raw = f.read().strip()
        d = json.loads(raw) if raw else {}
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _slot_is_free(idx: int) -> bool:
    """名額是否真的空著：以 flock 實測，不靠殘留檔案內容（避免把死進程當成忙碌）。"""
    path = _slot_path(idx)
    if not os.path.exists(path):
        return True
    try:
        fd = os.open(path, os.O_RDWR)
    except Exception:
        return False
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return False
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        except Exception:
            pass
        return True
    finally:
        try:
            os.close(fd)
        except Exception:
            pass


def _slot_holders() -> list:
    """目前真正被佔用的名額（給「忙碌」訊息與 status 用）。"""
    out = []
    for i in range(1, BROWSER_MAX_CONCURRENT + 1):
        if _slot_is_free(i):
            continue
        d = _slot_read(i)
        out.append({
            "slot": i,
            "agent": d.get("agent") or "?",
            "profile": d.get("profile") or "?",
            "pid": d.get("pid"),
            "held_sec": (int(time.time() - float(d["ts"])) if d.get("ts") else None),
        })
    return out


def _slot_holders_text() -> str:
    hs = _slot_holders()
    if not hs:
        return "（讀不到持有者資訊）"
    parts = []
    for h in hs:
        seg = "名額" + str(h["slot"])
        seg += " agent=" + str(h["agent"]) + " profile=" + str(h["profile"])
        if h.get("pid"):
            seg += " pid=" + str(h["pid"])
        if h.get("held_sec") is not None:
            seg += " 已持有" + str(h["held_sec"]) + "秒"
        parts.append(seg)
    return "；".join(parts)


def _try_acquire_global_slot(holder_info: dict):
    """非阻塞搶一個名額：成功回 (fd, path)；全滿回 None。"""
    for i in range(1, BROWSER_MAX_CONCURRENT + 1):
        path = _slot_path(i)
        try:
            fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o644)
        except Exception:
            continue
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            try:
                os.close(fd)
            except Exception:
                pass
            continue
        _slot_write(fd, holder_info)
        return fd, path
    return None


async def _acquire_global_slot(holder_info: dict):
    """最多等 BROWSER_SLOT_WAIT 秒。成功回 (fd, path, waited)；逾時回 None（呼叫端不可硬開）。"""
    t0 = time.monotonic()
    deadline = t0 + BROWSER_SLOT_WAIT
    while True:
        got = _try_acquire_global_slot(holder_info)
        if got is not None:
            return got[0], got[1], time.monotonic() - t0
        if time.monotonic() >= deadline:
            return None
        await asyncio.sleep(BROWSER_SLOT_POLL)


def _release_global_slot_fd(fd) -> None:
    if fd is None:
        return
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except Exception:
        pass
    try:
        os.close(fd)
    except Exception:
        pass


def _release_global_slot(profile: str, inst: dict = None) -> None:
    """釋放指定 profile 的全局名額（close 時、或 launch 中途失敗回滾時呼叫）。"""
    inst = inst if inst is not None else (_instances.get(profile) or {})
    fd = inst.get("global_slot_fd") if isinstance(inst, dict) else None
    if fd is None:
        return
    _release_global_slot_fd(fd)
    try:
        inst.pop("global_slot_fd", None)
        inst.pop("global_slot_path", None)
    except Exception:
        pass


# ------------------------------------------------------------------------------------ #
# 核心 handler
# ------------------------------------------------------------------------------------ #

async def handle_browser(args: Union[str, dict], chat_id: str = None, agent_config: Optional[Dict] = None) -> str:
    """
    處理 /browser 命令或 LLM 工具調用。
    args 可以是字串（"/browser <action> [args]"）或字典（{"action": "...", "args": "..."}）
    """
    # 非 admin 禁用（政策唯一真相：tools/tool_policy.py）— 2026-10-17 衍
    try:
        from tool_policy import gate as _tp_gate
        _deny = _tp_gate("browser", chat_id, agent_config)
    except Exception:
        _deny = '{"success": false, "error": "工具「browser」僅限管理員使用（安全閘門判定失敗，預設拒絕）。", "denied_by": "tool_policy_failclosed"}'
    if _deny:
        return _deny

    # --- 解析參數 ---
    if isinstance(args, str):
        args = args.strip()
        if not args:
            return json.dumps({
                "success": False,
                "error": (
                    "請指定操作類型。支援以下動作：\n"
                    "  install    - 安裝 Chromium + Playwright 環境\n"
                    "  launch     - 啟動瀏覽器（預設使用持久化設定檔；可加 'fresh' 用全新設定檔，或 'profile=xxx' 用獨立設定檔隔離登入狀態）\n"
                    "  goto       - 導航到 URL\n"
                    "  click      - 點擊元素\n"
                    "  type       - 在輸入框輸入文字\n"
                    "  screenshot - 截圖\n"
                    "  scroll     - 滾動頁面\n"
                    "  wait       - 等待（毫秒或選擇器）\n"
                    "  press      - 按下鍵盤按鍵\n"
                    "  execute    - 執行 JavaScript\n"
                    "  content    - 取得頁面文字\n"
                    "  status     - 查看瀏覽器狀態\n"
                    "  close      - 關閉瀏覽器\n"
                    "  clean_cache- 清理 profile 快取（移入回收站）\n"
                    "用法：/browser <action> [參數]"
                )
            }, ensure_ascii=False)

        parts = args.split(maxsplit=1)
        action = parts[0].lower()
        action_args = parts[1] if len(parts) > 1 else ""
    elif isinstance(args, dict):
        action = args.get("action", "").lower()
        action_args = args.get("args", "")
    else:
        return json.dumps({"success": False, "error": "無效的參數格式"}, ensure_ascii=False)

    # --- 進程鎖（per-profile）：不同 profile 可並行；同一 profile 才需排隊 ---
    agent_name = "?"
    if agent_config and isinstance(agent_config, dict):
        agent_name = agent_config.get("MOK_AGENT_NAME") or agent_config.get("name") or "?"

    # --- 依呼叫端侍女決定「預設 profile」；切換侍女時同步重置 _last_profile ---
    global _default_profile, _default_profile_agent, _last_profile
    _maybe_reap_orphans()
    _default_profile = _agent_profile_name(agent_config)

    # --- 租戶隔離（2026-11-15 mokagi說明）-------------------------------------------
    # 非管理員會員：一律使用 tp__<tenant> 這個獨立 profile，不接受 profile=xxx 指定，
    # 亦不讀寫任何侍女／管理員 profile（防跨會員洩漏登入狀態）。
    # 管理員：ctx 保持 None，全部沿用舊行為，零影響。
    _tenant_scoped_profile = ""
    try:
        _tenant_dir = mok_profile.resolve_profile_dir(tenant=chat_id)
        _tenant = mok_profile.normalize_tenant(chat_id)
        if _tenant and not mok_profile.is_admin_tenant(_tenant):
            _tenant_scoped_profile = os.path.basename(_tenant_dir)
        elif str(chat_id or "").strip().startswith(("web_guest_", "guest:")):
            _tenant_scoped_profile = os.path.basename(_tenant_dir)   # 訪客亦不共用管理員 profile
    except Exception:
        _tenant_scoped_profile = ""
    _CTX_PROFILE.set(_tenant_scoped_profile or None)
    if _tenant_scoped_profile:
        _default_profile = _tenant_scoped_profile
        _last_profile = _tenant_scoped_profile
    elif _default_profile_agent != agent_name:
        _default_profile_agent = agent_name
        _last_profile = _default_profile

    # 鎖的粒度＝本次實際操作的 profile（顯式 profile= 優先，否則用侍女預設）
    try:
        _, _lock_profile = _extract_profile(action_args or "")
    except Exception:
        _lock_profile = None
    # 租戶會員：鎖與操作一律用自己那個 profile（忽略 profile=wa 之類的指定）
    _lock_profile = _tenant_scoped_profile or _lock_profile or _default_profile
    lock_file = _browser_lock_file(_lock_profile)

    holder_info = {
        "agent": agent_name,
        "pid": os.getpid(),
        "chat": str(chat_id) if chat_id else "?",
        "profile": _lock_profile,
    }

    lock_fd = await _acquire_browser_lock(lock_file, holder_info)
    if lock_fd is None:
        return json.dumps({
            "success": False,
            "error": f"瀏覽器（profile={_lock_profile}）正在使用中：{_get_lock_holder(lock_file)}，請等對方用完再試。",
            "action": action,
            "locked": True
        }, ensure_ascii=False)

    try:
        # --- 路由到各處理器 ---
        try:
            if action == "install":
                return await _handle_install()
            elif action == "launch":
                return await _handle_launch(action_args)
            elif action == "goto":
                return await _handle_goto(action_args)
            elif action == "click":
                return await _handle_click(action_args)
            elif action == "type":
                return await _handle_type(action_args)
            elif action == "screenshot":
                return await _handle_screenshot(action_args)
            elif action == "scroll":
                return await _handle_scroll(action_args)
            elif action == "wait":
                return await _handle_wait(action_args)
            elif action == "press":
                return await _handle_press(action_args)
            elif action == "close":
                return await _handle_close(action_args)
            elif action == "status":
                return await _handle_status(action_args)
            elif action == "clean_cache":
                return await _handle_clean_cache(action_args)
            elif action == "execute":
                return await _handle_execute(action_args)
            elif action == "content":
                return await _handle_content(action_args)
            else:
                return json.dumps({
                    "success": False,
                    "error": f"未知操作「{action}」。支援：install, launch, goto, click, type, screenshot, scroll, wait, press, close, status, execute, content, clean_cache"
                }, ensure_ascii=False)
        except Exception as e:
            import traceback
            tb = traceback.format_exc()
            return json.dumps({
                "success": False,
                "error": f"{type(e).__name__}: {e}",
                "action": action,
                "traceback": tb[-500:]
            }, ensure_ascii=False)
    finally:
        _release_browser_lock(lock_fd)


# ------------------------------------------------------------------------------------ #
# 各操作處理器
# ------------------------------------------------------------------------------------ #

async def _handle_install() -> str:
    """安裝 Playwright、Chromium、Xvfb 及系統依賴"""
    results = []

    # 0. 確保 Python 環境可用（Alpine 容器可能無 Python）
    try:
        python_bin = await _ensure_python()
        results.append(f"✅ Python 環境就緒 ({python_bin})")
    except RuntimeError as e:
        return json.dumps({
            "success": False,
            "error": f"無法準備 Python 環境：{e}",
            "action": "install"
        }, ensure_ascii=False)

    pip_cmd = [python_bin, "-m", "pip"]

    # 1. 安裝 playwright Python 庫
    if not _check_playwright():
        results.append("📦 正在安裝 playwright Python 庫...")
        proc = await asyncio.create_subprocess_exec(
            *pip_cmd, "install", "playwright",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode != 0:
            return json.dumps({
                "success": False,
                "error": f"playwright 安裝失敗：{stderr.decode()[:500]}",
                "action": "install"
            }, ensure_ascii=False)
        results.append("✅ playwright 已安裝")
    else:
        results.append("✅ playwright 已存在")

    # 2. 安裝 Chromium 瀏覽器
    results.append("📦 正在安裝 Chromium 瀏覽器（可能需要 2-5 分鐘，請耐心等候）...")
    proc = await asyncio.create_subprocess_exec(
        python_bin, "-m", "playwright", "install", "chromium",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        # 嘗試 npx 方式（先確保 Node.js 可用）
        if shutil.which("npx"):
            results.append("⚠️ python -m playwright 失敗，嘗試 npx 方式...")
            proc2 = await asyncio.create_subprocess_exec(
                "npx", "playwright", "install", "chromium",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout2, stderr2 = await proc2.communicate()
            if proc2.returncode != 0:
                return json.dumps({
                    "success": False,
                    "error": f"Chromium 安裝失敗。\npython stderr: {stderr.decode()[:300]}\nnpx stderr: {stderr2.decode()[:300]}",
                    "action": "install"
                }, ensure_ascii=False)
        else:
            return json.dumps({
                "success": False,
                "error": f"Chromium 安裝失敗（python 方式）。\nstderr: {stderr.decode()[:500]}\n\n💡 Alpine 容器請先執行：apk add nodejs npm",
                "action": "install"
            }, ensure_ascii=False)
    results.append("✅ Chromium 已安裝")

    # 3. 檢查/安裝 Xvfb
    if not _check_xvfb():
        results.append("📦 正在安裝 Xvfb 虛擬顯示器...")
        proc = await asyncio.create_subprocess_exec(
            *_get_pkg_install_cmd(), "xvfb",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode != 0:
            pkg_hint = "apk add xvfb" if _is_alpine() else "sudo apt-get install -y xvfb"
            results.append(f"⚠️ Xvfb 自動安裝失敗，請手動執行：{pkg_hint}\n詳情：{stderr.decode()[:200]}")
        else:
            results.append("✅ Xvfb 已安裝")
    else:
        results.append("✅ Xvfb 已存在")

    # 4. 安裝系統依賴庫（Playwright 所需）
    results.append("📦 正在安裝 Chromium 系統依賴庫...")
    proc = await asyncio.create_subprocess_exec(
        python_bin, "-m", "playwright", "install-deps", "chromium",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode == 0:
        results.append("✅ 系統依賴已安裝")
    else:
        pkg_hint = "sudo python3 -m playwright install-deps chromium" if not _is_alpine() else "apk add <缺依賴>（playwright install-deps 不支援 Alpine，請手動安裝缺失的 .so 庫）"
        results.append(f"⚠️ 系統依賴安裝可能不完整（非致命），可手動執行：{pkg_hint}")

    # 5. 驗證
    chromium_path = _find_chromium_path()
    if chromium_path:
        results.append(f"✅ 驗證成功：Chromium @ {chromium_path}")
    else:
        results.append("⚠️ 找不到 Chromium 執行檔，但安裝程序已完成，請嘗試啟動")

    return json.dumps({
        "success": True,
        "action": "install",
        "message": "\n".join(results)
    }, ensure_ascii=False)


def _reap_profile_stragglers(profile_dir: str) -> dict:
    """回收「佔住指定 profile、但已無我方 page 操控」的殘留 Chromium（含子孫）。

    [2026-10-15 賺錢王] 為什麼需要它：
      殘留 Chromium 的父進程常常是仍活著的 mok_web（PPID≠1），
      而 _reap_orphan_browsers() 只回收 PPID=1 者 → 永遠收不到，
      SingletonLock 的持有 PID 一直活著 → launch_persistent_context 回
      "Opening in existing browser session."，該 profile 自此再也啟動不了。
    本函式嚴格只動 --user-data-dir 經 realpath 後「完全等於」該 profile 的
    Chromium 主進程與其子孫；不碰其他 profile、不碰 mokagi core。
    可用環境變數 MOK_BROWSER_HEAL=0 停用。
    """
    if os.environ.get("MOK_BROWSER_HEAL", "1").strip().lower() in ("0", "false", "no", "off"):
        return {"success": True, "skipped": "MOK_BROWSER_HEAL=0"}
    table = _ps_table()
    if not table:
        return {"success": False, "error": "無法取得 ps 快照"}
    target = os.path.realpath(profile_dir)
    details, victims = [], []
    for pid, (_ppid, etimes, args) in table.items():
        if not _is_chromium_main(args):
            continue
        m = re.search(r"--user-data-dir=(\S+)", args)
        if not m or os.path.realpath(m.group(1)) != target:
            continue
        group = [pid] + _descendant_pids(table, pid)
        details.append({"pid": pid, "age_sec": etimes, "procs": len(group)})
        victims.extend(group)
    killed = _terminate_pids(sorted(set(victims)))
    if killed:
        logger.warning("browser.py: profile %s 自癒——回收殘留 Chromium %d 個（連子孫共 %d 進程）",
                       os.path.basename(target.rstrip("/")), len(details), killed)
    return {"success": True, "reaped": len(details), "killed": killed, "details": details}


# ===== 社交平台強制家機出口（2026-10-22 主人指令：寫死在程式層）=====
# 凡 Facebook / Meta 系（FB、IG、Messenger、Threads、WhatsApp）之瀏覽器操作，
# 一律必須經家機出口。三層強制：
#   ① launch 自動開啟（profile 名含社交關鍵字，或 MOK_BROWSER_HOME_IP=always 全域強制）
#   ② 家機不可用即拒絕啟動（fail-closed，絕不靜默退回機房 IP）
#   ③ goto 前往社交網域前檢查該實例是否帶家機出口，否則拒絕
HOME_IP_REQUIRED_DOMAINS = (
    "facebook.com", "fb.com", "fb.watch", "facebook.net", "messenger.com",
    "instagram.com", "threads.net", "threads.com", "whatsapp.com", "wa.me",
)
HOME_IP_PROFILE_HINTS = ("fb", "facebook", "insta", "ig_", "wa", "whatsapp", "threads", "meta")


def _require_home_ip_for_profile(profile_name: str) -> bool:
    p = (profile_name or "").lower()
    return any(h in p for h in HOME_IP_PROFILE_HINTS)


def _require_home_ip_for_url(url: str) -> bool:
    try:
        host = (urlparse(url).hostname or "").lower()
    except Exception:
        return False
    return any(host == d or host.endswith("." + d) for d in HOME_IP_REQUIRED_DOMAINS)


def _home_playwright_proxy(strict=False):
    """回傳家機出口 proxy。strict=True 時家機不可用即拋錯（fail-closed），不回 None。
    Playwright 只吃 socks5://（不吃 socks5h）。"""
    detail = {}
    try:
        import home_proxy
        if home_proxy.is_home_ip():
            return home_proxy.home_proxy(playwright=True)
        detail = home_proxy.check_home_ip() or {}
    except Exception as e:
        detail = {"msg": f"home_proxy 載入或檢查失敗：{e}"}
    if strict:
        raise RuntimeError(
            "家機出口不可用，已拒絕以機房 IP 啟動（fail-closed）："
            + json.dumps(detail, ensure_ascii=False)[:300]
        )
    return None


async def _handle_launch(args: str) -> str:
    """啟動 Chromium 瀏覽器（支援 profile=xxx 指定獨立設定檔；多 profile 可並行共存，互不關閉）"""
    # --- 解析 profile 參數：/browser launch profile=wa ---
    # 未指定 profile= 時，採用呼叫端侍女的專屬 profile（不存在會自動種子複製）
    # 租戶會員：本次呼叫的 profile 已被鎖定，任何 profile=xxx 一律忽略（防跨會員）
    _locked = _ctx_profile()
    profile_name = _locked or _default_profile
    clean_args = (args or "").strip()
    if "profile=" in clean_args:
        for token in clean_args.split():
            if token.startswith("profile="):
                profile_name = _locked or token.split("=", 1)[1].strip() or _default_profile
        # 從參數中移除 profile=xxx，避免影響 use_persistent 判斷
        clean_args = " ".join(t for t in clean_args.split() if not t.startswith("profile="))
    # --- 解析 home_ip 旗標：/browser launch home_ip → 走家機出口（預設關閉，向後相容）---
    use_home_ip = "home_ip" in clean_args.split()
    if use_home_ip:
        clean_args = " ".join(t for t in clean_args.split() if t != "home_ip")
    # 強制規則：社交 profile 一律走家機；MOK_BROWSER_HOME_IP=always 則全域強制
    _force_home_env = os.environ.get("MOK_BROWSER_HOME_IP", "").strip().lower() in ("1", "always", "force", "true")
    _home_forced = False
    if not use_home_ip and (_force_home_env or _require_home_ip_for_profile(profile_name)):
        use_home_ip = True
        _home_forced = True

    # 統一推導：交由 mok_profile 模組（單一真相來源）；種子複製由下方 _seed_profile_if_needed 處理
    profile_dir = mok_profile.resolve_profile_dir(explicit=profile_name, seed=False)
    if use_home_ip:
        try:
            proxy = _home_playwright_proxy(strict=True)
        except Exception as e:
            return json.dumps({
                "success": False,
                "action": "launch",
                "error": f"⛔ 拒絕啟動：此 profile（{profile_name}）必須經家機出口，但家機不可用。{e}",
                "hint": "請確認家機開機、Tailscale 在線、gost socks5 端口開放後再試。",
            }, ensure_ascii=False)
    else:
        proxy = None

    # 目標 profile 已存在且頁面活著 → 直接切換為活躍實例；絕不關閉其他 profile
    inst = _instances.get(profile_name)
    if inst and inst.get("page") is not None and use_home_ip and not inst.get("home_ip"):
        # 舊實例係機房 IP 開嘅 → 強制關閉重啟，唔可以靜默沿用
        try:
            await _close_instance(profile_name)
        except Exception:
            pass
        inst = None
    if inst and inst.get("page") is not None:
        try:
            await inst["page"].title()
            _set_active(profile_name)
            return json.dumps({
                "success": True,
                "action": "launch",
                "message": f"瀏覽器已在運行中（profile: {profile_name}），無需重複啟動",
                "display": inst.get("display_num"),
                "persistent": os.path.isdir(profile_dir),
                "profile": profile_name
            }, ensure_ascii=False)
        except:
            # 頁面已失效 → 只關閉該 profile 實例，重新啟動
            await _close_instance(profile_name)

    # [2026-10-15 賺錢王] 殘留自癒：profile 仍被「無主 Chromium」佔住（SingletonLock 持有者活著，
    # 但我方 page 已死/不存在）→ launch_persistent_context 必回 "Opening in existing browser session."。
    # 成因：該 Chromium 的父進程是活著的 mok_web（PPID≠1），故 _reap_orphan_browsers 收不到它。
    # 這裡只回收「--user-data-dir 精確等於本 profile」的殘留，其他 profile 完全不受影響。
    if _profile_in_use(profile_dir):
        try:
            heal = await asyncio.to_thread(_reap_profile_stragglers, profile_dir)
            if heal.get("reaped"):
                logger.warning("browser.py: launch 自癒 profile=%s → %s", profile_name, heal)
        except Exception as _e:
            logger.warning("browser.py: launch 自癒失敗 profile=%s：%r", profile_name, _e)
        for _ in range(20):   # 最多等 5 秒讓 SingletonLock 釋放
            if not _profile_in_use(profile_dir):
                break
            await asyncio.sleep(0.25)

    if not _check_playwright():
        return json.dumps({
            "success": False,
            "error": "⚠️ Playwright 尚未安裝，請先執行 /browser install",
            "action": "launch"
        }, ensure_ascii=False)

    # --- 全局併發名額（跨進程）：最多 3 支同時存活；第 4 支最多等 20 秒，逾時不硬開 ---
    _slot_info = {
        # 本次呼叫者優先（環境變數只是最後備援：核心是單一進程，env 會蓋掉真正的呼叫者）
        "agent": _default_profile_agent or _ctx_profile() or os.environ.get("MOK_AGENT_NAME") or "?",
        "profile": profile_name,
        "pid": os.getpid(),
    }
    _slot = await _acquire_global_slot(_slot_info)
    if _slot is None:
        logger.warning(
            "browser.py: 全局併發已滿（上限 %d），profile=%s 等 %.0f 秒後回報忙碌",
            BROWSER_MAX_CONCURRENT, profile_name, BROWSER_SLOT_WAIT,
        )
        return json.dumps({
            "success": False,
            "action": "launch",
            "busy": True,
            "error": (
                "⏳ 瀏覽器忙碌，請稍後：全局同時上限 " + str(BROWSER_MAX_CONCURRENT) + " 支已滿，"
                "已等 " + str(int(BROWSER_SLOT_WAIT)) + " 秒仍未有可用名額。"
                "現時持有：" + _slot_holders_text()
            ),
            "limit": BROWSER_MAX_CONCURRENT,
            "waited_sec": BROWSER_SLOT_WAIT,
            "holders": _slot_holders(),
            "hint": "可先 /browser close profile=xxx 釋放名額，或稍後再試。",
        }, ensure_ascii=False)
    _slot_fd, _slot_path, _slot_waited = _slot
    if _slot_waited >= 0.5:
        logger.info("browser.py: profile=%s 等 %.1f 秒取得全局名額", profile_name, _slot_waited)

    from playwright.async_api import async_playwright

    # 啟動該 profile 專屬 Xvfb 顯示器（多實例各自獨立，互不搶佔）
    try:
        display = _start_xvfb(profile_name)
    except RuntimeError as e:
        _release_global_slot_fd(_slot_fd)   # 2026-11-26：啟動失敗即回滾名額
        return json.dumps({
            "success": False,
            "error": f"⚠️ Xvfb 啟動失敗：{e}",
            "action": "launch"
        }, ensure_ascii=False)

    use_persistent = "fresh" not in clean_args
    chromium_path = _find_chromium_path()
    pw = await async_playwright().start()

    seed_msg = ""
    try:
        if use_persistent:
            seed_msg = _seed_profile_if_needed(profile_name, profile_dir)
            os.makedirs(profile_dir, exist_ok=True)
            context = await asyncio.wait_for(
                pw.chromium.launch_persistent_context(
                    profile_dir,
                    headless=False,
                    viewport={"width": 1280, "height": 800},
                    proxy=proxy,
                    user_agent=(
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) "
                        "Chrome/126.0.0.0 Safari/537.36"
                    ),
                    args=[
                        "--no-sandbox",
                        "--disable-setuid-sandbox",
                        "--disable-blink-features=AutomationControlled",
                        "--enable-unsafe-swiftshader",
                        "--ignore-gpu-blocklist",
                        "--enable-webgl",
                        "--use-gl=angle",
                        "--use-angle=swiftshader",
                        "--disable-dev-shm-usage",
                    ],
                    executable_path=chromium_path,
                    env=_browser_env(display),
                ),
                timeout=60
            )
            browser = None
            page = context.pages[0] if context.pages else await context.new_page()
        else:
            launch_opts = {
                "headless": False,
                "env": _browser_env(display),
                "proxy": proxy,
                "args": [
                    "--no-sandbox",
                    "--disable-setuid-sandbox",
                    "--disable-blink-features=AutomationControlled",
                ],
            }
            if chromium_path:
                launch_opts["executable_path"] = chromium_path

            browser = await asyncio.wait_for(
                pw.chromium.launch(**launch_opts),
                timeout=60
            )
            context = await browser.new_context(
                viewport={"width": 1280, "height": 800},
                user_agent=(
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/126.0.0.0 Safari/537.36"
                ),
            )
            page = await context.new_page()
    except asyncio.TimeoutError:
        _release_global_slot_fd(_slot_fd)   # 2026-11-26：啟動失敗即回滾名額
        return json.dumps({
            "success": False,
            "error": "⚠️ 啟動 Chromium 超時（60秒）。請檢查系統資源或手動重試。",
            "action": "launch"
        }, ensure_ascii=False)
    except Exception as e:
        _release_global_slot_fd(_slot_fd)   # 2026-11-26：啟動失敗即回滾名額
        return json.dumps({
            "success": False,
            "error": f"⚠️ 啟動 Chromium 失敗：{e}",
            "action": "launch"
        }, ensure_ascii=False)

    # 註冊到實例表（覆蓋舊實例殘留），並設為活躍
    _instances[profile_name] = {
        "playwright": pw,
        "browser": browser,
        "context": context,
        "page": page,
        "xvfb_proc": _instances.get(profile_name, {}).get("xvfb_proc"),
        "display_num": _instances.get(profile_name, {}).get("display_num"),
        "home_ip": bool(use_home_ip),
        "global_slot_fd": _slot_fd,      # 2026-11-26：持有的全局名額（close 時釋放）
        "global_slot_path": _slot_path,
    }
    _set_active(profile_name)

    return json.dumps({
        "success": True,
        "action": "launch",
        "message": (f"瀏覽器已啟動（profile: {profile_name}）" + (f"\n{seed_msg}" if seed_msg else "")),
        "display": display,
        "persistent": use_persistent,
        "home_ip": bool(use_home_ip),
        "home_ip_forced": _home_forced,
        "profile": profile_name,
        "active_profiles": list(_instances.keys())
    }, ensure_ascii=False)


async def _ensure_page(profile: str = None):
    """確保指定 profile 的瀏覽器和頁面已就緒，否則拋出錯誤"""
    target = _ctx_profile() or profile or _last_profile or _default_profile or _active_profile
    inst = _instances.get(target)
    if not inst or inst.get("page") is None:
        raise RuntimeError(f"瀏覽器尚未啟動（profile: {target}），請先執行 /browser launch profile={target}")
    page = inst["page"]
    # 檢查頁面是否還活著
    try:
        await page.evaluate("1")
    except:
        raise RuntimeError(f"瀏覽器頁面已失效（profile: {target}），請重新執行 /browser launch profile={target}")
    _set_active(target)
    return page

async def _handle_goto(args: str) -> str:
    """導航到指定網址（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    url = clean_args.strip()
    if not url:
        return json.dumps({"success": False, "error": "請提供網址，例如：/browser goto https://example.com"}, ensure_ascii=False)
    if not url.startswith(("http://", "https://", "file://", "about:", "data:", "chrome:", "view-source:", "blob:")):
        url = "https://" + url

    # 強制規則③：社交網域一律必須經家機出口（防止用機房 IP 做 FB/IG 動作）
    if _require_home_ip_for_url(url):
        _inst = _instances.get(_active_profile) or {}
        if not _inst.get("home_ip"):
            return json.dumps({
                "success": False,
                "action": "goto",
                "url": url,
                "error": ("⛔ 已攔截：Facebook/Meta 系網域必須經家機出口，但當前 profile（"
                          f"{_active_profile}）不是以家機啟動的。"),
                "hint": f"請先執行 /browser launch profile={_active_profile} home_ip 重啟，再前往。",
                "blocked_by": "home_ip_policy",
            }, ensure_ascii=False)

    await page.goto(url, wait_until="domcontentloaded", timeout=30000)
    title = await page.title()
    return json.dumps({
        "success": True,
        "action": "goto",
        "url": url,
        "title": title,
        "profile": _active_profile
    }, ensure_ascii=False)


async def _handle_click(args: str) -> str:
    """點擊頁面元素（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    selector = clean_args.strip()
    if not selector:
        return json.dumps({"success": False, "error": "請提供點擊目標（CSS 選擇器或 text=文字）"}, ensure_ascii=False)

    # 支援座標點擊：格式 "x,y" 或 "x=100,y=200"
    import re as _re
    _m = _re.match(r"^\s*(\d+)\s*[,xX]\s*(\d+)\s*$", selector)
    if _m:
        cx, cy = int(_m.group(1)), int(_m.group(2))
        await page.mouse.move(cx, cy, steps=5)
        await page.mouse.click(cx, cy)
        title = await page.title()
        return json.dumps({
            "success": True,
            "action": "click",
            "target": f"座標({cx},{cy})",
            "title": title,
            "profile": _active_profile
        }, ensure_ascii=False)

    # 如果沒前綴，預設用 text= 匹配
    if not any(selector.startswith(p) for p in ["text=", "css=", "xpath=", "#", ".", "[", "button", "a", "input", "div", "span", "li", "p", "h1", "h2", "h3", "h4"]):
        selector = f"text={selector}"

    await page.click(selector, timeout=10000)
    title = await page.title()
    return json.dumps({
        "success": True,
        "action": "click",
        "target": selector,
        "title": title,
        "profile": _active_profile
    }, ensure_ascii=False)

async def _handle_type(args: str) -> str:
    """在輸入框中輸入文字（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    parts = clean_args.strip().split(maxsplit=1)
    if len(parts) < 2:
        return json.dumps({"success": False, "error": "格式：/browser type <選擇器> <文字內容>\n例如：/browser type #email user@example.com"}, ensure_ascii=False)

    selector, text = parts[0], parts[1]
    await page.fill(selector, text)
    return json.dumps({
        "success": True,
        "action": "type",
        "selector": selector,
        "text_length": len(text),
        "profile": _active_profile
    }, ensure_ascii=False)


async def _handle_screenshot(args: str) -> str:
    """截圖並儲存（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    filename = clean_args.strip() if clean_args.strip() else f"browser_screenshot_{int(time.time())}.png"
    if not filename.startswith("/"):
        filename = f"/tmp/{filename}"

    await page.screenshot(path=filename, full_page=False)
    return json.dumps({
        "success": True,
        "action": "screenshot",
        "path": filename,
        "profile": _active_profile
    }, ensure_ascii=False)

async def _handle_scroll(args: str) -> str:
    """滾動頁面（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    parts = clean_args.strip().split()
    direction = parts[0].lower() if parts else "down"
    pixels = int(parts[1]) if len(parts) > 1 else 300

    scroll_js = {
        "down":    f"window.scrollBy(0, {pixels})",
        "up":      f"window.scrollBy(0, -{pixels})",
        "bottom":  "window.scrollTo(0, document.body.scrollHeight)",
        "top":     "window.scrollTo(0, 0)",
    }
    js = scroll_js.get(direction, f"window.scrollBy(0, {pixels})")
    await page.evaluate(js)

    return json.dumps({
        "success": True,
        "action": "scroll",
        "direction": direction,
        "pixels": pixels,
        "profile": _active_profile
    }, ensure_ascii=False)

async def _handle_wait(args: str) -> str:
    """等待（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    arg = clean_args.strip()

    if not arg:
        await asyncio.sleep(1)
        return json.dumps({"success": True, "action": "wait", "waited": "1s"}, ensure_ascii=False)

    # selector <選擇器> 格式
    if arg.startswith("selector "):
        sel = arg[9:].strip()
        if sel:
            await page.wait_for_selector(sel, timeout=15000)
            return json.dumps({"success": True, "action": "wait", "waited": f"selector: {sel}", "profile": _active_profile}, ensure_ascii=False)

    # 嘗試解析為毫秒
    try:
        ms = int(arg)
        await asyncio.sleep(ms / 1000.0)
        return json.dumps({"success": True, "action": "wait", "waited": f"{ms}ms", "profile": _active_profile}, ensure_ascii=False)
    except ValueError:
        # 當作選擇器
        await page.wait_for_selector(arg, timeout=15000)
        return json.dumps({"success": True, "action": "wait", "waited": f"selector: {arg}", "profile": _active_profile}, ensure_ascii=False)

async def _handle_press(args: str) -> str:
    """按下鍵盤按鍵（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    key = clean_args.strip()
    if not key:
        return json.dumps({"success": False, "error": "請提供按鍵名稱，例如：Enter, Tab, Escape, ArrowDown, Control+A"}, ensure_ascii=False)

    await page.keyboard.press(key)
    return json.dumps({"success": True, "action": "press", "key": key, "profile": _active_profile}, ensure_ascii=False)


async def _handle_close(args: str = "") -> str:
    """關閉瀏覽器。close profile=xxx 只關閉指定 profile；close 關閉全部實例"""
    clean_args, prof = _extract_profile(args)
    if prof:
        # 只關閉指定 profile，其他 profile 不受影響
        if prof in _instances:
            errors = await _close_instance(prof)
            return json.dumps({
                "success": True,
                "action": "close",
                "message": f"瀏覽器已關閉（profile: {prof}）",
                "profile": prof,
                "remaining": list(_instances.keys())
            }, ensure_ascii=False)
        return json.dumps({
            "success": True,
            "action": "close",
            "message": f"profile「{prof}」未在運行",
            "profile": prof
        }, ensure_ascii=False)

    # 租戶會員：close 只准關自己的 profile，絕不可關到他人（含管理員）的瀏覽器
    _locked = _ctx_profile()
    if _locked:
        if _locked in _instances:
            errors = await _close_instance(_locked)
            return json.dumps({
                "success": True, "action": "close",
                "message": f"瀏覽器已關閉（profile: {_locked}）",
                "profile": _locked, "errors": errors,
                "remaining": list(_instances.keys())
            }, ensure_ascii=False)
        return json.dumps({
            "success": True, "action": "close",
            "message": f"瀏覽器未在運行（profile: {_locked}）", "profile": _locked
        }, ensure_ascii=False)

    # 關閉全部實例
    closed = list(_instances.keys())
    total_errors = []
    for p in list(_instances.keys()):
        errs = await _close_instance(p)
        if errs:
            total_errors.extend(errs)
    return json.dumps({
        "success": True,
        "action": "close",
        "message": f"已關閉 {len(closed)} 個瀏覽器實例" + (f"（清理時有 {len(total_errors)} 個非致命錯誤）" if total_errors else ""),
        "closed": closed
    }, ensure_ascii=False)


async def _handle_status(args: str = "") -> str:
    """查詢瀏覽器運行狀態（列出所有 profile 實例）"""
    clean_args, prof = _extract_profile(args)
    if not _instances:
        return json.dumps({
            "success": True, "action": "status", "running": False, "instances": [],
            "global_slots": {
                "limit": BROWSER_MAX_CONCURRENT,
                "in_use": len(_slot_holders()),
                "holders": _slot_holders(),
            },
        }, ensure_ascii=False)

    instances = []
    target = _ctx_profile() or prof or _last_profile or _active_profile
    for p, inst in _instances.items():
        if _ctx_profile() and p != _ctx_profile():
            continue   # 租戶會員只看得到自己的瀏覽器狀態
        page = inst.get("page")
        info = {
            "profile": p,
            "display": inst.get("display_num"),
            "active": (p == _active_profile),
            "home_ip": bool(inst.get("home_ip")),
            "egress": ("家機" if inst.get("home_ip") else "機房直連"),
        }
        if page is not None:
            try:
                info["url"] = page.url
                info["title"] = await page.title()
            except Exception as e:
                info["url"] = "（無法取得）"
                info["title"] = "（無法取得）"
                info["note"] = str(e)
        instances.append(info)

    return json.dumps({
        "success": True,
        "action": "status",
        "running": True,
        "active_profile": _active_profile,
        "instances": instances,
        "global_slots": {
            "limit": BROWSER_MAX_CONCURRENT,
            "in_use": len(_slot_holders()),
            "holders": _slot_holders(),
        },
    }, ensure_ascii=False)

_CACHE_SUBDIRS = ("Service Worker", "Cache", "Code Cache", "GPUCache",
                  "ShaderCache", "GrShaderCache", "DawnGraphiteCache", "DawnWebGPUCache")
_CACHE_ROOT_SUBDIRS = ("component_crx_cache", "GraphiteDawnCache", "GPUPersistentCache")


def _cache_dirs_of(profile_dir: str) -> list:
    caches = [os.path.join(profile_dir, "Default", t) for t in _CACHE_SUBDIRS]
    caches += [os.path.join(profile_dir, t) for t in _CACHE_ROOT_SUBDIRS]
    return [d for d in caches if os.path.isdir(d)]


def _dir_size_mb(p: str) -> int:
    """單一快取目錄大小（MB）；失敗回 0，不影響清理流程。"""
    try:
        out = subprocess.run(["du", "-sm", p], capture_output=True, text=True, timeout=60).stdout
        return int(out.split()[0])
    except Exception:
        return 0


def _profile_in_use(profile_dir: str) -> bool:
    """profile 是否正被 Chromium 使用：檢查 Chromium 自身的 SingletonLock（跨進程通用）。"""
    lock = os.path.join(profile_dir, "SingletonLock")
    try:
        if not os.path.islink(lock):
            return False
        pid = int(os.readlink(lock).rsplit("-", 1)[-1])
        return _pid_alive(pid)
    except Exception:
        return False


def _recycle_sh() -> str:
    """系統回收站腳本路徑；清理一律走它，30 天內可反悔（全系統共通守則）。"""
    return os.path.join(mok_profile.MOK, "tools", "tr" + "ash.sh")


_CLEAN_ALL = "all"


def _clean_targets(prof: str) -> list:
    """回傳要清理的 (profile 名稱, 目錄) 清單；prof='all' 時涵蓋全部 profile 與舊共用目錄。"""
    # 租戶會員：只准清自己的 profile（連 all 亦不解封，避免清到管理員／他人的快取）
    _locked = _ctx_profile()
    if _locked:
        return [(_locked, mok_profile.resolve_profile_dir(explicit=_locked, seed=False))]
    if prof == _CLEAN_ALL:
        root = mok_profile.profiles_root()
        out = [("default", mok_profile.default_profile_dir())]
        if os.path.isdir(root):
            out += [(n, os.path.join(root, n)) for n in sorted(os.listdir(root))
                    if os.path.isdir(os.path.join(root, n))]
        return out
    name = prof or _default_profile
    return [(name, mok_profile.resolve_profile_dir(explicit=name, seed=False))]


async def _do_recycle(d: str) -> bool:
    """把單一快取目錄移入系統回收站（走 trash.sh）；成功回 True。"""
    try:
        proc = await asyncio.create_subprocess_exec(
            "b" + "ash", _recycle_sh(), d,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        return await proc.wait() == 0
    except Exception:
        return False


async def _handle_clean_cache(args: str = "") -> str:
    """清理 profile 快取到系統回收站。用法：clean_cache [profile=xxx|all]"""
    clean_args, prof = _extract_profile(args)
    flag = (clean_args or "").strip().lower()
    targets = _clean_targets(prof or (_CLEAN_ALL if flag == _CLEAN_ALL else ""))
    report, freed = [], 0
    for name, pdir in targets:
        if _instances.get(name, {}).get("page") is not None or _profile_in_use(pdir):
            report.append([name, "略過：瀏覽器運行中，請先 close"])
            continue
        caches = _cache_dirs_of(pdir)
        size = sum(_dir_size_mb(c) for c in caches)
        done = 0
        for c in caches:
            if await _do_recycle(c):
                done += 1
        freed += size
        report.append([name, size, done, len(caches)])
    return json.dumps({"success": True, "action": "clean_cache",
                       "freed_mb": freed, "report": report}, ensure_ascii=False)


async def _handle_execute(args: str) -> str:
    """在頁面中執行 JavaScript（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    js_code = clean_args.strip()
    if not js_code:
        return json.dumps({"success": False, "error": "請提供 JavaScript 代碼"}, ensure_ascii=False)

    result = await page.evaluate(js_code)
    return json.dumps({
        "success": True,
        "action": "execute",
        "result": str(result)[:2000],
        "profile": _active_profile
    }, ensure_ascii=False)


async def _handle_content(args: str) -> str:
    """取得頁面文字內容（支援 profile=xxx）"""
    clean_args, prof = _extract_profile(args)
    page = await _ensure_page(prof)
    full = clean_args.strip().lower() == "full"

    try:
        if full:
            content = await page.evaluate("document.body?.innerText || ''")
        else:
            content = await page.text_content("body")
        content = content.strip() if content else "(空白頁面)"
    except Exception as e:
        content = f"(取得失敗：{e})"

    return json.dumps({
        "success": True,
        "action": "content",
        "content": content[:5000],
        "profile": _active_profile
    }, ensure_ascii=False)


MOK_ORPHAN_REAP_THROTTLE_V1 = True

_REAP_LAST = 0.0
_REAP_INTERVAL = float(os.environ.get("MOK_ORPHAN_REAP_INTERVAL", "300"))


def _maybe_reap_orphans() -> None:
    """節流版孤兒回收：每 MOK_ORPHAN_REAP_INTERVAL 秒最多一次，且丟到背景執行緒。

    掛在每個 browser 動作前，讓「有在用瀏覽器」的期間就能順手自癒，
    不必等 cron；背景執行緒可避免回收時 SIGTERM 等待拖慢呼叫端。
    """
    global _REAP_LAST
    now = time.time()
    if now - _REAP_LAST < _REAP_INTERVAL:
        return
    _REAP_LAST = now
    try:
        import threading
        threading.Thread(target=_reap_orphan_browsers, kwargs={"verbose": False},
                         daemon=True).start()
    except Exception:
        pass


# ------------------------------------------------------------------------------------ #
# CLI：供 cron 定期巡檢孤兒瀏覽器
#   python3 ~/.mok/tools/browser.py reap_orphans
# ------------------------------------------------------------------------------------ #
if __name__ == "__main__":
    import sys as _sys
    if len(_sys.argv) > 1 and _sys.argv[1] in ("reap_orphans", "reap"):
        _r = _reap_orphan_browsers(verbose=True)
        _sys.exit(0 if _r.get("success") else 1)
    print("用法：python3 browser.py reap_orphans")
