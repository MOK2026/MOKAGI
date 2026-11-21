# -*- coding: utf-8 -*-
"""context_guard.py — 上下文護欄（P0-1 工具輸出截斷 / P0-2 單回合 token 預算）

設計原則（對齊 MOKAGI 設計守則）：
- 只依賴標準庫（mok_token 可選），可獨立載入與測試。
- 由 agent_config 控制；預設「乾跑（dry）」——只記錄、不改任何內容、不中斷任務。
- 不寫死任何 agent；所有門檻皆可由設定覆寫。
- 記錄檔 append-only，落於 ~/.mok/.memory/context_guard.jsonl（多 agent 共用）。

可設定（~/.mok/.<agent> 或 ~/.mok/.mokagi）：
  MOK_ctx_mode         dry（預設）| on | off
  MOK_ctx_tool_limit   工具輸出字元上限，預設 8000
  MOK_ctx_tool_head    截斷時保留頭部字元，預設 3000
  MOK_ctx_tool_tail    截斷時保留尾部字元，預設 2000
  MOK_ctx_turn_budget  單次上下文 token 預算，預設 400000（<=0 關閉）
  MOK_ctx_turn_mode    回合護欄獨立開關 dry（預設）| on | off
                       ← 與截斷用的 MOK_ctx_mode 解耦：MOK_ctx_mode 只管截斷，
                         MOK_ctx_turn_mode 只管 400k／軟 300 萬／硬 1200 萬 的暫停決策
  MOK_ctx_turn_admin_exempt  admin 身分豁免回合護欄，1（預設）| 0
  MOK_ctx_exempt_tools 逗號分隔；額外豁免（永不截斷）的工具名
  MOK_ctx_dump_dir     完整原文落地目錄，預設 ~/.mok/.ctx_dumps

事件記錄（每行一筆 JSON）：
  ts, event, mode, action, agent, user, tool, raw_chars, est_tokens, limit, iteration, dump
"""
import os
import json
import time

MODE_DRY = "dry"
MODE_ON = "on"
MODE_OFF = "off"

DEFAULT_TOOL_LIMIT = 8000
DEFAULT_TOOL_HEAD = 3000
DEFAULT_TOOL_TAIL = 2000
DEFAULT_TURN_BUDGET = 400000
DEFAULT_TURN_SOFT_POINTS = 3000000
DEFAULT_TURN_HARD_POINTS = 12000000

# 預設豁免（已知小輸出工具；即使超標亦不需截斷處理，避免無謂掃描）
DEFAULT_EXEMPT = (
    "tts", "admin_mode", "admin_set_model", "admin_ollama_rm",
    "linkedin", "instagram", "facebook", "cron", "memory", "task", "job",
)

def _log_path():
    # [稚|2026-10-30|D2修正] 記錄檔路徑可用 MOK_ctx_log 覆寫；測試必須指向臨時檔，
    # 否則 import 真模組會把假數據寫入生產日誌（orangetree 13,000,000 誤報即此因）。
    # 未設變數時與過去行為完全一致。
    return os.path.expanduser(os.environ.get("MOK_ctx_log") or "~/.mok/.memory/context_guard.jsonl")


LOG_PATH = _log_path()

_TOKEN_FN = None


def _rough_tokens(text):
    """無 tiktoken 時的粗略估算：ASCII 約 4 字元/token，非 ASCII（中日韓）約 1.5 字元/token。"""
    if not text:
        return 0
    try:
        non_ascii = len(text) - len(text.encode("ascii", "ignore"))
    except Exception:
        non_ascii = 0
    ascii_n = len(text) - non_ascii
    return int(ascii_n / 4.0 + non_ascii / 1.5)


def _cfg_get(cfg, key, default=None):
    try:
        v = (cfg or {}).get(key)
        return default if v is None else v
    except Exception:
        return default


def mode(cfg):
    m = str(_cfg_get(cfg, "MOK_ctx_mode", MODE_DRY)).strip().lower()
    return m if m in (MODE_DRY, MODE_ON, MODE_OFF) else MODE_DRY


def is_enabled(cfg):
    return mode(cfg) != MODE_OFF


def is_dryrun(cfg):
    return mode(cfg) != MODE_ON


