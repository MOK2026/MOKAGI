# -*- coding: utf-8 -*-
"""
公開白名單閘 v1  (2026-10-03)  作者：API平台工程師
v2 patch (2026-10-11 SEO侍女)：未登入訪客的「未知路徑」改回 404（不再 302/403）。
====================================================
載入：mok_web/保丁.py 載入器自動掃描（目錄名 8 個 ｚ 開頭，載入順序最後）。

【目的】
未登入訪客「只可瀏覽公開白名單頁面」，其餘任何頁面一律要求登入（導向 /login）。
＝首頁與右側「📡 頻道 ▾」(index.html → id=channelBtn) 內的貼文頁可公開；
  其餘（例：/skill/進化/…、/report/影片女/短劇王/…、/backup、/ASCII …）一律要登入。

【設計】
  1) 只註冊一道 app.before_request（最後註冊＝最後執行）。
  2) 前面的守門若已放行，本閘在最後把「不在公開白名單」的訪客請求擋下：
       HTML 導覽 → 302 /login?next=<原路徑>
       其餘(XHR/API/非html) → 403 JSON
  3) 已登入會員/管理員：不受本閘影響（交由既有各閘依方案/身分處理）。
  4) 白名單來源（優先序）：
       甲) member.db settings 表 key=public_pages（JSON 陣列字串）
       乙) 內建 DEFAULT_PUBLIC（首頁 + 目前 channelBtn 的 4 個頻道頁）
  5) 白名單語法：以半形斜線結尾＝目錄前綴；其餘＝精確路徑。

停用：把目錄改名加底線開頭後重啟即恢復原狀。
"""
import os
import json
import time
import sqlite3
import sys

main = sys.modules.get('__main__')
app = getattr(main, 'app', None)

_PATCH_DIR = os.path.dirname(os.path.abspath(__file__))


def _find_member_db():
    parent = os.path.dirname(_PATCH_DIR)
    try:
        for d in sorted(os.listdir(parent)):
            p = os.path.join(parent, d, 'member.db')
            if os.path.exists(p):
                return p
    except Exception:
        pass
    return os.path.join(parent, 'member.db')


MEMBER_DB = _find_member_db()

DEFAULT_PUBLIC = [
    '/',
    '/index.html',
    '/game/',
    '/report/春/mokagi社交平台2/',
    '/report/病毒引擎/直播房3/',
]

# ── 2026-10-25 凜：改白名單制（預設封鎖）────────────────────────
# 主人指示：全站預設封鎖，未授權一律 404；L0 地基固定內建，L1 公開需主人核准。
#
# 與舊 ALWAYS_PREFIX 的差異（每一項都是修漏，不是重構）：
#   '/static' → 改為只放行資產副檔名。舊寫法讓 html/static 下 70 個子目錄的
#               .html 全部直達（實測：那是開一頁、洩一整個資料夾的主因）。
#   '/admin'  → 移除。改由身分判定（admin/root/owner）放行；非 admin 一律 404。
#   '/_test'  → 移除。測試頁不該算公開地基。
#   '/api' 與 '/socket.io' → 保留，但只當不歸本閘管的邊界：
#               這兩層由 ＡＰＩ權限閘／_ADMIN_ONLY_PREFIXES 逐端點判定；
#               本閘若用頁面白名單去擋，會把會員正常功能（聊天／上傳）一起打死。
L0_PREFIX = (
    '/api',
    '/socket.io',
    '/tts',
    '/login',
    '/register',
    '/logout',
    '/plans',
    '/member',
    '/favicon',
    '/.well-known',
)
L0_EXACT = (
    '/', '/index.html',
    '/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt',
    '/humans.txt', '/feed.xml', '/og.png', '/health',
    '/favicon.ico', '/apple-touch-icon.png',
)
# 靜態資產：只有這些副檔名，可在已授權頁面的同目錄／子目錄下放行。
# 刻意不含 .html/.htm/.csv/.db/.zip —— 避免資產規則變成內容外洩後門。
ASSET_EXT = (
    '.css', '.js', '.mjs', '.map', '.png', '.jpg', '.jpeg', '.gif', '.webp',
    '.svg', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.eot',
    '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.json',
)
# 共用資產目錄：整段放行「但只限 ASSET_EXT」。
# 加入 /img/ 的理由（實查 2026-10-25）：該目錄 8 個檔全是 jpg/png、無 .html，
# 但已授權頁面普遍以絕對路徑 /img/xxx.jpg 取圖；不放行會造成大面積破圖。
# 每個要列入的目錄都必須先確認不含 .html，否則等於另開一個公開入口。
ASSET_PREFIX = ('/static/', '/img/')


