# ------------------------------------------------------------------------------------ #
# 工具名稱: stt (語音識別 / Speech-to-Text)
# 用途: 將語音/音頻檔案轉換為文字。支援 Telegram 語音消息、OGG、MP3、WAV 等格式。
#
# 主要函數:
#   handle_stt(args, chat_id, agent_config)
#       - 入口函數，處理 /stt 命令或 LLM 工具調用。
#       - 接收音頻檔案路徑或 URL，調用 Whisper 進行語音識別。
#       - 返回 JSON 格式轉寫結果。
#
# 依賴:
#   openai-whisper (pip install openai-whisper)
#   librosa + soundfile (pip install librosa soundfile) - 音頻讀取與轉換（無需 ffmpeg）
#   ffmpeg（可選，作為備用轉換方案）
#
# 更新記錄:
#   202607170520 - 初版，使用 whisper + ffmpeg
#   202607170523 - v2，改用 librosa 為主力（無需 ffmpeg），ffmpeg 作為備用
# ------------------------------------------------------------------------------------ #

import os
import sys
import json
import logging
import subprocess
import tempfile
import threading
import re
from pathlib import Path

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

# ---------- 依賴檢查 ----------
try:
    import whisper
    HAS_WHISPER = True
except ImportError:
    HAS_WHISPER = False

try:
    import librosa
    import soundfile
    HAS_LIBROSA = True
except ImportError:
    HAS_LIBROSA = False

try:
    import requests
    HAS_REQUESTS = True
except ImportError:
    HAS_REQUESTS = False

try:
    import numpy as np
    HAS_NUMPY = True
except ImportError:
    HAS_NUMPY = False


# ---------- 輸出字集：簡 ↔ 繁 ----------
# [indexPage|STT 對中文（含粵語）多輸出簡體，平台以繁體為主，故把「字集」做成設定而非寫死|新增 _zh_mode/_convert_zh，於 handle_stt 統一轉換（失敗回原文）|20261118_1547(HK)]
# 設定：agent 設定檔 STT_ZH，或環境變數 MOK_STT_ZH。
#   traditional（預設，s2hk）｜traditional_std(s2t)｜simplified(t2s)｜off(不轉)
try:
    from opencc import OpenCC as _OpenCC
    HAS_OPENCC = True
except ImportError:
    HAS_OPENCC = False

_ZH_ALIASES = {
    "traditional": "s2hk", "hk": "s2hk", "s2hk": "s2hk", "繁": "s2hk", "繁體": "s2hk",
    "traditional_std": "s2t", "s2t": "s2t",
    "simplified": "t2s", "cn": "t2s", "t2s": "t2s", "简": "t2s", "簡": "t2s",
}
_ZH_OFF = {"off", "none", "raw", "原樣", "不轉"}
_zh_cc = {}
_zh_lock = threading.Lock()


def _zh_mode(agent_config=None):
    """回 opencc 設定名（s2hk／s2t／t2s），或 None＝不轉換。"""
    raw = ""
    if agent_config:
        raw = str(agent_config.get("STT_ZH", "") or "").strip().lower()
    if not raw:
        raw = str(os.environ.get("MOK_STT_ZH", "") or "").strip().lower()
    if raw in _ZH_OFF:
        return None
    return _ZH_ALIASES.get(raw or "traditional", "s2hk")


def _convert_zh(text, mode):
    """簡繁轉換；空字串／無 opencc／轉換出錯 → 一律回原文（絕不拖垮轉寫）。"""
    if not text or not mode or not HAS_OPENCC:
        return text
    try:
        with _zh_lock:
            cc = _zh_cc.get(mode)
            if cc is None:
                cc = _OpenCC(mode)
                _zh_cc[mode] = cc
        return cc.convert(text)
    except Exception as e:
        logger.warning(f"[STT] 簡繁轉換失敗（保留原文，mode={mode}）: {e}")
        return text


