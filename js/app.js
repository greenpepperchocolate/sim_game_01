/*
 * App — 画面と進行。データ（game）はすべて Excel 由来で、このファイルにゲーム固有の内容は書かない。
 */
(function () {
  "use strict";
  const C = window.SimCore, L = window.SimLoader, M = window.SimMedia, G = window.gsap;
  const $ = id => document.getElementById(id);
  const esc = M.esc;
  const LAST_DATA_KEY = "sim_engine:last_data";
  const SLOTS = ["auto", "1", "2", "3"];

  let game = null, st = null, fx = null, records = { endings: [], media: [] };
  let busy = false, soundOn = false, bgm = null, dataSource = "";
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
    bindGlobal();
    const { g, source } = await loadInitialData();
    fx = window.Fx3D.create($("bg3d"), palette(g));
    setGame(g, source);
    showTitle(true);
  }

  async function loadInitialData() {
    // 1) 前回ユーザーが読み込んだ Excel  2) サーバー上の data/game.xlsx  3) 同梱サンプル
    try {
      const saved = JSON.parse(localStorage.getItem(LAST_DATA_KEY) || "null");
      if (saved && saved.sheets) {
        const g = L.normalize(saved.sheets);
        if (g.ok) return { g, source: saved.name + "（前回読み込み）" };
      }
    } catch (e) { console.warn(e); }
    if (/^https?:/.test(location.protocol)) {
      try { const g = await L.fromUrl("data/game.xlsx"); if (g.ok) return { g, source: "data/game.xlsx" }; }
      catch (e) { console.warn("data/game.xlsx を読めませんでした", e); }
    }
    return { g: L.normalize(window.SIM_SAMPLE.sheets), source: "同梱サンプル（data/sample-data.js）" };
  }

  function palette(g) {
    const c = g.config;
    return { main: c.color_main, accent: c.color_accent, ink: c.color_sub, petal: c.color_petal, sub2: "#4cc3d9" };
  }

  function setGame(g, source) {
    game = g; dataSource = source; st = null;
    $("statList").replaceChildren();
    delete $("heroPhoto").dataset.id;
    const c = g.config, r = document.documentElement.style;
    r.setProperty("--main", c.color_main); r.setProperty("--ink", c.color_sub);
    r.setProperty("--accent", c.color_accent); r.setProperty("--paper", c.color_paper);
    fx && fx.setPalette(palette(g));
    document.title = c.title;
    try { records = JSON.parse(localStorage.getItem(c.save_key + ":records") || "null") || { endings: [], media: [] }; }
    catch (e) { records = { endings: [], media: [] }; }
    if (bgm) { bgm.pause(); bgm = null; }
    if (c.bgm_url) { bgm = new Audio(c.bgm_url); bgm.loop = true; bgm.volume = 0.35; if (soundOn) bgm.play().catch(() => {}); }
  }

  /* ============================== 画面切替 ============================== */
  function showView(id) {
    document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === id));
  }

  function wipe(fn) {
    const w = document.createElement("div");
    w.style.cssText = "position:fixed;inset:-10% -20%;z-index:99;background:var(--ink);border-right:18px solid var(--accent);border-left:18px solid var(--main)";
    document.body.appendChild(w);
    G.set(w, { skewX: -12, xPercent: -140 });
    return new Promise(res => {
      G.timeline({ onComplete: () => { w.remove(); res(); } })
        .to(w, { xPercent: 0, duration: .38, ease: "power3.in" })
        .add(() => fn && fn())
        .to(w, { xPercent: 140, duration: .45, ease: "power3.out", delay: .08 });
    });
  }

  /* ============================== タイトル ============================== */
  function showTitle(first) {
    const c = game.config;
    const apply = () => {
      showView("titleView"); closePanel();
      $("titleLogo").innerHTML = Array.from(c.title).map(ch => `<span class="ch">${ch === " " ? "&nbsp;" : esc(ch)}</span>`).join("");
      $("titleEn").textContent = c.title_en || "";
      $("titleKicker").textContent = c.subtitle || "";
      $("titleIntro").textContent = c.intro || "";
      $("titleIntro").style.display = c.intro ? "" : "none";
      $("titleSky").innerHTML = `<div class="scenery">${M.sceneryHTML()}</div>`;
      renderTitleCast();
      $("btnContinue").disabled = !SLOTS.some(s => readSlot(s));
      const errs = game.issues.filter(i => i.level === "error").length;
      $("dataBadge").innerHTML = `<b class="${errs ? "ng" : ""}">${errs ? "DATA ERROR" : "DATA OK"}</b><span>${esc(dataSource)}</span>`;
      $("titleView").classList.remove("has-media");
      M.mount($("titleMedia"), c.title_media, { onReady: () => { $("titleView").classList.add("has-media"); $("titleCast").style.display = "none"; }, onMissing: () => { $("titleCast").style.display = ""; } });
      fx.mood("title");
      selectTitle(0);
      G.from("#titleLogo .ch", { y: -90, rotation: () => G.utils.random(-25, 25), opacity: 0, duration: .7, ease: "back.out(2.2)", stagger: .045 });
      G.from("#titleMenu li", { x: -60, opacity: 0, duration: .45, stagger: .07, delay: .35, ease: "power3.out" });
      G.from(["#titleKicker", "#titleEn", "#titleIntro", "#dataBadge"], { opacity: 0, y: 14, duration: .5, stagger: .06, delay: .2 });
    };
    first ? apply() : wipe(apply);
  }
  // タイトルの左右に登場人物を並べる（主人公以外を先に、最大4人）。タイトル用の素材がある時は出さない
  function renderTitleCast() {
    let box = $("titleCast");
    if (!box) { box = document.createElement("div"); box.id = "titleCast"; $("titleView").insertBefore(box, $("titleInner")); }
    box.innerHTML = "";
    const cast = game.characters.filter(c => c.id !== game.config.player).concat(game.characters.filter(c => c.id === game.config.player)).slice(0, 4);
    const spots = [{ left: "150px", z: 2 }, { right: "150px", z: 2 }, { left: "-30px", z: 1 }, { right: "-30px", z: 1 }];
    cast.forEach((c, i) => {
      const d = document.createElement("div");
      d.className = "cast";
      if (spots[i].left) d.style.left = spots[i].left; else d.style.right = spots[i].right;
      d.style.zIndex = spots[i].z;
      d.appendChild(M.standing(c));
      box.appendChild(d);
    });
    G.fromTo(box.children, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: .8, stagger: .1, delay: .3, ease: "power3.out" });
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
    if (!game.ok) { toast("データにエラーがあります。「ゲームデータ」で確認してください"); openData(); return; }
    st = C.newState(game);
    await wipe(enterGame);
    if (game.config.intro_scene) {
      busy = true; renderCommands();
      await playScene(game.config.intro_scene);
      busy = false; renderAll();
    }
    autosave();
  }

  function enterGame() {
    focusId = "";
    setUi("");
    $("result").className = "layer";
    showView("gameView"); closePanel();
    fx.mood("game");
    setStage("", game.charMap[game.config.player] ? game.charMap[game.config.player].name : game.config.title);
    idlePortrait();
    renderAll();
    G.from("#hud > *", { y: -40, opacity: 0, duration: .5, stagger: .05, ease: "back.out(1.6)" });
    // clearProps：アニメ後に inline style を残すと、行動中に引っ込める CSS が効かなくなる
    G.from("#heroCard", { x: -60, opacity: 0, duration: .55, ease: "power3.out", clearProps: "transform,opacity" });
    G.from("#sideCol .win", { x: 60, opacity: 0, duration: .55, stagger: .08, ease: "power3.out" });
    G.from(".cmd", { y: 60, opacity: 0, duration: .45, stagger: .04, delay: .2, ease: "back.out(1.6)" });
    if (st.over) { const e = game.endingMap[st.ending]; if (e) showEndingScreen(e); }
  }

  /* ============================== 描画 ============================== */
  function renderAll() { renderHud(); renderHero(); renderRelations(); renderLog(); renderCommands(); renderSceneHud(); }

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
    $("walletLabel").textContent = c.money_label;
    countTo($("walletVal"), st.money, v => C.formatMoney(game, v));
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
    G.to(o, { v: value, duration: .6, ease: "power2.out", onUpdate: () => { el.textContent = fmt(Math.round(o.v)); } });
  }

  function renderHero() {
    const p = game.charMap[game.config.player];
    const photo = $("heroPhoto");
    if (photo.dataset.id !== (p ? p.id : "")) {
      photo.innerHTML = ""; photo.dataset.id = p ? p.id : "";
      photo.appendChild(M.avatar(p || { name: game.config.title, color: game.config.color_main }));
      photo.onclick = () => p && openPeople(p.id);
      photo.style.cursor = p ? "pointer" : "";
    }
    $("heroName").textContent = p ? p.name : game.config.title;
    $("heroRole").textContent = p ? p.role : "";
    const list = $("statList");
    if (list.children.length !== game.stats.length) {
      list.innerHTML = game.stats.map(s => `<div class="stat" data-k="${esc(s.id)}" style="--c:${esc(s.color)}" title="${esc(s.description)}">
        <div class="s-ico">${esc(s.short.slice(0, 1))}</div><div class="s-name">${esc(s.name)}</div>
        <div class="s-val"></div><div class="s-bar"><i></i></div></div>`).join("");
    }
    game.stats.forEach(s => {
      const row = list.querySelector(`[data-k="${CSS.escape(s.id)}"]`);
      const v = st.stats[s.id];
      row.querySelector(".s-val").innerHTML = `${v}${s.growth ? `<small>${esc(C.rankOf(game, v, s.max))}</small>` : ""}`;
      G.to(row.querySelector("i"), { width: ((v - s.min) / (s.max - s.min) * 100) + "%", duration: .6, ease: "power2.out" });
      row.classList.toggle("danger", !s.growth && v <= s.min + (s.max - s.min) * 0.2);
    });
  }

  function heartsHTML(val, max, color) {
    const n = 5, per = max / n;
    let h = "";
    for (let i = 0; i < n; i++) h += `<b style="--c:${esc(color)};--f:${Math.max(0, Math.min(1, (val - i * per) / per))}"></b>`;
    return `<div class="hearts">${h}</div>`;
  }

  function renderRelations() {
    const list = $("relList");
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

  function renderLog() {
    $("miniLog").innerHTML = st.log.slice(0, 8).map(l => `<li>${esc(l)}</li>`).join("") || "<li>まだ記録がありません</li>";
  }

  function effectChips(cmd, head, plan) {
    const out = [];
    let gi = 0;
    cmd.effects.forEach(src => {
      let e = src;
      if (e.target === "end" || e.target === "goto" || e.target.startsWith("flag.")) return;
      const item = plan.items[gi];
      if (item && e.op === "add" && e.value > 0 && e.target.replace(/^stat\./, "") === item.key) { e = { target: e.target, op: "add", value: item.value }; gi++; }
      if (head && e.target.replace(/^stat\./, "") === head.key) { head = null; return; }
      const v = e.op === "set" ? "=" + e.value : (e.value > 0 ? "+" : "") + e.value;
      let label;
      if (e.target === "money") label = e.value > 0 ? C.formatMoney(game, e.value).replace(/^/, "+") : C.formatMoney(game, e.value);
      else if (e.target.startsWith("aff.")) { const c = game.charMap[e.target.slice(4)]; label = `♥${c ? c.name.split(/\s/).pop() : ""} ${v}`; }
      else { const s = game.statMap[e.target]; label = `${s ? s.short : e.target} ${v}`; }
      out.push(`<span class="chip ${e.value > 0 ? "up" : "down"}">${esc(label)}</span>`);
      if (e.op === "add" && e.value < 0 && game.statMap[e.target] && !game.statMap[e.target].growth) {
        const s = game.statMap[e.target];
        if (st.stats[s.id] + e.value <= s.min) out.push(`<span class="chip warn">${esc(s.name)}切れ注意</span>`);
      }
    });
    if (cmd.cost) out.push(`<span class="chip cost">${esc(C.formatMoney(game, cmd.cost))}</span>`);
    return out.join("");
  }

  const signed = (key, v) => (v > 0 ? "+" : v < 0 ? "-" : "±") + (key === "money" ? C.formatMoney(game, Math.abs(v)) : Math.abs(v));
  const keyColor = key => (game.statMap[key] ? game.statMap[key].color
    : key.startsWith("aff.") && game.charMap[key.slice(4)] ? game.charMap[key.slice(4)].color : game.config.color_main);
  const rate = f => f.rate.toFixed(2);
  // 倍率が無い時も「× 1.00」まで出して、式の形をそろえる
  const formulaText = it => [String(it.base)].concat(it.factors.length ? it.factors.map(f => rate(f)) : ["1.00"]).join(" × ");

  // カードの主役になる大きな数値：能力の伸び。無ければ最初のプラス効果
  function headline(cmd, plan) {
    if (plan.items.length) return { key: plan.items[0].key, value: plan.items[0].value };
    const e = cmd.effects.find(x => x.op === "add" && x.value > 0 && (x.target === "money" || game.statMap[x.target]));
    return e ? { key: e.target, value: e.value } : null;
  }

  function renderCommands() {
    const bar = $("cmdBar");
    bar.classList.toggle("busy", busy);
    $("gameView").classList.toggle("busy", busy);
    bar.innerHTML = "";
    hidePreview();
    let key = 0;
    game.commands.forEach(cmd => {
      const cs = C.commandState(game, st, cmd);
      if (!cs.visible) return;
      key++;
      const plan = C.preview(game, st, cmd);
      const head = headline(cmd, plan);
      const up = plan.items.some(it => it.factors.reduce((v, f) => v * f.rate, 1) > 1);
      const down = plan.items.some(it => it.factors.reduce((v, f) => v * f.rate, 1) < 1);
      const b = document.createElement("button");
      b.className = "cmd" + (cmd.ui ? " ui-" + cmd.ui : ""); b.dataset.id = cmd.id; b.dataset.key = key;
      b.style.setProperty("--c", cmd.color || game.config.color_main);
      b.disabled = !cs.enabled || busy || st.over;
      b.title = cmd.description;
      b.innerHTML = `<span class="k">${key <= 9 ? key : ""}</span>
        <div class="cmd-top"><div class="ico">${esc(cmd.icon || cmd.name.slice(0, 1))}</div><div class="nm">${esc(cmd.name)}${game.config.level_every && plan.items.length ? `<em>Lv.${plan.level}</em>` : ""}</div></div>
        <div class="big${up ? " boost" : ""}${down ? " weak" : ""}">${head ? `<b>${esc(signed(head.key, head.value))}</b><small>${esc(head.key === "money" ? game.config.money_label : C.labelOf(game, head.key))}</small>` : ""}</div>
        <div class="eff">${effectChips(cmd, head, plan)}</div>
        ${plan.items.length ? `<div class="risk${plan.risk ? " warn" : ""}">${plan.risk ? `失敗 ${plan.risk}%` : "失敗しない"}</div>` : `<div class="risk calm">${esc(cmd.description)}</div>`}
        ${!cs.enabled ? `<div class="lock"><span>${esc(cs.reason)}</span></div>` : ""}`;
      b.onclick = () => doCommand(cmd.id, b);
      b.onmouseenter = b.onfocus = () => { if (!b.disabled) showPreview(cmd); };
      b.onmouseleave = b.onblur = hidePreview;
      bar.appendChild(b);
    });
  }

  // カードに乗せた時：上がり幅の計算式を見せる
  function showPreview(cmd) {
    const plan = C.preview(game, st, cmd);
    if (!plan.items.length) return;
    $("preview").innerHTML = `<b class="pv-name">${esc(cmd.name)}</b>` + plan.items.map(it =>
      `<span class="pv-item" style="--c:${esc(keyColor(it.key))}"><i>${esc(C.labelOf(game, it.key))}</i>${esc(String(it.base))}${it.factors.map(f => `<u>×${rate(f)}<small>${esc(f.label)}</small></u>`).join("")}<strong>= +${it.value}</strong></span>`).join("") +
      (game.config.great_rate ? `<span class="pv-great">大成功 ${Math.round(game.config.great_rate * 100)}%</span>` : "");
    $("preview").classList.add("show");
  }
  function hidePreview() { const p = $("preview"); if (p) p.classList.remove("show"); }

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
    const c = game.charMap[focusId] || game.charMap[game.config.player];
    const side = $("sceneHud");
    if (!c) { side.innerHTML = ""; return; }
    const aff = c.has_affection ? st.aff[c.id] || 0 : null;
    side.style.setProperty("--c", c.color);
    side.innerHTML = `<div class="sh-head"><b>${esc(c.name)}</b><small>${esc(c.role)}</small></div>
      ${aff === null ? "" : `<div class="sh-aff"><span>${esc(game.config.affection_label)}</span>${heartsHTML(aff, c.max_affection, c.color)}<b>${aff}</b></div>`}
      <div class="sh-stats">${game.stats.filter(x => x.growth).map(x => `<div style="--c:${esc(x.color)}"><span>${esc(x.name)}</span><i><u style="width:${(st.stats[x.id] - x.min) / (x.max - x.min) * 100}%"></u></i><b>${st.stats[x.id]}</b></div>`).join("")}</div>`;
    $("sceneGauge").innerHTML = game.stats.filter(x => !x.growth).map(x => {
      const r = (st.stats[x.id] - x.min) / (x.max - x.min);
      return `<div class="sg${r <= .3 ? " low" : ""}" style="--c:${esc(x.color)}"><b>${st.stats[x.id]}</b><div class="sg-tube"><i style="height:${r * 100}%"></i></div><span>${esc(x.name)}</span></div>`;
    }).join("");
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
        ${stat && stat.growth ? `<i class="rk">${esc(C.rankOf(game, result.after[k], stat.max))}</i>` : "<i></i>"}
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
  function setStage(url, label) {
    const real = url || game.config.default_media;
    const ph = $("stagePh");
    $("stageTagText").textContent = label || "";
    ph.classList.remove("show");
    if (st) unlockMedia(real);
    // 同じ素材をもう一度出す時は読み込み直されないので、今の状態をそのまま使う
    const sm = $("stageMedia");
    if (!(sm.dataset.url === real && sm.firstChild)) $("gameView").classList.remove("has-media");
    M.mount(sm, real, {
      muted: !soundOn,
      onReady: () => { ph.classList.remove("show"); $("gameView").classList.add("has-media"); },
      onMissing: u => {
        $("gameView").classList.remove("has-media");
        ph.innerHTML = M.placeholderHTML(u, label || "NO SIGNAL", u ? "このファイルを置くと、ここで再生されます" : "");
        ph.classList.add("show");
      }
    });
  }

  function unlockMedia(url) {
    if (!url) return;
    if (st && !st.unlocked.includes(url)) st.unlocked.push(url);
    if (!records.media.includes(url)) records.media.push(url);
  }

  /* ============================== 進行 ============================== */
  async function doCommand(id, btn) {
    if (busy || !st || st.over) return;
    const cmd = game.commandMap[id];
    if (!C.commandState(game, st, cmd).enabled) return;
    busy = true;
    const rect = btn ? btn.getBoundingClientRect() : null;
    if (btn) G.fromTo(btn, { scale: .94 }, { scale: 1, duration: .35, ease: "back.out(3)" });
    let r;
    try { r = C.runCommand(game, st, id); }
    catch (e) { busy = false; toast(e.message); return; }
    focusId = focusOf(cmd);
    setUi(cmd.ui);
    setStage(r.media, cmd.name);
    renderAll();
    if (cmd.ui) showScore(r.result);
    if (!r.result.breakdown.length) popDeltas(r.deltas, rect);
    const rest = r.queue.slice();
    if (rest.length && rest[0].type === "scene") await playScene(rest.shift().id);
    if (r.result.breakdown.length) await showResult(cmd, r.result);
    setUi("");
    let endId = await runQueue(rest);
    endId = endId || r.endId;
    let res = C.endTurn(game, st, endId);
    if (res.queue && res.queue.length) {
      const e2 = await runQueue(res.queue);
      if (e2 && !res.over) res = C.endTurn(game, st, e2);
    }
    if (res.over) {
      autosave();
      await showEnding(res.ending);
      busy = false;
      return;
    }
    flipCalendar();
    setUi("");
    focusId = "";
    busy = false;
    renderAll();
    autosave();
  }

  // そのコマンドで好感度が動く人物を、場面HUDの相手にする
  function focusOf(cmd) {
    const e = cmd.effects.find(x => x.target.startsWith("aff."));
    return e ? e.target.slice(4) : "";
  }

  // キューを順に見せる。選択肢で強制終了が決まったら endId を返す
  async function runQueue(queue) {
    const q = queue.slice();
    let endId = null;
    while (q.length) {
      const it = q.shift();
      if (it.type === "scene") { await playScene(it.id); continue; }
      if (it.type !== "event") continue;
      const ev = game.eventMap[it.id];
      if (!ev) continue;
      const prevUi = uiNow;
      if (ev.ui) setUi(ev.ui);
      if (ev.character && game.charMap[ev.character]) focusId = ev.character;
      await showEvent(ev, it.deltas);
      renderAll();
      if (ev.scene) await playScene(ev.scene);
      const opts = ev.choices.map((c, i) => ({ c, i })).filter(o => C.test(game, st, o.c.condition));
      if (opts.length) {
        const pick = await askChoice(opts);
        const cr = C.choose(game, st, ev.id, pick);
        renderAll();
        popDeltas(cr.deltas);
        q.unshift.apply(q, cr.queue);
        if (cr.endId) endId = cr.endId;
      }
      if (ev.effects.some(e => e.target === "end")) endId = ev.effects.find(e => e.target === "end").value;
      if (ev.ui) setUi(prevUi);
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
      el.textContent = `${C.labelOf(game, k)} ${v > 0 ? "+" : ""}${k === "money" ? C.formatMoney(game, v) : v}`;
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
  async function playScene(id) {
    const lines = game.sceneMap[id];
    if (!lines || !lines.length) return;
    const box = $("dialogue");
    box.style.display = "block";
    G.fromTo(box, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: .3, ease: "power3.out" });
    let lastSpeaker = null;
    for (const line of lines) {
      if (line.media_url) setStage(C.resolveMedia(game, st, line.media_url), "");
      if (line.effects.length) { const r = C.applyEffects(game, st, line.effects); renderAll(); popDeltas(r.deltas); }
      const ch = game.charMap[line.speaker];
      const name = ch ? ch.name : line.speaker;
      $("dlgName").textContent = name;
      $("dlgName").style.setProperty("--c", ch ? ch.color : game.config.color_sub);
      $("dlgText").classList.toggle("narration", !name);
      if (ch && ch.has_affection) focusId = ch.id;
      renderSceneHud();
      showPortrait(ch, line.portrait, lastSpeaker !== line.speaker);
      lastSpeaker = line.speaker;
      for (const page of C.paginate(C.fillText(game, st, line.text), 44, 3)) await sayLine(page);
    }
    showPortrait(null);
    await new Promise(res => G.to(box, { y: 30, opacity: 0, duration: .2, onComplete: () => { box.style.display = "none"; res(); } }));
  }

  function showPortrait(ch, url, changed) {
    // 会話していない時は主人公を立たせる（背景の素材がある時は CSS で隠す）
    if (!ch && !url) { idlePortrait(); return; }
    if (!changed) return;
    setPortrait(Object.assign({}, ch || { name: "?" }, url ? { stand_url: url } : {}), false);
  }

  function idlePortrait() {
    const p = game.charMap[game.config.player];
    if (p) setPortrait(p, true);
    else $("portrait").innerHTML = "";
  }

  function setPortrait(ch, idle) {
    const p = $("portrait");
    // 早送りでアニメが重ならないように、先に止める
    G.killTweensOf(p);
    p.classList.toggle("idle", idle);
    p.innerHTML = "";
    p.appendChild(M.standing(ch));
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
        b.className = "choice"; b.dataset.key = n + 1;
        b.innerHTML = `<span>${esc(C.fillText(game, st, o.c.label))}</span>`;
        b.onclick = e => { e.stopPropagation(); pick(o.i); };
        box.appendChild(b);
      });
      box.classList.add("show");
      G.from(".choice", { x: 80, opacity: 0, duration: .35, stagger: .08, ease: "back.out(1.7)" });
      choiceHandler = n => { if (opts[n]) pick(opts[n].i); };
      function pick(i) {
        choiceHandler = null;
        G.to(".choice", { x: -60, opacity: 0, duration: .2, stagger: .04, onComplete: () => { box.classList.remove("show"); resolve(i); } });
      }
    });
  }

  /* ---------- イベント ---------- */
  async function showEvent(ev, deltas) {
    const ch = game.charMap[ev.character];
    const style = ev.style || "";
    const color = style === "love" && ch ? ch.color : (style === "warning" ? "#111" : game.config.color_main);
    await cutin(ev.tag || "EVENT", style, color);
    const media = C.resolveMedia(game, st, ev.media_url);
    if (media) setStage(media, ev.title);
    const card = $("eventCard");
    card.className = (media ? "" : "no-media ") + (style === "warning" ? "warning" : "");
    card.style.setProperty("--c", color);
    $("evTag").textContent = ev.tag || "EVENT";
    $("evTitle").textContent = C.fillText(game, st, ev.title);
    $("evText").textContent = C.fillText(game, st, ev.text);
    $("evDeltas").innerHTML = Object.keys(deltas || {}).filter(k => deltas[k]).map(k =>
      `<span class="chip ${deltas[k] > 0 ? "up" : "down"}">${esc(C.labelOf(game, k))} ${deltas[k] > 0 ? "+" : ""}${k === "money" ? esc(C.formatMoney(game, deltas[k])) : deltas[k]}</span>`).join("");
    const evMedia = $("evMedia");
    if (media) {
      M.mount(evMedia, media, { muted: !soundOn, onMissing: u => { evMedia.innerHTML = `<div class="placeholder show">${M.placeholderHTML(u, ev.tag || "EVENT", "")}</div>`; } });
    } else { evMedia.innerHTML = ""; evMedia.dataset.url = ""; }
    const stamp = $("evStamp");
    stamp.style.display = ev.stamp ? "grid" : "none";
    stamp.textContent = ev.stamp;
    stamp.className = style === "judge_ng" ? "ng" : "";
    const layer = $("eventLayer");
    layer.classList.add("show");
    G.fromTo(card, { scale: .7, rotation: -5, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: .5, ease: "back.out(1.8)" });
    if (ev.stamp) G.fromTo(stamp, { scale: 3, opacity: 0, rotation: 20 }, { scale: 1, opacity: .9, rotation: -14, duration: .35, delay: .55, ease: "power4.in",
      onComplete: () => G.fromTo(card, { x: -6 }, { x: 0, duration: .3, ease: "elastic.out(1, .25)" }) });
    if (style === "levelup" || style === "love" || style === "judge") {
      const r = card.getBoundingClientRect();
      setTimeout(() => fx.burst(r.left + r.width / 2, r.top + 40, [color, game.config.color_accent, "#ffffff", game.config.color_sub], 110), 250);
    }
    await new Promise(res => {
      const close = () => {
        layer.onclick = null; advanceHandler = null;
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
  async function showEnding(ending) {
    if (!ending) { toast("エンディングが決まりませんでした（endings シートを確認）"); return; }
    if (ending.scene) await playScene(ending.scene);
    if (!records.endings.includes(ending.id)) records.endings.push(ending.id);
    unlockMedia(ending.media_url);
    saveRecords();
    await wipe(() => showEndingScreen(ending));
  }

  function showEndingScreen(ending) {
    showView("endView");
    fx.mood("ending");
    M.mount($("endMedia"), ending.media_url, { muted: !soundOn, onMissing: () => {} });
    const idx = game.endings.indexOf(ending) + 1;
    $("endNo").textContent = `ENDING No.${String(idx).padStart(2, "0")} / ${game.endings.length}`;
    $("endTitle").textContent = C.fillText(game, st, ending.title);
    $("endGrade").textContent = ending.grade;
    $("endGrade").style.display = ending.grade ? "" : "none";
    $("endText").textContent = C.fillText(game, st, ending.text);
    $("endStats").innerHTML = game.stats.map(s => `<span class="chip">${esc(s.name)} ${st.stats[s.id]}</span>`).join("") +
      `<span class="chip">${esc(game.config.money_label)} ${esc(C.formatMoney(game, st.money))}</span>`;
    $("endCollection").innerHTML = game.endings.map(e => {
      const got = records.endings.includes(e.id);
      return `<span class="${e.id === ending.id ? "now" : got ? "got" : ""}">${got ? esc(e.title) : "？？？"}</span>`;
    }).join("");
    G.from(["#endNo", "#endTitle", "#endGrade", "#endText", "#endStats", "#endCollection", "#endView .row-btns"], { y: 30, opacity: 0, duration: .7, stagger: .18, ease: "power3.out" });
    G.from("#endGrade", { scale: 3, rotation: 40, duration: .5, delay: .6, ease: "power4.in" });
    setTimeout(() => fx.burst(innerWidth / 2, innerHeight * .3, null, 200), 700);
  }

  /* ============================== セーブ ============================== */
  const slotKey = s => `${game.config.save_key}:slot_${s}`;
  function readSlot(s) { try { return JSON.parse(localStorage.getItem(slotKey(s)) || "null"); } catch (e) { return null; } }
  function writeSlot(s) {
    localStorage.setItem(slotKey(s), JSON.stringify({ st, at: new Date().toISOString() }));
    saveRecords();
  }
  function autosave() { if (st) writeSlot("auto"); }
  function saveRecords() {
    if (st) st.unlocked.forEach(u => { if (!records.media.includes(u)) records.media.push(u); });
    localStorage.setItem(game.config.save_key + ":records", JSON.stringify(records));
  }
  function loadSlot(s) {
    const d = readSlot(s);
    if (!d) return false;
    st = d.st;
    // データ側でパラメータや人物が増えていても遊べるように補う
    const fresh = C.newState(game);
    Object.keys(fresh.stats).forEach(k => { if (!(k in st.stats)) st.stats[k] = fresh.stats[k]; });
    Object.keys(fresh.aff).forEach(k => { if (!(k in st.aff)) st.aff[k] = fresh.aff[k]; });
    ["flags", "seen", "cmdCount"].forEach(k => { st[k] = st[k] || {}; });
    st.unlocked = st.unlocked || []; st.log = st.log || [];
    wipe(enterGame);
    return true;
  }
  function latestSlot() {
    return SLOTS.map(s => ({ s, d: readSlot(s) })).filter(x => x.d).sort((a, b) => b.d.at.localeCompare(a.d.at))[0];
  }

  /* ============================== パネル ============================== */
  function openPanel(title, tabs, render) {
    $("panelTitle").textContent = title;
    const tabBox = $("panelTabs");
    tabBox.innerHTML = "";
    const body = $("panelBody");
    const show = i => {
      tabBox.querySelectorAll("button").forEach((b, n) => b.classList.toggle("on", n === i));
      body.innerHTML = ""; body.scrollTop = 0;
      render(i, body);
    };
    (tabs || []).forEach((t, i) => { const b = document.createElement("button"); b.textContent = t; b.onclick = () => show(i); tabBox.appendChild(b); });
    $("panel").classList.add("show");
    G.fromTo("#panelBox", { y: 40, opacity: 0, rotation: -1 }, { y: 0, opacity: 1, rotation: 0, duration: .3, ease: "back.out(1.6)" });
    show(0);
  }
  function closePanel() { $("panel").classList.remove("show"); $("panelBody").innerHTML = ""; }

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
        card.insertAdjacentHTML("beforeend", `<div><div class="kana">${esc(c.kana)}</div><h3>${esc(c.name)}</h3><div class="role">${esc(c.role || "―")}</div>
          <dl>${c.profile.map(p => `<dt>${esc(p.label)}</dt><dd>${esc(p.value)}</dd>`).join("") || "<dt>―</dt><dd>プロフィール未設定</dd>"}</dl>
          ${c.description ? `<p class="desc">${esc(c.description)}</p>` : ""}${aff}</div>`);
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

  function allMedia() {
    const set = [];
    const add = (url, kind, label) => { if (url && !set.some(x => x.url === url)) set.push({ url, kind, label }); };
    const phases = game.config.phase_turns.length + 1;
    game.events.forEach(e => {
      if (!e.media_url) return;
      if (/\{phase\}/.test(e.media_url)) for (let p = 1; p <= phases; p++) add(e.media_url.replace(/\{phase\}/g, p), "EVENT", e.title);
      else add(e.media_url, "EVENT", e.title);
    });
    Object.keys(game.scenes).forEach(id => game.scenes[id].forEach(l => add(l.media_url, "SCENE", id)));
    game.commands.forEach(c => {
      if (!c.media_url) return;
      if (/\{phase\}/.test(c.media_url)) for (let p = 1; p <= phases; p++) add(c.media_url.replace(/\{phase\}/g, p), "ACTION", `${c.name} ${p}`);
      else add(c.media_url, "ACTION", c.name);
    });
    game.endings.forEach(e => add(e.media_url, "ENDING", e.title));
    return set;
  }

  function openGallery() {
    openPanel("ギャラリー", ["イベント・映像", "エンディング"], (tab, body) => {
      if (tab === 0) {
        const list = allMedia();
        const got = list.filter(m => records.media.includes(m.url) || (st && st.unlocked.includes(m.url)));
        body.innerHTML = `<div class="progress">解放 <b>${got.length}</b> / ${list.length}</div><div class="grid"></div>`;
        const grid = body.querySelector(".grid");
        list.forEach(m => {
          const open = got.includes(m);
          const t = document.createElement("div");
          t.className = "tile" + (open ? "" : " locked");
          if (open) {
            const holder = document.createElement("div"); holder.style.cssText = "position:absolute;inset:0";
            t.appendChild(holder);
            M.mount(holder, m.url, { loop: true, onMissing: () => { holder.innerHTML = `<div class="noimg">ファイル未配置</div>`; } });
            const v = holder.querySelector("video"); if (v) { v.autoplay = false; v.preload = "metadata"; v.pause(); }
            t.insertAdjacentHTML("beforeend", `<span class="kind">${esc(m.kind)}</span><div class="cap">${esc(m.label)} — ${esc(m.url)}</div><button title="大きく見る"></button>`);
            t.querySelector("button").onclick = () => openViewer(m.url);
          } else t.insertAdjacentHTML("beforeend", `<span class="kind">${esc(m.kind)}</span>`);
          grid.appendChild(t);
        });
      } else {
        body.innerHTML = `<div class="progress">到達 <b>${records.endings.length}</b> / ${game.endings.length}</div><div class="end-list">${game.endings.map((e, i) => {
          const got = records.endings.includes(e.id);
          return `<div class="end-item ${got ? "got" : ""}"><div class="no">No.${String(i + 1).padStart(2, "0")} ${got && e.grade ? "／ " + esc(e.grade) : ""}</div><h4>${got ? esc(e.title) : "？？？"}</h4><p>${got ? esc(C.fillText(game, st, e.text)) : "まだ見ていないエンディング"}</p></div>`;
        }).join("")}</div>`;
      }
    });
  }

  function openViewer(url) {
    const box = $("viewerBox");
    M.mount(box, url, { muted: !soundOn, onMissing: u => { box.innerHTML = `<div class="placeholder show">${M.placeholderHTML(u, "NO FILE", "")}</div>`; } });
    const v = box.querySelector("video"); if (v) v.controls = true;
    $("viewer").classList.add("show");
  }
  function closeViewer() { $("viewer").classList.remove("show"); $("viewerBox").innerHTML = ""; $("viewerBox").dataset.url = ""; }

  function openLog() {
    openPanel("記録", null, (i, body) => {
      body.innerHTML = st && st.log.length ? `<ol class="loglist">${st.log.map(l => `<li>${esc(l)}</li>`).join("")}</ol>` : "まだ記録がありません。";
    });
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
        if (d) {
          const tp = C.topStat(game, d.st);
          meta = `${d.st.turn}${esc(game.config.turn_label)}　${d.st.over ? "（クリア済み）" : ""}<br><small>${new Date(d.at).toLocaleString("ja-JP")}　${game.statMap[tp.id] ? esc(game.statMap[tp.id].name) + " " + tp.value : ""}</small>`;
        }
        row.innerHTML = `<div class="no">${s === "auto" ? "A" : s}</div><div class="meta">${s === "auto" ? "<b>オートセーブ</b><br>" : ""}${meta}</div>`;
        const bs = document.createElement("button"); bs.className = "btn"; bs.textContent = "セーブ";
        bs.disabled = !st || s === "auto" || busy;
        bs.onclick = () => { writeSlot(s); toast(`スロット${s}にセーブしました`); openSave(); };
        const bl = document.createElement("button"); bl.className = "btn btn-main"; bl.textContent = "ロード";
        bl.disabled = !d || busy;
        bl.onclick = () => { closePanel(); loadSlot(s); };
        row.append(bs, bl);
        box.appendChild(row);
      });
    });
  }

  /* ---------- ゲームデータ（Excel の読み込みと点検） ---------- */
  function openData() {
    openPanel("ゲームデータ", ["読み込み・点検", "素材チェック", "書き方"], (tab, body) => {
      if (tab === 0) renderDataTab(body);
      else if (tab === 1) renderMediaCheck(body);
      else renderHelp(body);
    });
  }

  function renderDataTab(body) {
    const g = game;
    const errs = g.issues.filter(x => x.level === "error"), warns = g.issues.filter(x => x.level === "warn");
    body.innerHTML = `
      <div class="data-drop" id="drop">Excel ファイル（.xlsx）をここにドラッグ＆ドロップ<br>
        <small>シート: config / stats / characters / commands / events / choices / scenes / endings</small><br>
        <button class="btn btn-main" id="pick">ファイルを選ぶ</button>
        <button class="btn" id="reset">同梱サンプルに戻す</button></div>
      <p style="margin-top:12px;font-size:13px">読み込み中のデータ：<b>${esc(dataSource)}</b></p>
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
    body.querySelector("#reset").onclick = () => {
      localStorage.removeItem(LAST_DATA_KEY);
      setGame(L.normalize(window.SIM_SAMPLE.sheets), "同梱サンプル（data/sample-data.js）");
      toast("同梱サンプルに戻しました"); showTitle(); openData();
    };
    ["dragenter", "dragover"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove("over"); }));
    drop.addEventListener("drop", e => { const f = e.dataTransfer.files[0]; if (f) readExcel(f); });
  }

  async function readExcel(file) {
    try {
      const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
      const raw = L.workbookToRaw(wb, window.XLSX);
      const g = L.normalize(raw);
      if (!g.ok) {
        toast(`「${file.name}」にエラーがあります。直してからもう一度読み込んでください`);
        openPanel("ゲームデータ（読み込み失敗）", null, (i, body) => {
          body.innerHTML = `<p style="margin-bottom:12px">「${esc(file.name)}」は読み込みませんでした。下のエラーを直してください。</p><ul class="issues">${g.issues.map(x => `<li class="${x.level}">[${esc(x.sheet)}${x.row ? " " + x.row + "行目" : ""}] ${esc(x.msg)}</li>`).join("")}</ul>`;
        });
        return;
      }
      try { localStorage.setItem(LAST_DATA_KEY, JSON.stringify({ name: file.name, sheets: raw })); }
      catch (e) { toast("データが大きく次回用に保存できませんでした（今回は使えます）"); }
      setGame(g, file.name);
      toast(`「${file.name}」を読み込みました`);
      showTitle();
    } catch (e) {
      console.error(e);
      toast("Excel を読めませんでした: " + e.message);
    }
  }

  function renderMediaCheck(body) {
    const list = allMedia();
    game.characters.forEach(c => { if (c.stand_url && !list.some(m => m.url === c.stand_url)) list.unshift({ url: c.stand_url, kind: "立ち絵", label: c.name }); });
    game.characters.forEach(c => { if (c.image_url &&!list.some(m => m.url === c.image_url)) list.unshift({ url: c.image_url, kind: "人物", label: c.name }); });
    [game.config.title_media, game.config.default_media, game.config.bgm_url].forEach(u => { if (u && !list.some(m => m.url === u)) list.unshift({ url: u, kind: "設定", label: "config" }); });
    body.innerHTML = `<p style="font-size:13px;margin-bottom:10px">データに書かれた素材ファイルが置かれているかを確かめます。<b id="mcSum">確認中…</b></p><ul class="issues" id="mcList"></ul>`;
    const ul = body.querySelector("#mcList");
    let ok = 0, ng = 0, doneN = 0;
    list.forEach(m => {
      const li = document.createElement("li");
      li.innerHTML = `<b>…</b>　[${esc(m.kind)}] <code>${esc(m.url)}</code>　${esc(m.label)}`;
      ul.appendChild(li);
      probe(m.url).then(res => {
        li.querySelector("b").textContent = res ? "OK" : "未配置";
        li.className = res ? "" : "error";
        if (res) { li.style.borderColor = "#13a36f"; ok++; } else ng++;
        doneN++;
        const sum = body.querySelector("#mcSum");
        if (sum) sum.textContent = doneN === list.length ? `置いてある ${ok} 件 ／ 未配置 ${ng} 件` : `確認中… ${doneN}/${list.length}`;
      });
    });
  }

  function probe(url) {
    return new Promise(res => {
      const kind = M.kindOf(url);
      let el;
      const t = setTimeout(() => res(false), 8000);
      const fin = v => { clearTimeout(t); res(v); if (el && el.removeAttribute) { el.removeAttribute("src"); } };
      if (kind === "video" || kind === "audio") {
        el = document.createElement(kind); el.preload = "metadata"; el.muted = true;
        el.onloadedmetadata = () => fin(true); el.onerror = () => fin(false);
      } else { el = new Image(); el.onload = () => fin(true); el.onerror = () => fin(false); }
      el.src = url;
    });
  }

  function renderHelp(body) {
    body.innerHTML = `<div class="data-help">
      <p>ゲームの中身はすべて Excel で決まります。<code>data/game.xlsx</code> をひな形にして、シートの行を書き換えてください。各シートの1行目は列名（変えない）、2行目は # で始まる説明、3行目からデータです。</p>
      <h4>条件式（unlock / condition の列）</h4>
      <p><code>study&gt;=100</code>　<code>turn==6 &amp;&amp; top&gt;=60</code>　<code>aff.ren&gt;=60 &amp;&amp; flag.ren_route</code>　<code>seen.collapse&gt;=3</code>　<code>cmd.work&gt;=10</code><br>
      使える名前：パラメータID、turn、slot（週の中の枠番号）、money、top（育成対象の最大値）、phase、aff.人物ID、flag.名前、seen.イベントID、cmd.コマンドID、rand（0〜99）</p>
      <h4>効果式（effects の列）</h4>
      <p><code>study:+18, stam:-15, money:+3000, aff.ren:+5, flag.ren_route:1, stam:=50, end:burnout</code><br>
      +/- は増減、= は代入、* は倍。<code>end:エンディングID</code> でその場でエンディングへ。</p>
      <h4>文章の差し込み</h4>
      <p><code>{yui}</code>→人物名、<code>{ren.height}</code>→人物の項目、<code>{turn}</code> <code>{money}</code> <code>{top}</code> <code>{top_value}</code> <code>{study}</code> <code>{aff.ren}</code></p>
      <h4>人物のプロフィール</h4>
      <p>characters シートに列を足すだけで、その項目が人物ファイルに出ます（2行目の説明が見出しになります）。</p>
      <h4>素材（動画・画像）</h4>
      <p><code>media/</code> に置いてパスを書くか、<code>https://</code> のURLを書きます。mp4 / webm / mov は動画、それ以外は画像として表示。<code>{phase}</code> は時期の番号（config の phase_turns で区切り）に置き換わります。置き忘れは「素材チェック」タブで確認できます。</p>
    </div>`;
  }

  /* ============================== 共通 ============================== */
  let toastTimer = null;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
  }

  function toggleSound() {
    soundOn = !soundOn;
    $("btnSound").textContent = soundOn ? "音 ON" : "音 OFF";
    document.querySelectorAll("video").forEach(v => { if (!v.closest(".tile")) v.muted = !soundOn; });
    if (bgm) { soundOn ? bgm.play().catch(() => toast("BGM を再生できません（" + game.config.bgm_url + "）")) : bgm.pause(); }
  }

  function action(act) {
    switch (act) {
      case "new": return newGame();
      case "continue": { const l = latestSlot(); if (l) loadSlot(l.s); return; }
      case "gallery": return openGallery();
      case "data": return openData();
      case "people": return openPeople(game.config.player);
      case "log": return openLog();
      case "save": return openSave();
      case "sound": return toggleSound();
      case "title": if (busy) { toast("イベント中はタイトルに戻れません"); return; } autosave(); return showTitle();
    }
  }

  function bindGlobal() {
    document.addEventListener("click", e => {
      const b = e.target.closest("[data-act]");
      if (b && !b.disabled) action(b.dataset.act);
    });
    $("dialogue").addEventListener("click", () => advanceHandler && advanceHandler());
    $("panelClose").onclick = closePanel;
    $("panel").addEventListener("click", e => { if (e.target.id === "panel") closePanel(); });
    $("viewer").addEventListener("click", e => { if (e.target.id === "viewer") closeViewer(); });
    $("fileInput").addEventListener("change", e => { const f = e.target.files[0]; if (f) readExcel(f); e.target.value = ""; });
    document.addEventListener("keydown", e => {
      if (e.target.tagName === "INPUT") return;
      if (e.key === "Escape") { if ($("viewer").classList.contains("show")) closeViewer(); else closePanel(); return; }
      if ($("panel").classList.contains("show") || $("viewer").classList.contains("show")) return;
      const view = document.querySelector(".view.active").id;
      if (view === "titleView") {
        if (e.key === "ArrowDown") { selectTitle(titleSel + 1); e.preventDefault(); }
        else if (e.key === "ArrowUp") { selectTitle(titleSel - 1); e.preventDefault(); }
        else if (e.key === "Enter" || e.key === " ") { const b = document.querySelector("#titleMenu button.sel"); if (b) b.click(); e.preventDefault(); }
        return;
      }
      if (e.key === " " || e.key === "Enter") { if (advanceHandler) { advanceHandler(); e.preventDefault(); } return; }
      if (/^[1-9]$/.test(e.key)) {
        if (choiceHandler) { choiceHandler(+e.key - 1); return; }
        if (view === "gameView" && !busy) { const b = document.querySelector(`.cmd[data-key="${e.key}"]`); if (b && !b.disabled) b.click(); }
        return;
      }
      if (view !== "gameView" || busy) return;
      const k = e.key.toLowerCase();
      if (k === "p") action("people"); else if (k === "g") action("gallery"); else if (k === "l") action("log");
      else if (k === "s") action("save"); else if (k === "m") action("sound");
    });
    document.querySelectorAll("#titleMenu button").forEach((b, i) => b.addEventListener("mouseenter", () => {
      const btns = Array.from(document.querySelectorAll("#titleMenu button")).filter(x => !x.disabled);
      const n = btns.indexOf(b); if (n >= 0) selectTitle(n);
    }));
  }

  boot().catch(e => { console.error(e); document.body.insertAdjacentHTML("beforeend", `<pre style="position:fixed;inset:20px;z-index:999;background:#fff;padding:20px;border:3px solid #000;white-space:pre-wrap">起動できませんでした\n${esc(e.stack || e.message)}</pre>`); });
})();
