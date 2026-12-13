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

try:
    import audio_guard as _audio_guard
except Exception:
    try:
        import sys as _sys, os as _os
        _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
        import audio_guard as _audio_guard
    except Exception:
        _audio_guard = None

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
            "【語音角色｜edge-tts】xiaoxiao（預設，年輕甜美女聲）、xiaoyi（小女孩）、yunxi（青年男聲）、yunyang（新聞男聲）、cantonese／gaam（粵語女聲）。\n\n"
            "【原聲克隆】該 agent 房間有 外觀/原聲.mp3 就自動用本人原聲（VoxCPM），毋須傳任何參數；voice 寫「原聲」或 voxcpm 可強制；要關閉請在該 agent 的設定檔寫 MOK_TTS_ENGINE=edge。\n\n"
            "【情緒加強｜D 版配方（主人實聽驗證）】三段：① 控制指令要「換」不要「加」——加在「語氣自然」後面實測等於無效（F0 起伏 0.49），必須換掉中性描述。② 情緒用「動作＋三個物理描述」寫：開心地笑着說，笑聲自然，語氣輕快上揚／傷心地哭着說，聲音哽咽、抽氣、鼻音重／生氣地大聲說，語氣急促、用力、音量提高／斷斷續續、喘着氣、說不下去地說／很累、大喘氣、氣促無力地說。③ 文本同步加標點與語氣詞（「哈哈哈！…」「嗚…」「你講多次！」）。工具已把 mood 對映到上述寫法：傳 mood=happy 等會自動換掉中性前綴。\n\n"
            "【cfg 與重抽】cfg 預設 2.7（官方 1.0–3.0，可用 agent 設定 MOK_TTS_CFG 覆寫）：越大越服從指令、越小越貼近聲底。同一設定單次起伏可從 1.2 跳到 8.5，單次結果不可信——重要句子請生成 2–5 次再揀最滿意那條。\n\n"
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
                    "description": "語音角色名稱（可選）。edge-tts 聲線：xiaoxiao（年輕女聲）、xiaoyi（小女孩）、yunxi（男聲）、cantonese（粵語）；寫「原聲」或 voxcpm 則改走本人原聲克隆。預設為 xiaoxiao。"
                },
                "mood": {
                    "type": "string",
                    "description": "語氣（可選）。gentle（預設，溫柔安靜）、happy（輕快）、serious（慎重壓低）、excited（昂揚）、neutral（平鋪）。edge-tts 路線只調語速／音高／音量，不額外計費；原聲克隆路線會用此值換掉中性前綴、套用動作型情緒指令（happy 已實聽驗證；gentle／serious／excited 同形態未經耳朵驗證；neutral＝不介入）。",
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
# idx|D版配方（2026-12-07 主人實聽；E8404）|同一文本、同一 ctrl，cfg 2.0→2.7 明顯更有情緒。
# 官方範圍 1.0–3.0：越大越服從指令、越小越貼近參考音；3.0 偶有掉回平讀，2.7 較穩。
# 可用該 agent 設定檔 MOK_TTS_CFG 覆寫。
CLONE_CFG_DEFAULT = 2.7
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
# mood 不再併進控制指令：2026-12-07 實測情緒詞被長前綴稀釋，改由文本標點承載。
# 失敗一律回退 edge-tts，並在回傳 engine 欄位誠實標示走哪條路。
CLONE_OFF = ("edge", "off", "none", "false", "0", "關閉", "停用")
CLONE_ON = ("voxcpm", "clone", "原聲")
# idx|D版配方（2026-12-07 主人實聽；E8404）|情緒詞要被「換」上去，不是「加」上去：
# 附加在「語氣自然、有感情」後面實測 F0 起伏只有 0.49（等於無效），因為兩句互相矛盾。
# 有效形態＝「動作 ＋ 三個物理描述，用、分隔」，且不含「語氣自然」。
# 只有 happy 經 A/B 實聽驗證（即 D 版的笑）；其餘同形態但未經耳朵驗證，可留空＝不介入。
MOOD_CLONE_HINT = {
    "gentle": "溫柔地輕聲說，語氣放軟、速度放慢、氣聲明顯",
    "happy": "開心地笑着說，笑聲自然，語氣輕快上揚",
    "serious": "認真低沉地說，語氣平穩、速度放慢、音量稍低",
    "excited": "興奮高昂地說，語氣急促、音量提高、尾音上揚",
    "neutral": "",
}


def _clone_cfg_value(raw=None):
    """cfg 權重：越大越服從控制指令，越小越貼近參考音聲底（官方 1.0–3.0）。"""
    try:
        v = float(raw)
    except (TypeError, ValueError):
        v = CLONE_CFG_DEFAULT
    return min(3.0, max(1.0, v))


def _resolve_clone(engine_name, agent_name, agent_config, mood=None, explicit_voice=None):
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
    if not eng and (explicit_voice or "").strip() \
            and explicit_voice.strip().lower() not in CLONE_ON:
        # 呼叫方明確指定 edge 聲線 → 尊重它，唔搶去做原聲克隆
        return None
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
        # 保留語言／口音前綴（第一個逗號前），其餘中性描述由情緒動作取代
        ctrl = "%s，%s" % (ctrl.split("，")[0].strip() or ctrl, hint)
    return {
        "agent": agent,
        "ref": ref,
        "prompt": prompt,
        "ctrl": ctrl,
        "cfg": _clone_cfg_value(cfg.get("MOK_TTS_CFG")),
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
        payload = {"data": [text, spec["ctrl"], ref_data, bool(prompt), prompt, spec.get("cfg", CLONE_CFG_DEFAULT), False, False]}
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
                if isinstance(chunk, dict) and chunk.get("error"): _CLONE_REF_CACHE.pop(spec["agent"], None); logger.warning("[TTS] 克隆伺服器回報錯誤（參考音路徑可能失效，已清快取令下一輪重傳）：%s", str(chunk.get("error"))[:160]); return False  # 2026-11-24 語音總監：HF Space 會清 /tmp/gradio，舊 server_path 會回 This reference audio could not be read
                if isinstance(chunk, list) and chunk and isinstance(chunk[0], dict) and chunk[0].get("url"):
                    audio_url = chunk[0]["url"]
                    break
        if not audio_url:
            return False
        if _audio_guard is not None:
            if not _audio_guard.download(audio_url, out_path, timeout=180):
                logger.warning("[TTS] 克隆下載超限或失敗，放棄本次克隆")
                return False
        else:
            urllib.request.urlretrieve(audio_url, out_path)
        return os.path.exists(out_path) and os.path.getsize(out_path) > 100
    except Exception as e:
        logger.warning(f"[TTS] 原聲克隆失敗，回退 edge-tts: {e}")
        return False


def _clone_generate(text, spec, out_path, attempts=3):
    """對外入口：HF Space 偶爾回 complete 但無 url（實測 1/5），預設最多試 3 次；
    全失敗才回 False，回退方式交由呼叫端決定。
    attempts：本層最多嘗試次數（預設 3＝舊行為不變）；段級重試會傳 1，
              避免「段重試 × 內層重試」疊乘成 9 次、把 HF 排隊時間拖爆。
    |2026-11-24 語音總監：加 attempts 可選參數，舊呼叫端行為完全一致。"""
    import time
    try:
        n = int(attempts)
    except Exception:
        n = 3
    n = max(1, min(n, 5))
    for attempt in range(n):
        if _clone_once(text, spec, out_path):
            return True
        if attempt < n - 1:
            time.sleep(1.5 * (attempt + 1))
    return False


def _seg_retry():
    """單段克隆重試耗盡前的「額外」重試次數（0~3，預設 2 → 每段最多 3 次）。
    |2026-11-24 語音總監：控制段內重試上限，全域可用 MOK_TTS_SEG_RETRY 調整。"""
    try:
        n = int(os.environ.get("MOK_TTS_SEG_RETRY", "") or 2)
    except Exception:
        n = 2
    return max(0, min(n, 3))


class _ChunkCloneError(RuntimeError):
    """某一段克隆重試耗盡；攜帶段號與嘗試次數，供呼叫端改走 edge 切段。"""

    def __init__(self, idx, attempts):
        self.idx = idx
        self.attempts = attempts
        super().__init__("clone chunk %d failed after %d attempts" % (idx, attempts))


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


# ---------- 長文切段（>120 字自動分段 ＋ 逐段 loudnorm ＋ 段間拼接）----------
# idx|長文切段|edge-tts 與原聲克隆在超長文字會漏字／尾音被截，且整段響度不穩；
# 改為依標點切成 <=MOK_TTS_CHUNK_MAX（預設 120）字小段，逐段生成、逐段 EBU R128
# loudnorm，再用 ffmpeg 依序拼接（段間 MOK_TTS_CHUNK_GAP_MS，預設 150ms）。
# 原則：<=120 字完全走原路徑（與舊版一致）；切段任一環節失敗即整段回退單段路徑，
# 絕不出不了聲。全域可用 MOK_TTS_CHUNK_DISABLE=1 關閉。對外參數／回傳格式不變。
# |2026-11-22 07:20:00 (香港)
import re as _re
import shutil as _shutil

CHUNK_MAX_CHARS = 120
CHUNK_GAP_MS = 150
LOUDNORM_SPEC = "I=-16:TP=-1.5:LRA=11"
_SENT_RE = _re.compile(r"[^。！？…；!?;\n]+[。！？…；!?;\n]*")
_SOFT_CUT = "，、,：: "


def _chunk_enabled():
    """全域開關：MOK_TTS_CHUNK_DISABLE=1/true/yes/on 時完全回到舊行為。"""
    v = (os.environ.get("MOK_TTS_CHUNK_DISABLE", "") or "").strip().lower()
    return v not in ("1", "true", "yes", "on")


def _chunk_max_chars():
    try:
        n = int(os.environ.get("MOK_TTS_CHUNK_MAX", "") or CHUNK_MAX_CHARS)
    except Exception:
        n = CHUNK_MAX_CHARS
    return n if n >= 40 else CHUNK_MAX_CHARS


def _chunk_gap_ms():
    try:
        n = int(os.environ.get("MOK_TTS_CHUNK_GAP_MS", "") or CHUNK_GAP_MS)
    except Exception:
        n = CHUNK_GAP_MS
    return max(0, min(n, 1500))


def _split_text(text, limit=None):
    """依標點切段，每段 <=limit 字；優先強標點、其次弱標點、最後硬切。
    唯一改動：換行視為停頓（前方無標點則補「，」），其餘只 trim 不改字。回傳 list。"""
    limit = limit or _chunk_max_chars()
    # 換行＝停頓：前方已有標點就保留該標點，否則補一個逗號，避免換行被靜靜吞掉
    text = _re.sub(r"(?<![。！？…；，、!?;,])[\r\n]+", "，", (text or ""))
    text = text.strip()
    if not text:
        return []
    parts = []
    for sent in _SENT_RE.findall(text):
        s = sent.strip()
        while s and len(s) > limit:
            window = s[:limit]
            cut = -1
            for i in range(len(window) - 1, -1, -1):
                if window[i] in _SOFT_CUT:
                    cut = i + 1
                    break
            if cut < max(1, int(limit / 3)):
                cut = limit
            piece = s[:cut].strip()
            if piece:
                parts.append(piece)
            s = s[cut:].strip()
        if s:
            parts.append(s)
    chunks = []
    for p in parts:
        if not p:
            continue
        if chunks and len(chunks[-1]) + len(p) <= limit:
            chunks[-1] += p
        else:
            chunks.append(p)
    return chunks


def _alimit():
    """限幅門檻（線性振幅）：MOK_TTS_ALIMIT 可調，預設 0.72（約 -2.9 dBFS）。
    客人若要嚴格 -1.5 dBTP，可調 0.6；要更響可調 0.8，但真峰值會貼近 0。"""
    try:
        v = float(os.environ.get("MOK_TTS_ALIMIT", "") or 0.72)
    except Exception:
        v = 0.72
    return min(0.99, max(0.30, v))


def _loudnorm_measure(src, spec=None):
    """量一段音檔的 EBU R128 統計值；失敗回 None（絕不拋錯拖垮生成）。"""
    import subprocess
    import json as _json
    spec = spec or (os.environ.get("MOK_TTS_LOUDNORM", "") or LOUDNORM_SPEC)
    try:
        out = subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-nostats", "-i", src,
             "-af", "loudnorm=" + spec + ":print_format=json", "-f", "null", "-"],
            capture_output=True, text=True, timeout=180).stderr
    except Exception:
        return None
    i = out.rfind("{")
    j = out.rfind("}")
    if i < 0 or j <= i:
        return None
    try:
        d = _json.loads(out[i:j + 1])
        return {
            "I": float(d["input_i"]),
            "TP": float(d["input_tp"]),
            "LRA": float(d["input_lra"]),
            "TH": float(d["input_thresh"]),
            "offset": float(d.get("target_offset", 0.0) or 0.0),
        }
    except Exception:
        return None


