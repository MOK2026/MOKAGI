# ------------------------------------------------------------------------------------ #
# 工具名稱: tts (文字轉語音 + Telegram 發送)
# 用途: 將文字透過 edge-tts 轉為語音 MP3，並通過 Telegram Bot API 發送語音消息給主人。
#
# 主要函數:
#   handle_tts(args, chat_id, agent_config)
#       - 入口函數，處理 /tts 命令或 LLM 工具調用。
#       - 解析參數，調用 edge-tts 生成語音，通過 TG API 發送。
#       - 返回 JSON 格式結果。
#
# 依賴:
#   edge-tts (pip install edge-tts)
#   requests (通常已安裝)
#
# 配置:
#   從 agent_config 或環境變量讀取 MOK_TG_TOKEN
#   從參數或 agent_config 讀取 ADMIN_CHAT_ID 作為預設 chat_id
#
# 更新記錄:
#   202606231425 - 初版，支援 edge-tts + Telegram sendVoice
# ------------------------------------------------------------------------------------ #

import os
import sys
import json
import base64
import asyncio
import tempfile
import logging

logger = logging.getLogger(__name__)

# ---------- 可選依賴 ----------
try:
    import requests
    HAS_REQUESTS = True
except ImportError:
    HAS_REQUESTS = False

try:
    import edge_tts
    HAS_EDGE_TTS = True
except ImportError:
    HAS_EDGE_TTS = False

# ---------- 預設語音 ----------
# zh-CN-XiaoxiaoNeural: 年輕甜美女聲（活潑）
# zh-CN-XiaoyiNeural:  小女孩聲（更幼）
# zh-CN-YunxiNeural:   青年男聲
# zh-HK-HiuGaaiNeural: 粵語女聲
DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"

# 可用語音列表（供 LLM 參考）
AVAILABLE_VOICES = {
    "xiaoxiao": "zh-CN-XiaoxiaoNeural",   # 年輕女聲（活潑甜美）- 預設
    "xiaoyi":   "zh-CN-XiaoyiNeural",     # 小女孩聲（更幼嫩）
    "yunxi":    "zh-CN-YunxiNeural",      # 青年男聲
    "yunyang":  "zh-CN-YunyangNeural",    # 男聲新聞播音
    "xiaohan":  "zh-CN-XiaohanNeural",    # 女聲溫柔
    "cantonese": "zh-HK-HiuGaaiNeural",   # 粵語女聲（成熟朗讀腔）
    "gaam":     "zh-HK-HiuGaaiNeural",    # 粵語（同上）
    "hiukaan":  "zh-HK-HiuMaanNeural",    # 粵語女聲（較年輕）2026-11-21 開放對比
    "wanlung":  "zh-HK-WanLungNeural",    # 粵語男聲 2026-11-21 開放對比
}

# ---------- 語氣預設（mood → edge-tts prosody）----------
# idx|主人要求「語氣版（0 成本即時）」；原因：原本 Communicate 只傳 voice，
# 整段同一語速音高，聽感像木頭|新增 mood 表，只調 rate/pitch/volume，不換引擎、不加成本|2026-11-19 00:42:00 (香港)
# 只要改這裡就能調全平台預設語氣；voice 選擇不受影響。
DEFAULT_MOOD = "gentle"
MOODS = {
    "gentle":  {"rate": "-8%",  "pitch": "-2Hz", "volume": "+0%", "label": "溫柔安靜"},
    "happy":   {"rate": "+6%",  "pitch": "+3Hz", "volume": "+0%", "label": "輕快"},
    "serious": {"rate": "-12%", "pitch": "-4Hz", "volume": "+0%", "label": "慎重壓低"},
    "excited": {"rate": "+12%", "pitch": "+5Hz", "volume": "+4%", "label": "昂揚"},
    "neutral": {"rate": "+0%",  "pitch": "+0Hz", "volume": "+0%", "label": "平鋪直述"},
}

