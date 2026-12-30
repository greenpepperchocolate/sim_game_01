/*
 * App — 画面と進行。データ（game）はすべて Excel 由来で、このファイルにゲーム固有の内容は書かない。
 */
(function () {
  "use strict";
  const C = window.SimCore, L = window.SimLoader, M = window.SimMedia, G = window.gsap;
  const $ = id => document.getElementById(id);
  const esc = M.esc;
  // /game-b/ と /game-b/index.html は同じゲーム。?admin などのクエリは含めない
  const LAST_DATA_KEY = "sim_engine:last_data:" + location.pathname.replace(/\/index\.html?$/i, "/");
  const SLOTS = ["auto", "1", "2", "3"];
  const MEDIA_WAIT_MS = 20000;
  const COMMAND_ICONS = new Set(["study", "work", "dance", "acting", "beauty", "rest", "design", "photo", "research", "practice"]);
  // URL の最後に ?admin を付けた時だけ、Excel の読み込みなどの設定と、制作者向けの案内を出す。
  // 画面の表示を分けるだけで、パスワードのような認証ではない。
  const ADMIN = new URLSearchParams(location.search).has("admin");

  let game = null, st = null, fx = null, records = { endings: [], media: [] };
  let busy = false, soundOn = true, bgm = null, dataSource = "";
  let students = [], selectedStudentId = "";
  let albumMedia = [], albumUrls = new Set();
  let advanceHandler = null, choiceHandler = null;

  /* ============================== 起動 ============================== */
  // 1280×720 のゲーム画面を、ウィンドウに収まる大きさへ拡大縮小する（余白は上下か左右に出る）
  const SCREEN_W = 1280, SCREEN_H = 720;
  function fitScreen() {
    const s = Math.min(innerWidth / SCREEN_W, innerHeight / SCREEN_H);
    document.documentElement.style.setProperty("--s", s);
  }

  async function boot() {
    fitScreen();
    addEventListener("resize", fitScreen);
    document.documentElement.classList.toggle("is-admin", ADMIN);
    // 隠すだけだとキー操作で選べてしまうので、タイトルのメニュー項目は取り除く
    if (!ADMIN) document.querySelectorAll("#titleMenu li.admin-only").forEach(li => li.remove());
    bindGlobal();
    const titleButtons = Array.from(document.querySelectorAll("#titleMenu button"));
    titleButtons.forEach(b => { b.disabled = true; });
    toast("ゲームデータを読み込んでいます", true);
    const { g, source } = await loadInitialData();
    titleButtons.forEach(b => { b.disabled = false; });
    $("toast").classList.remove("show");
    fx = window.Fx3D.create($("bg3d"), palette(g));
    setGame(g, source);
    showTitle(true);
    const failed = savedError || bootError;
    if (failed) toast(ADMIN ? failed.msg + "（「ゲームデータ」で確認できます）"
      : bootError ? "ゲームデータを読み込めなかったため、サンプルで起動しました"
      : "前回のゲームデータを読み込めなかったため、標準のゲームデータで起動しました");
  }

  let bootError = null;
  let savedError = null; // 前回読み込んだ Excel が使えなかった時の理由
  let notStored = false; // 今のデータを次回用に保存できなかった
  async function loadInitialData() {
    // 1) 前回ユーザーが読み込んだ Excel  2) サーバー上の data/game.xlsx  3) 同梱サンプル
    try {
      const saved = JSON.parse(localStorage.getItem(LAST_DATA_KEY) || "null");
      if (saved && saved.sheets) {
        const g = L.normalize(saved.sheets);
        if (g.ok) return { g, source: saved.name + "（前回読み込み）" };
        savedError = { msg: `前回読み込んだ「${saved.name}」にエラーがあるため、使いませんでした。`, issues: g.issues };
      }
    } catch (e) {
      console.warn(e);
      savedError = { msg: "前回読み込んだデータを読めなかったため、使いませんでした: " + e.message, issues: [] };
    }
    return loadStandardData();
  }

  // 読み込んだ Excel の指定が無い時のデータ（2 → 3 の順）。起動時と「標準に戻す」で同じ手順を使う
  async function loadStandardData() {
    bootError = null;
    if (/^https?:/.test(location.protocol)) {
      try {
        const g = await L.fromUrl("data/game.xlsx");
        if (g.ok) return { g, source: "data/game.xlsx" };
        bootError = { msg: "data/game.xlsx にエラーがあります。修正箇所を確認してください。", issues: g.issues };
      } catch (e) {
        console.warn("data/game.xlsx を読めませんでした", e);
        bootError = { msg: "data/game.xlsx を読めませんでした: " + e.message, issues: [] };
      }
    }
    return { g: L.normalize(window.SIM_SAMPLE.sheets), source: "同梱サンプル（data/sample-data.js）" };
  }

  function palette(g) {
    const c = g.config;
    return { main: c.color_main, accent: c.color_accent, ink: c.color_sub, petal: c.color_petal };
  }

  function setGame(g, source) {
    stopLineVoice();
    game = g; dataSource = source; st = null;
    albumMedia = allMedia({ eventVideosOnly: true });
    albumUrls = new Set(albumMedia.map(item => item.url));
    students = C.trainingStudents(game);
    selectedStudentId = "";
    $("studentPicker").replaceChildren();
    $("statList").replaceChildren();
    $("scenePointList").replaceChildren();
    delete $("heroPhoto").dataset.id;
    delete $("playerPts").dataset.sig; $("playerPts").innerHTML = "";
    const c = g.config, r = document.documentElement.style;
    r.setProperty("--main", c.color_main); r.setProperty("--ink", c.color_sub);
    r.setProperty("--accent", c.color_accent); r.setProperty("--paper", c.color_paper);
    fx && fx.setPalette(palette(g));
    document.title = c.title;
    records = readSavedRecords(c.save_key);
    restoreFromSlots(g);
    if (bgm) { bgm.pause(); bgm = null; }
    if (c.bgm_url) { bgm = new Audio(c.bgm_url); bgm.loop = true; bgm.volume = 0.35; if (soundOn) bgm.play().catch(() => {}); }
  }

  /* ============================== 画面切替 ============================== */
  function showView(id) {
    if (id !== "gameView") stopLineVoice();
    document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === id));
    document.querySelectorAll(".view video").forEach(v => {
      if (!v.closest(".view.active")) { v.autoplay = false; v.pause(); }
      else if (v.paused && v.loop) v.play().catch(() => {});
    });
  }

  let switching = false; // 画面の切り替え中。この間のクリックとキー操作は無視する
  function wipe(fn) {
    switching = true;
    const w = document.createElement("div");
    w.style.cssText = "position:fixed;inset:-10% -20%;z-index:99;background:var(--ink);border-right:18px solid var(--accent);border-left:18px solid var(--main)";
    document.body.appendChild(w);
    G.set(w, { skewX: -12, xPercent: -140 });
    return new Promise(res => {
      G.timeline({ onComplete: () => { w.remove(); switching = false; res(); } })
        .to(w, { xPercent: 0, duration: .38, ease: "power3.in" })
        .add(() => fn && fn())
        .to(w, { xPercent: 140, duration: .45, ease: "power3.out", delay: .08 });
    });
  }

  /* ============================== タイトル ============================== */
  function showTitle(first) {
    const c = game.config;
    const apply = () => {
      const view = $("titleView"), media = $("titleMedia"), sky = $("titleSky");
      const sameMedia = media.dataset.url === c.title_media && media.firstChild;
      const ready = sameMedia && view.classList.contains("has-media");
      view.classList.toggle("loading-background", !ready);
      if (!sameMedia) view.classList.remove("has-media");
      showView("titleView"); closePanel();
      $("titleLogo").textContent = c.title;
      $("titleEn").textContent = c.title_en || "";
      $("titleKicker").textContent = c.subtitle || "";
      $("titleIntro").textContent = c.intro || "";
      $("titleIntro").style.display = c.intro ? "" : "none";
      sky.replaceChildren();
      renderTitleCast();
      $("btnContinue").disabled = !latestSlot();
      const errs = game.issues.filter(i => i.level === "error").length;
      $("dataBadge").innerHTML = `<b class="${errs ? "ng" : ""}">${errs ? "DATA ERROR" : "DATA OK"}</b><span>${esc(dataSource)}</span>`;
      fx.mood("title");
      const reveal = () => {
        view.classList.remove("loading-background");
        selectTitle(0);
        const firstBtn = document.querySelector("#titleMenu button.sel");
        if (firstBtn) firstBtn.focus({ preventScroll: true });
        G.fromTo($("titleCast").children, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: .8, stagger: .1, delay: .3, ease: "power3.out" });
        G.fromTo("#titleLogo", { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: .5, ease: "power2.out", clearProps: "transform,opacity" });
        G.fromTo("#titleMenu li", { y: 6, opacity: 0 }, {
          y: 0, opacity: 1, duration: .28, stagger: .045, ease: "power2.out", clearProps: "transform,opacity"
        });
        G.from(["#titleKicker", "#titleEn", "#titleIntro", "#dataBadge"], { opacity: 0, y: 14, duration: .5, stagger: .06, delay: .2 });
      };
      if (ready) reveal();
      M.mount(media, c.title_media, {
        muted: !soundOn,
        onReady: () => { view.classList.add("has-media"); reveal(); },
        onPlayError: (_url, err) => {
          const video = media.querySelector("video");
          if (err.name === "NotAllowedError" && video && !video.muted) {
            video.muted = true;
            video.play().catch(() => {}); // 操作前は映像だけ。最初の操作で音を有効にする
          }
        },
        onMissing: (u, reason) => {
          view.classList.remove("has-media");
          sky.innerHTML = `<div class="scenery">${M.sceneryHTML({ petals: true })}</div>${M.missingHTML(u, reason)}`;
          reveal();
        }
      });
    };
    first ? apply() : wipe(apply);
  }
  // タイトルの左右に登場人物を並べる（主人公は立ち絵を出さないので除く。最大4人）
  function renderTitleCast() {
    let box = $("titleCast");
    if (!box) { box = document.createElement("div"); box.id = "titleCast"; $("titleView").insertBefore(box, $("titleInner")); }
    box.innerHTML = "";
    const cast = game.characters.filter(c => c.id !== game.config.player).slice(0, 4);
    const spots = [{ left: "150px", z: 2 }, { right: "150px", z: 2 }, { left: "-30px", z: 1 }, { right: "-30px", z: 1 }];
    cast.forEach((c, i) => {
      const d = document.createElement("div");
      d.className = "cast";
      if (spots[i].left) d.style.left = spots[i].left; else d.style.right = spots[i].right;
      d.style.zIndex = spots[i].z;
      d.appendChild(M.standing(c));
      box.appendChild(d);
    });
  }

  let titleSel = 0;
  function selectTitle(i) {
    const btns = Array.from(document.querySelectorAll("#titleMenu button")).filter(b => !b.disabled);
    titleSel = (i + btns.length) % btns.length;
    document.querySelectorAll("#titleMenu button").forEach(b => b.classList.remove("sel"));
    btns[titleSel] && btns[titleSel].classList.add("sel");
  }

  /* ============================== ゲーム開始 ============================== */
  async function newGame() {
    if (!game.ok) {
      toast(ADMIN ? "データにエラーがあります。「ゲームデータ」で確認してください" : "データにエラーがあるため、ゲームを開始できません");
      openData(); return;
    }
    st = C.newState(game);
    busy = true; // 画面の切り替え中に、キー操作でコマンドが実行されないようにする
    const view = $("gameView");
    view.classList.add("introduction");
    const intro = game.config.intro_scene;
    const introLines = game.sceneMap[intro];
    const openingStage = introLines?.length ? createSceneStage(introLines) : undefined;
    const openingMedia = C.resolveMedia(game, st, introLines?.[0]?.media_url);
    const prepareStage = openingStage ? () => openingStage(openingMedia, { startPaused: true }) : undefined;
    let endId;
    try {
      await wipe(() => enterGame({ prepareStage }));
      if (intro) await playScene(intro, { restoreBackground: baseStageState(), sceneStage: openingStage });
      const start = C.startTurn(game, st);
      endId = (await runQueue(start.queue)) || start.endId;
    } finally {
      view.classList.remove("introduction");
    }
    // 開始イベントの効果で最終ターンを越えた時も結末へ
    const res = endId ? C.endTurn(game, st, endId) : C.settleTurn(game, st);
    if (res) {
      await showEnding(res.ending, res.turn);
      busy = false;
      return;
    }
    setUi(""); focusId = "";
    selectedStudentId = students[0]?.id ?? "";
    busy = false; idlePortrait(); renderAll();
    autosave();
  }

  function enterGame({ prepareStage = baseStage } = {}) {
    selectedStudentId = busy ? "" : (students[0]?.id ?? "");
    focusId = "";
    setUi("");
    $("result").className = "layer";
    showView("gameView"); closePanel();
    fx.mood("game");
    prepareStage();
    idlePortrait();
    renderAll();
    G.fromTo("#hud", { y: -10, opacity: 0 }, {
      y: 0, opacity: 1, duration: .3, ease: "power2.out", clearProps: "transform,opacity", overwrite: true
    });
    if (st.over) { const e = game.endingMap[st.ending]; if (e) showEndingScreen(e); }
  }

  /* ============================== 描画 ============================== */
  function renderAll() { renderHud(); renderHero(); renderRelations(); renderCommands(); renderSceneHud(); }

  function renderHud() {
    const c = game.config;
    const cal = calendarOf(st.turn);
    $("calHead").textContent = cal.head;
    $("calNum").textContent = cal.main;
    $("calMax").textContent = cal.sub;
    $("hudLogo").textContent = c.title;
    const remaining = Math.max(0, c.max_turn - st.turn + 1);
    if (c.start_month > 0 && c.turns_per_week > 1) {
      const slot = (st.turn - 1) % c.turns_per_week + 1;
      $("hudPhase").textContent = `のこり ${Math.ceil(remaining / c.turns_per_week)}${c.turn_unit} ／ ${slot}/${c.turns_per_week}枠`;
    } else {
      $("hudPhase").textContent = `のこり ${remaining}${c.turn_unit}`;
    }
    const goal = C.upcomingGoals(game, st, 1)[0];
    $("hudGoal").textContent = goal ? `▶ ${goal.turn ? goal.turn + c.turn_label + "　" : ""}${goal.text}` : "";
    $("turnTrackFill").style.width = `${Math.min(100, (st.turn - 1) / c.max_turn * 100)}%`;
    const track = $("turnTrack");
    track.querySelectorAll(".mile").forEach(m => m.remove());
    const miles = new Set();
    game.events.forEach(e => { if (!e.goal) return; const m = String(e.condition).match(/turn\s*==?\s*(\d+)/); if (m) miles.add(+m[1]); });
    miles.forEach(t => { const i = document.createElement("i"); i.className = "mile" + (t < st.turn ? " done" : ""); i.style.left = (t / c.max_turn * 100) + "%"; i.title = t + c.turn_label; track.appendChild(i); });
    renderPlayerPoints();
  }

  // 主人公のポイント（player_points シート）。名前も初期値も Excel で決め、増減は効果式で行う。暦・見出しの右に並べる
  function renderPlayerPoints() {
    const box = $("playerPts");
    const pts = game.stats.filter(s => s.player && s.name.trim() !== "資金");
    box.hidden = !pts.length;
    if (box.dataset.sig !== pts.map(s => s.id).join(",")) {
      box.dataset.sig = pts.map(s => s.id).join(",");
      box.innerHTML = pts.map(s => `<div class="pp" style="--c:${esc(s.color)}" title="${esc(s.name + (s.description ? "：" + s.description : ""))}"><small>${esc(s.name)}</small><b data-id="${esc(s.id)}">${st.stats[s.id]}</b></div>`).join("");
    }
    pts.forEach(s => { const b = box.querySelector(`b[data-id="${CSS.escape(s.id)}"]`); if (b) countTo(b, st.stats[s.id], v => String(v)); });
  }

  // 暦：config の start_month があれば「4月／第1週」、無ければ「1／48週目」
  function calendarOf(turn) {
    const c = game.config;
    if (c.start_month > 0 && c.turns_per_month > 0) {
      const m = ((c.start_month - 1 + Math.floor((turn - 1) / c.turns_per_month)) % 12) + 1;
      const w = Math.floor(((turn - 1) % c.turns_per_month) / c.turns_per_week) + 1;
      return { head: c.year_label || c.turn_en, main: `${m}月`, sub: `第${w}${c.turn_unit}` };
    }
    return { head: c.year_label || c.turn_en, main: String(turn), sub: `/ ${c.max_turn}${c.turn_label}` };
  }

  function countTo(el, value, fmt) {
    const from = +(el.dataset.v || value);
    el.dataset.v = value;
    const o = { v: from };
    G.killTweensOf(o);
    G.to(o, { v: value, duration: .6, ease: "power2.out", onUpdate: () => { el.textContent = fmt(Math.round(o.v)); },
      onComplete: () => { el.textContent = fmt(value); } }); // 途中は整数、最後は判定に使う値そのもの（9.5 を 10 と見せない）
  }

  function currentStudent() {
    return game.charMap[selectedStudentId];
  }

  function usesStamina() {
    return game.config.affection_label.trim() === "体力";
  }

  function selectStudent(id) {
    if (busy || switching || !st || st.over || selectedStudentId === id || !students.some(c => c.id === id)) return;
    selectedStudentId = id;
    $("stageTagText").textContent = currentStudent().name;
    idlePortrait();
    renderHero();
    renderCommands();
    renderSceneHud();
  }

  function renderStudentPicker() {
    const picker = $("studentPicker");
    const stage = $("studentStage");
    stage.hidden = !students.length || busy || st.over;
    if (!picker.firstChild) {
      for (const c of students) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.student = c.id;
        const art = document.createElement("div");
        art.className = "student-art";
        art.setAttribute("aria-hidden", "true");
        art.appendChild(M.standing(c));
        const plaque = document.createElement("span");
        plaque.className = "student-label";
        const name = document.createElement("span");
        name.textContent = c.name;
        plaque.appendChild(name);
        button.append(art, plaque);
        if (c.has_affection && !usesStamina()) {
          const gauge = document.createElement("small");
          gauge.className = "student-value";
          plaque.appendChild(gauge);
        }
        button.onclick = e => {
          selectStudent(c.id);
          if (e.detail === 0 && selectedStudentId === c.id) {
            $("cmdBar").querySelector(".cmd:not(:disabled)")?.focus();
          }
        };
        picker.appendChild(button);
      }
    }
    for (const button of picker.children) {
      button.disabled = busy || st.over;
      const id = button.dataset.student;
      const selected = id === selectedStudentId;
      button.setAttribute("aria-pressed", String(selected));
      const student = game.charMap[id];
      const art = button.querySelector(".student-art");
      const showClip = selected && !stage.hidden && M.kindOf(student.portrait_video) === "video";
      if (showClip !== art.hasAttribute("data-clip")) {
        art.querySelector("video")?.pause();
        art.replaceChildren(M.standing(student, { video: showClip ? student.portrait_video : "" }));
        art.toggleAttribute("data-clip", showClip);
      }
      const gauge = button.querySelector(".student-value");
      if (gauge) {
        const label = `${game.config.affection_label} ${st.aff[id] ?? 0}`;
        gauge.textContent = st.aff[id] ?? 0;
        gauge.title = label;
        button.setAttribute("aria-label", `${game.charMap[id].name}、${label}`);
      }
    }
  }

  function renderHero() {
    const student = currentStudent();
    $("heroCard").hidden = !!students.length && !student;
    if ($("heroCard").hidden) return;
    const p = student || game.charMap[game.config.player];
    const stats = game.stats.filter(s => {
      const owner = C.statOwner(game, s);
      return !s.player && (!owner || owner === p?.id);
    });
    const staminaKey = usesStamina() && p?.has_affection ? "aff." + p.id : null;
    if (staminaKey) {
      stats.push({
        id: staminaKey, name: game.config.affection_label, short: "体",
        color: p.color, min: 0, max: p.max_affection
      });
    }
    const photo = $("heroPhoto");
    const changed = photo.dataset.id !== (p ? p.id : "");
    if (changed) {
      photo.innerHTML = ""; photo.dataset.id = p ? p.id : "";
      photo.appendChild(M.avatar(p || { name: game.config.title, color: game.config.color_main }, "", { standingFallback: true }));
      photo.onclick = () => p && openPeople(p.id);
      photo.style.cursor = p ? "pointer" : "";
    }
    $("heroName").textContent = p ? p.name : game.config.title;
    $("heroRole").textContent = p?.role || "";
    const list = $("statList");
    if (changed || list.children.length !== stats.length) {
      list.innerHTML = stats.map(s => `<div class="stat" data-k="${esc(s.id)}" style="--c:${esc(s.color)}" title="${esc(s.description)}">
        <div class="s-ico">${esc(s.short.slice(0, 1))}</div><div class="s-name">${esc(s.name)}</div>
        <div class="s-val"></div><div class="s-bar"><i></i></div></div>`).join("");
    }
    stats.forEach(s => {
      const row = list.querySelector(`[data-k="${CSS.escape(s.id)}"]`);
      const v = s.id === staminaKey ? st.aff[p.id] ?? 0 : st.stats[s.id];
      row.querySelector(".s-val").innerHTML = `${v}${s.growth ? `<small>${esc(C.rankOf(game, v, s.max, s.min))}</small>` : ""}`;
      G.to(row.querySelector("i"), { width: (C.ratioOf(v, s.min, s.max) * 100) + "%", duration: .6, ease: "power2.out" });
      row.classList.toggle("danger", !s.growth && v <= s.min + (s.max - s.min) * 0.2);
    });
  }

  function heartsHTML(val, max, color) {
    const n = 5, per = max / n;
    let h = "";
    // 上限 0（0 / 0 は NaN で、塗りを縮める transform が無効になり満タンに見える）や数でない値は、塗り 0 にする
    const fill = i => { const f = (val - i * per) / per; return isFinite(f) ? Math.max(0, Math.min(1, f)) : 0; };
    for (let i = 0; i < n; i++) h += `<b style="--c:${esc(color)};--f:${fill(i)}"></b>`;
    return `<div class="hearts">${h}</div>`;
  }

  function renderRelations() {
    const list = $("relList");
    $("sideCol").hidden = usesStamina();
    if ($("sideCol").hidden) return;
    const chars = game.characters.filter(c => c.has_affection);
    $("relSheet").style.display = chars.length ? "" : "none";
    $("relTitle").textContent = game.config.affection_label;
    list.innerHTML = "";
    chars.forEach(c => {
      const b = document.createElement("button");
      b.className = "rel";
      b.appendChild(M.avatar(c));
      b.insertAdjacentHTML("beforeend", `<div class="r-info"><div class="r-name">${esc(c.name)}</div><div class="r-role">${esc(c.role)}</div>${heartsHTML(st.aff[c.id] || 0, c.max_affection, c.color)}</div><div class="r-num">${st.aff[c.id] || 0}</div>`);
      b.onclick = () => openPeople(c.id);
      list.appendChild(b);
    });
  }

  function effectChips(cmd, plan) {
    const out = [];
    const growthEffects = new Set(plan.items.map(item => item.idx));
    cmd.effects.forEach((effect, idx) => {
      let e = effect;
      if (e.target === "end" || e.target === "goto" || e.target.startsWith("flag.")) return;
      // 成長量は計算式の行に表示する。代入・倍率など、その他の効果はここに残す。
      if (growthEffects.has(idx)) return;
      const key = e.target.replace(/^stat\./, "");
      if (key !== e.target) e = Object.assign({}, e, { target: key });
      // 加算「+2」、倍率「×2」、代入「を 50 に設定」を区別して見せる
      const v = e.op === "set" ? `を ${e.value} に設定` : e.op === "mul" ? "×" + e.value : (e.value > 0 ? "+" : "") + e.value;
      let label;
      if (e.target.startsWith("aff.")) {
        const id = e.target.slice(4);
        const resource = id === selectedStudentId ? game.config.affection_label : C.labelOf(game, e.target);
        label = `${resource}${e.op === "set" ? "" : " "}${v}`;
      }
      // 代入は略称だと読みにくいので正式名で「デザインを 10 に設定」
      else { const s = game.statMap[e.target]; label = e.op === "set" ? `${s ? s.name : e.target}${v}` : `${s ? s.short : e.target} ${v}`; }
      const good = e.op === "mul" ? e.value >= 1 : e.op === "set" ? true : e.value > 0;
      out.push(`<span class="chip ${good ? "up" : "down"}">${esc(label)}</span>`);
      if (e.op === "add" && e.value < 0 && game.statMap[e.target] && !game.statMap[e.target].growth) {
        const s = game.statMap[e.target];
        if (st.stats[s.id] + e.value <= s.min) out.push(`<span class="chip warn">${esc(s.name)}切れ注意</span>`);
      }
    });
    // 上限で増えないポイント：育成以外のパラメータに、効果式を書いた順で仮に当てはめて判定する
    // （大きな数値に使った効果も対象。trust:-5, trust:+5 のように一度下げてから戻す効果は上限扱いにしない）
    const sim = {};
    cmd.effects.forEach(e => {
      const key = e.target.replace(/^stat\./, ""), s = game.statMap[key];
      if (!s || s.growth) return;
      const b = key in sim ? sim[key] : st.stats[key];
      sim[key] = C.statNext(s, b, e.op, e.value);
      if (e.op === "add" && e.value > 0 && b >= s.max) out.push(`<span class="chip warn">${esc(s.name)}は上限（増加なし）</span>`);
    });
    return out.join("");
  }

  function commandDeltas(cmd, plan) {
    // 通常時の予測に現在の上下限を適用する。実際のセーブ状態や乱数は進めない。
    const result = { stats: { ...st.stats }, aff: { ...st.aff } };
    const gains = new Map(plan.items.map(item => [item.idx, item.value]));
    const effects = cmd.effects.flatMap((effect, index) => {
      if (!effect.target.startsWith("aff.") && !Object.hasOwn(game.statMap, effect.target.replace(/^stat\./, ""))) return [];
      return [gains.has(index) ? { ...effect, value: gains.get(index) } : effect];
    });
    const { deltas } = C.applyEffects(game, result, effects);
    return Object.entries(deltas).flatMap(([key, delta]) => {
      const value = +delta.toFixed(6);
      const stat = game.statMap[key];
      if (!value || stat?.name.trim() === "資金") return [];
      const owner = game.charMap[C.statOwner(game, stat)];
      let label = key.startsWith("aff.") ? game.config.affection_label : stat.name;
      const prefix = label.split("の", 1)[0];
      if (owner && label.startsWith(prefix + "の") && owner.name.trim().endsWith(prefix)) {
        label = label.slice(prefix.length + 1);
      }
      return `<span class="cmd-delta ${value > 0 ? "up" : "down"}">${esc(label)} <b>${signed(key, value)}</b></span>`;
    }).join("");
  }

  const signed = (key, v) => (v > 0 ? "+" : v < 0 ? "-" : "±") + Math.abs(v);
  const keyColor = key => (game.statMap[key] ? game.statMap[key].color
    : key.startsWith("aff.") && game.charMap[key.slice(4)] ? game.charMap[key.slice(4)].color : game.config.color_main);
  // 倍率は計算に使った値をそのまま出す（Lv の倍率の誤差は core で作る時に補正済み）
  const rate = f => { const s = String(f.rate);
    return /e/i.test(s) || (s.split(".")[1] || "").length >= 2 ? s : f.rate.toFixed(2); };
  // 倍率が無い時も「× 1.00」まで出して、式の形をそろえる
  const formulaText = it => [String(it.base)].concat(it.factors.length ? it.factors.map(f => rate(f)) : ["1.00"]).join(" × ");

  function renderCommands() {
    const bar = $("cmdBar");
    const board = $("cmdBoard");
    $("gameView").classList.toggle("busy", busy);
    $("cmdWrap").inert = busy;
    renderStudentPicker();
    closeCommandDetails();
    bar.replaceChildren();
    board.hidden = true;
    const empty = $("cmdEmpty");
    empty.hidden = true;
    $("cmdTitle").textContent = game.config.command_title;
    if (busy) return;

    let key = 0;
    for (const original of game.commands) {
      const cmd = C.commandForStudent(game, original, selectedStudentId);
      const cs = C.commandState(game, st, cmd);
      if (!cs.visible) continue;
      key++;
      const enabled = cs.enabled && !st.over;
      const card = document.createElement("div");
      card.className = "cmd-card";
      card.classList.toggle("ui-night", cmd.ui === "night");
      card.style.setProperty("--c", cmd.color || game.config.color_main);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cmd";
      b.dataset.id = cmd.id;
      if (key <= 9 && enabled) b.setAttribute("aria-keyshortcuts", String(key));
      const kind = cmd.id.split("_").pop();
      const icon = COMMAND_ICONS.has(kind) ? kind : "action";
      const plan = C.preview(game, st, cmd);
      const deltas = commandDeltas(cmd, plan);
      b.innerHTML = `<span class="ico" aria-hidden="true"><img src="assets/command-icons/${icon}.png" alt="" width="25" height="25"></span>
        <span class="cmd-copy"><span class="nm">${esc(cmd.name)}</span>
        ${deltas ? `<span class="cmd-deltas" title="通常時の増減予測">${deltas}</span>` : ""}</span>`;
      b.disabled = !enabled;
      const info = document.createElement("button");
      info.type = "button";
      info.className = "cmd-info";
      info.textContent = "詳細";
      info.setAttribute("aria-label", cmd.name + "の詳細");
      info.setAttribute("aria-expanded", "false");
      info.setAttribute("aria-controls", "cmdDetails");
      info.onclick = () => {
        if (info.getAttribute("aria-expanded") === "true") {
          closeCommandDetails();
          return;
        }
        closeCommandDetails();
        info.setAttribute("aria-expanded", "true");
        const status = !enabled ? cs.reason || "この行動は実行できません"
          : plan.risk ? `失敗率 ${plan.risk}%` : "";
        renderCommandDetails(cmd, plan, effectChips(cmd, plan), status, enabled);
        $("cmdDetails").hidden = false;
        $("cmdDetails").focus({ preventScroll: true });
      };
      b.onclick = e => doCommand(cmd.id, b, e.detail === 0);
      card.append(b, info);
      bar.appendChild(card);
    }
    board.hidden = key === 0;
    empty.hidden = key > 0;
  }

  function closeCommandDetails(restoreFocus) {
    const opener = $("cmdBar").querySelector('[aria-expanded="true"]');
    if (opener) opener.setAttribute("aria-expanded", "false");
    $("cmdDetails").hidden = true;
    if (restoreFocus) opener?.focus({ preventScroll: true });
  }

  function renderCommandDetails(cmd, plan, chips, risk, enabled) {
    const title = `<h3>${esc(cmd.name)}${game.config.level_every && plan.items.length ? `<small>Lv. ${plan.level}</small>` : ""}</h3>`;
    const desc = cmd.description ? `<p class="cmd-description">${esc(cmd.description)}</p>` : "";
    const gains = plan.items.map(it =>
      `<div class="cmd-gain" style="--c:${esc(keyColor(it.key))}">
        <span>${esc(C.labelOf(game, it.key))}</span>
        <small>${esc(String(it.base))}${it.factors.map(f => ` × <span title="${esc(f.label)}">${rate(f)} <span class="factor-label">${esc(f.label)}</span></span>`).join("")}</small>
        <strong>${esc(signed(it.key, it.value))}</strong>
      </div>`).join("");
    const summary = $("cmdSummary");
    summary.scrollTop = 0;
    summary.innerHTML = title + desc + gains + (chips ? `<div class="cmd-effects">${chips}</div>` : "");

    const status = $("cmdAvailability");
    const showRisk = enabled && plan.items.length;
    const great = showRisk && game.config.great_rate && plan.risk < 100
      ? `${plan.risk > 0 ? "成功時に" : ""}大成功 ${+(game.config.great_rate * 100).toFixed(2)}%` : "";
    status.textContent = [risk, great].filter(Boolean).join(" ／ ");
    status.hidden = !status.textContent;
    status.classList.toggle("warn", !enabled || !!plan.risk);
  }

  /* ---------- 画面の色調（commands / events の ui 列） ---------- */
  let uiNow = "";
  function setUi(name) {
    uiNow = name || "";
    $("app").dataset.ui = uiNow;
    if (!uiNow) $("scoreBoard").classList.remove("show");
  }

  // 専用画面では、上がり幅の計算式を大きく出す
  function showScore(result) {
    if (!result.breakdown.length) return;
    const box = $("scoreBoard");
    box.innerHTML = result.breakdown.map(it => `<div class="sc-item"><small>${esc(C.labelOf(game, it.key))}</small>
      <div class="sc-formula">${esc(formulaText(it))}</div><div class="sc-total" data-v="${it.value}">+0</div>
      <div class="sc-tags">${it.factors.map(f => `<span>${esc(f.label)}</span>`).join("")}</div></div>`).join("");
    box.classList.add("show");
    box.querySelectorAll(".sc-total").forEach((el, i) => {
      const o = { v: 0 };
      G.to(o, { v: +el.dataset.v, duration: .9, delay: .25 + i * .2, ease: "power2.out", onUpdate: () => { el.textContent = "+" + Math.round(o.v).toLocaleString("ja-JP"); } });
    });
  }

  /* ---------- 映像の上に重ねる場面HUD（行動中・会話中） ---------- */
  let focusId = "";
  function renderSceneHud() {
    const target = game.charMap[focusId] || currentStudent();
    const c = target || game.charMap[game.config.player];
    const side = $("sceneHud");
    if (c) renderSceneChar(side, c);
    else side.innerHTML = "";
    renderScenePoints(currentStudent() || target);
  }

  function renderScenePoints(target) {
    const cast = game.characters.filter(c => c.id !== game.config.player);
    const totals = new Map();
    for (const stat of game.stats) {
      if (!stat.growth || stat.player) continue;
      const owner = C.statOwner(game, stat);
      if (owner) totals.set(owner, (totals.get(owner) ?? 0) + st.stats[stat.id]);
    }

    const people = (target ? [target] : cast).filter(c => c.id === selectedStudentId || totals.has(c.id));
    const list = $("scenePointList");
    $("scenePoints").hidden = !people.length;
    if (list.children.length !== people.length || people.some((c, i) => list.children[i].dataset.id !== c.id)) {
      list.replaceChildren(...people.map(c => {
        const row = document.createElement("li");
        row.dataset.id = c.id;
        row.innerHTML = `<div class="scene-point-label"><span>${esc(c.name)}</span>
          <div class="scene-point-value"><b></b> <small>Point</small></div>
        </div>`;
        const avatar = M.avatar(c, "scene-point-avatar", { standingFallback: true });
        avatar.setAttribute("aria-hidden", "true");
        row.prepend(avatar);
        return row;
      }));
    }
    people.forEach((c, i) => {
      list.children[i].querySelector("b").textContent = (totals.get(c.id) ?? 0).toLocaleString("ja-JP", { maximumFractionDigits: 6 });
    });
  }
  function renderSceneChar(side, c) {
    const aff = c.has_affection ? st.aff[c.id] || 0 : null;
    const stats = game.stats.filter(x => {
      const owner = C.statOwner(game, x);
      return x.growth && !x.player && (!owner || owner === c.id);
    });
    side.style.setProperty("--c", c.color);
    side.innerHTML = `<div class="sh-head"><b>${esc(c.name)}</b><small>${esc(c.role)}</small></div>
      ${aff === null ? "" : `<div class="sh-aff"><span>${esc(game.config.affection_label)}</span>${heartsHTML(aff, c.max_affection, c.color)}<b>${aff}</b></div>`}
      <div class="sh-stats">${stats.map(x => `<div style="--c:${esc(x.color)}"><span>${esc(x.name)}</span><i><u style="width:${C.ratioOf(st.stats[x.id], x.min, x.max) * 100}%"></u></i><b>${st.stats[x.id]}</b></div>`).join("")}</div>`;
  }

  /* ---------- 結果画面（評価とランクアップ） ---------- */
  function showResult(cmd, result) {
    const box = $("result"), card = $("resultCard");
    const name = { great: "大成功！", success: "成功", fail: "失敗……" }[result.outcome];
    box.className = "layer show is-" + result.outcome;
    const rows = Object.keys(result.deltas).filter(k => result.deltas[k]).map(k => {
      const d = result.deltas[k], stat = game.statMap[k];
      return `<li style="--c:${esc(keyColor(k))}"><span>${esc(C.labelOf(game, k))}</span>
        <em>${stat ? `${result.before[k]} → ${result.after[k]}` : ""}</em>
        ${stat && stat.growth ? `<i class="rk">${esc(C.rankOf(game, result.after[k], stat.max, stat.min))}</i>` : "<i></i>"}
        <b class="${d > 0 ? "up" : "down"}">${esc(signed(k, d))}</b></li>`;
    }).join("");
    card.innerHTML = `<div class="rs-head"><span>${esc(cmd.name)}</span><b class="rs-badge">${name}</b></div><ul>${rows}</ul><div class="ev-next">▼</div>`;
    const banner = $("rankUp");
    banner.innerHTML = result.rankUps.map(u => {
      const x = game.statMap[u.id];
      return `<div class="ru" style="--c:${esc(x.color)}"><div class="ru-medal">${esc(u.to)}</div><div><small>RANK UP</small><b>${esc(x.name)} ${esc(u.to)}</b><span>${esc(u.from)} → ${esc(u.to)}</span></div></div>`;
    }).join("");
    G.fromTo(card, { x: 80, opacity: 0 }, { x: 0, opacity: 1, duration: .4, ease: "power3.out" });
    G.fromTo(card.querySelectorAll("li"), { x: 30, opacity: 0 }, { x: 0, opacity: 1, duration: .3, stagger: .08, delay: .15 });
    G.fromTo(card.querySelector(".rs-badge"), { scale: 2.6, rotation: 18, opacity: 0 }, { scale: 1, rotation: -6, opacity: 1, duration: .45, delay: .25, ease: "back.out(2)" });
    if (result.rankUps.length) G.fromTo(banner.children, { scaleX: 0, opacity: 0 }, { scaleX: 1, opacity: 1, duration: .5, delay: .6, stagger: .2, ease: "back.out(1.7)" });
    if (result.rankUps.length || result.outcome === "great") {
      const cols = [game.config.color_main, game.config.color_accent, "#ffffff"];
      setTimeout(() => fx.burst(innerWidth / 2, innerHeight * .5, cols, result.rankUps.length ? 220 : 110), result.rankUps.length ? 700 : 300);
    }
    fx.mood("event");
    return new Promise(res => {
      const close = () => { box.onclick = null; advanceHandler = null; box.className = "layer"; fx.mood("game"); res(); };
      setTimeout(() => { box.onclick = close; advanceHandler = close; }, 600);
    });
  }

  /* ============================== ステージ ============================== */
  // once: セリフの動画は繰り返さず、1回再生して最後のコマで止める
  let stageLoadTimer, stageOnMissing;
  function setStage(url, label, once, { startPaused = false, onMissing } = {}) {
    stageOnce = !!once;
    stageOnMissing = onMissing;
    const real = url || game.config.default_media;
    const frame = $("stageFrame"), ph = $("stagePh"), view = $("gameView");
    $("stageTagText").textContent = label || "";
    ph.classList.remove("show");
    // 同じ素材をもう一度出す時は読み込み直されないので、今の状態をそのまま使う
    const sm = $("stageMedia");
    const reused = sm.dataset.url === real && !!sm.firstChild;
    if (!reused) {
      clearTimeout(stageLoadTimer);
      view.classList.remove("has-media");
      frame.classList.toggle("loading-media", !!real);
    }
    const finishLoading = () => {
      clearTimeout(stageLoadTimer);
      frame.classList.remove("loading-media");
    };
    const showFallback = (u, reason) => {
      finishLoading();
      view.classList.remove("has-media");
      if (stageOnMissing) {
        const retry = stageOnMissing;
        stageOnMissing = undefined;
        retry();
        return;
      }
      ph.innerHTML = M.placeholderHTML(u, $("stageTagText").textContent || "NO SIGNAL", u ? "このファイルを置くと、ここで再生されます" : "", reason);
      ph.classList.add("show");
    };
    const el = M.mount(sm, real, {
      loop: !once,
      muted: !soundOn,
      autoplay: !startPaused,
      preload: "auto",
      onReady: () => { finishLoading(); view.classList.add("has-media"); },
      onMissing: showFallback
    });
    if (el && !reused) {
      stageLoadTimer = setTimeout(() => {
        if (el.parentNode !== sm) return;
        if (el.tagName === "VIDEO") el.pause();
        el.remove();
        showFallback(real);
      }, MEDIA_WAIT_MS);
    }
    // 同じ素材は読み込み直されないので、繰り返しの指定と再生をここでそろえる
    if (el && el.tagName === "VIDEO") {
      const finished = el.ended; // loop を戻すと ended が false になるので、先に読む
      el.loop = !once;
      if (startPaused) {
        el.autoplay = false;
        el.dataset.stopped = "1";
        el.pause();
        if (reused) el.currentTime = 0;
      } else {
        delete el.dataset.stopped;
        if (reused && (once || finished)) el.currentTime = 0;
        if (reused && (once || finished || el.paused)) el.play().catch(() => {});
      }
    }
  }

  // 場面の動画を次の場面に持ち越さない：場面に入る前の背景を覚えておき、終わったら戻す
  let stageOnce = false;
  const stageNow = () => ({ url: $("stageMedia").dataset.url || "", label: $("stageTagText").textContent, once: stageOnce, onMissing: stageOnMissing });
  function restoreStage(prev) {
    const now = stageNow();
    if (now.url !== prev.url || now.once !== prev.once || now.label !== prev.label || now.onMissing !== prev.onMissing)
      setStage(prev.url, prev.label, prev.once, { onMissing: prev.onMissing });
  }
  // 通常の背景（config の default_media）に戻す
  function baseStageState() {
    const p = game.charMap[game.config.player];
    return { url: game.config.default_media, label: p ? p.name : game.config.title, once: false };
  }

  function baseStage() {
    const base = baseStageState();
    setStage(base.url, base.label, base.once);
  }

  function createSceneStage(lines) {
    const configured = lines.find(line => line.bg_url)?.bg_url;
    const background = M.kindOf(configured) === "image" ? configured : "";
    const unavailable = new Set();
    return (media, { startPaused = false } = {}) => {
      const kind = M.kindOf(media);
      const visual = kind === "video" || (!background && kind === "image") ? media : "";
      const paths = [...new Set([visual, background])].filter(url => url && !unavailable.has(url));
      const show = index => {
        const url = paths[index];
        if (!url) { baseStage(); return; }
        const once = url === visual && kind === "video";
        const onMissing = url === game.config.default_media ? undefined : () => {
          unavailable.add(url);
          show(index + 1);
        };
        setStage(url, "", once, { startPaused: once && startPaused, onMissing });
      };
      show(0);
    };
  }

  function stopLineVideo() {
    const v = $("stageMedia").querySelector("video");
    if (v && !v.loop) { v.dataset.stopped = "1"; v.autoplay = false; v.pause(); }
  }

  function unlockEventVideo(url) {
    if (!albumUrls.has(url)) return;
    if (st && !st.eventVideos.includes(url)) st.eventVideos.push(url);
    if (!records.media.includes(url)) records.media.push(url);
  }

  /* ============================== 進行 ============================== */
  async function doCommand(id, btn, restoreFocus) {
    if (busy || switching || !st || st.over || (students.length && !selectedStudentId)) return;
    const studentId = selectedStudentId;
    const cmd = C.commandForStudent(game, game.commandMap[id], studentId);
    if (!C.commandState(game, st, cmd).enabled) return;
    busy = true;
    const rect = btn ? btn.getBoundingClientRect() : null;
    if (btn) G.fromTo(btn, { scale: .94 }, { scale: 1, duration: .35, ease: "back.out(3)" });
    let r;
    try { r = C.runCommand(game, st, id, { deferEvents: true, studentId }); }
    catch (e) { busy = false; toast(e.message); return; }
    const commandFocus = studentId || focusOf(cmd);
    focusId = commandFocus;
    idlePortrait();
    setUi(cmd.ui);
    setStage(r.media, cmd.name);
    renderAll();
    if (cmd.ui) showScore(r.result);
    if (!r.result.breakdown.length) popDeltas(r.deltas, rect);
    const rest = r.queue.slice();
    const talked = rest.length > 0 && rest[0].type === "scene";
    if (talked) await playScene(rest.shift().id, { studentId });
    if (r.result.breakdown.length || (cmd.media_url && !talked)) {
      focusId = commandFocus;
      renderSceneHud();
      await showResult(cmd, r.result);
    }
    setUi("");
    baseStage(); // 行動の映像は、続くイベントや次のターン、結末に持ち越さない
    // コマンドの会話の効果を反映してから after のイベントを判定する（コマンドの end: がある時は判定しない）
    const after = r.endId ? { queue: [], endId: r.endId } : C.afterEvents(game, st);
    renderAll();
    let endId = await runQueue(rest.concat(after.queue));
    endId = endId || after.endId;
    let res = C.endTurn(game, st, endId);
    if (res.queue && res.queue.length) {
      const e2 = (await runQueue(res.queue)) || res.endId;
      if (e2 && !res.over) res = C.endTurn(game, st, e2);
    }
    if (!res.over) res = C.settleTurn(game, st) || res; // 開始イベントの効果で最終ターンを越えた
    if (res.over) {
      await showEnding(res.ending, res.turn);
      busy = false;
      return;
    }
    flipCalendar();
    setUi("");
    focusId = "";
    busy = false;
    idlePortrait();
    renderAll();
    autosave();
    if (restoreFocus) {
      const bar = $("cmdBar");
      const next = bar.querySelector(`[data-id="${CSS.escape(id)}"]:not(:disabled)`)
        || bar.querySelector(".cmd:not(:disabled)")
        || $("studentPicker").querySelector('[aria-pressed="true"]');
      next?.focus();
    }
  }

  // そのコマンドで好感度が動く人物を、場面HUDの相手にする
  function focusOf(cmd) {
    const e = cmd.effects.find(x => x.target.startsWith("aff."));
    return e ? e.target.slice(4) : "";
  }

  // キューを順に見せる。選択肢で強制終了が決まったら endId を返す
  // 到達ターンは、エンジンが end: を処理した時に記録する（core.js の st.endAt と finish）
  async function runQueue(queue) {
    const q = queue.slice();
    const enqueue = items => q.unshift.apply(q, items);
    let endId = null;
    const mark = id => { endId = id; };
    while (q.length) {
      const it = q.shift();
      if (it.type === "scene") { await playScene(it.id, { eventVideos: it.eventVideos }); continue; }
      if (it.type !== "event") continue;
      const ev = game.eventMap[it.id];
      if (!ev) continue;
      const prevUi = uiNow;
      if (ev.ui) setUi(ev.ui);
      if (ev.character && game.charMap[ev.character]) focusId = ev.character;
      const beforeEvent = stageNow();
      const video = M.kindOf(it.media) === "video" ? it.media : "";
      const sceneHasVideo = game.sceneMap[ev.scene]?.some(line => M.kindOf(line.media_url) === "video");
      if (!video && !sceneHasVideo) await showEvent(ev, it.deltas, it.media, it);
      renderAll();
      if (video) await playEventVideo(video);
      if (ev.scene) await playScene(ev.scene, { eventVideos: true });
      const opts = ev.choices.map((c, i) => ({ c, i })).filter(o => C.check(game, st, o.c.condition));
      if (opts.length) {
        const pick = await askChoice(opts);
        const cr = C.choose(game, st, ev.id, pick);
        renderAll();
        popDeltas(cr.deltas);
        enqueue(cr.queue.map(item => item.type === "scene" ? { ...item, eventVideos: true } : item));
        if (cr.endId) mark(cr.endId);
      } else if (ev.choices.length) {
        const more = C.skipChoice(game, st, ev.id);
        enqueue(more.queue);
        if (more.endId) mark(more.endId);
      }
      if (ev.effects.some(e => e.target === "end")) mark(ev.effects.find(e => e.target === "end").value);
      if (ev.ui) setUi(prevUi);
      restoreStage(beforeEvent);
    }
    return endId;
  }

  function flipCalendar() {
    if (game.config.start_month > 0 && (st.turn - 1) % game.config.turns_per_week !== 0) return;
    const f = $("calFlip");
    const prev = calendarOf(Math.max(1, st.turn - 1));
    f.innerHTML = `<b>${esc(prev.main)}</b><span>${esc(prev.sub)}</span>`;
    f.style.display = "block";
    G.fromTo(f, { rotationX: 0, opacity: 1 }, { rotationX: -100, opacity: 0, y: 30, duration: .6, ease: "power2.in", onComplete: () => { f.style.display = "none"; G.set(f, { y: 0 }); } });
    G.fromTo("#calNum", { scale: 1.4 }, { scale: 1, duration: .4, ease: "back.out(3)" });
  }

  /* ---------- 数字ポップ ---------- */
  function popDeltas(deltas, rect) {
    const keys = Object.keys(deltas || {}).filter(k => deltas[k]);
    if (!keys.length) return;
    const fr = $("stageFrame").getBoundingClientRect();
    const ox = rect ? rect.left + rect.width / 2 : fr.left + fr.width / 2;
    const oy = rect ? rect.top : fr.top + fr.height / 2;
    keys.forEach((k, i) => {
      const el = document.createElement("div");
      const v = deltas[k];
      let color = game.config.color_main;
      if (game.statMap[k]) color = game.statMap[k].color;
      if (k.startsWith("aff.") && game.charMap[k.slice(4)]) color = game.charMap[k.slice(4)].color;
      el.className = "pop" + (v < 0 ? " minus" : "");
      el.style.setProperty("--c", color);
      el.textContent = `${C.labelOf(game, k)} ${v > 0 ? "+" : ""}${v}`;
      el.style.left = ox + "px"; el.style.top = oy + "px";
      $("floatLayer").appendChild(el);
      G.fromTo(el, { x: "-50%", y: 0, opacity: 0, scale: .6 },
        { y: -70 - i * 30, opacity: 1, scale: 1, duration: .45, delay: i * .09, ease: "back.out(2)" });
      G.to(el, { opacity: 0, y: -110 - i * 30, duration: .5, delay: 1.1 + i * .09, onComplete: () => el.remove() });
      const row = document.querySelector(`.stat[data-k="${CSS.escape(k)}"]`);
      if (row) G.fromTo(row, { x: v > 0 ? 6 : -6 }, { x: 0, duration: .4, ease: "elastic.out(1, .3)" });
    });
  }

  /* ---------- 会話 ---------- */
  async function playLineVoice(url) {
    const voice = $("dlgVoice");
    voice.muted = !soundOn;
    voice.src = url;
    const playing = voice.play().catch(() => {});
    if (!soundOn) return;
    // 音声の読み込みに時間がかかっても、セリフの進行を止め続けない。
    let timer;
    await Promise.race([playing, new Promise(resolve => { timer = setTimeout(resolve, 3000); })]);
    clearTimeout(timer);
  }

  function stopLineVoice() {
    const voice = $("dlgVoice");
    if (!voice.hasAttribute("src")) return;
    voice.pause();
    voice.removeAttribute("src");
    voice.load();
  }

  async function playScene(id, { studentId, eventVideos = false, restoreBackground = stageNow(), sceneStage } = {}) {
    const lines = game.sceneMap[id];
    if (!lines || !lines.length) return;
    const box = $("dialogue");
    const showBackground = sceneStage || createSceneStage(lines);
    let lastLook = null;
    for (const line of lines) {
      const media = C.resolveMedia(game, st, line.media_url);
      const kind = M.kindOf(media);
      const video = eventVideos && kind === "video";
      if (video) await playEventVideo(media);
      showBackground(video ? "" : media);
      const effects = C.effectsForStudent(game, line.effects, studentId);
      if (effects.length) { const r = C.applyEffects(game, st, effects); renderAll(); popDeltas(r.deltas); }
      if (video && !line.text.trim()) continue;
      if (box.style.display !== "block") {
        box.style.display = "block";
        G.fromTo(box, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: .3, ease: "power3.out" });
      }
      const named = game.characters.filter(c => c.name === line.speaker);
      const ch = game.charMap[line.speaker] || (named.length === 1 ? named[0] : undefined);
      const name = ch ? ch.name : line.speaker;
      // 相手は左の顔アイコン、主人公は右の名前札で区別する。
      const mine = isPlayer(ch);
      const speaker = $("dlgName");
      if (name && !mine) {
        const id = ch ? ch.id : `name:${name}`;
        if (speaker.dataset.iconFor !== id) {
          speaker.replaceChildren(M.avatar(ch || { name, color: game.config.color_main }, "", { standingFallback: true }));
          speaker.dataset.iconFor = id;
        }
        speaker.setAttribute("role", "img");
        speaker.setAttribute("aria-label", name);
      } else {
        delete speaker.dataset.iconFor;
        speaker.removeAttribute("role");
        speaker.removeAttribute("aria-label");
        speaker.innerHTML = name ? `${esc(name)}<small class="tag">${esc(game.config.player_tag)}</small>` : "";
      }
      box.classList.toggle("is-player", mine);
      $("dlgText").classList.toggle("narration", !name);
      if (ch && ch.has_affection) focusId = ch.id;
      renderSceneHud();
      const look = line.speaker + "|" + line.portrait;
      // 会話の途中の地の文（話者なし）では、立っている相手をそのまま残す
      if (line.speaker || line.portrait) showPortrait(ch, line.portrait, lastLook !== look);
      lastLook = look;
      try {
        if (kind === "audio") {
          $("dlgText").textContent = "";
          $("dlgNext").style.visibility = "hidden";
          await playLineVoice(media);
        }
        for (const page of C.paginate(C.fillText(game, st, line.text), 44, 3)) await sayLine(page);
      } finally {
        if (kind === "audio") stopLineVoice();
      }
      // 主人公の行だけに出した portrait は、その行を送り終えたら相手の立ち絵に戻す（次の地の文に残さない）
      if ($("portrait").dataset.id === "__player_line") { restorePartner(); lastLook = null; }
      stopLineVideo(); // 次の行に media_url があれば、そこで最初から再生する
    }
    if (box.style.display === "block") {
      await new Promise(res => G.to(box, { y: 30, opacity: 0, duration: .2, onComplete: () => { box.style.display = "none"; res(); } }));
    }
    if ($("gameView").classList.contains("introduction")) {
      partnerLook = null;
      clearPortrait();
    } else idlePortrait();
    restoreStage(restoreBackground);
  }

  // 主人公（config の player）はプレイヤー自身の目線なので、立ち絵を出さない
  const isPlayer = ch => !!ch && ch.id === game.config.player;

  let partnerLook = null; // 直前に立っていた相手（主人公の行・地の文の後に戻す）
  function showPortrait(ch, url, changed) {
    // 会話していない時は担当の人物を立たせる（動画の背景では CSS で隠す）
    if (!ch && !url) { idlePortrait(); return; }
    if (!changed) return;
    if (isPlayer(ch)) {
      // portrait 列に画像の指定がある主人公の行だけ、その画像をこの行に限って出す。
      // 読めなければ人物の顔や人影にせず、相手の立ち絵に戻す
      if (url) { setPortrait({ id: "__player_line", name: ch.name, color: ch.color, stand_url: url }, false, { onFail: restorePartner }); return; }
      // 主人公が話す行は、立っている相手をそのまま残す（相手がこちらを見ている状態）
      if (!$("portrait").dataset.id || $("portrait").dataset.id === "__player_line") restorePartner();
      return;
    }
    const look = Object.assign({}, ch || { name: "?" }, url ? { stand_url: url } : {});
    partnerLook = look;
    setPortrait(look, false);
  }

  function restorePartner() {
    if (partnerLook) setPortrait(partnerLook, false);
    else idlePortrait();
  }

  function idlePortrait() {
    const p = currentStudent();
    partnerLook = p && !isPlayer(p) ? p : null;
    if (busy && partnerLook) setPortrait(partnerLook, true);
    else clearPortrait();
  }

  function clearPortrait() {
    const p = $("portrait");
    G.killTweensOf(p);
    const clip = p.querySelector("video");
    if (clip) { clip.pause(); clip.remove(); }
    p.innerHTML = ""; p.dataset.id = "";
  }

  function setPortrait(ch, idle, opts) {
    const p = $("portrait");
    // 早送りでアニメが重ならないように、先に止める
    clearPortrait();
    p.classList.toggle("idle", idle);
    p.dataset.id = ch.id || "?";
    const look = M.standing(ch, {
      video: idle ? ch.portrait_video : "",
      onFail: opts?.onFail ? () => { if (p.contains(look)) opts.onFail(); } : undefined
    });
    p.appendChild(look);
    G.fromTo(p, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: .45, ease: "power3.out" });
  }

  function sayLine(text) {
    return new Promise(resolve => {
      const el = $("dlgText"), next = $("dlgNext");
      const chars = Array.from(text);
      let i = 0, done = false;
      el.textContent = ""; next.style.visibility = "hidden";
      const finish = () => { clearInterval(timer); el.textContent = text; done = true; next.style.visibility = "visible"; };
      const timer = setInterval(() => { i++; el.textContent = chars.slice(0, i).join(""); if (i >= chars.length) finish(); }, game.config.text_speed);
      if (!chars.length) finish();
      advanceHandler = () => { if (!done) finish(); else { advanceHandler = null; resolve(); } };
    });
  }

  /* ---------- 選択肢 ---------- */
  function askChoice(opts) {
    return new Promise(resolve => {
      const box = $("choices");
      box.innerHTML = "";
      opts.forEach((o, n) => {
        const b = document.createElement("button");
        b.className = "choice"; if (n < 9) b.dataset.key = n + 1; // 数字キーは 1〜9 だけ
        b.innerHTML = `<span>${esc(C.fillText(game, st, o.c.label))}</span>`;
        b.onclick = e => { e.stopPropagation(); pick(o.i); };
        box.appendChild(b);
      });
      box.classList.add("show");
      box.scrollTop = 0;
      G.from(".choice", { x: 80, opacity: 0, duration: .35, stagger: .08, ease: "back.out(1.7)" });
      choiceHandler = n => { if (opts[n]) pick(opts[n].i); };
      function pick(i) {
        choiceHandler = null;
        G.to(".choice", { x: -60, opacity: 0, duration: .2, stagger: .04, onComplete: () => { box.classList.remove("show"); resolve(i); } });
      }
    });
  }

  /* ---------- イベント ---------- */
  async function showEvent(ev, deltas, queuedMedia, queued) {
    // 発生時点で展開した見出し・本文（キューに無い時は今の値で展開する）
    const evTitle = queued && queued.title != null ? queued.title : C.fillText(game, st, ev.title);
    const evBody = queued && queued.text != null ? queued.text : C.fillText(game, st, ev.text);
    const ch = game.charMap[ev.character];
    const style = ev.style || "";
    const color = style === "love" && ch ? ch.color : (style === "warning" ? "#111" : game.config.color_main);
    const introduction = ev.tag.trim() === "導入";
    const media = queuedMedia === undefined ? C.resolveMedia(game, st, ev.media_url) : queuedMedia;
    if (media) setStage(media, evTitle);
    if (!introduction) await cutin(ev.tag || "EVENT", style, color);
    const card = $("eventCard");
    card.className = (media ? "" : "no-media ") + (style === "warning" ? "warning" : "");
    card.style.setProperty("--c", color);
    $("evTag").textContent = ev.tag || "EVENT";
    $("evTitle").textContent = evTitle;
    $("evText").textContent = evBody;
    $("evDeltas").innerHTML = Object.keys(deltas || {}).filter(k => deltas[k]).map(k =>
      `<span class="chip ${deltas[k] > 0 ? "up" : "down"}">${esc(C.labelOf(game, k))} ${deltas[k] > 0 ? "+" : ""}${deltas[k]}</span>`).join("");
    const evMedia = $("evMedia");
    if (media) {
      M.mount(evMedia, media, { muted: !soundOn, onMissing: (u, reason) => { evMedia.innerHTML = `<div class="placeholder show">${M.placeholderHTML(u, ev.tag || "EVENT", "", reason)}</div>`; } });
    } else { evMedia.innerHTML = ""; evMedia.dataset.url = ""; }
    const stamp = $("evStamp");
    stamp.style.display = ev.stamp ? "grid" : "none";
    stamp.textContent = ev.stamp;
    stamp.className = style === "judge_ng" ? "ng" : "";
    const layer = $("eventLayer");
    layer.classList.toggle("introduction", introduction);
    layer.classList.add("show");
    G.fromTo(card, { scale: .7, rotation: -5, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: .5, ease: "back.out(1.8)" });
    if (ev.stamp) G.fromTo(stamp, { scale: 3, opacity: 0, rotation: 20 }, { scale: 1, opacity: .9, rotation: -14, duration: .35, delay: .55, ease: "power4.in",
      onComplete: () => G.fromTo(card, { x: -6 }, { x: 0, duration: .3, ease: "elastic.out(1, .25)" }) });
    if (style === "levelup" || style === "love" || style === "judge") {
      const r = card.getBoundingClientRect();
      setTimeout(() => fx.burst(r.left + r.width / 2, r.top + 40, [color, game.config.color_accent, "#ffffff", game.config.color_sub], 110), 250);
    }
    const stageSound = on => { const v = $("stageMedia").querySelector("video"); if (v) v.muted = !on; };
    if (media) stageSound(false);
    await new Promise(res => {
      const close = () => {
        layer.onclick = null; advanceHandler = null;
        const em = $("evMedia");
        em.querySelectorAll("video").forEach(v => v.pause());
        em.innerHTML = ""; em.dataset.url = "";
        stageSound(soundOn);
        G.to(card, { scale: .9, opacity: 0, y: 20, duration: .22, onComplete: () => { layer.classList.remove("show"); G.set(card, { y: 0 }); fx.mood("game"); res(); } });
      };
      setTimeout(() => { layer.onclick = close; advanceHandler = close; }, 350);
    });
  }

  function cutin(text, style, color) {
    const el = $("cutin");
    el.className = style;
    el.style.setProperty("--c", color);
    $("cutinText").textContent = text;
    el.style.display = "block";
    fx.mood("event");
    return new Promise(res => {
      G.timeline({ onComplete: () => { el.style.display = "none"; res(); } })
        .set("#cutin .band", { xPercent: -120 })
        .to("#cutin .band-a", { xPercent: 0, duration: .32, ease: "power4.out" })
        .to("#cutin .band-b", { xPercent: 0, duration: .32, ease: "power4.out" }, "<.06")
        .fromTo("#cutinText", { scale: 1.6, opacity: 0 }, { scale: 1, opacity: 1, duration: .3, ease: "back.out(2)" }, "<")
        .to("#cutin .band", { xPercent: 120, duration: .3, ease: "power4.in", stagger: .05 }, "+=.45");
    });
  }

  /* ---------- エンディング ---------- */
  // reached はエンジンが結末を決めた時のターン（finish の戻り値。end: を処理した時点の値）
  async function showEnding(ending, reached) {
    if (!ending) { toast("エンディングが決まりませんでした（endings シートを確認）"); return; }
    // イベント・結末の会話の効果でターンが動いても、クリア記録・結末の素材（{turn}）は結末が決まった時のターンで扱う
    if (!Number.isInteger(reached)) reached = st.turn;
    reached = Math.max(1, Math.min(reached, game.config.max_turn));
    st.turn = reached;
    if (ending.scene) await playScene(ending.scene);
    st.turn = reached;
    if (!records.endings.includes(ending.id)) records.endings.push(ending.id);
    const texts = endingTexts(ending, st);
    if (texts) { texts.at = new Date().toISOString(); records.texts[ending.id] = texts; } // アルバムでは、到達した時の値で展開した文を出す
    autosave(); // 会話の効果まで反映した状態を残す
    await wipe(() => showEndingScreen(ending));
  }

  function showEndingScreen(ending) {
    showView("endView");
    fx.mood("ending");
    M.mount($("endMedia"), C.resolveMedia(game, st, ending.media_url), {
      muted: !soundOn,
      onMissing: (u, reason) => { if (u) $("endMedia").innerHTML = M.missingHTML(u, reason); }
    });
    const idx = game.endings.indexOf(ending) + 1;
    $("endNo").textContent = `ENDING No.${String(idx).padStart(2, "0")} / ${game.endings.length}`;
    $("endTitle").textContent = C.fillText(game, st, ending.title);
    $("endGrade").textContent = ending.grade;
    $("endGrade").style.display = ending.grade ? "" : "none";
    $("endText").textContent = C.fillText(game, st, ending.text);
    const summaries = game.events.filter(e => e.ending_summary && Object.prototype.hasOwnProperty.call(st.seen, e.id) && st.seen[e.id]);
    const results = summaries.length ? summaries.map(e => C.fillText(game, st, e.ending_summary))
      : game.stats.map(s => `${s.name} ${st.stats[s.id]}`);
    $("endStats").innerHTML = results.map(text => `<span class="chip">${esc(text)}</span>`).join("");
    $("endCollection").innerHTML = game.endings.map(e => {
      const got = records.endings.includes(e.id);
      return `<span class="${e.id === ending.id ? "now" : got ? "got" : ""}">${got ? esc(albumText(e).title) : "？？？"}</span>`;
    }).join("");
    G.from(["#endNo", "#endTitle", "#endGrade", "#endText", "#endStats", "#endCollection", "#endView .row-btns"], { y: 30, opacity: 0, duration: .7, stagger: .18, ease: "power3.out" });
    G.from("#endGrade", { scale: 3, rotation: 40, duration: .5, delay: .6, ease: "power4.in" });
    setTimeout(() => fx.burst(innerWidth / 2, innerHeight * .3, null, 200), 700);
  }

  /* ============================== セーブ ============================== */
  const slotKey = s => `${game.config.save_key}:slot_${s}`;
  // 空き枠は null。JSON が壊れた枠は { broken: true }（空き枠と区別して「読み込めません」と出す）
  function readSlot(s) {
    let text = null;
    try { text = localStorage.getItem(slotKey(s)); } catch (e) { return null; }
    if (text == null) return null;
    try { return JSON.parse(text) ?? { broken: true }; } catch (e) { return { broken: true }; }
  }
  let saveWarned = false;
  function store(key, value) {
    try { localStorage.setItem(key, value); return true; }
    catch (e) {
      console.warn(e);
      if (!saveWarned) toast("セーブできませんでした。プレイは続けられます。");
      saveWarned = true;
      return false;
    }
  }
  // セーブ枠とアルバム（records）の両方の成否を返す
  function writeSlot(s) {
    const album = saveRecords();
    if (!album) {
      // アルバムが保存できない時、枠は到達した結末・解放した映像の記録が残る唯一の場所になりうる（クリア済みでも途中でも）
      // 形の壊れた枠（unlocked が文字列など）は記録として使えないので、判定で例外を出さずに上書きしてよい
      const prev = readSlot(s);
      if (prev && validSave(prev)) {
        // 旧枠の記録が、保存済みのアルバム・ほかの有効な枠・今回の状態のどこかに残るかを確かめる
        const saved = readSavedRecords(game.config.save_key);
        const now = st.over ? [st.ending] : []; // 今回保存する枠（クリア済みなら結末と文を復元できる）
        const media = new Set(saved.media.concat(savedEventVideos(st)));
        const ends = new Set(saved.endings.concat(now)), texts = new Set(Object.keys(saved.texts).concat(now));
        SLOTS.filter(x => x !== s).forEach(x => {
          const d = readSlot(x);
          if (!d || !validSave(d)) return;
          savedEventVideos(d.st).forEach(u => media.add(u));
          const id = restorableEnding(d);
          if (id) { ends.add(id); texts.add(id); }
        });
        const prevEnd = restorableEnding(prev);
        const only = savedEventVideos(prev.st).some(u => !media.has(u)) || (prevEnd && (!ends.has(prevEnd) || !texts.has(prevEnd)));
        if (only) { toast("この枠にしか残っていないアルバム記録があるため、上書きしませんでした"); return { slot: false, album, ok: false, kept: true }; }
      }
    }
    const slot = store(slotKey(s), JSON.stringify({ st, at: new Date().toISOString() }));
    return { slot, album, ok: slot && album };
  }
  // 再開できない状態（選べる行動が無いなど）で、やり直せる直前のオートセーブを上書きしない
  function autosave() {
    if (!st) return;
    const why = slotProblem({ st, at: new Date().toISOString() });
    if (why) {
      const album = saveRecords();
      if (st.over) { toast("クリア記録を保存できませんでした。" + why + (album ? "" : " アルバムの記録も保存できませんでした")); return; }
      const prev = readSlot("auto");
      toast(prev && !slotProblem(prev) ? "選べる行動がありません。直前のオートセーブからやり直せます" : "選べる行動がありません。セーブからやり直してください");
      return;
    }
    const w = writeSlot("auto");
    // クリア時は、以前に保存失敗の通知を出していても、何が残らなかったかを毎回伝える
    if (st.over && !w.ok && !w.kept) {
      toast(w.slot ? "クリア済みのセーブは保存しました。アルバムの記録を保存できませんでした"
        : w.album ? "アルバムの記録は保存しました。クリア済みのセーブを保存できませんでした"
        : "クリア済みのセーブとアルバムの記録を保存できませんでした");
    }
  }
  // アルバムの書き込みだけ失敗した時のため、枠から解放した映像を、ロードできるクリア済みの枠から結末を、到達済みに加える
  // 保存済みのアルバム記録を読む。古い版・手で書き換えた記録（true・"文字"・配列など）でも、使える項目だけを新しい形に移す
  // texts は、到達した時に展開した結末のタイトルと本文（{trust} などを到達時の値で残す）
  function readSavedRecords(key) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(key + ":records") || "null"); } catch (e) { saved = null; }
    const ok = saved && typeof saved === "object" && !Array.isArray(saved);
    const strs = v => (Array.isArray(v) ? v.filter(x => typeof x === "string") : []);
    const texts = {};
    if (ok && saved.texts && typeof saved.texts === "object" && !Array.isArray(saved.texts)) {
      Object.keys(saved.texts).forEach(id => {
        const t = saved.texts[id];
        if (t && typeof t.title === "string" && typeof t.text === "string") texts[id] = { title: t.title, text: t.text, at: typeof t.at === "string" ? t.at : "" };
      });
    }
    return { endings: ok ? strs(saved.endings) : [], media: ok ? strs(saved.media).filter(url => albumUrls.has(url)) : [], texts };
  }
  function savedEventVideos(state) {
    return (state.eventVideos ?? state.unlocked ?? []).filter(url => albumUrls.has(url));
  }
  // 到達した時の状態で、結末のタイトルと本文を展開して残す
  function endingTexts(ending, state) {
    try { return { title: C.fillText(game, state, ending.title), text: C.fillText(game, state, ending.text), at: "" }; }
    catch (e) { return null; }
  }
  // アルバムに出す結末のタイトルと本文。到達時の記録が無く、差し込みの値も分からない時は「到達済み」
  function albumText(e) {
    const t = records.texts[e.id];
    if (t) return t;
    const raw = /\{[^}]+\}/;
    return { title: raw.test(e.title) ? "到達済み" : e.title, text: raw.test(e.text) ? "到達済み" : e.text };
  }
  // 今の Excel で、この枠から到達した結末を復元できるか（ターン範囲外・結末が無い枠は不可）
  function restorableEnding(d) {
    return d && validSave(d) && d.st.over && !slotProblem(d) && game.endingMap[d.st.ending] ? d.st.ending : null;
  }
  function restoreFromSlots(g) {
    if (game !== g) return;
    SLOTS.forEach(s => {
      const d = readSlot(s);
      if (!d || !validSave(d)) return;
      // 解放した映像は、途中のセーブからも取り込む（結末はロードできるクリア済みの枠だけ）
      savedEventVideos(d.st).forEach(u => { if (!records.media.includes(u)) records.media.push(u); });
      const id = restorableEnding(d);
      if (!id) return;
      if (!records.endings.includes(id)) records.endings.push(id);
      // 到達時のタイトル・本文の記録が無ければ、クリア済みの枠の状態で補う
      if (g.endingMap[id] && !records.texts[id]) { const t = endingTexts(g.endingMap[id], d.st); if (t) records.texts[id] = t; }
    });
  }
  function saveRecords() {
    if (st) savedEventVideos(st).forEach(u => { if (!records.media.includes(u)) records.media.push(u); });
    // 別のタブで増えた記録を、古い記録で上書きして消さない
    const saved = readSavedRecords(game.config.save_key);
    saved.media.forEach(x => { if (!records.media.includes(x)) records.media.push(x); });
    saved.endings.forEach(x => { if (game.endingMap[x] && !records.endings.includes(x)) records.endings.push(x); });
    // 同じ結末の文は、到達日時の新しい方を残す（日時の無い旧形式は、ほかに記録が無い時だけ使う）
    Object.keys(saved.texts).forEach(id => {
      const mine = records.texts[id], theirs = saved.texts[id];
      if (!mine || (theirs.at && theirs.at > (mine.at || ""))) records.texts[id] = theirs;
    });
    restoreFromSlots(game);
    return store(game.config.save_key + ":records", JSON.stringify(records));
  }
  function loadSlot(s) {
    const d = readSlot(s);
    if (!d || slotProblem(d)) return false;
    st = restoreState(d.st);
    wipe(enterGame);
    return true;
  }
  // セーブの形を確かめる。旧版で欠けている項目は restoreState で補うので許し、値が入っている項目は型まで見る
  function validSave(d) {
    const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);
    const numDict = v => v === undefined || (isObj(v) && Object.values(v).every(x => typeof x === "number" && isFinite(x)));
    // 回数（会話の順番の添字に使う）は0以上の整数、乱数の種は整数、終了は真偽値
    const countDict = v => v === undefined || (isObj(v) && Object.values(v).every(x => Number.isInteger(x) && x >= 0));
    const seed = v => v === undefined || (Number.isInteger(v) && v >= 0);
    const list = v => v === undefined || Array.isArray(v);
    if (!isObj(d) || d.broken || !isObj(d.st) || typeof d.at !== "string" || isNaN(Date.parse(d.at))) return false;
    const s = d.st;
    // クリア済みなら、結末の id は空でない文字列（他の型だと結末の検索で例外になる）
    if (s.over === true && !(typeof s.ending === "string" && s.ending)) return false;
    return Number.isInteger(s.turn) && isObj(s.stats) && numDict(s.stats) && numDict(s.aff) && numDict(s.flags) && countDict(s.seen)
      && countDict(s.cmdCount) && seed(s.rngSeed) && seed(s.peekSeed) && (s.over === undefined || typeof s.over === "boolean") && list(s.log) && list(s.unlocked) && (s.log || []).every(x => typeof x === "string")
      && (s.unlocked || []).every(x => typeof x === "string") && list(s.eventVideos) && (s.eventVideos || []).every(x => typeof x === "string");
  }
  // データ側でパラメータや人物が増えていても遊べるように補う（元のセーブは書き換えない）
  function restoreState(saved) {
    const s = JSON.parse(JSON.stringify(saved));
    const fresh = C.newState(game);
    s.stats = s.stats || {}; s.aff = s.aff || {};
    Object.keys(fresh.stats).forEach(k => { if (!(k in s.stats)) s.stats[k] = fresh.stats[k]; });
    Object.keys(fresh.aff).forEach(k => { if (!(k in s.aff)) s.aff[k] = fresh.aff[k]; });
    // 好感度の対象でなくなった人物（主人公など）の古い値は残さない（はじめからと分岐が変わらないように）
    Object.keys(s.aff).forEach(k => { if (!(k in fresh.aff)) delete s.aff[k]; });
    // Excel で上限・下限を変えた時は、今の定義の範囲に収める（元のセーブは書き換えない）
    game.stats.forEach(d => { s.stats[d.id] = Math.max(d.min, Math.min(d.max, s.stats[d.id])); });
    game.characters.forEach(c => { if (c.id in s.aff) s.aff[c.id] = Math.max(0, Math.min(c.max_affection, s.aff[c.id])); });
    if (!Number.isInteger(s.rngSeed)) s.rngSeed = fresh.rngSeed;
    if (s.peekSeed === undefined) s.peekSeed = s.rngSeed;
    ["flags", "seen", "cmdCount"].forEach(k => { s[k] = s[k] || {}; });
    s.unlocked = s.unlocked || []; s.log = s.log || [];
    s.eventVideos = savedEventVideos(s);
    return s;
  }
  // 読み込めないセーブなら理由を返す（読み込めるなら空）。「つづきから」・ロード・セーブ画面で同じ判定を使う
  function slotProblem(d) {
    // 形の壊れた記録（手で書き換えた・古い版など）は、並べ替えや表示の前にここで外す
    if (!validSave(d)) return "このセーブは読み込めません";
    if (d.st.over) {
      if (!game.endingMap[d.st.ending]) return "このセーブのエンディングは、現在のゲームデータにありません";
      // 結末の素材（{turn}）やリザルトは到達ターンで表示するので、今の最終ターンを超えていたら使わない
      return d.st.turn >= 1 && d.st.turn <= game.config.max_turn ? "" : "このセーブの到達ターンは、現在のゲームデータの範囲外です";
    }
    // Excel を差し替えた後、最終ターンより先に進んでいる・選べるコマンドが無いセーブは再開できない
    try {
      const s = restoreState(d.st);
      if (!(s.turn >= 1 && s.turn <= game.config.max_turn)) return "このセーブは現在のゲームデータでは再開できません";
      if (!game.commands.some(cmd => { const cs = C.commandState(game, s, cmd); return cs.visible && cs.enabled; }))
        return "このセーブは現在のゲームデータでは再開できません";
    } catch (e) {
      console.warn(e);
      return "このセーブは現在のゲームデータでは再開できません";
    }
    return "";
  }
  function latestSlot() {
    return SLOTS.map(s => ({ s, d: readSlot(s) })).filter(x => x.d && !slotProblem(x.d)).sort((a, b) => b.d.at.localeCompare(a.d.at))[0];
  }

  /* ============================== パネル ============================== */
  let checkAbort = null; // 素材チェックの確認中の読み込みを止める
  function stopMediaCheck() { if (checkAbort) { checkAbort.abort(); checkAbort = null; } }
  function openPanel(title, tabs, render, { pausePetals = false } = {}) {
    $("panelTitle").textContent = title;
    const tabBox = $("panelTabs");
    tabBox.innerHTML = "";
    const body = $("panelBody");
    const show = i => {
      tabBox.querySelectorAll("button").forEach((b, n) => b.classList.toggle("on", n === i));
      stopMediaCheck();
      body.innerHTML = ""; body.scrollTop = 0;
      render(i, body);
    };
    (tabs || []).forEach((t, i) => { const b = document.createElement("button"); b.textContent = t; b.onclick = () => show(i); tabBox.appendChild(b); });
    holdBackground();
    fx.pausePetals(pausePetals);
    $("panel").classList.add("show");
    G.fromTo("#panelBox", { y: 40, opacity: 0, rotation: -1 }, { y: 0, opacity: 1, rotation: 0, duration: .3, ease: "back.out(1.6)" });
    show(0);
    if (!$("panel").contains(document.activeElement)) $("panelClose").focus({ preventScroll: true });
  }
  // 背後のボタンにフォーカスが残ると、Enter で行動が始まるので、開いている間は操作できないようにする
  let panelOpener = null, inertByPanel = [];
  function holdBackground() {
    if ($("panel").classList.contains("show")) return; // 開いたまま中身を替える時は、控えを保つ
    panelOpener = document.activeElement;
    inertByPanel = Array.from($("panel").parentElement.children)
      .filter(el => el !== $("panel") && el !== $("viewer") && el !== $("fileInput") && !el.inert);
    inertByPanel.forEach(el => { el.inert = true; });
  }
  function closePanel() {
    stopMediaCheck();
    const wasOpen = $("panel").classList.contains("show");
    $("panel").classList.remove("show"); $("panelBody").innerHTML = "";
    if (wasOpen) fx.pausePetals(false);
    inertByPanel.forEach(el => { el.inert = false; });
    inertByPanel = [];
    if (wasOpen) {
      // 見えていない画面のボタンには戻さない（Enter で押せてしまう）
      if (panelOpener && panelOpener.isConnected && panelOpener.focus && !panelOpener.closest(".view:not(.active)")) panelOpener.focus({ preventScroll: true });
      else if (document.activeElement) document.activeElement.blur();
    }
    panelOpener = null;
  }
  function blockedNow() {
    if (!busy && !switching) return false;
    toast("行動が終わってからセーブ・ロードできます");
    return true;
  }

  function openPeople(focusId) {
    const chars = game.characters;
    let cur = focusId || (chars[0] && chars[0].id);
    openPanel("人物ファイル", null, (i, body) => {
      body.innerHTML = `<div class="people"><div class="people-list"></div><div class="people-card"></div></div>`;
      const list = body.querySelector(".people-list");
      const draw = () => {
        list.innerHTML = "";
        chars.forEach(c => {
          const b = document.createElement("button");
          b.className = "rel" + (c.id === cur ? " on" : "");
          b.appendChild(M.avatar(c));
          b.insertAdjacentHTML("beforeend", `<div class="r-info"><div class="r-name">${esc(c.name)}</div><div class="r-role">${esc(c.role)}</div></div>`);
          b.onclick = () => { cur = c.id; draw(); };
          list.appendChild(b);
        });
        const c = game.charMap[cur];
        const wrap = body.querySelector(".people-card");
        if (!c) { wrap.innerHTML = "人物データがありません"; return; }
        wrap.innerHTML = "";
        const card = document.createElement("div");
        card.className = "idcard"; card.style.setProperty("--c", c.color);
        const left = document.createElement("div"); left.appendChild(M.avatar(c));
        card.appendChild(left);
        const aff = st && c.has_affection ? `<div class="aff">${esc(game.config.affection_label)} ${heartsHTML(st.aff[c.id] || 0, c.max_affection, c.color)} <b>${st.aff[c.id] || 0}</b></div>` : "";
        const skills = st ? game.stats.filter(s => s.character === c.id) : [];
        const skillList = skills.length ? `<p class="desc">${skills.map(s => `${esc(s.name)} ${st.stats[s.id]}`).join("　")}</p>` : "";
        card.insertAdjacentHTML("beforeend", `<div><div class="kana">${esc(c.kana)}</div><h3>${esc(c.name)}</h3><div class="role">${esc(c.role || "―")}</div>
          <dl>${c.profile.map(p => `<dt>${esc(p.label)}</dt><dd>${esc(p.value)}</dd>`).join("") || "<dt>―</dt><dd>プロフィール未設定</dd>"}</dl>
          ${c.description ? `<p class="desc">${esc(c.description)}</p>` : ""}${skillList}${aff}</div>`);
        wrap.appendChild(card);
        G.fromTo(card, { rotationY: -25, opacity: 0, transformPerspective: 900 }, { rotationY: 0, opacity: 1, duration: .45, ease: "power3.out" });
        card.onmousemove = e => {
          const r = card.getBoundingClientRect();
          G.to(card, { rotationY: ((e.clientX - r.left) / r.width - .5) * 10, rotationX: -((e.clientY - r.top) / r.height - .5) * 8, transformPerspective: 900, duration: .3 });
        };
        card.onmouseleave = () => G.to(card, { rotationY: 0, rotationX: 0, duration: .5 });
      };
      draw();
    });
  }

  function allMedia({ eventVideosOnly = false } = {}) {
    const set = [], seen = new Map();
    // group が同じものは、アルバムでは1項目として数える
    const add = (url, kind, label, group) => {
      if (!url) return;
      const key = kind === "SCENE" && M.kindOf(url) === "audio" ? "audio " + url : url;
      const hit = seen.get(key);
      if (hit) { hit.groups.add(group || url); return; }
      const item = { url, kind, label, groups: new Set([group || url]) };
      seen.set(key, item); set.push(item);
    };
    const phases = C.phasesInPlay(game); // 最終ターンまでに実際に来る時期だけ
    // {phase} {turn} は実際のファイル名に展開する（再生する時の resolveMedia と同じ名前になる）
    const addAll = (url, kind, label) => {
      if (!url || (eventVideosOnly && M.kindOf(url) !== "video")) return;
      if (url.includes("{turn}")) {
        for (let t = 1; t <= game.config.max_turn; t++) add(C.resolveMedia(game, { turn: t }, url), kind, `${label} ${t}`, url);
        return;
      }
      if (!url.includes("{phase}")) return add(url, kind, label);
      phases.forEach(p => add(url.split("{phase}").join(p), kind, `${label} ${p}`));
    };
    game.events.forEach(e => addAll(e.media_url, "EVENT", e.title));
    if (eventVideosOnly) {
      const scenes = new Map();
      game.events.forEach(e => {
        for (const id of [e.scene, ...e.choices.map(choice => choice.scene)]) {
          if (id && !scenes.has(id)) scenes.set(id, e.title || id);
        }
      });
      scenes.forEach((label, id) => game.scenes[id]?.forEach(line => addAll(line.media_url, "EVENT", label)));
      return set;
    }
    Object.keys(game.scenes).forEach(id => game.scenes[id].forEach(l => addAll(l.media_url, "SCENE", id)));
    game.commands.forEach(c => addAll(c.media_url, "ACTION", c.name));
    game.endings.forEach(e => addAll(e.media_url, "ENDING", e.title));
    return set;
  }

  function openGallery() {
    openPanel("アルバム", null, (_tab, body) => {
      const list = albumMedia;
      if (!list.length) { body.textContent = "イベント動画がありません。"; return; }
      const opened = new Set(records.media.concat(st ? savedEventVideos(st) : []));
      const got = list.filter(m => opened.has(m.url));
      const groupsOf = items => new Set(items.flatMap(m => Array.from(m.groups)));
      const gotGroups = groupsOf(got), total = groupsOf(list).size;
      // 解放したものは全部並べ、まだ何も解放していない項目は鍵つきを1枚だけ出す
      const shownLocked = new Set();
      const tiles = list.filter(m => {
        if (opened.has(m.url)) return true;
        const waiting = Array.from(m.groups).filter(g => !gotGroups.has(g) && !shownLocked.has(g));
        waiting.forEach(g => shownLocked.add(g));
        return waiting.length > 0;
      });
      body.innerHTML = `<div class="progress">解放 <b>${gotGroups.size}</b> / ${total}</div><div class="grid"></div>`;
      const grid = body.querySelector(".grid");
      tiles.forEach(m => {
        const open = opened.has(m.url);
        const t = document.createElement("div");
        t.className = "tile" + (open ? "" : " locked");
        if (open) {
          const holder = document.createElement("div"); holder.style.cssText = "position:absolute;inset:0";
          t.appendChild(holder);
          M.mount(holder, m.url, { loop: true, autoplay: false, onMissing: () => { holder.innerHTML = `<div class="noimg">読み込めません</div>`; } });
          t.insertAdjacentHTML("beforeend", `<span class="kind">${esc(m.kind)}</span><div class="cap">${esc(m.label)}${ADMIN ? " — " + esc(M.diskName(m.url)) : ""}</div><button title="大きく見る"></button>`);
          t.querySelector("button").onclick = () => openViewer(m.url);
        } else t.insertAdjacentHTML("beforeend", `<span class="kind">${esc(m.kind)}</span>`);
        grid.appendChild(t);
      });
    }, { pausePetals: true });
  }

  let heldMedia = [], viewerOpener = null, inertByViewer = [], viewerDone = null, heldBgm = null, viewerTimer = null;
  function playEventVideo(url) {
    return new Promise(done => openViewer(url, done));
  }

  function openViewer(url, done = null) {
    const viewer = $("viewer");
    if (viewer.classList.contains("show")) {
      if (!done) return;
      closeViewer(); // 素材を拡大している最中でも、イベントの動画は飛ばさずに再生する
    }
    const box = $("viewerBox");
    const seek = $("viewerSeek");
    seek.hidden = !done;
    seek.disabled = true;
    viewerDone = done;
    viewerOpener = document.activeElement;
    heldBgm = done && bgm && !bgm.paused ? bgm : null; // イベント動画の音と重ならないようにする
    if (heldBgm) heldBgm.pause();
    // 再生中に加えて、読み込みが終わると再生が始まる動画も止める
    heldMedia = Array.from(document.querySelectorAll("video, #dlgVoice"))
      .filter(v => !v.closest("#viewerBox") && !v.ended && (!v.paused || (v.autoplay && !v.dataset.stopped)))
      .map(v => ({ v, autoplay: v.autoplay }));
    heldMedia.forEach(({ v }) => { v.dataset.stopped = "1"; v.autoplay = false; v.pause(); });
    viewer.classList.toggle("event-video", !!done);
    viewer.setAttribute("aria-label", done ? "イベント動画" : "素材プレビュー");
    viewer.classList.add("show");
    // 拡大中は背後を操作できないようにする（Tab で移動して Enter で押せてしまうため）
    inertByViewer = Array.from(viewer.parentElement.children).filter(el => el !== viewer && !el.inert);
    inertByViewer.forEach(el => { el.inert = true; });
    const close = $("viewerClose");
    close.textContent = done ? "動画をスキップ" : "閉じる（Esc）";
    (done ? viewer : close).focus({ preventScroll: true });
    if (done) viewerTimer = setTimeout(() => {
      toast("イベント動画の読み込みが時間切れになりました。ゲームを続けます");
      closeViewer();
    }, MEDIA_WAIT_MS);
    const v = M.mount(box, url, {
      muted: !soundOn,
      loop: !done,
      // 実際に再生が始まるまで、時間切れの待ちは解除しない
      onPlaying: () => { if (done) { clearTimeout(viewerTimer); unlockEventVideo(url); } },
      onPlayError: (_url, error) => {
        if (!done) return; // 素材の拡大表示は、再生ボタンで手動再生できる
        if (error?.name === "NotAllowedError") {
          clearTimeout(viewerTimer); // 自動再生できない場合は操作バーから再生できる
          return;
        }
        toast("イベント動画を再生できませんでした。ゲームを続けます");
        closeViewer();
      },
      onMissing: (u, reason) => {
        if (done) {
          const noPicture = reason === "nopicture";
          toast(ADMIN ? `${noPicture ? "動画に映像がありません" : "動画を読み込めません"}: ${M.diskName(u)}`
            : noPicture ? "イベント動画を表示できませんでした。ゲームを続けます" : "イベント動画を読み込めませんでした。ゲームを続けます");
          closeViewer();
          return;
        }
        box.innerHTML = `<div class="placeholder show">${M.placeholderHTML(u, "NO FILE", "", reason)}</div>`;
      }
    });
    if (v && v.tagName === "VIDEO") {
      v.controls = true;
      if (done) {
        v.controlsList?.add("nofullscreen");
        v.disablePictureInPicture = true;
        const updateSeek = () => {
          if (box.contains(v)) seek.disabled = !Number.isFinite(v.duration) || v.duration <= 0;
        };
        v.addEventListener("durationchange", updateSeek);
        updateSeek();
        v.addEventListener("ended", () => { if (box.contains(v)) closeViewer(); }, { once: true });
      }
    }
  }
  function closeViewer() {
    const viewer = $("viewer");
    if (!viewer.classList.contains("show")) return;
    clearTimeout(viewerTimer);
    $("viewerSeek").disabled = true;
    $("viewerBox").querySelectorAll("video").forEach(v => v.pause());
    viewer.classList.remove("show", "event-video"); $("viewerBox").innerHTML = ""; $("viewerBox").dataset.url = "";
    heldMedia.filter(({ v }) => v.isConnected).forEach(({ v, autoplay }) => {
      delete v.dataset.stopped;
      if (v.closest(".view:not(.active)")) return;
      v.autoplay = autoplay;
      v.play().catch(() => {});
    });
    heldMedia = [];
    inertByViewer.forEach(el => { el.inert = false; }); // フォーカスを戻す前に解除する
    inertByViewer = [];
    if (heldBgm && heldBgm === bgm && soundOn) heldBgm.play().catch(() => {});
    heldBgm = null;
    if (viewerOpener && viewerOpener.isConnected && viewerOpener.focus) viewerOpener.focus({ preventScroll: true });
    viewerOpener = null;
    const done = viewerDone;
    viewerDone = null;
    if (done) done();
  }

  function seekEventVideo(seconds) {
    const video = $("viewerBox").querySelector("video");
    if (!viewerDone || !video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    // 一時停止中に早送りしても、動画の終了として扱わない。
    const end = Math.max(video.currentTime, video.duration - .25);
    const target = Math.max(0, Math.min(video.currentTime + seconds, end));
    if (target !== video.currentTime) video.currentTime = target;
  }

  function openSave() {
    openPanel("セーブ / ロード", null, (i, body) => {
      body.innerHTML = `<div class="slots"></div>`;
      const box = body.querySelector(".slots");
      SLOTS.forEach(s => {
        const d = readSlot(s);
        const row = document.createElement("div");
        row.className = "slot";
        let meta = "空きスロット";
        if (d && slotProblem(d) === "このセーブは読み込めません") meta = "";
        else if (d) {
          const tp = C.topStat(game, d.st);
          meta = `${d.st.turn}${esc(game.config.turn_label)}　${d.st.over ? "（クリア済み）" : ""}<br><small>${new Date(d.at).toLocaleString("ja-JP")}　${game.statMap[tp.id] ? esc(game.statMap[tp.id].name) + " " + tp.value : ""}</small>`;
        }
        row.innerHTML = `<div class="no">${s === "auto" ? "A" : s}</div><div class="meta">${s === "auto" ? "<b>オートセーブ</b><br>" : ""}${meta}</div>`;
        const bs = document.createElement("button"); bs.className = "btn"; bs.textContent = "セーブ";
        const cannotResume = () => !!st && !!slotProblem({ st, at: new Date().toISOString() });
        bs.disabled = !st || s === "auto" || busy || cannotResume();
        bs.onclick = () => {
          if (blockedNow()) return;
          if (cannotResume()) { toast("この状態は再開できないため、セーブできません"); return; }
          const w = writeSlot(s); if (!w.kept) toast(w.slot ? `スロット${s}にセーブしました` : "セーブできませんでした。ブラウザの保存設定や空き容量を確認してください"); openSave(); };
        const bl = document.createElement("button"); bl.className = "btn btn-main"; bl.textContent = "ロード";
        bl.disabled = !d || !!slotProblem(d) || busy;
        if (d && slotProblem(d)) row.querySelector(".meta").insertAdjacentHTML("beforeend", `<br><small>${esc(slotProblem(d))}</small>`);
        bl.onclick = () => { closePanel(); loadSlot(s); };
        row.append(bs, bl);
        box.appendChild(row);
      });
    });
  }

  /* ---------- ゲームデータ（Excel の読み込みと点検） ---------- */
  function openData() {
    if (!ADMIN) return;
    openPanel("ゲームデータ", ["読み込み・点検", "素材チェック", "書き方"], (tab, body) => {
      if (tab === 0) renderDataTab(body);
      else if (tab === 1) renderMediaCheck(body);
      else renderHelp(body);
    });
  }

  const issueItems = list => list.map(x => `<li class="${x.level}"><b>${x.level === "error" ? "エラー" : "注意"}</b>　[${esc(x.sheet)}${x.row ? " " + x.row + "行目" : ""}] ${esc(x.msg)}</li>`).join("");

  function renderDataTab(body) {
    const g = game;
    const errs = g.issues.filter(x => x.level === "error"), warns = g.issues.filter(x => x.level === "warn");
    body.innerHTML = `
      <div class="data-drop" id="drop">Excel ファイル（.xlsx）をここにドラッグ＆ドロップ<br>
        <small>シート: config / stats / characters / commands / events / choices / scenes / endings</small><br>
        <button class="btn btn-main" id="pick">ファイルを選ぶ</button>
        <button class="btn" id="reset">標準のゲームデータに戻す</button></div>
      ${bootError ? `<p style="margin-top:12px;font-size:13px"><b>${esc(bootError.msg)}</b>（今は同梱サンプルで起動しています）</p><ul class="issues">${issueItems(bootError.issues)}</ul>` : ""}
      ${savedError ? `<p style="margin-top:12px;font-size:13px"><b>${esc(savedError.msg)}</b></p><ul class="issues">${issueItems(savedError.issues)}</ul>` : ""}
      <p style="margin-top:12px;font-size:13px">読み込み中のデータ：<b>${esc(dataSource)}</b></p>
      ${notStored ? `<ul class="issues"><li class="error">このデータは次回用に保存できていません。画面を閉じると、もう一度読み込む必要があります。</li></ul>` : ""}
      <div class="data-sum">
        <div><b>${g.characters.length}</b><small>人物</small></div><div><b>${g.stats.length}</b><small>パラメータ</small></div>
        <div><b>${g.commands.length}</b><small>コマンド</small></div><div><b>${g.events.length}</b><small>イベント</small></div>
        <div><b>${Object.keys(g.scenes).length}</b><small>会話</small></div><div><b>${g.endings.length}</b><small>エンディング</small></div>
        <div><b>${g.config.max_turn}</b><small>ターン数</small></div><div><b>${allMedia().length}</b><small>素材</small></div>
      </div>
      <h4 style="font-family:var(--f-head);font-weight:400;margin-bottom:8px">点検結果：エラー ${errs.length} 件 ／ 注意 ${warns.length} 件</h4>
      <ul class="issues">${g.issues.map(x => `<li class="${x.level}"><b>${x.level === "error" ? "エラー" : "注意"}</b>　[${esc(x.sheet)}${x.row ? " " + x.row + "行目" : ""}] ${esc(x.msg)}</li>`).join("") || "<li>問題は見つかりませんでした。</li>"}</ul>`;
    const drop = body.querySelector("#drop");
    body.querySelector("#pick").onclick = () => $("fileInput").click();
    body.querySelector("#reset").onclick = async () => {
      if (switching) { toast("ゲームデータを読み込み中です"); return; }
      switching = true; // showTitle の画面切り替えが終わると解除される
      toast("ゲームデータを読み込み中です");
      const prevBootError = bootError;
      try {
        // 切り替え先が決まってから指定を消す（途中で失敗や再読み込みがあっても、今のデータが残る）
        const { g, source } = await loadStandardData();
        localStorage.removeItem(LAST_DATA_KEY);
        savedError = null; notStored = false;
        setGame(g, source);
        toast(bootError ? bootError.msg : "標準のゲームデータに戻しました");
        showTitle();
      } catch (e) {
        switching = false;
        bootError = prevBootError;
        console.error(e);
        toast("標準のゲームデータに切り替えられませんでした。現在のゲームデータで続けられます");
      }
    };
    ["dragenter", "dragover"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove("over"); }));
    drop.addEventListener("drop", e => { const f = e.dataTransfer.files[0]; if (f) readExcel(f); });
  }

  async function readExcel(file) {
    if (switching) return;
    switching = true; // 成功した時は showTitle の画面切り替えが終わると解除される
    toast("ゲームデータを読み込み中です");
    try {
      const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
      const raw = L.workbookToRaw(wb, window.XLSX);
      const g = L.normalize(raw);
      if (!g.ok) {
        switching = false;
        toast(`「${file.name}」にエラーがあります。直してからもう一度読み込んでください`);
        openPanel("ゲームデータ（読み込み失敗）", null, (i, body) => {
          body.innerHTML = `<p style="margin-bottom:12px">「${esc(file.name)}」は読み込みませんでした。下のエラーを直してください。</p><ul class="issues">${g.issues.map(x => `<li class="${x.level}">[${esc(x.sheet)}${x.row ? " " + x.row + "行目" : ""}] ${esc(x.msg)}</li>`).join("")}</ul>`;
        });
        return;
      }
      notStored = false;
      try { localStorage.setItem(LAST_DATA_KEY, JSON.stringify({ name: file.name, sheets: raw })); }
      catch (e) { console.warn(e); notStored = true; }
      bootError = null; savedError = null;
      setGame(g, file.name);
      // 通知は1回だけ（続けて出すと、保存の失敗が上書きされて見えない）
      toast(notStored ? "Excel を読み込みました。次回用には保存できなかったため、この画面を閉じると再読み込みが必要です" : `「${file.name}」を読み込みました`);
      showTitle();
    } catch (e) {
      switching = false;
      console.error(e);
      toast("Excel を読めませんでした: " + e.message);
    }
  }

  function renderMediaCheck(body) {
    const list = M.checkTargets(game, allMedia());
    body.innerHTML = `<p style="font-size:13px;margin-bottom:10px">データに書かれた素材ファイルが置かれているかを確かめます。<b id="mcSum">${list.length ? "確認中…" : "確認対象の素材はありません"}</b></p><ul class="issues" id="mcList"></ul>`;
    const ul = body.querySelector("#mcList");
    // この回で作った集計欄だけを更新する（タブを開き直した後に、前の回の結果が混ざらないように）
    const sum = body.querySelector("#mcSum");
    let ok = 0, ng = 0, unknown = 0, doneN = 0, next = 0;
    const rows = list.map(m => {
      const li = document.createElement("li");
      li.innerHTML = `<b>…</b>　[${esc(m.kind)}] <code>${esc(M.diskName(m.url))}</code>　${esc(m.label)}`;
      ul.appendChild(li);
      return { m, li };
    });
    stopMediaCheck();
    const { signal } = (checkAbort = new AbortController());
    const checkNext = () => {
      if (signal.aborted || next >= rows.length) return; // タブを離れたら残りは調べない
      const { m, li } = rows[next++];
      probe(m.url, m.type, signal).then(res => {
        if (signal.aborted) return;
        li.querySelector("b").textContent = res === null ? "確認できませんでした" : res ? "OK" : m.type === "image" && M.kindOf(m.url) !== "image" ? "画像として読み込めません。画像ファイルを指定してください" : "読み込めません";
        li.className = res === false ? "error" : "";
        if (res) { li.style.borderColor = "#13a36f"; ok++; } else if (res === false) ng++; else unknown++;
        doneN++;
        sum.textContent = doneN === rows.length ? `読み込めた ${ok} 件 ／ 読み込めない ${ng} 件${unknown ? ` ／ 確認できず ${unknown} 件` : ""}${ng ? "（ファイル名・置き場所・対応形式を確認してください）" : ""}` : `確認中… ${doneN}/${rows.length}`;
        checkNext();
      });
    };
    for (let i = 0; i < 6; i++) checkNext(); // 同時に調べるのは6件まで
  }

  // 置いてあれば true、読めなければ false、時間内に分からなければ null
  function probe(url, type, signal) {
    return new Promise(res => {
      if (type === "unplayable") return res(false); // 画面の素材欄に音声を書いても表示できない
      const kind = type || M.kindOf(url);
      let el;
      const fin = v => { clearTimeout(t); if (signal) signal.removeEventListener("abort", stop); res(v); if (el && el.removeAttribute) { el.onload = el.onerror = el.onloadedmetadata = el.onloadeddata = null; el.removeAttribute("src"); if (el.load) el.load(); } };
      const stop = () => fin(null);
      const t = setTimeout(stop, 8000);
      if (signal) signal.addEventListener("abort", stop);
      if (kind === "video" || kind === "audio") {
        el = document.createElement(kind); el.muted = true; el.onerror = () => fin(false);
        if (kind === "video") {
          // ゲーム画面と同じく、映像が読み込めるかまで確かめる
          el.preload = "auto"; el.onloadeddata = () => fin(M.hasPicture(el));
        } else { el.preload = "metadata"; el.onloadedmetadata = () => fin(true); }
      } else { el = new Image(); el.onload = () => fin(true); el.onerror = () => fin(false); }
      el.src = url;
    });
  }

  function renderHelp(body) {
    body.innerHTML = `<div class="data-help">
      <p>ゲームの中身はすべて Excel で決まります。<code>data/game.xlsx</code> をひな形にして、シートの行を書き換えてください。各シートの1行目は列名（変えない）、2行目は # で始まる説明、3行目からデータです。</p>
      <h4>条件式（unlock / condition の列）</h4>
      <p><code>study&gt;=100</code>　<code>turn==6 &amp;&amp; top&gt;=60</code>　<code>aff.ren&gt;=60 &amp;&amp; flag.ren_route</code>　<code>seen.collapse&gt;=3</code>　<code>cmd.work&gt;=10</code><br>
      使える名前：パラメータID・主人公のポイントID、turn、slot（週の中の枠番号）、top（育成対象の最大値）、phase、aff.人物ID、flag.名前、seen.イベントID、cmd.コマンドID、rand（0〜99）<br>
      選んだ選択肢は <code>flag.choice_イベントID</code> に番号で入ります。番号は choices シートでそのイベントの行を上から数えた番号で、条件で隠れる行も数えます（1行目が隠れて2行目だけ出た時、画面では「1」、条件式では <code>flag.choice_route==2</code>）。</p>
      <h4>効果式（effects の列）</h4>
      <p><code>study:+18, stam:-15, trust:+5, aff.ren:+5, flag.ren_route:1, stam:=50, end:burnout</code><br>
      +/- は増減、= は代入、* は倍。<code>end:エンディングID</code> でその場でエンディングへ。</p>
      <h4>文章の差し込み</h4>
      <p><code>{yui}</code>→人物名、<code>{ren.height}</code>→人物の項目、<code>{turn}</code> <code>{top}</code> <code>{top_value}</code> <code>{study}</code> <code>{aff.ren}</code></p>
      <h4>人物のプロフィール</h4>
      <p>characters シートに列を足すだけで、その項目が人物ファイルに出ます（2行目の説明が見出しになります）。</p>
      <h4>主人公のポイント</h4>
      <p><code>player_points</code> シートに1行1ポイント（id・name・min・max・initial）。画面上部に名前と値を表示し、効果式 <code>trust:+5</code> で増減、<code>events</code> の condition に <code>trust&gt;=10</code> と書くと、たまった時にイベントが起きます。主人公は立ち絵を出さず、セリフ枠の名前札が右側に出ます。</p>
      <h4>イベント動画</h4>
      <p><code>events</code> シートの <code>media_url</code> に動画ファイル名を書くと、イベントカードを挟まずゲームの動画枠で1回再生します。操作バーから一時停止・再開や早送りができます。再生が終わるか「動画をスキップ」で進むと、会話に戻ります。イベント会話の <code>media_url</code> に書いた動画も、該当するセリフの前に再生します。<code>scenes</code> の <code>media_url</code> に MP3 を書くと、その行のセリフに合わせて音声が流れます。</p>
      <h4>素材（動画・画像）</h4>
      <p>Excel にはファイル名だけを書き、ファイルは <code>media/</code> の中のシート名と同じ英語名のフォルダ（<code>media/scenes/</code> など。「会話」のように日本語のシート名を使う場合も同じ）に置きます。<code>https://</code> のURLも使えます。mp4 / webm / mov は動画、それ以外は画像として表示。置き忘れは「素材チェック」タブで確認できます。</p>
      <p><code>{phase}</code>（時期の番号。config の phase_turns で区切り）と <code>{turn}</code>（ターン番号）が使えるのは、commands・events・scenes・endings の <code>media_url</code> だけです。config の素材、人物画像、portrait には実際のファイル名を書いてください。</p>
      <p><code>scenes</code> の <code>bg_url</code> にはシーンの背景画像のファイル名を書きます。同じシーンで最初に指定した画像を使い、空欄か読み込めない場合は <code>config.default_media</code> に戻ります。セリフ行の動画を優先します。</p>
    </div>`;
  }

  /* ============================== 共通 ============================== */
  let toastTimer = null;
  // stay=true の時は自動で消さない（起動中の「読み込んでいます」など。次の toast か手動で消す）
  function toast(msg, stay) {
    const t = $("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = stay ? null : setTimeout(() => t.classList.remove("show"), 3200);
  }

  function toggleSound() {
    soundOn = !soundOn;
    const button = $("btnSound");
    button.querySelector("span").textContent = soundOn ? "音 ON" : "音 OFF";
    button.setAttribute("aria-pressed", String(soundOn));
    document.querySelectorAll("video").forEach(v => { if (!v.closest(".tile, .portrait-clip")) v.muted = !soundOn; });
    const voice = $("dlgVoice");
    voice.muted = !soundOn;
    if (soundOn && voice.hasAttribute("src") && voice.paused && !voice.ended) voice.play().catch(() => {});
    if (bgm) { soundOn ? bgm.play().catch(() => toast("BGM を再生できません" + (ADMIN ? "（" + game.config.bgm_url + "）" : ""))) : bgm.pause(); }
  }

  function action(act) {
    switch (act) {
      case "new": return newGame();
      case "continue": { const l = latestSlot(); if (l) loadSlot(l.s); return; }
      case "gallery": return openGallery();
      case "data": return openData();
      case "people": return openPeople(currentStudent()?.id || game.config.player);
      case "save": return openSave();
      case "sound": return toggleSound();
      case "title": if (busy) { toast("イベント中はタイトルに戻れません"); return; } autosave(); return showTitle();
    }
  }

  function bindGlobal() {
    function resumeInitialSound() {
      if (!game) return;
      document.removeEventListener("click", resumeInitialSound, true);
      document.removeEventListener("keydown", resumeInitialSound, true);
      if (!soundOn) return;
      if (bgm?.paused) bgm.play().catch(() => {});
      const titleVideo = document.querySelector("#titleView.active #titleMedia video");
      if (titleVideo) {
        titleVideo.muted = false;
        if (titleVideo.paused) titleVideo.play().catch(() => {});
      }
    }
    document.addEventListener("click", resumeInitialSound, true);
    document.addEventListener("keydown", resumeInitialSound, true);
    document.addEventListener("click", e => {
      const b = e.target.closest("[data-act]");
      if (b && !b.disabled && !switching) action(b.dataset.act);
    });
    $("dialogue").addEventListener("click", () => advanceHandler && advanceHandler());
    // 拡大表示の間に始まった動画（後から出るイベントの動画など）も止め、閉じたら再開する（play は伝わらないので capture で受ける）
    document.addEventListener("play", e => {
      const v = e.target;
      if (v.nodeName !== "VIDEO" || !$("viewer").classList.contains("show") || v.closest("#viewerBox")) return;
      if (!heldMedia.some(h => h.v === v)) heldMedia.push({ v, autoplay: v.autoplay });
      v.dataset.stopped = "1"; v.autoplay = false; v.pause();
    }, true);
    $("panelClose").onclick = closePanel;
    $("cmdCloseDetails").onclick = () => closeCommandDetails(true);
    for (const [id, selector, columns] of [["studentPicker", "button", 0], ["cmdBar", ".cmd", 3]]) {
      $(id).addEventListener("keydown", e => {
        const buttons = Array.from($(id).querySelectorAll(selector));
        const i = buttons.indexOf(e.target);
        if (i < 0) return;
        const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key];
        const edge = e.key === "Home" || e.key === "End";
        if (!delta && !edge) return;
        e.preventDefault();
        const step = edge ? (e.key === "Home" ? 1 : -1) : delta;
        let next = edge ? (step > 0 ? 0 : buttons.length - 1) : i + step;
        while (buttons[next]?.disabled) next += step;
        buttons[next]?.focus();
      });
    }
    $("panel").addEventListener("click", e => { if (e.target.id === "panel") closePanel(); });
    $("viewer").addEventListener("click", e => {
      const seek = e.target.closest("[data-video-seek]");
      if (seek) { seekEventVideo(Number(seek.dataset.videoSeek)); return; }
      if (e.target.id === "viewerClose" || (e.target.id === "viewer" && !viewerDone)) closeViewer();
    });
    $("fileInput").addEventListener("change", e => { const f = e.target.files[0]; if (f) readExcel(f); e.target.value = ""; });
    document.addEventListener("keydown", e => {
      if (e.target.tagName === "INPUT") return;
      if (!game) return; // 起動時の読み込み中
      if (switching) { e.preventDefault(); return; }
      if ($("viewer").classList.contains("show")) {
        if (e.key === "Escape") {
          e.preventDefault();
          if (!viewerDone) closeViewer();
        } else if (viewerDone && e.key === "Enter" && e.target === $("viewerClose")) {
          e.preventDefault();
        }
        return;
      }
      if (e.key === "Escape") {
        if ($("panel").classList.contains("show")) closePanel();
        else if (!$("cmdDetails").hidden) closeCommandDetails(true);
        return;
      }
      if ($("panel").classList.contains("show")) return;
      const view = document.querySelector(".view.active").id;
      if (view === "titleView") {
        if ($("titleView").classList.contains("loading-background")) return;
        const focusSel = () => { const b = document.querySelector("#titleMenu button.sel"); if (b) b.focus({ preventScroll: true }); };
        if (e.key === "ArrowDown") { selectTitle(titleSel + 1); focusSel(); e.preventDefault(); }
        else if (e.key === "ArrowUp") { selectTitle(titleSel - 1); focusSel(); e.preventDefault(); }
        else if ((e.key === "Enter" || e.key === " ") && document.activeElement && document.activeElement.closest("#titleMenu")) return; // フォーカス中のボタンをそのまま押す
        else if (e.key === "Enter" || e.key === " ") { const b = document.querySelector("#titleMenu button.sel"); if (b) b.click(); e.preventDefault(); }
        return;
      }
      if (e.key === " " || e.key === "Enter") { if (advanceHandler) { advanceHandler(); e.preventDefault(); } return; }
      if (/^[1-9]$/.test(e.key)) {
        if (choiceHandler) { choiceHandler(+e.key - 1); return; }
        if (view === "gameView" && !busy) {
          const b = document.querySelector(`#cmdBar [aria-keyshortcuts="${e.key}"]`);
          if (b && !e.repeat) b.click();
        }
        return;
      }
      if (view !== "gameView" || busy) return;
      const k = e.key.toLowerCase();
      if (k === "p") action("people"); else if (k === "g") action("gallery");
      else if (k === "s") action("save"); else if (k === "m") action("sound");
    });
    $("titleMenu").addEventListener("focusin", e => {
      const n = Array.from(document.querySelectorAll("#titleMenu button")).filter(x => !x.disabled).indexOf(e.target);
      if (n >= 0) selectTitle(n);
    });
    // マウスを乗せた項目にフォーカスも移し、選択表示・フォーカス・Enter で押す項目を常に同じにする
    document.querySelectorAll("#titleMenu button").forEach(b => b.addEventListener("mouseenter", () => {
      if (b.disabled || switching) return;
      b.focus({ preventScroll: true }); // focusin で selectTitle される
    }));
  }

  boot().catch(e => { console.error(e); $("toast").classList.remove("show"); document.body.insertAdjacentHTML("beforeend", `<pre style="position:fixed;inset:20px;z-index:999;background:#fff;padding:20px;border:3px solid #000;white-space:pre-wrap">起動できませんでした\n${esc(e.stack || e.message)}</pre>`); });
})();
