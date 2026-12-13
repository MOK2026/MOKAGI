# ------------------------------------------------------------------------------------ #
# cron_tool.py
# 讓 Agent 能夠管理系統 Crontab 定時任務
# 指令：/cron list | add | delete | log
# 高風險操作（add / delete）需經主人二次確認
# 20260706
# ------------------------------------------------------------------------------------ #

PLUGIN_INFO = {
    "command": "/cron",
    "icon": "⏰",
    "handler": "handle_cron",
    "description": "定時任務登記台：報名(register，免確認即生效)、清單(list)、刪除(delete)、日誌(log)。全機只有一條心跳，不改系統 crontab。",
    "intent_keywords": [
        ("/查看排程", "/cron list"),
        ("/定時任務", "/cron register"),
        ("/每日定時", "/cron register"),
        ("/排程日誌", "/cron log"),
    ],
    "naturalize_func": "naturalize_cron_result",
    "tool_schema": {
        "name": "cron",
        "description": (
            "定時任務＝向中央調度器「報名」，不是開一條新的 cron 線。全機永遠只有一條心跳，"
            "系統 crontab 不會被改動。\n\n"
            "**日常一律用 register：免確認、即時生效。** 不要叫主人去開 crontab 線，"
            "也不要說「需要您確認」——register 就是為此而設。\n"
            "- **register**：報名定時任務。args＝「分 時 日 月 週 指令」。\n"
            "  例：`0 4 * * * python3 /home/ubuntu/.mok/agent/X/jobs/daily.py`\n"
            "  指令只准 `python3` 或 `bash` 加一支腳本的絕對路徑（可帶純文字參數）；"
            "不准 `; | & > $()` 串接（要串流程就寫進腳本）。\n"
            "  腳本須落在自己房間（agent）或自己會員目錄（會員）；最密每 5 分鐘一次。\n"
            "  輸出由調度器自動寫入 `tools/scheduler/logs/<任務名>.log`，毋須自行重定向。\n"
            "- **list**：看自己租戶的任務、下次時間、成敗與連敗次數。\n"
            "- **delete**：移除任務（軟刪除可回溯，需確認）。args＝任務名。\n"
            "- **log**：看最近執行日誌。\n"
            "- **add**：只限管理員（＝register＋人工確認），一般情況不需要用。\n"
            "回報規則：register 成功就講「已排入中央調度器，下次 X 時執行」，"
            "不要講「已新增 cron」或「要您批准」。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["list", "register", "delete", "log", "add"],
                    "description": "要執行的動作。"
                },
                "args": {
                    "type": "string",
                    "description": "register 需要「分 時 日 月 週 指令」；delete 需要任務名；log 可選行數。"
                }
            },
            "required": ["action"]
        }
    },
    "update": "20261204"
}

import os
import re
import sys
import json
import time
import datetime
import hashlib
import subprocess
import logging
from typing import Dict, Optional

# ===== 確認流程：統一使用 confirm_manager（admin 與 cron 共用「同一個實例」）=====
import sys as _sys
import importlib.util as _ilu
if "mok_confirm_manager" not in _sys.modules:
    _cm_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "confirm_manager.py")
    _spec = _ilu.spec_from_file_location("mok_confirm_manager", _cm_path)
    _mcm = _ilu.module_from_spec(_spec)
    _sys.modules["mok_confirm_manager"] = _mcm
    _spec.loader.exec_module(_mcm)
_confirm = _sys.modules["mok_confirm_manager"]


def _cron_pending_dir() -> str:
    return _confirm.PENDING_DIR


def generate_token(chat_id: str, action: str, args: str) -> str:
    """生成一次性確認 token（與 admin 共用同一套）。"""
    return _confirm.generate_token(chat_id, "cron", action, args)


def has_pending_cron_token(token: str) -> bool:
    """（相容舊介面）確認碼是否仍在等待確認。"""
    return _confirm.is_pending(token)


def _cron_confirm_warning(warning: str, token: str) -> str:
    """組出 CONFIRM_SPLIT 警告訊息（TTL 提示與 admin 一致）。"""
    hint = _confirm.ttl_hint(_confirm.get_ttl())
    return (
        "CONFIRM_SPLIT:" + warning + "\n"
        "🔐 此確認碼用於授權執行上方操作（僅限您本人確認）。若您未發起此操作，請直接忽略。\n"
        "請在 " + hint + " 內發送確認碼以執行：\n"
        "---CONFIRM_SPLIT---\n"
        "/admin confirm " + token
    )


def is_admin(chat_id: str, agent_config: dict = None) -> bool:
    """owner/admin 判定（2026-10-03 by 凜）：一律走 owner_auth 唯一真相。

    舊版對任何非數字 chat_id 一律放行（網頁全員變 admin）且用字串比對撞名；
    現在以 member.db users.is_admin 為準，數值 chat_id 只認明確的 ADMIN_CHAT_ID。
    """
    if agent_config is None:
        import mokagi
        agent_config = mokagi._agent_config
    try:
        from owner_auth import is_admin_identity
        return bool(is_admin_identity(chat_id, agent_config))
    except Exception:
        return False

# ------------------ 核心 Crontab 操作 ------------------

def _get_current_crontab() -> list:
    """讀取目前使用者的 crontab，回傳行列表"""
    try:
        result = subprocess.run(
            ["crontab", "-l"],
            capture_output=True,
            text=True,
            timeout=5
        )
        if result.returncode != 0:
            # 可能是沒有 crontab
            if "no crontab" in result.stderr.lower():
                return []
            return []
        lines = result.stdout.splitlines()
        # 過濾掉註解和空行（但保留用於顯示）
        return lines
    except Exception as e:
        logging.error(f"讀取 crontab 失敗: {e}")
        return []

def _write_crontab(lines: list) -> tuple:
    """寫入 crontab，回傳 (成功與否, 錯誤訊息)"""
    try:
        # 將行列表組成字串
        content = "\n".join(lines)
        if content and not content.endswith("\n"):
            content += "\n"
        proc = subprocess.run(
            ["crontab", "-"],
            input=content,
            capture_output=True,
            text=True,
            timeout=5
        )
        if proc.returncode != 0:
            return False, proc.stderr
        return True, ""
    except Exception as e:
        return False, str(e)