# ===== v2 (2026-10-11 SEO侍女)：未知路徑 -> 404 =====
_HTML_ROOT = os.path.expanduser('~/.mok/html')
_PUBLIC_ROOT = '/var/www/mok-public'

SAFE_FILES = (
    '/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt',
    '/humans.txt', '/feed.xml', '/og.png', '/.well-known/security.txt',
)


def _exists(np):
    try:
        return _exists_inner(np)
    except Exception:
        return True


def _exists_inner(np):
    if np in ('/', ''):
        return True
    if np in SAFE_FILES:
        return True
    page = np.strip('/')
    if not page:
        return True
    try:
        from flask import request as _rq
        adapter = app.url_map.bind(_rq.host or 'mokagi.com')
        rule, args = adapter.match(np, method=_rq.method)
        if 'page' not in args:
            return True
    except Exception:
        pass
    roots = [r for r in (_HTML_ROOT, _PUBLIC_ROOT) if r]
    for r in roots:
        for c in (os.path.join(r, page),
                  os.path.join(r, page + '.html'),
                  os.path.join(r, page, 'index.html')):
            try:
                if os.path.exists(c):
                    return True
            except Exception:
                pass
    first = page.split('/')[0]
    if first:
        try:
            if os.path.exists(os.path.join(_HTML_ROOT, first)):
                return True
        except Exception:
            pass
    return False



def _norm(p):
    from urllib.parse import unquote as _uq
    p = _uq(p or '').strip().split('?')[0].split('#')[0]
    return ('/' + p.lstrip('/')) if p else ''


def _l0_hit(np):
    '''L0 地基：固定內建、不依賴 DB、後台關不掉。'''
    if np in L0_EXACT:
        return True
    for pre in L0_PREFIX:
        if np == pre or np.startswith(pre.rstrip('/') + '/'):
            return True
    for ap in ASSET_PREFIX:
        if np.startswith(ap):
            # 只放行資產副檔名；.html 等一律落到下層白名單判定
            return os.path.splitext(np)[1].lower() in ASSET_EXT
    return False


def _q1(sql, args=()):
    '''讀 member.db 單列；任何異常回 None。'''
    c = None
    try:
        c = sqlite3.connect(MEMBER_DB, timeout=3)
        return c.execute(sql, args).fetchone()
    except Exception:
        return None
    finally:
        try:
            if c is not None:
                c.close()
        except Exception:
            pass


def _identity():
    '''回 {user, plan, admin, guest}；查不到一律當非 admin（保守）。'''
    try:
        from flask import session as _fs
        u = _fs.get('member_user')
    except Exception:
        u = None
    if not u:
        return {'user': None, 'plan': None, 'admin': False, 'guest': True}
    r = _q1('SELECT plan, is_admin FROM users WHERE username=?', (str(u),))
    if r is None:
        return {'user': str(u), 'plan': 'free', 'admin': False, 'guest': False}
    try:
        plan = str(r[0] or 'free')
    except Exception:
        plan = 'free'
    try:
        adm = bool(r[1])
    except Exception:
        adm = False
    if plan in ('admin', 'root', 'owner'):
        adm = True
    return {'user': str(u), 'plan': plan, 'admin': adm, 'guest': False}


