    // ===== Monaco Editor 配置與輔助函數 =====
    const MOK_WEB_BUILD = 'input-tap3-workspace-20260921-01+dotfile-save-20261017';
    // 輸入框提示（唯一來源）：手勢（右滑/左滑/點3下輸入框）+ 長按送出鍵錄音  indexPage|placeholder改點3下開工作區|20260921
    const MOK_INPUT_HINT = '輸入訊息⋯（Enter換行 · Shift+Enter送出 · Ctrl+V貼截圖）\n手勢：右滑→對話歷史 · 左滑→水晶盤 · 點3下輸入框→工作區 · 長按送出鍵→錄音';
    console.log('[MOK_BUILD]', MOK_WEB_BUILD, 'host=', location.hostname);
    const MONACO_CDN = "https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min";
    
    // ===== 一鍵確認（web 版免打字）=====
    // 從回覆文字中提取確認指令：/confirm <code>、/cancel <code>、/admin confirm <token>
    function extractConfirmCommands(text) {
        if (!text) return [];
        var cmds = [];
        // 🔧 2026-09-19：先剝掉程式碼圍籬與行內反引號（避免把文件／程式碼範例裡的示範指令誤判成按鈕），
        // 並以 [ \t]+ 取代 \s+（\s 會吃換行，dump 出來的設定檔常因此跨行誤配對），並限制 token 長度。
        var s = String(text)
            .replace(/\r\n?/g, '\n')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/`[^`\n]*`/g, ' ');
        var m1 = s.match(/\/admin[ \t]+confirm[ \t]+([A-Za-z0-9_\-]{1,64})/g);
        var m2 = s.match(/\/confirm[ \t]+([A-Za-z0-9_\-]{1,64})/g);
        var m3 = s.match(/\/cancel[ \t]+([A-Za-z0-9_\-]{1,64})/g);
        if (m1) cmds = cmds.concat(m1);
        if (m2) cmds = cmds.concat(m2);
        if (m3) cmds = cmds.concat(m3);
        // 去重
        return cmds.filter(function(v, i, a) { return a.indexOf(v) === i; });
    }
    // 點擊同意/取消按鈕 → 自動發送確認指令
    async function sendConfirmCommand(btn) {
        if (!btn) return;
        var cmd = btn.getAttribute("data-cmd");
        if (!cmd) return;
        btn.disabled = true;
        btn.textContent = "⏳ 發送中...";
        try {
            await sendUserMessage(cmd);
        } catch (e) {
            console.error("[sendConfirmCommand]", e);
            btn.disabled = false;
            btn.textContent = (cmd.indexOf("/cancel") === 0) ? "❌ 取消" : "✅ 同意執行";
        }
    }
    
    // ===== 通用行動鍵（P1）：解析助手回覆中的 [[行動]]…[[/行動]] 選項區塊 =====
    // 區塊格式（每個選項一行，可用「=>」分隔顯示標籤與實際要送出的內容）：
    //   [[行動]]
    //   1. 顯示標籤 => 按下後等於主人親手打出的訊息
    //   2. 另一個選項
    //   [[/行動]]
    function extractActions(text) {
        if (!text) return [];
        var m = String(text).match(/\[\[行動\]\]([\s\S]*?)\[\[\/行動\]\]/);
        if (!m) return [];
        var out = [];
        var ls = m[1].split(/\r?\n/);
        for (var i = 0; i < ls.length; i++) {
            var ln = ls[i].replace(/^\s*(\d+[\.\)、]|[-*•])\s*/, '').trim();
            if (!ln) continue;
            var label = ln, send = ln;
            var idx = ln.indexOf('=>');
            if (idx >= 0) { label = ln.slice(0, idx).trim(); send = ln.slice(idx + 2).trim(); }
            if (!label) continue;
            var _um = (/^url:\s*(\S+)\s*$/i).exec(send || '');
            if (_um && _um[1].indexOf('https://') === 0 && _um[1].search(/[\s<>]/) < 0) { out.push({ label: label, url: _um[1], isUrl: true }); continue; }
            // [靜|2026-11-29|額度引導] 新增 panel: 種類 → 一撳開站內會員面板（auth＝訪客去登入、已登入去充值）
            var _pm = (/^panel:\s*(\S+)\s*$/i).exec(send || '');
            if (_pm) { out.push({ label: label, panel: _pm[1], isPanel: true }); continue; }
            out.push({ label: label, send: send || label });
        }
        return out;
    }
    // 移除 [[行動]]…[[/行動]] 區塊，避免把原始標記顯示給主人
    function stripActionBlocks(text) {
        if (!text) return text;
        return String(text).replace(/\n*\[\[行動\]\][\s\S]*?\[\[\/行動\]\]\n*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    // 點擊行動鍵 → 以主人身分送出對應訊息（沿用既有送出路徑）
    async function sendActionChoice(btn) {
        if (!btn) return;
        var msg = btn.getAttribute('data-send');
        if (!msg) return;
        var old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '⏳ 送出中...';
        try { await sendUserMessage(msg); }
        catch (e) { console.error('[sendActionChoice]', e); btn.disabled = false; btn.textContent = old; }
    }

    // 設定 Monaco Worker 從 CDN 載入
    window.MonacoEnvironment = {
        getWorkerUrl: function(workerId, label) {
            const workerMap = {
                editorWorkerService: "/vs/editor/editor.worker.js",
                json: "/vs/language/json/json.worker.js",
                css: "/vs/language/css/css.worker.js",
                html: "/vs/language/html/html.worker.js",
                typescript: "/vs/language/typescript/ts.worker.js",
                javascript: "/vs/language/typescript/ts.worker.js",
            };
            const path = workerMap[label] || "/vs/editor/editor.worker.js";
            return URL.createObjectURL(new Blob([
                `importScripts('${MONACO_CDN}${path}');`
            ], { type: 'application/javascript' }));
        }
    };

    function loadMonacoLoader() {
        return new Promise((resolve, reject) => {
            const monacoRequire = window.require || window.requirejs;
            if (typeof monacoRequire !== "undefined" && typeof monacoRequire.config === "function") {
                return resolve(monacoRequire);
            }
            const script = document.createElement('script');
            script.src = MONACO_CDN + "/vs/loader.js";
            script.onload = () => {
                const loadedRequire = window.require || window.requirejs;
                if (typeof loadedRequire !== "undefined" && typeof loadedRequire.config === "function") {
                    resolve(loadedRequire);
                } else {
                    reject(new Error('Monaco loader loaded but require is undefined'));
                }
            };
            script.onerror = () => reject(new Error('Failed to load Monaco loader from CDN'));
            document.head.appendChild(script);
        });
    }

    window._monacoReady = false;
    window._monacoPending = [];

    loadMonacoLoader().then((requireFn) => {
        requireFn.config({ paths: { vs: MONACO_CDN + "/vs" } });
        requireFn(["vs/editor/editor.main"], function() {
            window._monacoReady = true;
            // 定義 VS Dark 主題微調
            monaco.editor.defineTheme("mokagiDark", {
                base: "vs-dark",
                inherit: true,
                rules: [],
                colors: {
                    "editor.background": "#1e1e1e",
                    "editor.foreground": "#d4d4d4",
                    "editorLineNumber.foreground": "#6e6e6e",
                    "editorCursor.foreground": "#4ec9b0",
                    "editor.selectionBackground": "#264f78",
                }
            });
            const pending = window._monacoPending;
            window._monacoPending = [];
            pending.forEach(cb => cb());
        });
    }).catch((err) => {
        console.error('Monaco initialization failed:', err);
    });
    
    // 當 Monaco 載入完成後執行回調
    function whenMonacoReady(cb) {
        if (window._monacoReady && typeof monaco !== "undefined") {
            cb();
        } else {
            window._monacoPending.push(cb);
        }
    }
    
    // 語言偵測：根據副檔名回傳 Monaco language ID
    function getLanguageFromPath(path) {
        if (!path) return "plaintext";
        const ext = path.split(".").pop().toLowerCase();
        const map = {
            js: "javascript", mjs: "javascript", ts: "typescript",
            py: "python", pyw: "python",
            html: "html", htm: "html", css: "css", scss: "scss", less: "less",
            json: "json", jsonl: "json", xml: "xml", yaml: "yaml", yml: "yaml",
            md: "markdown", markdown: "markdown",
            sh: "shell", bash: "shell", zsh: "shell", bat: "bat", ps1: "powershell",
            sql: "sql", c: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", h: "c", hpp: "cpp",
            java: "java", rs: "rust", go: "go", rb: "ruby", php: "php",
            swift: "swift", kt: "kotlin", scala: "scala",
            txt: "plaintext", log: "plaintext", conf: "ini", ini: "ini",
            toml: "ini", cfg: "ini", dockerfile: "dockerfile",
        };
        return map[ext] || "plaintext";
    }
    
    // Monaco 輔助物件（全域）
    window.monacoHelp = {
        _editor: null,
        _container: null,
        getValue: function() {
            return this._editor ? this._editor.getValue() : "";
        },
        setValue: function(val) {
            if (this._editor) this._editor.setValue(val);
        },
        init: function(container, value, language) {
            if (this._editor) this._editor.dispose();
            this._container = container;
            this._editor = monaco.editor.create(container, {
                value: value || "",
                language: language || "plaintext",
                theme: "mokagiDark",
                automaticLayout: true,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                fontSize: 14,
                fontFamily: "Cascadia Code, 'Courier New', monospace",
                cursorBlinking: "smooth",
                wordWrap: "on",
            });
        },
        dispose: function() {
            if (this._editor) {
                this._editor.dispose();
                this._editor = null;
                this._container = null;
            }
        },
        setLanguage: function(language) {
            if (this._editor) {
                monaco.editor.setModelLanguage(this._editor.getModel(), language);
            }
        },
        pasteAtCursor: function(text) {
            if (this._editor) {
                const position = this._editor.getPosition();
                this._editor.executeEdits('', [{
                    range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
                    text: text,
                    forceMoveMarkers: true,
                }]);
                this._editor.focus();
            }
        }
    };

    // 全局狀態
    let currentAgent = null;
    let agentList = [];
    let agentStates = {};  // { agentName: { isRunning: false, hasNewCompleted: false } }
    let mokConfig = {};
    let agentStartMsg = '';
    let agentStartMsgs = {};  // 20261022（mokagi說明）B案：{ agentName: 該房自己的開場白 }
    let modelsList = [];
    let currentModelIndex = 0;
    let currentTool = 'room';
    /* idx|2026-10-23 21:05(HK)|右側工作區預設頁改由身分決定|admin→自助頁原型(/ask)、其他→房間；新增備援頁表與真人操作鎖，避免 tools.json 未載入時面板空白或覆蓋主人手動選擇 */
    /* idx|2026-10-24 18:25(HK)|會員右側工作區預設頁＝自助頁原型(/ask)|是否放行交由 tools_perm.json 矩陣決定，矩陣關掉即自動退回房間，不寫死身分 */
    const DEFAULT_TOOL_MEMBER = '自助頁原型';
    const DEFAULT_TOOL_ADMIN = '自助頁原型';
    const DEFAULT_TOOL_OTHER = 'room';
    const TOOL_PAGE_FALLBACK = { '自助頁原型': '/ask' };
    let defaultToolLocked = false;
    const RUNNING_AGENT_STORAGE_KEY = 'mokagi_running_agent_v1';
    const RUNNING_AGENT_MAX_AGE_MS = 5 * 60 * 1000;

    function getPersistedRunningAgent() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(RUNNING_AGENT_STORAGE_KEY) || 'null');
            if (saved && saved.agent && Date.now() - saved.startedAt < RUNNING_AGENT_MAX_AGE_MS) {
                return saved.agent;
            }
            sessionStorage.removeItem(RUNNING_AGENT_STORAGE_KEY);
        } catch (e) {
            sessionStorage.removeItem(RUNNING_AGENT_STORAGE_KEY);
        }
        return null;
    }

    function persistRunningAgent(agent) {
        try {
            sessionStorage.setItem(RUNNING_AGENT_STORAGE_KEY, JSON.stringify({ agent, startedAt: Date.now() }));
        } catch (e) {}
    }

    function clearPersistedRunningAgent(agent) {
        try {
            const saved = JSON.parse(sessionStorage.getItem(RUNNING_AGENT_STORAGE_KEY) || 'null');
            if (!agent || !saved || saved.agent === agent) sessionStorage.removeItem(RUNNING_AGENT_STORAGE_KEY);
        } catch (e) {
            sessionStorage.removeItem(RUNNING_AGENT_STORAGE_KEY);
        }
    }
    // ===== 分頁加載相關 =====
    let allMessages = [];
    let chatHistoryOffset = 0;
    let chatHistoryHasMore = true;
    let loadingMore = false;
    const CHAT_HISTORY_PAGE_SIZE = 10;

    const socket = (function() {
        const ioFn = typeof window !== 'undefined' ? window.io : undefined;
        if (typeof ioFn === 'function') {
            return ioFn({
                // [修 2026-10-05 mokagi說明] 服務端已停用 websocket（P1-9 socketio輪詢）；前端必須只走 polling，否則連線永遠卡在 websocket error 且不 fallback → Soul/Jobs/Logs/設定 8 秒逾時。
                transports: ['polling'],
                reconnection: true,
                reconnectionDelay: 1000,
                reconnectionDelayMax: 10000,
                reconnectionAttempts: Infinity,
                pingTimeout: 120000,
                pingInterval: 30000,
            });
        }
        return {
            connected: false,
            on: function() {},
            emit: function() {},
            off: function() {},
            disconnect: function() {},
            connect: function() {},
        };
    })();

    // 將主 Web 的瀏覽器錯誤送到獨立維修台；維修台不依賴 mok_web 本身。
    (function installRepairConsoleReporter() {
        const repairUrl = (location.hostname === '127.0.0.1' || location.hostname === 'localhost')
            ? 'http://127.0.0.1:5001/api/console' : '';
        if (!repairUrl) return;
        const report = (payload) => fetch(repairUrl, {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload), keepalive: true
        }).catch(() => {});
        window.addEventListener('error', (event) => report({type: 'error', message: event.message, source: event.filename, line: event.lineno, column: event.colno}));
        window.addEventListener('unhandledrejection', (event) => report({type: 'unhandledrejection', message: String(event.reason)}));
    })();

// Toast 提示：1秒後漸變透明消失
function showQuoteToast(message) {
    const toast = document.createElement("div");
    toast.textContent = message;
    toast.style.cssText = "position:fixed; bottom:50%; left:50%; transform:translateX(-50%); background:#4ec9b0; color:#000; padding:8px 20px; border-radius:8px; font-size:14px; z-index:9999; opacity:1; transition:opacity 0.5s ease; pointer-events:none;";
    document.body.appendChild(toast);
    setTimeout(() => { toast.style.opacity = "0"; }, 1000);
    setTimeout(() => { toast.remove(); }, 1500);
}

// ===== 批次D 第3條：通用確認對話框（緊急停止鍵二次確認用） =====
// showMokConfirm('訊息', () => { 確定後要做的事 }, { okText:'確定', cancelText:'取消' })
function showMokConfirm(message, onConfirm, opts) {
    opts = opts || {};
    const okText = opts.okText || '確定';
    const cancelText = opts.cancelText || '取消';

    const mask = document.createElement('div');
    mask.id = 'mokConfirmMask';
    mask.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:100000;display:flex;align-items:center;justify-content:center;padding:18px;';

    const card = document.createElement('div');
    card.style.cssText = 'max-width:min(420px,92vw);background:#1e1f22;border:1px solid rgba(224,85,97,.55);border-radius:14px;padding:18px 18px 14px;box-shadow:0 12px 40px rgba(0,0,0,.6);color:#e6e6e6;font-size:14px;line-height:1.6;';

    const msg = document.createElement('div');
    msg.style.cssText = 'white-space:pre-wrap;margin-bottom:14px;word-break:break-word;';
    msg.textContent = message;

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;';

    function mkBtn(txt, danger) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = txt;
        b.style.cssText = 'font-size:14px;padding:8px 16px;border-radius:999px;cursor:pointer;'
            + 'border:1px solid ' + (danger ? 'rgba(224,85,97,.6)' : 'rgba(255,255,255,.22)') + ';'
            + 'background:' + (danger ? 'rgba(224,85,97,.18)' : 'rgba(255,255,255,.06)') + ';'
            + 'color:' + (danger ? '#ff8a92' : '#dddddd') + ';';
        return b;
    }
    const cancelBtn = mkBtn(cancelText, false);
    const okBtn = mkBtn(okText, true);

    function onKey(e) { if (e.key === 'Escape') close(); }
    function close() {
        mask.remove();
        document.removeEventListener('keydown', onKey);
    }

    cancelBtn.addEventListener('click', close);
    mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
    okBtn.addEventListener('click', () => {
        close();
        try { if (typeof onConfirm === 'function') onConfirm(); } catch (err) { console.error(err); }
    });

    row.appendChild(cancelBtn);
    row.appendChild(okBtn);
    card.appendChild(msg);
    card.appendChild(row);
    mask.appendChild(card);
    document.body.appendChild(mask);
    document.addEventListener('keydown', onKey);
    setTimeout(() => { try { okBtn.focus(); } catch (e) {} }, 30);
    return mask;
}

let currentFileMode = 'preview';  // 'preview' 或 'edit'
let currentHtmlContent = '';      // 儲存當前 HTML 檔案的完整內容
    let chatMessagesDiv = null;
    let currentThinkDiv = {};     // { agentName: DOM element }
    let currentReplyDiv = {};     // { agentName: DOM element }
    let currentAssistantDiv = {}; // { agentName: DOM element }
    let accumulatedReply = {};    // { agentName: string }
    let accumulatedThink = {};    // { agentName: string }
    let streamGen = {};           // { agentName: number } 追蹤當前世代，防止舊 done 污染新 UI
    let streamFinished = {};      // { agentName: bool } 流式是否已結束（done），阻止殘留 reply/think 事件重建 stream-container
    // 🔧 輪次分組渲染：每輪獨立顯示思考→工具→結果
    let rounds = {};              // { agentName: [{think, tool_calls, tool_results, reply, iteration}] }
    let currentRoundIdx = {};     // { agentName: number } 當前活躍的輪次索引
    let _roundRenderPending = {}; // { agentName: bool } 渲染節流：同一幀內只排一次完整重建
    let _roundRenderRAF = {};     // { agentName: rafId }
    let fileContentPre, imageViewer, videoViewer, audioViewer, currentFilenameSpan;
    let scrollBtn = null;
    let quickJumpPanel = null;  // 快速跳轉面板的DOM
    



    const Mok_web_lines = 10



    // ══ 統一計費：唯一價格源 core/mok_price.py（模板注入 window.MOKAGI_PRICE，或由 mok_price.js 從 /api/price 讀取）══
    let MokAgi_Token_Price_HK = (window.MOKAGI_PRICE && window.MOKAGI_PRICE.price_per_token) ? window.MOKAGI_PRICE.price_per_token : 0.000068;
    if (window.MokAgiPrice) { MokAgiPrice.ready().then(function(){ MokAgi_Token_Price_HK = MokAgiPrice.perToken; }); }
    // 平時輸出價格 (6元/百萬tokens) 估算(隨時轉)
    // https://api-docs.deepseek.com/zh-cn/quick_start/pricing/




    // main.js
    let userId = localStorage.getItem('web_user_id');
    if (!userId) {
        userId = 'web_guest_' + Math.random().toString(36).substring(2, 10);
        localStorage.setItem('web_user_id', userId);
    }

    // ══════════════════════════════════════════════════════════════════════
    // 🔧 20260927【未登入用戶對話保留】凜
    //   /api/chat_history 需帶「後端頒發的訪客身分」才會回資料：
    //   resolve_tenant_arg()／resolve_tenant() 只認 (a) 登入 session 或
    //   (b) ?user_id= / body.user_id（且須符合 web_guest_* 或 guest:<sid>），
    //   否則一律回 None → GET 回空陣列、POST 回 401 → 刷新後對話全清空。
    //   這裡統一提供：① ensureMokIdentity() 取得後端身分並落地
    //                ② _mokUidNow() / _mokUidQuery() 供 chat_history 請求帶上身分
    // ══════════════════════════════════════════════════════════════════════
    let _mokUidCache = '';
    let _mokIdentityPromise = null;
    function _mokUidNow() {
        try { if (_mokUidCache) return _mokUidCache; } catch (e) {}
        try {
            const _s = localStorage.getItem('mokagi_user_id') || '';
            if (_s) return _s;
        } catch (e) {}
        try { if (typeof userId !== 'undefined' && userId) return userId; } catch (e) {}
        try { return localStorage.getItem('web_user_id') || ''; } catch (e) { return ''; }
    }
    function _mokUidQuery() {
        const _u = _mokUidNow();
        return _u ? ('&user_id=' + encodeURIComponent(_u)) : '';
    }
    function ensureMokIdentity() {
        if (_mokIdentityPromise) return _mokIdentityPromise;
        _mokIdentityPromise = fetch('/api/member/header', { credentials: 'same-origin' })
            .then(function(r) { return r.ok ? r.json() : null; })
            .then(function(d) {
                if (d && d.success !== false) {
                    const _uid = d.logged_in ? String(d.username || '') : String(d.temp_id || '');
                    if (_uid) {
                        _mokUidCache = _uid;
                        try {
                            localStorage.setItem('mokagi_user_id', _uid);
                            if (!d.logged_in) localStorage.setItem('web_user_id', _uid);
                        } catch (e) {}
                        try { if (typeof userId !== 'undefined') userId = _uid; } catch (e) {}
                    }
                }
                return _mokUidCache || _mokUidNow();
            })
            .catch(function() { return _mokUidNow(); });
        return _mokIdentityPromise;
    }


// --- 程式碼庫 直接將檔傳給llm ----

    // 附件列表
    let attachments = [];
    // 【idx｜2026-10-09 12:59 (HK)｜移除「輸入過長文字自動轉臨時文件」機制】
    // 原因：臨時文件在對話後難以找回原內容。現改為長文字直接留在輸入框、原樣送出。


/* ===== 批次E：標題預覽（內文首 X 字）與附件類型辨識 ===== */
const TITLE_PREVIEW_CHARS = 40;   /* 附件／訊息標題：顯示內文首 X 字 */
const FOLD_PREVIEW_CHARS  = 30;   /* 摺疊區塊（log／工具輸出）標題：顯示內文首 X 字 */

/* 取內文首 X 字：壓縮空白、只留一行，適合當標題 */
function titlePreviewText(text, limit) {
    const n = limit || TITLE_PREVIEW_CHARS;
    if (text === null || text === undefined) return '';
    const s = String(text).replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    return s.length > n ? s.slice(0, n) + '…' : s;
}

/* ===== 剝走附件前言（對話歷史摘要用）=====
 * [idx|對話歷史摘要|附件訊息送到模型的正文前面有一大段「使用者附加了以下檔案…→ 使用者的問題：」，
 *  這段對模型有用、對人卻是廢字。這裡只做顯示層抽取：優先取「使用者的問題：」之後的真正內容
 *  （錄音的 STT 轉寫緊接在 [[🎤N]] 之後，所以取到的就是主人當日真正講過的話），再清定位標記與收尾句。
 *  不改 DB、不改氣泡、不改送給模型的原文；沒有前言者原樣返回（零回歸）|20261210_1145(HK)] */
const _ATT_HEADER_RE = /^使用者附加了以下檔案/;
const _ATT_BULLET_RE = /^[·•]\s*(?:🎤|🖼️|🎥)/;
const _ATT_NOTE_RE   = /^（下列路徑皆為暫存檔/;
const _ATT_ITEM_RE   = /^-\s*(?:🎵|🖼️|🎥|📄|📎|📁)/;
const _ATT_TAIL_RE   = /^請根據上述檔案內容回答。?$/;
function stripAttachmentPreamble(text) {
    if (text === null || text === undefined) return '';
    let s = String(text).replace(/\r\n?/g, '\n');
    // ① 標準格式：正文在「使用者的問題：」之後（取最後一個，附件內文含同名詞亦不誤中）
    const k = Math.max(s.lastIndexOf('使用者的問題：'), s.lastIndexOf('使用者的問題:'));
    if (k >= 0) {
        s = s.slice(k).replace(/^使用者的問題[：:]/, '');
    } else if (_ATT_HEADER_RE.test(s.trim())) {
        // ② 舊格式（無「使用者的問題：」）：逐行剝走前言（標題／規則／暫存提示／附件行）
        s = s.split('\n').filter(function (ln) {
            const t = ln.trim();
            return !(_ATT_HEADER_RE.test(t) || _ATT_BULLET_RE.test(t) || _ATT_NOTE_RE.test(t)
                  || _ATT_ITEM_RE.test(t) || _ATT_TAIL_RE.test(t));
        }).join('\n');
    }
    return s.replace(/\[\[(?:🎤|🖼️|🎥)\d+\]\]/g, ' ')
            .replace(/請根據上述檔案內容回答。?/g, ' ')
            .replace(/\s+/g, ' ').trim();
}

/* ===== 媒體逐字索引（語音 STT／截圖 vision）=====
 * [idx|主人反映：錄音與截圖訊息在「對話歷史」只顯示「使用者附加了以下檔案…」開頭，
 *  完全認不出當時講過乜|建立「檔案絕對路徑 → 轉錄／分析文字」索引。來源是每則回覆 rounds 的
 *  tool_calls.file_path 與 tool_results.text/analysis —— 這些資料一直存在，故不需改後端、不需重啟；
 *  對話歷史標題與氣泡內一行摘要改用此文字，查不到索引時完全沿用舊行為（零回歸）|20261029_0045(HK)] */
const MEDIA_TITLE_CHARS = 40;
const MEDIA_HINT_CHARS  = 160;
const _mediaTextByPath  = Object.create(null);
/* 路徑：絕對路徑、遇空白或「·」止；涵蓋錄音／圖片／影片常見副檔名 */
const _MEDIA_FILE_RE = /\/[^\s·「」（）()<>"']+\.(?:webm|mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|amr|png|jpe?g|gif|webp|bmp|heic|heif|mp4|mov|mkv|avi)\b/gi;
const _MEDIA_AUDIO_EXT_RE = /\.(?:webm|mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|amr)$/i;
/* 內文只有檔名（沒有 / 路徑）時的退路：仍可憑副檔名找回逐字稿 */
const _MEDIA_BARE_FILE_RE = /[\w\u4e00-\u9fff][\w\u4e00-\u9fff.\-]*\.(?:webm|mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|amr|png|jpe?g|gif|webp|bmp|heic|heif|mp4|mov|mkv|avi)\b/gi;
/* 各工具「結果 JSON 內哪個欄位是可用文字」 */
const _MEDIA_TOOL_TEXT = { stt: 'text', vision: 'analysis' };

function mediaNoteText(path, text) {
    if (!path || !text) return;
    const p = String(path).trim(), t = String(text).trim();
    if (!p || !t) return;
    _mediaTextByPath[p] = t;
    const base = p.split('/').pop();
    if (base && !_mediaTextByPath[base]) _mediaTextByPath[base] = t;   /* 內文只有檔名時亦查得到 */
}

/* 後端同名工具按呼叫次序回傳結果 → 第 N 個 stt／vision 呼叫 ↔ 第 N 個同名結果 */
function mediaIndexRound(round) {
    if (!round) return;
    const argPath = function (c) {
        let a = c && c.arguments;
        if (typeof a === 'string') { try { a = JSON.parse(a); } catch (e) { a = null; } }
        if (!a || typeof a !== 'object') return null;
        return a.file_path || a.url || null;
    };
    Object.keys(_MEDIA_TOOL_TEXT).forEach(function (tool) {
        const key = _MEDIA_TOOL_TEXT[tool];
        const calls = (round.tool_calls || []).filter(function (c) { return c && c.name === tool; }).map(argPath);
        const results = (round.tool_results || []).filter(function (r) { return r && r.name === tool; });
        const n = Math.min(calls.length, results.length);
        for (let i = 0; i < n; i++) {
            let j = results[i].content;
            if (typeof j === 'string') { try { j = JSON.parse(j); } catch (e) { continue; } }
            if (j && j[key]) mediaNoteText(calls[i], j[key]);
        }
    });
}

function mediaIndexMessages(messages) {
    (messages || []).forEach(function (m) {
        if (m && m.role === 'assistant' && Array.isArray(m.rounds)) m.rounds.forEach(mediaIndexRound);
    });
}

function mediaPathsOf(text) {
    if (!text) return [];
    const abs = String(text).match(_MEDIA_FILE_RE);
    if (abs && abs.length) return abs;
    return String(text).match(_MEDIA_BARE_FILE_RE) || [];
}

/* 依訊息內文出現次序，取其所有媒體的文字（去重、以「｜」串接） */
function mediaTextsOfMsg(text) {
    const seen = Object.create(null), out = [];
    mediaPathsOf(text).forEach(function (p) {
        const t = _mediaTextByPath[p] || _mediaTextByPath[String(p).split('/').pop()];
        if (t && !seen[t]) { seen[t] = 1; out.push(t); }
    });
    return out.join(' ｜ ');
}

/* 語音／截圖訊息標題：有文字才回傳，沒有回空字串（呼叫端沿用舊行為） */
function mediaTitleOfMsg(text, limit) {
    const t = mediaTextsOfMsg(text);
    if (!t) return '';
    return titlePreviewText(t, limit || MEDIA_TITLE_CHARS);
}

/* 氣泡內的一行摘要（有 title 可看全文；沒有索引時回空字串 → 完全不影響版面） */
function mediaHintHtml(text) {
    const full = mediaTextsOfMsg(text);
    if (!full) return '';
    const paths = mediaPathsOf(text);
    const icon = (paths.length && _MEDIA_AUDIO_EXT_RE.test(paths[0])) ? '🎤' : '🖼️';
    const shown = full.length > MEDIA_HINT_CHARS ? full.slice(0, MEDIA_HINT_CHARS) + '…' : full;
    const esc = (typeof escapeHtml === 'function') ? escapeHtml : function (x) { return x; };
    return '<div class="media-transcript-hint" title="' + esc(full) + '" style="margin:6px 0 0; padding:6px 9px; border-left:3px solid #4ec9b0; background:rgba(78,201,176,0.08); border-radius:0 6px 6px 0; font-size:0.82rem; color:#b8c6c2; line-height:1.55;">'
        + icon + ' ' + esc(shown) + '</div>';
}

/* 串流當下：STT／vision 結果一到，即時把最後一則使用者訊息的標題補上（不必等 F5） */
function _mediaRefreshLastUserTitle() {
    try {
        const box = document.getElementById('chatMessages');
        if (!box) return;
        const last = box.querySelector('.message.user:last-of-type');
        if (!last) return;
        const t = mediaTitleOfMsg(last.innerText);
        if (t) last.dataset.msgTitle = t;
    } catch (e) {}
}

/* 摺疊區塊用：回傳「 · 內文首 X 字」，沒內容回傳空字串（已做 HTML 轉義） */
function foldPreviewSuffix(text, limit) {
    const p = titlePreviewText(text, limit || FOLD_PREVIEW_CHARS);
    if (!p) return '';
    return ' · ' + p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* 檔案類型辨識：text / image / audio / video / folder / other */
const TEXT_FILE_EXT_RE  = /\.(txt|md|markdown|json|jsonl|js|mjs|cjs|jsx|ts|tsx|html|htm|css|scss|less|py|pyw|c|cc|cpp|h|hpp|java|go|rs|rb|php|sh|bash|zsh|ps1|yml|yaml|toml|ini|conf|cfg|log|csv|tsv|sql|xml|env|bat)$/i;
const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|avif|heic|heif)$/i;
const AUDIO_FILE_EXT_RE = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|amr)$/i;
const VIDEO_FILE_EXT_RE = /\.(mp4|mov|m4v|avi|mkv|webm|flv|wmv|3gp)$/i;
/* [indexPage|任意檔案上傳|PDF/Word/Excel/PPT 走 doc 通道，不再是 other|20261116_0245(HK)] */
const DOC_FILE_EXT_RE = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub)$/i;

function detectAttachmentKind(att) {
    if (!att) return 'other';
    const name = att.name || '';
    const type = (att.type || '').toLowerCase();
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(name);
    /* 資料夾：拖拉資料夾進來時 type 為空、size 為 0、且沒有副檔名 */
    if (!hasExt && (att.webkitRelativePath || att._isDirectory || (!type && att.size === 0))) return 'folder';
    if (type.indexOf('image/') === 0) return 'image';
    if (type.indexOf('audio/') === 0) return 'audio';
    if (type.indexOf('video/') === 0) return 'video';
    if (type.indexOf('text/') === 0) return 'text';
    if (['application/json', 'application/xml', 'application/x-yaml', 'application/javascript', 'application/x-sh'].indexOf(type) >= 0) return 'text';
    if (TEXT_FILE_EXT_RE.test(name)) return 'text';
    if (IMAGE_FILE_EXT_RE.test(name)) return 'image';
    if (AUDIO_FILE_EXT_RE.test(name)) return 'audio';
    if (VIDEO_FILE_EXT_RE.test(name)) return 'video';
    if (DOC_FILE_EXT_RE.test(name)) return 'doc';
    return 'other';
}

function attachmentKindIcon(att) {
    const kind = (att && att.kind) ? att.kind : detectAttachmentKind(att);
    if (kind === 'image') return '🖼️';
    if (kind === 'audio') return '🎵';
    if (kind === 'video') return '🎥';
    if (kind === 'folder') return '📁';
    if (kind === 'text') return '📄';
    return '📎';
}

/* 附件 UI 更新函數 */
function updateAttachmentsUI() {
    const container = document.getElementById('attachmentsContainer');
    if (attachments.length === 0) {
        _attStop();   // [indexPage|送出／清空後不應繼續出聲|20261121_1930(HK)]
        container.style.display = 'none';
        container.innerHTML = '';
        return;
    }
    container.style.display = 'flex';
    container.innerHTML = '';
    attachments.forEach((att, idx) => {
        const chip = document.createElement('div');
        chip.className = 'attachment-chip';

        // 圖片：顯示縮圖預覽
        // [indexPage|主人指示：輸入框上方的截圖 chip 要有放大鏡，一按睇全圖|縮圖外加 .attachment-thumb-wrap 容器與 .attachment-zoom 按鈕，開既有 mokViewImage；無預覽時不加放大鏡|20261122_0325(HK)]
        if (att.type.startsWith('image/')) {
            const tw = document.createElement('div');
            tw.className = 'attachment-thumb-wrap';
            const thumb = document.createElement('img');
            thumb.className = 'attachment-thumb';
            if (att.preview) thumb.src = att.preview;
            thumb.alt = att.name;
            thumb.title = att.name;
            tw.appendChild(thumb);
            if (att.preview) {
                const zoom = document.createElement('button');
                zoom.setAttribute('type', 'button');
                zoom.className = 'attachment-zoom';
                zoom.textContent = '🔍';
                zoom.title = '放大睇全圖';
                zoom.setAttribute('aria-label', '放大睇全圖：' + att.name);
                const doZoom = function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (typeof window.mokViewImage === 'function') window.mokViewImage(att.preview, att.name);
                    else window.open(att.preview, '_blank');
                };
                zoom.addEventListener('click', doZoom);
                thumb.addEventListener('click', doZoom);
                tw.appendChild(zoom);
            }
            chip.appendChild(tw);
        } else {
            const icon = document.createElement('span');
            icon.className = 'attachment-icon';
            icon.textContent = attachmentKindIcon(att);
            chip.appendChild(icon);
        }

        const info = document.createElement('div');
        info.className = 'attachment-info';

        const nameEl = document.createElement('div');
        nameEl.className = 'attachment-name';
        const _preview = att.titlePreview || (att.content !== undefined ? titlePreviewText(att.content) : '');
        if (att.temporary && _preview) {
            // 批次E：臨時文件標題直接顯示內文首 X 字（滑過標題可看原檔名）
            nameEl.textContent = '臨時文件 · ' + _preview;
            nameEl.title = att.name + '\n' + _preview;
        } else {
            nameEl.textContent = att.temporary ? '臨時文件 · ' + att.name : att.name;
            nameEl.title = _preview ? att.name + '\n' + _preview : att.name;
        }
        if (att.inlineTag) nameEl.textContent = att.inlineTag + ' ' + nameEl.textContent;
        info.appendChild(nameEl);

        const statusEl = document.createElement('div');
        statusEl.className = 'attachment-status';
        if (att.error) {
            statusEl.textContent = '❌ ' + att.error;
        } else if (att.processing) {
            statusEl.textContent = '⏳ 上傳中…';
        } else if (att.type.startsWith('image/')) {
            statusEl.textContent = '✅ 已就緒';
        } else if (att.duration) {
            statusEl.textContent = '✅ 已就緒 · ' + att.duration + ' 秒';
        }
        info.appendChild(statusEl);
        chip.appendChild(info);

        // [indexPage|主人指示：錄音加到對話框要可以播返|有本機 blob 才加播放鍵；冇 playUrl（如上傳中失敗）就不加，免得按下去爆|20261121_1930(HK)]
        if (att.playUrl) {
            const play = document.createElement('button');
            play.setAttribute('type', 'button');
            play.className = 'attachment-play';
            play.textContent = '▶';
            play.title = '播放這段錄音';
            play.setAttribute('aria-label', '播放：' + att.name);
            play.addEventListener('click', function (ev) {
                ev.preventDefault(); ev.stopPropagation();
                _attAudioToggle(att.playUrl, play);
            });
            chip.appendChild(play);
        }

        const btn = document.createElement('button');
        btn.className = 'remove-attach';
        btn.setAttribute('data-idx', String(idx));
        btn.textContent = '✖';
        btn.addEventListener('click', () => {
            if (att.preview && att.preview.startsWith('blob:')) {
                try { URL.revokeObjectURL(att.preview); } catch (e) {}
            }
            attachments.splice(idx, 1);
            updateAttachmentsUI();
        });
        chip.appendChild(btn);

        container.appendChild(chip);
    });
}











































/* [indexPage|影片前端抽幀|影片只在前端抽 3 幀（長邊≤1280）再逐幀上傳，取代整段 base64；抽不到或格式不支援就明確拒收|20261025_0255(HK)] */
// [indexPage|影片上限收細|主人指示：影片只需知「係乜」，抽頭中尾三幀，30 秒已足夠（10 秒亦夠）；主機不大，數字一併收細|20261024_1815(HK)]
// [indexPage|影片大小上限放寬|主人舊機（約九年機）拍 22 秒片已二十餘MB，20MB 門檻擋住；影片本體從不離開瀏覽器，此值只護瀏覽器記憶體，故放寬至 50MB（片長上限維持 30 秒）|20261025_0234(HK)]
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
const VIDEO_MAX_SEC = 30;
const VIDEO_FRAME_LONG_EDGE = 1280;
// [indexPage|幀數封頂12＋餘額前置檢查|主人指示：成本要可預測，封頂幀數而非封短片長；每 2.5 秒取一幀、最少 3 最多 12，位置取每格中點均勻分佈（首尾各留半格避開黑場）。每幀估 3000 tokens 供送件前比對會員餘額，不足即中止、免白抽白上傳|20261024_1955(HK)]
const VIDEO_FRAME_MAX = 12;
const VIDEO_FRAME_MIN = 3;
const VIDEO_FRAME_SEC_EACH = 2.5;
const VIDEO_FRAME_TOKEN_EST = 3000;

function _videoLoadMeta(url) {
    return new Promise(function (resolve, reject) {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.muted = true;
        v.playsInline = true;
        let settled = false;
        const fin = function (fn, arg) {
            if (settled) return;
            settled = true;
            clearTimeout(tid);
            v.onloadedmetadata = null; v.onerror = null;
            fn(arg);
        };
        const tid = setTimeout(function () { fin(reject, new Error('讀取影片逾時')); }, 15000);
        v.onloadedmetadata = function () { fin(resolve, v); };
        v.onerror = function () { fin(reject, new Error('瀏覽器解不開這個影片格式')); };
        v.src = url;
    });
}

function _videoSeek(v, t) {
    return new Promise(function (resolve) {
        let settled = false;
        const fin = function () {
            if (settled) return;
            settled = true;
            clearTimeout(tid);
            v.onseeked = null;
            resolve();
        };
        const tid = setTimeout(fin, 5000);
        v.onseeked = fin;
        try { v.currentTime = t; } catch (e) { fin(); }
    });
}

function _videoGrabFrame(v) {
    const w0 = v.videoWidth || 0, h0 = v.videoHeight || 0;
    if (!w0 || !h0) return Promise.resolve(null);
    const scale = Math.min(1, VIDEO_FRAME_LONG_EDGE / Math.max(w0, h0));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w0 * scale));
    cv.height = Math.max(1, Math.round(h0 * scale));
    try {
        cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
    } catch (e) { return Promise.resolve(null); }
    return new Promise(function (resolve) {
        try {
            cv.toBlob(function (b) { resolve(b); }, 'image/jpeg', 0.85);
        } catch (e) { resolve(null); }
    });
}

function _frameUploadName(videoName, idx) {
    const raw = String(videoName || '影片');
    const parts = raw.split('.');
    const stem = (parts.length > 1 ? parts.slice(0, -1).join('.') : raw).slice(0, 40) || '影片';
    return stem + '_f' + idx + '.jpg';
}

// [indexPage|餘額前置檢查|沿用 /api/member/header（與頂端血條、會員中心同一口徑）；取不到就 fail-open 放行（後端仍會擋），不因 API 故障封死影片功能|20261024_1955(HK)]
async function _memberAvailableTokens() {
    try {
        const r = await fetch('/api/member/header', { credentials: 'same-origin' });
        if (!r.ok) return null;
        const d = await r.json();
        if (!d || d.success === false) return null;
        if (d.unlimited) return { unlimited: true, tokens: Infinity };
        const rem = Number(d.remaining);
        if (!isFinite(rem)) return null;
        return { unlimited: false, tokens: rem };
    } catch (e) { return null; }
}

async function addVideoFrames(file) {
    const _walletP = _memberAvailableTokens();   // 與解碼並行，不拖慢體感
    if (file.size > VIDEO_MAX_BYTES) {
        alert('「' + file.name + '」影片超過 ' + Math.round(VIDEO_MAX_BYTES / 1048576) + 'MB（' + (file.size / 1048576).toFixed(1) + 'MB）。請先壓縮，或直接截幾張關鍵畫面傳給我 —— 截圖更省、分析更準。');
        return;
    }
    const url = URL.createObjectURL(file);
    let video = null;
    try {
        video = await _videoLoadMeta(url);
    } catch (err) {
        try { URL.revokeObjectURL(url); } catch (e) {}
        alert('「' + file.name + '」讀不到影片內容（' + (err && err.message ? err.message : err) + '）。請改為截圖傳送。');
        return;
    }
    let dur = isFinite(video.duration) ? video.duration : 0;
    if (!dur) {
        // [indexPage|影片前端抽幀|錄屏 webm 常缺時長中繼資料（duration=Infinity）：跳到極大時間點讀回真實終點，否則 30 秒上限形同虛設|20261025_0255(HK)]
        await _videoSeek(video, 1e7);
        dur = isFinite(video.currentTime) ? video.currentTime : 0;
        await _videoSeek(video, 0);
    }
    if (!dur || !isFinite(dur)) {
        try { URL.revokeObjectURL(url); } catch (e) {}
        alert('「' + file.name + '」讀不到影片長度。請改為截圖傳送。');
        return;
    }
    if (dur > VIDEO_MAX_SEC) {
        try { URL.revokeObjectURL(url); } catch (e) {}
        alert('「' + file.name + '」長 ' + dur.toFixed(1) + ' 秒，超過 ' + VIDEO_MAX_SEC + ' 秒上限。請先剪短，或截幾張關鍵畫面傳給我 —— 最多取 12 幀，30 秒內已足夠。');
        return;
    }

    // [indexPage|幀數封頂12|每 VIDEO_FRAME_SEC_EACH 秒一幀，夾在 [MIN, MAX]；取每格中點均勻分佈|20261024_1955(HK)]
    const frameCount = Math.min(VIDEO_FRAME_MAX, Math.max(VIDEO_FRAME_MIN, Math.round(dur / VIDEO_FRAME_SEC_EACH)));
    const needTokens = frameCount * VIDEO_FRAME_TOKEN_EST;
    const wallet = await _walletP;                                  // 抽幀前先看錢夠不夠
    if (wallet && !wallet.unlimited && wallet.tokens < needTokens) {
        try { URL.revokeObjectURL(url); } catch (e) {}
        alert('「' + file.name + '」需分析 ' + frameCount + ' 幀（約 ' + needTokens + ' 詞元），您目前餘額 ' + Math.round(wallet.tokens) + ' 詞元，不足。請先充值，或直接截 2~3 張關鍵畫面傳給我 —— 截圖更省、分析更準。');
        return;
    }
    const stamps = [];
    for (let i = 0; i < frameCount; i++) {
        stamps.push(Math.max(0, Math.min(dur * (i + 0.5) / frameCount, dur - 0.05)));   // 尾幀夾在片長前 0.05 秒內
    }
    const frames = [];
    for (let i = 0; i < stamps.length; i++) {
        await _videoSeek(video, stamps[i]);
        const blob = await _videoGrabFrame(video);
        if (!blob) continue;
        const att = {
            name: file.name + ' · 第 ' + stamps[i].toFixed(1) + ' 秒',
            type: 'image/jpeg',
            size: blob.size,
            kind: 'image',
            processing: true,
            videoFrame: { src: file.name, sec: Math.round(stamps[i] * 10) / 10, total: stamps.length }
        };
        try { att.preview = URL.createObjectURL(blob); } catch (e) {}
        attachments.push(att);
        frames.push({ att: att, blob: blob, path: _frameUploadName(file.name, i + 1) });
    }
    try { video.removeAttribute('src'); video.load(); } catch (e) {}
    try { URL.revokeObjectURL(url); } catch (e) {}
    updateAttachmentsUI();

    if (!frames.length) {
        alert('「' + file.name + '」抽不到任何畫面（可能是編碼不支援）。請改為截圖傳送。');
        return;
    }

    // 逐幀走既有的圖片暫存端點（後端 0 改動）；任何一幀失敗只影響該幀
    await Promise.all(frames.map(async function (f) {
        try {
            const b64 = await new Promise(function (resolve, reject) {
                const fr = new FileReader();
                fr.onload = function () { const s2 = String(fr.result || ''); resolve(s2.split(',')[1] || s2); };
                fr.onerror = reject;
                fr.readAsDataURL(f.blob);
            });
            const resp = await fetch('/api/upload_image', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ filename: f.path, data: b64, mime_type: 'image/jpeg' })
            });
            const result = await resp.json();
            if (result && result.success) {
                f.att.server_path = result.path;
            } else {
                f.att.error = (result && result.error) || '未知錯誤';
            }
        } catch (err) {
            f.att.error = String(err);
        } finally {
            f.att.processing = false;
        }
    }));
    updateAttachmentsUI();
}

//  文件處理函數（支持文本、圖片等）
// [indexPage|通用附件|單一路徑：所有檔案都走 /api/upload_file，後端以檔頭判型|20261117_0145(HK)]
// 為何：舊版按副檔名分五條（text/image/audio/doc/other），認不出的落 'other' 分支只記名字、
//       從不上傳 → 模型永遠只收到「(其他檔案類型)」而無路徑可讀。每加一種格式就要補一條 if。
// 如何：一個上傳函式吃全部類型，伺服器回的 kind／mime／label／preview 為準（副檔名可造假），
//       未知格式照樣有路徑 → 未知 ≠ 失敗。
async function uploadAttachmentToServer(file, att) {
    const MAX_UPLOAD = 50 * 1024 * 1024;
    att.processing = true;
    updateAttachmentsUI();
    if (file.size > MAX_UPLOAD) {
        att.processing = false;
        att.error = '檔案過大（上限 50MB）';
        updateAttachmentsUI();
        return;
    }
    try {
        const b64 = await new Promise((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result).split(',')[1] || '');
            r.onerror = rej;
            r.readAsDataURL(file);
        });
        const resp = await fetch('/api/upload_file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: file.name, data: b64, mime_type: file.type || '' })
        });
        const result = await resp.json().catch(() => null);
        if (result && result.success) {
            att.server_path = result.path;
            att.serverSize = result.size;
            att.serverLabel = result.label || '';
            att.headPreview = result.preview || '';
            if (result.kind) att.kind = result.kind;        // 以伺服器判型為準
            if (result.mime) att.type = result.mime;
            if (result.quota) att.quota = result.quota;
            if (att.kind === 'image' && !att.preview) { try { att.preview = URL.createObjectURL(file); } catch (e) {} }
        } else {
            att.error = (result && result.error) || ('HTTP ' + resp.status);
        }
    } catch (err) {
        console.error('附件上傳失敗', err);
        att.error = String((err && err.message) || err);
    }
    att.processing = false;
    updateAttachmentsUI();
}

//  文件處理函數（單一入口：支援任何格式）
async function handleFiles(files) {
    for (const file of files) {
        const kind = detectAttachmentKind(file);
        const att = { name: file.name, type: file.type, size: file.size, kind: kind };

        if (kind === 'folder') {
            // 資料夾：無法直接讀內容，只記錄並提示用 admin exec 列檔
            att.folder = true;
            att.processing = false;
            attachments.push(att);
            updateAttachmentsUI();
            continue;
        }
        if (kind === 'video') {
            // 影片：前端抽幀（既有管線；幀走圖片暫存，整片不落盤，免得白吃 50MB 配額）
            await addVideoFrames(file);
            continue;
        }
        if (kind === 'text') {
            // 文字：先本地讀（0 成本、可即時預覽／inline），之後仍上傳取路徑讓模型可重讀全文
            const maxSize = (file.name.includes('程式碼庫') || file.name.includes('MOKAGI_完整')) ? 15 * 1024 * 1024 : 2 * 1024 * 1024;
            if (file.size > maxSize) {
                alert(`「${file.name}」檔案過大(>${maxSize/1024/1024}MB)，無法加入附件`);
                continue;
            }
            try {
                const text = await file.text();
                att.content = text;
                att.titlePreview = titlePreviewText(text);
            } catch (err) {
                console.error('讀取檔案失敗', err);
                alert(`無法讀取 ${file.name}`);
                continue;
            }
        }

        attachments.push(att);

        if (kind === 'audio') {
            // [indexPage|主人指示：錄音加到對話框要可以播返|揀檔加入的音檔同樣可本地播放，不必等上傳完成|20261121_1930(HK)]
            try { att.playUrl = URL.createObjectURL(file); } catch (e) {}
        }
        if (kind === 'image') {
            // 圖片：即刻插回光標處；上傳失敗時送出前會自動清掉孤立標記
            att.processing = true;
            try { att.preview = URL.createObjectURL(file); } catch (e) {}
            const _tag = `[[🖼️${imageSeq + 1}]]`;
            if (insertImageMarker(_tag)) {
                att.inlineTag = _tag;
                imageClips[_tag] = { url: att.preview || '', name: file.name };
                imageSeq++;
            }
        }

        await uploadAttachmentToServer(file, att);

        // 副檔名造假（例如 .png 其實是別的東西，或反之）：伺服器判為圖片就補定位標記
        if (att.kind === 'image' && !att.inlineTag && !att.error) {
            const _tag = `[[🖼️${imageSeq + 1}]]`;
            if (insertImageMarker(_tag)) {
                att.inlineTag = _tag;
                imageClips[_tag] = { url: att.preview || '', name: file.name };
                imageSeq++;
            }
        }
        updateAttachmentsUI();
    }
}
// [indexPage|inline定位通用|把任意標記插回「加入該檔案前」的光標處；錄音與圖片共用|20261025_0225(HK)]
function insertInlineTagAt(tag, caret, caretLen, toastText) {
    const ta = document.getElementById('chatInput');
    if (!ta) return false;
    const cur = ta.value || '';
    if (cur.indexOf(tag) !== -1) return true;
    if (cur.length === 0 && caretLen > 0) return false;
    let pos = (typeof caret === 'number') ? caret : cur.length;
    if (cur.length > caretLen) pos += (cur.length - caretLen);
    pos = Math.max(0, Math.min(pos, cur.length));
    const before = cur.slice(0, pos), after = cur.slice(pos);
    const prefix = (before && !/\s$/.test(before)) ? ' ' : '';
    const suffix = (after && !/^\s/.test(after)) ? ' ' : '';
    const ins = prefix + tag + suffix;
    ta.value = before + ins + after;
    try { ta.selectionStart = ta.selectionEnd = pos + ins.length; } catch (e) {}
    ta.focus();
    try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
    if (toastText) { try { showQuoteToast(toastText); } catch (e) {} }
    return true;
}

// [indexPage|錄音inline定位|把 [[🎤N]] 插到按下錄音鍵時的光標處|20261023025400]
function insertAudioMarker(tag, sec) {
    return insertInlineTagAt(tag, recCaret, recCaretLen,
        '🎤 已插入 ' + tag + (sec ? '（' + sec + ' 秒）' : ''));
}

// [indexPage|圖片inline定位|圖片插回「加入該圖前」的光標處；同批多張依次往後排|20261025_0225(HK)]
function insertImageMarker(tag) {
    const ta = document.getElementById('chatInput');
    const caret = (ta && typeof ta.selectionStart === 'number') ? ta.selectionStart : undefined;
    const len = ta ? (ta.value || '').length : 0;
    return insertInlineTagAt(tag, caret, len, '🖼️ 已插入 ' + tag);
}

// [indexPage|錄音小播放條|把 [[🎤N]] 畫成可播放小音條；本機無音源時降級為定位標記|20261023_0330(HK)]
function _audioChipEl(tag) {
    const info = audioClips[tag];
    const wrap = document.createElement('span');
    wrap.className = 'audio-chip' + (info ? '' : ' audio-chip-ghost');
    wrap.dataset.audioTag = tag;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'audio-chip-play';
    btn.textContent = info ? '▶' : '🎤';
    const bar = document.createElement('span');
    bar.className = 'audio-chip-bar';
    const fill = document.createElement('i');
    bar.appendChild(fill);
    const dur = document.createElement('span');
    dur.className = 'audio-chip-time';
    dur.textContent = (info && info.sec) ? info.sec + '\u2033' : '錄音';
    wrap.appendChild(btn); wrap.appendChild(bar); wrap.appendChild(dur);
    wrap._fill = fill; wrap._btn = btn;
    if (!info) {
        btn.disabled = true;
        wrap.title = '音檔只留在當時錄音的那部瀏覽器（暫存 60 分鐘後清除）；此處保留定位標記，內容見附件說明。';
        return wrap;
    }
    wrap.title = '播放這段錄音';
    btn.addEventListener('click', function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        _audioChipToggle(wrap, info);
    });
    return wrap;
}

// [indexPage|對話框附件播放鍵|同一時間只播一條；播放前先停 inline 小卡，免得兩條聲重疊|20261121_1930(HK)]
let _attAudio = null, _attPlayBtn = null;
function _attAudioToggle(url, btn) {
    if (_attAudio && _attPlayBtn === btn) {
        if (_attAudio.paused) { _attAudio.play().catch(function () {}); btn.textContent = '\u23f8'; }
        else { _attAudio.pause(); btn.textContent = '\u25b6'; }
        return;
    }
    _attStop();
    if (_chipAudio) { try { _chipAudio.pause(); } catch (e) {} if (_chipWrap && _chipWrap._btn) _chipWrap._btn.textContent = '\u25b6'; }
    const a = new Audio(url);
    _attAudio = a; _attPlayBtn = btn;
    a.addEventListener('ended', function () { btn.textContent = '\u25b6'; });
    btn.textContent = '\u23f8';
    a.play().catch(function () { btn.textContent = '\u25b6'; _attAudio = null; _attPlayBtn = null; });
}
function _attStop() {
    if (_attAudio) { try { _attAudio.pause(); } catch (e) {} }
    if (_attPlayBtn) _attPlayBtn.textContent = '\u25b6';
    _attAudio = null; _attPlayBtn = null;
}

function _audioChipToggle(wrap, info) {
    if (_chipAudio && _chipWrap === wrap) {
        if (_chipAudio.paused) { _chipAudio.play().catch(function () {}); wrap._btn.textContent = '\u23f8'; }
        else { _chipAudio.pause(); wrap._btn.textContent = '\u25b6'; }
        return;
    }
    if (_chipAudio) { try { _chipAudio.pause(); } catch (e) {} if (_chipWrap && _chipWrap._btn) _chipWrap._btn.textContent = '\u25b6'; }
    const a = new Audio(info.url);
    _chipAudio = a; _chipWrap = wrap;
    a.addEventListener('timeupdate', function () {
        if (a.duration && isFinite(a.duration)) wrap._fill.style.width = Math.min(100, a.currentTime / a.duration * 100) + '%';
    });
    a.addEventListener('ended', function () { wrap._btn.textContent = '\u25b6'; wrap._fill.style.width = '0%'; });
    wrap._btn.textContent = '\u23f8';
    a.play().catch(function () { wrap._btn.textContent = '\u25b6'; });
}

// [indexPage|圖片inline定位|把 [[🖼️N]] 畫成小縮圖條；無本機縮圖時降級為定位標記|20261025_0225(HK)]
function _imgChipEl(tag, idx) {
    const info = imageClips[tag];
    const wrap = document.createElement('span');
    wrap.className = 'img-chip' + ((info && info.url) ? '' : ' img-chip-ghost');
    wrap.dataset.imgTag = tag;
    if (info && info.url) {
        const img = document.createElement('img');
        img.src = info.url;
        img.alt = info.name || ('圖片' + idx);
        img.loading = 'lazy';
        wrap.appendChild(img);
        wrap.title = info.name || '點擊放大';
        img.addEventListener('error', function () { try { img.remove(); } catch (e) {} wrap.classList.add('img-chip-ghost'); wrap.textContent = '🖼️'; wrap.title = '此圖只留在加入它的那個頁面；重整後已清除，內容見附件說明。'; }); /* [indexPage|對話圖片縮圖存活|blob 失效時降級為定位標記，不顯示破圖|20261025_2225(HK)] */
        img.addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            try { window.open(info.url, '_blank'); } catch (e) {}
        });
    } else {
        wrap.textContent = '🖼️';
        wrap.title = '圖片只留在當時加入的那部瀏覽器（暫存 60 分鐘後清除）；此處保留定位標記，內容見附件說明。';
    }
    return wrap;
}

// 走訪容器內文字節點，把 [[🎤N]]／[[🖼️N]] 換成小卡（跳過程式碼區塊，避免破壞範例文字）
function enhanceAudioChips(root) {
    if (!root || typeof document === 'undefined' || !root.querySelectorAll) return;
    const RE = /\[\[(🎤|🖼)\uFE0F?(\d+)\]\]/g;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const hits = [];
    let node;
    while ((node = walker.nextNode())) {
        const val = node.nodeValue || '';
        if (!/\[\[(🎤|🖼)/.test(val)) continue;   // [indexPage|圖片inline定位|同時收圖片標記|20261025_0225(HK)]
        if (node.parentElement && node.parentElement.closest('pre, code')) continue;
        RE.lastIndex = 0;
        if (RE.test(val)) hits.push(node);
    }
    hits.forEach(function (tn) {
        const s = tn.nodeValue || '';
        const frag = document.createDocumentFragment();
        let last = 0, m;
        RE.lastIndex = 0;
        while ((m = RE.exec(s))) {
            if (m.index > last) frag.appendChild(document.createTextNode(s.slice(last, m.index)));
            frag.appendChild(m[1] === '🎤' ? _audioChipEl(m[0]) : _imgChipEl('[[🖼️' + m[2] + ']]', m[2]));
            last = m.index + m[0].length;
        }
        if (last < s.length) frag.appendChild(document.createTextNode(s.slice(last)));
        if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
    });
}

// [indexPage|inline定位通用|送出前清掉沒有對應附件的孤立 [[🎤N]]／[[🖼️N]]|20261025_0225(HK)]
function sanitizeInlineTokens(text) {
    if (!text || text.indexOf('[[') === -1) return text;
    const alive = new Set(attachments.filter(a => a.inlineTag && !a.error).map(a => a.inlineTag));
    return text.replace(/[ \t]?\[\[(?:🎤|🖼️)\d+\]\][ \t]?/g, function (m) {
        if (alive.has(m.trim())) return m;
        return (/^[ \t]/.test(m) && /[ \t]$/.test(m)) ? ' ' : '';
    });
}

// 構建包含附件的消息文本
// [indexPage|附件說明壓縮|同類工具規則只寫一次、每個附件縮成單行，取代逐個附件重複的 boilerplate|20261025_0145(HK)]
function buildMessageWithAttachments(userMessage) {
    if (attachments.length === 0) return userMessage;
    const msg = String(userMessage || '');
    // 只計「內文真的還有這個標記」的附件；主人刪了標記就不再輸出對應說明
    const _hasAudioMark = attachments.some(a => a.inlineTag && a.inlineTag.indexOf('🎤') !== -1 && msg.includes(a.inlineTag));
    const _hasImageMark = attachments.some(a => a.inlineTag && a.inlineTag.indexOf('🖼️') !== -1 && msg.includes(a.inlineTag));
    // [indexPage|影片前端抽幀|有抽幀附件才印影片規則，避免空規則污染上下文|20261025_0255(HK)]
    const _hasVideoFrames = attachments.some(a => a.videoFrame && a.videoFrame.total);

    let attachmentText = '使用者附加了以下檔案：\n';
    // 規則放在清單正上方，模型仍能就近讀到，但不再每個附件重複一遍
    // [indexPage|標記與文字並存|規則句改由共用模組提供，兩頁同一份；[[🎤N]] 後緊接的文字即該段轉寫|20261115_1230(HK)]
    if (_hasAudioMark) attachmentText += (window.MokVoice && window.MokVoice.sendRule)
        ? window.MokVoice.sendRule()
        : '· 🎤 錄音：用 stt 轉錄（file_path = 該行路徑）；若為語音留言，最後用 tts 回覆。內文 [[🎤N]] = 該段錄音所在位置，緊接其後即該段的自動轉寫（非必讀）；標「未在內文定位」者請就全篇理解。\n';
    if (_hasImageMark) attachmentText += '· 🖼️ 圖片：用 vision 分析（file_path = 該行路徑）。內文 [[🖼️N]] = 該圖片放在那一句旁邊，內容請與該位置對應理解。\n';
    if (_hasVideoFrames) attachmentText += '· 🎥 影片：原片沒有上傳，下面是前端抽出的畫面 —— 請用 vision 分析（可逐幀）；需要更精確的動作或聲音，請在回覆中請使用者補截圖。\n';
    if (_hasAudioMark || _hasImageMark || _hasVideoFrames) attachmentText += '（下列路徑皆為暫存檔，60 分鐘後自動清除，無需手動刪除）\n';

    for (const att of attachments) {
        if (att.content !== undefined) {
            let contentPreview = att.content;
            attachmentText += `- 📄 ${att.name} (文字檔案${att.server_path ? ' · ' + att.server_path : ''})\n\`\`\`\n${contentPreview}\n\`\`\`\n`;
        } else if (att.videoFrame) {
            // [indexPage|影片前端抽幀|逐幀一行，標明來源影片與秒數|20261025_0255(HK)]
            if (att.server_path) {
                attachmentText += `- 🖼️ 影片「${att.videoFrame.src}」第 ${att.videoFrame.sec} 秒 · ${att.server_path}\n`;
            } else if (att.error) {
                attachmentText += `- 🖼️ 影片「${att.videoFrame.src}」第 ${att.videoFrame.sec} 秒（抽幀上傳失敗：${att.error}）\n`;
            }
        } else if (att.type.startsWith('image/')) {
            if (att.server_path) {
                // [indexPage|圖片inline定位|附件行帶同編號，讓模型知道圖片放在哪一句|20261025_0225(HK)]
                const _imk = (att.inlineTag && msg.includes(att.inlineTag)) ? att.inlineTag + ' ' : '';
                attachmentText += `- 🖼️ ${_imk}${att.name} · ${att.server_path}\n`;
            } else if (att.error) {
                attachmentText += `- 🖼️ ${att.name}（圖片暫存失敗：${att.error}）\n`;
            } else {
                attachmentText += `- 🖼️ ${att.name}（圖片上傳中，請稍候）\n`;
            }
        } else if (att.type.startsWith('audio/')) {
            if (att.server_path) {
                // [indexPage|錄音inline定位|附件行帶同編號與時長，未定位者標明|20261023025400]
                const _mk = (att.inlineTag && msg.includes(att.inlineTag)) ? att.inlineTag + ' ' : '';
                const _durs = att.duration ? ` · ${att.duration}秒` : '';
                attachmentText += `- 🎵 ${_mk}${att.name} · ${att.server_path}${_durs}${(window.MokVoice?window.MokVoice.audioHint(att):'')}${(_mk||att.stt==="done") ? '' : ' · 未在內文定位'}\n`;
            } else if (att.error) {
                attachmentText += `- 🎵 ${att.name}（錄音上傳失敗：${att.error}）\n`;
            } else {
                attachmentText += `- 🎵 ${att.name}（錄音上傳中，請稍候）\n`;
            }
        } else if (att.type.startsWith('video/')) {
            attachmentText += `- 🎥 ${att.name}（影片未能抽幀${att.error ? '：' + att.error : ''}；請改為截圖傳送）\n`;
        } else if (att.kind === 'doc' || DOC_FILE_EXT_RE.test(att.name || '')) {
            // [indexPage|任意檔案上傳|有路徑＝叫模型用 doc_read 讀；冇路徑＝老實講讀唔到|20261116_0245(HK)]
            if (att.server_path) {
                attachmentText += `- 📄 文件：${att.name} · ${att.server_path}\n  請用 doc_read(path="${att.server_path}") 讀出全文後再回答；未讀前不要猜內容。\n`;
            } else if (att.error) {
                attachmentText += `- 📄 ${att.name}（檔案未能上傳：${att.error}）\n`;
            } else {
                attachmentText += `- 📄 ${att.name}（尚未上傳完成，暫無路徑可讀）\n`;
            }
        } else if (att.temporary && att.server_path) {
            const _pv = att.titlePreview || (att.content !== undefined ? titlePreviewText(att.content) : '');
            attachmentText += `- 📄 臨時文件：${_pv || att.name}（檔名：${att.name}；已暫存：${att.server_path}）\n  請使用 admin exec 或 code_index read_file 讀取此臨時文件內容，再根據內容回答。\n`;
        } else if (att.kind === 'folder' || att.folder) {
            attachmentText += `- 📁 ${att.name} (資料夾，無法直接讀取內容；請用 admin exec 執行 ls 列出檔案)\n`;
        } else if (att.server_path) {
            // [indexPage|通用附件|未知格式不再丟棄：路徑＋大小＋前段預覽交模型自行判斷|20261117_0145(HK)]
            const _sz = att.serverSize || att.size || 0;
            attachmentText += `- 📎 ${att.name}（伺服器判定：${att.serverLabel || '未知格式'} · ${(_sz/1024).toFixed(1)}KB · 已存：${att.server_path}）\n`
                + (att.headPreview ? `  前段預覽：${att.headPreview}\n` : '')
                + `  此格式未自動解析；需要內容時用 doc_read 或 admin exec 讀取，未讀前不要猜。\n`;
        } else if (att.error) {
            attachmentText += `- 📎 ${att.name}（附件未能上傳：${att.error}）\n`;
        } else {
            attachmentText += `- 📎 ${att.name}（尚未上傳完成，暫無路徑）\n`;
        }
    }
    attachmentText += `\n使用者的問題：${userMessage}\n請根據上述檔案內容回答。`;
    return attachmentText;
}

// 等待所有附件處理完成（例如圖片上傳暫存），避免發送時 server_path 尚未就緒
async function waitForAttachmentsReady(timeoutMs = 15000) {
    const start = Date.now();
    while (attachments.some(a => a.processing)) {
        if (Date.now() - start > timeoutMs) break;
        await new Promise(r => setTimeout(r, 100));
    }
}


// ===== 錄音功能（對話框錄音鍵）=====
let mediaRecorder = null;
let recordingStream = null;
let audioChunks = [];
let isRecording = false;
// [indexPage|錄音inline定位|錄音定位所需狀態|20261023025400]
let audioSeq = 0;
// ===== 錄音電平表（2026-11-09 凜）=====
// 目的：錄音時即時看見輸入音量；整段無聲即時提示，不必等轉錄回來才發現空白。
// 安全：全程 try/catch，任何異常都不影響錄音與送出；不錄音時不建立 AudioContext。
let micMeterCtx = null, micMeterSrc = null, micMeterAnalyser = null, micMeterRaf = 0;
// [indexPage|電平表定位|記住上次 bottom，位置變才改樣，避免每 50ms 強制 layout|20261115_1645(HK)]
let micMeterBottomLast = 0;
let micMeterPeakDb = -120, micMeterEl = null, micMeterOk = false;


// [indexPage|轉文字可見進度|主人 2026-11-15 08:35(HK)：錄音一停，音量條即消失，畫面只剩附件上一個「…」，
//   轉文字這段完全看不見在做甚麼，文字卻突然出現。
//   對策：在輸入框上方常駐一條狀態列（旋轉指示＋階段文字＋已等待秒數），貫穿「上傳錄音→轉文字」兩個階段；
//   成功／失敗／無聲一律收起。只加顯示層，不改上傳、轉寫、計費與送出流程。]
let _sttBusyEl = null, _sttBusyTxt = null, _sttBusySec = null, _sttBusyTimer = null, _sttBusyT0 = 0;

function _sttBusyMount() {
    if (_sttBusyEl && document.body.contains(_sttBusyEl)) return _sttBusyEl;
    const host = document.getElementById('chatInputWrapper') || document.body;
    if (!document.getElementById('sttSpinStyle')) {
        const st = document.createElement('style');
        st.id = 'sttSpinStyle';
        st.textContent = '@keyframes sttSpin{to{transform:rotate(360deg)}}';
        document.head.appendChild(st);
    }
    const el = document.createElement('div');
    el.id = 'sttBusyBar';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.style.cssText = 'display:none;align-items:center;gap:8px;margin:0 0 8px;padding:8px 12px;'
        + 'border-radius:10px;background:rgba(78,159,146,.12);border:1px solid rgba(78,159,146,.35);'
        + 'color:#cfeee8;font-size:13px;line-height:1.25;';
    const sp = document.createElement('span');
    sp.style.cssText = 'width:12px;height:12px;flex:0 0 auto;border:2px solid rgba(255,255,255,.25);'
        + 'border-top-color:#4ec9b0;border-radius:50%;animation:sttSpin .8s linear infinite;';
    const txt = document.createElement('span');
    txt.textContent = '正在轉文字…';
    const sec = document.createElement('span');
    sec.style.cssText = 'margin-left:auto;opacity:.72;font-variant-numeric:tabular-nums;white-space:nowrap;';
    el.appendChild(sp); el.appendChild(txt); el.appendChild(sec);
    host.insertBefore(el, host.firstChild);
    _sttBusyEl = el; _sttBusyTxt = txt; _sttBusySec = sec;
    return el;
}

function sttBusyShow(label) {
    const el = _sttBusyMount();
    _sttBusyTxt.textContent = label || '正在轉文字…';
    _sttBusyT0 = Date.now();
    _sttBusySec.textContent = '0.0s';
    el.style.display = 'flex';
    clearInterval(_sttBusyTimer);
    _sttBusyTimer = setInterval(function () {
        if (!_sttBusyEl || _sttBusyEl.style.display === 'none') return;
        const s = (Date.now() - _sttBusyT0) / 1000;
        _sttBusySec.textContent = s.toFixed(1) + 's';
        if (s > 15 && _sttBusyTxt.textContent.indexOf('仍在') === -1) {
            _sttBusyTxt.textContent = '仍在轉文字（錄音較長，請稍候）…';
        }
    }, 100);
}

function sttBusyLabel(label) {
    if (_sttBusyEl && _sttBusyEl.style.display !== 'none' && label) _sttBusyTxt.textContent = label;
}

function sttBusyHide() {
    clearInterval(_sttBusyTimer); _sttBusyTimer = null;
    if (_sttBusyEl) _sttBusyEl.style.display = 'none';
}
// [indexPage|轉文字可見進度|區塊結束]

// [indexPage|電平表定位|原本寫死 bottom:96px，實測在 chat 會壓住輸入框底邊 13px；
//  改為量測輸入框位置，自動貼在其上方 8px（取不到才用 96px）|20261115_1645(HK)]
function _micMeterBottom() {
    try {
        const ta = document.getElementById('chatInput');
        const host = ta ? (document.getElementById('chatInputWrapper') || ta) : null;
        if (host) {
            const r = host.getBoundingClientRect();
            if (r.top > 60) return Math.max(8, Math.round(window.innerHeight - r.top + 8));
        }
    } catch (e) {}
    return 96;
}

function micMeterOff() {
    try { if (micMeterRaf) cancelAnimationFrame(micMeterRaf); } catch (e) {}
    micMeterRaf = 0;
    try { if (micMeterSrc) micMeterSrc.disconnect(); } catch (e) {}
    try { if (micMeterCtx && micMeterCtx.state !== 'closed') micMeterCtx.close(); } catch (e) {}
    micMeterCtx = null; micMeterSrc = null; micMeterAnalyser = null;
    try { if (micMeterEl) micMeterEl.remove(); } catch (e) {}
    micMeterEl = null;
}

function micMeterOn(stream, opt) {
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC || !stream) return;
        micMeterOff();
        micMeterPeakDb = -120;
        micMeterOk = false;
        micMeterCtx = new AC();
        micMeterSrc = micMeterCtx.createMediaStreamSource(stream);
        micMeterAnalyser = micMeterCtx.createAnalyser();
        micMeterAnalyser.fftSize = 1024;
        micMeterAnalyser.smoothingTimeConstant = 0.4;
        micMeterSrc.connect(micMeterAnalyser);   // 刻意不接 destination，避免回音
        const wrap = document.createElement('div');
        wrap.id = 'micMeter';
        wrap.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:' + (micMeterBottomLast = _micMeterBottom()) + 'px;z-index:9999;display:flex;align-items:center;gap:8px;background:rgba(17,24,39,.92);color:#e5e7eb;padding:6px 10px;border-radius:999px;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.35);pointer-events:none;max-width:min(92vw,420px)';
        const bars = document.createElement('span');
        bars.style.cssText = 'display:flex;gap:2px;align-items:flex-end;height:18px';
        const txt = document.createElement('span');
        txt.textContent = '音量';
        wrap.appendChild(bars); wrap.appendChild(txt);
        document.body.appendChild(wrap);
        micMeterEl = wrap;
        const N = 12, barEls = [];
        for (let i = 0; i < N; i++) {
            const b = document.createElement('i');
            b.style.cssText = 'width:3px;height:' + (4 + i) + 'px;background:#374151;border-radius:1px;display:block';
            bars.appendChild(b);
            barEls.push(b);
        }
        const buf = new Uint8Array(micMeterAnalyser.fftSize);
        let silentFrames = 0, lastPaint = 0;
        const tick = () => {
            if (!micMeterAnalyser || !micMeterCtx) return;   // 已收工，停止迴圈
            micMeterRaf = requestAnimationFrame(tick);
            if (micMeterCtx.state !== 'running') {
                // iOS/部分瀏覽器在非手勢時 AudioContext 會是 suspended：不量測、也不誤報無聲
                txt.textContent = '電平不可用（瀏覽器限制）';
                txt.style.color = '#9ca3af';
                return;
            }
            const now = Date.now();
            if (now - lastPaint < 50) return;
            lastPaint = now;
            // [indexPage|電平表定位|跟隨輸入框（縪缩視窗／鍵盤彈出），不遮輸入文字|20261115_1645(HK)]
            const _nb = _micMeterBottom();
            if (_nb !== micMeterBottomLast) { wrap.style.bottom = _nb + 'px'; micMeterBottomLast = _nb; }
            micMeterAnalyser.getByteTimeDomainData(buf);
            let peak = 0, sum = 0;
            for (let i = 0; i < buf.length; i++) {
                const v = (buf[i] - 128) / 128;
                const a = v < 0 ? -v : v;
                if (a > peak) peak = a;
                sum += v * v;
            }
            const rms = Math.sqrt(sum / buf.length);
            const peakDb = peak > 0 ? 20 * Math.log10(peak) : -120;
            const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -120;
            micMeterOk = true;   // 真的量到電平了（onstop 才可用峰值判斷無聲）
            if (peakDb > micMeterPeakDb) micMeterPeakDb = peakDb;
            const lvl = Math.max(0, Math.min(1, (rmsDb + 60) / 55));
            const lit = Math.round(lvl * N);
            for (let i = 0; i < N; i++) {
                const on = i < lit;
                barEls[i].style.background = on ? (i < N * 0.6 ? '#22c55e' : (i < N * 0.85 ? '#eab308' : '#ef4444')) : '#374151';
            }
            if (peakDb < -40) { silentFrames++; } else { silentFrames = 0; }
            let base;
            if (silentFrames > 12) {
                base = '⚠️ 幾乎無聲 — 檢查麥克風/系統音量';
                txt.style.color = '#fca5a5';
            } else if (peakDb < -20) {
                base = '音量偏細';
                txt.style.color = '#fcd34d';
            } else {
                base = '音量正常';
                txt.style.color = '#86efac';
            }
            // [indexPage|連續對話電平|可選狀態後綴（收音秒數／停頓倒數／轉寫中），由呼叫方提供 getState()；未提供時字串與舊行為完全相同|20261115_1627(HK)]
            const _st = (opt && typeof opt.getState === 'function') ? (opt.getState() || '') : '';
            txt.textContent = _st ? (base + ' · ' + _st) : base;
        };
        try { if (micMeterCtx.state === 'suspended') micMeterCtx.resume(); } catch (e) {}
        tick();
    } catch (e) {
        try { micMeterOff(); } catch (e2) {}
    }
}
// [indexPage|錄音小播放條|[[🎤N]] -> {url: blob URL, sec} ，只存在本次瀏覽工作階段|20261023_0330(HK)]
const audioClips = Object.create(null);
// [indexPage|圖片inline定位|[[🖼️N]] 對應 {url(縮圖), name}，只存在本次瀏覽工作階段|20261025_0225(HK)]
let imageSeq = 0;
const imageClips = Object.create(null);
let _chipAudio = null;
let _chipWrap = null;
let recCaret = null;
let recCaretLen = 0;
let recStartAt = 0;
// [indexPage|長錄音inline定位|錄音內文定位上限（秒）：0＝不設限。曾寫死 30，令長錄音被踢出對話框、失去前文後理|20261029_0310(HK)]
const AUDIO_INLINE_MAX_SEC = 0;

function setRecordBtnUI(recording) {
    const btn = document.getElementById('recordBtn');
    if (!btn) return;
    if (recording) {
        btn.classList.add('recording');
        btn.innerHTML = '⏹ <span class="btn-label">停止</span>';
        btn.title = '停止錄音';
    } else {
        btn.classList.remove('recording');
        btn.innerHTML = '🎤 <span class="btn-label">錄音</span>';
        btn.title = '錄音';
    }
}

// ===== 2026-11-15 07:30(HK) indexPage｜錄音先轉文字，再由會員修改後才送出 =====
// 為何：舊流程＝錄音丟給模型 → 模型叫 stt → 轉寫結果直接當提問送出（會員改不到錯字，又多燒一輪 LLM token）。
// 現在：錄完即呼叫 /api/stt_transcribe（完全不經 LLM），文字落輸入框；會員改好才當普通文字送出。
// 失敗／端點未上線 → 保持舊行為（音檔交模型轉錄），絕不令錄音功能失效。
let _sttApiMissing = false;

async function _sttTranscribe(att, inlineTag) {
    if (!att || !att.server_path || _sttApiMissing) return false;
    att.stt = 'pending';
    try { showQuoteToast('🎤 轉錄中…'); } catch (e) {}
    try {
        const _ag = ((window.currentAgentFile || '').split('/')[2] || 'indexPage');
        const resp = await fetch('/api/stt_transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({ path: att.server_path, agent: _ag })
        });
        if (resp.status === 404) { _sttApiMissing = true; att.stt = 'off'; return false; }
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const r = await resp.json();
        const text = (r && r.text ? String(r.text) : '').trim();
        if (!r || !r.success) throw new Error((r && r.error) || '轉寫失敗');
        if (!text) {
            // 後端已轉過（已按音頻秒計費），不再交模型重轉，避免同一段錄音計兩次
            att.stt = 'empty';
            _sttDropAudio(att, inlineTag);
            try { showQuoteToast(r.silent ? '🎤 這段幾乎無聲，請重錄' : '🎤 這段轉不出文字，請重錄'); } catch (e) {}
            return false;
        }
        _sttFillInput(att, inlineTag, text);
        return true;
    } catch (err) {
        att.stt = 'failed';
        att.sttError = String((err && err.message) || err);
        try { showQuoteToast('🎤 自動轉錄未成功，改用原有方式（交給 AI 轉錄）'); } catch (e) {}
        return false;
    }
}

// 把轉寫文字放進輸入框（原位取代定位標記），並移除該音檔附件 —— 避免同一段錄音被計費兩次。
function _sttFillInput(att, tag, text) {
    const ta = document.getElementById('chatInput');
    // [indexPage|錄音保留給LLM可選校對|轉寫後不再移除音檔：仍隨訊息附給模型，但標為非必讀（可選校對）|20261115_1015(HK)]
    try { if (window.MokVoice) window.MokVoice.mark(att, text); else att.stt = 'done'; } catch (e) { att.stt = 'done'; }
    // [indexPage|連續對話|保存轉寫文字供自動送出判斷|20261115_1620(HK)]
    try { att.text = text; } catch (e) {}
    // [indexPage|標記與文字並存|[[🎤N]] 保留不刪，轉寫文字緊接標記之後；模型可憑同一 N 只重聽某一段|20261115_1230(HK)]
    let placed = false;
    try {
        placed = (window.MokVoice && window.MokVoice.insertText)
            ? window.MokVoice.insertText(ta, text, tag) : false;
    } catch (e) { placed = false; }
    if (!placed && ta && (ta.value || '').indexOf(text) === -1) {
        ta.value = (ta.value ? ta.value + '\n' : '') + text;   // 保險：模組未載入時仍不放棄文字
        try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
    }
    // [indexPage|錄音保留給LLM可選校對|不再清掉 audioClips：會員仍可播放原音核對|20261115_1015(HK)]
    try { updateAttachmentsUI(); } catch (e) {}
    try { showQuoteToast('✅ 已轉為文字（' + text.length + ' 字），已放回 ' + (tag || '原位置') + ' 之後；編號與音檔都會保留'); } catch (e) {}
}

// 扔掉這段音檔與其定位標記（後端已轉寫並計費，不再交模型重轉）
function _sttDropAudio(att, tag) {
    const i = attachments.indexOf(att);
    if (i >= 0) attachments.splice(i, 1);
    const ta = document.getElementById('chatInput');
    if (ta && tag) {
        const cur = ta.value || '';
        const pos = cur.indexOf(tag);
        if (pos !== -1) {
            const merged = cur.slice(0, pos) + cur.slice(pos + tag.length);
            ta.value = merged.replace(/\s{2,}/g, ' ');
            try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
        }
    }
    if (tag) { audioClips[tag] = undefined; }
    try { updateAttachmentsUI(); } catch (e) {}
}

// ═══════════════════════════════════════════════════════════════════════════
// 連續對話（即時錄音）｜把「直播房3」已驗證的 VAD 流程搬進 chat
// [indexPage|主人 2026-11-15 要求：直播房3 那套「停頓即轉文字並回覆」加回 chat|
//  新增：滾動錄音＋動態噪聲底雙門檻 VAD＋靜音 2.2s 切句＋自動轉文字並送出；預設關閉，
//  未啟用時不開咪、不建 AudioContext、不影響原有長按錄音與任何按鍵|20261115_1620(HK)]
// ── 為何另開一條而不改 toggleRecording：那條是「按下→放開→等轉寫→手動送出」的單句流程，
//    且綁住 isRecording 與送出鍵手勢；獨立一條互不干擾，壞了也不拖累原有錄音。
// ── 防自我觸發：轉寫中／AI 回覆中一律不切句，避免喇叭聲被當成人聲。
// ═══════════════════════════════════════════════════════════════════════════
const LIVE_CFG = { tick: 120, silenceMs: 2200, maxSegMs: 30000, idleResetMs: 8000 };
const LIVE = {
    on: false, stream: null, rec: null, chunks: [], analyser: null, ac: null,
    talking: false, silenceAt: 0, noiseFloor: 0.02, timer: null,
    recStartAt: 0, busy: false,
    // [indexPage|連續對話自動朗讀|speaking=正在播 AI 語音（期間硬停切句）；audio=播放器本體|20261115_1645(HK)]
    speaking: false, audio: null,
    // [indexPage|連續對話不跨房|agent=開咪時所屬侍女；一經切換即自動關咪，唔會把 B 房的話送進 A 房|20261116_0137(HK)]
    agent: ''
};

// [indexPage|連續對話不跨房|取「目前所屬侍女」＋守衛：未知時一律放行（寧可不動，不可誤關）|20261116_0137(HK)]
// 為何讀 window.currentAgentFile：LIVE 這層在最外層 scope，取不到 activateAgent 內的 currentAgent；
// 而 currentAgentFile 由 activateAgent 在切換最早期就更新，正好當「房間已轉」的即時訊號。
function _liveAgent() {
    try { return String(((window.currentAgentFile || '').split('/')[2]) || ''); } catch (e) { return ''; }
}
function _liveAgentOk() {
    const now = _liveAgent();
    return !LIVE.agent || !now || now === LIVE.agent;   // 任何一邊讀不到 → 不干預
}

function _liveMime() {
    try {
        if (!(window.MediaRecorder && MediaRecorder.isTypeSupported)) return '';
        const cands = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
        for (let i = 0; i < cands.length; i++) if (MediaRecorder.isTypeSupported(cands[i])) return cands[i];
    } catch (e) {}
    return '';
}

// 滾動錄音：開咪後一直錄住（連前置靜音）→ 唔會蝕第一粒字
function _liveOpenRec() {
    if (!LIVE.on || !LIVE.stream) return;
    if (LIVE.rec && LIVE.rec.state !== 'inactive') return;
    const chunks = [];
    const mime = _liveMime();
    let rec;
    try {
        rec = mime ? new MediaRecorder(LIVE.stream, { mimeType: mime }) : new MediaRecorder(LIVE.stream);
    } catch (e) { console.error('[連續對話] 建立錄音器失敗', e); return; }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    try { rec.start(500); } catch (e) { try { rec.start(); } catch (e2) { return; } }
    LIVE.rec = rec; LIVE.chunks = chunks; LIVE.recStartAt = Date.now();
}

function _liveTakeRec() {
    return new Promise((resolve) => {
        const rec = LIVE.rec, chunks = LIVE.chunks || [];
        if (!rec || rec.state === 'inactive') { resolve(null); return; }
        let done = false;
        const finish = () => {
            if (done) return; done = true;
            LIVE.rec = null; LIVE.chunks = [];
            try {
                const mime = (rec && rec.mimeType) || 'audio/webm';
                resolve(chunks.length ? new Blob(chunks, { type: mime }) : null);
            } catch (e) { resolve(null); }
        };
        rec.onstop = finish;
        try { rec.stop(); } catch (e) { finish(); }
        setTimeout(finish, 1500);
    });
}

function _liveAiBusy() {
    try {
        return !!(typeof agentStates !== 'undefined' && currentAgent &&
                  agentStates[currentAgent] && agentStates[currentAgent].isRunning);
    } catch (e) { return false; }
}

// [indexPage|連續對話電平|把「有冇錄緊」講清楚：收音秒數、停頓倒數、轉寫中、等 AI 回覆|20261115_1627(HK)]
function _liveStateLabel() {
    if (!LIVE.on) return '';
    if (LIVE.speaking) return '🔊 朗讀中…';
    if (LIVE.busy) return '轉寫中…';
    if (_liveAiBusy()) return '等 AI 回覆…';
    if (LIVE.talking) return '🔴 收音 ' + Math.max(0, (Date.now() - LIVE.recStartAt) / 1000).toFixed(1) + 's';
    if (LIVE.silenceAt > 0) return '停頓 ' + (LIVE.silenceAt / 1000).toFixed(1) + ' / ' + (LIVE_CFG.silenceMs / 1000).toFixed(1) + 's';
    return '🟢 等您講嘢';
}

function _liveTick() {
    if (!LIVE.on || !LIVE.analyser) return;
    // [indexPage|連續對話不跨房|已切去別的侍女：立即關咪，唔切句、唔送出|20261116_0137(HK)]
    if (!_liveAgentOk()) { _liveStop('已切換侍女'); return; }
    const arr = new Uint8Array(LIVE.analyser.fftSize);
    LIVE.analyser.getByteTimeDomainData(arr);
    let s = 0;
    for (let i = 0; i < arr.length; i++) { const v = (arr[i] - 128) / 128; s += v * v; }
    const rms = Math.sqrt(s / arr.length);
    // 動態噪聲底（同直播房3）：快速追最低、緩慢回升，上限 0.06
    if (rms < LIVE.noiseFloor) LIVE.noiseFloor = LIVE.noiseFloor * 0.7 + rms * 0.3;
    else LIVE.noiseFloor = Math.min(LIVE.noiseFloor * 1.005 + 0.0002, 0.06);
    if (LIVE.noiseFloor < 0.008) LIVE.noiseFloor = 0.008;
    const thrOpen = Math.max(0.022, LIVE.noiseFloor * 2.4);   // 未講：高門檻（唔誤觸）
    const thrHold = Math.max(0.014, LIVE.noiseFloor * 1.8);   // 講緊：低門檻（尾巴唔切）

    // [indexPage|連續對話自動朗讀|朗讀中都唔可以切句：喇叭播出嚟嘅 AI 聲會被麥克風收回，會變成無限迴圈|20261115_1645(HK)]
    const hard = LIVE.busy || LIVE.speaking || _liveAiBusy();   // 轉寫中／朗讀中／AI 回覆中：唔切句

    if (rms > (LIVE.talking ? thrHold : thrOpen)) {
        if (!LIVE.talking) { LIVE.talking = true; LIVE.silenceAt = 0; }
        else LIVE.silenceAt = 0;
    } else if (LIVE.talking) {
        LIVE.silenceAt += LIVE_CFG.tick;
        if (!hard && LIVE.silenceAt >= LIVE_CFG.silenceMs) { _liveCut(); return; }
    }
    if (LIVE.talking && !hard && Date.now() - LIVE.recStartAt >= LIVE_CFG.maxSegMs) { _liveCut(); return; }
    if (!LIVE.talking && !hard && LIVE.rec && LIVE.rec.state === 'recording'
        && Date.now() - LIVE.recStartAt > LIVE_CFG.idleResetMs) {
        const old = LIVE.rec; LIVE.rec = null;      // 長時間無聲：丟棄重開，免 buffer 無限變大
        try { old.onstop = null; old.stop(); } catch (e) {}
        _liveOpenRec();
    }
}

async function _liveCut() {
    if (!LIVE.on || LIVE.busy) return;
    // [indexPage|連續對話不跨房|切句途中房間已轉：丟棄本段，絕不送到新房間|20261116_0137(HK)]
    if (!_liveAgentOk()) { _liveStop('已切換侍女'); return; }
    LIVE.busy = true;
    LIVE.talking = false; LIVE.silenceAt = 0;
    const ms = Date.now() - LIVE.recStartAt;
    try {
        const blob = await _liveTakeRec();
        if (blob && blob.size >= 2000 && ms >= 400) await _livePushSegment(blob, ms);
    } catch (e) {
        console.error('[連續對話] 切句失敗', e);
    } finally {
        LIVE.busy = false;
        _liveOpenRec();      // 立即重開，無縫接下一句
    }
}

function _liveInsertTag(tag) {
    const ta = document.getElementById('chatInput');
    if (!ta) return false;
    const cur = ta.value || '';
    if (cur.indexOf(tag) !== -1) return true;
    ta.value = cur ? (cur + (/\s$/.test(cur) ? '' : ' ') + tag) : tag;
    try { ta.selectionStart = ta.selectionEnd = ta.value.length; } catch (e) {}
    try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
    return true;
}

async function _livePushSegment(blob, ms) {
    const mime = blob.type || 'audio/webm';
    const ext = mime.indexOf('mp4') >= 0 ? 'm4a' : (mime.indexOf('ogg') >= 0 ? 'ogg' : 'webm');
    const sec = Math.max(1, Math.round(ms / 1000));
    const filename = '錄音_' + Date.now() + '.' + ext;
    const url = URL.createObjectURL(blob);
    const att = { name: filename, type: mime, size: blob.size, processing: true, duration: sec, playUrl: url };   // [indexPage|主人指示：錄音加到對話框要可以播返|playUrl 存本機 blob，供 chip 播放鍵用|20261121_1930(HK)]
    const tag = '[[🎤' + (audioSeq + 1) + ']]';
    if (_liveInsertTag(tag)) {
        att.inlineTag = tag;
        audioClips[tag] = { url: url, sec: sec };
        audioSeq++;
    }
    attachments.push(att);
    try { updateAttachmentsUI(); } catch (e) {}
    try { sttBusyShow('上傳錄音…'); } catch (e) {}

    const b64 = await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onload = () => { const d = fr.result || ''; resolve(String(d).split(',')[1] || ''); };
        fr.onerror = () => resolve('');
        fr.readAsDataURL(blob);
    });
    if (!b64) {
        att.processing = false; att.error = '讀取錄音失敗';
        try { sttBusyHide(); } catch (e) {}
        return;
    }

    let ok = false;
    try {
        const resp = await fetch('/api/upload_file', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: filename, data: b64, mime_type: mime })
        });
        const result = await resp.json();
        if (result && result.success) {
            att.server_path = result.path;
            att.processing = false;
            try { sttBusyLabel('正在轉文字…'); } catch (e) {}
            ok = await _sttTranscribe(att, att.inlineTag);
        } else {
            att.processing = false;
            att.error = (result && result.error) || '上傳失敗';
        }
    } catch (e) {
        att.processing = false; att.error = String(e);
    } finally {
        try { sttBusyHide(); } catch (e) {}
        try { updateAttachmentsUI(); } catch (e) {}
    }

    const text = (att && att.text ? String(att.text) : '').trim();
    if (!ok || !text) {
        try { showQuoteToast('🎤 這句未轉出文字，已留在輸入框供您處理'); } catch (e) {}
        return;
    }
    await _liveAutoSend(text);
}

async function _liveAutoSend(fallbackText) {
    // 等 AI 空閒（最多 90 秒）才送：避免變成「插話」打斷上一輪
    const t0 = Date.now();
    while (Date.now() - t0 < 90000) {
        if (!LIVE.on) return;
        if (!_liveAiBusy()) break;
        await new Promise((r) => setTimeout(r, 400));
    }
    const ta = document.getElementById('chatInput');
    if (!ta) return;
    let msg = (ta.value || '').trim();
    // [indexPage|連續對話|空殼保險：若輸入框只剩 [[🎤N]]（插入文字那步失敗），用轉寫文字補上；
    //  補完仍無實質內容就不送，寧可留在輸入框讓主人手動處理，也不送一條空訊息|20261115_1638(HK)]
    const bare = msg.replace(/\[\[🎤\d+\]\]/g, '').replace(/\s/g, '');
    if (!bare && fallbackText) {
        msg = (msg ? msg + ' ' : '') + fallbackText;
        ta.value = msg;
    }
    if (!msg || !msg.replace(/\[\[🎤\d+\]\]/g, '').trim()) return;
    ta.value = '';
    ta.style.height = 'auto';
    try { saveChatDraft(true); } catch (e) {}
    try { await sendUserMessage(msg); } catch (e) { console.error('[連續對話] 送出失敗', e); }
}

function _liveBtnUI(on) {
    const b = document.getElementById('liveTalkBtn');
    if (!b) return;
    if (on) {
        b.classList.add('recording');
        b.innerHTML = '<span class="mok-emo">🔴</span> <span class="btn-label">連續對話中</span>';
        b.title = '連續對話進行中：講完停約 2 秒自動轉文字並送出；按一下關閉';
    } else {
        b.classList.remove('recording');
        b.innerHTML = '<span class="mok-emo">🔁</span> <span class="btn-label">連續對話</span>';
        b.title = '連續對話：開咪後停頓即自動轉文字並送出（免手動按鍵）';
    }
}

function _ensureLiveBtn() {
    if (document.getElementById('liveTalkBtn')) return;
    const recBtn = document.getElementById('recordBtn');
    // [indexPage|2026-11-27|手機版主層只顯示 6 個白名單鍵，動態鍵會被 display:none 吞掉；手機改為放入水晶盤，桌面插入位置不變|20261127_0520(HK)]
    const plate = (window.innerWidth <= 768) ? document.getElementById('crystalPlate') : null;
    const box = plate || (recBtn && recBtn.parentNode) || document.querySelector('.btnBox');
    if (!box) return;
    const b = document.createElement('button');
    b.id = 'liveTalkBtn';
    b.type = 'button';
    b.onclick = () => { _liveToggle(); };
    // [indexPage|連續對話|先插入 DOM 再上文字：_liveBtnUI 用 getElementById 取按鈕，
    //  未插入時取不到 → 實測會變 24×30 無字小方塊|20261115_1632(HK)]
    // [indexPage|2026-11-27|手機入水晶盤；桌面照舊插在錄音鍵前|20261127_0520(HK)]
    if (plate) box.appendChild(b); else if (recBtn) box.insertBefore(b, recBtn); else box.appendChild(b);
    _liveBtnUI(false);
}

async function _liveToggle() {
    if (LIVE.on) { _liveStop(''); return; }
    await _liveStart();
}

async function _liveStart() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert('此瀏覽器不支援麥克風收音'); return;
    }
    if (isRecording) { try { toggleRecording(); } catch (e) {} }   // 兩條錄音唔可以爭同一支咪
    try {
        LIVE.stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
    } catch (e) {
        alert('無法取得麥克風權限：' + ((e && e.message) || e));
        return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
        try {
            LIVE.ac = new AC();
            const src = LIVE.ac.createMediaStreamSource(LIVE.stream);
            LIVE.analyser = LIVE.ac.createAnalyser();
            LIVE.analyser.fftSize = 1024;
            src.connect(LIVE.analyser);
        } catch (e) { LIVE.analyser = null; }
    }
    if (!LIVE.analyser) {
        try { LIVE.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
        LIVE.stream = null;
        alert('此瀏覽器無法量測音量，連續對話需要音量偵測');
        return;
    }
    LIVE.on = true;
    LIVE.agent = _liveAgent();   // [indexPage|連續對話不跨房|記住開咪時身處哪個房間|20261116_0137(HK)]
    LIVE.talking = false; LIVE.silenceAt = 0; LIVE.noiseFloor = 0.02; LIVE.busy = false;
    _liveOpenRec();
    // [indexPage|連續對話電平|開咪即掛上與長按錄音同一張電平表：收音中／停頓倒數／轉寫中都看得見|20261115_1627(HK)]
    try { micMeterOn(LIVE.stream, { getState: _liveStateLabel }); } catch (e) {}
    LIVE.timer = setInterval(_liveTick, LIVE_CFG.tick);
    _liveBtnUI(true);
    try { showQuoteToast('🔁 連續對話已開：講完停約 2 秒，自動轉文字並送出；再按一次關閉'); } catch (e) {}
}

function _liveStop(reason) {
    LIVE.on = false;
    // [indexPage|連續對話自動朗讀|關咪即停播，不留背景聲|20261115_1645(HK)]
    try { _speakStop(); } catch (e) {}
    // [indexPage|連續對話電平|關咪必須收表，否則殘留一個永不消失的浮標|20261115_1627(HK)]
    try { micMeterOff(); } catch (e) {}
    if (LIVE.timer) { clearInterval(LIVE.timer); LIVE.timer = null; }
    const rec = LIVE.rec; LIVE.rec = null;
    if (rec) { try { rec.onstop = null; rec.stop(); } catch (e) {} }
    try { if (LIVE.ac) LIVE.ac.close(); } catch (e) {}
    LIVE.ac = null; LIVE.analyser = null;
    try { if (LIVE.stream) LIVE.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    LIVE.stream = null; LIVE.chunks = [];
    LIVE.talking = false; LIVE.silenceAt = 0;
    _liveBtnUI(false);
    try { showQuoteToast('🔕 連續對話已關閉' + (reason ? '（' + reason + '）' : '')); } catch (e) {}
}

(function _initLiveTalk() {
    const go = () => { try { _ensureLiveBtn(); } catch (e) {} };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go);
    else go();
    window.addEventListener('pagehide', () => { if (LIVE.on) _liveStop('頁面離開'); });
})();

// ══ 連續對話自動朗讀 ══
// [indexPage|連續對話自動朗讀|主人要求：連續對話時 AI 回覆自動播放語音。
//  設計要點：①播放期間硬停切句（否則喇叭聲被麥克風收回→無限迴圈）
//  ②播放前丟棄緩衝錄音、播完重開，唔會錄到自己嘅尾音
//  ③文字先清乾淨（去 [[行動]]／code fence／Markdown／URL／emoji）先送 TTS
//  ④沿用後端 /api/tts_say（按字計費、私密目錄），不另建生成邏輯|20261115_1645(HK)]
const _SPEAK_LS = "mok_live_speak";

function _speakOn() {
    try { const v = localStorage.getItem(_SPEAK_LS); return v === null ? true : v === "1"; } catch (e) { return true; }
}

function _speakBtnUI() {
    const b = document.getElementById("liveSpeakBtn");
    if (!b) return;
    const on = _speakOn();
    // [indexPage|2026-11-27|圖示統一包 .mok-emo：無圖示模式會一併隱藏，靠文字交代狀態|20261127_0520(HK)]
    b.innerHTML = "<span class=\"mok-emo\">" + (on ? "🔊" : "🔇") + "</span> <span class=\"btn-label\">" + (on ? "自動朗讀" : "朗讀關") + "</span>";
    b.classList.toggle("recording", on);
    b.title = on ? "連續對話回覆自動朗讀（按一下關閉）" : "回覆不自動朗讀（按一下開啟）";
}

// 只朗讀「聽得明」的部分：按鈕標籤、程式碼、網址、裝飾符號一律不唸
function _speakClean(raw) {
    let s = String(raw || "");
    s = s.replace(/\[\[行動\]\][\s\S]*?\[\[\/行動\]\]/g, " ");
    s = s.replace(/```[\s\S]*?```/g, " ");
    s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
    s = s.replace(/\[([^\]]*)\]\(([^)]*)\)/g, "$1");
    s = s.replace(/https?:\/\/\S+/g, " ");
    s = s.replace(/[*_`#>|~]+/g, " ");
    s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, " ");
    s = s.replace(/\s+/g, " ").trim();
    return s.slice(0, 500);
}

function _speakStop() {
    const au = LIVE.audio;
    LIVE.audio = null;
    LIVE.speaking = false;
    // [indexPage|串流朗讀|停止時清空逐句隊列，避免關閉後殘句仍播出|20261115_1728(HK)]
    try { _spq.gen++; _spq.q = []; _spq.buf = ""; _spq.any = false; _spq.done = true; } catch (eSPQ) {}
    if (au) { try { au.pause(); au.removeAttribute("src"); au.load(); } catch (e) {} }
}

// [indexPage|串流朗讀|朗讀改為隨串流逐句生成逐句播放，唔再等 done 一次性生成；done 只負責收尾與退回舊路徑|20261115_1728(HK)]
// 設計：reply chunk 一到就切句 → 即時 POST /api/tts_say（下一句先行生成，邊播邊等）→ 順序播放。
// 只在「連續對話開咪 + 朗讀開關開」時生效；其餘情況 _spqFeed 直接 return，完全不走新代碼。
var _spq = { q: [], buf: "", any: false, gen: 0, busy: false, done: true, agent: null };

function _spqTake(buf) {
    // [indexPage|串流朗讀|切句前先淘走行動鍵區塊與標記，否則按鈕選項會被唸出|20261115_1736(HK)]
    var s = String(buf || ""), out = [], hold = "";
    s = s.replace(/\[\[行動\]\][\s\S]*?\[\[\/行動\]\]/g, " ");   // 完整行動區塊：整段丟棄
    s = s.replace(/\[\[(?!行動\]\])(?!\/行動\]\])[^\]]*\]\]/g, " ");   // 其他完整標記（[[🎤1]] 等）：唔唸；行動鍵標籤一律唔碰，留返上面配對
    var kOpen = s.indexOf("[[");
    if (kOpen >= 0) { hold = s.slice(kOpen); s = s.slice(0, kOpen); }   // 未閉合：留住等下個 chunk
    var start = 0;
    for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i), cut = false;
        if ("。！？!?；;\n".indexOf(ch) >= 0) cut = true;
        else if ((ch === "，" || ch === ",") && (i - start) >= 60) cut = true;
        if (!cut) continue;
        var seg = s.slice(start, i + 1); start = i + 1;
        if (seg.trim()) out.push(seg);
    }
    var rest = s.slice(start);
    while (rest.length > 160) { out.push(rest.slice(0, 160)); rest = rest.slice(160); }
    return [out, rest + hold];
}

function _spqGen(text, agent) {
    var ac = null, timer = 0;
    try { ac = new AbortController(); timer = setTimeout(function () { try { ac.abort(); } catch (e) {} }, 25000); } catch (e) {}
    return fetch("/api/tts_say", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text, voice: "cantonese", agent: (agent || (typeof currentAgent !== "undefined" ? currentAgent : "indexPage")) }),
        signal: ac ? ac.signal : undefined
    }).then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.success || !j.url) throw new Error((j && j.error) || "tts failed");
        return j.url;
    }).finally(function () { if (timer) clearTimeout(timer); });
}

function _spqPlay(url) {
    var au = new Audio(url);
    LIVE.audio = au;
    return new Promise(function (done) {
        var fin = false;
        var end = function () { if (!fin) { fin = true; done(); } };
        au.onended = end; au.onerror = end;
        setTimeout(end, 60000);
        var pr = au.play();
        if (pr && pr.catch) pr.catch(end);
    }).then(function () { if (LIVE.audio === au) LIVE.audio = null; });
}

function _spqEnd() {
    _spq.any = false; _spq.buf = ""; _spq.done = true;
    LIVE.speaking = false; LIVE.audio = null;
    if (LIVE.on) { LIVE.talking = false; LIVE.silenceAt = 0; LIVE.recStartAt = Date.now(); try { _liveOpenRec(); } catch (e) {} }
}

function _spqPush(text, agent) {
    var t = _speakClean(text);
    if (!t || t.replace(/[\s.,!?;:，。！？；：、]/g, "").length < 2) return;
    if (!_spq.any) {          // 第一句：即刻佔住收音，丟棄主人已講完嘅尾音
        _spq.any = true; _spq.agent = agent || _spq.agent;
        LIVE.speaking = true; LIVE.talking = false; LIVE.silenceAt = 0;
        try {
            var r = LIVE.rec; LIVE.rec = null;
            if (r) { r.onstop = null; try { if (r.state !== "inactive") r.stop(); } catch (e) {} }
        } catch (e) {}
    }
    _spq.q.push({ pr: _spqGen(t, agent) });
    _spqPump();
}

async function _spqPump() {
    if (_spq.busy) return;
    _spq.busy = true;
    var myGen = _spq.gen;
    try {
        while (_spq.gen === myGen) {
            if (!_spq.q.length) {
                if (_spq.done) break;
                var t0 = Date.now();   // 生成中暫無新句：保持關咪等新句（最多 180 秒）
                while (_spq.gen === myGen && !_spq.q.length && !_spq.done && (Date.now() - t0) < 180000) {
                    await new Promise(function (r) { setTimeout(r, 150); });
                }
                if (_spq.gen !== myGen) break;
                if (!_spq.q.length) break;
            }
            var it = _spq.q.shift(), url = "";
            try { url = await it.pr; } catch (e) { console.warn("[朗讀] 單句生成失敗：", e); continue; }
            if (_spq.gen !== myGen) break;
            await _spqPlay(url);
        }
    } finally {
        _spq.busy = false;
        if (_spq.gen === myGen) { if (_spq.q.length) { _spqPump(); } else { _spqEnd(); } }
    }
}

function _spqFeed(content, agent) {
    if (!LIVE.on || !_speakOn() || !content) return false;
    try { if (agent && typeof currentAgent !== "undefined" && agent !== currentAgent) return false; } catch (e) {}
    _spq.done = false;
    _spq.buf += content;
    var r = _spqTake(_spq.buf);
    _spq.buf = r[1];
    for (var i = 0; i < r[0].length; i++) _spqPush(r[0][i], agent);
    return true;
}

function _spqFlush(reply, agent) {
    if (!LIVE.on || !_speakOn()) return;
    try { if (agent && typeof currentAgent !== "undefined" && agent !== currentAgent) return; } catch (e) {}
    var rest = _spq.buf; _spq.buf = "";
    if (rest && rest.trim()) _spqPush(rest, agent);
    _spq.done = true;
    if (_spq.q.length || _spq.busy || LIVE.speaking) { _spqPump(); return; }
    if (!_spq.any) { _liveSpeakReply(reply, agent); return; }   // 全程一句都未播 → 退回舊一次性朗讀
    _spqEnd();
}

async function _liveSpeakReply(reply, agent) {
    if (!LIVE.on || !_speakOn()) return;
    try { if (agent && currentAgent && agent !== currentAgent) return; } catch (e) {}
    const text = _speakClean(reply);
    if (!text) return;
    _speakStop();
    LIVE.speaking = true;
    LIVE.talking = false; LIVE.silenceAt = 0;
    // 丟棄播放前已緩衝的錄音（多數是主人已講完嘅尾音／環境聲）
    try {
        const r = LIVE.rec; LIVE.rec = null;
        if (r) { r.onstop = null; try { if (r.state !== "inactive") r.stop(); } catch (e) {} }
    } catch (e) {}
    try {
        const res = await fetch("/api/tts_say", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: text, voice: "cantonese", agent: (agent || (typeof currentAgent !== "undefined" ? currentAgent : "indexPage")) })
        });
        const j = await res.json();
        if (!j || !j.success || !j.url) throw new Error((j && j.error) || ("HTTP " + res.status));
        const au = new Audio(j.url);
        LIVE.audio = au;
        await new Promise((done) => {
            let fin = false;
            const end = () => { if (!fin) { fin = true; done(); } };
            au.onended = end; au.onerror = end;
            setTimeout(end, 60000);      // 保險：任何情況下最多等 60 秒
            const p = au.play();
            if (p && p.catch) p.catch(end);
        });
    } catch (e) {
        console.warn("[連續對話] 自動朗讀失敗：", e);
    } finally {
        LIVE.speaking = false; LIVE.audio = null;
        if (LIVE.on) { LIVE.talking = false; LIVE.silenceAt = 0; LIVE.recStartAt = Date.now(); try { _liveOpenRec(); } catch (e) {} }
    }
}

function _ensureSpeakBtn() {
    if (document.getElementById("liveSpeakBtn")) return;
    const liveBtn = document.getElementById("liveTalkBtn");
    const recBtn = document.getElementById("recordBtn");
    // [indexPage|2026-11-27|手機版此鍵原本被 .btnBox button{display:none} 吞掉，改為放入水晶盤|20261127_0520(HK)]
    const plate = (window.innerWidth <= 768) ? document.getElementById("crystalPlate") : null;
    const box = plate || (liveBtn && liveBtn.parentNode) || (recBtn && recBtn.parentNode) || document.querySelector(".btnBox");
    if (!box) return;
    const b = document.createElement("button");
    b.id = "liveSpeakBtn";
    b.type = "button";
    b.onclick = () => {
        try { localStorage.setItem(_SPEAK_LS, _speakOn() ? "0" : "1"); } catch (e) {}
        if (!_speakOn()) _speakStop();
        _speakBtnUI();
    };
    // [indexPage|2026-11-27|手機入水晶盤；桌面照舊緊貼連續對話鍵|20261127_0520(HK)]
    if (plate) box.appendChild(b); else if (liveBtn) box.insertBefore(b, liveBtn.nextSibling); else box.appendChild(b);
    _speakBtnUI();
}

(function _initSpeak() {
    const go = () => { try { _ensureSpeakBtn(); } catch (e) {} };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
})();

async function toggleRecording() {
    if (isRecording) {
        isRecording = false;
        setRecordBtnUI(false);
        try { micMeterOff(); } catch (e) {}
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
            try { mediaRecorder.stop(); } catch (e) {}
        }
        return;
    }
    try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            alert('此瀏覽器不支援錄音（需 HTTPS 或 localhost 才能取得麥克風）');
            return;
        }
        // [indexPage|錄音inline定位|按下錄音鍵即釘住光標與當時長度|20261023025400]
        const _ta0 = document.getElementById('chatInput');
        const _v0 = _ta0 ? (_ta0.value || '') : '';
        recCaret = (_ta0 && typeof _ta0.selectionStart === 'number') ? _ta0.selectionStart : _v0.length;
        recCaretLen = _v0.length;
        recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        try { micMeterOn(recordingStream); } catch (e) {}   // 電平表：失敗不影響錄音
        audioChunks = [];
        let mimeType = '';
        const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
        for (const c of candidates) {
            try {
                if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c)) {
                    mimeType = c;
                    break;
                }
            } catch (e) {}
        }
        mediaRecorder = mimeType ? new MediaRecorder(recordingStream, { mimeType }) : new MediaRecorder(recordingStream);
        mediaRecorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) audioChunks.push(e.data);
        };
        mediaRecorder.onstop = async () => {
            try {
                if (recordingStream) {
                    recordingStream.getTracks().forEach(t => t.stop());
                    recordingStream = null;
                }
                const finalMime = mediaRecorder.mimeType || 'audio/webm';
                const ext = finalMime.includes('mp4') ? 'm4a' : (finalMime.includes('ogg') ? 'ogg' : 'webm');
                // [indexPage|錄音誤按丟棄|以毫秒判長短：不足 1 秒＝誤按，不建檔、不上傳、不插標記|20261023_0330(HK)]
                const _ms = Math.max(0, Date.now() - (recStartAt || Date.now()));
                const _chunks = audioChunks;
                audioChunks = [];
                if (_ms < 1000) {
                    try { showQuoteToast('誤按（不足 1 秒）已丟棄'); } catch (e) {}
                    return;
                }
                // 電平收尾（2026-11-09 凜）：誤按已在上方 return；整段峰值過低即提醒重錄
                try {
                    if (micMeterOk && micMeterPeakDb < -40) showQuoteToast('⚠️ 這段錄音幾乎無聲，請檢查麥克風後重錄');
                } catch (e) {}
                try { micMeterOff(); } catch (e) {}
                const blob = new Blob(_chunks, { type: finalMime });
                if (!blob || blob.size === 0) return;
                const filename = `錄音_${Date.now()}.${ext}`;
                const _sec = Math.max(1, Math.round(_ms / 1000));
                const _url = URL.createObjectURL(blob);
                const att = { name: filename, type: finalMime, size: blob.size, processing: true, duration: _sec, playUrl: _url };   // [indexPage|主人指示：錄音加到對話框要可以播返|playUrl 存本機 blob，供 chip 播放鍵用|20261121_1930(HK)]
                // [indexPage|長錄音inline定位|改由上限常數決定：預設 0＝所有錄音（≥1 秒）都插 [[🎤N]] 回對話框，保留前文後理|20261029_0310(HK)]
                if (!AUDIO_INLINE_MAX_SEC || _sec <= AUDIO_INLINE_MAX_SEC) {
                    const _tag = `[[🎤${audioSeq + 1}]]`;
                    if (insertAudioMarker(_tag, _sec)) {
                        att.inlineTag = _tag;
                        audioClips[_tag] = { url: _url, sec: _sec };   // [indexPage|錄音小播放條|20261023_0330(HK)]
                        audioSeq++;
                    }
                }
                attachments.push(att);
                updateAttachmentsUI();
                sttBusyShow('上傳錄音…');
                const reader = new FileReader();
                reader.onload = async (e) => {
                    const dataUrl = e.target.result;
                    const base64 = dataUrl.split(',')[1] || dataUrl;
                    try {
                        const resp = await fetch('/api/upload_file', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ filename: filename, data: base64, mime_type: finalMime })
                        });
                        const result = await resp.json();
                        if (result && result.success) {
                            att.server_path = result.path;
                            att.processing = false;
                            // [indexPage|語音先轉文字|20261115_0730(HK)] 錄完即轉文字落輸入框；失敗才交回模型轉錄
                            sttBusyLabel('正在轉文字…');
                            try { _sttTranscribe(att, att.inlineTag).finally(sttBusyHide); }
                            catch (e) { sttBusyHide(); }
                        } else {
                            att.processing = false;
                            att.error = (result && result.error) || '未知錯誤';
                            sttBusyHide();
                        }
                    } catch (err) {
                        console.error('錄音上傳失敗', err);
                        att.processing = false;
                        att.error = String(err);
                        sttBusyHide();
                    }
                    updateAttachmentsUI();
                };
                reader.readAsDataURL(blob);
            } catch (err) {
                console.error('錄音處理失敗', err);
            }
        };
        mediaRecorder.start();
        recStartAt = Date.now();   // [indexPage|錄音inline定位|錄音真正起算點|20261023025400]
        isRecording = true;
        setRecordBtnUI(true);
    } catch (err) {
        console.error('取得麥克風失敗', err);
        alert('無法取得麥克風權限：' + (err && err.message ? err.message : err));
    }
}

// 載入程式碼庫（使用 File System Access API）
async function loadCodeLibrary() {
    try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        const allFiles = [];
        await collectTextFiles(dirHandle, '', allFiles);
        if (allFiles.length === 0) {
            alert('未找到任何文字檔案（.py / .md / .json / .js 等）');
            return;
        }
        let mergedContent = '# MOKAGI 程式碼庫\n\n';
        for (const { path, content } of allFiles) {
            mergedContent += `## 📁 ${path}\n\`\`\`\n${content}\n\`\`\`\n\n`;
        }
        const blob = new Blob([mergedContent], { type: 'text/plain' });
        const fakeFile = new File([blob], 'MOKAGI_完整程式碼庫.md', { type: 'text/plain' });
        await handleFiles([fakeFile]);
        alert(`✅ 已載入 ${allFiles.length} 個檔案，總大小 ${(blob.size / 1024).toFixed(1)}KB`);
    } catch (err) {
        if (err.name !== 'AbortError') {
            console.error('載入程式碼庫失敗', err);
            alert('❌ 載入失敗：' + err.message);
        }
    }
}

async function collectTextFiles(dirHandle, prefix, result) {
    const textExtensions = /\.(py|md|json|js|html|css|cpp|c|java|go|rs|ts|sh|yml|yaml|txt|cfg|conf|ini|env|toml|bat|ps1)$/i;
    for await (const entry of dirHandle.values()) {
        if (entry.kind === 'directory') {
            await collectTextFiles(entry, `${prefix}${entry.name}/`, result);
        } else if (entry.kind === 'file' && textExtensions.test(entry.name)) {
            const file = await entry.getFile();
            if (file.size > 500 * 1024) continue; // 單文件最大500KB
            const content = await file.text();
            if (content.length > 0) {
                result.push({ path: `${prefix}${entry.name}`, content });
            }
        }
    }
}
// --- / 程式碼庫 直接將檔傳給llm ----








    // ---------- 輔助 ----------
    function escapeHtml(str) { return str?.replace(/[&<>]/g, m => m === '&' ? '&amp;' : (m === '<' ? '&lt;' : '&gt;')) || ''; }
    // 滾動控制
    let autoScrollEnabled = true;

    function scrollToBottom() {
        if (!chatMessagesDiv || !autoScrollEnabled) return;
        const el = chatMessagesDiv;
        setTimeout(() => {
            if (el) el.scrollTop = el.scrollHeight;
        }, 50);
    }

    // Markdown 渲染（包含程式碼塊複製按鈕功能）
    // ----- 從稚自.html 移植的 renderMarkdown (含複製按鈕) -----



function renderMarkdown(text) {
    let html = marked.parse(text || '', { breaks: true });
    const temp = document.createElement('div');
    temp.innerHTML = html;

    temp.querySelectorAll('pre').forEach(pre => {
        if (pre.closest('.think-container')) return;

        const wrapper = document.createElement('div');
        wrapper.style.position = 'relative';
        wrapper.style.overflow = 'visible';

        const copyBtn = document.createElement('button');
        copyBtn.textContent = '📋 複製';
        copyBtn.className = 'copy-btn';
        copyBtn.style.cssText = `
            position: absolute; top: 6px; right: 6px;
            background: #4ec9b0; border: none; border-radius: 6px;
            padding: 8px 14px; font-size: 0.9rem;
            cursor: pointer; opacity: 0.9; z-index: 3;
            touch-action: manipulation;
        `;

        pre.parentNode.insertBefore(wrapper, pre);
        wrapper.appendChild(pre);
        wrapper.appendChild(copyBtn);
    });

    temp.querySelectorAll('pre code').forEach(block => hljs.highlightElement(block));
    return temp.innerHTML;
}
    


    // ------------------------------------------------------------


    // 滾動按鈕控制
    function initScrollButton() {
        scrollBtn = document.getElementById('scrollToBottomBtn');
        if (!scrollBtn || !chatMessagesDiv) return;
        const checkScroll = () => {
            const isAtBottom = chatMessagesDiv.scrollHeight - chatMessagesDiv.scrollTop - chatMessagesDiv.clientHeight < 10;
            scrollBtn.style.display = isAtBottom ? 'none' : 'flex';
        };
        chatMessagesDiv.addEventListener('scroll', checkScroll);
        scrollBtn.addEventListener('click', () => {
            chatMessagesDiv.scrollTo({ top: chatMessagesDiv.scrollHeight, behavior: 'smooth' });
        });
        checkScroll();  // <--- 新增這一行
    }

    // ---------- 快速跳轉面板 ----------

    let jumpDropdownVisible = false;

    function buildJumpDropdown() {
        const dropdown = document.getElementById('jumpDropdown');
        if (!dropdown) return;
        const userMessages = chatMessagesDiv.querySelectorAll('.message.user');
        if (userMessages.length === 0) {
            dropdown.innerHTML = '<div class="jump-item" style="color:#888; cursor:default;">尚無訊息</div>';
            return;
        }
        dropdown.innerHTML = '';
        // 從最新到最舊（與原面板一致）
        const reversed = Array.from(userMessages).reverse();
        reversed.forEach((msg) => {
            const text = msg.querySelector('.message-bubble')?.innerText || '訊息';
            // [idx|語音／截圖訊息標題|優先顯示 STT／vision 文字首 X 字，
            //      原本只有「使用者附加了以下檔案…」開頭，認不出內容|20261029_0045(HK)]
            // [idx|對話歷史摘要|主人 2026-12-10 11:34(HK)：有 ID 的舊訊息在清單開頭全是「使用者附加了以下檔案…」廢字，
            //      要的是「邊個對話講咗乜」。索引命中時仍用 msgTitle；索引一失就剝走附件前言再取首 40 字|20261210_1150(HK)]
            const preview = msg.dataset.msgTitle || mediaTitleOfMsg(text) || titlePreviewText(stripAttachmentPreamble(text)) || '訊息';   // 批次E：jump-item 標題顯示內文首 X 字
            const id = msg.dataset.id || '?';
            const convId = msg.dataset.conv_id || '?';
            const item = document.createElement('div');
            item.className = 'jump-item';
            // 優先顯示 conv_id（conversation_history 的 ID），如果沒有則顯示 id
            const displayId = (convId && convId !== 'null' && convId !== 'undefined') ? convId : '?';
            item.textContent = `[ID:${displayId}] ${preview}`;
            item.addEventListener('click', () => {
                msg.scrollIntoView({ behavior: 'smooth', block: 'start' });
                toggleJumpDropdown(false);
            });
            dropdown.appendChild(item);
        });
    }

    function toggleJumpDropdown(show) {
        const dropdown = document.getElementById('jumpDropdown');
        if (!dropdown) return;
        if (show === undefined) {
            jumpDropdownVisible = !jumpDropdownVisible;
        } else {
            jumpDropdownVisible = show;
        }
        dropdown.style.display = jumpDropdownVisible ? 'block' : 'none';
        if (jumpDropdownVisible) {
            buildJumpDropdown(); // 每次顯示時刷新內容
        }
    }


    
    // 點擊頁面其他區域關閉下拉
    document.addEventListener('click', () => {
        // 批次D：忽略滑鼠「左右滑」收尾時產生的殘留 click，否則剛滑開的浮層會立刻被關掉
        if (window.__mokLastSwipeAt && Date.now() - window.__mokLastSwipeAt < 400) return;
        if (jumpDropdownVisible) toggleJumpDropdown(false);
    });

    // ===== 批次D 第1條：水晶盤「點其他地方要自動收起來」 =====
    (function initCrystalPlateAutoClose() {
        function _btnBox() { return document.querySelector('.btnBox'); }
        function _plate() { return document.getElementById('crystalPlate'); }
        function _collapsePlate() {
            const box = _btnBox();
            if (box && box.classList.contains('expanded')) box.classList.remove('expanded');
        }
        // 用 capture 階段：即使其他 handler 有 stopPropagation 也收得起來
        document.addEventListener('click', (e) => {
            // 批次D：忽略滑鼠「左右滑」收尾時產生的殘留 click
            if (window.__mokLastSwipeAt && Date.now() - window.__mokLastSwipeAt < 400) return;
            const box = _btnBox();
            if (!box || !box.classList.contains('expanded')) return;

            const plate = _plate();
            // ① 點水晶盤裡的按鈕 → 動作跑完就自動收合
            if (plate && plate.contains(e.target) && e.target.closest && e.target.closest('button')) {
                setTimeout(_collapsePlate, 0);
                return;
            }
            // ② 點 .btnBox 內的其他按鈕（例：🖥️ 工作 自己）→ 交給原本邏輯處理
            if (box.contains(e.target)) return;
            // ③ 點其他地方（聊天區、訊息、header…）→ 水晶盤自動消失
            _collapsePlate();
        }, true);
    })();
    // 點擊下拉內部不關閉（阻止冒泡）
    document.getElementById('jumpDropdown')?.addEventListener('click', (e) => e.stopPropagation());

    // 每次新增用戶消息時，無需自動更新下拉（點擊按鈕時會重新構建）
    // 但為了保持即時性，可以在 sendUserMessage 中呼叫 buildJumpDropdown？但可選。











    // ---------- 工具列表 ----------
    function renderToolsContent() {
        const container = document.getElementById('toolsContent');
        container.innerHTML = '<div class="tools-loading">加載工具列表中...</div>';

        safeFetch('/api/tools')
            .then(res => res ? res.json() : Promise.reject(new Error('tools 需要登入或服務不可用')))
            .then(data => {
                const tools = data.tools;
                if (!tools.length) {
                    container.innerHTML = '<div>⚠️ 沒有加載任何工具。</div>';
                    return;
                }
                let html = `
                <div style="padding: 8px;">
                    <h3>🧰 已安裝工具</h3>
                    <ul style="list-style: none; padding-left: 0;">

                        <li style="margin-bottom: 16px; border-bottom: 1px solid #3e3e42; padding-bottom: 8px;">
                            <a href="javascript:void(0);" style="text-decoration: none; color: #4ec9b0;" id="toolsPanelReloadBtn">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="font-size: 1.4rem;">🔄</span>
                                <code style="background: #2d2d30; padding: 2px 6px; border-radius: 6px;">/reload</code>
                            </div>
                            <div style="margin-top: 6px; color: #ccc;">重新加載工具</div>
                            </a>
                        </li>


                        <li style="margin-bottom: 16px; border-bottom: 1px solid #3e3e42; padding-bottom: 8px;">
                            <a href="https://github.com/MOK2026/MOKAGI/tree/main/tools" style="text-decoration: none; color: #4ec9b0;" target="_blank">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="font-size: 1.4rem;">➕</span>
                                <code style="background: #2d2d30; padding: 2px 6px; border-radius: 6px;">/tools</code>
                            </div>
                            <div style="margin-top: 6px; color: #ccc;">增加工具</div>
                            </a>
                        </li>
                    `;
                tools.forEach(tool => {
                    html += `
                        <li style="margin-bottom: 16px; border-bottom: 1px solid #3e3e42; padding-bottom: 8px;">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="font-size: 1.4rem;">${tool.icon || '🔧'}</span>
                                <code style="background: #2d2d30; padding: 2px 6px; border-radius: 6px;">${escapeHtml(tool.command)}</code>
                            </div>
                            <div style="margin-top: 6px; color: #ccc;">${escapeHtml(tool.description)}</div>
                        </li>
                    `;
                });
                html += '</ul></div>';
                container.innerHTML = html;

            // 為工具面板中的重新加載按鈕綁定事件（注意 id 改為 toolsPanelReloadBtn）
            const reloadBtn = document.getElementById('toolsPanelReloadBtn');
            if (reloadBtn) {
                reloadBtn.addEventListener('click', async () => {
                    await fetch('/api/reload_tools', { method: 'POST' });
                    alert('工具已重新加載');
                    renderToolsContent();  // 重新刷新工具列表
                });
            }
        })
        .catch(err => {
                console.error('加載工具列表失敗', err);
                container.innerHTML = '<div>❌ 加載工具列表失敗，請檢查網絡或服務器狀態。</div>';
            });
    }

    // ---------- Agent ----------
    async function loadAgentList() {
        try {
            const res = await fetch('/api/env_files', {
                credentials: 'same-origin'  // 或 'include'
            });
            const data = await res.json();
            // 儲存完整的 agent 資訊（含 last_active）
            agentList = data.agents.map(agent => ({ name: agent.name, file: agent.file, post: agent.post || "", group: agent.group || "", last_active: agent.last_active || 0 }));
            agentIcons = {};
            agentStartMsgs = {};  // 20261022（mokagi說明）B案：每次重載清空
            agentPosts = {};
            agentGroups = {};
            data.agents.forEach(agent => {
                agentIcons[agent.name] = agent.icon;
                agentPosts[agent.name] = agent.post || "";
                agentStartMsgs[agent.name] = agent.start_msg || "";  // 20261022（mokagi說明）B案
                agentGroups[agent.name] = agent.group || "";
                // 初始化 agentStates（保留原有狀態，增加 lastActive）
                if (!agentStates[agent.name]) {
                    agentStates[agent.name] = { isRunning: agent.is_running || false, hasNewCompleted: false };
                } else {
                    agentStates[agent.name].isRunning = agent.is_running || false;
                }
                agentStates[agent.name].lastActive = agent.last_active || 0;
            });
            renderAgentList();
            
            if (agentList.length && (!currentAgent || !agentList.some(a => a.name === currentAgent))) {
                // 🔧 優先回到上次使用的 Agent（連同其進行中的串流一起續流），否則用第一個
                let lastAgent = null;
                try { lastAgent = localStorage.getItem('mokagi_last_agent'); } catch (e) {}
                /* idx|房間網址可分享：?room= 最優先，其次上次使用，最後第一個|20261023_0030(HK) */
                const _urlRoom = (typeof _roomFromUrl === 'function') ? _roomFromUrl() : '';
                const target = (_urlRoom && agentList.some(a => a.name === _urlRoom)) ? _urlRoom
                             : (lastAgent && agentList.some(a => a.name === lastAgent)) ? lastAgent
                             : agentList[0].name;
                await activateAgent(target);
            }
        } catch (err) { console.error(err); }
    }

    async function syncAgentRunningStates() {
        try {
            const res = await fetch('/api/env_files', { credentials: 'same-origin', cache: 'no-store' });
            if (!res.ok) {
                if (currentAgent && res.status >= 500) {
                    if (agentStates[currentAgent]) agentStates[currentAgent].isRunning = false;
                    hideWorkingIndicator();
                    renderAgentList();
                }
                return;
            }
            const data = await res.json();
            let currentState;
            data.agents.forEach(agent => {
                if (!agentStates[agent.name]) agentStates[agent.name] = { isRunning: false, hasNewCompleted: false };
                agentStates[agent.name].isRunning = agent.is_running === true;
                /* idx|跨裝置／背景任務同步：lastActive 只增不減，舊值不會把卡片拉回原位|20261113_0110(HK) */
                const _srvT = Number(agent.last_active) || 0;
                if (_srvT > (agentStates[agent.name].lastActive || 0)) agentStates[agent.name].lastActive = _srvT;
                if (agent.name === currentAgent) currentState = agentStates[agent.name].isRunning;
            });
            renderAgentList();
            if (currentState) showWorkingIndicator();
            else if (currentAgent) hideWorkingIndicator();
        } catch (err) {
            console.warn('[agent status] 同步失敗:', err);
            if (currentAgent) {
                if (agentStates[currentAgent]) agentStates[currentAgent].isRunning = false;
                hideWorkingIndicator();
                renderAgentList();
            }
        }
    }

    let _agentStatusTimer = null;
    function startAgentStatusPolling() {
        if (_agentStatusTimer) clearInterval(_agentStatusTimer);
        _agentStatusTimer = setInterval(syncAgentRunningStates, 10000);
    }

    

function renderAgentList() {
    const container = document.getElementById('agentList');
    if (!container) return;
    container.innerHTML = '';

    // ----- 先依分組排序，再按 lastActive 降序 -----
    // ★ idx 2026-10-14：加 🔍 搜尋過濾；分組由「組名字典序」改為「依最近使用排序」
    //   （用過的組浮上面；全組都沒用過才退回組名字典序；未分組永遠最後）
    const _q = mokAgentQuery();
    const _hit = function(ag) {
        if (!_q) return true;
        return (String(ag.name || '') + ' ' + String(ag.post || '') + ' ' + String(agentIcons[ag.name] || '')).toLowerCase().indexOf(_q) >= 0;
    };
    const groupOf = (name) => (agentGroups[name] || '').trim() || '未分組';
    const _timeOfAg = (ag) => {
        const s = agentStates[ag.name];
        const t = (s && typeof s.lastActive === 'number') ? s.lastActive : 0;
        return t || ag.last_active || 0;
    };
    const _groupRank = {};
    agentList.forEach(ag => {
        const g = groupOf(ag.name);
        const t = _timeOfAg(ag);
        if (!(g in _groupRank) || t > _groupRank[g]) _groupRank[g] = t;
    });
    const sortedAgents = agentList.filter(_hit).sort((a, b) => {
        const ga = groupOf(a.name);
        const gb = groupOf(b.name);
        if (ga !== gb) {
            if (ga === '未分組') return 1;
            if (gb === '未分組') return -1;
            const ra = _groupRank[ga] || 0, rb = _groupRank[gb] || 0;
            if (ra !== rb) return rb - ra;
            return ga.localeCompare(gb, 'zh-Hant');
        }
        return _timeOfAg(b) - _timeOfAg(a);
    });

    let lastGroup = null;
    let groupWrap = null;
    // 分組摺疊狀態（localStorage 記憶）
    const GROUP_STORE_KEY = 'agentGroupCollapsed_v1';
    let collapsedGroups = {};
    let groupStateStored = false; try { const _graw = localStorage.getItem(GROUP_STORE_KEY); if (_graw !== null) { collapsedGroups = JSON.parse(_graw) || {}; groupStateStored = true; } } catch(e) { collapsedGroups = {}; }
    /* [indexPage|主人指示 2026-11-25：首次開頁名片群組全部收埋；會員自己調過之後一律跟返該狀態|以「有無存過」區分首次與其後；首次只在記憶體摺疊，一撳即整份快照落 localStorage|20261125_2018(香港)] */
    const isGroupCollapsed = (g) => groupStateStored ? !!collapsedGroups[g] : true;
    const saveGroupState = () => {
        if (!groupStateStored) { document.querySelectorAll('.agent-group[data-group]').forEach(w => { collapsedGroups[w.dataset.group] = w.classList.contains('collapsed'); }); groupStateStored = true; }
        try { localStorage.setItem(GROUP_STORE_KEY, JSON.stringify(collapsedGroups)); } catch(e) {}
    };
    /* idx|主人指示（2026-11-13 錄音）：側欄不要「⭐ 常用」群組，空間全讓給「🕘 最近對話」|移除 ⓪ 常用群組整段渲染（PIN_LIMIT／PIN_KEY／pHeader／pBody）；mokAgentUseMark 計數函數保留備用，不清 localStorage|20261113_0110(HK) */
    // ====== ① 最近對話：不分組，只按「最後對話時間」排序（最新在最上）======
    const RECENT_LIMIT = 20;   /* idx|主人指示「最近對話擴大啲」：8 → 20|20261113_0110(HK) */
    const RECENT_KEY = 'agentRecentCollapsed_v1';
    const timeOf = (ag) => {
        const s = agentStates[ag.name];
        const t = (s && typeof s.lastActive === 'number') ? s.lastActive : 0;
        return t || ag.last_active || 0;
    };
    let recentCollapsed = true;   /* [indexPage|2026-11-25] 首次開頁同群組一樣預設收起；存過就跟返會員自己嘅選擇 */
    try { const _rv = localStorage.getItem(RECENT_KEY); if (_rv !== null) recentCollapsed = _rv === '1'; } catch (e) {}
    const recentAgents = [...agentList]
        .filter(a => timeOf(a) > 0 && _hit(a))
        .sort((a, b) => timeOf(b) - timeOf(a))
        .slice(0, RECENT_LIMIT);
    if (recentAgents.length) {
        const rWrap = document.createElement('div');
        rWrap.className = 'agent-group agent-group--recent' + ((recentCollapsed && !_q) ? ' collapsed' : '');
        rWrap.dataset.group = '__recent__';

        const rHeader = document.createElement('div');
        rHeader.className = 'agent-group-header';
        rHeader.innerHTML = '<span class="agent-group-arrow">' + ((recentCollapsed && !_q) ? '▶' : '▼') + '</span> <span class="agent-group-name">🕘 最近對話</span> <span class="agent-group-count">' + recentAgents.length + '</span>';
        rHeader.title = '最近對話（不分組，依最後對話時間排序）';
        rHeader.addEventListener('click', function(ev) {
            ev.stopPropagation();
            const wrap = this.parentElement;
            const isCollapsed = wrap.classList.toggle('collapsed');
            try { localStorage.setItem(RECENT_KEY, isCollapsed ? '1' : '0'); } catch (e) {}
            this.querySelector('.agent-group-arrow').textContent = isCollapsed ? '▶' : '▼';
            const b = wrap.querySelector('.agent-group-body');
            if (b) b.style.display = isCollapsed ? 'none' : '';
        });

        const rBody = document.createElement('div');
        rBody.className = 'agent-group-body';
        if (recentCollapsed && !_q) rBody.style.display = 'none';

        rWrap.appendChild(rHeader);
        rWrap.appendChild(rBody);
        container.appendChild(rWrap);
        recentAgents.forEach(ag => rBody.appendChild(makeCard(ag)));
    }

    // ====== ② 分組列表（依 MOK_AGENT_group 分類）======
    sortedAgents.forEach(agent => {
        const g = groupOf(agent.name);
        if (g !== lastGroup) {
            // 建立可摺疊的分組容器
            groupWrap = document.createElement('div');
            groupWrap.className = 'agent-group' + (isGroupCollapsed(g) ? ' collapsed' : '');
            groupWrap.dataset.group = g;

            const header = document.createElement('div');
            header.className = 'agent-group-header';
            header.innerHTML = '<span class="agent-group-arrow">' + (isGroupCollapsed(g) ? '▶' : '▼') + '</span> <span class="agent-group-name">' + escapeHtml(g) + '</span> <span class="agent-group-count"></span>';
            header.title = g + '（點擊摺疊/展開）';
            // 顯示該組 agent 數量
            const groupCount = sortedAgents.filter(a => groupOf(a.name) === g).length;
            const countEl = header.querySelector('.agent-group-count');
            if (countEl) countEl.textContent = groupCount;
            header.addEventListener('click', function(ev) {
                ev.stopPropagation();
                const wrap = this.parentElement;
                const isCollapsed = wrap.classList.toggle('collapsed');
                collapsedGroups[g] = isCollapsed;
                saveGroupState();
                this.querySelector('.agent-group-arrow').textContent = isCollapsed ? '▶' : '▼';
                const body = wrap.querySelector('.agent-group-body');
                if (body) body.style.display = isCollapsed ? 'none' : '';
            });

            const body = document.createElement('div');
            body.className = 'agent-group-body';
            if (isGroupCollapsed(g) && !_q) body.style.display = 'none';

            groupWrap.appendChild(header);
            groupWrap.appendChild(body);
            container.appendChild(groupWrap);
            lastGroup = g;
        }
        const targetBody = groupWrap ? groupWrap.querySelector('.agent-group-body') : container;
        targetBody.appendChild(makeCard(agent));
    });

    // ★ idx 2026-10-14：搜尋無結果時的空狀態
    if (_q && !container.querySelector('.agent-item')) {
        const _e = document.createElement('div');
        _e.className = 'agent-empty';
        _e.textContent = '🔍 找不到符合的 Agent';
        container.appendChild(_e);
    }

    /** 建立單張名片（供「最近對話」與分組列表共用） */
    function makeCard(agent) {
        const state = agentStates[agent.name] || { isRunning: false, hasNewCompleted: false };
        const icon = agentIcons[agent.name] || '🌸';
        // ★ indexPage|2026-10-08|🔔與金色樣式改由「持久化未讀」驅動（單一真實來源）：刷新／重啟後仍在，點進該 agent 清除未讀時才熄滅
        const unreadMap = getUnreadMap();
        const hasUnread = !!unreadMap[agent.name];
        const hasNew = hasUnread;
        const statusMark = state.isRunning ? ':...' : (hasNew ? '🔔' : '');
        let classes = 'agent-item';
        if (hasUnread) classes += ' has-unread';
        if (currentAgent === agent.name) {
            classes += ' active';
        }
        if (state.isRunning) {
            classes += ' running';
        } else if (hasNew) {
            classes += ' has-new';
        }
        const div = document.createElement('div');
        div.className = classes;
        /* idx|實測：側欄 17 個 agent 全部 tabIndex=-1、無 role，鍵盤完全不能用|補 role=button + tabindex=0，鍵盤行為由列表容器的 keydown 轉成 click|20261022_2350(HK) */
        div.setAttribute('role', 'button');
        div.tabIndex = 0;
        const _unote = hasUnread ? getUnreadNote(agent.name) : '';
        const _ulbl = _unote || '未讀';
        div.title = agent.name + ':' + (state.isRunning ? ' (執行中)' : '') + (hasUnread ? (' (未讀' + (_unote ? '：' + _unote : '') + ')') : '') + escapeHtml(agent.post);
        let waTag = '';
        const unreadBadge = hasUnread
            ? '<span class="agent-unread-badge" data-unread-agent="' + escNoteHtml(agent.name) + '" title="' + escNoteHtml(_unote ? ('📝 便條：' + _unote) : '📭 未讀（點此填寫便條）') + '">' + escNoteHtml(_ulbl) + '</span>'
            : '';
        if (agent.name === 'ws客服') {
            waTag = ' <span id="waAutoTag" class="wa-auto-tag" title="wa_auto.py 執行狀態">⋯</span>';
        }
        div.innerHTML = `<div class="agent-icon">${icon}</div><span class="agent-name">${escapeHtml(agent.name)}</span>${waTag} <small class="agent-post" style="color:#888;font-size:0.7rem;">${escapeHtml(agent.post)}</small> ${unreadBadge}${statusMark}${state.isRunning ? '<span class="agent-wave"></span>' : ''}`;
        // 便條：點名片上的未讀/便條標籤 → 開啟便條輸入框（★ idx 2026-09-23）
        const _ubEl = div.querySelector('.agent-unread-badge');
        if (_ubEl) {
            _ubEl.addEventListener('click', function(ev) {
                ev.stopPropagation();
                ev.preventDefault();
                openUnreadNoteDialog(agent.name);
            });
        }
        // 內聯點擊監聽（★ 2026-10-08：點進該 agent 即清除未讀，後端同步）
        div.addEventListener('click', function() {
            try { mokAgentUseMark(agent.name); } catch (e) {}   // ★ idx 2026-10-14：⭐常用計數（localStorage）
            clearUnreadOnOpen(agent.name);
            if (currentAgent !== agent.name) {
                activateAgent(agent.name);
            }
        });
        return div;
    }

    // ----- ws客服：wa_auto.py 狀態標籤輪詢 -----
    if (document.getElementById('waAutoTag')) {
        updateWaAutoTag();
        if (!window._waAutoTimer) {
            window._waAutoTimer = setInterval(updateWaAutoTag, 10000);
        }
    }
}

// 更新 ws客服 名片上的 wa_auto.py 執行狀態標籤
async function updateWaAutoTag() {
    const tag = document.getElementById('waAutoTag');
    if (!tag) return;
    try {
        const res = await fetch('/api/wa_auto_status', { credentials: 'same-origin' });
        const data = await res.json();
        if (data.running) {
            tag.textContent = '🟢 wa_auto 運行中';
            tag.className = 'wa-auto-tag on';
            tag.title = 'wa_auto.py 正在執行' + (data.pid ? ' (PID ' + data.pid + ')' : '');
        } else {
            tag.textContent = '🔴 wa_auto 已停止';
            tag.className = 'wa-auto-tag off';
            tag.title = 'wa_auto.py 未在執行';
        }
    } catch (e) {
        tag.textContent = '⚪ 無法檢測';
        tag.className = 'wa-auto-tag';
        tag.title = '無法連線檢查 wa_auto.py';
    }
}
    

// 在 activateAgent 函數開頭增加對 headerDisplay 和 agentList 的檢查，避免因元素缺失導致異常：
function updatePageTitle(a){try{var n=String(a==null?"":a).trim();document.title=n?n+"房間":"詞元";}catch(e){}}
// ===== 防呆（2026-10-02 by mokagi說明）=====
// Cloudflare Access session 過期時 /api/models 會 302 轉往 cloudflareaccess.com（跨域），
// 跨域轉址無 CORS 標頭 → fetch 直接 reject；若此 reject 進入 Promise.all，會讓 activateAgent
// 整個中止、後面 UI 全不渲染 = 整個 web 卡死。safeFetch 讓單一 API 失效不拖垮整頁。
let __mokAuthExpiredShown = false;
function showAuthExpiredHint() {
    if (__mokAuthExpiredShown) return;
    __mokAuthExpiredShown = true;
    try {
        const bar = document.createElement("div");
        bar.id = "mok-auth-expired-bar";
        bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#b3261e;color:#fff;font-size:13px;line-height:1.5;padding:8px 12px;text-align:center;box-shadow:0 1px 6px rgba(0,0,0,.35);cursor:pointer";
        bar.textContent = "🔒 登入狀態可能已過期（Cloudflare Access），部分資料載入失敗。點此重新整理。";
        bar.addEventListener("click", function () { location.reload(); });
        document.body.appendChild(bar);
    } catch (e) {}
}
async function safeFetch(url, opts) {
    try {
        const r = await fetch(url, opts);
        if (r && r.redirected && /cloudflareaccess\.com/i.test(r.url || "")) showAuthExpiredHint();
        return r;
    } catch (e) {
        console.warn("[safeFetch] 請求失敗:", url, e);
        showAuthExpiredHint();
        return null;
    }
}
/* idx|主人要求：①按上一頁不再離開網站 ②房間可分享 ③訪客不再刷 403|新增 _mokWhoami()（一次性 whoami 快取）、_roomFromUrl()/_setRoomUrl()（?room= 同步；只有切房才 push，popstate 只 replace）|20261023_0030(HK) */
let _mokWhoamiP = null;
function _mokWhoami() {
    if (!_mokWhoamiP) {
        _mokWhoamiP = fetch('/api/whoami', { credentials: 'same-origin', cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : { _unknown: true }; })
            .then(function (j) { j = j || {}; return { logged_in: !!j.logged_in, is_admin: !!j.is_admin, unknown: !!j._unknown }; })
            .catch(function () { return { logged_in: false, is_admin: false, unknown: true }; });
    }
    return _mokWhoamiP;
}
function _roomFromUrl() {
    try { return new URLSearchParams(location.search).get('room') || ''; } catch (e) { return ''; }
}
let _roomUrlInited = false;
let _roomSkipPushOnce = false;
function _setRoomUrl(name, push) {
    try {
        var u = new URL(location.href);
        if (name) u.searchParams.set('room', name); else u.searchParams.delete('room');
        var next = u.pathname + u.search + u.hash;
        if (next === location.pathname + location.search + location.hash) { _roomUrlInited = true; _roomSkipPushOnce = false; return; }
        var doPush = !!push && _roomUrlInited && !_roomSkipPushOnce;
        (doPush ? history.pushState : history.replaceState).call(history, { room: name || '' }, '', next);
        _roomUrlInited = true;
        _roomSkipPushOnce = false;
    } catch (e) {}
}
window.addEventListener('popstate', function () {
    var r = _roomFromUrl();
    if (!r) { if (currentAgent) _setRoomUrl(currentAgent, false); return; }
    if (r === currentAgent) return;
    _roomSkipPushOnce = true;
    setTimeout(function () { _roomSkipPushOnce = false; }, 5000);
    if (typeof activateAgent === 'function') activateAgent(r);
});

async function activateAgent(agentName) {
    // [indexPage|連續對話不跨房|主人指示：連續對話只在當前房間有效，轉侍女即停止（不自動在新房重開）|20261116_0137(HK)]
    try { if (LIVE.on && agentName !== currentAgent) _liveStop('切換侍女'); } catch (e) {}
    await ensureMokIdentity();   // 🔧 未登入者：先取得後端頒發身分，歷史才拿得到

    const headerDisplay = document.getElementById('agentHeaderDisplay');
    if (!headerDisplay) {
        console.error('agentHeaderDisplay 元素不存在');
        return;
    }

    // ===== 在切換前，儲存當前 Agent 的編輯狀態 =====
    if (currentAgent) {
        const path = window.currentFilePath || '';
        const name = document.getElementById('current-filename')?.textContent || '';
        const content = getEditorContent();
        saveEditorState(path, name, content);
    }



// 臨時顯示 Agent 名稱（即使後續請求失敗也能看到）
const agentInfo = agentList.find(a => a.name === agentName);
const tempIcon = agentInfo ? (agentIcons[agentName] || '🌸') : '🌸';
const tempPost = agentInfo ? (agentPosts[agentName] || '') : '';
if (headerDisplay) {
    headerDisplay.innerHTML = `${escapeHtml(tempIcon)} · <span id="currentAgentName">${escapeHtml(agentName)}</span> <small style="color:#888;font-size:0.8rem;">${escapeHtml(tempPost)}</small>`;
}


    
    // 從 agentList 中獲取實際的 file 路徑（後端返回的）
    //const agentInfo = agentList.find(a => a.name === agentName);
    updatePageTitle(agentName);
    const fileName = agentInfo ? agentInfo.file : ('.' + agentName);
    window.currentAgentFile = `.mok/agent/${agentName}/${fileName}`;   // 保存當前 Agent 的 .agent 檔案路徑
    /* idx|_anon_login_guard 對匿名回 403：先取一次 whoami（快取）決定是否值得發請求；登入者行為完全不變|20261023_0030(HK) */
    const _whoami = await _mokWhoami();
    try {
        // ===== 先切換 Agent 配置，確保後續請求獲取到最新配置 =====
        /* 稚 2026-10-21：切換 agent 設定屬「寫入型」動作，訪客與方案外 agent 會被
           API 權限閘回 403（方案白名單）。此處原本把 403 當致命錯誤往上拋，
           導致訪客整個房間載入中斷、只剩「❌ 加載失敗，請刷新頁面」。
           改為容錯：取不到設定就沿用預設繼續載入房間，僅記錄警告。
           成功（status=ok）路徑與登入會員行為完全不變。 */
        if (_whoami.logged_in || _whoami.unknown) try {   /* idx|匿名（_anon_login_guard 必 403）不再發；登入會員／admin 照舊|20261023_0030(HK) */
            const envRes = await fetch('/api/set_env', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ filename: fileName })
            });
            if (!envRes.ok) {
                console.warn(`[詞元] set_env 未獲准（${envRes.status}），沿用預設設定繼續載入房間`);
            } else {
                const envData = await envRes.json();
                if (envData && envData.status !== 'ok') {
                    console.warn('[詞元] set_env 返回錯誤，沿用預設設定：', envData.message || '未知錯誤');
                }
            }
        } catch (e) {
            console.warn('[詞元] set_env 例外，沿用預設設定繼續：', e);
        }

        // ===== 再並行獲取配置、模型列表和歷史消息 =====
        const [configRes, modelsRes, historyRes] = await Promise.all([
            safeFetch('/api/mok_config'),
            (_whoami.logged_in || _whoami.unknown) ? safeFetch('/api/models') : Promise.resolve(null),   /* idx|匿名必 403，登入者照舊|20261023_0030(HK) */
            safeFetch(`/api/chat_history?agent=${encodeURIComponent(agentName)}&limit=10&offset=0${_mokUidQuery()}`)
        ]);

        // 獲取配置數據
        let configData = {};
        try {
            if (configRes) configData = await configRes.json();
        } catch (e) {
            console.warn('獲取配置失敗:', e);
        }
        mokConfig = configData;
        try { const _cfgA = String((mokConfig && mokConfig.MOK_AGENT_NAME) || ''); window.MOK_cfgMatchesRoom = (!_cfgA) || (_cfgA === agentName); } catch (e) { window.MOK_cfgMatchesRoom = false; } agenticon = (window.MOK_cfgMatchesRoom && mokConfig.MOK_AGENT_ICON) ? mokConfig.MOK_AGENT_ICON : (agentIcons[agentName] || '🌸');

        // 獲取模型列表
        let modelsData = { models: [], current_index: 0 };
        try {
            if (modelsRes) modelsData = await modelsRes.json();
        } catch (e) {
            console.warn('獲取模型列表失敗:', e);
        }
        modelsList = modelsData.models || [];
        currentModelIndex = modelsData.current_index || 0;

        // 獲取歷史消息（用於 loadChatHistory）
        let historyData = { messages: [], has_more: false };
        try {
            if (historyRes) historyData = await historyRes.json();
        } catch (e) {
            console.warn('獲取歷史消息失敗:', e);
        }

        // ===== 所有請求成功，開始更新 UI =====
        currentAgent = agentName; try { if (currentTool === 'live' && window.renderLiveContent) renderLiveContent(); } catch (eMLS) {}
        try { if (typeof window.MOK_renderQuickQuestions === "function") { window.MOK_renderQuickQuestions(agentName); } else { var _qqT = 0; (function _qqWait(){ _qqT++; if (typeof window.MOK_renderQuickQuestions === "function") { window.MOK_renderQuickQuestions(agentName); } else if (_qqT < 20) { setTimeout(_qqWait, 150); } })(); } } catch (e) { console.warn("quickQuestions", e); }
        // 🔧 記住最後使用的 Agent，刷新後回到同一個 Agent（連同進行中的串流一起續流）
        try { localStorage.setItem('mokagi_last_agent', agentName); } catch (e) {}
        // 🔔 Live2D 桌面寵物：廣播 agent 切換事件（Open-LLM-VTuber/live2d-pet.js 監聽）
        try { window.dispatchEvent(new CustomEvent('agent_switched', { detail: { agent: agentName } })); } catch (e) {}
        // 🔧 修復對話污染：切換 Agent 時立即清除所有舊消息（外層游離 div + #message-list 內殘留），避免 A agent 輸出污染 B 對話
        document.querySelectorAll("#chatMessages > .message").forEach(function(_el) { _el.remove(); });
        const _msgList = document.getElementById("message-list");
        if (_msgList) _msgList.innerHTML = "";
        // 清除背景 agent 的 DOM 參考，防止其流式事件誤寫到已重建的畫面
        Object.keys(currentReplyDiv).forEach(function(k) { if (k !== agentName) { currentReplyDiv[k] = null; currentThinkDiv[k] = null; currentAssistantDiv[k] = null; } });
        clearRestartWarning();  // 切換 Agent 時清除重啟警告

        // 🔧 根據新侍女的運行狀態，更新輸入框顯示/隱藏
        const newAgentState = agentStates[agentName];
        if (newAgentState && newAgentState.isRunning) {
            showWorkingIndicator();
        } else {
            hideWorkingIndicator();
        }

        // 更新左側列表的圖示
        agentIcons[agentName] = agenticon;

        // 設置頭部顯示（直接使用外層的 headerDisplay，不再重複聲明）
        if (headerDisplay) {
            headerDisplay.innerHTML = `${escapeHtml(agenticon)} · <span id="currentAgentName">${escapeHtml(currentAgent)}</span> <small style="color:#888;font-size:0.8rem;">${escapeHtml(agentPosts[currentAgent])}</small>`;
        }

        // 更新浮動圓點的圖示
        const menuToggle = document.getElementById('menuToggle');
        if (menuToggle) {
            menuToggle.innerText = agenticon;
        }

        // 更新右側工具面板的 agent icon 按鈕
        const agentInfoBtn = document.getElementById('agentInfoBtn');
        if (agentInfoBtn) {
            agentInfoBtn.textContent = agenticon;
            agentInfoBtn.dataset.fb = String(agentName || '').slice(0, 2);   /* [indexPage|2026-11-25] 無圖示模式改顯示前兩字，唔會剩一粒空白掣 */
            if (window.MOK_refreshNoEmoji) window.MOK_refreshNoEmoji();
            agentInfoBtn.title = `查看 ${agentName} 的 Soul / Jobs / Logs`;
        }

        // 若當前面板是 agent 資訊，自動刷新
        if (currentTool === 'agent') {
            renderAgentInfo();
        }

        renderAgentList();
        // 20261022（mokagi說明）B案：優先用「這一間房自己」的開場白（/api/env_files 回傳），
        // 因為 /api/mok_config 是全站唯一一份且 admin only，會員／訪客一律拿不到 → 之前只剩低語。
        // 順序：本房自己的 start_msg → 舊路徑（房間相符的全站設定）→ 中性低語。
        const _ownStartMsg = (typeof agentStartMsgs !== 'undefined' && agentStartMsgs && agentStartMsgs[agentName]) ? String(agentStartMsgs[agentName]).trim() : '';
        agentStartMsg = _ownStartMsg ? _ownStartMsg : ((window.MOK_cfgMatchesRoom && mokConfig.MOK_start_msg) ? mokConfig.MOK_start_msg : '低語：您好～');

        // 更新 settings 面板（如果當前是 settings）
        if (currentTool === 'settings') {
            renderSettingsContent();
        }

        // ===== 使用並行獲取的歷史數據渲染聊天 =====
        // 直接使用 historyData 構建 allMessages
        const messages = historyData.messages || [];
        chatHistoryHasMore = historyData.has_more || false;
        chatHistoryOffset = 0;

        if (messages.length === 0) {
            // 無歷史，創建默認歡迎語並保存到服務器
            const defaultMsg = {
                role: 'assistant',
                content: `${agenticon} ${currentAgent}${agentStartMsg}`,
                thinkContent: null,
                timestamp: Date.now() / 1000
            };
            await saveChatMessageToServer(defaultMsg);
            allMessages = [defaultMsg];
        } else {
            // 反轉順序（後端返回的是新→舊，我們顯示需要舊→新）
            allMessages = messages.reverse().map(msg => ({
                id: msg.id,
                conv_id: msg.conv_id || null,
                role: msg.role,
                content: msg.content,
                thinkContent: msg.thinkContent,
                rounds: msg.rounds || null,
                model: msg.model || null,
                real_tokens: (typeof msg.real_tokens === "number" && msg.real_tokens > 0) ? msg.real_tokens : null,
                timestamp: msg.timestamp * 1000
            }));
        }

        // 渲染消息
        renderChatMessages(allMessages);

        autoScrollEnabled = true; /* 🔧20260922 切換 agent 後強制回到最新訊息，避免停在最舊訊息；fix: restore in-progress streaming state (thoughts/output) when switching back to a working agent */
        _restoreStreamState(currentAgent);

        // 🔧 頁面刷新/切換後：若該 agent 有進行中的串流，自動重連並重放（思考/工具/回答即時恢復）
        resumeActiveSessionForAgent(currentAgent);

        // 檢測未完成工作列表
        let foundPendingList = null;
        for (const msg of allMessages) {
            if (msg.role === 'assistant' && msg.content) {
                if (msg.content.includes('未完成的工作') && msg.content.includes('繼續碼')) {
                    foundPendingList = msg.content;
                }
            }
        }
        if (foundPendingList) {
            window.pendingWorkList = foundPendingList;
            document.getElementById('showPendingBtn').style.display = 'inline-block';
        } else {
            window.pendingWorkList = null;
            document.getElementById('showPendingBtn').style.display = 'none';
        }

        // 切換 Agent 後，載入該 Agent 的編輯狀態
        loadEditorState();

        // 其他原有邏輯...
        updateUnreadBtnState();
        updateHeaderBtnsLayout();

        if (agentStates[agentName]) {
            agentStates[agentName].hasNewCompleted = false;
            renderAgentList();
        }
        window.pendingWorkList = null;
        document.getElementById('showPendingBtn').style.display = 'none';

        /* idx|切房成功才寫網址；首次替換、之後新增，令上一頁回到上一間房而不是離開網站|20261023_0030(HK) */
        _setRoomUrl(agentName, true);

    } catch (err) {
        console.error('activateAgent 錯誤:', err);
        // 嘗試重新加載 Agent 列表
        // <-- 這行會造成無限遞迴！ await loadAgentList();
        // 如果仍無 Agent，顯示錯誤信息
        if (headerDisplay) {
            headerDisplay.textContent = '❌ 加載失敗，請刷新頁面';
        }
    }
}




    // 模型
    async function loadModels() {
        try {
            /* idx|匿名對 /api/models 必 403，先看 whoami 再決定發不發|20261023_0030(HK) */
            var _w0 = await _mokWhoami(); if (!_w0.logged_in && !_w0.unknown) return;
            const res = await safeFetch('/api/models');
            if (!res) return;  // 取不到（如登入過期）就直接放棄，避免 null.json() 丟錯
            const data = await res.json();
            modelsList = data.models;
            currentModelIndex = data.current_index;
            if (currentTool === 'settings') renderSettingsContent();
        } catch (err) { console.error(err); }
    }
    async function switchModel(index) {
        // [indexPage|連續對話不跨房|切模型＝換腦，同樣先關咪；否則 alert 與 3 秒 reload 期間仍收音|20261116_0137(HK)]
        try { if (typeof LIVE !== 'undefined' && LIVE.on) _liveStop('切換模型'); } catch (e) {}
        try {
            const res = await fetch('/api/set_model', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ index })
            });
            const data = await res.json();
            if (data.status === 'ok') {
                currentModelIndex = index;
                localStorage.setItem(`agent_model_${currentAgent}`, index);
                if (currentTool === 'settings') renderSettingsContent();
                // 顯示後端返回的完整消息（與 Telegram 版一致）
                alert(data.message);
                setTimeout(() => {
                    location.reload();
                }, 3000);
            } else {
                alert(`切換失敗: ${data.message || '未知錯誤'}`);
            }
        } catch (err) {
            console.error(err);
            alert('請求失敗，請檢查網絡或服務器狀態');
        }
    }




















































// ---- 輔助：純文本 + 摺疊（穩健版） ----
// ==== Markdown 渲染（by indexPage 2026-09-18）====
// 將 Markdown（標題/粗體/清單/表格/引言/程式碼）轉成 HTML 顯示。
// 安全性：先把 "<" 轉義再交給 marked(GFM)，避免夾帶原始 HTML 標籤；marked 未載入則退回純文字。
function renderMarkdownSafe(text) {
    if (text === null || text === undefined) return "";
    const src = String(text);
    if (src.length > 120000) {
        return escapeHtml(src).replace(/\n/g, "<br>");
    }
    if (typeof marked === "undefined" || !marked || typeof marked.parse !== "function") {
        return escapeHtml(src).replace(/\n/g, "<br>");
    }
    let html;
    try {
        html = marked.parse(src, { breaks: true, gfm: true });
    } catch (e) {
        return escapeHtml(src).replace(/\n/g, "<br>");
    }
    try {
        const temp = document.createElement("div");
        temp.innerHTML = html;
        // 安全性：移除可執行/危險的標籤與事件屬性（避免 LLM 輸出夾帶腳本）
        temp.querySelectorAll("script, style, iframe, object, embed, link, meta, form").forEach(function (n) { n.remove(); });
        temp.querySelectorAll("*").forEach(function (n) {
            Array.prototype.slice.call(n.attributes).forEach(function (a) {
                var an = a.name.toLowerCase();
                var av = String(a.value || "").replace(/\s/g, "").toLowerCase();
                if (an.indexOf("on") === 0 || av.indexOf("javascript:") === 0) { n.removeAttribute(a.name); }
            });
        });
        temp.querySelectorAll("table").forEach(function (tb) {
            var wrap = document.createElement("div");
            wrap.style.overflowX = "auto";
            wrap.style.maxWidth = "100%";
            tb.parentNode.insertBefore(wrap, tb);
            wrap.appendChild(tb);
        });
        temp.querySelectorAll("pre").forEach(function (pre) {
            if (pre.closest(".think-container")) return;
            var w = document.createElement("div");
            w.style.position = "relative";
            w.style.overflow = "visible";
            var btn = document.createElement("button");
            btn.textContent = "📋 複製";
            btn.className = "copy-btn";
            btn.style.cssText = "position:absolute;top:6px;right:6px;background:#4ec9b0;border:none;border-radius:6px;padding:8px 14px;font-size:0.9rem;cursor:pointer;opacity:0.9;z-index:3;touch-action:manipulation;";
            pre.parentNode.insertBefore(w, pre);
            w.appendChild(pre);
            w.appendChild(btn);
        });
        html = temp.innerHTML;
    } catch (e) {}
    return html;
}

function renderPlainTextWithFold(text) {
    if (!text) return '';

    // 🔧 2026-09-19：先做 CRLF 正規化，並放寬圍籬語言標記與多餘空白。
    // 後端訊息與臨時檔常帶 \r\n，舊正則用圍籬加換行判斷時會因 \r 失配，
    // 導致最長的程式碼整段沒被收進摺疊（直接攤在對話框裡）。
    text = String(text).replace(/\r\n?/g, '\n');

    // 將 fenced code block 與普通文字拆開處理，避免最後一輪的程式碼與自然語言被包成同一個 HTML 區塊，
    // 造成對話框被整段黑底覆蓋、渲染崩潰，或頁面失去互動。
    const parts = [];
    let lastIndex = 0;
    const codeRegex = (/```[ \t]*([\w+#.\-]*)[ \t]*\r?\n([\s\S]*?)```/g);
    let match;
    // 🛠 2026-09-19：純文字「工具輸出」自動摺疊（舊訊息把多輪工具結果直接貼進回覆文字，沒有圍籬，過去不會摺疊→一長牆）
    const TOOL_STRONG_RE = /^\s*(?:(?:✅|❌)\s*(?:命令執行成功|命令執行失敗|執行成功|執行失敗)|📦|<pre>|<\/pre>|#\s*={3,})/;
    const pushPlainText = (seg) => {
        if (!seg || !seg.trim()) return;
        const segLines = String(seg).split("\n");
        let strongHits = 0;
        for (let i = 0; i < segLines.length; i++) { if (TOOL_STRONG_RE.test(segLines[i])) strongHits++; }
        const isDump = (strongHits >= 2) && (seg.length > 800 || strongHits >= 8);
        if (isDump) {
            // 保留開頭的自然語言（工具輸出通常黏在後半），只把工具段收進摺疊
            let _first = 0;
            for (let i = 0; i < segLines.length; i++) { if (TOOL_STRONG_RE.test(segLines[i])) { _first = i; break; } }
            while (_first > 0 && !segLines[_first - 1].trim()) { _first--; }
            if (_first > 0) {
                const _head = segLines.slice(0, _first).join("\n");
                if (_head.trim()) parts.push("<div class=\"md-body\" style=\"white-space:normal; word-break:break-word;\">" + renderMarkdownSafe(_head) + "</div>");
            }
            const dumpLines = segLines.slice(_first);
            const dumpText = dumpLines.join("\n");
            let dumpHits = 0;
            for (let i = 0; i < dumpLines.length; i++) { if (TOOL_STRONG_RE.test(dumpLines[i])) dumpHits++; }
            const openAttr = (dumpLines.length > 40 || dumpText.length > 4000) ? "" : " open";
            parts.push("\n            <details" + openAttr + " style=\"margin:4px 0; border:1px solid #3e3e42; border-radius:8px; background:#18181b; overflow:hidden;\">\n                <summary style=\"cursor:pointer; color:#e0a800; font-weight:bold; padding:6px 12px; user-select:none; background:#252526;\">📦 工具輸出（" + dumpHits + " 段／" + dumpLines.length + " 行）" + foldPreviewSuffix(dumpText) + "（點擊展開／收合）</summary>\n                <div style=\"padding:8px 12px; max-height:60vh; overflow:auto;\"><div class=\"md-body\" style=\"white-space:normal; word-break:break-word;\">" + renderMarkdownSafe(dumpText) + "</div></div>\n            </details>");
        } else {
            parts.push("<div class=\"md-body\" style=\"white-space:normal; word-break:break-word;\">" + renderMarkdownSafe(seg) + "</div>");
        }
    };

    // 🔧 統一的碼區塊外框：長碼（超過 15 行）預設收起，短碼維持展開
    const buildCodeFold = (lang, codeText) => {
        const langLabel = lang ? ` (${escapeHtml(lang)})` : '';
        const raw = String(codeText || '').replace(/\n+$/, '');
        const code = escapeHtml(raw);
        const lineCount = raw ? raw.split('\n').length : 0;
        const openAttr = lineCount > 15 ? '' : ' open';
        return `
            <details${openAttr} style="margin:4px 0; border:1px solid #3e3e42; border-radius:8px; background:#1e1e1e; overflow:hidden;">
                <summary style="cursor:pointer; color:#4ec9b0; font-weight:bold; padding:6px 12px; user-select:none;">📄 程式碼${langLabel} ${lineCount} 行${foldPreviewSuffix(raw)}（點擊展開／收合）</summary>
                <pre style="margin:0; padding:8px 12px 12px; background:#1a1a1a; overflow-x:auto; white-space:pre-wrap; word-break:break-all; font-family:'Cascadia Code','JetBrains Mono',monospace; font-size:0.82rem; line-height:1.5;"><code>${code}</code></pre>
            </details>
        `;
    };

    while ((match = codeRegex.exec(text)) !== null) {
        const before = text.slice(lastIndex, match.index);
        if (before.trim()) {
            pushPlainText(before);
        }
        parts.push(buildCodeFold(match[1], match[2]));
        lastIndex = match.index + match[0].length;
    }

    let tail = text.slice(lastIndex);
    // 🔧 未收尾的圍籬（串流中被截斷、或長碼忘了補結尾）一樣收進摺疊，不要整段裸露
    const openFence = tail.match(/(?:^|\n)```[ \t]*([\w+#.\-]*)[ \t]*\r?\n/);
    if (openFence && typeof openFence.index === 'number') {
        const beforeUnclosed = tail.slice(0, openFence.index);
        if (beforeUnclosed.trim()) {
            pushPlainText(beforeUnclosed);
        }
        parts.push(buildCodeFold(openFence[1], tail.slice(openFence.index + openFence[0].length)));
        tail = '';
    }
    if (tail.trim()) {
        pushPlainText(tail);
    }

    return `<div style="margin:4px 0; white-space:normal; word-break:break-word;">${parts.join('')}</div>`;
}






















async function loadChatHistoryFromServer() {
    await ensureMokIdentity();   // 🔧 未登入者：等身分就緒再讀歷史
    chatHistoryOffset = 0;
    chatHistoryHasMore = true;
    try {
        const res = await fetch(`/api/chat_history?agent=${encodeURIComponent(currentAgent)}&limit=${CHAT_HISTORY_PAGE_SIZE}&offset=0${_mokUidQuery()}`);
        const data = await res.json();
        let messages = data.messages || [];
        chatHistoryHasMore = data.has_more || false;
        if (messages.length === 0) {
            // 無歷史，創建默認歡迎語並保存到服務器
            const defaultMsg = {
                role: 'assistant',
                content: `${agenticon} ${currentAgent}${agentStartMsg}`,
                thinkContent: null,
                timestamp: Date.now() / 1000
            };
            await saveChatMessageToServer(defaultMsg);
            return [defaultMsg];
        }
        // 反轉順序（後端返回的是新→舊，我們顯示需要舊→新）
        return messages.reverse().map(msg => ({
            id: msg.id,
            conv_id: msg.conv_id || null,   // 如果沒有 conv_id 則設為 null
            role: msg.role,
            content: msg.content,
            thinkContent: msg.thinkContent,
            rounds: msg.rounds || null,
            model: msg.model || null,
            real_tokens: (typeof msg.real_tokens === "number" && msg.real_tokens > 0) ? msg.real_tokens : null,
            timestamp: msg.timestamp * 1000
        }));
    } catch (err) {
        console.error('加載歷史失敗', err);
        return [{
            role: 'assistant',
            content: `${agenticon} ${currentAgent}${agentStartMsg}`,
            thinkContent: null,
            timestamp: Date.now()
        }];
    }
}




// 加載聊天曆史（主入口）
async function loadChatHistory() {
    allMessages = await loadChatHistoryFromServer();
    renderChatMessages(allMessages);
    
    // 檢測未完成工作列表
    let foundPendingList = null;
    for (const msg of allMessages) {
        if (msg.role === 'assistant' && msg.content) {
            if (msg.content.includes('未完成的工作') && msg.content.includes('繼續碼')) {
                foundPendingList = msg.content;
            }
        }
    }
    if (foundPendingList) {
        window.pendingWorkList = foundPendingList;
        document.getElementById('showPendingBtn').style.display = 'inline-block';
    } else {
        window.pendingWorkList = null;
        document.getElementById('showPendingBtn').style.display = 'none';
    }
}




function _mokTsToSec(ts){const n=Number(ts);if(!isFinite(n)||n<=0)return Date.now()/1000;return n>1e11?n/1000:n;} /* 修2026-09-27：重複/1000 → 毫秒才除，已是秒則原樣 */ async function saveChatMessageToServer(msg) {
    try {
        await fetch('/api/chat_history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                agent: msg.agent || currentAgent,
                role: msg.role,
                content: msg.content,
                thinkContent: msg.thinkContent || null,
                conv_id: msg.conv_id || null,
                user_id: _mokUidNow(),
                timestamp: _mokTsToSec(msg.timestamp)
            })
        });
    } catch (err) {
        console.error('保存消息失敗', err);
    }
}

async function clearChatHistoryOnServer() {
    try {
        await fetch(`/api/chat_history?agent=${encodeURIComponent(currentAgent)}${_mokUidQuery()}`, { method: 'DELETE' });
    } catch (err) {
        console.error('清除歷史失敗', err);
    }
}


// 刪除原有的 getChatStorageKey、loadChatHistory（基於localStorage）、saveChatMessage 等

// 新的 loadChatHistory (異步)
async function loadMoreChatHistory() {
    if (!chatHistoryHasMore || loadingMore) return [];
    await ensureMokIdentity();   // 🔧 未登入者：等身分就緒再翻頁
    loadingMore = true;
    chatHistoryOffset += CHAT_HISTORY_PAGE_SIZE;
    try {
        const res = await fetch(`/api/chat_history?agent=${encodeURIComponent(currentAgent)}&limit=${CHAT_HISTORY_PAGE_SIZE}&offset=${chatHistoryOffset}${_mokUidQuery()}`);
        const data = await res.json();
        chatHistoryHasMore = data.has_more || false;
        const newMessages = (data.messages || []).reverse().map(msg => ({
            id: msg.id,
            conv_id: msg.conv_id || null,
            role: msg.role,
            content: msg.content,
            thinkContent: msg.thinkContent,
            rounds: msg.rounds || null,
            model: msg.model || null,
            real_tokens: (typeof msg.real_tokens === "number" && msg.real_tokens > 0) ? msg.real_tokens : null,
            timestamp: msg.timestamp * 1000
        }));
        // 將更舊的消息插入到最前面
        allMessages = newMessages.concat(allMessages);
        renderChatMessages(allMessages);
        return newMessages;
    } catch (err) {
        console.error('加載更多歷史失敗', err);
        chatHistoryOffset -= CHAT_HISTORY_PAGE_SIZE;
        return [];
    } finally {
        loadingMore = false;
    }
}

// Fix: restore in-progress streaming state (thoughts/output) when switching back to a working agent
function _restoreStreamState(agent) {
    if (!agent || agent !== currentAgent) return;
    const hasThink = (accumulatedThink[agent] || '') !== '';
    const hasReply = (accumulatedReply[agent] || '') !== '';
    const hasRounds = !!(rounds[agent] && rounds[agent].length);
    // 去重(20260907 第1點): agent 仍在串流(未 done)而對話最尾係一條 assistant bubble(history 已畫咗進行中回合)時，先移除佢，
    // 等 _renderRoundBlocks 只畫一個 live bubble → 根治「最尾一條回覆重複一次（歷史版+續流版）」
    try { var _ml = document.getElementById('message-list') || document.getElementById('chatMessages'); if (_ml && !streamFinished[agent] && (hasThink || hasReply || hasRounds)) { var _cs = _ml.children; if (_cs.length) { var _le = _cs[_cs.length - 1]; if (_le.classList && _le.classList.contains('message') && _le.classList.contains('assistant')) { _le.remove(); } } } } catch (e) {}
    if (!hasThink && !hasReply && !hasRounds) {
        // 方案B(20260904)：底部 #stream-container 已整組收掉，此處無需清理
        return;
    }
    _renderRoundBlocks(agent);
    // 方案B(20260904)：底部 #stream-container 即時面板已整組收掉，還原內容直接由輪次區塊呈現
    const cm = document.getElementById('chatMessages');
    if (cm) cm.scrollTop = cm.scrollHeight;
}

// 🔧 頁面刷新/切換後，自動恢復該 agent 進行中的串流（重放已發生的思考/工具/回答並繼續實時接收）
async function resumeActiveSessionForAgent(agent) {
    if (!agent) return false;
    // 🔧 防重連風暴：同一 agent 已有一條續流連線時不再重複開（避免「不停刷新」）
    if (_activeEventSources[agent]) return true;
    try {
        const _uidQ = _mokUidNow();
        const res = await fetch(`/api/chat/active?agent=${encodeURIComponent(agent)}&user_id=${encodeURIComponent(_uidQ)}`, { cache: 'no-store' });
        if (!res.ok) return false;
        const data = await res.json();
        if (!data.ok || !data.sessions || data.sessions.length === 0) return false;
        // 取緩衝事件數最多（進度最新）的 session
        const s = data.sessions[data.sessions.length - 1];
        console.log(`[resume] agent=${agent} 恢復 session=${s.session_id} buffered=${s.buffered}`);
        // 🔧 續流優化 v2：以 server 聚合快照一鍵重建目前進度，不再從第一輪逐筆重放
        const _st = (s && s.state) || null;
        streamFinished[agent] = false;
        if (_st && Array.isArray(_st.rounds) && _st.rounds.length) {
            rounds[agent] = _st.rounds.map(function (r) {
                return {
                    think: (r && r.think) || '',
                    tool_calls: (r && Array.isArray(r.tool_calls)) ? r.tool_calls : [],
                    tool_results: (r && Array.isArray(r.tool_results)) ? r.tool_results : [],
                    reply: (r && r.reply) || '',
                    iteration: (r && r.iteration) || 0,
                    semantic: (r && r.semantic) || '',
                    experience: (r && r.experience) || '',
                    tool_process: (r && r.tool_process) || '',
                    media: (r && Array.isArray(r.media)) ? r.media : []
                };
            });
        } else {
            rounds[agent] = [];
        }
        currentRoundIdx[agent] = (rounds[agent] && rounds[agent].length) ? rounds[agent].length - 1 : -1;
        accumulatedThink[agent] = (_st && _st.think) || '';
        accumulatedReply[agent] = (_st && _st.reply) || '';
        streamGen[agent] = (streamGen[agent] || 0) + 1;
        currentThinkDiv[agent] = null;
        currentReplyDiv[agent] = null;
        currentAssistantDiv[agent] = null;
        if (agentStates[agent]) agentStates[agent].isRunning = true;
        if (agent === currentAgent) showWorkingIndicator();
        // 🔧 續流：不再整段清空聊天區（避免刷新瞬間全黑/卡死/無法切侍女），
        // 只移除最後一則 user 之後的本回合暫存泡泡（DB 會隨回合逐步寫入），保留先前回合歷史；
        // 本回合內容改由下方 EventSource 重放增量重建（批次、不阻塞主執行緒）。
        try {
            const listEl = document.getElementById('message-list') || document.getElementById('chatMessages');
            if (listEl) {
                const allUsers = listEl.querySelectorAll('.message.user');
                const lastUser = allUsers[allUsers.length - 1];
                if (lastUser) {
                    let n = lastUser.nextSibling;
                    while (n) { const nn = n.nextSibling; n.remove(); n = nn; }
                }
                listEl.scrollTop = listEl.scrollHeight;
            }
        } catch (e) {
            console.warn('[resume] 清理暫存泡泡失敗', e);
        }
        // 🔧 以聚合快照一次性重建目前進度 UI（避免從第一輪重放、一筆筆重建 DOM → 卡）
        const _resumeAfter = (_st && typeof _st.n === 'number') ? _st.n : 0;
        _restoreStreamState(agent);
        _sseSessionByAgent[agent] = s.session_id;
        _sseAppliedCount[s.session_id] = _resumeAfter;   // 🔧A：聚合快照已含 buf[:n]，游標直接對齊
        _resumeViaEventSource(agent, s.session_id, 0, _resumeAfter);
        return true;
    } catch (e) {
        console.warn('[resume] 查詢進行中 session 失敗:', e);
        return false;
    }
}

// renderChatMessages 保持不變（但注意 msg.timestamp 現在是毫秒）
// ---- 渲染聊天消息（純文本摺疊版） ----
function _foldLegacyToolDump(raw) {
    if (!raw || typeof raw !== "string") return null;
    var s = String(raw);
    var headRe = /(?:^|\n)\s*(✅\s*命令執行成功|✅\s*執行成功|❌\s*命令執行失敗|❌\s*[^\n]*(?:拒絕執行|風險過高|失敗)|<pre>|&lt;pre&gt;)/;
    var jsonRe = /(?:^|\n)\s*\{[\s\S]*?"(?:success|error|ok)"\s*:/;
    if (!headRe.test(s) && !jsonRe.test(s)) return null;
    // 🛠 2026-09-19：只有「工具輸出為主」才整段摺疊，避免把含少量工具字樣的自然語言回覆整段藏起
    var _ls = s.split("\n");
    var _hits = 0;
    var _markRe = /^\s*(?:(?:✅|❌)\s*(?:命令執行成功|命令執行失敗|執行成功|執行失敗)|📦|<pre>|&lt;pre&gt;)/;
    for (var _i = 0; _i < _ls.length; _i++) { if (_markRe.test(_ls[_i])) _hits++; }
    if (_hits < 2) return null;
    var cleaned = s.replace(/&lt;\/?pre&gt;/gi, "").replace(/<\/?pre>/gi, "");
    var body = escapeHtml(cleaned).replace(/\n/g, "<br>");
    return "<details style=\"margin:6px 0;border:1px solid #3e3e42;border-radius:8px;overflow:hidden;background:#18181b;\">"
        + "<summary style=\"cursor:pointer;user-select:none;background:#252526;padding:5px 10px;font-size:0.85rem;color:#e0a800;\">📦 工具輸出" + foldPreviewSuffix(cleaned) + "（點擊展開 / 摺疊）</summary>"
        + "<div style=\"padding:8px 10px;font-size:0.85rem;color:#c9c9ce;line-height:1.5;white-space:pre-wrap;word-break:break-word;max-height:55vh;overflow:auto;\">" + body + "</div>"
        + "</details>";
}
// 🔧 方案1：舊格式 / 純文字 assistant 訊息「工具輸出自動摺疊」（見 _foldLegacyToolDump）
// 🔧 20260927 修復（owner: indexPage）：訊息操作按鈕改「集中綁定 + 自動重綁守衛」
// 病根：done 事件用 meta.innerHTML = meta.innerHTML.replace(...) 改寫節點時，innerHTML 會整段重新解析，
//       把 [ID:] / [MID:] / 👍 / 🔖 按鈕換成全新節點，先前綁好的事件監聽器全部消失
//       → 按鈕看起來一模一樣、實際點不到，要切走侍女再回來（重跑 renderChatMessages）才恢復。
function bindMessageActionButtons() {
    document.querySelectorAll('.copy-msg-btn').forEach(function (btn) {
        btn.removeEventListener('click', copyMsgHandler);
        btn.addEventListener('click', copyMsgHandler);
    });
    document.querySelectorAll('.quote-id-btn').forEach(function (btn) {
        btn.removeEventListener('click', quoteIdClickHandler);
        btn.addEventListener('click', quoteIdClickHandler);
    });
    document.querySelectorAll('.quote-mid-btn').forEach(function (btn) {
        btn.removeEventListener('click', quoteMidClickHandler);
        btn.addEventListener('click', quoteMidClickHandler);
    });
    document.querySelectorAll('.like-msg-btn').forEach(function (btn) {
        btn.removeEventListener('click', likeMsgHandler);
        btn.addEventListener('click', likeMsgHandler);
        btn.removeEventListener('contextmenu', likeMsgContextHandler);
        btn.addEventListener('contextmenu', likeMsgContextHandler);
        btn.removeEventListener('pointerdown', _fbPressStart);
        btn.addEventListener('pointerdown', _fbPressStart);
        btn.removeEventListener('pointerup', _fbPressEnd);
        btn.addEventListener('pointerup', _fbPressEnd);
        btn.removeEventListener('pointercancel', _fbPressEnd);
        btn.addEventListener('pointercancel', _fbPressEnd);
    });
    _fbApplyAll();
    _fbScheduleSync();
    document.querySelectorAll('.bookmark-msg-btn').forEach(function (btn) {
        btn.removeEventListener('click', bookmarkMsgHandler);
        btn.addEventListener('click', bookmarkMsgHandler);
    });
    installMessageBindingGuard();
}

// 🔧 20260927：訊息區若有「含操作按鈕的元素」被任何程式碼重建（innerHTML 改寫／輪次重建…），
// 60ms 後自動重新綁定；串流期間只追加純文字節點，不會觸發，故不影響效能。
function installMessageBindingGuard() {
    if (window.__mokMsgBindGuardInstalled) return;
    var host = document.getElementById('chatMessages') || document.body;
    if (!host) return;
    window.__mokMsgBindGuardInstalled = true;
    var timer = null;
    try {
        new MutationObserver(function (muts) {
            var need = false;
            for (var i = 0; i < muts.length && !need; i++) {
                var added = muts[i].addedNodes;
                for (var j = 0; j < added.length; j++) {
                    var n = added[j];
                    if (n.nodeType === 1 && n.querySelector && n.querySelector('.quote-id-btn, .quote-mid-btn, .copy-msg-btn, .like-msg-btn, .bookmark-msg-btn')) {
                        need = true; break;
                    }
                }
            }
            if (!need) return;
            clearTimeout(timer);
            timer = setTimeout(function () { try { bindMessageActionButtons(); } catch (e) {} }, 60);
        }).observe(host, { childList: true, subtree: true });
    } catch (e) {}
}

// 🔧 20260927：更新 meta 內的 [ID:xxx] —— 只改文字節點與 data 屬性，絕不動 innerHTML，
// 所以不會重建按鈕節點、不會洗掉監聽器，也不會誤改 title 裡的 [ID:] 說明文字。
function _setMetaConvId(metaEl, convId, addIfMissing) {
    if (!metaEl || !convId) return;
    var label = '[ID:' + convId + ']';
    var qb = metaEl.querySelector('.quote-id-btn');
    if (qb) {
        qb.setAttribute('data-conv-id', String(convId));
        if (/\[ID:[^\]]*\]/.test(qb.textContent)) qb.textContent = qb.textContent.replace(/\[ID:[^\]]*\]/, label);
        else qb.textContent = label;
    }
    var hit = false;
    var walker = document.createTreeWalker(metaEl, NodeFilter.SHOW_TEXT, null);
    var tn;
    while ((tn = walker.nextNode())) {
        if (qb && qb.contains(tn)) continue;
        if (/\[ID:[^\]]*\]/.test(tn.nodeValue)) { tn.nodeValue = tn.nodeValue.replace(/\[ID:[^\]]*\]/, label); hit = true; }
    }
    if (!hit && !qb && addIfMissing) metaEl.insertBefore(document.createTextNode(label + ' '), metaEl.firstChild);
}


// 🔧 20261016（indexPage）：訊息 meta 共用建構器 ——「歷史訊息」與「即時串流完成(done)」共用同一份內容規格。
// 緣由：串流結束時原本只把 meta 寫成純文字 '[ID:?] 侍女 · 時間'，完整的 📋 🧠 模型 [ID] 💰 👍 🔖
// 要 F5 或切換侍女（=重讀歷史）才長出來。現改為 done 當下就用同一建構器重畫 → 立即顯示、內容一致。
// 設計：欄位全部由呼叫方傳入（含「這一則實際使用的模型名」），不讀全域狀態 → 歷史回放與即時顯示不會分歧。
function buildMessageMetaHtml(opt) {
    opt = opt || {};
    var S = function (v) { return String(v === undefined || v === null ? '' : v); };
    var esc = (typeof escapeHtml === 'function') ? escapeHtml : function (x) { return S(x); };
    var convId = (opt.convId === undefined || opt.convId === null || opt.convId === '') ? '?' : opt.convId;
    var msgId = (opt.msgId === undefined || opt.msgId === null || opt.msgId === '') ? '?' : opt.msgId;
    var price = (typeof MokAgi_Token_Price_HK === 'number' && MokAgi_Token_Price_HK) ? MokAgi_Token_Price_HK : 0;
    var cost = (opt.estimatedCost === undefined || opt.estimatedCost === null) ? '0.000000' : opt.estimatedCost;
    var toks = (opt.estimatedTokens === undefined || opt.estimatedTokens === null) ? 0 : opt.estimatedTokens;
    var copyAttr = S(opt.copyText).replace(/"/g, '&quot;');
    var boxStyle = 'background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; cursor:pointer; font-size:inherit; padding:0 4px;';
    var plainStyle = 'background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;';
    return '<button class="copy-msg-btn" data-msg="' + copyAttr + '" style="' + plainStyle + '" title="複製訊息">📋</button> '
        + '🧠 : ' + _mokModelBadgeHtml(opt.copyText, opt.modelName) + ' '
        + '<button class="quote-id-btn" data-conv-id="' + esc(S(convId)) + '" data-msg-id="' + esc(S(msgId)) + '" style="' + boxStyle + '" title="引用對話：點擊＝插入 [ID:] 上下文（可連點累積多條）；Shift+點擊＝精準錨點 [MID:]；Ctrl/Alt+點擊＝複製">[ID:' + esc(S(convId)) + ']</button> '
        + esc(S(opt.agentName)) + ' · ' + esc(S(opt.timeText || new Date().toLocaleString())) + ' · '
        + '<button style="' + boxStyle + '" onclick="renderTokenStats()" title="HK$' + (price * 1000000) + ' 每百萬 詞元 · MOKAGI">~💰$' + S(cost) + '/' + S(toks) + '🧮~</button> '
        + '<button class="like-msg-btn" style="' + plainStyle + '" title="贊好">👍</button> '
        + '<button class="bookmark-msg-btn" data-conv-id="' + esc(S(convId)) + '" style="' + plainStyle + '" title="加入書籤">🔖</button>';
}

// 🔧 20261016（indexPage）：取「這一則回覆實際使用的模型名」——優先讀回覆內文的 🧠 標記（真實），
// 讀不到才退回目前選單選中的模型（沿舊行為），避免歷史訊息被一律標成當前模型。
// ★ idx|2026-11-07 16:45(HK)|回覆模型名防污染|model 欄曾被舊 bug 寫入 HTML/JS 模板字串，
//   直接顯示會在 footer 爆出一大段程式碼。改為只接受「像模型名」的字串，否則往內文 🧠 標記找，
//   再找不到才顯示「未知（舊訊息）」——寧可誠實留白，不可顯示錯的模型。
var _MOK_MODEL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]*(?: [A-Za-z0-9._:\/-]+)*$/;
function _mokCleanModelName(n) {
    n = String(n === null || n === undefined ? '' : n).trim();
    return _MOK_MODEL_NAME_RE.test(n) ? n : '';
}
function _mokMsgModelName(text, knownModel) {
    var _fb = _mokFallbackInfo(text); if (_fb) return _fb.short + ' ⚠️包底';   /* idx|2026-11-21 19:10(HK)|包底時以實際模型為準，設定值不可冒充 */ var known = _mokCleanModelName(knownModel);
    if (known) return known;
    var m = String(text || '').match(/🧠\s*:\s*[^\n\r]+/g);
    if (m && m.length) {
        var last = _mokCleanModelName(m[m.length - 1].replace(/^🧠\s*:\s*/, ''));
        if (last) return last;
    }
    return '未知（舊訊息）';
}
/* idx|2026-11-21 19:10(HK)|回覆徽章要顯示真正產出這句的模型|
   主模型失敗時 core 會臨時改用包底模型，並在回覆尾附一行
   〔包底模式：<包底模型>｜主模型失敗（<原因>）｜下一輪仍會先用預設模型〕。
   舊版徽章只讀設定值／DB model 欄，於是畫面寫 deepseek、實際卻是 nemotron 產出——顯示與事實不符。
   改法：以回覆內文那段標註為準（由產出方寫入，最可信），徽章顯示包底模型並標 ⚠️包底，
   hover 交代完整模型名與失敗原因；內文沒有標註時，行為與舊版完全一致。 */
var _MOK_FB_NOTICE_RE = /〔包底模式：([^｜\n]+)｜([^｜\n]*)｜/;
function _mokFallbackInfo(text) {
    var m = String(text === null || text === undefined ? '' : text).match(_MOK_FB_NOTICE_RE);
    if (!m) return null;
    var full = String(m[1] || '').trim();
    if (!full) return null;
    var reason = String(m[2] || '').trim().replace(/^主模型失敗（/, '').replace(/）$/, '');
    return { full: full, short: full.replace(/^(openrouter|ollama|deepseek|openai|google|anthropic|azure):/i, '').split('/').pop(), reason: reason };
}
function _mokModelBadgeHtml(text, knownModel) {
    /* idx|2026-11-21 19:20(HK)|本機轉義，不依賴全域：實測 escapeHtml 只存在於另一函式作用域（2351 行），全域 typeof 為 undefined，
       舊寫法會靜靜退回「完全不轉義」，而本函式的輸入是回覆內文（可被上游內容影響）→ 必須自帶轉義 */
    var escFn = function (x) {
        return String(x === null || x === undefined ? '' : x)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    var fb = _mokFallbackInfo(text);
    if (!fb) return escFn(_mokMsgModelName(text, knownModel));
    var recorded = _mokCleanModelName(knownModel);
    var tip = '本回覆實際由包底模型產出：' + fb.full
        + (fb.reason ? '\n主模型失敗：' + fb.reason : '')
        + (recorded ? '\n原記錄模型：' + recorded + '（非本回覆實際使用者）' : '')
        + '\n包底只用於本次請求，不寫入設定，下一輪仍會先試預設模型';
    return '<span style="color:#e0b341;cursor:help" title="' + escFn(tip) + '">' + escFn(fb.short) + ' ⚠️包底</span>';
}
function _mokCurrentModelName() {
    try { return (modelsList[currentModelIndex] && modelsList[currentModelIndex].name) || '模型名'; } catch (e) { return '模型名'; }
}

/* idx|實測發現：所有歷史訊息都顯示 1/21/1970 —— 後端 timestamp 是「秒」(time.time())，前端當毫秒用|新增 fmtTs()：秒／毫秒／ISO 字串一律換算為本地時間，訊息時間全改走此函式|20261022_2345(HK) */
function fmtTs(t) {
    if (t === null || t === undefined || t === '') return '—';
    var n = Number(t);
    if (!isFinite(n)) n = Date.parse(t);
    else if (n < 1e12) n = n * 1000;   // 秒 → 毫秒（1e12 約 2001-09，秒級時間遠低於此）
    return isFinite(n) ? new Date(n).toLocaleString() : '—';
}
function renderChatMessages(messages) { chatMessagesDiv = document.getElementById('chatMessages') || chatMessagesDiv; /* 🔧20260922修復：不可把 chatMessagesDiv 指向 #message-list，否則切換 agent 後 scrollToBottom 與滾動按鈕狀態全算錯 → 畫面停在最舊訊息、按鈕不顯示 */
    const listEl = document.getElementById('message-list') || document.getElementById('chatMessages');
    if (!listEl) return;
    listEl.innerHTML = '';
    let seqNum = 0;

    // ===== 智能代碼檢測與摺疊（內部輔助函數）=====
    function isCodeMessage(text) {
        if (!text || typeof text !== 'string') return false;
        const codePatterns = [
            /def\s+\w+\s*\([^)]*\)\s*:/,
            /class\s+\w+/,
            /import\s+\w+/,
            /from\s+\w+\s+import/,
            /tool_calls\s*:/,
            /"function"\s*:/,
            /"arguments"\s*:/,
            /"name"\s*:\s*"admin_/,
            /\/home\/ubuntu\/\.mok\//,
            /\/ubuntu\/\.mok\//,
            /grep\s+-rn/,
            /admin_exec/,
            /admin_read_file/,
            /```\w*/,
            /\bfunction\s*\(/,
            /=>\s*{/,
            /<[a-z][\s\S]*>/i,
            /\\"args\\":/,
        ];
        for (const pattern of codePatterns) {
            if (pattern.test(text)) return true;
        }
        if (text.includes('{') && text.includes('}') && text.length > 120) {
            return true;
        }
        const lines = text.split('\n');
        let indentCount = 0;
        for (const line of lines) {
            if (/^\s{4,}/.test(line)) indentCount++;
            if (indentCount > 2) return true;
        }
        return false;
    }

    function wrapWithFold(text, label = '📄 程式碼') {
        if (!text) return '';
        if (text.includes('code-fold-details')) return text;
        if (!isCodeMessage(text)) return text;
        const escaped = escapeHtml(text);
        const withBr = escaped.replace(/\n/g, '<br>');
        const contentHtml = `<div style="padding:8px 12px; overflow-x:auto; white-space:pre-wrap; word-break:break-word; font-family:'Cascadia Code','Courier New',monospace; font-size:0.85rem; background:#1a1a1a; border-radius:0 0 8px 8px; max-height:400px; overflow-y:auto;"><pre style="margin:0;padding:0;background:transparent;font-family:inherit;white-space:pre-wrap;word-break:break-word;">${withBr}</pre></div>`;
        return `<details style="margin:4px 0; border:1px solid #3e3e42; border-radius:8px; background:#1e1e1e;" open>
            <summary style="padding:6px 12px; cursor:pointer; color:#4ec9b0; font-weight:bold; background:#252526; border-radius:8px 8px 0 0; user-select:none; display:flex; align-items:center; gap:8px;">${label}${foldPreviewSuffix(text)} (點擊展開/摺疊)</summary>
            ${contentHtml}
        </details>`;
    }

    function renderMessageContent(content, role) {
        if (!content) return '';
        if (role !== 'user' && isCodeMessage(content)) { // indexPage 20261008: 使用者訊息一律不折疊成程式碼
            const label = role === 'user' ? '📝 使用者程式碼' : '📄 程式碼';
            return wrapWithFold(content, label);
        }
        return `<div class="md-body" style="white-space:normal; word-break:break-word;">${renderMarkdownSafe(content)}</div>`;
    }
    // ===== 結束輔助函數 =====

    // 顯示層（indexPage 20261009）：插話擺位改由 _attachInterjectNotes 統一處理，歸屬它所補充的那一輪。
    // [idx|媒體標題|畫面前先把歷史裡的 STT／vision 文字建成索引（討論順序不影響）|20261029_0045(HK)]
    mediaIndexMessages(messages);
    messages.forEach(msg => {
        seqNum++;
        const time = fmtTs(msg.timestamp);
        const rawContent = msg.content || '';

        if (msg.role === 'user') {
            const _isInterject = isInterjectContent(rawContent);   // 20261008 indexPage：插話單獨標記
            const div = document.createElement('div');
            div.className = _isInterject ? "message interject-note" : "message user";
            if (_isInterject) div.dataset.interject = '1';
            div.dataset.id = msg.id || Date.now();
            div.dataset.conv_id = msg.conv_id;
            const _displayText = _isInterject ? stripInterjectTag(rawContent) : stripLinkRuleTag(rawContent);
            const renderedContent = _isInterject ? interjectBubbleHtml(_displayText) : renderMessageContent(_displayText, 'user');
            // [idx|媒體標題|附件訊息用逐字稿做標題，並在氣泡內多一行摘要；無索引時全照舊觀…|20261029_0045(HK)]
            const _mediaTitle = _isInterject ? '' : mediaTitleOfMsg(rawContent);
            if (_mediaTitle) div.dataset.msgTitle = _mediaTitle;
            const _mediaHintHtml = _isInterject ? '' : mediaHintHtml(rawContent);
            // --- 新增：估算 Token 與費用 ---
            const estimatedTokens = Math.ceil(rawContent.length / 4);
            const estimatedCost = (estimatedTokens * MokAgi_Token_Price_HK).toFixed(6);
            // -------------------------------
            // 用戶消息
            console.log('msg.conv_id:', msg.conv_id, 'msg.id:', msg.id);
            div.innerHTML = `
                <div class="round-blocks-container">
                    <div class="message-bubble" style="flex:1;">
                        ${renderedContent}
                        ${_mediaHintHtml}
                        
                    </div>
                </div>
                <div class="message-meta"><button class="copy-msg-btn" data-msg="${escapeHtml(_displayText).replace(/"/g, '&quot;')}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="複製訊息">📋</button> [#${seqNum}] <button class="quote-id-btn" data-conv-id="${msg.conv_id || msg.id || '?'}" data-msg-id="${msg.id || '?'}" style="background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; cursor:pointer; font-size:inherit; padding:0 4px;" title="引用對話：點擊＝插入 [ID:] 上下文（可連點累積多條）；Shift+點擊＝精準錨點 [MID:]；Ctrl/Alt+點擊＝複製">[ID:${msg.conv_id || msg.id || '?'}]</button> ${time} · <button style="background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; cursor:pointer; font-size:inherit; padding:0 4px;"  onclick="renderTokenStats()" title="HK$${(MokAgi_Token_Price_HK*1000000)} 每百萬 詞元 · MOKAGI">~💰$${estimatedCost}/${estimatedTokens}🧮~</button> <button class="like-msg-btn" data-msg-id="${msg.id || ''}" data-conv-id="${msg.conv_id || msg.id || ''}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="👍 讚好（再按一次取消）｜右鍵或長按＝👎">👍</button> <button class="bookmark-msg-btn" data-conv-id="${msg.conv_id || '?'}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="加入書籤">🔖</button></div>
            `;
            // 顯示層（indexPage 20261009）：先照原順序放置；整份清單建好後，
            // 再由 _attachInterjectNotes 統一歸位到「它所補充的那一輪」底下。
            listEl.appendChild(div);
        } else {
            // 助手消息
            const div = document.createElement('div');
            div.className = 'message assistant';
            // [衍 2026-10-16] 補上 id／conv_id，供右側「搜尋」面板「跳到該對話」定位
            div.dataset.id = msg.id || '';
            div.dataset.conv_id = msg.conv_id || '';
            const content = escapeHtml(rawContent);
            const time = fmtTs(msg.timestamp);

            // ---- 先使用純文本摺疊渲染（轉義 + 摺疊代碼塊） ----
            let rendered = '';
            try {
                rendered = renderPlainTextWithFold(rawContent);
            } catch (e) {
                rendered = `<div style="margin:4px 0;">${escapeHtml(rawContent)}</div>`;
            }

            // ---- 根據內容類型包裹摺疊塊 ----
            const contentText = rawContent;
            const isWork = contentText.includes('未完成的工作') && contentText.includes('繼續碼');

            const lines = rawContent.split('\n');
            const isLong = lines.length > Mok_web_lines;

            let processedHtml = '';
            if (isWork) {
                processedHtml = `<details style="margin:8px 0;" open>
                    <summary style="cursor:pointer;color:#4ec9b0;font-weight:bold;">📋 未完成的工作列表</summary>
                    <div style="margin-top:4px;padding:8px;background:#252526;border-radius:4px;">${rendered}</div>
                </details>`;
            } else {
                // 一般消息，檢查行數
                if (isLong) {
                    // 分割成舊內容（前部分）和新內容（最後 Mok_web_lines 行）
                    const oldLines = lines.slice(0, -Mok_web_lines);
                    const newLines = lines.slice(-Mok_web_lines);
                    const oldContent = oldLines.join('\n');
                    const newContent = newLines.join('\n');
                    const oldHtml = renderPlainTextWithFold(oldContent);
                    const newHtml = renderPlainTextWithFold(newContent);
                    // 舊內容摺疊（默認展開，以便用戶知道有更多內容）
                    processedHtml = `<details style="margin:8px 0;" open>
                        <summary style="cursor:pointer;color:#4ec9b0;font-weight:bold;">📄 較舊內容（點擊摺疊/展開）</summary>
                        <div style="margin-top:4px;padding:8px;background:#252526;border-radius:4px;">${oldHtml}</div>
                    </details>${newHtml}`;
                } else {
                    processedHtml = rendered;
                }
            }

            // 思考過程區塊已停用：只顯示最終回答，不再顯示 "💭 思考過程（點擊展開）"。
            let thinkFoldHtml = '';

            // ---- 複製按鈕 ----
            const copyBtnHtml = ``;

            // 🔧 輪次結構持久化：若帶有 rounds 結構，用輪次區塊渲染；否則用傳統氣泡
            let bodyHtml;
            if (msg.rounds && Array.isArray(msg.rounds) && msg.rounds.length) {
                bodyHtml = (thinkFoldHtml || '') + _buildHistoryRoundBlocksHtml(msg.rounds) + copyBtnHtml;
            } else {
                // 🔧 方案1：舊訊息（無 rounds / rounds 失效）若整段是工具輸出，自動摺疊成 📦 工具輸出
                const _legacyToolFold = (msg.role === "assistant") ? _foldLegacyToolDump(rawContent) : null;
                bodyHtml = `<div class="message-bubble" style="flex:1;">${thinkFoldHtml}${_legacyToolFold || processedHtml}${copyBtnHtml}</div>`;
            }

            // ---- 組裝 ----
            // --- 新增：估算 Token 與費用（包含思考內容） ---
            const totalText = (msg.thinkContent || '') + rawContent;
            // ★ 回填（稚 2026-10-30）：後端 /api/chat_history 已按帳本附上 real_tokens，
            //   有真數就用真數，冇真數才退回「字數 ÷ 4」估算（並在 title 講明係估算）。
            const _realTok = (typeof msg.real_tokens === 'number' && msg.real_tokens > 0) ? msg.real_tokens : null;
            const estimatedTokens = (_realTok !== null) ? _realTok : Math.ceil(totalText.length / 4);
            const estimatedCost = (estimatedTokens * MokAgi_Token_Price_HK).toFixed(6);
            const _tokTitle = (_realTok !== null)
                ? ('真實用量：token_usage 按回合窗口回填｜HK$' + (MokAgi_Token_Price_HK * 1000000) + ' 每百萬 詞元 · MOKAGI')
                : ('估算值（字數 ÷ 4），帳本無對應記錄｜HK$' + (MokAgi_Token_Price_HK * 1000000) + ' 每百萬 詞元 · MOKAGI');
            // -------------------------------------------
            // 助手消息
            div.innerHTML = `
                <div class="round-blocks-container">
                    ${bodyHtml}
                </div>
                <div class="message-meta"><button class="copy-msg-btn" data-msg="${content.replace(/"/g, '&quot;')}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="複製訊息">📋</button> 🧠 : ${_mokModelBadgeHtml(rawContent, msg.model)} <button class="quote-id-btn" data-conv-id="${msg.conv_id || msg.id || '?'}" data-msg-id="${msg.id || '?'}" style="background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; cursor:pointer; font-size:inherit; padding:0 4px;" title="引用對話：點擊＝插入 [ID:] 上下文（可連點累積多條）；Shift+點擊＝精準錨點 [MID:]；Ctrl/Alt+點擊＝複製">[ID:${msg.conv_id || msg.id || '?'}]</button> ${currentAgent} · ${time} · <button style="background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; cursor:pointer; font-size:inherit; padding:0 4px;"  onclick="renderTokenStats()" title="HK$${(MokAgi_Token_Price_HK*1000000)} 每百萬 詞元 · MOKAGI">~💰$${estimatedCost}/${estimatedTokens}🧮~</button> <button class="like-msg-btn" data-msg-id="${msg.id || ''}" data-conv-id="${msg.conv_id || msg.id || ''}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="👍 讚好（再按一次取消）｜右鍵或長按＝👎">👍</button> <button class="bookmark-msg-btn" data-conv-id="${msg.conv_id || '?'}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="加入書籤">🔖</button></div>
            `;
            listEl.appendChild(div);
            // ★ 回填（稚 2026-10-30）：有帳本真數就覆寫徽章，去掉前後「~」估算記號
            try {
                if (msg.role === 'assistant') {
                    const _bfBtn = div.querySelector('button[onclick*="renderTokenStats"]');
                    if (_bfBtn) {
                        if (_realTok !== null) {
                            _bfBtn.textContent = '\uD83D\uDCB0$' + estimatedCost + '/' + estimatedTokens + '\uD83E\uDDEE';
                        }
                        _bfBtn.title = _tokTitle;
                    }
                }
            } catch (eBF) {}

        }
    });

    // [indexPage|錄音小播放條|歷史訊息一併套用|20261023_0330(HK)]
    try { enhanceAudioChips(listEl); } catch (e) { console.warn('[audio-chip] 套用失敗', e); }

    // 顯示層（indexPage 20261009）：插話歸屬它所補充的那一輪，不再自成獨立對話
    try { _attachInterjectNotes(listEl); } catch (e) { console.warn('[interject] 歸位失敗', e); }

    // 綁定訊息操作按鈕（複製／引用 [ID:]／[MID:]／讚好／書籤）
    bindMessageActionButtons();

    // 重新構建快速跳轉面板
    if (quickJumpPanel) quickJumpPanel.remove();

    // 滾動到底部（延遲確保 DOM 更新）
    setTimeout(scrollToBottom, 50);

    // 更新滾動按鈕狀態
    if (scrollBtn && chatMessagesDiv) {
        const isAtBottom = chatMessagesDiv.scrollHeight - chatMessagesDiv.scrollTop - chatMessagesDiv.clientHeight < 10;
        scrollBtn.style.display = isAtBottom ? 'none' : 'flex';
    } else {
        // 如果 scrollBtn 為空，嘗試重新獲取（保險）
        scrollBtn = document.getElementById('scrollToBottomBtn');
        if (scrollBtn && chatMessagesDiv) {
            const isAtBottom = chatMessagesDiv.scrollHeight - chatMessagesDiv.scrollTop - chatMessagesDiv.clientHeight < 10;
            scrollBtn.style.display = isAtBottom ? 'none' : 'flex';
        }
    }
}



















async function addUserMessageAndSave(content) {
    const msg = {
        role: 'user',
        content: content,
        thinkContent: null,
        timestamp: Date.now()
    };
    await saveChatMessageToServer(msg);
    const div = document.createElement('div');
    div.className = "message user";
    div.dataset.id = Date.now();
    const escapedContent = escapeHtml(content);
    // --- 新增：估算 Token 與費用 ---
    const estimatedTokens = Math.ceil(content.length / 4);
    // 使用 V4 Pro 輸出價格（18元/百萬tokens），即 18/1,000,000 元/token
    const estimatedCost = (estimatedTokens * MokAgi_Token_Price_HK).toFixed(6);
    // -------------------------------
    div.innerHTML = `
        <div class="round-blocks-container"><div class="message-bubble" style="flex:1;">${escapedContent}</div></div>
        <div class="message-meta"><button class="copy-msg-btn" data-msg="${escapedContent.replace(/"/g, '&quot;')}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="複製訊息">📋</button> 輸出已捷斷 ${new Date().toLocaleString()} · <button style="background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; cursor:pointer; font-size:inherit; padding:0 4px;"  onclick="renderTokenStats()" title="HK$${(MokAgi_Token_Price_HK*1000000)} 每百萬 詞元 · MOKAGI">~💰$${estimatedCost}/${estimatedTokens}🧮~</button></div>
    `;
    const copyBtn = div.querySelector('.copy-msg-btn');
    copyBtn.addEventListener('click', copyMsgHandler);
    chatMessagesDiv.appendChild(div);
    try { enhanceAudioChips(div); } catch (e) {}   // [indexPage|錄音小播放條|20261023_0330(HK)]
    scrollToBottom();
}

// 添加助手消息並保存到服務器
async function addAssistantMessageAndSave(thinkContent, replyContent) {
    const msg = {
        role: 'assistant',
        content: replyContent,
        thinkContent: thinkContent || null,
        timestamp: Date.now()
    };
    await saveChatMessageToServer(msg);
    const div = document.createElement('div');
    div.className = 'message assistant';
    const content = escapeHtml(replyContent);
    const thinkHtml = thinkContent ? `<div class="think-container"><div style="font-size:0.7rem; color:#e0a800;">${agenticon} ${currentAgent}思考中...</div><div class="think-content">${escapeHtml(thinkContent)}</div></div>` : '';
    const renderedContent = renderPlainTextWithFold(replyContent);
    // --- 新增：估算 Token 與費用（包含思考內容） ---
    const totalText = (thinkContent || '') + replyContent;
    const estimatedTokens = Math.ceil(totalText.length / 4);
    // 使用 mokagi 輸出價格（18元/百萬tokens），即 18/1,000,000 元/token
    const estimatedCost = (estimatedTokens * MokAgi_Token_Price_HK).toFixed(6);
    // -------------------------------------------
    div.innerHTML = thinkHtml + `
        <div class="round-blocks-container">
            <div class="message-bubble" style="flex:1;">${renderedContent}</div>
        </div>
        <div class="message-meta"><button class="copy-msg-btn" data-msg="${content.replace(/"/g, '&quot;')}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="複製訊息">📋</button> ${currentAgent} · ${new Date().toLocaleString()} · <button style="background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; cursor:pointer; font-size:inherit; padding:0 4px;"  onclick="renderTokenStats()" title="HK$${(MokAgi_Token_Price_HK*1000000)} 每百萬 詞元 · MOKAGI">~💰$${estimatedCost}/${estimatedTokens}🧮~</button></div>
    `;
    const copyBtn = div.querySelector('.copy-msg-btn');
    copyBtn.addEventListener('click', copyMsgHandler);
    chatMessagesDiv.appendChild(div);
    scrollToBottom();
}

// 清除所有對話
async function clearAllChats() {
    if (confirm(`確定清除「${currentAgent}」的所有對話記錄嗎？`)) {
        await clearChatHistoryOnServer();
        await loadChatHistory();   // 重新加載（顯示默認歡迎語）
    }
}

// 🔧 SSE 串流發送（繞過 Socket.IO 502，使用 HTTP SSE 作為主要傳輸層）
const _activeSSEControllers = {};  // 每個 agent 獨立的 SSE 控制器，支援多 agent 並行串流
const _activeEventSources = {};    // 每個 agent 的 SSE GET 續流連線
const _sseSessionByAgent = {};     // 記錄每個 agent 當前可續流的 session id
const _sseAppliedCount = {};       // 🔧A（2026-09-29 稚）：每個 SSE session 已套用的事件數（= 續流 after 游標，防重播疊字）
// [indexPage|事件冪等閘|後端每事件帶 _turn(回合碼)+_idx(絕對序號)；同一事件不論幾次抵達(socket+SSE 雙通道／斷線重播)只認一次|20261118_0253(HK)]
const _mokEvtTurn = Object.create(null), _mokEvtIdx = Object.create(null), _mokEvtDrops = Object.create(null);
const _eventSourceRetryTimers = {}; // 每個 agent 的續流重試計時器
const _eventSourceRetryCount = {};  // 每個 agent 的續流重試次數
const _MAX_EVENTSOURCE_RETRIES = 5;
// 【凜·前端看門狗 item1】SSE 停滯看門狗：連上後 N 毫秒零事件即判定卡死，強制收尾自癒
const _SSE_STALL_MS = 18e4;            // 停滯門檻（毫秒）
const _sseStallTimers = {};           // { agent: timeoutId } 停滯看門狗計時器
// 【凜·前端看門狗 item2】連線失敗看門狗：本輪零事件且連續 onerror 達 _SSE_ERROR_STREAK_LIMIT 次 → 立即收尾
const _SSE_ERROR_STREAK_LIMIT = 2;    // 連續失敗上限（僅在「本輪尚未收到任何事件」時套用）
const _sseErrorStreak = {};           // { agent: 連續 onerror 次數 }
const _sseConnGotData = {};           // { agent: 本輪連線是否已收到任何事件 }
const _sseEverGotData = {};           // { agent: 整輪（含重試）是否曾收到任何事件；false 才套用連續失敗上限 }   // 2026-09-29 架：重啟後新 web 需數秒才起來，容錯拉高（item2）
const _sseReplayQ = {};        // 續流重放事件佇列（批次 flush，避免主執行緒被上萬事件卡死 → 全黑/無法捲動）
const _sseReplayFlush = {};    // 每個 agent 是否已有排程中的批次 flush
function _drainSseReplayQ(agent) {
    const q = _sseReplayQ[agent];
    if (!q || q.length === 0) { _sseReplayFlush[agent] = false; return; }
    const batch = q.splice(0, 250);
    for (let bi = 0; bi < batch.length; bi++) {
        const ed = batch[bi];
        try { window.dispatchEvent(new CustomEvent('chat_stream_sse', { detail: ed })); }
        catch (err) { console.warn('[SSE resume] 事件處理失敗', err); }
        if (ed.type === 'done' || ed.type === 'error') {
            _closeAgentEventSource(agent);
            delete _eventSourceRetryCount[agent];
            delete _sseErrorStreak[agent];   // 【凜·前端看門狗】正常結束：清計數
            delete _sseConnGotData[agent];
            delete _sseEverGotData[agent];
            const _doneSid = _sseSessionByAgent[agent];
            if (_doneSid) delete _sseAppliedCount[_doneSid];
            delete _sseSessionByAgent[agent];
        }
    }
    if (q.length > 0 && _activeEventSources[agent]) {
        setTimeout(() => _drainSseReplayQ(agent), 0);
    } else {
        _sseReplayFlush[agent] = false;
    }
}

function _closeAgentEventSource(agent) {
    const t = _eventSourceRetryTimers[agent];
    if (t) {
        clearTimeout(t);
        delete _eventSourceRetryTimers[agent];
    }
    _clearSseStallWatchdog(agent);   // 【凜·前端看門狗 item1】關閉連線時一併解除停滯看門狗
    const es = _activeEventSources[agent];
    if (es) {
        try { es.close(); } catch (e) {}
        delete _activeEventSources[agent];
    }
}

// 【凜·前端看門狗】共用收尾：把「卡死／中斷」收乾淨（關動畫、清 running、提示重試）
function _finalizeSseAbort(agent, toastMsg) {
    try { _clearSseStallWatchdog(agent); } catch (e0) {}
    try { if (typeof streamFinished !== 'undefined') streamFinished[agent] = true; } catch (e1) {}
    try { clearPersistedRunningAgent(agent); } catch (e2) {}
    try { if (typeof agentStates !== 'undefined' && agentStates[agent]) agentStates[agent].isRunning = false; } catch (e3) {}
    try { if (agent === currentAgent) hideWorkingIndicator(); } catch (e4) {}
    try { renderAgentList(); } catch (e5) {}
    if (toastMsg) { try { showQuoteToast(toastMsg); } catch (e6) {} }
}

// 【凜·前端看門狗 item1】啟動／重置停滯看門狗
function _armSseStallWatchdog(agent) {
    _clearSseStallWatchdog(agent);
    _sseStallTimers[agent] = setTimeout(() => {
        delete _sseStallTimers[agent];
        console.warn('[SSE watchdog] 停滯逾時，強制收尾:', agent);
        _sseErrorStreak[agent] = 0;
        _sseConnGotData[agent] = false;
        _closeAgentEventSource(agent);
        delete _sseSessionByAgent[agent];
        _finalizeSseAbort(agent, '⏱ 連線逾時（' + Math.round(_SSE_STALL_MS / 1e3) + ' 秒無回應），請重試。');
    }, _SSE_STALL_MS);
}

// 【凜·前端看門狗 item1】解除停滯看門狗
function _clearSseStallWatchdog(agent) {
    const t = _sseStallTimers[agent];
    if (t) { clearTimeout(t); delete _sseStallTimers[agent]; }
}

function _resumeViaEventSource(agent, sessionId, retryCount = 0, after = 0) {
    if (!sessionId) return false;
    _closeAgentEventSource(agent);
    try {
        _eventSourceRetryCount[agent] = retryCount;
        // 🔧A（2026-09-29 稚）：續流一律帶上「已套用事件游標」= max(呼叫端指定, 本地已處理數)，
        //   否則 after=0 會讓後端從緩衝區頭重播 → 同一段回覆被 append 兩次（畫面重複）。
        after = Math.max(after || 0, _sseAppliedCount[sessionId] || 0);
        // 🔧 重連前清掉尚未 flush 的舊佇列：這些事件會依正確游標重新送達，避免與新連線重複。
        _sseReplayQ[agent] = [];
        _sseReplayFlush[agent] = false;
        const retryNonce = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
        const _afterQ = (after > 0) ? `&after=${after}` : '';
        const _uidQ = _mokUidNow();
        const es = new EventSource(`/api/chat/stream/${encodeURIComponent(sessionId)}?r=${retryNonce}${_afterQ}&user_id=${encodeURIComponent(_uidQ)}`);
        _activeEventSources[agent] = es;
        _sseConnGotData[agent] = false;   // 【凜·前端看門狗 item2】新連線重置「已收資料」標記
        if (!retryCount) {                 // 全新一輪才重置整輪狀態（重試時保留，才能累計連續失敗）
            _sseEverGotData[agent] = false;
            _sseErrorStreak[agent] = 0;
        }
        _armSseStallWatchdog(agent);      // 【凜·前端看門狗 item1】啟動停滯看門狗
        es.onmessage = (evt) => {
            if (!evt || !evt.data) return;
            // 【凜·前端看門狗 item1】有事件 → 連線確實活著：重置停滯看門狗、清失敗計數
            _sseConnGotData[agent] = true;
            _sseEverGotData[agent] = true;
            _sseErrorStreak[agent] = 0;
            _armSseStallWatchdog(agent);
            try {
                const eventData = JSON.parse(evt.data);
                if (eventData.type === 'stream_meta' && eventData.sse_session_id) {
                    _sseSessionByAgent[agent] = eventData.sse_session_id;
                    return;
                }
                // 🔧 續流事件改為「批次入隊 + 分時 flush」：一次只處理 250 筆、其餘下一幀再處理，
                // 讓 UI 每幀都有喘息，避免一次同步 dispatch 上萬事件把頁面卡成全黑/無法切換侍女。
                if (!_sseReplayQ[agent]) _sseReplayQ[agent] = [];
                _sseReplayQ[agent].push(eventData);
                if (!_sseReplayFlush[agent]) {
                    _sseReplayFlush[agent] = true;
                    setTimeout(() => _drainSseReplayQ(agent), 0);
                }
            } catch (e) {
                console.warn('[SSE resume] JSON 解析失敗', e);
            }
        };
        es.onerror = () => {
            const nextRetry = (_eventSourceRetryCount[agent] || 0) + 1;
            // 【凜·前端看門狗 item2】連線失敗看門狗：本輪尚未收到任何事件時的「連續失敗」計數
            _sseErrorStreak[agent] = _sseConnGotData[agent] ? 0 : (_sseErrorStreak[agent] || 0) + 1;
            const _hardDead = !_sseEverGotData[agent] && _sseErrorStreak[agent] >= _SSE_ERROR_STREAK_LIMIT;
            _closeAgentEventSource(agent);
            if (nextRetry <= _MAX_EVENTSOURCE_RETRIES && !_hardDead) {
                const backoffMs = Math.min(1000 * Math.pow(2, nextRetry - 1), 4000);
                console.warn(`[SSE resume] EventSource 續流失敗，第 ${nextRetry} 次重試，${backoffMs}ms 後重連`);
                _eventSourceRetryTimers[agent] = setTimeout(() => {
                    delete _eventSourceRetryTimers[agent];
                    _resumeViaEventSource(agent, sessionId, nextRetry, after);
                }, backoffMs);
                return;
            }
            delete _eventSourceRetryCount[agent];
            delete _sseErrorStreak[agent];
            delete _sseConnGotData[agent];
            delete _sseEverGotData[agent];
            delete _sseSessionByAgent[agent];
            console.warn('[SSE resume] EventSource 續流最終失敗' + (_hardDead ? '（連續失敗達上限，直接收尾）' : ''));
            // 【凜·前端看門狗】收尾一律走共用清理（關動畫、清 running、提示重試）
            _finalizeSseAbort(agent, _hardDead ? '⏱ 連線連續失敗，請稍後重試。' : '⚠️ 串流中斷且續流失敗，請重試。');
        };
        return true;
    } catch (e) {
        console.warn('[SSE resume] 建立 EventSource 失敗:', e);
        return false;
    }
}

// 【2026-10-02 凜】訪客額度硬擋：後端寫死的引導句，用既有串流渲染管線顯示（全程零 LLM）
function _guestBlockedNotice(msg, agent) {
    try {
        var _a = agent || (typeof currentAgent !== 'undefined' ? currentAgent : '');
        if (!msg) msg = '免費額度已用完，請「註冊 / 登入會員」繼續使用。';
        try { if (typeof streamFinished !== 'undefined') streamFinished[_a] = false; } catch (e0) {}
        try { if (typeof agentStates !== 'undefined') agentStates[_a] = agentStates[_a] || { isRunning: false, hasNewCompleted: false }; } catch (e1) {}
        window.dispatchEvent(new CustomEvent('chat_stream_sse', { detail: { type: 'iteration_start', agent: _a, iteration: 1 } }));
        window.dispatchEvent(new CustomEvent('chat_stream_sse', { detail: { type: 'reply', agent: _a, content: msg } }));
        window.dispatchEvent(new CustomEvent('chat_stream_sse', { detail: { type: 'done', agent: _a, final_reply: msg } }));
        return true;
    } catch (e) {
        try { showQuoteToast(msg); } catch (e2) {}
        return false;
    }
}

async function _startThenStreamViaEventSource(message, agent) {
    const res = await fetch('/api/chat/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, agent, user_id: userId })
    });
    if (!res.ok) {
        console.error('[SSE start] HTTP 錯誤:', res.status);
        if (res.status === 404) {
            // 後端若尚未部署 /api/chat/start，交由呼叫端走舊版 /api/chat 串流。
            return 'legacy';
        }
        if (res.status === 524) {
            showQuoteToast('⚠️ 524 逾時：上游回應太慢，請稍後重試。');
            return false;
        }
        return false;
    }
    const data = await res.json();
    if (data && (data.blocked === true || data.error === 'guest_quota_exceeded')) {
        // 【2026-10-02 凜】訪客/free 額度硬擋（後端已直接拒絕、零 LLM）
        _guestBlockedNotice(data.message || '', agent);
        return 'blocked';
    }
    const sid = data && data.sse_session_id;
    if (!sid) {
        console.warn('[SSE start] 缺少 sse_session_id');
        return false;
    }
    _sseSessionByAgent[agent] = sid;
    _sseAppliedCount[sid] = 0;   // 🔧A：新 session 由游標 0 起算
    return _resumeViaEventSource(agent, sid);
}

// ══ 2026-10-25 token女：本回合語音（STT／TTS）點數 → 併入訊息費用顯示 ══
// 背景：語音費用記在 core/billing 的記錄（1 詞元 ≡ 1 token（匯率不變）），不寫 token_usage，
//       所以原本那條「字數÷4×單價」永遠看不到語音。這裡在回合開始記時間，
//       done 時向 /api/billing/audio 取回本回合語音明細與點數。
const _mokTurnStartByAgent = Object.create(null);

async function _mokAudioBillOfTurn(uid, agent, sinceSec) {
    try {
        const q = new URLSearchParams({ user_id: uid || '', agent: agent || '', since: String(sinceSec || 0) });
        const r = await fetch('/api/billing/audio?' + q.toString(), { credentials: 'same-origin' });
        const j = await r.json();
        if (j && j.success) return j;
        console.warn('[audio-bill] API 回失敗:', j && j.error);
    } catch (e) {
        console.warn('[audio-bill] 取回失敗:', e);
    }
    return null;
}

function _mokAudioBillCardHtml(j, pricePerToken, llmTokens, llmReal) {
    const _name = { stt_audio_sec: '🎤 錄音轉文字', tts_char: '🔊 文字轉語音' };
    const _llmRow = `<tr><td style="padding:2px 8px 2px 0">🧠 語言模型（本回合累計）${llmReal ? "" : "（估算）"}</td><td style="padding:2px 8px 2px 0;text-align:right">${llmTokens} 詞元</td><td style="padding:2px 0;text-align:right;color:#4ec9b0">${llmTokens} 詞元</td></tr>`;
    const rows = _llmRow + (j.items || []).map(function (it) {
        const res = _name[it.resource] || it.resource;
        const qty = (it.resource === 'stt_audio_sec') ? (it.quantity + ' 秒') : (it.quantity + ' 字');
        return '<tr><td style="padding:2px 8px 2px 0">' + res + '</td>' +
               '<td style="padding:2px 8px 2px 0;text-align:right">' + qty + '</td>' +
               '<td style="padding:2px 0;text-align:right;color:#4ec9b0">' + it.credits + ' 詞元</td></tr>';
    }).join('');
    const hkd = (Number(j.credits) || 0) * (pricePerToken || 0);
    return '<div id="mok-audio-bill-card" style="position:fixed;right:18px;bottom:18px;z-index:99999;background:#1b1b1b;' +
        'border:1px solid #4ec9b0;border-radius:8px;padding:10px 12px;color:#ddd;font-size:12px;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.6);max-width:320px">' +
        '<div style="font-weight:700;color:#4ec9b0;margin-bottom:6px">本回合語音帳單</div>' +
        '<table style="border-collapse:collapse;width:100%">' + (rows || '<tr><td>（無明細）</td></tr>') + '</table>' +
        '<div style="margin-top:6px;border-top:1px dashed #444;padding-top:6px;display:flex;justify-content:space-between">' +
        '<span>合計</span><span style="color:#4ec9b0;font-weight:700">' + (j.credits || 0) + ' 詞元 ≈ HK$' + hkd.toFixed(6) + '</span></div>' +
        '<div style="margin-top:4px;color:#8a8f98;font-size:11px;line-height:1.45">＊「語言模型」為本回合內多次模型呼叫的總和；工具輪次愈多，呼叫次數與 詞元 愈多。</div>' +
        '<div style="margin-top:6px;text-align:right">' +
        '<button onclick="var c=document.getElementById(\'mok-audio-bill-card\'); if(c) c.remove();" ' +
        'style="background:#333;color:#4ec9b0;border:1px solid #4ec9b0;border-radius:4px;cursor:pointer;padding:0 6px">關閉</button>' +
        '</div></div>';
}

async function sendViaSSE(message, agent) {
    _mokTurnStartByAgent[agent] = Date.now() / 1000;   // 回合起點（秒），供語音計費查詢
    // 🔧 新一輪串流開始，重置流式結束標記（雙保險：sendUserMessage 已重置，這裡再確保一次）
    streamFinished[agent] = false;
    // 🔧 僅取消同一 agent 的舊 SSE 請求（不影響其他 agent 的並行工作）
    if (_activeSSEControllers[agent]) {
        _activeSSEControllers[agent].abort();
    }
    _closeAgentEventSource(agent);
    _activeSSEControllers[agent] = new AbortController();
    const controller = _activeSSEControllers[agent];

    try {
        const ok = await _startThenStreamViaEventSource(message, agent);
        if (ok === 'blocked') {   // 【2026-10-02 凜】硬擋：直接顯示引導句，不再回退
            return;
        }
        if (ok && ok !== 'legacy') {
            return;
        }
        if (ok === 'legacy') {
            console.warn('[sendViaSSE] /api/chat/start 不存在，回退到 /api/chat 舊串流模式');
            showQuoteToast('⚠️ 偵測到舊版後端，已自動回退到舊串流模式。');
        }
    } catch (err) {
        console.error('[sendViaSSE/start] 串流錯誤，改走舊串流:', err);
    }

    try {
        const response = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
            body: JSON.stringify({ message, agent, user_id: userId }),
            signal: controller.signal
        });

        if (!response.ok) {
            console.error('[sendViaSSE] HTTP 錯誤:', response.status);
            if (response.status === 524) {
                showQuoteToast('⚠️ 524 逾時：上游回應太慢，請稍後重試。');
                return;
            }
            // 🔧 fallback：HTTP 失敗時走 Socket.IO
            socket.emit('chat_message', { message, agent, source: 'web', user_id: userId });
            return;
        }

        // 【2026-10-02 凜】訪客額度硬擋：後端回 JSON（非串流）時直接顯示寫死的引導句，
        // 避免落入下方 Socket.IO fallback 而繞過額度閘。
        try {
            var _bct = (response.headers.get('content-type') || '').toLowerCase();
            if (_bct.indexOf('json') >= 0) {
                var _bdata = await response.json().catch(function () { return null; });
                if (_bdata && (_bdata.blocked === true || _bdata.error === 'guest_quota_exceeded')) {
                    _guestBlockedNotice(_bdata.message || '', agent);
                } else {
                    console.warn('[sendViaSSE] 非串流 JSON 回應:', _bdata);
                }
                return;
            }
        } catch (eBlk) {}

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                console.log('[sendViaSSE] SSE 串流結束');
                break;
            }

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';  // 保留不完整的行

            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    try {
                        const eventData = JSON.parse(line.slice(6));
                        if (eventData.type === 'stream_meta' && eventData.sse_session_id) {
                            _sseSessionByAgent[agent] = eventData.sse_session_id;
                            continue;
                        }
                        console.log('[sendViaSSE] 收到事件:', eventData.type, eventData.agent);
                        // 通過 CustomEvent 橋接，觸發與 Socket.IO 相同的處理器
                        window.dispatchEvent(new CustomEvent('chat_stream_sse', { detail: eventData }));
                        if (eventData.type === 'done') {
                            delete _sseSessionByAgent[agent];
                        }
                    } catch (parseErr) {
                        console.warn('[sendViaSSE] JSON 解析失敗:', line.slice(0, 80), parseErr);
                    }
                }
            }
        }
    } catch (err) {
        if (err.name === 'AbortError') {
            console.log('[sendViaSSE] 請求已取消');
        } else {
            console.error('[sendViaSSE] 串流錯誤:', err);
            const sid = _sseSessionByAgent[agent];
            if (sid && _resumeViaEventSource(agent, sid, 0, _sseAppliedCount[sid] || 0)) {
                showQuoteToast('⚠️ 主串流斷線，已自動切換續流通道。');
                return;
            }
            clearPersistedRunningAgent(agent);
            if (agentStates[agent]) agentStates[agent].isRunning = false;
            if (agent === currentAgent) hideWorkingIndicator();
            renderAgentList();
            const msg = '串流連線中斷，請稍後重試。';
            console.warn(msg);
            showQuoteToast(msg);
        }
    } finally {
        if (_activeSSEControllers[agent] === controller) {
            delete _activeSSEControllers[agent];
        }
    }
}

// probe marker A
// ===== 補充輸入（插話補丁）：工作中輸入框仍可用，訊息併入當前工作輪 =====
const _pendingInterject = {};   // {agent: 本輪插話次數}

function _interjectListEl() {
    var el = document.getElementById('chatMessages');
    if (!el) el = document.getElementById('message-list');
    return el;
}

// ===== INTERJECT-ATTR-BEGIN （indexPage 20261009 顯示層：插話歸屬「它所補充的那一輪」）=====
// 簽名：indexPage|插話補充後畫面「分開了、自成獨立對話」|插話訊息一律歸位到它所補充的那一輪助手回覆之下，不再自成獨立對話|202610090127(香港)
// 目的：插話訊息一律歸到它所補充的那一輪助手回覆底下，不再自成獨立對話。
// 只動顯示層 DOM 擺位；不動後端插話注入、不改任何資料格式。
function _interjectHolderIn(turnEl) {
    if (!turnEl || !turnEl.querySelector) return null;
    var holder = turnEl.querySelector('.interject-holder');
    if (holder) return holder;
    holder = document.createElement('div');
    holder.className = 'interject-holder';
    holder.style.cssText = 'display:flex;flex-direction:column;align-items:flex-end;gap:6px;margin:6px 0 0 0;width:100%;';
    var meta = turnEl.querySelector('.message-meta');
    if (meta && meta.parentNode === turnEl) turnEl.insertBefore(holder, meta);
    else turnEl.appendChild(holder);
    return holder;
}
function _attachInterjectToTurn(noteEl, turnEl) {
    if (!noteEl || !turnEl || !turnEl.classList) return false;
    if (!turnEl.classList.contains('assistant')) return false;
    var holder = _interjectHolderIn(turnEl);
    if (!holder) return false;
    holder.appendChild(noteEl);
    noteEl.style.maxWidth = '100%';
    var meta = noteEl.querySelector('.message-meta');
    if (meta) { meta.style.marginTop = '4px'; meta.style.marginBottom = '0'; meta.style.paddingLeft = '2px'; }
    return true;
}
// 掃描整份訊息清單，把插話節點搬進它所屬那一輪的助手回覆區塊內。
// 規則：插話只歸屬於「最近一則使用者訊息之後」的那一輪；找不到所屬輪就留在原位（不亂搬）。
function _attachInterjectNotes(listEl) {
    if (!listEl) return;
    var kids = Array.prototype.slice.call(listEl.children || []);
    var host = null;
    var pending = [];
    function _isMsg(el) { return !!(el && el.classList && el.classList.contains('message')); }
    function _tryMove(list, target) {
        var rest = [];
        for (var i = 0; i < list.length; i++) {
            if (!_attachInterjectToTurn(list[i], target)) rest.push(list[i]);
        }
        return rest;
    }
    for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (!_isMsg(el)) continue;
        if (el.classList.contains('interject-note')) {
            if (!(host && _attachInterjectToTurn(el, host))) pending.push(el);
            continue;
        }
        if (el.classList.contains('user')) {          // 新的一輪起點
            if (host) pending = _tryMove(pending, host);
            else pending = [];
            host = null;
            continue;
        }
        if (el.classList.contains('assistant')) {      // 這一輪的助手回覆出現
            host = el;
            pending = _tryMove(pending, host);
            continue;
        }
    }
    _tryMove(pending, host);
}
// ===== INTERJECT-ATTR-END =====


async function sendInterjectWhileWorking(message, agent) {
    try {
        var res = await fetch('/api/chat/interject', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent: agent, message: message, user_id: (typeof userId !== 'undefined' ? userId : '') })
        });
        if (!res.ok) return false;
        var data = await res.json();
        // [indexPage|插話契約雙相容|舊碼只認 mode='injected'，但租戶補丁回 {ok,queued} 且訊息其實已入隊 → 前端誤判失敗 → 改走新回合 → 後端 supersede 斬斷本輪（2026-10-27 楊康秘書事故）|20261028_0205(HK)]
        // 契約：mode='new' = 不在工作中，交回呼叫端開新回合；其餘任何「已入隊」的回應都算成功，不可再開新回合。
        if (data && data.mode === 'new') return false;
        var _queued = !!(data && (data.mode === 'injected' || data.active === true ||
            (data.ok === true && ((Number(data.queued) || 0) > 0 || (Number(data.pending) || 0) > 0))));
        if (_queued) {
            _pendingInterject[agent] = (_pendingInterject[agent] ? _pendingInterject[agent] : 0) + 1;
            return true;
        }
        return false;
    } catch (err) {
        console.warn('[interject] 插話失敗，改走正常發送', err);
        return false;
    }
}

// ===== 插話標記（indexPage 20261008｜原因：插話訊息在畫面上與一般訊息無異、重整後更像消失）=====
// 存檔時在內容前面加一個標記，渲染時剝除並改畫成「🔔 插話」氣泡，
// 這樣重新整理／換侍女／重開頁面後，插話依然是插話，不會變成一則沒頭沒尾的普通訊息。
const INTERJECT_TAG = '⟪插話⟫';
function isInterjectContent(t) { return typeof t === 'string' && t.indexOf(INTERJECT_TAG) === 0; }
function stripInterjectTag(t) { return isInterjectContent(t) ? t.slice(INTERJECT_TAG.length).replace(/^\s+/, '') : t; }
function interjectBubbleHtml(text) {
    return '<div class="interject-badge">🔔 插話 · 工作中補充</div>' +
           '<div style="white-space:pre-wrap; word-break:break-word;">' + escapeHtml(text) + '</div>';
}
function appendInterjectBubble(text) {
    try {
        var listEl = _interjectListEl();
        if (!listEl) return;
        var div = document.createElement('div');
        div.className = 'message interject-note';
        div.dataset.interject = '1';
        var tt = new Date().toLocaleTimeString();
        div.innerHTML = '<div class="round-blocks-container"><div class="message-bubble" style="flex:1;">' + interjectBubbleHtml(text) + '</div></div><div class="message-meta">' + escapeHtml(tt) + ' · 🔔 插話</div>';
        var _turnEl = (typeof currentAssistantDiv !== 'undefined' && currentAssistantDiv) ? currentAssistantDiv[currentAgent] : null;
        var _placed = false;
        if (_turnEl && document.contains(_turnEl)) { _placed = _attachInterjectToTurn(div, _turnEl); }
        if (!_placed) { listEl.appendChild(div); }
        listEl.scrollTop = listEl.scrollHeight;
        // 落盤：插話原本只注入本輪 LLM 上下文，畫面一重整就消失；
        // 這裡補存進對話歷史（僅供顯示層，不影響 LLM 上下文），讓它留得住。
        try { saveChatMessageToServer({ role: 'user', content: INTERJECT_TAG + text, conv_id: null }); } catch (e2) {}
    } catch (e) { console.warn('[interject] bubble fail', e); }
}

/* ===== LINK-RULE-BEGIN =====
   idx|2026-11-11 20:00(HK)|主人批准方案C：網頁前端在「送出前」為含連結的訊息附加一條硬規則，
   令任何 agent 收到連結時必須先實際讀取，讀不到要直說，不得憑標題／記憶猜。
   影響面：全體網頁會員共用（預設開啟）；console 設 window.MOK_LINK_RULE=0 即時關閉；
         規則以「訊息末尾標記」形式附上（不動開頭，避免干擾附件／錄音偵測），顯示層剝除，
         所以主人眼見的氣泡保持原樣。core/** 零改動。 */
const LINK_RULE_TAG = "⟪連結規則⟫";
function isLinkRuleContent(t) { return typeof t === "string" && t.indexOf(LINK_RULE_TAG) >= 0; }
function stripLinkRuleTag(t) {
    if (typeof t !== "string") return t;
    const i = t.indexOf(LINK_RULE_TAG);
    if (i < 0) return t;
    return t.slice(0, i).replace(/\s+$/, "");
}
function extractUrlsFromText(t) {
    if (typeof t !== "string" || !t) return [];
    const out = [], seen = Object.create(null);
    const re = /https?:\/\/[^\s<>"'`]+/g;
    let m;
    while ((m = re.exec(t)) !== null) {
        const u = m[0].replace(/[),.;:!?，。；：、）】」』"'`\]]+$/, "");
        if (!/^https?:\/\/[^\/\s]+/i.test(u)) continue;
        if (seen[u]) continue;
        seen[u] = 1; out.push(u);
        if (out.length >= 8) break;
    }
    return out;
}
function applyLinkRule(message) {
    try {
        if (typeof window !== "undefined" && window.MOK_LINK_RULE === 0) return message;
        if (typeof message !== "string" || !message) return message;
        if (isLinkRuleContent(message)) return message;
        const urls = extractUrlsFromText(message);
        if (!urls.length) return message;
        const list = urls.length === 1 ? urls[0] : urls.join("\n");
        return message.replace(/\s+$/, "") + "\n\n" + LINK_RULE_TAG + "本訊息含 " + urls.length + " 條連結：\n" + list + "\n回覆前必須先實際讀取上述連結內容（web_fetch／yt_info／browser 任一），以讀到的實際內容作答；讀不到就直說讀不到及原因，不得憑標題、頻道名或記憶猜測。";
    } catch (e) { try { console.warn("[link-rule] 附加失敗，照原文送出", e); } catch (e2) {} return message; }
}
/* ===== LINK-RULE-END ===== */
async function sendUserMessage(content) {
    if (!currentAgent) {
        alert('請稍等，正在加載 Agent...');
        return;
    }
    // 🔧 確保 chatMessagesDiv 已初始化
    if (!chatMessagesDiv) {
        chatMessagesDiv = document.getElementById('chatMessages') || document.getElementById('message-list');
        if (!chatMessagesDiv) {
            console.error('[sendUserMessage] 找不到 chatMessagesDiv，無法發送訊息');
            return;
        }
    }
    // 等待圖片暫存上傳完成，確保 server_path 已就緒
    await waitForAttachmentsReady();
    // [indexPage|錄音inline定位|送出前清掉孤立 [[🎤N]]|20261023025400]
    content = sanitizeInlineTokens(content);
    let finalMessage = content;
    if (attachments.length > 0) {
        finalMessage = buildMessageWithAttachments(content);
        attachments.forEach(a => {
            if (a.preview && a.preview.startsWith('blob:') && !a.inlineTag) { /* [indexPage|對話圖片縮圖存活|有 inline 標記的圖片／錄音不可 revoke：訊息縮圖與「點擊放大」仍指向同一 blob，撤銷即破圖、新分頁 ERR_FILE_NOT_FOUND|20261025_2225(HK)] */
                try { URL.revokeObjectURL(a.preview); } catch (e) {}
            }
        });
        attachments = [];
        audioSeq = 0;   // [indexPage|錄音inline定位|每條訊息由 [[🎤1]] 起算|20261023025400]
        updateAttachmentsUI();
    }
    // [link-rule|2026-11-11] 送出前為含連結的訊息附加硬規則（失敗即原樣送出，不阻斷）
    finalMessage = applyLinkRule(finalMessage);
    // 🔧 補充輸入（插話補丁）：當前 agent 正在工作 → 把訊息併入本輪參考，不重開一輪
    if (agentStates[currentAgent] && agentStates[currentAgent].isRunning) {
        // [稚|2026-11-04|D] 送前對帳：前端燈號可能係殘留；若伺服器零 session 就當作不在工作中，
        // 直接走下面正常新回合，避免訊息被寫成⟪插話⟫卻永遠無人處理（2026-11-04 12:26 四段錄音事故）
        let _livePre = null;
        try { _livePre = await _serverLiveSessions(currentAgent); } catch (ePre) { _livePre = null; }
        if (_livePre === 0) {
            console.warn("[send] 前端以為工作中，但伺服器零 session -> 解除殘留，改走正常新回合");
            try { clearPersistedRunningAgent(currentAgent); } catch (e0) {}
            agentStates[currentAgent].isRunning = false;
            try { hideWorkingIndicator(); } catch (e0b) {}
            try { showQuoteToast("已修正殘留的「工作中」狀態，改為正常送出"); } catch (e0c) {}
        }
        const _injOk = await sendInterjectWhileWorking(finalMessage, currentAgent);
        if (_injOk) {
            appendInterjectBubble(content);
            try { showQuoteToast('[補充] 已併入本輪參考（工作中補充）'); } catch (e) {}
            return;
        }
    }
    // 🔧 僅清除當前 agent 的舊流式佔位（保留其他 agent 的背景工作中訊息）
    document.querySelectorAll('.message.assistant').forEach(el => {
        const meta = el.querySelector('.message-meta');
        if (meta && meta.innerText.includes('回應中') && meta.innerText.includes(currentAgent)) {
            el.remove();
        }
    });
    // 🔧 清除舊的 div 參考，防止舊 done 事件殘留
    currentThinkDiv[currentAgent] = null;
    currentReplyDiv[currentAgent] = null;
    currentAssistantDiv[currentAgent] = null;
    // 重置累積變數（僅當前侍女）
    accumulatedReply[currentAgent] = '';
    // 🔧 遞增世代計數器，防止舊 done 事件污染新 UI
    streamGen[currentAgent] = (streamGen[currentAgent] || 0) + 1;
    rounds[currentAgent] = [];
    currentRoundIdx[currentAgent] = -1;
    const myGen = streamGen[currentAgent];
    accumulatedThink[currentAgent] = '';

    // 🔧 新一輪發送，重置流式結束標記（允許本次正常顯示 stream-container）
    streamFinished[currentAgent] = false;

    // stream-container 已停用：這段邏輯不再建立或依賴它，避免再次干擾發送流程。
    // 清空流式內容（已經不再使用底部串流面板）
    const thinkContent = document.getElementById('think-content');
    const replyContent = document.getElementById('reply-content');
    if (thinkContent) thinkContent.textContent = '';
    if (replyContent) replyContent.textContent = '';

    // 加入使用者訊息
    const time = new Date().toLocaleTimeString();
    const escapedContent = escapeHtml(content);
    const userDiv = document.createElement('div');
    userDiv.className = 'message user';
    userDiv.dataset.id = Date.now();
    userDiv.innerHTML = `
        <div class="round-blocks-container"><div class="message-bubble" style="flex:1;">${escapedContent}</div></div>
        <div class="message-meta"><button class="copy-msg-btn" data-msg="${escapedContent.replace(/"/g, '&quot;')}" style="background:none;border:none;cursor:pointer;font-size:14px;padding:0 3px;" title="複製訊息">📋</button> ${time}</div>
    `;
    (document.getElementById("message-list") || chatMessagesDiv).appendChild(userDiv);
    // [indexPage|錄音小播放條|新訊息即時套用|20261023_0330(HK)]
    try { enhanceAudioChips(userDiv); } catch (e) {}
    const copyBtn = userDiv.querySelector('.copy-msg-btn');
    copyBtn.addEventListener('click', copyMsgHandler);
    scrollToBottom();

    // 建立助手佔位（僅供歷史記錄使用，流式內容將獨立顯示）
    const assistantDiv = document.createElement('div');
    assistantDiv.className = 'message assistant';
    assistantDiv.innerHTML = `<div class="round-blocks-container"><div class="think-container"><div style="font-size:0.7rem; color:#e0a800;">${agenticon} ${currentAgent}思考中...</div><div class="think-content"></div></div>
                            <div class="message-bubble" style="background:#3a3a3d;"></div></div>
                            <div class="message-meta">[ID:?] ${currentAgent} · 回應中</div>`;
    (document.getElementById("message-list") || chatMessagesDiv).appendChild(assistantDiv);
    assistantDiv.dataset.streamGen = streamGen[currentAgent];
    scrollToBottom();

    currentAssistantDiv[currentAgent] = assistantDiv;
    currentThinkDiv[currentAgent] = assistantDiv.querySelector('.think-content');
    currentReplyDiv[currentAgent] = assistantDiv.querySelector('.message-bubble');

    // 方案B(20260904)：底部即時串流面板已整組收掉，不再顯示

    console.log('[sendUserMessage] 發送 SSE 請求, agent=', currentAgent);
    // 🔧 使用 SSE 作為主要傳輸（繞過 Socket.IO 502），保留 socket.emit 作為 fallback
    sendViaSSE(finalMessage, currentAgent);
    // [indexPage|墊場音|訊息一送出即排三段填空，任何真實事件即收|20261127_0345(HK)]
    try { if (typeof MokFiller !== 'undefined') MokFiller.begin(currentAgent, { hasFile: !!window.__mokLastSendHasFile }); } catch (eF) {}

    // 🔧 立即標記工作中（不等 stream 事件回傳）
    persistRunningAgent(currentAgent);
    if (agentStates[currentAgent]) {
        agentStates[currentAgent].isRunning = true;
        agentStates[currentAgent].hasNewCompleted = false;
    } else {
        agentStates[currentAgent] = { isRunning: true, hasNewCompleted: false };
    }
    renderAgentList();

    // 顯示工作中指示器
    showWorkingIndicator();
}



// === 工作指示器超時防護 | idx | 修復動畫卡住不關閉 | 202607292320 ===
let _workingTimer = null;
const WORKING_TIMEOUT_MS = 5 * 60 * 1000;

// === [稚|2026-10-31|C] 前端停滯兜底：後端卡死時不再靜靜等 ===
const _STALL_WARN_MS = 180000;   // 3 分鐘零事件 → 提示
const _STALL_TICK_MS = 15000;    // 每 15 秒巡一次
const _stallLastEvt = {};        // agent -> 最後一次收到串流事件的時間

// [稚|2026-11-04|D] 工作中卡死第二道：與伺服器對帳
const _STALL_HARD_MS = 240000;
const _stallVerifyAt = {};

async function _serverLiveSessions(agent) {
    try {
        const uid = (typeof _mokUidNow === "function") ? _mokUidNow() : "";
        const r = await fetch("/api/chat/active?agent=" + encodeURIComponent(agent) + "&user_id=" + encodeURIComponent(uid), { cache: "no-store" });
        if (!r.ok) return null;
        const d = await r.json();
        if (!d || !Array.isArray(d.sessions)) return null;
        return d.sessions.length;
    } catch (e) { return null; }
}

async function _verifyAndClearRunning(ag, idle) {
    if (!ag) return;
    const nowMs = Date.now();
    if (nowMs - (_stallVerifyAt[ag] || 0) < 30000) return;
    _stallVerifyAt[ag] = nowMs;
    const live = await _serverLiveSessions(ag);
    if (live === null || live > 0) return;
    console.warn("[stall] 伺服器零 session -> 強制解除工作中", ag, Math.floor((idle || 0) / 1000) + "s");
    try { clearPersistedRunningAgent(ag); } catch (e1) {}
    if (agentStates[ag]) { agentStates[ag].isRunning = false; agentStates[ag].hasNewCompleted = true; }
    _stallLastEvt[ag] = 0;
    _stallVerifyAt[ag] = 0;
    if (ag === currentAgent) { try { hideWorkingIndicator(); } catch (e2) {} }
    try { renderAgentList(); } catch (e3) {}
    try { showQuoteToast("已自動解除「工作中」：伺服器確認該輪早已結束"); } catch (e4) {}
}

function _stallMark(agent) {
    try { if (agent) _stallLastEvt[agent] = Date.now(); } catch (e) {}
}

function _stallCheck() {
    try {
        const nowMs = Date.now();
        Object.keys(agentStates || {}).forEach(function (ag) {
            const st = agentStates[ag];
            if (!st || !st.isRunning) { _stallLastEvt[ag] = 0; return; }
            if (!_stallLastEvt[ag]) { _stallLastEvt[ag] = nowMs; return; }
            if (ag !== currentAgent) return;
            const idle = nowMs - _stallLastEvt[ag];
            if (idle < _STALL_WARN_MS) return;
            const txt = document.getElementById('workingText');
            if (!txt) return;
            // [稚|2026-11-04|D] 硬門檻到就向伺服器核實，確認結束即解除（不再只改文字）
            if (idle >= _STALL_HARD_MS) { _verifyAndClearRunning(ag, idle); }
            const mins = Math.floor(idle / 60000);
            txt.textContent = ag + ' ⚠ 已 ' + mins + ' 分鐘無新輸出（後端可能卡住，可重整頁面或叫我「繼續」）';
        });
    } catch (e) {}
}
try { setInterval(_stallCheck, _STALL_TICK_MS); } catch (e) {}
// 5 分鐘超時，防止動畫永久卡住（安全網，正常 done 事件會先到）

let _waitingForUserState = {
    agent: null,
    waitingFor: null,
    continueCode: null,
    prompt: null,
    visible: false
};

function _ensureWaitingForUserPanel() {
    let panel = document.getElementById('waitingForUserPanel');
    if (!panel) {
        const wrapper = document.getElementById('chatInputWrapper');
        if (!wrapper) return null;
        panel = document.createElement('div');
        panel.id = 'waitingForUserPanel';
        panel.style.cssText = 'display:none; margin-bottom:8px; border:1px solid #ffb703; border-radius:10px; background:rgba(255,183,3,0.08); color:#f6d27a; padding:10px 12px; font-size:0.82rem; line-height:1.5;';
        panel.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                <div>
                    <div style="font-weight:700; color:#ffd76a; margin-bottom:4px;">⏸️ 需要你補充</div>
                    <div id="waitingForUserText">等待補充中…</div>
                </div>
                <button id="waitingForUserDismissBtn" style="background:transparent; border:1px solid #ffb703; color:#ffd76a; border-radius:6px; padding:3px 8px; cursor:pointer;">關閉</button>
            </div>
        `;
        wrapper.parentNode.insertBefore(panel, wrapper);
        panel.querySelector('#waitingForUserDismissBtn')?.addEventListener('click', () => {
            hideWaitingForUserPanel();
        });
    }
    return panel;
}

function showWaitingForUserPanel(agent, waitingFor, continueCode, promptText) {
    const panel = _ensureWaitingForUserPanel();
    if (!panel) return;
    _waitingForUserState = { agent, waitingFor, continueCode, prompt: promptText || '請補充必要資訊後繼續。', visible: true };
    const textEl = document.getElementById('waitingForUserText');
    if (textEl) {
        // 🔧 /continue 已停用（_job.json 停用），不再顯示續跑碼
        const waitText = waitingFor ? `類型：${waitingFor}` : '類型：人工補充';
        textEl.innerHTML = `${promptText || '請繼續提供必要資訊。'}<br><span style="color:#f9e7a3;">${waitText}</span>`;
    }
    panel.style.display = 'block';
    const inputWrapper = document.getElementById('chatInputWrapper');
    if (inputWrapper) {
        inputWrapper.style.setProperty('display', 'block', 'important');
        inputWrapper.style.setProperty('border-color', '#ffb703', 'important');
        inputWrapper.style.setProperty('box-shadow', '0 0 0 1px rgba(255,183,3,0.45)', 'important');
    }
    const textarea = document.getElementById('chatInput');
    if (textarea) {
        textarea.placeholder = '輸入補充內容後送出，會自動回到任務繼續...';
        textarea.focus();
    }
}

function hideWaitingForUserPanel() {
    const panel = document.getElementById('waitingForUserPanel');
    if (panel) panel.style.display = 'none';
    const inputWrapper = document.getElementById('chatInputWrapper');
    if (inputWrapper) {
        inputWrapper.style.removeProperty('border-color');
        inputWrapper.style.removeProperty('box-shadow');
    }
    const textarea = document.getElementById('chatInput');
    // 20260923 indexPage 修：工作中(workHintSaved)時不可覆蓋「工作中…可追加訊息」提示
    if (textarea && !textarea.dataset.workHintSaved) textarea.placeholder = MOK_INPUT_HINT;
    _waitingForUserState.visible = false;
}

/* ===== 暫停鍵（pause_patch）：後端阻塞生成，恢復不重送、不重複計費 | 20261001 indexPage 重裝 ===== */
const _pauseState = {};   // {agent: bool} 是否暫停中
function _mokUpdatePauseBtn(agent) {
    const btn = document.getElementById('pauseBtn');
    if (!btn) return;
    const cur = (typeof currentAgent !== 'undefined') ? currentAgent : '';
    const running = !!(agent && agent === cur && typeof _activeEventSources !== 'undefined' && _activeEventSources[agent]);
    if (!running) { btn.style.display = 'none'; btn.classList.remove('paused'); return; }
    const paused = !!_pauseState[agent];
    btn.style.display = 'inline-flex';
    btn.classList.toggle('paused', paused);
    btn.title = paused ? '已暫停 · 點一下繼續輸出（不會重新發送）' : '暫停輸出（不會重新發送）';
    btn.innerHTML = paused ? '▶ 繼續' : '⏸ 暫停';
}
async function _mokPauseCtl(agent, paused) {
    try {
        const r = await fetch('/api/chat/pause', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent: agent, paused: !!paused, user_id: (typeof userId !== 'undefined' ? userId : '') })
        });
        return !!(r && r.ok);
    } catch (e) { return false; }
}
async function _mokTogglePause() {
    const agent = (typeof currentAgent !== 'undefined') ? currentAgent : '';
    if (!agent) return;
    const nowPaused = !_pauseState[agent];
    _pauseState[agent] = nowPaused;
    _mokUpdatePauseBtn(agent);
    await _mokPauseCtl(agent, nowPaused);
}
function _mokClearPause(agent) {
    if (agent && _pauseState[agent]) { _mokPauseCtl(agent, false); }
    if (agent) _pauseState[agent] = false;
    const btn = document.getElementById('pauseBtn');
    if (btn) { btn.style.display = 'none'; btn.classList.remove('paused'); }
}
(function _mokBindPauseBtn() {
    function _bind() {
        const btn = document.getElementById('pauseBtn');
        if (btn && !btn.dataset.mokPauseBound) {
            btn.dataset.mokPauseBound = '1';
            btn.addEventListener('click', function (ev) { ev.preventDefault(); _mokTogglePause(); });
        }
    }
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', _bind); } else { _bind(); }
})();

function showWorkingIndicator() {
    try { _mokUpdatePauseBtn((typeof currentAgent !== 'undefined') ? currentAgent : ''); } catch (e) {}
    const indicator = document.getElementById('workingIndicator');
    const inputWrapper = document.getElementById('chatInputWrapper');
    if (indicator) indicator.style.setProperty("display", "flex", "important");
    // 🔧 補充輸入（插話補丁）：工作中輸入框保持可用，訊息會併入本輪
    if (inputWrapper && !_waitingForUserState.visible) inputWrapper.style.setProperty("display", "block", "important");
    try {
        const _taWork = document.getElementById('chatInput');
        if (_taWork && !_taWork.dataset.workHintSaved) {
            _taWork.dataset.workHintPrev = _taWork.placeholder ? _taWork.placeholder : '';
            _taWork.dataset.workHintSaved = '1';
            _taWork.placeholder = '工作中…可追加訊息（會併入本輪繼續，不開新對話）';
        }
    } catch (e) {}
    hideWaitingForUserPanel();
    // 更新 3D 角色頭部 icon 為當前 agent
    const headIcon = document.getElementById('workHeadIcon');
    if (headIcon && currentAgent && agentIcons[currentAgent]) {
        headIcon.textContent = agentIcons[currentAgent];
    }
    // 更新工作中文字為當前 agent 名稱 | idx | 移除硬寫「侍女」改為動態 agent 名 | 202607300150
    const workingText = document.getElementById('workingText');
    if (workingText && currentAgent) {
        workingText.textContent = currentAgent + ' 工作中...';
    }
    // 🔧 超時防護：5 分鐘後自動關閉（防止 done 事件遺失導致動畫卡住）
    if (_workingTimer) clearTimeout(_workingTimer);
    _workingTimer = setTimeout(() => {
        // [稚|2026-10-31|C] 舊版這裡靜默關閉指示器，等於把「卡住」扮成「完成」；
        // 現在保留指示器並明確講出停滯，直到真的 done 事件或主人重整。
        console.warn('工作中指示器超時（5分鐘）→ 改為停滯提示，不再靜默關閉');
        const _t = document.getElementById('workingText');
        if (_t) _t.textContent = (currentAgent || '') + ' ⚠ 已超過 5 分鐘未收尾（後端可能卡住，可重整頁面或叫我「繼續」）';
    }, WORKING_TIMEOUT_MS);
}

// 隱藏工作中指示器，顯示輸入框
function hideWorkingIndicator() {
    // [indexPage|墊場音|收工／超時／中止路徑一律收聲，避免殘留|20261127_0345(HK)]
    try { if (typeof MokFiller !== 'undefined') MokFiller.stop((typeof currentAgent !== 'undefined') ? currentAgent : ''); } catch (eF3) {}
    try { _mokClearPause((typeof currentAgent !== 'undefined') ? currentAgent : ''); } catch (e) {}
    const indicator = document.getElementById('workingIndicator');
    const inputWrapper = document.getElementById('chatInputWrapper');
    if (indicator) indicator.style.setProperty("display", "none", "important");
    if (inputWrapper && !_waitingForUserState.visible) {
        inputWrapper.style.setProperty("display", "block", "important");
    }
    // 🔧 補充輸入：還原輸入框提示文字
    try {
        const _taHide = document.getElementById('chatInput');
        if (_taHide && _taHide.dataset.workHintSaved) {
            _taHide.placeholder = _taHide.dataset.workHintPrev ? _taHide.dataset.workHintPrev : MOK_INPUT_HINT;
            _taHide.removeAttribute('data-work-hint-saved');
            _taHide.removeAttribute('data-work-hint-prev');
        }
    } catch (e) {}
    // 🔧 清除超時計時器
    if (_workingTimer) {
        clearTimeout(_workingTimer);
        _workingTimer = null;
    }
}

// ===========================================================
// === 重啟警告系統 | idx | 202607290024 ===
// ===========================================================

// 檢查 LLM 回覆是否需要重啟 pm2/mokagi
function checkRestartWarning(text) {
    if (!text || typeof text !== "string") return false;
    const hasPm2 = /重啟.*pm2|restart.*pm2|pm2.*重啟|pm2.*restart/i.test(text);
    const hasMokagi = /重啟.*mokagi|restart.*mokagi|mokagi.*重啟|mokagi.*restart/i.test(text);
    return hasPm2 && hasMokagi;
}

// 觸發重啟警告：左側面板動畫 + 對話框
function triggerRestartWarning(agent, reply) {
    const sidebar = document.getElementById("agentSidebar");
    if (sidebar) sidebar.classList.add("restart-warning");
    const activeItem = document.querySelector(".agent-item.active");
    if (activeItem) activeItem.classList.add("restart-warning");
    if (!chatMessagesDiv) chatMessagesDiv = document.getElementById("message-list");
    if (!chatMessagesDiv) return;
    const warningDiv = document.createElement("div");
    warningDiv.className = "message assistant restart-dialog";
    warningDiv.id = "restartWarningDialog";
    warningDiv.innerHTML = "<button class=\"restart-dismiss-btn\" onclick=\"clearRestartWarning()\" title=\"關閉警告\">✕</button>" +
        "<div class=\"message-bubble\">" +
        "<span class=\"restart-icon\">⚠️</span> " +
        "<span class=\"restart-text\">🛑 需要手動重啟！</span><br><br>" +
        "<span style=\"color:#ffaaaa;\">LLM 輸出中包含重啟指令，但系統無法自動執行。</span><br>" +
        "<span style=\"color:#ff9999;\">請在終端機手動執行：</span><br>" +
        "<code style=\"background:#0d0d0d; color:#ff6b6b; padding:6px 12px; border-radius:6px; display:inline-block; margin:6px 0; font-size:0.95rem;\">pm2 restart mokagi</code><br>" +
        "<span style=\"color:#ff9999; font-size:0.8rem;\">或分別重啟 pm2 和 mokagi 服務。</span>" +
        "</div>" +
        "<div class=\"message-meta\">⚠️ 系統警告 · " + new Date().toLocaleString() + "</div>";
    chatMessagesDiv.appendChild(warningDiv);
    chatMessagesDiv.scrollTo({ top: chatMessagesDiv.scrollHeight, behavior: "smooth" });
}

// 關閉重啟警告
function clearRestartWarning() {
    const sidebar = document.getElementById("agentSidebar");
    if (sidebar) sidebar.classList.remove("restart-warning");
    const activeItem = document.querySelector(".agent-item.restart-warning");
    if (activeItem) activeItem.classList.remove("restart-warning");
    const dialog = document.getElementById("restartWarningDialog");
    if (dialog) dialog.remove();
}
// ===========================================================

function stopGeneration() {
    if (!window.MOK_IS_ADMIN) { alert('🔒 主人重啟僅限 admin 操作'); return; }
    // 🔧 取消所有正在進行的 SSE 請求（所有 agent）
    for (const [agent, ctrl] of Object.entries(_activeSSEControllers)) {
        ctrl.abort();
        console.log(`[stopGeneration] 已取消 ${agent} 的 SSE 請求`);
    }
    for (const agent of Object.keys(_activeSSEControllers)) {
        delete _activeSSEControllers[agent];
        clearPersistedRunningAgent(agent);
        if (agentStates[agent]) agentStates[agent].isRunning = false;
    }
    clearPersistedRunningAgent();
    Object.keys(agentStates).forEach(agent => { agentStates[agent].isRunning = false; });
    renderAgentList();
    hideWorkingIndicator();
    // 觸發後端「主人重啟」：完整重啟 mokagi（所有子進程 + 本體，重載全部程式碼與補丁），不碰 pm2、不觸發守衛
    try { _showRestartNotice('🔄 主人重啟中（重載所有服務與補丁），完成後自動刷新…'); } catch (e) {}
    socket.emit('stop_generation');
    // 輪詢直到新 Web 起來，再刷新（避免重整時服務還沒好）
    const _srT0 = Date.now();
    const _srTimer = setInterval(function () {
        if (Date.now() - _srT0 > 45000) { clearInterval(_srTimer); location.reload(); return; }
        fetch('/api/whoami', { cache: 'no-store' }).then(function (r) {
            if (r && r.ok) { clearInterval(_srTimer); location.reload(); }
        }).catch(function () {});
    }, 1200);
}

    // 文件樹
    async function fetchTree() {
        const treeContainer = document.getElementById('tree-root');
        const haveOnline = document.getElementById('haveOnline');
        // 🔒 非 admin：/api/tree 受機密閘保護（403）；直接給明確提示，勿再誤顯示「被XX趕出房間了」
        if (!window.MOK_IS_ADMIN) {
            if (treeContainer) treeContainer.textContent = '🚫 主機文件樹僅限 admin；會員請用「🏠 房間」檢視自己的房間';
            return;
        }

        
        if (!treeContainer) return;
        try {
            console.log('fetchTree 被呼叫');
            const response = await fetch('/api/tree');
            console.log('API 回應:', response);
            // 2026-10-01 indexPage：後端若回 HTML（500／524 等錯誤頁）會讓 response.json() 丟
            // 「Unexpected token '<'」；改成先讀文字再自行 parse，錯誤訊息才看得懂。
            const _raw = await response.text();
            let data;
            try { data = JSON.parse(_raw); }
            catch (_e) { throw new Error('伺服器回應非 JSON（HTTP ' + response.status + '）：' + _raw.slice(0, 120)); }
            console.log('樹資料:', data);
            if (!response.ok || !data || !Array.isArray(data.tree)) {
                throw new Error((data && data.error) || ('HTTP ' + response.status));
            }
            renderTree(data.tree, treeContainer);
        } catch (err) {
            //檢查是否連線失敗
            treeContainer.innerHTML = '加載失敗：' + ((err && err.message) ? err.message : err);
            // 載入失敗只留在文件樹容器內，不覆寫聊天室 header（#haveOnline 是整個 header）
        }
    }
    function renderTree(nodes, container) {
        container.innerHTML = '';
        const ul = document.createElement('ul');
        nodes.forEach(node => {
            const li = document.createElement('li');
            const span = document.createElement('span');
            span.className = node.is_dir ? 'dir' : 'file';
            span.innerText = node.name;
            li.appendChild(span);
            if (node.is_dir) {
                const childUl = document.createElement('ul');
                childUl.style.display = 'none';
                span.classList.add('collapsed');
                // 2026-09-30：一律惰性展開 —— 初始渲染不再預建任何子層，
                // 收合狀態下完全不掃描；展開時才建/抓子層（見下方 span.onclick）。
                li._childNodes = (Array.isArray(node.children) && node.children.length) ? node.children : null;
                li.appendChild(childUl);
                span.onclick = async (e) => {
                    e.stopPropagation();
                    const isHidden = childUl.style.display === 'none';
                    if (isHidden) {
                        // 惰性載入：展開資料夾時才向後端掃描該層（看才掃描）
                        if (!childUl.dataset.loaded && !childUl.dataset.loading) {
                            childUl.dataset.loading = '1';
                            try {
                                if (li._childNodes) {
                                    // 後端已附子層資料 → 直接建，省一次往返
                                    renderTree(li._childNodes, childUl);
                                } else {
                                    const res = await fetch('/api/tree?path=' + encodeURIComponent(node.path));
                                    const data = await res.json();
                                    renderTree(data.tree || [], childUl);
                                }
                                childUl.dataset.loaded = '1';
                            } catch (err) {
                                console.error('載入子目錄失敗', node.path, err);
                            } finally {
                                delete childUl.dataset.loading;
                            }
                        }
                        childUl.style.display = 'block';
                        span.classList.remove('collapsed');
                    } else {
                        childUl.style.display = 'none';
                        span.classList.add('collapsed');
                    }
                    setCurrentDirectory(node.path);
                };
            } else {
                span.onclick = async (e) => {
                    e.stopPropagation();
                    await loadFile(node.path, node.name);
                };
            }
            li.onclick = e => e.stopPropagation();
            ul.appendChild(li);
        });
        container.appendChild(ul);
    }

    

// ===== Monaco 編輯器內容輔助（自動處理初始化 + 自動保存監聽）=====
let _monacoSaveTimeout = null;
let _monacoSaveTargetPath = null;
let _isProgrammaticSet = false;
function setEditorContent(value, language) {
    const container = document.getElementById('file-editor');
    if (!container) return;
    const lang = language || getLanguageFromPath(window.currentFilePath || '');
    
    function doInit() {
        window.monacoHelp.init(container, value, lang);
        // 綁定自動保存監聽
        if (window.monacoHelp._editor) {
            window.monacoHelp._editor.getModel().onDidChangeContent(function() {
                if (_isProgrammaticSet) return;
                const status = document.getElementById('save-status');
                if (status) {
                    status.textContent = '⏳ 儲存中...';
                    status.style.color = '#e0a800';
                }
                clearTimeout(_monacoSaveTimeout);
                _monacoSaveTargetPath = window.currentFilePath;
                _monacoSaveTimeout = setTimeout(() => {
                    saveFileContent(true, _monacoSaveTargetPath);
                    const s = document.getElementById('save-status');
                    if (s) { s.textContent = '✅ 已儲存'; s.style.color = '#69db7c'; }
                }, 800);
            });
        }
    }
    
    if (!window.monacoHelp._editor || window.monacoHelp._container !== container) {
        clearTimeout(_monacoSaveTimeout);
        window.monacoHelp.dispose();
        if (window._monacoReady) {
            doInit();
        } else {
            whenMonacoReady(doInit);
        }
    } else {
        _isProgrammaticSet = true;
        try {
            window.monacoHelp.setValue(value);
            window.monacoHelp.setLanguage(lang);
        } finally {
            _isProgrammaticSet = false;
        }
    }
}
function getEditorContent() {
    return window.monacoHelp.getValue();
}


async function loadFile(path, name, silent = false) {
    // 檢查必要元素
    if (!imageViewer || !videoViewer || !currentFilenameSpan) return;

    const mediaView = document.getElementById('media-view');
    const editorArea = document.getElementById('editor-area');
    const editFilenameSpan = document.getElementById('current-filename');
    const htmlPreview = document.getElementById('html-preview');
    const modeToggleBar = document.getElementById('mode-toggle-bar');
    const modeFilename = document.getElementById('mode-filename');
    const previewBtn = document.getElementById('previewModeBtn');
    const editBtn = document.getElementById('editModeBtn');
    if (!mediaView || !editorArea || !htmlPreview || !modeToggleBar) return;

    // 重置顯示狀態
    imageViewer.style.display = 'none';
    videoViewer.style.display = 'none';
    if (audioViewer) { audioViewer.pause(); }
    audioViewer.style.display = 'none';
    htmlPreview.style.display = 'none';
    mediaView.style.display = 'block';   // 預設顯示媒體區（但內部元素隱藏）
    editorArea.style.display = 'none';
    modeToggleBar.style.display = 'none';

    // 更新檔名
    currentFilenameSpan.innerText = name;
    if (editFilenameSpan) editFilenameSpan.innerText = name;
    if (modeFilename) modeFilename.textContent = name;

    // 記錄目前檔案路徑
    clearTimeout(_monacoSaveTimeout);
    window.currentFilePath = path;

    const ext = name.split('.').pop().toLowerCase();
    const rawUrl = `/api/raw/${encodeURIComponent(path)}`;

    // ---- 輔助：更新路徑輸入框 ----
    function updatePathInput() {
        const pathInput = document.getElementById('edit-filename-input');
        if (pathInput) pathInput.value = path;
    }

    // ---- 處理圖片 ----
    if (['jpg','jpeg','png','gif','webp','svg'].includes(ext)) {
        imageViewer.src = rawUrl;
        imageViewer.style.display = 'block';
        videoViewer.style.display = 'none';
        htmlPreview.style.display = 'none';
        editorArea.style.display = 'none';
        mediaView.style.display = 'block';
        modeToggleBar.style.display = 'none';
        updatePathInput();
        return;
    }
    // ---- 處理影片 ----
    else if (['mp4','webm','ogg','ml3'].includes(ext)) {
        videoViewer.src = rawUrl;
        videoViewer.style.display = 'block';
        imageViewer.style.display = 'none';
        htmlPreview.style.display = 'none';
        videoViewer.load();
        editorArea.style.display = 'none';
        mediaView.style.display = 'block';
        modeToggleBar.style.display = 'none';
        updatePathInput();
        return;
    }

    // ---- 處理音訊 ----
    else if (['mp3','wav','m4a','aac','flac','oga','opus','weba'].includes(ext)) {
        audioViewer.src = rawUrl;
        audioViewer.style.display = 'block';
        videoViewer.style.display = 'none';
        imageViewer.style.display = 'none';
        htmlPreview.style.display = 'none';
        audioViewer.load();
        audioViewer.play().catch(() => {});
        editorArea.style.display = 'none';
        mediaView.style.display = 'block';
        modeToggleBar.style.display = 'none';
        updatePathInput();
        return;
    }

    // ---- 處理 HTML 檔案（預覽/編輯） ----
    if (ext === 'html' || ext === 'htm') {
        // 載入檔案內容
        let content = '';
        try {
            const response = await fetch(`/api/file/${encodeURIComponent(path)}`, { cache: 'no-store' });
            const data = await response.json();
            if (data.error) {
                console.error('載入檔案內容-讀取檔案失敗: ' + data.error);
                //alert('讀取檔案失敗: ' + data.error);
                return;
            }
            content = data.content;
            if (!content && content !== 0) {
                console.error("載入檔案內容-檔案內容為空，略過 setEditorContent");
                return;
            }
            currentHtmlContent = content;
        } catch (err) {
            console.error('載入檔案內容-連線失敗: ' + err);
            //alert('連線失敗');
            return;
        }

        // 顯示模式切換列
        modeToggleBar.style.display = 'flex';
        mediaView.style.display = 'block';   // 顯示媒體區（內部切換）
        editorArea.style.display = 'none';   // 預設隱藏編輯器

        // 預設為預覽模式
        currentFileMode = 'preview';
        previewBtn.className = 'mode-btn active';
        previewBtn.style.background = '#4ec9b0';
        editBtn.className = 'mode-btn';
        editBtn.style.background = '#2d2d30';

        // 設定 Monaco 編輯器內容（HTML 模式）
        setEditorContent(content, 'html');
        // 顯示預覽
        htmlPreview.style.display = 'block';
        htmlPreview.srcdoc = content;
        // 隱藏圖片/影片
        imageViewer.style.display = 'none';
        videoViewer.style.display = 'none';
        // 隱藏編輯器
        editorArea.style.display = 'none';

        updatePathInput();

        // ---- 綁定切換按鈕事件（避免重複綁定） ----
        const newPreviewBtn = previewBtn.cloneNode(true);
        const newEditBtn = editBtn.cloneNode(true);
        previewBtn.parentNode.replaceChild(newPreviewBtn, previewBtn);
        editBtn.parentNode.replaceChild(newEditBtn, editBtn);

        newPreviewBtn.addEventListener('click', function() {
            if (currentFileMode === 'preview') return;
            // 若編輯器內容有變，更新 currentHtmlContent
            const editorContent = getEditorContent();
            if (editorContent !== currentHtmlContent) {
                currentHtmlContent = editorContent;
            }
            currentFileMode = 'preview';
            newPreviewBtn.className = 'mode-btn active';
            newPreviewBtn.style.background = '#4ec9b0';
            newEditBtn.className = 'mode-btn';
            newEditBtn.style.background = '#2d2d30';
            // 顯示預覽 iframe，並顯示 media-view 容器
            htmlPreview.style.display = 'block';
            htmlPreview.srcdoc = currentHtmlContent;
            mediaView.style.display = 'block';   // 恢復顯示媒體區
            editorArea.style.display = 'none';
        });
        newEditBtn.addEventListener('click', function() {
            if (currentFileMode === 'edit') return;
            currentFileMode = 'edit';
            newEditBtn.className = 'mode-btn active';
            newEditBtn.style.background = '#4ec9b0';
            newPreviewBtn.className = 'mode-btn';
            newPreviewBtn.style.background = '#2d2d30';
            // 隱藏預覽 iframe，並隱藏整個 media-view 容器
            htmlPreview.style.display = 'none';
            mediaView.style.display = 'none';    // 🔥 關鍵：隱藏 media-view
            editorArea.style.display = 'flex';
            // 確保編輯器內容為最新
            setEditorContent(currentHtmlContent, 'html');
        });
        // 保存按鈕的儲存功能仍沿用原有的 saveFileContent
        return;
    }

    // ---- 其他文字檔案（可編輯） ----
    const textExts = ['txt','md','json','jsonl','js','css','py','cpp','c','java','go','rs','sh','yml','yaml','cfg','conf','ini','env','toml','bat','ps1','xml','csv'];
    let isTextFile = textExts.includes(ext);
    if (!isTextFile && name.startsWith('.')) {
        isTextFile = true;
    }

    if (isTextFile) {
        mediaView.style.display = 'none';
        editorArea.style.display = 'flex';
        modeToggleBar.style.display = 'none';
        try {
            const response = await fetch(`/api/file/${encodeURIComponent(path)}`, { cache: 'no-store' });
            const data = await response.json();
            if (data.error) {
                console.error('文字檔案可編輯-讀取檔案失敗: ' + data.error);
                // alert('讀取檔案失敗: ' + data.error);
                editorArea.style.display = 'none';
                updatePathInput();
                return;
            }
            if (!data.content && data.content !== 0) {
                console.error('文字檔案可編輯-檔案內容為空，略過 setEditorContent');
                editorArea.style.display = 'none';
                updatePathInput();
                return;
            }
            setEditorContent(data.content);
            if (!editorArea.style.height || editorArea.style.height === 'auto') {
                editorArea.style.height = '150px';
            }
        } catch (err) {
            console.error('文字檔案可編輯-連線失敗: ' + err);
            // alert('連線失敗');
            editorArea.style.display = 'none';
            updatePathInput();
            return;
        }
        updatePathInput();
        return;
    }

    // ---- 其他類型（不支援） ----
    mediaView.style.display = 'none';
    editorArea.style.display = 'none';
    modeToggleBar.style.display = 'none';
    if (!silent) console.warn('不支援的檔案類型: ' + ext);
        
        //alert('不支援的檔案類型');
    updatePathInput();
    // 更新當前目錄並儲存編輯器狀態
    const _dir = path.includes('/') ? path.substring(0, path.lastIndexOf('/')) : '';
    setCurrentDirectory(_dir);
    const _content = getEditorContent();
    saveEditorState(path, name, _content);
}
    





// ===== 當前目錄（用於新建檔案/資料夾）=====
let currentDirectory = '';

// 更新當前目錄（點擊目錄時調用）
function setCurrentDirectory(path) {
    currentDirectory = path;
    const dirPathEl = document.getElementById('current-dir-path');
if (dirPathEl) {
    dirPathEl.textContent = '/' + (path || '');
}
    // 移除對 edit-filename-input 的更新，避免幹擾 loadFile 的路徑顯示
}

// ===== 新建檔案 =====
async function createNewFile() {
    const name = prompt('請輸入新檔案名稱（例如 筆記.md）：');
    if (!name) return;
    const dir = currentDirectory || '';
    const fullPath = dir ? dir + '/' + name : name;
    try {
        const { res, data } = await mokSaveFileRequest(fullPath, '');
        if (data.status === 'ok') {
            // 重新整理樹
            fetchTree();
            // 開啟檔案
            loadFile(fullPath, name);
            // 儲存狀態（含路徑）
            saveEditorState(fullPath, name, '');
        } else {
            alert('建立檔案失敗：' + (data.error || '未知錯誤'));
        }
    } catch (err) {
        alert('連線錯誤：' + err.message);
    }
}

// ===== 新建資料夾 =====
async function createNewFolder() {
    const name = prompt('請輸入新資料夾名稱：');
    if (!name) return;
    const dir = currentDirectory || '';
    const fullPath = dir ? dir + '/' + name : name;
    try {
        const res = await fetch('/api/create_folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: fullPath })
        });
        const data = await res.json();
        if (data.status === 'ok') {
            fetchTree();
        } else {
            alert('建立資料夾失敗：' + (data.error || '未知錯誤'));
        }
    } catch (err) {
        alert('連線錯誤：' + err.message);
    }
}

// ===== 貼上剪貼簿（Monaco 版本）=====
async function pasteClipboard() {
    try {
        const text = await navigator.clipboard.readText();
        if (window.monacoHelp._editor) {
            window.monacoHelp.pasteAtCursor(text);
        }
    } catch (err) {
        alert('無法讀取剪貼簿：' + err.message);
    }
}

// ===== 儲存編輯狀態（localStorage）=====
function saveEditorState(path, name, content) {
    if (!currentAgent) return;
    const key = 'editor_state_' + currentAgent;
    try {
        localStorage.setItem(key, JSON.stringify({ path, name, content }));
    } catch (e) {}
}

// ===== 載入編輯狀態（localStorage）=====
async function loadEditorState() {
    if (!currentAgent) return;
    if (!imageViewer || !videoViewer || !currentFilenameSpan) return;
    const key = 'editor_state_' + currentAgent;
    let state = null;
    try {
        const raw = localStorage.getItem(key);
        if (raw) state = JSON.parse(raw);
    } catch (e) {}
    if (state && state.path) {
        // 從伺服器載入最新內容（await 後即為最新內容，避免 localStorage 舊內容覆蓋造成「回到修改前」）
        await loadFile(state.path, state.name);
        // 更新儲存按鈕的顯示
        const filenameSpan = document.getElementById('current-filename');
        if (filenameSpan) filenameSpan.textContent = state.name;
        // ===== 更新路徑輸入框 =====
        const pathInput = document.getElementById('edit-filename-input');
        if (pathInput) pathInput.value = state.path;
        window.currentFilePath = state.path;
    } else {
        // 尚未選擇檔案時保持編輯區空白，避免以空路徑建立檔案。
        return;
    }
}



// ===== 2026-10-08 凜：存檔 JSON 防呆（前端先驗，壞 JSON 不送出請求）=====
// 回傳 null = 通過；回傳字串 = 錯誤訊息（呼叫端負責提示，且不送出請求）
// ===== 存檔端點選擇器（indexPage|2026-10-17|點段檔（各房間憑證，如 .衍）存檔被 /api/create_file 硬閘 403，統一改走 admin 憑證通道；非點段檔行為完全不變|新增 mokIsDotPath / mokSaveFileRequest，並改 5 處存檔呼叫改用它|20261017011049(HK)）=====
// 背景：後端 2026-10-11b「A案」把寫入端閘死（/api/create_file、/api/save_file 永不傳 privileged），
//       點開頭憑證檔一律 403（刻意設計，不鬆綁）；主人核可的正式通道是 /api/admin/write_credential
//       （僅 admin、寫前自動備份、逐筆記審計）。此處只把前端的「存哪個端點」補上，不改任何閘門語意。
// 判定規則與後端 _is_dot_path() 完全一致：除第一段外，任一段以「.」開頭即視為點段。
function mokIsDotPath(path) {
    var segs = String(path || '').replace(/\\/g, '/').split('/').filter(function (s) { return s && s !== '.'; });
    if (segs.length <= 1) return false;
    for (var i = 1; i < segs.length; i++) { if (segs[i].charAt(0) === '.') return true; }
    return false;
}
// 統一存檔入口：自動挑端點，回傳 {res, data}，呼叫端沿用原本的 data.status / res.status 寫法。
async function mokSaveFileRequest(path, content) {
    var endpoint = mokIsDotPath(path) ? '/api/admin/write_credential' : '/api/create_file';
    var res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: path, content: content })
    });
    var data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (data.status !== 'ok') {
        var raw = String(data.error || '');
        if (/forbidden/i.test(raw)) {
            data.error = '🔒 這是憑證檔（點段檔），僅管理員可修改';
        } else if (!data.error) {
            data.error = 'HTTP ' + res.status;
        }
    }
    return { res: res, data: data };
}


function mokValidateJsonForSave(path, content) {
    if (!path || !/\.json$/i.test(path)) return null;
    if (content === null || content === undefined) return null;
    if (typeof content !== 'string') return null;
    const probe = content.replace(/^\uFEFF/, '').trim();
    if (probe === '') return null; // 空內容放行（新建檔案／清空流程另有把關）
    try {
        JSON.parse(probe);
        return null;
    } catch (e) {
        return (e && e.message) ? e.message : '無法解析的 JSON';
    }
}

// ===== saveFileContent（支援靜默模式，且若檔案不存在則自動建立）=====
saveFileContent = async function(silent = false, expectedPath = null) {
    const filenameSpan = document.getElementById('current-filename');
    const path = window.currentFilePath;
    if (!path) {
        if (!silent) alert('沒有打開任何文件');
        return;
    }
    if (expectedPath && expectedPath !== path && expectedPath !== window.currentFilePath) {
        console.warn("Auto-save cancelled: path changed (" + expectedPath + " -> " + path + ")");
        return;
    }
    const content = getEditorContent();
    if (!content && !window.monacoHelp._editor) {
        console.warn("Auto-save cancelled: editor not initialized");
        return;
    }
    // 空內容防護：如果內容為空且檔案原本有內容則彈出確認
    if (!content || content.trim() === '') {
        try {
            const checkRes = await fetch(`/api/file/${encodeURIComponent(path)}`, { cache: 'no-store' });
            const checkData = await checkRes.json();
            if (!checkData.error && checkData.content && checkData.content.trim() !== '') {
                if (silent) {
                    console.warn("Auto-save cancelled: 內容為空但原始檔案有內容，靜默模式下略過儲存");
                    return;
                }
                const confirmed = confirm('⚠️ 檔案「' + (filenameSpan ? filenameSpan.textContent : path) + '」原本有內容，你現在要儲存空白內容。確定要清空此檔案嗎？');
                if (!confirmed) return;
            }
        } catch (e) {
            console.warn('無法檢查原始檔案內容，跳過空內容防護:', e);
        }
    }
    // 2026-10-08 凜：前端 JSON 防呆 — 壞 JSON 直接提示、不送出請求
    const _jsonErr = mokValidateJsonForSave(path, content);
    if (_jsonErr) {
        if (!silent) alert('❌ 這不是有效的 JSON，已取消儲存：\n' + _jsonErr + '\n\n（壞資料不會寫入，請修正後再存）');
        else console.warn('Auto-save cancelled: invalid JSON — ' + _jsonErr);
        return;
    }
    try {
        // 先嘗試儲存（若檔案不存在，後端會自動建立？我們統一用 save_file 但它不會建立，所以先檢查）
        // 我們改為先呼叫 /api/create_file 確保存在，再呼叫 /api/save_file
        // 但為了簡化，我們直接使用 create_file 並帶入內容（upsert）
        const { res, data } = await mokSaveFileRequest(path, content);
        if (data.status === 'ok') {
            if (!silent) alert('✅ 檔案已儲存');
            // 更新狀態（時間戳等）
            const displayName = (filenameSpan && filenameSpan.textContent) || (currentFilenameSpan && currentFilenameSpan.textContent) || path.split("/").pop() || path;
            saveEditorState(path, displayName, content);
            // 更新儲存狀態顯示
            const status = document.getElementById('save-status');
            if (status) {
                status.textContent = '✅ 已儲存';
                status.style.color = '#69db7c';
            }
            // 重新整理文件樹（可選）
            fetchTree();
        } else {
            if (!silent) alert('❌ 儲存失敗：' + (data.error || '未知錯誤'));
        }
    } catch (err) {
        if (!silent) alert('❌ 請求失敗：' + err.message);
    }
};










function initContentResize() {
    const handle = document.getElementById('content-resize-handle');
    const contentArea = document.getElementById('content-area');
    const container = document.getElementById('toolsContent');
    if (!handle || !contentArea || !container) return;

    let startY, startHeight;

    function startDrag(clientY) {
        startY = clientY;
        startHeight = contentArea.offsetHeight;
        document.body.style.userSelect = 'none';
        document.body.style.touchAction = 'none';
    }

    function onDrag(clientY) {
        const delta = startY - clientY;          // 向上拖 → 增加高度
        const containerHeight = container.clientHeight;
        let newHeight = startHeight + delta;
        // 限制範圍 10% ~ 90%
        const minHeight = containerHeight * 0.05;
        const maxHeight = containerHeight * 1;
        newHeight = Math.min(Math.max(newHeight, minHeight), maxHeight);
        contentArea.style.height = newHeight + 'px';
        // 上方樹區會自動 flex:1 填滿其餘空間
    }

    function endDrag() {
        document.body.style.userSelect = '';
        document.body.style.touchAction = '';
    }

    // 綁定拖拽事件到指定元素（向上拖 → content-area 高度增加）
    function bindDrag(el) {
        if (!el) return;
        el.addEventListener('mousedown', (e) => {
            // 若點在按鈕上，保留按鈕點擊功能，不啟動拖拽
            if (e.target && (e.target.tagName === 'BUTTON' || e.target.closest('button'))) return;
            e.preventDefault();
            startDrag(e.clientY);
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });
        el.addEventListener('touchstart', (e) => {
            if (e.target && (e.target.tagName === 'BUTTON' || e.target.closest('button'))) return;
            e.preventDefault();
            const touch = e.touches[0];
            startDrag(touch.clientY);
            document.addEventListener('touchmove', onTouchMove);
            document.addEventListener('touchend', onTouchEnd);
        });
    }
    function onMouseMove(e) { onDrag(e.clientY); }
    function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        endDrag();
    }
    function onTouchMove(e) {
        e.preventDefault();
        const touch = e.touches[0];
        onDrag(touch.clientY);
    }
    function onTouchEnd() {
        document.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('touchend', onTouchEnd);
        endDrag();
    }

    // 可拖拽調整高度的位置：原本的把手 + content-area 頂部（🌐 預覽 / ✏️ 編輯 那一列）
    bindDrag(handle);
    bindDrag(document.getElementById('mode-toggle-bar'));

    // 初始設為 50%
    contentArea.style.height = '50%';
}

function initInputResize() {
    const handle = document.getElementById('inputResizeHandle');
    const inputWrapper = document.getElementById('chatInputWrapper');
    if (!handle || !inputWrapper) return;

    let startY, startHeight;

    function startDrag(clientY) {
        startY = clientY;
        startHeight = inputWrapper.offsetHeight;
        document.body.style.userSelect = 'none';
        document.body.style.touchAction = 'none';
        handle.style.animation = 'none';
        handle.style.transform = 'scale(1.4)';
        handle.style.background = 'radial-gradient(circle, #10d8df 30%, transparent 70%)';
        handle.style.boxShadow = '0 0 20px #4ec9b0, 0 0 40px #4ec9b060';
    }

    function onDrag(clientY) {
        const delta = startY - clientY;          // 向上拖 → 增加高度
        let newHeight = startHeight + delta;
        // 限制範圍：最小 60px，最大 50vh
        const maxHeight = window.innerHeight * 0.5;
        newHeight = Math.max(60, Math.min(maxHeight, newHeight));
        inputWrapper.style.height = newHeight + 'px';
        inputWrapper.style.flexShrink = '0';
    }

    function endDrag() {
        document.body.style.userSelect = '';
        document.body.style.touchAction = '';
        handle.style.animation = '';
        handle.style.transform = '';
        handle.style.background = '';
        handle.style.boxShadow = '';
    }

    // 滑鼠事件
    handle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        startDrag(e.clientY);
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    });
    function onMouseMove(e) { onDrag(e.clientY); }
    function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        endDrag();
    }

    // 觸控事件
    handle.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const touch = e.touches[0];
        startDrag(touch.clientY);
        document.addEventListener('touchmove', onTouchMove);
        document.addEventListener('touchend', onTouchEnd);
    });
    function onTouchMove(e) {
        e.preventDefault();
        const touch = e.touches[0];
        onDrag(touch.clientY);
    }
    function onTouchEnd() {
        document.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('touchend', onTouchEnd);
        endDrag();
    }
}
























































function initEditorPathResize() {
    const handle = document.getElementById('editor-path-resize-handle');
    const pathRow = document.getElementById('editor-path-row');
    const editorArea = document.getElementById('editor-area');
    if (!handle || !pathRow || !editorArea) return;

    let startY, startHeight;

    function startDrag(clientY) {
        startY = clientY;
        startHeight = pathRow.offsetHeight;
        document.body.style.userSelect = 'none';
        document.body.style.touchAction = 'none';
    }

    function onDrag(clientY) {
        const delta = clientY - startY;          // drag down -> taller
        const areaHeight = editorArea.clientHeight;
        let newHeight = startHeight + delta;
        // clamp: at least one line, at most 70% of editor area
        const minHeight = 24;
        const maxHeight = Math.max(areaHeight * 0.7, minHeight);
        newHeight = Math.min(Math.max(newHeight, minHeight), maxHeight);
        pathRow.style.height = newHeight + 'px';
    }

    function endDrag() {
        document.body.style.userSelect = '';
        document.body.style.touchAction = '';
    }

    // mouse
    handle.addEventListener('mousedown', (e) => {
        startDrag(e.clientY);
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
        e.preventDefault();
    });
    function onMouseMove(e) { onDrag(e.clientY); }
    function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        endDrag();
    }

    // touch
    handle.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const touch = e.touches[0];
        startDrag(touch.clientY);
        document.addEventListener('touchmove', onTouchMove);
        document.addEventListener('touchend', onTouchEnd);
    });
    function onTouchMove(e) {
        e.preventDefault();
        const touch = e.touches[0];
        onDrag(touch.clientY);
    }
    function onTouchEnd() {
        document.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('touchend', onTouchEnd);
        endDrag();
    }
}

function renderEmlContent() {
        document.getElementById('toolsContent').innerHTML = '<iframe src="/webTools/eml_viewer.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }

    function renderMl3Content() {
        document.getElementById('toolsContent').innerHTML = '<iframe src="/webTools/ml3_player.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }

    function renderAsciiContent() {
        document.getElementById('toolsContent').innerHTML = '<iframe src="/webTools/ASCII.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }

    function renderNovncContent() { if (!window.MOK_IS_ADMIN) { document.getElementById("toolsContent").innerHTML = "🚫 僅限 admin 操作"; return; }
        document.getElementById('toolsContent').innerHTML = '<iframe src="/webTools/novnc/index.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }

    function renderBackupContent() {
        if (!window.MOK_IS_ADMIN) { var _b=document.getElementById("toolsContent"); if(_b){ _b.innerHTML='<div style="padding:16px;color:#e5c07b;">🚫 僅限 admin 操作</div>'; } return; }
        document.getElementById('toolsContent').innerHTML = '<iframe src="/backup" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }









function renderSettingsContent() {
    const container = document.getElementById('toolsContent');
    if (!window.currentAgentFile) {
        container.innerHTML = '<div style="padding:12px;color:#888;">⏳ 加載中...</div>';
        return;
    }

    // 先獲取配置
    fetch('/api/mok_config')
        .then(res => res.json())
        .then(configData => {
            mokConfig = configData;
            // 再獲取文件內容（如果失敗也不影響顯示）
            fetch('/api/file/' + encodeURIComponent(window.currentAgentFile), { cache: 'no-store' })
                .then(res => res.json())
                .then(fileData => {
                    const rawContent = fileData.content || '';
                    window.rawAgentContent = rawContent;
                    renderConfigUI(configData, rawContent);
                })
                .catch(err => {
                    console.warn('讀取文件內容失敗，只顯示配置:', err);
                    window.rawAgentContent = '';
                    renderConfigUI(configData, '');
                });
        })
        .catch(err => {
            console.error('獲取配置失敗', err);
            container.innerHTML = '<div style="padding:12px;color:#ff6b6b;">❌ 無法讀取 Agent 配置</div>';
        });



    function renderConfigUI(config, rawContent) {
        // ----- 改進解析：按行保留註釋和順序 -----
        const lines = rawContent.split('\n');
        const entries = [];
        let commentBuffer = [];

        for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('#')) {
                commentBuffer.push(trimmed);
            } else if (trimmed.includes('=')) {
                const eqIdx = trimmed.indexOf('=');
                const key = trimmed.substring(0, eqIdx).trim();
                const value = trimmed.substring(eqIdx + 1).trim();
                entries.push({
                    type: 'keyvalue',
                    key: key,
                    value: value,
                    comments: commentBuffer.slice()
                });
                commentBuffer = [];
            } else if (trimmed === '') {
                // 保留空行作為視覺分隔
                commentBuffer.push('');
            } else {
                // 非註釋非鍵值行（如分隔線）也保留
                commentBuffer.push(trimmed);
            }
        }

        // ----- 如果解析結果為空，直接顯示原始內容（只讀預覽）-----
        if (entries.length === 0) {
            container.innerHTML = `
                <div style="padding:12px;">
                    <h3 style="color:#4ec9b0; margin-bottom:12px;">${currentAgent} · 屬性</h3>
                    <p style="color:#888; font-size:0.9rem;">（無法解析鍵值對，顯示原始文件內容）</p>
                    <pre style="white-space:pre-wrap; background:#1e1e1e; padding:12px; border-radius:8px; border:1px solid #3e3e42; max-height:400px; overflow-y:auto;">${escapeHtml(rawContent)}</pre>
                </div>
            `;
            return;
        }

        // ----- 正常渲染（帶註釋）-----
        let html = `
            <div style="padding:12px;">
                <h3 style="color:#4ec9b0; margin-bottom:12px;">${currentAgent} · 屬性</h3>
                <div style="display:flex; flex-direction:column; gap:8px; margin-bottom:16px;">
        `;

        for (const entry of entries) {
            if (entry.type === 'keyvalue') {
                // 顯示註釋（按原始順序）
                if (entry.comments && entry.comments.length > 0) {
                    for (const comment of entry.comments) {
                        if (comment.trim() === '') {
                            html += `<div style="color:#888; font-size:0.8rem; padding-left:8px; height:1.2em;">&nbsp;</div>`;
                        } else {
                            html += `<div style="color:#888; font-size:0.8rem; padding-left:8px;">${escapeHtml(comment)}</div>`;
                        }
                    }
                }

                const key = entry.key;
                const value = entry.value;
                let inputHtml = '';
                if (typeof value === 'boolean' || value === 'true' || value === 'false') {
                    const checked = (value === true || value === 'true') ? 'checked' : '';
                    inputHtml = `<input type="checkbox" ${checked} data-key="${key}" style="width:20px; height:20px; accent-color:#4ec9b0;" />`;
                } else if (!isNaN(value) && value !== '') {
                    inputHtml = `<input type="number" value="${value}" data-key="${key}" style="flex:1; background:#1e1e1e; border:1px solid #4ec9b0; border-radius:4px; padding:4px 8px; color:#d4d4d4; font-family:inherit;" />`;
                } else {
                    inputHtml = `<input type="text" value="${escapeHtml(value)}" data-key="${key}" style="flex:1; background:#1e1e1e; border:1px solid #4ec9b0; border-radius:4px; padding:4px 8px; color:#d4d4d4; font-family:inherit;" />`;
                }
                html += `
                    <div style="display:flex; align-items:center; gap:12px; border-bottom:1px solid #3e3e42; padding-bottom:4px;">
                        <label style="width:160px; flex-shrink:0; color:#d4d4d4; font-weight:bold; font-size:0.9rem;">${escapeHtml(key)}</label>
                        ${inputHtml}
                    </div>
                `;
            }
        }

        html += `
                </div>
                <div style="display:flex; align-items:center; gap:16px;">
                    <button id="saveAgentConfigBtn" style="background:#4ec9b0; border:none; border-radius:20px; padding:6px 24px; font-weight:bold; cursor:pointer;">💾 儲存配置</button>
                    <span id="saveConfigStatus" style="font-size:0.8rem; color:#888;"></span>
                </div>
            </div>
        `;

        container.innerHTML = html;
        document.getElementById('saveAgentConfigBtn').addEventListener('click', saveAgentConfig);
    }

        



}

async function saveAgentConfig() {
    const inputs = document.querySelectorAll('#toolsContent input[data-key]');
    const updates = {};
    inputs.forEach(input => {
        const key = input.dataset.key;
        let val;
        if (input.type === 'checkbox') {
            val = input.checked ? 'true' : 'false';
        } else {
            val = input.value.trim();
        }
        updates[key] = val;
    });

    const statusEl = document.getElementById('saveConfigStatus');
    if (!window.currentAgentFile) {
        statusEl.textContent = '❌ 無法確定 Agent 文件名';
        statusEl.style.color = '#ff6b6b';
        return;
    }

    // 獲取原始內容
    let raw = window.rawAgentContent || '';
    // 更新鍵值
    const lines = raw.split('\n');
    const newLines = lines.map(line => {
        const trimmed = line.trim();
        if (trimmed.includes('=') && !trimmed.startsWith('#')) {
            const eqIdx = trimmed.indexOf('=');
            const key = trimmed.substring(0, eqIdx).trim();
            if (updates.hasOwnProperty(key)) {
                return `${key}=${updates[key]}`;
            }
        }
        return line;
    });
    const newContent = newLines.join('\n');

    try {
        const { res, data } = await mokSaveFileRequest(window.currentAgentFile, newContent);
        if (data.status === 'ok') {
            statusEl.textContent = '✅ 儲存成功';
            statusEl.style.color = '#69db7c';
            // 重新獲取配置和原始內容
            const [configRes, fileRes] = await Promise.all([
                fetch('/api/mok_config'),
                fetch('/api/file/' + encodeURIComponent(window.currentAgentFile), { cache: 'no-store' })
            ]);
            const configData = await configRes.json();
            const fileData = await fileRes.json();
            mokConfig = configData;
            window.rawAgentContent = fileData.content || '';
            setTimeout(() => { statusEl.textContent = ''; }, 3000);
        } else {
            throw new Error(data.error || '未知錯誤');
        }
    } catch (err) {
        statusEl.textContent = '❌ 儲存失敗: ' + err.message;
        statusEl.style.color = '#ff6b6b';
    }
}




    function renderMonitorContent() {
        const container = document.getElementById('toolsContent');
        container.innerHTML = '<iframe src="/webTools/monitor" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }

    function rendergame() {
        const container = document.getElementById('toolsContent');
        container.innerHTML = '<iframe src="/game" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }
    // Token 統計
    function renderTokenStats() {
        const container = document.getElementById('toolsContent');
        container.innerHTML = '<iframe src="/webTools/token_billing" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }

async function renderFilesContent() {
    const container = document.getElementById('toolsContent');

    // 構建文件樹與編輯器介面。
    container.innerHTML = `
        <div style="height:100%; display:flex; flex-direction:column;">
            <div id="tree-container" style="flex:1; flex-shrink:0; overflow-y:auto; padding:8px;">
                <div id="tree-root"></div>
            </div>
            <div id="content-resize-handle"></div>
            <div id="content-area" style="height:50%; display:flex; flex-direction:column; overflow:hidden;">
                <!-- 模式切換列 -->
                <div id="mode-toggle-bar" style="display:none; background:#252526; padding:4px 8px; border-bottom:1px solid #3e3e42; flex-shrink:0;">
                    <button id="previewModeBtn" class="mode-btn active" style="background:#4ec9b0; border:none; border-radius:12px; padding:2px 12px; cursor:pointer; font-size:0.8rem;">🌐 預覽</button>
                    <button id="editModeBtn" class="mode-btn" style="background:#2d2d30; border:none; border-radius:12px; padding:2px 12px; cursor:pointer; font-size:0.8rem;">✏️ 編輯</button>
                    <span id="mode-filename" style="color:#4ec9b0; margin-left:12px; font-size:0.8rem;"></span>
                </div>
                <div id="media-view" style="display:none; flex:1; min-height:0; overflow:hidden; padding:8px; box-sizing:border-box;">
                    <img id="image-viewer" style="display:none; width:auto; height:100%; max-width:100%; max-height:100%; object-fit:contain; margin:0 auto; border-radius:8px;" />
                    <video id="video-viewer" style="display:none; width:auto; height:100%; max-width:100%; max-height:100%; object-fit:contain; margin:0 auto; border-radius:8px;" controls></video>
                    <audio id="audio-viewer" style="display:none; width:100%; border-radius:8px;" controls></audio>
                    <iframe id="html-preview" style="display:none; width:100%; height:100%; border:none; border-radius:8px; background:white;"></iframe>
                    <div id="current-filename" style="display:none;"></div>
                </div>
                <div id="editor-area" style="display:none; flex:1; flex-direction:column; padding:8px;">
                    <div id="editor-path-row" style="display:flex; gap:6px; align-items:center; margin-bottom:4px; flex-wrap:wrap; overflow:hidden; flex-shrink:0; min-height:24px;">
                        <span style="color:#4ec9b0; font-size:0.8rem;">📄 路徑</span>
                        <input id="edit-filename-input" type="text" style="flex:1; min-width:120px; background:#1e1e1e; color:#d4d4d4; border:1px solid #4ec9b0; border-radius:4px; padding:2px 6px; font-family:inherit; font-size:0.9rem;" value="" spellcheck="false">
                        <span id="save-status" style="font-size:0.7rem; color:#888; margin-left:auto;">已儲存</span>
                    </div>
                    <div id="editor-path-resize-handle"></div>
                    <div id="file-editor" style="flex:1; min-height:200px;"></div>
                </div>
            </div>
            <div style="padding:4px 8px; display:flex; gap:6px; align-items:center; flex-shrink:0; flex-wrap:wrap; background:#252526; border-top:1px solid #3e3e42;">
                <button id="create-from-path-btn" style="background:#e0a800; padding:2px 12px;">📂 建立</button>
                <button id="download-file-btn" style="background:#4ec9b0; padding:2px 12px;">⬇️ 下載</button>
                <button id="save-file-btn" style="background:#4ec9b0; padding:2px 12px;">💾 儲存</button>
                <button id="paste-clipboard-btn" style="background:#4ec9b0; padding:2px 12px;">📋 貼上</button>
                <span id="current-dir-path" style="display:none;"></span>
            </div>
        </div>
    `;

    // 4. 重新綁定所有元素引用和事件（原 renderFilesContent 中的綁定）
    imageViewer = document.getElementById('image-viewer');
    videoViewer = document.getElementById('video-viewer');
    audioViewer = document.getElementById('audio-viewer');
    currentFilenameSpan = document.getElementById('current-filename');

    document.getElementById('save-file-btn').addEventListener('click', function(){ saveFileContent(false); });
    document.getElementById('download-file-btn').addEventListener('click', downloadCurrentFile);
    document.getElementById('create-from-path-btn').addEventListener('click', createFromPath);
    document.getElementById('paste-clipboard-btn').addEventListener('click', pasteClipboard);

    initContentResize();
    initEditorPathResize();
    // 加載文件樹（真正獲取數據）
    await fetchTree();
    loadEditorState();


}




















// ===== 下載目前編輯的檔案 =====
function downloadCurrentFile() {
    const pathInput = document.getElementById('edit-filename-input');
    const content = getEditorContent();
    let filename = pathInput ? pathInput.value.trim() : '下載.txt';
    if (!filename) filename = '下載.txt';
    // 只取最後一節作為檔名
    const parts = filename.split('/');
    const name = parts[parts.length-1] || '下載.txt';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// ===== 根據路徑輸入框建立檔案或資料夾 =====
async function createFromPath() {
    const pathInput = document.getElementById('edit-filename-input');
    const path = pathInput.value.trim();
    if (!path) {
        alert('請在路徑輸入框中輸入要建立的路徑（例如：folder/ 或 file.md）');
        return;
    }
    const isDir = path.endsWith('/');
    const content = getEditorContent();

    try {
        if (isDir) {
            const dirPath = path.slice(0, -1);
            const res = await fetch('/api/create_folder', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: dirPath })
            });
            const data = await res.json();
            if (data.status === 'ok') {
                fetchTree();
                alert('📁 資料夾已建立');
                // 更新當前目錄為該資料夾
                setCurrentDirectory(dirPath);
                pathInput.value = dirPath + '/';
            } else {
                alert('❌ 建立資料夾失敗：' + (data.error || '未知錯誤'));
            }
        } else {
            const { res, data } = await mokSaveFileRequest(path, content);
            if (data.status === 'ok') {
                fetchTree();
                loadFile(path, path.split('/').pop());
                alert('✅ 檔案已建立');
            } else {
                alert('❌ 建立檔案失敗：' + (data.error || '未知錯誤'));
            }
        }
    } catch (err) {
        alert('❌ 請求失敗：' + err.message);
    }
}





















    // GPU 用量帳單（回填 20260917）
    function renderGpuContent() {
        const container = document.getElementById('toolsContent');
        container.innerHTML = '<iframe src="/webTools/gpu_status" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    }

    // 進化面板（回填 20260917）
    function renderEvo() {
        if (!window.MOK_IS_ADMIN) { var _b=document.getElementById("toolsContent"); if(_b){ _b.innerHTML='<div style="padding:16px;color:#e5c07b;">🚫 僅限 admin 操作</div>'; } return; }
        var EVO_ALLOW_REMOTE = true;
        var host = location.hostname;
        var local = EVO_ALLOW_REMOTE || (host === "127.0.0.1" || host === "localhost" || host === "0.0.0.0" || host === "::1");
        var box = document.getElementById("toolsContent");
        if (!box) return;
        box.innerHTML = "";
        if (!local) {
            var tip = document.createElement("div");
            tip.style.cssText = "padding:16px;color:#e5c07b;";
            tip.textContent = "🚫 進化面板僅限本機瀏覽器（127.0.0.1）開啟";
            box.appendChild(tip);
            return;
        }
        var f = document.createElement("iframe");
        f.src = "/skill/進化/index.html";
        f.style.cssText = "width:100%;height:100%;border:none;border-radius:8px;";
        box.appendChild(f);
    }

    // 管理後台（回填 20260917）
    function renderAdminContent() {
        if (!window.MOK_IS_ADMIN) { var _b=document.getElementById("toolsContent"); if(_b){ _b.innerHTML='<div style="padding:16px;color:#e5c07b;">🚫 僅限 admin 操作</div>'; } return; }
        var box = document.getElementById("toolsContent");
        if (!box) return;
        box.innerHTML = '<iframe src="/webTools/admin.html" style="width:100%;height:100%;border:none;border-radius:8px;"></iframe>';
    }

    function switchTool(tool) {
        // 未登入訪客：工具入口早退（工作區已對訪客隱藏）
        if (window.MOK_LOGGED_IN !== true) {
            var _tb = document.getElementById('toolsContent');
            if (_tb) _tb.innerHTML = '<div style="padding:16px;color:#e5c07b;">\ud83d\udd12 工作區僅限登入會員使用</div>';
            return;
        }
        /* idx|2026-10-23 21:10(HK)|同一工具短時間重複呼叫去重|
           工具鍵同時有「事件委派」(switchTool 內) 與「逐鍵監聽」(init)，一次點擊會呼叫兩次；
           以前只重繪內容尚可接受，但預設頁改為 iframe(/ask) 後會變成整頁載入兩次 → 閃爍＋多一次請求。 */
        const _now = Date.now();
        if (tool === currentTool && _now - (switchTool._lastAt || 0) < 200) return;
        switchTool._lastAt = _now;
        // 若離開日誌頁面，取消訂閱
        if (currentTool === 'logs' && tool !== 'logs') {
            unsubscribeLogs();
        }
        currentTool = tool;
        // 更新按鈕 active 狀態（原有邏輯）
        // ===== 事件委派：工具按鈕（2026-10-01 indexPage 修：只註冊一次）=====
        // 舊寫法把 addEventListener 寫在 switchTool 裡面，而這個監聽器又回頭呼叫
        // switchTool，所以「每點一次工具鍵，監聽器數量就增加一倍」：
        //   點第1次 → 3 個；第5次 → 63 個；第10次 → 2047 個；第20次 → 200 萬個。
        // 結果單次點擊就會觸發成千上萬次 switchTool + fetchTree，
        // 整個右側工作區卡死數分鐘、主機 CPU／瀏覽器記憶體暴衝。
        // 改法：用 dataset 標記，整頁只註冊一次（行為與原本一致）。
        const toolsHeader = document.querySelector('.tools-header-buttons');
        if (toolsHeader && !toolsHeader.dataset.toolDelegateBound) {
            toolsHeader.dataset.toolDelegateBound = '1';
            toolsHeader.addEventListener('click', (e) => {
                const btn = e.target.closest('button');
                if (btn && btn.dataset.tool) {
                    defaultToolLocked = true;
                    switchTool(btn.dataset.tool);
                }
            });
        }

        if (tool === 'files') renderFilesContent();
        else if (tool === 'ascii') renderAsciiContent();
        else if (tool === 'settings') renderSettingsContent();
        else if (tool === 'monitor') renderMonitorContent();
        else if (tool === 'tools') renderToolsContent();
        else if (tool === 'tokenstats') renderTokenStats();
        else if (tool === 'billing') renderTokenStats();
        else if (tool === 'logs') renderLogsContent();
        else if (tool === 'search') renderSearchContent();
        else if (tool === 'bookmark') document.getElementById('toolsContent').innerHTML = '<iframe src="/static/書籤.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
        else if (tool === 'moneymaker') document.getElementById('toolsContent').innerHTML = '<iframe src="/report/賺錢王/index.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
        else if (tool === '快取日報') document.getElementById('toolsContent').innerHTML = '<iframe src="/jobs/快取日報/index.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
        else if (tool === 'eml') renderEmlContent();
        else if (tool === 'ml3') renderMl3Content();

        else if (tool === 'game') rendergame();
        else if (tool === 'novnc') renderNovncContent();
        else if (tool === 'backup') renderBackupContent();
        else if (tool === 'gpu') renderGpuContent();
        else if (tool === '進化') renderEvo();
        else if (tool === 'admin') renderAdminContent();
        else if (tool === 'live') { if (window.renderLiveContent) renderLiveContent(); } else if (tool === 'room') renderRoomContent();
        else if (tool === 'agent') renderAgentInfo(); else { var _d=(window.__MOK_TOOL_DEFS||{})[tool]; var _pg=(window.__MOK_IFRAME_TOOLS||{})[tool]||(_d&&_d.type==='iframe'?_d.page:'')||TOOL_PAGE_FALLBACK[tool]; if(_pg){var _box=document.getElementById('toolsContent'); if(_box) _box.innerHTML='<'+'iframe src="'+_pg+'" style="width:100%;height:100%;border:none;border-radius:8px;"></'+'iframe>';} }
        window.__MOK_RENDER_FNS = { room: renderRoomContent, search: renderSearchContent, files: renderFilesContent, ascii: renderAsciiContent, monitor: renderMonitorContent, tools: renderToolsContent, tokenstats: renderTokenStats, logs: renderLogsContent, game: rendergame, novnc: renderNovncContent, backup: renderBackupContent, gpu: renderGpuContent, admin: renderAdminContent, agentInfo: renderAgentInfo, agent: renderAgentInfo };
        window.__MOK_IFRAME_TOOLS = window.__MOK_IFRAME_TOOLS || {};

    }

    /* idx|2026-10-23 21:05(HK)|依身分套用右側工作區預設頁|admin→自助頁原型、其他→房間；身分未就緒時維持房間（與改動前一致），whoami 回來後由 mok:perm 校正 */
    function applyDefaultTool() {
        if (defaultToolLocked) return currentTool;
        let tool = DEFAULT_TOOL_OTHER;
        if (window.MOK_LOGGED_IN === true) {
            const _allowM = (typeof window.MOK_TOOL_ALLOWED === 'function') ? window.MOK_TOOL_ALLOWED(DEFAULT_TOOL_MEMBER) : null;
            tool = (_allowM === false) ? DEFAULT_TOOL_OTHER : DEFAULT_TOOL_MEMBER;
        }
        const box = document.getElementById('toolsContent');
        // 已就位就不再重繪：whoami／tools.json 可能多次觸發，重繪會令 iframe 整頁重載
        if (currentTool === tool && box && box.innerHTML.trim()) return tool;
        switchTool(tool);
        return tool;
    }
    window.addEventListener('mok:perm', applyDefaultTool);
    window.addEventListener('mok:toolperm', applyDefaultTool);   // 矩陣載入後再校正一次預設頁

    /* idx|2026-12-04 19:05(HK)|主人回報：拖分隔線放手後仍在拉（黏住），要亂撳一輪才甩開|
       真正主因：拖向右邊時游標進入右側工作區的 iframe，之後的 mousemove/mouseup 全部被 iframe 自己的文件吃掉，
       父頁永遠收不到 → 放手無效；等游標回到父頁，殘留的 mousemove 監聽又繼續拉，於是「黏住」。
       改法：① 改用 Pointer Events + setPointerCapture（捕捉後事件必定回到手柄，跨 iframe 不漏）
             ② 拖曳期間蓋一張全屏透明遮罩，連 iframe 都收不到事件
             ③ Escape／視窗失焦／右鍵／pointercancel 一律強制結束
             ④ 手柄命中範圍 3px → 10px（視覺仍是細線，只加闊感應區） */
    function initResize() {
        const rightPanel = document.getElementById('toolsPanel');
        const rightHandle = document.getElementById('right-resize-handle');
        if (!rightPanel || !rightHandle) return;

        const MIN_W = 60;                       // 與原本一致：最窄 60px
        let dragging = false, startX = 0, startW = 0, pid = null, shield = null;

        function maxW() { return window.innerWidth * 0.9; }   // 與原本一致：最多 90% 視窗寬

        function shieldOn() {
            if (shield || !document.body) return;
            shield = document.createElement('div');
            shield.id = 'mokResizeShield';
            shield.style.cssText = 'position:fixed;inset:0;z-index:2147483000;cursor:ew-resize;background:transparent;';
            document.body.appendChild(shield);
        }
        function shieldOff() {
            if (shield && shield.parentNode) shield.parentNode.removeChild(shield);
            shield = null;
        }
        function onMove(e) {
            if (!dragging) return;
            const w = Math.min(Math.max(startW - (e.clientX - startX), MIN_W), maxW());
            rightPanel.style.width = w + 'px';
        }
        function stop() {
            if (!dragging) return;
            dragging = false;
            document.body.style.userSelect = '';
            document.body.style.cursor = '';
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', stop);
            window.removeEventListener('pointercancel', stop);
            try { if (pid !== null) rightHandle.releasePointerCapture(pid); } catch (err) {}
            pid = null;
            /* 延後一個 tick 移除遮罩：令「拖到底放手＝工作區主導模式」的 mouseup 判定仍然收得到 */
            setTimeout(shieldOff, 0);
        }

        rightHandle.addEventListener('pointerdown', function (e) {
            if (e.button !== 0) return;          // 只認左鍵，右鍵不再誤觸
            dragging = true;
            startX = e.clientX;
            startW = rightPanel.clientWidth;
            document.body.style.userSelect = 'none';
            document.body.style.cursor = 'ew-resize';
            shieldOn();
            pid = e.pointerId;
            try { rightHandle.setPointerCapture(pid); } catch (err) {}
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', stop);
            window.addEventListener('pointercancel', stop);
        });

        document.addEventListener('keydown', function (e) { if (e.key === 'Escape') stop(); });
        window.addEventListener('blur', stop);
        document.addEventListener('contextmenu', function () { stop(); });

        /* 手柄原本 inline opacity:0，令 CSS 的「可拖」提示永遠唔會出現；改為交回 CSS 控制 */
        if (rightHandle.style.opacity === '0') rightHandle.style.opacity = '';
        rightHandle.style.touchAction = 'none';
    }

    /* idx|2026-11-05 03:00(HK)|工作區主導模式|右側分隔線拖到底放手 → 工作區佔滿、對話變右下浮窗；可縮小／一鍵復原三欄。純新增，不改原有初始化；手機(<=768px)永不啟用| */
    var WS_FOCUS_THRESHOLD = 120;   // 聊天區窄於此寬度(px)放手即進入，等於「拖到底」
    var _wsDragging = false;

    function wsFocusActive() {
        var appEl = document.querySelector('.app-container');
        return !!(appEl && appEl.classList.contains('ws-focus'));
    }

    function _mountWsFocusBar() {
        var header = document.getElementById('haveOnline');
        if (!header || header.querySelector('.ws-float-bar')) return;
        var bar = document.createElement('div');
        bar.className = 'ws-float-bar';
        var bMin = document.createElement('button');
        bMin.type = 'button';
        bMin.setAttribute('data-ws', 'min');
        bMin.textContent = '▁';
        bMin.title = '縮小對話（只留標題列）';
        var bExit = document.createElement('button');
        bExit.type = 'button';
        bExit.setAttribute('data-ws', 'exit');
        bExit.textContent = '⤢';
        bExit.title = '復原三欄';
        bar.appendChild(bMin);
        bar.appendChild(bExit);
        bar.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('button[data-ws]') : null;
            if (!b) return;
            e.stopPropagation();
            var chatEl = document.querySelector('.chat-main');
            if (!chatEl) return;
            if (b.getAttribute('data-ws') === 'min') {
                var isMin = chatEl.classList.toggle('ws-min');
                b.textContent = isMin ? '▔' : '▁';
                b.title = isMin ? '展開對話' : '縮小對話（只留標題列）';
            } else {
                setWsFocus(false);
            }
        });
        header.appendChild(bar);
    }

    /* idx|2026-11-05 03:20(HK)|工作區主導模式|浮窗內微調：窄寬度下 placeholder 只佔 1~2 行、回底鍵移到輸入區上方不壓字。進入暫存、退出原樣還原，不改任何預設值| */
    function _wsFitFloat(on) {
        var ta = document.getElementById('chatInput');
        var sb = document.getElementById('scrollToBottomBtn');
        if (ta) {
            if (on) {
                if (ta.dataset.wsPh === undefined) ta.dataset.wsPh = ta.placeholder;
                ta.placeholder = '輸入訊息⋯（Shift+Enter 送出）';
            } else if (ta.dataset.wsPh !== undefined) {
                ta.placeholder = ta.dataset.wsPh;
                delete ta.dataset.wsPh;
            }
        }
        if (sb) {
            if (on) {
                if (sb.dataset.wsBottom === undefined) sb.dataset.wsBottom = sb.style.bottom || '';
                var ia = document.querySelector('.chat-input-area');
                sb.style.bottom = ((ia ? ia.offsetHeight : 0) + 12) + 'px';
            } else if (sb.dataset.wsBottom !== undefined) {
                sb.style.bottom = sb.dataset.wsBottom;
                delete sb.dataset.wsBottom;
            }
        }
    }

    function setWsFocus(on) {
        var appEl = document.querySelector('.app-container');
        var chatEl = document.querySelector('.chat-main');
        var panelEl = document.getElementById('toolsPanel');
        if (!appEl || !chatEl || !panelEl) return;
        if (window.innerWidth <= 768) on = false;      // 手機不改：維持原三欄
        if (on === wsFocusActive()) return;
        if (on) {
            chatEl.classList.remove('ws-min');
            appEl.classList.add('ws-focus');
            panelEl.style.removeProperty('width');     // 交回 CSS flex:1 佔滿
            _mountWsFocusBar();
            _wsFitFloat(true);
        } else {
            appEl.classList.remove('ws-focus');
            chatEl.classList.remove('ws-min');
            /* 不還原「拖到底」的舊寬度（否則聊天區回到 0 寬）；一律回 CSS 預設三欄比例 */
            panelEl.style.removeProperty('width');
            _wsFitFloat(false);
            var bm = document.querySelector('.ws-float-bar button[data-ws=min]');
            if (bm) { bm.textContent = '▁'; bm.title = '縮小對話（只留標題列）'; }
        }
    }

    function initWsFocus() {
        // 只在「真的拖過右側把手」後放手才判斷，避免普通點擊誤觸
        document.addEventListener('mousedown', function (e) {
            if (e.target && e.target.id === 'right-resize-handle') _wsDragging = true;
        });
        document.addEventListener('mouseup', function () {
            if (!_wsDragging) return;
            _wsDragging = false;
            if (window.innerWidth <= 768 || wsFocusActive()) return;
            var panelEl = document.getElementById('toolsPanel');
            var chatEl = document.querySelector('.chat-main');
            if (!panelEl || !chatEl) return;
            if (chatEl.getBoundingClientRect().width <= WS_FOCUS_THRESHOLD) setWsFocus(true);
        });
        // 縮到手機寬度：自動退回三欄，避免手機拿到浮窗樣式
        window.addEventListener('resize', function () {
            if (window.innerWidth <= 768 && wsFocusActive()) setWsFocus(false);
        });
        // 雙擊浮窗標題列亦可復原三欄
        var header = document.getElementById('haveOnline');
        if (header) header.addEventListener('dblclick', function () {
            if (wsFocusActive() && window.innerWidth > 768) setWsFocus(false);
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initWsFocus);
    else initWsFocus();

    // 側邊欄摺疊/展開 + 手機按鈕
    function initSidebars() {
        const leftSidebar = document.getElementById('agentSidebar');
        const rightPanel = document.getElementById('toolsPanel');
        const toggleLeft = document.getElementById('toggleAgentSidebar');
        const toggleRight = document.getElementById('toggleToolsPanel');
        const mobileLeftBtn = document.getElementById('mobileOpenLeftBtn');
        const mobileRightBtn = document.getElementById('mobileOpenRightBtn');
        const isMobile = () => window.innerWidth <= 768;

        // 桌面端摺疊按鈕
        if (toggleLeft) {
            toggleLeft.addEventListener('click', () => {
                if (isMobile()) leftSidebar.classList.toggle('mobile-open');
                else leftSidebar.classList.toggle('collapsed');
            });
        }
        if (toggleRight) {
            toggleRight.addEventListener('click', () => {
                if (isMobile()) rightPanel.classList.toggle('mobile-open');
                else rightPanel.classList.toggle('collapsed');
            });
        }

        // 批次B 第5條：點 agentHeaderDisplay（🤖 · 名稱）＝開關 agent 卡片
        // 沿用 toggleAgentSidebar / mobileOpenLeftBtn 的功能（那兩顆鍵已在批次A隱藏）
        const headerDisplayBtn = document.getElementById('agentHeaderDisplay');
        if (headerDisplayBtn) {
            headerDisplayBtn.style.cursor = 'pointer';
            headerDisplayBtn.title = '開關 Agent 卡片';
            headerDisplayBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (isMobile()) leftSidebar.classList.toggle('mobile-open');
                else leftSidebar.classList.toggle('collapsed');
            });
        }

        // 手機端專用：點擊聊天區關閉側邊欄
        if (mobileLeftBtn) {
            mobileLeftBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                leftSidebar.classList.add('mobile-open');
            });
        }
        if (mobileRightBtn) {
            mobileRightBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const _btnBox = document.querySelector('.btnBox'); if (_btnBox) _btnBox.classList.toggle('expanded');
            });
        }
        // 點擊聊天主區域關閉所有浮動面板（手機）
        document.querySelector('.chat-main')?.addEventListener('click', () => {
            // idx|2026-11-05 05:20(HK)|工作區主導模式(手機)|對話浮在工作區之上，點對話不可把工作區關掉
            if (typeof wsMobileActive === 'function' && wsMobileActive()) return;
            if (isMobile()) {
                leftSidebar.classList.remove('mobile-open');
                rightPanel.classList.remove('mobile-open');
            }
        });
        // 窗口大小變化時，如果回到桌面模式，需要移除手機樣式
        window.addEventListener('resize', () => {
            if (window.innerWidth > 768) {
                leftSidebar.classList.remove('mobile-open');
                rightPanel.classList.remove('mobile-open');
            }
        });
    }

    // 🔧 檢查 DOM 元素是否仍屬於當前活躍的流式訊息
    // 若 div 已脫離 DOM 或 meta 不再顯示「回應中」（已被其他 done 完成），拒絕更新
    function _checkStreamGen(agent, el) {
        if (!el || !el.closest) return false;
        const msgDiv = el.closest('.message.assistant');
        if (!msgDiv) return false;
        if (!document.contains(msgDiv)) return false;
        // 🔧 世代檢查：div 必須屬於當前 agent 的當前世代，防止舊佔位 div 被誤寫（修復 A 輸出污染 B 對話）
        const meta = msgDiv.querySelector('.message-meta');
        if (!meta) return false;
        const myGen = streamGen[agent];
        const divGen = msgDiv.dataset.streamGen;
        if (myGen !== undefined && divGen !== undefined && String(myGen) !== String(divGen)) {
            return false;
        }
        return true;
    }

    // 🔧 若當前侍女但流式 UI（stream-container + assistantDiv）遺失，重建之
    function _ensureStreamUI(agent) {
        // 方案B(20260904)：底部即時串流面板 #stream-container 已整組收掉；本函式改為空操作（相容既有呼叫）
        return;
        // ▼ 下列為原始建立邏輯，保留為 dead code（永不執行）
        if (agent !== currentAgent) return;
        if (streamFinished[agent]) return;
        let sc = document.getElementById('stream-container');
        if (!sc) {
            sc = document.createElement('div');
            sc.id = 'stream-container';
            sc.style.cssText = 'display:flex; flex-shrink:0; height:35%; min-height:180px; max-height:45vh; border-top:1px solid #3e3e42; background:#1e1e1e; position:relative; overflow:hidden;';
            sc.innerHTML = '<div style=\"display:flex; flex-direction:column; height:100%;\"><div id=\"think-panel\" style=\"max-height:30vh; overflow-y:auto; padding:6px 10px; border-bottom:1px solid #3e3e42; white-space:pre-wrap; word-break:break-word;\"><div style=\"font-weight:bold; font-size:0.85rem; color:#a09060; margin-bottom:4px;\">💭 思考</div><div id=\"think-content\" style=\"font-size:0.9rem; line-height:1.5;\"></div></div><div id=\"reply-panel\" style=\"max-height:30vh; overflow-y:auto; padding:6px 10px; white-space:pre-wrap; word-break:break-word;\"><div style=\"font-weight:bold; font-size:0.85rem; color:#4ec9b0; margin-bottom:4px;\">💬 回應</div><div id=\"reply-content\" style=\"font-size:0.9rem; line-height:1.5;\"></div></div></div>';
            const msgList = document.getElementById('message-list');
            if (msgList) msgList.appendChild(sc);
            const tc = document.getElementById('think-content');
            const rc = document.getElementById('reply-content');
            if (tc) tc.textContent = accumulatedThink[agent] || '';
            if (rc) rc.textContent = accumulatedReply[agent] || '';
            sc.style.display = 'flex';
            sc.style.opacity = '1';
        }
        if (!currentAssistantDiv[agent] || !document.contains(currentAssistantDiv[agent])) {
            const msgList = document.getElementById('message-list');
            if (msgList) {
                const assistantDiv = document.createElement('div');
                assistantDiv.className = 'message assistant';
                const agenticon = agentIcons[agent] || '🌸';
                assistantDiv.innerHTML = '<div class=\"round-blocks-container\"><div class=\"think-container\"><div style=\"font-size:0.7rem; color:#e0a800;\">' + agenticon + ' ' + agent + '思考中...</div><div class=\"think-content\"></div></div><div class=\"message-bubble\" style=\"background:#3a3a3d;\"></div></div><div class=\"message-meta\">[ID:?] ' + agent + ' · 回應中</div>';
                assistantDiv.dataset.streamGen = streamGen[agent] || 0;
                msgList.appendChild(assistantDiv);
                currentAssistantDiv[agent] = assistantDiv;
                currentThinkDiv[agent] = assistantDiv.querySelector('.think-content');
                currentReplyDiv[agent] = assistantDiv.querySelector('.message-bubble');
                if (currentThinkDiv[agent]) currentThinkDiv[agent].innerText = accumulatedThink[agent] || '';
                if (currentReplyDiv[agent]) currentReplyDiv[agent].innerText = accumulatedReply[agent] || '';
            }
        }
    }

    // 🔧 渲染節流：多個 chunk 事件合併為同一幀內一次完整重建，避免每個 chunk 都重建整個 DOM 導致卡死
    function _scheduleRoundRender(agent) {
        if (agent !== currentAgent) return; // 背景 agent 不可見，不排程重建（切回時 _restoreStreamState 會重建）
        if (streamFinished[agent]) return; // 🔧 done 後不再排程重建（防殘留事件重建 assistant div → 輸出重複）
        if (_roundRenderPending[agent]) return; // 已排程，跳過
        _roundRenderPending[agent] = true;
        _roundRenderRAF[agent] = requestAnimationFrame(function() {
            _roundRenderPending[agent] = false;
            _renderRoundBlocks(agent);
        });
    }

    // 🔧 增量更新：串流期間只更新當前輪次的思考/回覆文字節點，不再整段 innerHTML 重建
    // 回傳 true = 已就地更新；false = DOM 尚未建立，需退回完整重建
    function _incrementalUpdateRoundText(agent, kind, chunkText) {
        if (agent !== currentAgent) return false;
        var assistantDiv = currentAssistantDiv[agent];
        if (!assistantDiv || !document.contains(assistantDiv)) return false;
        var rIdx = currentRoundIdx[agent];
        if (rIdx === undefined || !rounds[agent] || !rounds[agent][rIdx]) return false;
        var blocks = assistantDiv.querySelectorAll('.round-block');
        var block = blocks[rIdx];
        if (!block) return false;
        var el = block.querySelector(kind === 'think' ? '.round-think-text' : '.round-reply-text');
        if (!el) return false;
        // 🔧 效能修復：append 文字節點，避免每 chunk 全量替換累積字串
        if (chunkText) el.appendChild(document.createTextNode(chunkText));
        return true;
    }

    // 🔧 輪次結構持久化：把已存的 rounds 陣列渲染成靜態輪次區塊 HTML（全部標記「完成」）
    // 🔧 找出最後一個有「最後回答」(reply) 的輪次索引；若全部無 reply 則回傳最後一輪索引

    // 🔧 工具區塊 HTML（tool_calls + tool_results），全量渲染與增量更新共用
    function _buildRoundToolsHtml(r, isActive, isLast, openDetails) {
        var html = '';
        if (r.tool_calls && r.tool_calls.length) {
            html += '<details style="background:#1a1a1d;padding:6px 12px;" ' + (openDetails ? 'open' : '') + '>';
            html += '<summary style="color:#5b9bd5;font-size:0.8rem;">使用工具 (' + r.tool_calls.length + ')</summary>';
            for (var j = 0; j < r.tool_calls.length; j++) {
                var tc = r.tool_calls[j];
                html += '<div style="margin:4px 0;padding:6px;background:#1e2a3a;border-radius:4px;font-size:0.8rem;">';
                html += '<span style="color:#5b9bd5;">' + escapeHtml(tc.name) + '</span>';
                var argsStr = JSON.stringify(tc.arguments || {}, null, 2);
                if (argsStr.length > 600) argsStr = argsStr.substring(0, 600) + '\n...（參數過長已截斷）';
                html += '<div style="color:#90949f;max-height:80px;overflow-y:auto;white-space:pre-wrap;">' + escapeHtml(argsStr) + '</div></div>';
            }
            html += '</details>';
        }
        if (r.tool_results && r.tool_results.length) {
            html += '<details style="background:#1a1a1d;padding:6px 12px;" ' + (openDetails ? 'open' : '') + '>';
            html += '<summary style="color:#00b894;font-size:0.8rem;">工具結果 (' + r.tool_results.length + ')</summary>';
            for (var k = 0; k < r.tool_results.length; k++) {
                var tr = r.tool_results[k];
                var _content = String(tr.content || '');
                var _truncated = _content.length > 800;
                var _display = _truncated ? _content.substring(0, 800) + '\n…（內容過長，僅顯示前 800 字元）' : _content;
                html += '<div style="margin:4px 0;padding:6px;background:#1a2e1a;border-radius:4px;font-size:0.8rem;">';
                html += '<span style="color:#00b894;">' + escapeHtml(tr.name) + '</span>';
                html += '<div style="color:#b0b0b0;max-height:150px;overflow-y:auto;white-space:pre-wrap;">' + escapeHtml(_display) + '</div></div>';
            }
            html += '</details>';
        }
        return html;
    }

    // 🔧 L3 結構化媒體（20261008 indexPage）：統一渲染圖/影/音卡片，各前端共用同一份 media 資料
    // 雙保險第2層（indexPage|202610092325(HK)）：判斷網址是否帶圖片副檔名（去 query/hash、不分大小寫）
    var _IMG_EXT_RE = new RegExp("\\.(png|jpe?g|gif|webp|bmp|svg|avif)$", "i");
    function _hasImageExt(u) {
        if (typeof u !== 'string' || !u) return false;
        return _IMG_EXT_RE.test(u.split('?')[0].split('#')[0]);
    }
    function _buildRoundMediaHtml(mediaArr) {
        if (!mediaArr || !mediaArr.length) return '';
        var html = '<div class="mok-media-wrap">';
        for (var i = 0; i < mediaArr.length; i++) {
            var m = mediaArr[i] || {};
            var url = m.url;
            if (!url) continue;
            var t = (m.type ? String(m.type) : 'image').toLowerCase();
            // 雙保險第2層（indexPage|202610092325(HK)）：媒體型別為圖片、但網址無圖片副檔名 → 不渲染，避免死圖示。
            //    第1層在後端媒體協議（泛用 url 鍵須有媒體副檔名），此為前端最後一道防線。
            if (t !== 'video' && t !== 'audio' && !_hasImageExt(url)) continue;
            var safeUrl = escapeHtml(url);
            var alt = m.alt ? escapeHtml(m.alt) : '';
            var posterAttr = m.poster ? ' poster="' + escapeHtml(m.poster) + '"' : '';
            if (t === 'video') {
                html += '<div class="mok-media mok-media-video">'
                     + '<video controls preload="none" data-mokvid="1" playsinline' + posterAttr + ' src="' + safeUrl + '"></video>'
                     + (alt ? '<div class="mok-media-cap">' + alt + '</div>' : '')
                     + '</div>';
            } else if (t === 'audio') {
                html += '<div class="mok-media mok-media-audio">'
                     + '<span class="mok-media-ico">🔊</span>'
                     + '<audio controls preload="metadata" src="' + safeUrl + '"></audio>'
                     + (alt ? '<span class="mok-media-cap">' + alt + '</span>' : '')
                     + '</div>';
            } else {
                html += '<div class="mok-media mok-media-image">'
                     + '<a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer">'
                     + '<img loading="lazy" src="' + safeUrl + '" alt="' + alt + '"></a>'
                     + (alt ? '<div class="mok-media-cap">' + alt + '</div>' : '')
                     + '</div>';
            }
        }
        if (html === '<div class="mok-media-wrap">') return '';  // 全部項目皆被過濾 → 不留空容器
        html += '</div>';
        return html;
    }

    // 🔧 效能修復：tool_calls / tool_result 到達時只重建當前輪次的工具區塊，避免整段 rounds innerHTML 重建卡死
    function _incrementalUpdateRoundTools(agent) {
        if (agent !== currentAgent) return false;
        var assistantDiv = currentAssistantDiv[agent];
        if (!assistantDiv || !document.contains(assistantDiv)) return false;
        var rIdx = currentRoundIdx[agent];
        if (rIdx === undefined || !rounds[agent] || !rounds[agent][rIdx]) return false;
        var blocks = assistantDiv.querySelectorAll('.round-block');
        var block = blocks[rIdx];
        if (!block) return false;
        var r = rounds[agent][rIdx];
        var isLast = rIdx === rounds[agent].length - 1;
        var toolsHtml = _buildRoundToolsHtml(r, true, isLast, false);
        var oldContainer = block.querySelector('.round-tools');
        if (oldContainer) {
            oldContainer.innerHTML = toolsHtml;
        } else {
            var wrap = document.createElement('div');
            wrap.className = 'round-tools';
            wrap.innerHTML = toolsHtml;
            block.appendChild(wrap);
        }
        return true;
    }

    function _findLastReplyIdx(roundsArr) {
        var lastReplyIdx = -1;
        for (var k = 0; k < roundsArr.length; k++) {
            if (roundsArr[k].reply && String(roundsArr[k].reply).trim() !== '') lastReplyIdx = k;
        }
        if (lastReplyIdx === -1) lastReplyIdx = roundsArr.length - 1;
        return lastReplyIdx;
    }

    // 🔧 生成單一輪次區塊 HTML（思考 / 使用工具 / 工具結果 / 最後回答）
    // 方案C：輪次內的輔助資訊（語義搜索 / 經驗參考 / 工具過程）
    function _buildRoundAuxHtml(r, openDetails) {
        if (!r) return '';
        var html = '';
        var _mkAux = function (label, tone, text) {
            var t = (text === undefined || text === null) ? '' : String(text).trim();
            if (!t) return '';
            return '<details class="round-aux"' + (openDetails ? ' open' : '') + ' style="background:#18181b;border-top:1px solid #303034;padding:6px 12px;">'
                + '<summary style="color:' + tone + ';font-size:0.8rem;cursor:pointer;user-select:none;">' + label + '</summary>'
                + '<div style="white-space:pre-wrap;font-size:0.82rem;color:#bfbfbf;max-height:240px;overflow-y:auto;margin-top:4px;">' + escapeHtml(t) + '</div>'
                + '</details>';
        };
        html += _mkAux('🔍 語義搜索', '#4a7a9c', r.semantic);
        html += _mkAux('📚 經驗參考', '#7a5a4a', r.experience);
        html += _mkAux('🔧 工具過程', '#e0a800', r.tool_process);
        return html;
    }

    // [indexPage|回合媒體提升|媒體(語音/圖/影)原掛在「產生它的那一輪」，回合結束後該輪被摺進「前 N 輪工具過程」，
    //  令語音播放器只在一瞬可見、切換 agent 後消失。媒體屬「整個回合」而非內部輪次，故統一收集後在回合尾顯示。|20261028_0020(HK)]
    function _collectRoundMedia(roundsArr) {
        var out = [], seen = {};
        if (!roundsArr || !roundsArr.length) return out;
        for (var i = 0; i < roundsArr.length; i++) {
            var m = roundsArr[i] && roundsArr[i].media;
            if (!m || !m.length) continue;
            for (var j = 0; j < m.length; j++) {
                var it = m[j] || {};
                if (!it.url) continue;
                var k = (it.type || '') + '|' + it.url;
                if (seen[k]) continue;
                seen[k] = 1;
                out.push(it);
            }
        }
        return out;
    }

    // [衍|2026-11-15|授權按鈕] 行動鍵 url 種類＝一撳直接開新視窗（授權／外部頁面用）。
    // Google 網域套 Google 官方「使用 Google 帳戶」樣式（白底、#dadce0 邊框、四色 G 標誌）；
    // 其他 https 用中性藍色連結鍵。純新增，原本「標籤 => 送出訊息」按鈕行為完全不變。
    var GOOGLE_G_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true" focusable="false">'
        + '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>'
        + '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>'
        + '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>'
        + '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>'
        + '</svg>';

    function _buildActionLinkHtml(act) {
        var href = escapeHtml(act.url).split(String.fromCharCode(34)).join('&quot;');
        var _host = String(act.url).replace('https://', '').split('/')[0].split(':')[0].toLowerCase();
        var _isGoogle = _host === 'google.com' || _host === 'accounts.google.com' || _host === 'googleapis.com'
            || _host.slice(-11) === '.google.com' || _host.slice(-15) === '.googleapis.com';
        if (_isGoogle) {
            return '<a href="' + href + '" target="_blank" rel="noopener noreferrer" title="' + href + '"'
                + ' style="display:inline-flex;align-items:center;gap:10px;background:#ffffff;border:1px solid #dadce0;border-radius:4px;height:40px;padding:0 14px 0 12px;font-family:Google Sans,Roboto,Arial,sans-serif;font-size:14px;font-weight:500;color:#3c4043;text-decoration:none;letter-spacing:.25px;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.35);">'
                + GOOGLE_G_SVG + '<span>' + escapeHtml(act.label) + '</span></a>';
        }
        return '<a href="' + href + '" target="_blank" rel="noopener noreferrer" title="' + href + '"'
            + ' style="display:inline-flex;align-items:center;gap:6px;background:#1f6feb;color:#fff;border-radius:6px;padding:6px 14px;font-size:0.85rem;text-decoration:none;box-shadow:0 1px 3px rgba(0,0,0,.4);">🔗 '
            + escapeHtml(act.label) + '</a>';
    }

    function _buildRoundBlockHtml(r, idx, isActive, isLast, compact, openDetails) {
        var rNum = r.iteration || (idx + 1);
        var margin = compact ? '6px' : '10px';
        var html = '';
        html += '<div class="round-block" style="margin-bottom:' + margin + ';border:1px solid #3e3e42;border-radius:8px;overflow:hidden;">';
        html += '<div style="background:#252526;padding:6px 12px;font-size:0.8rem;color:#e0a800;display:flex;justify-content:space-between;">';
        html += '<span>🔄 第' + rNum + '輪 ' + (isActive ? '進行中' : '完成') + '</span>';
        if (r.tool_calls && r.tool_calls.length) {
            html += '<span style="font-size:0.7rem;color:#90949f;">' + r.tool_calls.map(function(t){return t.name}).join(', ') + '</span>';
        }
        html += '</div>';
        if (r.think) {
            html += '<details style="background:#1a1a1d;padding:6px 12px;" ' + (openDetails ? 'open' : '') + '>';
            html += '<summary style="color:#a09060;font-size:0.8rem;">思考</summary>';
            html += '<div class="round-think-text" style="white-space:pre-wrap;font-size:0.85rem;color:#c0c0c0;max-height:200px;overflow-y:auto;">' + escapeHtml(r.think) + '</div>';
            html += '</details>';
        }
        html += '<div class="round-tools">' + _buildRoundToolsHtml(r, isActive, isLast, openDetails) + '</div>';
        html += _buildRoundAuxHtml(r, openDetails);
        if (r.reply) {
            html += '<div class="round-reply-text" style="padding:8px 12px;font-size:0.9rem;color:#e4e4e7;white-space:pre-wrap;">' + renderPlainTextWithFold(stripActionBlocks(String(r.reply))) + '</div>';
            // 🔧 一鍵確認：偵測 /confirm、/admin confirm、/cancel 指令並生成按鈕
            var _confirmCmds = extractConfirmCommands(String(r.reply));
            if (_confirmCmds && _confirmCmds.length) {
                html += '<div style="padding:4px 12px 10px 12px;display:flex;gap:8px;flex-wrap:wrap;">';
                for (var _ci = 0; _ci < _confirmCmds.length; _ci++) {
                    var _cmd = _confirmCmds[_ci];
                    if (_cmd.indexOf('/confirm') === 0 || _cmd.indexOf('/admin confirm') === 0) {
                        html += '<button type="button" onclick="sendConfirmCommand(this)" data-cmd="' + escapeHtml(_cmd) + '" style="background:#2ea043;color:#fff;border:none;border-radius:6px;padding:6px 14px;font-size:0.85rem;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.4);">✅ 同意執行</button>';
                    } else if (_cmd.indexOf('/cancel') === 0) {
                        html += '<button type="button" onclick="sendConfirmCommand(this)" data-cmd="' + escapeHtml(_cmd) + '" style="background:#da3633;color:#fff;border:none;border-radius:6px;padding:6px 14px;font-size:0.85rem;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.4);">❌ 取消</button>';
                    }
                }
                html += '</div>';
            }
            // 🔧 通用行動鍵（P1）：偵測 [[行動]] 選項並生成按鈕
            var _actions = extractActions(String(r.reply));
            if (_actions && _actions.length) {
                html += '<div style="padding:4px 12px 10px 12px;display:flex;gap:8px;flex-wrap:wrap;">';
                for (var _ai = 0; _ai < _actions.length; _ai++) {
                    var _act = _actions[_ai];
                    if (_act.isUrl) { html += _buildActionLinkHtml(_act); continue; }
                    // [靜|2026-11-29|額度引導] panel 種類：站內開會員面板，不送出訊息、不開新視窗
                    if (_act.isPanel) {
                        html += '<button type="button" onclick="MOK_openPanelByAction(this)" data-panel="' + escapeHtml(_act.panel).replace(/"/g, '&quot;') + '" style="background:#d29922;color:#1b1b1b;border:none;border-radius:6px;padding:6px 14px;font-size:0.85rem;font-weight:600;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.4);">' + escapeHtml(_act.label) + '</button>';
                        continue;
                    }
                    html += '<button type="button" onclick="sendActionChoice(this)" data-send="' + escapeHtml(_act.send).replace(/"/g, '&quot;') + '" style="background:#1f6feb;color:#fff;border:none;border-radius:6px;padding:6px 14px;font-size:0.85rem;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.4);">' + escapeHtml(_act.label) + '</button>';
                }
                html += '</div>';
            }
        }
        html += '</div>';
        return html;
    }

    function _buildHistoryRoundBlocksHtml(roundsArr) {
        if (!roundsArr || !roundsArr.length) return '';
        let html = '';
        var lastReplyIdx = _findLastReplyIdx(roundsArr);
        var collapseCount = lastReplyIdx > 0 ? lastReplyIdx : 0;
        if (collapseCount > 0) {
            html += '<details class="round-collapse" style="margin-bottom:10px;border:1px dashed #4a4a50;border-radius:8px;overflow:hidden;background:#1e1e1e;">';
            html += '<summary style="background:#252526;padding:6px 12px;font-size:0.8rem;color:#90949f;cursor:pointer;user-select:none;">📦 前 ' + collapseCount + ' 輪工具過程（已摺疊，點擊展開）</summary>';
            html += '<div style="padding:2px 0 0 0;">';
            for (var ci = 0; ci < collapseCount; ci++) {
                html += _buildRoundBlockHtml(roundsArr[ci], ci, false, false, true);
            }
            html += '</div></details>';
        }
        for (var i = collapseCount; i < roundsArr.length; i++) {
            html += _buildRoundBlockHtml(roundsArr[i], i, false, (i === roundsArr.length - 1), false, false);
        }
        html += _buildRoundMediaHtml(_collectRoundMedia(roundsArr));
        return html;
    }


    // 🔧 渲染輪次分組區塊到 assistant div
    function _renderRoundBlocks(agent, finalize) {
        if (!rounds[agent] || !rounds[agent].length) return;
        if (agent !== currentAgent) return;
        // 🔧 done 後僅允許 done 的最終渲染（finalize）；其餘殘留觸發直接丟棄，防止重建出第二個 assistant div
        if (streamFinished[agent] && !finalize) return;
        var msgList = document.getElementById('message-list');
        if (!msgList) return;
        var assistantDiv = currentAssistantDiv[agent];
        if (!assistantDiv || !document.contains(assistantDiv)) {
            assistantDiv = document.createElement('div');
            assistantDiv.className = 'message assistant';
            var agenticon = agentIcons[agent] || '🌸';
            assistantDiv.innerHTML = '<div class="round-blocks-container"></div><div class="message-meta">' + agenticon + ' ' + agent + ' · 工作中...</div>';
            assistantDiv.dataset.streamGen = streamGen[agent] || 0;
            msgList.appendChild(assistantDiv);
            currentAssistantDiv[agent] = assistantDiv;
        }
        var container = assistantDiv.querySelector('.round-blocks-container');
        if (!container) return;
        var html = '';
        var arr = rounds[agent];
        var collapseCount = 0; if (!finalize) { var _actIdx = (typeof currentRoundIdx[agent] === 'number') ? currentRoundIdx[agent] : -1; if (_actIdx > 0) collapseCount = _actIdx; }
        if (finalize) {
            var _lri = _findLastReplyIdx(arr);
            collapseCount = _lri > 0 ? _lri : 0;
        }
        if (collapseCount > 0) {
            html += '<details class="round-collapse" style="margin-bottom:10px;border:1px dashed #4a4a50;border-radius:8px;overflow:hidden;background:#1e1e1e;">';
            html += '<summary style="background:#252526;padding:6px 12px;font-size:0.8rem;color:#90949f;cursor:pointer;user-select:none;">📦 前 ' + collapseCount + ' 輪工具過程（已摺疊，點擊展開）</summary>';
            html += '<div style="padding:2px 0 0 0;">';
            for (var ci = 0; ci < collapseCount; ci++) {
                html += _buildRoundBlockHtml(arr[ci], ci, false, false, true);
            }
            html += '</div></details>';
        }
        for (var i = collapseCount; i < arr.length; i++) {
            var isActive = (i === currentRoundIdx[agent]);
            var isLast = (i === arr.length - 1);
            html += _buildRoundBlockHtml(arr[i], i, isActive, isLast, false, isActive && isLast);
        }
        var listEl = container.querySelector('.round-blocks-list');
        if (!listEl) {
            listEl = document.createElement('div');
            listEl.className = 'round-blocks-list';
            container.insertBefore(listEl, container.firstChild);
        }
        // 🔧 保存 details（思考/工具框）展開狀態：流式重建時不關閉用戶正在看的思考框
        // 🔧 done(finalize) 時不恢復 → 生成完成關閉一次；之後 streamFinished 阻止重建，用戶展開狀態保持
        var _savedOpen = [];
        if (!finalize) {
            listEl.querySelectorAll('details').forEach(function(d) { _savedOpen.push(d.open); });
        }
        html += _buildRoundMediaHtml(_collectRoundMedia(arr));
        listEl.innerHTML = html;
        // 🔧 重建後恢復展開狀態（僅流式期間；done 時保持關閉一次）
        if (!finalize && _savedOpen.length) {
            var _newDetails = listEl.querySelectorAll('details');
            _newDetails.forEach(function(d, i) { if (_savedOpen[i]) d.open = true; });
        }
        // 🔧 統一顯示：流式與 done 都只保留 round-blocks 卡片，隱藏冗餘的 think-container / message-bubble（避免重複顯示、混成一條）
        var _dupThink = container.querySelector(".think-container");
        var _dupBubble = container.querySelector(".message-bubble");
        if (_dupThink) _dupThink.style.display = "none";
        if (_dupBubble) _dupBubble.style.display = "none";
        scrollToBottom();
    }


    // 2026-09-29 架（item1）：重啟提示 —— 頁面頂端浮動橫幅，6 秒後淡出；可重複呼叫不疊加。
function _showRestartNotice(msg) {
    try {
        var el = document.getElementById('mokRestartNotice');
        if (!el) {
            el = document.createElement('div');
            el.id = 'mokRestartNotice';
            el.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:99999;'
                + 'background:#2b2b2b;color:#ffd479;border:1px solid #ffd47955;border-radius:8px;'
                + 'padding:8px 14px;font-size:13px;box-shadow:0 4px 16px #0008;transition:opacity .4s;';
            document.body.appendChild(el);
        }
        el.textContent = msg;
        el.style.opacity = '1';
        clearTimeout(window.__mokRestartTimer);
        window.__mokRestartTimer = setTimeout(function () { try { el.style.opacity = '0'; } catch (e) {} }, 6000);
    } catch (e) { console.warn('[restart-notice] 顯示失敗', e); }
}

// [indexPage|思考無輪次自癒|無縫接回只轉發 think/reply、不發 iteration_start；前端若硬等 iteration_start，整段思考會被丟棄，畫面只剩「工作中」|20261026_0340(HK)]
function _ensureRound(agent) {
    if (!rounds[agent]) rounds[agent] = [];
    var _i = currentRoundIdx[agent];
    if (_i !== undefined && _i >= 0 && rounds[agent][_i]) return _i;
    var _last = rounds[agent][rounds[agent].length - 1];
    var _empty = !!_last && !(_last.think || _last.reply
        || (_last.tool_calls && _last.tool_calls.length)
        || (_last.tool_results && _last.tool_results.length));
    if (!_empty) {
        rounds[agent].push({think: '', tool_calls: [], tool_results: [], reply: '', iteration: rounds[agent].length + 1, media: []});
    }
    currentRoundIdx[agent] = rounds[agent].length - 1;
    return currentRoundIdx[agent];
}

function _onChatStream(data, channel) {
    _stallMark(data && data.agent);   // [稚|2026-10-31|C] 收到事件＝後端還活著，重置停滯計時
    // 🔧 2026-09-19 防「同一事件被處理兩次」：本檔補丁後曾同時掛了兩份 chat_stream 與 chat_stream_sse 監聽，
    // 同一顆事件物件會進到這裡兩次，思考與回覆逐塊加倍、輪次標題也會重複（F5 重新載入歷史才恢復正常）。
    // 用物件標記去重：同一事件物件只處理第一次，即使監聽被重複掛載也不會重複輸出。
    if (data && data.__mokStreamHandled) return;
    try { Object.defineProperty(data, '__mokStreamHandled', { value: true, enumerable: false, configurable: true }); }
    catch (e) { try { data.__mokStreamHandled = true; } catch (e2) {} } try { if (window.MokLive) window.MokLive.feed(data); } catch (eML) {}
    // 2026-09-29 架（item1）：優雅重啟通知 —— 後端重啟前廣播，前端顯示提示；連線中斷後會自動續流把答案接回來。
    if (data && data.type === 'server_restart') {
        try { _showRestartNotice(data.content || '服務正在重啟，本輪回覆會自動接續，請稍候…'); } catch (eR) {}
        return;
    }

    // 🔧A（2026-09-29 稚）：SSE 通道事件計數：每處理一顆事件 +1，即為續流 after 游標（對齊後端 sent_abs）。
    try {
        if (channel === 'sse' && data.type !== 'stream_meta' && data.type !== 'ping') {
            const _sidCnt = _sseSessionByAgent[data.agent];
            if (_sidCnt) _sseAppliedCount[_sidCnt] = (_sseAppliedCount[_sidCnt] || 0) + 1;
        }
    } catch (eCnt) {}
    // 【2026-10-03 稚 A案】SSE 心跳 ping：只代表連線活著（onmessage 已重置停滯看門狗），
    //   不進渲染管線、不計入續流游標，避免重連 after 偏移而漏掉真正的事件。
    if (data && data.type === 'ping') return;
    // [indexPage|墊場音|只有「真答案」才收：reply/error 收聲；done 收聲後補一句收尾 beat。
    //  think／tool／狀態／心跳一律繼續填空（舊版任何事件都 pause，常在第一句播 0.1 秒就被切斷）|20261127_0430(靜)]
    try {
        if (data && data.agent && typeof MokFiller !== "undefined") {
            var _ft = data.type;
            if (_ft === "reply") {
                MokFiller.pause(data.agent);          // 先收聲，保留工作輪，2.5s 無新內容自動恢復
            } else if (_ft === "error") {
                MokFiller.stop(data.agent);
            } else if (_ft === "done") {
                var _fr = String(data.final_reply || "");
                var _waitCue2 = /等待.*補充|請直接補充|繼續碼|需要你補充|人工補充/i.test(_fr);
                MokFiller.stop(data.agent, { thenPlay: data.superseded ? "" : (_waitCue2 ? "long" : "done") });
            }
        }
    } catch (eF2) {}
    // 🔧 除錯追蹤：記錄每個事件（含 channel / streamFinished / gen），供重複輸出問題分析
    try {
        if (!window.__chatEventLog) window.__chatEventLog = [];
        window.__chatEventLog.push({
            t: Date.now(),
            type: data.type,
            agent: data.agent,
            ch: channel,
            fin: !!streamFinished[data.agent],
            gen: streamGen[data.agent] || 0,
            len: (data.content || '').length
        });
        if (window.__chatEventLog.length > 5000) window.__chatEventLog.splice(0, 1000);
    } catch (e) {}
    // 🔧 效能修復：reply/think 每個 chunk 都 console.log 會拖垮主執行緒（尤其開 DevTools 時），只記錄稀有事件
    if (data.type !== 'reply' && data.type !== 'think') {
        console.log('[chat_stream] 收到事件:', data.type, data.agent, data.content ? data.content.substring(0, 50) : '');
    }
    const agent = data.agent; // 修復對話污染：事件必須自帶 agent 標籤，缺失時直接丟棄，不得回退到 currentAgent（否則 A 的輸出會被誤歸到 B）
    if (!agent) {
        console.warn('[chat_stream] 無法識別 agent，跳過狀態更新');
        return;
    }
    // [indexPage|事件冪等閘|同一事件重複抵達一律丟棄，並記下攔截數供診斷|20261118_0253(HK)]
    if (data._turn && typeof data._idx === 'number') {
        if (_mokEvtTurn[agent] !== data._turn) { _mokEvtTurn[agent] = data._turn; _mokEvtIdx[agent] = -1; }
        if (data._idx <= _mokEvtIdx[agent]) {
            _mokEvtDrops[agent] = (_mokEvtDrops[agent] || 0) + 1;
            return;
        }
        _mokEvtIdx[agent] = data._idx;
    }
    // 🔧 核心防重複（第 3 層）：done 後一律丟棄殘留事件。
    // 殘留來源：雙通道晚到封包 / 續流重播 / 上一輪未排空的事件。
    // 若放行，think/reply/tool_calls/tool_result 會經 _scheduleRoundRender/_ensureStreamUI
    // 重建 assistant div 或重顯 stream-container → 輸出重複（「第2次是多餘」的元兇）。
    if (streamFinished[agent] && data.type !== 'done') {
        return;
    }
    // 🔧 防雙通道重複輸出：後端 stream_emit 會同時透過 Socket.IO 與 SSE 隊列發送同一批事件，
    // 前端若兩條通道都處理，每個 iteration_start/think/reply/tool_calls/done 都會執行兩次 → 輸出重複。
    // 當該 agent 已有 active SSE/fetch 串流（事件會經 chat_stream_sse 送達），直接忽略 Socket.IO 的重複事件。
    if (channel === 'socket') {
        // 🔧 2026-09-19：EventSource 續流連線（_activeEventSources）也算 SSE 已接手，
        // 否則續流期間 socket 事件會再餵一次，同一段回覆就會重複輸出。
        var _sseResumeLive = false;
        try { _sseResumeLive = (typeof _activeEventSources !== 'undefined' && !!_activeEventSources[agent]); } catch (e) { _sseResumeLive = false; }
        if (_sseSessionByAgent[agent] || _activeSSEControllers[agent] || _sseResumeLive) {
            return;
        }
    }
    if (!agentStates[agent]) {
        agentStates[agent] = { isRunning: false, hasNewCompleted: false };
    }
    // 🔧 done 事件不需要標記工作中
    if (data.type !== 'done') {
        const wasRunning = agentStates[agent].isRunning;
        agentStates[agent].isRunning = true;
        // 🔧 只在狀態真正變化時才重建列表（避免每個 chunk 都重建 DOM）
        if (!wasRunning) {
            renderAgentList();
        }
        // 🔧 只有當前侍女工作中才隱藏輸入框（背景侍女不影響）
        if (agent === currentAgent) {
            showWorkingIndicator();
        }
    }

    if (data.type === 'iteration_start') {
        // 🔧 done 後殘留的 iteration_start 不得再新增輪次/重建 UI（防輸出重複）
        if (streamFinished[agent]) return;
        if (!rounds[agent]) rounds[agent] = [];
        var _prevR = rounds[agent][rounds[agent].length - 1];
        var _prevEmpty = !!_prevR && !(_prevR.think || _prevR.reply || (_prevR.tool_calls && _prevR.tool_calls.length) || (_prevR.tool_results && _prevR.tool_results.length));
        var _sameIter = !!_prevR && data.iteration !== undefined && data.iteration !== null && Number(_prevR.iteration) === Number(data.iteration); var _inProgress = !!_prevR && !!_prevR.think && !_prevR.reply && !(_prevR.tool_calls && _prevR.tool_calls.length) && !(_prevR.tool_results && _prevR.tool_results.length); /* [indexPage|思考時有時無|同一輪的 iteration_start 會重複到達（雙通道／自癒已先開輪／續流），舊碼只認「空輪」可沿用，於是自癒輪已有思考時就多開一個空輪，思考被摺進「前 N 輪」→ 一時有一時冇|20261026_0306(HK)] */ if (_prevEmpty || _sameIter || _inProgress) {
            // 方案C：前置的語義搜索/經驗參考已落在這一輪，沿用不另開新輪
            _prevR.iteration = data.iteration;
        } else {
            rounds[agent].push({think: '', tool_calls: [], tool_results: [], reply: '', iteration: data.iteration, media: []});
        }
        currentRoundIdx[agent] = rounds[agent].length - 1;
        _renderRoundBlocks(agent);
        return;
    }
    if (data.type === 'think') {
        accumulatedThink[agent] = (accumulatedThink[agent] || '') + data.content;
        _ensureRound(agent);   // [indexPage|思考無輪次自癒|無輪次時自行開一輪，否則整段思考被丟棄|20261026_0340(HK)]
        // 🔧 更新當前輪次的思考內容
        if (rounds[agent] && currentRoundIdx[agent] !== undefined) {
            var rIdx = currentRoundIdx[agent];
            if (rounds[agent][rIdx]) rounds[agent][rIdx].think += data.content;
            // 🔧C（2026-09-29 稚）：緩衝重播事件只重建、不 append（避免重播文字疊加在既有 DOM 上）
            if (data.replay) {
                _scheduleRoundRender(agent);
            } else if (!_incrementalUpdateRoundText(agent, 'think', data.content)) {
                _scheduleRoundRender(agent);
            }
        }
        // 方案A/B(20260904)：思考串流只寫入輪次區塊 .round-think-text（單一即時節點）；已移除 #think-content 底部面板與舊式 .think-content 的重複寫入
} else if (data.type === 'tool_calls') {
        if (rounds[agent] && currentRoundIdx[agent] !== undefined) {
            var rIdx = currentRoundIdx[agent];
            if (rounds[agent][rIdx]) rounds[agent][rIdx].tool_calls = data.calls;
            if (!_incrementalUpdateRoundTools(agent)) _scheduleRoundRender(agent);
        }
    } else if (data.type === 'tool_result') {
        if (rounds[agent] && currentRoundIdx[agent] !== undefined) {
            var rIdx = currentRoundIdx[agent];
            if (rounds[agent][rIdx]) {
                rounds[agent][rIdx].tool_results.push({name: data.tool_name || '未知工具', content: data.content});
                // [idx|媒體標題|串流當下即建索引，不必等 F5 才能在歷史清單看到逐字稿；僅 stt/vision 結果含逐字稿，其餘工具不刷新，免每個工具結果都觸發 innerText 強制 reflow（長對話／工具多時會卡）|20261029_0045(HK)｜20261029_0130(HK) 加工具守衛]
                if (data.tool_name === 'stt' || data.tool_name === 'vision') {
                    mediaIndexRound(rounds[agent][rIdx]);
                    _mediaRefreshLastUserTitle();
                }
                if (data.media && data.media.length) {
                    if (!Array.isArray(rounds[agent][rIdx].media)) rounds[agent][rIdx].media = [];
                    rounds[agent][rIdx].media = rounds[agent][rIdx].media.concat(data.media);
                }
            }
            if (data.media && data.media.length) { _scheduleRoundRender(agent); }
            else if (!_incrementalUpdateRoundTools(agent)) { _scheduleRoundRender(agent); }
        }
    } else if (data.type === 'reply') {
        const subtype = data.subtype || 'normal';
        const content = data.content || '';
        // 方案B(20260904)：底部即時串流面板已收掉，此處不再顯示
        if (subtype === 'pending_list') {
            pendingWorkList = content;
            document.getElementById('showPendingBtn').style.display = 'inline-block';
            return;
        }
        // 方案C：語義搜索 / 經驗參考 / 工具過程 直接歸入本輪，不再走頂部三顆按鈕
        if (subtype === 'tool_process' || subtype === 'semantic_search' || subtype === 'experience') {
            if (!rounds[agent]) rounds[agent] = [];
            if (currentRoundIdx[agent] === undefined || currentRoundIdx[agent] < 0 || !rounds[agent][currentRoundIdx[agent]]) {
                rounds[agent].push({think: '', tool_calls: [], tool_results: [], reply: '', iteration: rounds[agent].length + 1, media: []});
                currentRoundIdx[agent] = rounds[agent].length - 1;
            }
            var _auxKey = subtype === 'semantic_search' ? 'semantic' : (subtype === 'experience' ? 'experience' : 'tool_process');
            var _auxRound = rounds[agent][currentRoundIdx[agent]];
            _auxRound[_auxKey] = (_auxRound[_auxKey] || '') + content + '\n\n';
            if (agent === currentAgent) _scheduleRoundRender(agent);
            return;
        }
        // 🔧 2026-09-19：工具執行結果（subtype=tool_result）不再黏進回覆文字，
        // 改歸入本輪「工具結果」區塊（可摺疊），避免出現「一長牆」。
        if (subtype === 'tool_result') {
            if (rounds[agent] && currentRoundIdx[agent] !== undefined) {
                var trIdx = currentRoundIdx[agent];
                if (rounds[agent][trIdx] && Array.isArray(rounds[agent][trIdx].tool_results)) {
                    rounds[agent][trIdx].tool_results.push({ name: data.tool_name || '工具', content: content });
                    if (data.media && data.media.length) {
                        if (!Array.isArray(rounds[agent][trIdx].media)) rounds[agent][trIdx].media = [];
                        rounds[agent][trIdx].media = rounds[agent][trIdx].media.concat(data.media);
                    }
                }
                if (data.media && data.media.length) { _scheduleRoundRender(agent); }
                else if (!_incrementalUpdateRoundTools(agent)) { _scheduleRoundRender(agent); }
            }
            return;
        }
        try { var _dupr = (rounds[agent] && currentRoundIdx[agent] !== undefined && rounds[agent][currentRoundIdx[agent]]) ? (rounds[agent][currentRoundIdx[agent]].reply || '') : ''; if (content && _dupr && _dupr === content) { console.warn('[dup-guard] skip whole-block reply resend, len=' + content.length); return; } } catch (eDup) {}
        accumulatedReply[agent] = (accumulatedReply[agent] || '') + content;
        // [indexPage|串流朗讀|reply 一到即切句朗讀（replay 重播不重唸）|20261115_1728(HK)]
        if (!data.replay) { try { _spqFeed(content, agent); } catch (eSpqF) { console.warn("[朗讀] feed 失敗", eSpqF); } }
        _ensureRound(agent);   // [indexPage|思考無輪次自癒|回覆同樣不可在無輪次時被丟棄|20261026_0340(HK)]
        if (rounds[agent] && currentRoundIdx[agent] !== undefined) {
            var rIdx = currentRoundIdx[agent];
            if (rounds[agent][rIdx]) rounds[agent][rIdx].reply += content;
            // 🔧C（2026-09-29 稚）：緩衝重播事件只重建、不 append（避免重播文字疊加在既有 DOM 上）
            if (data.replay) {
                _scheduleRoundRender(agent);
            } else if (!_incrementalUpdateRoundText(agent, 'reply', content)) {
                _scheduleRoundRender(agent);
            }
        }
        // 方案A/B(20260904)：回覆串流只寫入輪次區塊 .round-reply-text（單一即時節點）；已移除 #reply-content 底部面板的重複寫入
        // 🔧 只更新與當前世代匹配的 div
        // 方案B(20260904)：舊式 .message-bubble 已被輪次區塊取代（且早已脫離 DOM），停用此重複寫入
        if (false && currentReplyDiv[agent] && _checkStreamGen(agent, currentReplyDiv[agent])) {
            let displayContent = content;
            if (subtype === 'tool_result') {
                displayContent = `📋 執行結果\n\n${content}`;
            }
            // 🔧 效能修復：innerText += 會整段重讀重寫，改為 append 文字節點
            currentReplyDiv[agent].appendChild(document.createTextNode(displayContent));
        }
        const assistantMsg = currentReplyDiv[agent]?.closest('.message.assistant');
        if (assistantMsg) {
            const thinkHeader = assistantMsg.querySelector('.think-container > div:first-child');
            if (thinkHeader && thinkHeader.innerText.includes('思考中')) {
                thinkHeader.innerText = ` ${agent}回答：`;
            }
        }
    } else if (data.type === 'backstop') {
        // 2026-12-08 衍｜主人：「我喺前台完全睇唔到變化」。後端包底一接手就立即推送本事件，
        //   即場用重寫文字換走串流時已顯示的拒絕原文，並保留頁尾模型名（done 會再帶一次）。
        try {
            accumulatedReply[agent] = String(data.content || '');
            if (rounds[agent] && rounds[agent].length) {
                var _bsLast = rounds[agent][rounds[agent].length - 1];
                if (_bsLast) _bsLast.reply = String(data.content || '');
                _renderRoundBlocks(agent, true);
            }
            console.log('🩹 包底接手 → ' + (data.label || '') + '（' + (data.model_name || '') + '）');
        } catch (eBs) { console.warn('[包底] 前端換字失敗', eBs); }
    } else if (data.type === 'done') {
        // [indexPage|重複事件診斷|有攔截就講出來，否則永遠不知道是哪條通道在重送|20261118_0253(HK)]
        if (_mokEvtDrops[agent]) {
            console.warn('[dedupe] ' + agent + ' 本回合攔下重複事件 ' + _mokEvtDrops[agent] + ' 筆');
            _mokEvtDrops[agent] = 0;
        }
        // 🔧 防雙通道重複 done：後端 stream_emit 同時走 Socket.IO 與 SSE，第二個 done 再執行會重建 assistant div → 輸出重複
        if (streamFinished[agent]) return;
        // [indexPage|supersede 可見化|本輪被新訊息中止時必須說出來，不可靜默假裝完成|20261028_0205(HK)]
        if (data.superseded) {
            try { showQuoteToast('⏹ 本輪已被您的新訊息中止（未完成，可按「繼續」接回）'); } catch (eSup) {}
        }
        clearPersistedRunningAgent(agent);
        const reply = data.final_reply || accumulatedReply[agent] || '';
        const think = accumulatedThink[agent] || '';
        const normalizedReply = String(reply || '');
        // ✨ C: vast girl 引擎確認按鈕（後端在 done 事件附帶 girl_confirm 時顯示）
        if (data.girl_confirm) {
            renderGirlConfirmWeb(data.girl_confirm, agent);
        }
        const waitingCue = /等待.*補充|請直接補充|繼續碼|等待你的補充|需要你補充|人工補充/i.test(normalizedReply);
        if (waitingCue) {
            const continueCodeMatch = normalizedReply.match(/`?([a-z0-9]{8,12})`?/i) || normalizedReply.match(/繼續碼[：:]\s*([a-z0-9]{8,12})/i);
            const continueCode = continueCodeMatch ? continueCodeMatch[1] : null;
            const waitingFor = /驗證碼|captcha|路徑|path|檔案/i.test(normalizedReply) ? 'captcha_or_path' : 'manual_input';
            showWaitingForUserPanel(agent, waitingFor, continueCode, '任務已暫停，請補充必要資訊後繼續。');
        } else {
            hideWaitingForUserPanel();
        }
        // 🔧 捕獲 done 時的世代，防止舊 done 污染新 UI
        const doneGen = streamGen[agent] || 0;
        // 🔧 取消未執行的渲染排程，避免 done 後舊 RAF 重建出重複/錯誤的 assistant div
        if (_roundRenderRAF[agent]) {
            cancelAnimationFrame(_roundRenderRAF[agent]);
            _roundRenderRAF[agent] = null;
        }
        _roundRenderPending[agent] = false;
        console.log('🏁 done 事件觸發，累積回覆長度:', reply.length);
        // 🔔 LLM 完成提示（聲音+震動+瀏覽器通知） by indexPage
        try { if (window.Notifier) Notifier.done(agent, reply); } catch (e) { console.warn('[notify] done 失敗:', e); }
        // [indexPage|連續對話自動朗讀|AI 回覆完成即朗讀（僅連續對話開咪＋朗讀開關開啟時）；播完才恢復收音|20261115_1646(HK)]
        try { _spqFlush(reply, agent); } catch (eSpk) { console.warn("[朗讀] 排程失敗", eSpk); }
        // === 重啟警告檢測 | idx | 202607290024 ===
        if (checkRestartWarning(reply)) {
            triggerRestartWarning(agent, reply);
        }
        if (agentStates[agent]) {
            agentStates[agent].isRunning = false;
            if (agent !== currentAgent) {
                agentStates[agent].hasNewCompleted = true;
                markAutoUnread(agent);   // ★ 2026-10-08：自動未讀落盤後端，刷新／重啟仍保留
            } else {
                agentStates[agent].hasNewCompleted = false;
            }
            /* idx|最近對話即時上移：原碼先 renderAgentList() 才寫 lastActive，卡片永遠慢一拍|20261113_0110(HK) */
            agentStates[agent].lastActive = Date.now() / 1000;
            renderAgentList();
        }
        // 🔧 無論 agentStates 狀態如何，done 就該關閉工作中指示器
            if (agent === currentAgent) {
                hideWorkingIndicator();
            } else {
                // 背景侍女完成，檢查當前侍女是否工作中
                const curState = agentStates[currentAgent];
                if (!curState || !curState.isRunning) {
                    hideWorkingIndicator();
                }
                // 若當前侍女仍在工作中，保持輸入框隱藏
        }
        if (agentStates[agent]) {
            _renderRoundBlocks(agent, true);
        }

        if (reply || think) {
            const isPending = reply.includes('未完成的工作') && reply.includes('繼續碼');
            const isTool = reply.includes('### LLM 迭代') || reply.includes('### 工具調用');
            const isSemantic = reply.includes('相關歷史對話（語義搜索）') || reply.includes('找到以下相關對話');
            const isExperience = reply.includes('相關經驗參考');
            if (!isPending && !isTool && !isSemantic && !isExperience) {
                // 🔧 統一顯示：done 後沿用流式時的 round-blocks-container 樣式（有邊框 + 標題列），不再寫入 message-bubble 純文字
                // 1) 確保最終回覆已進入 rounds，讓 _renderRoundBlocks 以相同樣式渲染
                if (!rounds[agent] || !rounds[agent].length) {
                    rounds[agent] = [{ think: think, tool_calls: [], tool_results: [], reply: reply, iteration: 1, media: [] }];
                    currentRoundIdx[agent] = 0;
                } else {
                    const lastRound = rounds[agent][rounds[agent].length - 1];
                    if (lastRound) {
                        // 2026-11-23 稚：拒答包底已改寫本輪回覆 → 必須覆寫畫面上已串流的拒絕原文
                        if (data.backstop_replace || data.backstop) {
                            lastRound.reply = reply;
                            // 2026-12-08 衍：_renderRoundBlocks 在本段之前已先跑一次，lastRound 到這裡才更新，
                            //   不同步補一次渲染 → 畫面永遠停在串流時的拒絕原文（主人實測「從來冇變」的真因）。
                            setTimeout(function () { try { _renderRoundBlocks(agent, true); } catch (eR) {} }, 0);
                        }
                        else if (reply && !lastRound.reply) lastRound.reply = reply;
                        if (data.model_tag && lastRound.reply && !lastRound.reply.endsWith(data.model_tag)) lastRound.reply += data.model_tag;
                        if (think && !lastRound.think) lastRound.think = think;
                    }
                }
                // 2) 全部標記為完成（標題列顯示「完成」而非「進行中」）
                currentRoundIdx[agent] = -1;
                _renderRoundBlocks(agent, true);

                // 3) 移除佔位的 message-bubble / think-container，避免與 round-block 重複顯示（done 後變醜的主因）
                if (currentAssistantDiv[agent] && document.contains(currentAssistantDiv[agent])) {
                    const _rbContainer = currentAssistantDiv[agent].querySelector('.round-blocks-container');
                    if (_rbContainer) {
                        _rbContainer.querySelectorAll('.message-bubble, .think-container').forEach(el => el.remove());
                    }
                }

                // 4) 更新 meta：工作中/回應中 → 完整訊息列（📋 🧠 模型 [ID] 💰 👍 🔖）；20261016 起 done 當下即顯示，不必再重載
                if (currentAssistantDiv[agent] && document.contains(currentAssistantDiv[agent])) {
                    const meta = currentAssistantDiv[agent].querySelector('.message-meta');
                    if (meta) {
                        // 🔧 20261016（indexPage）：done 當下就補上完整訊息列（📋 🧠 模型 [ID] 💰 👍 🔖），
                        // 不再只寫純文字——否則主人要 F5 或切換侍女（=重讀歷史）才看得到那一行。
                        // 本輪 token／費用：與歷史訊息同一套估算法（(思考+回覆) 字數 ÷ 4）
                        var _metaTokens = Math.ceil((think + reply).length / 4);
                        var _metaPrice = (typeof MokAgi_Token_Price_HK === 'number' && MokAgi_Token_Price_HK) ? MokAgi_Token_Price_HK : 0;
                        meta.innerHTML = buildMessageMetaHtml({
                            copyText: reply,
                            modelName: (function () {
                                var _mn = _mokMsgModelName(reply, data.model_name);
                                try {
                                    if (data.backstop) {
                                        var _bm = String(data.backstop).replace(/^L5m?:/, '');
                                        if (_bm && _mn.indexOf(_bm) === -1) return _mn + ' → ' + _bm + '（包底）';
                                    }
                                } catch (eMn) {}
                                return _mn;
                            })(),
                            convId: data.conv_id || '?',
                            agentName: agent,
                            timeText: new Date().toLocaleString(),
                            estimatedTokens: _metaTokens,
                            estimatedCost: (_metaTokens * _metaPrice).toFixed(6)
                        });
                        // ★ P0（稚 2026-10-30）：估算值必須自報估算，唔可以冒充真數
                        try {
                            var _estBtn = meta.querySelector('button[onclick*="renderTokenStats"]');
                            if (_estBtn) _estBtn.title = '估算值（(思考+回覆)字數 ÷ 4），非真實 token；真值稍後由 token_usage 校正｜HK$' + (MokAgi_Token_Price_HK * 1000000) + ' 每百萬 詞元';
                        } catch (eEst) {}
                        // innerHTML 會重建按鈕節點 → 立即重綁事件（下方 MutationObserver 保底也會補綁）
                        try { bindMessageActionButtons(); } catch (eBindMeta) {}

                        // ★ 2026-10-25 token女：語音（STT／TTS）費用併入顯示（1 詞元 ≡ 1 token（匯率不變））
                        // 語音不寫 token_usage，故回合結束後向 /api/billing/audio 取回本回合語音點數。
                        (async function (_metaEl, _agent, _price, _llmEst) {
                            try {
                                const _since = _mokTurnStartByAgent[_agent] || (Date.now() / 1000 - 300);
                                const _j = await _mokAudioBillOfTurn(userId, _agent, _since);
                                if (!_j || !_metaEl || !document.contains(_metaEl)) return;
                                const _audioPts = Number(_j.credits) || 0;
                                const _llmReal = (typeof _j.llm_tokens === "number" && !_j.llm_tokens_estimated);
                                const _llmPts = _llmReal ? _j.llm_tokens : (_llmEst || 0);
                                // ★ P0（稚 2026-10-30）：後端有真 token 就即刻覆寫 💰 徽章，
                                //   唔再讓「字數 ÷ 4」的估算值長期冒充真實用量（實測曾低估 145 倍）。
                                try {
                                    if (_llmReal && _llmPts > 0) {
                                        const _rBtn = _metaEl.querySelector('button[onclick*="renderTokenStats"]');
                                        if (_rBtn) {
                                            _rBtn.textContent = '\uD83D\uDCB0$' + (_llmPts * (_price || 0)).toFixed(6) + '/' + _llmPts + '\uD83E\uDDEE';
                                            _rBtn.title = '真實用量：token_usage 結算（1 詞元 ≡ 1 token（匯率不變））｜HK$' + (MokAgi_Token_Price_HK * 1000000) + ' 每百萬 詞元 · MOKAGI';
                                        }
                                    }
                                } catch (eP0) {}

                                const _credits = _audioPts > 0 ? (_llmPts + _audioPts) : 0;
                                if (!_credits) return;
                                const _chip = document.createElement('span');
                                _chip.className = 'mok-audio-bill-chip';
                                _chip.title = '🧾 本回合合計（LLM＋語音），點此看明細';
                                _chip.style.cssText = 'background:#22343a;color:#4ec9b0;border:1px solid #4ec9b0;border-radius:4px;cursor:pointer;font-size:inherit;padding:0 4px;margin-left:4px';
                                _chip.textContent = '🧾本回合' + _credits + '點≈HK$' + (_credits * (_price || 0)).toFixed(6);
                                _chip.addEventListener('click', function () {
                                    const _old = document.getElementById('mok-audio-bill-card');
                                    if (_old) _old.remove();
                                    document.body.insertAdjacentHTML('beforeend', _mokAudioBillCardHtml(Object.assign({}, _j, { credits: _credits }), _price, _llmPts, _llmReal));
                                });
                                const _btn = _metaEl.querySelector('button[onclick*="renderTokenStats"]');
                                if (_btn && _btn.parentNode) _btn.parentNode.insertBefore(_chip, _btn.nextSibling);
                                else _metaEl.appendChild(_chip);
                            } catch (eA) { console.warn('[audio-bill] 併入顯示失敗:', eA); }
                        })(meta, agent, _metaPrice, _metaTokens);
                    }
                }

                // 5) 更新 conv_id（從 done 事件獲取）
                // 🔧 20260927 修復：只有「目前顯示的侍女」才可改畫面，否則背景侍女 done 會污染當前對話
                // （改錯 data-conv-id、蓋掉標題）並以 innerHTML 改寫洗掉按鈕的事件監聽器。
                if (data.conv_id && agent === currentAgent) {
                    const _lastUser = chatMessagesDiv.querySelector(".message.user:last-of-type");
                    const _lastAssistant = chatMessagesDiv.querySelector(".message.assistant:last-of-type");
                    if (_lastUser) { _lastUser.dataset.conv_id = data.conv_id; }
                    if (_lastAssistant) { _lastAssistant.dataset.conv_id = data.conv_id; }
                    if (_lastAssistant) {
                        const _meta = _lastAssistant.querySelector(".message-meta");
                        if (_meta) {
                                                        _setMetaConvId(_meta, data.conv_id);
                        }
                    }
                    if (_lastUser) {
                        const _meta2 = _lastUser.querySelector(".message-meta");
                        if (_meta2) { _setMetaConvId(_meta2, data.conv_id, true); }
                    }
                }
            }
        }
        // stream-container 已停用；done 事件不再操作它，避免重複清理與 DOM 干擾
        // 🔧 標記該 agent 流式已結束，殘留 reply/think 事件不得再重建 UI
        streamFinished[agent] = true;

        // 🔧 僅在世代未變時清除參考（防止清除新訊息的 UI 參考）
        if (streamGen[agent] === doneGen) {
            currentThinkDiv[agent] = null;
            currentReplyDiv[agent] = null;
            currentAssistantDiv[agent] = null;
            accumulatedReply[agent] = '';
            accumulatedThink[agent] = '';
        }
    }
}

















    function renderGirlConfirmWeb(cfg, agent) {
        try {
            if (!cfg) return;
            const listEl = document.getElementById('message-list') || document.getElementById('chatMessages');
            if (!listEl) return;
            // 找最後一則 assistant 泡泡，插在其後
            let refEl = null;
            const msgs = listEl.querySelectorAll('.message.assistant');
            if (msgs.length) refEl = msgs[msgs.length - 1];
            const box = document.createElement('div');
            box.className = 'message assistant girl-confirm-box';
            box.style.cssText = 'margin:8px 0;padding:8px 10px;border:1px dashed #e17055;border-radius:8px;background:rgba(225,112,85,.08);font-size:13px;color:#dfe6e9;max-width:85%;';
            const note = document.createElement('div');
            note.textContent = cfg.text || '🧠 一般模型出現安全拒答。要切到「vast girl」引擎嗎？';
            note.style.marginBottom = '6px';
            box.appendChild(note);
            const btns = document.createElement('div');
            (cfg.actions || []).forEach(function(a){
                const b = document.createElement('button');
                b.textContent = a.label || a.id;
                b.style.cssText = 'margin-right:8px;padding:5px 14px;border:none;border-radius:6px;cursor:pointer;font-size:13px;background:#e17055;color:#fff;';
                if (a.id === 'girl_no') b.style.background = '#636e72';
                b.onclick = function(){ girlConfirmActionWeb(a.id, agent, box, b); };
                btns.appendChild(b);
            });
            box.appendChild(btns);
            if (refEl && refEl.parentNode) refEl.parentNode.insertBefore(box, refEl.nextSibling);
            else listEl.appendChild(box);
            listEl.scrollTop = listEl.scrollHeight;
        } catch (e) { console.warn('[girl] render fail', e); }
    }

    function _girlCurrentConvId() {
        // 取目前對話最尾一則訊息的 conv_id，讓侍女訊息歸到同一串對話
        try {
            const els = document.querySelectorAll('#message-list .message, #chatMessages .message');
            for (let i = els.length - 1; i >= 0; i--) {
                const c = els[i].dataset ? els[i].dataset.conv_id : null;
                if (c && c !== 'null' && c !== 'undefined') return parseInt(c);
            }
        } catch (e) {}
        return null;
    }
    function girlConfirmActionWeb(action, agent, box, btn) {
        try {
            if (btn) { btn.disabled = true; btn.style.opacity = '.55'; }
            const respEl = document.createElement('div');
            respEl.style.cssText = 'margin-top:8px;font-size:12px;color:#74b9ff;white-space:pre-wrap;word-break:break-word;';
            respEl.textContent = '⏳ 處理中…';
            box.appendChild(respEl);
            // 取當前對話的 conv_id，讓侍女這則開機狀態歸到主人現在這串對話（換侍女/刷新都還在）
            let _cid = null;
            try {
                const _els = document.querySelectorAll('#message-list .message, #chatMessages .message');
                for (let _i = _els.length - 1; _i >= 0; _i--) {
                    const _c = _els[_i].dataset ? _els[_i].dataset.conv_id : null;
                    if (_c && _c !== 'null' && _c !== 'undefined') { _cid = parseInt(_c); break; }
                }
            } catch (e) {}
            fetch('/api/girl/confirm', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({action: action, agent: agent || '', conv_id: _cid})
            }).then(function(r){ return r.json(); }).then(function(j){
                respEl.textContent = (j && j.msg) ? j.msg : (j && j.error ? '❌ ' + j.error : '✅ 完成');
                if (!j || j.error) return;
                // 侍女這次的「對話回答」已在後端落盤，重載歷史讓它變成正式訊息泡泡，
                // 這樣重新整理或換侍女後都還看得到開機狀態（不再只是彈出提示）。
                if (typeof loadChatHistory === 'function') loadChatHistory().catch(function(){});
                // 「開 vast girl」是長流程（20~90 分鐘），持續追蹤並讓侍女回報進度
                if (action === 'girl_go' && j.ok !== true) {
                    startGirlStatusWatch(agent || (typeof currentAgent !== 'undefined' ? currentAgent : ''));
                }
            }).catch(function(e){
                respEl.textContent = '❌ 網路錯誤: ' + e;
            });
        } catch (e) { console.warn('[girl] action fail', e); }
    }

    let _girlStatusTimer = null;
    let _girlStatusLast = '';
    function startGirlStatusWatch(agent) {
        try {
            const ag = agent || (typeof currentAgent !== 'undefined' ? currentAgent : '稚');
            if (_girlStatusTimer) { clearInterval(_girlStatusTimer); _girlStatusTimer = null; }
            _girlStatusLast = '';
            let ticks = 0, first = true, staleTicks = 0;
            const finishWatch = function(){ if (_girlStatusTimer) { clearInterval(_girlStatusTimer); _girlStatusTimer = null; } };
            const poll = function() {
                ticks++;
                fetch('/api/girl/status?agent=' + encodeURIComponent(ag))
                    .then(function(r){ return r.json(); })
                    .then(function(j){
                        if (!j || j.ok === false) return;
                        const txt = j.text || '';
                        if (first) { first = false; _girlStatusLast = txt; }
                        else if (txt && txt !== _girlStatusLast) {
                            _girlStatusLast = txt;
                            // 讓侍女把最新開機狀態「說」進對話（落盤保存）
                            fetch('/api/chat_history', {
                                method: 'POST',
                                headers: {'Content-Type': 'application/json'},
                                body: JSON.stringify({agent: ag, role: 'assistant', content: '🖥️ 【開機進度】' + txt, conv_id: _girlCurrentConvId(), user_id: _mokUidNow()})
                            }).then(function(){ if (typeof loadChatHistory === 'function') loadChatHistory().catch(function(){}); })
                              .catch(function(){});
                        }
                        staleTicks = (j.booting === false && j.online !== true) ? (staleTicks + 1) : 0;
                        if (j.online === true || staleTicks >= 5 || ticks >= 90) finishWatch();
                    }).catch(function(){});
            };
            _girlStatusTimer = setInterval(poll, 30000);
            setTimeout(poll, 3000);
        } catch (e) { console.warn('[girl] status watch fail', e); }
    }

// 註冊 Socket.IO 和 SSE 雙通道監聽（帶 channel 標記，供 _onChatStream 去重）
// 🔧 2026-09-19 修正「流式輸出整段重複」：本檔補丁後同時存在兩份註冊，
// 同一個 chat_stream 事件會被 _onChatStream 處理兩次 → 思考/回覆逐塊加倍、輪次標題重複。
// 這裡用全域旗標確保只註冊一次，日後再併補丁也不會重複掛載。
if (!window.__mokChatStreamHooked) {
    window.__mokChatStreamHooked = true;
    socket.on('chat_stream', (d) => _onChatStream(d, 'socket'));
    window.addEventListener('chat_stream_sse', (e) => _onChatStream(e.detail, 'sse'));
}











// ---------- 接收 PM2 日誌事件 ----------
socket.on('log_line', function(data) {
    console.log('📨 收到 log_line:', data);   // 方便除錯
    if (currentTool === 'logs') {
        appendLog(data);
    }
});




    socket.on('stream_stopped', () => console.log('已停止生成'));

    // ===== 輸入框草稿自動保存 | indexPage|新增：重新整理 / 重啟 / 瀏覽器崩潰後仍保留未送出的輸入內容|20261010(HK) =====
    // 全站共用同一個輸入框，故只存單一 key；key 帶 user id，避免同機不同會員互相看到草稿。
    var _DRAFT_MAX = 200000;   // 超過此長度不存，避免撐爆 localStorage 配額
    var _draftTimer = null;
    function _chatDraftKey() {
        var uid = '';
        try { uid = localStorage.getItem('mokagi_user_id') || localStorage.getItem('web_user_id') || ''; } catch (e) {}
        return 'mok_chat_draft::' + (uid || 'guest');
    }
    function _doSaveChatDraft() {
        try {
            var ta = document.getElementById('chatInput');
            if (!ta) return;
            var v = ta.value;
            if (v && v.trim().length && v.length <= _DRAFT_MAX) localStorage.setItem(_chatDraftKey(), v);
            else localStorage.removeItem(_chatDraftKey());
        } catch (e) { /* 配額不足等：靜默忽略，絕不影響輸入 */ }
    }
    // immediate=true 立即寫入（失焦 / 關頁）；否則 400ms 防抖，打字期間不反覆寫入
    function saveChatDraft(immediate) {
        if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = null; }
        if (immediate) return _doSaveChatDraft();
        _draftTimer = setTimeout(_doSaveChatDraft, 400);
    }
    function restoreChatDraft() {
        try {
            var ta = document.getElementById('chatInput');
            if (!ta) return;
            var v = localStorage.getItem(_chatDraftKey());
            if (!v || v === ta.value) return;   // 無草稿 / 內容相同 → 不動，避免蓋掉正在打的字
            ta.value = v;
            try { ta.selectionStart = ta.selectionEnd = v.length; } catch (e) {}
            try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
        } catch (e) {}
    }

    function initChatInput() {
        const textarea = document.getElementById('chatInput');
        const sendBtn = document.getElementById('sendBtn');
        const stopBtn = document.getElementById('stopBtn');
        const mobileStopBtn = document.getElementById('mobileStopBtn');
        const clearBtn = document.getElementById('clearChatBtn');
        const send = () => {
            const msg = textarea.value.trim();
            if (!msg && attachments.length === 0) return;
            // [indexPage|語音先轉文字|20261115_0730(HK)] 轉錄中先不送，避免同一段錄音又走一次模型轉錄（重複計費）
            if (attachments.some(a => a.stt === 'pending')) {
                try { showQuoteToast('🎤 轉錄中，請稍候…'); } catch (e) {}
                return;
            }
            const hasAudio = attachments.some(a => (a.type || '').startsWith('audio/') || a.kind === 'audio');
            const hasImage = attachments.some(a => (a.type || '').startsWith('image/') || a.kind === 'image');
            const hasTextFile = attachments.some(a => a.content !== undefined);
            const hasFolder = attachments.some(a => a.kind === 'folder' || a.folder);
            let autoMsg;
            if (hasAudio) autoMsg = '（收到語音留言，請用 stt 轉錄內容後以語音回覆）';
            else if (hasImage) autoMsg = '（已貼上圖片，請分析內容）';
            else if (hasTextFile) autoMsg = '（已附上文字檔案，請依檔案內容回答）';
            else if (hasFolder) autoMsg = '（已附上資料夾，請先列出檔案清單）';
            else autoMsg = '（已附上檔案，請依內容回答）';
            try { window.__mokLastSendHasFile = !!(hasAudio || hasImage || hasTextFile || hasFolder); } catch (eF4) {}
            sendUserMessage(msg || autoMsg);
            textarea.value = '';
            textarea.style.height = 'auto';
            saveChatDraft(true);   // 送出後清掉草稿 | indexPage 20261010
        };
        // ===== 批次B 第7條：sendBtn 短按＝送出訊息；長按(≥0.5s)＝開始錄音，放開＝停止錄音 =====
        // （recordBtn 已在批次A隱藏，其錄音功能整併到 sendBtn 長按）
        (function initSendLongPress() {
            if (!sendBtn) return;
            const LONG_PRESS_MS = 500;
            let lpTimer = null;
            let lpActive = false;
            const SEND_DEFAULT_HTML = sendBtn.innerHTML;
            const startRec = () => {
                if (typeof isRecording !== 'undefined' && !isRecording) toggleRecording();
                sendBtn.classList.add('recording');
                sendBtn.innerHTML = '🔴 <span class="btn-label">錄音中</span>';
                sendBtn.title = '錄音中…放開即停止';
            };
            const stopRec = () => {
                sendBtn.classList.remove('recording');
                sendBtn.innerHTML = SEND_DEFAULT_HTML;
                sendBtn.title = '送出';
                if (typeof isRecording !== 'undefined' && isRecording) toggleRecording();
            };
            sendBtn.onclick = null; // 改由 pointer 事件統一處理，避免短按/長按重複觸發
            sendBtn.style.touchAction = 'none';
            sendBtn.style.userSelect = 'none';
            sendBtn.addEventListener('contextmenu', (e) => e.preventDefault());
            sendBtn.addEventListener('pointerdown', (e) => {
                if (e.button && e.button !== 0) return;
                lpActive = false;
                clearTimeout(lpTimer);
                lpTimer = setTimeout(() => {
                    lpActive = true;
                    startRec();
                }, LONG_PRESS_MS);
            });
            const releasePress = () => {
                clearTimeout(lpTimer);
                if (lpActive) {
                    lpActive = false;
                    stopRec(); // 長按＝錄音流程，放開後不觸發送出（由用戶確認後再按送出）
                    return;
                }
                send();
            };
            sendBtn.addEventListener('pointerup', releasePress);
            sendBtn.addEventListener('pointercancel', () => {
                clearTimeout(lpTimer);
                if (lpActive) {
                    lpActive = false;
                    stopRec();
                }
            });
        })();

        const recordBtn = document.getElementById('recordBtn');
        if (recordBtn) recordBtn.onclick = toggleRecording;

        // ===== 批次B 第8條：手機版 chatInput 左右滑手勢 =====
        // 左→右滑＝開對話歷史(jumpDropdown)；右→左滑＝開水晶盤(mobileOpenRightBtn)
        (function initInputSwipe() {
            if (!textarea) return;
            const SWIPE_MIN = 60;   // 觸發門檻（水平位移 px）
            const EDGE_ZONE = 72;   // 批次D：滑鼠起點落在輸入框左右邊緣區（px）內也可滑
            let sx = 0;
            let sy = 0;
            let tracking = false;

            function _swipeOk() { return window.innerWidth <= 768; }
            function _fireSwipe(dx, fromMouse) {
                // 批次D：滑鼠拖曳收尾時瀏覽器會補一個殘留 click，先記下時間戳，
                // 讓「點其他地方關閉浮層」的監聽忽略它（觸控不會有殘留 click，故只記滑鼠）
                window.__mokLastSwipeAt = fromMouse ? Date.now() : 0;
                if (dx > 0) {
                    document.getElementById('jumpBtn')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                } else {
                    document.getElementById('mobileOpenRightBtn')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                }
            }
            // 批次D 第2條：桌面的「手機尺寸版」用滑鼠拖曳也要能左右滑。
            // 有輸入內容時只有左右邊緣區可滑，避免搶走滑鼠選字功能。
            function _mouseSwipeAllowed(dx) {
                if (Math.abs(dx) < SWIPE_MIN) return false;
                const r = textarea.getBoundingClientRect();
                const nearEdge = (sx - r.left) <= EDGE_ZONE || (r.right - sx) <= EDGE_ZONE;
                const empty = !textarea.value || textarea.value.trim() === '';
                return nearEdge || empty;
            }
            // ① 觸控（原本行為不變）
            textarea.addEventListener('touchstart', (e) => {
                if (!_swipeOk() || e.touches.length !== 1) { tracking = false; return; }
                sx = e.touches[0].clientX;
                sy = e.touches[0].clientY;
                tracking = true;
            }, { passive: true });
            textarea.addEventListener('touchend', (e) => {
                if (!tracking) return;
                tracking = false;
                const t = e.changedTouches && e.changedTouches[0];
                if (!t) return;
                const dx = t.clientX - sx;
                const dy = t.clientY - sy;
                if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5) return;
                _fireSwipe(dx);
            }, { passive: true });
            // ② 滑鼠（批次D 新增）
            (function initMouseSwipe() {
                let mTracking = false;
                let mId = null;
                textarea.addEventListener('pointerdown', (e) => {
                    if (e.pointerType !== 'mouse' || !_swipeOk()) { mTracking = false; return; }
                    sx = e.clientX;
                    sy = e.clientY;
                    mTracking = true;
                    mId = e.pointerId;
                });
                document.addEventListener('pointerup', (e) => {
                    if (!mTracking || e.pointerId !== mId) return;
                    mTracking = false;
                    const dx = e.clientX - sx;
                    const dy = e.clientY - sy;
                    if (Math.abs(dx) < Math.abs(dy) * 1.5) return;
                    if (!_mouseSwipeAllowed(dx)) return;
                    try { textarea.setSelectionRange(textarea.selectionStart, textarea.selectionStart); } catch (err) {}
                    _fireSwipe(dx, true);
                });
            })();
        })();
        // ===== 主人需求 2026-09-21：輸入區連點 3 下 → 打開右邊工作區（toolsPanel）=====
        // 原「長按輸入框」手勢已改為「連續點 3 下」；接手原 ⚙️ menuToggle（agent頭像）鍵的功能（該鍵已下架）。
        // 手機版限定（與右滑／左滑手勢一致）；桌機版工作區本就常駐，故僅在窄螢幕（<=768px）生效。
        (function initInputTripleTap() {
            if (!textarea) return;
            const TAP_GAP_MS = 450;      // 相鄰兩下的最大間隔
            const WINDOW_MS = 1200;      // 三下須在此時間內完成
            const MOVE_TOL = 12;         // 位移超過視為滑動／選字，該下不計數
            const DEDUPE_MS = 700;       // 連續觸發去重
            let taps = [];
            let lastFire = 0;
            let downX = 0;
            let downY = 0;
            let moved = false;

            const _tapOk = () => window.innerWidth <= 768;
            // 連點抬手後瀏覽器還會補一個 click，該 click 冒泡到 .chat-main 會把面板立刻關掉，
            // 因此觸發後短暫攔截一次 click（capture 階段），確保面板留在畫面上。
            const _suppressNextClick = () => {
                const h = (ev) => {
                    ev.stopPropagation();
                    ev.stopImmediatePropagation();
                    document.removeEventListener('click', h, true);
                };
                document.addEventListener('click', h, true);
                setTimeout(() => document.removeEventListener('click', h, true), 900);
            };
            const _fire = () => {
                const now = Date.now();
                if (now - lastFire < DEDUPE_MS) return;
                lastFire = now;
                const rightPanel = document.getElementById('toolsPanel');
                if (rightPanel) rightPanel.classList.toggle('mobile-open');
                _suppressNextClick();
                if (navigator.vibrate) { try { navigator.vibrate(18); } catch (err) {} }
            };
            const _onDown = (x, y) => {
                downX = x;
                downY = y;
                moved = false;
            };
            const _onMove = (x, y) => {
                if (Math.abs(x - downX) > MOVE_TOL || Math.abs(y - downY) > MOVE_TOL) moved = true;
            };
            const _onUp = () => {
                if (moved) { taps = []; return; }   // 滑動／選字不算點擊
                const now = Date.now();
                taps = taps.filter((t) => now - t <= WINDOW_MS);   // 只保留時間窗內的點擊
                if (taps.length && now - taps[taps.length - 1] > TAP_GAP_MS) taps = [];
                taps.push(now);
                if (taps.length >= 3) {
                    taps = [];
                    if (!_tapOk()) return;
                    _fire();
                }
            };

            // (1) 觸控
            textarea.addEventListener('touchstart', (e) => {
                if (e.touches.length !== 1) return;
                _onDown(e.touches[0].clientX, e.touches[0].clientY);
            }, { passive: true });
            textarea.addEventListener('touchmove', (e) => {
                if (e.touches.length !== 1) return;
                _onMove(e.touches[0].clientX, e.touches[0].clientY);
            }, { passive: true });
            textarea.addEventListener('touchend', _onUp, { passive: true });
            textarea.addEventListener('touchcancel', () => { taps = []; }, { passive: true });

            // (2) 滑鼠（桌機把視窗縮到手機尺寸時也可連點 3 下）
            textarea.addEventListener('pointerdown', (e) => {
                if (e.pointerType !== 'mouse') return;
                _onDown(e.clientX, e.clientY);
            });
            textarea.addEventListener('pointermove', (e) => {
                if (e.pointerType !== 'mouse') return;
                _onMove(e.clientX, e.clientY);
            });
            textarea.addEventListener('pointerup', (e) => {
                if (e.pointerType !== 'mouse') return;
                _onUp();
            });

            // (3) 連點過程中若 Android 跳出原生選字選單（contextmenu），先攔下來避免干擾
            textarea.addEventListener('contextmenu', (e) => {
                if (!_tapOk()) return;
                if (taps.length >= 1) e.preventDefault();
            });
        })();

        textarea.onkeydown = (e) => {
            if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault();
                send();
            }
            // 普通 Enter 不攔截，瀏覽器會默認換行
        };
        // ===== 2026-09-22 修正：輸入框高度上限 =====
        // 舊版無上限增高且只增不減，大量文字時 textarea 撐高，把下方 .btnBox（含送出鍵）
        // 擠出畫面，手機版因此按不到送出鍵。現以 CSS max-height 為上限，超過即內部滾動。
        function _inputMaxH() {
            const mh = parseFloat(window.getComputedStyle(textarea).maxHeight);
            return (Number.isFinite(mh) && mh !== 0) ? mh : 200;
        }
        function fitInputHeight() {
            const maxH = _inputMaxH();
            textarea.style.height = 'auto';
            const target = Math.min(textarea.scrollHeight, maxH);
            textarea.style.height = Math.max(target, 44) + 'px';
            const overflowing = (maxH + 2) < textarea.scrollHeight;
            textarea.style.overflowY = overflowing ? 'auto' : 'hidden';
        }
        window.addEventListener('resize', function() { if (textarea.value) fitInputHeight(); });
        window.addEventListener('orientationchange', function() { setTimeout(fitInputHeight, 150); });
        // 手機虛擬鍵盤彈出/收起會改變 visualViewport 高度，需重算，否則送出鍵會被鍵盤遮住
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', function() { if (textarea.value) fitInputHeight(); });
        }
        textarea.oninput = function() {
            fitInputHeight();
            saveChatDraft();   // 打字即排程存草稿（含中文輸入法組字）
        };
        // 離焦 / 關頁 / 進背景：立即落地草稿，網頁卡死或瀏覽器崩潰也不丟 | indexPage 20261010
        textarea.addEventListener('blur', function() { saveChatDraft(true); });
        window.addEventListener('pagehide', function() { saveChatDraft(true); });
        window.addEventListener('beforeunload', function() { saveChatDraft(true); });
        restoreChatDraft();   // 開啟 / 刷新時還原上次未送出的內容

        // ===== Ctrl+V 貼上截圖／圖片 =====
        textarea.addEventListener('paste', (e) => {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            const imageFiles = [];
            for (const item of items) {
                if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
                    const f = item.getAsFile();
                    if (f) imageFiles.push(f);
                }
            }
            if (imageFiles.length === 0) return;

            e.preventDefault(); // 阻止圖片被直接貼進輸入框

            const now = new Date();
            const ts = now.getFullYear() +
                String(now.getMonth() + 1).padStart(2, '0') +
                String(now.getDate()).padStart(2, '0') + '_' +
                String(now.getHours()).padStart(2, '0') +
                String(now.getMinutes()).padStart(2, '0') +
                String(now.getSeconds()).padStart(2, '0');

            imageFiles.forEach((f, i) => {
                let ext = (f.type.split('/')[1] || 'png').toLowerCase();
                if (ext === 'jpeg') ext = 'jpg';
                const name = '截圖_' + ts + (imageFiles.length > 1 ? '_' + (i + 1) : '') + '.' + ext;
                const named = new File([f], name, { type: f.type });
                handleFiles([named]);
            });

            showQuoteToast('🖼️ 已加入 ' + imageFiles.length + ' 張截圖');
            textarea.focus();
        });
        // ===== 批次D 第3條：主人重啟鍵 → 先跳確認提示，確定才真的完整重啟（2026-10-03 by 稚）=====
        const _confirmStopGeneration = () => {
            showMokConfirm(
                '🔄 確定要主人重啟嗎？將完整重啟 mokagi（所有 Agent 與網頁服務），重新載入全部程式碼與補丁；正在生成的回覆會中斷，完成後頁面會自動重新載入。',
                stopGeneration,
                { okText: '🔄 確定重啟', cancelText: '取消' }
            );
        };
        stopBtn.onclick = _confirmStopGeneration;
        if (mobileStopBtn) mobileStopBtn.onclick = _confirmStopGeneration;
        clearBtn.onclick = clearAllChats;
        chatMessagesDiv = document.getElementById('chatMessages');
        // 將「回到最新」按鈕移到輸入區容器，使其浮動於輸入區上方，避免切換顯示時改變 .btnBox 高度造成跳動
        (function(){
            const _sbb = document.getElementById('scrollToBottomBtn');
            const _cia = document.querySelector('.chat-input-area');
            if (_sbb && _cia && _sbb.parentElement !== _cia) _cia.appendChild(_sbb);
        })();
        initScrollButton();

        // ==== 新增滾動控制 ====
        chatMessagesDiv.addEventListener('scroll', function() {
            const threshold = 50;
            const isAtBottom = chatMessagesDiv.scrollHeight - chatMessagesDiv.scrollTop - chatMessagesDiv.clientHeight < threshold;
            autoScrollEnabled = isAtBottom;
        });

        // 點擊滾動按鈕強制滾動到底部並啟用自動滾動
        // 點擊滾動按鈕強制滾動到底部並啟用自動滾動
        document.getElementById('scrollToBottomBtn').addEventListener('click', function() {
            chatMessagesDiv.scrollTo({ top: chatMessagesDiv.scrollHeight, behavior: 'smooth' });
            autoScrollEnabled = true;
        });

        // 對話歷史按鈕（確保在 chatMessagesDiv 初始化後綁定）
        document.getElementById('jumpBtn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleJumpDropdown();
        });
    

        // ===== 新增：滾動到頂部加載更多歷史 =====
        chatMessagesDiv.addEventListener('scroll', function() {
            if (chatMessagesDiv.scrollTop === 0 && chatHistoryHasMore && !loadingMore) {
                loadMoreChatHistory();
            }
        });
    }








    // ===== 引用插入：點擊訊息上的 [ID:] 直接把引用片段插入輸入框（不送出），可連點累積上下文 =====
    try { window.insertQuoteToken = insertQuoteToken; } catch (e) {}   // [衍 2026-10-16] 供右側「搜尋」面板一鍵引用
    function insertQuoteToken(text, optLabel) { const _lbl = optLabel || "引用";
        const ta = document.getElementById('chatInput');
        if (!ta) {
            try { navigator.clipboard.writeText(text); } catch (err) {}
            showQuoteToast('✅ 已複製: ' + text);
            return;
        }
        const cur = ta.value || '';
        if (cur.indexOf(text) !== -1) {
            ta.focus();
            showQuoteToast('ℹ️ 輸入框已有: ' + text);
            return;
        }
        let start = ta.selectionStart, end = ta.selectionEnd;
        if (typeof start !== 'number') { start = end = cur.length; }
        const before = cur.slice(0, start), after = cur.slice(end);
        const prefix = (before && !/\s$/.test(before)) ? ' ' : '';
        const suffix = (after && !/^\s/.test(after)) ? ' ' : '';
        const ins = prefix + text + suffix;
        ta.value = before + ins + after;
        const pos = start + ins.length;
        try { ta.selectionStart = ta.selectionEnd = pos; } catch (err) {}
        ta.focus();
        try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch (err) {}
        showQuoteToast('✅ 已插入' + _lbl + ': ' + text);
    }

    function copyMsgHandler(e) {
        const btn = e.currentTarget;
        const text = btn.getAttribute('data-msg');
        if (text) {
            navigator.clipboard.writeText(text).then(() => {
                const originalText = btn.innerText;
                btn.innerText = '✓';
                setTimeout(() => { btn.innerText = originalText; }, 1000);
            }).catch(() => alert('複製失敗'));
        }
        e.stopPropagation();
    }

    // 引用按鈕：點擊＝插入 [ID:]；Shift＝[MID:] 精準錨點；Ctrl/Alt＝複製
    function quoteIdClickHandler(e) {
        e.stopPropagation();
        const btn = e.currentTarget;
        const convId = btn.getAttribute('data-conv-id') || '?';
        const msgId  = btn.getAttribute('data-msg-id') || '';
        // 預設＝對話上下文 [ID:]；Shift＝精準訊息錨點 [MID:]
        const text = (e.shiftKey && msgId)
            ? '<引用對話: [MID:' + msgId + ']>'
            : '<引用對話: [ID:' + convId + ']>';
        // Ctrl / Cmd / Alt ＝ 只複製（不插入）
        if (e.ctrlKey || e.metaKey || e.altKey) {
            navigator.clipboard.writeText(text).then(() => {
                showQuoteToast('✅ 已複製: ' + text);
            }).catch(() => alert('複製失敗'));
            return;
        }
        insertQuoteToken(text);
    }

    // 訊息 ID 錨點（相容保留）：插入 <引用對話: [MID:xxx]> 到輸入框
    function quoteMidClickHandler(e) {
        const btn = e.currentTarget;
        const msgId = btn.getAttribute('data-msg-id') || '?';
        const text = '<引用對話: [MID:' + msgId + ']>';
        insertQuoteToken(text);
        e.stopPropagation();
    }

    // ── 👍 主人真值訊號｜idx｜20261108 06:10(HK)｜原因：原本只閃一下、不留任何紀錄
    //    內容：按下＝真的寫入一筆判斷（可 toggle、可 👎＋理由），並在重新載入後仍記得狀態。
    //    為甚麼用「設定」而不是「盲切」：雙擊／重送都應得到同一結果，不會把主人的判斷抵銷掉。
    var _fbStates;                       // conv_id -> {verdict, ts}
    var _fbSyncTimer = null;
    var _fbPressTimer = null;
    var _fbLongPressed = false;

    function _fbMap() { if (!_fbStates) _fbStates = {}; return _fbStates; }

    function _fbConvIdOf(btn) {
        return ((btn && btn.getAttribute('data-conv-id')) || '').trim();
    }

    function _fbPaint(btn, verdict) {
        if (!btn) return;
        var v = Number(verdict) || 0;
        btn.setAttribute('data-fb', v > 0 ? 'up' : (v < 0 ? 'down' : ''));
        btn.innerText = v < 0 ? '👎' : '👍';
        btn.title = v > 0 ? '已讚好（再按一次取消）｜Shift+點或右鍵／長按＝評價（可留一句）'
                  : v < 0 ? '已標記不理想（再按一次取消）｜Shift+點或右鍵／長按＝評價（可留一句）'
                  : '👍 讚好（再按一次取消）｜Shift+點或右鍵／長按＝評價（可留一句）';
    }

    function _fbApplyAll() {
        var map = _fbMap();
        document.querySelectorAll('.like-msg-btn').forEach(function (btn) {
            var st = map[_fbConvIdOf(btn)];
            _fbPaint(btn, st ? st.verdict : 0);
        });
    }

    // 重新載入後仍要記得「已讚／已反對」：批次問一次；後端未重啟時靜靜退回未標記
    function _fbScheduleSync() {
        if (_fbSyncTimer) clearTimeout(_fbSyncTimer);
        _fbSyncTimer = setTimeout(function () {
            _fbSyncTimer = null;
            var ids = [];
            document.querySelectorAll('.like-msg-btn').forEach(function (btn) {
                var cid = _fbConvIdOf(btn);
                if (cid && cid !== '?' && ids.indexOf(cid) < 0) ids.push(cid);
            });
            if (!ids.length) return;
            fetch('/api/feedback/states?conv_ids=' + encodeURIComponent(ids.slice(0, 200).join(',')))
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (!d || !d.success || !d.states) return;
                    var map = _fbMap();
                    Object.keys(d.states).forEach(function (cid) { map[cid] = d.states[cid]; });
                    _fbApplyAll();
                })
                .catch(function () { /* 靜默：不影響聊天 */ });
        }, 250);
    }

    // exact=true：設定為指定值（對話框儲存用），不做「同值即取消」｜idx 20261112 HK
    function _fbSend(btn, want, reason, exact) {
        var cid = _fbConvIdOf(btn);
        if (!cid || cid === '?') { showQuoteToast('⚠️ 這則訊息沒有對話 ID，無法記錄'); return; }
        var map = _fbMap();
        var prev = (map[cid] && map[cid].verdict) || 0;
        var next = (!exact && want === prev) ? 0 : want;    // 短按同一顆＝取消；對話框儲存＝直接設定
        map[cid] = { verdict: next, ts: Date.now() / 1000, reason: next ? String(reason || "").trim() : "" };
        _fbPaint(btn, next);                      // 先畫，不讓主人等網絡
        fetch('/api/feedback/set', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                conv_id: cid,
                msg_id: btn.getAttribute('data-msg-id') || '',
                verdict: next,
                reason: reason || ''
            })
        }).then(function (r) {
            return r.json().then(function (d) {
                if (d && d.success) return d;
                var msg = (d && d.error) || ('HTTP ' + r.status);
                // 後端未重啟時 Flask 回通用 404（error: "not found"），與「找不到該對話（或無權限）」是兩件事
                // （idx 2026-11-08 15:41 HK）
                if (msg === 'not found') msg = '後端未載入此功能，請主人重啟 mok_web 後再試';
                throw new Error(msg);
            });
          })
          .then(function (d) {
              map[cid] = { verdict: d.verdict, ts: d.ts, reason: d.verdict ? String(reason || "").trim() : "" };
              _fbPaint(btn, d.verdict);
              var _note = String(reason || '').trim() ? '（已附一句）' : '';
              showQuoteToast(d.verdict > 0 ? '👍 已記錄：這則回覆有幫助' + _note
                            : d.verdict < 0 ? '👎 已記錄：這則回覆不理想' + _note
                            : '已取消標記');
          })
          .catch(function (err) {
              map[cid] = { verdict: prev, ts: Date.now() / 1000 };
              _fbPaint(btn, prev);                 // 失敗就還原，不假裝成功
              showQuoteToast('⚠️ 記錄失敗（' + ((err && err.message) || '網絡') + '）');
          });
    }

    function likeMsgHandler(e) {
        e.stopPropagation();
        if (_fbLongPressed) { _fbLongPressed = false; return; }  // 長按已處理，別再當成讚好
        if (e.shiftKey) { _fbEdit(e.currentTarget); return; }    // Shift+點＝👍＋留言（桌機快速路）
        _fbSend(e.currentTarget, 1);
    }

    // 評價對話框：👍／👎 都可「選擇性」留一句（原生 prompt 只能打字、方向固定，做不到）
    // idx｜2026-11-12(HK)｜主人：負評先有得留言，正評都要可以選擇留言
    function _fbEdit(btn) {
        if (!btn) return;
        var oldModal = document.getElementById('fbEditModal');
        if (oldModal) oldModal.remove();

        var cid = _fbConvIdOf(btn);
        var st = _fbMap()[cid] || {};
        var chosen = Number(st.verdict) || 1;      // 未標記時預設 👍

        var wrap = document.createElement('div');
        wrap.id = 'fbEditModal';
        wrap.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;z-index:10001;';

        var box = document.createElement('div');
        box.style.cssText = 'background:#2d2d30;border:1px solid #4ec9b0;border-radius:12px;padding:18px;width:min(92vw,420px);box-sizing:border-box;box-shadow:0 8px 32px rgba(0,0,0,.8);color:#d4d4d4;';

        var titleEl = document.createElement('div');
        titleEl.textContent = '這則回覆的評價';
        titleEl.style.cssText = 'color:#4ec9b0;font-weight:bold;margin-bottom:12px;';
        box.appendChild(titleEl);

        var choiceEl = document.createElement('div');
        choiceEl.style.cssText = 'display:flex;gap:8px;margin-bottom:12px;';
        box.appendChild(choiceEl);

        var reasonEl = document.createElement('textarea');
        reasonEl.rows = 3;
        reasonEl.maxLength = 300;
        reasonEl.style.cssText = 'width:100%;box-sizing:border-box;background:#1e1e1e;color:#d4d4d4;border:1px solid #555;border-radius:8px;padding:8px;font-size:14px;resize:vertical;';
        box.appendChild(reasonEl);

        var bar = document.createElement('div');
        bar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:14px;';
        box.appendChild(bar);

        var btnClear = document.createElement('button');
        btnClear.type = 'button';
        btnClear.textContent = '清除標記';
        btnClear.style.cssText = 'background:none;border:none;color:#888;font-size:13px;cursor:pointer;padding:4px;';

        var rightGrp = document.createElement('span');
        rightGrp.style.cssText = 'display:flex;gap:8px;';

        var btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.textContent = '取消';
        btnCancel.style.cssText = 'background:#3a3a3d;color:#ccc;border:none;border-radius:8px;padding:8px 14px;font-size:14px;cursor:pointer;';

        var btnSave = document.createElement('button');
        btnSave.type = 'button';
        btnSave.textContent = '儲存';
        btnSave.style.cssText = 'background:#4ec9b0;color:#10312c;border:none;border-radius:8px;padding:8px 16px;font-size:14px;font-weight:bold;cursor:pointer;';

        rightGrp.appendChild(btnCancel);
        rightGrp.appendChild(btnSave);
        bar.appendChild(btnClear);
        bar.appendChild(rightGrp);

        function paintChoice() {
            choiceEl.innerHTML = '';
            var opts = [[1, '👍 有幫助'], [-1, '👎 不理想']];
            for (var i = 0; i < opts.length; i++) {
                var on = (chosen === opts[i][0]);
                var b = document.createElement('button');
                b.type = 'button';
                b.textContent = opts[i][1];
                b.style.cssText = 'flex:1;padding:9px;border-radius:8px;font-size:14px;cursor:pointer;border:1px solid ' +
                    (on ? '#4ec9b0' : '#555') + ';background:' + (on ? 'rgba(78,201,176,.16)' : 'none') +
                    ';color:' + (on ? '#4ec9b0' : '#aaa') + ';';
                b.setAttribute('data-v', String(opts[i][0]));
                b.onclick = (function (v) { return function () { chosen = v; paintChoice(); }; })(opts[i][0]);
                choiceEl.appendChild(b);
            }
            reasonEl.placeholder = chosen > 0
                ? '好在哪裡？（可留空，直接儲存＝只記 👍）'
                : '哪裡不理想？（可留空，直接儲存＝只記 👎）';
        }
        paintChoice();
        reasonEl.value = String(st.reason || '');

        function close() { wrap.remove(); }
        wrap.onclick = function (e) { if (e.target === wrap) close(); };
        btnCancel.onclick = close;
        btnClear.onclick = function () { close(); _fbSend(btn, 0, '', true); };
        btnSave.onclick = function () {
            var txt = String(reasonEl.value || '').trim();
            close();
            _fbSend(btn, chosen, txt, true);
        };

        wrap.appendChild(box);
        document.body.appendChild(wrap);
        // 只有本來就有留言才自動對焦；單純想按 👍 的，不要彈鍵盤擋住畫面
        if (String(st.reason || '').trim()) { try { reasonEl.focus(); } catch (e) {} }
    }

    // 右鍵（桌機）或長按 550ms（手機）＝開啟評價對話框（👍／👎 皆可留言）
    function likeMsgContextHandler(e) {
        e.preventDefault();
        e.stopPropagation();
        _fbPressEnd();          // 右鍵也會觸發 pointerdown；先清掉長按計時器，否則會開兩次
        _fbLongPressed = false;
        _fbEdit(e.currentTarget);
    }

    function _fbPressStart(e) {
        var btn = e.currentTarget;
        if (_fbPressTimer) clearTimeout(_fbPressTimer);
        _fbPressTimer = setTimeout(function () {
            _fbPressTimer = null;
            _fbLongPressed = true;
            _fbEdit(btn);
        }, 550);
    }

    function _fbPressEnd() {
        if (_fbPressTimer) { clearTimeout(_fbPressTimer); _fbPressTimer = null; }
    }

    // 書籤按鈕：加入書籤
    function bookmarkMsgHandler(e) {
        e.stopPropagation();
        const btn = e.currentTarget;
        const convId = btn.getAttribute('data-conv-id') || '?';
        // 從父層訊息取得內容摘要
        const msgDiv = btn.closest('.message');
        const bubble = msgDiv ? msgDiv.querySelector('.message-bubble') : null;
        const snippet = bubble ? bubble.innerText.trim().substring(0, 150) : '';
        const agentLabel = document.getElementById('agentHeaderDisplay');
        const agent = agentLabel ? agentLabel.innerText.trim() : '';
        const role = msgDiv && msgDiv.classList.contains('user') ? 'user' : 'assistant';

        // 加入書籤時可先設定/編輯書籤標題（可留空；之後也可在 📑 書籤列表的卡片中 ✏️ 編輯標題）
        const bmTitle = prompt('📌 編輯書籤標題（可留空，之後仍可在書籤頁修改）', '');
        if (bmTitle === null) return; // 按「取消」＝不加入書籤

        fetch('/api/bookmark/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ conv_id: convId, snippet: snippet, agent: agent, role: role, title: bmTitle.trim(), timestamp: Date.now()/1000 })
        })
        .then(r => r.json())
        .then(data => {
            if (data.success) {
                btn.innerText = '⭐';
                showQuoteToast('🔖 已加入書籤！');
                setTimeout(() => { btn.innerText = '🔖'; }, 1500);
            } else {
                showQuoteToast('⚠️ 書籤失敗: ' + (data.error || '未知錯誤'));
            }
        })
        .catch(err => {
            showQuoteToast('⚠️ 書籤失敗: ' + err.message);
        });
    }







    // 建新 agent 的按鈕事件 → 已整合至 bindCreateAgentEvents()，此處不再重複綁定














// ---------- 日誌工具 ----------
let logSubscribed = false;
let logLinesCount = 0;
const MAX_LOG_LINES = 500;

function subscribeLogs() {
    if (!logSubscribed) {
        socket.emit('subscribe_logs');
        logSubscribed = true;
    }
}

function unsubscribeLogs() {
    if (logSubscribed) {
        socket.emit('unsubscribe_logs');
        logSubscribed = false;
    }
}


// ========== 🔍 全域對話搜尋 ==========
// [衍 2026-10-16] 搜尋面板輔助：關鍵詞高亮（後端 _search_snippet 已把 snippet 對準關鍵詞）
function _mokEscRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function highlightSearchQuery(text, q) {
    const safe = escapeHtml(text);
    if (!q) return safe;
    try {
        return safe.replace(new RegExp(_mokEscRe(escapeHtml(q)), 'gi'),
            m => '<mark style="background:#4ec9b0; color:#1e1e1e; border-radius:3px; padding:0 2px;">' + m + '</mark>');
    } catch (e) { return safe; }
}

// [衍 2026-10-16] 跳到該對話：同 Agent 直接捲到該訊息；不同 Agent 先確認（切 Agent 是全機設定）
// [idx 2026-11-02] 搜尋結果 → 引用／跳轉錨點。
//   chat_history.id         → [MID:id]（memory 以該表 id 取回該則）
//   conversation_history.id → [ID:anchor]（memory 對 [ID:] 的定義是「該回合 user 訊息 id」）
// 後端若回傳 anchor_id / agent_name / conv_id 就照用；沒有則維持舊行為，不臆測。
function _searchResultAnchors(r) {
    r = r || {};
    if (r.source === "chat_history") {
        return {
            qid: "[MID:" + r.id + "]",
            jumpConvId: (r.conv_id !== undefined && r.conv_id !== null) ? String(r.conv_id) : "",
            jumpMsgId: String(r.id),
            jumpAgent: r.agent || ""
        };
    }
    var _a = (r.anchor_id !== undefined && r.anchor_id !== null && r.anchor_id !== "") ? r.anchor_id : r.id;
    return {
        qid: "[ID:" + _a + "]",
        jumpConvId: String(_a),
        jumpMsgId: "",
        jumpAgent: r.agent_name || String(r.agent || "").split("_").pop()
    };
}

async function jumpToConversation(btn) {
    var toast = (typeof showQuoteToast === 'function') ? showQuoteToast : function () {};
    var agent = (btn.getAttribute('data-agent') || '').trim();
    var convId = (btn.getAttribute('data-conv-id') || '').trim();
    var msgId = (btn.getAttribute('data-msg-id') || '').trim();
    var label = convId ? ('[ID:' + convId + ']') : ('[MID:' + msgId + ']');
    if (!convId && !msgId) { toast('⚠️ 這筆沒有可跳轉的對話 id'); return; }
    var cur = (typeof currentAgent !== 'undefined') ? currentAgent : null;
    var go = function () { _mokScrollToConversation(agent, convId, msgId, label, toast); };
    if (agent && agent !== cur) {
        // 切換 Agent 走 /api/set_env，改的是伺服器全域「目前 Agent」，可能影響其他正在對話的人 → 先問
        if (typeof showMokConfirm === 'function') {
            showMokConfirm('「跳到該對話」要切換到 Agent「' + agent + '」，\n這會切換全機目前 Agent（可能影響其他正在對話的人）。\n要繼續嗎？', go, { okText: '切換並跳轉' });
        } else { go(); }
        return;
    }
    go();
}

// [衍 2026-10-16] 實際跳轉：必要時載入更多歷史，把聊天區捲到目標訊息並閃一下
async function _mokScrollToConversation(agent, convId, msgId, label, toast) {
    if (!toast) { toast = (typeof showQuoteToast === 'function') ? showQuoteToast : function () {}; }
    var cur = (typeof currentAgent !== 'undefined') ? currentAgent : null;
    if (agent && agent !== cur && typeof activateAgent === 'function') {
        toast('🔗 切換到 ' + agent + ' …');
        try { await activateAgent(agent); } catch (err) { console.warn('jumpToConversation: activateAgent 失敗', err); }
    }
    // chat_history 以訊息 id 定位；conversation_history 以 conv_id 定位
    // [idx 2026-11-02] 聊天氣泡 footer 只有 data-conv-id / data-msg-id，全檔沒有 data-id
    var key = convId ? 'conv_id' : 'msg_id';
    var val = convId || msgId;
    var sel = '[data-' + key + '="' + val + '"]';
    var find = function () {
        return document.querySelector('#message-list ' + sel) || document.querySelector('#chatMessages ' + sel);
    };
    var el = find();
    var guard = 0;
    while (!el && typeof chatHistoryHasMore !== 'undefined' && chatHistoryHasMore && typeof loadMoreChatHistory === 'function' && guard < 20) {
        await loadMoreChatHistory();
        el = find();
        guard++;
    }
    if (!el) { toast('⚠️ 聊天區找不到 ' + label + '（可能太舊或非網頁對話）'); return; }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    try {
        el.style.transition = 'box-shadow 0.25s';
        el.style.boxShadow = '0 0 0 3px #e0a800';
        setTimeout(function () { el.style.boxShadow = ''; }, 1500);
    } catch (e2) {}
    toast('🔗 已跳到 ' + (agent ? ('@' + agent + ' ') : '') + label);
}

// [idx 2026-11-02] 為搜尋結果補「回合錨點」：後端只回 id → 錨點對照，
// 未部署或失敗時靜默略過，渲染行為與舊版完全一致。
async function _mokAttachSearchAnchors(results) {
    if (!Array.isArray(results) || !results.length) return;
    var conv = [], chat = [];
    results.forEach(function (r) {
        if (r.source === "chat_history") chat.push(r.id); else conv.push(r.id);
    });
    var qs = [];
    if (conv.length) qs.push("conv=" + conv.join(","));
    if (chat.length) qs.push("chat=" + chat.join(","));
    if (!qs.length) return;
    try {
        var res = await fetch("/api/search_anchors?" + qs.join("&"));
        if (!res.ok) return;
        var m = await res.json();
        results.forEach(function (r) {
            var hit = (r.source === "chat_history" ? (m.chat || {})[r.id] : (m.conv || {})[r.id]);
            if (!hit) return;
            if (r.source === "chat_history") {
                if (hit.conv_id !== undefined) r.conv_id = hit.conv_id;
            } else {
                if (hit.anchor_id !== undefined) r.anchor_id = hit.anchor_id;
                if (hit.agent_name) r.agent_name = hit.agent_name;
            }
        });
    } catch (e) { /* 無錨點就沿用舊行為 */ }
}

function renderSearchContent() {
    const container = document.getElementById("toolsContent");
    // [衍 2026-10-16] placeholder 加亮：原本與 #2d2d30 底太接近，輸入框看起來像空的
    if (!document.getElementById('mokSearchStyle')) {
        const _st = document.createElement('style');
        _st.id = 'mokSearchStyle';
        _st.textContent = '#searchQueryInput::placeholder{color:#9d9d9d;opacity:1;}#searchQueryInput:focus{border-color:#4ec9b0;}';
        document.head.appendChild(_st);
    }
    container.innerHTML = '' +
        '<div style="height:100%; display:flex; flex-direction:column;">' +
            '<div style="padding:8px; flex-shrink:0; border-bottom:1px solid #3e3e42;">' +
                '<div style="display:flex; gap:6px;">' +
                    '<input id="searchQueryInput" type="text" placeholder="輸入關鍵詞搜尋全主機對話..." ' +
                        'style="flex:1; background:#2d2d30; color:#d4d4d4; border:1px solid #3e3e42; border-radius:6px; padding:6px 10px; font-size:0.85rem; outline:none;" ' +
                        'autofocus>' +
                    '<button id="searchDoBtn" style="background:#4ec9b0; color:#1e1e1e; border:none; border-radius:6px; padding:6px 14px; cursor:pointer; font-weight:bold;">搜尋</button>' +
                '</div>' +
                '<div style="margin-top:4px; font-size:0.7rem; color:#888;">' +
                    '搜尋範圍：chat_history + conversation_history（全主機所有 agent 及使用者對話）' +
                '</div>' +
            '</div>' +
            '<div id="searchResults" style="flex:1; overflow-y:auto; padding:8px;">' +
                '<div style="color:#888; text-align:center; margin-top:40px;">🔍 請輸入關鍵詞開始搜尋</div>' +
            '</div>' +
        '</div>';

    function doSearch() {
        const q = document.getElementById("searchQueryInput").value.trim();
        const resultsDiv = document.getElementById("searchResults");
        if (!q) {
            resultsDiv.innerHTML = '<div style="color:#e0a800; text-align:center; margin-top:40px;">請輸入關鍵詞</div>';
            return;
        }
        resultsDiv.innerHTML = '<div style="color:#888; text-align:center; margin-top:40px;">⏳ 搜尋中...</div>';

        fetch('/api/search_all_conversations?q=' + encodeURIComponent(q) + '&limit=50')
            .then(res => res.json())
            .then(async data => {
                if (data.error) {
                    resultsDiv.innerHTML = '<div style="color:#e0a800; text-align:center; margin-top:40px;">⚠️ ' + data.error + '</div>';
                    return;
                }
                if (!data.results || data.results.length === 0) {
                    resultsDiv.innerHTML = '<div style="color:#888; text-align:center; margin-top:40px;">😕 沒有找到相關對話</div>';
                    return;
                }
                let html = '<div style="margin-bottom:8px; font-size:0.8rem; color:#4ec9b0;">📊 找到 <b>' + data.total + '</b> 筆結果（關鍵詞：「' + data.query + '」）</div>';
                await _mokAttachSearchAnchors(data.results);
                data.results.forEach(function(r) {
                    var ts = r.timestamp ? new Date(r.timestamp * 1000).toLocaleString("zh-TW") : "未知時間";
                    var roleIcon = r.role === "user" ? "👤" : r.role === "assistant" ? "🤖" : "💬";
                    var sourceLabel = r.source === "chat_history" ? "💬Web" : "📝完整";
                    var agentLabel = r.agent ? " @" + r.agent : "";
                    // [idx 2026-11-02] 錨點一律由 _searchResultAnchors 決定（兩張表 id 號段不相通）
                    var _anc = _searchResultAnchors(r);
                    var qid = _anc.qid;
                    var quoteText = "<引用對話: " + qid + ">";
                    var jumpMsgId = _anc.jumpMsgId;
                    var jumpConvId = _anc.jumpConvId;
                    var jumpAgent = _anc.jumpAgent;
                    html += '<div style="margin-bottom:10px; padding:8px; background:#252526; border-radius:8px; border-left:3px solid #4ec9b0;">' +
                        '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">' +
                        '<span style="font-size:0.75rem; color:#4ec9b0;">' + roleIcon + sourceLabel + agentLabel + '</span>' +
                        '<span style="font-size:0.7rem; color:#888;">' + ts + '</span></div>' +
                        '<div style="font-size:0.8rem; color:#d4d4d4; white-space:pre-wrap; word-break:break-word; line-height:1.5;">' + highlightSearchQuery(r.snippet, data.query) + '</div>' +
                        '<div style="margin-top:6px;">' +
                            '<button class="search-quote-btn" data-quote="' + escapeHtml(quoteText) + '" title="一鍵引用：把 ' + qid + ' 插入輸入框（送出後我用 memory 讀回該對話全文）" ' +
                                'style="background:#333; color:#4ec9b0; border:1px solid #4ec9b0; border-radius:4px; padding:2px 8px; font-size:0.72rem; cursor:pointer;">📌 引用 ' + qid + '</button>' +
                            '<button class="search-jump-btn" data-agent="' + escapeHtml(jumpAgent) + '" data-conv-id="' + escapeHtml(jumpConvId) + '" data-msg-id="' + escapeHtml(jumpMsgId) + '" title="跳到該對話：切到該 Agent 並把對話捲到這一則" ' +
                                'style="background:#333; color:#e0a800; border:1px solid #e0a800; border-radius:4px; padding:2px 8px; font-size:0.72rem; cursor:pointer; margin-left:6px;">🔗 跳到該對話</button>' +
                        '</div></div>';
                });
                resultsDiv.innerHTML = html;
            })
            .catch(function(err) {
                resultsDiv.innerHTML = '<div style="color:#f44747; text-align:center; margin-top:40px;">❌ 搜尋失敗：' + err.message + '</div>';
            });
    }

    // [衍 2026-10-16] 一鍵引用鍵：結果區每次重繪，故用容器事件委派（綁在剛建好的 #searchResults）
    document.getElementById("searchResults").onclick = function(e) {
        if (!e.target || !e.target.closest) return;
        const jbtn = e.target.closest(".search-jump-btn");
        if (jbtn) { e.stopPropagation(); jumpToConversation(jbtn); return; }
        const btn = e.target.closest(".search-quote-btn");
        if (!btn) return;
        e.stopPropagation();
        const tok = btn.getAttribute("data-quote") || "";
        if (!tok) return;
        const ins = (typeof insertQuoteToken === "function") ? insertQuoteToken : window.insertQuoteToken;
        if (typeof ins === "function") {
            ins(tok, "引用");
        } else {
            try { navigator.clipboard.writeText(tok); } catch (err) {}
            showQuoteToast && showQuoteToast("ℹ️ 已複製引用: " + tok);
        }
    };

    document.getElementById("searchDoBtn").addEventListener("click", doSearch);
    document.getElementById("searchQueryInput").addEventListener("keydown", function(e) {
        if (e.key === "Enter") doSearch();
    });
}


function renderLogsContent() {
    const container = document.getElementById('toolsContent');
    container.innerHTML = `
        <div style="height:100%; display:flex; flex-direction:column;">
            <div style="flex:1; overflow-y:auto; background:#1e1e1e; padding:8px; font-family: monospace; white-space: pre-wrap; font-size:0.8rem;" id="logContainer">
                <div style="color:#888;">連線至 PM2 日誌中...</div>
            </div>
            <div style="padding:4px; display:flex; gap:8px; flex-shrink:0;">
                <button id="clearLogsBtn">🗑️ 清空</button>
                <button id="refreshLogsBtn">🔄 重新整理</button>
            </div>
        </div>
    `;
    // 訂閱日誌
    subscribeLogs();
    // 手動發送測試訊息（僅用於診斷）
    setTimeout(() => {
        socket.emit('test_log');  // 可選
    }, 500);

    // 清空按鈕
    document.getElementById('clearLogsBtn')?.addEventListener('click', function() {
        const logContainer = document.getElementById('logContainer');
        if (logContainer) {
            logContainer.innerHTML = '';
            logLinesCount = 0;
        }
    });

    // 重新整理按鈕：取消訂閱再重新訂閱，以重新取得最近歷史
    document.getElementById('refreshLogsBtn')?.addEventListener('click', function() {
        const logContainer = document.getElementById('logContainer');
        if (logContainer) {
            logContainer.innerHTML = '<div style="color:#888;">重新整理中...</div>';
            logLinesCount = 0;
        }
        unsubscribeLogs();
        setTimeout(() => subscribeLogs(), 100);
    });
}

function appendLog(data) {
    const container = document.getElementById('logContainer');
    if (!container) return;
    const line = data.message || '';
    if (!line) return;
    const div = document.createElement('div');
    div.textContent = line;
    // 根據類型上色（可選）
    if (data.type === 'err') div.style.color = '#ff6b6b';
    else if (data.type === 'info') div.style.color = '#69db7c';
    else div.style.color = '#d4d4d4';
    container.appendChild(div);
    // 限制總行數
    while (container.children.length > 500) container.removeChild(container.firstChild);
    container.scrollTop = container.scrollHeight;
}

// Socket 接收日誌事件
function subscribeLogs() {
    if (!logSubscribed) {
        console.log('📡 訂閱 PM2 日誌...');
        socket.emit('subscribe_logs');
        logSubscribed = true;
    }
}













// ========== 🌸 Agent 資訊面板 ==========
function renderAgentInfo() {
    const container = document.getElementById("toolsContent");
    const agentName = currentAgent || "未知";
    const icon = currentAgent ? (agentIcons[currentAgent] || "🌸") : "🌸";
    container.innerHTML = `<div style="height:100%; display:flex; flex-direction:column;">
        <div style="display:flex; gap:4px; padding:6px 8px; border-bottom:1px solid #3e3e42; flex-shrink:0; background:#1e1e1e;">
            <button class="agent-tab-btn active" data-tab="soul">📝 Soul</button>
            <button class="agent-tab-btn" data-tab="jobs">📋 Jobs</button>
            <button class="agent-tab-btn" data-tab="logs">📜 Logs</button>
            <button class="agent-tab-btn" data-tab="settings">⚙️ 設定</button>
        </div>
        <div id="agentTabContent" style="flex:1; overflow-y:auto; padding:8px; font-family:monospace; font-size:0.8rem; white-space:pre-wrap; background:#1e1e1e;">
            <div style="color:#888;">載入中...</div>
        </div>
    </div>`;
    let activeTab = "soul";
    const tabContent = document.getElementById("agentTabContent");
    const loadTab = (tab) => {
        activeTab = tab;
        container.querySelectorAll(".agent-tab-btn").forEach(b => b.classList.remove("active"));
        container.querySelector(`[data-tab="${tab}"]`)?.classList.add("active");
        tabContent.innerHTML = `<div style="color:#888;">載入中...</div>`;
        if (tab === "soul") loadAgentSoul(tabContent, agentName);
        else if (tab === "jobs") loadAgentJobs(tabContent, agentName);
        else if (tab === "logs") loadAgentLogs(tabContent, agentName);
        else if (tab === "settings") loadAgentSettings(tabContent, agentName);
    };
    container.querySelectorAll(".agent-tab-btn").forEach(btn => {
        btn.addEventListener("click", () => loadTab(btn.dataset.tab));
    });
    loadTab("soul");
}

function loadAgentSoul(container, agentName) {
    socket.emit("get_agent_soul", { agent: agentName });
    const handler = (data) => {
        socket.off("agent_soul_result", handler);
        if (data.error) container.innerHTML = `<div style="color:#ff6b6b;">❌ ${data.error}</div>`;
        else container.innerHTML = data.content || "<div style=\"color:#888;\">(無內容)</div>";
    };
    socket.on("agent_soul_result", handler);
    setTimeout(() => { socket.off("agent_soul_result", handler); if (container.innerHTML.includes("載入中")) container.innerHTML = "<div style=\"color:#e0a800;\">⚠️ 載入逾時</div>"; }, 8000);
}

// 👁 工作報告預覽開關（由 Jobs 面板的報告按鈕呼叫）
// indexPage|主人回報報告列表眼睛鍵按了無反應|原先靠 btn.parentElement.nextElementSibling 找預覽區；2026-10-19 加置頂時四鍵被包進 span.job-report-actions，兄弟節點變 null 直接 return。改由 closest('.job-report-item') 內找 .job-report-preview，不依賴按鈕在 DOM 的位置（置頂搬移節點後仍有效），並以 computed display 判斷開關|20261019-2309(香港)
/* idx|2026-12-04 19:10(HK)|主人：報告上面幾層標題擠住睇唔清、一拉下又見唔到個頭|
   原本把 840px iframe 塞在清單項目裡面 → 清單一條滾動條 + 報告一條滾動條打結，所以一拉就過頭、要慢慢調。
   改法：按 👁 後改用「沉浸式預覽」——報告佔滿整個工作區內容區，只留一條 34px 頂欄
         （← 清單 / 檔名 / ↗ 新視窗 / ✖），報告自己那條滾動條成為唯一滾動條，開啟即由頭睇到尾。
   清單資料、後端、其他工具頁完全不動；冇 agent 分頁容器時自動退回原本寫法。 */
/* [idx|2026-12-06 19:20(HK)|主人裁示：做 A（nginx 直服），拆走 Blob]
   整段「一次下載 → Blob 播放」守衛已移除。它換來播放順暢，代價是右鍵另存、複製影片網址、
   新分頁開啟全部失效（blob: 只屬於建立它的那一頁），且每條片常駐記憶體（同一報告 7 條共 94MB）。
   播放流暢改由傳輸層解決：nginx 直送（keep-alive + Range + sendfile）；前端只保留 preload 為 none，
   未按下播放前不抓任何位元組。回滾：取 backups/_tmp_backups/editlock/20261206 的 main.js 備份。 */

function toggleReportPreview(btn) {
    const src = (btn && btn.dataset && btn.dataset.src) || '';
    if (!src) return;
    const item = btn.closest ? btn.closest('.job-report-item') : null;
    const rel  = (item && item.getAttribute('data-report-rel')) || '';
    const host = document.getElementById('agentTabContent');

    if (!host) {                      /* 備援：退回原本清單內嵌預覽 */
        const wrap = item ? item.querySelector('.job-report-preview') : null;
        if (!wrap) return;
        let iframe = wrap.querySelector('iframe');
        if (!iframe) {
            iframe = document.createElement('iframe');
            iframe.style.cssText = 'width:100%;height:420px;border:1px solid #3e3e42;border-radius:6px;background:#fff;';
            wrap.appendChild(iframe);
        }
        if (wrap.style.display === 'none' || !wrap.style.display) {
            if (!iframe.getAttribute('src')) iframe.src = src;
            wrap.style.display = 'block';
        } else {
            wrap.style.display = 'none';
        }
        return;
    }

    let st = document.getElementById('mokReportStage');
    if (st) {
        const curFrame = document.getElementById('mokReportStageFrame');
        if (curFrame && curFrame.getAttribute('src') === src) { closeReportStage(); return; }   /* 再按同一個 👁＝關閉，保留舊習慣 */
    }
    if (!st) {
        host.style.position = 'relative';
        st = document.createElement('div');
        st.id = 'mokReportStage';
        st.style.cssText = 'position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;background:#1e1e1e;';

        const bar = document.createElement('div');
        bar.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:4px 8px;background:#252526;border-bottom:1px solid #3e3e42;font-size:.74rem;';

        const back = document.createElement('button');
        back.type = 'button';
        back.textContent = '← 清單';
        back.title = '返回工作報告清單（Esc 亦可）';
        back.style.cssText = 'flex:0 0 auto;background:#2a2a2e;border:1px solid #3e3e42;border-radius:10px;color:#4ec9b0;padding:2px 9px;cursor:pointer;font-size:.74rem;';
        back.onclick = closeReportStage;

        const name = document.createElement('span');
        name.id = 'mokReportStageName';
        name.style.cssText = 'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#8fd6c4;font-weight:600;';

        const pop = document.createElement('a');
        pop.id = 'mokReportStagePop';
        pop.target = '_blank';
        pop.rel = 'noopener';
        pop.textContent = '↗';
        pop.title = '在新視窗開啟';
        pop.style.cssText = 'flex:0 0 auto;text-decoration:none;background:#2a2a2e;border:1px solid #3e3e42;border-radius:10px;color:#c9a0ff;padding:1px 8px;';

        /* [idx|2026-12-05 04:10(HK)] 主人：預覽頂欄要有「📋 複製完整路徑」「☆ 置頂」兩粒（👁 不必，已在看）。
           直接複用列表既有 copyReportPath / toggleReportPin，唔另寫一套，免得行為分叉。 */
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'mok-stage-copy';
        copyBtn.textContent = '📋';
        copyBtn.title = '複製完整路徑（agent/jobs/…）';
        copyBtn.style.cssText = 'flex:0 0 auto;width:22px;height:22px;padding:0;background:#2a2a2e;border:1px solid #3e3e42;border-radius:10px;color:#c9a0ff;cursor:pointer;font-size:12px;line-height:1;';
        copyBtn.onclick = function () { copyReportPath(copyBtn); };

        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'mok-stage-pin';
        pinBtn.textContent = '☆';
        pinBtn.style.cssText = 'flex:0 0 auto;width:22px;height:22px;padding:0;background:#2a2a2e;border:1px solid #3e3e42;border-radius:10px;color:#9a9a9a;cursor:pointer;font-size:12px;line-height:1;';
        pinBtn.onclick = function () {
            toggleReportPin(pinBtn);
            _paintStagePin(pinBtn, pinBtn.getAttribute('data-agent') || '', pinBtn.getAttribute('data-rel') || '');
            try { showQuoteToast(pinBtn.textContent === '★' ? '📌 已置頂到清單最上' : '📌 已取消置頂'); } catch (e) {}
        };

        const x = document.createElement('button');
        x.type = 'button';
        x.textContent = '✖';
        x.title = '關閉預覽';
        x.style.cssText = 'flex:0 0 auto;background:none;border:none;color:#888;cursor:pointer;font-size:.85rem;';
        x.onclick = closeReportStage;

        bar.appendChild(back); bar.appendChild(name); bar.appendChild(copyBtn); bar.appendChild(pinBtn); bar.appendChild(pop); bar.appendChild(x);

        const fr = document.createElement('iframe');
        fr.id = 'mokReportStageFrame';
        fr.style.cssText = 'flex:1 1 auto;width:100%;min-height:0;border:none;background:#fff;';
        fr.setAttribute('title', '工作報告預覽');

        st.appendChild(bar); st.appendChild(fr);
        host.appendChild(st);
        host.dataset.rpScroll = String(host.scrollTop || 0);   /* 記住清單原本捲到邊，關閉時還原（不鎖 overflow：切去 Soul/Logs 分頁時 stage 會被 innerHTML 清掉，鎖住會殘留） */

        if (!window.__mokReportStageEsc) {
            window.__mokReportStageEsc = 1;
            document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeReportStage(); });
        }
    }
    document.getElementById('mokReportStageName').textContent = rel || src;
    syncReportStageTools(document.getElementById('mokReportStage'), rel);   /* [idx|2026-12-05 04:12(HK)] 換報告（重用 stage）時同步 📋 路徑與 ☆ 狀態 */
    document.getElementById('mokReportStagePop').href = src;
    document.getElementById('mokReportStageFrame').src = src;
}

/* idx|2026-12-04 19:10(HK)|關閉沉浸式報告預覽：移走 stage、還原容器滾動與原本捲動位置，不留殘留遮罩 */
function closeReportStage() {
    const st = document.getElementById('mokReportStage');
    if (st && st.parentNode) st.parentNode.removeChild(st);
    const host = document.getElementById('agentTabContent');
    if (host) {
        host.style.overflow = '';
        const y = parseInt(host.dataset.rpScroll || '0', 10) || 0;
        host.scrollTop = y;
        delete host.dataset.rpScroll;
    }
}

/* [idx|2026-12-05 04:12(HK)] 沉浸式預覽頂欄的 📋／☆ 與清單共用同一套資料：
   agent 由清單容器 data-agent 取（比全域 currentAgent 準，右側工作區可顯示別個 agent），
   星號狀態直接讀 getJobPins(agent)，唔另存一份，避免兩處不一致。 */
function _stageAgent(host) {
    const sec = host && host.querySelector ? host.querySelector('#jobReportSection') : null;
    const a = (sec && sec.getAttribute('data-agent')) || '';
    if (a) return a;
    try { return (typeof currentAgent !== 'undefined' && currentAgent) ? currentAgent : ''; } catch (e) { return ''; }
}
function _paintStagePin(btn, agent, rel) {
    if (!btn) return;
    let on = false;
    try { on = !!(agent && rel && getJobPins(agent).indexOf(rel) >= 0); } catch (e) {}
    btn.textContent = on ? '★' : '☆';
    btn.title = on ? '取消置頂（現已置頂到清單最上）' : '置頂到清單最上';
    btn.style.color = on ? '#ffd166' : '#9a9a9a';
    btn.style.borderColor = on ? '#5a4a1e' : '#3e3e42';
}
function syncReportStageTools(stage, rel) {
    if (!stage) return;
    const agent = _stageAgent(document.getElementById('agentTabContent'));
    const copyBtn = stage.querySelector('.mok-stage-copy');
    const pinBtn = stage.querySelector('.mok-stage-pin');
    const has = !!(agent && rel);
    [copyBtn, pinBtn].forEach(function (b) { if (b) b.style.display = has ? '' : 'none'; });
    if (!has) return;
    if (copyBtn) copyBtn.setAttribute('data-copypath', agent + '/jobs/' + rel);
    if (pinBtn) {
        pinBtn.setAttribute('data-agent', agent);
        pinBtn.setAttribute('data-rel', rel);
        _paintStagePin(pinBtn, agent, rel);
    }
}

// 📋 複製工作報告相對路徑（2026-10-08 by indexPage｜主人在「👁 預覽」後要求一鍵複製，如「賺錢王/jobs/2026-10-07/coldcall_漏斗升級指標/report.html」）
function copyReportPath(btn) {
    const p = btn.getAttribute('data-copypath') || '';
    if (!p) return;
    const flash = () => {
        const old = btn.textContent;
        btn.textContent = '✅';
        setTimeout(() => { btn.textContent = old; }, 1200);
    };
    const fallback = () => {
        try {
            const ta = document.createElement('textarea');
            ta.value = p;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.top = '-1000px';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, p.length);
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            if (ok) flash(); else prompt('請手動複製以下路徑：', p);
        } catch (e) {
            prompt('請手動複製以下路徑：', p);
        }
    };
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(p).then(flash).catch(fallback);
    } else {
        fallback();
    }
}

// 🗑 刪除工作報告（2026-10-07 by indexPage｜主人要求加刪除鍵｜僅 admin 看得到此鍵，後端 delete_agent_report 為唯一權威，一律進回收站）
function deleteReport(btn) {
    const agent = btn.getAttribute('data-agent') || '';
    const rel = btn.getAttribute('data-path') || '';
    if (!agent || !rel) return;
    if (!confirm('確定把這份工作報告移入回收站？\n' + rel + '\n\n（30 天內可從 ~/.mok/trash 還原）')) return;
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⏳';
    const handler = (data) => {
        socket.off('agent_report_deleted', handler);
        if (data && data.error) {
            btn.disabled = false;
            btn.textContent = oldText;
            alert('❌ ' + data.error);
            return;
        }
        const container = document.getElementById('agentTabContent');
        if (container) loadAgentJobs(container, agent);
    };
    socket.on('agent_report_deleted', handler);
    socket.emit('delete_agent_report', { agent: agent, path: rel });
}

// ⭐ 工作報告置頂（2026-10-19 by indexPage｜主人：預覽/複製路徑後加星號，按了置頂到上方摺疊區，20×20 圖示鍵）
// 置頂屬「每位使用者 × 每個 agent」的介面偏好，存 localStorage（刷新／重啟仍保留）；不寫入 agent 房間，避免污染共用資料。
const JOB_PIN_COLLAPSE_KEY = 'mok_job_pins_collapsed';
function jobPinKey(agent) { return 'mok_job_pins:' + agent; }
function getJobPins(agent) {
    try { const a = JSON.parse(localStorage.getItem(jobPinKey(agent)) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
}
function setJobPins(agent, list) {
    localStorage.setItem(jobPinKey(agent), JSON.stringify(Array.from(new Set(list))));
}

/* [indexPage|主人：報告行要有 🧰 一撳加入右側工作區工具列、可開可關|新增 per-會員右區報告鍵（localStorage 即時＋/api/uiprefs 同步）；刻意不寫共用 static/tools_rt.json，免影響其他會員的工具列|20261125_022500(香港)] */
const JOB_RT_KEY = 'mok_job_rt';
function jobRtList() {
    try { const a = JSON.parse(localStorage.getItem(JOB_RT_KEY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
}
function jobRtSave(list) {
    try { localStorage.setItem(JOB_RT_KEY, JSON.stringify(list)); } catch (e) {}
}
function jobRtHas(page) {
    return jobRtList().some(function (x) { return x && x.page === page; });
}
/* 右區鍵定義：沿用 buildPanel1 的 iframe 類型；_rt=1 才會被「已移出右區鍵」清理邏輯正確處理 */
function jobRtDefs() {
    return jobRtList().filter(function (x) { return x && x.page; }).map(function (x) {
        return { id: 'rt:job:' + x.page, icon: '🧰', label: x.label || '報告', type: 'iframe', page: x.page, _rt: 1 };
    });
}
/* 開關：同一份報告只會有一個鍵（以完整 page 為鍵），避免重複
   [idx|2026-12-01 12:35(HK)|🧰 改用公開版本後，同一份報告不可留兩粒（源路徑＋公開網址）|加入 alias：命中 page＝移出；命中 alias（未升級舊條目）＝就地換成 page】 */
function jobRtToggle(page, label, alias) {
    if (!page) return false;
    const list = jobRtList();
    let added = true;
    let hitPage = -1, hitAlias = -1;
    for (let i = 0; i < list.length; i++) {
        if (!list[i]) continue;
        if (list[i].page === page) { hitPage = i; break; }
        if (alias && list[i].page === alias) hitAlias = i;
    }
    if (hitPage >= 0) { list.splice(hitPage, 1); added = false; }
    else if (hitAlias >= 0) { list[hitAlias] = { page: page, label: label || list[hitAlias].label || '報告' }; }
    else { list.push({ page: page, label: label || '報告' }); }
    jobRtSave(list);
    try { uiPrefsPush({ rtJobs: jobRtList() }, 'rtJobs'); } catch (e) {}
    if (typeof window.MOK_reloadTools === 'function') { try { window.MOK_reloadTools(); } catch (e) {} }
    return added;
}
// ★ idx|主人指示：置頂一律跟會員，不跟瀏覽器|改為 localStorage 離線快取 ＋ /api/uiprefs 會員同步|202610291230(香港)
const UIPREFS_PENDING_KEY = 'mokUiPrefsPending_v1';
const UIPREFS_OWNER_KEY = 'mokUiPrefsOwner_v1';
const JOB_PIN_PREFIX = 'mok_job_pins:';
let _uiPrefsSyncing = false;
function _uiPrefsPendingGet() {
    try { const o = JSON.parse(localStorage.getItem(UIPREFS_PENDING_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; }
    catch (e) { return {}; }
}
function _uiPrefsPendingSet(o) { try { localStorage.setItem(UIPREFS_PENDING_KEY, JSON.stringify(o || {})); } catch (e) {} }
function _allLocalJobPins() {
    const out = {};
    try {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i) || '');
        keys.forEach(k => {
            if (k.indexOf(JOB_PIN_PREFIX) !== 0) return;
            const a = k.slice(JOB_PIN_PREFIX.length);
            out[a] = getJobPins(a);
        });
    } catch (e) {}
    return out;
}
function uiPrefsPush(prefs, mark) {
    const uid = _unreadUid();
    const body = { prefs: prefs };
    if (uid) body.user_id = uid;
    return fetch('/api/uiprefs/set', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(r => (r.ok ? r.json() : null))
        .then(res => {
            const p = _uiPrefsPendingGet();
            p[mark] = (res && res.success) ? 0 : 1;
            _uiPrefsPendingSet(p);
            return p[mark] === 0;
        })
        .catch(() => { const p = _uiPrefsPendingGet(); p[mark] = 1; _uiPrefsPendingSet(p); return false; });
}
async function syncUiPrefsFromServer() {
    if (_uiPrefsSyncing) return;
    _uiPrefsSyncing = true;
    try {
        const uid = _unreadUid();
        const owner = localStorage.getItem(UIPREFS_OWNER_KEY) || '';
        let pending = _uiPrefsPendingGet();
        if (uid && owner && owner !== uid) {
            try {
                const drop = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i) || '';
                    if (k.indexOf(JOB_PIN_PREFIX) === 0) drop.push(k);
                }
                drop.forEach(k => localStorage.removeItem(k));
                localStorage.removeItem(JOB_PIN_COLLAPSE_KEY);
                localStorage.removeItem(JOB_RT_KEY);
            } catch (e) {}
            _uiPrefsPendingSet({});
            pending = {};
        }
        const url = '/api/uiprefs/get' + (uid ? '?user_id=' + encodeURIComponent(uid) : '');
        const r = await fetch(url, { credentials: 'same-origin' });
        if (!r.ok) return;
        const d = await r.json();
        if (!d || d.success === false) return;
        const prefs = d.prefs || {};
        const sp = (prefs.jobPins && typeof prefs.jobPins === 'object') ? prefs.jobPins : null;
        if (sp) {
            Object.keys(sp).forEach(a => {
                if (pending['jobPins:' + a]) return;
                try { localStorage.setItem(jobPinKey(a), JSON.stringify(Array.isArray(sp[a]) ? sp[a] : [])); } catch (e) {}
            });
        } else {
            const all = _allLocalJobPins();
            if (Object.keys(all).length) uiPrefsPush({ jobPins: all }, 'jobPins:__all__');
        }
        if (prefs.jobPinCollapsed !== undefined && !pending.jobPinCollapsed) {
            try { localStorage.setItem(JOB_PIN_COLLAPSE_KEY, String(prefs.jobPinCollapsed)); } catch (e) {}
        }
        /* [indexPage|2026-11-25] 右區報告鍵同樣跟會員：伺服器有就以伺服器為準（含「已全部移出」的空陣列） */
        if (prefs.rtJobs !== undefined && !pending.rtJobs) {
            const before = JSON.stringify(jobRtList());
            jobRtSave(Array.isArray(prefs.rtJobs) ? prefs.rtJobs : []);
            if (JSON.stringify(jobRtList()) !== before && typeof window.MOK_reloadTools === 'function') {
                try { window.MOK_reloadTools(); } catch (e) {}
            }
        } else if (prefs.rtJobs === undefined) {
            const localRt = jobRtList();
            if (localRt.length) uiPrefsPush({ rtJobs: localRt }, 'rtJobs');
        }
        Object.keys(pending).forEach(k => {
            if (!pending[k]) return;
            if (k.indexOf('jobPins:') === 0) uiPrefsPush({ jobPins: _allLocalJobPins() }, k);
            else if (k === 'jobPinCollapsed') uiPrefsPush({ jobPinCollapsed: localStorage.getItem(JOB_PIN_COLLAPSE_KEY) || '0' }, k);
            else if (k === 'rtJobs') uiPrefsPush({ rtJobs: jobRtList() }, 'rtJobs');
        });
        try { if (uid) localStorage.setItem(UIPREFS_OWNER_KEY, uid); } catch (e) {}
        const c = document.getElementById('agentTabContent');
        if (c && typeof currentAgent !== 'undefined' && currentAgent) applyJobReportPins(c, currentAgent);
    } catch (e) {} finally { _uiPrefsSyncing = false; }
}
function toggleReportPin(btn) {
    const agent = btn.getAttribute('data-agent') || '';
    const rel = btn.getAttribute('data-rel') || '';
    const container = btn.closest('#agentTabContent') || document.getElementById('agentTabContent');
    if (!agent || !rel || !container) return;
    const pins = getJobPins(agent);
    const i = pins.indexOf(rel);
    if (i >= 0) pins.splice(i, 1); else pins.push(rel);   // 後加的排最上
    setJobPins(agent, pins);
    uiPrefsPush({ jobPins: _allLocalJobPins() }, 'jobPins:' + agent);
    applyJobReportPins(container, agent);
}
/* [indexPage|2026-11-25 02:35(HK)] 重排後幂等重補行內按鈕：🚪（最左）＋🧰（最右）。
   為何需要：重排只搬節點，但 async 補的 🚪 與先補的 🧰 會因時序落空；
   集中在這裡補，任何重排路徑（有置頂／無置頂／分組）都統一收口，唔會再「一時見到一時唔見」。 */
function redecorateJobRows(section) {
    if (!section) return;
    try {
        decorateJobRtButtons(section);
        if (typeof currentAgent !== "undefined" && currentAgent) {
            decorateJobEntryButtons(section.closest("#agentTabContent") || section, currentAgent).catch(function () {});
        }
    } catch (e) {}
}

// 依置頂清單重排：置頂項搬入 #jobPinnedArea（可摺疊），其餘照原日期序留在 #jobReportList
function applyJobReportPins(container, agent) {
    const section = container.querySelector('#jobReportSection');
    if (!section) return;
    const list = section.querySelector('#jobReportList');
    const area = section.querySelector('#jobPinnedArea');
    if (!list || !area) return;
    if (!list.dataset.rawHtml) list.dataset.rawHtml = list.innerHTML;   // 保存原始順序，取消置頂時可還原
    list.innerHTML = list.dataset.rawHtml;
    area.innerHTML = '';
    const pins = getJobPins(agent);
    const items = Array.from(list.children).filter(el => el.classList.contains('job-report-item'));
    const byRel = {};
    items.forEach(el => {
        const rel = el.getAttribute('data-report-rel') || '';
        byRel[rel] = el;
        const b = el.querySelector('.job-pin-btn');
        const on = pins.includes(rel);
        if (b) {
            b.textContent = on ? '★' : '☆';
            b.title = on ? '取消置頂' : '置頂到最上';
            b.style.color = on ? '#ffd166' : '#9a9a9a';
        }
    });
    const pinned = pins.slice().reverse().map(r => byRel[r]).filter(Boolean);
    if (!pinned.length) { compactJobReports(section); redecorateJobRows(section); return; }   /* [indexPage|2026-11-25 02:35(HK)] 無置頂同樣會重排，要在 early return 前補掣 */
    const collapsed = localStorage.getItem(JOB_PIN_COLLAPSE_KEY) === '1';
    area.innerHTML = `<div class="job-pin-head" title="點擊展開／收起置頂報告"><span>📌 置頂 · ${pinned.length}</span><span class="job-pin-caret">${collapsed ? '▸' : '▾'}</span></div>`
        + `<div class="job-pin-body" style="display:${collapsed ? 'none' : 'block'};"></div>`;
    const body = area.querySelector('.job-pin-body');
    /* idx|主人反映置頂報告變全路徑、手機截斷看不清|置頂項搬入置頂區前先套用精簡列（檔名＋資料夾小字），與下面清單同一種顯示|20261124-1630(香港) */
    pinned.forEach(el => { _jrgCompactRow(el); list.removeChild(el); body.appendChild(el); });
    const head = area.querySelector('.job-pin-head');
    head.addEventListener('click', () => {
        const hidden = body.style.display === 'none';
        body.style.display = hidden ? 'block' : 'none';
        head.querySelector('.job-pin-caret').textContent = hidden ? '▾' : '▸';
        localStorage.setItem(JOB_PIN_COLLAPSE_KEY, hidden ? '0' : '1');
        uiPrefsPush({ jobPinCollapsed: hidden ? '0' : '1' }, 'jobPinCollapsed');
    });
    compactJobReports(section);
    redecorateJobRows(section);   /* [indexPage|2026-11-25 02:35(HK)] 重排後幂等重補行內按鈕 */
}

/* ==================== 工作報告：減法精簡列表（春 2026-11-15）====================
   主人原話：五百幾份撈得好慢；同一日六七份唔知睇邊份；要用減法唔好加嘢。
   ① 按日期歸檔：每個日期一行標題，只開最新一日，其餘預設收起（＝自動歸檔）
   ② 收起的分組整批抽離 DOM：幾百份唔會一次過撐爆版面同 layout
   ③ 每行只留「資料夾/檔名 + HH:MM + ☆👁🗑」，去掉 KB 同日期前綴（標題已有日期）
   ④ 清單預設唔建 iframe（見 toggleReportPreview，按 👁 才建）
   ⑤ 置頂星號照舊：已置頂項目留在 #jobPinnedArea，唔會入分組、唔會被收起
   只影響 Jobs 面板工作報告清單；socket／後端／置頂資料格式完全不變。 */
function _jrgRank(el) {
    const rel = el.getAttribute("data-report-rel") || "";
    return /(^|\/)(報告|report|REPORT)\.html$/i.test(rel) ? 0 : 1;
}
function _jrgPaint(head) {
    const open = head.dataset.open === "1";
    const car = head.querySelector(".jrg-caret");
    if (car) car.textContent = open ? "▾" : "▸";
    const arr = head._items || [];
    if (open) {
        arr.forEach(function (el) {
            /* 減法：只有真正要顯示的行才拆掉空 iframe（避免幾百個瀏覽上下文一齊建立） */
            const f = el.querySelector(".job-report-preview iframe");
            if (f && !f.getAttribute("src")) f.remove();
            el.classList.remove("jrg-hide");
        });
    } else {
        /* 用 display:none 收起，唔抽走節點：抽走帶 iframe 的節點會拆瀏覽上下文，實測慢 6 倍 */
        arr.forEach(function (el) { el.classList.add("jrg-hide"); });
    }
}
function _jrgCompactRow(el) {
    const rel = el.getAttribute("data-report-rel") || "";
    const a = el.querySelector(".job-report-name");
    if (a) {
        /* [荔枝角窗簾倉|20261123] 檔名放第一行、資料夾放第二行細字。
           原因：同一資料夾幾份檔（報告.html／.v1.bak.html／.v3.bak.html）開頭完全相同，
           舊版 nowrap+ellipsis 令四行一模一樣，睇唔到後面分辨位。 */
        const _rel2 = rel.replace(/^\d{4}-\d{2}-\d{2}\//, "");
        const _parts = _rel2.split("/");
        const _file = _parts.pop() || _rel2;
        const _dir = _parts.join("/");
        const _esc = function (s) {
            return String(s).replace(/[&<>"]/g, function (c) {
                return c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;";
            });
        };
        a.innerHTML = "📄 " + _esc(_file) + (_dir ? '<span class="jrg-rel">' + _esc(_dir) + "</span>" : "");
        a.title = rel;
    }
    const meta = el.querySelector(".job-report-meta");
    if (meta) {
        const t = (meta.textContent || "").match(/(\d{2}:\d{2})/);
        meta.textContent = t ? t[1] : "";
    }
    /* 減法：搬節點前先拆走空 iframe —— 實測搬動帶 iframe 的節點會慢 6 倍（3481ms → 約 500ms） */
    const ifr = el.querySelector(".job-report-preview iframe");
    if (ifr) ifr.remove();
    el.classList.add("jrg-item");
}
function compactJobReports(section) {
    if (!section) return;
    const list = section.querySelector("#jobReportList");
    if (!list) return;
    Array.from(list.querySelectorAll(".jrg-head")).forEach(function (el) { el.remove(); });
    const items = Array.from(list.children).filter(function (el) { return el.classList.contains("job-report-item"); });
    if (!items.length) return;
    const groups = new Map();
    items.forEach(function (el) {
        const rel = el.getAttribute("data-report-rel") || "";
        const m = rel.match(/^(\d{4}-\d{2}-\d{2})\//);
        const key = m ? m[1] : "其他";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(el);
        _jrgCompactRow(el);
    });
    const d = new Date();
    const pad = function (n) { return n < 10 ? "0" + n : "" + n; };
    const todayKey = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    const keys = Array.from(groups.keys()).sort(function (a, b) { return a < b ? 1 : -1; });
    keys.forEach(function (key, gi) {
        const arr = groups.get(key);
        arr.sort(function (a, b) { return _jrgRank(a) - _jrgRank(b); });
        const head = document.createElement("div");
        head.className = "jrg-head";
        head.dataset.jrg = key;
        head.dataset.open = (key === todayKey || gi === 0) ? "1" : "0";
        const car = document.createElement("span");
        car.className = "jrg-caret";
        const dt = document.createElement("span");
        dt.className = "jrg-date";
        dt.textContent = (key === "其他") ? "其他" : key.slice(5);
        const cnt = document.createElement("span");
        cnt.className = "jrg-n";
        cnt.textContent = String(arr.length);
        head.appendChild(car);
        head.appendChild(dt);
        head.appendChild(cnt);
        head._items = arr;
        list.appendChild(head);
        arr.forEach(function (el) { list.appendChild(el); });
        head.addEventListener("click", function () {
            head.dataset.open = head.dataset.open === "1" ? "0" : "1";
            _jrgPaint(head);
        });
        _jrgPaint(head);
    });
}

/* ==================== Jobs 面板：一鍵公開發佈 ＋ 追蹤連結 ====================
   idx|主人 2026-11-21 指示|報告要出街時，唔想再開「📡 頁面清單」搵返個名、按一下、再抄連結；
   要喺 job／報告行本身一個掣搞定，撳完即刻可以喺未登入視窗貼上測試。
   後端照用 /api/channel_publish（同一份登記簿、同一組追蹤碼），只係顯示位唔同 → 兩邊狀態天然同步；
   寫入後照樣跑 _pub_refresh_feed，左欄頻道即時更新。
   權限一律唔碰：F/P/V/A 仍要主人自己按（維持現狀），本掣只做「發佈 ＋ 抄連結」。
   非 admin：GET /api/channel_publish 回 403 → 即刻收手，一粒掣都唔加。|20261121_1458(HK) */
const JOB_ENTRY_BTN_STYLE = "width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;"
    + "padding:0;background:#2a2a2e;border:1px solid #3e3e42;border-radius:6px;cursor:pointer;"
    + "font-size:12px;line-height:1;flex:0 0 auto;";

/* [indexPage|主人 2026-11-25 02:35(HK)：開場見唔到🚪、幾秒後🧰又消失] 登記簿快取＋預取：有快取即同步出掣，重排後可幂等重補 */
const JOB_ENTRY_CACHE_KEY = 'MOK_jobEntryCache_v1';
const JOB_ENTRY_TTL = 60000;
let _jobEntryCache = null;
let _jobEntryFetching = null;
function jobEntryCacheRead() {
    if (_jobEntryCache) return _jobEntryCache;
    try {
        const raw = sessionStorage.getItem(JOB_ENTRY_CACHE_KEY);
        if (raw) {
            const c = JSON.parse(raw);
            if (c && c.pub) { _jobEntryCache = c; return c; }
        }
    } catch (e) {}
    return null;
}
/* 預取：非 admin 會 403 → 回 null，唔寫快取，之後一粒掣都唔加。 */
function jobEntryPrime(force) {
    const c = jobEntryCacheRead();
    if (!force && c && (Date.now() - (c.at || 0)) < JOB_ENTRY_TTL) return Promise.resolve(c);
    if (_jobEntryFetching) return _jobEntryFetching;
    _jobEntryFetching = (async function () {
        try {
            const r = await fetch('/api/channel_publish?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
            if (!r.ok) return null;
            const pub = ((await r.json()) || {}).publish || {};
            let entries = [];
            const r2 = await fetch('/api/channel_entries?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
            if (r2.ok) entries = ((await r2.json()) || {}).entries || [];
            const next = { pub: pub, entries: entries, at: Date.now() };
            _jobEntryCache = next;
            try { sessionStorage.setItem(JOB_ENTRY_CACHE_KEY, JSON.stringify(next)); } catch (e) {}
            return next;
        } catch (e) { return null; }
        finally { _jobEntryFetching = null; }
    })();
    return _jobEntryFetching;
}
/* 發佈／收回成功後即刻作廢快取：唔可以靠 60 秒 TTL，否則重渲染會顯示舊狀態。 */
function jobEntryInvalidate() {
    _jobEntryCache = null;
    try { sessionStorage.removeItem(JOB_ENTRY_CACHE_KEY); } catch (e) {}
    jobEntryPrime(true);
}

/* 與後端 _vis_key／頁面清單 vkey 同一口徑：去 domain/query/hash/index.html／尾斜線，補前導斜線，小寫。 */
function jobEntryKey(u) {
    let p = String(u == null ? "" : u).split("?")[0].split("#")[0];
    if (!p) return "";
    try { p = decodeURIComponent(p); } catch (e) {}   /* DOM 的 href 是百分比編碼、後端登記簿是解碼後的中文路徑：先解碼才對得上 */
    const i = p.indexOf("://");
    if (i >= 0) { const j = p.indexOf("/", i + 3); p = j >= 0 ? p.slice(j) : "/"; }
    const low = p.toLowerCase();
    if (low.endsWith("/index.html")) p = p.slice(0, -11) + "/";
    else if (low.endsWith("/index.htm")) p = p.slice(0, -10) + "/";
    while (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
    if (!p.startsWith("/")) p = "/" + p;
    return p.toLowerCase();
}

/* 抄連結：先試 Clipboard API；被拒（await 之後可能失去使用者手勢）就退回 execCommand；最後才問視窗。 */
function jobEntryCopyFallback(text) {
    try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.cssText = "position:fixed;top:-1000px;left:0;opacity:0;";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (ok) return true;
    } catch (e) {}
    try { window.prompt("抄這個連結（Ctrl+C）：", text); } catch (e) {}
    return false;
}
function jobEntryCopy(text) {
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text).then(
                function () { return true; },
                function () { return jobEntryCopyFallback(text); }
            );
        }
    } catch (e) {}
    return Promise.resolve(jobEntryCopyFallback(text));
}

function jobEntryPaint(btn, url, track) {
    if (url) {
        btn.textContent = "🌐";
        btn.style.color = "#4ec9b0";
        btn.title = "已發佈（未登入可看）· 點擊抄追蹤連結\n"
            + (track ? ("https://mokagi.com" + track) : ("https://mokagi.com" + url));
    } else {
        btn.textContent = "🚪";
        btn.style.color = "#e0a030";
        btn.title = "一鍵發佈這一頁：搬到 /static（未登入可看）＋ 立即抄追蹤連結";
    }
    btn.dataset.jobEntryUrl = url || "";
    btn.dataset.jobEntryTrack = track || "";
}

/* idx|2026-11-21 16:40(HK)|主人指令：「發佈鍵先唯讀預檢，黃燈時我可親按核准」。
   預檢＝GET /api/publish_precheck，純讀，不改任何政策；
   核准＝POST /api/publish_grant，admin-only，只接受後端重算出的 grantable。
   綠→直接發佈；黃→列出端點等主人親按；紅→講明邊幾支用唔到，只准「仍要發佈」，不准一鍵開權限。 */
function jobEntryPrecheck(href) {
    return fetch("/api/publish_precheck?href=" + encodeURIComponent(href),
        { cache: "no-store", credentials: "same-origin" })
        .then(function (r) { return r.json(); });
}

function jobEntryGrant(href, paths) {
    return fetch("/api/publish_grant", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ href: href, paths: paths })
    }).then(function (r) {
        return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status }; });
    });
}

/* 黃／紅燈面板：把每一支端點攤開給主人看，唔用一句「失敗」打發。 */
function jobEntryPanel(pre) {
    const ICON = { public: "✅", grantable: "🟡", missing: "⛔", admin: "⛔", member: "⛔", sensitive: "⛔", prefix: "⛔" };
    const canGrant = (pre.grantable || []).length > 0;
    const isYellow = pre.verdict === "yellow";
    return new Promise(function (resolve) {
        const done = function (v) {
            if (ov.parentNode) ov.parentNode.removeChild(ov);
            document.removeEventListener("keydown", onKey);
            resolve(v);
        };
        const onKey = function (e) { if (e.key === "Escape") done("cancel"); };
        const ov = document.createElement("div");
        ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px";
        const box = document.createElement("div");
        box.style.cssText = "background:#1e1e1e;color:#ddd;border:1px solid #3a3a3a;border-radius:10px;max-width:540px;width:100%;max-height:80vh;overflow:auto;padding:16px;font-size:13px;line-height:1.6";
        const h = document.createElement("div");
        h.style.cssText = "font-size:15px;font-weight:600;margin-bottom:6px;color:" + (isYellow ? "#e0a030" : "#ff6b6b");
        h.textContent = isYellow
            ? ("🟡 這一頁要開 " + (pre.grantable || []).length + " 支 API 先用到")
            : ("⛔ 這一頁有 " + (pre.blocked || []).length + " 支 API 用唔到");
        box.appendChild(h);
        const sub = document.createElement("div");
        sub.style.cssText = "color:#999;margin-bottom:10px";
        sub.textContent = isYellow
            ? "預檢只讀，未改任何權限。核准只會開下列 🟡 那幾支（P 層）。"
            : "⛔ 的項目：後端未實作（開了也無效）、已限 admin／會員、敏感詞，或會連頁面用不到的端點一齊開。呢類唔准一鍵開；核准只有效於 🟡 那幾支。";
        box.appendChild(sub);
        (pre.endpoints || []).forEach(function (e) {
            const row = document.createElement("div");
            row.style.cssText = "display:flex;gap:6px;padding:2px 0";
            const ic = document.createElement("span");
            ic.textContent = ICON[e.state] || "•";
            const t = document.createElement("span");
            t.style.cssText = "font-family:ui-monospace,monospace;word-break:break-all";
            t.textContent = e.path + (e.state === "public" || e.state === "grantable" ? "" : "（" + e.note + "）");
            row.appendChild(ic); row.appendChild(t);
            box.appendChild(row);
        });
        (pre.warnings || []).forEach(function (w) {
            const d = document.createElement("div");
            d.style.cssText = "color:#e0a030;margin-top:6px";
            d.textContent = "⚠️ " + w;
            box.appendChild(d);
        });
        const bar = document.createElement("div");
        bar.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap";
        const mk = function (text, val, primary) {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = text;
            b.style.cssText = "padding:6px 12px;border-radius:6px;cursor:pointer;font-size:13px;border:1px solid "
                + (primary ? "#4ec9b0" : "#555") + ";background:" + (primary ? "#2a5c52" : "transparent")
                + ";color:" + (primary ? "#dff" : "#bbb");
            b.addEventListener("click", function () { done(val); });
            return b;
        };
        if (isYellow) {
            if (canGrant) bar.appendChild(mk("核准並發佈", "grant", true));
            bar.appendChild(mk(canGrant ? "只發佈" : "仍然發佈", "publish", !canGrant));
        } else {
            if (canGrant) bar.appendChild(mk("只核准可開的 " + (pre.grantable || []).length + " 支", "grant", false));
            bar.appendChild(mk("仍然發佈", "publish", !canGrant));
        }
        bar.appendChild(mk("取消", "cancel", false));
        box.appendChild(bar);
        ov.appendChild(box);
        ov.addEventListener("click", function (e) { if (e.target === ov) done("cancel"); });
        document.addEventListener("keydown", onKey);
        document.body.appendChild(ov);
    });
}

/* idx|主人反映「入口掣只可開、冇得關」|已發佈後撳同一粒掣彈兩選：抄連結／收回（收回＝後端 on:false，公開鏡像移入回收站＋移出入口，30 日內可反悔）|20261124-1632(香港) */
function jobEntryMenu(url, track) {
    return new Promise(function (resolve) {
        const done = function (v) {
            if (ov.parentNode) ov.parentNode.removeChild(ov);
            document.removeEventListener("keydown", onKey);
            resolve(v);
        };
        const onKey = function (e) { if (e.key === "Escape") done("cancel"); };
        const ov = document.createElement("div");
        ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px";
        const box = document.createElement("div");
        box.style.cssText = "background:#1e1e1e;color:#ddd;border:1px solid #3a3a3a;border-radius:10px;max-width:420px;width:100%;padding:14px;font-size:13px;line-height:1.6";
        const h = document.createElement("div");
        h.style.cssText = "font-weight:600;margin-bottom:6px";
        h.textContent = "🌐 已發佈（未登入可看）";
        const u = document.createElement("div");
        u.style.cssText = "color:#8a8a93;word-break:break-all;font-size:12px;margin-bottom:10px";
        u.textContent = "https://mokagi.com" + (track || url);
        const bar = document.createElement("div");
        bar.style.cssText = "display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap";
        const mk = function (t, v, color) {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = t;
            b.style.cssText = "padding:6px 12px;border-radius:6px;cursor:pointer;font-size:13px;border:1px solid "
                + (color || "#555") + ";background:transparent;color:" + (color || "#bbb");
            b.addEventListener("click", function () { done(v); });
            return b;
        };
        bar.appendChild(mk("🔗 抄連結", "copy", "#4ec9b0"));
        bar.appendChild(mk("⤺ 收回（下架）", "revoke", "#ff9b9b"));
        bar.appendChild(mk("取消", "cancel"));
        box.appendChild(h); box.appendChild(u); box.appendChild(bar);
        ov.appendChild(box);
        ov.addEventListener("click", function (e) { if (e.target === ov) done("cancel"); });
        document.addEventListener("keydown", onKey);
        document.body.appendChild(ov);
    });
}

/* 收回：後端 /api/channel_publish on:false —— 公開鏡像移入回收站、入口移除（30 日內可還原）。 */
async function jobEntryRevoke(btn, href) {
    btn.textContent = "⏳";
    btn.title = "正在收回（鏡像移入回收站、移出入口）…";
    try {
        const r = await fetch("/api/channel_publish", {
            method: "POST", credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ href: href, on: false })
        });
        const j = await r.json().catch(function () { return null; });
        if (!j || !j.ok) {
            btn.textContent = "⚠️";
            btn.style.color = "#ff6b6b";
            btn.title = "收回失敗：" + ((j && j.error) || ("HTTP " + r.status));
            return;
        }
        jobEntryInvalidate();   /* [indexPage|2026-11-25 02:35(HK)] 收回成功：登記簿已變，作廢快取並重抓 */
        jobEntryPaint(btn, "", "");
        btn.textContent = "✅";
        setTimeout(function () { jobEntryPaint(btn, "", ""); }, 1200);
    } catch (e) {
        btn.textContent = "⚠️";
        btn.style.color = "#ff6b6b";
        btn.title = "收回失敗：網絡或 API 未就緒（" + e + "）";
    }
}

async function jobEntryPublish(btn, href, label) {
    btn.textContent = "⏳";
    btn.title = "正在搬到 /static 並生成追蹤碼…";
    try {
        const r = await fetch("/api/channel_publish", {
            method: "POST", credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ href: href, label: label || href, icon: "📄", on: true })
        });
        const j = await r.json().catch(function () { return null; });
        if (!j || !j.ok) {
            btn.textContent = "⚠️";
            btn.style.color = "#ff6b6b";
            btn.title = "發佈失敗：" + ((j && j.error) || ("HTTP " + r.status))
                + "\n（no-entry-file＝該資料夾沒有 index.html／report.html／REPORT.html；請改按其中一份報告）";
            return;
        }
        jobEntryInvalidate();   /* [indexPage|2026-11-25 02:35(HK)] 發佈成功：登記簿已變，作廢快取並重抓 */
        const url = j.url || "";
        let track = "";
        (j.entries || []).forEach(function (e) {
            if (jobEntryKey(e.href) === jobEntryKey(url) && e.track) track = e.track;
        });
        jobEntryPaint(btn, url, track);
        btn.textContent = "✅";
        await jobEntryCopy("https://mokagi.com" + (track || url));
        setTimeout(function () { jobEntryPaint(btn, url, track); }, 1400);
    } catch (e) {
        btn.textContent = "⚠️";
        btn.style.color = "#ff6b6b";
        btn.title = "發佈失敗：網絡或 API 未就緒（" + e + "）";
    }
}

async function jobEntryActivate(btn, href, label) {
    const old = btn.dataset.jobEntryUrl || "";
    if (old) {                                   /* 已發佈：抄連結／收回 二選一（主人 2026-11-24：入口要可以關） */
        const act = await jobEntryMenu(old, btn.dataset.jobEntryTrack || "");
        if (act === "copy") {
            btn.textContent = "✅";
            await jobEntryCopy("https://mokagi.com" + (btn.dataset.jobEntryTrack || old));
            setTimeout(function () { jobEntryPaint(btn, old, btn.dataset.jobEntryTrack); }, 1400);
        } else if (act === "revoke") {
            await jobEntryRevoke(btn, href);
        }
        return;
    }
    btn.textContent = "⏳";
    btn.title = "唯讀預檢中（唔會改任何權限）…";
    let pre = null;
    try { pre = await jobEntryPrecheck(href); } catch (e) { pre = null; }
    if (!pre || !pre.ok) {                       /* 預檢不可用：退回原行為，但唔假裝檢查過 */
        await jobEntryPublish(btn, href, label);
        return;
    }
    if (pre.verdict === "green") {               /* 無 API／全部已公開：直接發佈 */
        await jobEntryPublish(btn, href, label);
        return;
    }
    const act = await jobEntryPanel(pre);
    if (act === "cancel") { jobEntryPaint(btn, "", ""); return; }
    if (act === "grant") {
        btn.textContent = "⏳";
        btn.title = "核准中…";
        const g = await jobEntryGrant(href, pre.grantable || []);
        if (!g || !g.ok) {
            btn.textContent = "⚠️";
            btn.style.color = "#ff6b6b";
            btn.title = "核准失敗：" + ((g && g.error) || "未知") + "（冇任何權限被改）";
            return;
        }
    }
    await jobEntryPublish(btn, href, label);
}

/* [indexPage|主人：🧰 一撳加入右側工作區工具列，可開可關|報告行最右補一粒 🧰，狀態即時反映（已在右區＝亮起）|20261125_022500(香港)] */
const JOB_RT_BTN_STYLE = "width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;"
    + "padding:0;background:#2a2a2e;border:1px solid #3e3e42;border-radius:6px;"
    + "cursor:pointer;font-size:12px;line-height:1;flex:0 0 auto;";
/* 工具列標籤要短：report.html／index.html 取上一層資料夾名，其餘取檔名 */
function jobRtLabel(rel, href) {
    const segs = String(rel || href || '').replace(/\/+$/, '').split('/').filter(Boolean);
    const file = segs.pop() || '';
    const base = file.replace(/\.html?$/i, '');
    if (/^(report|index)$/i.test(base) && segs.length) return segs[segs.length - 1];
    return base || '報告';
}
/* [idx|2026-12-01 12:35(HK)|主人：有公開檔就加公開檔，唔好加舊源檔] 報告源路徑 → 右區實際要開的網址。
   登記簿 key 與後端 _vis_key 同一口徑（jobEntryKey）；有公開版本就用 /static/pub/<slug>/，
   冇就用回源路徑（與改動前完全一樣）。每次呼叫都重讀快取，發佈／收回後即時反映。 */
function jobRtPubPage(href) {
    try {
        const c = jobEntryCacheRead();
        const pub = (c && c.pub) || {};
        const k = jobEntryKey(href);
        const hit = k ? pub[k] : null;
        if (hit && hit.url) return hit.url;
    } catch (e) {}
    return href;
}
function jobRtPaint(btn, page) {
    const on = jobRtHas(page);
    const isPub = String(page || '').indexOf('/static/pub/') === 0;
    btn.textContent = '🧰';
    btn.style.borderColor = on ? '#4ec9b0' : '#3e3e42';
    btn.style.color = on ? '#4ec9b0' : '#9a9a9a';
    btn.title = on ? (isPub ? '已在右側工作區（公開版本 · 按一下移出）' : '已在右側工作區（按一下移出）')
                   : (isPub ? '加入右側工作區（公開版本）' : '加入右側工作區工具列');
}
function decorateJobRtButtons(root) {
    if (!root) return;
    /* [idx|2026-12-01 12:35(HK)] 開場登記簿可能未到：先用源路徑畫，取到後自動重畫一次，令 🧰 即時轉為公開網址；失敗（非 admin）維持原狀 */
    if (!jobEntryCacheRead()) {
        jobEntryPrime().then(function (c) { if (c) { try { decorateJobRtButtons(root); } catch (e) {} } });
    }
    /* dedupe per row only: the container is reused across agents, a container flag would block the 2nd agent */
    /* 去重只用每一行自己的標記：#agentTabContent 換 agent 時唔會重建 */
    Array.prototype.forEach.call(root.querySelectorAll('.job-report-row'), function (row) {
        const a = row.querySelector('.job-report-name');
        const box = row.querySelector('.job-report-actions');
        if (!a || !box) return;
        const href = a.getAttribute('href') || '';
        if (href.indexOf('/report/') !== 0) return;          /* 只做真報告檔，資料夾行不加 */
        const wrap = row.closest('[data-report-rel]');
        const rel = wrap ? (wrap.getAttribute('data-report-rel') || '') : '';
        const page = jobRtPubPage(href);                      /* [idx|2026-12-01 12:35(HK)] 已公開＝公開網址；未公開＝源路徑 */
        const oldBtn = box.querySelector('[data-job-rt]');
        if (oldBtn) {                                         /* 已有：只更新狀態（登記簿後到或剛發佈完），不重複綁事件 */
            oldBtn.setAttribute('data-job-rt-page', page);
            jobRtPaint(oldBtn, page);
            return;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'job-icon-btn';
        btn.setAttribute('data-job-rt', href);
        btn.setAttribute('data-job-rt-page', page);
        btn.style.cssText = JOB_RT_BTN_STYLE;
        jobRtPaint(btn, page);
        btn.addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            const p = jobRtPubPage(href);                     /* 每次撳都重算：發佈／收回可能喺面板畫完之後發生 */
            const added = jobRtToggle(p, jobRtLabel(rel, href), href);
            btn.setAttribute('data-job-rt-page', p);
            jobRtPaint(btn, p);
            try { showQuoteToast(added ? '🧰 已加入右側工作區' : '🧰 已移出右側工作區'); } catch (e) {}
        });
        box.appendChild(btn);                                 /* 主人指定：喺 🗑 右邊（即最後一粒） */
    });
}

/* 喺 Jobs 面板內容插入之後，逐行（報告／job 資料夾）補一粒 🚪。 */
async function decorateJobEntryButtons(root, agentName) {
    if (!root || !agentName) return;   /* [indexPage|2026-11-25 02:35(HK)] 去重改為逐行（見下迴圈）：整體 guard 會令任何一行缺掣時永遠補唔返 */
    let pub = {}, entries = [];
    const _cachedEntry = jobEntryCacheRead();
    if (_cachedEntry) {                          /* [indexPage|2026-11-25 02:35(HK)] 有快取：同步出掣，開場零空窗 */
        pub = _cachedEntry.pub || {};
        entries = _cachedEntry.entries || [];
    } else {
        const _freshEntry = await jobEntryPrime(true);
        if (!_freshEntry) return;                /* 403＝非 admin：靜靜收手 */
        pub = _freshEntry.pub || {};
        entries = _freshEntry.entries || [];
    }

    const published = function (href) {
        const k = jobEntryKey(href);
        if (!k) return null;
        if (pub[k] && pub[k].url) return pub[k];
        const ks = Object.keys(pub);
        for (let i = 0; i < ks.length; i++) {
            const v = pub[ks[i]] || {};
            if (v.url && jobEntryKey(v.url) === k) return v;
        }
        return null;
    };
    const trackOf = function (url) {
        const k = jobEntryKey(url);
        for (let i = 0; i < entries.length; i++) {
            if (jobEntryKey(entries[i].href) === k) return entries[i].track || "";
        }
        return "";
    };
    const makeBtn = function (href, label) {
        const rec = published(href);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("data-job-entry", href);
        btn.style.cssText = JOB_ENTRY_BTN_STYLE;
        jobEntryPaint(btn, rec && rec.url ? rec.url : "", rec && rec.url ? trackOf(rec.url) : "");
        btn.addEventListener("click", function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            jobEntryActivate(btn, href, label);
        });
        return btn;
    };

    /* ① 工作報告：每一行都是一份真檔案，href 就寫在 .job-report-name 上 */
    Array.prototype.forEach.call(root.querySelectorAll(".job-report-row"), function (row) {
        const a = row.querySelector(".job-report-name");
        const box = row.querySelector(".job-report-actions");
        if (!a || !box || box.querySelector("[data-job-entry]")) return;
        const href = a.getAttribute("href") || "";
        if (href.indexOf("/report/") !== 0) return;
        box.insertBefore(makeBtn(href, row.getAttribute("data-report-rel") || href), box.firstChild);
    });

    /* ② 工作資料夾（<details summary>）唔加鍵：報告清單本身已列出該 job 底下每一個 .html（含 index.html），
       逐份檔案發佈一定解析得到；而資料夾本身若無 index.html／report.html 就必失敗（no-entry-file），
       加一粒半數情況會報錯的掣，唔算減法。|2026-11-21_1530(HK) */
}

/* [idx|2026-12-06 18:45(HK)|主人：切去 jobs 分頁滑鼠斬十幾秒] 後端為每個報告行都夾一個未用到的隱形 iframe（198 行＝198 個瀏覽上下文）。
   實測同一段 HTML：無 iframe 解析 3ms；198 個 iframe 要 1167ms（慢 390 倍）；置頂重排再解析一次再 +1700ms。
   在「解析前」用純字串減法拆走「沒有 src 的空 iframe」；👁 預覽不受影響——toggleReportPreview 本身已支援 iframe 不存在時即場建。 */
function _jobHtmlTrimFrames(html) {
    if (!html || html.indexOf('<iframe') < 0) return html;
    var out = '', rest = String(html), i, end, tag;
    while ((i = rest.indexOf('<iframe')) >= 0) {
        end = rest.indexOf('</iframe>', i);
        if (end < 0) break;
        tag = rest.slice(i, end + 9);
        out += rest.slice(0, i) + (tag.indexOf(' src=') >= 0 ? tag : '');
        rest = rest.slice(end + 9);
    }
    return out + rest;
}

function loadAgentJobs(container, agentName) {
    jobEntryPrime();   /* [indexPage|2026-11-25 02:35(HK)] 開頁先預取登記簿（背景，不阻塞 socket） */
    socket.emit("get_agent_jobs", { agent: agentName });
    const handler = (data) => {
        socket.off("agent_jobs_result", handler);
        if (data.error) container.innerHTML = `<div style="color:#ff6b6b;">❌ ${data.error}</div>`;
        else {
            container.innerHTML = _jobHtmlTrimFrames(data.content || "<div style=\"color:#888;\">(無工作)</div>");
            applyJobReportPins(container, agentName);
            syncUiPrefsFromServer();
            decorateJobEntryButtons(container, agentName);   /* idx|2026-11-21_1458(HK)：報告／job 行「一鍵發佈＋抄追蹤連結」 */
            decorateJobRtButtons(container);                  /* [indexPage|2026-11-25 02:25(HK)] 報告行最右補 🧰：一撳加入／移出右側工作區 */
        }
    };
    socket.on("agent_jobs_result", handler);
    setTimeout(() => { socket.off("agent_jobs_result", handler); if (container.innerHTML.includes("載入中")) container.innerHTML = "<div style=\"color:#e0a800;\">⚠️ 載入逾時</div>"; }, 8000);
}


function loadAgentLogs(container, agentName) {
    socket.emit("get_agent_logs", { agent: agentName });
    const handler = (data) => {
        socket.off("agent_logs_result", handler);
        if (data.error) container.innerHTML = `<div style="color:#ff6b6b;">❌ ${data.error}</div>`;
        else container.innerHTML = data.content || "<div style=\"color:#888;\">(無日誌)</div>";
    };
    socket.on("agent_logs_result", handler);
    setTimeout(() => { socket.off("agent_logs_result", handler); if (container.innerHTML.includes("載入中")) container.innerHTML = "<div style=\"color:#e0a800;\">⚠️ 載入逾時</div>"; }, 8000);
}

// =====================================================================
// 會員設定面板（2026-11-11 凜）
// 只顯示後端白名單內的欄位（各附說明）；被封鎖的欄位收在摺疊區並附原因。
// 儲存後刷新頁面即生效；只影響該 Agent。
// =====================================================================
function loadMemberSettings(container, agentName) {
    container.innerHTML = '<div style="color:#888; padding:12px;">載入中…</div>';
    socket.emit("get_agent_member_settings", { agent: agentName });
    const handler = (data) => {
        socket.off("member_settings_result", handler);
        if (!data || data.error) {
            container.innerHTML = `<div style="color:#ff6b6b;">❌ ${(data && data.error) || "無法載入設定"}</div>`;
            return;
        }
        renderMemberSettings(container, agentName, data);
    };
    socket.on("member_settings_result", handler);
    setTimeout(() => {
        socket.off("member_settings_result", handler);
        if (container.innerHTML.indexOf("載入中") >= 0) {
            container.innerHTML = '<div style="color:#e0a800;">⚠️ 未收到回應：會員設定功能需管理員重新啟動 web 服務後才會生效（前端改動本身只需刷新頁面）。</div>';
        }
    }, 8000);
}

function renderMemberSettings(container, agentName, data) {
    const esc = (s) => String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const fields = data.fields || [];
    const blocked = data.blocked || [];
    let html = `<div style="padding:8px;"><h3 style="color:#4ec9b0; margin-bottom:4px;">${esc(agentName)} · 可調整設定</h3>`;
    html += '<div style="color:#888; font-size:0.75rem; margin-bottom:10px;">只影響這個 Agent。儲存後重新整理頁面即生效，不需重啟服務。</div>';
    if (!data.has_file) {
        html += '<div style="color:#e0a800; font-size:0.8rem; margin-bottom:8px;">⚠️ 此 Agent 尚無設定檔，暫不可在此修改；請先由主人建立設定檔。</div>';
    }
    html += '<div style="display:flex; flex-direction:column; gap:12px;">';
    for (const f of fields) {
        const isInt = f.kind === "int";
        const extra = isInt
            ? ` min="${esc(f.min)}" max="${esc(f.max)}" inputmode="numeric"`
            : ` maxlength="${esc(f.max)}"`;
        html += '<div style="border-bottom:1px solid #3e3e42; padding-bottom:8px;">'
            + `<label style="display:block; color:#d4d4d4; font-weight:bold; font-size:0.8rem; margin-bottom:2px;">${esc(f.label)} <span style="color:#6b6b6b; font-weight:normal; font-family:monospace;">${esc(f.key)}</span></label>`
            + `<div style="color:#8a8a8a; font-size:0.72rem; line-height:1.45; margin-bottom:5px;">${esc(f.help)}</div>`
            + `<input data-mk="${esc(f.key)}" class="member-set-input" value="${esc(f.value)}"${extra} style="width:100%; box-sizing:border-box; background:#1e1e1e; border:1px solid #4ec9b0; border-radius:4px; padding:4px 8px; color:#d4d4d4; font-family:monospace; font-size:0.8rem;" />`
            + `<div data-mkerr="${esc(f.key)}" style="color:#ff6b6b; font-size:0.72rem; margin-top:3px;"></div>`
            + '</div>';
    }
    html += '</div>';
    if (blocked.length) {
        html += `<details style="margin-top:14px;"><summary style="cursor:pointer; color:#e0a800; font-size:0.78rem;">🔒 另有 ${blocked.length} 個欄位只有主人可以改</summary><div style="margin-top:6px;">`;
        for (const b of blocked) {
            html += `<div style="font-size:0.72rem; color:#8a8a8a; margin-bottom:6px;"><b style="color:#d4d4d4;">${esc(b.label)}</b> <span style="font-family:monospace; color:#6b6b6b;">${esc(b.key)}</span><br>${esc(b.reason)}</div>`;
        }
        html += '</div></details>';
    }
    html += '<div style="display:flex; align-items:center; gap:8px; margin-top:14px;">'
        + '<button id="saveMemberSettingsBtn" style="background:#4ec9b0; border:none; border-radius:16px; padding:5px 16px; font-weight:bold; cursor:pointer; font-size:0.8rem;">💾 儲存設定</button>'
        + '<span id="saveMemberSettingsStatus" style="font-size:0.75rem; color:#888;"></span></div></div>';
    container.innerHTML = html;
    const btn = document.getElementById('saveMemberSettingsBtn');
    if (btn) btn.addEventListener('click', () => saveMemberSettings(agentName, container));
}

function saveMemberSettings(agentName, container) {
    const statusEl = document.getElementById('saveMemberSettingsStatus');
    const values = {};
    container.querySelectorAll('.member-set-input').forEach((el) => {
        values[el.getAttribute('data-mk')] = el.value;
        const e = container.querySelector(`[data-mkerr="${el.getAttribute('data-mk')}"]`);
        if (e) e.textContent = "";
    });
    if (statusEl) { statusEl.textContent = "儲存中…"; statusEl.style.color = "#888"; }
    socket.emit("save_agent_member_settings", { agent: agentName, values: values });
    const handler = (data) => {
        socket.off("member_settings_saved", handler);
        if (data && data.errors) {
            for (const k in data.errors) {
                const e = container.querySelector(`[data-mkerr="${k}"]`);
                if (e) e.textContent = data.errors[k];
            }
        }
        if (statusEl) {
            if (data && data.success) {
                statusEl.textContent = "✅ " + (data.msg || "已儲存");
                statusEl.style.color = "#4ec9b0";
            } else {
                statusEl.textContent = "❌ " + ((data && data.error) || "儲存失敗");
                statusEl.style.color = "#ff6b6b";
            }
        }
    };
    socket.on("member_settings_saved", handler);
    setTimeout(() => { socket.off("member_settings_saved", handler); }, 8000);
}

function loadAgentSettings(container, agentName) {
    socket.emit("get_agent_settings", { agent: agentName });
    const handler = (data) => {
        socket.off("agent_settings_result", handler);
        if (data.error) {
            // 2026-11-11 凜：非 admin 被機密閘拒絕 → 落到「會員白名單編輯器」。
            // admin 仍然走下面原本的整份原文編輯器，路徑與行為完全不變。
            if (String(data.error).indexOf('forbidden') === 0) { loadMemberSettings(container, agentName); return; }
            container.innerHTML = `<div style="color:#ff6b6b;">❌ ${data.error}</div>`; return;
        }
        const raw = data.raw || '';
        if (!raw) { container.innerHTML = "<div style=\"color:#888;\">(無設定)</div>"; return; }
        container.dataset.rawContent = raw;
        const lines = raw.split('\n');
        const entries = [];
        let commentBuffer = [];
        for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('#')) { commentBuffer.push(trimmed); }
            else if (trimmed.includes('=')) {
                const eqIdx = trimmed.indexOf('=');
                const key = trimmed.substring(0, eqIdx).trim();
                const value = trimmed.substring(eqIdx + 1).trim();
                entries.push({ type: 'keyvalue', key, value, comments: commentBuffer.slice() });
                commentBuffer = [];
            } else if (trimmed === '') { commentBuffer.push(''); }
        }
        if (entries.length === 0) {
            container.innerHTML = `<pre style="white-space:pre-wrap; background:#1e1e1e; padding:12px; border-radius:8px;">${escapeHtml(raw)}</pre>`;
            return;
        }
        let html = `<div style="padding:8px;"><h3 style="color:#4ec9b0; margin-bottom:8px;">${agentName} · 屬性</h3><div style="display:flex; flex-direction:column; gap:6px;">`;
        for (const entry of entries) {
            for (const comment of entry.comments) {
                if (comment.trim() === '') html += `<div style="color:#888; font-size:0.75rem; padding-left:8px; height:1em;">&nbsp;</div>`;
                else html += `<div style="color:#888; font-size:0.75rem; padding-left:8px;">${escapeHtml(comment)}</div>`;
            }
            const key = entry.key, value = entry.value;
            let inputHtml;
            if (value === 'true' || value === 'false') {
                inputHtml = `<input type="checkbox" ${value === 'true' ? 'checked' : ''} data-key="${key}" style="width:18px; height:18px; accent-color:#4ec9b0;" />`;
            } else {
                inputHtml = `<input type="text" value="${escapeHtml(value)}" data-key="${key}" style="flex:1; background:#1e1e1e; border:1px solid #4ec9b0; border-radius:4px; padding:3px 6px; color:#d4d4d4; font-family:monospace; font-size:0.75rem;" />`;
            }
            html += `<div style="display:flex; align-items:center; gap:8px; border-bottom:1px solid #3e3e42; padding-bottom:3px;"><label style="width:140px; flex-shrink:0; color:#d4d4d4; font-weight:bold; font-size:0.8rem;">${escapeHtml(key)}</label>${inputHtml}</div>`;
        }
        html += `</div><div style="display:flex; align-items:center; gap:8px; margin-top:12px;"><button id="saveAgentTabSettingsBtn" style="background:#4ec9b0; border:none; border-radius:16px; padding:5px 16px; font-weight:bold; cursor:pointer; font-size:0.8rem;">💾 儲存設定</button><span id="saveAgentTabStatus" style="font-size:0.75rem; color:#888;"></span></div></div>`;
        container.innerHTML = html;
        document.getElementById('saveAgentTabSettingsBtn').addEventListener('click', () => { saveAgentTabSettings(agentName); });
    };
    socket.on("agent_settings_result", handler);
    setTimeout(() => { socket.off("agent_settings_result", handler); if (container.innerHTML.includes("載入中")) container.innerHTML = "<div style=\"color:#e0a800;\">⚠️ 載入逾時</div>"; }, 8000);
}

function saveAgentTabSettings(agentName) {
    const container = document.getElementById('agentTabContent');
    const rawContent = container.dataset.rawContent || '';
    const inputs = document.querySelectorAll('#agentTabContent input[data-key]');
    const changedValues = {};
    inputs.forEach(input => {
        const key = input.dataset.key;
        let val = input.type === 'checkbox' ? (input.checked ? 'true' : 'false') : input.value.trim();
        changedValues[key] = val;
    });
    let newContent;
    if (rawContent) {
        const rawLines = rawContent.split('\n');
        const resultLines = rawLines.map(line => {
            const trimmed = line.trim();
            if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
                const eqIdx = trimmed.indexOf('=');
                const key = trimmed.substring(0, eqIdx).trim();
                if (key in changedValues) {
                    const leadingWs = line.match(/^(\s*)/)[0];
                    return leadingWs + key + '=' + changedValues[key];
                }
            }
            return line;
        });
        newContent = resultLines.join('\n');
    } else {
        const lines = [];
        inputs.forEach(input => {
            const key = input.dataset.key;
            let val = input.type === 'checkbox' ? (input.checked ? 'true' : 'false') : input.value.trim();
            lines.push(key + '=' + val);
        });
        newContent = lines.join('\n') + '\n';
    }
    const statusEl = document.getElementById('saveAgentTabStatus');
    if (statusEl) { statusEl.textContent = '儲存中...'; statusEl.style.color = '#e0a800'; }
    socket.emit("save_agent_settings", { agent: agentName, content: newContent });
    const saveHandler = (data) => {
        socket.off("agent_settings_saved", saveHandler);
        if (statusEl) {
            if (data.error) { statusEl.textContent = '❌ ' + data.error; statusEl.style.color = '#ff6b6b'; }
            else { statusEl.textContent = '✅ 已儲存'; statusEl.style.color = '#4ec9b0'; container.dataset.rawContent = newContent; setTimeout(() => { statusEl.textContent = ''; }, 3000); }
        }
    };
    socket.on("agent_settings_saved", saveHandler);
    setTimeout(() => { socket.off("agent_settings_saved", saveHandler); if (statusEl) { statusEl.textContent = '⚠️ 逾時'; statusEl.style.color = '#e0a800'; } }, 8000);
}
    async function init() {
        await loadAgentList();
        await loadModels();
        initResize();
        initSidebars();
        initChatInput();
        initInputResize();
        document.querySelectorAll('#toolsPanel .tools-header-buttons button').forEach(btn => {
            btn.addEventListener('click', () => { if (window.MOK_LOGGED_IN !== true) return; defaultToolLocked = true; switchTool(btn.dataset.tool); });
        });
        applyDefaultTool();
        // agent 資訊按鈕
        document.getElementById('agentInfoBtn')?.addEventListener('click', () => switchTool('agent'));
        // 🔧 修復：activateAgent() 已透過 loadAgentList() 載入並渲染歷史，此處不再重複加載，避免覆蓋

document.getElementById('loadCodeBtn')?.addEventListener('click', loadCodeLibrary);
document.getElementById('attachFileBtn')?.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '*/*';
    input.onchange = (e) => {
        if (e.target.files) handleFiles(Array.from(e.target.files));
    };
    input.click();
});

// ===== 🔠 放大字體（滑動條）=====
/* [indexPage|主人：三級循環越撓越亂，改為直觀滑動條——左最細、右最大，拖住即時預覽；保留 A/A+/A++ 徽章，兼容舊鍵 chatFontSize(0/1/2)|
   全體會員共用此鍵，只改前端行為|20261125_1728(HK)] */
(function initFontSize() {
    const btn = document.getElementById("fontSizeBtn");
    if (!btn || btn.dataset.fsBound === "1") return;   // 只綁一次
    btn.dataset.fsBound = "1";

    const MIN = 1, MAX = 1.65;            // 1＝原狀（.92rem），1.65≈舊「特大」
    const KEY = "chatFontScale";
    const clamp = function (v) { v = parseFloat(v); return isNaN(v) ? MIN : Math.min(MAX, Math.max(MIN, v)); };

    function readScale() {
        const s = parseFloat(localStorage.getItem(KEY));
        if (!isNaN(s)) return clamp(s);
        const old = parseInt(localStorage.getItem("chatFontSize") || "0", 10);   // 舊三級兼容
        return old >= 2 ? 1.55 : old === 1 ? 1.3 : MIN;
    }

    let scale = readScale();
    let panel = null, slider = null, pctEl = null;
    let wsSlider = null, wsPctEl = null, anchorEl = btn;   /* [indexPage|20261211_1410(HK)] 工作區字級：同一面板兩行滑桿 */

    function apply(v, persist) {
        scale = clamp(v);
        document.body.style.setProperty("--mok-fs", scale.toFixed(2));
        const pct = Math.round(scale * 100);
        btn.setAttribute("data-lvl", scale >= 1.5 ? "2" : scale >= 1.15 ? "1" : "0");
        btn.title = "字體大小 " + pct + "%（撓一下開滑條）";
        if (pctEl) pctEl.textContent = pct + "%";
        if (persist) { try { localStorage.setItem(KEY, scale.toFixed(2)); } catch (e) {} }
    }

    /* ---- 🗂️ 工作區字級（--mok-ws-fs）：獨立倍率，只影響右側工作區 ---- */
    /* [indexPage|主人：工作區（工作列表）字太細，要同對話一樣可拉動放大縮小|
       獨立鍵 wsFontScale；舊式 jobs HTML 的 inline rem 改寫成 calc(rem * var())，
       每層保留自己的基準值，階級不變、拉桿即時同步；預設 1 與現狀一致|20261211_1410(HK)] */
    const WS_KEY = "wsFontScale", WS_MIN = 0.9, WS_MAX = 2.0;
    function clampWs(v) { v = parseFloat(v); return isNaN(v) ? 1 : Math.min(WS_MAX, Math.max(WS_MIN, v)); }
    let wsScale = clampWs(localStorage.getItem(WS_KEY));

    function applyWs(v, persist) {
        wsScale = clampWs(v);
        document.body.style.setProperty("--mok-ws-fs", wsScale.toFixed(2));
        const pct = Math.round(wsScale * 100);
        if (wsPctEl) wsPctEl.textContent = pct + "%";
        const wb = document.getElementById("wsFontBtn");
        if (wb) wb.title = "工作區字體 " + pct + "%（撳一下拉動）";
        if (persist) { try { localStorage.setItem(WS_KEY, wsScale.toFixed(2)); } catch (e) {} }
    }

    // --- 面板：第一次撓才建，不拖慢開頁 ---
    function buildPanel() {
        panel = document.createElement("div");
        panel.id = "fontSliderPanel";
        panel.innerHTML =
            '<div class="fsp-head"><span>字體大小</span><span class="fsp-hint">拉動即時預覽</span></div>' +
            '<div class="fsp-grp">' +
                '<div class="fsp-lab"><span>💬 對話</span><b id="fspPct">100%</b></div>' +
                '<div class="fsp-row">' +
                    '<span class="fsp-a fsp-a-s">A</span>' +
                    '<input type="range" id="fspRange" min="0" max="65" step="1" aria-label="對話字體大小">' +
                    '<span class="fsp-a fsp-a-l">A</span>' +
                '</div>' +
            '</div>' +
            '<div class="fsp-grp">' +
                '<div class="fsp-lab"><span>🗂️ 工作區</span><b id="fspWsPct">100%</b></div>' +
                '<div class="fsp-row">' +
                    '<span class="fsp-a fsp-a-s">A</span>' +
                    '<input type="range" id="fspWsRange" min="0" max="100" step="1" aria-label="工作區字體大小">' +
                    '<span class="fsp-a fsp-a-l">A</span>' +
                '</div>' +
            '</div>' +
            '<div class="fsp-foot"><button type="button" id="fspReset">還原 100%</button></div>';
        document.body.appendChild(panel);
        slider = panel.querySelector("#fspRange");
        pctEl = panel.querySelector("#fspPct");
        wsSlider = panel.querySelector("#fspWsRange");
        wsPctEl = panel.querySelector("#fspWsPct");
        slider.addEventListener("input", function () { apply(1 + Number(this.value) / 100, true); });
        wsSlider.addEventListener("input", function () { applyWs(1 + Number(this.value) / 100, true); });
        panel.querySelector("#fspReset").addEventListener("click", function () {
            slider.value = "0"; apply(MIN, true);
            wsSlider.value = "0"; applyWs(1, true);
        });
        panel.addEventListener("click", function (e) { e.stopPropagation(); });
    }

    function positionPanel() {
        const r = anchorEl.getBoundingClientRect();
        const w = panel.offsetWidth || 280;
        let left = r.right - w;
        left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
        let top = r.bottom + 8;
        if (top + panel.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - panel.offsetHeight - 8);
        panel.style.left = Math.round(left) + "px";
        panel.style.top = Math.round(top) + "px";
    }

    function openPanel(anchor) {
        if (!panel) buildPanel();
        anchorEl = anchor || btn;
        slider.value = String(Math.round((scale - 1) * 100));
        pctEl.textContent = Math.round(scale * 100) + "%";
        wsSlider.value = String(Math.round((wsScale - 1) * 100));
        wsPctEl.textContent = Math.round(wsScale * 100) + "%";
        panel.classList.add("on");
        btn.setAttribute("aria-expanded", "true");
        const wb = document.getElementById("wsFontBtn");
        if (wb) wb.setAttribute("aria-expanded", "true");
        positionPanel();
    }
    function closePanel() {
        if (!panel) return;
        panel.classList.remove("on");
        btn.setAttribute("aria-expanded", "false");
        const wb = document.getElementById("wsFontBtn");
        if (wb) wb.setAttribute("aria-expanded", "false");
    }
    function togglePanel(anchor) {
        if (panel && panel.classList.contains("on")) closePanel(); else openPanel(anchor);
    }

    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", function (e) { e.stopPropagation(); togglePanel(); });
    document.addEventListener("click", function () { closePanel(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closePanel(); });
    window.addEventListener("resize", function () { if (panel && panel.classList.contains("on")) positionPanel(); });

    /* [indexPage|主人：工作區頂欄都要一粒 🔠，喺工作列表隔籬直接拉|同一個面板，只換錨點，不另建 UI|20261211_1410(HK)] */
    const wsBtn = document.getElementById("wsFontBtn");
    if (wsBtn) wsBtn.addEventListener("click", function (e) { e.stopPropagation(); togglePanel(wsBtn); });

    apply(scale, false);
    applyWs(wsScale, false);
})();

        // ===== 綁定 Agent 建立器（模態對話框 + 角色選擇） =====
        bindCreateAgentEvents();
        bindClearAllJobsBtn();
        startAgentStatusPolling();
        // ===== 結束 =====

        // ---------- 拖放檔案 ----------
        const chatInputArea = document.querySelector('.chat-input-area');

        function preventDragDefaults(e) {
            e.preventDefault();
            e.stopPropagation();
        }

        if (chatInputArea) {
            ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
                chatInputArea.addEventListener(eventName, preventDragDefaults, false);
                document.body.addEventListener(eventName, preventDragDefaults, false);
            });

            // 視覺反饋（高亮）
            chatInputArea.addEventListener('dragenter', (e) => {
                if (e.dataTransfer.types.includes('Files')) {
                    chatInputArea.classList.add('drag-over');
                }
            });
            chatInputArea.addEventListener('dragover', (e) => {
                // 必須，否則 drop 不觸發
            });
            chatInputArea.addEventListener('dragleave', (e) => {
                if (!chatInputArea.contains(e.relatedTarget)) {
                    chatInputArea.classList.remove('drag-over');
                }
            });
            chatInputArea.addEventListener('drop', (e) => {
                chatInputArea.classList.remove('drag-over');
                const files = e.dataTransfer.files;
                if (files.length > 0) {
                    handleFiles(Array.from(files));
                    document.getElementById('chatInput')?.focus();
                }
            });
        } else {
            console.warn('聊天輸入區域 (.chat-input-area) 未找到，跳過拖放事件綁定');
        }



// ---- 展開按鈕事件（安全性強化） ----
document.addEventListener('click', function(e) {
    if (e.target && e.target.id === 'expand-stream-btn') {
        const thinkEl = document.getElementById('think-content');
        const replyEl = document.getElementById('reply-content');
        const thinkText = thinkEl ? thinkEl.textContent : '';
        const replyText = replyEl ? replyEl.textContent : '';
        if (!thinkText && !replyText) {
            alert('目前沒有流式內容可查看');
            return;
        }
        const modal = document.createElement('div');
        modal.className = 'expand-modal';
        modal.innerHTML = `
            <div class="modal-box">
                <div class="modal-header">
                    <h3>📄 完整內容</h3>
                    <button class="modal-close">&times;</button>
                </div>
                <div class="modal-body">
                    <div class="panel">
                        <div class="label think">💭 思考</div>
                        <div class="content">${escapeHtml(thinkText) || '（無思考內容）'}</div>
                    </div>
                    <div class="panel">
                        <div class="label reply">💬 回應</div>
                        <div class="content">${escapeHtml(replyText) || '（無回應內容）'}</div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector('.modal-close').addEventListener('click', () => modal.remove());
        modal.addEventListener('click', (ev) => { if (ev.target === modal) modal.remove(); });
    }
});



        // ---------- 手機版浮動圓點功能 ----------
        // ---------- 手機版浮動圓點功能 ----------
        const btnBox = document.querySelector('.btnBox');
        const toggleBtn = document.getElementById('menuToggle');
        let isExpanded = false;

        if (btnBox && toggleBtn) {
            // 點擊 agent頭像 → 打開工作區（toolsPanel）開關（僅手機版生效）
                toggleBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (window.innerWidth > 768) return;
                    const rightPanel = document.getElementById('toolsPanel');
                    if (rightPanel) rightPanel.classList.toggle('mobile-open');
                });
        }

        // 手機版特有功能：點擊其他按鈕後自動收合 + 拖拽
        if (window.innerWidth <= 768) {
            if (btnBox) {
                // 點擊按鈕後自動收合（可選）
                btnBox.querySelectorAll('button:not(.mobile-menu-toggle)').forEach(btn => {
                    btn.addEventListener('click', () => {
                        if (isExpanded) {
                            isExpanded = false;
                            btnBox.classList.remove('expanded');
                            btnBox.style.touchAction = 'none';
                        btnBox.style.position = '';
                        }
                    });
                });

            }
        }











    // 展開按鈕事件
    const expandBtn = document.getElementById('expand-stream-btn');
    if (expandBtn) {
        expandBtn.addEventListener('click', function() {
            const thinkText = document.getElementById('think-content').textContent;
            const replyText = document.getElementById('reply-content').textContent;
            if (!thinkText && !replyText) {
                alert('目前沒有流式內容可查看');
                return;
            }
            const modal = document.createElement('div');
            modal.className = 'expand-modal';
            modal.innerHTML = `
                <div class="modal-box">
                    <div class="modal-header">
                        <h3>📄 完整內容</h3>
                        <button class="modal-close">&times;</button>
                    </div>
                    <div class="modal-body">
                        <div class="panel">
                            <div class="label think">💭 思考</div>
                            <div class="content">${escapeHtml(thinkText) || '（無思考內容）'}</div>
                        </div>
                        <div class="panel">
                            <div class="label reply">💬 回應</div>
                            <div class="content">${escapeHtml(replyText) || '（無回應內容）'}</div>
                        </div>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
            modal.querySelector('.modal-close').addEventListener('click', () => modal.remove());
            modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
        });
    }





































        // ===== 事件委派：Agent 列表 =====
        const agentListContainer = document.getElementById('agentList');
        if (agentListContainer) {
            agentListContainer.addEventListener('click', (e) => {
                const item = e.target.closest('.agent-item');
                if (item && item.dataset.agent) {
                    const name = item.dataset.agent;
                    if (currentAgent !== name) {
                        activateAgent(name);
                    }
                }
            });
            /* idx|配合 .agent-item 的 tabindex：Enter／空白鍵等同點擊（沿用既有 click 監聽，不另寫一套邏輯）|20261022_2350(HK) */
            agentListContainer.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                const it = e.target.closest('.agent-item');
                if (!it) return;
                e.preventDefault();
                it.click();
            });
        } else {
            console.warn('agentList 元素未找到，請檢查 HTML 結構');
        }








        // ===== 事件委派：複製按鈕 =====
        const messageList = document.getElementById('message-list');
        if (messageList) {
            messageList.addEventListener('click', (e) => {
                const btn = e.target.closest('.copy-msg-btn');
                if (btn) {
                    const text = btn.getAttribute('data-msg');
                    if (text) {
                        navigator.clipboard.writeText(text).then(() => {
                            const originalText = btn.innerText;
                            btn.innerText = '✓';
                            setTimeout(() => { btn.innerText = originalText; }, 1000);
                        }).catch(() => alert('複製失敗'));
                    }
                    e.stopPropagation();
                }
            });
        }




    }


// 確保 init 在 DOM 就緒後執行
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}



















































































function showPendingList() {
    const old = document.getElementById('pendingModal');
    if (old) old.remove();
    if (!window.pendingWorkList) {
        alert('當前沒有待處理工作。');
        return;
    }
    showModal('📋 待處理工作', window.pendingWorkList, 'pendingModal');
}
















































































// ===== 通用彈窗函數 =====
function showModal(title, content, modalId) {
    const modal = document.createElement('div');
    modal.id = modalId;
    modal.style.cssText = `
        position: fixed; top: 0; left: 0; right: 0; bottom: 0;
        background: rgba(0,0,0,0.7);
        display: flex; justify-content: center; align-items: center;
        z-index: 10000;
        backdrop-filter: blur(4px);
        animation: fadeIn 0.2s ease;
    `;
    modal.onclick = function(e) { if (e.target === modal) this.remove(); };

    const contentDiv = document.createElement('div');
    contentDiv.style.cssText = `
        background: #2d2d30;
        border-radius: 12px;
        padding: 20px;
        max-width: 90%;
        max-height: 80vh;
        overflow-y: auto;
        box-shadow: 0 8px 32px rgba(0,0,0,0.8);
        border: 1px solid #4ec9b0;
        position: relative;
        width: 700px;
        user-select: text;
    `;

    const headerDiv = document.createElement('div');
    headerDiv.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = title;
    titleSpan.style.cssText = 'color:#4ec9b0; font-weight:bold; font-size:1.2rem;';
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.style.cssText = 'background:none; border:none; color:#ccc; font-size:1.5rem; cursor:pointer;';
    closeBtn.onclick = function() { modal.remove(); };
    headerDiv.appendChild(titleSpan);
    headerDiv.appendChild(closeBtn);
    contentDiv.appendChild(headerDiv);

    const msgDiv = document.createElement('div');
    msgDiv.style.cssText = 'max-height: 60vh; overflow-y: auto; user-select: text;';
    const pre = document.createElement('pre');
    pre.style.cssText = 'margin: 0; padding: 0; white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: 0.9rem; color: #d4d4d4;';
    pre.textContent = content;
    msgDiv.appendChild(pre);
    contentDiv.appendChild(msgDiv);

    modal.appendChild(contentDiv);
    document.body.appendChild(modal);
}





// ============================================================
// 🏗️ Agent 建立器 — 模態對話框 + 角色選擇（整合自 agent_creator.js）
// ============================================================

let allRoles = [];
let selectedRoleUrl = '';

function showGuestRegisterGate() {
    if (document.getElementById(`mokGuestGate`)) return;
    const nxt = encodeURIComponent(location.pathname + location.search);
    const mask = document.createElement(`div`);
    mask.id = `mokGuestGate`;
    mask.style.cssText = `position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:100001;display:flex;align-items:center;justify-content:center;padding:18px;`;
    mask.innerHTML = `<div style="max-width:min(420px,92vw);background:#1e1f22;border:1px solid rgba(78,201,176,.45);border-radius:14px;padding:20px 18px 16px;box-shadow:0 12px 40px rgba(0,0,0,.6);color:#e6e6e6;text-align:center;font-size:14px;line-height:1.6;">`
        + `<div style="font-size:1.05rem;font-weight:700;margin-bottom:8px;">建立 Agent 需要先註冊會員</div>`
        + `<div style="font-size:.86rem;color:#9aa4b2;margin-bottom:16px;">訪客可以聊天、睇公開頻道；建立自己嘅 Agent，就要先開一個會員帳號。</div>`
        + `<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">`
        + `<a href="/register?next=` + nxt + `" style="text-decoration:none;background:#4ec9b0;color:#07110f;border-radius:9px;padding:9px 18px;font-weight:700;">免費註冊</a>`
        + `<a href="/login?next=` + nxt + `" style="text-decoration:none;background:#2a2f3a;color:#d7dbe2;border:1px solid #3a4150;border-radius:9px;padding:9px 18px;">已有帳號，登入</a>`
        + `</div>`
        + `<div data-gate-close style="margin-top:14px;font-size:.8rem;color:#6f7a89;cursor:pointer;">稍後再說</div>`
        + `</div>`;
    mask.addEventListener(`click`, (e) => { if (e.target === mask || e.target.closest(`[data-gate-close]`)) mask.remove(); });
    document.body.appendChild(mask);
}

/* [indexPage|主人指示 2026-11-25：訪客都見到 ➕，但建立 Agent 必須先註冊會員|未登入撳 ➕ 只彈註冊／登入引導；已登入者流程完全不變|20261125_2020(香港)] */
async function showCreateAgentModal() {
    let _logged = !!window.MOK_LOGGED_IN;
    if (!_logged) {   /* 以 whoami 為準：MOK_LOGGED_IN 由 index.html 非同步寫入，開頁初期可能未定 */
        try { const _r = await fetch(`/api/whoami`, { credentials: `same-origin` }); const _d = await _r.json(); _logged = !!(_d && _d.logged_in); window.MOK_LOGGED_IN = _logged; } catch (e) {}
    }
    if (!_logged) { showGuestRegisterGate(); return; }
    const modal = document.getElementById('createAgentModal');
    if (!modal) return;
    modal.style.display = 'flex';
    document.getElementById('newAgentName').value = '';
    document.getElementById('roleSearchInput').value = '';
    document.getElementById('roleSelect').value = '';
    document.getElementById('roleInfo').style.display = 'none';
    selectedRoleUrl = '';
    document.getElementById('newAgentName').focus();
    if (allRoles.length === 0) {
        loadAgencyRoles();
    }
}

function hideCreateAgentModal() {
    const modal = document.getElementById('createAgentModal');
    if (modal) modal.style.display = 'none';
}

async function loadAgencyRoles() {
    const loading = document.getElementById('roleLoading');
    const select = document.getElementById('roleSelect');
    if (loading) loading.style.display = 'block';
    try {
        // 2026-11-11 泠：改走 /api/custom_roles（靜態模板 ＋ 本人可見的女媧生成角色）
        // 靜態檔仍保底：API 失敗時照舊讀 custom_roles.json，未重啟／離線都不會空白。
        let customRoles = [];
        try {
            const customRes = await fetch('/api/custom_roles', { credentials: 'same-origin' });
            const customData = await customRes.json();
            if (customData && Array.isArray(customData.roles)) customRoles = customData.roles;
            else if (Array.isArray(customData)) customRoles = customData;
        } catch (e) {
            console.warn('載入自訂角色（API）失敗，改用靜態檔:', e);
        }
        if (!customRoles.length) {
            try {
                const customRes = await fetch('/static/custom_roles.json');
                const customData = await customRes.json();
                if (Array.isArray(customData)) customRoles = customData;
            } catch (e) {
                console.warn('載入自訂角色模板失敗:', e);
            }
        }
        const res = await fetch('/api/agency_roles');
        const data = await res.json();
        if (data.status === 'ok' && data.roles) {
            allRoles = customRoles.concat(data.roles);
            renderRoleOptions(allRoles);
        } else if (customRoles.length) {
            allRoles = customRoles;
            renderRoleOptions(allRoles);
        }
    } catch (e) {
        console.error('載入角色失敗:', e);
        if (select) {
            select.innerHTML = '<option value="">-- 載入失敗，仍可建立空白 Agent --</option>';
        }
    } finally {
        if (loading) loading.style.display = 'none';
    }
}

function renderRoleOptions(roles) {
    const select = document.getElementById('roleSelect');
    if (!select) return;
    select.innerHTML = '<option value="">-- 不選角色（建立空白 agent.md）--</option>';
    roles.forEach(role => {
        const opt = document.createElement('option');
        opt.value = role.raw_url || '';
        opt.textContent = `${role.emoji || '📋'} ${role.name} — ${role.specialty}`;
        opt.dataset.name = role.name;
        opt.dataset.specialty = role.specialty;
        opt.dataset.division = role.division || '';
        select.appendChild(opt);
    });
    select.onchange = function() {
        const sel = this.options[this.selectedIndex];
        const info = document.getElementById('roleInfo');
        if (sel && sel.value) {
            selectedRoleUrl = sel.value;
            if (info) {
                info.style.display = 'block';
                info.innerHTML = `<strong>${sel.dataset.name}</strong><br><small>${sel.dataset.specialty}</small><br><small>📂 ${sel.dataset.division}</small>`;
            }
        } else {
            selectedRoleUrl = '';
            if (info) info.style.display = 'none';
        }
    };
}

async function doCreateAgent() {
    const nameInput = document.getElementById('newAgentName');
    const name = nameInput ? nameInput.value.trim() : '';
    if (!name) { alert('請輸入 Agent 名字'); return; }
    if (!/^[a-zA-Z0-9\u4e00-\u9fa5_-]+$/.test(name)) {
        alert('名字只能包含字母、數字、中文、下劃線和中劃線');
        return;
    }
    const confirmBtn = document.getElementById('createAgentConfirm');
    if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = '⏳ 建立中...'; }

    try {
        const body = { name: name };
        if (selectedRoleUrl) {
            body.role_url = selectedRoleUrl;
        }
        const res = await fetch('/api/create_agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (data.status === 'ok') {
            const extraMsg = data.agent_md_created ? '\n✅ 角色模板已寫入 soul/agent.md' : '\n📝 已建立空白 soul/agent.md';
            alert(data.message + extraMsg);
            hideCreateAgentModal();
            location.reload();
        } else {
            alert('❌ ' + data.message);
        }
    } catch (e) {
        console.error('建立 Agent 失敗:', e);
        alert('❌ 建立失敗: ' + e.message);
    }
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = '✨ 建立 Agent'; }
}

function bindCreateAgentEvents() {
    // 綁定所有 createQiBtn（可能有多個）
    document.querySelectorAll('#createQiBtn').forEach(createBtn => {
        const newBtn = createBtn.cloneNode(true);
        createBtn.parentNode.replaceChild(newBtn, createBtn);
        newBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            showCreateAgentModal();
        });
    });

    document.getElementById('createAgentClose')?.addEventListener('click', hideCreateAgentModal);
    document.getElementById('createAgentCancel')?.addEventListener('click', hideCreateAgentModal);
    document.getElementById('createAgentOverlay')?.addEventListener('click', hideCreateAgentModal);
    document.getElementById('createAgentConfirm')?.addEventListener('click', doCreateAgent);
    document.getElementById('newAgentName')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); doCreateAgent(); }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const modal = document.getElementById('createAgentModal');
            if (modal && modal.style.display === 'flex') hideCreateAgentModal();
        }
    });

    // 搜尋過濾
    const searchInput = document.getElementById('roleSearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', function() {
            const query = this.value.toLowerCase().trim();
            if (!query) { renderRoleOptions(allRoles); return; }
            const filtered = allRoles.filter(r =>
                r.name.toLowerCase().includes(query) ||
                r.specialty.toLowerCase().includes(query) ||
                (r.division && r.division.toLowerCase().includes(query))
            );
            renderRoleOptions(filtered);
        });
    }
    
    console.log('✅ Agent 建立器已綁定（模態對話框模式）');
}

// ============================================================

// ===== 一鍵清空所有 Agent 的 _job.json =====
function bindClearAllJobsBtn() {
    const btn = document.getElementById('clearAllJobsBtn');
    if (!btn) return;
    const newBtn = btn.cloneNode(true);
    btn.parentNode.replaceChild(newBtn, btn);
    newBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm('⚠️ 確定要清空「所有 Agent」的 _job.json 內容嗎？\n此操作不可復原！')) return;
        try {
            const res = await fetch('/api/clear_all_jobs', { method: 'POST' });
            const data = await res.json();
            if (data.success) {
                alert('✅ 已清空 ' + data.cleared_count + ' 個 Agent 的 _job.json');
                if (data.errors && data.errors.length) {
                    alert('⚠️ 部分失敗：\n' + data.errors.join('\n'));
                }
            } else {
                alert('❌ 清空失敗: ' + (data.error || '未知錯誤'));
            }
        } catch (err) {
            console.error('清空 Jobs 失敗:', err);
            alert('❌ 清空失敗: ' + err.message);
        }
    });
}
// ===== 結束 =====

// 綁定按鈕點擊事件
document.addEventListener('DOMContentLoaded', function() {
    const btn = document.getElementById('showPendingBtn');
    if (btn) {
        btn.addEventListener('click', showPendingList);
    }

document.getElementById('desktopTopBtn')?.addEventListener('click', () => { window.open('/webTools/novnc/index.html', '_blank'); });


});

// ══════════ indexPage：未讀標記 + 標頭按鈕摺疊收藏 ══════════
// ★ indexPage|主人乙案 2026-10-08：未讀改存後端（per 會員／訪客），跨裝置同步；點進去才清除
const UNREAD_KEY = 'mokUnreadAgents_v1';
const UNREAD_OWNER_KEY = 'mokUnreadOwner_v1';     // 這份本機快取是由哪個身分寫下的
const UNREAD_PENDING_KEY = 'mokUnreadPending_v1'; // POST 沒送達的待補動作 {agent: 'set'|'clear'}
let unreadCache = null;   // 後端同步結果＝權威來源；null＝尚未同步，暫用 localStorage 離線快取
function getUnreadMap() {
    if (unreadCache !== null) return unreadCache;
    return _unreadLocal();
}
function _unreadLocal() {   // 直接讀本機快取（未經後端同步）——合併時判斷「本地獨有」用
    try { return JSON.parse(localStorage.getItem(UNREAD_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function saveUnreadMap(m) {
    unreadCache = m || {};
    try { localStorage.setItem(UNREAD_KEY, JSON.stringify(unreadCache)); } catch (e) {}
}
function _unreadLsGet(k, d) {
    try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return (v === null ? d : v); }
    catch (e) { return d; }
}
function _unreadLsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
// 後端身分（訪客為臨時 ID）：只讀 localStorage，避免依賴其他作用域的變數
function _unreadUid() {
    try { return localStorage.getItem('mokagi_user_id') || localStorage.getItem('web_user_id') || ''; } catch (e) { return ''; }
}
function _unreadPost(url, body) {
    body.user_id = _unreadUid();
    return fetch(url, { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
}
// 待補動作：POST 沒送達（離線／401／後端未啟用）時記下來，下次同步補送，重整也不會丟
function _unreadMarkPending(name, mode) {
    const p = _unreadLsGet(UNREAD_PENDING_KEY, {}) || {};
    if (mode) p[name] = mode; else delete p[name];
    _unreadLsSet(UNREAD_PENDING_KEY, p);
}
// 推送單筆標記（note=null → 取消；'' → 只標未讀；文字 → 便條）；回傳 Promise<bool>
function _unreadPush(name, note) {
    return _unreadPost('/api/unread/set', { agent: name, note: (note === null ? null : note) })
        .then(function (res) {
            const ok = !!(res && res.success !== false);
            _unreadMarkPending(name, ok ? null : 'set');
            return ok;
        });
}
// 推送「清除」
function _unreadPushClear(name) {
    return _unreadPost('/api/unread/clear', { agent: name })
        .then(function (res) {
            const ok = !!res;
            _unreadMarkPending(name, ok ? null : 'clear');
            return ok;
        });
}
// ★ indexPage 2026-10-08：自動未讀 —— 別位侍女回完話時落盤（後端＋本機），
//   刷新／重啟都還在；只有主人真的點進該 agent 才清除。已有未讀／便條時不打擾、不覆蓋主人寫的字。
function markAutoUnread(name) {
    if (!name || name === currentAgent) return;
    const m = Object.assign({}, getUnreadMap());
    if (m[name]) return;
    m[name] = { t: Date.now(), note: '' };
    saveUnreadMap(m);
    renderAgentList();
    updateUnreadBtnState();
    _unreadPush(name, '');
}
// 從後端拉回本會員／訪客的未讀（登入、重整、回到前景時呼叫；跨裝置一致）
async function syncUnreadFromServer() {
    try {
        let uid = _unreadUid();
        if (!uid) {   // 首次到訪：先向後端索取身分（與 ensureMokIdentity 同一 API，不依賴作用域）
            try {
                const hr = await fetch('/api/member/header', { credentials: 'same-origin' });
                if (hr.ok) {
                    const hd = await hr.json();
                    uid = hd.logged_in ? String(hd.username || '') : String(hd.temp_id || '');
                    if (uid) {
                        try {
                            localStorage.setItem('mokagi_user_id', uid);
                            if (!hd.logged_in) localStorage.setItem('web_user_id', uid);
                        } catch (e) {}
                    }
                }
            } catch (e) {}
        }
        if (!uid) return;                        // 真的拿不到身分 → 保留本地快取
        const url = '/api/unread/list?user_id=' + encodeURIComponent(uid);
        const r = await fetch(url, { credentials: 'same-origin' });
        if (!r.ok) return;                       // 401（無身分）→ 保留本地快取，不打擾使用者
        const d = await r.json();
        if (!d || d.success === false) return;
        const server = d.marks || {};
        const local = _unreadLocal();
        const owner = _unreadLsGet(UNREAD_OWNER_KEY, '') || '';
        const pending = _unreadLsGet(UNREAD_PENDING_KEY, {}) || {};
        const merged = Object.assign({}, server);
        const pushSet = [], pushClear = [];
        // ① 本地有、後端沒有 → 只在「身分剛切換」或「上次沒送達」時補上傳（舊版本機標記亦適用）。
        //    同一身分下後端為權威 → 尊重「在別處已清除」，絕不復活。
        Object.keys(local).forEach(function (n) {
            if (Object.prototype.hasOwnProperty.call(server, n)) return;
            if (owner === uid && pending[n] !== 'set') return;
            merged[n] = local[n];
            pushSet.push(n);
        });
        // ② 上次清除沒送達 → 補送
        Object.keys(server).forEach(function (n) {
            if (pending[n] === 'clear') { delete merged[n]; pushClear.push(n); }
        });
        saveUnreadMap(merged);
        _unreadLsSet(UNREAD_OWNER_KEY, uid);
        renderAgentList();
        updateUnreadBtnState();
        for (let i = 0; i < pushSet.length; i++) {
            const _it = local[pushSet[i]];
            await _unreadPush(pushSet[i], (_it && _it.note) || '');
        }
        for (let i = 0; i < pushClear.length; i++) { await _unreadPushClear(pushClear[i]); }
    } catch (e) {}
}

// ★ idx 2026-09-23：便條（筆記）
// 未讀值格式：{t: 時間戳, note: '便條文字'}；兼容舊版純數字時間戳
function getUnreadInfo(name) {
    const v = getUnreadMap()[name];
    if (v === undefined || v === null || v === false) return null;
    if (typeof v === 'number') return { t: v, note: '' };
    if (typeof v === 'object') return { t: v.t || 0, note: (typeof v.note === 'string' ? v.note : '') };
    return { t: 0, note: '' };
}
function getUnreadNote(name) {
    const i = getUnreadInfo(name);
    return i ? (i.note || '') : '';
}
function escNoteHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(m) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
}
// note = null → 取消未讀；note = '' → 只標記未讀；note = '文字' → 便條
function setUnreadNote(name, note) {
    if (!name) return;
    const m = Object.assign({}, getUnreadMap());
    if (note === null) {
        delete m[name];
        showQuoteToast('📭 已取消未讀便條');
    } else {
        note = String(note || '').trim();
        m[name] = { t: Date.now(), note: note };
        showQuoteToast(note ? ('📝 便條已存：' + (note.length > 16 ? note.slice(0, 16) + '…' : note)) : '📬 已標記未讀（無便條）');
    }
    saveUnreadMap(m);
    renderAgentList();
    updateUnreadBtnState();
    updateHeaderBtnsLayout();
    // ★ 2026-10-08：同步後端（per 會員／訪客，跨裝置一致）；note=null 代表取消
    _unreadPush(name, (note === null ? null : note));
}

// ★ indexPage 2026-10-08：點進某 agent（名片）→ 清除其未讀（含便條），並同步後端。
function clearUnreadOnOpen(name) {
    if (!name) return;
    const m = getUnreadMap();
    if (!m[name]) return;
    const nm = Object.assign({}, m);
    delete nm[name];
    saveUnreadMap(nm);
    renderAgentList();
    updateUnreadBtnState();
    _unreadPushClear(name);   // 送達失敗會記入待補，下次同步補送
}

function openUnreadNoteDialog(agentName) {
    const name = agentName || currentAgent;
    if (!name) { showQuoteToast('請先選擇一位 Agent'); return; }
    const old = document.getElementById('unreadNoteOverlay');
    if (old) old.remove();

    const info = getUnreadInfo(name);
    const overlay = document.createElement('div');
    overlay.id = 'unreadNoteOverlay';
    overlay.className = 'unread-note-overlay';
    overlay.innerHTML =
        '<div class="unread-note-box">' +
          '<div class="unread-note-head">📝 便條 · ' + escNoteHtml(name) + '</div>' +
          '<textarea id="unreadNoteInput" class="unread-note-input" rows="4" maxlength="200" placeholder="輸入便條內容（留空＝只標記未讀）…"></textarea>' +
          '<div class="unread-note-foot">' +
            '<span class="unread-note-hint">Enter 儲存 · Shift+Enter 換行</span>' +
            '<button class="unread-note-btn" data-act="close">關閉</button>' +
            (info ? '<button class="unread-note-btn unread-note-clear" data-act="unmark">取消未讀</button>' : '') +
            '<button class="unread-note-btn unread-note-save" data-act="save">儲存</button>' +
          '</div>' +
        '</div>';
    document.body.appendChild(overlay);

    const ta = overlay.querySelector('#unreadNoteInput');
    ta.value = info ? (info.note || '') : '';
    ta.focus();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {}

    const close = function () { overlay.remove(); };
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    overlay.querySelectorAll('.unread-note-btn').forEach(function (b) {
        b.addEventListener('click', function () {
            const act = b.getAttribute('data-act');
            if (act === 'close') { close(); return; }
            if (act === 'unmark') { setUnreadNote(name, null); close(); return; }
            setUnreadNote(name, ta.value); close();
        });
    });
    ta.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.stopPropagation(); close(); }
        else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); setUnreadNote(name, ta.value); close(); }
    });
}

// 切換目前 Agent 的未讀標示（左側名片長期顯示）
function toggleUnreadMark() {
    openUnreadNoteDialog(currentAgent);
}

// 更新 未讀 按鈕外觀（★ idx 2026-09-23：改顯示便條內容）
function updateUnreadBtnState() {
    const btn = document.getElementById('unreadBtn');
    if (!btn) return;
    const info = currentAgent ? getUnreadInfo(currentAgent) : null;
    const note = (info && info.note) ? info.note : '';
    const on = !!info;
    btn.classList.toggle('on', on);
    const short = note.length > 8 ? (note.slice(0, 8) + '…') : note;
    btn.innerHTML = on ? ('📝 ' + escNoteHtml(short || '未讀')) : '📭 未讀';
    btn.title = on
        ? ('便條：' + (note || '（無內容）') + ' — 點擊編輯／取消')
        : '為此 Agent 填寫便條（標記未讀）';
}

// 手機版：標頭按鈕過多時摺疊收藏
// ★ idx 2026-09-20：「更多」面板 = 會員面板（常駐，顯示會員名稱），
//   摺疊鍵改收進面板下方的 #headerFoldItems，不再覆蓋整個面板、也不再隱藏「更多」鍵。
function updateHeaderBtnsLayout() {
    const wrap = document.getElementById('agentHeaderBtns');
    const more = document.getElementById('headerMoreBtn');
    const dropdown = document.getElementById('headerBtnsDropdown');
    if (!wrap || !more || !dropdown) return;
    const box = document.getElementById('headerFoldItems') || dropdown;   // 摺疊鍵容器
    const isMobile = window.innerWidth <= 768;
    const MAX_VISIBLE = isMobile ? 1 : 99;
    const btns = Array.from(wrap.querySelectorAll('button[data-foldable]'));
    const visible = btns.filter(b => getComputedStyle(b).display !== 'none');
    more.style.display = 'inline-flex';                                   // 會員面板入口：永遠顯示
    if (visible.length > MAX_VISIBLE) {
        more.classList.add('has-fold');
        visible.forEach((b, i) => {
            if (i < MAX_VISIBLE) { if (b.classList.contains('header-folded')) b.classList.remove('header-folded'); }
            else { if (!b.classList.contains('header-folded')) b.classList.add('header-folded'); }
        });
        const sig = visible.map(b => b.id).join(',');
        if (!box._built || box._agents !== (currentAgent || '') || box._sig !== sig) {
            box.innerHTML = '';
            visible.slice(MAX_VISIBLE).forEach(b => {
                const item = document.createElement('button');
                item.className = 'header-dropdown-item';
                item.innerHTML = b.innerHTML;
                item.title = b.title || b.textContent.trim();
                item.onclick = (e) => {
                    e.stopPropagation();
                    b.click();
                    closeHeaderDropdown();
                };
                box.appendChild(item);
            });
            box._built = true;
            box._agents = currentAgent || '';
            box._sig = sig;
        }
    } else {
        more.classList.remove('has-fold');
        if (box !== dropdown) box.innerHTML = '';   // 沒有 #headerFoldItems 時不許清掉整個面板
        box._built = false;
        box._agents = '';
        box._sig = '';
        btns.forEach(b => { if (b.classList.contains('header-folded')) b.classList.remove('header-folded'); });
    }
}

function closeHeaderDropdown() {
    const d = document.getElementById('headerBtnsDropdown');
    if (d) d.classList.remove('open');
}

// ★ idx 2026-09-20：把登入中的會員名稱寫進「更多」鍵與面板頂
// ★ indexPage 2026-09-27：改由後端 /api/member/header 統一驅動（身分 + 額度/已用/剩餘，依用戶分開）
//    - 已登入：會員帳號；未登入：後端頒發的臨時 ID（guest:<uuid>），不再寫死任何稱呼字樣
//    - Token：一律顯示「每月 Token 額度 - 已用 = 剩餘」（admin/無限方案顯示 ∞）
function refreshHeaderMemberName() {
    const btnLabel = document.getElementById('headerMemberName');
    const balLabel = document.getElementById('headerTokenBalance');
    if (!btnLabel && !balLabel) return;
    const num = (n) => (typeof n === 'number' && isFinite(n)) ? n.toLocaleString('en-US') : '0';
    // 多租戶：登入後把 localStorage 覆寫成會員帳號；未登入則帶上後端頒發的臨時 ID
    const applyIdentity = (name) => {
        try {
            if (!name) return;
            const cur = localStorage.getItem('web_user_id') || '';
            if (cur === name) return;
            localStorage.setItem('web_user_id', name);
            localStorage.setItem('mokagi_user_id', name);
            if (typeof userId !== 'undefined') userId = name;
            console.log('[MOK_TENANT] 身分切換為:', name);
            try { syncUnreadFromServer(); syncUiPrefsFromServer(); } catch (e) {}
        } catch (e) {}
    };
    fetch('/api/member/header', { credentials: 'same-origin' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
            if (!d || d.success === false) return;
            const loggedIn = !!d.logged_in;
            const uid = loggedIn ? String(d.username || '') : String(d.temp_id || '');
            if (uid) applyIdentity(uid);
            if (btnLabel) {
                btnLabel.textContent = loggedIn ? (d.display_name || uid || '會員') : '未登入訪客';
                btnLabel.title = (d.plan_label ? d.plan_label + '｜' : '') + (loggedIn ? '' : '臨時 ID：' + uid);
            }
            if (balLabel) {
                const quotaTxt = d.unlimited ? '∞' : num((d.quota != null) ? d.quota : d.monthly_quota);
                // ★ 2026-10-03 indexPage：ADMIN（無限方案）也要顯示用量。
                //   後端 /api/member/header 由「用量接駁」補丁回本月真實已用（需重啟 Web 後生效）；
                //   未生效前退回 /api/token_stats 的累計用量，確保 admin 一定有用量數字可看。
                if (d.unlimited) {
                    const _mkTitle = (tag) => '詞元 用量（' + (d.plan_label || '-') + '｜' + (d.month_key || d.month || '') + '）' + tag + '（額度無上限）' + (loggedIn ? ('｜會員：' + uid) : ('｜未登入（臨時 ID：' + uid + '）'));
                    const _u = (typeof d.used === 'number') ? d.used : 0;
                    if (_u > 0) {
                        balLabel.textContent = '🧮 本月 ' + num(_u);
                        balLabel.title = _mkTitle('本月已用 ' + num(_u));
                    } else {
                        balLabel.textContent = '🧮 ∞';
                        balLabel.title = _mkTitle('本月用量讀取中…');
                        if (loggedIn && uid) {
                            fetch('/api/token_stats?user=' + encodeURIComponent(uid), { credentials: 'same-origin' })
                                .then(r => (r.ok ? r.json() : null))
                                .then(j => {
                                    const tot = (j && typeof j.total_tokens === 'number') ? j.total_tokens : 0;
                                    if (tot > 0) {
                                        balLabel.textContent = '🧮 累計 ' + num(tot);
                                        balLabel.title = _mkTitle('累計用量 ' + num(tot) + '（本月用量請看會員中心）');
                                        try { var _tb = document.getElementById('toolsTokenBalance'); if (_tb) _tb.title = 'token（全期累計 ' + num(tot) + '；本月用量請看會員中心）'; } catch (e2) {}
                                    }
                                })
                                .catch(() => {});
                        }
                    }
                } else {
                    balLabel.textContent = '🧮 ' + num(d.remaining);
                    balLabel.title = '詞元 用量（' + (d.plan_label || '-') + '｜' + (d.month_key || d.month || '') + '）' + (loggedIn ? ('｜會員：' + uid) : ('｜未登入（臨時 ID：' + uid + '）'));
                }
            }
            const tbal=document.getElementById('toolsTokenBalance'); if(tbal){ var _tokq=(d.unlimited?'∞':num((d.quota!=null)?d.quota:d.monthly_quota)); if(d.unlimited){ tbal.title = (d.used>0) ? ('詞元（本月額度 ∞ − 已用 '+num(d.used)+' = 剩餘 ∞）') : 'token（無限方案：額度無上限；用量見上方 🧮）'; } else { var _tokr=num(d.remaining); tbal.title='詞元（本月額度 '+_tokq+' − 已用 '+num(d.used)+' = 剩餘 '+_tokr+'）'; } } const btn = document.getElementById('headerMoreBtn');
            if (btn) btn.title = loggedIn ? ('會員：' + uid + (d.plan_label ? '｜' + d.plan_label : '')) : ('未登入（臨時 ID：' + uid + '）');
        })
        .catch(() => {});
}


// 綁定（main.js 在 <head> 載入，DOM 尚未就緒 → 等 DOMContentLoaded）
document.addEventListener('DOMContentLoaded', function initUnreadFold() {
    // 綁定 未讀 按鈕
    document.getElementById('unreadBtn')?.addEventListener('click', toggleUnreadMark);
    // 綁定「更多（會員）」面板開關；開啟前刷新會員名稱
    document.getElementById('headerMoreBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const d = document.getElementById('headerBtnsDropdown');
        if (d && !d.classList.contains('open')) refreshHeaderMemberName();
        if (d) d.classList.toggle('open');
    });
    refreshHeaderMemberName();
    // ★ 2026-10-08：未讀改存後端 —— 載入時同步一次；回到前景再同步（跨裝置）
    syncUnreadFromServer();
    syncUiPrefsFromServer();
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') { syncUnreadFromServer(); syncUiPrefsFromServer(); }
    });
    // 點擊外部關閉下拉
    document.addEventListener('click', (e) => {
        const d = document.getElementById('headerBtnsDropdown');
        if (d && d.classList.contains('open') && !d.contains(e.target) && e.target.id !== 'headerMoreBtn') {
            d.classList.remove('open');
        }
    });
    // 監聽按鈕顯隱變化，自動重新摺疊
    const wrap = document.getElementById('agentHeaderBtns');
    if (wrap) {
        const obs = new MutationObserver(() => { updateHeaderBtnsLayout(); try { obs.takeRecords(); } catch (e) {} });
        obs.observe(wrap, { childList: true, attributes: true, subtree: true, attributeFilter: ['style', 'class'] });
    }
    window.addEventListener('resize', () => {
        updateHeaderBtnsLayout();
        closeHeaderDropdown();
    });
    // 初次整理
    setTimeout(updateHeaderBtnsLayout, 300);
});

// BatchC item2: collapse overflowing right-panel tool buttons into a more menu
// ★ 2026-10-01 indexPage：統一排程器。面板寬度變化（展開／收合／側欄拖拉）或「面板本來隱藏、
//   之後才顯示」時，都要重算工具列摺疊；用 debounce 避免 ResizeObserver 反覆觸發造成抖動。
var __mokToolsHdrTimer = null;
function __mokScheduleToolsHeaderOverflow(delay){
    if(__mokToolsHdrTimer) clearTimeout(__mokToolsHdrTimer);
    __mokToolsHdrTimer = setTimeout(function(){
        __mokToolsHdrTimer = null;
        try{ updateToolsHeaderOverflow(); }catch(err){}
    }, (typeof delay === "number") ? delay : 60);
}

/* ★ 2026-10-19 mokagi說明：把「⋯ 更多」下拉改成視窗級定位，解決「按鈕沒排在前邊就永遠看不到」。
   原因：下拉原本 position:absolute 掛在 .tools-header 內，只要任何祖先容器
   （#toolsPanel / .tools-panel-float / 手機版 transform 容器）有 overflow 或 transform，
   下拉就會被裁切、只露一小截，裡面的折疊鍵再多也看不到。
   做法：1) 開啟時把 #toolsMoreDropdown 掛到 body（portal），脫離所有祖先裁切；
        2) fixed 定位貼著 ⋯ 鈕，下方空間不足自動往上翻；
        3) 清單 max-height + overflow-y:auto，一定滾得到底；
        4) 頂部 sticky 標題「更多工具（N）」，讓主人知道還有幾個。 */
function __mokPositionToolsMoreDD(){
    var moreBtn = document.getElementById("toolsMoreBtn");
    var moreDD  = document.getElementById("toolsMoreDropdown");
    if(!moreBtn || !moreDD) return;
    if(moreDD.parentElement && moreDD.parentElement !== document.body){
        try{ document.body.appendChild(moreDD); }catch(err){}
    }
    if(!moreDD.classList.contains("open")) return;
    var br = moreBtn.getBoundingClientRect();
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var GAP = 6, PAD = 8;
    var maxH = Math.min(Math.round(vh * 0.7), vh - PAD * 2);
    var width = Math.max(180, Math.min(moreDD.scrollWidth || 220, vw - PAD * 2));
    moreDD.style.width = width + "px";
    moreDD.style.maxHeight = maxH + "px";
    var h = Math.min(moreDD.scrollHeight + 2, maxH);
    var top = br.bottom + GAP;
    if(top + h > vh - PAD){
        var upTop = br.top - GAP - h;
        top = (upTop >= PAD) ? upTop : Math.max(PAD, vh - PAD - h);
    }
    var right = Math.max(PAD, Math.min(vw - PAD - width, vw - br.right));
    moreDD.style.position = "fixed";
    moreDD.style.top = Math.round(top) + "px";
    moreDD.style.right = Math.round(right) + "px";
    moreDD.style.left = "auto";
    moreDD.style.bottom = "auto";
    moreDD.style.zIndex = "100000";
}

function updateToolsHeaderOverflow(){
    var wrap = document.querySelector('.tools-header .tools-header-buttons');
    var moreBtn = document.getElementById('toolsMoreBtn');
    var moreDD = document.getElementById('toolsMoreDropdown');
    if(!wrap || !moreBtn || !moreDD) return;
    var btns = Array.prototype.filter.call(wrap.children, function(el){ if(el.classList.contains("mok-hidden") || el.classList.contains("mok-mh")) return false; return el.tagName === 'BUTTON'; /* indexPage 2026-10-01：機密閘 mok-mh 隱藏鍵不可參與摺疊，否則會被塞進 ⋯ 下拉造成越權露出 */ });
    if(!btns.length) return;
        // ★ 2026-10-01 indexPage：連隱藏鍵（admin-only／mok-hidden）也一起清掉舊的 tools-folded，
    //   否則會員視角會殘留摺疊標記（摺疊數與實際不符，下拉也會殘留）。
    Array.prototype.forEach.call(wrap.querySelectorAll("button.tools-folded"), function(b){ b.classList.remove("tools-folded"); });
    moreBtn.style.display = 'none';
    /* ★ 春 2026-10-02：此處原本無條件 moreDD.classList.remove("open")，只要點開後有任何模組再補跑一次重算（非 admin 會員的身分/權限閘會在點擊後排程重算），⋯ 下拉就會「點開即自動關」。改為只在下方「已無存在必要」的分支才關。 */
        // ★ 2026-10-01 indexPage：舊寫法在「面板還沒排版」時（隱藏／收合／手機未展開）clientWidth=0
    //   就直接 return，不留任何重試；等面板之後顯示出來又沒有事件重算，
    //   會員就會看到一排被裁掉、卻沒有「⋯ 更多」鈕的工具列（＝看不全該顯示的所有鍵）。
    //   現在：先清乾淨，再排一次重試；面板一有寬度就會由 ResizeObserver／重試接手。
    if(!wrap.clientWidth){
        moreBtn.style.display = "none";
        moreDD.classList.remove("open"); /* 春 2026-10-02：面板無寬度（未顯示）時仍應收起下拉 */
        moreDD.innerHTML = "";
        __mokScheduleToolsHeaderOverflow(250);
        return;
    }
    if(wrap.scrollWidth - wrap.clientWidth < 2){ moreDD.classList.remove('open'); moreDD.innerHTML = ''; return; }
    moreBtn.style.display = 'inline-flex';
    var avail = wrap.clientWidth;
    var folded = [];
    for(var i = btns.length - 1; i + 1; i--){
        if(wrap.scrollWidth - avail < 2) break;
        btns[i].classList.add('tools-folded');
        folded.unshift(btns[i]);
    }
    if(!folded.length){ moreBtn.style.display = 'none'; moreDD.classList.remove('open'); moreDD.innerHTML = ''; return; }
    /* ★ 2026-10-19 mokagi說明：重建清單並加 sticky 標題，主人滾到中間也知漏了幾個鍵 */
    moreDD.innerHTML = '';
    var __head = document.createElement('div');
    __head.className = 'tools-more-head';
    __head.textContent = '更多工具（' + folded.length + '）';
    moreDD.appendChild(__head);
    folded.forEach(function(b){
        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'header-dropdown-item';
        item.innerHTML = b.innerHTML;
        item.title = b.title || b.textContent.trim();
        item.addEventListener('click', function(e){
            e.stopPropagation();
            moreDD.classList.remove('open');
            b.click();
        });
        moreDD.appendChild(item);
    });
    moreDD.style.width = '';
    if(moreDD.classList.contains('open')){ try{ __mokPositionToolsMoreDD(); }catch(err){} }
}

document.addEventListener('DOMContentLoaded', function initToolsHeaderFold(){
    var moreBtn = document.getElementById('toolsMoreBtn');
    var moreDD = document.getElementById('toolsMoreDropdown');
    if(moreBtn && moreDD){
        moreBtn.addEventListener('click', function(e){
            e.stopPropagation();
            var __wasOpen = moreDD.classList.contains('open');
            moreDD.classList.toggle('open');
            /* ★ 2026-10-19 mokagi說明：開啟即時計算 fixed 座標（含上下翻轉） */
            if(!__wasOpen){ try{ __mokPositionToolsMoreDD(); }catch(err){} }
        });
    }
    document.addEventListener('click', function(e){
        if(moreDD && moreDD.classList.contains('open') && !moreDD.contains(e.target) && e.target.id !== 'toolsMoreBtn'){
            moreDD.classList.remove('open');
        }
    });
    var wrap = document.querySelector('.tools-header .tools-header-buttons');
    if(wrap){
        var obs = new MutationObserver(function(){ updateToolsHeaderOverflow(); try{ obs.takeRecords(); }catch(err){} });
                obs.observe(wrap, { childList:true, attributes:true, subtree:true, attributeFilter:["style","class"] });
        // ★ 2026-10-01 indexPage：ResizeObserver 才能抓到「面板從 display:none 變成有寬度」這種
        //   不會觸發 window.resize 的情況（會員／手機版展開右側工作區＝這條路）。
        if(window.ResizeObserver){
            try{
                if(!window.__mokToolsHdrRO){
                    window.__mokToolsHdrRO = new ResizeObserver(function(){ __mokScheduleToolsHeaderOverflow(60); });
                    window.__mokToolsHdrRO.observe(wrap);
                }
            }catch(err){}
        }
    }
    var tt = null;
    window.addEventListener('resize', function(){ clearTimeout(tt); tt = setTimeout(updateToolsHeaderOverflow, 120); });
    /* ★ 2026-10-19 mokagi說明：頁面／面板滾動時，展開中的下拉跟著 ⋯ 鈕走，不會飄出畫面 */
    window.addEventListener('scroll', function(){
        if(moreDD && moreDD.classList.contains('open')){ try{ __mokPositionToolsMoreDD(); }catch(err){} }
    }, true);
    setTimeout(updateToolsHeaderOverflow, 400);
});
// 由於頁面加載時可能 init 已執行，但按鈕可能還未添加，所以使用 DOMContentLoaded 確保。
// 但 init 在腳本中直接執行，所以需在 init 之後執行此綁定，但可用 setTimeout 保證。
setTimeout(function() {
    const btn = document.getElementById('showPendingBtn');
    if (btn) btn.addEventListener('click', showPendingList);
}, 100);

// ===== 第二組浮動工具面板 =====
let currentTool2 = "room";
let panel2Active = false;

function renderForPanel2(fn) {
    const orig = document.getElementById;
    document.getElementById = function(id) {
        if (id === "toolsContent") return orig.call(document, "toolsContent2");
        if (id === "toolsContent2") return orig.call(document, "toolsContent2");
        return orig.call(document, id);
    };
    try { fn(); } finally { document.getElementById = orig; }
}

function switchTool2(tool) {
    if (window.MOK_LOGGED_IN !== true) { return; }
    currentTool2 = tool;
    const header = document.querySelector("#toolsPanel2 .tools-header-buttons");
    if (header) {
        header.querySelectorAll("button[data-tool]").forEach(function(b) {
            b.classList.toggle("active", b.dataset.tool === tool);
        });
    }
    if (tool === "files") renderForPanel2(renderFilesContent);
    else if (tool === "ascii") renderForPanel2(renderAsciiContent);
    else if (tool === "settings") renderForPanel2(renderSettingsContent);
    else if (tool === "monitor") renderForPanel2(renderMonitorContent);
    else if (tool === "game") renderForPanel2(rendergame);
    else if (tool === "tokenstats") renderForPanel2(renderTokenStats);
    else if (tool === "billing") renderForPanel2(renderTokenStats);
    else if (tool === "tools") renderForPanel2(renderToolsContent);
    else if (tool === "logs") renderForPanel2(renderLogsContent);
    else if (tool === "search") renderForPanel2(renderSearchContent);
    else if (tool === "novnc") renderForPanel2(renderNovncContent);
    else if (tool === "moneymaker") document.getElementById("toolsContent2").innerHTML = '<iframe src="/report/賺錢王/index.html" style="width:100%; height:100%; border:none; border-radius:8px;"></iframe>';
    else if (tool === "eml") renderForPanel2(renderEmlContent);
    else if (tool === "ml3") renderForPanel2(renderMl3Content);
    else if (tool === "gpu") renderForPanel2(renderGpuContent);
    else if (tool === "進化") renderForPanel2(renderEvo);
    else if (tool === "admin") renderForPanel2(renderAdminContent);
    else if (tool === "room") renderForPanel2(renderRoomContent);
}

(function() {
    function initPanel2() {
        var openBtn = document.getElementById("openToolsPanel2");
        var closeBtn = document.getElementById("closeToolsPanel2");
        var panel2 = document.getElementById("toolsPanel2");
        if (openBtn && panel2) {
            openBtn.addEventListener("click", function() {
                if (window.MOK_LOGGED_IN !== true) { return; }
                panel2.style.display = "flex";
                panel2Active = true;
                openBtn.style.color = "#f48771";
                switchTool2(currentTool2);
            });
        }
        if (closeBtn && panel2) {
            closeBtn.addEventListener("click", function() {
                panel2.style.display = "none";
                panel2Active = false;
                var ob = document.getElementById("openToolsPanel2");
                if (ob) ob.style.color = "#4ec9b0";
            });
        }
        if (panel2) {
            var hdrBtns = panel2.querySelector(".tools-header-buttons");
            if (hdrBtns) {
                hdrBtns.addEventListener("click", function(e) {
                    var btn = e.target.closest("button");
                    if (btn && btn.dataset.tool) switchTool2(btn.dataset.tool);
                });
            }
        }
    }

    var dragging = false, startX, startY, startLeft, startTop;
    function initDrag2() {
        var panel = document.getElementById("toolsPanel2");
        var handle = document.getElementById("toolsPanel2DragHandle");
        if (!panel || !handle) return;
        handle.addEventListener("mousedown", function(e) {
            if (e.target.tagName === "BUTTON") return;
            dragging = true;
            startX = e.clientX; startY = e.clientY;
            startLeft = panel.offsetLeft; startTop = panel.offsetTop;
            panel.style.transition = "none";
            document.body.style.userSelect = "none";
            e.preventDefault();
        });
        document.addEventListener("mousemove", function(e) {
            if (!dragging) return;
            var panel = document.getElementById("toolsPanel2");
            if (!panel) return;
            panel.style.left = (startLeft + e.clientX - startX) + "px";
            panel.style.top = (startTop + e.clientY - startY) + "px";
        });
        document.addEventListener("mouseup", function() {
            if (dragging) { dragging = false; document.body.style.userSelect = ""; }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function() { initPanel2(); setTimeout(initDrag2, 300); });
    } else {
        initPanel2(); setTimeout(initDrag2, 300);
    }
})();

// ===== 筆記浮動面板（右下） =====
(function() {
    function initNotebookPanel() {
        var openBtn = document.getElementById("notebookBtn");
        var closeBtn = document.getElementById("closeNotebookPanel");
        var panel = document.getElementById("notebookPanel");
        if (openBtn && panel) {
            openBtn.addEventListener("click", function() {
                var isOpen = panel.style.display === "flex";
                panel.style.display = isOpen ? "none" : "flex";
                openBtn.style.color = isOpen ? "#4ec9b0" : "#f48771";
            });
        }
        if (closeBtn && panel) {
            closeBtn.addEventListener("click", function() {
                panel.style.display = "none";
                if (openBtn) openBtn.style.color = "#4ec9b0";
            });
        }
    }
    var nbDragging = false, nbStartX, nbStartY, nbStartLeft, nbStartTop;
    function initNotebookDrag() {
        var panel = document.getElementById("notebookPanel");
        var handle = document.getElementById("notebookPanelDragHandle");
        if (!panel || !handle) return;
        handle.addEventListener("mousedown", function(e) {
            if (e.target.tagName === "BUTTON") return;
            nbDragging = true;
            var rect = panel.getBoundingClientRect();
            nbStartX = e.clientX; nbStartY = e.clientY;
            nbStartLeft = rect.left; nbStartTop = rect.top;
            panel.style.left = nbStartLeft + "px";
            panel.style.top = nbStartTop + "px";
            panel.style.right = "auto";
            panel.style.bottom = "auto";
            panel.style.transition = "none";
            document.body.style.userSelect = "none";
            e.preventDefault();
        });
        document.addEventListener("mousemove", function(e) {
            if (!nbDragging) return;
            var panel = document.getElementById("notebookPanel");
            if (!panel) return;
            panel.style.left = (nbStartLeft + e.clientX - nbStartX) + "px";
            panel.style.top = (nbStartTop + e.clientY - nbStartY) + "px";
        });
        document.addEventListener("mouseup", function() {
            if (nbDragging) { nbDragging = false; document.body.style.userSelect = ""; }
        });
    }
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function() { initNotebookPanel(); setTimeout(initNotebookDrag, 300); });
    } else {
        initNotebookPanel(); setTimeout(initNotebookDrag, 300);
    }
})();

/* ===== 樣式8：手勢隱藏 + 浮動鍵（沉浸式）by indexPage ===== */
(function(){
    function initFloatInput(){
        var chatEl = document.getElementById("chatMessages");
        if (!chatEl) return;
        var btn = document.createElement("button");
        btn.id = "floatInputBtn";
        btn.title = "開啟輸入";
        btn.setAttribute("aria-label", "開啟輸入");
        btn.textContent = "⌨️";
        (document.querySelector(".chat-main") || document.body).appendChild(btn);
        var input = document.getElementById("chatInput");
        var lastY = chatEl.scrollTop;
        var ticking = false;
        function onScroll(){
            var y = chatEl.scrollTop;
            var maxScroll = chatEl.scrollHeight - chatEl.clientHeight;
            var nearBottom = (maxScroll - y) < 200;
            var down = y > lastY + 30;
            var up = y < lastY - 30;
            var typing = input && (document.activeElement === input || input.value.trim().length > 0);
            if (nearBottom) {
                document.body.classList.remove("scrolling");
            } else if (down && y > 60 && !typing) {
                document.body.classList.add("scrolling");
            } else if (up) {
                document.body.classList.remove("scrolling");
            }
            lastY = y;
            ticking = false;
        }
        chatEl.addEventListener("scroll", function(){
            if (!ticking) { window.requestAnimationFrame(onScroll); ticking = true; }
        }, { passive: true });
        btn.addEventListener("click", function(){
            document.body.classList.remove("scrolling");
            if (chatEl) chatEl.scrollTop = chatEl.scrollHeight;
        });
    }
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initFloatInput);
    } else {
        initFloatInput();
    }
})();





// ===== 🏠 房間：侍女 ~/.mok/agent/<agent>；會員 ~/.mok/user/<會員> 的文件樹 =====
async function renderRoomContent() {
    let agent = (typeof currentAgent !== 'undefined' && currentAgent) ? currentAgent : '';
    // ★ 2026-09-30 indexPage：房間歸屬一律向後端問身分，不信任前端快取
    //   （舊寫法用 window.MOK_IS_ADMIN 這個「非同步才落地」的旗標，時序一歪就會把 admin
    //    誤判成會員，房間被指向 ~/.mok/agent/<自己的帳號>（不存在）→ 一片空白看不到）
    //   admin → 跟隨「當前對話侍女」；會員 → 一律自己同名的房間（a01 → .mok/user/a01）
    try {
        const _r0 = await fetch('/api/whoami', { credentials: 'same-origin', cache: 'no-store' });
        const _d0 = await _r0.json();
        if (_d0 && typeof _d0 === 'object') {
            window.MOK_IS_ADMIN = !!_d0.is_admin;
            if (!_d0.is_admin) {
                const _me = (_d0.logged_in && _d0.username) ? String(_d0.username) : '';
                if (_me) agent = _me;
            }
        }
    } catch (e) { /* 取不到身分時：維持跟隨當前侍女 */ }
    const container = document.getElementById('toolsContent');
    if (!container) return;
    container.innerHTML = '';

    const outer = document.createElement('div');
    outer.style.cssText = 'height:100%;display:flex;flex-direction:column;overflow:hidden;';

    const head = document.createElement('div');
    head.style.cssText = 'padding:5px 10px;background:#252526;border-bottom:1px solid #3e3e42;font-size:0.8rem;color:#ffd479;display:flex;align-items:center;gap:6px;flex-shrink:0;';
    head.textContent = agent ? ('🏠 ' + agent + ' 的房間') : '🏠 房間';

    const wrap = document.createElement('div');
    wrap.style.cssText = 'flex:0 0 46%;min-height:70px;overflow:auto;padding:6px 4px;border-bottom:1px solid #3e3e42;';
    const rootEl = document.createElement('div');
    wrap.appendChild(rootEl);

    // ---- 文件樹與檢視區之間的拖曳分隔線（可拖曳調整高度）----
    const edHandle = document.createElement('div');
    edHandle.id = 'room-resize-handle';
    edHandle.style.cssText = 'flex-shrink:0;height:8px;cursor:row-resize;display:none;background:#333338;border-top:1px solid #4a4a50;border-bottom:1px solid #252526;box-shadow:0 0 3px rgba(0,0,0,.4);touch-action:none;';
    edHandle.title = '⇕ 拖曳調整 文件樹／檢視區 高度';
    edHandle.addEventListener('mouseenter', function () { edHandle.style.background = '#4ec9b0'; });
    edHandle.addEventListener('mouseleave', function () { edHandle.style.background = '#2f2f33'; });
    let roomDrag = null;
    function roomDragMove(e) {
        if (!roomDrag) return;
        const y = (e.touches && e.touches.length) ? e.touches[0].clientY : e.clientY;
        const dh = y - roomDrag.startY;
        const ch = container.clientHeight || 400;
        const minH = 70;
        const maxH = Math.max(minH + 40, ch - 80);
        let h = Math.round(roomDrag.startH + dh);
        if (h < minH) h = minH;
        if (h > maxH) h = maxH;
        wrap.style.flex = '0 0 auto';
        wrap.style.height = h + 'px';
    }
    function roomDragEnd() {
        if (!roomDrag) return;
        roomDrag = null;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        document.removeEventListener('mousemove', roomDragMove);
        document.removeEventListener('mouseup', roomDragEnd);
        document.removeEventListener('touchmove', roomDragMove);
        document.removeEventListener('touchend', roomDragEnd);
        document.removeEventListener('touchcancel', roomDragEnd);
    }
    edHandle.addEventListener('mousedown', function (e) {
        e.preventDefault();
        roomDrag = { startY: e.clientY, startH: wrap.offsetHeight };
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'row-resize';
        document.addEventListener('mousemove', roomDragMove);
        document.addEventListener('mouseup', roomDragEnd);
    });
    edHandle.addEventListener('touchstart', function (e) {
        e.preventDefault();
        const t = e.touches[0];
        roomDrag = { startY: t.clientY, startH: wrap.offsetHeight };
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'row-resize';
        document.addEventListener('touchmove', roomDragMove, { passive: false });
        document.addEventListener('touchend', roomDragEnd);
        document.addEventListener('touchcancel', roomDragEnd);
    });

    // ---- 文件樹下方的 editor-area（看文件，機制同主機文件樹）----
    const edWrap = document.createElement('div');
    edWrap.id = 'editor-area';
    edWrap.style.cssText = 'flex:1;min-height:0;display:none;flex-direction:column;overflow:hidden;';
    const edBar = document.createElement('div');
    edBar.style.cssText = 'flex-shrink:0;display:flex;align-items:center;gap:6px;padding:3px 8px;background:#252526;border-bottom:1px solid #3e3e42;font-size:0.75rem;';
    const edName = document.createElement('span');
    edName.style.cssText = 'color:#ffd479;font-weight:bold;flex-shrink:0;';
    const edRel = document.createElement('span');
    edRel.style.cssText = 'color:#888;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;';
    const edEdit = document.createElement('button');
    edEdit.textContent = '✏️ 編輯';
    edEdit.style.cssText = 'flex-shrink:0;display:none;background:#2d5b8a;color:#fff;border:none;border-radius:10px;padding:1px 10px;cursor:pointer;font-size:0.72rem;';
    edEdit.title = '編輯此檔案（修改後可回存）';
    const edSave = document.createElement('button');
    edSave.textContent = '💾 儲存';
    edSave.style.cssText = 'flex-shrink:0;display:none;background:#2f9e44;color:#fff;border:none;border-radius:10px;padding:1px 10px;cursor:pointer;font-size:0.72rem;';
    edSave.title = '將修改寫回房間檔案';
    const edStatus = document.createElement('span');
    edStatus.style.cssText = 'color:#888;font-size:0.7rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;';
    const edClose = document.createElement('button');
    edClose.textContent = '✖';
    edClose.style.cssText = 'flex-shrink:0;background:none;border:none;color:#888;cursor:pointer;font-size:0.85rem;';
    edClose.title = '關閉';
    edBar.appendChild(edName); edBar.appendChild(edRel); edBar.appendChild(edStatus);
    const edSpacer = document.createElement('span'); edSpacer.style.cssText = 'flex:1;'; edBar.appendChild(edSpacer);
    edBar.appendChild(edEdit); edBar.appendChild(edSave); edBar.appendChild(edClose);
    const edBody = document.createElement('div');
    edBody.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:8px;background:#1e1e1e;';
    edWrap.appendChild(edBar); edWrap.appendChild(edBody);

    // ---- 房間檢視區的「✏️ 編輯＋💾 儲存」狀態（可回存修改，同主機文件樹）----
    let curRoomPath = '';
    let curRoomRel = '';
    let curRoomText = '';
    let curRoomEditing = false;
    let curRoomBinary = false;   // 圖片/影片/音訊/過大檔 → 不提供文字編輯

    function roomRenderText(txt) {
        edBody.innerHTML = '';
        edBody.style.padding = '8px';
        edBody.style.display = '';
        edBody.style.flexDirection = '';
        // idx|2026-11-21 14:55(HK)|工作區預覽修復：.md 改用 renderMarkdownSafe 出格式，不再一律顯示原文
        if (/\.(md|markdown)$/i.test(curRoomRel || '') && typeof renderMarkdownSafe === 'function') {
            const mdBox = document.createElement('div');
            mdBox.className = 'mok-md-view';
            mdBox.innerHTML = renderMarkdownSafe(txt);
            edBody.appendChild(mdBox);
            return;
        }
        const pre = document.createElement('pre');
        pre.style.cssText = 'margin:0;white-space:pre-wrap;word-break:break-word;font-family:Consolas,Menlo,monospace;font-size:0.8rem;line-height:1.5;color:#d4d4d4;';
        pre.textContent = txt;
        edBody.appendChild(pre);
    }
    function roomShowPreview() {
        roomRenderText(curRoomText);
        edEdit.textContent = '✏️ 編輯';
        edEdit.title = '編輯此檔案（修改後可回存）';
        edSave.style.display = 'none';
        edStatus.textContent = '';
        edStatus.style.color = '#888';
        curRoomEditing = false;
    }
    function roomEnterEdit() {
        if (!curRoomPath || curRoomBinary) return;
        const ta = document.createElement('textarea');
        ta.style.cssText = 'flex:1;width:100%;min-height:0;resize:none;box-sizing:border-box;background:#1e1e1e;color:#d4d4d4;border:none;outline:none;font-family:Consolas,Menlo,monospace;font-size:0.8rem;line-height:1.5;padding:8px;white-space:pre;tab-size:4;';
        ta.value = curRoomText;
        ta.addEventListener('keydown', function (ev) {
            if ((ev.ctrlKey || ev.metaKey) && (ev.key === 's' || ev.key === 'S')) {
                ev.preventDefault();
                roomSaveFile();
            }
        });
        edBody.innerHTML = '';
        edBody.style.padding = '0';
        edBody.style.display = 'flex';
        edBody.style.flexDirection = 'column';
        edBody.appendChild(ta);
        ta.focus();
        curRoomEditing = true;
        edEdit.textContent = '👁 預覽';
        edEdit.title = '結束編輯，回到唯讀預覽';
        edSave.style.display = 'inline-block';
        edStatus.textContent = '✏️ 編輯中… 可 Ctrl+S 快速儲存';
        edStatus.style.color = '#ffd479';
    }
    function roomExitEdit() {
        if (!curRoomPath || curRoomBinary) return;
        roomShowPreview();
    }
    async function roomSaveFile() {
        if (!curRoomPath || !curRoomEditing) return;
        const ta = edBody.querySelector('textarea');
        if (!ta) return;
        const newText = ta.value;
        // 2026-10-08 凜：房間存檔前端 JSON 防呆 — 壞 JSON 直接提示、不送出請求
        const _roomJsonErr = mokValidateJsonForSave(curRoomPath, newText);
        if (_roomJsonErr) {
            edStatus.textContent = '❌ JSON 格式錯誤，未儲存：' + _roomJsonErr;
            edStatus.style.color = '#ff6b6b';
            return;
        }
        edStatus.textContent = '⏳ 儲存中…';
        edStatus.style.color = '#ffd479';
        try {
            const { res, data } = await mokSaveFileRequest(curRoomPath, newText);
            if (data.status !== 'ok') throw new Error(data.error || ('HTTP ' + res.status));
            curRoomText = newText;
            roomShowPreview();
            edStatus.textContent = '✅ 已儲存 → ' + curRoomRel;
            edStatus.style.color = '#69db7c';
            setTimeout(function () {
                if (edStatus.textContent.indexOf('已儲存') === 0) { edStatus.textContent = ''; edStatus.style.color = '#888'; }
            }, 2500);
        } catch (err) {
            edStatus.textContent = '❌ 儲存失敗：' + (err.message || err);
            edStatus.style.color = '#ff6b6b';
        }
    }
    edEdit.addEventListener('click', function () { if (curRoomEditing) roomExitEdit(); else roomEnterEdit(); });
    edSave.addEventListener('click', roomSaveFile);

    outer.appendChild(head);
    outer.appendChild(wrap);
    outer.appendChild(edHandle);
    outer.appendChild(edWrap);
    container.appendChild(outer);

    edClose.addEventListener('click', function () {
        roomShowEmptyHint();
    });

    function roomShowEmptyHint() {
        curRoomPath = ''; curRoomRel = ''; curRoomText = ''; curRoomEditing = false; curRoomBinary = false;
        edName.textContent = '檢視區';
        edRel.textContent = '';
        edEdit.style.display = 'none';
        edSave.style.display = 'none';
        edStatus.textContent = '';
        edStatus.style.color = '#888';
        edBody.innerHTML = '<div style="color:#888;text-align:center;font-size:0.82rem;line-height:2;padding:26px 14px;">⬆️ 點選上方文件樹的檔案<br>即可在此檢視內容、✏️ 編輯並 💾 回存</div>';
        edBody.style.padding = '8px';
    }

    // 樹(上) ⇕ 檢視區(下)：選中 agent 後版面恆常顯示，分隔條隨時可拖曳調整高度
    if (agent) {
        edHandle.style.display = 'block';
        edWrap.style.display = 'flex';
        roomShowEmptyHint();
    } else {
        wrap.style.flex = '1 1 auto';
    }

    // 開啟房間檔案：依檔案類型分流預覽；全部按需載入（只有點擊時才發請求，不拖慢整個頁面）
    // idx|2026-11-21 14:55(HK)|工作區預覽修復：圖片失敗不再靜靜空白（顯示真實 HTTP 狀態）、PDF 內嵌原生檢視、
    //     .md 走 renderMarkdownSafe、Office 檔老實講不支援並提供下載、房間根目錄不符時自動試另一邊
    const _pvKB = function (n) {
        n = Number(n) || 0;
        return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
    };
    const _pvHint = function (st) {
        if (st === 403) return '403 無權限 → 路徑不在可讀白名單，或此房間不屬於你';
        if (st === 404) return '404 找不到 → 路徑與實際檔名不符（資料夾搬過／大小寫不同）';
        if (st === 0) return '請求未能送出（瀏覽器層／被攔截）';
        return st + ' → 伺服器拒絕';
    };
    const _pvErr = function (title, lines) {
        edBody.innerHTML = '';
        const box = document.createElement('div');
        box.style.cssText = 'padding:10px;font-size:0.78rem;line-height:1.75;word-break:break-all;color:#c9c9c9;';
        const h = document.createElement('div');
        h.textContent = '⚠️ ' + title;
        h.style.cssText = 'color:#ff9b9b;font-weight:600;margin-bottom:6px;';
        box.appendChild(h);
        (lines || []).forEach(function (t) {
            const d = document.createElement('div');
            d.textContent = t;
            box.appendChild(d);
        });
        edBody.appendChild(box);
    };
    const _pvProbe = async function (url, wantBody) {
        try {
            const opt = { credentials: 'same-origin', cache: 'no-store' };
            if (!wantBody) opt.headers = { Range: 'bytes=0-0' };
            const r = await fetch(url, opt);
            if (!wantBody && r.body) { try { r.body.cancel(); } catch (e) {} }
            if (!r.ok) return { ok: false, status: r.status };
            return { ok: true, status: r.status, ct: r.headers.get('content-type') || '', blob: wantBody ? await r.blob() : null };
        } catch (e) {
            return { ok: false, status: 0, err: String(e) };
        }
    };

    window._roomOpenFile = async function (node) {
        const rel = node.rel || node.name;
        const bMain = '.mok/' + (window._roomBase || 'agent') + '/' + agent + '/';
        const bAlt = '.mok/' + ((window._roomBase === 'user') ? 'agent' : 'user') + '/' + agent + '/';
        const cands = [bMain + rel];
        if (window.MOK_IS_ADMIN && bAlt !== bMain) cands.push(bAlt + rel);
        const rawOf = function (p) { return '/api/raw/' + encodeURIComponent(p); };
        const ext = (String(node.name).split('.').pop() || '').toLowerCase();
        const IMG = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif'];
        const VID = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'm4v'];
        const AUD = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'oga', 'weba'];
        const DOC = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub'];
        const kind = IMG.indexOf(ext) >= 0 ? 'image'
            : ext === 'pdf' ? 'pdf'
            : VID.indexOf(ext) >= 0 ? 'video'
            : AUD.indexOf(ext) >= 0 ? 'audio'
            : DOC.indexOf(ext) >= 0 ? 'doc' : 'text';

        edName.textContent = node.name;
        edRel.textContent = '📄 ' + rel;
        edBody.innerHTML = '';
        curRoomPath = bMain + rel;
        curRoomRel = rel;
        curRoomBinary = true;
        curRoomEditing = false;
        edEdit.style.display = 'none';
        edSave.style.display = 'none';
        edStatus.textContent = '';
        edStatus.style.color = '#888';

        const fails = [];
        const openBottom = function () { edWrap.style.display = 'flex'; edHandle.style.display = 'block'; };

        try {
            // ---- 圖片／PDF：先試候選路徑，載到才顯示；失敗逐條列出原因 ----
            if (kind === 'image' || kind === 'pdf') {
                for (let i = 0; i < cands.length; i++) {
                    const u = rawOf(cands[i]);
                    const res = await _pvProbe(u, kind === 'image');
                    if (!res.ok) { fails.push(cands[i] + '  ' + _pvHint(res.status)); continue; }
                    if (kind === 'image') {
                        const objUrl = URL.createObjectURL(res.blob);
                        const img = document.createElement('img');
                        img.style.cssText = 'display:block;max-width:100%;max-height:100%;margin:0 auto;object-fit:contain;';
                        img.addEventListener('load', function () { try { URL.revokeObjectURL(objUrl); } catch (e) {} });
                        img.addEventListener('error', function () {
                            try { URL.revokeObjectURL(objUrl); } catch (e) {}
                            _pvErr('圖片解碼失敗（可能損毀，或不是真正的 .' + ext + '）', ['檔案：' + rel, '大小：' + _pvKB(res.blob.size)]);
                        });
                        img.src = objUrl;
                        edBody.appendChild(img);
                        edStatus.textContent = _pvKB(res.blob.size);
                    } else {
                        const fr = document.createElement('iframe');
                        fr.src = u;
                        fr.loading = 'lazy';
                        fr.style.cssText = 'width:100%;height:100%;min-height:360px;border:0;background:#fff;border-radius:4px;';
                        edBody.appendChild(fr);
                    }
                    openBottom();
                    return;
                }
                _pvErr('這個檔案載不到', fails);
                openBottom();
                return;
            }

            // ---- 影片／音訊：直接串流，不先下載整檔 ----
            if (kind === 'video' || kind === 'audio') {
                if (kind === 'video') {
                    const v = document.createElement('video');
                    v.controls = true;
                    v.style.cssText = 'display:block;max-width:100%;max-height:100%;margin:0 auto;';
                    v.addEventListener('error', function () { _pvErr('影片無法播放（格式不支援或檔案損毀）', ['檔案：' + rel]); });
                    v.src = rawOf(cands[0]);
                    edBody.appendChild(v);
                } else {
                    const a = document.createElement('audio');
                    a.controls = true;
                    a.style.cssText = 'display:block;width:100%;';
                    a.addEventListener('error', function () { _pvErr('音訊無法播放（格式不支援或檔案損毀）', ['檔案：' + rel]); });
                    a.src = rawOf(cands[0]);
                    edBody.appendChild(a);
                }
                openBottom();
                return;
            }

            // ---- Office 檔：伺服器無轉檔器，老實講 + 給下載 ----
            if (kind === 'doc') {
                const d = document.createElement('div');
                d.style.cssText = 'padding:12px;font-size:0.8rem;line-height:1.9;color:#c9c9c9;';
                const t1 = document.createElement('div');
                t1.textContent = '📄 ' + rel;
                t1.style.cssText = 'color:#d8dee9;margin-bottom:6px;word-break:break-all;';
                const t2 = document.createElement('div');
                t2.textContent = '此格式（.' + ext + '）暫不支援內嵌預覽，可下載後開啟。';
                const a = document.createElement('a');
                a.href = rawOf(cands[0]);
                a.setAttribute('download', node.name);
                a.textContent = '⬇️ 下載檔案';
                a.style.cssText = 'display:inline-block;margin-top:8px;color:#4ec9b0;text-decoration:none;';
                d.appendChild(t1); d.appendChild(t2); d.appendChild(a);
                edBody.appendChild(d);
                openBottom();
                return;
            }

            // ---- 文字類：走 /api/file；.md 交給 roomRenderText 出格式 ----
            for (let i = 0; i < cands.length; i++) {
                const res = await _pvProbe('/api/file/' + encodeURIComponent(cands[i]), true);
                if (!res.ok) { fails.push(cands[i] + '  ' + _pvHint(res.status)); continue; }
                let data = null;
                try { data = JSON.parse(await res.blob.text()); } catch (e) { data = null; }
                if (!data || typeof data.content !== 'string') {
                    fails.push(cands[i] + '  ' + ((data && data.error) ? data.error : '回傳內容不是文字'));
                    continue;
                }
                const fullTxt = data.content;
                curRoomPath = cands[i];
                curRoomText = fullTxt;
                if (fullTxt.length > 500000) {
                    curRoomBinary = true;
                    edEdit.style.display = 'none';
                    edSave.style.display = 'none';
                    edStatus.textContent = '⚠️ 檔案過大（>50萬字元），僅供預覽，不開放編輯';
                    edStatus.style.color = '#ffd479';
                    roomRenderText(fullTxt.slice(0, 500000) + '\n…（檔案過大，僅顯示前 50 萬字元，不開放編輯）');
                } else {
                    curRoomBinary = false;
                    edEdit.style.display = 'inline-block';
                    edSave.style.display = 'none';
                    roomShowPreview();
                }
                openBottom();
                return;
            }
            _pvErr('這個檔案讀不到', fails);
            openBottom();
        } catch (err) {
            _pvErr('預覽時發生錯誤', [String(err && err.message ? err.message : err)]);
            openBottom();
        }
    };

    if (!agent) {
        rootEl.innerHTML = '<div style="color:#999;padding:8px;">尚未選擇任何侍女，請先在左側點選一位。</div>';
        return;
    }
    try {
        const res = await fetch('/api/room_tree?agent=' + encodeURIComponent(agent), { cache: 'no-store' });
        const data = await res.json();
        // 2026-09-30：會員房間在 ~/.mok/user/，侍女在 ~/.mok/agent/（以後端回傳的 base 為準）
        window._roomBase = (data && data.base) ? data.base : (window.MOK_IS_ADMIN ? 'agent' : 'user');
        if (!data || !Array.isArray(data.tree)) {
            rootEl.innerHTML = '<div style="color:#f88;padding:8px;">讀取失敗：' + ((data && data.error) || res.status) + '</div>';
            return;
        }
        if (!data.tree.length) {
            rootEl.innerHTML = '<div style="color:#999;padding:8px;">（這個房間是空的）</div>';
            return;
        }
        const ul = document.createElement('ul');
        ul.style.cssText = 'list-style:none;margin:0;padding:0;';
        rootEl.appendChild(ul);
        data.tree.forEach(function (node) { addRoomNode(node, agent, ul, 0); });
    } catch (err) {
        rootEl.innerHTML = '<div style="color:#f88;padding:8px;">載入失敗：' + err + '</div>';
    }
}

function addRoomNode(node, agent, parentUl, depth) {
    const li = document.createElement('li');
    li.style.cssText = 'margin:0;padding:0;';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:3px;padding:1px 4px;border-radius:4px;cursor:pointer;white-space:nowrap;';
    row.title = node.is_dir ? ('📁 ' + node.rel + '/') : ('📄 ' + node.rel);

    const pad = document.createElement('span');
    pad.style.cssText = 'display:inline-block;width:' + (depth * 14) + 'px;flex-shrink:0;';
    row.appendChild(pad);

    if (node.is_dir) {
        const arrow = document.createElement('span');
        arrow.textContent = '▸';
        arrow.style.cssText = 'width:13px;flex-shrink:0;color:#888;';
        const ic = document.createElement('span'); ic.textContent = '📁';
        const nm = document.createElement('span');
        nm.textContent = node.name;
        nm.style.cssText = 'color:#d8dee9;';
        row.appendChild(arrow); row.appendChild(ic); row.appendChild(nm);

        const childUl = document.createElement('ul');
        childUl.style.cssText = 'list-style:none;margin:0;padding:0;display:none;';
        li.appendChild(row); li.appendChild(childUl);

        row.addEventListener('click', async function (e) {
            e.stopPropagation();
            if (childUl.style.display === 'none') {
                childUl.style.display = '';
                arrow.textContent = '▾';
                if (!childUl.dataset.loaded && !childUl.dataset.loading) {
                    childUl.dataset.loading = '1';
                    try {
                        const res = await fetch('/api/room_tree?agent=' + encodeURIComponent(agent) + '&path=' + encodeURIComponent(node.rel), { cache: 'no-store' });
                        const data = await res.json();
                        (data && Array.isArray(data.tree) ? data.tree : []).forEach(function (c) { addRoomNode(c, agent, childUl, depth + 1); });
                        childUl.dataset.loaded = '1';
                    } catch (err) {
                        const li2 = document.createElement('li');
                        li2.textContent = '讀取失敗';
                        li2.style.cssText = 'color:#f88;padding-left:' + ((depth + 1) * 14 + 20) + 'px;';
                        childUl.appendChild(li2);
                    } finally {
                        delete childUl.dataset.loading;
                    }
                }
            } else {
                childUl.style.display = 'none';
                arrow.textContent = '▸';
            }
        });
    } else {
        const sp = document.createElement('span');
        sp.style.cssText = 'width:13px;flex-shrink:0;';
        const ic = document.createElement('span'); ic.textContent = '📄';
        const nm = document.createElement('span');
        nm.textContent = node.name;
        nm.style.cssText = 'color:#9cdcfe;';
        row.appendChild(sp); row.appendChild(ic); row.appendChild(nm);
        row.addEventListener('click', function (e) { e.stopPropagation(); if (window._roomOpenFile) window._roomOpenFile(node); });
        li.appendChild(row);
    }
    parentUl.appendChild(li);
}


/* ===== MOKAGI perf mode: auto-throttle for multi-agent parallel / background tab ===== */

(function () {
    if (window.mokPerf) return;
    var _manual = null;
    function _countRunning() {
        var a = document.querySelectorAll('.agent-item.running').length;
        var b = document.querySelectorAll('.working-indicator').length;
        return Math.max(a, b);
    }
    function _apply() {
        var n = _countRunning();
        var lite = (_manual === '1') ? true : (_manual === '0') ? false : (n >= 2);
        if (document.body) document.body.classList.toggle('perf-lite', !!lite);
    }

    function _pauseAll(p) {
        try {
            var anims = (document.getAnimations ? document.getAnimations() : []) || [];
            for (var i = 0; i < anims.length; i++) {
                try { p ? anims[i].pause() : anims[i].play(); } catch (e) {}
            }
        } catch (e) {}
    }

    function _onVis() {
        var hidden = !!document.hidden;
        if (document.body) document.body.classList.toggle('tab-hidden', hidden);
        _pauseAll(hidden);
    }

    window.mokPerf = {
        update: _apply,
        status: function () {
            return { lite: !!(document.body && document.body.classList.contains('perf-lite')), running: _countRunning() };
        },
        set: function (mode) {
            _manual = (mode === 1 || mode === '1') ? '1' : (mode === 0 || mode === '0') ? '0' : null;
            try { localStorage.setItem('mok_perf_lite', _manual === null ? '' : _manual); } catch (e) {}
            _apply();
            return this.status();
        }
    };

    var _t = null;
    function _debounced() { if (_t) clearTimeout(_t); _t = setTimeout(_apply, 250); }

    function _start() {
        _apply();
        _onVis();
        try {
            var target = document.getElementById('agentList') || document.body;
            if (target && window.MutationObserver) {
                new MutationObserver(_debounced).observe(target, { subtree: true, attributes: true, attributeFilter: ['class'] });
            }
        } catch (e) {}
        setInterval(_apply, 3000);
        document.addEventListener('visibilitychange', _onVis);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _start);
    else _start();
})();


/* ===== 會員浮動面板：由「更多」面板內的「會籍」鍵開啟 · idx 2026-09-20 05:30 (HK) ===== */
(function () {
    var frameLoaded = false;

    // ★ 2026-10-03 indexPage：admin（無限方案）會員中心「本月已用」在後端補丁重啟前仍為 0；
    //   這裡在前端即時補上真實用量（本月優先，後端未生效前退回累計），重啟後數值自動一致。
    function _patchAdminUsage(frame) {
        try {
            var doc = frame && frame.contentDocument;
            if (!doc) return;
            var fmt = function (n) { return (typeof n === 'number' && isFinite(n)) ? n.toLocaleString('en-US') : '0'; };
            var set = function (used, tag) {
                var top = doc.querySelector('.mc-usage-top');            // A. 美化版：<span>本月已用</span><span><b>0</b> / 1</span>
                if (top) {
                    var spans = top.querySelectorAll('span');
                    if (spans.length >= 2) { spans[0].textContent = tag; spans[1].innerHTML = '<b>' + fmt(used) + '</b> / ∞'; return; }
                }
                var all = doc.querySelectorAll('div,span,p'), best = null, bestN = 1e9;   // B. 精簡版：<div>本月已用：0 / 1</div>
                for (var i = 0; i < all.length; i++) {
                    var el = all[i];
                    if (!/^本月已用[:：]/.test((el.textContent || '').trim())) continue;
                    var n = el.getElementsByTagName('*').length;
                    if (n < bestN) { bestN = n; best = el; }
                }
                if (best) best.textContent = tag + '：' + fmt(used) + ' / ∞';
            };
            fetch('/api/member/header', { credentials: 'same-origin' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (d) {
                    if (!d || !d.unlimited) return;   // 只有 admin/無限方案需要修正
                    if (d.used > 0) { set(d.used, '本月已用'); return; }
                    if (!d.username) return;
                    fetch('/api/token_stats?user=' + encodeURIComponent(d.username), { credentials: 'same-origin' })
                        .then(function (r) { return r.ok ? r.json() : null; })
                        .then(function (j) { if (j && j.total_tokens > 0) set(j.total_tokens, '全期累計'); })
                        .catch(function () {});
                })
                .catch(function () {});
        } catch (e) {}
    }

    // ★ idx 2026-10-09 (HK)：加可選 src 參數；頂端 Token 血條沿用同一浮動面板開 /recharge，預設仍 /member（行為不變）。
    function openMemberPanel(src) {
        var panel = document.getElementById('memberPanel');
        if (!panel) return;
        var frame = document.getElementById('memberFrame');
        var _ms = (typeof src === 'string' && src) || (frame && frame.dataset.src) || '/member';
        if (frame) {                           // ★ indexPage 2026-10-03：每次開啟都重新載入（加 cache-bust），避免面板停在舊資料
            if (!frame._mokUsageHooked) { frame._mokUsageHooked = true; frame.addEventListener('load', function () { _patchAdminUsage(frame); }); }
            frame.src = _ms + (_ms.indexOf('?') < 0 ? '?' : '&') + '_t=' + Date.now();
        }
        var _ttl = document.getElementById('memberPanelTitle');   // ★ idx 2026-10-09：依頁面切換面板標題
        if (_ttl) _ttl.textContent = (_ms.indexOf('recharge') >= 0) ? '💰 充值' : '🧑💼 會員';
        panel.style.display = 'flex';
    }
    window.MOK_openMemberPanel = openMemberPanel;   // ★ idx 2026-10-09：供頂端 Token 血條呼叫

    // [靜|2026-11-29|額度引導] 行動鍵 panel:auth → 訪客開登入（/member）、已登入開充值（/recharge）。
    // 與頂端 Token 血條同一個 memberPanel（iframe），行為一致；不改既有 openMemberPanel。
    window.MOK_openPanelByAction = function (btn) {
        var p = (btn && btn.getAttribute && btn.getAttribute('data-panel')) || 'auth';
        if (!p || p === 'auth') p = (window.MOK_LOGGED_IN === true) ? '/recharge' : '/member';
        if (typeof window.MOK_openMemberPanel === 'function') { window.MOK_openMemberPanel(p); return; }
        location.href = p;
    };

    function closeMemberPanel() {
        var panel = document.getElementById('memberPanel');
        if (panel) panel.style.display = 'none';
    }

    function bind() {
        var key = document.getElementById('headerTokenBalance');   // ★ 2026-09-27：餘額鍵兼任會員面板入口
        if (key) key.addEventListener('click', function (e) {
            e.stopPropagation();
            var d = document.getElementById('headerBtnsDropdown');
            if (d) d.classList.remove('open');
            openMemberPanel();
        });
        var close = document.getElementById('closeMemberPanel');
        if (close) close.addEventListener('click', closeMemberPanel);
    }

    var dragging = false, sx = 0, sy = 0, sl = 0, st = 0;
    function bindDrag() {
        var panel = document.getElementById('memberPanel');
        var handle = document.getElementById('memberPanelDragHandle');
        if (!panel || !handle) return;
        handle.addEventListener('mousedown', function (e) {
            if (e.target.tagName === 'BUTTON') return;
            dragging = true;
            var rect = panel.getBoundingClientRect();
            sx = e.clientX; sy = e.clientY; sl = rect.left; st = rect.top;
            panel.style.left = sl + 'px'; panel.style.top = st + 'px';
            panel.style.right = 'auto'; panel.style.bottom = 'auto';
            document.body.style.userSelect = 'none';
            e.preventDefault();
        });
        document.addEventListener('mousemove', function (e) {
            if (!dragging) return;
            panel.style.left = (sl + e.clientX - sx) + 'px';
            panel.style.top = (st + e.clientY - sy) + 'px';
        });
        document.addEventListener('mouseup', function () {
            if (dragging) { dragging = false; document.body.style.userSelect = ''; }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { bind(); setTimeout(bindDrag, 300); });
    } else {
        bind(); setTimeout(bindDrag, 300);
    }
})();


/* __MOK_TOOLDYN_LOADED__ */
/* 工具列 data-driven（/static/tools.json）by indexPage 2026-09-27 - B 方案 */

(function () {
  var SKIP_IDS = { agentInfo: 1 };
  /* mokagi說明 2026-10-25｜右側工作區自訂鍵（頻道清單「＋右區」寫入 /static/tools_rt.json）
     設計邊界：此檔屬「文件類」，非公開白名單 → 只有 admin 登入讀得到。
     非 admin 連請求都不發（避免 403 噪音），工具列行為與現狀一字不差。
     任何失敗（404／403／壞 JSON）一律回空陣列，絕不影響原有 26 個鍵。 */
  var RT_URL = '/static/tools_rt.json';
  function loadRt() {
    /* v2 2026-10-25：改問 /api/rt_tools，由後端按 plans.pages 過濾；
       舊 static 路徑只作回退（端點未上線時 admin 仍可讀）。 */
    function legacy() {
      return fetch('/api/whoami', { cache: 'no-store', credentials: 'same-origin' })
        .then(function (w) { return (w && w.ok) ? w.json() : null; })
        .then(function (j) {
          if (!j || j.is_admin !== true) return [];
          return fetch(RT_URL + '?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' })
            .then(function (r) { if (!r || !r.ok) return null; return r.json(); })
            .then(function (d) { return (d && d.tools) ? d.tools : []; })
            .catch(function () { return []; });
        })
        .catch(function () { return []; });
    }
    return fetch('/api/rt_tools?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return (r && r.ok) ? r.json() : null; })
      .then(function (d) {
        if (!d || d.ok !== true || !Array.isArray(d.tools)) return legacy();
        return d.tools;
      })
      .catch(function () { return legacy(); });
  }
  function applyAdmin(btn, def) {
    if (def.adminOnly) { btn.setAttribute('data-admin-only', ''); btn.classList.toggle('mok-hidden', !window.MOK_IS_ADMIN); }
    else { btn.removeAttribute('data-admin-only'); btn.classList.remove('mok-hidden'); }
  }
  function mountFrame(page) {
    var box = document.getElementById('toolsContent');
    if (!box) return;
    box.innerHTML = '';
    var f = document.createElement('IFRAME');
    f.style.cssText = 'width:100%;height:100%;border:none;border-radius:8px;';
    f.setAttribute('src', page);
    box.appendChild(f);
  }
  function showAccessNeed(page) {
    var box = document.getElementById('toolsContent');
    if (!box) return;
    var url = location.origin + page;
    box.innerHTML = '<div style="padding:22px;color:#ddd;font-family:system-ui,sans-serif;">'
      + '<div style="font-size:15px;font-weight:600;">\ud83d\udd12 \u6b64\u9801\u9700\u8981 Cloudflare Access \u767b\u5165</div>'
      + '<div style="color:#9aa;font-size:13px;margin:8px 0 14px;">iframe \u5167\u7121\u6cd5\u986f\u793a Access \u767b\u5165\u9801\uff0c\u8acb\u5148\u5728\u65b0\u5206\u9801\u767b\u5165\uff08\u4e00\u6b21\u53ef\u7dad\u6301\u4e00\u500b\u6708\uff09\u3002</div>'
      + '<a href="' + url + '" target="_blank" rel="noopener" style="display:inline-block;background:#4ec9b0;color:#101418;font-weight:600;padding:8px 14px;border-radius:8px;text-decoration:none;">\ud83d\udd13 \u958b\u65b0\u5206\u9801\u767b\u5165</a>'
      + '<div style="color:#667;font-size:12px;margin-top:12px;">\u767b\u5165\u5b8c\u6210\u5f8c\u56de\u5230\u672c\u9801\uff0c\u518d\u9ede\u4e00\u6b21\u9019\u500b\u9375\u5373\u53ef\u3002</div>'
      + '</div>';
  }
  function openPage(page) {
    var box = document.getElementById('toolsContent');
    if (!box) return;
    box.innerHTML = '<div style="padding:18px;color:#889;font-size:13px;">\u23f3 \u8f09\u5165\u4e2d\u2026</div>';
    try {
      fetch(page, { method: 'GET', redirect: 'manual', credentials: 'same-origin', cache: 'no-store' })
        .then(function (r) { if (r.type === 'opaqueredirect') { showAccessNeed(page); } else { mountFrame(page); } })
        .catch(function () { mountFrame(page); });
    } catch (e) { mountFrame(page); }
  }
  function bindNew(btn, def) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (window.MOK_LOGGED_IN !== true) return;
      if (def.type === 'iframe' && def.page) { openPage(def.page); return; }
      var fn = window.__MOK_RENDER_FNS && window.__MOK_RENDER_FNS[def.id];
      if (typeof fn === 'function') { try { fn(); } catch (err) { console.warn('[tools] render error', def.id, err); } }
    });
  }
  function buildPanel1(arr) {
    var container = document.querySelector('#toolsPanel .tools-header .tools-header-buttons');
    if (!container) return;
    /* mokagi說明 2026-10-25：清走主人已移出的右區鍵。selector 限 button[data-rt="1"]，
       絕不觸碰 tools.json 定義的原有鍵，也不會誤刪其他補丁動態加的鍵。 */
    var _rtKeep = {};
    arr.forEach(function (d) { if (d && d.id) _rtKeep[d.id] = 1; });
    Array.prototype.forEach.call(container.querySelectorAll('button[data-rt="1"]'), function (b) {
      if (!_rtKeep[b.getAttribute('data-tool')]) b.parentNode.removeChild(b);
    });
    var ref = document.getElementById('openToolsPanel2') || document.getElementById('toolsMoreBtn') || document.getElementById('toggleToolsPanel');
    arr.forEach(function (def) {
      if ((def.panel || 1) !== 1) return;
      if (def.type === 'action') return;
      if (SKIP_IDS[def.id]) return;
      var btn = container.querySelector('button[data-tool="' + def.id + '"]');
      if (!btn) { btn = document.createElement('button'); btn.setAttribute('data-tool', def.id); if (def._rt) btn.setAttribute('data-rt', '1'); bindNew(btn, def); }
      btn.innerHTML = (def.icon ? def.icon + ' ' : '') + (def.label || def.id);
      if (def.label) btn.title = def.label;
      applyAdmin(btn, def);
      /* indexPage 2026-10-20：錨點必須與按鈕同層，否則 insertBefore 會把鍵插到 tools-header（面板2 移除後再無同層錨點） */      if (ref && ref.parentNode === container) container.insertBefore(btn, ref); else container.appendChild(btn);
    });
  }
  /* [indexPage|主人：右區鍵幾個名都只顯示 MOKAGI，睇唔到分別|新增撞名兜底：label 空白或與其他右區鍵撞名時，補「｜檔名」保證每粒可分辨（不猜中文名、不改 tools.json 原鍵、不改可見範圍）|20261130_222500(香港)] */
  function __rtLabelFix(list) {
    var cnt = {}, out = [], i, d, lb, pg, parts, name;
    for (i = 0; i < (list || []).length; i++) {
      d = list[i] || {}; lb = String(d.label || '').trim();
      if (lb) cnt[lb] = (cnt[lb] || 0) + 1;
    }
    for (i = 0; i < (list || []).length; i++) {
      d = list[i] || {}; lb = String(d.label || '').trim();
      if (!lb || cnt[lb] > 1) {
        pg = String(d.page || '').split('#')[0].split('?')[0].replace(/\/+$/, '');
        parts = pg.split('/'); name = parts[parts.length - 1] || '工具';
        name = name.replace(/\.html?$/i, '');
        d = { id: d.id, icon: d.icon, label: (lb || '工具') + '｜' + name, type: d.type, page: d.page, panel: d.panel, _rt: d._rt };
      }
      out.push(d);
    }
    return out;
  }
  function loadToolsJson() {
    return fetch('/static/tools.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (data) {
      var base = (data && data.tools) ? data.tools : [];
      return loadRt().then(function (rt) {
      rt = __rtLabelFix(rt);   /* [indexPage|2026-11-30] 右區鍵撞名兜底；只影響右區，不動 tools.json 原鍵 */
      var arr = base.concat(rt).concat(jobRtDefs());   /* [indexPage|2026-11-25] 併入會員自己的右區報告鍵 */
      window.__MOK_TOOL_DEFS = {};
      window.__MOK_IFRAME_TOOLS = window.__MOK_IFRAME_TOOLS || {};
      arr.forEach(function (t) {
        window.__MOK_TOOL_DEFS[t.id] = t;
        if (t.type === 'iframe' && t.page) window.__MOK_IFRAME_TOOLS[t.id] = t.page;
      });
      buildPanel1(arr);
      if (typeof updateToolsHeaderOverflow === 'function') { try { updateToolsHeaderOverflow(); } catch (e) {} }
      if (typeof window.MOK_refreshAdmin === 'function') { try { window.MOK_refreshAdmin(); } catch (e) {} }
      console.log('[tools.json] 工具列已套用，共 ' + arr.length + ' 項（右區 ' + rt.length + '）');
      return arr;
      });
    }).catch(function (err) { console.warn('[tools.json] load failed:', err); });
  }
  window.MOK_reloadTools = loadToolsJson;

  /* mokagi說明 2026-10-25｜右區鍵「切回分頁自動重拉」
     問題：頻道清單「＋右區」寫入後，只刷新按下那粒掣所在的分頁（MOK_reloadTools），
           其他已開著的分頁（例如會員 a02）會停在舊清單，要手動 Ctrl+Shift+R 才見到新鍵。
     對策：分頁由隱藏變可見、或視窗重新取得焦點時，靜默重拉一次工具列。
     安全：① 重入安全 —— buildPanel1 以 data-tool 去重、只清 data-rt 標記的鍵，不會產生重複掣、不碰原有鍵；
           ② 節流 —— 離開分頁 >=60 秒且距上次 >=30 秒才拉；focus 路徑需距上次 >=5 分鐘；
           ③ 靜默 —— 任何失敗（403／404／網絡）都只 console.warn，絕不影響現有工具列。 */
  (function () {
    var lastPull = 0, hiddenAt = 0, RUN_MIN = 30000, AWAY_MIN = 60000, FOCUS_MIN = 300000, busy = false;
    function pull(minGap) {
      var now = Date.now();
      if (busy || now - lastPull < minGap) return;
      lastPull = now; busy = true;
      try {
        Promise.resolve(loadToolsJson()).then(function () { busy = false; }, function () { busy = false; });
      } catch (e) { busy = false; }
    }
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt < AWAY_MIN) return;
      hiddenAt = 0; pull(RUN_MIN);
    });
    window.addEventListener("focus", function () {
      if (document.hidden) return;
      if (hiddenAt && Date.now() - hiddenAt < AWAY_MIN) return;
      pull(FOCUS_MIN);
    });
  })();
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', loadToolsJson); } else { loadToolsJson(); }
})();

/* ===== 春 2026-09-27 (A案)：HTML 程式碼區塊「👁 預覽」按鈕（純前端，不落地、不經後端） ===== */
(function () {
  if (window.__mokHtmlPreviewInit) return;
  window.__mokHtmlPreviewInit = true;

  function looksLikeHtml(s) {
    if (!s) return false;
    var t = String(s).trim().toLowerCase();
    if (!t) return false;
    if (t.indexOf("<!doctype") === 0) return true;
    if (t.indexOf("<html") === 0) return true;
    if (t.indexOf("<body") === 0) return true;
    if (t.indexOf("<svg") === 0) return true;
    if (t.indexOf("<div") === 0) return true;
    if (t.indexOf("<") === 0 && /<\/(html|body|head|div|svg|p|section|header|footer|main|button|table|ul|ol|li|form|canvas|script|style|h1|h2|h3)>/i.test(t)) return true;
    return false;
  }

  function ensureModal() {
    var m = document.getElementById("htmlPreviewModal");
    if (!m) {
      m = document.createElement("div");
      m.id = "htmlPreviewModal";
      m.style.cssText = "display:none;position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.85);z-index:99999;flex-direction:column;";
      m.innerHTML = '<div style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:#252526;border-bottom:1px solid #3e3e42;color:#ddd;flex:0 0 auto;">'
        + '<span data-pv="title" style="flex:1;font-size:0.9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">HTML 預覽</span>'
        + '<button type="button" data-pv="newtab" style="background:#4ec9b0;border:none;border-radius:6px;padding:6px 12px;cursor:pointer;">↗ 新分頁</button>'
        + '<button type="button" data-pv="close" style="background:#444;color:#eee;border:none;border-radius:6px;padding:6px 12px;cursor:pointer;">✕ 關閉</button>'
        + '</div>'
        + '<iframe data-pv="frame" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox" style="flex:1 1 auto;width:100%;border:none;background:#fff;"></iframe>';
      document.body.appendChild(m);
    }
    if (!m.__mokBound) {
      m.__mokBound = true;
      m.addEventListener("click", function (e) {
        var t = e.target;
        var act = t && t.getAttribute ? t.getAttribute("data-pv") : null;
        if (act === "close") { closePreview(); }
        else if (act === "newtab") {
          try {
            var f = m.querySelector('iframe[data-pv="frame"]');
            var code = (f && f.__mokCode) || "";
            var blob = new Blob([code], { type: "text/html" });
            var u = URL.createObjectURL(blob);
            window.open(u, "_blank");
            setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
          } catch (err) {}
        } else if (t === m) { closePreview(); }
      });
      document.addEventListener("keydown", function (e) { if (e.key === "Escape") closePreview(); });
    }
    return m;
  }

  function openPreview(code, title) {
    var m = ensureModal();
    var f = m.querySelector('iframe[data-pv="frame"]');
    var ttl = m.querySelector('[data-pv="title"]');
    if (ttl) ttl.textContent = title || "HTML 預覽";
    f.__mokCode = code || "";
    f.srcdoc = code || "";
    m.style.display = "flex";
  }
  function closePreview() {
    var m = document.getElementById("htmlPreviewModal");
    if (!m) return;
    m.style.display = "none";
    var f = m.querySelector('iframe[data-pv="frame"]');
    if (f) { f.srcdoc = ""; f.__mokCode = ""; }
  }
  window.openHtmlPreview = openPreview;

  function enhance(pre) {
    try {
      if (!pre || pre.nodeType !== 1) return;
      if (pre.getAttribute("data-mokpv") === "1") return;
      if (pre.closest && pre.closest(".think-container")) return;
      var code = pre.querySelector("code") || pre;
      var cls = (code.className || "") + " " + (pre.className || "");
      var isHtml = /language-(html|htm|svg|xml)/i.test(cls) || looksLikeHtml(code.textContent);
      if (!isHtml) return;
      pre.setAttribute("data-mokpv", "1");

      var host = pre.parentNode;
      if (!host || !host.style || host.style.position !== "relative") {
        var wrap = document.createElement("div");
        wrap.style.position = "relative";
        wrap.style.overflow = "visible";
        pre.parentNode.insertBefore(wrap, pre);
        wrap.appendChild(pre);
        host = wrap;
      }
      var btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-mokpv", "1");
      btn.textContent = "👁 預覽";
      btn.style.cssText = "position:absolute;top:6px;left:6px;background:#e0a800;color:#1a1a1a;border:none;border-radius:6px;padding:8px 12px;font-size:0.85rem;font-weight:bold;cursor:pointer;opacity:0.95;z-index:5;touch-action:manipulation;";
      btn.addEventListener("click", function (e) {
        e.preventDefault(); e.stopPropagation();
        var c = pre.querySelector("code") || pre;
        openPreview(c.textContent || "", "HTML 預覽");
      });
      host.appendChild(btn);
    } catch (err) {}
  }

  function scan(node) {
    try {
      if (!node || node.nodeType !== 1) return;
      if (node.matches && node.matches("pre")) enhance(node);
      if (node.querySelectorAll) {
        var pres = node.querySelectorAll("pre");
        for (var i = 0; i < pres.length; i++) enhance(pres[i]);
      }
    } catch (err) {}
  }

  function boot() {
    scan(document.body);
    try {
      var mo = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var a = muts[i].addedNodes;
          for (var j = 0; j < a.length; j++) scan(a[j]);
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (err) {}
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

    // ===== 快捷問題列：每 agent 3 條，點擊即插入輸入框（不送出） by 病毒引擎 20261001 =====
    let _quickQMap = null, _quickQLoading = false;
    function _loadQuickQuestions() {
        if (_quickQMap) return Promise.resolve(_quickQMap);
        if (_quickQLoading) return Promise.resolve(_quickQMap || {});
        _quickQLoading = true;
        return fetch("/static/quick_questions.json?v=" + Date.now(), { credentials: "same-origin" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) { _quickQMap = d || {}; _quickQLoading = false; return _quickQMap; })
            .catch(function () { _quickQMap = {}; _quickQLoading = false; return _quickQMap; });
    }
    function renderQuickQuestions(agentName, _retry) {
        var bar = document.getElementById("quickQuestionsBar");
        if (!bar) { if ((_retry || 0) < 8) setTimeout(function () { renderQuickQuestions(agentName, (_retry || 0) + 1); }, 300); return; }
        _loadQuickQuestions().then(function (map) {
            map = map || {};
            var list = (map.agents && map.agents[agentName]) || map["default"] || [];
            list = (list || []).filter(function (q) { return q && String(q).trim(); }).slice(0, 6);
            bar.innerHTML = "";
            if (!list.length) { bar.style.display = "none"; return; }
            var lead = document.createElement("span");
            lead.className = "qq-lead";
            lead.textContent = "💡";
            bar.appendChild(lead);
            list.forEach(function (q) {
                var b = document.createElement("button");
                b.type = "button";
                b.className = "qq-chip";
                b.textContent = q;
                b.title = "快捷問題：點擊＝插入輸入框（" + q + "）";
                b.addEventListener("click", function (e) {
                    e.stopPropagation();
                    try { insertQuoteToken(q, "快捷問題"); } catch (err) { console.warn(err); }
                });
                bar.appendChild(b);
            });
            bar.style.display = "";
        });
    }
    window.MOK_renderQuickQuestions = renderQuickQuestions;
    // 🔧20261001：activateAgent() 在 IIFE 外呼叫不到 renderQuickQuestions，改由 agent_switched 事件驅動，確保點側欄切 agent 時快捷問題列即時更新
    try { window.addEventListener("agent_switched", function (ev) { try { renderQuickQuestions(ev && ev.detail && ev.detail.agent); } catch (e) {} }); } catch (e) {}

    (function _qqInit(){
        function _kick(){ try { renderQuickQuestions((typeof currentAgent !== "undefined" && currentAgent) ? currentAgent : null); } catch (e) {} }
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { setTimeout(_kick, 400); });
        else setTimeout(_kick, 400);
        window.addEventListener("load", function () { setTimeout(_kick, 900); });
    })();
})();

/* ===== 工具鍵等級權限閘 v1 by 凜 2026-10-01 =====
   資料來源：/static/tools_perm.json（後台設定頁 /admin/tools）
   作用：非 admin 依身分等級（guest / free / pro / vip）決定右側面板
        （.tools-header-buttons、#toolsMoreDropdown）各鍵是否顯示。
        admin 一律全開，本模組不介入 admin 既有邏輯。
   與 index.html 內的既有「機密閘」並存：本模組是最後一層，
   矩陣內列出的鍵一律以矩陣為準（可覆蓋既有白名單造成的隱藏）。
   注意：隱藏一律使用 mok-hidden class，
        這樣 updateToolsHeaderOverflow 的 ⋯ 溢位邏輯才會忽略這些鍵（不會漏進下拉）。
*/
(function () {
  if (window.__MOK_UI_PERM_LOADED__) return;
  window.__MOK_UI_PERM_LOADED__ = 1;

  var LEVELS = ['guest', 'free', 'pro', 'vip'];
  var HIDE = 'mok-hidden';
  var MARK = 'data-mok-perm';
  var CONTAINERS = '#toolsPanel .tools-header-buttons, #toolsPanel2 .tools-header-buttons, #toolsMoreDropdown';

  var PERM = null;
  var LEVEL = 'guest';
  var IS_ADMIN = false;
  var READY = false;
  var _applying = false;

  function keyOf(b) {
    if (!b || b.tagName !== 'BUTTON') return '';
    return b.getAttribute('data-tool') || b.id || '';
  }
  function applyOnce() {
    if (!READY || IS_ADMIN || !PERM || _applying) return;
    _applying = true;
    try {
      var _pv = PERM['__panel__'];
      if (_pv) {
        var _tp = document.getElementById('toolsPanel');
        if (_tp) {
          if (_pv[LEVEL]) { _tp.classList.remove(HIDE); }
          else { _tp.classList.add(HIDE); }
        }
      }
      var boxes = document.querySelectorAll(CONTAINERS);
      for (var c = 0; c < boxes.length; c++) {
        var btns = boxes[c].getElementsByTagName('button');
        for (var i = 0; i < btns.length; i++) {
          var btn = btns[i];
          var key = keyOf(btn);
          if (!key) continue;
          var p = PERM[key];
          if (!p) continue;
          var allowed = !!p[LEVEL];
          if (allowed) {
            if (btn.classList.contains(HIDE) || btn.classList.contains('mok-mh') || btn.hasAttribute(MARK)) {
              btn.classList.remove(HIDE);
              btn.classList.remove('mok-mh');
              btn.setAttribute(MARK, '1');
            }
          } else {
            if (!btn.classList.contains(HIDE) || !btn.hasAttribute(MARK)) {
              btn.classList.add(HIDE);
              btn.setAttribute(MARK, LEVEL);
            }
          }
        }
      }
    } catch (e) {
    } finally { _applying = false; }
  }

  var _t = null;
  function schedule(d) {
    if (_t) clearTimeout(_t);
    _t = setTimeout(function () { _t = null; applyOnce(); }, (typeof d === 'number') ? d : 150);
  }
  function identity() {
    return fetch('/api/whoami', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        d = d || {};
        IS_ADMIN = !!d.is_admin;
        var role = d.logged_in ? (d.role || d.plan || 'free') : 'guest';
        if (role === 'anon' || role === 'guest' || !role) role = 'guest';
        if (LEVELS.indexOf(role) >= 0) LEVEL = role;
        else LEVEL = d.logged_in ? 'free' : 'guest';
      })
      .catch(function () { LEVEL = 'guest'; });
  }

  function loadPerm() {
    return fetch('/static/tools_perm.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (doc) { if (doc && doc.perms) PERM = doc.perms; })
      .catch(function () {});
  }
  function boot() {
    Promise.all([loadPerm(), identity()]).then(function () {
      if (!PERM) return;
      READY = true;
      applyOnce();
      try { window.dispatchEvent(new CustomEvent('mok:toolperm', { detail: { level: LEVEL, is_admin: IS_ADMIN } })); } catch (e) {}
      [200, 600, 1200, 2500, 5000, 9000].forEach(function (n) { setTimeout(applyOnce, n); });
      if (!IS_ADMIN) {
        try {
          var mo = new MutationObserver(function () { schedule(120); });
          var ids = ['toolsPanel', 'toolsPanel2'];
          ids.forEach(function (id) {
            var el = document.getElementById(id);
            if (el) mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
          });
          window.__MOK_UI_PERM_MO = mo;
        } catch (e) {}
        window.addEventListener('resize', function () { schedule(180); });
        document.addEventListener('click', function (e) {
          var t = e.target;
          if (t && t.closest && t.closest('#toolsMoreBtn, #openToolsPanel2, #toggleToolsPanel')) schedule(200);
        }, true);
      }
    });
  }
  window.MOK_APPLY_TOOLPERM = applyOnce;
  /* idx|2026-10-24 18:25(HK)|對外提供單鍵放行查詢|預設頁與可見性共用同一份矩陣，避免兩處各寫一套身分判斷（true=放行 false=禁止 null=未知不介入） */
  window.MOK_TOOL_ALLOWED = function (key) {
    if (!key) return null;
    if (IS_ADMIN) return true;
    if (!PERM) return null;
    var p = PERM[key];
    if (!p) return null;
    return !!p[LEVEL];
  };
  window.MOK_UI_PERM_INFO = function () {
    return { level: LEVEL, is_admin: IS_ADMIN, ready: READY, keys: PERM ? Object.keys(PERM).length : 0 };
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);

/* ===== 頂端會員 Token 能量條 · idx 2026-10-09 (HK) =====
   資料源＝ /api/member/header（與 headerTokenBalance 同一支 API，多租戶各會員各自算）。
   寬度＝Token 剩餘額度百分比；高度/顏色/閃爍＝健康度分級。
   邊界：無限方案（admin）＝滿格綠；無有效額度資訊＝隱藏。純顯示層，不攔點擊、不改既有流程。 */
(function () {
    var BAR_ID = 'tokenEnergyBar', FILL_ID = 'tokenEnergyFill';
    var LEVELS = [[0.8, 'lv-ok'], [0.5, 'lv-warn'], [0.1, 'lv-mid']];   // 由上而下比對，皆未達＝lv-low（<10%）
    var bar = null, fill = null, last = null;

    // 剩餘比例（口徑＝會員中心「本月已用」）：剩餘 = 本月額度 − 本月已用。
    // idx 2026-10-08 1927 (HK) 修正：舊版拿 d.remaining（＝balance_tokens 充值餘額）除以 monthly_quota，
    // 付費會員的餘額常大於月額度（例 a01：2,418,986 / 2,000,000）→ 永遠被 clamp 成 100%，
    // 於是頂端能量條「不跟 % 減」，與會員中心的 80% 對不上。改用同一個口徑即可對齊。
    // 無限方案回 1（滿格）；無有效額度資訊回 null（隱藏）。
    function ratioOf(d) {
        if (!d || d.success === false) return null;
        if (d.unlimited) return 1;
        var q = Number(d.monthly_quota != null ? d.monthly_quota : d.quota);
        if (!isFinite(q) || q <= 0) return null;
        var used = Number(d.used || 0);
        if (!isFinite(used) || used < 0) used = 0;
        return Math.max(0, Math.min(1, (q - used) / q));
    }
    function render(r) {
        if (r == null) { bar.classList.remove('is-on'); return; }
        var pct = Math.round(r * 100), lv = 'lv-low', i;
        for (i = 0; i < LEVELS.length; i++) { if (r >= LEVELS[i][0]) { lv = LEVELS[i][1]; break; } }
        bar.classList.remove('lv-ok', 'lv-warn', 'lv-mid', 'lv-low');
        bar.classList.add('is-on', lv);
        // idx 2026-10-08 1927 (HK)：由左右兩端同時向中間收縮，色塊永遠置中。
        //   兩端各留 (100−pct)/2 %：100% → 左右各 0% 貼齊畫面兩邊；10% → 中間 10% 長、左右各 45% 留白。
        var inset = (100 - pct) / 2;
        fill.style.left = inset + '%';
        fill.style.right = inset + '%';
        fill.title = '詞元 剩餘 ' + pct + '%　· 點擊前往充值';
    }
    function tick() {
        fetch('/api/member/header', { credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                var r = ratioOf(d), key = (r == null) ? 'off' : String(Math.round(r * 1000));
                if (key === last) return;
                last = key;
                render(r);
            })
            .catch(function () {});
    }
    function start() {
        bar = document.getElementById(BAR_ID);
        fill = document.getElementById(FILL_ID);
        if (!bar || !fill) return;
        // ★ idx 2026-10-09 (HK)：點血條 → 充值頁（沿用會員浮動面板，保留對話不跳頁）
        fill.setAttribute('role', 'button');
        fill.setAttribute('tabindex', '0');
        fill.setAttribute('aria-label', '前往充值');
        var goRecharge = function () {
            if (window.MOK_openMemberPanel) window.MOK_openMemberPanel('/recharge');
            else location.href = '/recharge';
        };
        fill.addEventListener('click', goRecharge);
        fill.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goRecharge(); } });
        tick();
        setInterval(tick, 30000);                                        // 每 30 秒與後端對齊
        document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
  } else {
    boot();
  }
})();

/* ★ 護眼模式 by idx 2026-10-10 (HK)｜低藍光暖色覆蓋層開關（聊天頂列 #eyeCareBtn）＋強度滑桿 #eyeCareLevel；狀態存 localStorage，重整/重啟後保留；僅切換 body.eye-care class 與 --eye-care-level 變數，不動既有功能 */
(function(){
  var KEY = "mok_eye_care", KEY_LV = "mok_eye_care_level";
  var LV_MIN = 10, LV_MAX = 80, LV_DEF = 51;   // 強度百分比；預設 51% ＝ 比初版 34% 再暗約 50%
  function clampLv(v){
    v = parseInt(v, 10);
    if(isNaN(v)) return LV_DEF;
    return Math.min(LV_MAX, Math.max(LV_MIN, v));
  }
  function readLv(){
    try { return clampLv(localStorage.getItem(KEY_LV)); } catch(e){ return LV_DEF; }
  }
  function applyLv(v, save){
    v = clampLv(v);
    document.documentElement.style.setProperty("--eye-care-level", (v / 100).toFixed(2));
    var s = document.getElementById("eyeCareLevel");
    if(s && parseInt(s.value, 10) !== v) s.value = v;
    if(save){ try { localStorage.setItem(KEY_LV, String(v)); } catch(e){} }
    var b = document.getElementById("eyeCareBtn");
    if(b && document.body.classList.contains("eye-care")) b.title = "護眼模式：已開啟（點擊關閉）｜強度 " + v + "%";
    return v;
  }
  function ensureLayer(){
    var el = document.getElementById("eyeCareLayer");
    if(!el){ el = document.createElement("div"); el.id = "eyeCareLayer"; el.setAttribute("aria-hidden","true"); document.body.appendChild(el); }
    return el;
  }
  function apply(on){
    ensureLayer();
    document.body.classList.toggle("eye-care", !!on);
    var b = document.getElementById("eyeCareBtn");
    if(on){
      applyLv(readLv(), false);   // 每次開啟都用已存強度（未存過＝預設 51%）
    } else if(b){
      b.title = "護眼模式（低藍光暖色，適合關燈使用）";
    }
    if(b){
      b.classList.toggle("mok-active", !!on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.textContent = on ? "☀️ 護眼" : "🌙 護眼";
    }
  }
  function init(){
    var on = false;
    try { on = localStorage.getItem(KEY) === "1"; } catch(e){}
    var s = document.getElementById("eyeCareLevel");
    if(s){
      s.value = readLv();
      if(!s.dataset.bound){
        s.dataset.bound = "1";
        // 拖動即時生效（localStorage 只在放開時寫，避免拖動中頻繁寫入）
        s.addEventListener("input", function(){ applyLv(s.value, false); });
        s.addEventListener("change", function(){ applyLv(s.value, true); });
      }
    }
    apply(on);
    var b = document.getElementById("eyeCareBtn");
    if(b && !b.dataset.bound){
      b.dataset.bound = "1";
      b.addEventListener("click", function(){
        var next = !document.body.classList.contains("eye-care");
        try { localStorage.setItem(KEY, next ? "1" : "0"); } catch(e){}
        apply(next);
      });
    }
  }
  window.mokEyeCare = {
    set: apply,
    isOn: function(){ return document.body.classList.contains("eye-care"); },
    setLevel: function(v){ var r = applyLv(v, true); try { localStorage.setItem(KEY, "1"); } catch(e){} apply(true); return r; },
    getLevel: readLv
  };
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

/* == 頻道盤模組 idx 2026-10-14 ==
 * idx|主人指示「最小版」：📡 頻道下拉加 🔍 搜尋框、⭐ 常用置頂（localStorage 點擊計數）、
 *     分組改依最近使用排序|僅接管 #channelDropdown 的呈現；頻道資料一律即時讀
 *     /static/channels.json（不寫死任何頻道）；使用紀錄存 localStorage，重整/重啟後仍在；
 *     20261014_2337(HK)
 */
(function(){
  var DD = "channelDropdown", BTN = "channelBtn";
  var USE_KEY = "mok_channel_use_v1";
  var MAX_PIN = 6;
  var _list = null, _q = "", _lastWrite = 0, _fetching = false, _waiters = [];
  var _hidden = {};   // idx|2026-10-19 15:05(HK)：左頻道隱藏集（主人在頻道清單逐頁按「隱藏」）；2026-10-21 02:13(HK) 來源移至 /report/indexPage/…/out/channel_visibility.json（公開 static 會外洩會員路徑）
  /* idx|2026-10-19 03:35(HK)：自動收錄僅在 channels.json 明示 autoInclude:true 才併入；
     預設 false —— 主人指示：這些項目並非公開，絕不可出現在左頻道。 */
  var _autoInclude = false;  var _entries = [];  // idx|2026-10-21 06:05(HK)：主人自訂入口（feed.entries，次序即主人設定），獨立成「🚪 入口」組
  /* idx|主人要求「全部頁面目錄」只限 admin 見到|新增 _admin 旗標，預設 false（未解析前當非 admin，寧可少見不可誤露）|20261022_013500(HK) */
  var _admin = false;

  /* idx|admin 身份不可靠 window.MOK_IS_ADMIN（別模組非同步才落地，時序不穩）|新增 identify()：由 /api/whoami 落地 _admin，落地後若已掛載即重繪|20261022_013500(HK) */
  function identify(){
    fetch("/api/whoami", {credentials: "same-origin", cache: "no-store"})
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(j){ var was = _admin; _admin = !!(j && j.is_admin); if(was !== _admin){ try { renderList(); } catch(e){} } })
      .catch(function(){ _admin = !!window.MOK_IS_ADMIN; });
  }
  identify();

  function keyOf(it){ return String((it && (it.id || it.label || it.href)) || ""); }
  /* idx|2026-10-19 15:05(HK)：與 page_index.html vkey 同一口徑（去 domain/query/hash/index.html/尾斜線、補前導斜線、小寫）；兩邊改動須同步 */
  function normPath(u){
    var s = String(u == null ? "" : u).trim(), i, j, low;
    if(!s) return "";
    i = s.indexOf("://");
    if(i >= 0){ j = s.indexOf("/", i + 3); s = (j >= 0) ? s.slice(j) : "/"; }
    s = s.split("?")[0].split("#")[0];
    low = s.toLowerCase();
    if(low.slice(-11) === "/index.html") s = s.slice(0, s.length - 11) + "/";
    else if(low.slice(-10) === "/index.htm") s = s.slice(0, s.length - 10) + "/";
    while(s.length > 1 && s.charAt(s.length - 1) === "/") s = s.slice(0, -1);
    if(s.charAt(0) !== "/") s = "/" + s;
    return s.toLowerCase();
  }
  function isHiddenHref(u){ var k = normPath(u); return !!(k && _hidden[k]); }
  function applyHidden(j){
    var arr = (j && j.hidden) || [], i, k;
    _hidden = {};
    for(i = 0; i < arr.length; i++){ k = normPath(arr[i]); if(k) _hidden[k] = 1; }
  }
  function readUse(){
    try { var j = JSON.parse(localStorage.getItem(USE_KEY) || "{}"); return (j && typeof j === "object") ? j : {}; }
    catch(e){ return {}; }
  }
  function writeUse(o){ try { localStorage.setItem(USE_KEY, JSON.stringify(o)); } catch(e){} }
  function markUse(k){
    if(!k) return;
    var u = readUse(), r = u[k] || {n:0, t:0};
    r.n = (r.n || 0) + 1; r.t = Date.now(); u[k] = r; writeUse(u);
  }
  function rankOf(k){ var r = readUse()[k]; return r ? {n: r.n || 0, t: r.t || 0} : {n:0, t:0}; }
  function put(el, html){ _lastWrite = Date.now(); el.innerHTML = html; }

  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
    });
  }
  /* idx|2026-12-01 12:40(HK)|主人反映左頻道入口顯示成 percent-encoded 路徑（/report/%E9%9F%B3…/index.html）而非標題|
     資料源 channel_entries.json 部分入口沒有 label，feed 只能沿用 href。前端補一道安全網：
     解 URL 編碼 → 丟 agent 名／日期／index／鏡像 slug → 取最有意義的一段；正常標題原樣不動。
     只影響顯示文字，data-href、⭐點擊計數、排序、隱藏與權限判斷一概不動。 */
  function chLabel(label, href){
    var s = String(label == null ? "" : label).trim(), h = String(href || "");
    if(s && !/^(\/|https?:\/\/|www\.)/i.test(s) && !/\.html?$/i.test(s) && !/%[0-9a-f]{2}/i.test(s)) return s;
    var src = s || h, host = "", m = src.match(/^https?:\/\/([^\/?#]+)/i);
    if(m){ host = m[1].replace(/^www\./i, ""); src = src.slice(m[0].length); }
    try { src = decodeURIComponent(src); } catch(e){}
    var weak = {index:1, report:1, dashboard:1, home:1, untitled:1};
    var segs = src.split("#")[0].split("?")[0].replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
    if(segs[0] === "static" && segs[1] === "pub") return host || s || h;
    var last = segs.length ? segs[segs.length - 1].replace(/\.html?$/i, "") : "";
    if(host) return host + ((last && !weak[last.toLowerCase()]) ? " · " + last : "");
    if(last && !weak[last.toLowerCase()]) return last;
    for(var i = segs.length - 2; i >= 0; i--){
      var g = segs[i];
      if(weak[g.toLowerCase()] || /^\d{4}-\d{2}-\d{2}$/.test(g) || /^\d{8,}$/.test(g) || /^page-[0-9a-f]+$/i.test(g)) continue;
      return g;
    }
    return host || s || h;
  }
  function rowHtml(it, star){
    var tone = it.tone || "#4ec9b0", icon = it.icon || "", label = chLabel(it.label, it.href) || it.href || "";
    return '<button class="header-dropdown-item ch-item" data-ch="' + esc(keyOf(it)) + '"'
      + ' data-href="' + esc(it.href) + '" style="--tone:' + esc(tone) + ';" title="' + esc(label) + '">'
      + '<span class="ch-ico">' + esc(icon) + '</span>'
      + '<span class="ch-label">' + esc(label) + '</span>'
      + (star ? '<span class="ch-star" title="常用（依點擊次數自動置頂）">⭐</span>' : '')
      + '<span class="ch-share" data-share="1" title="複製分享連結（Shift+Enter）" aria-hidden="true">🔗</span>'
      + '<span class="ch-newtab" data-newtab="1" title="在新分頁開啟（Ctrl+Enter）" aria-hidden="true">↗</span>'  /* idx|2026-11-14 23:45(HK)|主人指示：左上「頻道」清單每行要有「開新分頁」鍵（現時點行只作同分頁切換）|新增 .ch-newtab，導航交由 openInNewTab()，不動分享／排序／點擊計數 */
      + '</button>';
  }
  /* idx|主人指示（2026-11-01）：頻道列 ⭐ 右手邊加分享鍵，按下去把該頻道連結（已帶追蹤碼者照原樣）複製到剪貼板|新增 copyText/flashShare/shareRow，不改既有導航與點擊計數|20261101_1905(HK) */
  function copyText(text, el){
    var ok = function(){ flashShare(el); };
    var fb = function(){
      try{
        var ta = document.createElement("textarea");
        ta.value = text; ta.setAttribute("readonly", "");
        ta.style.position = "fixed"; ta.style.top = "-1000px"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
        var done = document.execCommand("copy");
        document.body.removeChild(ta);
        if(done) ok(); else prompt("請手動複製以下連結：", text);
      }catch(e){ prompt("請手動複製以下連結：", text); }
    };
    if(navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(ok).catch(fb);
    else fb();
  }
  function flashShare(el){
    if(!el) return;
    if(!el.dataset.ico) el.dataset.ico = el.textContent;
    el.textContent = "✅";
    clearTimeout(el._ft);
    el._ft = setTimeout(function(){ el.textContent = el.dataset.ico || "🔗"; }, 1200);
  }
  /* 分享的就是「這一行按下去會去的那條連結」：入口項目已帶追蹤碼（feed.track）照原樣；
     其餘頻道用相對路徑補成絕對網址；不自行添加任何參數 —— 所見即所分享。 */
  function shareRow(row, el){
    var href = (row && row.getAttribute) ? row.getAttribute("data-href") : "";
    if(!href) return;
    var url; try { url = new URL(href, location.href).href; } catch(e){ url = href; }
    copyText(url, el || row.querySelector(".ch-share"));
  }
  /* idx|2026-11-14 23:45(HK)|主人指示：頻道列點行目前只切換當前分頁，要能開新分頁|新增 openInNewTab()：沿用 data-href、補 markUse、只開分頁不改當前頁 */
  function openInNewTab(row){
    var href = (row && row.getAttribute) ? row.getAttribute("data-href") : "";
    if(!href) return;
    var url; try { url = new URL(href, location.href).href; } catch(err){ url = href; }
    markUse(row.getAttribute("data-ch"));
    var w = window.open(url, "_blank");
    if(w){ try { w.opener = null; } catch(err){} }   /* 斷開 opener，免新分頁反向操作原頁 */
  }
  function renderList(){
    var d = document.getElementById(DD); if(!d) return;
    var box = d.querySelector(".ch-list"); if(!box || !_list) return;
    var q = _q.trim().toLowerCase(), used = [], fresh = [], i; var _entKeys = {}, _entRows = [], _ei; for(_ei = 0; _ei < _entries.length; _ei++){ var _e = _entries[_ei] || {}, _eh = String(_e.href || ''), _ek = normPath(_eh); if(!_ek) continue; _entKeys[_ek] = 1; if(isHiddenHref(_eh)) continue; if(q && (String(_e.label || '') + ' ' + _eh).toLowerCase().indexOf(q) < 0) continue; _entRows.push({id: 'entry:' + _eh, icon: _e.icon || '🚪', label: chLabel(_e.label, _eh) || _eh, href: ((_e.track && window.MOK_ENTRY_TRACK !== 0) ? _e.track : _eh), tone: '#e0a030'});  /* 2026-11-01 蹤：入口連結自帶追蹤碼（feed 的 track 欄位）；console 設 window.MOK_ENTRY_TRACK=0 即時回退原連結 */ }  /* idx|2026-10-21 06:05(HK)：主人入口集合，次序即 feed.entries */
    for(i = 0; i < _list.length; i++){
      var it = _list[i]; if(!it || !it.href) continue; if(_entKeys[normPath(it.href)]) continue;  // idx|2026-10-21 06:05(HK)：已在「🚪 入口」組，不重複
      if(isHiddenHref(it.href)) continue;   // idx|2026-10-19 15:05(HK)：主人在頻道清單按「隱藏」的頁面，左頻道不出現
      if(q && (String(it.label || "") + " " + String(it.id || "") + " " + String(it.href || "")).toLowerCase().indexOf(q) < 0) continue;
      var r = rankOf(keyOf(it));
      (r.n > 0 ? used : fresh).push({it: it, n: r.n, t: r.t, i: i});
    }
    used.sort(function(a, b){ return (b.n - a.n) || (b.t - a.t) || (a.i - b.i); });
    var pin = used.slice(0, MAX_PIN);
    var rest = used.slice(MAX_PIN).sort(function(a, b){ return (b.t - a.t) || (a.i - b.i); }).concat(fresh);
    var h = "";
    if(pin.length){
      h += '<div class="ch-group-label">⭐ 常用</div>';
      for(i = 0; i < pin.length; i++) h += rowHtml(pin[i].it, true);
      if(rest.length) h += '<div class="ch-group-label">全部</div>';
    }
    var manual = [], autoItems = [];
    for(i = 0; i < rest.length; i++) (rest[i].it.auto ? autoItems : manual).push(rest[i]);
    if(_entRows.length){ h += '<div class="ch-group-label">🚪 入口</div>'; for(i = 0; i < _entRows.length; i++) h += rowHtml(_entRows[i], false); if(manual.length) h += '<div class="ch-group-label">全部</div>'; }  /* idx|2026-10-21 06:05(HK)：入口獨立成組，置於「全部」之前 */ for(i = 0; i < manual.length; i++) h += rowHtml(manual[i].it, false);
    /* idx|2026-10-19 03:35(HK)：autoInclude=false → 自動收錄組整組不出現（含「全部頁面目錄」入口） */
    var autoKeep = _autoInclude ? (q ? autoItems : autoItems.slice(0, 8)) : [];
    if(autoKeep.length){
      h += '<div class="ch-group-label">自動收錄 · 公開</div>';
      for(i = 0; i < autoKeep.length; i++) h += rowHtml(autoKeep[i].it, false);
    }
    if(!q && _autoInclude && _admin) h += rowHtml({id:'__page_index__', label:'全部頁面目錄' + (autoItems.length > autoKeep.length ? '（+' + (autoItems.length - autoKeep.length) + '）' : ''), icon:'📚', tone:'#4ec9b0', href:'/report/indexPage/2026-10-19/自動歸位機制/out/page_index.html'}, false);  /* idx|主人要求只限 admin 見到|加入 && _admin 閘（非 admin 連項目都不出現）|20261022_013500(HK) */
    if(!h) h = '<div class="ch-empty">🔍 沒有符合的頻道</div>';
    put(box, h);
  }
  function bindOnce(d){
    var inp = d.querySelector(".ch-search");
    if(inp){
      inp.value = _q;
      inp.addEventListener("input", function(){ _q = inp.value; renderList(); });
      inp.addEventListener("keydown", function(e){
        if(e.key === "Escape" && inp.value){ _q = ""; inp.value = ""; renderList(); e.stopPropagation(); return; }
        if(e.key === "Enter"){ var f = d.querySelector(".ch-item"); if(f) f.click(); }
      });
    }
    if(!d.dataset.chBoardBound){
      d.dataset.chBoardBound = "1";
      d.addEventListener("click", function(e){
        var t = e.target, sh = (t && t.closest) ? t.closest(".ch-share") : null, b;
        if(sh){ e.preventDefault(); e.stopPropagation(); shareRow(sh.closest(".ch-item"), sh); return; }
        var nt = (t && t.closest) ? t.closest(".ch-newtab") : null;
        if(nt){ e.preventDefault(); e.stopPropagation(); openInNewTab(nt.closest(".ch-item")); return; }
        b = (t && t.closest) ? t.closest(".ch-item") : null;
        if(!b) return;
        markUse(b.getAttribute("data-ch"));
        var href = b.getAttribute("data-href");
        if(href) location.href = href;
      });
      /* idx|分享圖示在按鈕內無法單獨聚焦|以 Shift+Enter 對等提供鍵盤分享|20261101_1905(HK) */
      d.addEventListener("keydown", function(e){
        if(e.key !== "Enter" || (!e.shiftKey && !e.ctrlKey && !e.metaKey)) return;
        var row = (e.target && e.target.closest) ? e.target.closest(".ch-item") : null;
        if(!row) return;
        e.preventDefault(); e.stopPropagation();
        if(e.shiftKey) shareRow(row, row.querySelector(".ch-share"));
        else openInNewTab(row);   /* idx|2026-11-14 23:45(HK)|Ctrl/Cmd+Enter = 在新分頁開啟，與 ↗ 鍵等價 */
      });
    }
  }

  /* idx|20261104_0116(HK)|手機頻道選單寬 462px 超出 360/390px 螢幕，右側 🔗 與 ⭐ 被推到畫面外|新增 clampPos()：開啟後量測矩形，超出即以 left 定位夾回，左右各留 8px|不改渲染、導航、點擊計數 */
  function clampPos(){
    var d = document.getElementById(DD);
    if(!d || !d.classList.contains("open")) return;
    var vw = window.innerWidth || document.documentElement.clientWidth || 0;
    if(!vw) return;
    var pad = 8, r, shift = 0;
    d.style.transform = ""; d.style.maxWidth = "";
    r = d.getBoundingClientRect();
    if(r.width > vw - pad * 2) d.style.maxWidth = (vw - pad * 2) + "px";
    r = d.getBoundingClientRect();
    if(r.right > vw - pad) shift = (vw - pad) - r.right;
    else if(r.left < pad) shift = pad - r.left;
    if(shift) d.style.transform = "translateX(" + Math.round(shift) + "px)";
  }

  function mount(focus){
    var d = document.getElementById(DD); if(!d) return;
    if(!d.querySelector(".ch-list")) build(d);
    renderList();
    if(focus){
      var inp = d.querySelector(".ch-search");
      if(inp && document.activeElement !== inp){ try { inp.focus(); } catch(e){} }
    }
  }

  function bind(){
    var d = document.getElementById(DD); if(!d) return;
    var btn = document.getElementById(BTN);
    if(btn && !btn.dataset.chBoardBound){
      btn.dataset.chBoardBound = "1";
      btn.addEventListener("click", function(){ load(function(){ mount(true); setTimeout(clampPos, 0); }); });  /* idx 20261104_0116 */
    }
    if(!window.__chClampBound){  /* idx 20261104_0116 */
      window.__chClampBound = 1;
      window.addEventListener("resize", function(){ clampPos(); });
      window.addEventListener("orientationchange", function(){ setTimeout(clampPos, 250); });
    }
    if(window.MutationObserver && !d.dataset.chBoardObserved){
      d.dataset.chBoardObserved = "1";
      new MutationObserver(function(){
        if(Date.now() - _lastWrite < 60) return;
        mount(false);
      }).observe(d, {childList: true});
    }
    load(function(){ mount(false); });
  }
  function build(d){
    put(d, '<div class="ch-search-wrap">'
      + '<span class="ch-search-ico">🔍</span>'
      + '<input class="ch-search" type="text" placeholder="搜尋頻道…" autocomplete="off" spellcheck="false">'
      + '</div><div class="ch-list"></div>');
    bindOnce(d);
  }

  function load(cb){
    if(_list){ cb(); return; }
    _waiters.push(cb);
    if(_fetching) return;
    _fetching = true;
    fetch("/static/channels.json?t=" + Date.now(), {cache: "no-store"})
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(j){
        if(j && j.channels) _list = j.channels;
        _autoInclude = !!(j && j.autoInclude === true);
        return fetch("/static/channel_feed.json?t=" + Date.now(), {cache: "no-store"})
          .then(function(r){ return r.ok ? r.json() : null; })
          .then(function(p){ applyHidden(p); _entries = (p && p.entries && p.entries.length) ? p.entries : []; })  // idx|2026-10-21 06:05(HK)：入口不受 autoInclude 影響
          .catch(function(){});
      })
      .catch(function(){})
      .then(function(){
        /* 自動歸位：把 visibility=public 的頁面併入頻道盤（indexPage 2026-10-19）
           資料源 /report/indexPage/2026-10-19/自動歸位機制/out/page_index_public.json（2026-10-21 由公開 static 移入，須登入；未登入回 403 → 自動收錄整組不出現，僅餘人手精選）；channels.json 只負責人手精選置頂。 */
        if(!_autoInclude) return;   /* idx|2026-10-19 03:35(HK)：非公開項目不得進入左頻道 */
        return fetch("/static/channel_feed.json?t=" + Date.now(), {cache: "no-store"})
          .then(function(r){ return r.ok ? r.json() : null; })
          .then(function(p){
            _entries = (p && p.entries && p.entries.length) ? p.entries : []; var items = (p && p.items) || []; if(!items.length) return;  // idx|2026-10-21 06:05(HK)
            var seen = {}, base = _list || (_list = []), i2;
            function norm(u){
              return String(u || "").replace(/^https?:\/\/[^\/]+/, "").replace(/^\/+/, "").toLowerCase();
            }
            for(i2 = 0; i2 < base.length; i2++) seen[norm(base[i2] && base[i2].href)] = 1;
            for(i2 = 0; i2 < items.length; i2++){
              var it = items[i2] || {}, href = String(it.href || "");
              if(!href || seen[norm(href)]) continue;
              seen[norm(href)] = 1;
              base.push({id: "auto:" + href, icon: it.icon || "📄", label: it.label || href,
                         href: href, tone: "#4ea3ff", auto: true});
            }
          })
          .catch(function(){});
      })
      .then(function(){
        _fetching = false;
        var ws = _waiters; _waiters = [];
        for(var i = 0; i < ws.length; i++){ try { ws[i](); } catch(e){} }
      });
  }

  /* 測試／除錯掛鉤（與 mokEyeCare 同風格；不影響正式流程）*/
  window.mokChannelBoard = {
    mount: function(){ mount(false); },
    /* idx|2026-11-01|主人反映「按了隱藏，左邊頻道仍然顯示」：舊版只重讀資料、不重繪 DOM，
       右側面板按完掣，左頻道停留舊畫面直到下次開合。改為重讀完成後強制 mount 一次。|20261101_1125(HK) */
    reload: function(cb){ _list = null; _entries = []; load(cb || function(){ try { mount(false); } catch(e){} }); },
    clearUsage: function(){ writeUse({}); mount(false); }
  };

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();

/* == Agent 盤模組 idx 2026-10-14 ==
 * idx|主人指示「最小版」：左側 Agent 列表加 🔍 搜尋框、⭐ 常用置頂（localStorage 點擊計數）、
 *     分組改依最近使用排序|策略：搜尋字串放 window.__mokAgentQuery（單一真實來源），
 *     renderAgentList() 讀它做過濾；本模組只負責「搜尋框 UI ＋ 計數存取 ＋ 掛鉤」，
 *     不重寫列表渲染，故與既有分組／未讀／執行中樣式完全相容|20261014_2345(HK)
 * 說明：搜尋框插在 #agentList 之前（#agentList 每次渲染會 innerHTML=''，不能放裡面）。
 * 掛鉤：window.mokAgentBoard.refresh() / clearUsage()
 */
var MOK_AGENT_USE_KEY = 'mok_agent_use_v1';   // {"<agent>": {"n": 點擊次數, "t": 最後使用時間(ms)}}

function mokAgentUseRead() {
    try {
        var j = JSON.parse(localStorage.getItem(MOK_AGENT_USE_KEY) || '{}');
        return (j && typeof j === 'object') ? j : {};
    } catch (e) { return {}; }
}
function mokAgentUseWrite(o) {
    try { localStorage.setItem(MOK_AGENT_USE_KEY, JSON.stringify(o)); } catch (e) {}
}
function mokAgentUseMark(name) {
    if (!name) return;
    var u = mokAgentUseRead(), r = u[name] || { n: 0, t: 0 };
    r.n = (r.n || 0) + 1; r.t = Date.now(); u[name] = r; mokAgentUseWrite(u);
}
function mokAgentQuery() { return String(window.__mokAgentQuery || '').trim().toLowerCase(); }

(function () {
    var _timer = null;
    function apply() { try { renderAgentList(); } catch (e) {} }
    function build() {
        if (document.getElementById('agentSearchWrap')) return;
        var list = document.getElementById('agentList');
        if (!list || !list.parentNode) return;
        var w = document.createElement('div');
        w.id = 'agentSearchWrap';
        w.className = 'agent-search-wrap';
        w.innerHTML = '<span class="agent-search-ico">🔍</span>'
            + '<input id="agentSearchInput" class="agent-search" type="text" placeholder="搜尋 Agent…" autocomplete="off" spellcheck="false">';
        list.parentNode.insertBefore(w, list);
        var inp = w.querySelector('.agent-search');
        if (!inp) return;
        inp.value = window.__mokAgentQuery || '';
        inp.addEventListener('input', function () {
            window.__mokAgentQuery = inp.value;
            if (_timer) clearTimeout(_timer);
            _timer = setTimeout(apply, 120);          // 輕度防抖，避免每鍵重繪整個列表
        });
        inp.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && inp.value) {
                inp.value = ''; window.__mokAgentQuery = ''; apply(); e.stopPropagation(); return;
            }
            if (e.key === 'Enter') {
                var f = document.querySelector('#agentList .agent-item');
                if (f) f.click();
            }
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
    else build();
    window.mokAgentBoard = {
        refresh: function () { build(); apply(); },
        clearUsage: function () { mokAgentUseWrite({}); apply(); }
    };
})();



/* ==============================================================
   idx|2026-11-05 05:10(HK)|工作區主導模式（手機）|
   開工作區（#toolsPanel.mobile-open）時，對話收成底部標題條；
   點標題條展開 58dvh 浮窗可即場回覆；▁ 縮小回標題條；⤢ 還原全屏對話。
   只切 CSS class、不搬 DOM，故歷史／串流／草稿／scrollTop 全程不斷。
   僅 768px 及以下生效；更寬螢幕完全不受影響（桌面版另有 .ws-focus）。
   ============================================================== */

var WS_M_BREAKPOINT = 768;
var _wsMScrollTop = 0;
var _wsMAtBottom = true;

/* 記住／還原閱讀位置：收起時容器 display:none 會把 scrollTop 歸零，故必須自己記 */
function _wsMobileRememberScroll() {
    var sc = document.getElementById('chatMessages');
    if (!sc || sc.scrollHeight === 0) return;
    _wsMScrollTop = sc.scrollTop;
    _wsMAtBottom = (sc.scrollHeight - sc.scrollTop - sc.clientHeight) < 8;
}

function _wsMobileRestoreScroll() {
    var sc = document.getElementById('chatMessages');
    if (!sc) return;
    requestAnimationFrame(function () {
        sc.scrollTop = _wsMAtBottom ? sc.scrollHeight : _wsMScrollTop;
    });
}

function wsMobileActive() {
    var appEl = document.querySelector('.app-container');
    return !!(appEl && appEl.classList.contains('ws-m-focus'));
}

function wsMobileExpanded() {
    var chatEl = document.querySelector('.chat-main');
    return !!(chatEl && chatEl.classList.contains('ws-m-exp'));
}

function _wsMobileMinBtn() {
    return document.querySelector('.ws-m-bar button[data-wsm="min"]');
}

function _wsMobileSetExpand(on) {
    var chatEl = document.querySelector('.chat-main');
    if (!chatEl) return;
    on = !!on && wsMobileActive();
    if (chatEl.classList.contains('ws-m-exp') === on) return;
    var sc = document.getElementById('chatMessages');
    if (!on) _wsMobileRememberScroll();
    chatEl.classList.toggle('ws-m-exp', on);
    /* 浮窗較窄，長提示會變 3 行被裁；只在浮窗內用短提示，退出原樣還原 */
    var ta = document.getElementById('chatInput');
    if (ta) {
        if (on) {
            if (ta.dataset.wsmPh === undefined) ta.dataset.wsmPh = ta.placeholder;
            ta.placeholder = '輸入訊息⋯（Shift+Enter 送出）';
        } else if (ta.dataset.wsmPh !== undefined) {
            ta.placeholder = ta.dataset.wsmPh;
            delete ta.dataset.wsmPh;
        }
    }
    var b = _wsMobileMinBtn();
    if (b) {
        b.textContent = on ? '▁' : '▔';
        b.title = on ? '縮小成標題條' : '展開對話（可即場回覆）';
    }
    if (on) _wsMobileRestoreScroll();
}

function _wsMobileMountBar() {
    var header = document.getElementById('haveOnline');
    if (!header || header.querySelector('.ws-m-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'ws-m-bar';
    var defs = [['min', '▔', '展開對話（可即場回覆）'], ['exit', '⤢', '還原全屏對話']];
    defs.forEach(function (d) {
        var b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('data-wsm', d[0]);
        b.textContent = d[1];
        b.title = d[2];
        b.addEventListener('click', function (e) {
            e.stopPropagation();
            e.preventDefault();
            if (d[0] === 'min') _wsMobileSetExpand(!wsMobileExpanded());
            else _wsMobileExit();
        });
        bar.appendChild(b);
    });
    header.appendChild(bar);
}

/* 還原：退出主導模式並關掉工作區抽屜 → 回到原本全屏對話（不重載頁面、訊息不動） */
function _wsMobileExit() {
    var appEl = document.querySelector('.app-container');
    var panel = document.getElementById('toolsPanel');
    _wsMobileSetExpand(false);
    if (panel) panel.classList.remove('mobile-open');
    if (appEl) appEl.classList.remove('ws-m-focus');
    _wsMobileRestoreScroll();
}

function _wsMobileSync() {
    var appEl = document.querySelector('.app-container');
    var chatEl = document.querySelector('.chat-main');
    var panel = document.getElementById('toolsPanel');
    if (!appEl || !chatEl || !panel) return;
    var want = window.innerWidth <= WS_M_BREAKPOINT && panel.classList.contains('mobile-open');
    if (want === appEl.classList.contains('ws-m-focus')) return;
    if (want) {
        if (chatEl.classList.contains('ws-m-exp')) _wsMobileSetExpand(false);
        _wsMobileRememberScroll();
        _wsMobileMountBar();
        appEl.classList.add('ws-m-focus');
        var b = _wsMobileMinBtn();
        if (b) { b.textContent = '▔'; b.title = '展開對話（可即場回覆）'; }
    } else {
        _wsMobileSetExpand(false);
        appEl.classList.remove('ws-m-focus');
        _wsMobileRestoreScroll();
    }
}

function initWsMobileFocus() {
    var panel = document.getElementById('toolsPanel');
    if (panel && window.MutationObserver) {
        new MutationObserver(_wsMobileSync).observe(panel, { attributes: true, attributeFilter: ['class'] });
    }
    window.addEventListener('resize', _wsMobileSync);
    window.addEventListener('orientationchange', function () { setTimeout(_wsMobileSync, 150); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initWsMobileFocus);
else initWsMobileFocus();

/* 收成標題條時：點標題條即展開（避開既有按鈕與下拉，不改它們的行為） */
(function () {
    function bindHeaderTap() {
        var header = document.getElementById('haveOnline');
        if (!header) return;
        header.addEventListener('click', function (e) {
            if (!wsMobileActive() || wsMobileExpanded()) return;
            var t = e.target;
            if (t && t.closest && t.closest('button, a, input, select, .header-btns-dropdown, .ws-m-bar')) return;
            /* 攔在捕獲階段：agent 名稱本身有「開左側名片」的 stopPropagation，否則點名展開不到 */
            e.stopPropagation();
            _wsMobileSetExpand(true);
        }, true);
    }
    function applyBusy() {
        var wi = document.getElementById('workingIndicator');
        var chatEl = document.querySelector('.chat-main');
        if (!wi || !chatEl) return;
        chatEl.classList.toggle('ws-m-busy', !!(wi.style.display && wi.style.display !== 'none'));
        if (window.MutationObserver) {
            new MutationObserver(function () {
                chatEl.classList.toggle('ws-m-busy', !!(wi.style.display && wi.style.display !== 'none'));
            }).observe(wi, { attributes: true, attributeFilter: ['style'] });
        }
    }
    function boot() { bindHeaderTap(); applyBusy(); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();

window.wsMobileActive = wsMobileActive;

/* ===== 聊天圖片 → 全圖檢視器 =====
   [indexPage|主人指示：點截圖要睇得返全圖，唔想開新分頁走失|新增 mokImageViewer（原比例全圖／1:1／新分頁／Esc 關閉），委派點擊只接管聊天訊息區內圖片|20261122_0255(HK)] */
(function () {
  "use strict";
  var OPEN_SEL = ".mok-media-image, .img-chip, .md-body";
  var vw = null, imgEl = null, nameEl = null, stageEl = null, lastFocus = null, isOpen = false;
  var bFit = null, bOne = null, bCloseEl = null, aNewEl = null;

  function el(tag, cls, text) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text !== undefined && text !== null) d.textContent = text;
    return d;
  }

  function mk() {
    if (vw) return vw;
    vw = el("div", "mok-imgviewer");
    vw.setAttribute("role", "dialog");
    vw.setAttribute("aria-modal", "true");
    vw.setAttribute("aria-label", "圖片檢視");

    var bar = el("div", "mok-imgviewer-bar");
    nameEl = el("span", "mok-imgviewer-name");
    nameEl.setAttribute("data-iv", "name");
    bar.appendChild(nameEl);

    bFit = el("button", "is-on", "全圖");
    bFit.type = "button";
    bFit.setAttribute("data-iv", "fit");
    bOne = el("button", null, "1:1");
    bOne.type = "button";
    bOne.setAttribute("data-iv", "one");
    aNewEl = el("a", null, "↗ 新分頁");
    aNewEl.target = "_blank";
    aNewEl.rel = "noopener noreferrer";
    aNewEl.setAttribute("data-iv", "newtab");
    bCloseEl = el("button", null, "✕ 關閉");
    bCloseEl.type = "button";
    bCloseEl.setAttribute("data-iv", "close");
    [bFit, bOne, aNewEl, bCloseEl].forEach(function (n) { bar.appendChild(n); });

    stageEl = el("div", "mok-imgviewer-stage");
    stageEl.setAttribute("data-iv", "stage");
    imgEl = el("img");
    imgEl.setAttribute("data-iv", "img");
    imgEl.alt = "";
    stageEl.appendChild(imgEl);

    vw.appendChild(bar);
    vw.appendChild(stageEl);
    vw.appendChild(el("div", "mok-imgviewer-hint", "點背景或按 Esc 關閉 · 點圖切換 全圖／1:1"));
    document.body.appendChild(vw);

    imgEl.addEventListener("error", function () {
      nameEl.style.color = "#ff8b7a";
      nameEl.textContent = "⚠ 圖片載入失敗（可能已被清除，或該網址不允許讀取）";
    });
    imgEl.addEventListener("click", function (e) {
      e.stopPropagation();
      setScale(!vw.classList.contains("is-actual"));
    });
    vw.addEventListener("click", function (e) {
      var act = (e.target && e.target.getAttribute) ? e.target.getAttribute("data-iv") : null;
      if (act === "close") { close(); return; }
      if (act === "fit") { setScale(false); return; }
      if (act === "one") { setScale(true); return; }
      if (e.target === vw || act === "stage") close();
    });
    document.addEventListener("keydown", function (e) {
      if (!isOpen) return;
      if (e.key === "Escape") { e.preventDefault(); close(); }
    });
    return vw;
  }

  function setScale(actual) {
    if (!vw) return;
    vw.classList.toggle("is-actual", !!actual);
    if (bFit) bFit.classList.toggle("is-on", !actual);
    if (bOne) bOne.classList.toggle("is-on", !!actual);
    if (stageEl) { stageEl.scrollTop = 0; stageEl.scrollLeft = 0; }
  }

  function open(src, name) {
    if (!src) return;
    mk();
    lastFocus = document.activeElement;
    nameEl.style.color = "";
    nameEl.textContent = name || "圖片";
    imgEl.alt = name || "圖片";
    imgEl.src = src;
    if (aNewEl) aNewEl.href = src;
    setScale(false);
    vw.classList.add("is-open");
    isOpen = true;
    document.documentElement.classList.add("mok-imgviewer-lock");
    try { bCloseEl.focus(); } catch (e) {}
  }

  function close() {
    if (!vw || !isOpen) return;
    isOpen = false;
    vw.classList.remove("is-open");
    vw.classList.remove("is-actual");
    try { imgEl.removeAttribute("src"); } catch (e) {}
    document.documentElement.classList.remove("mok-imgviewer-lock");
    try { if (lastFocus && lastFocus.focus) lastFocus.focus(); } catch (e) {}
  }

  window.mokViewImage = open;
  window.mokCloseImageViewer = close;

  /* 委派（capture）：先於 .img-chip 原有的新分頁行為，避免同時彈窗 */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "IMG" || !t.closest) return;
    if (t.getAttribute("data-iv") === "img") return;
    if (!t.closest(OPEN_SEL)) return;
    if (!t.closest("#chatMessages")) return;
    var src = t.currentSrc || t.getAttribute("src") || "";
    if (!src) return;
    e.preventDefault();
    e.stopPropagation();
    var nm = (t.getAttribute("alt") || "").trim();
    if (!nm || nm === "圖片" || /^image$/i.test(nm)) {
      try { nm = decodeURIComponent((new URL(src, location.href)).pathname.split("/").pop() || ""); } catch (err) { nm = ""; }
    }
    if ((nm || "").toLowerCase() === "image") nm = "";
    open(src, nm);
  }, true);
})();

(function () {
  var root = document.documentElement;
  function syncVP() {
    var vv = window.visualViewport;
    var vh = vv ? vv.height : window.innerHeight;
    if (vh) root.style.setProperty('--mok-vh', Math.round(vh) + 'px');
    var inset = 0;
    var scale = vv ? (vv.scale || 1) : 1;
    if (vv && Math.abs(scale - 1) < 0.02) {
      inset = window.innerHeight - (vv.height + vv.offsetTop);
    }
    root.style.setProperty('--mok-kb-inset', (inset > 80 ? Math.round(inset) : 0) + 'px');
  }
  syncVP();
  window.addEventListener('resize', syncVP);
  window.addEventListener('orientationchange', function () { setTimeout(syncVP, 250); });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncVP);
    window.visualViewport.addEventListener('scroll', syncVP);
  }
})();


/* ============================================================
   墊場音（filler beats）
   [indexPage|主人 2026-11-27 指示：頁面回覆前的填空音，工作輪期間先頂住，令對話不冷場|
    新增 MokFiller：送出即排程、首個真實事件即收、三段節奏（自適應首段）、靜音鍵、首次手勢解鎖播放|20261127_0345(HK)]
   ------------------------------------------------------------
   設計要點（2026-11-26 靜修訂，對應實碼，不再寫理想值）：
   1) 首句延遲＝上次「真回覆抵達」延遲的一半，夾 400–1800ms。刻意早於上次延遲，
      確保回覆到達前已有聲音；舊版 lat<1200 → 1500 且每次 stop 都把門檻推更晚，自我強化到不出聲。
   2) 續播（2026-11-27 主人投訴「太煩」後改）：一句播完 → 留白 2.5s 起、逐句拉長至 12s
      → 下一句；輪播 wait／more／almost／think 四句，句句不同；最多 8 句就收，
      之後留白等真回覆。舊版 0.15s 硬接、wait／almost 兩句無限交替，長等待會很吵。
   3) 只有「真答案」才收：reply／error／done。think／tool／狀態／心跳一律繼續填空。
      舊版任何事件都 pause，第一句常播 0.1 秒就被切斷。
   4) 收聲先 220ms 淡出，避免硬切的斷音。
   5) 八句全部用得上：ok／check（首句）、wait／more／almost／think（輪播）、long（等你補充）、done（收尾）。
   6) 文字與聲音同時出：靜音／聽障者一樣看到文字。
   ============================================================ */
var MokFiller = (function () {
    var DIR = 'static/filler/';
    // [indexPage|主人 2026-11-28 指示：各 agent 要用返自己聲底做墊場音|
    //  新增 per-agent 聲底包：static/filler/<agent>/<key>.mp3，以 HEAD 探測是否存在；
    //  該 agent 無自己包 -> 回退全域包，行為與舊版完全一致|20261128_0415(HK)]
    var NO_PACK = Object.create(null);   // 試過 404 的 agent：記住，不再重試
    var PHRASES = {
        ok:     '收到，我即刻開始做。',
        check:  '等我睇下啲資料先。',
        wait:   '呢個要少少時間，你等我一陣。',
        almost: '差啲喇，再等一等。',
        more:   '仲有少少，唔好急。',
        think:  '我睇緊，稍等一陣。',
        done:   '搞好喇，我講返你聽。',
        long:   '我睇完喇，有幾樣嘢想你決定。'
    };
    var MUTE_KEY = 'mok_filler_mute';
    var LAT_KEY  = 'mok_filler_lat';
    var VOL = 0.72;
    // 音檔版本：換聲後必須變，否則瀏覽器會一直播快取的舊聲（主人 2026-11-27 投訴聲音不是靜）
    var VER = '20261128a';
    var GAP = 150;              // 極短間隔（收尾 beat 用）
    // 填充輪播：4 句輪替，句句不同，不會連續播同一句
    var POOL = ['wait', 'more', 'almost', 'think'];
    // 句與句之間留白：首句後 0.7s 立即接第二句（保證不會只播一句），其後逐句拉長到 12s
    var SIL = [300, 900, 1600, 2400, 3600, 5000, 7000, 9000, 9000, 12000, 12000, 15000, 15000, 15000];
    var MAX_BEATS = 14;          // 最多填 8 句就收，之後留白等真回覆（長等待不再無限叫）
    var FADE_MS = 220;          // 收聲淡出，避免硬 pause 的「咔嚓」斷音
    var MAX_RUN_MS = 300000;    // 單輪最多填 5 分鐘，之後交回真回覆／指示器
    var CLOSING_BEAT = true;    // 收尾 beat（done／long）；若日後開「回覆自動朗讀」嫌重疊，改 false 即可
    var _audio = {}, _raw = {}, _runs = {}, _unlocked = false;

    function _muted() {
        try {
            var v = localStorage.getItem(MUTE_KEY);
            // 未設定過：admin 預設開；其他會員預設關（不替別人決定要唔要聲，可自行開啟）
            if (v === null) return !window.MOK_IS_ADMIN;
            return v === '1';
        } catch (e) { return false; }
    }
    function _latency() {
        try { return parseFloat(localStorage.getItem(LAT_KEY) || '0') || 0; } catch (e) { return 0; }
    }
    function _setLatency(ms) {
        try {
            if (!(ms > 0)) return;
            var prev = _latency();
            var next = prev ? Math.round(prev * 0.6 + ms * 0.4) : Math.round(ms);
            localStorage.setItem(LAT_KEY, String(Math.max(300, Math.min(120000, next))));
        } catch (e) {}
    }
    // 首句延遲＝上次「真回覆抵達」延遲的一半，夾在 400–1800ms。
    // 刻意早於上次延遲：回覆到達前要先有聲音，否則等於沒播。
    // （舊版 lat<1200 → 1500ms，比回覆還遲，且每次 stop 都把門檻推得更晚 → 自我強化到完全不出聲）
    function _firstDelay() {
        var lat = _latency();
        if (!lat) return 450;
        return Math.max(400, Math.min(900, Math.round(lat * 0.4)));
    }
    function _packDir(agent) {
        // 未知先試個人包；404 由 _probe／error 記入 NO_PACK，即回退全域包
        return (agent && !NO_PACK[agent]) ? DIR + encodeURIComponent(agent) + '/' : DIR;
    }
    function _url(agent, k) { return _packDir(agent) + k + '.mp3?v=' + VER; }
    // 送出時先 HEAD 探一次（本地 2ms），避免首句用錯包／白播一次
    function _probe(agent) {
        if (!agent || agent in NO_PACK) return;
        try {
            fetch(_url(agent, 'ok'), { method: 'HEAD', cache: 'no-cache' })
                .then(function (r) { if (!r.ok) NO_PACK[agent] = 1; })
                .catch(function () { NO_PACK[agent] = 1; });
        } catch (e) {}
    }
    // 保險網：真係 404 時即刻換回全域包，同一 agent 只換一次
    function _fallback(agent, k, a) {
        if (!agent) return;
        NO_PACK[agent] = 1;            // 記住：之後新開的音源直接走全域包
        try {                          // 已建立的音源即場換 src（可重入，probe 先到都不怕）
            var g = _url(null, k);
            if (a.getAttribute('src') !== g) { a.setAttribute('src', g); a.load(); }
        } catch (e) {}
    }
    function _rawEl(k) {
        if (_raw[k]) return _raw[k];
        var a = new Audio(_url(null, k));
        a.preload = 'auto';
        a.volume = VOL;
        _raw[k] = a;
        return a;
    }
    // per-agent 音源：兩個 agent 同時等，不會搶同一個 <audio> 而互相打斷
    function _el(agent, k) {
        var id = agent + '\u0001' + k;
        if (_audio[id]) return _audio[id];
        var a = new Audio(_url(agent, k));
        a.preload = (k === 'wait' || k === 'more' || k === 'almost' || k === 'think') ? 'auto' : 'metadata';
        a.volume = VOL;
        a.addEventListener('error', function () { _fallback(agent, k, a); });
        _audio[id] = a;
        return a;
    }
    // 瀏覽器自動播放政策：第一次手勢時靜音播 0.01 秒以解鎖，之後計時器才播得聲
    function _unlock() {
        if (_unlocked) return;
        _unlocked = true;
        ['ok', 'wait', 'more', 'almost', 'think'].forEach(function (k) {
            var a = _rawEl(k), v = a.volume;
            try {
                a.volume = 0;
                var p = a.play();
                if (p && p.then) {
                    p.then(function () { try { a.pause(); a.currentTime = 0; a.volume = v; } catch (e) {} })
                     .catch(function () { a.volume = v; });
                } else {
                    a.pause(); a.currentTime = 0; a.volume = v;
                }
            } catch (e) { a.volume = v; }
        });
    }
    function _bubble(agent, key) {
        var host = (typeof currentAssistantDiv !== 'undefined' && currentAssistantDiv[agent])
            ? currentAssistantDiv[agent].querySelector('.think-container') : null;
        if (!host) host = document.getElementById('message-list');
        if (!host) return;
        var old = host.querySelector('.filler-beat');
        if (old) old.remove();
        var box = document.createElement('div');
        box.className = 'filler-beat';
        box.dataset.agent = agent;
        var dot = document.createElement('span'); dot.className = 'filler-dot';
        var txt = document.createElement('span'); txt.className = 'filler-text';
        txt.textContent = PHRASES[key] || '';
        box.appendChild(dot); box.appendChild(txt);
        host.appendChild(box);
        setTimeout(function () {
            box.classList.add('filler-out');
            setTimeout(function () { if (box.parentNode) box.remove(); }, 300);
        }, 3600);
    }
    function _playPhrase(agent, key, cb) {
        var a = _el(agent, key);
        var fin = false, wd = null;
        function end() {
            if (fin) return;
            fin = true;
            try { a.removeEventListener("ended", end); } catch (e) {}
            if (wd) clearTimeout(wd);
            if (cb) { try { cb(); } catch (e) {} }
        }
        try { a.addEventListener("ended", end); } catch (e) {}
        wd = setTimeout(end, 15000);
        try {
            a.addEventListener("loadedmetadata", function once() {
                a.removeEventListener("loadedmetadata", once);
                if (wd) clearTimeout(wd);
                wd = setTimeout(end, Math.ceil((a.duration || 3) * 1000) + 1500);
            });
        } catch (e) {}
        try {
            a.pause(); a.currentTime = 0; a.volume = VOL;
            var p = a.play();
            if (p && p.catch) p.catch(function () { setTimeout(end, 1200); });
        } catch (e) { setTimeout(end, 1200); }
    }
    // 收聲：先 220ms 淡出再 pause＋歸零，不會有硬切的「咔嚓」斷音
    function _fadeOut(agent) {
        var pre = agent + "\u0001";
        Object.keys(_audio).forEach(function (id) {
            if (id.indexOf(pre) !== 0) return;
            var a = _audio[id];
            if (a.paused) return;
            var v0 = a.volume, i = 0, steps = 6;
            var t = setInterval(function () {
                i++;
                try { a.volume = Math.max(0, v0 * (1 - i / steps)); } catch (e) {}
                if (i >= steps) {
                    clearInterval(t);
                    try { a.pause(); a.currentTime = 0; a.volume = VOL; } catch (e) {}
                }
            }, Math.max(20, Math.round(FADE_MS / steps)));
        });
    }
    function _killBubble(agent) {
        var list = document.querySelectorAll(".filler-beat");
        for (var i = 0; i < list.length; i++) {
            if (list[i].dataset.agent === agent) {
                (function (b) {
                    b.classList.add("filler-out");
                    setTimeout(function () { if (b.parentNode) b.remove(); }, 300);
                })(list[i]);
            }
        }
    }
    // 下一句：首句 ok／check，其後 wait／more／almost／think 四句輪替（句句不同）
    function _nextKey(run) {
        if (run.idx === 0) { run.idx = 1; return run.firstKey; }
        return POOL[(run.idx++ - 1) % POOL.length];
    }
    // 填空迴圈：一句播完 → 0.15s 呼吸 → 下一句，直到真回覆／收工／滿 5 分鐘
    function _pump(agent, run) {
        if (_runs[agent] !== run || run.stopped || run.paused) return;
        if (Date.now() - run.t0 > MAX_RUN_MS) return;
        if (run.beats >= MAX_BEATS) return;          // 播夠就停，不再無限循環
        var wi = document.getElementById("workingIndicator");
        if (wi && getComputedStyle(wi).display === "none") return;
        var key = _nextKey(run);
        run.beats += 1;
        _bubble(agent, key);
        _playPhrase(agent, key, function () {
            if (_runs[agent] !== run || run.stopped || run.paused) return;
            // 留白逐句拉長：700 → 1800 → 3000 → 4500 … 最長 12000ms
            var gap = SIL[Math.min(run.beats - 1, SIL.length - 1)] + GAP;
            run.timers.push(setTimeout(function () { _pump(agent, run); }, gap));
        });
    }
    // 一次性 beat：收尾（done）或「等你補充」（long）；不進填空迴圈、不插隊
    function beat(agent, key) {
        if (!CLOSING_BEAT || _muted() || !PHRASES[key]) return;
        if (_runs[agent]) return;
        _bubble(agent, key);
        _playPhrase(agent, key, null);
    }
    function begin(agent, opts) {
        _probe(agent);
        stop(agent, { recordLatency: false, force: true });   // 新一輪：先確保上一輪／收尾 beat 已收聲
        if (_muted()) return;
        var run = {
            t0: Date.now(), timers: [], stopped: false, idx: 0, beats: 0,
            firstKey: (opts && opts.hasFile) ? "check" : "ok"
        };
        _runs[agent] = run;
        try { _el(agent, "wait").load(); _el(agent, "almost").load(); } catch (e) {}
        run.timers.push(setTimeout(function () { _pump(agent, run); }, _firstDelay()));
    }
    function stop(agent, opts) {
        opts = opts || {};
        var run = _runs[agent];
        // 冇 run 就不要亂動音源：收尾 beat 正播時，不可被後續的 stop 切斷
        if (!run && !opts.force) return;
        if (run) {
            run.stopped = true;
            run.timers.forEach(clearTimeout);
            if (run.resumeTimer) { try { clearTimeout(run.resumeTimer); } catch (e) {} }
            delete _runs[agent];
            if (opts.recordLatency !== false) _setLatency(Date.now() - run.t0);
        }
        _fadeOut(agent);
        if (opts.thenPlay) {
            var k2 = opts.thenPlay;
            setTimeout(function () { beat(agent, k2); }, 260);
        }
        _killBubble(agent);
    }
    // ── 暫停 vs 收工（2026-11-27 主人投訴「一分鐘沒第三句」後新增）────────────────
    // reply 首字到達 → 先收聲（不可蓋住真答案），但【不刪 run】。
    // 若 2.5s 內仍無新串流內容（＝正在跑工具／長停頓），自動恢復填空，直到 done 才真收工。
    // 舊版 stop() 一收到 reply 就 delete run，之後 60 秒工具執行完全靜音 → 主人聽到「只有兩句」。
    var RESUME_AFTER_MS = 2500;
    function _armResume(agent, run) {
        if (run.resumeTimer) { try { clearTimeout(run.resumeTimer); } catch (e) {} }
        run.resumeTimer = setTimeout(function () {
            if (_runs[agent] !== run || run.stopped || run.beats >= MAX_BEATS) return;
            if (Date.now() - run.t0 > MAX_RUN_MS) return;
            var wi = document.getElementById("workingIndicator");
            var visible = !!(wi && getComputedStyle(wi).display !== "none");
            var st = (typeof agentStates !== "undefined" && agentStates[agent]) ? agentStates[agent] : null;
            var busy = visible || !!(st && st.isRunning);
            if (!busy) return;                 // 已收工就不吵
            run.paused = false;
            _pump(agent, run);
        }, RESUME_AFTER_MS);
    }
    function pause(agent) {
        if (_muted()) return;
        var run = _runs[agent];
        if (!run || run.stopped) return;
        if (!run.paused) {
            run.paused = true;
            run.timers.forEach(clearTimeout);
            run.timers = [];
            _fadeOut(agent);
            _killBubble(agent);
        }
        _armResume(agent, run);            // 串流中每個字都重置，串流結束才計時
    }
    function _syncBtn() {
        var b = document.getElementById('fillerBtn');
        if (!b) return;
        var m = _muted();
        var ico = b.querySelector('.filler-ico');
        // 用 .mok-emo 包裹，與全站一致：無圖示模式會一併隱藏，不會忽然彈出
        if (ico) {
            ico.textContent = '';
            var em = document.createElement('span');
            em.className = 'mok-emo';
            em.textContent = m ? '🔇' : '🔊';
            ico.appendChild(em);
        }
        // 無圖示模式（body.mok-noemoji）會隱藏 emoji，靠文字交代開關狀態
        var lab = b.querySelector('.btn-label');
        if (lab) lab.textContent = m ? '墊場音·關' : '墊場音';
        b.title = m ? '墊場音：已關（點擊開啟）' : '墊場音：開（點擊關閉）';
        b.classList.toggle('filler-off', m);
    }
    function setMuted(m) {
        try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch (e) {}
        if (m) stop((typeof currentAgent !== 'undefined') ? currentAgent : '', { force: true, recordLatency: false });
        _syncBtn();
    }
    function initBtn() {
        _syncBtn();
        // 權限（MOK_IS_ADMIN）是非同步載入，稍後再同步圖示，免得 admin 一開頁見到 🔇
        setTimeout(_syncBtn, 1200);
        setTimeout(_syncBtn, 3200);
        var b = document.getElementById('fillerBtn');
        if (!b || b.dataset.bound) return;
        b.dataset.bound = '1';
        b.addEventListener('click', function () {
            var next = !_muted();
            setMuted(next);
            try { showQuoteToast(next ? '🔇 墊場音已關' : '🔊 墊場音已開'); } catch (e) {}
        });
    }
    try {
        ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
            document.addEventListener(ev, function () { _unlock(); }, { once: true, passive: true });
        });
        if (document.readyState !== 'loading') setTimeout(initBtn, 0);
        else document.addEventListener('DOMContentLoaded', initBtn);
    } catch (e) {}
    return { begin: begin, stop: stop, pause: pause, beat: beat, setMuted: setMuted, isMuted: _muted, init: initBtn, phrases: PHRASES };
})();

/* idx|2026-12-13(HK)|主人：「唔要公開連結，直接俾工作區嗰個連結，一撳就在工作區打開該份文件」|
   做法：主頁支援 ?rep=<agent>/<日期>/<工作>/<檔>.html（亦可直接傳 /report/… 完整路徑），
   載入後把右側工作區（#toolsContent）指向該報告；仍然走 /report/ 的登入閘，不新增任何公開入口。
   無 ?rep= 參數＝零改動（不改任何既有函式；只在檔尾新增此 IIFE）。 */
(function () {
    var raw = '';
    try { raw = new URLSearchParams(location.search).get('rep') || ''; } catch (e) { return; }
    if (!raw) return;
    var src = raw.charAt(0) === '/' ? raw : '/report/' + raw;
    var tries = 0;
    function paint() {
        if (tries++ > 14) return;
        var box = document.getElementById('toolsContent');
        if (!box) return;
        var cur = box.querySelector('iframe[data-mok-deep]');
        if (cur && cur.getAttribute('src') === src) return;
        var p = document.getElementById('toolsPanel');
        if (p) p.classList.add('mobile-open');
        box.innerHTML = '';
        var f = document.createElement('iframe');
        f.setAttribute('data-mok-deep', '1');
        f.src = src;
        f.style.cssText = 'width:100%;height:100%;border:none;border-radius:8px;background:#fff;';
        box.appendChild(f);
    }
    function kick() {
        paint();
        [300, 900, 1800, 3000].forEach(function (ms) { setTimeout(paint, ms); });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', kick); else kick();
    window.addEventListener('mok:perm', function () { setTimeout(paint, 250); });
    window.addEventListener('mok:toolperm', function () { setTimeout(paint, 250); });
})();
