# -*- coding: utf-8 -*-
"""
會員系統補丁 v1.0
=================
【方案 B 實作】不動 mok_web.py / mokagi.py 核心，以保丁（補丁）方式掛載。

功能：
  1. 多用戶帳密登入（註冊 / 登入 / 登出），取代匿名 UUID 隔離
  2. 付費分級：free / pro / vip 方案，不同方案可用不同 agent
  3. token 用量統計 + 餘額不足自動停止

架構：
  - 資料庫：本目錄 member.db（users / plans / usage）
  - 攔截：patch mokagi.process_message → 檢查登入、權限、餘額，用完扣款
  - 頁面：/login /register /logout /member（render_template_string 內嵌，無需改 Flask 模板設定）

管理：
  - 預設管理員 admin / admin123（請登入後盡快在 member.db 改密碼）
  - 加方案：INSERT INTO plans ...
"""

import sys, os, sqlite3, time, json, hashlib, secrets, threading, hmac, asyncio
from functools import wraps

main = sys.modules.get('__main__')          # mok_web 核心模組（被 exec 載入時 __main__ 即 mok_web）
import mokagi as _mokagi                     # 原始 mokagi 模組

# ---------- Flask 物件 ----------
try:
    from flask import request, session, redirect, url_for, jsonify, render_template_string, abort, flash
except Exception as _e:
    print(f"[會員系統] flask import 失敗: {_e}")
    request = session = redirect = url_for = jsonify = render_template_string = abort = flash = None

app = getattr(main, 'app', None)             # Flask app 實例

# ---------- 路徑與設定 ----------
_PATCH_DIR = os.path.dirname(os.path.abspath(__file__))
MEMBER_DB = os.path.join(_PATCH_DIR, 'member.db')

# 固定 session secret：避免每次重啟後 session 全失效
# 這不會影響多用戶 / 多 agent 並行；它只影響 Flask 註記與驗簽 session cookie。
# 若要更換，請在環境變數中設定：MEMBER_SECRET_KEY（或 MOK_MEMBER_SECRET_KEY）
if app is not None:
    try:
        secret = (
            os.environ.get('MEMBER_SECRET_KEY')
            or os.environ.get('MOK_MEMBER_SECRET_KEY')
            or 'mok_member_fixed_secret_20260917'
        )
        app.config['SECRET_KEY'] = secret
    except Exception:
        pass

# 方案預設（可於 member.db plans 表覆寫）
DEFAULT_PLANS = {
    'free': {'agents': ['凜', '客服', '稚', '春', '備', '卓', '現'], 'monthly_tokens': 50000, 'desc': '免費版：基礎 agent 可用'},
    'pro':  {'agents': ['*'], 'monthly_tokens': 500000, 'desc': '專業版：全部 agent 可用'},
    'vip':  {'agents': ['*'], 'monthly_tokens': 2000000, 'desc': '尊貴版：全部 agent + 高額度'},
}

# ---------- 統一計費：HK$ 顯示（唯一價格源：core/mok_price.py） ----------
#   ⚠️ 收費標準只在 core/mok_price.py 定義，本檔不硬編價；讀不到才退回內建預設（HK$68 / 百萬 token）。
try:
    from mok_price import price_per_token as _mok_price_per_token
    PRICE_PER_TOKEN_HKD = _mok_price_per_token()
except Exception:
    try:
        from mok_token import price_per_token as _mok_price_per_token
        PRICE_PER_TOKEN_HKD = _mok_price_per_token()
    except Exception:
        PRICE_PER_TOKEN_HKD = 0.000068


def _hkd(tokens):
    """token 數 -> HK$ 顯示字串（算法同「MOKAGI 用量帳單」頁；負數照顯示不夾成 0）

    例：6,655,772 -> 'HK$452.59'；-6,155,772 -> '-HK$418.59'
    """
    try:
        v = float(tokens or 0) * PRICE_PER_TOKEN_HKD
    except Exception:
        return u'HK$0.00'
    sign = u'-' if v < 0 else u''
    a = abs(v)
    if a < 0.01:
        return sign + u'HK$' + format(a, u'.4f')
    if a < 1:
        return sign + u'HK$' + format(a, u'.3f')
    return sign + u'HK$' + format(a, u',.2f')


# 訪客模式：False=未登入不能聊天（嚴格多用戶）；True=未登入可用預設額度
ALLOW_GUEST_CHAT = False
# token女 2026-10-24：原 GUEST_DAILY_TOKENS=10000 為死代碼（全檔零引用）→ 改為真正生效的月額閘
GUEST_MONTHLY_TOKENS = int(os.environ.get('MOK_guest_monthly_tokens') or 50000)  # 訪客每月免費額度（主人核定 5 萬）；0=不限
#   設計：只擋「開新一輪」，不擋「跑完當前一輪」→ 訪客不會體驗中斷（沿用主人核定之故意透支原則）

# ---------- token女 2026-10-24：單輪上限 / 訪客輪次閘 / 訪客欠款 ----------
#   主人核定：單輪硬上限 20 萬 token；訪客每日最多 3 輪；訪客用量記欠款，登入或註冊帶入 paid。
#   開關：2026-10-25 主人親口下令「開訪客匿名使用」→ 預設值改為 1（開放）。
#   仍保留環境變數 MOK_guest_chat=0 可即時關閉，無需改碼。
ROUND_TOKEN_CAP = int(os.environ.get('MOK_round_token_cap') or 200000)   # 0 = 不限
ROUND_WATCH_INTERVAL = 2.0                                              # 秒；監看 token_usage 增量
GUEST_DAILY_ROUNDS = int(os.environ.get('MOK_guest_daily_rounds') or 3)  # 0 = 不限（每個訪客身分）
GUEST_IP_DAILY_ROUNDS = int(os.environ.get('MOK_guest_ip_daily_rounds') or 10)  # 0 = 不限（每個 IP；堵清 cookie 換 sid）
GUEST_CHAT_ENABLED = (os.environ.get('MOK_guest_chat') if os.environ.get('MOK_guest_chat') not in (None, '') else '1') == '1'  # 2026-10-25 主人核定：預設開放匿名訪客；設 MOK_guest_chat=0 可即時關閉

# ---------- 資料庫 ----------
_db_lock = threading.Lock()

