/*
 * SimLoader — Excel（.xlsx）や同梱サンプルを読み、エンジンが使う形に直して点検する。
 * 各シートは「1行目=列名（英字）」「2行目=#で始まる日本語の説明（任意）」「3行目以降=データ」。
 * # で始まる行と空行は読み飛ばす。
 */
(function (root) {
  "use strict";
  const Core = root.SimCore || (typeof require !== "undefined" ? require("./core.js") : null);
  const { num, truthy, splitList } = Core.util;

  // シート名の別名（日本語のシート名でも読めるように）
  const SHEET_ALIASES = {
    config: ["config", "設定"],
    stats: ["stats", "パラメータ", "ステータス"],
    characters: ["characters", "人物", "キャラクター", "登場人物"],
    commands: ["commands", "コマンド"],
    events: ["events", "イベント"],
    choices: ["choices", "選択肢"],
    scenes: ["scenes", "会話", "シーン", "シナリオ"],
    endings: ["endings", "エンディング"],
    bonuses: ["bonuses", "ボーナス", "倍率"]
  };

  const CHAR_CORE_KEYS = ["id", "name", "kana", "role", "is_player", "image_url", "stand_url","color", "has_affection",
    "initial_affection", "max_affection", "description", "order"];

  /* ---------- 生のシート（2次元配列）→ 行オブジェクト ---------- */
  function readTable(matrix) {
    const rows = (matrix || []).map(r => (r || []).map(v => (v == null ? "" : v)));
    if (!rows.length) return { rows: [], labels: {} };
    const header = rows[0].map(h => String(h).trim());
    const labels = {};
    const out = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const first = String(r[0] == null ? "" : r[0]).trim();
      if (first.startsWith("#")) {
        if (i === 1) header.forEach((h, k) => { if (h) labels[h] = String(r[k] || "").replace(/^#\s*/, "").trim(); });
        continue;
      }
      if (r.every(v => String(v).trim() === "")) continue;
      const o = { _row: i + 1 };
      header.forEach((h, k) => { if (h) o[h] = typeof r[k] === "string" ? r[k].trim() : r[k]; });
      out.push(o);
    }
    return { rows: out, labels };
  }

  function findSheet(raw, key) {
    const names = Object.keys(raw);
    for (const alias of SHEET_ALIASES[key]) {
      const hit = names.find(n => n.trim().toLowerCase() === alias.toLowerCase());
      if (hit) return raw[hit];
    }
    return null;
  }

  /* ---------- 正規化 ---------- */
  function normalize(raw) {
    const issues = [];
    const err = (sheet, row, msg) => issues.push({ level: "error", sheet, row, msg });
    err.count = () => issues.filter(i => i.level === "error").length;
    const warn = (sheet, row, msg) => issues.push({ level: "warn", sheet, row, msg });
    const tbl = {};
    Object.keys(SHEET_ALIASES).forEach(k => {
      const m = findSheet(raw, k);
      tbl[k] = readTable(m);
      if (!m && ["config", "stats", "commands", "endings"].includes(k)) err(k, 0, `シート「${k}」がありません`);
    });

    // config（key / value の2列）
    const cfgRaw = {};
    tbl.config.rows.forEach(r => { if (r.key) cfgRaw[String(r.key).trim()] = r.value; });
    const config = {
      title: String(cfgRaw.title || "UNTITLED"),
      subtitle: String(cfgRaw.subtitle || ""),
      title_en: String(cfgRaw.title_en || ""),
      intro: String(cfgRaw.intro || ""),
      max_turn: num(cfgRaw.max_turn, 48),
      turn_label: String(cfgRaw.turn_label || "週目"),
      turn_unit: String(cfgRaw.turn_unit || "週"),
      turn_en: String(cfgRaw.turn_en || "WEEK"),
      start_money: num(cfgRaw.start_money, 0),
      currency: String(cfgRaw.currency == null ? "¥" : cfgRaw.currency),
      currency_suffix: truthy(cfgRaw.currency_suffix || ""),
      money_label: String(cfgRaw.money_label || "所持金"),
      affection_label: String(cfgRaw.affection_label || "好感度"),
      variance: num(cfgRaw.variance, 0.15),
      phase_turns: String(cfgRaw.phase_turns || "").split(/[,、\s]+/).map(Number).filter(n => isFinite(n) && n > 0).sort((a, b) => a - b),
      ranks: String(cfgRaw.ranks || "G,F,E,D,C,B,A,S").split(/[,、\s]+/).filter(Boolean),
      player: String(cfgRaw.player || ""),
      save_key: String(cfgRaw.save_key || ("sim_" + String(cfgRaw.title || "game"))),
      title_media: String(cfgRaw.title_media || ""),
      default_media: String(cfgRaw.default_media || ""),
      intro_scene: String(cfgRaw.intro_scene || ""),
      bgm_url: String(cfgRaw.bgm_url || ""),
      color_main: String(cfgRaw.color_main || "#ff5a36"),
      color_sub: String(cfgRaw.color_sub || "#1c2541"),
      color_accent: String(cfgRaw.color_accent || "#ffd23f"),
      color_paper: String(cfgRaw.color_paper || "#f3ede2"),
      color_petal: String(cfgRaw.color_petal || "#ffb7c5"),
      text_speed: num(cfgRaw.text_speed, 28),
      // 暦の表示。start_month を入れると「4月 第1週」のように出す（turns_per_month ターンで1か月）。空欄ならターン数で出す
      start_month: num(cfgRaw.start_month, 0),
      turns_per_month: num(cfgRaw.turns_per_month, 4),
      turns_per_week: num(cfgRaw.turns_per_week, 1),
      year_label: String(cfgRaw.year_label || ""),
      // 育成の手触り。0 や空欄にするとその仕組みは使わない
      level_every: num(cfgRaw.level_every, 0),
      level_rate: num(cfgRaw.level_rate, 0.05),
      level_max: num(cfgRaw.level_max, 5),
      great_rate: num(cfgRaw.great_rate, 0),
      great_mult: num(cfgRaw.great_mult, 1.5),
      fail_mult: num(cfgRaw.fail_mult, 0)
    };

    // stats
    const stats = tbl.stats.rows.map(r => ({
      id: String(r.id), name: String(r.name || r.id), short: String(r.short || r.name || r.id),
      color: String(r.color || "#888"), min: num(r.min, 0), max: num(r.max, 100),
      initial: num(r.initial, 0), growth: truthy(r.growth), description: String(r.description || ""), _row: r._row
    })).filter(s => s.id && s.id !== "undefined");

    // characters（決まった列以外はすべてプロフィール項目として表示する）
    const charLabels = tbl.characters.labels;
    const characters = tbl.characters.rows.map((r, i) => {
      const profile = [];
      Object.keys(r).forEach(k => {
        if (k === "_row" || CHAR_CORE_KEYS.includes(k)) return;
        const v = r[k];
        if (String(v).trim() === "") return;
        profile.push({ key: k, label: charLabels[k] || k, value: String(v) });
      });
      return {
        id: String(r.id), name: String(r.name || r.id), kana: String(r.kana || ""), role: String(r.role || ""),
        is_player: truthy(r.is_player), image_url: String(r.image_url || ""), stand_url: String(r.stand_url || ""), color: String(r.color || "#ff5a36"),
        has_affection: r.has_affection === "" || r.has_affection == null ? !truthy(r.is_player) : truthy(r.has_affection),
        initial_affection: num(r.initial_affection, 0), max_affection: num(r.max_affection, 100),
        description: String(r.description || ""), order: num(r.order, i), profile, _row: r._row
      };
    }).filter(c => c.id && c.id !== "undefined").sort((a, b) => a.order - b.order);
    if (!config.player) { const p = characters.find(c => c.is_player); if (p) config.player = p.id; }

    // scenes（scene_id ごとにまとめる。scene_id 空欄は直前と同じシーン）
    const scenes = {};
    let lastScene = null;
    tbl.scenes.rows.forEach(r => {
      const id = String(r.scene_id || "").trim() || lastScene;
      if (!id) { warn("scenes", r._row, "scene_id がありません"); return; }
      lastScene = id;
      (scenes[id] = scenes[id] || []).push({
        speaker: String(r.speaker || ""), text: String(r.text || ""), media_url: String(r.media_url || ""),
        portrait: String(r.portrait || ""), effects: safeEffects(r.effects, "scenes", r._row), _row: r._row
      });
    });

    function safeEffects(src, sheet, row) {
      try { return Core.parseEffects(src); } catch (e) { err(sheet, row, e.message); return []; }
    }

    const commands = tbl.commands.rows.map((r, i) => ({
      id: String(r.id), name: String(r.name || r.id), sub: String(r.sub || ""), color: String(r.color || ""),
      icon: String(r.icon || ""), effects: safeEffects(r.effects, "commands", r._row),
      cost: num(r.cost, 0), unlock: String(r.unlock || ""), lock_text: String(r.lock_text || ""),
      visible: String(r.visible || ""), risk: String(r.risk || ""), ui: String(r.ui || ""), scenes: splitList(r.scenes), media_url: String(r.media_url || ""),
      description: String(r.description || ""), order: num(r.order, i), _row: r._row
    })).filter(c => c.id && c.id !== "undefined").sort((a, b) => a.order - b.order);

    const choicesBy = {};
    tbl.choices.rows.forEach(r => {
      const eid = String(r.event_id || "");
      if (!eid) { warn("choices", r._row, "event_id がありません"); return; }
      (choicesBy[eid] = choicesBy[eid] || []).push({
        label: String(r.label || "……"), condition: String(r.condition || ""),
        effects: safeEffects(r.effects, "choices", r._row), scene: String(r.scene || ""),
        log: String(r.log || ""), _row: r._row
      });
    });

    const events = tbl.events.rows.map((r, i) => ({
      id: String(r.id), timing: String(r.timing || "after") === "turn_start" ? "turn_start" : "after",
      condition: String(r.condition || ""), once: r.once === "" || r.once == null ? true : truthy(r.once),
      priority: num(r.priority, 0), tag: String(r.tag || "EVENT"), title: String(r.title || ""),
      text: String(r.text || ""), media_url: String(r.media_url || ""), effects: safeEffects(r.effects, "events", r._row),
      scene: String(r.scene || ""), character: String(r.character || ""), log: String(r.log || ""),
      goal: String(r.goal || ""), style: String(r.style || ""), stamp: String(r.stamp || ""), ui: String(r.ui || ""), choices: choicesBy[String(r.id)] || [], _i: i, _row: r._row
    })).filter(e => e.id && e.id !== "undefined").sort((a, b) => b.priority - a.priority || a._i - b._i);

    const endings = tbl.endings.rows.map((r, i) => ({
      id: String(r.id), priority: num(r.priority, 0), condition: String(r.condition || ""),
      title: String(r.title || r.id), text: String(r.text || ""), media_url: String(r.media_url || ""),
      character: String(r.character || ""), scene: String(r.scene || ""), forced_only: truthy(r.forced_only || ""),
      grade: String(r.grade || ""), _i: i, _row: r._row
    })).filter(e => e.id && e.id !== "undefined").sort((a, b) => b.priority - a.priority || a._i - b._i);

    const bonuses = tbl.bonuses.rows.map(r => ({
      id: String(r.id || ""), label: String(r.label || r.id || "ボーナス"), condition: String(r.condition || ""),
      rate: num(r.rate, 1), target: String(r.target || "").split(/[,、|｜\s]+/).filter(Boolean), _row: r._row
    }));

    const game = {
      config, stats, characters, commands, events, endings, scenes, bonuses,
      statMap: indexBy(stats), charMap: indexBy(characters), commandMap: indexBy(commands),
      eventMap: indexBy(events), endingMap: indexBy(endings), sceneMap: scenes,
      labels: { characters: charLabels }
    };
    validate(game, err, warn);
    game.issues = issues;
    game.ok = !issues.some(x => x.level === "error");
    return game;
  }

  function indexBy(list) { const m = {}; list.forEach(x => { m[x.id] = x; }); return m; }

  /* ---------- 点検（参照切れ・書式ミスを見つける） ---------- */
  function validate(game, err, warn) {
    const { stats, characters, commands, events, endings, scenes, config } = game;
    dupCheck("stats", stats, err); dupCheck("characters", characters, err); dupCheck("commands", commands, err);
    dupCheck("events", events, err); dupCheck("endings", endings, err);
    stats.forEach(s => { if (game.charMap[s.id]) err("stats", s._row, `id「${s.id}」が人物の id と重複しています`); });
    if (!stats.length) err("stats", 0, "パラメータが1つもありません");
    if (!commands.length) err("commands", 0, "コマンドが1つもありません");
    if (!Number.isInteger(config.turns_per_week) || config.turns_per_week < 1 ||
        (config.start_month > 0 && config.turns_per_month % config.turns_per_week !== 0)) {
      err("config", 0, "turns_per_week は1以上の整数にし、暦を表示する場合は turns_per_month を割り切れる値にしてください");
    }
    if (config.player && !game.charMap[config.player]) err("config", 0, `player「${config.player}」が characters にいません`);
    if (!endings.some(e => !e.condition && !e.forced_only)) warn("endings", 0, "条件が空欄のエンディング（どれにも当てはまらない時の受け皿）がありません。最後の行が使われます");

    const RESERVED = ["turn", "slot", "money", "top", "phase", "max_turn", "rand"];
    const checkIds = (sheet, row, cond) => {
      if (!String(cond || "").trim()) return;
      let ast;
      try { ast = Core.compile(cond); } catch (e) { err(sheet, row, e.message); return; }
      Core.collectIds(ast).forEach(id => {
        if (game.statMap[id] || RESERVED.includes(id)) return;
        const [ns, key] = id.split(".");
        if (key) {
          if (ns === "aff" && game.charMap[key]) return;
          if (ns === "stat" && game.statMap[key]) return;
          if (ns === "seen" && game.eventMap[key]) return;
          if (ns === "cmd" && game.commandMap[key]) return;
          if (ns === "flag") return;
        }
        err(sheet, row, `条件式「${cond}」の「${id}」が見つかりません`);
      });
    };
    const checkEffects = (sheet, row, effects) => effects.forEach(e => {
      if (e.target === "end") { if (!game.endingMap[e.value]) err(sheet, row, `end:${e.value} のエンディングがありません`); return; }
      if (e.target === "goto" || e.target === "money" || e.target === "turn") return;
      const [ns, key] = e.target.split(".");
      if (key) {
        if (ns === "aff" && !game.charMap[key]) err(sheet, row, `効果の「${e.target}」の人物がいません`);
        else if (ns === "stat" && !game.statMap[key]) err(sheet, row, `効果の「${e.target}」のパラメータがありません`);
        else if (!["aff", "stat", "flag"].includes(ns)) err(sheet, row, `効果の「${e.target}」は使えません`);
        return;
      }
      if (!game.statMap[e.target]) err(sheet, row, `効果の「${e.target}」のパラメータがありません`);
    });
    const checkScene = (sheet, row, id) => { if (id && !scenes[id]) err(sheet, row, `会話「${id}」が scenes にありません`); };
    const UI_NAMES = ["", "night"];
    const checkUi = (sheet, row, ui) => { if (!UI_NAMES.includes(ui)) warn(sheet, row, `ui「${ui}」は使えません（空欄 か night）`); };
    (game.bonuses || []).forEach(b => {
      checkIds("bonuses", b._row, b.condition);
      b.target.forEach(t => { if (!game.statMap[t] && !game.commandMap[t]) err("bonuses", b._row, `target「${t}」のパラメータもコマンドもありません`); });
    });

    commands.forEach(c => {
      checkIds("commands", c._row, c.unlock); checkIds("commands", c._row, c.visible); checkEffects("commands", c._row, c.effects);
      c.scenes.forEach(s => checkScene("commands", c._row, s));
      checkIds("commands", c._row, c.risk); checkUi("commands", c._row, c.ui);
    });
    events.forEach(e => {
      checkIds("events", e._row, e.condition); checkEffects("events", e._row, e.effects); checkScene("events", e._row, e.scene);
      checkUi("events", e._row, e.ui);
      if (e.character && !game.charMap[e.character]) err("events", e._row, `character「${e.character}」がいません`);
      if (!e.condition) warn("events", e._row, `イベント「${e.id}」は条件が空欄なので最初の行動で必ず起きます`);
      e.choices.forEach(ch => { checkIds("choices", ch._row, ch.condition); checkEffects("choices", ch._row, ch.effects); checkScene("choices", ch._row, ch.scene); });
    });
    endings.forEach(e => { checkIds("endings", e._row, e.condition); checkScene("endings", e._row, e.scene); });
    Object.keys(scenes).forEach(id => scenes[id].forEach(l => {
      checkEffects("scenes", l._row, l.effects);
      if (l.effects.some(e => e.target === "end")) err("scenes", l._row, "会話の効果式では end は使えません（commands / events / choices で指定してください）");
      if (l.text.length > 200) warn("scenes", l._row, `セリフが ${l.text.length} 文字あります。画面では複数ページに分けて表示します`);
    }));

    // 遊べないデータを止める
    if (!endings.length) err("endings", 0, "エンディングが1つもありません");
    else if (endings.every(e => e.forced_only)) err("endings", 0, "すべて強制終了専用(forced_only)なので、最終ターンに結末が決まりません");
    if (commands.length && !err.count()) {
      const st = Core.newState(game);
      const usable = commands.filter(c => { const s = Core.commandState(game, st, c); return s.visible && s.enabled; });
      if (!usable.length) err("commands", 0, "ゲーム開始時に選べるコマンドが1つもありません（unlock・visible・cost を確認）");
      else if (!commands.some(c => !c.unlock && !c.visible && !c.cost)) warn("commands", 0, "いつでも選べるコマンド（unlock・visible が空欄で cost 0）がありません。途中で進めなくなる可能性があります");
    }
    if (config.intro_scene) checkScene("config", 0, config.intro_scene);
  }

  function dupCheck(sheet, list, err) {
    const seen = {};
    list.forEach(x => { if (seen[x.id]) err(sheet, x._row, `id「${x.id}」が重複しています`); seen[x.id] = 1; });
  }

  /* ---------- Excel を読む（ブラウザ。SheetJS の XLSX が必要） ---------- */
  function workbookToRaw(wb, XLSX) {
    const raw = {};
    wb.SheetNames.forEach(n => { raw[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true, blankrows: false }); });
    return raw;
  }

  function fromArrayBuffer(buf) {
    const XLSX = root.XLSX;
    if (!XLSX) throw new Error("Excel 読み込みライブラリ（SheetJS）が読めていません");
    const wb = XLSX.read(buf, { type: "array" });
    return normalize(workbookToRaw(wb, XLSX));
  }

  async function fromUrl(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`${url} を読めません（${res.status}）`);
    return fromArrayBuffer(await res.arrayBuffer());
  }

  const SimLoader = { normalize, readTable, fromArrayBuffer, fromUrl, workbookToRaw, SHEET_ALIASES };
  root.SimLoader = SimLoader;
  if (typeof module !== "undefined" && module.exports) module.exports = SimLoader;
})(typeof window !== "undefined" ? window : globalThis);