def _parse_cron_lines(lines: list) -> list:
    """解析 cron 行，回傳帶編號的任務清單（跳過註解與環境變數行）

    2026-10-19 修（agent mokagi說明）：
      1) 支援 @reboot / @daily / @hourly 等特殊排程。舊版把整條指令都當成「排程欄位」，
         結果指令只剩尾巴的 `2>&1`，完全看不懂（真實案例：第 11 條復活腳本）。
      2) schedule 固定為「時間欄位」，command 固定為「要跑的指令」。
      3) 編號 idx 仍然按 crontab 的行號計，這樣 /cron 的編號可以直接對應刪除操作。
    """
    tasks = []
    for idx, line in enumerate(lines, 1):
        line_stripped = line.strip()
        if not line_stripped or line_stripped.startswith('#'):
            continue
        parts = line_stripped.split()
        # 環境變數行（例：SHELL=/bin/bash）不是任務
        first = parts[0]
        if "=" in first and not first.startswith("/") and first.split("=")[0].isupper():
            continue
        if first.startswith("@"):
            command = " ".join(parts[1:])
            if not command:
                continue
            tasks.append({
                "number": idx,
                "raw": line_stripped,
                "schedule": first,
                "command": command,
                "special": True,
            })
            continue
        if len(parts) >= 6:  # 5個時間 + 至少1個指令
            tasks.append({
                "number": idx,
                "raw": line_stripped,
                "schedule": " ".join(parts[:5]),
                "command": " ".join(parts[5:]),
                "special": False,
            })
    return tasks


# ------------------------------------------------------------------------------------ #
# 🕐 時區顯示（2026-10-19 由 agent「mokagi說明」修）
# 為什麼要改：本機系統時區是 Etc/UTC，cron 的 5 個時間欄位一律以「系統時區」解析，
#   但主人與所有侍女都是用香港時間（HKT = UTC+8）思考。舊版 /cron list 只印原始欄位，
#   於是 `0 4 * * *` 被讀成「凌晨四點」，實際上是香港中午 12:00 —— 這是會出事的誤讀。
# 改法：純顯示層。清單開頭標明「系統時區」，每條任務多一行「HKT 換算 + 人類可讀」。
#   不改任何排程、不改新增／確認流程、不改 crontab 內容。
# 可用環境變數 MOK_CRON_DISPLAY_TZ 覆寫顯示用時區（預設 Asia/Hong_Kong）。
# ------------------------------------------------------------------------------------ #
CRON_DISPLAY_TZ = os.environ.get("MOK_CRON_DISPLAY_TZ", "Asia/Hong_Kong")
_DOW_NAMES = ["日", "一", "二", "三", "四", "五", "六"]
_CRON_SPECIAL = {
    "@reboot": "開機時執行",
    "@yearly": "每年一次",
    "@annually": "每年一次",
    "@monthly": "每月一次",
    "@weekly": "每週一次",
    "@daily": "每日一次",
    "@midnight": "每日 00:00",
    "@hourly": "每小時整點",
}


def _get_system_tz_name() -> str:
    """取得系統時區名稱（＝ cron 解析排程所用的時區）"""
    for path in ("/etc/timezone", "/var/db/zoneinfo"):
        try:
            with open(path, "r", encoding="utf-8") as f:
                name = f.read().strip()
            if name:
                return name
        except Exception:
            continue
    try:
        import datetime
        name = datetime.datetime.now().astimezone().tzname()
        if name:
            return name
    except Exception:
        pass
    return "UTC"


def _tz_offset_hours(tz_name: str, ref_ts: float = None):
    """回傳指定時區相對 UTC 的偏移小時數；無法解析回傳 None"""
    if ref_ts is None:
        ref_ts = time.time()
    try:
        from zoneinfo import ZoneInfo
        import datetime
        dt = datetime.datetime.fromtimestamp(ref_ts, tz=ZoneInfo(tz_name))
        off = dt.utcoffset()
        if off is None:
            return None
        return off.total_seconds() / 3600.0
    except Exception:
        return None


def _tz_short_name(tz_name: str) -> str:
    """Asia/Hong_Kong -> HKT（取不到就退回路徑末段）"""
    try:
        from zoneinfo import ZoneInfo
        import datetime
        ab = datetime.datetime.now(tz=ZoneInfo(tz_name)).tzname()
        if ab:
            return ab
    except Exception:
        pass
    return str(tz_name).split("/")[-1].upper()[:5]


def _fmt_offset(hours) -> str:
    """+8 -> +08:00"""
    if hours is None:
        return "?"
    sign = "+" if hours >= 0 else "-"
    h = abs(hours)
    hh = int(h)
    mm = int(round((h - hh) * 60))
    return "%s%02d:%02d" % (sign, hh, mm)


def _expand_cron_field(field: str, lo: int, hi: int):
    """把單一 cron 欄位展開成整數集合；無法解析回傳 None。支援 * , - /"""
    vals = set()
    field = str(field or "").strip()
    if not field:
        return None
    for part in field.split(","):
        part = part.strip()
        if not part:
            return None
        step = 1
        body = part
        if "/" in part:
            body, s = part.split("/", 1)
            if not s.isdigit() or int(s) <= 0:
                return None
            step = int(s)
        if body == "*":
            start, end = lo, hi
        elif "-" in body:
            a, b = body.split("-", 1)
            if not (a.strip().isdigit() and b.strip().isdigit()):
                return None
            start, end = int(a), int(b)
        elif body.isdigit():
            start = end = int(body)
            if step > 1:
                end = hi
        else:
            return None
        if start < lo or end > hi or start > end:
            return None
        vals.update(range(start, end + 1, step))
    return vals or None