def _connect():
    conn = sqlite3.connect(MEMBER_DB, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn

def _init_db():
    with _db_lock, _connect() as conn:
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            plan TEXT DEFAULT 'free',
            balance_tokens INTEGER DEFAULT 0,
            monthly_used INTEGER DEFAULT 0,
            month_key TEXT DEFAULT '',
            created_at REAL NOT NULL,
            last_login REAL
        );
        CREATE TABLE IF NOT EXISTS plans (
            plan TEXT PRIMARY KEY,
            agents TEXT NOT NULL DEFAULT '[]',
            monthly_tokens INTEGER DEFAULT 0,
            desc TEXT DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS usage (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            agent TEXT,
            tokens INTEGER DEFAULT 0,
            ts REAL NOT NULL
        );
        ''')
        # ★ 2026-10-27 蹤：訪客追蹤三欄（agent / ip / first_referrer）＋轉化對應 view
        #   先 CREATE IF NOT EXISTS 再逐欄 ALTER：guest_usage 未必由本補丁建立（本檔原本只讀寫它），
        #   只寫 ALTER 會因補丁載入順序而靜默失敗。全程冪等、不改既有資料、舊行留 NULL。
        try:
            conn.execute('CREATE TABLE IF NOT EXISTS guest_usage (guest_id TEXT NOT NULL, month TEXT NOT NULL, plan TEXT, used INTEGER NOT NULL DEFAULT 0, first_ts REAL, last_ts REAL, hour_key TEXT, hour_used INTEGER NOT NULL DEFAULT 0, agent TEXT, ip TEXT, first_referrer TEXT, PRIMARY KEY (guest_id, month))')
            conn.execute('CREATE TABLE IF NOT EXISTS auth_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, username TEXT, action TEXT, detail TEXT, ip TEXT)')
            _gcols = [r[1] for r in conn.execute('PRAGMA table_info(guest_usage)').fetchall()]
            for _col, _ddl in (('agent', 'ALTER TABLE guest_usage ADD COLUMN agent TEXT'),
                               ('ip', 'ALTER TABLE guest_usage ADD COLUMN ip TEXT'),
                               ('first_referrer', 'ALTER TABLE guest_usage ADD COLUMN first_referrer TEXT')):
                if _col not in _gcols:
                    conn.execute(_ddl)
                    print('[會員系統] guest_usage.%s 已建立' % _col)
            # 轉化對應（guest -> 會員）；來源=_merge_guest_debt 的 auth_audit 紀錄，
            # detail 固定 'guest=<gid> tokens=<n>'，用 substr 比對而非 LIKE（gid 可含 _ 與 %）。
            conn.execute("CREATE VIEW IF NOT EXISTS v_guest_conversion AS SELECT g.guest_id, g.month, g.plan, g.used, g.agent, g.ip, g.first_referrer, g.first_ts, g.last_ts, a.username AS converted_to, a.ts AS converted_ts, a.ip AS convert_ip, CAST(substr(a.detail, length('guest=' || g.guest_id || ' tokens=') + 1) AS INTEGER) AS merged_tokens FROM guest_usage g LEFT JOIN auth_audit a ON a.action = 'guest_debt_merge' AND substr(a.detail, 1, length('guest=' || g.guest_id || ' tokens=')) = 'guest=' || g.guest_id || ' tokens=' AND strftime('%Y-%m', a.ts, 'unixepoch') = g.month")
        except Exception as _e:
            print('[會員系統] 訪客追蹤欄位/view 遷移失敗: %s' % _e)
        # ★ 2026-10-07 凜：自動升降級用的持久旗標（vip_eligible）
        #   只在「新建立此欄」當下由帳本回填一次，之後永不回填 ——
        #   否則被降級(餘額<=0)的用戶會因舊充值紀錄再被標記，下月回補額度時誤彈回 vip。
        try:
            _cols = [r[1] for r in conn.execute('PRAGMA table_info(users)').fetchall()]
            if 'vip_eligible' not in _cols:
                conn.execute('ALTER TABLE users ADD COLUMN vip_eligible INTEGER DEFAULT 0')
                print('[會員系統] users.vip_eligible 已建立')
                _tbls = [r[0] for r in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
                if 'ledger' in _tbls:
                    # 回填兩類：① 帳本有成功付款者 ② 現時已是 vip 者（祖父條款，
                    # 免得上線瞬間把「管理員手動設定的 vip 既有帳號」掃成 pro）。
                    conn.execute("UPDATE users SET vip_eligible=1 WHERE plan='vip' OR EXISTS ("
                                 "SELECT 1 FROM ledger l WHERE l.username=users.username "
                                 "AND l.delta_tokens>0 AND l.reason LIKE 'recharge%')")
                    print('[會員系統] vip_eligible 回填完成（一次性）')
        except Exception as _e:
            print('[會員系統] vip_eligible 遷移失敗: %s' % _e)
        # 2026-10-07 凜：祖父白名單（member_vip_grandfather）
        #   名單內帳號一律維持 vip（plan 屬於 {pro,vip}），不受「未付費」「餘額<=0」影響；
        #   用途＝保護上線前既有／管理員手動授予的 vip，不被自動降級掃走。
        try:
            _gtbls = [r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
            # 只在「首次建立此表」當下回填一次；之後永不自動回填，
            # 否則付費戶餘額一旦歸零會被回填成祖父、永遠降不下來。
            if 'member_vip_grandfather' not in _gtbls:
                conn.execute('CREATE TABLE member_vip_grandfather ('
                             "username TEXT PRIMARY KEY, reason TEXT DEFAULT '', "
                             "added_at REAL, added_by TEXT DEFAULT '凜')")
                if 'ledger' in _gtbls:
                    conn.execute(
                        "INSERT OR IGNORE INTO member_vip_grandfather (username, reason, added_at, added_by) "
                        "SELECT username, '上線前既有vip且無付費帳本紀錄', ?, '凜' FROM users "
                        "WHERE plan='vip' AND NOT EXISTS (SELECT 1 FROM ledger l WHERE l.username=users.username "
                        "AND l.delta_tokens>0 AND l.reason LIKE 'recharge%')", (time.time(),))
        except Exception as _e:
            print('[會員系統] 祖父白名單初始化失敗: %s' % _e)
        # 種子方案
        for p, cfg in DEFAULT_PLANS.items():
            conn.execute('INSERT OR IGNORE INTO plans (plan, agents, monthly_tokens, desc) VALUES (?,?,?,?)',
                         (p, json.dumps(cfg['agents']), cfg['monthly_tokens'], cfg['desc']))
        # 種子管理員 admin/admin123
        cur = conn.execute('SELECT id FROM users WHERE username=?', ('admin',))
        if cur.fetchone() is None:
            conn.execute('INSERT INTO users (username, password_hash, plan, balance_tokens, monthly_used, month_key, created_at) VALUES (?,?,?,?,?,?,?)',
                         ('admin', _hash_pw('admin123'), 'vip', 10**12, 0, _month_key(), time.time()))
        conn.commit()

def _month_key():
    return time.strftime('%Y-%m')

def _auth2():
    """優先取得 P0（會員認證）的 bcrypt 實作；沒有則回 None。"""
    a2 = getattr(main, 'mok_auth2', None)
    if a2 and callable(a2.get('hash_pw')):
        return a2
    return None


def _bcrypt_hash(pw):
    try:
        import bcrypt as _b
        return _b.hashpw(pw.encode('utf-8'), _b.gensalt(rounds=12)).decode()
    except Exception:
        return None


def _hash_pw(pw):
    """統一雜湊：優先 bcrypt（與 P0 一致），bcrypt 不可用才退回舊式 sha256。"""
    a2 = _auth2()
    if a2 is not None:
        try:
            return a2['hash_pw'](pw)
        except Exception:
            pass
    h = _bcrypt_hash(pw)
    if h:
        return h
    return hashlib.sha256(('mok_member_v1' + pw).encode()).hexdigest()


def _verify_pw(pw, stored):
    """驗證密碼，回傳 (是否正確, 是否為舊格式需升級為 bcrypt)。"""
    a2 = _auth2()
    if a2 is not None and callable(a2.get('verify_pw')):
        try:
            ok, up = a2['verify_pw'](pw, stored)
            return bool(ok), bool(up)
        except Exception:
            pass
    if not stored:
        return False, False
    if stored.startswith('$2'):
        try:
            import bcrypt as _b
            return _b.checkpw(pw.encode('utf-8'), stored.encode()), False
        except Exception:
            return False, False
    if hmac.compare_digest(stored, hashlib.sha256(('mok_member_v1' + pw).encode()).hexdigest()):
        return True, True
    return False, False


def _audit(username, action, detail=''):
    """寫入 auth_audit；原版登入原本完全不記，失敗無痕。"""
    a2 = _auth2()
    if a2 is not None and callable(a2.get('audit')):
        try:
            a2['audit'](username, action, detail)
            return
        except Exception:
            pass
    try:
        with _connect() as conn:
            conn.execute("""CREATE TABLE IF NOT EXISTS auth_audit (
                id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, username TEXT,
                action TEXT, detail TEXT, ip TEXT)""")
            conn.execute('INSERT INTO auth_audit (ts, username, action, detail) VALUES (?,?,?,?)',
                         (time.time(), username, action, str(detail)[:500]))
            conn.commit()
    except Exception:
        pass

def _get_user(username):
    with _connect() as conn:
        row = conn.execute('SELECT * FROM users WHERE username=?', (username,)).fetchone()
        return dict(row) if row else None

def _get_plan(plan):
    with _connect() as conn:
        row = conn.execute('SELECT * FROM plans WHERE plan=?', (plan,)).fetchone()
        return dict(row) if row else None

def _ensure_month(user):
    """跨月重置：monthly_used 歸零，並把 balance_tokens 重設為本月方案額度。
    ★ indexPage 2026-09-30：原本只重置 monthly_used、balance_tokens 只減不增，
      使「每月 Token 額度」實際上只發一次，用戶額度會逐月耗盡。"""
    if user.get('month_key') != _month_key():
        # ★ token女 2026-10-24 雙賢戶：每月只回補「免費額度」，付費餘額(paid)一毫不動。
        old_free = user.get('free_balance')
        if old_free is None:
            old_free = user.get('balance_tokens') or 0
        old_free = int(old_free)
        new_free = old_free
        try:
            # ★ 2026-10-25 統一政策：admin/root 不參與月額度回補（同一份政策來源）
            if not _policy_unlimited(user):
                q = int((_get_plan(user.get('plan')) or {}).get('monthly_tokens') or 0)
                if q > 0:
                    new_free = q
        except Exception:
            new_free = old_free
        paid = int(user.get('paid_balance') or 0)
        with _db_lock, _connect() as conn:
            conn.execute('UPDATE users SET month_key=?, monthly_used=0, free_balance=? WHERE username=?',
                         (_month_key(), new_free, user['username']))
        user['month_key'] = _month_key()
        user['monthly_used'] = 0
        user['free_balance'] = new_free
        user['paid_balance'] = paid
        user['balance_tokens'] = new_free + paid
    return user

def _plan_agents(plan):
    p = _get_plan(plan)
    if not p:
        return []
    try:
        return json.loads(p['agents'])
    except Exception:
        return []

# ===== 凜 2026-10-26（主人核定）：訪客白名單必須與「方案設定」同源 =====
#   病因：訪客路徑讀 DEFAULT_PLANS['free']['agents']（硬編碼 7 個 agent），
#         而後台「方案設定」改的是 DB 的 plans 表 → 兩份名單從來沒有連接。
#         實例：後台已把「康力人資大亨」加入 free 方案，訪客仍被擋。
#   原則（主人原話）：只有一個判決來源，跟著方案設定走，絕對不可以硬編碼。
#   做法：訪客可用 agent 一律讀 DB plans 表；DEFAULT_PLANS 只保留「初始種子」用途，
#         僅在 DB 讀不到時作緊急後備（會印警告），正常運行永不參與判決。
GUEST_PLAN = (os.environ.get('MOK_guest_plan') or 'free')   # 訪客對應哪個方案（預設 free）
GUEST_AGENTS_TTL = 5.0                                       # 白名單快取秒數（熱載入節奏）
_GUEST_AGENTS_CACHE = {'ts': 0.0, 'agents': None}


def _guest_plan_agents():
    """回傳訪客可用的 agent 白名單。唯一來源＝DB plans 表（GUEST_PLAN 方案）。

    後台改方案即生效（5 秒內），不需改碼、不需重啟、不需改任何名單。
    """
    now = time.time()
    c = _GUEST_AGENTS_CACHE
    if c['agents'] is not None and (now - c['ts']) < GUEST_AGENTS_TTL:
        return c['agents']
    agents = None
    try:
        agents = _plan_agents(GUEST_PLAN)
    except Exception as e:
        print('[會員系統] ⚠️ 讀取方案「%s」白名單失敗：%s' % (GUEST_PLAN, e))
    if not isinstance(agents, list) or not agents:
        seed = DEFAULT_PLANS.get(GUEST_PLAN) or DEFAULT_PLANS['free']
        agents = list(seed['agents'])
        print('[會員系統] ⚠️ 方案「%s」白名單為空或讀不到，暫用種子常數（緊急後備）' % GUEST_PLAN)
    c['agents'] = agents
    c['ts'] = now
    return agents


def _plan_monthly_tokens(plan):
    """方案月額度：唯一來源＝DB plans 表（後台可改）；讀不到才退回種子常數。"""
    try:
        v = int((_get_plan(plan) or {}).get('monthly_tokens') or 0)
        if v > 0:
            return v
    except Exception:
        pass
    try:
        return int((DEFAULT_PLANS.get(plan) or DEFAULT_PLANS['free'])['monthly_tokens'])
    except Exception:
        return 0


def _own_agents(username):
    """凜 2026-09-30：會員「自己創建」的 agent（agent_owners），不受方案白名單限制。"""
    if not username:
        return set()
    try:
        with _db_lock, _connect() as conn:
            rows = conn.execute('SELECT agent FROM agent_owners WHERE owner=?', (str(username),)).fetchall()
        return set(r['agent'] for r in rows if r['agent'])
    except Exception:
        return set()

def _agent_allowed(username, agent_name):
    """檢查用戶方案是否允許使用該 agent（會員自創的 agent 一律放行）"""
    user = _get_user(username)
    if not user:
        return False, '用戶不存在'
    user = _ensure_month(user)
    if agent_name and agent_name in _own_agents(username):
        return True, ''
    agents = _plan_agents(user['plan'])
    if '*' in agents or agent_name in agents:
        return True, ''
    return False, f"你的方案（{user['plan']}）不允許使用 agent「{agent_name}」。請升級方案。"

# ---------- 訪客輪次 / 用量 / 欠款（token女 2026-10-24） ----------
def _is_guest_uid(v):
    s = str(v or '')
    return s.startswith('web_guest_') or s.startswith('guest:')


_ADMIN_CACHE = {}


def _is_unlimited(username):
    """admin/root：可無限欠款（服務不停），但用量照扣、帳照記、monthly_used 照累加。

    ★ 2026-10-25 統一政策：判定唯一來源＝billing.unlimited_debt()（價目表 billing_uniformity）。
      本函數不再自寫字面值，只負責補 DB 查 plan 後交給政策層。
    """
    if not username:
        return False
    try:
        import billing as _b
        if _b.unlimited_debt(username):
            return True
        with _connect() as conn:
            _r = conn.execute('SELECT plan FROM users WHERE username=?', (username,)).fetchone()
        return bool(_r) and _b.unlimited_debt({'username': username, 'plan': _r[0]})
    except Exception:
        return False


def _is_admin_user(username):
    """是否管理員（60 秒快取；管理員不受單輪上限限制，避免卡住主人自己的長任務）。"""
    if not username:
        return False
    _now = time.time()
    _c = _ADMIN_CACHE.get(username)
    if _c and _now - _c[1] < 60:
        return _c[0]
    _v = False
    try:
        with _connect() as conn:
            _r = conn.execute('SELECT is_admin FROM users WHERE username=?', (username,)).fetchone()
            _v = bool(_r[0]) if _r else False
    except Exception:
        _v = False
    _ADMIN_CACHE[username] = (_v, _now)
    return _v


# ★ token女 2026-11-14：③ 訪客／免費會員分層（主人語音核定 🎤3🎤4🎤5🎤7）
#   主人原話：「任何會員付咗款、有付費嘅 token 餘額都係 vip，去到 VIP 層級就回復正常；
#             要做嘅只有兩層——未登入訪客、同未充值用免費 token 嘅一般會員。」
#   → admin／pro／vip／餘額>0 的付費會員：一律「不分層」，行為與改動前完全相同。
def _tier_for_user(username):
    """回 (tier, token_cap)；None 表示不分層。僅供網頁回合使用。"""
    try:
        if not username:
            return None
        if _is_admin_user(username):
            return None
        # 1) 未登入訪客：上限＝本月剩餘免費額度（與 guest_usage 同一口徑）
        if _is_guest_uid(username):
            _cap = GUEST_MONTHLY_TOKENS
            try:
                _month = time.strftime('%Y-%m')
                with _connect() as conn:
                    _r = conn.execute('SELECT used FROM guest_usage WHERE guest_id=? AND month=?',
                                      (username, _month)).fetchone()
                _used = int(_r[0]) if _r else 0
                _cap = (GUEST_MONTHLY_TOKENS - _used) if GUEST_MONTHLY_TOKENS > 0 else 0
            except Exception:
                _cap = GUEST_MONTHLY_TOKENS
            if _cap < 0:
                _cap = 0
            if ROUND_TOKEN_CAP > 0 and _cap > 0:
                _cap = min(_cap, ROUND_TOKEN_CAP)
            return ('guest', _cap)
        # 2) 已登入會員：plan=free 或付費餘額<=0 → 免費層；其餘（有付費餘額）不分層
        with _connect() as conn:
            _r = conn.execute('SELECT plan, balance_tokens, paid_balance FROM users WHERE username=?',
                              (username,)).fetchone()
        if not _r:
            return None
        _plan = str(_r[0] or 'free')
        _bal = int(_r[1] or 0)
        # [token女|2026-11-14|T1] admin／root 後備：is_admin 旗標漏設時仍不分層。
        # 必要性：admin 的 paid_balance 實測為負，單靠付費餘額判定會把 admin 降為免費層。
        if _plan in ('admin', 'root'):
            return None
        # [token女|2026-11-14|T2] 判定改看付費餘額（原 balance_tokens）：欠費者不再享 VIP。
        # 金額不動：_cap 仍用 balance_tokens（＝免費額度＋付費餘額的實存總額）。
        _paid = int(_r[2] or 0) if len(_r) > 2 else 0
        if _plan != 'free' and _paid > 0:
            return None
        _cap = _bal if _bal > 0 else 0
        if ROUND_TOKEN_CAP > 0 and _cap > 0:
            _cap = min(_cap, ROUND_TOKEN_CAP)
        return ('free', _cap)
    except Exception as _e:
        try:
            print('[會員系統] _tier_for_user 失敗（本次不分層）: %s' % _e)
        except Exception:
            pass
        return None


def _tier_install(username):
    """設定本回合分層，回 contextvar token（None＝不分層）。"""
    try:
        import tier_policy as _tp
    except Exception:
        return None
    try:
        _tp.set_policy(None)      # 防同一執行緒上一個回合殘留
    except Exception:
        pass
    _t = _tier_for_user(username)
    if not _t:
        return None
    try:
        _tok = _tp.set_policy(_t[0], _t[1])
        print('[會員系統] 本回合分層 tier=%s cap=%s' % (_t[0], format(_t[1], ',')))
        return _tok
    except Exception:
        return None


def _tier_release(tok):
    if tok is None:
        return
    try:
        import tier_policy as _tp
        _tp.reset(tok)
    except Exception:
        pass


def _anon_sid_now():
    """取匿名 cookie 的簽章 sid（沿用匿名產物補丁的驗簽，不另開身分系統）。"""
    try:
        _a = getattr(main, 'mok_anon', None)
        if _a and _a.get('sid_from_cookie'):
            return _a['sid_from_cookie']() or None
    except Exception:
        pass
    return None


def _client_ip():
    """取真實客戶端 IP（優先用反向代理標頭第一段）。"""
    try:
        _xff = request.headers.get('X-Forwarded-For') or ''
        if _xff:
            return _xff.split(',')[0].strip()
        _ri = request.headers.get('CF-Connecting-IP') or ''
        if _ri:
            return _ri.strip()
        return (request.remote_addr or '') or 'unknown'
    except Exception:
        return 'unknown'


def _guest_budget_check(guest_id):
    """訪客免費額度檢查（按月，讀 guest_usage）。回 (ok, 已用, 上限)。
    只擋「開新一輪」，不擋跑完當前一輪 → 訪客體驗不中途斷。
    limit<=0 視為不限。"""
    _lim = GUEST_MONTHLY_TOKENS
    if not guest_id or _lim <= 0:
        return True, 0, _lim
    month = time.strftime('%Y-%m')
    with _db_lock, _connect() as conn:
        row = conn.execute('SELECT used FROM guest_usage WHERE guest_id=? AND month=?',
                           (guest_id, month)).fetchone()
        used = int(row[0]) if row else 0
    return (used < _lim), used, _lim


def _guest_round_take(guest_id, limit=None):
    """原子取一輪訪客額度。回 (ok, 今日已用輪數)。limit 未給則用 GUEST_DAILY_ROUNDS。"""
    if not guest_id:
        return False, 0
    _lim = GUEST_DAILY_ROUNDS if limit is None else int(limit)
    day = time.strftime('%Y-%m-%d')
    with _db_lock, _connect() as conn:
        row = conn.execute('SELECT rounds FROM guest_round WHERE guest_id=? AND day=?',
                           (guest_id, day)).fetchone()
        used = int(row[0]) if row else 0
        if _lim > 0 and used >= _lim:
            return False, used
        conn.execute('INSERT INTO guest_round (guest_id, day, rounds, last_ts) VALUES (?,?,1,?) '
                     'ON CONFLICT(guest_id, day) DO UPDATE SET rounds=rounds+1, last_ts=?',
                     (guest_id, day, time.time(), time.time()))
        conn.commit()
        return True, used + 1


# ===== token女 2026-10-25（主人核定）=====
# 洞B：autofix_run(max_attempts=3) 把同一次發問重跑 3 次，每次重入閘門都扣一輪
#      → 一次發問吃 3 輪。修法：同一回合只扣一次，重試沿用第一次結果。
_GUEST_CLAIM = {}
_GUEST_CLAIM_TTL = 900


def _guest_turn_key(kwargs, guest_id, text, scope):
    import hashlib
    try:
        _tid = str(kwargs.get('turn_id') or '')
    except Exception:
        _tid = ''
    if _tid:
        return scope + '|' + str(guest_id) + '|' + _tid
    try:
        _sid = str(kwargs.get('anon_sid') or '')
    except Exception:
        _sid = ''
    _raw = str(guest_id) + '|' + _sid + '|' + (text or '')[:200] + '|' + str(int(time.time() // _GUEST_CLAIM_TTL))
    return scope + '|' + str(guest_id) + '|' + hashlib.md5(_raw.encode('utf-8', 'ignore')).hexdigest()


def _guest_round_take_once(guest_id, limit, turn_key):
    now = time.time()
    try:
        for _k in [k for k, v in list(_GUEST_CLAIM.items()) if now - v[0] > _GUEST_CLAIM_TTL]:
            _GUEST_CLAIM.pop(_k, None)
    except Exception:
        pass
    _hit = _GUEST_CLAIM.get(turn_key)
    if _hit is not None and (now - _hit[0]) <= _GUEST_CLAIM_TTL:
        return _hit[1], _hit[2]
    _ok, _used = _guest_round_take(guest_id, limit)
    _GUEST_CLAIM[turn_key] = (now, _ok, _used)
    return _ok, _used


# ---------- 訪客追蹤（蹤 2026-10-27）----------
# 目的：guest_usage 由「只有用量」擴充為「用量＋來源指紋」，供商業漏斗使用。
# 設計要點：
#   1) SSE 結算跑在【無 Flask request context】的背景執行緒（見下方 finally 區註釋），
#      直接讀 request 只會拿到 'unknown'。故在 before_request（請求執行緒）先把
#      sid -> (ip, referrer) 記入 _TRACK_SEEN，結算時憑 guest:<sid> 回查。
#   2) 快取有鎖、有 TTL(1h)、有上限(2000)，key 為 sid → 多 agent／多會員並行安全，不寫死單機假設。
#   3) ip / first_referrer 只寫首次（COALESCE 保留舊值）；agent 寫最後一次使用。
#   4) 取不到 IP 時寫 NULL，【不寫 'unknown' 假資料】——寧可缺，不可假。
_TRACK_SEEN = {}
_TRACK_SEEN_TTL = 3600
_TRACK_SEEN_MAX = 2000
_TRACK_SEEN_LOCK = threading.Lock()


def _track_request_meta():
    """回 (ip, referrer)；無 request context 時回 (None, None)，永不拋錯。"""
    _ip = None
    _ref = None
    try:
        _ip = _client_ip()
        if not _ip or _ip == 'unknown':
            _ip = None
    except Exception:
        _ip = None
    try:
        _ref = (request.referrer or None) if request is not None else None
    except Exception:
        _ref = None
    return _ip, _ref


def _track_remember():
    """請求執行緒：暫存 sid -> (ts, ip, referrer)，供背景執行緒結算時取回。"""
    try:
        _p = (request.path or '') if request is not None else ''
        if not _p or _p.startswith('/static') or _p.startswith('/favicon'):
            return
        _sid = _anon_sid_now()
        if not _sid:
            return
        _ip, _ref = _track_request_meta()
        _now = time.time()
        with _TRACK_SEEN_LOCK:
            if len(_TRACK_SEEN) >= _TRACK_SEEN_MAX:
                for _k in [k for k, v in list(_TRACK_SEEN.items()) if _now - v[0] > _TRACK_SEEN_TTL]:
                    _TRACK_SEEN.pop(_k, None)
                if len(_TRACK_SEEN) >= _TRACK_SEEN_MAX:
                    _TRACK_SEEN.clear()
            _TRACK_SEEN[_sid] = (_now, _ip, _ref)
    except Exception:
        pass


def _guest_track_meta(guest_id):
    """回 (ip, referrer)：先看當前請求，再查 before_request 快取（SSE 背景執行緒走這條）。"""
    _ip, _ref = _track_request_meta()
    if _ip or _ref:
        return _ip, _ref
    try:
        _sid = str(guest_id or '')
        if _sid.startswith('guest:'):
            _sid = _sid[6:]
        with _TRACK_SEEN_LOCK:
            _hit = _TRACK_SEEN.get(_sid)
        if _hit and (time.time() - _hit[0]) <= _TRACK_SEEN_TTL:
            return _hit[1], _hit[2]
    except Exception:
        pass
    return _ip, _ref


def _guest_charge(guest_id, tokens, agent=None, ip=None, referrer=None):
    """訪客用量寫 guest_usage（不建 users 行，避免匿名資料污染會員表）。

    2026-10-27 蹤：新增 agent / ip / first_referrer 寫入（欄位由 _init_db 冪等遷移建立）。
      - ip / first_referrer 只寫首次，避免換網或站內跳轉覆蓋來源真相。
      - agent 寫最後一次使用（無 first_ 前綴，語義為當前 agent）。
      - 取不到 IP 時寫 NULL，不寫 'unknown' 假資料。
    """
    if not guest_id or tokens <= 0:
        return
    if ip is None and referrer is None:
        ip, referrer = _guest_track_meta(guest_id)
    month = time.strftime('%Y-%m')
    _now = time.time()
    with _db_lock, _connect() as conn:
        conn.execute("INSERT INTO guest_usage (guest_id, month, plan, used, first_ts, last_ts, hour_key, hour_used, agent, ip, first_referrer) VALUES (?,?,'guest',?,?,?,'',0,?,?,?) ON CONFLICT(guest_id, month) DO UPDATE SET used=used+?, last_ts=?, agent=COALESCE(excluded.agent, guest_usage.agent), ip=COALESCE(guest_usage.ip, excluded.ip), first_referrer=COALESCE(guest_usage.first_referrer, excluded.first_referrer)",
                     (guest_id, month, int(tokens), _now, _now,
                      (agent or None), (ip or None), (referrer or None),
                      int(tokens), _now))
        conn.commit()


if app is not None:
    try:
        app.before_request(_track_remember)
    except Exception as _e:
        print('[會員系統] 訪客追蹤 before_request 註冊失敗: %s' % _e)


def _merge_guest_debt(guest_id, username):
    """登入/註冊後：把訪客本月用量轉成該會員的付費負債（冪等，併完即清零，不會重複扣）。"""
    if not guest_id or guest_id == 'guest:' or not username or _is_guest_uid(username):
        return 0
    month = time.strftime('%Y-%m')
    with _db_lock, _connect() as conn:
        row = conn.execute('SELECT used FROM guest_usage WHERE guest_id=? AND month=?',
                           (guest_id, month)).fetchone()
        used = int(row[0]) if row else 0
        if used <= 0:
            return 0
        conn.execute('UPDATE users SET paid_balance=COALESCE(paid_balance,0)-? WHERE username=?',
                     (used, username))
        conn.execute('UPDATE guest_usage SET used=0 WHERE guest_id=? AND month=?', (guest_id, month))
        conn.commit()
    try:
        _audit(username, 'guest_debt_merge', 'guest=%s tokens=%d' % (guest_id, used))
    except Exception:
        pass
    return used


def _policy_unlimited(user):
    """統一政策入口：誰可負餘額不停機。唯一來源＝core/billing.py ← 價目表 billing_uniformity。

    ★ 2026-10-25 主人核定：不得為 admin 另開扣費線、不得逐次詢問收費方式。
      本函數是會員系統內唯一判定處；其他收費點一律走 billing 同名 API。
    """
    try:
        import billing as _b
        return bool(_b.unlimited_debt(user))
    except Exception:
        # fail-safe：政策載入失敗時沿用 2026-10-25 前語義（admin/root 可負）
        return str((user or {}).get('plan') or '').lower() in ('admin', 'root')


def _check_balance(username, need_tokens=1):
    """檢查餘額是否足夠"""
    user = _get_user(username)
    if not user:
        return False, '用戶不存在'
    # ★ 2026-10-25 主人核定（寫死，不再逐次詢問）：admin 與會員同價同線，
    #   唯一豁免＝可負餘額不停機；判定唯一來源＝core/billing.unlimited_debt()。
    if _policy_unlimited(user):
        return True, ''
    user = _ensure_month(user)
    _free = int(user.get('free_balance') or 0)
    _paid = int(user.get('paid_balance') or 0)
    if _free <= 0 and _paid <= PAID_FLOOR:
        return False, (f"額度已用完（免費 {_free}／付費 {_paid}，付費下限 {PAID_FLOOR}）。請充值後再試。")
    return True, ''

def _deduct_tokens(username, tokens):
    """扣除用量（實際 token 用量）"""
    if tokens <= 0:
        return
    with _db_lock, _connect() as conn:
        # ★ token女 2026-10-24：先扣 free，不足再扣 paid；paid 扣到 PAID_FLOOR 即止。
        _r = conn.execute('SELECT free_balance, paid_balance, plan FROM users WHERE username=?', (username,)).fetchone()
        _free = int(_r[0] or 0) if _r else 0
        _paid = int(_r[1] or 0) if _r else 0
        # ★ 2026-10-25 統一政策：可負餘額名單唯一來源＝billing.unlimited_debt()
        _is_unl = _policy_unlimited({'username': username, 'plan': (_r[2] if _r else '')})
        _rest = int(tokens)
        _use_free = min(_free, _rest) if _free > 0 else 0
        _free -= _use_free
        _rest -= _use_free
        if _rest > 0:
            # ★ token女 2026-10-25：一般會員地板 PAID_FLOOR(-1,000,000)；admin/root 可無限欠款
            _floor = (-10**18) if _is_unl else PAID_FLOOR
            _room = max(0, _paid - _floor)
            _paid -= min(_room, _rest)
        conn.execute('UPDATE users SET free_balance=?, paid_balance=?, monthly_used=monthly_used+? WHERE username=?',
                     (_free, _paid, tokens, username))
        conn.execute('INSERT INTO usage (username, agent, tokens, ts) VALUES (?,?,?,?)',
                     (username, None, tokens, time.time()))
        conn.commit()
    # ★ 2026-10-07 凜：扣到餘額 <= 0 → 即刻降回 pro（旗標歸零，下月免費額度不會再彈回 vip）
    sync_plan(username)

# ---------- 自動升降級（唯一真相，2026-10-07 凜） ----------
#   規則（主人核定）：
#     vip = 曾成功付款(vip_eligible=1) 且 餘額 > 0
#     餘額 <= 0 → vip_eligible=0，並把 plan 降回 pro
#     free / admin / root 一律不動；_ensure_month 的「每月回補方案額度」是正確機制，不改。
#   為什麼要用持久旗標：_ensure_month 每月會把 balance_tokens 重設為方案額度，
#   若只靠「餘額>0 且有充值紀錄」，降回 pro 的用戶下月一被回補就會誤彈回 vip，形成迴圈。
_PAID_PLANS = ('pro', 'vip')
# ★ token女 2026-10-24：付費賢戶硬下限（主人核定 = HK$68 等值 token）
PAID_FLOOR = -1000000
# 祖父白名單：名單內帳號一律 vip（不受餘額／付費紀錄影響）。
_GF_EXPR = "EXISTS (SELECT 1 FROM member_vip_grandfather g WHERE g.username=users.username)"
_PLAN_EXPR = ("CASE WHEN " + _GF_EXPR + " THEN 'vip' "
              "WHEN vip_eligible=1 AND COALESCE(paid_balance,0)>=0 THEN 'vip' ELSE 'pro' END")


def mark_paid(username):
    """入帳成功 → 標記為付費戶（冪等，只設旗標，等級交由 sync_plan 算）。"""
    if not username:
        return
    try:
        with _db_lock, _connect() as conn:
            conn.execute('UPDATE users SET vip_eligible=1 WHERE username=?', (str(username),))
            conn.commit()
    except Exception as _e:
        print('[會員系統] mark_paid 失敗: %s' % _e)


def sync_plan(username=None, paid=False):
    """把 plan 校正到與「旗標 + 餘額」一致；回傳實際被改的筆數。
    paid=True → 先把該用戶標記為付費戶（金流入帳路徑用）。
    username=None → 掃全表（cron / 定時兜底用）。
    只作用於 plan ∈ {free, pro, vip}（free 僅在「付費入帳 paid=True」時納入升級）；admin / root 不碰。"""
    changed = 0
    try:
        with _db_lock, _connect() as conn:
            if paid and username:
                conn.execute('UPDATE users SET vip_eligible=1 WHERE username=?', (str(username),))
            else:
                _sql = ('UPDATE users SET vip_eligible=0 WHERE COALESCE(paid_balance,0)<0 AND plan IN (?,?) '
                        'AND username NOT IN (SELECT username FROM member_vip_grandfather)')
                _p = list(_PAID_PLANS)
                if username:
                    _sql += ' AND username=?'
                    _p.append(str(username))
                conn.execute(_sql, _p)
            # ★ 凜 2026-10-22：付費入帳(paid=True)時把 free 一併納入升級範圍。
            #   原設計只掃 pro/vip → 免費會員儲值成功後永遠升不上 vip（實測 rowcount=0）。
            _target_plans = ((('free',) + tuple(_PAID_PLANS)) if (paid and username)
                             else tuple(_PAID_PLANS))
            _ph = ','.join(['?'] * len(_target_plans))
            _sql = ('UPDATE users SET plan = ' + _PLAN_EXPR +
                    ' WHERE plan IN (' + _ph + ') AND plan <> ' + _PLAN_EXPR)
            _p = list(_target_plans)
            if username:
                _sql += ' AND username=?'
                _p.append(str(username))
            changed = conn.execute(_sql, _p).rowcount or 0
            conn.commit()
    except Exception as _e:
        print('[會員系統] sync_plan 失敗: %s' % _e)
        return 0
    if changed:
        print('[會員系統] 自動升降級：更新 %d 筆%s' % (changed, ('（%s）' % username) if username else ''))
    return changed


def _sum_tokens(username, after_ts=None):
    """統計 token_usage 表中該用戶的總用量"""
    try:
        import mokagi as _m
        db_path = getattr(_m, 'TOKEN_DB_PATH', None)
        if not db_path or not os.path.exists(db_path):
            return 0
        with sqlite3.connect(db_path) as conn:
            if after_ts:
                row = conn.execute('SELECT COALESCE(SUM(total_tokens),0) FROM token_usage WHERE user_id=? AND timestamp>?', (username, after_ts)).fetchone()
            else:
                row = conn.execute('SELECT COALESCE(SUM(total_tokens),0) FROM token_usage WHERE user_id=?', (username,)).fetchone()
            return row[0] if row else 0
    except Exception as _e:
        print(f"[會員系統] sum_tokens 失敗: {_e}")
        return 0

# ---------- 攔截 process_message ----------
_orig_process_message = _mokagi.process_message

async def _patched_process_message(user_id, text, stream_callback=None, agent_name=None, agent_config=None,
                                   auto_mode=False, initial_prompt=None, context_files=None,
                                   **kwargs):
    """包裝 process_message：登入檢查 → 權限檢查 → 餘額檢查 → 呼叫 → 結算"""
    # 判斷是否網頁 API 請求（有 Flask request context 且路徑是 /api）
    is_web = False
    try:
        if request is not None and request.path.startswith('/api'):
            is_web = True
    except Exception:
        is_web = False

    # ★ token女 2026-10-25：SSE 實際在「背景執行緒」執行（mok_web L1312/L1339 run_until_complete），
    #   該執行緒沒有 Flask request context → request.path() 失敗 → is_web 永遠 False
    #   → 訪客閘／單輪上限／結算 全部空轉（實測：訪客燒 17,524 token 但 guest_round 仍為 0）。
    #   改用 transport 明確傳入的 platform="web" 作可靠訊號。
    #   ⚠ 只對「訪客身分」放寬（_is_guest_uid）；會員路徑仍用 is_web，
    #     避免未經主人同意就開始向全體會員扣費。
    _platform = ''
    try:
        _platform = str(kwargs.get('platform') or '')
    except Exception:
        _platform = ''
    try:
        # ★ token女 2026-10-25：主人核定「開會員扣費」。原只放寬訪客，會員仍困在 is_web（恆 False）
        #   → 會員扣費空轉 16 天。改為 platform='web' 且有身分（會員或訪客）即進閘。
        #   對外API（對外API_*/保丁.py）不傳 platform → 不受影響。
        _gate_web = bool(is_web) or (_platform == 'web' and bool(user_id))
    except Exception:
        _gate_web = bool(is_web)

    username = None
    try:
        if session is not None:
            username = session.get('member_user')
    except Exception:
        username = None
    # ★ token女 2026-10-25：SSE 在背景執行緒跑（mok_web L1290/L1994 run_until_complete），
    #   該執行緒無 Flask request context → session 讀不到 → username 恆 None
    #   → 已登入會員會被當成訪客（扣錯帳、3 輪就被擋）。
    #   改用 transport 已解析好的 user_id（mok_web.resolve_tenant 在主執行緒完成，註釋明言
    #   「必須在請求執行緒呼叫」）；僅在該 uid 確實存在於 users 表時才採信。
    if not username and _platform == 'web' and user_id:
        try:
            if (not _is_guest_uid(user_id)) and _get_user(str(user_id)):
                username = str(user_id)
        except Exception:
            pass

    _guest_id = None
    if _gate_web:
        # ---- 網頁請求：會員 / 訪客管控 ----
        if not username:
            if GUEST_CHAT_ENABLED or ALLOW_GUEST_CHAT:
                _sid = _anon_sid_now()
                _guest_id = ('guest:' + _sid) if _sid else (user_id if _is_guest_uid(user_id) else None)
                if not _guest_id:
                    raise PermissionError('⛔ 無法識別訪客身分，請重新整理頁面或登入。')
                # token女 2026-10-24：先查免費額度，額度用完不消耗輪次名額
                _okb, _usedb, _limb = _guest_budget_check(_guest_id)
                if not _okb:
                    raise PermissionError('⛔ 訪客免費額度 %d token／月已用完（已用 %d），登入或註冊後可繼續。'
                                          % (_limb, _usedb))
                _tk = _guest_turn_key(kwargs, _guest_id, text, 'g')
                _okg, _usedr = _guest_round_take_once(_guest_id, None, _tk)
                if not _okg:
                    raise PermissionError('⛔ 訪客每日上限 %d 輪已用完，登入或註冊後可繼續。' % GUEST_DAILY_ROUNDS)
                # ===== token女 2026-10-25（主人核定）洞A =====
                # 病因：閘門在背景執行緒跑，無 Flask request context → _client_ip() 回 'unknown'
                #       → 舊碼寫出 'ip:unknown' → 全世界訪客共用同一個 IP 桶，第 11 輪起全被擋。
                # 修法：優先取 transport 傳入的 client_ip；取不到真實 IP 就不做 IP 桶
                #       （寧可少擋，不可錯擋；訪客仍有每日輪次 + 每月 5 萬額度兩道閘）。
                _ipv = ''
                try:
                    _ipv = str(kwargs.get('client_ip') or '').strip()
                except Exception:
                    _ipv = ''
                if not _ipv:
                    _ipv = (_client_ip() or '').strip()
                if _ipv and _ipv != 'unknown':
                    _ipkey = 'ip:' + _ipv
                    _okip, _usedip = _guest_round_take_once(
                        _ipkey, GUEST_IP_DAILY_ROUNDS,
                        _guest_turn_key(kwargs, _ipkey, text, 'ip'))
                    if not _okip:
                        raise PermissionError('⛔ 此網絡今日訪客額度已滿（%d 輪），請登入或註冊後繼續。' % GUEST_IP_DAILY_ROUNDS)
                else:
                    print('[會員系統] 取不到真實IP，本輪略過IP限流；要生效需 mok_web 傳 client_ip')
                username = _guest_id
            else:
                raise PermissionError('⛔ 請先登入會員系統（/login）才能使用 AI 服務。')
        if _guest_id:
            # 訪客無 users 行：只套免費方案 agent 白名單，不查會員餘額
            try:
                _ga = _guest_plan_agents()   # 凜 2026-10-26：唯一來源＝DB plans（不可寫死）
                # 凜 2026-10-26：訪客未指定 agent 時，預設值也必須來自方案名單，
                #   不可寫死 '凜'（DB free 方案未含 '凜' 時會把整個預設對話擋死）。
                _probe = agent_name or next((_x for _x in _ga if _x != '*'), '')
                if '*' not in _ga and _probe not in _ga:
                    raise PermissionError('⛔ 訪客只可使用：' + '、'.join(_ga))
            except PermissionError:
                raise
            except Exception:
                pass
        else:
            # 權限
            ok, err = _agent_allowed(username, agent_name or '凜')
            if not ok:
                raise PermissionError('⛔ ' + err)
            # 餘額
            ok, err = _check_balance(username)
            if not ok:
                raise PermissionError('⛔ ' + err)
        # 強制 user_id = 會員帳號（或訪客 guest id），讓 token 統計歸戶
        user_id = username

    # ★ token女 2026-11-14：③ 訪客／免費會員分層（VIP／admin 不分層）
    _tier_tok = _tier_install(username) if _gate_web else None

    # 記錄調用前 token 總量（供差額結算）
    before = _sum_tokens(username if _gate_web and username else None)

    # ★ token女 2026-10-24：單輪硬上限。以 token_usage 增量監看，超標即中止該輪。
    #   只作用於網頁請求且有身分者；非網頁路徑（CLI / cron / 其他 agent 內部呼叫）一律不受影響。
    _cap = ROUND_TOKEN_CAP if (_gate_web and username and _tier_for_user(username)) else 0  # [凜|2026-11-17|A1] 方案甲（主人核定）：豁免由「只豁免admin」改為「以分層判定為準」。_tier_for_user 回 None（admin/VIP/付費餘額>0）→ 0＝不限；回 tuple（欠費會員/訪客）→ 維持 ROUND_TOKEN_CAP。與分層同一真相源，避免「分層不限、cap 卻斷」。
    _capped = False
    _result = None
    _t_run = time.time()          # 本輪起算時間：監看只看「此後寫入」的用量
    _run = asyncio.ensure_future(_orig_process_message(
        user_id=user_id, text=text, stream_callback=stream_callback,
        agent_name=agent_name, agent_config=agent_config,
        auto_mode=auto_mode, initial_prompt=initial_prompt, context_files=context_files,
        **kwargs))
    try:
        if _cap > 0:
            while True:
                _done, _ = await asyncio.wait({_run}, timeout=ROUND_WATCH_INTERVAL)
                if _run in _done:
                    break
                try:
                    _now_used = _sum_tokens(username, _t_run)
                except Exception:
                    _now_used = 0
                if _now_used >= _cap:
                    _capped = True
                    _run.cancel()
                    try:
                        await _run
                    except BaseException:
                        pass
                    break
        if not _capped:
            _result = await _run
    finally:
        if _gate_web and username:
            try:
                used = _sum_tokens(username) - before
            except Exception:
                used = 0
            if used > 0:
                if _guest_id:
                    _tip, _tref = _guest_track_meta(_guest_id)
                    _guest_charge(_guest_id, used, agent=agent_name, ip=_tip, referrer=_tref)
                elif getattr(__import__('builtins'), '_MOK_UNIFIED_SETTLE', False):
                    # 2026-10-25 token女（主人核定「唯一扣費者」）：統一結算已在包裹層用同一 user_id、
                    # 同一 token_usage 差值扣走這一筆。此處若再扣＝一輪兩扣（a02 曾因此多扣 56,293）。
                    # 只在旗標不存在（＝統一結算未載入）時才由本處扣，行為與舊版完全一致。
                    # ★ 2026-10-25 主人核定（寫死）：admin 與會員同一條扣費線，統一結算已不再略過
                    #   admin，所以本處必須連 admin 一併讓位；否則 admin 就有兩條線（主人明令禁止）。
                    print('[會員系統] 統一結算已接管，本處不重複扣款: %s -%d tokens' % (username, used))
                else:
                    _deduct_tokens(username, used)
        # ★ token女 2026-11-14：回合結束務必復原，避免污染同一執行緒的下一個回合
        _tier_release(_tier_tok)

    if _capped:
        _msg = ('⛔ 本輪已達單輪上限 %s token，為保護你的額度已強制中止。'
                '需要更長的任務，請分次提問。' % format(_cap, ','))
        try:
            if stream_callback:
                await stream_callback({'type': 'reply', 'content': '\n\n' + _msg, 'agent': agent_name or ''})
                await stream_callback({'type': 'done', 'agent': agent_name or ''})
        except Exception:
            pass
        return _msg
    return _result

_mokagi.process_message = _patched_process_message
# 同步覆蓋 mok_web 命名空間的綁定（112 行 from mokagi import process_message 之後若被引用）
if hasattr(main, 'process_message'):
    main.process_message = _patched_process_message

# 2026-10-25 token女：載入器（mok_web/保丁.py _load_one）只用 importlib.exec_module，
# 並【沒有】把補丁註冊入 sys.modules。因此統一結算的 _mem_mod() 靠 sys.modules 前綴搜尋永遠搵唔到本模組
# → 每筆扣款都跌入退化 SQL：balance 改了、usage 冇流水（a02 16,749,931 token 全部無痕）。
# 解法：由本模組主動登記到 builtins，供其他補丁在執行時取用。
try:
    import builtins as _bi_reg
    import types as _types_reg
    _bi_reg._MOK_MEMBER_PATCH_FUNCS = _types_reg.SimpleNamespace(
        _deduct_tokens=_deduct_tokens,
        _check_balance=_check_balance,
        sync_plan=sync_plan,
    )
    print('[會員系統] 已登記扣費函式到 builtins（供統一結算取用）')
except Exception as _e_reg:
    print('[會員系統] 登記 builtins 失敗:', _e_reg)

# ---------- Flask 路由 ----------
if app is not None and request is not None:
    _PAGE_CSS = """
    <style>
      body{font-family:-apple-system,'PingFang TC','Microsoft JhengHei',sans-serif;background:#0f1220;color:#e8e8f0;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center}
      .card{background:#1a1f33;border:1px solid #2c3560;border-radius:16px;padding:36px 40px;width:380px;box-shadow:0 10px 40px rgba(0,0,0,.5)}
      h1{font-size:22px;margin:0 0 6px;background:linear-gradient(90deg,#7aa2ff,#c084fc);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
      p.sub{color:#8b93b5;font-size:13px;margin:0 0 22px}
      label{display:block;font-size:13px;color:#aab2d6;margin:14px 0 6px}
      input{width:100%;box-sizing:border-box;padding:11px 14px;border-radius:10px;border:1px solid #2c3560;background:#12162a;color:#e8e8f0;font-size:14px;outline:none}
      input:focus{border-color:#7aa2ff}
      button{width:100%;margin-top:20px;padding:12px;border:0;border-radius:10px;background:linear-gradient(90deg,#7aa2ff,#c084fc);color:#0f1220;font-size:15px;font-weight:700;cursor:pointer}
      button:hover{opacity:.9}
      a{color:#7aa2ff;text-decoration:none;font-size:13px}
      .err{background:#3a1d2e;border:1px solid #d14d6a;color:#ffb3c1;padding:10px 12px;border-radius:10px;font-size:13px;margin-top:14px}
      .ok{background:#15352a;border:1px solid #2fa36b;color:#a7f3d0;padding:10px 12px;border-radius:10px;font-size:13px;margin-top:14px}
      .meta{display:flex;justify-content:space-between;font-size:12px;color:#8b93b5;margin-top:16px}
    </style>"""

    def _page(title, inner, err=None, ok=None):
        err_html = f'<div class="err">{err}</div>' if err else ''
        ok_html = f'<div class="ok">{ok}</div>' if ok else ''
        return render_template_string(f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{{{{ title }}}}</title>{_PAGE_CSS}<link rel="stylesheet" href="/static/member-theme.css?v=20261206"></head>
        <body><div class="card"><h1>{{{{ title }}}}</h1>{{{{ inner|safe }}}}{err_html}{ok_html}</div></body></html>""",
                                      title=title, inner=inner, err=err, ok=ok)

    @app.route('/login', methods=['GET', 'POST'])
    def member_login():
        err = None
        if request.method == 'POST':
            username = (request.form.get('username') or '').strip()
            pw = request.form.get('password') or ''
            user = _get_user(username)
            ok, need_up = (False, False)
            if user:
                ok, need_up = _verify_pw(pw, user.get('password_hash'))
            if ok and user.get('disabled'):
                session.pop('member_user', None)
                _audit(username, 'login_blocked', 'disabled')
                err = '此帳號已被停用，請聯絡管理員'
            elif ok:
                if need_up:
                    try:
                        new_hash = _hash_pw(pw)
                        with _db_lock, _connect() as conn:
                            conn.execute('UPDATE users SET password_hash=? WHERE username=?', (new_hash, username))
                            conn.commit()
                        _audit(username, 'pw_upgrade', 'legacy sha256 -> bcrypt')
                    except Exception:
                        pass
                session['member_user'] = username
                session.permanent = True
                with _db_lock, _connect() as conn:
                    conn.execute('UPDATE users SET last_login=? WHERE username=?', (time.time(), username))
                    conn.commit()
                _audit(username, 'login_ok', 'legacy_login')
                try:
                    _merge_guest_debt('guest:' + (_anon_sid_now() or ''), username)
                except Exception as _e:
                    print('[會員系統] 訪客欠款帶入失敗: %s' % _e)
                return redirect('/member')
            else:
                err = '帳號或密碼錯誤'
                _audit(username, 'login_fail', 'bad password' if user else 'no such user')
        inner = f"""<p class="sub">登入後即可使用 AI 服務</p>
        <form method="post">
          <label>帳號</label><input name="username" required autocomplete="username">
          <label>密碼</label><input name="password" type="password" required autocomplete="current-password">
          <button type="submit">登入</button>
        </form>
        <div class="meta"><span>還沒有帳號？</span><a href="/register">立即註冊</a></div>"""
        return _page('會員登入', inner, err=err)

    @app.route('/register', methods=['GET', 'POST'])
    def member_register():
        err = ok = None
        if request.method == 'POST':
            username = (request.form.get('username') or '').strip()
            pw = request.form.get('password') or ''
            pw2 = request.form.get('password2') or ''
            # 2026-09-27：系統/管理員保留字一律禁止註冊
            if username.lower() in ('admin', 'root', 'system', 'administrator',
                                    'mokagi', 'mok', 'sys', 'operator'):
                err = '此帳號為系統保留，請換一個'
            elif len(username) < 2 or not username.isalnum():
                err = '帳號需為 2 個以上英數字'
            elif len(pw) < 6:
                err = '密碼至少 6 碼'
            elif pw != pw2:
                err = '兩次密碼不一致'
            else:
                _reg_ok = False
                with _db_lock, _connect() as conn:
                    try:
                        conn.execute('INSERT INTO users (username, password_hash, plan, balance_tokens, monthly_used, month_key, created_at) VALUES (?,?,?,?,?,?,?)',
                                     (username, _hash_pw(pw), 'free', _plan_monthly_tokens('free'), 0, _month_key(), time.time()))
                        conn.commit()
                        _reg_ok = True
                    except sqlite3.IntegrityError:
                        err = '帳號已被使用'
                # 2026-10-26 凜（E5075）：以下必須在 _db_lock 之外。
                # _db_lock 是不可重入 threading.Lock，_merge_guest_debt 內部會再取同一把鎖；
                # 原碼在持鎖區塊內呼叫它 → 自我死鎖 → 請求永不返回 → 前端 499「註冊當刻不轉頁」。
                if _reg_ok:
                    try:
                        _merge_guest_debt('guest:' + (_anon_sid_now() or ''), username)
                    except Exception as _e:
                        print('[會員系統] 訪客欠款帶入失敗: %s' % _e)
                    session['member_user'] = username
                    session.permanent = True
                    try:
                        with _db_lock, _connect() as conn:
                            conn.execute('UPDATE users SET last_login=? WHERE username=?', (time.time(), username))
                            conn.commit()
                        _audit(username, 'register_ok', 'auto login')
                    except Exception as _e:
                        print('[會員系統] 註冊後自動登入記錄失敗: %s' % _e)
                    return redirect('/member')
        inner = f"""<p class="sub">建立免費帳號，立即開始</p>
        <form method="post">
          <label>帳號（英數字）</label><input name="username" required autocomplete="username">
          <label>密碼（至少 6 碼）</label><input name="password" type="password" required>
          <label>確認密碼</label><input name="password2" type="password" required>
          <button type="submit">註冊</button>
        </form>
        <div class="meta"><span>已有帳號？</span><a href="/login">回去登入</a></div>"""
        return _page('註冊會員', inner, err=err, ok=ok)

    @app.route('/logout', methods=['GET', 'POST'])
    def member_logout():
        session.pop('member_user', None)
        return member_login()

    _MEMBER_CSS = """
    <style>
      :root{--bg:#0f1220;--card:#181d31;--line:#2b3357;--txt:#e9ebf5;--dim:#8b93b5;--acc1:#7aa2ff;--acc2:#c084fc;--warn:#ff6b81;--ok:#34d399}
      *{box-sizing:border-box}
      body{margin:0;background:radial-gradient(1100px 560px at 50% -12%,#1c2450 0%,#0f1220 62%);color:var(--txt);font-family:-apple-system,'PingFang TC','Microsoft JhengHei',sans-serif;min-height:100vh}
      .mc{max-width:100%;padding:18px 18px 28px;display:flex;flex-direction:column;gap:14px}
      .mc-hero{position:relative;overflow:hidden;border-radius:18px;padding:18px;background:linear-gradient(135deg,#2a2f6e 0%,#3a2a63 52%,#4a2a5e 100%);border:1px solid #3b4377;box-shadow:0 10px 30px rgba(0,0,0,.35);display:flex;align-items:center;gap:14px}
      .mc-hero:before{content:"";position:absolute;top:-60px;right:-40px;width:220px;height:220px;background:radial-gradient(circle,rgba(192,132,252,.5),transparent 70%);pointer-events:none}
      .mc-avatar{position:relative;z-index:1;flex:0 0 auto;width:52px;height:52px;border-radius:50%;background:linear-gradient(135deg,var(--acc1),var(--acc2));display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;color:#0f1220;box-shadow:0 6px 16px rgba(122,162,255,.35)}
      .mc-who{position:relative;z-index:1;flex:1;min-width:0}
      .mc-welcome{font-size:12px;color:#cfd4ff;opacity:.85;letter-spacing:.6px}
      .mc-name{font-size:20px;font-weight:800;margin-top:2px;color:#eaf0ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mc-planbadge{position:relative;z-index:1;font-size:12px;font-weight:800;padding:6px 12px;border-radius:999px;background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.26);color:#fff;white-space:nowrap}
      .mc-desc{margin:0;font-size:12.5px;line-height:1.7;color:var(--dim);background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
      .mc-bal{border:1px solid var(--line);border-radius:16px;padding:16px;background:linear-gradient(180deg,#1a2038,#151a2c)}
      .mc-bal-label{font-size:11.5px;color:var(--dim);letter-spacing:1.5px;text-transform:uppercase}
      .mc-bal-num{font-size:30px;font-weight:900;margin:5px 0 14px;color:#8fd0ff;font-variant-numeric:tabular-nums}
      .mc-bal-num.neg{color:var(--warn)}
      .mc-split{border-top:1px solid rgba(255,255,255,.09);margin:16px 0 14px}
      .mc-bal-hkd{font-size:15px;font-weight:800;margin:-11px 0 14px;color:#8fd0ff;opacity:.92;font-variant-numeric:tabular-nums}
      .mc-bal-hkd.neg{color:var(--warn);opacity:1}
      .mc-hkd{font-size:11.5px;font-weight:700;color:#8fd0ff;opacity:.85;margin-left:5px;font-variant-numeric:tabular-nums}
      .mc-hkd.q{color:var(--dim);opacity:.6}
      .mc-hkd.neg{color:var(--warn);opacity:1}
      .mc-usage-top{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--dim);margin-bottom:7px}
      .mc-usage-top b{color:#c7cdf0;font-variant-numeric:tabular-nums}
      .mc-bar{height:10px;border-radius:999px;background:#0d1020;border:1px solid var(--line);overflow:hidden}
      .mc-bar>i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,var(--acc1),var(--acc2))}
      .mc-bar>i.over{background:linear-gradient(90deg,#ff8a5c,#ff4d6d)}
      /* [indexPage|2026-11-22|主人語音：免費額度用完（_free_out）整區轉灰，以對比凸顯付費餘額；只改顏色，不動數值與版面|20261122 1425(HK)] */
      .mc-free.out .mc-bal-label{color:#5c6480}
      .mc-free.out .mc-bal-num,.mc-free.out .mc-bal-hkd,.mc-free.out .mc-hkd,.mc-free.out .mc-usage-top b{color:#5c6480;opacity:.9}
      .mc-free.out .mc-usage-top{opacity:.75}
      .mc-free.out .mc-bar>i,.mc-free.out .mc-bar>i.over{background:#4a5169}
      .mc-note{margin-top:9px;font-size:11.5px;line-height:1.5;color:#ffb3c1}
      .mc-recharge{display:flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;padding:14px;border-radius:14px;font-size:15px;font-weight:800;color:#241600;background:linear-gradient(90deg,#ffd166,#ff9f1c);box-shadow:0 8px 22px rgba(255,159,28,.28);transition:transform .12s,filter .12s}
      .mc-recharge:hover{transform:translateY(-1px);filter:brightness(1.05)}
      .mc-sec-title{font-size:13px;font-weight:700;color:#cfd4ff;margin-bottom:10px;display:flex;align-items:center;gap:8px}
      .mc-count{color:var(--dim);font-weight:500;font-size:12px}
      .mc-chips{display:flex;flex-wrap:wrap;gap:7px}
      .mc-chip{font-size:12px;padding:5px 11px;border-radius:999px;background:#20263f;border:1px solid var(--line);color:#c7cdf0;white-space:nowrap}
      .mc-chip.all{background:linear-gradient(90deg,rgba(122,162,255,.22),rgba(192,132,252,.22));border-color:#4a5590;color:#e2e7ff;font-weight:700}
      .mc-foot{display:flex;justify-content:center;padding-top:12px;border-top:1px solid var(--line)}
      .mc-foot a{color:var(--dim);font-size:13px;text-decoration:none}
      .mc-foot a:hover{color:#ffb3c1}
    </style><link rel="stylesheet" href="/static/member-theme.css?v=20261206b">
      """

    def _member_page(inner):
        return ("<!doctype html><html lang=\"zh-Hant\"><head><meta charset=\"utf-8\">"
                "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                "<title>會員中心</title>" + _MEMBER_CSS + "</head><body>" + inner + "</body></html>")

    @app.route('/member', methods=['GET', 'POST'])
    def member_center():
        username = session.get('member_user')
        if not username:
            return member_login()
        user = _get_user(username)
        user = _ensure_month(user)
        if sync_plan(username):        # ★ 2026-10-07 凜：讀取即校正 pro/vip
            user = _get_user(username) or user
        plan = _get_plan(user['plan']) or {}
        plan_agents = _plan_agents(user['plan'])
        all_agents = ('*' in plan_agents)
        if all_agents:
            chips = '<span class="mc-chip all">✨ 全部 Agent</span>'
            agent_count = '全部'
        else:
            chips = ''.join('<span class="mc-chip">' + str(a) + '</span>' for a in plan_agents)
            if not chips:
                chips = '<span class="mc-chip">暫無可用 agent</span>'
            agent_count = len(plan_agents)
        balance = user.get('balance_tokens') or 0
        used = user.get('monthly_used') or 0
        quota = int(plan.get('monthly_tokens') or 0)
        # token女 2026-10-24：雙賬戶分開顯示（主人核定）。free 每月重置、paid 永不重置。
        _free = int(user.get('free_balance') if user.get('free_balance') is not None else balance)
        _paid = int(user.get('paid_balance') or 0)
        # 本月免費額度已用 = 方案額度 - 免費餘額（分子分母同一基準，修掉 834% 假爆額）
        _free_used = max(0, quota - _free) if quota else 0
        _unlmt = _policy_unlimited(user)   # ★ 2026-10-25 統一政策：顯示與扣費同一來源（billing.unlimited_debt），不再各寫一份
        if _unlmt:
            # ★ token女 2026-10-25：主人「顯示無限唔好」→ admin 無月額度，顯示 —（用量照扣、欠款照記）
            quota_txt = '—'; pct = 0
        else:
            quota_txt = format(quota, ',')
            pct = min(100, int(round(_free_used * 100.0 / quota))) if quota else 0
        neg = _paid < 0                                         # token女：只有付費賬戶為負才算欠債
        _free_out = (quota > 0 and _free_used >= quota)          # 免費額度已用完（自動轉付費）
        # ★ 2026-10-07 凜：警示與紅條一律以「Token 餘額為負」為判準，不再看免費月額度
        over = neg
        bal_hkd = _hkd(balance)                                   # ★ 2026-10-03 春：Token 餘額的 HK$ 金額（負數照顯示）
        used_hkd = _hkd(used)                                     # ★ 本月已用的 HK$ 金額
        free_hkd = _hkd(_free)                                    # token女：免費餘額 HK$
        paid_hkd = _hkd(_paid)                                     # token女：付費餘額 HK$
        free_used_hkd = _hkd(_free_used)                           # token女：本月免費額度已用 HK$
        quota_hkd = u'' if (_unlmt or not quota) else _hkd(quota)   # ★ 額度的 HK$ 金額（∞ 方案不顯示）
        if neg:
            if _unlmt:
                note = '⚠️ 欠款 ' + format(-_paid, ',') + ' token（admin 可無限欠款，服務不停）。'
            else:
                note = '⚠️ 付費餘額為負 ' + format(_paid, ',') + '，請充值後才能繼續使用。'
        elif _free_out:
            note = '免費額度已用完，已自動改用付費餘額。'
        elif quota and pct >= 80:
            note = '本月免費額度已用 ' + str(pct) + '%。'
        else:
            note = ''
        note_html = ('<div class="mc-note">' + note + '</div>') if note else ''
        bar_cls = ' class="over"' if over else ''
        plan_label = str(user.get('plan') or '').upper()
        initial = (str(username) or '?')[:1].upper()
        desc_html = ('<p class="mc-desc">' + str(plan.get('desc') or '') + '</p>') if plan.get('desc') else ''
        inner = (
            '<div class="mc">'
            '<div class="mc-hero">'
            '<div class="mc-avatar">' + initial + '</div>'
            '<div class="mc-who"><div class="mc-welcome">歡迎回來</div>'
            '<div class="mc-name">' + str(username) + '</div></div>'
            '<div class="mc-planbadge">' + plan_label + '</div>'
            '</div>'
            + desc_html +
            '<div class="mc-bal">'
            # [indexPage|2026-11-22|免費額度四件（label／數字／HK$／進度條）包一層，用完即整區轉灰|20261122 1425(HK)]
            '<div class="mc-free' + (' out' if _free_out else '') + '">'
            '<div class="mc-bal-label">' + ('免費額度（admin 無月額度，用量照扣）' if _unlmt else '免費額度（每月重置）') + '</div>'
            '<div class="mc-bal-num' + (' neg' if (_free < 0) else '') + '">' + format(_free, ',') + '</div>'
            '<div class="mc-bal-hkd">' + free_hkd + '</div>'
            '<div class="mc-usage-top"><span>本月免費額度已用</span><span><b>' + format(_free_used, ',') + '</b>'
            + '<span class="mc-hkd">' + free_used_hkd + '</span> / ' + quota_txt
            + (('<span class="mc-hkd q">' + quota_hkd + '</span>') if quota_hkd else '') + '</span></div>'
            '<div class="mc-bar"><i' + bar_cls + ' style="width:' + str(pct) + '%"></i></div>'
            '</div>'
            '<div class="mc-split"></div>'
            '<div class="mc-bal-label">付費餘額</div>'
            '<div class="mc-bal-num' + (' neg' if neg else '') + '">' + format(_paid, ',') + '</div>'
            '<div class="mc-bal-hkd' + (' neg' if neg else '') + '">' + paid_hkd + '</div>'
            + note_html + '<div style="margin-top:8px;padding-top:8px;border-top:1px dashed rgba(255,255,255,0.15);font-size:0.76rem;line-height:1.6;opacity:0.85">對帳：免費 ' + format(_free, ',') + ' ＋ 付費 ' + format(_paid, ',') + ' ＝ 總餘額 ' + format(_free + _paid, ',') + '｜本月免費已用 ' + format(_free_used, ',') + '（限額 ' + quota_txt + ' − 免費餘額）</div>' +
            '</div>'
            '<a class="mc-recharge" href="/recharge">⚡ 立即充值 / 升級方案</a>'
            '<a class="mc-recharge" href="/member/ledger" style="margin-top:8px;background:#2b6cb0">🧾 消費記錄（逐筆）</a>'
            '<div class="mc-sec"><div class="mc-sec-title">可用 Agent <span class="mc-count">(' + str(agent_count) + ')</span></div>'
            '<div class="mc-chips">' + chips + '</div></div>'
            '<div class="mc-foot"><a href="/logout">登出</a></div>'
            '</div>'
        )
        return _member_page(inner)

    def _spend_rows(username, limit=200):
        """會員消費記錄：合併三源（歌曲 song_charges／工具 ledger／對話 usage）。
        純唯讀彙整，不改任何帳。
        去重：會員系統 _deduct_tokens 會把歌曲扣費同步寫入 usage，
              故以 (整數秒, 點數) 為鍵，比對 song_charges 後跳過 usage 的重複列。"""
        rows = []
        song_keys = set()
        try:
            sp = os.path.join(os.path.dirname(_PATCH_DIR), '歌曲工作室代理_20261121', 'songs.db')
            if os.path.isfile(sp):
                con2 = sqlite3.connect('file:%s?mode=ro' % sp, uri=True)
                con2.row_factory = sqlite3.Row
                for r in con2.execute(
                        "SELECT kind, duration, credits, balance_after, ts FROM song_charges "
                        "WHERE username=? ORDER BY ts DESC LIMIT ?", (username, limit)):
                    ba = r['balance_after']
                    cred = int(r['credits'] or 0)
                    ts = float(r['ts'] or 0)
                    song_keys.add((int(round(ts)), cred))
                    rows.append({'ts': ts, 'kind': '歌曲',
                                 'item': str(r['kind'] or '-'), 'credits': cred,
                                 'balance': (int(ba) if ba is not None else None),
                                 'detail': ('%.2f 秒' % float(r['duration'] or 0)) if r['duration'] else ''})
                con2.close()
        except Exception as _e:
            print('[會員系統] 消費記錄(歌曲庫)失敗: %s' % _e, flush=True)
        try:
            con = _connect()
            for r in con.execute(
                    "SELECT reason, delta_tokens, balance_after, ts, idem_key FROM ledger "
                    "WHERE username=? ORDER BY ts DESC LIMIT ?", (username, limit)):
                ik = str(r['idem_key'] or '')
                if ik.startswith('song:'):
                    continue
                rows.append({'ts': float(r['ts'] or 0), 'kind': '工具',
                             'item': str(r['reason'] or '-'),
                             'credits': -int(r['delta_tokens'] or 0),
                             'balance': int(r['balance_after'] or 0), 'detail': ik})
            for r in con.execute(
                    "SELECT agent, tokens, ts FROM usage WHERE username=? ORDER BY ts DESC LIMIT ?",
                    (username, limit)):
                ts = float(r['ts'] or 0)
                tok = int(r['tokens'] or 0)
                if (int(round(ts)), tok) in song_keys:
                    continue
                rows.append({'ts': ts, 'kind': '對話',
                             'item': str(r['agent'] or '(未標記)'),
                             'credits': tok, 'balance': None, 'detail': ''})
            con.close()
        except Exception as _e:
            print('[會員系統] 消費記錄(主庫)失敗: %s' % _e, flush=True)
        rows.sort(key=lambda x: -x['ts'])
        return rows[:limit]

    @app.route('/member/ledger')
    def member_ledger():
        username = session.get('member_user')
        if not username:
            return member_login()
        try:
            limit = max(1, min(500, int(request.args.get('limit') or 200)))
        except Exception:
            limit = 200
        rows = _spend_rows(username, limit)
        try:
            hkdm = float(os.environ.get('MOK_HKD_PER_MILLION') or 68)
        except Exception:
            hkdm = 68.0
        unit = hkdm / 1000000.0
        try:
            off = int(float(os.environ.get('MOK_ADMIN_TIME_ZONE') or 8))
        except Exception:
            off = 8
        trs = []
        tot = 0
        for x in rows:
            tot += x['credits']
            trs.append(
                '<tr><td class="sl-t">%s</td><td>%s</td><td class="sl-i">%s%s</td>'
                '<td class="sl-n">%s</td><td class="sl-n">%.4f</td><td class="sl-n">%s</td></tr>'
                % (time.strftime('%Y-%m-%d %H:%M', time.gmtime(x['ts'] + off * 3600)) if x['ts'] else '-',
                   x['kind'], x['item'],
                   ('<span class="sl-d">' + x['detail'] + '</span>') if x['detail'] else '',
                   format(x['credits'], ','), x['credits'] * unit,
                   format(x['balance'], ',') if x['balance'] is not None else '-'))
        css = ('<style>.sl-wrap{overflow-x:auto}.sl-tb{width:100%;border-collapse:collapse;font-size:.82rem}'
               '.sl-tb th,.sl-tb td{padding:7px 6px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left}'
               '.sl-tb th{color:#9fb3c8;font-weight:600;font-size:.76rem}'
               '.sl-n{text-align:right;font-variant-numeric:tabular-nums}'
               '.sl-t{white-space:nowrap;color:#9fb3c8;font-size:.76rem}'
               '.sl-d{color:#7f8fa6;font-size:.72rem;margin-left:4px}'
               '.sl-sum{margin:6px 0 10px;font-size:.86rem;line-height:1.6}'
               '.sl-note{display:block;margin-top:4px;font-size:.74rem;color:#7f8fa6;line-height:1.5}</style>')
        table = (''.join(trs) if trs else
                 '<tr><td colspan="6" style="text-align:center;padding:18px">暫無記錄</td></tr>')
        body = (css + '<div class="mc-card"><div class="mc-title">🧾 消費記錄</div>'
                '<div class="sl-sum">共 %d 筆｜合計 <b>%s</b> 點 ＝ <b>HK$%.2f</b>'
                '<span class="sl-note">口徑：1 點 ≡ 1 token，HK$%g／百萬點</span></div>'
                '<div class="sl-wrap"><table class="sl-tb"><thead><tr>'
                '<th>時間（HKT）</th><th>類別</th><th>項目</th><th>點數</th><th>HK$</th><th>扣後餘額</th>'
                '</tr></thead><tbody>%s</tbody></table></div>'
                '<div class="sl-note" style="margin-top:10px">'
                '「對話」＝各 Agent 的 token 用量；「工具」＝系統工具扣費；'
                '「歌曲」＝歌曲工作室語音／歌詞／作曲明細。逐筆可核，與會員中心餘額同源。</div>'
                '<div class="mc-foot"><a href="/member">← 返回會員中心</a></div></div>'
                % (len(rows), format(tot, ','), tot * unit, hkdm, table))
        return _member_page(body)

    @app.route('/api/member/me')
    def api_member_me():
        username = session.get('member_user')
        if not username:
            return jsonify({'logged_in': False})
        user = _get_user(username)
        user = _ensure_month(user)
        if sync_plan(username):        # ★ 2026-10-07 凜：讀取即校正 pro/vip
            user = _get_user(username) or user
        # 2026-11-09 稚：對外 API 原本完全不回登入時間，客戶端只能猜。
        # 補 last_login（原始 epoch，供程式計算）＋ last_login_hkt（香港時間字串，供顯示）。
        _ll = user.get('last_login') or 0
        try:
            _off = int(float(os.environ.get('MOK_ADMIN_TIME_ZONE') or 8))
        except Exception:
            _off = 8
        try:
            _ll_hkt = time.strftime('%Y-%m-%d %H:%M', time.gmtime(float(_ll) + _off * 3600)) if _ll else '-'
        except Exception:
            _ll_hkt = '-'
        return jsonify({'logged_in': True, 'username': username, 'plan': user['plan'],
                        'balance_tokens': user['balance_tokens'], 'monthly_used': user['monthly_used'],
                        'free_balance': user.get('free_balance'), 'paid_balance': user.get('paid_balance'),
                        'last_login': _ll, 'last_login_hkt': _ll_hkt, 'timezone': 'UTC%+d' % _off})

    print(f"[會員系統] 補丁已載入 | DB={MEMBER_DB} | 路由: /login /register /logout /member /api/member/me")

# ---------- 初始化 ----------
_init_db()


# ============================================================
# 【已停用】身分感知注入 Identity Awareness Injection（2026-09-27）
#   原舊身分塊已整段移出，改由唯一真相來源提供：
#     身分核心_202609250200/保丁.py → admin 判定 = member.db users.is_admin=1
#     （不再有帳號名白名單、不再有 plan == 'admin' 提權、不再有 MOK_MEMBER_ADMIN fallback）
#   本檔保留 /login /register /logout /member /api/member/me 與 token 扣費。
# ============================================================