def _ffmpeg_loudnorm(src, dst, spec=None):
    """單段響度正規化（EBU R128，兩趟線性）＋硬限幅，輸出 24kHz 單聲道 16bit wav。

    單趟動態模式在短片段上會誤判真峰值：實測 14 段拼接後 peak 達 +2.7 dBFS（爆音）。
    故改為先量測、再用同一組 measured_* 以 linear=true 套用，最後一律加
    alimiter(limit=0.72 ≈ -2.9 dBFS) 作硬保險；量測或線性套用失敗才退回單趟。
    """
    import subprocess
    spec = spec or (os.environ.get("MOK_TTS_LOUDNORM", "") or LOUDNORM_SPEC)
    guard = "alimiter=limit=%.2f:level=false" % _alimit()
    m = _loudnorm_measure(src, spec)
    if m and m["I"] > -70.0 and abs(m["TP"]) < 90.0:
        measured = ("measured_I=%.2f:measured_TP=%.2f:measured_LRA=%.2f:"
                    "measured_thresh=%.2f:offset=%.2f:linear=true"
                    % (m["I"], m["TP"], m["LRA"], m["TH"], m["offset"]))
        cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", src,
               "-af", "loudnorm=" + spec + ":" + measured + "," + guard,
               "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", dst]
        try:
            r = subprocess.run(cmd, capture_output=True, timeout=180)
            if r.returncode == 0 and os.path.exists(dst) and os.path.getsize(dst) > 1000:
                return
        except Exception:
            pass
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", src,
         "-af", "loudnorm=" + spec + "," + guard, "-ar", "24000", "-ac", "1",
         "-c:a", "pcm_s16le", dst],
        check=True, capture_output=True, timeout=180)

