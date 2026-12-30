/*
 * SimLoader — Excel（.xlsx）や同梱サンプルを読み、エンジンが使う形に直して点検する。
 * 各シートは「1行目=列名（英字）」「2行目=#で始まる日本語の説明（任意）」「3行目以降=データ」。
 * # で始まる行と空行は読み飛ばす。
 */
(function (root) {
  "use strict";
  const Core = root.SimCore || (typeof require !== "undefined" ? require("./core.js") : null);
  const { num, truthy, splitList } = Core.util;
  // 数値のセル：空欄は既定値、入力はセル全体が十進の数の時だけ（0x10・2+1 などは NaN にして点検でエラー）。点検と格納で同じ値を使う
  const dec = (v, d) => {
    const t = String(v ?? "").trim();
    if (!t) return d;
    return /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : NaN;
  };
  // 素材の種類は、画面の表示と同じ判定を使う（media.js はこのファイルより後に読み込まれるので、使う時に参照する）
  const mediaKind = url => {
    if (!root.SimMedia && typeof require !== "undefined") require("./media.js");
    return root.SimMedia.kindOf(url);
  };

  // シート名の別名（日本語のシート名でも読めるように）
  const SHEET_ALIASES = {
    config: ["config", "設定"],
    stats: ["stats", "パラメータ", "ステータス"],
    // 主人公（config の player）自身のポイント。生徒などの育成パラメータ（stats）とは別に、画面上部へ常に表示する
    player_points: ["player_points", "主人公のポイント", "主人公ポイント"],
    characters: ["characters", "人物", "キャラクター", "登場人物"],
    commands: ["commands", "コマンド"],
    events: ["events", "イベント"],
    choices: ["choices", "選択肢"],
    scenes: ["scenes", "会話", "シーン", "シナリオ"],
    endings: ["endings", "エンディング"],
    bonuses: ["bonuses", "ボーナス", "倍率"]
  };

  const CHAR_CORE_KEYS = ["id", "name", "kana", "role", "is_player", "image_url", "stand_url", "portrait_video", "color", "has_affection",
    "initial_affection", "max_affection", "description", "order"];

  // 素材を指定する列。Excel にはファイル名だけを書けばよく、media/<シート名>/ から読む
  const MEDIA_COLUMNS = {
    characters: ["image_url", "stand_url", "portrait_video"], commands: ["media_url"], events: ["media_url"],
    scenes: ["media_url", "bg_url", "portrait"], endings: ["media_url"]
  };
  const CONFIG_MEDIA = ["title_media", "default_media", "bgm_url"];
  // media/ で始まる指定、URL、/ や ./ で始まる指定は、書かれたとおりに使う
  function mediaPath(sheet, value) {
    const v = String(value ?? "").trim();
    if (!v || /^([a-z][a-z0-9+.-]*:|\/|\.{1,2}\/|media\/)/i.test(v)) return v;
    // # ? % はファイル名の文字として扱う（{phase} {turn} はそのまま残す）
    return `media/${sheet}/${v.replace(/[%#?]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
  }

  /* ---------- 生のシート（2次元配列）→ 行オブジェクト ---------- */
  function readTable(matrix) {
    const rows = (matrix || []).map(r => (r || []).map(v => (v == null ? "" : v)));
    if (!rows.length) return { rows: [], labels: Object.create(null), header: [] };
    const header = rows[0].map(h => String(h).trim());
    const labels = Object.create(null);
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
    return { rows: out, labels, header };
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
      // 英語名と日本語の別名が両方あると、片方しか読まれず、もう片方の編集が反映されない
      const same = Object.keys(raw).filter(n => SHEET_ALIASES[k].some(a => n.trim().toLowerCase() === a.toLowerCase()));
      if (same.length > 1) err(k, 0, `${same.join(" と ")} は同じ種類のシートです。使うシートを1つにしてください`);
      tbl[k] = readTable(m);
      if (!m && ["config", "stats", "commands", "endings"].includes(k)) err(k, 0, `シート「${k}」がありません`);
    });
    // 同じ名前の列が2つあると、右の列の値で左の列が上書きされる（右が空欄なら効果式などが消える）
    Object.keys(tbl).forEach(k => {
      const seen = new Set();
      tbl[k].header.forEach(h => {
        if (!h) return;
        if (seen.has(h)) err(k, 1, `${h} 列が重複しています。使う列を1つにしてください`);
        seen.add(h);
      });
    });
    // 列名を誤記すると、その列が全行で空欄として読まれる（効果・条件・設定値が消えても気づけない）。行がある時は必須の列を確かめる
    const REQUIRED_COLS = {
      config: [["key", "設定の名前"], ["value", "設定値"]], commands: [["effects", "行動の効果"]], choices: [["event_id", "どのイベントの選択肢か"]],
      events: [["condition", "無条件のイベントでも"]], endings: [["condition", "条件を使わない場合も"]]
    };
    Object.keys(REQUIRED_COLS).forEach(k => {
      if (!tbl[k].rows.length) return;
      REQUIRED_COLS[k].forEach(([col, what]) => {
        if (!tbl[k].header.includes(col)) err(k, 1, `${col} 列が見つかりません。${/も$/.test(what) ? what + "、" : what + "を書く列は、"}1行目の列名を ${col} にしてください`);
      });
    });

    ["stats", "player_points", "characters", "commands", "events", "endings"].forEach(k => tbl[k].rows.forEach(r => {
      if (String(r.id ?? "").trim() === "") err(k, r._row, "id が空欄です。この行の id を入力してください（1行目の列名 id も確認してください）");
    }));

    const checkLocal = (sheet, row, v) => {
      if (/^[A-Za-z]:|\\/.test(String(v ?? "").trim())) warn(sheet, row, `「${v}」はパソコン上の場所なので読めません。media/${sheet}/ にファイルを置き、ファイル名だけを書いてください`);
    };
    Object.keys(MEDIA_COLUMNS).forEach(k => tbl[k].rows.forEach(r => MEDIA_COLUMNS[k].forEach(col => {
      if (!(col in r)) return;
      checkLocal(k, r._row, r[col]);
      r[col] = mediaPath(k, r[col]);
    })));

    // config（key / value の2列）
    const cfgRaw = Object.create(null);
    // 同じ設定が2行あると後の行で上書きされる（コピー元の max_turn=48 が残っている時など）
    const cfgRow = new Map();
    tbl.config.rows.forEach(r => {
      if (!r.key) return;
      const k = String(r.key).trim();
      if (cfgRow.has(k)) err("config", r._row, `設定項目 ${k} が重複しています。先に書かれた${cfgRow.get(k)}行目を確認し、設定を1行にしてください`);
      else cfgRow.set(k, r._row);
      cfgRaw[k] = r.value;
    });
    CONFIG_MEDIA.forEach(k => { checkLocal("config", 0, cfgRaw[k]); cfgRaw[k] = mediaPath("config", cfgRaw[k]); });
    const config = {
      title: String(cfgRaw.title || "UNTITLED"),
      subtitle: String(cfgRaw.subtitle || ""),
      title_en: String(cfgRaw.title_en || ""),
      intro: String(cfgRaw.intro || ""),
      max_turn: String(cfgRaw.max_turn ?? "").trim() ? Math.min(Number(cfgRaw.max_turn), 10000) : 48,
      turn_label: String(cfgRaw.turn_label || "週目"),
      turn_unit: String(cfgRaw.turn_unit || "週"),
      command_title: String(cfgRaw.command_title || `今${cfgRaw.turn_unit || "週"}はどうする？`),
      slot_label: String(cfgRaw.slot_label || `今${cfgRaw.turn_unit || "週"}の担当`),
      player_tag: String(cfgRaw.player_tag || "あなた"),
      turn_en: String(cfgRaw.turn_en || "WEEK"),
      affection_label: String(cfgRaw.affection_label || "好感度"),
      variance: dec(cfgRaw.variance, 0.15),
      phase_turns: String(cfgRaw.phase_turns ?? "").split(/[,、，\s]+/).filter(Boolean).map(Number).filter(n => Number.isInteger(n) && n > 0).sort((a, b) => a - b),
      ranks: String(cfgRaw.ranks || "G,F,E,D,C,B,A,S").split(/[,、\s]+/).filter(Boolean),
      player: String(cfgRaw.player ?? "").trim(),
      save_key: String(cfgRaw.save_key || ("sim_" + String(cfgRaw.title || "game"))),
      title_media: String(cfgRaw.title_media || ""),
      default_media: String(cfgRaw.default_media || ""),
      intro_scene: String(cfgRaw.intro_scene ?? "").trim(),
      bgm_url: String(cfgRaw.bgm_url || ""),
      color_main: String(cfgRaw.color_main || "#ff5a36"),
      color_sub: String(cfgRaw.color_sub || "#1c2541"),
      color_accent: String(cfgRaw.color_accent || "#ffd23f"),
      color_paper: String(cfgRaw.color_paper || "#f3ede2"),
      color_petal: String(cfgRaw.color_petal || "#ffb7c5"),
      text_speed: num(cfgRaw.text_speed, 28),
      // 暦の表示。start_month を入れると「4月 第1週」のように出す（turns_per_month ターンで1か月）。空欄ならターン数で出す
      start_month: dec(cfgRaw.start_month, 0),
      turns_per_month: dec(cfgRaw.turns_per_month, 4),
      turns_per_week: dec(cfgRaw.turns_per_week, 1),
      slot_characters: String(cfgRaw.slot_characters ?? "").split(/[,、\s]+/).filter(Boolean),
      year_label: String(cfgRaw.year_label || ""),
      // 育成の手触り。0 や空欄にするとその仕組みは使わない
      level_every: dec(cfgRaw.level_every, 0),
      level_rate: dec(cfgRaw.level_rate, 0.05),
      level_max: dec(cfgRaw.level_max, 5),
      great_rate: dec(cfgRaw.great_rate, 0),
      great_mult: dec(cfgRaw.great_mult, 1.5),
      fail_mult: dec(cfgRaw.fail_mult, 0)
    };
    // 計算に使う設定はセル全体を数値として読む（10% を 10、1,5 を 1 と読まない）。読めなければ既定値で続ける
    const NUM_DEFAULTS = { variance: 0.15, start_month: 0, level_every: 0, level_rate: 0.05, level_max: 5, great_mult: 1.5, fail_mult: 0 };
    Object.keys(NUM_DEFAULTS).forEach(k => {
      if (isFinite(config[k])) return;
      err("config", 0, `${k} を数値として読めません（入力値: ${String(cfgRaw[k] ?? "").trim()}）。十進の数で入力してください（10% なら 0.1）`);
      config[k] = NUM_DEFAULTS[k];
    });
    // 時期の区切り：正の整数を1回ずつ（64 が2回あると、時期が 1 から 3 に飛ぶ）
    {
      const parts = String(cfgRaw.phase_turns ?? "").split(/[,、，\s]+/).filter(Boolean), seenTurn = new Set();
      parts.forEach(t => {
        const n = Number(t);
        if (!(Number.isInteger(n) && n > 0)) err("config", cfgRow.get("phase_turns") || 0, `phase_turns の「${t}」は使えません。区切りのターンは1以上の整数で、カンマで区切って入力してください`);
        else if (seenTurn.has(n)) err("config", cfgRow.get("phase_turns") || 0, `phase_turns に ${n} が2回あります。各区切りのターンは1回ずつ指定してください`);
        seenTurn.add(n);
      });
    }
    if (!(config.variance >= 0 && config.variance <= 1)) {
      err("config", cfgRow.get("variance") || 0, `variance には0〜1の数値を入力してください（入力値: ${String(cfgRaw.variance ?? "").trim()}）。±15%なら 0.15 です`);
      config.variance = NUM_DEFAULTS.variance;
    }
    // 暦と Lv は整数（4.5月・Lv.2.5 にしない）。範囲外は既定値で続ける
    [["start_month", 0, 12, "start_month に 1〜12 の整数を入力してください。暦を使わない場合は空欄か 0 にしてください"],
     ["level_every", 0, Infinity, "level_every に 0 以上の整数を入力してください（Lv を使わない場合は空欄か 0）"],
     ["level_max", 1, Infinity, "level_max に 1 以上の整数を入力してください"]].forEach(([k, lo, hi, msg]) => {
      const v = config[k];
      if (Number.isInteger(v) && v >= lo && v <= hi) return;
      err("config", cfgRow.get(k) || 0, `${msg}（入力値: ${String(cfgRaw[k] ?? "").trim()}）`);
      config[k] = NUM_DEFAULTS[k];
    });

    // お金の仕組みは廃止した。古い Excel の設定・費用が残っていたら知らせる
    ["start_money", "currency", "currency_suffix", "money_label"].forEach(k => {
      if (k in cfgRaw && String(cfgRaw[k] ?? "").trim() !== "") warn("config", 0, `${k} は使われていません（お金の仕組みはありません。主人公のポイントは player_points シートで設定します）`);
    });
    if (tbl.commands.rows.some(r => "cost" in r) || "cost" in tbl.commands.labels) {
      const used = tbl.commands.rows.filter(r => String(r.cost ?? "").trim() !== "" && Number(r.cost) !== 0);
      if (used.length) used.forEach(r => err("commands", r._row, "cost 列は使えません（お金の仕組みはありません）。消費するポイントは effects に書いてください（例: trust:-5）"));
      else warn("commands", 1, "廃止された cost 列を削除してください（お金の仕組みはありません）");
    }
    const turnsRaw = String(cfgRaw.max_turn ?? "").trim();
    if (turnsRaw && !(Number.isInteger(Number(turnsRaw)) && Number(turnsRaw) >= 1 && Number(turnsRaw) <= 10000)) err("config", 0, `max_turn には1〜10000の整数を入力してください（入力値: ${turnsRaw}）`);
    // 週の枠数と1か月のターン数は、それぞれセル全体を数として点検する。最終ターン数が正しい時だけ、それを上限にする
    const maxOk = Number.isInteger(config.max_turn) && config.max_turn >= 1;
    const tpwOk = Number.isInteger(config.turns_per_week) && config.turns_per_week >= 1 && (!maxOk || config.turns_per_week <= config.max_turn);
    if (!tpwOk) err("config", 0, maxOk
      ? `turns_per_week に1〜${config.max_turn}の整数を入力してください（入力値: ${String(cfgRaw.turns_per_week ?? "").trim()}）`
      : `turns_per_week に1以上の整数を入力してください（入力値: ${String(cfgRaw.turns_per_week ?? "").trim()}）`);
    if (!(Number.isInteger(config.turns_per_month) && config.turns_per_month >= 1)) {
      err("config", 0, `turns_per_month に1以上の整数を入力してください（入力値: ${String(cfgRaw.turns_per_month ?? "").trim()}）`);
    }
    tbl.events.rows.forEach(r => {
      const v = String(r.timing ?? "").trim();
      if (v && v !== "after" && v !== "turn_start") err("events", r._row, `timing は after か turn_start を指定してください（入力値: ${v}）`);
    });

    const safe = (v, d) => (isFinite(v) ? v : d);
    // stats
    const stats = tbl.stats.rows.map(r => ({
      id: String(r.id ?? "").trim(), name: String(r.name || r.id), short: String(r.short || r.name || r.id),
      color: String(r.color || "#888"), min: safe(dec(r.min, 0), 0), max: safe(dec(r.max, 100), 100),
      initial: safe(dec(r.initial, 0), 0), growth: truthy(r.growth), description: String(r.description || ""),
      character: String(r.character ?? "").trim(), _row: r._row, _sheet: "stats"
    })).filter(s => s.id); // id の無い行は上で点検済み
    // 主人公のポイント：stats と同じ id の名前空間で、効果式（teach:+3）と条件式（teach>=10）にそのまま使える。
    // 育成対象（ランク・Lv・失敗率）にはならず、人物ごとの欄にも出さない（player=true）
    // 数値の列は、入力があれば数値として読めるか、最小 ≦ 初期値 ≦ 最大 になっているかを行番号つきで確かめる
    const checkRange = (sheet, r) => {
      let ok = true;
      ["min", "max", "initial"].forEach(k => {
        if (!isFinite(dec(r[k], 0))) { err(sheet, r._row, `${k} の「${String(r[k]).trim()}」を数値として読めません（十進の数で入力してください）`); ok = false; }
      });
      if (!ok) return;
      const min = dec(r.min, 0), max = dec(r.max, 100), ini = dec(r.initial, 0);
      if (sheet === "player_points") [["min", min], ["max", max], ["initial", ini]].forEach(([k, v]) => {
        if (!sixDigits(v)) err(sheet, r._row, `${k} の ${v} は保持できません。主人公のポイントは小数6桁以内で指定してください`);
      });
      if (min > max) err(sheet, r._row, `最小 ${min} が最大 ${max} を超えています`);
      else if (ini > max) err(sheet, r._row, `初期値 ${ini} が上限 ${max} を超えています`);
      else if (ini < min) err(sheet, r._row, `初期値 ${ini} が下限 ${min} を下回っています`);
    };
    tbl.stats.rows.forEach(r => { if (String(r.id ?? "").trim()) checkRange("stats", r); });
    tbl.player_points.rows.forEach(r => {
      const id = String(r.id ?? "").trim();
      if (!id) return;
      checkRange("player_points", r);
      stats.push({
        id, name: String(r.name || id), short: String(r.short || r.name || id),
        color: String(r.color || "#888"), min: safe(dec(r.min, 0), 0), max: safe(dec(r.max, 100), 100),
        initial: safe(dec(r.initial, 0), 0), growth: false, description: String(r.description || ""),
        character: "", player: true, _row: r._row, _sheet: "player_points"
      });
    });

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
        id: String(r.id ?? "").trim(), name: String(r.name || r.id), kana: String(r.kana || ""), role: String(r.role || ""),
        is_player: truthy(r.is_player), image_url: String(r.image_url || ""), stand_url: String(r.stand_url || ""), color: String(r.color || "#ff5a36"),
        portrait_video: String(r.portrait_video || ""),
        has_affection: r.has_affection === "" || r.has_affection == null ? !truthy(r.is_player) : truthy(r.has_affection),
        initial_affection: dec(r.initial_affection, 0), max_affection: dec(r.max_affection, 100),
        _rawAff: { initial_affection: r.initial_affection, max_affection: r.max_affection },
        description: String(r.description || ""), order: num(r.order, i), profile, _row: r._row
      };
    }).filter(c => c.id).sort((a, b) => a.order - b.order);
    if (!config.player) { const p = characters.find(c => c.is_player); if (p) config.player = p.id; }
    // 主人公は好感度の対象にしない（主人公自身のポイントは player_points で持つ）
    characters.forEach(c => { if (c.id === config.player) { c.is_player = true; c.has_affection = false; } });
    // 好感度は 0〜上限。範囲外の初期値は、復元時に補正されて条件の結果が変わる
    characters.forEach(c => {
      const bad = ["initial_affection", "max_affection"].filter(k => !isFinite(c[k]));
      bad.forEach(k => err("characters", c._row, `${k} の「${String(c._rawAff[k]).trim()}」を数値として読めません（十進の数で入力してください）`));
      delete c._rawAff;
      if (bad.length) { c.initial_affection = isFinite(c.initial_affection) ? c.initial_affection : 0; c.max_affection = isFinite(c.max_affection) ? c.max_affection : 100; return; }
      if (!c.has_affection) return;
      if (!(c.max_affection >= 0)) err("characters", c._row, `好感度の上限 ${c.max_affection} は 0 以上にしてください`);
      else if (c.initial_affection > c.max_affection) err("characters", c._row, `初期好感度 ${c.initial_affection} が上限 ${c.max_affection} を超えています`);
      else if (c.initial_affection < 0) err("characters", c._row, `初期好感度 ${c.initial_affection} が 0 を下回っています`);
    });

    // scenes（scene_id ごとにまとめる。scene_id 空欄は直前と同じシーン）
    const scenes = Object.create(null);
    let lastScene = null;
    tbl.scenes.rows.forEach(r => {
      const id = String(r.scene_id ?? "").trim() || lastScene;
      if (!id) { warn("scenes", r._row, "scene_id がありません"); return; }
      lastScene = id;
      (scenes[id] = scenes[id] || []).push({
        speaker: String(r.speaker ?? ""), text: String(r.text || ""), media_url: String(r.media_url || ""),
        bg_url: String(r.bg_url || ""),
        portrait: String(r.portrait || ""), effects: safeEffects(r.effects, "scenes", r._row), _row: r._row
      });
    });

    function safeEffects(src, sheet, row) {
      try { return Core.parseEffects(src); } catch (e) { err(sheet, row, e.message); return []; }
    }

    const commands = tbl.commands.rows.map((r, i) => ({
      id: String(r.id ?? "").trim(), name: String(r.name || r.id), sub: String(r.sub || ""), color: String(r.color || ""),
      icon: String(r.icon || ""), effects: safeEffects(r.effects, "commands", r._row),
      unlock: String(r.unlock ?? ""), lock_text: String(r.lock_text || ""),
      visible: String(r.visible ?? ""), risk: String(r.risk ?? ""), ui: String(r.ui || ""), scenes: splitList(r.scenes), media_url: String(r.media_url || ""),
      description: String(r.description || ""), order: num(r.order, i), _row: r._row
    })).filter(c => c.id).sort((a, b) => a.order - b.order);

    const choicesBy = Object.create(null);
    const choiceRows = [];
    tbl.choices.rows.forEach(r => {
      const eid = String(r.event_id ?? "").trim();
      if (!eid) { err("choices", r._row, "この選択肢の event_id が空欄です。events シートから、選択肢を表示するイベントの id を入力してください"); return; }
      choiceRows.push({ event_id: eid, row: r._row });
      (choicesBy[eid] = choicesBy[eid] || []).push({
        label: String(r.label || "……"), condition: String(r.condition ?? ""),
        effects: safeEffects(r.effects, "choices", r._row), scene: String(r.scene ?? ""),
        log: String(r.log || ""), _row: r._row
      });
    });

    const events = tbl.events.rows.map((r, i) => ({
      id: String(r.id ?? "").trim(), timing: String(r.timing || "after") === "turn_start" ? "turn_start" : "after",
      condition: String(r.condition ?? ""), once: r.once === "" || r.once == null ? true : truthy(r.once),
      priority: num(r.priority, 0), tag: String(r.tag || "EVENT"), title: String(r.title || ""),
      text: String(r.text || ""), media_url: String(r.media_url || ""), effects: safeEffects(r.effects, "events", r._row),
      scene: String(r.scene ?? ""), character: String(r.character ?? ""), log: String(r.log || ""),
      goal: String(r.goal || ""), style: String(r.style || ""), stamp: String(r.stamp || ""), ui: String(r.ui || ""),
      ending_summary: String(r.ending_summary || ""), full_video: truthy(r.full_video),
      choices: choicesBy[String(r.id ?? "").trim()] || [], _i: i, _row: r._row
    })).filter(e => e.id).sort((a, b) => b.priority - a.priority || a._i - b._i);

    const endings = tbl.endings.rows.map((r, i) => ({
      id: String(r.id ?? "").trim(), priority: num(r.priority, 0), condition: String(r.condition ?? ""),
      title: String(r.title || r.id), text: String(r.text || ""), media_url: String(r.media_url || ""),
      character: String(r.character ?? ""), scene: String(r.scene ?? ""), forced_only: truthy(r.forced_only || ""),
      grade: String(r.grade || ""), _i: i, _row: r._row
    })).filter(e => e.id).sort((a, b) => b.priority - a.priority || a._i - b._i);
    // condition 列の列名を誤記すると、全行の条件が空欄になる（受け皿が1件だけでも気づけるよう見出しで確かめる）

    const bonuses = tbl.bonuses.rows.map(r => ({
      id: String(r.id ?? ""), label: String(r.label || r.id || "ボーナス"), condition: String(r.condition ?? ""),
      rate: dec(r.rate, 1), _rawRate: r.rate, target: String(r.target ?? "").split(/[,、|｜\s]+/).filter(Boolean), _row: r._row
    }));

    const game = {
      config, stats, characters, commands, events, endings, scenes, bonuses, choiceRows,
      statMap: indexBy(stats), charMap: indexBy(characters), commandMap: indexBy(commands),
      eventMap: indexBy(events), endingMap: indexBy(endings), sceneMap: scenes,
      labels: { characters: charLabels }
    };
    validate(game, err, warn);
    game.issues = issues;
    game.ok = !issues.some(x => x.level === "error");
    return game;
  }

  // 主人公のポイントは小数6桁で持つ（7桁目以降は丸めで消える）
  const sixDigits = v => Math.round(v * 1e6) / 1e6 === v;

  function indexBy(list) { const m = Object.create(null); list.forEach(x => { m[x.id] = x; }); return m; }

  /* ---------- 点検（参照切れ・書式ミスを見つける） ---------- */
  function validate(game, err, warn) {
    const { stats, characters, commands, events, endings, scenes, config } = game;
    dupCheck("stats", stats, err); dupCheck("characters", characters, err); dupCheck("commands", commands, err);
    dupCheck("events", events, err); dupCheck("endings", endings, err);
    // constructor・__proto__・toString などは、JavaScript のオブジェクトが最初から持つ名前。id にすると、
    // 回数・変化量・セーブ・アルバムの記録で、保存した値と継承した値を取り違える。どのシートの id にも使わない
    const BUILTIN = Object.getOwnPropertyNames(Object.prototype);
    [["stats", stats], ["characters", characters], ["commands", commands], ["events", events], ["endings", endings], ["bonuses", game.bonuses || []]].forEach(([sheet, list]) => list.forEach(x => {
      if (BUILTIN.includes(x.id)) err(x._sheet || sheet, x._row, `id「${x.id}」は JavaScript の組み込みの名前なので使えません。別の id を指定してください`);
    }));
    Object.keys(scenes).forEach(id => {
      if (BUILTIN.includes(id)) err("scenes", (scenes[id][0] && scenes[id][0]._row) || 0, `scene_id「${id}」は JavaScript の組み込みの名前なので使えません。別の id を指定してください`);
    });
    stats.forEach(s => {
      if (game.charMap[s.id]) err(s._sheet, s._row, `id「${s.id}」が人物の id と重複しています`);
      if (s.character && !game.charMap[s.character]) err(s._sheet, s._row, `character「${s.character}」が characters にいません`);
    });
    if (!stats.some(s => !s.player)) err("stats", 0, "パラメータが1つもありません");
    if (!commands.length) err("commands", 0, "コマンドが1つもありません");
    // turns_per_week の値そのものは読み込み時に点検済み。暦を出す時は1か月を枠数で割り切れるか
    // 月と週の値がそれぞれ正しく読めた時だけ、割り切れるかを確かめる
    if (Number.isInteger(config.turns_per_week) && config.turns_per_week >= 1 && Number.isInteger(config.turns_per_month) && config.turns_per_month >= 1
        && config.start_month > 0 && config.turns_per_month % config.turns_per_week !== 0) {
      err("config", 0, "暦を表示する場合は、turns_per_month を turns_per_week で割り切れる値にしてください");
    }
    if (config.player && !game.charMap[config.player]) err("config", 0, `player「${config.player}」が characters にいません`);
    // 大成功の確率は 0〜1（12 と書くと毎回大成功になる）
    if (!(config.great_rate >= 0 && config.great_rate <= 1)) err("config", 0, "great_rate には0〜1の数値を入力してください。12%なら0.12です");
    if (config.slot_characters.length && config.slot_characters.length !== config.turns_per_week) {
      err("config", 0, "slot_characters の人数は turns_per_week と一致させてください");
    }
    config.slot_characters.forEach(id => {
      if (!game.charMap[id]) err("config", 0, `slot_characters の「${id}」が characters にいません`);
    });
    const fallbacks = endings.filter(e => !String(e.condition).trim() && !e.forced_only);
    if (!fallbacks.length) err("endings", 0, "通常終了用に、condition が空欄で forced_only が 0 のエンディングを1件設定してください");
    // 受け皿が2件以上あると、優先度が下の方は選ばれない（condition 列の列名の誤りで全行が空欄になった時もここで気づける）
    fallbacks.slice(1).forEach(e => err("endings", e._row, `condition が空欄の通常終了用エンディングが複数あります。「${e.id}」は選ばれず、「${fallbacks[0].id}」が選ばれます。condition を書くか（1行目の列名が condition か確認してください）、forced_only を 1 にしてください`));

    // 条件式のキーワード（true・false・and・or・not）も、id にすると条件式で別の意味になる
    const RESERVED = ["turn", "slot", "top", "phase", "max_turn", "rand", "true", "false", "and", "or", "not"];
    // id は条件式と効果式の両方で1語として読める形にする。end・goto は効果式で特別な意味を持つ
    const ID_RESERVED = RESERVED.concat(["end", "goto", "top_value", "__proto__"]);
    // 文章の {…} で組み込みの値を出す名前。人物の id にすると、本文に人物名が出て組み込みの値が出なくなる
    const TEXT_KEYS = ["turn", "phase", "max_turn", "top_value", "top"];
    characters.forEach(c => {
      // aff.ren や ren.height のような id は、文章の差し込み {aff.ren}・{ren.height} を横取りする
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.id)) err("characters", c._row, `id「${c.id}」は使えません。ID は半角英字または _ で始め、半角英数字と _ を使用してください`);
      else if (c.id === "__proto__") err("characters", c._row, `id「${c.id}」は名前に使えません。別の id にしてください`);
      else if (TEXT_KEYS.includes(c.id)) err("characters", c._row, `id「${c.id}」は文章の差し込み {${c.id}} に使われています。人物には別の id を指定してください`);
    });
    stats.forEach(s => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s.id)) err(s._sheet, s._row, `id「${s.id}」は使えません。ID は半角英字または _ で始め、半角英数字と _ を使用してください`);
      else if (ID_RESERVED.includes(s.id)) err(s._sheet, s._row, `id「${s.id}」は条件式・効果式で使う予約語です。別の id にしてください`);
    });
    // 効果式で書き込むフラグ名（flag.choice_xxx を自分で使う場合も含む）
    const writtenFlags = new Set();
    const noteFlags = list => (list || []).forEach(e => { const m = /^flag\.(.+)$/.exec(e.target); if (m) writtenFlags.add(m[1]); });
    commands.forEach(c => noteFlags(c.effects));
    events.forEach(e => { noteFlags(e.effects); e.choices.forEach(ch => noteFlags(ch.effects)); });
    Object.keys(scenes).forEach(id => scenes[id].forEach(l => noteFlags(l.effects)));
    const checkIds = (sheet, row, cond) => {
      if (!String(cond || "").trim()) return;
      let ast;
      try { ast = Core.compile(cond); } catch (e) { err(sheet, row, e.message); return; }
      Core.collectIds(ast).forEach(id => {
        if (game.statMap[id] || RESERVED.includes(id)) return;
        const [ns, key] = splitRef(id);
        if (key === "__proto__") { err(sheet, row, `「${id}」の「__proto__」は名前に使えません。別の名前にしてください`); return; }
        if (key) {
          if (ns === "aff" && key === config.player && game.charMap[key]) { err(sheet, row, `「${id}」は主人公の好感度を参照しています。条件式には player_points の ID を指定してください`); return; }
          if (ns === "aff" && game.charMap[key] && !game.charMap[key].has_affection) { err(sheet, row, `「${id}」の人物は好感度の対象外です。characters の has_affection と、この行の式を確認してください`); return; }
          if (ns === "aff" && game.charMap[key]) return;
          if (ns === "stat" && game.statMap[key]) return;
          if (ns === "seen" && game.eventMap[key]) return;
          if (ns === "cmd" && game.commandMap[key]) return;
          if (ns === "flag") {
            // 選択番号の自動フラグ flag.choice_<イベントID> の書き間違いは、条件が成立しない分岐になる
            if (/^choice_/.test(key)) {
              const ev = game.eventMap[key.slice(7)];
              if (!(ev && ev.choices.length) && !writtenFlags.has(key)) warn(sheet, row, `「${id}」に対応する選択肢イベントが見つかりません。イベントの選択番号を使う場合は flag.choice_<選択肢のあるイベントの id> と書いてください`);
            }
            return;
          }
        }
        err(sheet, row, `条件式「${cond}」の「${id}」が見つかりません`);
      });
    };
    const checkEffects = (sheet, row, effects) => {
      // 2件あると、画面とエンジンで違う結末を選ぶ
      if (effects.filter(e => e.target === "end").length > 1) err(sheet, row, "この行の effects に end: が複数あります。結末を1つ指定してください");
      effects.forEach(e => {
      if (e.target === "end") { if (!game.endingMap[e.value]) err(sheet, row, `end:${e.value} のエンディングがありません`); return; }
      // turn が小数になると、枠（slot）の条件がどれにも合わず進めなくなる（掛け算は結果を丸める）
      if (e.target === "turn" && e.op !== "mul" && !Number.isInteger(e.value)) err(sheet, row, "turn の加算・代入には整数を指定してください");
      if (e.target === "money") { err(sheet, row, "お金（money）の仕組みはありません。主人公のポイントは player_points シートに作り、その id を書いてください"); return; }
      // goto: は解析できるが、場面を切り替える処理はない。会話の指定は scenes 列・scene 列で行う
      if (e.target === "goto") { err(sheet, row, "この行の effects では goto を使えません。会話を指定するには、コマンドの scenes 列、またはイベント・選択肢の scene 列を使ってください"); return; }
      if (e.target === "turn") return;
      const [ns, key] = splitRef(e.target);
      if (key === "__proto__") { err(sheet, row, `効果の「${e.target}」の「__proto__」は名前に使えません。別の名前にしてください`); return; }
      if (ns === "flag" && /^choice_/.test(key)) {
        const evId = key.slice(7), ev = game.eventMap[evId];
        if (ev && ev.choices.length) { err(sheet, row, `flag.${key} はイベント ${evId} の選択番号を自動で記録します。効果式には別のフラグ名を指定してください`); return; }
      }
      const pdef = game.statMap[key || e.target];
      if (pdef && pdef.player && (!key || ns === "stat") && e.op !== "mul" && !sixDigits(e.value)) {
        err(sheet, row, `「${pdef.id}」の${e.op === "set" ? "代入値" : "加算値"} ${e.value} は保持できません。主人公のポイントは小数6桁以内で指定してください`);
      }
      if (key) {
        if (ns === "aff" && !game.charMap[key]) err(sheet, row, `効果の「${e.target}」の人物がいません`);
        else if (ns === "aff" && key === config.player) err(sheet, row, `効果の「${e.target}」は主人公の好感度です。主人公のポイントを増減するには、player_points の ID を指定してください`);
        else if (ns === "aff" && !game.charMap[key].has_affection) err(sheet, row, `効果の「${e.target}」の人物は好感度の対象外です。characters の has_affection と、この行の式を確認してください`);
        else if (ns === "stat" && !game.statMap[key]) err(sheet, row, `効果の「${e.target}」のパラメータがありません`);
        else if (!["aff", "stat", "flag"].includes(ns)) err(sheet, row, `効果の「${e.target}」は使えません`);
        return;
      }
      if (!game.statMap[e.target]) err(sheet, row, `効果の「${e.target}」のパラメータがありません`);
      });
    };
    const checkScene = (sheet, row, id) => { if (id && !scenes[id]) err(sheet, row, `会話「${id}」が scenes にありません`); };
    const UI_NAMES = ["", "night"];
    const checkUi = (sheet, row, ui) => { if (!UI_NAMES.includes(ui)) warn(sheet, row, `ui「${ui}」は使えません（空欄 か night）`); };
    (game.bonuses || []).forEach(b => {
      checkIds("bonuses", b._row, b.condition);
      if (!isFinite(b.rate)) { err("bonuses", b._row, `rate に倍率を数値で入力してください（入力値: ${String(b._rawRate).trim()}）。120% の倍率は 1.2 です`); b.rate = 1; }
      delete b._rawRate;
      b.target.forEach(t => {
        const m = t.match(/^(stat|cmd)\.(.+)$/);
        if (m) { if (!(m[1] === "stat" ? game.statMap : game.commandMap)[m[2]]) err("bonuses", b._row, `target「${t}」の${m[1] === "stat" ? "パラメータ" : "コマンド"}がありません`); return; }
        if (!game.statMap[t] && !game.commandMap[t]) err("bonuses", b._row, `target「${t}」のパラメータもコマンドもありません`);
      });
    });

    // seen.ID・cmd.ID として条件式に書くので、- などを含む id は引き算として読まれる（seen.visit-west → seen.visit - west）
    [["commands", game.commands], ["events", game.events]].forEach(([sheet, list]) => list.forEach(x => {
      if (!/^[A-Za-z0-9_]+$/.test(x.id)) err(sheet, x._row, `ID「${x.id}」は条件式で参照できない文字を含みます。半角英数字と _ だけにしてください（例: ${x.id.replace(/[^A-Za-z0-9_]+/g, "_") || "visit_west"}）`);
    }));
    commands.forEach(c => {
      checkIds("commands", c._row, c.unlock); checkIds("commands", c._row, c.visible); checkEffects("commands", c._row, c.effects);
      c.scenes.forEach(s => checkScene("commands", c._row, s));
      checkIds("commands", c._row, c.risk); checkUi("commands", c._row, c.ui);
    });
    game.choiceRows.forEach(c => {
      if (!game.eventMap[c.event_id]) err("choices", c.row, `event_id「${c.event_id}」に対応するイベントが events にありません`);
    });
    events.forEach(e => {
      if (e.full_video && mediaKind(e.media_url) !== "video") {
        err("events", e._row, "full_video を使う場合は media_url に動画を指定してください");
      }
      checkIds("events", e._row, e.condition); checkEffects("events", e._row, e.effects); checkScene("events", e._row, e.scene);
      checkUi("events", e._row, e.ui);
      if (e.character && !game.charMap[e.character]) err("events", e._row, `character「${e.character}」がいません`);
      if (!e.condition) warn("events", e._row, `イベント「${e.id}」は条件が空欄なので最初の行動で必ず起きます`);
      const bodyEnd = e.effects.find(x => x.target === "end");
      if (bodyEnd) e.choices.forEach(ch => ch.effects.forEach(x => {
        if (x.target === "end" && x.value !== bodyEnd.value) warn("choices", ch._row, `この選択肢の end:${x.value} は、イベント本体の end:${bodyEnd.value} があるので使われません`);
      }));
      e.choices.forEach(ch => { checkIds("choices", ch._row, ch.condition); checkEffects("choices", ch._row, ch.effects); checkScene("choices", ch._row, ch.scene); });
    });
    endings.forEach(e => { checkIds("endings", e._row, e.condition); checkScene("endings", e._row, e.scene); });
    Object.keys(scenes).forEach(id => scenes[id].forEach(l => {
      if (!game.charMap[l.speaker] && characters.filter(c => c.name === l.speaker).length > 1) warn("scenes", l._row, `話者名「${l.speaker}」の人物が複数います。人物の id を指定してください`);
      checkEffects("scenes", l._row, l.effects);
      if (l.effects.some(e => e.target === "end")) err("scenes", l._row, "会話の効果式では end は使えません（commands / events / choices で指定してください）");
      if (l.text.length > 200) warn("scenes", l._row, `セリフが ${l.text.length} 文字あります。画面では複数ページに分けて表示します`);
    }));

    // 遊べないデータを止める
    if (!endings.length) err("endings", 0, "エンディングが1つもありません");
    else if (endings.every(e => e.forced_only)) err("endings", 0, "すべて強制終了専用(forced_only)なので、最終ターンに結末が決まりません");
    if (commands.length && !err.count()) {
      const usesRand = [].concat(
        commands.flatMap(c => [c.unlock, c.visible]),
        events.flatMap(e => [e.condition].concat(e.choices.map(c => c.condition)))
      ).some(c => /\brand\b/.test(c));
      let stuck = null;
      for (let seed = 1; seed <= (usesRand ? 50 : 1) && !stuck; seed++) {
        const st = Core.newState(game);
        st.rngSeed = st.peekSeed = seed * 104729;
        playSceneEffects(game, st, config.intro_scene);
        const start = Core.startTurn(game, st);
        stuck = start.endId ? null : stuckRoute(game, st, start.queue, [], { left: 200 });
      }
      if (stuck) err("commands", 0, `ゲーム開始時に選べるコマンドが1つもありません（unlock・visible を確認）${stuck.length ? "。選び方: " + stuck.join(" → ") : ""}`);
      else {
        const free = commands.filter(c => !c.unlock);
        // 枠ごとに、いつでも選べるコマンド（visible が slot==n だけ）があれば、どの枠でも行動できる。
        // 枠の番号は、常時コマンドに書かれた slot==n から集める（枠数ぶんの配列は作らない）
        const freeSlots = new Set(free.map(c => (c.visible.replace(/\s+/g, "").match(/^slot==(\d+)$/) || [])[1]).filter(Boolean).map(Number));
        const reach = Math.min(config.turns_per_week, config.max_turn);
        let covered = config.turns_per_week > 1 && Number.isInteger(reach) && reach >= 1;
        for (let n = 1; covered && n <= reach; n++) if (!freeSlots.has(n)) covered = false;
        const hasPerSlotFallback = covered;
        if (!free.some(c => !c.visible) && !hasPerSlotFallback) {
          warn("commands", 0, "いつでも選べるコマンド（unlock が空欄）がありません。途中で進めなくなる可能性があります");
        }
      }
    }
    if (config.intro_scene) checkScene("config", 0, config.intro_scene);
  }

  // "aff.ren" → ["aff", "ren"]（エンジンと同じく、最初の . より後ろは全部が id）
  function splitRef(s) {
    const dot = s.indexOf(".");
    return dot > 0 ? [s.slice(0, dot), s.slice(dot + 1)] : [s, ""];
  }

  function playSceneEffects(game, st, id) {
    (game.sceneMap[id] || []).forEach(l => Core.applyEffects(game, st, l.effects));
  }

  // 最初のコマンド選択まで進めて、選べるコマンドが無くなる選び方があれば返す（画面の進行と同じ順番）
  function stuckRoute(game, st, queue, path, budget) {
    const q = queue.slice();
    while (q.length) {
      const it = q.shift();
      if (it.type === "scene") { playSceneEffects(game, st, it.id); continue; }
      const ev = game.eventMap[it.id];
      playSceneEffects(game, st, ev.scene);
      if (!ev.choices.length) continue;
      const opts = ev.choices.map((c, i) => ({ c, i })).filter(o => Core.check(game, st, o.c.condition));
      if (!opts.length) {
        const more = Core.skipChoice(game, st, ev.id);
        if (more.endId) return null;
        q.unshift.apply(q, more.queue);
        continue;
      }
      for (const o of opts) {
        if (budget.left-- <= 0) return null;
        const copy = JSON.parse(JSON.stringify(st));
        const r = Core.choose(game, copy, ev.id, o.i);
        if (r.endId) continue; // この選び方は結末へ進むのでコマンドは要らない
        const bad = stuckRoute(game, copy, r.queue.concat(q), path.concat(`「${ev.title || ev.id}」で「${o.c.label}」`), budget);
        if (bad) return bad;
      }
      return null;
    }
    // 開始イベントの効果で最終ターンを越えたら、画面は settleTurn で通常の結末へ進むのでコマンドは要らない
    if (st.turn > game.config.max_turn) return null;
    const usable = game.commands.some(c => { const s = Core.commandState(game, st, c); return s.visible && s.enabled; });
    return usable ? null : path;
  }

  function dupCheck(sheet, list, err) {
    const seen = new Set(); // constructor などの id で、継承した値を「重複」と取り違えない
    list.forEach(x => { if (seen.has(x.id)) err(x._sheet || sheet, x._row, `id「${x.id}」が重複しています。行ごとに異なる id を指定してください`); seen.add(x.id); });
  }

  /* ---------- Excel を読む（ブラウザ。SheetJS の XLSX が必要） ---------- */
  function workbookToRaw(wb, XLSX) {
    const raw = {};
    wb.SheetNames.forEach(n => { raw[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true, blankrows: true }); }); // 空行を残して、点検の行番号を Excel と合わせる
    return raw;
  }

  function fromArrayBuffer(buf) {
    const XLSX = root.XLSX;
    if (!XLSX) throw new Error("Excel 読み込みライブラリ（SheetJS）が読めていません");
    const wb = XLSX.read(buf, { type: "array" });
    return normalize(workbookToRaw(wb, XLSX));
  }

  async function fromUrl(url, timeout = 10000) {
    // 応答が無いまま止まると画面操作が戻らないので、本文の読み込みまで含めて期限を設ける
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`${url} を読めません（${res.status}）`);
    return fromArrayBuffer(await res.arrayBuffer());
  }

  const SimLoader = { normalize, readTable, fromArrayBuffer, fromUrl, workbookToRaw, SHEET_ALIASES };
  root.SimLoader = SimLoader;
  if (typeof module !== "undefined" && module.exports) module.exports = SimLoader;
})(typeof window !== "undefined" ? window : globalThis);