def turn_mode(cfg):
    """[稚|2026-10-30|E5392] 回合預算（D2）獨立開關，與截斷用的 MOK_ctx_mode 完全解耦。

    為何要分離：MOK_ctx_mode=on 的 agent（稚／SEO侍女／ws客服／賺錢王）本是為工具輸出
    截斷而開；若沿用同一開關，新加的 400k 與 1200 萬回合門檻會即場真停，與「先 dry 24h
    觀察」的決策相反。故另立 MOK_ctx_turn_mode，預設 dry＝只記錄、絕不中斷。
    """
    m = str(_cfg_get(cfg, "MOK_ctx_turn_mode", MODE_DRY)).strip().lower()
    return m if m in (MODE_DRY, MODE_ON, MODE_OFF) else MODE_DRY


def is_turn_enabled(cfg):
    return turn_mode(cfg) != MODE_OFF


def is_turn_dryrun(cfg):
    return turn_mode(cfg) != MODE_ON


def _int(cfg, key, default):
    try:
        v = int(float(str(_cfg_get(cfg, key, default)).strip()))
        return v if v > 0 else default
    except Exception:
        return default


def tool_limit(cfg):
    return _int(cfg, "MOK_ctx_tool_limit", DEFAULT_TOOL_LIMIT)


def tool_head(cfg):
    return _int(cfg, "MOK_ctx_tool_head", DEFAULT_TOOL_HEAD)


def tool_tail(cfg):
    return _int(cfg, "MOK_ctx_tool_tail", DEFAULT_TOOL_TAIL)


def turn_budget(cfg):
    try:
        v = int(float(str(_cfg_get(cfg, "MOK_ctx_turn_budget", DEFAULT_TURN_BUDGET)).strip()))
        return v if v > 0 else 0
    except Exception:
        return DEFAULT_TURN_BUDGET


def exempt_tools(cfg):
    raw = str(_cfg_get(cfg, "MOK_ctx_exempt_tools", "") or "")
    extra = [t.strip() for t in raw.split(",") if t.strip()]
    return set(DEFAULT_EXEMPT) | set(extra)


_OWNER_AUTH = None
_OWNER_AUTH_TRIED = False


def _owner_auth():
    """[稚|2026-10-30|E5392] 延遲載入 owner_auth（admin 判定唯一真相）。

    先試正常 import，失敗再按本檔所在目錄用 spec 載入（本檔可能以 exec_module 載入）。
    全部失敗回 None——不影響護欄主流程。
    """
    global _OWNER_AUTH, _OWNER_AUTH_TRIED
    if _OWNER_AUTH_TRIED:
        return _OWNER_AUTH
    _OWNER_AUTH_TRIED = True
    try:
        import owner_auth as _oa
        _OWNER_AUTH = _oa
        return _OWNER_AUTH
    except Exception:
        pass
    try:
        import importlib.util as _ilu
        _p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "owner_auth.py")
        _spec = _ilu.spec_from_file_location("owner_auth", _p)
        _m = _ilu.module_from_spec(_spec)
        _spec.loader.exec_module(_m)
        _OWNER_AUTH = _m
    except Exception:
        _OWNER_AUTH = None
    return _OWNER_AUTH


def is_admin_exempt(cfg, user_id):
    """[稚|2026-10-30|E5392] 回合護欄的 admin 豁免（主人拍板：admin 永久豁免）。

    MOK_ctx_turn_admin_exempt=0 可關閉（預設 1＝開啟）。
    判定失敗一律「不豁免」（fail-closed）：寧可多擋一次，不會漏擋。
    """
    try:
        v = str(_cfg_get(cfg, "MOK_ctx_turn_admin_exempt", "1")).strip().lower()
        if v in ("0", "false", "no", "off"):
            return False
    except Exception:
        pass
    u = str(user_id or "").strip()
    if not u:
        return False
    try:
        _oa = _owner_auth()
        if _oa is None:
            return False
        return bool(_oa.is_admin_identity(u, cfg or {}))
    except Exception:
        return False


def dump_dir(cfg):
    return str(_cfg_get(cfg, "MOK_ctx_dump_dir", "") or os.path.expanduser("~/.mok/.ctx_dumps"))