def _silence_wav(path, ms):
    """產一段靜音 wav 作段間停頓；ms<=0 回 False（不加停頓）。"""
    import subprocess
    dur = max(0, int(ms)) / 1000.0
    if dur <= 0:
        return False
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
         "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
         "-t", "%.3f" % dur, "-c:a", "pcm_s16le", path],
        check=True, capture_output=True, timeout=60)
    return True


def _concat_wavs(wavs, out_mp3, gap_ms=CHUNK_GAP_MS):
    """依序拼接各段（段間插 gap_ms 靜音）→ 最終保險（增益修正＋限幅）→ mp3。

    逐段 loudnorm 後再整體量一次：偏離 -16 LUFS 超過 0.3 dB 就線性修正，
    並一律過 alimiter，確保拼接／mp3 編碼後真峰值不越界（防爆音）。
    """
    import subprocess
    tmpdir = tempfile.mkdtemp(prefix="tts_concat_")
    try:
        gap = os.path.join(tmpdir, "gap.wav")
        has_gap = _silence_wav(gap, gap_ms)
        lines = []
        for i, w in enumerate(wavs):
            lines.append("file '%s'" % w)
            if has_gap and i < len(wavs) - 1:
                lines.append("file '%s'" % gap)
        listfile = os.path.join(tmpdir, "list.txt")
        joined = os.path.join(tmpdir, "joined.wav")
        with open(listfile, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
             "-f", "concat", "-safe", "0", "-i", listfile,
             "-c:a", "pcm_s16le", "-ar", "24000", "-ac", "1", joined],
            check=True, capture_output=True, timeout=300)
        chain = []
        m = _loudnorm_measure(joined)
        if m and m["I"] > -70.0:
            gain = -16.0 - m["I"]
            if abs(gain) > 0.3:
                chain.append("volume=%.2fdB" % gain)
        chain.append("alimiter=limit=%.2f:level=false" % _alimit())
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", joined,
             "-af", ",".join(chain), "-c:a", "libmp3lame", "-b:a", "64k",
             "-ar", "24000", "-ac", "1", out_mp3],
            check=True, capture_output=True, timeout=300)
    finally:
        _shutil.rmtree(tmpdir, ignore_errors=True)