PLUGIN_INFO = {
    "command": "/tts",
    "icon": "🎙️",
    "handler": "handle_tts",
    "description": "文字轉語音：將文字轉成語音 MP3。Telegram 環境下發送語音消息；Web 環境下回傳可播放的語音 URL。可選語音角色（xiaoxiao/xiaoyi/yunxi/...）。",

    "intent_keywords": [
        ("/語音", "/tts"),
        ("/講", "/tts"),
        ("/說", "/tts"),
        ("/tts", "/tts"),
    ],

    "tool_schema": {
        "name": "tts",
        "description": (
            "文字轉語音（Microsoft Edge TTS），輸出自然 MP3。Telegram 下直接發語音訊息；Web 下回傳可直接播放的語音 URL。\n\n"
            "【語音角色】xiaoxiao（預設，年輕甜美女聲）、xiaoyi（小女孩）、yunxi（青年男聲）、yunyang（新聞男聲）、cantonese／gaam（粵語女聲）。\n\n"
            "【注意】文字建議少於 500 字，過長可能被平台限制；Web 版只回 URL，不能接收語音。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "text": {
                    "type": "string",
                    "description": "要轉換為語音的文字內容。支援中文、英文、混合。範例：「主人好，稚今天也很想被深喉呢～」"
                },
                "voice": {
                    "type": "string",
                    "description": "語音角色名稱（可選）。可用值：xiaoxiao（年輕女聲）、xiaoyi（小女孩）、yunxi（男聲）、cantonese（粵語）。預設為 xiaoxiao。"
                },
                "mood": {
                    "type": "string",
                    "description": "語氣（可選）。gentle（預設，溫柔安靜）、happy（輕快）、serious（慎重壓低）、excited（昂揚）、neutral（平鋪）。只調語速音高音量，不額外計費。",
                    "enum": ["gentle", "happy", "serious", "excited", "neutral"]
                }
            },
            "required": ["text"]
        }
    }
}


# ---------- 計量（2026-10-25 token女）----------
def _record_tts_usage(n_chars, voice=""):
    """回報本次 TTS 的「字數」給 billing；定價與扣款不在這裡決定（見 core/價目表.json）。

    任何失敗一律吞掉回 0：計量絕不可拖垮語音生成。billable=false 時 billing 回 0 點。
    """
    try:
        n = int(n_chars or 0)
        if n <= 0:
            return 0.0
        try:
            from billing import record as _rec
        except Exception:
            _core = os.path.join(os.path.expanduser("~"), ".mok", "core")
            if _core not in sys.path:
                sys.path.insert(0, _core)
            from billing import record as _rec
        return _rec("tts_char", n, meta={"voice": voice})
    except Exception:
        return 0.0


def _read_agent_token(path):
    """從設定檔讀取 MOK_TG_TOKEN；非檔案或讀不到回空字串。"""
    try:
        if not os.path.isfile(path):
            return ""
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                line = line.strip()
                if line.startswith("MOK_TG_TOKEN="):
                    val = line.split("=", 1)[1].strip()
                    if val:
                        return val
    except Exception:
        pass
    return ""


def _get_bot_token(agent_config=None):
    """從多個來源獲取 Telegram Bot Token（不綁定單一設定檔名）"""
    # 1. agent_config 字典
    if agent_config and isinstance(agent_config, dict):
        token = agent_config.get("MOK_TG_TOKEN", "")
        if token:
            return token
    # 2. 環境變量
    token = os.environ.get("MOK_TG_TOKEN", "")
    if token:
        return token
    # 3. 讀取設定檔：優先用當前 agent 自己的（~/.<MOKAGI_HOME>/.<agent_name>）、
    #    再退回 .default，最後掃描兜底；不再寫死單一檔名。
    try:
        mok_home = os.environ.get("MOKAGI_HOME", "MokAgi")
        base = os.path.expanduser(f"~/.{mok_home}")
        agent_name = ""
        if isinstance(agent_config, dict):
            agent_name = agent_config.get("MOK_AGENT_NAME", "") or ""
        cands = []
        if agent_name:
            cands.append(os.path.join(base, f".{agent_name}"))
        cands.append(os.path.join(base, ".default"))
        for path in cands:
            tok = _read_agent_token(path)
            if tok:
                return tok
        if os.path.isdir(base):
            for name in sorted(os.listdir(base)):
                if not name.startswith("."):
                    continue
                tok = _read_agent_token(os.path.join(base, name))
                if tok:
                    return tok
    except Exception:
        pass
    return ""


