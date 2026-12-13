# -*- coding: utf-8 -*-
"""
插話補丁 (interject_patch)
------------------------------------------------------------
讓 MOKAGI 網頁介面能像 VS Code / DeepSeek 的 AI 那樣：
「AI 工作中時，輸入框仍可正常輸入並送出；送出的訊息會被併入
 當前的工作輪當作額外參考，繼續原本的工作。」
且【不直接修改 mokagi.py】。

原理
----
mokagi.process_message 的工具循環長這樣：
    messages = [system, user]
    for iteration in range(max_iterations):
        stream_gen = await call_llm(messages=messages, ...)
        ...
        messages.append(assistant_msg)
        ...（有 tool_calls 就繼續下一輪）

messages 是「同一個 list 物件」，以參照傳給 call_llm。
本補丁用 monkey-patch 包住 mokagi.call_llm：每次 LLM 呼叫前，
先檢查該 agent 的「插話佇列」，把使用者中途送出的訊息 append 進
messages，於是【下一輪】LLM 就會把這些補充當成最新使用者指示來參考，
自然地繼續原本工作 —— 不需重新發送、不重複計費、不打斷當前輪。

Flask 路由
----------
  POST api 路徑 chat 插話端點   body: {"agent","message","user_id"}
       - 該 agent 正在工作 → 排入插話佇列，回 {"ok":true,"mode":"injected","pending":n}
       - 沒有在跑       → 回 {"ok":true,"mode":"new"}（前端改走正常啟動端點）
  GET  api 路徑 chat 插話狀態端點?agent=...
       - 回傳待消費插話數與累計已注入次數

安全
----
  - 全程例外保護，載入或呼叫失敗都不影響原本功能。
  - 插話佇列有上限（_MAX_QUEUE）與 TTL，避免無限累積。
  - 單次 LLM 呼叫最多注入 _MAX_INJECT_PER_CALL 則，避免一次塞爆。
"""
import time
import threading

_LOCK = threading.Lock()
_QUEUE = {}        # {"tenant|agent": [ {"text":..., "ts":..., "id":..., "user_id":...} ]}
_CONSUMED = {}     # {"tenant|agent": int} 累計已注入則數（統計）
_MAX_QUEUE = 20
_TTL_SEC = 1800  # [稚|2026-11-17] 原 600s：插話若因本輪卡死未被消費，10 分鐘就人間蒸發；放寬至 30 分鐘，讓下一輪仍可注入
_MAX_INJECT_PER_CALL = 5


def _norm(a):
    return a or ""


def _key(agent, tenant=""):
    """20260929（凜）：插話佇列改以「tenant|agent」為鍵，避免不同會員的插話互相注入。"""
    return f"{_norm(tenant)}|{_norm(agent)}"


def _prune_locked(agent):
    """清掉過期插話（需在持有 _LOCK 時呼叫）。"""
    now = time.time()
    q = _QUEUE.get(agent)
    if not q:
        return
    if not isinstance(q, list):
        _QUEUE.pop(agent, None)
        return
    keep = [it for it in q if isinstance(it, dict) and (now - it.get("ts", now)) <= _TTL_SEC]
    # [稚|2026-11-17] 過期丟棄必須留痕：原本靜默刪除，主人以為插話已送到，實際人間蒸發。
    _dropped = len(q) - len(keep)
    if _dropped > 0:
        try:
            _sample = ""
            for _it in q:
                if not isinstance(_it, dict) or (_it not in keep):
                    _sample = str(_it.get("text", ""))[:40] if isinstance(_it, dict) else ""
                    break
            print("[interject_patch] ⚠️ 插話過期被丟棄 %d 條（TTL %ds 內無人消費）key=%s text=%s"
                  % (_dropped, _TTL_SEC, agent, _sample))
        except Exception:
            pass
    if keep:
        _QUEUE[agent] = keep
    else:
        _QUEUE.pop(agent, None)


def enqueue(agent, text, user_id=""):
    """把一則插話排入佇列，回傳目前待消費數量。佇列以 (user_id, agent) 隔離。"""
    a = _key(agent, user_id)
    t = (text or "").strip()
    if not t:
        return 0
    with _LOCK:
        _prune_locked(a)
        q = _QUEUE.setdefault(a, [])
        q.append({"text": t, "ts": time.time(),
                  "id": int(time.time() * 1000), "user_id": user_id or ""})
        if len(q) > _MAX_QUEUE:
            del q[:len(q) - _MAX_QUEUE]
        return len(q)


def peek_count(agent, tenant=""):
    a = _key(agent, tenant)
    with _LOCK:
        _prune_locked(a)
        return len(_QUEUE.get(a, []))


def drain(agent, tenant="", limit=_MAX_INJECT_PER_CALL):
    """取出並移除最多 limit 則插話（僅限自己的 tenant），回傳文字列表。"""
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = _MAX_INJECT_PER_CALL
    a = _key(agent, tenant)
    with _LOCK:
        _prune_locked(a)
        q = _QUEUE.get(a)
        if not q:
            return []
        take = q[:limit]
        rest = q[limit:]
        if rest:
            _QUEUE[a] = rest
        else:
            _QUEUE.pop(a, None)
        _CONSUMED[a] = _CONSUMED.get(a, 0) + len(take)
    return [it.get("text", "") for it in take]