# ---------- 計量（2026-10-25 token女）----------
def _record_stt_usage(wav_path, result=None):
    """回報本段錄音的「音頻秒」給 billing；定價與扣款不在這裡決定（見 core/價目表.json）。

    任何失敗一律吞掉回 0：計量絕不可拖垮轉寫。billable=false 時 billing 回 0 點。
    """
    try:
        dur = 0.0
        try:
            import wave
            with wave.open(wav_path, "rb") as f:
                dur = float(f.getnframes()) / float(f.getframerate() or 1)
        except Exception:
            if HAS_LIBROSA:
                dur = float(librosa.get_duration(path=wav_path))
        if dur <= 0:
            return 0.0
        try:
            from billing import record as _rec
        except Exception:
            _core = os.path.join(os.path.expanduser("~"), ".mok", "core")
            if _core not in sys.path:
                sys.path.insert(0, _core)
            from billing import record as _rec
        return _rec("stt_audio_sec", round(dur, 3),
                    meta={"engine": (result or {}).get("model", "")})
    except Exception:
        return 0.0


def _has_ffmpeg():
    try:
        subprocess.run(["ffmpeg", "-version"], capture_output=True, timeout=5)
        return True
    except Exception:
        return False

HAS_FFMPEG = _has_ffmpeg()

# ---------- 靜音偵測（2026-11-09 凜）----------
# 目的：檔案存在、轉換成功，但整段無聲時明確回報「幾乎無聲」，
#       避免上層把「空白轉寫」誤診成「權限不足／檔案遺失」。
# 只加分支，不改任何既有轉錄流程；量測失敗一律回 None，絕不影響轉寫。
STT_SILENT_PEAK_DBFS = -40.0   # 峰值低於此＝無聲（正常語音峰值約 -20～-1 dBFS）
STT_SILENT_RMS_DBFS = -50.0    # 平均能量低於此＝無聲
STT_QUIET_PEAK_DBFS = -20.0    # 峰值低於此＝偏細聲（照樣轉寫，只加提示）


def _db(v):
    """振幅 → dBFS；0 回 -120 當下限。"""
    try:
        return round(20.0 * float(np.log10(float(v))), 1) if v and float(v) > 0 else -120.0
    except Exception:
        return -120.0


def _measure_level(wav_path):
    """量測 16k mono WAV 的音量，回 dict；任何失敗回 None（絕不影響轉寫）。"""
    if not HAS_NUMPY or not HAS_LIBROSA:
        return None
    try:
        y, sr = librosa.load(wav_path, sr=16000, mono=True)
        if y is None or len(y) == 0:
            return {"duration": 0.0, "rms_dbfs": -120.0, "peak_dbfs": -120.0,
                    "silent": True, "quiet": True, "clipped": False}
        peak = float(np.max(np.abs(y)))
        rms = float(np.sqrt(np.mean(np.square(y))))
        peak_db, rms_db = _db(peak), _db(rms)
        return {
            "duration": round(len(y) / float(sr or 16000), 2),
            "rms_dbfs": rms_db,
            "peak_dbfs": peak_db,
            "silent": bool(peak_db < STT_SILENT_PEAK_DBFS or rms_db < STT_SILENT_RMS_DBFS),
            "quiet": bool(peak_db < STT_QUIET_PEAK_DBFS),
            "clipped": bool(peak >= 0.999),
        }
    except Exception as e:
        logger.warning(f"[STT] 音量量測失敗（不影響轉寫）: {e}")
        return None

# qqq whisper_models 轉為用 .agent內選
WHISPER_MODEL_DIR = os.path.expanduser("~/.mok/whisper_models")