def _is_valid_tg_chat_id(cid):
    """判斷是否為有效的 Telegram chat_id（必須是數字，可含負號）。
    排除 web 版產生的 web_guest_xxx 等非 Telegram ID。"""
    s = str(cid).strip()
    if not s:
        return False
    return s.lstrip('-').isdigit()


def _get_platform(explicit=None):
    """當前來源平台：explicit > 協程 contextvar > 環境變數 MOK_PLATFORM > 空字串。"""
    if explicit:
        return str(explicit).strip().lower()
    try:
        from context import get_platform as _gp
        p = _gp()
        if p:
            return str(p).strip().lower()
    except Exception:
        pass
    return (os.environ.get("MOK_PLATFORM") or "").strip().lower()


def _get_chat_id(args_dict, chat_id, agent_config=None):
    """獲取目標 chat_id"""
    # 1. 如果 args 中指定了 chat_id（僅接受真實數字 chat_id）
    if isinstance(args_dict, dict) and args_dict.get("chat_id"):
        cid = str(args_dict["chat_id"])
        if _is_valid_tg_chat_id(cid):
            return cid
    # 2. 使用傳入的 chat_id（TG 環境下是真實數字 ID）
    if chat_id and _is_valid_tg_chat_id(chat_id):
        return str(chat_id)
    # 3. 從 agent_config 獲取 ADMIN_CHAT_ID
    if agent_config and isinstance(agent_config, dict):
        cid = agent_config.get("ADMIN_CHAT_ID", "")
        if _is_valid_tg_chat_id(cid):
            return str(cid)
    # 4. 從環境變量
    cid = os.environ.get("ADMIN_CHAT_ID", "")
    if _is_valid_tg_chat_id(cid):
        return str(cid)
    return ""


def _resolve_voice(voice_name):
    """解析語音名稱到 edge-tts 的 ShortName"""
    if not voice_name:
        return DEFAULT_VOICE
    voice_name = voice_name.lower().strip()
    return AVAILABLE_VOICES.get(voice_name, DEFAULT_VOICE)


def _resolve_mood(mood_name):
    """解析語氣名稱到 prosody 參數。
    idx|同上（語氣版）|新增 mood 解析，未知值一律回 DEFAULT_MOOD，永不因語氣而失敗|2026-11-19 00:43:00 (香港)"""
    key = (mood_name or "").lower().strip()
    if key in ("off", "none", "預設", "default"):
        key = "neutral"
    if key not in MOODS:
        key = DEFAULT_MOOD
    return key, MOODS[key]


# ---------- 原聲克隆引擎（VoxCPM，opt-in）----------
# idx|主人指定稚每次回覆都用新粵語原聲做聲底；原因：edge-tts 只有整段
# rate/pitch/volume，做不出句內情感，而每個 agent 本身已有 外觀/原聲.mp3|
# 新增 clone 引擎：僅當「呼叫參數 engine=voxcpm」或該 agent 設定
# MOK_TTS_ENGINE=voxcpm 時啟用；參考音用 外觀/原聲.mp3，逐字稿用
# 外觀/原聲.txt（ultimate_cloning 需要），失敗一律回退 edge-tts，
# 未啟用的 agent 行為完全不變|2026-11-19 06:54:00 (香港)
VOXCPM_BASE = "https://openbmb-voxcpm-demo.hf.space/gradio_api"
CLONE_CTRL_DEFAULT = "語氣自然、有感情"
_CLONE_REF_CACHE = {}   # agent -> (ref mtime, 伺服器上傳路徑)


def _mok_agent_dir(agent_name):
    """agent 房間路徑（跟 MOKAGI_HOME 走，不寫死路徑）"""
    home = (os.environ.get("MOKAGI_HOME", "mok") or "mok").strip()
    return os.path.expanduser(f"~/.{home}/agent/{agent_name}")