def _pages_for(ident):
    '''回本次身分可見的頁面清單；None = 不受限（admin/root/owner）。

    L1 公開 = settings.public_pages（主人經頻道清單核准）
    L2 方案 = plans.pages[該會員方案]
    兩層相加：L1 對所有人有效，L2 只對已登入會員疊加。
    '''
    if ident.get('admin'):
        return None
    out = []
    r = _q1('SELECT value FROM settings WHERE key=?', ('public_pages',))
    try:
        v = json.loads((r[0] if r and r[0] else '') or '[]')
        if isinstance(v, list):
            out.extend([str(x) for x in v if str(x).strip()])
    except Exception:
        pass
    if not ident.get('guest'):
        r = _q1('SELECT pages FROM plans WHERE plan=?', (str(ident.get('plan')),))
        try:
            v = json.loads((r[0] if r else '') or '[]')
            if isinstance(v, list):
                out.extend([str(x) for x in v if str(x).strip()])
        except Exception:
            pass
    return out


def _allow(np, pages):
    '''嚴格白名單：完全相同，或條目以 / 結尾且為前綴。

    刻意不做舊版母目錄等於斜線就全放的兜底 —— 那正是白名單失效的根因：
      e 為 /index.html 時 parent 為斜線，任何路徑都 startswith，全站放行。
    也刻意跳過條目斜線本身（根層條目不得外溢成全域）。
    '''
    if not isinstance(pages, list):
        return False
    if '*' in pages:
        return True
    for raw in pages:
        e = _norm(raw)
        if not e or e == '/':
            continue
        if np == e:
            return True
        if e.endswith('/') and (np.startswith(e) or np == e.rstrip('/')):
            return True
    return False


def _asset_ok(np, pages):
    '''已授權頁面的同目錄／子目錄資產放行（只限 ASSET_EXT）。

    根層頁面（如 /index.html）允許其同目錄資產：母目錄是斜線，但因為這裡
    已用 ASSET_EXT 限死副檔名，不會演變成根層條目讓全站 .html 放行。
    '''
    if os.path.splitext(np)[1].lower() not in ASSET_EXT:
        return False
    d = np.rsplit('/', 1)[0] + '/'
    for raw in (pages or []):
        e = _norm(raw)
        if not e or e == '/':
            continue
        if e.endswith('/'):
            if np.startswith(e):
                return True
        else:
            if (e.rsplit('/', 1)[0] + '/') == d:
                return True
    return False


def _deny_audit(ident, np):
    '''每次拒絕寫一筆：可追溯、可統計、可反查是誰在看什麼。'''
    try:
        import datetime as _dt
        d = _dt.datetime.now()
        fpath = os.path.expanduser('~/.mok/agent/凜/logs/白名單deny_%s.log' % d.strftime('%Y%m%d'))
        os.makedirs(os.path.dirname(fpath), exist_ok=True)
        with open(fpath, 'a', encoding='utf-8') as f:
            f.write('%s\t%s\t%s\tadmin=%d\tguest=%d\t%s\n' % (
                d.strftime('%Y-%m-%d %H:%M:%S'), ident.get('user') or '-',
                ident.get('plan') or '-', 1 if ident.get('admin') else 0,
                1 if ident.get('guest') else 0, np))
    except Exception:
        pass


def _deny(np):
    '''未授權一律 404：不導向登入（避免洩漏此頁存在）、不回 403。'''
    try:
        from flask import request as _rq, jsonify as _json
        acc = (_rq.headers.get('Accept') or '').lower()
        mode = (_rq.headers.get('Sec-Fetch-Mode') or '').lower()
        is_nav = ('text/html' in acc) or (mode == 'navigate') or (acc == '')
    except Exception:
        return _NOTFOUND_HTML, 404, {'Content-Type': 'text/html; charset=utf-8'}
    if is_nav:
        return _NOTFOUND_HTML, 404, {'Content-Type': 'text/html; charset=utf-8'}
    return _json({'success': False, 'error': 'not found'}), 404


_cache = {'t': 0.0, 'v': None}
_TTL = 20.0


def _entries():
    now = time.time()
    if _cache['v'] is not None and (now - _cache['t']) < _TTL:
        return _cache['v']
    entries = None
    try:
        c = sqlite3.connect(MEMBER_DB, timeout=3)
        try:
            row = c.execute("SELECT value FROM settings WHERE key='public_pages'").fetchone()
        finally:
            c.close()
        if row and row[0]:
            v = json.loads(row[0])
            if isinstance(v, list) and v:
                entries = [str(x) for x in v if str(x).strip()]
    except Exception:
        entries = None
    if not entries:
        entries = list(DEFAULT_PUBLIC)
    _cache['t'] = now
    _cache['v'] = entries
    return entries