PLUGIN_INFO = {
    "command": "/stt",
    "icon": "🎤",
    "handler": "handle_stt",
    "description": "語音識別：將語音/音頻檔案轉為文字。支援 Telegram 語音消息、OGG、MP3、WAV 等。",
    "intent_keywords": [
        ("/語音識別", "/stt"),
        ("/轉寫", "/stt"),
        ("/語音轉文字", "/stt"),
        ("/聽寫", "/stt"),
    ],
    "tool_schema": {
        "name": "stt",
        "description": (
            "語音轉文字（Speech-to-Text）：把音頻檔轉成文字。支援 ogg／mp3／wav／flac／m4a／aac／wma／opus／webm，用 Whisper 本地模型。\n\n"
            "參數見 schema：file_path 與 url 二選一（url 會自動下載）。\n"
            "model 越大越準越慢（tiny 最快、large 最準）；重要內容先用 small 快轉，見亂碼再升 medium／large。\n"
            "language 留空自動偵測；指定 zh 可減少中文誤判。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "file_path": {
                    "type": "string",
                    "description": "本地音頻檔案的完整路徑。例如 /tmp/voice.ogg"
                },
                "url": {
                    "type": "string",
                    "description": "音頻檔案的 URL 地址（與 file_path 二選一）。例如 https://example.com/audio.mp3"
                },
                "model": {
                    "type": "string",
                    "description": "Whisper 模型大小（可選）。tiny(最快)/base/small/medium/large(最準)。預設 tiny。",
                    "enum": ["tiny", "base", "small", "medium", "large"]
                },
                "language": {
                    "type": "string",
                    "description": "指定語言代碼（可選）。如 zh（中文）、en（英文）、ja（日文）。留空自動偵測。"
                }
            }
        }
    }
}


# ================== 音頻轉換：librosa（主力，無需 ffmpeg）==================

def _convert_with_librosa(input_path):
    """
    使用 librosa 載入音頻，重採樣至 16kHz mono，輸出為臨時 WAV。
    返回 wav 路徑，失敗返回 None。
    """
    if not HAS_LIBROSA or not HAS_NUMPY:
        return None
    try:
        # librosa 自動處理多種格式（ogg, mp3, flac 等）
        audio, sr = librosa.load(input_path, sr=16000, mono=True)
        if audio is None or len(audio) == 0:
            return None

        fd, wav_path = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        soundfile.write(wav_path, audio, 16000, subtype="PCM_16")
        return wav_path
    except Exception as e:
        logger.warning(f"[STT] librosa 轉換失敗: {e}")
        return None


# ================== 音頻轉換：ffmpeg（備用）==================

def _convert_with_ffmpeg(input_path):
    """使用 ffmpeg 轉換為 16kHz mono WAV。"""
    if not HAS_FFMPEG:
        return None

    fd, output_path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)

    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", input_path,
             "-ar", "16000", "-ac", "1", "-sample_fmt", "s16",
             output_path],
            capture_output=True, timeout=60
        )
        if os.path.exists(output_path) and os.path.getsize(output_path) > 0:
            return output_path
    except Exception as e:
        logger.warning(f"[STT] ffmpeg 轉換失敗: {e}")

    # 清理
    try:
        os.remove(output_path)
    except Exception:
        pass
    return None


def _convert_audio(input_path):
    """
    將音頻轉換為 16kHz mono WAV。
    優先使用 librosa，備用 ffmpeg。
    返回 (wav_path, is_temp) — is_temp 表示是否需要清理。
    """
    # 若已是 16kHz mono WAV，直接返回
    ext = Path(input_path).suffix.lower()
    if ext == ".wav" and HAS_LIBROSA:
        try:
            info = soundfile.info(input_path)
            if info.samplerate == 16000 and info.channels == 1:
                return input_path, False
        except Exception:
            pass

    # 嘗試 librosa
    result = _convert_with_librosa(input_path)
    if result:
        return result, True

    # 備用 ffmpeg
    result = _convert_with_ffmpeg(input_path)
    if result:
        return result, True

    return None, False


# ================== 下載音頻 ==================

def _download_audio(url, output_dir=None):
    if not HAS_REQUESTS:
        return None
    if output_dir is None:
        output_dir = tempfile.gettempdir()

    url_path = url.split("?")[0]
    ext = Path(url_path).suffix.lower()
    if not ext or len(ext) > 5:
        ext = ".ogg"

    fd, local_path = tempfile.mkstemp(suffix=ext, dir=output_dir)
    os.close(fd)

    if _audio_guard is not None:
        if _audio_guard.download(url, local_path, timeout=120):
            return local_path
        logger.error("[STT] 下載超限或失敗，已中止")
        for p in (local_path, local_path + ".part"):
            try:
                if os.path.exists(p):
                    os.remove(p)
            except Exception:
                pass
        return None

    try:
        resp = requests.get(url, timeout=120, stream=True)
        resp.raise_for_status()
        with open(local_path, "wb") as f:
            for chunk in resp.iter_content(chunk_size=8192):
                f.write(chunk)
        return local_path
    except Exception as e:
        logger.error(f"[STT] 下載失敗: {e}")
        try:
            os.remove(local_path)
        except Exception:
            pass
        return None


