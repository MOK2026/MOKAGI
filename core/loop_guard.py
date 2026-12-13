# -*- coding: utf-8 -*-
"""loop_guard.py — 工具迴圈保護（P0/P1）

提供給 mokagi.py 的工具迴圈使用，目的：避免「超長工具迴圈」因逾時/斷線而沒有收尾。

可由 agent 設定（~/.mok/.<agent>、~/.mok/.mokagi）開關：
  MOK_loop_deadline        秒；預設 1200。>0 時，單一任務迴圈總時長超過此值即自動收尾；<0 明示關閉。
  MOK_loop_checkpoint      1/0；預設 1。是否每一輪都寫入 pending checkpoint。
  MOK_tool_fail_threshold  整數；預設 50。同一工具連續失敗達此次數即熔斷停手。
  MOK_tool_timeout         秒；預設 180。>0 時單一工具呼叫最長等待；<0 明示關閉。
                           逐工具可用 MOK_tool_timeout_<工具名> 或 TOOL_TIMEOUT_OVERRIDE 覆寫。

[稚|2026-10-31|A] 為何改預設值：
  舊預設 0 ＝「完全冇護欄」，而 ~/.mok/.mokagi 從來冇寫過這兩項，於是 2026-10-31 14:37
  一個回合卡死在工具內部 14 分鐘，前端永遠停在「進行中」，同一 agent 之後每一句都排隊。
  「未設定」不等於「關閉」：未設定走安全預設，要關必須明示負數；寫 0 亦視同預設。

本模組只依賴標準庫，可獨立載入與測試。
"""
import json
import time

# [稚|2026-10-31|A] 舊值 0 / 0.0 = 完全冇上限，實測會令一回合永久「進行中」，故改安全預設。
DEFAULT_DEADLINE = 1200.0          # 20 分鐘
DEFAULT_FAIL_THRESHOLD = 50
DEFAULT_TOOL_TIMEOUT = 180.0       # 3 分鐘

# [稚|2026-10-31|A] 逐工具逾時覆寫（秒）：長跑／重工類放寬，其餘食預設。
# 匹配用「正規化後互相包含」，避免 admin_exec / exec 這類前綴差異漏掉。
TOOL_TIMEOUT_OVERRIDE = {
    "money_video": 1800,
    "money": 1800,
    "backup": 1800,
    "admin": 900,
    "comic": 900,
    "mpt_llm": 900,
    "instagram": 600,
    "linkedin": 600,
    "facebook": 600,
    "graphify": 600,
    "skill_index": 600,
    "code_index": 300,
    "exec": 600,
    "pip": 600,
    "browser": 600,
    "gui_agent": 600,
    "stt": 600,
    "tts": 120,
    "web_fetch": 120,
    "web_search": 120,
    "vision": 180,
}


def _norm_tool(name):
    return "".join(ch for ch in str(name or "").lower() if ch.isalnum())


def _num(raw, default):
    # 未設定／空白／0 -> 安全預設；負數 -> 0（明示關閉）；其餘照值。
    # 關鍵：舊版把「未設定」與「設 0」一律當成 0，護欄靜靜失效；本版兩者都回預設。
    if raw is None:
        return float(default)
    s = str(raw).strip()
    if not s:
        return float(default)
    v = float(s)
    if v < 0:
        return 0.0
    if v == 0:
        return float(default)
    return v


def get_tool_timeout_for(cfg, tool_name=None):
    # 取「這個工具」的逾時秒數；回 0 代表明示不設上限。
    base = get_tool_timeout(cfg)
    n = _norm_tool(tool_name)
    if not n:
        return base
    try:
        env_key = "MOK_tool_timeout_" + n
        if os.environ.get(env_key):
            v = float(os.environ[env_key])
            return v if v > 0 else 0.0
        cfg_key = "MOK_tool_timeout_" + str(tool_name)
        raw = (cfg or {}).get(cfg_key)
        if raw not in (None, ""):
            v = float(raw)
            return v if v > 0 else 0.0
    except Exception:
        pass
    best_len, best_val = -1, None
    for _k, _v in TOOL_TIMEOUT_OVERRIDE.items():
        nk = _norm_tool(_k)
        if nk and (nk == n or nk in n or n in nk) and len(nk) > best_len:
            best_len, best_val = len(nk), _v
    return float(best_val) if best_val is not None else base