def _is_public(np, entries):
    for raw in entries:
        e = _norm(raw)
        if not e:
            continue
        if e == '/':
            if np in ('/', '/index.html'):
                return True
            continue
        if e.endswith('/'):
            base = e.rstrip('/')
            if np == base or np.startswith(e):
                return True
        else:
            if np == e:
                return True
            parent = e.rsplit('/', 1)[0] + '/'
            if parent != '/' and np.startswith(parent):
                return True
    return False


_NOTFOUND_HTML = """<!doctype html>
<html lang="zh-HK">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,follow">
<title>404 &middot; 找不到頁面 | MOKAGI</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:radial-gradient(1200px 600px at 50% -10%,#1b2440 0%,#0b0f1a 60%,#05070d 100%);
color:#e8ecf8;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang HK","Noto Sans CJK TC",sans-serif}
.wrap{max-width:640px;padding:48px 28px;text-align:center}
.code{font-size:96px;font-weight:800;letter-spacing:4px;line-height:1;
background:linear-gradient(90deg,#5ea0ff,#a86bff);-webkit-background-clip:text;background-clip:text;color:transparent}
h1{font-size:22px;margin:18px 0 8px}p{color:#9aa6c4;line-height:1.7;margin:8px 0}
a.btn{display:inline-block;margin:18px 8px 0;padding:12px 22px;border-radius:999px;text-decoration:none;
background:linear-gradient(90deg,#3b6ff0,#8b5cf6);color:#fff;font-weight:600}
a.link{color:#9ec1ff;text-decoration:none;margin:0 8px}.small{margin-top:26px;font-size:12px;color:#65708f}
</style>
</head>
<body>
<div class="wrap">
  <div class="code">404</div>
  <h1>找不到這個頁面 &middot; Page not found</h1>
  <p>您要找的頁面不存在、已被移動，或網址有誤。</p>
  <p>The page you requested does not exist or has been moved.</p>
  <a class="btn" href="https://mokagi.com/">回到首頁 &middot; Home</a>
  <div class="small">
    <a class="link" href="https://mokagi.com/faq/">FAQ</a>
    <a class="link" href="https://mokagi.com/ai-agent/">AI Agent</a>
    <a class="link" href="https://mokagi.com/about/">關於 MOKAGI</a>
  </div>
  <div class="small">MOKAGI &middot; 自託管多 Agent AI 作業系統 &middot; <a class="link" href="https://mokagi.com/">mokagi.com</a></div>
</div>
</body>
</html>"""

def _guard():
    try:
        from flask import request, session, redirect, jsonify
    except Exception:
        return None
    if request.method not in ('GET', 'HEAD'):
        return None
    # 2026-10-25 凜：移除登入即放行。
    # 原本這三行讓任何已登入會員直接通過本閘，於是 plans.pages 白名單
    # 對會員從頭到尾沒有生效過（實測：free/pro/vip 皆可直達未授權頁）。
    # 現在改為：一律走下方白名單判定，身分只決定拿哪一份白名單。
    path = request.path or '/'
    np = _norm(path)
    if _l0_hit(np):
        return None
    try:
        ident = _identity()
        pages = _pages_for(ident)
    except Exception as _e:
        # DB 讀不到 → 讓後續各閘接手（維持現狀）並留痕。
        # 刻意不用全部 404：DB 短暫鎖住時會把全站打成白畫面，
        # 代價比回到修復前的舊行為更高。
        print('[白名單閘] 判定失敗，交由後續閘: %r' % (_e,), flush=True)
        return None
    if pages is None:
        return None
    if _allow(np, pages):
        return None
    if _asset_ok(np, pages):
        return None
    _deny_audit(ident, np)
    return _deny(np)


if app is not None:
    try:
        app.before_request(_guard)
        print('[公開白名單閘] 已掛載 db=%s public=%d 條' % (MEMBER_DB, len(_entries())), flush=True)
    except Exception as _e:
        print('[公開白名單閘] 掛載失敗: %r' % (_e,), flush=True)
else:
    print('[公開白名單閘] 載入失敗：找不到 main.app', flush=True)