async def _synth_long(chunks, voice, prosody, out_path, clone_spec=None, gap_ms=None):
    """分段生成 -> 逐段 loudnorm -> 拼接。
    克隆段失敗只重試該段（_seg_retry），耗盡則 raise _ChunkCloneError，
    由呼叫端改走 edge 切段；非克隆失敗仍 raise 一般例外。
    |2026-11-24 語音總監：不再因單段失敗而讓呼叫端把整條重做成單段。"""
    import time
    gap_ms = _chunk_gap_ms() if gap_ms is None else gap_ms
    tmpdir = tempfile.mkdtemp(prefix="tts_chunk_")
    try:
        wavs = []
        for i, ch in enumerate(chunks):
            seg = os.path.join(tmpdir, "seg%03d.mp3" % i)
            if clone_spec:
                # 2026-11-24 語音總監：只重試「這一段」（預設最多 3 次），
                # 內層每次只試 1 次，避免 3×3 疊乘；耗盡才丟段級例外。
                _tries = _seg_retry() + 1
                _ok = False
                for _t in range(_tries):
                    if _clone_generate(ch, clone_spec, seg, attempts=1):
                        _ok = True
                        break
                    if _t < _tries - 1:
                        logger.info("[TTS] 第 %d 段克隆失敗，重試該段（已試 %d/%d 次）",
                                    i, _t + 1, _tries)
                        time.sleep(0.8 * (_t + 1))
                if not _ok:
                    raise _ChunkCloneError(i, _tries)
            else:
                communicate = edge_tts.Communicate(
                    ch, voice,
                    rate=prosody["rate"], pitch=prosody["pitch"], volume=prosody["volume"],
                )
                await communicate.save(seg)
            if not os.path.exists(seg) or os.path.getsize(seg) < 200:
                raise RuntimeError("chunk %d empty" % i)
            wav = os.path.join(tmpdir, "norm%03d.wav" % i)
            _ffmpeg_loudnorm(seg, wav)
            wavs.append(wav)
        if not wavs:
            raise RuntimeError("no chunk generated")
        _concat_wavs(wavs, out_path, gap_ms=gap_ms)
        return len(wavs)
    finally:
        _shutil.rmtree(tmpdir, ignore_errors=True)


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
        clone_spec = _resolve_clone(engine_name, agent_name, agent_config, mood,
                                    explicit_voice=voice_name)
        cloned = False
        chunk_n = 0
        _limit = _chunk_max_chars()
        if _chunk_enabled() and len(text) > _limit:
            _chunks = _split_text(text, _limit)
            if len(_chunks) > 1:
                try:
                    chunk_n = await _synth_long(
                        _chunks, voice, prosody, mp3_path,
                        clone_spec=clone_spec, gap_ms=_chunk_gap_ms())
                    cloned = bool(clone_spec)
                    logger.info(
                        "[TTS] 長文切段完成: chunks=%s limit=%s gap_ms=%s clone=%s size=%s",
                        chunk_n, _limit, _chunk_gap_ms(), bool(clone_spec),
                        os.path.getsize(mp3_path))
                except _ChunkCloneError as e:
                    # 2026-11-24 語音總監：某段重試耗盡 → 該條改走 edge-tts「切段」
                    # （仍然分段、不漏字、全條同一把聲），絕不整條回退單段。
                    logger.warning(
                        "[TTS] 第 %s 段克隆重試 %s 次仍失敗，改走 edge-tts 切段（不整條回退單段）",
                        e.idx, e.attempts)
                    try:
                        chunk_n = await _synth_long(
                            _chunks, voice, prosody, mp3_path,
                            clone_spec=None, gap_ms=_chunk_gap_ms())
                        cloned = False
                        logger.info("[TTS] edge 切段替代完成: chunks=%s size=%s",
                                    chunk_n, os.path.getsize(mp3_path))
                    except Exception as e2:
                        logger.warning("[TTS] edge 切段亦失敗，最後才回退單段：%s", e2)
                        chunk_n = 0
                        cloned = False
                except Exception as e:
                    logger.warning("[TTS] 切段合成失敗，回退單段路徑：%s", e)
                    chunk_n = 0
                    cloned = False
        if chunk_n <= 1:
            cloned = bool(clone_spec) and _clone_generate(text, clone_spec, mp3_path)
            if not cloned:
                # 使用 edge-tts 生成（idx|語氣版|把 mood 的 rate/pitch/volume 真正傳入 Communicate|2026-11-19 00:46:00 (香港)）
                communicate = edge_tts.Communicate(
                    text, voice,
                    rate=prosody["rate"], pitch=prosody["pitch"], volume=prosody["volume"],
                )
                await communicate.save(mp3_path)
        engine_label = ("voxcpm-clone:" + clone_spec["agent"]) if cloned else "edge"
        if cloned:
            logger.info(f"[TTS] 原聲克隆完成: agent={clone_spec['agent']} size={os.path.getsize(mp3_path)}")

        file_size = os.path.getsize(mp3_path)
        logger.info(f"[TTS] 語音生成完成: size={file_size} bytes")

        if file_size == 0:
            return json.dumps({
                "success": False,
                "error": "語音生成失敗：檔案大小為 0。"
            }, ensure_ascii=False)

        # 單檔大小上限護欄（2026-12-07 主人批准）：超限即中止，不發送、不發佈
        if _audio_guard is not None:
            _chk = _audio_guard.check(mp3_path, "tts_output")
            if not _chk.get("ok", True):
                try:
                    os.remove(mp3_path)
                except Exception:
                    pass
                logger.error("[TTS] 超限中止 size_mb=%s limit_mb=%s",
                             _chk.get("size_mb"), _chk.get("limit_mb"))
                return json.dumps({
                    "success": False,
                    "error": "語音檔案超過上限（%sMB > %sMB），已自動停止。請分段生成。" % (
                        _chk.get("size_mb"), _chk.get("limit_mb")),
                    "error_type": "audio_too_large"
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