def _record(event):
    try:
        _lp = _log_path()
        os.makedirs(os.path.dirname(_lp), exist_ok=True)
        with open(_lp, "a", encoding="utf-8") as f:
            f.write(json.dumps(event, ensure_ascii=False) + "\n")
    except Exception:
        pass


def _token_counter():
    global _TOKEN_FN
    if _TOKEN_FN is not None:
        return _TOKEN_FN
    fn = None
    try:
        import importlib.util as _ilu
        p = os.path.join(os.path.expanduser("~"), ".mok", "core", "mok_token.py")
        if os.path.exists(p):
            spec = _ilu.spec_from_file_location("_cg_mok_token", p)
            mod = _ilu.module_from_spec(spec)
            spec.loader.exec_module(mod)
            if hasattr(mod, "count_tokens"):
                fn = mod.count_tokens
    except Exception:
        fn = None
    if fn is None:
        fn = _rough_tokens
    _TOKEN_FN = fn
    return fn


def estimate_tokens(text):
    if not text:
        return 0
    try:
        return int(_token_counter()(text))
    except Exception:
        return len(text) // 4


def estimate_messages_tokens(messages):
    total = 0
    try:
        for m in (messages or []):
            if not isinstance(m, dict):
                continue
            c = m.get("content")
            if isinstance(c, str) and c:
                total += estimate_tokens(c)
            for tc in (m.get("tool_calls") or []):
                try:
                    total += estimate_tokens(
                        json.dumps(tc.get("function", {}).get("arguments", ""), ensure_ascii=False))
                except Exception:
                    pass
    except Exception:
        pass
    return total


def process_tool_output(text, tool_name, cfg, user_id=None, agent_name=None, iteration=None):
    """工具輸出進上下文前的護欄。回傳 (text, info)；info=None 表未觸發。

    - off：原樣回傳
    - dry：原樣回傳，僅記錄 would_truncate
    - on ：超過上限且非豁免 → 留頭尾 + 顯眼標記（並落地全文），回傳截斷後文字
    """
    try:
        if not is_enabled(cfg) or not isinstance(text, str):
            return text, None
        if str(tool_name) in exempt_tools(cfg):
            return text, None
        limit = tool_limit(cfg)
        n = len(text)
        if n <= limit:
            return text, None
        info = {
            "event": "tool_output_over_limit",
            "mode": mode(cfg),
            "agent": agent_name,
            "user": str(user_id) if user_id is not None else None,
            "tool": str(tool_name),
            "raw_chars": n,
            "est_tokens": estimate_tokens(text),
            "limit": limit,
            "iteration": iteration,
        }
        if is_dryrun(cfg):
            info["action"] = "would_truncate"
            _record(dict({"ts": time.time()}, **info))
            return text, info
        head = tool_head(cfg)
        tail = tool_tail(cfg)
        dump_path = None
        try:
            d = dump_dir(cfg)
            os.makedirs(d, exist_ok=True)
            safe_tool = "".join(ch for ch in str(tool_name) if ch.isalnum() or ch in "_-") or "tool"
            fn = "%s_%s_%s.txt" % (time.strftime("%Y%m%d-%H%M%S"), safe_tool, str(int(time.time() * 1000))[-6:])
            dump_path = os.path.join(d, fn)
            with open(dump_path, "w", encoding="utf-8") as f:
                f.write(text)
        except Exception:
            dump_path = None
        omitted = max(n - head - tail, 0)
        marker = ("\n\n…[⚠️ 已截斷 %d 字元，全文見 %s；需要細節請用 read_file / code_index get_chunk 分段讀取，勿一次塞入整份。]…\n\n"
                  % (omitted, dump_path or "(落地失敗)"))
        new_text = text[:head] + marker + text[-tail:]
        info["action"] = "truncated"
        info["dump"] = dump_path
        _record(dict({"ts": time.time()}, **info))
        return new_text, info
    except Exception:
        return text, None


def turn_soft_points(cfg):
    return _int(cfg, "MOK_ctx_turn_soft_points", DEFAULT_TURN_SOFT_POINTS)


def turn_hard_points(cfg):
    return _int(cfg, "MOK_ctx_turn_hard_points", DEFAULT_TURN_HARD_POINTS)