def _fmt_num_set(vals, max_list: int = 6) -> str:
    """{2,3,4} -> '02–04'；{1,5} -> '01、05'"""
    vals = sorted(vals)
    if not vals:
        return ""
    if len(vals) == 1:
        return "%02d" % vals[0]
    if vals == list(range(vals[0], vals[-1] + 1)):
        return "%02d–%02d" % (vals[0], vals[-1])
    if len(vals) <= max_list:
        return "、".join("%02d" % v for v in vals)
    return "%02d、%02d…%02d" % (vals[0], vals[1], vals[-1])


def _cron_dow_desc(field: str) -> str:
    """星期欄位 -> 週一至週五 / 週日、週三 …"""
    if not field or field == "*":
        return ""
    vals = _expand_cron_field(field.replace("7", "0"), 0, 6)
    if not vals or len(vals) >= 7:
        return ""
    if vals == {1, 2, 3, 4, 5, 6}:
        return "週一至週六"
    if vals == {1, 2, 3, 4, 5}:
        return "週一至週五"
    return "、".join("週" + _DOW_NAMES[v] for v in sorted(vals))


def _cron_time_hints(schedule: str, display_tz: str = None) -> dict:
    """把 cron 排程換算成人類可讀時間（純字串，不動排程本身）。

    回傳 {"utc": "UTC 每日 04:00", "local": "HKT 每日 12:00",
          "label": "每日 04:00", "cross_day": bool, "ok": bool}
    """
    out = {"utc": "", "local": "", "label": "", "cross_day": False, "ok": False}
    sched = (schedule or "").strip()
    if not sched:
        return out
    target_tz = display_tz or CRON_DISPLAY_TZ

    if sched.startswith("@"):
        label = _CRON_SPECIAL.get(sched.lower(), sched)
        out.update({
            "label": label,
            "utc": "UTC " + label,
            "local": _tz_short_name(target_tz) + " " + label,
            "ok": True,
        })
        return out

    fields = sched.split()
    if len(fields) != 5:
        return out
    minutes = _expand_cron_field(fields[0], 0, 59)
    hours = _expand_cron_field(fields[1], 0, 23)
    if not minutes or not hours:
        return out

    # ---- 日期／星期描述 ----
    date_parts = []
    if fields[3] != "*":
        date_parts.append(fields[3] + " 月")
    if fields[2] != "*":
        date_parts.append(fields[2] + " 日")
    dow_desc = _cron_dow_desc(fields[4])
    if dow_desc:
        date_parts.append(dow_desc)
    date_prefix = (" ".join(date_parts) + " ") if date_parts else ""
    all_day = len(hours) == 24

    def _time_str(h_set, m_set, marks=None) -> str:
        """marks: {hour: 0/1/-1}，>0 表示翌日、<0 表示前一日"""
        if len(h_set) == 24 and len(m_set) == 60:
            return "每分鐘"
        if len(h_set) == 24:
            return "每小時 %s 分" % _fmt_num_set(m_set)
        hs = sorted(h_set)
        mdesc = _fmt_num_set(m_set)
        if len(hs) == 1 and len(m_set) == 1:
            tag = ""
            if marks:
                d = marks.get(hs[0], 0)
                tag = "(翌日)" if d > 0 else ("(前一日)" if d < 0 else "")
            return "%02d:%02d%s" % (hs[0], list(m_set)[0], tag)
        if marks and len(hs) <= 6:
            hs_txt = "、".join(
                "%02d%s" % (h, "" if marks.get(h, 0) == 0
                            else ("(翌日)" if marks.get(h, 0) > 0 else "(前一日)"))
                for h in hs)
        else:
            hs_txt = _fmt_num_set(hs)
        return "%s 時 %s 分" % (hs_txt, mdesc)

    label = date_prefix + _time_str(hours, minutes)
    out.update({"label": label, "utc": "UTC " + label, "ok": True})

    # ---- 換算到顯示時區 ----
    off_sys = _tz_offset_hours(_get_system_tz_name())
    off_tgt = _tz_offset_hours(target_tz)
    if off_sys is None or off_tgt is None:
        return out
    delta = off_tgt - off_sys
    shift = int(round(delta))
    if abs(delta - shift) > 0.01:
        # 非整點時差（例 +05:30）不強行換算，避免誤導
        return out
    short = _tz_short_name(target_tz)
    if shift == 0 or all_day:
        out["local"] = short + " " + date_prefix + _time_str(hours, minutes)
        return out

    local_marks = {}
    cross = False
    for h in sorted(hours):
        t = h + shift
        d = 0
        while t >= 24:
            t -= 24
            d += 1
        while t < 0:
            t += 24
            d -= 1
        if d:
            cross = True
        if t in local_marks:
            local_marks[t] = max(local_marks[t], d, key=abs)
        else:
            local_marks[t] = d

    shifted = set(local_marks.keys())
    out["local"] = short + " " + date_prefix + _time_str(shifted, minutes, local_marks)
    # 只有「收斂成範圍顯示、看不出個別跨日」時才需要提醒
    out["cross_day"] = cross and len(shifted) > 6
    return out