def _clone_cfg(agent_name):
    """讀該 agent 的 .<name> 設定，只取兩個克隆用鍵；讀不到回 {}（不拋錯）"""
    if not agent_name:
        return {}
    cfg = {}
    try:
        with open(os.path.join(_mok_agent_dir(agent_name), f".{agent_name}"),
                  encoding="utf-8", errors="ignore") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                if k in ("MOK_TTS_ENGINE", "MOK_TTS_CLONE_CTRL"):
                    cfg[k] = v.strip()
    except OSError:
        return {}
    return cfg


# idx|主人指示（2026-11-21）|「房間有原聲就一定用原聲 + 情緒語氣」：
# 由 opt-in 改為 opt-out —— 只要 外觀/原聲.mp3 存在就用原聲克隆，不必再寫
# MOK_TTS_ENGINE=voxcpm；要關閉請在 .<agent> 寫 MOK_TTS_ENGINE=edge。
# 同時把 mood 併進控制指令，令克隆也做出情緒變化（原本 ctrl 固定，等於無語氣）。
# 失敗一律回退 edge-tts，並在回傳 engine 欄位誠實標示走哪條路。
CLONE_OFF = ("edge", "off", "none", "false", "0", "關閉", "停用")
CLONE_ON = ("voxcpm", "clone", "原聲")
MOOD_CLONE_HINT = {
    "gentle": "語氣溫柔、輕聲、帶關切",
    "happy": "語氣明快、帶笑意",
    "serious": "語氣慎重、放慢、壓低",
    "excited": "語氣昂揚、有活力",
    "neutral": "",
}


def _resolve_clone(engine_name, agent_name, agent_config, mood=None):
    """決定是否走原聲克隆。回 dict 表示要克隆；回 None 表示用 edge-tts。

    優先次序：顯式 engine 參數 > .<agent> 的 MOK_TTS_ENGINE > 有原聲即克隆。
    agent 名來源：呼叫參數 > agent_config 的 MOK_AGENT_NAME（LLM 工具呼叫走這條）。
    """
    agent = (agent_name or "").strip()
    if not agent and isinstance(agent_config, dict):
        agent = (agent_config.get("MOK_AGENT_NAME") or "").strip()
    if not agent:
        return None
    cfg = _clone_cfg(agent)
    eng = (engine_name or cfg.get("MOK_TTS_ENGINE") or "").strip().lower()
    if eng in CLONE_OFF:
        return None
    ref = os.path.join(_mok_agent_dir(agent), "外觀", "原聲.mp3")
    if not os.path.exists(ref):
        return None
    prompt = ""
    try:
        with open(os.path.join(_mok_agent_dir(agent), "外觀", "原聲.txt"),
                  encoding="utf-8") as f:
            prompt = f.read().strip()
    except OSError:
        prompt = ""
    ctrl = (cfg.get("MOK_TTS_CLONE_CTRL") or CLONE_CTRL_DEFAULT).strip()
    hint = MOOD_CLONE_HINT.get((mood or "").strip().lower(), "")
    if hint:
        ctrl = "%s，%s" % (ctrl, hint)
    return {
        "agent": agent,
        "ref": ref,
        "prompt": prompt,
        "ctrl": ctrl,
    }


