// ==UserScript==
// @name         抖音/抖音直播 彻底禁用 PCDN
// @namespace    https://github.com/bpzx/ban-pcdn
// @version      1.0.0
// @license      MIT
// @description  禁用抖音网页版的 PCDN/P2P 上传：WebRTC + x-storage-web iframe + Service Worker + WebSocket + BroadcastChannel
// @author       Anya
// @icon         https://p-pc-weboff.byteimg.com/tos-cn-i-9r5gewecjs/favicon.png
// @match        https://*.douyin.com/*
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const NAME = 'DouyinPCDN-Kill';
  const log = (msg, ...args) => console.log(`[${NAME}]`, msg, ...args);
  const warn = (msg, ...args) => console.warn(`[${NAME}]`, msg, ...args);

  const w = unsafeWindow;
  if (!w) { console.error(`[${NAME}] unsafeWindow unavailable`); return; }

  // ═══════════════════════════
  // 页面类型判断
  // ═══════════════════════════
  const href = location.href;
  const isLivePage = href.includes('live.douyin.com');
  const isJingxuan = href.includes('douyin.com/jingxuan');
  const isVideoPage = href.includes('douyin.com/video/') || href.includes('douyin.com/user/');
  const needFullDefense = isLivePage || isJingxuan || isVideoPage;

  log(`📍 ${isLivePage ? '直播' : isJingxuan ? '精选' : isVideoPage ? '视频/用户' : '其他'}页面 — ${needFullDefense ? '完整' : '最小'}防御`);

  // ═══════════════════════════════════════════
  // L1: 禁用 WebRTC API (所有页面)
  // ═══════════════════════════════════════════
  // 注意：与 GreasyFork #574129 不同，这里用 reject 而非 resolve
  // resolve() 会让抖音以为 P2P 连接成功，reject() 才是真正阻止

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
    const FakeRTC = function () { return fake; };

    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
      try { Object.defineProperty(w, name, { value: FakeRTC, configurable: true, writable: true }); }
      catch (e) { try { w[name] = FakeRTC; } catch (e2) {} }
    }
    try { Object.defineProperty(w, 'RTCDataChannel', { value: () => null, configurable: true, writable: true }); } catch (e) {}
    try { w.navigator.mediaDevices.getUserMedia = errFn; } catch (e) {}
    log('✅ L1 WebRTC');
  }

  // ═══════════════════════════════════════════
  // L2: Service Worker 清理 (所有页面)
  // ═══════════════════════════════════════════

  function killServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.getRegistrations().then(regs => {
      regs.forEach(r => {
        if (r.scope.includes('douyin.com')) {
          r.unregister().then(() => log(`🗑️ SW: ${r.scope}`));
        }
      });
    }).catch(() => {});
    const origReg = navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register = function (url, opts) {
      if (typeof url === 'string' && /pcdn|p2p|sw\.js|worker\.js/i.test(url)) {
        log(`🚫 SW blocked: ${url}`);
        return Promise.reject(new Error('blocked'));
      }
      return origReg(url, opts);
    };
    log('✅ L2 SW');
  }

  // ═══════════════════════════════════════════
  // L3-L4: WebSocket / EventSource 拦截 (所有页面)
  // ═══════════════════════════════════════════

  function hookWebSocket() {
    const OWS = w.WebSocket;
    if (!OWS) return;
    // 抖音直播 PCDN WS 特征
    const BLK = [/p2p/i, /pcdn/i, /amemv\.com/i, /snssdk\.com.*\/webcast/i,
                 /webcast3-core/i, /webcast3-normal/i, /push-rtmp/i,
                 /pull-flv/i, /flive\.douyincdn/i];
    w.WebSocket = function (url, proto) {
      const urlStr = typeof url === 'string' ? url : '';
      if (BLK.some(r => r.test(urlStr))) {
        log(`🚫 WS blocked: ${urlStr.substring(0, 60)}`);
        return { close() {}, send() {}, readyState: 3, addEventListener() {} };
      }
      return new OWS(url, proto);
    };
    w.WebSocket.prototype = OWS.prototype;
    w.WebSocket.CONNECTING = 0; w.WebSocket.OPEN = 1; w.WebSocket.CLOSING = 2; w.WebSocket.CLOSED = 3;
    log('✅ L3 WebSocket');
  }

  function hookEventSource() {
    const OES = w.EventSource;
    if (!OES) return;
    w.EventSource = function (url, cfg) {
      const urlStr = typeof url === 'string' ? url : '';
      if (/p2p|pcdn|pull-flv|push-rtmp|webcast/i.test(urlStr)) {
        log(`🚫 SSE blocked: ${urlStr.substring(0, 60)}`);
        return { close() {}, readyState: 2, addEventListener() {} };
      }
      return new OES(url, cfg);
    };
    w.EventSource.prototype = OES.prototype;
    w.EventSource.CONNECTING = 0; w.EventSource.OPEN = 1; w.EventSource.CLOSED = 2;
    log('✅ L4 EventSource');
  }

  // ═══════════════════════════════════════════
  // L5: 拦截 x-storage-web iframe (ByteDance 跨域存储桥)
  // ═══════════════════════════════════════════
  // CDP 发现抖音加载了隐藏 iframe:
  // https://lf-zt.douyin.com/obj/uc-assets/zt/@byted/x-storage-web/4.0.3/dist/latest/index.html
  // 这是字节跳动的跨域 localStorage 桥 (类似 B站的 COLS)

  function killXStorageIframe() {
    const origCE = w.document.createElement.bind(w.document);

    w.document.createElement = function (tagName, options) {
      const el = origCE(tagName, options);

      if (tagName.toLowerCase() === 'iframe') {
        const iframeSrcDesc = Object.getOwnPropertyDescriptor(w.HTMLIFrameElement.prototype, 'src');
        if (iframeSrcDesc?.set) {
          const origSet = iframeSrcDesc.set;
          Object.defineProperty(el, 'src', {
            get() { return el.getAttribute('src'); },
            set(v) {
              if (typeof v === 'string' && (v.includes('x-storage-web') || v.includes('@byted/x-storage'))) {
                log(`🚫 x-storage iframe blocked: ${v.substring(0, 80)}`);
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
              (value.includes('x-storage-web') || value.includes('@byted/x-storage'))) {
            log(`🚫 x-storage iframe setAttr blocked`);
            return;
          }
          return origSetAttr(name, value);
        };
      }
      return el;
    };
    log('✅ L5 x-storage iframe');
  }

  // ═══════════════════════════════════════════
  // L6: 移除已存在的 x-storage iframe (兜底)
  // ═══════════════════════════════════════════

  function removeExistingXStorage() {
    const clean = () => {
      const iframes = w.document.querySelectorAll('iframe');
      iframes.forEach(f => {
        const src = f.src || '';
        if (src.includes('x-storage-web') || src.includes('@byted/x-storage')) {
          log(`🗑️ removed x-storage iframe: ${src.substring(0, 80)}`);
          f.remove();
        }
      });
    };
    clean();
    setInterval(clean, 2000);
    log('✅ L6 x-storage cleanup');
  }

  // ═══════════════════════════════════════════
  // L7: BroadcastChannel 拦截 (仅直播/精选/视频页)
  // ═══════════════════════════════════════════

  function killBroadcastChannel() {
    if (!needFullDefense) { log('⏭️ L7 BroadcastChannel (skip)'); return; }
    const OrigBC = w.BroadcastChannel;
    if (!OrigBC) return;
    const BLK = [/p2p/i, /pcdn/i, /webcast/i, /live.*peer/i, /seeder/i, /amemv/i, /snssdk/i];

    w.BroadcastChannel = function (name) {
      if (BLK.some(r => r.test(String(name)))) {
        log(`🚫 BC blocked: ${name}`);
        return { name, postMessage() {}, addEventListener() {}, removeEventListener() {}, close() {}, onmessage: null };
      }
      return new OrigBC(name);
    };
    w.BroadcastChannel.prototype = OrigBC.prototype;
    log('✅ L7 BroadcastChannel');
  }

  // ═══════════════════════════════════════════
  // L8: 定期巡检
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
    log('🚀 Douyin PCDN defense initializing...');

    killWebRTC();              // L1
    killServiceWorker();       // L2
    hookWebSocket();           // L3
    hookEventSource();         // L4
    killXStorageIframe();      // L5
    removeExistingXStorage();  // L6
    killBroadcastChannel();    // L7 (仅直播/精选/视频)
    setupGuard();

    log('✅ All defenses ready!');
    log('📋 L1:WebRTC L2:SW L3:WebSocket L4:EventSource L5:x-storage-iframe L6:iframe-cleanup L7:BroadcastChannel');
  } catch (e) {
    console.error(`[${NAME}] init failed:`, e);
  }

})();