# ------------------------------------------------------------------------------------ #
# 已知 cron 任務的人類可讀說明
# 當 /cron list 列出的指令命中 CRON_TASK_DESCRIPTIONS 的關鍵字時，會自動附上說明，
# 讓主人一眼看懂「這個排程在幹嘛、怎麼查看/刪除、有什麼風險」。
# 新增排程後，可在這裡補一條說明。
# ------------------------------------------------------------------------------------ #
CRON_TASK_DESCRIPTIONS = {
    "discover_topics.py": {
        "title": "📦 短影音帶貨 · 主題自動發現（每天 02:40）",
        "desc": (
            "自動用種子關鍵字（config.json 的 discovery.seed_keywords）搜尋熱門帶貨話題，"
            "把候選主題 + hashtags 寫回 config.json 的 products 商品池，供 pipeline 產片使用。"
            "搜尋三層備援：Tavily → DuckDuckGo → 模板產生。"
        ),
        "view": (
            "  • 今日候選：cat ~/.mok/work/短影音帶貨/topics/suggestions_*.json\n"
            "  • 商品池　：cat ~/.mok/work/短影音帶貨/config.json\n"
            "  • 執行日誌：tail -50 ~/.mok/work/短影音帶貨/logs/discover.log\n"
            "  • 手動預覽：cd ~/.mok/work/短影音帶貨 && python3 scripts/discover_topics.py --dry-run --limit 10"
        ),
        "delete": "/cron delete 11（刪除後此任務不再自動執行）",
        "install": (
            "無需安裝套件。僅需 Tavily API Key（在 ~/.mok/.稚 設 TAVILY_API_KEY）啟用第一層搜尋；"
            "缺 Key 時自動降級 DuckDuckGo，功能仍可用。"
        ),
        "risk": (
            "⚠️ 高風險：--apply 會「直接覆寫」config.json 的 products 商品池（舊商品被覆蓋）。\n"
            "若種子關鍵字太冷門或搜尋 API 異常，可能寫入不相關/重複主題，進而影響後續產片品質。\n"
            "建議先 --dry-run 預覽再 apply；修改 config.json 前建議先備份。"
        ),
        "code": (
            "scripts/discover_topics.py：讀 seed_keywords → 三層搜尋 → 去重 → 寫 topics/suggestions_*.json；\n"
            "--apply 時額外寫回 config.json 的 products。"
        ),
        "mokagi": (
            "mokagi說明：這是短影音帶貨流水線的「找題材」前置步驟；\n"
            "每天 03:00 的 run_pipeline.sh（pipeline.py）會消費商品池產出影片並發佈。"
            "兩者互補：discover 找題材 → pipeline 出片。"
        ),
    },
}


def _format_cron_description(info: dict) -> str:
    """將任務說明字典格式化成人類可讀文字"""
    title = info.get("title", "任務說明")
    lines = [f"    ┌─ {title}"]

    def _wrap(label: str, text: str) -> None:
        parts = str(text).split(chr(10))
        lines.append(f"    │ {label}{parts[0]}")
        pad = " " * len(label)
        for p in parts[1:]:
            lines.append(f"    │ {pad}{p}")

    if info.get("desc"):
        _wrap("📌 用途：", info["desc"])
    if info.get("view"):
        _wrap("🔍 查看：", info["view"])
    if info.get("delete"):
        _wrap("🗑 刪除：", info["delete"])
    if info.get("install"):
        _wrap("📥 安裝：", info["install"])
    if info.get("risk"):
        _wrap("⚠️ 風險：", info["risk"])
    if info.get("code"):
        _wrap("💻 代碼：", info["code"])
    if info.get("mokagi"):
        _wrap("🤖 ", info["mokagi"])
    lines.append("    └─")
    return chr(10).join(lines) + chr(10)
def _get_cron_description(command: str) -> str:
    """依指令特徵字串查詢人類可讀說明；找不到回傳空字串"""
    for key, info in CRON_TASK_DESCRIPTIONS.items():
        if key in command:
            return _format_cron_description(info)
    return ""


# ------------------ 公開函數（供 Agent 調用） ------------------

async def confirm_cron_command(chat_id: str, token: str, agent_config: dict = None) -> tuple:
    """確認 cron 命令，回傳 (成功與否, 結果訊息)。統一走 confirm_manager。"""
    status, info = _confirm.redeem(chat_id, token, agent_config=agent_config)
    if status != "ok":
        return False, _confirm.status_message(status, info, agent_config=agent_config)

    action = info.get("cmd") or info.get("action") or ""
    if action in ("cron_add", "add"):
        action = "add"
    elif action in ("cron_delete", "delete"):
        action = "delete"
    args = info.get("args", "")

    if action == "add":
        return _execute_cron_add(args, chat_id, agent_config)
    elif action == "delete":
        return _execute_cron_delete(args, chat_id, agent_config)
    else:
        return False, "❌ 未知動作: " + str(action)


# ==================== 中央調度器通道（2026-11-30 衍，T1） ====================
# 主人原話：任何會員或 agent 要定時任務，就要擺落排隊列表。
# 做法：/cron add 一律先向 ~/.mok/tools/scheduler/ 報名（由唯一一條心跳執行）；
#   只有「調度器不可用 / 不支援（@reboot 等）/ 寫入失敗」才退回系統 crontab。
# 邊界：二次確認流程、log 動作、時區顯示全部照舊，只在執行層與清單層加一層。
# ========================================================================== #
SCHED_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "scheduler")
# 雞生蛋：心跳／自癒／復活三條必須永遠留在系統 crontab，唔可以經 /cron delete 移除
_SCHED_VITAL = re.compile(r"tools/scheduler/(?:scheduler_tick|sched_guard)\.py"
                          r"|guard/heal/heal\.py")
LIST_LIMIT = 30          # /cron list 一次最多列 30 個，其餘指向 sched_cli（聊天視窗友好）
_SCHED = None


def _sched():
    """延遲載入調度器；失敗回 None（呼叫端自動 fallback 系統 crontab）"""
    global _SCHED
    if _SCHED is not None:
        return _SCHED or None
    try:
        if SCHED_DIR not in sys.path:
            sys.path.insert(0, SCHED_DIR)   # scheduler_tick 內部以裸名 import cron_expr/store
        import store
        import cron_expr
        from scheduler_tick import check_command
        _SCHED = {"store": store, "cron": cron_expr, "check": check_command}
    except Exception as e:
        logging.warning("[cron_tool] 中央調度器不可用，退回系統 crontab：%s", e)
        _SCHED = {}
    return _SCHED or None


def _sched_identity(chat_id, agent_config):
    """回傳 (tenant, owner)：管理員→system/admin；數字 chat_id→該會員；其餘→本 agent"""
    cid = str(chat_id or "").strip()
    if is_admin(cid, agent_config):
        return "system", "admin"
    if cid.isdigit():
        return "member_%s" % cid, cid
    return "system", os.environ.get("MOK_AGENT_NAME") or cid or "agent"