def pop_leftover(agent, tenant=""):
    """取出該 (tenant, agent) 全部殘留插話（用於本輪結束後自動續開一輪）。"""
    a = _key(agent, tenant)
    with _LOCK:
        _prune_locked(a)
        q = _QUEUE.pop(a, None) or []
    return [it.get("text", "") for it in q]


def has_pending(agent, tenant=""):
    return peek_count(agent, tenant) > 0


def _agent_of(agent_config):
    try:
        if isinstance(agent_config, dict):
            return agent_config.get("MOK_AGENT_NAME") or ""
    except Exception:
        pass
    return ""


def _inject_into_messages(messages, agent, tenant=""):
    """把插話 append 進 messages（role=user），回傳實際注入的文字列表。
    20260929（凜）：只注入「自己 tenant」的插話，杜絕跨會員注入到別人的工作輪。"""
    if not agent or not isinstance(messages, list):
        return []
    texts = drain(agent, tenant)
    for t in texts:
        try:
            messages.append({
                "role": "user",
                "content": ("【主人中途補充，請納入參考並繼續原本的工作；"
                            "已完成的部分不要重做】\n" + t),
            })
        except Exception:
            pass
    return texts


_INSTALLED = [False]


def install_call_llm_hook():
    """monkey-patch mokagi.call_llm：每次呼叫前把插話 append 進 messages。"""
    if _INSTALLED[0]:
        return True
    try:
        import mokagi
        orig = getattr(mokagi, "call_llm", None)
        if orig is None:
            print("[interject_patch] mokagi.call_llm 不存在，略過 hook")
            _INSTALLED[0] = True
            return False
        if getattr(orig, "_interject_wrapped", False):
            _INSTALLED[0] = True
            return True

        async def wrapped(*args, **kwargs):
            try:
                msgs = kwargs.get("messages")
                if msgs is None and len(args) >= 6:
                    # call_llm(prompt,user_id,system_prompt,stream,tools_def,messages,...)
                    msgs = args[5]
                agent = _agent_of(kwargs.get("agent_config"))
                if not agent:
                    agent = _agent_of(getattr(mokagi, "_agent_config", None))
                # 20260929（凜）：call_llm 的 user_id 即本次對話的 tenant，用它隔離插話。
                _tenant = kwargs.get("user_id")
                if _tenant is None and len(args) >= 2:
                    _tenant = args[1]
                if not isinstance(_tenant, str):
                    _tenant = ""
                if agent and isinstance(msgs, list):
                    injected = _inject_into_messages(msgs, agent, _tenant)
                    if injected:
                        print("[interject_patch] injected %d msg(s) into agent=%s"
                              % (len(injected), agent))
            except Exception as _e:
                import traceback as _tb
                print("[interject_patch] hook error:", repr(_e))
                print("[interject_patch] traceback:\n" + _tb.format_exc())
            return await orig(*args, **kwargs)

        wrapped._interject_wrapped = True
        mokagi.call_llm = wrapped
        _INSTALLED[0] = True
        print("[interject_patch] mokagi.call_llm hooked")
        return True
    except Exception as e:
        print("[interject_patch] install_call_llm_hook failed:", e)
        return False


def register_routes(app, is_running_fn=None, resolve_tenant_fn=None):
    """把插話端點註冊到 Flask app。
    is_running_fn(agent)->bool 判斷是否工作中；
    resolve_tenant_fn(data)->str 由伺服器端解析 tenant（避免前端偽造 user_id）。
    """
    from flask import request, jsonify

    def _running(a):
        try:
            return bool(is_running_fn(a)) if callable(is_running_fn) else False
        except Exception:
            return False

    @app.route("/api/chat/interject", methods=["POST"])
    def _mok_interject():
        data = request.get_json(force=True, silent=True) or {}
        agent = _norm(data.get("agent"))
        msg = (data.get("message") or "").strip()
        # 20260929（凜）：tenant 一律由伺服器端解析（以 session 為準），不再信任前端 body 的 user_id。
        if callable(resolve_tenant_fn):
            try:
                user_id = resolve_tenant_fn(data) or ""
            except Exception:
                user_id = ""
        else:
            user_id = data.get("user_id") or ""
        if not agent or not msg:
            return jsonify({"ok": False, "error": "empty agent or message"}), 400
        if _running(agent):
            n = enqueue(agent, msg, user_id=user_id)
            print("[interject_patch] queued agent=%s pending=%d msg=%s"
                  % (agent, n, msg[:40]))
            return jsonify({"ok": True, "mode": "injected", "pending": n, "active": True})
        return jsonify({"ok": True, "mode": "new", "pending": 0, "active": False})

    @app.route("/api/chat/interject/status", methods=["GET"])
    def _mok_interject_status():
        agent = request.args.get("agent")
        return jsonify({"ok": True,
                        "pending": peek_count(agent),
                        "consumed": _CONSUMED.get(_norm(agent), 0)})

    print("[interject_patch] routes registered: /api/chat/interject")
    return app