def check_turn_spend(spent_tokens, cfg, user_id=None, agent_name=None, iteration=None):
    """[稚|2026-10-30|D2b] 回合累計預算。

    spent_tokens = 本回合至今「每次呼叫前上下文估算」的累加（約等於實際重送 prompt token 總量）。
    action：ok / warn（過軟門檻，只記錄）/ would_pause（過硬門檻但 dry）/ pause（on，呼叫端應收尾）。
    為何另立：check_turn_budget 量單次快照，擋不到「111 次 x 每次 5 萬」的總量爆表。
    """
    try:
        if not is_turn_enabled(cfg):
            return None
        soft = turn_soft_points(cfg)
        hard = turn_hard_points(cfg)
        try:
            spent = int(spent_tokens or 0)
        except Exception:
            spent = 0
        res = {"spent": spent, "soft": soft, "hard": hard,
               "mode": turn_mode(cfg), "ctx_mode": mode(cfg)}
        if spent <= 0:
            res["action"] = "ok"
            return res
        if hard > 0 and spent >= hard:
            # [稚|2026-10-30|E5392] admin 豁免：只在已撞硬門檻時查身分，避免每輪查 DB
            if is_admin_exempt(cfg, user_id):
                res["action"] = "ok"
                res["admin_exempt"] = True
                _record({"ts": time.time(), "event": "turn_spend_admin_exempt",
                         "mode": turn_mode(cfg), "agent": agent_name,
                         "user": str(user_id) if user_id is not None else None,
                         "spent_tokens": spent, "limit": hard, "soft": soft,
                         "iteration": iteration, "action": "exempt"})
                return res
            res["action"] = "would_pause" if is_turn_dryrun(cfg) else "pause"
            _record({"ts": time.time(), "event": "turn_spend_exceeded", "mode": turn_mode(cfg),
                     "agent": agent_name,
                     "user": str(user_id) if user_id is not None else None,
                     "spent_tokens": spent, "limit": hard, "soft": soft,
                     "iteration": iteration, "action": res["action"]})
        elif soft > 0 and spent >= soft:
            res["action"] = "warn"
            _record({"ts": time.time(), "event": "turn_spend_warn", "mode": turn_mode(cfg),
                     "agent": agent_name,
                     "user": str(user_id) if user_id is not None else None,
                     "spent_tokens": spent, "limit": soft, "hard": hard,
                     "iteration": iteration, "action": "warn"})
        else:
            res["action"] = "ok"
        return res
    except Exception:
        return None


def check_turn_budget(messages, cfg, user_id=None, agent_name=None, iteration=None):
    """每輪呼叫 LLM 前檢查單回合 token 預算。回傳 dict 或 None。

    action：ok / would_pause（乾跑，呼叫端不得中斷）/ pause（on，呼叫端應收尾）
    """
    try:
        if not is_turn_enabled(cfg):
            return None
        budget = turn_budget(cfg)
        if budget <= 0:
            return None
        est = estimate_messages_tokens(messages)
        res = {"over": est > budget, "est_tokens": est, "budget": budget,
               "mode": turn_mode(cfg), "ctx_mode": mode(cfg)}
        if not res["over"]:
            res["action"] = "ok"
            return res
        # [稚|2026-10-30|E5392] admin 豁免：只在已超標要動作時查身分，避免每輪查 DB
        if is_admin_exempt(cfg, user_id):
            res["action"] = "ok"
            res["admin_exempt"] = True
            _record({"ts": time.time(), "event": "turn_budget_admin_exempt",
                     "mode": turn_mode(cfg), "agent": agent_name,
                     "user": str(user_id) if user_id is not None else None,
                     "est_tokens": est, "limit": budget, "iteration": iteration,
                     "action": "exempt"})
            return res
        ev = {
            "event": "turn_budget_exceeded",
            "mode": turn_mode(cfg),
            "agent": agent_name,
            "user": str(user_id) if user_id is not None else None,
            "est_tokens": est,
            "limit": budget,
            "iteration": iteration,
        }
        if is_turn_dryrun(cfg):
            res["action"] = "would_pause"
            _record(dict({"ts": time.time()}, **ev, action="would_pause"))
        else:
            res["action"] = "pause"
            _record(dict({"ts": time.time()}, **ev, action="pause"))
        return res
    except Exception:
        return None