def _sched_name(schedule: str, command: str) -> str:
    """任務名＝cron_<指令尾段>__<排程+指令 hash6>；同排程同指令重複報名會撞同一名字（天然去重）"""
    toks = command.split()
    tail = os.path.basename(toks[-1]) if toks else "cmd"
    tail = re.sub(r"[^\w\u4e00-\u9fff]", "_", tail)[:24].strip("_") or "cmd"
    digest = hashlib.md5(("%s|%s" % (schedule, command)).encode("utf-8")).hexdigest()[:6]
    return "cron_%s__%s" % (tail, digest)


def _sched_jobs(chat_id, agent_config) -> list:
    """可視任務清單：管理員看全部，其他人只看自己 tenant（讀不到回空清單）"""
    lib = _sched()
    if not lib:
        return []
    try:
        conn = lib["store"].init(lib["store"].connect())
        jobs = lib["store"].list_jobs(conn)
    except Exception as e:
        logging.warning("[cron_tool] 讀取調度任務表失敗：%s", e)
        return []
    if not is_admin(chat_id, agent_config):
        tenant, _ = _sched_identity(chat_id, agent_config)
        jobs = [j for j in jobs if j["tenant"] == tenant]
    return jobs


def _sched_list_text(jobs) -> str:
    """調度器清單顯示（純顯示層）：任務名即 /cron delete 的鍵，故不另編號，避免同 crontab 行號混淆"""
    if not jobs:
        return ""
    out = "📋 **中央調度器排隊中：%d 個任務**（由唯一一條心跳執行；刪除用任務名）\n\n" % len(jobs)
    for j in jobs[:LIST_LIMIT]:
        out += "%s `%s`\n   `%s` → 下次 %s ｜上次 %s%s\n" % (
            "✅" if j["enabled"] else "⏸", j["name"], j["schedule"],
            j["next_run"] or "-", (j["last_status"] or "未跑")[:8],
            (" ｜連敗 %d" % j["fail_streak"]) if j["fail_streak"] else "")
    if len(jobs) > LIST_LIMIT:
        out += "…其餘 %d 個（完整清單：`python3 ~/.mok/tools/scheduler/sched_cli.py list`）\n" % (
            len(jobs) - LIST_LIMIT)
    if any(not j["enabled"] for j in jobs):
        out += "（⏸＝暫停中；`sched_cli.py enable <任務名>` 才恢復）\n"
    return out + "\n"


def _sched_add(cron_line: str, chat_id=None, agent_config=None):
    """報名中央調度器。回 (True/False, 訊息)；回 None 代表交回舊路徑（crontab）"""
    lib = _sched()
    if not lib:
        return None
    parts = (cron_line or "").strip().split(None, 5)
    if len(parts) < 6 or parts[0].startswith("@"):
        return None                       # 欄位不足／@reboot 等特殊排程 → 留給 crontab
    schedule, command = " ".join(parts[:5]), parts[5]
    ok, why = lib["check"](command)
    if not ok:                            # 危險指令一律拒絕，唔會退回 crontab 繞過
        return False, "❌ 指令被中央調度器攔截：%s" % why
    try:
        lib["cron"].validate(schedule)
        nxt = lib["cron"].next_after(datetime.datetime.now(), schedule)
    except Exception as e:
        # 排程不合法就明確報錯，唔可以靜靜退回 crontab（會寫入一條永遠唔會跑嘅垃圾行）
        return False, "❌ 排程無效（%s）：`%s`" % (e, schedule)
    if nxt is None:
        return False, "❌ 排程永不到期（例如 2 月 31 日）：`%s`" % schedule
    nxt_s = nxt.strftime("%Y-%m-%d %H:%M:%S")
    tenant, owner = _sched_identity(chat_id, agent_config)
    name = _sched_name(schedule, command)
    try:
        conn = lib["store"].init(lib["store"].connect())
        ex = lib["store"].get_job(conn, name)
        if ex and not ex["archived"]:
            return False, "⚠️ 該任務已在中央調度器排隊：`%s`（同一排程＋指令）" % name
        if ex:                            # 以前封存過 → 復活，不另開新任務
            lib["store"].update_fields(conn, ex["id"], archived=0, enabled=1,
                                       next_run=nxt_s)
            return True, "♻️ 已重新啟用調度任務：`%s`（下次 %s）" % (name, nxt_s)
        lib["store"].add_job(conn, name=name, schedule=schedule, command=command,
                             tenant=tenant, owner=owner, source="cron_tool",
                             description="經 /cron add 報名", next_run=nxt_s)
    except Exception as e:
        logging.warning("[cron_tool] 寫入調度器失敗，退回系統 crontab：%s", e)
        return None
    return True, ("✅ 已加入中央調度器：`%s`\n"
                  "   排程 `%s` → 下次 %s\n"
                  "   租戶 %s／擁有者 %s\n"
                  "   系統 crontab 未改動，心跳每分鐘自動接手。"
                  % (name, schedule, nxt_s, tenant, owner))


# ------------------ 低風險報名（register）------------------
# 2026-12-04 衍｜方案A：定時任務的日常入口。免確認、即時生效。
# 風險不是靠主人逐次按掣承擔，而是靠三層：指令形狀白名單、路徑圍欄、租戶配額。

_REG_METACHAR = re.compile(r"[;&|<>`$(){}\[\]\n\r]")
_REG_INTERP = {"python3", "bash"}
_REG_QUOTA = {"member": 10, "agent": 20}      # 管理員不限
_REG_MIN_INTERVAL = 5                          # 非管理員最密（分鐘）
_REG_DENY = (
    "/home/ubuntu/.mok/core",
    "/home/ubuntu/.mok/tools/scheduler",
    "/home/ubuntu/.mok/user/admin",
)


def _reg_kind(chat_id, agent_config):
    """回 (kind, tenant, owner)：admin／member（數字 chat_id）／agent。"""
    tenant, owner = _sched_identity(chat_id, agent_config)
    if is_admin(chat_id, agent_config):
        return "admin", tenant, owner
    return ("member" if str(chat_id or "").strip().isdigit() else "agent"), tenant, owner


