# ------------------------------------------------------------------------------------ #
# 字典: PLUGIN_INFO
# 用途: 定義搜尋工具與主程式、意圖辨識系統之間的介面。主程式透過它：
#         1. 註冊 Telegram 命令 /search
#         2. 建立自然語言關鍵詞對映 ("搜尋" → /search)
#         3. 提供給 AI 的工具描述 (tool_schema) 以便未來 LLM 自動呼叫
#         4. 指定執行函式 handle_web_search 與結果自然化函式 naturalize_search_result
# 設計:
#   - naturalize_func 指向本模組內的 naturalize_search_result，讓搜尋結果能以自然口語呈現。
#   - tool_schema 遵循 JSON Schema 規範，將來可讓 AI 判斷何時需要搜尋並填入引數。
# ------------------------------------------------------------------------------------ #
PLUGIN_INFO = {
    "command": "/search",
    "icon": "🔍",
    "handler": "handle_web_search",
    "description": "搜索網頁（DuckDuckGo + Tavily），可指定時間範圍(d/w/m/y)，返回標題、摘要和鏈接。",
    "intent_keywords": [
        ("/搜", "/search"),
        ("/查", "/search"),
        ("/找", "/search"),
    ],
    "update": "202608260224_我覺得可以版",
    "naturalize": True,
    "naturalize_func": "naturalize_search_result",

    "tool_schema": {
        "name": "web_search",
        "description": (
            "搜索網頁（DuckDuckGo＋Tavily 雙源合併去重），回傳標題、摘要與連結。\n\n"
            "【何時使用】\n"
            "- 用戶講「搜索／查詢／找一下／有沒有關於…的資訊」。\n"
            "- 需要最新新聞、事實、產品或技術方案等外部資訊。\n"
            "- 用戶要求引用來源或網頁連結。\n\n"
            "【注意】\n"
            "- 回傳的 body 只是摘要；要讀網頁正文改用 web_fetch。\n"
            "- 時間過濾在 DuckDuckGo 較準，Tavily 未必完全準確。\n"
            "- 兩個來源都失敗時回 success=false，應告知用戶並建議換關鍵詞。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "搜索關鍵詞。應清晰、具體，避免過於模糊。若用戶輸入多個詞，直接拼接即可。範例：「香港 天氣 2026-06-15」、「Python asyncio 教學」。"
                },
                "timelimit": {
                    "type": "string",
                    "description": "可選：d=24小時、w=一週、m=一月、y=一年。用戶講「最近／最新／今天」用 d；不確定就省略。",
                    "enum": ["d", "w", "m", "y"]
                }
            },
            "required": ["query"]
        }
    },

}

import logging, html, json, time, os, asyncio, httpx
from typing import Union, Dict, List

from typing import Optional, Dict





















# ------------------------------------------------------------------------------------ #
# 函式: load_agent_config_value
# 用途: 從當前 agent 的配置檔案中讀取指定 key 的值（例如 TAVILY_API_KEY）。
# 設計:
#   利用主程式設定的環境變數 AD_MOK_AGENT_NAME 和 AD_AgiName 找到對應的配置檔。
#   逐行掃描，支援註解 (#) 和簡單的 key=value 格式，不回傳多餘空格。
#   這樣每個工具都能獨立讀取 agent 專屬的設定，無需修改主程式。
# 返回:
#   str: 找到的值；若找不到則回空字串。
# ------------------------------------------------------------------------------------ #
def load_agent_config_value(key: str, agent_config: Optional[Dict] = None) -> str:
    """從當前 agent 的配置檔案中讀取指定 key 的值"""
    if agent_config is None:
        import mokagi
        agent_config = mokagi._agent_config
    return agent_config.get(key, "")
































# ------------------------------------------------------------------------------------ #
# 全域變數: TAVILY_API_KEY
# 用途: 儲存從配置檔讀取的 Tavily API Key，避免每次搜尋都重新讀取。
#       會在 check_search_deps() 中被賦值，並由 _do_search_via_tavily 使用。
# ------------------------------------------------------------------------------------ #
#TAVILY_API_KEY = False



