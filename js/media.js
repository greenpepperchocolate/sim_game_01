/*
 * SimMedia — 動画・画像の表示。ファイルが無い時は「どのファイルを置けばいいか」を示す代わりの絵を出す。
 */
(function (root) {
  "use strict";
  const VIDEO = /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i;
  const AUDIO = /\.(mp3|ogg|wav|m4a|aac)(\?|#|$)/i;
  const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
  // 拡張子はパスの部分で判定する。パスに拡張子が無い URL（?file=a.mp4 など）だけ、全体から探す
  const kindOf = url => {
    if (!url) return "none";
    const path = String(url).split(/[?#]/)[0];
    const target = VIDEO.test(path) || AUDIO.test(path) || IMAGE.test(path) ? path : url;
    return VIDEO.test(target) ? "video" : AUDIO.test(target) ? "audio" : "image";
  };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /** container に url を表示する。失敗したら onMissing(url) を呼ぶ */
  function mount(container, url, opt) {
    opt = opt || {};
    const kind = kindOf(url);
    // 使い回すのは画像・動画だけ。「置くファイル」の案内が残っている時は、置いた後に読み直せるようにする
    const prev = container.firstChild;
    if (container.dataset.url === url && prev && (prev.nodeName === "VIDEO" || prev.nodeName === "IMG")) return prev;
    container.dataset.url = url || "";
    container.querySelectorAll("video").forEach(v => v.pause());
    container.innerHTML = "";
    if (kind === "none" || kind === "audio") { opt.onMissing && opt.onMissing(url); return null; }
    let el;
    if (kind === "video") {
      el = document.createElement("video");
      el.muted = opt.muted !== false; el.loop = opt.loop !== false; el.playsInline = true;
      el.autoplay = opt.autoplay !== false;
      el.preload = opt.preload || (el.autoplay ? "auto" : "metadata");
      if (!el.autoplay) el.dataset.stopped = "1";
      el.addEventListener("loadeddata", () => {
        if (el.parentNode !== container) return;
        if (!hasPicture(el)) { // 音声だけの mp4 など。音だけが流れないように読み込みも外す
          el.pause(); container.innerHTML = ""; el.removeAttribute("src"); el.load();
          opt.onMissing && opt.onMissing(url, "nopicture");
          return;
        }
        opt.onReady && opt.onReady(el); if (el.parentNode !== container) return; if (!el.dataset.stopped && !el.closest(".view:not(.active)")) el.play().catch(err => {
          // 停止や差し替えによる中断（AbortError）は失敗ではない
          if (el.parentNode === container && !(err && err.name === "AbortError")) opt.onPlayError && opt.onPlayError(url, err);
        });
      });
      el.addEventListener("playing", () => { if (el.parentNode === container) opt.onPlaying && opt.onPlaying(el); });
    } else {
      el = document.createElement("img");
      el.alt = opt.alt || ""; el.decoding = "async";
      el.addEventListener("load", () => { if (el.parentNode === container && opt.onReady) opt.onReady(el); });
    }
    el.className = "media-el";
    el.addEventListener("error", () => { if (el.parentNode === container) { container.innerHTML = ""; opt.onMissing && opt.onMissing(url); } });
    el.src = url;
    container.appendChild(el);
    return el;
  }

  /** 人物画像。読めなければ頭文字のアバターに差し替える */
  function avatar(char, cls, { standingFallback = false } = {}) {
    const wrap = document.createElement("div");
    wrap.className = "avatar " + (cls || "");
    wrap.style.setProperty("--c", char.color || "#ff5a36");
    const initial = esc((char.name || "?").replace(/\s/g, "").slice(0, 1));
    wrap.innerHTML = `<span class="av-initial">${initial}</span>`;
    const stand = standingFallback ? char.stand_url : "";
    if (char.image_url || stand) {
      const img = new Image();
      img.alt = char.name; img.decoding = "async";
      img.onload = () => { wrap.classList.add("has-img"); wrap.appendChild(img); };
      const loadStanding = () => {
        img.onerror = null;
        img.classList.add("av-standing");
        img.src = stand;
      };
      if (char.image_url) {
        if (stand && stand !== char.image_url) img.onerror = loadStanding;
        img.src = char.image_url;
      } else loadStanding();
    }
    return wrap;
  }

  /** 素材が無い時の背景（空・雲・桜・校舎のオリジナルの絵）。置くべきファイル名は右上に小さく出す */
  function sceneryHTML({ petals: showPetals = false } = {}) {
    let petals = "", windows = "";
    // 桜のこんもりした形（丸の集まり）。位置は固定値から計算して、毎回同じ絵にする
    const crown = (cx, cy, r, n, seed) => {
      let s = "";
      for (let i = 0; i < n; i++) {
        const a = (i * 137.5 + seed) * Math.PI / 180, d = Math.sqrt((i + 1) / n) * r;
        const fill = ["#ffc2d6", "#ffd6e4", "#ffb0ca", "#ffe6ee"][i % 4];
        s += `<circle cx="${(cx + Math.cos(a) * d * 1.25).toFixed(0)}" cy="${(cy + Math.sin(a) * d * .8).toFixed(0)}" r="${(r * .3 + (i % 3) * 7).toFixed(0)}" fill="${fill}"/>`;
      }
      return s;
    };
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++)
      windows += `<rect x="${412 + i * 80}" y="${342 + j * 62}" width="46" height="38" rx="4" fill="#bfe3ff" stroke="#fff" stroke-width="4"/>`;
    if (showPetals) {
      for (let i = 0; i < 26; i++)
        petals += `<ellipse cx="${(i * 197) % 1280}" cy="${600 + (i * 53) % 112}" rx="9" ry="5" fill="#ffc2d6" transform="rotate(${(i * 47) % 180} ${(i * 197) % 1280} ${600 + (i * 53) % 112})"/>`;
    }
    return `<svg viewBox="0 0 1280 720" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs><linearGradient id="scSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd0ff"/><stop offset=".65" stop-color="#d9f0ff"/><stop offset="1" stop-color="#fff0f5"/></linearGradient></defs>
      <rect width="1280" height="720" fill="url(#scSky)"/>
      <g fill="#fff" opacity=".9"><ellipse cx="300" cy="150" rx="120" ry="34"/><ellipse cx="350" cy="128" rx="70" ry="40"/><ellipse cx="980" cy="215" rx="140" ry="30"/><ellipse cx="930" cy="195" rx="66" ry="36"/></g>
      <g><rect x="380" y="318" width="520" height="250" fill="#fff3dd"/><rect x="362" y="298" width="556" height="28" rx="6" fill="#e98f86"/>
        <rect x="572" y="206" width="136" height="100" fill="#fff8ea"/><path d="M556 210 L640 150 L724 210 Z" fill="#e98f86"/>
        <circle cx="640" cy="254" r="30" fill="#fff" stroke="#c9a46a" stroke-width="6"/><path d="M640 254 V234 M640 254 H656" stroke="#6b5130" stroke-width="5" stroke-linecap="round" fill="none"/>
        ${windows}<path d="M604 568 V506 Q640 474 676 506 V568 Z" fill="#c07a62"/></g>
      <path d="M0 556 Q320 520 640 552 T1280 546 V720 H0 Z" fill="#a8dc8c"/>
      <path d="M560 566 L720 566 L900 720 L380 720 Z" fill="#f4e3c4"/>
      <path d="M150 620 Q162 470 135 360 M165 480 Q210 440 235 380 M1135 620 Q1120 470 1150 360 M1128 470 Q1085 430 1058 385" stroke="#8a5a48" stroke-width="26" stroke-linecap="round" fill="none"/>
      ${crown(145, 290, 150, 46, 10)}${crown(1140, 290, 150, 46, 80)}
      ${petals}</svg>`;
  }

  // 最初のフレームに映像があるか（音声だけの mp4 は false）
  const hasPicture = video => video.videoWidth > 0;

  // URL 用に変換した # ? % を、フォルダに置く時のファイル名に戻す（media/ の中の指定だけ）
  function diskName(url) {
    const s = String(url || "");
    return s.startsWith("media/") ? s.replace(/%(23|3F|25)/g, (a, h) => String.fromCharCode(parseInt(h, 16))) : s;
  }

  function placeholderHTML(url, title, sub, reason) {
    return `<div class="scenery">${sceneryHTML()}</div>
      <div class="ph-inner">
        ${missingHTML(url, reason)}
      </div>`;
  }

  /** 指定した素材を読めなかった時の表示。管理者には置くファイル名、利用者にはエラーだけ（出し分けは CSS） */
  function missingHTML(url, reason) {
    if (!url) return "";
    const noPicture = reason === "nopicture";
    return `<div class="ph-file"><span>${noPicture ? "映像のない動画" : "置くファイル"}</span>${esc(diskName(url))}</div><div class="load-error">${noPicture ? "動画に映像がありません" : "映像・画像を読み込めませんでした"}</div>`;
  }

  /** 立ち絵。stand_url（無ければ image_url）を大きく表示。どちらも読めなければ色つきの人影を出す */
  function standing(char, opts) {
    const wrap = document.createElement("div");
    wrap.className = "standing";
    wrap.style.setProperty("--c", char.color || "#ff6f9f");
    wrap.innerHTML = `<svg viewBox="0 0 300 600" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <g fill="var(--c)" stroke="#fff" stroke-width="7" stroke-linejoin="round">
          <path d="M150 232 C86 238 62 286 54 372 L40 600 H260 L246 372 C238 286 214 238 150 232 Z"/>
          <rect x="131" y="196" width="38" height="52" rx="16"/>
          <ellipse cx="150" cy="130" rx="70" ry="82"/>
        </g></svg>
      <div class="st-name">${esc(char.name || "")}</div>`;
    const sources = [char.stand_url, char.image_url].filter(Boolean);
    const tryLoad = i => {
      // すべて読めなかった時、呼び出し側が別の絵に戻せるようにする（無ければ人影のまま）
      if (i >= sources.length) { if (opts && opts.onFail && sources.length) opts.onFail(); return; }
      const img = new Image();
      img.alt = char.name || ""; img.decoding = "async";
      img.onload = () => { wrap.classList.add("has-img"); wrap.appendChild(img); };
      img.onerror = () => tryLoad(i + 1);
      img.src = sources[i];
    };
    tryLoad(0);
    if (kindOf(opts?.video) === "video") {
      const clip = document.createElement("div");
      clip.className = "portrait-clip";
      clip.hidden = true;
      wrap.appendChild(clip);
      mount(clip, opts.video, {
        onReady: () => { clip.hidden = false; wrap.classList.add("has-img"); },
        onMissing: () => { clip.remove(); if (!wrap.querySelector("img")) wrap.classList.remove("has-img"); }
      });
    }
    return wrap;
  }

  // 素材チェックで調べる一覧。種類は実際の使い方に合わせ、同じ URL でも種類が違えば両方調べる
  function checkTargets(game, screenMedia) {
    const out = [], seen = new Set();
    const add = (url, kind, label, type) => {
      if (!url || seen.has(type + " " + url)) return;
      seen.add(type + " " + url);
      out.push({ url, kind, label, type });
    };
    // 背景・場面の欄は、拡張子で動画か画像かを決めて表示する（音声は表示できない）
    const screen = url => { const k = kindOf(url); return k === "audio" ? "unplayable" : k; };
    const c = game.config;
    add(c.title_media, "設定", "config", screen(c.title_media));
    add(c.default_media, "設定", "config", screen(c.default_media));
    add(c.bgm_url, "設定", "config", "audio");
    Object.keys(game.scenes).forEach(id => {
      const lines = game.scenes[id];
      add(lines.find(line => line.bg_url)?.bg_url, "背景画像", "会話 " + id, "image");
      lines.forEach(l => add(l.portrait, "立ち絵", "会話 " + id, "image"));
    });
    game.characters.forEach(p => {
      add(p.image_url, "人物", p.name, "image"); add(p.stand_url, "立ち絵", p.name, "image");
      add(p.portrait_video, "人物動画", p.name, "video");
    });
    screenMedia.forEach(m => {
      const type = m.kind === "SCENE" && kindOf(m.url) === "audio" ? "audio" : screen(m.url);
      add(m.url, m.kind, m.label, type);
    });
    return out;
  }

  root.SimMedia = { checkTargets, hasPicture, missingHTML, diskName, kindOf, mount, avatar, standing, sceneryHTML, placeholderHTML, esc };
})(typeof window !== "undefined" ? window : globalThis);