def _reg_roots(kind, chat_id):
    """可執行的腳本範圍（用 realpath 比對）。管理員不限，回 None。"""
    if kind == "admin":
        return None
    mok = "/home/ubuntu/.mok"
    if kind == "member":
        return [os.path.join(mok, "user", str(chat_id).strip())]
    name = os.environ.get("MOK_AGENT_NAME") or ""
    roots = [os.path.join(mok, "tools"), os.path.join(mok, "scripts")]
    if name:
        roots.append(os.path.join(mok, "agent", name))
    return roots


def _reg_guard(command: str, kind: str, chat_id) -> Optional[str]:
    """回 None＝放行；否則回一句「拒絕原因＋怎麼改」。"""
    if _REG_METACHAR.search(command):
        return ("❌ 指令含 shell 串接符號（`; | & > $ ( )`）。register 只接受單一腳本呼叫，"
                "例如 `0 4 * * * python3 /home/ubuntu/.mok/agent/你/jobs/x.py`；"
                "要多步流程就寫進腳本內。")
    toks = command.split()
    if not toks:
        return "❌ 指令是空的。"
    if os.path.basename(toks[0]) not in _REG_INTERP:
        return ("❌ 只准用 `python3` 或 `bash` 跑一支腳本（收到 `%s`）。"
                "例：`*/10 * * * * python3 /home/ubuntu/.mok/agent/你/jobs/check.py`" % toks[0])
    if len(toks) < 2 or toks[1].startswith("-"):
        return "❌ 缺少腳本路徑（不支援 `-c` 內聯程式碼）。請把邏輯寫成檔案再報名。"
    script = toks[1]
    if not script.startswith("/"):
        return ("❌ 腳本要用絕對路徑，例如 `/home/ubuntu/.mok/agent/你/jobs/x.py`；"
                "調度器不繼承你的 shell 工作目錄。")
    real = os.path.realpath(script)
    for d in _REG_DENY:
        if real == d or real.startswith(d + "/"):
            return "❌ 此路徑屬系統核心／調度器本身，不可由 register 排程：`%s`" % real
    roots = _reg_roots(kind, chat_id)
    if roots is not None and not any(real == r or real.startswith(r + "/") for r in roots):
        return ("❌ 腳本必須放在你自己的範圍內（%s），收到 `%s`。"
                % ("、".join("`%s`" % r for r in roots), real))
    if not os.path.isfile(real):
        return "❌ 找不到腳本 `%s`。先寫好檔案再報名，否則排程只會每分鐘失敗。" % real
    return None


def _reg_too_frequent(minute_field: str) -> bool:
    """非管理員最密每 5 分鐘一次，防一個任務把機拖死。"""
    f = (minute_field or "").strip()
    if f == "*":
        return True
    m = re.fullmatch(r"\*/(\d+)", f)
    return bool(m and int(m.group(1)) < _REG_MIN_INTERVAL)


def _reg_quota(kind, tenant, owner):
    """回 (已用, 上限)；上限 0 代表不限。"""
    limit = 0 if kind == "admin" else _REG_QUOTA.get(kind, _REG_QUOTA["member"])
    if not limit:
        return 0, 0
    lib = _sched()
    if not lib:
        return 0, limit
    try:
        conn = lib["store"].init(lib["store"].connect())
        jobs = lib["store"].list_jobs(conn, include_archived=True)
    except Exception as e:
        logging.warning("[cron_tool] 配額查詢失敗：%s", e)
        return 0, limit
    used = sum(1 for j in jobs
               if j["tenant"] == tenant and j["owner"] == owner and not j["archived"])
    return used, limit


def _register_job(cron_line: str, chat_id=None, agent_config=None):
    """register：驗證 → 配額 → 報名中央調度器。回 (True/False, 訊息)。"""
    cron_line = (cron_line or "").strip()
    parts = cron_line.split(None, 5)
    if len(parts) < 6 or parts[0].startswith("@"):
        return False, ("❌ 格式應為「分 時 日 月 週 指令」，例如 "
                       "`0 4 * * * python3 /home/ubuntu/.mok/agent/你/jobs/x.py`"
                       "（`@reboot` 這類開機任務不走 register）。")
    kind, tenant, owner = _reg_kind(chat_id, agent_config)
    if kind != "admin" and _reg_too_frequent(parts[0]):
        return False, ("❌ 非管理員最密每 %d 分鐘一次（你給的是 `%s`）。"
                       "要近乎即時就改成常駐腳本，不要靠排程空轉。"
                       % (_REG_MIN_INTERVAL, parts[0]))
    why = _reg_guard(parts[5], kind, chat_id)
    if why:
        return False, why
    used, limit = _reg_quota(kind, tenant, owner)
    if limit and used >= limit:
        return False, ("⚠️ `%s` 已有 %d 個定時任務，達到上限 %d。"
                       "先 `delete` 不用的，或把多步流程合併成一支腳本。"
                       % (owner, used, limit))
    res = _sched_add(cron_line, chat_id, agent_config)
    if res is None:
        return False, "❌ 中央調度器暫時不可用，已拒絕（不會退回系統 crontab）。"
    ok, msg = res
    if ok:
        msg += "\n   ✅ 免確認、即時生效；每分鐘由心跳接手。"
        msg += ("（配額 %d/%d）" % (used + 1, limit)) if limit else ""
    return ok, msg


def _sched_delete(key, chat_id=None, agent_config=None):
    """刪除調度任務（軟刪除，可回溯）。key＝任務名；數字交回 crontab 行號處理"""
    lib = _sched()
    if not lib:
        return None
    name = str(key or "").strip()
    if not name or name.isdigit():
        return None
    try:
        conn = lib["store"].init(lib["store"].connect())
        job = lib["store"].get_job(conn, name)
        if not job or job["archived"]:
            return False, "❌ 中央調度器找不到任務：`%s`" % name
        if not is_admin(chat_id, agent_config) \
                and job["tenant"] != _sched_identity(chat_id, agent_config)[0]:
            return False, "❌ 無權移除他人的調度任務：`%s`" % name
        lib["store"].soft_delete(conn, name)
    except Exception as e:
        logging.warning("[cron_tool] 調度器移除失敗：%s", e)
        return None
    return True, "✅ 已由中央調度器移除（封存保留紀錄，可回溯）：`%s`" % name