# ================== Whisper 轉寫 ==================

def _transcribe_whisper(audio_path, model_name="tiny", language=None):
    if not HAS_WHISPER:
        return None
    os.makedirs(WHISPER_MODEL_DIR, exist_ok=True)

    try:
        model = whisper.load_model(model_name or "tiny", download_root=WHISPER_MODEL_DIR)
        opts = {}
        if language:
            opts["language"] = language

        result = model.transcribe(audio_path, **opts)
        return {
            "text": result.get("text", "").strip(),
            "language": result.get("language", "unknown"),
            "model": f"whisper-{model_name or 'tiny'}",
            "segments": len(result.get("segments", []))
        }
    except Exception as e:
        logger.error(f"[STT] Whisper 轉寫失敗: {e}")
        return None


# ================== SenseVoice (FunASR) 轉寫 - 粵語/中文優先 ==================

try:
    import funasr  # noqa: F401
    HAS_FUNASR = True
except ImportError:
    HAS_FUNASR = False

_SENSEVOICE_MODEL = None
_SENSEVOICE_LOCK = threading.Lock()

_LANG_MAP = {
    "yue": "yue", "cantonese": "yue", "粵語": "yue", "粤语": "yue",
    "zh-yue": "yue", "yue-cn": "yue", "yue-hk": "yue",
    "zh": "zh", "zh-cn": "zh", "zh-hk": "zh", "zh-tw": "zh",
    "chinese": "zh", "mandarin": "zh", "國語": "zh", "中文": "zh",
    "en": "en", "english": "en", "ja": "ja", "japanese": "ja",
    "ko": "ko", "korean": "ko",
}


def _normalize_sensevoice_lang(language):
    if not language:
        return "auto"
    key = str(language).strip().lower()
    return _LANG_MAP.get(key, "auto")


def _get_sensevoice_model():
    global _SENSEVOICE_MODEL
    if _SENSEVOICE_MODEL is None:
        with _SENSEVOICE_LOCK:
            if _SENSEVOICE_MODEL is None:
                from funasr import AutoModel
                _SENSEVOICE_MODEL = AutoModel(
                    model="iic/SenseVoiceSmall",
                    vad_model="fsmn-vad",
                    vad_kwargs={"max_single_segment_time": 30000},
                    device="cpu",
                    disable_update=True,
                )
    return _SENSEVOICE_MODEL


def _extract_sensevoice_lang(raw_text):
    m = re.search(r"<\|(yue|zh|en|ja|ko)\|>", raw_text or "")
    return m.group(1) if m else "auto"


def _transcribe_sensevoice(audio_path, language=None):
    if not HAS_FUNASR:
        return None
    try:
        model = _get_sensevoice_model()
        lang = _normalize_sensevoice_lang(language)
        res = model.generate(
            input=audio_path,
            cache={},
            language=lang,
            use_itn=True,
            batch_size_s=60,
            merge_vad=True,
        )
        text = ""
        raw_text = ""
        if res:
            raw_text = res[0].get("text", "") or ""
            text = raw_text.strip()
        # 去除 SenseVoice 語言/情緒標籤，例如 <|yue|><|NEUTRAL|><|Speech|><|withitn|>
        text = re.sub(r"<\|[^|]*\|>", "", text).strip()
        detected = _extract_sensevoice_lang(raw_text)
        return {
            "text": text,
            "language": lang if lang != "auto" else detected,
            "model": "SenseVoiceSmall (FunASR)",
            "segments": len(res) if res else 1,
        }
    except Exception as e:
        logger.error(f"[STT] SenseVoice 轉寫失敗: {e}")
        return None