# ------------------------------------------------------------------------------------ #
# ------------------------------------------------------------------------------------ #
# 常數／函式: 共用搜尋 key 真源（方案C，2026-10-07 主人批准）
# 用途: agent 自己 config 冇 TAVILY_API_KEY 時，改讀共用真源檔的 tavily_api_key。
#       fallback 鏈：agent 自有 key → 共用真源 → 環境變數 TAVILY_API_KEY。
#       換 key 只需改該檔（0600）；真源檔 enabled=false 即停用 fallback。
# 影響: 全體 agent 共用（多工並行）。真源檔由 agent 泠 維護：jobs/search_key_pool/
# ------------------------------------------------------------------------------------ #
SEARCH_KEY_POOL_FILE = "/home/ubuntu/.mok/agent/泠/jobs/search_key_pool/config.json"
_shared_key_cache = {"mtime": None, "key": ""}


def load_shared_search_key() -> str:
    """讀取共用搜尋 key 真源（帶 mtime 快取，避免每次搜尋都做 I/O）。"""
    try:
        st = os.stat(SEARCH_KEY_POOL_FILE)
    except OSError:
        return ""
    if _shared_key_cache["mtime"] == st.st_mtime:
        return _shared_key_cache["key"]
    key = ""
    try:
        with open(SEARCH_KEY_POOL_FILE, "r", encoding="utf-8") as f:
            _cfg = json.load(f) or {}
        if _cfg.get("enabled", True) is not False:
            key = str(_cfg.get("tavily_api_key", "") or "").strip()
    except Exception:
        key = ""
    _shared_key_cache.update({"mtime": st.st_mtime, "key": key})
    return key


# 函式: check_search_deps
# 用途: 一次性檢查所有搜尋依賴（Tavily 庫、API Key、DuckDuckGo 庫），
#       若缺少任何一項則返回清晰的安裝指引（附帶複製按鈕），否則返回 None 表示就緒。
# 設計:
#   在 handle_web_search 一開始呼叫，確保搜尋前環境完整。
#   如果檢查失敗，直接回傳錯誤訊息，不執行搜尋，避免後續不明錯誤。
#   同時將讀取到的 API Key 存入全域變數供後續使用。
# 返回:
#   str | None: 若有缺失則回傳錯誤訊息，否則 None。
# ------------------------------------------------------------------------------------ #
def check_search_deps(agent_config: Optional[Dict] = None) -> tuple[str | None, str | None]:
    """檢查搜尋依賴，返回 (error_message, api_key)"""
    missing = []
    if agent_config is None:
        import mokagi
        agent_config = mokagi._agent_config

    try:
        from tavily import TavilyClient
    except ImportError:
        missing.append("tavily-python 未安裝")

    # 方案C fallback 鏈：agent 自有 key → 共用真源 → 環境變數
    api_key = (agent_config.get("TAVILY_API_KEY", "") or "").strip()
    if not api_key:
        api_key = load_shared_search_key()
    if not api_key:
        api_key = (os.environ.get("TAVILY_API_KEY", "") or "").strip()
    # 缺 key 不再列為 fatal：改為降級（只跑 DuckDuckGo），放行邏輯見下方

    try:
        from ddgs import DDGS  # 新版套件（duckduckgo_search 已改名為 ddgs）
    except ImportError:
        try:
            from duckduckgo_search import DDGS
        except ImportError:
            missing.append("ddgs 未安裝")

    # 方案C：任何一個搜尋源可用就放行（缺 Tavily key → api_key 為空 → 只跑 DuckDuckGo）
    _has_tavily = (not any("tavily-python" in _m for _m in missing)) and bool(api_key)
    _has_ddg = not any("ddgs" in _m for _m in missing)
    if _has_tavily or _has_ddg:
        return None, api_key
    if not api_key and not any("Tavily API Key" in _m for _m in missing):
        missing.append("Tavily API Key 未配置")

    msg = "❌ 以下搜尋依賴缺失，請依序處理：\n\n"
    for item in missing:
        if "tavily-python" in item:
            msg += "🔹 安裝 Tavily 庫：\n<pre>/admin pip install tavily-python</pre>\n\n"
        elif "Tavily API Key" in item:
            msg += "🔹 配置 Tavily API Key：\n在配置文件中新增：\n<pre>TAVILY_API_KEY=tvly-你的key</pre>\n\n"
        elif "ddgs" in item or "duckduckgo-search" in item:
            msg += "🔹 安裝 DuckDuckGo 搜尋庫（新版）：\n<pre>/admin pip install ddgs</pre>\n\n"
    msg += "完成後請 /reload 重新載入工具。"
    return msg, None




