def _execute_cron_add(cron_line: str, chat_id: str = None, agent_config: dict = None) -> tuple:
    """實際執行新增 cron 任務：先報名中央調度器，失敗才寫系統 crontab"""
    routed = _sched_add(cron_line, chat_id, agent_config)
    if routed is not None:
        return routed
    current = _get_current_crontab()
    # 檢查是否已存在完全相同的指令（避免重複）
    for line in current:
        if line.strip() == cron_line.strip():
            return False, f"⚠️ 該任務已存在：\n{cron_line}"
    current.append(cron_line)
    success, err = _write_crontab(current)
    if success:
        return True, f"✅ Cron 任務已新增：\n{cron_line}"
    else:
        return False, f"❌ 新增失敗：{err}"

def _execute_cron_delete(key, chat_id: str = None, agent_config: dict = None) -> tuple:
    """實際執行刪除：先查中央調度器（任務名）；純數字才當系統 crontab 行號"""
    routed = _sched_delete(key, chat_id, agent_config)
    if routed is not None:
        return routed
    try:
        line_number = int(str(key).strip())
    except Exception:
        return False, "❌ 請提供中央調度器的任務名，或系統 crontab 的行號。"
    current = _get_current_crontab()
    if line_number < 1 or line_number > len(current):
        return False, f"❌ 編號 {line_number} 超出範圍（共有 {len(current)} 行）"
    # 檢查該行是否為註解或空白（不應該刪除）
    if not current[line_number-1].strip() or current[line_number-1].strip().startswith('#'):
        return False, f"❌ 編號 {line_number} 是註解或空白行，無法刪除。"
    # 雞生蛋自我保護：調度器心跳／自癒／復活三條永不經此刪除（2026-11-30 衍）
    if _SCHED_VITAL.search(current[line_number-1]):
        return False, "❌ 此行為調度器心跳／自癒／復活關鍵線，不可由 /cron delete 移除。"
    deleted_line = current[line_number-1]
    del current[line_number-1]
    success, err = _write_crontab(current)
    if success:
        return True, f"✅ 已刪除任務：\n{deleted_line}"
    else:
        return False, f"❌ 刪除失敗：{err}"

# ------------------ 命令處理入口 ------------------

