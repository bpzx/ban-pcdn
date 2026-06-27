// ==UserScript==
// @name         Bilibili 彻底禁用 PCDN (深度防御版)
// @namespace    https://github.com/bpzx/ban-pcdn
// @version      1.0.0
// @license      MIT
// @description  15层深度防御：按页面类型分级防护，不影响账号/动态等非视频页
// @author       Anya
// @icon         https://static.hdslb.com/images/favicon.ico
// @match        https://*.bilibili.com/*
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const NAME = 'BiliPCDN-Kill';
  const log = (msg, ...args) => console.log(`[${NAME}]`, msg, ...args);
  const warn = (msg, ...args) => console.warn(`[${NAME}]`, msg, ...args);

  const w = unsafeWindow;
  if (!w) { console.error(`[${NAME}] unsafeWindow unavailable`); return; }

  // ═══════════════════════════
  // 页面类型判断 — 只在需要的地方启用重型防御
  // ═══════════════════════════
  const href = location.href;
  const isVideoPage = href.includes('www.bilibili.com/video/') || href.includes('www.bilibili.com/list/');
  const isBangumiPage = href.includes('www.bilibili.com/bangumi/play/');
  const isLivePage = href.includes('live.bilibili.com') || href.includes('www.bilibili.com/blackboard/live/');
  const isHomepage = href === 'https://www.bilibili.com/' || href === 'https://www.bilibili.com';
  const needFullDefense = isVideoPage || isBangumiPage || isLivePage;
  const needIframeDefense = needFullDefense || isHomepage;

  log(`📍 ${isVideoPage ? '视频' : isBangumiPage ? '番剧' : isLivePage ? '直播' : isHomepage ? '首页' : '其他'}页面 — ${needFullDefense ? '完整' : needIframeDefense ? '轻量' : '最小'}防御`);

  // ═══════════════════════════════════════════
  // PCDN 识别 — 域名 / IP / 路径匹配
  // ═══════════════════════════════════════════

  const PCDN_HOST_RE = [
    /mcdn\.bilivideo\.(com|cn|net)/i,
    /szbdyd\.com/i,
    /pcdn\.biliapi\.net/i,
    /mountaintoys\.cn/i,
    /edge\.mountaintoys\.cn/i,
    /smtcdns\.net/i,
    /h2\.smtcdns\.net/i,
    /(cn-[a-z]{2,4}-[a-z]{2,4}-[a-z]{1,3}-v-\d+\.bilivideo\.(com|cn))/i,
    /([a-zA-Z0-9]+\.mcdn\.bilivideo\.(com|cn|net))/i,
  ];

  const PCDN_PATH_RE = [/\/v1\/resource/i];

  function isPCDNHost(h) { return h && PCDN_HOST_RE.some(r => r.test(h)); }

  function isPCDNUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      const u = new URL(url, location.origin);
      if (isPCDNHost(u.host)) return true;
      if (PCDN_PATH_RE.some(r => r.test(u.pathname)) &&
          /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(u.hostname)) return true;
      return false;
    } catch (e) {
      return PCDN_HOST_RE.some(r => r.test(url)) || PCDN_PATH_RE.some(r => r.test(url));
    }
  }

  // ═══════════════════════════════════════════
  // URL 过滤工具
  // ═══════════════════════════════════════════

  function filterPCDNUrls(urls) {
    if (!Array.isArray(urls)) return urls;
    const f = urls.filter(u => !isPCDNUrl(u));
    return (f.length === 0 && urls.length > 0) ? urls : f;
  }

  function cleanMediaItem(media) {
    if (!media) return;
    const s = new Set();
    if (media.baseUrl && media.baseUrl.startsWith('http')) s.add(media.baseUrl);
    if (media.base_url && media.base_url.startsWith('http')) s.add(media.base_url);
    if (media.backupUrl) media.backupUrl.forEach(u => u && u.startsWith('http') && s.add(u));
    if (media.backup_url) media.backup_url.forEach(u => u && u.startsWith('http') && s.add(u));
    const clean = filterPCDNUrls([...s]);
    media.baseUrl = clean[0] || '';
    media.base_url = media.baseUrl;
    media.backupUrl = clean.slice(1);
    media.backup_url = media.backupUrl;
  }

  function cleanDurl(durl) {
    if (!durl) return;
    const all = [durl.url].filter(Boolean);
    if (durl.backup_url) all.push(...durl.backup_url.filter(Boolean));
    const clean = filterPCDNUrls(all);
    durl.url = clean[0] || '';
    durl.backup_url = clean.slice(1);
  }

  function cleanVideoPlayData(d) {
    if (!d) return;
    if (d.dash) {
      if (d.dash.video) d.dash.video.forEach(cleanMediaItem);
      if (d.dash.audio) d.dash.audio.forEach(cleanMediaItem);
      if (d.dash.dolby?.audio) d.dash.dolby.audio.forEach(cleanMediaItem);
      if (d.dash.flac?.audio) cleanMediaItem(d.dash.flac.audio);
    }
    if (d.durl) Array.isArray(d.durl) ? d.durl.forEach(cleanDurl) : cleanDurl(d.durl);
  }

  function cleanPlayInfo(pi) {
    if (!pi) return;
    if (pi.data) cleanVideoPlayData(pi.data);
    if (pi.result) {
      const vi = pi.result.video_info;
      if (vi) {
        cleanVideoPlayData(vi);
        if (vi.durls) vi.durls.forEach(g => { if (g.durl) Array.isArray(g.durl) ? g.durl.forEach(cleanDurl) : cleanDurl(g.durl); });
      }
    }
  }

  function cleanLivePlayurlInfo(pl) {
    if (!pl) return;
    if (pl.p2p_data) { pl.p2p_data.m_p2p = false; pl.p2p_data.m_servers = null; }
    if (pl.stream) {
      pl.stream.forEach(s => {
        if (s.format) s.format.forEach(f => {
          if (f.codec) f.codec.forEach(c => {
            if (c.url_info) c.url_info = c.url_info.filter(ui => !isPCDNHost(ui.host));
          });
        });
      });
    }
  }

  // ═══════════════════════════════════════════
  // L1: 禁用 WebRTC API (所有页面)
  // ═══════════════════════════════════════════

  function killWebRTC() {
    const errFn = () => Promise.reject(new Error('WebRTC disabled'));
    const fake = {
      close() {}, createOffer: errFn, createAnswer: errFn,
      setLocalDescription: errFn, setRemoteDescription: errFn,
      addIceCandidate: errFn, createDataChannel() { return null; },
      addTrack() {}, removeTrack() {},
      getSenders() { return []; }, getReceivers() { return []; },
      getStats: errFn,
      iceConnectionState: 'closed', connectionState: 'closed', signalingState: 'closed',
      localDescription: null, remoteDescription: null,
      addEventListener() {}, removeEventListener() {},
    };
    const FakeRTC = function () { /* silently blocked */ return fake; };

    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
      try { Object.defineProperty(w, name, { value: FakeRTC, configurable: true, writable: true }); }
      catch (e) { try { w[name] = FakeRTC; } catch (e2) {} }
    }
    try { Object.defineProperty(w, 'RTCDataChannel', { value: () => null, configurable: true, writable: true }); } catch (e) {}
    try { w.navigator.mediaDevices.getUserMedia = errFn; } catch (e) {}
    log('✅ L1 WebRTC');
  }

  // ═══════════════════════════════════════════
  // L2-L3: SSR 数据拦截 (仅视频/番剧/直播)
  // ═══════════════════════════════════════════

  function hookPlayInfo() {
    if (!needFullDefense) { log('⏭️ L2 __playinfo__ (skip, not video page)'); return; }
    let _pi = w.__playinfo__;
    Object.defineProperty(w, '__playinfo__', {
      get() { return _pi; },
      set(v) { log('🎬 __playinfo__'); cleanPlayInfo(v); _pi = v; },
      configurable: true
    });
    if (_pi) { cleanPlayInfo(_pi); }
    log('✅ L2 __playinfo__');
  }

  function hookLiveInfo() {
    if (!needFullDefense) { log('⏭️ L3 __NEPTUNE_IS_MY_WAIFU__ (skip)'); return; }
    let _np = w.__NEPTUNE_IS_MY_WAIFU__;
    Object.defineProperty(w, '__NEPTUNE_IS_MY_WAIFU__', {
      get() { return _np; },
      set(v) {
        log('📺 __NEPTUNE_IS_MY_WAIFU__');
        const pu = v?.roomInitRes?.data?.playurl_info?.playurl;
        if (pu) cleanLivePlayurlInfo(pu);
        _np = v;
      },
      configurable: true
    });
    if (_np) { const pu = _np.roomInitRes?.data?.playurl_info?.playurl; if (pu) cleanLivePlayurlInfo(pu); }
    log('✅ L3 __NEPTUNE_IS_MY_WAIFU__');
  }

  // ═══════════════════════════════════════════
  // L4-L5: XHR / Fetch 拦截 (仅视频/番剧/直播)
  // ═══════════════════════════════════════════

  function hookXHR() {
    if (!needFullDefense) { log('⏭️ L4 XHR (skip)'); return; }
    const OX = w.XMLHttpRequest;
    if (!OX) return;
    const oOpen = OX.prototype.open, oSend = OX.prototype.send;

    const APIS = [
      'api.bilibili.com/x/player/wbi/playurl', 'api.bilibili.com/x/player/playurl',
      'api.bilibili.com/x/player/v2', 'api.bilibili.com/pgc/player/web/v2/playurl',
      'api.bilibili.com/pgc/player/web/playurl', 'api.bilibili.com/pgc/player/api/playurl',
      'api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo',
      'api.live.bilibili.com/room/v1/Room/playUrl',
      'api.live.bilibili.com/xlive/web-room/v1/index/getH5InfoByRoom',
      'api.live.bilibili.com/room/v1/Room/get_info',
      'api.live.bilibili.com/xlive/web-ucenter/v2/room/playUrl',
    ];

    OX.prototype.open = function (method, url, ...args) {
      this._bili_url = (typeof url === 'string') ? url : '';
      return oOpen.call(this, method, url, ...args);
    };

    OX.prototype.send = function (...args) {
      const xhr = this, url = xhr._bili_url;
      if (url && APIS.some(a => url.includes(a))) {
        const isLive = url.includes('live');
        log(`📡 XHR ${isLive ? '直播' : '视频/番剧'}`);
        const desc = Object.getOwnPropertyDescriptor(OX.prototype, 'responseText');
        const getter = desc?.get;
        if (getter) {
          Object.defineProperty(xhr, 'responseText', {
            get() {
              const raw = getter.call(xhr);
              try {
                const json = JSON.parse(raw);
                if (isLive) { const pu = json.data?.playurl_info?.playurl; if (pu) cleanLivePlayurlInfo(pu); }
                else { cleanPlayInfo(json); }
                return JSON.stringify(json);
              } catch (e) { return raw; }
            }, configurable: true
          });
        }
      }
      return oSend.apply(xhr, args);
    };
    log('✅ L4 XHR');
  }

  function hookFetch() {
    if (!needFullDefense) { log('⏭️ L5 Fetch (skip)'); return; }
    const oFetch = w.fetch;
    if (!oFetch) return;

    const APIS = [
      'api.bilibili.com/x/player/wbi/playurl', 'api.bilibili.com/x/player/playurl',
      'api.bilibili.com/x/player/v2', 'api.bilibili.com/pgc/player/web/v2/playurl',
      'api.bilibili.com/pgc/player/web/playurl', 'api.bilibili.com/pgc/player/api/playurl',
      'api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo',
      'api.live.bilibili.com/room/v1/Room/playUrl',
    ];

    w.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input?.url || '');
      if (url && APIS.some(a => url.includes(a))) {
        const isLive = url.includes('live');
        log(`📡 Fetch ${isLive ? '直播' : '视频/番剧'}`);
        return oFetch.call(this, input, init).then(resp => {
          const origJson = resp.json.bind(resp);
          resp.json = () => origJson().then(json => {
            if (isLive) { const pu = json.data?.playurl_info?.playurl; if (pu) cleanLivePlayurlInfo(pu); }
            else { cleanPlayInfo(json); }
            return json;
          });
          return resp;
        });
      }
      return oFetch.call(this, input, init);
    };
    log('✅ L5 Fetch');
  }

  // ═══════════════════════════════════════════
  // L6: 拦截 Video.src (仅视频/番剧/直播)
  // ═══════════════════════════════════════════

  function hookVideoElement() {
    if (!needFullDefense) { log('⏭️ L6 Video.src (skip)'); return; }
    const MediaProto = w.HTMLMediaElement?.prototype;
    if (!MediaProto) return;
    const srcDesc = Object.getOwnPropertyDescriptor(MediaProto, 'src');
    if (!srcDesc?.set) return;
    const origSet = srcDesc.set;
    Object.defineProperty(MediaProto, 'src', {
      get: srcDesc.get || function () { return this.getAttribute('src'); },
      set(v) {
        if (typeof v === 'string' && isPCDNUrl(v)) {
          log(`🚫 Video.src PCDN blocked: ${v.substring(0, 80)}`);
          return;
        }
        return origSet.call(this, v);
      },
      configurable: true
    });
    log('✅ L6 Video.src');
  }

  // ═══════════════════════════════════════════
  // L7: Service Worker 清理 (所有页面)
  // ═══════════════════════════════════════════

  function killServiceWorker() {
    if (!('serviceWorker' in navigator)) { log('⏭️ L7 SW (skip)'); return; }
    navigator.serviceWorker.getRegistrations().then(regs => {
      regs.forEach(r => { if (r.scope.includes('bilibili.com')) r.unregister().then(() => log(`🗑️ SW: ${r.scope}`)); });
    }).catch(() => {});
    const origReg = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = function (url, opts) {
      if (typeof url === 'string' && /pcdn|mcdn|p2p|seeder/i.test(url)) {
        log(`🚫 SW register blocked: ${url}`); return Promise.reject(new Error('blocked'));
      }
      return origReg(url, opts);
    };
    log('✅ L7 SW');
  }

  // ═══════════════════════════════════════════
  // L8-L9: WebSocket / EventSource 拦截 (所有页面)
  // ═══════════════════════════════════════════

  function hookWebSocket() {
    const OWS = w.WebSocket;
    if (!OWS) return;
    const BLK = [/p2p/i, /pcdn/i, /mcdn/i, /szbdyd/i, /seeder/i, /peer/i, /smtcdns/i];
    w.WebSocket = function (url, proto) {
      if (typeof url === 'string' && BLK.some(r => r.test(url))) {
        log(`🚫 WS blocked: ${url.substring(0, 60)}`);
        return { close() {}, send() {}, readyState: 3, addEventListener() {} };
      }
      return new OWS(url, proto);
    };
    w.WebSocket.prototype = OWS.prototype;
    w.WebSocket.CONNECTING = 0; w.WebSocket.OPEN = 1; w.WebSocket.CLOSING = 2; w.WebSocket.CLOSED = 3;
    log('✅ L8 WebSocket');
  }

  function hookEventSource() {
    const OES = w.EventSource;
    if (!OES) return;
    w.EventSource = function (url, cfg) {
      if (typeof url === 'string' && /p2p|pcdn|mcdn|seeder|smtcdns/i.test(url)) {
        log(`🚫 SSE blocked: ${url.substring(0, 60)}`);
        return { close() {}, readyState: 2, addEventListener() {} };
      }
      return new OES(url, cfg);
    };
    w.EventSource.prototype = OES.prototype;
    w.EventSource.CONNECTING = 0; w.EventSource.OPEN = 1; w.EventSource.CLOSED = 2;
    log('✅ L9 EventSource');
  }

  // ═══════════════════════════════════════════
  // L10: createElement Hook (仅首页/视频/直播)
  // ═══════════════════════════════════════════

  function hookCreateElement() {
    if (!needIframeDefense) { log('⏭️ L10 createElement (skip)'); return; }
    const origCE = w.document.createElement.bind(w.document);

    w.document.createElement = function (tagName, options) {
      const el = origCE(tagName, options);
      const tag = tagName.toLowerCase();

      if (tag === 'script') {
        const scriptSrcDesc = Object.getOwnPropertyDescriptor(w.HTMLScriptElement.prototype, 'src');
        if (scriptSrcDesc?.set) {
          const origSet = scriptSrcDesc.set;
          Object.defineProperty(el, 'src', {
            get() { return el.getAttribute('src'); },
            set(v) {
              if (typeof v === 'string' && /pcdn|mcdn|p2p|seeder|reward|leader-election/i.test(v)) {
                log(`🚫 PCDN script blocked: ${v.substring(0, 80)}`);
                return;
              }
              return origSet.call(el, v);
            },
            configurable: true
          });
        }
      }

      if (tag === 'iframe') {
        const iframeSrcDesc = Object.getOwnPropertyDescriptor(w.HTMLIFrameElement.prototype, 'src');
        if (iframeSrcDesc?.set) {
          const origSet = iframeSrcDesc.set;
          Object.defineProperty(el, 'src', {
            get() { return el.getAttribute('src'); },
            set(v) {
              if (typeof v === 'string' && (v.includes('leader-election') || v.includes('cols/iframe') || v.includes('seed/jinkela'))) {
                log(`🚫 PCDN iframe blocked: ${v.substring(0, 80)}`);
                return;
              }
              return origSet.call(el, v);
            },
            configurable: true
          });
        }
        const origSetAttr = el.setAttribute.bind(el);
        el.setAttribute = function (name, value) {
          if (name === 'src' && typeof value === 'string' &&
              (value.includes('leader-election') || value.includes('cols/iframe') || value.includes('seed/jinkela'))) {
            log(`🚫 PCDN iframe setAttribute blocked: ${value.substring(0, 80)}`);
            return;
          }
          return origSetAttr(name, value);
        };
      }

      return el;
    };
    log('✅ L10 createElement');
  }

  // ═══════════════════════════════════════════
  // L11: 移除已存在的 PCDN iframe (仅首页/视频/直播)
  // ═══════════════════════════════════════════

  function removeExistingPCDNIframes() {
    if (!needIframeDefense) { log('⏭️ L11 iframe cleanup (skip)'); return; }
    const clean = () => {
      const iframes = w.document.querySelectorAll('iframe');
      iframes.forEach(f => {
        const src = f.src || '';
        if (src.includes('leader-election') || src.includes('cols/iframe') || src.includes('seed/jinkela')) {
          log(`🗑️ removed PCDN iframe: ${src.substring(0, 80)}`);
          f.remove();
        }
      });
    };
    clean();
    setInterval(clean, 2000);
    log('✅ L11 iframe cleanup');
  }

  // ═══════════════════════════════════════════
  // L12: BroadcastChannel (仅视频/番剧/直播)
  // ═══════════════════════════════════════════
  // ⚠️ 注意: /leader|election|seed/ 等 pattern 可能太宽，这里改用更精确的匹配

  function killBroadcastChannel() {
    if (!needFullDefense) { log('⏭️ L12 BroadcastChannel (skip)'); return; }
    const OrigBC = w.BroadcastChannel;
    if (!OrigBC) return;
    // 精确匹配 PCDN 相关频道，避免误伤
    const BLK = [/p2p/i, /pcdn/i, /mcdn/i, /seeder/i, /leader-election/i, /election/i, /peer/i];

    w.BroadcastChannel = function (name) {
      if (BLK.some(r => r.test(String(name)))) {
        log(`🚫 BC blocked: ${name}`);
        return { name, postMessage() {}, addEventListener() {}, removeEventListener() {}, close() {}, onmessage: null };
      }
      return new OrigBC(name);
    };
    w.BroadcastChannel.prototype = OrigBC.prototype;

    const oAE = OrigBC.prototype?.addEventListener;
    if (oAE) {
      OrigBC.prototype.addEventListener = function (type, fn, opts) {
        if (BLK.some(r => r.test(String(this.name)))) { return; }
        return oAE.call(this, type, fn, opts);
      };
    }
    log('✅ L12 BroadcastChannel');
  }

  // ═══════════════════════════════════════════
  // L13: Web Locks API (仅视频/番剧/直播)
  // ═══════════════════════════════════════════

  function killWebLocks() {
    if (!needFullDefense) { log('⏭️ L13 WebLocks (skip)'); return; }
    const locks = w.navigator?.locks;
    if (!locks) return;
    const BLK = [/p2p/i, /pcdn/i, /mcdn/i, /seeder/i, /leader-election/i, /election/i, /peer/i];

    const origReq = locks.request.bind(locks);
    locks.request = function (name, cb) {
      if (typeof name === 'string' && BLK.some(r => r.test(name))) {
        log(`🚫 WebLock blocked: ${name}`);
        return Promise.reject(new Error('WebLock blocked'));
      }
      return origReq(name, cb);
    };

    const origQuery = locks.query?.bind(locks);
    if (origQuery) {
      locks.query = () => origQuery().then(r => {
        const filt = arr => arr?.filter(l => !BLK.some(r => r.test(l.name || '')));
        return { held: filt(r.held), pending: filt(r.pending) };
      });
    }
    log('✅ L13 WebLocks');
  }

  // ═══════════════════════════════════════════
  // L14: localStorage 清理 (仅视频/番剧/直播)
  // ═══════════════════════════════════════════
  // ⚠️ 去掉了 /reward/i (可能误伤账号页积分/奖励数据)
  // ⚠️ 去掉了 /seed/i (太宽，seed/jinkela 已由 iframe 层拦截)

  function cleanLocalStorage() {
    if (!needFullDefense) { log('⏭️ L14 localStorage (skip)'); return; }
    const BLK = [/p2p/i, /pcdn/i, /mcdn/i, /seeder/i, /leader-election/i, /peer/i, /smtcdns/i];

    const clean = () => {
      try {
        const keys = Object.keys(localStorage);
        let n = 0;
        for (const k of keys) {
          if (BLK.some(r => r.test(k))) { localStorage.removeItem(k); n++; }
        }
        if (n) log(`🧹 localStorage cleaned ${n} PCDN entries`);
      } catch (e) {}
    };
    clean();
    setInterval(clean, 60000);

    const oSet = localStorage.setItem.bind(localStorage);
    localStorage.setItem = function (k, v) {
      if (BLK.some(r => r.test(k))) { log(`🚫 localStorage.setItem blocked: ${k}`); return; }
      return oSet(k, v);
    };

    w.addEventListener('message', function (e) {
      if (e.data && (e.data.type === 'COLS_SET' || e.data.type === 'COLS_GET') &&
          e.data.key && BLK.some(r => r.test(e.data.key))) {
        log(`🚫 COLS operation blocked: ${e.data.type} ${e.data.key}`);
        e.stopImmediatePropagation();
      }
    }, true);

    log('✅ L14 localStorage');
  }

  // ═══════════════════════════════════════════
  // L15: ParentLeaderElection 构造器 (仅首页/视频/直播)
  // ═══════════════════════════════════════════

  function killParentLeaderElection() {
    if (!needIframeDefense) { log('⏭️ L15 ParentLeaderElection (skip)'); return; }
    const check = () => {
      for (const t of ['ParentLeaderElection', 'IframeLeaderElection']) {
        if (w[t]) {
          log(`🚫 nuking ${t}`);
          try { Object.defineProperty(w, t, { value: function () { throw new Error('PCDN disabled'); }, configurable: true }); }
          catch (e) { delete w[t]; w[t] = function () {}; }
        }
      }
    };
    check();
    setInterval(check, 10000);
    log('✅ L15 ParentLeaderElection');
  }

  // ═══════════════════════════════════════════
  // 定期巡检 (所有页面)
  // ═══════════════════════════════════════════

  function setupGuard() {
    setInterval(() => {
      if (w.RTCPeerConnection?.prototype?.createDataChannel) {
        try {
          const c = new w.RTCPeerConnection();
          if (c && typeof c.createOffer === 'function') {
            c.createOffer().then(() => { log('🔄 WebRTC restored, re-killing'); killWebRTC(); }, () => {});
          }
        } catch (e) {}
      }
    }, 15000);
    log('✅ guard');
  }

  // ═══════════════════════════════════════════
  // 执行
  // ═══════════════════════════════════════════

  try {
    log('🚀 v3.2 PCDN defense initializing...');

    killWebRTC();               // L1  (所有页面)
    hookPlayInfo();             // L2  (视频/番剧/直播)
    hookLiveInfo();             // L3  (视频/番剧/直播)
    hookXHR();                  // L4  (视频/番剧/直播)
    hookFetch();                // L5  (视频/番剧/直播)
    hookVideoElement();         // L6  (视频/番剧/直播)
    killServiceWorker();        // L7  (所有页面)
    hookWebSocket();            // L8  (所有页面)
    hookEventSource();          // L9  (所有页面)
    hookCreateElement();        // L10 (首页/视频/直播)
    removeExistingPCDNIframes();// L11 (首页/视频/直播)
    killBroadcastChannel();     // L12 (视频/番剧/直播)
    killWebLocks();             // L13 (视频/番剧/直播)
    cleanLocalStorage();        // L14 (视频/番剧/直播)
    killParentLeaderElection(); // L15 (首页/视频/直播)
    setupGuard();

    log('✅ Defense ready!');
  } catch (e) {
    console.error(`[${NAME}] init failed:`, e);
  }

})();