# ------------------------------------------------------------------------------------ #
# ------------------------------------------------------------------------------------ #
# P1-A（2026-10-28）Tavily 額度熔斷：與 ds_search 共用同一份狀態檔
#   舊版 web_search 完全沒有冷卻檢查，額度爆表仍被每輪狂打
#   （10-20~10-28 累計 163 次，10-27 13:10 UTC 單分鐘 21 次）。
#   ds_search 早有 6 小時冷卻，但兩邊狀態不互通；此處接入同一份
#   tavily_state.json：任一邊觸發冷卻，另一邊即時跟隨。
#   壞檔一律視為未冷卻，避免狀態檔損毀時把搜尋永久鎖死。
# ------------------------------------------------------------------------------------ #
import re as _re_p1a

_STATE_DIR = os.path.join(os.path.expanduser("~"), ".mok", "agent", "泠",
                          "jobs", "ds_search_tool", "state")
TAVILY_STATE_FILE = os.path.join(_STATE_DIR, "tavily_state.json")
TAVILY_COOLDOWN = int(os.environ.get("DSSEARCH_TAVILY_COOLDOWN", "21600"))


def _tavily_cooldown_left() -> int:
    """回傳剩餘冷卻秒數（0 = 未冷卻）。讀不到或壞檔一律回 0。"""
    try:
        with open(TAVILY_STATE_FILE, "r", encoding="utf-8") as f:
            until = float((json.load(f) or {}).get("blocked_until", 0) or 0)
    except Exception:
        return 0
    return max(0, int(until - time.time()))


def _tavily_mark_blocked(status: int, msg: str) -> None:
    """寫入冷卻狀態（原子寫；多 agent 並行安全）。"""
    try:
        os.makedirs(_STATE_DIR, exist_ok=True)
        tmp = TAVILY_STATE_FILE + ".tmp%d" % os.getpid()
        payload = {"blocked_until": time.time() + TAVILY_COOLDOWN,
                   "status": int(status), "msg": (msg or "")[:200],
                   "at": time.strftime("%Y-%m-%d %H:%M:%S"), "by": "web_search"}
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        os.replace(tmp, TAVILY_STATE_FILE)
    except Exception:
        logging.warning("寫入 Tavily 冷卻狀態失敗", exc_info=True)


def _tavily_error_status(exc: Exception) -> int:
    """從例外辨識 Tavily 額度類錯誤：回傳 HTTP 碼，非額度錯誤回 0。"""
    name = type(exc).__name__
    if "UsageLimit" in name:      # SDK 對 429 專用型別；detail 為空也不會漏判
        return 429
    txt = ("%r %s" % (exc, exc)).lower()
    m = _re_p1a.search(r"(429|432|433)", txt)
    if m:
        return int(m.group(1))
    for kw in ("usage limit", "rate limit", "quota", "too many requests", "exceeded"):
        if kw in txt:
            return 429
    return 0