async def handle_cron(args, chat_id: str = None, agent_config: dict = None):
    """處理 /cron 命令"""
    if agent_config is None:
        import mokagi
        agent_config = mokagi._agent_config

    if args is None:
        args = ""
    
    # 支援字典參數（來自 LLM 工具調用）
    if isinstance(args, dict):
        action = args.get("action", "").lower()
        rest = args.get("args", "")
    else:
        args = args.strip()
        if not args:
            return (
                "⏰ **定時任務登記台**（全機只有一條心跳，不改系統 crontab）\n"
                "可用指令：\n"
                "  `/cron register \"排程 指令\"` – 報名調度器（免確認、即時生效）\n"
                "  `/cron list`                   – 看自己租戶的任務與下次時間\n"
                "  `/cron delete 任務名`          – 移除任務（軟刪除，需確認）\n"
                "  `/cron log [行數]`             – 查看執行日誌\n"
                "\n範例：\n"
                "  `/cron register \"0 8 * * * python3 /home/ubuntu/.mok/agent/你/jobs/x.py\"`\n"
                "  `/cron delete cron_x.py__a1b2c3`"
            )
        parts = args.split(maxsplit=1)
        action = parts[0].lower()
        rest = parts[1] if len(parts) > 1 else ""

    # ----- list -----
    if action == "list":
        sched_jobs = _sched_jobs(chat_id, agent_config)
        result = _sched_list_text(sched_jobs)
        lines = _get_current_crontab()
        tasks = _parse_cron_lines(lines) if lines else []
        if not tasks:
            return result or "📭 目前沒有任何 cron 任務。"

        # 🕐 2026-10-19：明示系統時區，並逐條換算顯示時區（純顯示，不改排程）
        sys_tz = _get_system_tz_name()
        sys_off = _fmt_offset(_tz_offset_hours(sys_tz))
        tgt_off = _fmt_offset(_tz_offset_hours(CRON_DISPLAY_TZ))
        result += "📋 **系統 crontab 剩餘 %d 條**（心跳／自癒／開機類；唔經調度器）\n\n" % len(tasks)
        result += "🌐 系統時區：`%s`（UTC%s）— 排程 5 個時間欄位一律以此解析\n" % (sys_tz, sys_off)
        result += "🕐 每條另附 `%s`（UTC%s）換算。**寫排程時要寫系統時區，不是香港時間**：\n" % (CRON_DISPLAY_TZ, tgt_off)
        result += "  例：想要 HKT 每天 04:00，要寫 `0 20 * * *`（前一日 20:00 UTC）。\n\n"
        for t in tasks:
            result += "`%s`. `%s` → `%s`\n" % (t['number'], t['schedule'], t['command'])
            hint = _cron_time_hints(t["schedule"])
            if hint.get("ok") and hint.get("local"):
                flag = "（換算後跨日，星期／日期需一併調整）" if hint.get("cross_day") else ""
                result += "    🕐 %s ｜ %s%s\n" % (hint["local"], hint["utc"], flag)
            # 附上人類可讀說明（若該指令命中 CRON_TASK_DESCRIPTIONS）
            desc = _get_cron_description(t["command"])
            if desc:
                result += desc
        return result

    # ----- register (免確認) -----
    elif action == "register":
        if not rest:
            return ("❌ 請提供「分 時 日 月 週 指令」。例：\n"
                    "`/cron register \"0 4 * * * python3 /home/ubuntu/.mok/agent/你/jobs/x.py\"`")
        ok, msg = _register_job(rest, chat_id, agent_config)
        if not ok:
            return msg
        _desc = _get_cron_description(rest)
        return msg + (("\n\n📖 任務說明：\n" + _desc) if _desc else "")

    # ----- add (需確認) -----
    elif action == "add":
        if not rest:
            return "❌ 請提供完整的 cron 指令。範例：`/cron add \"0 8 * * * /path/to/script.sh\"`"
        # 簡單驗證格式（至少 6 個欄位）
        parts = rest.strip().split()
        if len(parts) < 6:
            return "❌ 無效的 cron 格式。請提供完整的 5 個時間欄位 + 指令。"
        # === 🔒 核心自我保護：cron 指令不得重啟/停止 mokagi 服務 ===
        import re as _re
        if _re.search(
            r"(pm2[ ]+(restart|reload|stop|delete|kill|start|resurrect|save|dump)"
            r"|restart.{0,20}mok_|mok_.{0,20}restart"
            r"|systemctl[ ]+(restart|stop).{0,20}(mok|ollama)"
            r"|pkill.{0,20}(mok_|python)"
            r"|kill.{0,20}(mok_|launcher))", rest, _re.I):
            return "❌ 此 cron 指令涉及重啟/停止 mokagi 服務，已被核心自我保護攔截，拒絕新增。"
        # 檢查是否為管理員
        if not is_admin(chat_id, agent_config):
            return "❌ 只有管理員可以新增 cron 任務。"
        # 產生確認碼
        token = generate_token(chat_id, "add", rest)
        _confirm.register(token, "cron", "cron_add", rest, chat_id)
        warning = ("⚠️ **新增 Cron 任務**（會排入中央調度器，由唯一一條心跳執行）\n`"
                   + rest + "`")
        _desc = _get_cron_description(rest)
        if _desc:
            warning += "\n\n📖 任務說明：\n" + _desc
        return _cron_confirm_warning(warning, token)

    # ----- delete (需確認) -----
    elif action == "delete":
        key = (rest or "").strip()
        if not key:
            return "❌ 請提供要刪除的任務名（中央調度器）或行號（系統 crontab）。"
        if key.isdigit():
            # 系統 crontab：行號，只有管理員可動
            if not is_admin(chat_id, agent_config):
                return "❌ 只有管理員可以改動系統 crontab。"
            line_num = int(key)
            lines = _get_current_crontab()
            if line_num < 1 or line_num > len(lines):
                return f"❌ 編號 {line_num} 超出範圍（共有 {len(lines)} 行）。"
            target_line = lines[line_num-1].strip()
            if not target_line or target_line.startswith('#'):
                return f"❌ 編號 {line_num} 是註解或空白行，無法刪除。"
            if _SCHED_VITAL.search(target_line):
                return "❌ 此行為調度器心跳／自癒／復活關鍵線，不可由 /cron delete 移除。"
        else:
            # 中央調度器：任務名（會員只能動自己 tenant 的，執行時再驗一次）
            job = next((j for j in _sched_jobs(chat_id, agent_config) if j["name"] == key), None)
            if not job:
                return f"❌ 中央調度器找不到任務：`{key}`（用 `/cron list` 看清單）"
            target_line = "%s ｜ `%s` → `%s`" % (job["name"], job["schedule"], job["command"])
        # 產生確認碼
        token = generate_token(chat_id, "delete", rest)
        _confirm.register(token, "cron", "cron_delete", rest, chat_id)
        warning = "⚠️ **刪除 Cron 任務**\n`" + target_line + "`"
        _desc = _get_cron_description(target_line)
        if _desc:
            warning += "\n\n📖 任務說明：\n" + _desc
        return _cron_confirm_warning(warning, token)

    # ----- log -----
    elif action == "log":
        lines_count = rest.strip() if rest.strip().isdigit() else "20"
        try:
            # 讀取系統 cron 日誌（Debian/Ubuntu 通常在此）
            cmd = f"grep CRON /var/log/syslog | tail -n {lines_count}"
            result = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=10)
            if result.stdout:
                return f"📋 **最近 {lines_count} 行 Cron 日誌**\n```\n{result.stdout.strip()}\n```"
            else:
                # 若無日誌，可能權限不足或日誌在其他位置
                return "⚠️ 無法讀取 cron 日誌（可能需要 sudo 權限，或檢查 /var/log/syslog）。"
        except Exception as e:
            return f"❌ 讀取日誌失敗：{e}"

    else:
        return f"❌ 未知動作：{action}。支援：list, register, delete, log, add"

# ------------------ 自然化函數 ------------------

async def naturalize_cron_result(user_text: str, raw_result: str, ollama_api: str, model_name: str, temp_msg=None, context=None, agent_config=None) -> str:
    """自然化結果（可選，簡單回傳原樣）"""
    return raw_result

# ------------------ 與 admin 整合（支援 /admin confirm） ------------------
# 注意：admin.py 中的 confirm_command 需要能處理 cron 的確認。
# 由於 admin.py 的 confirm_command 只認識 ollama_rm, pip_install, shell_exec, autofix_exec，
# 我們需要在 admin.py 中擴充，或讓 cron 使用自己的確認機制。
# 為了簡單，此處我們讓 cron 使用自己的 /cron confirm 機制，但為了與 admin 統一，
# 我們可以修改 admin.py 讓它知道 cron 的 token。
# 不過更方便的做法：讓 cron 的 confirm 也用 /admin confirm，所以需要在 admin.py 的 confirm_command 中加入 cron 的處理。
# 或者，我們讓 cron 直接使用 /cron confirm <token> 獨立的確認路徑。
# 為求簡單且相容現有 admin，我在此提供一個非同步確認函數給 admin 呼叫。

# 在 admin.py 中，可以在 confirm_command 中加入：
# elif cmd_type == "cron_add":
#     from tools.cron_tool import confirm_cron_command
#     return await confirm_cron_command(chat_id, args, agent_config)
# elif cmd_type == "cron_delete":
#     from tools.cron_tool import confirm_cron_command
#     return await confirm_cron_command(chat_id, args, agent_config)

# 但為了完全獨立且不修改 admin.py，此工具將使用獨立的 /cron confirm 指令。
# 不過，為了讓主人方便，我建議還是沿用 /admin confirm 的統一入口。

# 因此，我在這裡提供一個讓 admin.py 能導入的函數。
# 並在工具說明中提醒使用者，需在 admin.py 中新增兩行。