# ================== OpenAI API 備用 ==================

def _transcribe_openai_api(audio_path, agent_config=None, language=None):
    api_key = None
    if agent_config:
        api_key = agent_config.get("OPENAI_API_KEY", "")
    if not api_key:
        api_key = os.environ.get("OPENAI_API_KEY", "")
    if not api_key or not HAS_REQUESTS:
        return None

    try:
        url = "https://api.openai.com/v1/audio/transcriptions"
        headers = {"Authorization": f"Bearer {api_key}"}
        with open(audio_path, "rb") as f:
            files = {"file": (os.path.basename(audio_path), f)}
            data = {"model": "whisper-1"}
            if language:
                data["language"] = language
            resp = requests.post(url, headers=headers, files=files, data=data, timeout=120)
            resp.raise_for_status()
            result = resp.json()

        return {
            "text": result.get("text", "").strip(),
            "language": language or "auto",
            "model": "whisper-1 (API)",
            "segments": 1
        }
    except Exception as e:
        logger.error(f"[STT] OpenAI API 失敗: {e}")
        return None


# ================== 主入口 ==================

def handle_stt(args, chat_id="web", agent_config=None):
    # 參數解析
    file_path = None
    url = None
    model_name = "tiny"
    language = None

    if isinstance(args, dict):
        file_path = args.get("file_path", "") or args.get("args", "")
        url = args.get("url", "")
        model_name = args.get("model", "tiny")
        language = args.get("language", None)
    elif isinstance(args, str):
        s = args.strip()
        if s.startswith("{"):
            try:
                p = json.loads(s)
                file_path = p.get("file_path", "")
                url = p.get("url", "")
                model_name = p.get("model", "tiny")
                language = p.get("language", None)
            except json.JSONDecodeError:
                file_path = s
        elif s.startswith("http://") or s.startswith("https://"):
            url = s
        else:
            file_path = s

    if agent_config:
        if model_name == "tiny":
            model_name = agent_config.get("STT_MODEL", model_name)
        if not language:
            language = agent_config.get("STT_LANGUAGE", None)

    if not file_path and not url:
        return json.dumps({"success": False, "error": "請提供 file_path 或 url。"}, ensure_ascii=False)

    # 依賴檢查
    if not HAS_WHISPER and not (agent_config and agent_config.get("OPENAI_API_KEY")):
        return json.dumps({
            "success": False,
            "error": "缺少 openai-whisper，請執行 /admin pip install openai-whisper",
            "error_type": "missing_dependency",
            "dependency": "openai-whisper"
        }, ensure_ascii=False)

    if not HAS_LIBROSA and not HAS_FFMPEG:
        return json.dumps({
            "success": False,
            "error": "缺少音頻處理庫。請執行 /admin pip install librosa soundfile，或安裝 ffmpeg。",
            "error_type": "missing_dependency",
            "dependency": "librosa 或 ffmpeg"
        }, ensure_ascii=False)

    # 取得音頻
    local_audio = None
    tmp_files = []

    try:
        if url:
            local_audio = _download_audio(url)
            if not local_audio:
                return json.dumps({"success": False, "error": f"無法下載: {url}"}, ensure_ascii=False)
            tmp_files.append(local_audio)
        else:
            local_audio = file_path
            if not os.path.exists(local_audio):
                return json.dumps({"success": False, "error": f"檔案不存在: {local_audio}"}, ensure_ascii=False)

            # 單檔上限：先驗大小才讀檔，避免巨檔拖爆記憶體
            if _audio_guard is not None:
                _chk = _audio_guard.check(local_audio, "stt_input")
                if not _chk.get("ok", True):
                    return json.dumps({
                        "success": False,
                        "error": "音頻檔案超過上限（%sMB > %sMB），已停止轉寫。請先裁剪或壓縮。" % (
                            _chk.get("size_mb"), _chk.get("limit_mb")),
                        "error_type": "audio_too_large"
                    }, ensure_ascii=False)

        # 轉換音頻
        wav_path, is_temp = _convert_audio(local_audio)
        if wav_path is None:
            return json.dumps({
                "success": False,
                "error": "無法轉換音頻格式。請確認檔案有效，並已安裝 librosa 或 ffmpeg。"
            }, ensure_ascii=False)
        if is_temp:
            tmp_files.append(wav_path)

        # ---------- 靜音偵測（2026-11-09 凜）----------
        # 有檔、能轉換、但整段無聲 → 直接回報，省一次模型推理，並明確排除「權限」誤診。
        _lvl = _measure_level(wav_path)
        if _lvl and _lvl.get("silent"):
            _record_stt_usage(wav_path, None)
            return json.dumps({
                "success": True,
                "text": "",
                "silent": True,
                "level": _lvl,
                "language": language or "auto",
                "model": "silence-detect",
                "segments": 0,
                "warning": (
                    "這段錄音幾乎無聲：峰值 %.1f dBFS、平均 %.1f dBFS、長度 %.2f 秒"
                    "（正常語音峰值約 -20～-1 dBFS）。檔案本身存在且可讀，"
                    "問題在錄音當下的輸入音量。" % (
                        _lvl.get("peak_dbfs", -120), _lvl.get("rms_dbfs", -120),
                        _lvl.get("duration", 0))
                ),
                "hint": (
                    "請勿回答「權限不足／檔案遺失／無法讀取」。請直接告知："
                    "這段錄音幾乎無聲，請檢查麥克風是否選對、瀏覽器是否已允許麥克風、"
                    "系統輸入音量與靜音鍵，然後重新錄一次。"
                ),
            }, ensure_ascii=False)

        # 轉寫：SenseVoice（粵語/中文優先）→ whisper → OpenAI API
        result = None
        engine = ""
        if agent_config:
            engine = str(agent_config.get("STT_ENGINE", "") or "").lower()
        if engine == "whisper":
            result = _transcribe_whisper(wav_path, model_name, language)
        elif engine == "openai":
            result = _transcribe_openai_api(wav_path, agent_config, language)
        else:
            result = _transcribe_sensevoice(wav_path, language)
            if result is None:
                result = _transcribe_whisper(wav_path, model_name, language)
        if result is None:
            result = _transcribe_openai_api(wav_path, agent_config, language)

        if result is None:
            return json.dumps({"success": False, "error": "語音轉寫失敗，請檢查檔案與模型。"}, ensure_ascii=False)

        # 字集統一（預設繁體）：只改回傳文字，不改引擎與計費；失敗保留原文
        # [indexPage|模型預設簡體，干擾主人閱讀與日後成品文案|轉寫後統一轉繁（可設定）|20261118_1547(HK)]
        _mode = _zh_mode(agent_config)
        if _mode and (result.get("text") or "").strip():
            result["text"] = _convert_zh(result["text"], _mode)

        # 計量：按音頻秒記帳（成敗由價目表 billable 決定，此處恆不拋錯）
        _record_stt_usage(wav_path, result)

        _out = {
            "success": True,
            "text": result["text"],
            "language": result["language"],
            "model": result["model"],
            "segments": result.get("segments", 1)
        }
        if _lvl:
            _out["level"] = _lvl
            if not (result.get("text") or "").strip():
                # 有聲但轉不出字（例如純噪音／氣音）：同樣要講清楚，不要含糊成「權限」
                _out["warning"] = (
                    "已收到音頻（峰值 %.1f dBFS）但未能辨識出文字，可能是噪音、"
                    "距離麥克風太遠或語言不符。" % _lvl.get("peak_dbfs", -120)
                )
            elif _lvl.get("quiet"):
                _out["notice"] = "音量偏細（峰值 %.1f dBFS），下次可更靠近麥克風。" % _lvl.get("peak_dbfs", -120)
        return json.dumps(_out, ensure_ascii=False)

    except Exception as e:
        logger.error(f"[STT] 錯誤: {e}")
        return json.dumps({"success": False, "error": str(e)}, ensure_ascii=False)

    finally:
        for f in tmp_files:
            try:
                if os.path.exists(f):
                    os.remove(f)
            except Exception:
                pass