# 函式: _do_search_via_tavily
# 用途: 使用 Tavily API 執行搜尋，回傳統一的 JSON 結構。
# 設計:
#   從全域變數 TAVILY_API_KEY 初始化 TavilyClient。
#   因為 TavilyClient.search 是同步函式，使用 asyncio.to_thread 以免阻塞事件迴圈。
#   回傳格式與 DuckDuckGo 搜尋一致，便於合併。
# 返回:
#   dict: {"success": bool, "query": ..., "total": ..., "results": [...]}
# ------------------------------------------------------------------------------------ #
async def _do_search_via_tavily(params: dict, api_key: str) -> dict:
    """使用 Tavily API 進行搜尋"""

    # P1-A：熔斷前置檢查（與 ds_search 共用狀態；冷卻中直接跳過、不發請求）
    _left = _tavily_cooldown_left()
    if _left > 0:
        logging.info("Tavily 冷卻中（剩 %d 分鐘），跳過", max(1, _left // 60))
        return {"success": False, "skipped": "tavily_cooldown",
                "error": "skipped:tavily_cooldown(剩 %d 分鐘)" % max(1, _left // 60)}

    from tavily import TavilyClient

    # 初始化 Tavily 客戶端（API Key 從環境變數或配置檔案讀取）
    #TAVILY_API_KEY = os.environ.get("TAVILY_API_KEY", "")
    tavily_client = TavilyClient(api_key=api_key) if api_key else None

    if not tavily_client:
        return {"success": False, "error": "Tavily API Key 未配置，請在環境變數中設定 TAVILY_API_KEY"}

    query = params.get("query", "")
    if not query:
        return {"success": False, "error": "缺少搜尋關鍵詞"}

    # Tavily 深度：basic 較快，advanced 更深入但稍慢
    search_depth = params.get("search_depth", "basic")
    max_results = min(params.get("max_results", 5), 10)

    logging.info(f"Searching via Tavily: {query}, depth: {search_depth}")

    try:
        # TavilyClient.search 是同步的，線上程池中執行以避免阻塞
        response = await asyncio.to_thread(
            tavily_client.search,
            query,
            search_depth=search_depth,
            max_results=max_results
        )

        items = []
        for r in response.get("results", [])[:max_results]:
            items.append({
                "title": r.get("title", ""),
                "body": r.get("content", "")[:200],
                "href": r.get("url", "")
            })

        if not items:
            return {"success": False, "error": "未找到相關結果"}

        return {
            "success": True,
            "query": query,
            "total": len(items),
            "results": items
        }

    except Exception as e:
        logging.exception("Tavily 搜尋失敗")
        _st = _tavily_error_status(e)
        if _st:
            _tavily_mark_blocked(_st, str(e))
            logging.warning("Tavily 額度類錯誤 HTTP %s → 冷卻 %d 分鐘", _st, TAVILY_COOLDOWN // 60)
            return {"success": False, "skipped": "tavily_cooldown",
                    "error": "skipped:tavily_quota(HTTP %s)" % _st}
        return {"success": False, "error": f"搜尋異常: {html.escape(str(e))}"}























# ------------------------------------------------------------------------------------ #
# 函式: _do_search_duckduckgo_async
# 用途: 這是為了不修改太多舊程式碼的方便操作，將同步的 DuckDuckGo 搜尋包裝成非同步，以便與 Tavily 併發執行。
# ------------------------------------------------------------------------------------ #
async def _do_search_duckduckgo_async(params: dict) -> dict:
    """非同步包裝 DuckDuckGo 搜尋，以便併發執行"""
    return await asyncio.to_thread(_do_search_duckduckgo, params)
# ------------------------------------------------------------------------------------ #
# 函式: _do_search_duckduckgo
# 用途: 使用 DuckDuckGo 執行搜尋，支援重試、時間範圍過濾與地區自動判斷。
# 設計:
#   當查詢包含中文時，自動使用香港繁體地區 (hk-tzh) 以提升相關性。
#   如果搜尋結果少於 3 條且有限制時間，會自動放寬時間限制再試一次。
#   遇到 HTTP 202/429 時會指數退避重試，最多重試 3 次。
# 返回:
#   dict: 與 Tavily 相同的標準結構。
# 每個結果的 body 截斷為 200 字符
# ------------------------------------------------------------------------------------ #
def _do_search_duckduckgo(params: dict, max_retries: int = 3) -> dict:
    """
    帶重試機制的搜尋執行器。
    處理 Rate Limit (HTTP 202/429) 和臨時性錯誤 (5xx)。
    2026-09-22：套件已由 duckduckgo_search 改名為 ddgs（新版內建瀏覽器指紋偽裝，
    可繞過 DDG html/lite 端點的 HTTP 202 反爬），優先用 ddgs，找不到才回退舊套件。
    """
    try:
        from ddgs import DDGS
        _ddg_new = True
    except ImportError:
        from duckduckgo_search import DDGS
        _ddg_new = False

    query = params.get("query", "")
    if not query:
        return {"success": False, "error": "缺少搜尋關鍵詞"}

    timelimit = params.get("timelimit")
    time_map = {"d": "d", "w": "w", "m": "m", "y": "y"}
    if timelimit and timelimit not in time_map:
        return {"success": False, "error": f"時間範圍無效（僅支援 d, w, m, y）"}

    tl = time_map.get(timelimit) if timelimit else None

    # 優先使用 params 中的 region，若無則根據查詢智慧判斷
    region = params.get("region", None)
    if not region:
        # 若查詢中包含中文，則預設使用香港地區設定
        if any('\u4e00' <= char <= '\u9fff' for char in query):
            region = 'hk-tzh'  # 香港繁體中文
        else:
            region = 'wt-wt'   # 其他情況保持全球

    def _text(ddgs_obj, kw, reg, tlimit):
        """兼容新舊套件的參數名稱差異（ddgs: query / duckduckgo_search: keywords）。"""
        if _ddg_new:
            return list(ddgs_obj.text(kw, region=reg, timelimit=tlimit, max_results=5))
        return list(ddgs_obj.text(keywords=kw, region=reg, timelimit=tlimit, max_results=5))

    logging.info(f"Web search JSON: {query}, timelimit: {tl}, region: {region}")

    last_error = None
    for attempt in range(max_retries):
        try:
            with DDGS() as ddgs:
                results = _text(ddgs, query, region, tl)
            
            # 搜尋成功，整理結果
            items = []
            for res in results:
                items.append({
                    "title": res.get("title", ""),
                    "body": res.get("body", "")[:200],
                    "href": res.get("href", "")
                })
                
            # 如果結果太少，可能是因為過濾太嚴格，嘗試放寬
            if len(items) < 3 and timelimit:
                logging.info(f"結果少於3條，嘗試放寬時間限制重新搜尋")
                # 直接以無時間限制再搜一次
                with DDGS() as ddgs:
                    results = _text(ddgs, query, region, None)
                items = []
                for res in results:
                    items.append({
                        "title": res.get("title", ""),
                        "body": res.get("body", "")[:200],
                        "href": res.get("href", "")
                    })

            # 2026-09-22：DDG 被限流（HTTP 202）時不會拋錯，而是靜默回傳 0 筆，
            # 因此把「0 筆」視為可重試錯誤，避免對上層回報假成功。
            if not items:
                last_error = RuntimeError("DuckDuckGo 回傳 0 筆結果（可能被限流 HTTP 202）")
                if attempt < max_retries - 1:
                    wait_time = 2 ** attempt
                    logging.warning(f"DuckDuckGo 回傳 0 筆，{wait_time} 秒後重試（第 {attempt + 2} 次）")
                    time.sleep(wait_time)
                    continue
                return {
                    "success": False,
                    "error": "DuckDuckGo 回傳 0 筆結果（可能被限流）",
                    "total": 0,
                    "results": []
                }

            return {
                "success": True,
                "query": query,
                "timelimit": timelimit if timelimit else "any",
                "total": len(items),
                "results": items
            }

        except Exception as e:
            last_error = e
            error_str = str(e).lower()
            
            # 判斷是否為可重試的錯誤
            is_ratelimit = any(code in error_str for code in ["202", "429", "ratelimit", "rate limit"])
            is_server_error = "5" in error_str
            
            if (is_ratelimit or is_server_error) and attempt < max_retries - 1:
                wait_time = 2 ** attempt  # 指數退避：2秒, 4秒, 8秒...
                logging.warning(f"搜尋遇到可重試錯誤，將在 {wait_time} 秒後進行第 {attempt + 2} 次嘗試。錯誤: {e}")
                time.sleep(wait_time)
                continue
            else:
                logging.exception(f"duckduckgo 搜尋失敗 (嘗試次數: {attempt + 1})")
                break
    
    # 所有重試都失敗
    return {"success": False, "error": f"搜尋異常: {html.escape(str(last_error))}"}































# ------------------------------------------------------------------------------------ #
# 函式: naturalize_search_result
# 用途: 將搜尋結果 JSON 轉換為自然口語的回覆，包含總結和完整連結列表。
# 設計:
#   取前三個標題讓 LLM 生成 1-2 句口語總結，減少 token 消耗並確保穩定性。
#   支援流式輸出：若提供 temp_msg 和 context，會即時更新 Telegram 訊息顯示思考過程。
#   若流式失敗則自動回退到非流式請求，若仍失敗則使用備用的規則摘要。
#   最後將所有結果的連結以編號清單附加在回覆結尾。
# 返回:
#   str: 包含自然語言總結與連結的最終回覆字串。
# "num_predict": 1000 對整個回覆的總長度大約能生成 500~1000 箇中文字
# ------------------------------------------------------------------------------------ #
async def naturalize_search_result(user_text: str, raw_result: str, ollama_api: str, model_name: str, temp_msg=None, context=None) -> str:
    """
    搜尋專用的自然化函式，支援流式顯示思考過程。
    返回包含概述和連結列表的最終回覆字串。
    """
    # 先嚐試解析 JSON
    try:
        data = json.loads(raw_result)
    except json.JSONDecodeError:
        # 不是 JSON，可能已經是幫助文本、錯誤提示等，直接返回
        return raw_result
    # 解析 JSON，提取標題和所有連結
    titles = []
    all_links = []
    try:
        data = json.loads(raw_result)
        if data.get("success") and data.get("total", 0) > 0:
            results = data.get("results", [])
            all_links = [item.get("href", "") for item in results]
            for item in results[:3]:
                titles.append(item.get("title", ""))
        else:
            return "這次搜尋沒有找到結果。"
    except Exception as e:
        logging.warning(f"解析 JSON 失敗: {e}")
        return "搜尋結果解析失敗。"

    if not titles:
        return "未找到相關結果。"

    # 給 LLM 的 prompt
    title_text = "、".join(titles)
    prompt = f"""搜尋查詢：{user_text}
相關標題：{title_text}
用2-3句自然語言總結搜尋結果（提及重點標題關鍵詞），不編造細節，最後給出建議。直接回復："""

    # 流式請求 Ollama
    payload = {
        "model": model_name,
        "prompt": prompt,
        "stream": True,
        "think": False,
        "options": {
            "num_predict": 4000,
            "temperature": 0.7,
            "top_p": 0.9,
        }
    }

    print(f'''
============ web_search ============
    {prompt}
========================
    ''')
    accumulated = ""
    if temp_msg and context:
        last_update = 0
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                async with client.stream("POST", ollama_api, json=payload) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if not line:
                            continue
                        try:
                            chunk = json.loads(line)
                            token = chunk.get("response", "")
                            if token:
                                accumulated += token
                        except:
                            continue

                        now = time.time()
                        if len(accumulated) - last_update > 50 or (now - last_update > 0.15):
                            display_text = accumulated + "\n\n⏳ 正在整理結果..."
                            try:
                                await context.bot.edit_message_text(
                                    chat_id=temp_msg.chat_id,
                                    message_id=temp_msg.message_id,
                                    text=display_text
                                )
                                last_update = len(accumulated)
                            except:
                                pass
        except Exception as e:
            logging.warning(f"流式 {e}")
            # 回退到非流式
            try:
                async with httpx.AsyncClient(timeout=30) as client:
                    resp = await client.post(ollama_api, json={**payload, "stream": False})
                    data_resp = resp.json()
                    accumulated = data_resp.get("response", "").strip()
            except:
                pass
    else:
        # 無 temp_msg 時直接非流式生成
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                resp = await client.post(ollama_api, json={**payload, "stream": False})
                data_resp = resp.json()
                accumulated = data_resp.get("response", "").strip()
        except:
            pass

    # 組裝最終回覆
    reply_parts = []
    summary = accumulated.strip()
    if summary:
        reply_parts.append(summary)
    else:
        if len(titles) == 1:
            reply_parts.append(f"為你找到一篇關於“{titles[0]}”的文章。")
        else:
            reply_parts.append(f"為你找到 {len(all_links)} 篇相關文章，包括“{titles[0]}”等。")

    for i, link in enumerate(all_links, 1):
        reply_parts.append(f"{i}. {link}")

    return "\n\n".join(reply_parts)


































# ------------------------------------------------------------------------------------ #
# 函式: handle_web_search
# 用途: 搜尋工具的總入口，負責解析引數、檢查依賴、併發呼叫 Tavily 和 DuckDuckGo，
#       合併並去重結果，最後回傳標準 JSON 字串。
# 設計:
#   先呼叫 check_search_deps() 確保所有依賴就緒，否則直接返回指引訊息。
#   支援兩種輸入格式：命令列字串（"/search 關鍵詞 y"）與字典（JSON 工具呼叫）。
#   使用 asyncio.gather 併發兩個搜尋來源，提升速度，並設定 return_exceptions 防止單一失敗中斷流程。
#   合併結果時進行簡單 URL 去重，若無任何結果則回傳錯誤。
# 返回:
#   str: JSON 字串，包含 success、results 等欄位。
# ------------------------------------------------------------------------------------ #
async def handle_web_search(args: Union[str, dict], chat_id: str = None, agent_config: Optional[Dict] = None) -> str:
    if agent_config is None:
        import mokagi
        agent_config = mokagi._agent_config
    """
    處理搜尋請求，同時使用 Tavily 和 DuckDuckGo，合併結果。
    支援命令列字串 /search 關鍵詞 [d|w|m|y]
    以及 dict 引數（JSON 工具呼叫）
    """

    # ========== 新增：參數規範化與有效性檢查 ==========
    query = None
    timelimit = None

    if isinstance(args, dict):
        # 如果是字典，提取 query 和 timelimit
        query = args.get("query", "").strip()
        timelimit = args.get("timelimit")
    elif isinstance(args, str):
        # 如果是字符串，解析
        args = args.strip()
        if not args:
            # 空字符串 → 返回幫助
            return _get_search_help_text()
        parts = args.split()
        time_map = {"d": "d", "w": "w", "m": "m", "y": "y"}
        query_parts = []
        for p in parts:
            if p in time_map:
                timelimit = time_map[p]
            else:
                query_parts.append(p)
        query = " ".join(query_parts).strip()
    else:
        # 未知類型，返回幫助
        return _get_search_help_text()

    # 檢查是否有有效的查詢詞
    if not query:
        return _get_search_help_text()

    # ========== 依賴檢查 ==========
    dep_error, api_key = check_search_deps(agent_config)
    if dep_error:
        return json.dumps({
            "success": False,
            "error_type": "dependency_missing",
            "error_message": dep_error,
            "tool": "web_search",
            "original_args": str(args)
        }, ensure_ascii=False)

    # 構造參數
    params = {"query": query}
    if timelimit:
        params["timelimit"] = timelimit

    # 其餘邏輯保持不變（合併 Tavily 和 DuckDuckGo）
    ddg_params = params.copy()
    tavily_params = {"query": params["query"]}

    if api_key:
        results_tavily, results_ddg = await asyncio.gather(
            _do_search_via_tavily(tavily_params, api_key),
            _do_search_duckduckgo_async(ddg_params),
            return_exceptions=True
        )
    else:
        # 方案C 降級：無 Tavily key 時跳過 Tavily，只跑 DuckDuckGo（不再整支失敗）
        results_tavily = {"success": False, "error": "skipped:no_tavily_key"}
        results_ddg = await _do_search_duckduckgo_async(ddg_params)

    all_items = []
    errors = []

    # 處理 Tavily 結果
    if isinstance(results_tavily, dict) and results_tavily.get("success"):
        all_items.extend(results_tavily.get("results", []))
    elif isinstance(results_tavily, Exception):
        errors.append(f"Tavily: {str(results_tavily)}")
    elif isinstance(results_tavily, dict) and not results_tavily.get("success"):
        _tav_err = str(results_tavily.get("error", "未知錯誤"))
        if not _tav_err.startswith("skipped:"):  # 方案C：降級跳過不當成錯誤
            errors.append(f"Tavily: {_tav_err}")

    # 處理 DuckDuckGo 結果
    if isinstance(results_ddg, dict) and results_ddg.get("success"):
        all_items.extend(results_ddg.get("results", []))
    elif isinstance(results_ddg, Exception):
        errors.append(f"DuckDuckGo: {str(results_ddg)}")
    elif isinstance(results_ddg, dict) and not results_ddg.get("success"):
        errors.append(f"DuckDuckGo: {results_ddg.get('error', '未知錯誤')}")

    # 去重
    seen_urls = set()
    unique_items = []
    for item in all_items:
        url = item.get("href")
        if url and url not in seen_urls:
            seen_urls.add(url)
            unique_items.append(item)

    if unique_items:
        return json.dumps({
            "success": True,
            "query": params["query"],
            "total": len(unique_items),
            "results": unique_items,
            "errors": errors if errors else None
        }, ensure_ascii=False)
    else:
        return json.dumps({
            "success": False,
            "error_type": "no_results",
            "error_message": "所有搜尋源均未返回結果",
            "tool": "web_search",
            "original_args": str(args),
            "details": errors
        }, ensure_ascii=False)


def _get_search_help_text() -> str:
    """返回搜索幫助文本"""
    help_text = f'''
    {PLUGIN_INFO["icon"]} 搜尋使用說明：

        搜尋網頁（由 DuckDuckGo 、 TAVILY(需API)提供）
        返回標題、摘要與連結。可指定時間範圍
        <pre>搜尋 [關鍵詞] [時間篩選]</pre>
        例：
        <pre>搜尋 香港新聞 w</pre>
        <pre>/search 香港新聞 w</pre>
        時間篩選:
        "d": "天", "w": "週", "m": "月", "y": "年"

=====
🧩 自然語言意圖辨識：
'''
    # 動態添加 intent_keywords（不轉義）
    for keyword, cmd in PLUGIN_INFO["intent_keywords"]:
        help_text += f'   "{keyword}" → {cmd}\n'
    return help_text