def get_loop_deadline(cfg):
    try:
        return _num((cfg or {}).get("MOK_loop_deadline"), DEFAULT_DEADLINE)
    except Exception:
        return DEFAULT_DEADLINE


def get_tool_fail_threshold(cfg):
    try:
        v = int((cfg or {}).get("MOK_tool_fail_threshold", DEFAULT_FAIL_THRESHOLD))
        return v if v > 0 else DEFAULT_FAIL_THRESHOLD
    except Exception:
        return DEFAULT_FAIL_THRESHOLD


def get_tool_timeout(cfg):
    try:
        return _num((cfg or {}).get("MOK_tool_timeout"), DEFAULT_TOOL_TIMEOUT)
    except Exception:
        return float(DEFAULT_TOOL_TIMEOUT)


def checkpoint_enabled(cfg):
    try:
        return str((cfg or {}).get("MOK_loop_checkpoint", "1")) != "0"
    except Exception:
        return True


_FAIL_KWS = (
    "命令執行超時", "工具執行超時", "執行超時", "超時",
    "timed out", "timeout",
    "traceback (most recent call last)",
)
_FAIL_MARKS = (
    '"success": false', '"success":false', "'success': false", "'success':false",
    '"ok": false', '"status": "error"',
)


def is_failure(result):
    """粗略判斷工具結果是否屬於失敗（逾時 / 例外 / success=false）。"""
    try:
        if isinstance(result, str):
            s = result
        else:
            try:
                s = json.dumps(result, ensure_ascii=False)
            except Exception:
                s = str(result)
    except Exception:
        s = str(result)
    low = (s or "").lower()
    if not low:
        return False
    for kw in _FAIL_KWS:
        if kw.lower() in low:
            return True
    for mk in _FAIL_MARKS:
        if mk in low:
            return True
    return False


def build_pause_report(reason, iteration, max_iterations, code, platform=None):
    """收尾訊息。

    [靜|2026-11-29|額度引導] 主人指出：額度用盡時只叫用戶「回覆繼續」，回繼續一樣卡，
    訪客亦唔知下一步要登入定充值 → 額度類收尾改成明確引導＋一鍵按鈕。
    只有 web 平台才輸出 [[行動]]（Telegram 不解析此標記，避免把原始符號顯示給用戶）。
    非額度類（逾時／熔斷／工具失敗）維持原文，行為零改變。
    """
    _head = (
        "⏳ 已自動收尾並保存進度（%s）。\n"
        "· 進度：第 %d/%d 輪\n"
        "· 繼續碼：`%s`\n"
        % (reason, int(iteration) + 1, int(max_iterations), code)
    )
    _r = str(reason or "")
    _is_quota = ("額度" in _r) or ("上限" in _r) or ("quota" in _r.lower())
    if not _is_quota:
        return _head + "直接回覆「繼續」即可從上次進度接續；或叫我針對卡住的步驟換個做法。"
    _tail = ("👉 下一步：登入會員或充值後即可繼續使用。\n"
             "（進度已保存；登入後如未能自動接續，直接再講一次要做嘅事即可。）")
    if str(platform or "").strip().lower() == "web":
        _tail += "\n\n[[行動]]\n1. 🔑 登入／充值 => panel:auth\n[[/行動]]"
    return _head + _tail


# [稚|2026-11-05|L1/L3] 空轉自愈與暫停自動續跑（主人 2026-11-05 批准）
#   MOK_loop_selfheal_limit    預設 1：同一回合內空轉熔斷先自愈幾次（0=關閉，仍會直接收尾）
#   MOK_loop_autoresume_limit  預設 2：暫停後自動續跑幾次（0=關閉，回復舊行為）
def get_selfheal_limit(cfg):
    try:
        v = int(float(str((cfg or {}).get("MOK_loop_selfheal_limit", 1)).strip()))
        return v if v >= 0 else 0
    except Exception:
        return 1


def get_autoresume_limit(cfg):
    try:
        v = int(float(str((cfg or {}).get("MOK_loop_autoresume_limit", 2)).strip()))
        return v if v >= 0 else 0
    except Exception:
        return 2