def _clone_once(text, spec, out_path):
    """單次嘗試：用 VoxCPM 以 agent 原聲生成語音；成功回 True。"""
    import subprocess
    import hashlib
    import urllib.request
    try:
        ref = spec["ref"]
        mtime = os.path.getmtime(ref)
        hit = _CLONE_REF_CACHE.get(spec["agent"])
        server_path = hit[1] if (hit and hit[0] == mtime) else None
        if not server_path:
            tag = hashlib.md5(spec["agent"].encode("utf-8")).hexdigest()[:8]
            wav = os.path.join(tempfile.gettempdir(), f"voxcpm_ref_{tag}.wav")
            subprocess.run(["ffmpeg", "-y", "-i", ref, "-ac", "1", "-ar", "16000", wav],
                           check=True, capture_output=True, timeout=120)
            out = subprocess.run(
                ["curl", "-s", "-X", "POST", VOXCPM_BASE + "/upload",
                 "-F", "files=@" + wav, "-A", "Mozilla/5.0"],
                capture_output=True, text=True, timeout=180).stdout
            server_path = json.loads(out)[0]
            _CLONE_REF_CACHE[spec["agent"]] = (mtime, server_path)
        prompt = spec.get("prompt") or ""
        ref_data = {
            "path": server_path,
            "url": VOXCPM_BASE + "/file=" + server_path,
            "orig_name": "ref.wav",
            "meta": {"_type": "gradio.FileData"},
        }
        payload = {"data": [text, spec["ctrl"], ref_data, bool(prompt), prompt, 2.0, False, False]}
        req = urllib.request.Request(
            VOXCPM_BASE + "/call/generate",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=120) as r:
            event_id = json.loads(r.read().decode("utf-8"))["event_id"]
        audio_url = None
        poll = urllib.request.Request(VOXCPM_BASE + "/call/generate/" + event_id,
                                      headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(poll, timeout=300) as r:
            for raw in r:
                line = raw.decode("utf-8", "ignore").strip()
                if not line.startswith("data:"):
                    continue
                try:
                    chunk = json.loads(line[5:].strip())
                except Exception:
                    continue
                if isinstance(chunk, list) and chunk and isinstance(chunk[0], dict) and chunk[0].get("url"):
                    audio_url = chunk[0]["url"]
                    break
        if not audio_url:
            return False
        urllib.request.urlretrieve(audio_url, out_path)
        return os.path.exists(out_path) and os.path.getsize(out_path) > 100
    except Exception as e:
        logger.warning(f"[TTS] 原聲克隆失敗，回退 edge-tts: {e}")
        return False


def _clone_generate(text, spec, out_path):
    """對外入口：HF Space 偶爾回 complete 但無 url（實測 1/5），失敗重試兩次；
    三次全失敗才回 False，由呼叫端回退 edge-tts。"""
    import time
    for attempt in range(3):
        if _clone_once(text, spec, out_path):
            return True
        if attempt < 2:
            time.sleep(1.5 * (attempt + 1))
    return False


def _tts_root():
    """Web 私密語音根目錄：~/.mok/html/tts_private。
    2026-10-25（衍）：刻意不放在 html/static 之下——static 由 nginx/Flask 直出，不能存私人語音。"""
    mok_home = (os.environ.get("MOKAGI_HOME", "mok") or "mok").strip()
    d = os.path.expanduser(f"~/.{mok_home}/html/tts_private")
    os.makedirs(d, exist_ok=True)
    return d


def _owner_key(chat_id):
    """把會員身分轉成不可逆的目錄名：不外洩帳號，且每位會員一間獨立房間。"""
    import hashlib
    raw = str(chat_id or "").strip() or "anonymous"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def _publish_web_audio(mp3_path, chat_id=""):
    """移入「該會員專屬」目錄，回傳需驗身分才能取的 URL；失敗回 None。

    2026-10-25（衍）：原版所有會員混在 html/static/tts、由 nginx 直出，
    任何人（含未登入）只要知道檔名就能下載收聽。改為一人一房間，
    並由 mok_web 的 /tts/<key>/<file> 比對身分後才放行。
    """
    import uuid
    import shutil
    try:
        key = _owner_key(chat_id)
        out_dir = os.path.join(_tts_root(), key)
        os.makedirs(out_dir, exist_ok=True)
        fname = f"tts_{uuid.uuid4().hex}.mp3"
        dest = os.path.join(out_dir, fname)
        shutil.move(mp3_path, dest)
        try:
            os.chmod(dest, 0o600)
        except OSError:
            pass
        return f"/tts/{key}/{fname}"
    except Exception as e:
        logger.error(f"[TTS] 發佈 Web 語音失敗: {e}")
        return None


async def handle_tts(args, chat_id="web", agent_config=None, platform=None):
    """
    處理 /tts 命令或 LLM 工具調用。
    args 可以是:
      - 字符串：直接當作要朗讀的文字
      - JSON 字符串：{"text": "...", "voice": "..."}
      - 字典：同上
    """
    # --- 解析參數 ---
    text = ""
    voice_name = None
    mood_name = None   # idx|語氣版|新增 mood 參數（預設 gentle）|2026-11-19 00:44:00 (香港)
    agent_name = None    # idx|原聲克隆|由呼叫端傳入 agent 名（/api/tts_say 會傳）|2026-11-19 06:55:00 (香港)
    engine_name = None   # idx|原聲克隆|可顯式指定 voxcpm／edge；預設看該 agent 設定|2026-11-19 06:55:00 (香港)

    if isinstance(args, dict):
        text = args.get("text", "") or args.get("args", "") or ""
        voice_name = args.get("voice", None)
        mood_name = args.get("mood", None)
        agent_name = args.get("agent", None)
        engine_name = args.get("engine", None)
    elif isinstance(args, str):
        args_stripped = args.strip()
        # 嘗試解析 JSON
        if args_stripped.startswith("{"):
            try:
                parsed = json.loads(args_stripped)
                if isinstance(parsed, dict):
                    text = parsed.get("text", "") or ""
                    voice_name = parsed.get("voice", None)
                    mood_name = parsed.get("mood", None)
                    agent_name = parsed.get("agent", None)
                    engine_name = parsed.get("engine", None)
            except (json.JSONDecodeError, TypeError):
                text = args_stripped
        else:
            text = args_stripped

    if not text or not text.strip():
        return json.dumps({
            "success": False,
            "error": "請提供要轉換為語音的文字內容。用法：/tts <文字> 或 {\"text\": \"...\", \"voice\": \"xiaoxiao\"}"
        }, ensure_ascii=False)

    text = text.strip()

    # --- 檢查依賴 ---
    if not HAS_EDGE_TTS:
        return json.dumps({
            "success": False,
            "error": "缺少依賴庫 edge-tts，請執行：/admin pip install edge-tts",
            "dependency_missing": "edge-tts"
        }, ensure_ascii=False)

    if not HAS_REQUESTS:
        return json.dumps({
            "success": False,
            "error": "缺少依賴庫 requests",
            "dependency_missing": "requests"
        }, ensure_ascii=False)

    # --- 解析語音角色與語氣 ---
    voice = _resolve_voice(voice_name)
    # idx|語氣版|優先次序：呼叫時指定 > 本 agent 設定 TTS_MOOD > 環境 MOK_TTS_MOOD > gentle
    # 讓各 agent 可各自調語氣，不必改共用碼（不寫死）|2026-11-19 00:52:00 (香港)
    if not mood_name and isinstance(agent_config, dict):
        mood_name = agent_config.get("TTS_MOOD")
    mood_name = mood_name or os.environ.get("MOK_TTS_MOOD") or DEFAULT_MOOD
    mood, prosody = _resolve_mood(mood_name)

    # --- 決定發送方式：Telegram 或 Web（回傳語音 URL）---
    # 平台旗標：web 進來的一律走 Web 模式（會員帳號是數字，不可誤判為 TG chat_id）
    platform = _get_platform(platform)
    target_chat_id = _get_chat_id(
        args if isinstance(args, dict) else {},
        chat_id,
        agent_config
    )
    if target_chat_id and platform != "web":
        # Telegram 模式：需要 Bot Token
        bot_token = _get_bot_token(agent_config)
        if not bot_token:
            return json.dumps({
                "success": False,
                "error": "找不到 Telegram Bot Token（MOK_TG_TOKEN），請在配置文件中設定。"
            }, ensure_ascii=False)
        web_mode = False
    else:
        # Web 模式：生成語音後回傳可播放 URL（走 B）
        bot_token = ""
        web_mode = True

    logger.info("[TTS] 模式=%s voice=%s", ("Web" if web_mode else "Telegram"), voice)

    # --- 生成語音 ---
    mp3_path = None
    try:
        # 建立暫存檔案
        fd, mp3_path = tempfile.mkstemp(suffix=".mp3", prefix="tts_")
        os.close(fd)

        logger.info(f"[TTS] 生成語音: voice={voice}, mood={mood}, text_len={len(text)}, path={mp3_path}")

        # idx|原聲克隆|先試該 agent 的原聲克隆；任何失敗一律回退 edge-tts，
        # 絕不因克隆失敗而令回覆沒聲音|2026-11-19 06:56:00 (香港)
        clone_spec = _resolve_clone(engine_name, agent_name, agent_config, mood)
        cloned = bool(clone_spec) and _clone_generate(text, clone_spec, mp3_path)
        engine_label = ("voxcpm-clone:" + clone_spec["agent"]) if cloned else "edge"
        if cloned:
            logger.info(f"[TTS] 原聲克隆完成: agent={clone_spec['agent']} size={os.path.getsize(mp3_path)}")
        else:
            # 使用 edge-tts 生成（idx|語氣版|把 mood 的 rate/pitch/volume 真正傳入 Communicate|2026-11-19 00:46:00 (香港)）
            communicate = edge_tts.Communicate(
                text, voice,
                rate=prosody["rate"], pitch=prosody["pitch"], volume=prosody["volume"],
            )
            await communicate.save(mp3_path)

        file_size = os.path.getsize(mp3_path)
        logger.info(f"[TTS] 語音生成完成: size={file_size} bytes")

        if file_size == 0:
            return json.dumps({
                "success": False,
                "error": "語音生成失敗：檔案大小為 0。"
            }, ensure_ascii=False)

        # 計量：按字數記帳（單點覆蓋 web 與 telegram 兩條路徑）
        _record_tts_usage(len(text), voice)

        # --- Web 模式：發佈到靜態目錄並回傳可播放 URL ---
        if web_mode:
            audio_url = _publish_web_audio(mp3_path, chat_id)
            if not audio_url:
                return json.dumps({
                    "success": False,
                    "error": "Web 模式語音發佈失敗（無法寫入靜態目錄）。"
                }, ensure_ascii=False)
            logger.info(f"[TTS] Web 語音已生成: {audio_url}")
            return json.dumps({
                "success": True,
                "mode": "web",
                "message": f"語音已生成：{audio_url}",
                "url": audio_url,
                "engine": engine_label,
                "voice": (clone_spec["agent"] + "（原聲）") if cloned else voice,
                "mood": mood,
                "text_length": len(text),
                "file_size": file_size
            }, ensure_ascii=False)

        # --- 通過 Telegram API 發送 ---
        url = f"https://api.telegram.org/bot{bot_token}/sendVoice"

        with open(mp3_path, "rb") as voice_file:
            # 使用 multipart/form-data 上傳
            files = {
                "voice": (f"tts_{len(text)}.mp3", voice_file, "audio/mpeg")
            }
            data = {
                "chat_id": target_chat_id,
                "caption": f"🎙️ {text[:50]}{'...' if len(text) > 50 else ''}",
            }

            resp = requests.post(url, data=data, files=files, timeout=30)
            resp_data = resp.json()

        if resp_data.get("ok"):
            logger.info(f"[TTS] 語音已發送至 chat_id={target_chat_id}")
            return json.dumps({
                "success": True,
                "message": "語音已透過 Telegram 發送 ✅",
                "voice": voice,
                "mood": mood,
                "text_length": len(text),
                "file_size": file_size
            }, ensure_ascii=False)
        else:
            logger.error(f"[TTS] Telegram API 錯誤: {resp_data}")
            return json.dumps({
                "success": False,
                "error": f"Telegram API 返回錯誤: {resp_data.get('description', str(resp_data))}"
            }, ensure_ascii=False)

    except Exception as e:
        logger.error(f"[TTS] 錯誤: {e}", exc_info=True)
        return json.dumps({
            "success": False,
            "error": f"語音生成/發送失敗: {str(e)}"
        }, ensure_ascii=False)

    finally:
        # 清理暫存檔案
        if mp3_path and os.path.exists(mp3_path):
            try:
                os.remove(mp3_path)
                logger.debug(f"[TTS] 已清理暫存: {mp3_path}")
            except Exception:
                pass


# ================== 直接執行測試 ==================
if __name__ == "__main__":
    async def test():
        result = await handle_tts("你好主人，我是稚～這是測試語音", chat_id="web")
        print(result)

    asyncio.run(test())
