/* ============================================================
   DouCoach · 应用层
   ============================================================ */

(function () {
  "use strict";

  var Engine = window.DouCoachEngine;
  var STORE_KEY = "doucoach.v1";

  var VIEW_META = {
    diagnose: {
      title: "作品诊断台",
      sub: "粘贴文案或口播脚本，拿到一份能直接照着改的体检报告。"
    },
    track: {
      title: "改动跟进",
      sub: "每改一次只动一个变量，记录前后数据，才知道是哪个动作起了作用。"
    },
    persona: {
      title: "人物蒸馏",
      sub: "把某个内容人物的语料蒸馏成一张人物卡，之后可以用他的判断标准来评审作品。"
    },
    bench: {
      title: "对标作者",
      sub: "把自己和同量级作者放在一起看，差距才会变成具体动作。"
    },
    camp: {
      title: "新手营",
      sub: "7 天把「选题—开场—结构—复盘」跑通一遍，比看 100 条教程有用。"
    }
  };

  var PROVIDERS = {
    deepseek: { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
    moonshot: { baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k" },
    qwen: {
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      model: "qwen-plus"
    },
    openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
    custom: null
  };

  var CAMP_TASKS = [
    {
      id: "d1",
      day: "DAY 1",
      title: "找 3 个对标账号，拆 5 条爆款开头",
      desc: "只记录第一句话是什么、给了观众什么理由。不要看剪辑和配乐。"
    },
    {
      id: "d2",
      day: "DAY 2",
      title: "写出你的一句话人设",
      desc: "格式：我是___，我帮___解决___。写不出来，说明选题还没聚焦。"
    },
    {
      id: "d3",
      day: "DAY 3",
      title: "写 3 个开场钩子，各念一遍",
      desc: "分别用数字、反常识、损失感。选念起来最不像广告的那一版。"
    },
    {
      id: "d4",
      day: "DAY 4",
      title: "用「钩子—给货—收尾」拍一条 30 秒",
      desc: "只讲一个结论。中段每 8 秒给一个小结，结尾留一个具体问题。"
    },
    {
      id: "d5",
      day: "DAY 5",
      title: "发布，并在 1 小时内回完评论",
      desc: "黄金窗口。评论区的问题直接记下来，它们就是你下一条的选题。"
    },
    {
      id: "d6",
      day: "DAY 6",
      title: "记录 3 秒留存、完播率、互动率",
      desc: "别看播放量。把三个数字写进「改动跟进」，作为基线。"
    },
    {
      id: "d7",
      day: "DAY 7",
      title: "只改一个变量，重拍对比",
      desc: "换开头就只换开头。数据变好或变差，你才知道原因。"
    }
  ];

  var SAMPLE = {
    script:
      "别再瞎剪了。\n我拿 3 条同赛道视频做了对比，完播率差了 3 倍，问题全在前 3 秒。\n第一条开口就自我介绍，观众直接划走。\n第二条先说结果：我用这个方法，7 天涨了 1.2 万粉。\n第三条更狠，第一句就是「你可能一直在做错」。\n发现没有？前 3 秒不是用来铺垫的，是用来给观众一个留下来的理由。\n你现在这条视频的开头是哪一种？评论区打 1 或者 2，我帮你看。",
    title: "完播率差 3 倍？问题就出在前 3 秒",
    niche: "知识口播",
    duration: 42,
    goal: "完播",
    stats: { play: 12000, like: 320, comment: 45, share: 28, finish: 18.6 }
  };

  var state = null;
  var pendingVideo = null;
  var videoBusy = false;

  /* ---------------- 基础工具 ---------------- */

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function esc(v) {
    return String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, function (c) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[c];
    });
  }

  function uid(prefix) {
    return (prefix || "id") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function num(v) {
    var n = parseFloat(v);
    return isFinite(n) ? n : 0;
  }

  function fmtNum(n) {
    var v = num(n);
    if (v >= 100000000) return (v / 100000000).toFixed(1).replace(/\.0$/, "") + "亿";
    if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, "") + "w";
    return String(Math.round(v));
  }

  function fmtDate(ts) {
    var d = new Date(ts || Date.now());
    return (
      d.getMonth() + 1 + "月" + d.getDate() + "日 " +
      String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0")
    );
  }

  function clamp(n, a, b) {
    return Math.min(b, Math.max(a, n));
  }

  function shorten(s, n) {
    s = String(s || "");
    return s.length > n ? s.slice(0, n) + "…" : s;
  }

  function interactionRate(stats) {
    var play = num(stats && stats.play);
    if (!play) return 0;
    return ((num(stats.like) + num(stats.comment) + num(stats.share)) / play) * 100;
  }

  function toast(msg, kind) {
    var el = $("#toast");
    el.textContent = msg;
    el.className = "toast show" + (kind === "err" ? " err" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.className = "toast";
    }, 3600);
  }

  /* ---------------- 状态 ---------------- */

  function defaultState() {
    return {
      works: [],
      benchmarks: [],
      personas: [],
      camp: [],
      settings: {
        provider: "deepseek",
        baseUrl: PROVIDERS.deepseek.baseUrl,
        model: PROVIDERS.deepseek.model,
        apiKey: "",
        persistKey: true
      },
      lastReport: null,
      activeWorkId: null,
      activePersonaId: null,
      uiPersona: "new",
      view: "diagnose"
    };
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      var parsed = JSON.parse(raw);
      var s = defaultState();
      if (parsed && typeof parsed === "object") {
        s.works = Array.isArray(parsed.works) ? parsed.works : [];
        s.benchmarks = Array.isArray(parsed.benchmarks) ? parsed.benchmarks : [];
        s.personas = Array.isArray(parsed.personas) ? parsed.personas : [];
        s.camp = Array.isArray(parsed.camp) ? parsed.camp : [];
        s.lastReport = parsed.lastReport || null;
        s.activeWorkId = parsed.activeWorkId || null;
        s.activePersonaId = parsed.activePersonaId || null;
        s.uiPersona = parsed.uiPersona || "new";
        s.view = VIEW_META[parsed.view] ? parsed.view : "diagnose";
        if (parsed.settings && typeof parsed.settings === "object") {
          s.settings = Object.assign(s.settings, parsed.settings);
        }
      }
      return s;
    } catch (e) {
      return defaultState();
    }
  }

  function save() {
    try {
      var data = JSON.parse(JSON.stringify(state));
      if (!data.settings.persistKey) data.settings.apiKey = "";
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch (e) {
      toast("本地存储不可用，刷新后数据会丢失", "err");
    }
  }

  function aiReady() {
    var s = state.settings;
    return !!(s.apiKey && s.baseUrl && s.model);
  }

  /* ---------------- 视图切换 ---------------- */

  function switchView(name, opts) {
    if (!VIEW_META[name]) name = "diagnose";
    state.view = name;
    if (!opts || !opts.silent) save();

    $$(".nav-item").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.view === name);
    });
    $$(".view").forEach(function (v) {
      v.hidden = v.id !== "view-" + name;
    });

    $("#viewTitle").textContent = VIEW_META[name].title;
    $("#viewSub").textContent = VIEW_META[name].sub;

    if (name === "track") renderTrack();
    if (name === "persona") renderPersona();
    if (name === "bench") renderBench();
    if (name === "camp") renderCamp();

    fillPersonaOptions();

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ---------------- 顶部状态 ---------------- */

  function renderStatus() {
    var on = aiReady();
    var pill = $("#aiStatus");
    pill.classList.toggle("on", on);
    pill.innerHTML =
      "<i></i>" + (on ? "AI 已接入 · " + esc(state.settings.model) : "本地评分");
    $("#modeHint").textContent = on
      ? "AI 模式：调用失败会自动回退本地评分，报告照常产出。"
      : "未配置 AI 时使用本地规则评分，结果同样可执行。链接仅作存档，不会被抓取。";
    $("#railHint").textContent = on
      ? "AI 模式 · 失败自动回退本地"
      : "本地评分模式 · 无需 Key";
  }

  /* ---------------- 输入 ---------------- */

  function readInput() {
    return {
      script: $("#inScript").value.trim(),
      title: $("#inTitle").value.trim(),
      link: $("#inLink").value.trim(),
      niche: $("#inNiche").value,
      duration: num($("#inDuration").value),
      goal: $("#inGoal").value,
      personaId: $("#inPersona") ? $("#inPersona").value : "",
      video: pendingVideo
        ? {
            name: pendingVideo.name,
            size: pendingVideo.size,
            type: pendingVideo.type,
            duration: pendingVideo.duration,
            width: pendingVideo.width,
            height: pendingVideo.height,
            shotCount: pendingVideo.shotCount,
            shotDensity: pendingVideo.shotDensity,
            frames: (pendingVideo.frames || []).slice(0, 4),
            frameTimes: (pendingVideo.frameTimes || []).slice(0, 4),
            transcriptSource: pendingVideo.transcriptSource || "none",
            visualNote: pendingVideo.visualNote || "",
            onScreenText: pendingVideo.onScreenText || ""
          }
        : null,
      stats: {
        play: num($("#stPlay").value),
        like: num($("#stLike").value),
        comment: num($("#stComment").value),
        share: num($("#stShare").value),
        finish: num($("#stFinish").value)
      }
    };
  }

  function fillForm(input) {
    $("#inScript").value = input.script || "";
    $("#inTitle").value = input.title || "";
    $("#inLink").value = input.link || "";
    $("#inNiche").value = input.niche || "其他";
    $("#inDuration").value = input.duration || "";
    $("#inGoal").value = input.goal || "涨粉";
    var st = input.stats || {};
    $("#stPlay").value = st.play || "";
    $("#stLike").value = st.like || "";
    $("#stComment").value = st.comment || "";
    $("#stShare").value = st.share || "";
    $("#stFinish").value = st.finish || "";
    if ($("#inPersona")) $("#inPersona").value = input.personaId || "";
    pendingVideo = input.video ? Object.assign({}, input.video, { hasFile: false }) : null;
    renderVideoPanel();
    updateCharCount();
  }

  function clearForm() {
    fillForm({ script: "", title: "", link: "", niche: "知识口播", duration: "", goal: "涨粉", stats: {} });
    state.lastReport = null;
    save();
    $("#reportBody").hidden = true;
    $("#reportBody").innerHTML = "";
    $("#reportEmpty").hidden = false;
    $("#inScript").focus();
  }

  function updateCharCount() {
    var n = $("#inScript").value.replace(/\s/g, "").length;
    $("#charChip").textContent = n + " 字";
  }

  /* ---------------- 视频导入 ---------------- */

  function formatSize(bytes) {
    if (!bytes) return "—";
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + "MB";
    return Math.round(bytes / 1024) + "KB";
  }

  function setVideoState(text, kind) {
    var el = $("#videoState");
    if (!el) return;
    el.textContent = text || "";
    el.style.color = kind === "ok" ? "var(--cyan)" : kind === "err" ? "#ff7a94" : "";
  }

  function renderVideoPanel() {
    var panel = $("#videoPanel");
    if (!panel) return;
    if (!pendingVideo) {
      panel.hidden = true;
      $("#videoFrames").innerHTML = "";
      $("#videoMeta").innerHTML = "";
      return;
    }
    panel.hidden = false;
    $("#videoName").textContent =
      (pendingVideo.name || "视频") + " · " + formatSize(pendingVideo.size);

    $("#videoFrames").innerHTML = (pendingVideo.frames || [])
      .slice(0, 4)
      .map(function (f) {
        return '<img src="' + esc(f) + '" alt="关键帧" />';
      })
      .join("");

    var meta = [];
    if (pendingVideo.duration) meta.push("<span><b>时长</b>" + pendingVideo.duration + "s</span>");
    if (pendingVideo.width) {
      meta.push("<span><b>尺寸</b>" + pendingVideo.width + "×" + pendingVideo.height + "</span>");
    }
    if (pendingVideo.shotCount) meta.push("<span><b>估算镜头</b>" + pendingVideo.shotCount + " 个</span>");
    if (pendingVideo.shotDensity) meta.push("<span><b>镜头密度</b>" + pendingVideo.shotDensity + "/分</span>");
    var src =
      pendingVideo.transcriptSource === "asr"
        ? "语音识别"
        : pendingVideo.transcriptSource === "manual"
        ? "手动填写"
        : "未识别";
    meta.push("<span><b>文案来源</b>" + src + "</span>");
    $("#videoMeta").innerHTML = meta.join("");

    $("#btnRetranscribe").style.display = pendingVideo.hasFile === false ? "none" : "";
  }

  async function runTranscribe() {
    if (!pendingVideo || !pendingVideo.file) {
      toast("没有可识别的视频文件，请重新选择", "err");
      return;
    }
    if (!state.settings.asrModel) {
      toast("先到「AI 接口配置」填语音识别模型，例如 whisper-1", "err");
      return;
    }
    setVideoState("识别文案中", "");
    try {
      var text = await window.DouCoachVideo.transcribe(pendingVideo.file, state.settings);
      $("#inScript").value = text;
      updateCharCount();
      pendingVideo.transcriptSource = "asr";
      setVideoState("已识别", "ok");
      renderVideoPanel();
      toast("文案已自动转写，建议快速核对一遍错别字");
    } catch (e) {
      setVideoState("转写失败", "err");
      toast(e && e.message ? e.message : "语音识别失败", "err");
    }
  }

  async function handleVideoFile(file) {
    if (videoBusy) return;
    if (!window.DouCoachVideo || !window.DouCoachVideo.isVideo(file)) {
      toast("请选择视频文件（MP4 / MOV / WEBM）", "err");
      return;
    }
    videoBusy = true;
    pendingVideo = {
      name: file.name,
      size: file.size,
      type: file.type,
      frames: [],
      transcriptSource: "none",
      hasFile: true
    };
    renderVideoPanel();
    setVideoState("读取中", "");

    try {
      var meta = await window.DouCoachVideo.probe(file);
      pendingVideo = Object.assign(meta, {
        file: file,
        hasFile: true,
        transcriptSource: "none"
      });
      renderVideoPanel();
      setVideoState("已读取", "ok");

      if (meta.duration) $("#inDuration").value = Math.round(meta.duration);
      if (!$("#inTitle").value.trim()) {
        var guess = window.DouCoachVideo.pickTitleFromFilename(file.name);
        if (guess) $("#inTitle").value = guess;
      }

      var cfg = state.settings;
      if (cfg.asrModel && cfg.apiKey && cfg.baseUrl) {
        await runTranscribe();
      } else {
        setVideoState("待补文案", "err");
        toast("视频已读取。未配置语音识别，文案请手动粘贴。");
      }

      if (cfg.visionModel && cfg.apiKey && cfg.baseUrl) {
        setVideoState("分析画面", "");
        try {
          var vd = await window.DouCoachVideo.describeFrames(pendingVideo.frames, cfg);
          pendingVideo.visualNote = [vd.scene, vd.densityNote].filter(Boolean).join("｜");
          pendingVideo.onScreenText = vd.onScreenText || "";
          setVideoState("已识别", "ok");
          renderVideoPanel();
        } catch (e) {
          setVideoState("画面未识别", "err");
        }
      }
      save();
    } catch (e) {
      setVideoState("读取失败", "err");
      toast(e && e.message ? e.message : "视频读取失败", "err");
    } finally {
      videoBusy = false;
    }
  }

  function clearVideo() {
    pendingVideo = null;
    renderVideoPanel();
    setVideoState("", "");
  }

  /* ---------------- 分析流程 ---------------- */

  function setLoading(on) {
    var btn = $("#btnAnalyze");
    btn.disabled = on;
    btn.classList.toggle("loading", on);
    btn.querySelector(".btn-label").textContent = on ? "诊断中" : "开始诊断";
  }

  function renderSkeleton() {
    $("#reportEmpty").hidden = true;
    var body = $("#reportBody");
    body.hidden = false;
    body.innerHTML =
      '<div class="score-hero"><div class="skel" style="width:128px;height:128px;border-radius:50%"></div>' +
      '<div style="flex:1"><div class="skel" style="height:14px;width:42%;margin-bottom:12px"></div>' +
      '<div class="skel" style="height:22px;width:88%;margin-bottom:8px"></div>' +
      '<div class="skel" style="height:12px;width:62%"></div></div></div>' +
      '<div style="margin-top:24px">' +
      '<div class="skel" style="height:10px;margin-bottom:10px"></div>' +
      '<div class="skel" style="height:10px;width:86%;margin-bottom:10px"></div>' +
      '<div class="skel" style="height:10px;width:72%;margin-bottom:10px"></div>' +
      '<div class="skel" style="height:10px;width:64%"></div></div>' +
      '<p class="report-src" style="margin-top:22px">正在拆解开场、结构、情绪与互动落点…</p>';
  }

  async function runAnalysis(forceLocal) {
    var input = readInput();
    if (input.script.replace(/\s/g, "").length < 8) {
      toast("文案太短，至少贴 8 个字，最好把整段口播都放进来", "err");
      $("#inScript").focus();
      return;
    }

    setLoading(true);
    renderSkeleton();

    var analysis;
    var usedAi = false;
    if (aiReady() && !forceLocal) {
      try {
        var aiPeers = state.benchmarks.filter(function (b) {
          return b.niche === input.niche;
        });
        if (!aiPeers.length) aiPeers = state.benchmarks.slice();
        analysis = await Engine.aiAnalyze(input, state.settings, rankedBenchmarks(aiPeers).slice(0, 5));
        usedAi = true;
      } catch (err) {
        toast("AI 调用失败，已回退本地评分：" + (err && err.message ? err.message : "未知错误"), "err");
        analysis = Engine.localAnalyze(input);
      }
    } else {
      analysis = Engine.localAnalyze(input);
    }

    var persona = input.personaId
      ? state.personas.filter(function (p) {
          return p.id === input.personaId;
        })[0]
      : null;
    var personaReview = null;
    if (persona) {
      if (aiReady() && !forceLocal) {
        try {
          personaReview = await Engine.personaReview(input, analysis, persona, state.settings);
        } catch (e) {
          toast("人物点评失败，已改用标准对照：" + (e && e.message ? e.message : ""), "err");
          personaReview = Engine.localPersonaReview(input, analysis, persona);
        }
      } else {
        personaReview = Engine.localPersonaReview(input, analysis, persona);
      }
    }

    state.lastReport = {
      input: input,
      analysis: analysis,
      at: Date.now(),
      usedAi: usedAi,
      personaId: persona ? persona.id : "",
      personaName: persona ? persona.name : "",
      personaReview: personaReview
    };
    save();
    renderReport(state.lastReport);
    setLoading(false);

    if (analysis.confidence === "low" && !usedAi) {
      toast("素材偏短，建议补全整段口播，评分会更准");
    }
  }

  /* ---------------- 报告渲染 ---------------- */

  function ringGradient(total) {
    if (total >= 80) return ["#3ddc97", "#25f4ee"];
    if (total >= 65) return ["#25f4ee", "#8bfffb"];
    if (total >= 50) return ["#f0b429", "#ffd479"];
    return ["#fe2c55", "#ff7a94"];
  }

  function badgeOf(total) {
    if (total >= 80) return { cls: "good", text: "结构跑通 · 可以复制放大" };
    if (total >= 65) return { cls: "mid", text: "改一处就能上一个量级" };
    if (total >= 50) return { cls: "mid", text: "留住人是当前唯一任务" };
    return { cls: "bad", text: "先重写开场" };
  }

  function dimClass(score) {
    if (score >= 6.5) return "";
    if (score >= 4.5) return "warn";
    return "bad";
  }

  function sevText(s) {
    return s === "high" ? "高" : s === "low" ? "低" : "中";
  }

  function videoFactsHtml(v) {
    if (!v) return "";
    var frames = (v.frames || []).slice(0, 4);
    var srcText =
      v.transcriptSource === "asr" ? "语音识别" : v.transcriptSource === "manual" ? "手动填写" : "未识别";
    var h = '<div class="rsec"><div class="rsec-title">VIDEO / 视频事实</div><div class="vf">';
    if (frames.length) {
      h +=
        '<div class="vf-frames">' +
        frames
          .map(function (f) {
            return '<img src="' + esc(f) + '" alt="关键帧" />';
          })
          .join("") +
        "</div>";
    }
    h += '<div class="vf-meta">';
    h += "<div><b>时长</b><span>" + (v.duration ? v.duration + "s" : "—") + "</span></div>";
    h += "<div><b>画面</b><span>" + (v.width ? v.width + "×" + v.height : "—") + "</span></div>";
    h += "<div><b>估算镜头</b><span>" + (v.shotCount || "—") + "</span></div>";
    h += "<div><b>镜头密度</b><span>" + (v.shotDensity ? v.shotDensity + "/分" : "—") + "</span></div>";
    h += "<div><b>文件大小</b><span>" + formatSize(v.size) + "</span></div>";
    h += "<div><b>文案来源</b><span>" + srcText + "</span></div>";
    h += "</div>";
    if (v.visualNote || v.onScreenText) {
      h +=
        '<div class="vf-note">' +
        (v.onScreenText ? "画面文字：" + esc(shorten(v.onScreenText, 140)) + "<br/>" : "") +
        (v.visualNote ? "画面判断：" + esc(v.visualNote) : "") +
        "</div>";
    }
    h += "</div></div>";
    return h;
  }

  function renderReport(report) {
    var a = report.analysis;
    var input = report.input;
    var total = clamp(Math.round(a.total), 0, 100);
    var badge = badgeOf(total);
    var grad = ringGradient(total);
    var c = 2 * Math.PI * 52;
    var offset = c * (1 - total / 100);
    var conf =
      a.confidence === "low" ? "素材偏短" : a.confidence === "mid" ? "基本完整" : "素材完整";

    var html = "";

    html +=
      '<div class="score-hero">' +
      '<div class="ring-wrap">' +
      '<svg class="ring" viewBox="0 0 128 128" aria-hidden="true">' +
      "<defs><linearGradient id=\"ringGrad\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\">" +
      '<stop offset="0%" stop-color="' + grad[0] + '"/>' +
      '<stop offset="100%" stop-color="' + grad[1] + '"/>' +
      "</linearGradient></defs>" +
      '<circle class="r-track" cx="64" cy="64" r="52"/>' +
      '<circle class="r-fill" cx="64" cy="64" r="52" stroke-dasharray="' + c.toFixed(1) +
      '" stroke-dashoffset="' + c.toFixed(1) + '" data-offset="' + offset.toFixed(1) + '"/>' +
      "</svg>" +
      '<div class="ring-center"><span class="score-num">' + total +
      '</span><span class="score-den">/ 100</span></div>' +
      "</div>" +
      '<div class="verdict-wrap">' +
      '<span class="score-badge ' + badge.cls + '">' + badge.text + "</span>" +
      '<p class="verdict">' + esc(a.verdict) + "</p>" +
      '<div class="verdict-meta">' +
      "<span>赛道 · " + esc(input.niche || "未填") + "</span>" +
      "<span>时长 · " + (input.duration ? esc(input.duration) + "s" : "未填") + "</span>" +
      "<span>素材 · " + conf + "</span>" +
      "<span>来源 · " + (report.usedAi ? "AI" : "本地规则") + "</span>" +
      "</div></div></div>";

    html += videoFactsHtml(input.video);

    html += '<div class="dims">';
    a.dims.forEach(function (d) {
      var w = clamp(d.score * 10, 4, 100);
      html +=
        '<div class="dim">' +
        '<div class="dim-top"><span class="dim-name">' + esc(d.name) + "</span>" +
        '<span class="dim-score"><b>' + d.score.toFixed(1) + "</b> / 10</span></div>" +
        '<div class="dim-bar"><span class="dim-fill ' + dimClass(d.score) +
        '" style="width:' + w + '%"></span></div>' +
        '<p class="dim-why">' + esc(d.reason) + "</p>" +
        "</div>";
    });
    html += "</div>";

    html +=
      '<div class="rsec"><div class="rsec-title">REWRITE / 开场改写</div>' +
      a.hooks
        .slice(0, 3)
        .map(function (h, i) {
          return '<div class="hook"><b>0' + (i + 1) + "</b>" + esc(h) + "</div>";
        })
        .join("") +
      "</div>";

    html +=
      '<div class="rsec"><div class="rsec-title">ISSUES / 问题与改法</div>' +
      a.issues
        .slice(0, 4)
        .map(function (i) {
          return (
            '<div class="issue ' + esc(i.severity) + '">' +
            '<div class="issue-head"><strong>' + esc(i.title) + "</strong>" +
            '<span class="sev ' + esc(i.severity) + '">' + sevText(i.severity) + "</span></div>" +
            '<p>' + esc(i.detail) + "</p>" +
            '<p class="fix"><b>改法 / </b>' + esc(i.fix) + "</p>" +
            "</div>"
          );
        })
        .join("") +
      "</div>";

    html +=
      '<div class="rsec"><div class="rsec-title">RETENTION / 留存预估</div>' +
      a.retention
        .slice(0, 4)
        .map(function (r) {
          return (
            '<div class="ret"><span class="ret-seg">' + esc(r.seg) + "</span>" +
            "<p>" + esc(r.note) + "</p></div>"
          );
        })
        .join("") +
      "</div>";

    if (a.titles && a.titles.length) {
      html +=
        '<div class="rsec"><div class="rsec-title">TITLES / 标题候选</div>' +
        '<div class="hook-list">' +
        a.titles
          .slice(0, 3)
          .map(function (t, i) {
            return '<div class="hook"><b>0' + (i + 1) + "</b>" + esc(t) + "</div>";
          })
          .join("") +
        "</div></div>";
    }

    var publishKit = buildBenchPublishKit(input, a);
    if (publishKit) html += publishKitHtml(publishKit);

    if (a.tags && a.tags.length) {
      html +=
        '<div class="rsec"><div class="rsec-title">TAGS / 话题标签</div><div class="chips">' +
        a.tags
          .slice(0, 5)
          .map(function (t) {
            var tag = String(t).charAt(0) === "#" ? t : "#" + t;
            return '<span class="tag">' + esc(tag) + "</span>";
          })
          .join("") +
        "</div></div>";
    }

    html +=
      '<div class="rsec"><div class="rsec-title">KEEP / 别丢的东西</div>' +
      a.strengths
        .slice(0, 3)
        .map(function (s) {
          return '<div class="strength"><i></i><span>' + esc(s) + "</span></div>";
        })
        .join("") +
      "</div>";

    html +=
      '<div class="rsec"><div class="rsec-title">NEXT / 下一条就这么改</div>' +
      a.nextActions
        .slice(0, 4)
        .map(function (s, i) {
          return (
            '<div class="action"><span class="action-num">' +
            String(i + 1).padStart(2, "0") +
            "</span><span>" + esc(s) + "</span></div>"
          );
        })
        .join("") +
      "</div>";

    if (report.personaReview && report.personaName) {
      html += personaReviewHtml(report.personaReview);
    }

    html +=
      '<div class="report-foot">' +
      '<button class="btn primary" id="btnAddTrack">加入改动跟进</button>' +
      '<button class="btn" id="btnShareImage">生成分享长图</button>' +
      '<button class="btn quiet" id="btnCopyReport">复制报告</button>' +
      "</div>" +
      '<p class="report-src">' +
      (report.usedAi
        ? "评分由你配置的大模型生成，结论需结合真实数据判断。"
        : "评分来自本地规则引擎，基于文案的字词结构、节奏与引导方式推断，不等同于平台真实留存数据。") +
      "</p>";

    var body = $("#reportBody");
    $("#reportEmpty").hidden = true;
    body.hidden = false;
    body.innerHTML = html;

    requestAnimationFrame(function () {
      var ring = $("#reportBody .r-fill");
      if (ring) ring.style.strokeDashoffset = ring.dataset.offset;

    });

    $("#btnAddTrack").addEventListener("click", function () {
      addReportToTrack();
    });
    $("#btnCopyReport").addEventListener("click", function () {
      copyReport(report);
    });
    $("#btnShareImage").addEventListener("click", function () {
      try {
        generateShareImage(report);
      } catch (e) {
        toast("长图生成失败：" + (e && e.message ? e.message : ""), "err");
      }
    });
  }

  /* ---------------- 分享长图 ---------------- */

  function reportTitleOf(report) {
    var t = report.input.title && report.input.title.trim();
    if (t) return t;
    var first = String(report.input.script || "").split(/[。！？!?\n]/)[0] || "未命名作品";
    return shorten(first.trim(), 34);
  }

  function reportDateText() {
    var d = new Date();
    return (
      d.getFullYear() +
      "." +
      String(d.getMonth() + 1).padStart(2, "0") +
      "." +
      String(d.getDate()).padStart(2, "0")
    );
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapCanvasLines(ctx, text, maxWidth, maxLines) {
    var chars = String(text || "").split("");
    var lines = [];
    var line = "";
    for (var i = 0; i < chars.length; i++) {
      var test = line + chars[i];
      if (line && ctx.measureText(test).width > maxWidth) {
        lines.push(line);
        line = chars[i];
        if (maxLines && lines.length >= maxLines) break;
      } else {
        line = test;
      }
    }
    if (line && (!maxLines || lines.length < maxLines)) lines.push(line);
    return lines;
  }

  function generateShareImage(report) {
    var a = report.analysis;
    var total = clamp(Math.round(a.total), 0, 100);
    var dims = (a.dims || []).slice(0, 6);
    var issues = (a.issues || []).slice(0, 3);
    var W = 1080;
    var PAD = 76;
    var H = 2320;

    var cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    var ctx = cv.getContext("2d");
    var F = "'PingFang SC','Microsoft YaHei','HarmonyOS Sans SC',sans-serif";
    var MONO = "'Consolas','Menlo','Courier New',monospace";

    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#0a0a0d");
    bg.addColorStop(0.48, "#060608");
    bg.addColorStop(1, "#040405");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    var glow = ctx.createRadialGradient(W / 2, -80, 0, W / 2, -80, 900);
    glow.addColorStop(0, "rgba(37,244,238,0.20)");
    glow.addColorStop(0.55, "rgba(37,244,238,0.05)");
    glow.addColorStop(1, "rgba(37,244,238,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, 820);

    var y = 82;

    var markGrad = ctx.createLinearGradient(PAD, y, PAD + 46, y + 46);
    markGrad.addColorStop(0, "#8bfffb");
    markGrad.addColorStop(1, "#25f4ee");
    ctx.fillStyle = markGrad;
    roundRectPath(ctx, PAD, y, 46, 46, 12);
    ctx.fill();
    ctx.fillStyle = "#050506";
    ctx.fillRect(PAD + 14, y + 10, 4, 26);
    ctx.fillRect(PAD + 27, y + 10, 4, 26);

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = "#ededef";
    ctx.font = "600 27px " + F;
    ctx.fillText("DOUCOACH", PAD + 62, y + 23);

    ctx.textAlign = "right";
    ctx.fillStyle = "#7c8188";
    ctx.font = "400 20px " + MONO;
    ctx.fillText(reportDateText(), W - PAD, y + 23);

    y += 104;
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();

    y += 62;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ededef";
    ctx.font = "700 54px " + F;
    ctx.fillText("抖音作品体检报告", PAD, y);

    y += 42;
    ctx.fillStyle = "#8a8f98";
    ctx.font = "400 25px " + F;
    var tl = wrapCanvasLines(ctx, reportTitleOf(report), W - PAD * 2, 2);
    tl.forEach(function (ln, i) {
      ctx.fillText(ln, PAD, y + i * 34);
    });

    y += Math.max(0, tl.length - 1) * 34 + 34;

    var cx = W / 2;
    var R = 128;
    var cy = y + 150 + R;

    ctx.lineWidth = 18;
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();

    var colors = ringGradient(total);
    var rg = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    rg.addColorStop(0, colors[0]);
    rg.addColorStop(1, colors[1]);
    ctx.strokeStyle = rg;
    ctx.beginPath();
    ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (total / 100));
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ededef";
    ctx.font = "600 92px " + MONO;
    ctx.fillText(String(total), cx, cy + 24);
    ctx.fillStyle = "#6b7078";
    ctx.font = "400 19px " + MONO;
    ctx.fillText("/ 100", cx, cy + 58);

    y = cy + R + 58;
    var badge = badgeOf(total);
    ctx.font = "500 23px " + F;
    var bw = ctx.measureText(badge.text).width + 42;
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    roundRectPath(ctx, cx - bw / 2, y - 26, bw, 40, 20);
    ctx.fill();
    ctx.fillStyle = "#cfd3d8";
    ctx.textAlign = "center";
    ctx.fillText(badge.text, cx, y + 1);

    y += 64;
    ctx.fillStyle = "#e4e7ea";
    ctx.font = "500 29px " + F;
    var vl = wrapCanvasLines(ctx, a.verdict, W - PAD * 2 - 60, 2);
    vl.forEach(function (ln, i) {
      ctx.fillText(ln, cx, y + i * 44);
    });

    y += Math.max(0, vl.length - 1) * 44 + 44;

    ctx.textAlign = "left";
    ctx.fillStyle = "#767b83";
    ctx.font = "500 18px " + MONO;
    ctx.fillText("SIX DIMENSIONS / 六维", PAD, y + 22);

    y += 52;
    dims.forEach(function (d) {
      ctx.fillStyle = "#a4a8b1";
      ctx.font = "400 25px " + F;
      ctx.textAlign = "left";
      ctx.fillText(d.name, PAD, y);

      ctx.fillStyle = "#ededef";
      ctx.font = "600 23px " + MONO;
      ctx.textAlign = "right";
      ctx.fillText(d.score.toFixed(1) + " / 10", W - PAD, y);

      var barY = y + 17;
      ctx.fillStyle = "rgba(255,255,255,0.07)";
      roundRectPath(ctx, PAD, barY, W - PAD * 2, 11, 5.5);
      ctx.fill();

      var fillW = (W - PAD * 2) * clamp(d.score / 10, 0, 1);
      if (fillW > 1) {
        var g = ctx.createLinearGradient(PAD, barY, PAD + fillW, barY);
        if (d.score >= 6.5) {
          g.addColorStop(0, "#25f4ee");
          g.addColorStop(1, "#8bfffb");
        } else if (d.score >= 4.5) {
          g.addColorStop(0, "#f0b429");
          g.addColorStop(1, "#ffd479");
        } else {
          g.addColorStop(0, "#fe2c55");
          g.addColorStop(1, "#ff7a94");
        }
        ctx.fillStyle = g;
        roundRectPath(ctx, PAD, barY, Math.max(11, fillW), 11, 5.5);
        ctx.fill();
      }
      y += 88;
    });

    y += 14;
    ctx.fillStyle = "#767b83";
    ctx.font = "500 18px " + MONO;
    ctx.textAlign = "left";
    ctx.fillText("WHAT TO FIX / 先改这三处", PAD, y + 20);

    y += 50;
    issues.forEach(function (it, i) {
      var col = it.severity === "high" ? "#fe2c55" : it.severity === "low" ? "#6a7078" : "#f0b429";
      ctx.fillStyle = col;
      roundRectPath(ctx, PAD, y - 24, 4, 96, 2);
      ctx.fill();

      ctx.textAlign = "left";
      ctx.fillStyle = "#ededef";
      ctx.font = "600 25px " + F;
      ctx.fillText("0" + (i + 1) + "  " + shorten(it.title, 24), PAD + 24, y);

      y += 34;
      ctx.fillStyle = "#9aa0a8";
      ctx.font = "400 22px " + F;
      var fl = wrapCanvasLines(ctx, it.fix || it.detail || "", W - PAD * 2 - 28, 2);
      fl.forEach(function (ln, j) {
        ctx.fillText(ln, PAD + 24, y + j * 31);
      });
      y += Math.max(1, fl.length) * 31 + 52;
    });

    y += 8;
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();

    y += 42;
    ctx.fillStyle = "#ededef";
    ctx.font = "600 25px " + F;
    ctx.fillText("本报告由 DouCoach 生成", PAD, y);

    y += 32;
    ctx.fillStyle = "#7c8188";
    ctx.font = "400 21px " + F;
    ctx.fillText("数据只保存在你的设备 · 视频不会离开浏览器", PAD, y);

    y += 36;
    ctx.fillStyle = "#25f4ee";
    ctx.font = "500 23px " + F;
    ctx.fillText("把这张图发给搭子，让他也测一条。", PAD, y);

    showSharePreview(cv.toDataURL("image/png"));
  }

  function showSharePreview(dataUrl) {
    $("#shareImg").src = dataUrl;
    var dl = $("#btnDownloadShare");
    dl.href = dataUrl;
    dl.download = "doucoach-" + new Date().toISOString().slice(0, 10) + ".png";
    $("#shareModal").hidden = false;
  }

  function closeSharePreview() {
    $("#shareModal").hidden = true;
  }

  function reportToText(report) {
    var a = report.analysis;
    var lines = [];
    lines.push("【抖音作品体检报告】" + a.total + " / 100");
    lines.push(a.verdict);
    lines.push("");
    lines.push("— 六维评分 —");
    a.dims.forEach(function (d) {
      lines.push("· " + d.name + "：" + d.score + "/10｜" + d.reason);
    });
    lines.push("");
    lines.push("— 开场改写 —");
    a.hooks.forEach(function (h, i) {
      lines.push(i + 1 + ". " + h);
    });
    lines.push("");
    lines.push("— 问题与改法 —");
    a.issues.forEach(function (i) {
      lines.push("[" + sevText(i.severity) + "] " + i.title);
      lines.push("  现象：" + i.detail);
      lines.push("  改法：" + i.fix);
    });
    lines.push("");
    lines.push("— 标题候选 —");
    a.titles.forEach(function (t) {
      lines.push("· " + t);
    });
    lines.push("");
    var kit = buildBenchPublishKit(report.input, a);
    if (kit) {
      lines.push("— 高分作者发布包 —");
      lines.push("标题：" + kit.title);
      lines.push("第一句：" + kit.hook);
      lines.push("主体：" + kit.structure);
      lines.push("收尾：" + kit.close);
      lines.push("发布前：" + kit.check);
      lines.push(
        "参考样本：" +
          kit.peers
            .map(function (b) {
              return b.name + (benchmarkScore(b) ? " " + benchmarkScore(b) + "分" : "");
            })
            .join("、") +
          "。只学结构，不照抄原句。"
      );
      lines.push("");
    }
    lines.push("— 话题 —");
    lines.push(a.tags.join(" "));
    lines.push("");
    lines.push("— 留存预估 —");
    a.retention.forEach(function (r) {
      lines.push("· " + r.seg + "：" + r.note);
    });
    lines.push("");
    lines.push("— 下一步 —");
    a.nextActions.forEach(function (s, i) {
      lines.push(i + 1 + ". " + s);
    });
    lines.push("");
    lines.push("由 DouCoach 生成" + (report.usedAi ? "（AI 分析）" : "（本地规则）"));
    return lines.join("\n");
  }

  function copyReport(report) {
    var text = reportToText(report);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () {
          toast("报告已复制，可以直接发给搭档");
        },
        function () {
          fallbackCopy(text);
        }
      );
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast("报告已复制");
    } catch (e) {
      toast("复制失败，请手动选中报告内容", "err");
    }
    document.body.removeChild(ta);
  }

  /* ---------------- 作品 / 跟进 ---------------- */

  function workTitleOf(input) {
    if (input.title && input.title.trim()) return input.title.trim();
    var first = String(input.script || "").split(/[。！？!?\n]/)[0] || "未命名作品";
    return shorten(first.trim(), 24);
  }

  function addReportToTrack() {
    var report = state.lastReport;
    if (!report) return;

    var exists = state.works.find(function (w) {
      return w.sourceAt === report.at;
    });
    if (exists) {
      state.activeWorkId = exists.id;
      save();
      switchView("track", { silent: true });
      renderTrack();
      toast("这条已经在跟进里了，直接帮你看详情");
      return;
    }

    var a = report.analysis;
    var input = report.input;
    var work = {
      id: uid("work"),
      title: workTitleOf(input),
      niche: input.niche,
      goal: input.goal,
      duration: input.duration,
      link: input.link,
      script: input.script,
      video: input.video
        ? Object.assign({}, input.video, { frames: (input.video.frames || []).slice(0, 2) })
        : null,
      analysis: a,
      sourceAt: report.at,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      versions: [
        {
          id: uid("v"),
          label: "V1 初版",
          note: "首次诊断，作为基线",
          at: Date.now(),
          score: a.total,
          stats: Object.assign({}, input.stats)
        }
      ],
      todos: a.nextActions.slice(0, 3).map(function (t, i) {
        return { id: uid("t"), text: t, done: false, priority: "P" + i };
      })
    };

    state.works.unshift(work);
    state.activeWorkId = work.id;
    save();
    switchView("track", { silent: true });
    renderTrack();
    toast("已加入跟进。改完一条，回来记一次数据。");
  }

  function bestWork() {
    if (!state.works.length) return null;
    return state.works.slice().sort(function (a, b) {
      return b.analysis.total - a.analysis.total;
    })[0];
  }

  function latestStats(work) {
    var v = work.versions[work.versions.length - 1];
    return (v && v.stats) || {};
  }

  function hasData(stats) {
    if (!stats) return false;
    return !!(num(stats.play) || num(stats.finish) || num(stats.like));
  }

  function computeMetrics() {
    var works = state.works;
    var avg = works.length
      ? Math.round(
          works.reduce(function (s, w) {
            return s + num(w.analysis.total);
          }, 0) / works.length
        )
      : null;
    var todos = 0;
    works.forEach(function (w) {
      (w.todos || []).forEach(function (t) {
        if (!t.done) todos++;
      });
    });
    var wins = 0;
    works.forEach(function (w) {
      if (w.versions.length < 2) return;
      var last = w.versions[w.versions.length - 1];
      var prev = w.versions[w.versions.length - 2];
      var a = num(last.stats && last.stats.finish);
      var b = num(prev.stats && prev.stats.finish);
      var pa = num(last.stats && last.stats.play);
      var pb = num(prev.stats && prev.stats.play);
      if ((a && b && a > b) || (pa && pb && pa > pb)) wins++;
    });
    return { total: works.length, avg: avg, todos: todos, wins: wins };
  }

  function renderTrack() {
    var m = computeMetrics();
    $("#mWorks").textContent = m.total;
    $("#mAvg").textContent = m.avg === null ? "—" : m.avg;
    $("#mTodos").textContent = m.todos;
    $("#mWins").textContent = m.wins;

    var list = $("#trackList");
    var empty = $("#trackEmpty");

    if (!state.works.length) {
      list.innerHTML = "";
      empty.hidden = false;
      $("#trackDetail").innerHTML =
        '<div class="detail-empty"><h3>还没有跟进中的作品</h3>' +
        "<p>去诊断台分析一条，点「加入改动跟进」。之后每改一次，就在这里记一个版本。</p></div>";
      return;
    }

    empty.hidden = true;
    if (!state.activeWorkId || !state.works.some(function (w) { return w.id === state.activeWorkId; })) {
      state.activeWorkId = state.works[0].id;
    }

    list.innerHTML = state.works
      .map(function (w) {
        var undone = (w.todos || []).filter(function (t) {
          return !t.done;
        }).length;
        return (
          '<div class="work-item' + (w.id === state.activeWorkId ? " active" : "") +
          '" data-id="' + esc(w.id) + '">' +
          '<div class="work-item-top"><span class="work-title">' + esc(w.title) + "</span>" +
          '<span class="mini-score">' + Math.round(w.analysis.total) + "</span></div>" +
          '<div class="work-meta"><span>' + esc(w.niche) + "</span><span>V" + w.versions.length +
          "</span><span>" + (undone ? undone + " 项待改" : "全部已处理") + "</span></div>" +
          "</div>"
        );
      })
      .join("");

    renderTrackDetail(state.activeWorkId);
  }

  function deltaHtml(cur, prev, unit) {
    if (!prev && !cur) return "";
    if (!prev) return '<span class="delta flat">基线</span>';
    var d = cur - prev;
    var pct = prev ? (d / prev) * 100 : 0;
    var cls = d > 0 ? "up" : d < 0 ? "down" : "flat";
    var sign = d > 0 ? "+" : "";
    var text =
      unit === "pp"
        ? sign + d.toFixed(1) + "pp"
        : sign + (Math.abs(pct) >= 1000 ? Math.round(pct) : pct.toFixed(0)) + "%";
    return '<span class="delta ' + cls + '">' + text + "</span>";
  }

  function renderTrackDetail(id) {
    var work = state.works.find(function (w) { return w.id === id; });
    var box = $("#trackDetail");
    if (!work) return;

    var versions = work.versions || [];
    var last = versions[versions.length - 1];
    var prev = versions.length > 1 ? versions[versions.length - 2] : null;
    var st = (last && last.stats) || {};
    var pst = (prev && prev.stats) || {};

    var html = "";

    html +=
      '<div class="detail-head"><div>' +
      "<h3>" + esc(work.title) + "</h3>" +
      "<p>" + esc(work.niche) + " · 目标 " + esc(work.goal) + " · 创建于 " + fmtDate(work.createdAt) +
      " · 当前 " + Math.round(work.analysis.total) + " 分</p></div>" +
      '<button class="linkbtn danger" id="btnDelWork">删除</button></div>';

    html += '<div class="rsec-title">VERSIONS / 改动记录</div><div class="version-timeline">';
    versions.forEach(function (v, i) {
      var p = i > 0 ? versions[i - 1] : null;
      var isLast = i === versions.length - 1;
      var s = v.stats || {};
      var ps = (p && p.stats) || {};
      var rows = [];
      if (num(s.play)) rows.push("<span>播放 " + fmtNum(s.play) + "</span>");
      if (num(s.finish)) rows.push("<span>完播 " + num(s.finish) + "%</span>");
      if (num(s.like)) rows.push("<span>点赞 " + fmtNum(s.like) + "</span>");
      if (num(s.comment)) rows.push("<span>评论 " + fmtNum(s.comment) + "</span>");

      var deltas = "";
      if (p) {
        if (num(s.play) || num(ps.play)) {
          deltas += "<span>播放 " + deltaHtml(num(s.play), num(ps.play)) + "</span>";
        }
        if (num(s.finish) || num(ps.finish)) {
          deltas += "<span>完播 " + deltaHtml(num(s.finish), num(ps.finish), "pp") + "</span>";
        }
      }

      html +=
        '<div class="version' + (isLast ? " current" : "") + '">' +
        '<div class="version-head"><b>' + esc(v.label) + "</b><span class=\"dim-score\">" +
        fmtDate(v.at) + "</span></div>" +
        (v.note ? '<p class="version-note">' + esc(v.note) + "</p>" : "") +
        (rows.length ? '<div class="version-stats">' + rows.join("") + "</div>" : "") +
        (deltas ? '<div class="version-stats">' + deltas + "</div>" : "") +
        "</div>";
    });
    html += "</div>";

    html += '<div class="todo-head"><div class="rsec-title" style="margin:0">TODO / 待改动作</div>' +
      '<span class="chip">' + (work.todos || []).filter(function (t) { return !t.done; }).length + " 项未完成</span></div>";

    if (work.todos && work.todos.length) {
      html += work.todos
        .map(function (t) {
          return (
            '<label class="todo' + (t.done ? " done" : "") + '">' +
            '<input type="checkbox" data-todo="' + esc(t.id) + '"' + (t.done ? " checked" : "") + " />" +
            "<span>" + esc(t.text) + "</span>" +
            '<span class="pri">' + esc(t.priority || "P1") + "</span></label>"
          );
        })
        .join("");
    } else {
      html += '<div class="empty-inline">没有待办。重新诊断一次，把「下一步」带进来。</div>';
    }

    html +=
      '<div class="new-version">' +
      '<div class="rsec-title">RECORD / 记一次新版本</div>' +
      '<label class="field"><span class="field-label">这版只改了什么</span>' +
      '<input id="nvNote" type="text" placeholder="例：只换了开场第一句，其余没动" /></label>' +
      '<div class="nv-grid">' +
      '<label class="field"><span class="field-label">播放</span><input id="nvPlay" type="number" min="0" placeholder="' + (num(st.play) || "0") + '" /></label>' +
      '<label class="field"><span class="field-label">完播率 %</span><input id="nvFinish" type="number" min="0" max="100" placeholder="' + (num(st.finish) || "0") + '" /></label>' +
      '<label class="field"><span class="field-label">点赞</span><input id="nvLike" type="number" min="0" placeholder="' + (num(st.like) || "0") + '" /></label>' +
      '<label class="field"><span class="field-label">评论</span><input id="nvComment" type="number" min="0" placeholder="' + (num(st.comment) || "0") + '" /></label>' +
      "</div>" +
      '<button class="btn primary full" id="btnAddVersion">保存这次改动</button>' +
      '<p class="mode-hint">一次只改一个变量。如果这版同时换了开场、标题和封面，数据变好你也不知道是谁的功劳。</p>' +
      "</div>";

    box.innerHTML = html;

    $("#btnDelWork").addEventListener("click", function () {
      if (!confirm("删除这条作品和它的所有改动记录？")) return;
      state.works = state.works.filter(function (w) {
        return w.id !== work.id;
      });
      state.activeWorkId = state.works.length ? state.works[0].id : null;
      save();
      renderTrack();
      toast("已删除");
    });

    $$('input[data-todo]', box).forEach(function (cb) {
      cb.addEventListener("change", function () {
        var t = (work.todos || []).find(function (x) {
          return x.id === cb.dataset.todo;
        });
        if (!t) return;
        t.done = cb.checked;
        work.updatedAt = Date.now();
        save();
        renderTrackDetail(work.id);
        renderTrackStatsOnly();
      });
    });

    $("#btnAddVersion").addEventListener("click", function () {
      var note = $("#nvNote").value.trim();
      if (!note) {
        toast("先写一句这版改了什么，否则记录没有意义", "err");
        $("#nvNote").focus();
        return;
      }
      var stats = {
        play: num($("#nvPlay").value) || num(st.play),
        like: num($("#nvLike").value) || num(st.like),
        comment: num($("#nvComment").value) || num(st.comment),
        share: num(st.share),
        finish: num($("#nvFinish").value) || num(st.finish)
      };
      work.versions.push({
        id: uid("v"),
        label: "V" + (work.versions.length + 1),
        note: note,
        at: Date.now(),
        score: work.analysis.total,
        stats: stats
      });
      work.updatedAt = Date.now();
      save();
      renderTrackDetail(work.id);
      renderTrackStatsOnly();
      var lastV = work.versions[work.versions.length - 1];
      var prevV = work.versions[work.versions.length - 2];
      if (num(lastV.stats.finish) > num(prevV.stats.finish) && num(prevV.stats.finish)) {
        toast("完播提升了，记住这一次只改了什么");
      } else {
        toast("已记录。等数据稳定后，再决定要不要保留这个改法");
      }
    });
  }

  function renderTrackStatsOnly() {
    var m = computeMetrics();
    $("#mWorks").textContent = m.total;
    $("#mAvg").textContent = m.avg === null ? "—" : m.avg;
    $("#mTodos").textContent = m.todos;
    $("#mWins").textContent = m.wins;
  }

  /* ---------------- 对标 ---------------- */

  function benchmarkScore(b) {
    var explicit = clamp(num(b.score), 0, 100);
    if (explicit) return Math.round(explicit);
    var finish = clamp(num(b.finish), 0, 100);
    var play = Math.max(0, num(b.play));
    var playScore = play ? clamp((Math.log10(play + 1) / 6) * 100, 0, 100) : 0;
    return finish || playScore ? Math.round(finish * 0.72 + playScore * 0.28) : 0;
  }

  function rankedBenchmarks(peers) {
    return (peers || []).slice().sort(function (a, b) {
      return (
        benchmarkScore(b) - benchmarkScore(a) ||
        num(b.play) - num(a.play) ||
        num(b.finish) - num(a.finish)
      );
    });
  }

  function addBenchmark() {
    var name = $("#bName").value.trim();
    if (!name) {
      toast("先写作者名称", "err");
      $("#bName").focus();
      return;
    }
    var bench = {
      id: uid("b"),
      name: name,
      niche: $("#bNiche").value,
      fans: $("#bFans").value.trim(),
      score: clamp(num($("#bScore").value), 0, 100),
      title: $("#bTitle").value.trim(),
      signature: $("#bSignature").value.trim(),
      hook: $("#bHook").value.trim(),
      strength: $("#bStrength").value.trim(),
      play: num($("#bPlay").value),
      finish: num($("#bFinish").value),
      at: Date.now()
    };
    state.benchmarks.unshift(bench);
    save();
    ["#bName", "#bFans", "#bScore", "#bTitle", "#bSignature", "#bHook", "#bStrength", "#bPlay", "#bFinish"].forEach(function (s) {
      $(s).value = "";
    });
    renderBench();
    toast("已加入对标库");
  }

  function renderBench() {
    var list = $("#benchList");
    var empty = $("#benchEmpty");

    if (!state.benchmarks.length) {
      list.innerHTML = "";
      empty.hidden = false;
    } else {
      empty.hidden = true;
      list.innerHTML = state.benchmarks
        .map(function (b) {
          var tags = [b.hook, b.strength].filter(Boolean);
          return (
            '<div class="bench-card">' +
            '<button class="bench-del" data-del="' + esc(b.id) + '" aria-label="删除">×</button>' +
            "<strong>" + esc(b.name) + "</strong>" +
            '<div class="bench-sub">' + esc(b.niche) + " · 粉丝 " + esc(b.fans || "未知") +
            (benchmarkScore(b) ? " · 样本 " + benchmarkScore(b) + " 分" : "") + "</div>" +
            (b.title ? '<div class="bench-title-ref">标题样本：' + esc(b.title) + "</div>" : "") +
            (b.signature ? '<p class="bench-sig">' + esc(b.signature) + "</p>" : "") +
            (tags.length
              ? '<div class="bench-tags">' + tags.map(function (t) { return "<span>" + esc(t) + "</span>"; }).join("") + "</div>"
              : "") +
            "</div>"
          );
        })
        .join("");
    }

    $$("#benchList [data-del]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.benchmarks = state.benchmarks.filter(function (b) {
          return b.id !== btn.dataset.del;
        });
        save();
        renderBench();
        toast("已移除");
      });
    });

    renderCompare();
    if (state.lastReport) renderReport(state.lastReport);
  }

  function renderCompare() {
    var box = $("#benchCompare");
    var mine = bestWork();
    var lastReportWork = null;
    if (!mine && state.lastReport) {
      lastReportWork = {
        title: workTitleOf(state.lastReport.input),
        niche: state.lastReport.input.niche,
        analysis: state.lastReport.analysis,
        stats: state.lastReport.input.stats,
        versions: [{ stats: state.lastReport.input.stats }]
      };
    }
    var base = mine || lastReportWork;

    if (!state.benchmarks.length) {
      box.innerHTML =
        '<div class="empty-inline">对标库还没有人。先在左边加一个你天天刷到的同赛道作者，' +
        "再回来看差距。</div>";
      return;
    }
    if (!base) {
      box.innerHTML =
        '<div class="empty-inline">先诊断一条自己的作品，才有东西可以对比。</div>';
      return;
    }

    var peers = state.benchmarks.filter(function (b) {
      return b.niche === base.niche;
    });
    if (!peers.length) peers = state.benchmarks.slice(0, 3);
    peers = rankedBenchmarks(peers);

    var myStats = mine ? latestStats(mine) : base.stats || {};
    var withData = peers.filter(function (b) {
      return b.play || b.finish;
    });

    var html = "";

    html +=
      '<div class="gap-legend"><span class="mine"><i></i>我（' + esc(base.title) + "）</span>" +
      '<span class="theirs"><i></i>对标均值（' + peers.length + " 人）</span></div>";

    if (withData.length) {
      var avgPlay = Math.round(
        withData.reduce(function (s, b) { return s + num(b.play); }, 0) / withData.length
      );
      var avgFinish = (
        withData.reduce(function (s, b) { return s + num(b.finish); }, 0) / withData.length
      ).toFixed(1);
      var myPlay = num(myStats.play);
      var myFinish = num(myStats.finish);
      var maxPlay = Math.max(myPlay, avgPlay, 1);

      html += gapRow("代表作播放", myPlay, avgPlay, maxPlay, "mine");
      html += gapRow("完播率", myFinish, num(avgFinish), 100, "percent");

      var bestPeer = withData.slice().sort(function (a, b) { return num(b.play) - num(a.play); })[0];
      var gapNote = [];
      if (myPlay && avgPlay && myPlay < avgPlay) {
        gapNote.push("播放差 " + fmtNum(avgPlay - myPlay) + " 条，先别看绝对值，看比例。");
      }
      if (myFinish && avgFinish && myFinish < num(avgFinish)) {
        gapNote.push("完播差 " + (num(avgFinish) - myFinish).toFixed(1) + " 个百分点，这一项直接影响推荐量级。");
      }
      if (!gapNote.length) gapNote.push("数据不落后，差距在内容结构上，往下看具体对照。");
      html += '<div class="gap-note">' + gapNote.join("") +
        (bestPeer ? " 对标里跑得最好的是 <b>" + esc(bestPeer.name) + "</b>。" : "") + "</div>";
    } else {
      html +=
        '<div class="gap-note">对标作者还没填代表作数据，所以只能做结构对照。' +
        "想看到播放和完播的真实差距，回左边补上两个数字。</div>";
    }

    var sigRows = peers.slice(0, 3).map(function (b) {
      return (
        '<div class="gap-row single">' +
        '<span class="gap-label">' + esc(b.name) + "</span>" +
        '<div><div class="bench-sig" style="-webkit-line-clamp:2;margin:0">' +
        esc(b.signature || b.hook || b.strength || "未填写结构描述") +
        '</div><div class="bench-sub">' +
        (benchmarkScore(b) ? "样本 " + benchmarkScore(b) + " 分 · " : "") +
        "开场：" + esc(b.hook || "未填") +
        " · 强项：" + esc(b.strength || "未填") + "</div></div></div>"
      );
    });
    if (sigRows.length) {
      html += '<div class="rsec-title" style="margin-top:18px">STRUCTURE / 他们的结构</div>' + sigRows.join("");
    }

    var weakDim = base.analysis.dims.filter(function (d) {
      return d.key === base.analysis.weakKey;
    })[0];

    var actions = [];
    peers.forEach(function (b) {
      if (b.title && actions.length < 3) {
        actions.push("拆解「" + shorten(b.title, 26) + "」的信息顺序，换成你的主题重写标题。");
      }
      if (b.hook && actions.length < 3) {
        actions.push("把「" + b.hook + "」这种开场放到你下一条的第一个镜头，只测 3 秒留存。");
      }
      if (b.strength && actions.length < 3) {
        actions.push("他们的强项是" + b.strength + "，正好用来补你报告里的「" + (weakDim ? weakDim.name : "短板") + "」。");
      }
      if (b.signature && actions.length < 3) {
        actions.push("复刻结构：" + shorten(b.signature, 46) + " 先照抄一遍再改。");
      }
    });

    if (actions.length) {
      html += '<div class="rsec-title" style="margin-top:18px">STEAL / 可以偷的 3 个动作</div>';
      html += actions
        .map(function (s, i) {
          return '<div class="action"><span class="action-num">' + String(i + 1).padStart(2, "0") +
            "</span><span>" + esc(s) + "</span></div>";
        })
        .join("");
    }

    box.innerHTML = html;
  }

  function gapRow(label, myVal, peerVal, maxVal, kind) {
    var mw = clamp((myVal / maxVal) * 100, myVal ? 3 : 0, 100);
    var pw = clamp((peerVal / maxVal) * 100, peerVal ? 3 : 0, 100);
    var myText = kind === "percent" ? (myVal ? myVal.toFixed(1) + "%" : "—") : fmtNum(myVal);
    var peerText = kind === "percent" ? (peerVal ? peerVal.toFixed(1) + "%" : "—") : fmtNum(peerVal);
    return (
      '<div class="gap-row"><span class="gap-label">' + esc(label) + "</span>" +
      '<div class="gap-bars"><div class="gap-bar"><i style="width:' + mw.toFixed(1) + '%"></i></div>' +
      '<div class="gap-bar small"><i style="width:' + pw.toFixed(1) + '%"></i></div></div>' +
      '<div class="gap-val"><div>' + myText + "</div><div>" + peerText + "</div></div></div>"
    );
  }

  function benchGoalClose(goal) {
    if (goal === "完播") return "不要总结，留一个下一条才回答的问题，减少观众中途退出。";
    if (goal === "互动") return "抛一个二选一问题，让评论成本降到最低。";
    if (goal === "转化") return "只给一个明确动作：进主页、评论关键词或私信咨询。";
    return "问一个目标观众会回答的问题，并预告下一条内容，给出关注理由。";
  }

  function buildBenchPublishKit(input, analysis) {
    var peers = state.benchmarks.filter(function (b) {
      return b.niche === input.niche;
    });
    if (!peers.length) peers = state.benchmarks.slice();
    peers = rankedBenchmarks(
      peers.filter(function (b) {
        return b.title || b.hook || b.signature || b.strength;
      })
    ).slice(0, 3);
    if (!peers.length) return null;

    var lead = peers[0];
    var titles = analysis.titles || [];
    var hooks = analysis.hooks || [];
    var actions = analysis.nextActions || [];
    return {
      peers: peers,
      lead: lead,
      score: benchmarkScore(lead),
      title: titles[0] || input.title || "围绕这条作品的核心结论重写标题",
      hook: hooks[0] || lead.hook || "第一句先说结论、冲突或损失，不要自我介绍",
      structure: lead.signature || lead.strength || "按「结论 → 证据 → 一个动作」重排主体",
      close: benchGoalClose(input.goal),
      check: actions[0] || "发布前只改一个变量，并记录 3 秒留存与完播率。"
    };
  }

  function publishKitHtml(kit) {
    var refs = kit.peers
      .map(function (b) {
        return esc(b.name) + (benchmarkScore(b) ? " " + benchmarkScore(b) + " 分" : "");
      })
      .join(" · ");
    return (
      '<div class="rsec bench-publish">' +
      '<div class="rsec-title">BENCH / 高分作者发布包</div>' +
      '<div class="publish-kit">' +
      '<div class="publish-row"><span class="publish-k">标题</span><p>' + esc(kit.title) + "</p></div>" +
      '<div class="publish-row"><span class="publish-k">第一句</span><p>' + esc(kit.hook) + "</p></div>" +
      '<div class="publish-row"><span class="publish-k">主体</span><p>' + esc(kit.structure) + "</p></div>" +
      '<div class="publish-row"><span class="publish-k">收尾</span><p>' + esc(kit.close) + "</p></div>" +
      '<div class="publish-row"><span class="publish-k">发布前</span><p>' + esc(kit.check) + "</p></div>" +
      "</div>" +
      '<p class="bench-learn-note">参考样本：' + refs + "。只抽标题信息顺序与发布结构，表达必须按你的主题重写。</p>" +
      "</div>"
    );
  }

  /* ---------------- 新手营 ---------------- */

  function renderCamp() {
    var done = state.camp || [];
    var pct = Math.round((done.length / CAMP_TASKS.length) * 100);
    $("#campPct").textContent = done.length + " / " + CAMP_TASKS.length;
    $("#campBarFill").style.width = pct + "%";

    $("#campTasks").innerHTML = CAMP_TASKS.map(function (t) {
      var isDone = done.indexOf(t.id) !== -1;
      return (
        '<label class="camp-task' + (isDone ? " done" : "") + '">' +
        '<span class="camp-day">' + esc(t.day) + "</span>" +
        '<div class="camp-body"><strong>' + esc(t.title) + "</strong><p>" + esc(t.desc) + "</p></div>" +
        '<input class="camp-check" type="checkbox" data-camp="' + esc(t.id) + '"' + (isDone ? " checked" : "") + " />" +
        "</label>"
      );
    }).join("");

    $$('#campTasks [data-camp]').forEach(function (cb) {
      cb.addEventListener("change", function () {
        var id = cb.dataset.camp;
        var set = new Set(state.camp || []);
        if (cb.checked) set.add(id);
        else set.delete(id);
        state.camp = Array.from(set);
        save();
        renderCamp();
        if (state.camp.length === CAMP_TASKS.length) toast("7 天跑完了。现在你有基线数据，可以开始第二轮的对比。");
      });
    });
  }

  /* ---------------- 人物蒸馏 ---------------- */

  function findPersona(id) {
    return (
      state.personas.filter(function (p) {
        return p.id === id;
      })[0] || null
    );
  }

  function fillPersonaOptions() {
    var sel = $("#inPersona");
    if (!sel) return;
    var current = sel.value;
    var opts = ['<option value="">默认教练视角</option>'];
    state.personas.forEach(function (p) {
      opts.push(
        '<option value="' + esc(p.id) + '">' + esc(p.name) +
          (p.identity ? " · " + esc(shorten(p.identity, 12)) : "") +
          "</option>"
      );
    });
    sel.innerHTML = opts.join("");
    if (current && state.personas.some(function (p) { return p.id === current; })) {
      sel.value = current;
    }
    var card = $("#personaHint");
    if (card) {
      card.textContent = aiReady()
        ? "AI 已接入。语料越真实，蒸馏出的判断标准越像本人。"
        : "蒸馏需要 AI 接口：点左下「AI 接口配置」填入 Key；没配置也可以先手动创建。";
    }
  }

  function personaAvatar(name) {
    return esc(String(name || "?").trim().slice(0, 1) || "?");
  }

  function personaReviewHtml(pr) {
    var h = '<div class="rsec"><div class="rsec-title">PERSONA / 人物视角</div>';
    h += '<div class="pv-card">';
    h +=
      '<div class="pv-head">' +
      '<div class="pv-avatar">' + personaAvatar(pr.personaName) + "</div>" +
      '<div class="pv-id"><strong>' + esc(pr.personaName) + "</strong><span>" +
      (pr.source === "ai" ? "AI 蒸馏人物 · 第一人称点评" : "标准对照 · 未调用 AI") +
      "</span></div>";
    if (pr.score !== null && pr.score !== undefined) {
      h += '<div class="pv-score">' + Math.round(pr.score) + "<span>/100</span></div>";
    }
    h += "</div>";

    if (pr.speech) h += '<p class="pv-speech">「' + esc(pr.speech) + "」</p>";
    if (pr.verdict) h += '<p class="pv-verdict">' + esc(pr.verdict) + "</p>";
    if (pr.focus) {
      h += '<div class="pv-focus"><b>TA 最在意</b><span>' + esc(pr.focus) + "</span></div>";
    }
    if (pr.changes && pr.changes.length) {
      h +=
        '<div class="pv-changes"><span class="pv-k">TA 会要求你改</span>' +
        pr.changes
          .map(function (c) {
            return '<div class="pv-line">→ ' + esc(c) + "</div>";
          })
          .join("") +
        "</div>";
    }
    if (pr.checks && pr.checks.length) {
      h +=
        '<div class="pv-checks">' +
        pr.checks
          .map(function (c) {
            var st = c.pass === null ? "未匹配" : c.pass ? "过线" : "未过线";
            var cls = c.pass === null ? "flat" : c.pass ? "up" : "down";
            return (
              '<div class="pv-check"><span>' + esc(c.dim) + "</span>" +
              '<span class="delta ' + cls + '">' + st +
              (c.score !== null && c.score !== undefined ? " · " + c.score.toFixed(1) : "") +
              "</span></div>"
            );
          })
          .join("") +
        "</div>";
    }
    if (pr.hitAntiPattern) {
      h += '<div class="pv-warn"><b>撞雷区</b>' + esc(pr.hitAntiPattern) + "</div>";
    }
    h += "</div></div>";
    return h;
  }

  function renderPersona() {
    renderPersonaList();
    var formCard = $("#personaFormCard");
    var resultCard = $("#personaResultCard");

    if (state.uiPersona && state.uiPersona !== "new") {
      var p = findPersona(state.uiPersona);
      if (p) {
        formCard.hidden = true;
        resultCard.hidden = false;
        resultCard.innerHTML = personaCardHtml(p);
        bindPersonaCard(p);
        return;
      }
      state.uiPersona = "new";
    }

    formCard.hidden = false;
    resultCard.hidden = true;
    updateCorpusChip();
    fillPersonaOptions();
  }

  function renderPersonaList() {
    var list = $("#personaList");
    var empty = $("#personaEmpty");
    if (!state.personas.length) {
      list.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    list.innerHTML = state.personas
      .map(function (p) {
        var active = state.uiPersona === p.id;
        return (
          '<div class="persona-item' + (active ? " active" : "") + '" data-pid="' + esc(p.id) + '">' +
          '<div class="pi-av">' + personaAvatar(p.name) + "</div>" +
          '<div class="pi-main"><strong>' + esc(p.name) + "</strong><span>" +
          esc(p.identity || p.niche) + "</span></div>" +
          '<span class="pi-num">' + (p.rubric ? p.rubric.length : 0) + "</span>" +
          "</div>"
        );
      })
      .join("");

    $$("#personaList [data-pid]").forEach(function (el) {
      el.addEventListener("click", function () {
        state.uiPersona = el.dataset.pid;
        state.activePersonaId = el.dataset.pid;
        save();
        renderPersona();
      });
    });
  }

  function personaCardHtml(p) {
    var h = "";
    h +=
      '<div class="persona-head">' +
      '<div class="pv-avatar big">' + personaAvatar(p.name) + "</div>" +
      '<div class="ph-main"><h2>' + esc(p.name) + "</h2><p>" +
      esc(p.identity || "未填写身份") + " · " + esc(p.niche) + " · 语料 " + p.corpusChars + " 字</p></div>" +
      '<button class="linkbtn danger" id="btnDelPersona">删除</button></div>';

    if (p.oneLine) h += '<blockquote class="p-oneline">' + esc(p.oneLine) + "</blockquote>";

    if (p.mentalModels && p.mentalModels.length) {
      h += '<div class="rsec"><div class="rsec-title">MENTAL MODELS / 心智模型</div>';
      p.mentalModels.forEach(function (m, i) {
        h +=
          '<div class="mm"><b>' + String(i + 1).padStart(2, "0") + "</b><div>" +
          "<strong>" + esc(m.name) + "</strong><p>" + esc(m.desc) + "</p>" +
          (m.evidence ? '<em>依据：' + esc(m.evidence) + "</em>" : "") +
          "</div></div>";
      });
      h += "</div>";
    }

    if (p.heuristics && p.heuristics.length) {
      h += '<div class="rsec"><div class="rsec-title">HEURISTICS / 决策启发式</div>';
      p.heuristics.forEach(function (x) {
        h +=
          '<div class="hz"><span class="hz-if">如果</span><span>' + esc(x.if) +
          '</span><span class="hz-then">就</span><span>' + esc(x.then) + "</span></div>";
      });
      h += "</div>";
    }

    if (p.voice && ((p.voice.signature && p.voice.signature.length) || p.voice.rhythm || (p.voice.taboo && p.voice.taboo.length))) {
      h += '<div class="rsec"><div class="rsec-title">VOICE / 语言指纹</div>';
      if (p.voice.signature && p.voice.signature.length) {
        h += '<div class="chips">' +
          p.voice.signature.map(function (s) { return '<span class="tag">' + esc(s) + "</span>"; }).join("") +
          "</div>";
      }
      if (p.voice.rhythm) h += '<p class="voice-line">节奏：' + esc(p.voice.rhythm) + "</p>";
      if (p.voice.taboo && p.voice.taboo.length) {
        h += '<p class="voice-line">绝不说：' + esc(p.voice.taboo.join("、")) + "</p>";
      }
      h += "</div>";
    }

    if ((p.values && p.values.length) || (p.antiPatterns && p.antiPatterns.length)) {
      h += '<div class="rsec pv-two">';
      h += "<div><div class=\"rsec-title\">VALUES / 坚持</div>" +
        (p.values || []).map(function (v) { return '<div class="strength"><i></i><span>' + esc(v) + "</span></div>"; }).join("") +
        "</div>";
      h += "<div><div class=\"rsec-title\">ANTI / 反感</div>" +
        (p.antiPatterns || []).map(function (v) { return '<div class="strength anti"><i></i><span>' + esc(v) + "</span></div>"; }).join("") +
        "</div>";
      h += "</div>";
    }

    if (p.rubric && p.rubric.length) {
      h += '<div class="rsec"><div class="rsec-title">RUBRIC / 评审标准</div><div class="rubric">';
      p.rubric.forEach(function (r) {
        h +=
          '<div class="rb-row"><span class="rb-dim">' + esc(r.dim) + "</span>" +
          '<span class="rb-w">' + Math.round(r.weight * 100) + "%</span>" +
          '<span class="rb-std">' + esc(r.standard || "—") + "</span></div>";
      });
      h += "</div></div>";
    }

    h +=
      '<div class="report-foot" style="margin-top:18px">' +
      '<button class="btn primary" id="btnUsePersona">用这个视角诊断一条作品</button>' +
      '<button class="btn quiet" id="btnCopyPersona">复制人物卡</button></div>';
    h +=
      '<p class="report-src">' +
      (p.source === "ai" ? "AI 蒸馏" : p.source === "sample" ? "示例数据" : "手动创建") +
      " · 置信度 " + esc(p.confidence || "mid") + " · 蒸馏于 " + fmtDate(p.createdAt) + "</p>";
    return h;
  }

  function bindPersonaCard(p) {
    $("#btnDelPersona").addEventListener("click", function () {
      if (!confirm("删除「" + p.name + "」这张人物卡？")) return;
      state.personas = state.personas.filter(function (x) {
        return x.id !== p.id;
      });
      if (state.activePersonaId === p.id) state.activePersonaId = null;
      state.uiPersona = "new";
      $("#pName").value = "";
      $("#pIdentity").value = "";
      $("#pCorpus").value = "";
      save();
      renderPersona();
      fillPersonaOptions();
      toast("已删除");
    });
    $("#btnUsePersona").addEventListener("click", function () {
      switchView("diagnose");
      fillPersonaOptions();
      $("#inPersona").value = p.id;
      $("#inScript").focus();
      toast("已选择「" + p.name + "」视角，粘贴文案后开始诊断");
    });
    $("#btnCopyPersona").addEventListener("click", function () {
      fallbackCopy(Engine.personaToText(p));
    });
  }

  function setDistillLoading(on) {
    var btn = $("#btnDistill");
    btn.disabled = on;
    btn.classList.toggle("loading", on);
    btn.querySelector(".btn-label").textContent = on ? "蒸馏中" : "开始蒸馏";
  }

  function updateCorpusChip() {
    var n = $("#pCorpus").value.replace(/\s/g, "").length;
    $("#corpusChip").textContent = n + " 字";
  }

  async function runDistill() {
    var name = $("#pName").value.trim();
    var corpus = $("#pCorpus").value.trim();
    if (!name) {
      toast("先填人物名称", "err");
      $("#pName").focus();
      return;
    }
    if (corpus.replace(/\s/g, "").length < 200) {
      toast("语料太少，至少 200 字，建议 5 条以上、800 字以上", "err");
      $("#pCorpus").focus();
      return;
    }
    if (!aiReady()) {
      toast("蒸馏需要 AI 接口：先在左下配置 Key，或用「手动创建」", "err");
      return;
    }

    setDistillLoading(true);
    var card = $("#personaResultCard");
    $("#personaFormCard").hidden = true;
    card.hidden = false;
    card.innerHTML =
      '<div class="distill-loading">' +
      '<div class="skel" style="height:16px;width:42%;margin-bottom:18px"></div>' +
      '<div class="skel" style="height:10px;margin-bottom:10px"></div>' +
      '<div class="skel" style="height:10px;width:82%;margin-bottom:10px"></div>' +
      '<div class="skel" style="height:10px;width:66%;margin-bottom:10px"></div>' +
      '<div class="skel" style="height:10px;width:74%"></div>' +
      '<p class="report-src" style="margin-top:20px">正在切片语料 → 提炼观点 → 归纳心智模型 → 合成人物卡…</p></div>';

    var meta = {
      id: uid("persona"),
      name: name,
      identity: $("#pIdentity").value.trim(),
      niche: $("#pNiche").value,
      corpus: corpus,
      createdAt: Date.now()
    };

    try {
      var persona = await Engine.distillPersona(meta, state.settings, $("#pDepth").value);
      state.personas.unshift(persona);
      state.activePersonaId = persona.id;
      state.uiPersona = persona.id;
      save();
      renderPersona();
      fillPersonaOptions();
      toast("蒸馏完成，人物卡已存入本地");
    } catch (e) {
      card.hidden = true;
      $("#personaFormCard").hidden = false;
      toast("蒸馏失败：" + (e && e.message ? e.message : "未知错误"), "err");
    } finally {
      setDistillLoading(false);
    }
  }

  /* ----- 手动创建人物卡（无 AI 时的降级） ----- */

  function openManualPersona() {
    $("#mpName").value = $("#pName").value.trim();
    $("#mpIdentity").value = $("#pIdentity").value.trim();
    $("#mpModels").value = "";
    $("#mpValues").value = "";
    $("#mpAnti").value = "";
    $("#mpVoice").value = "";
    $("#personaManualModal").hidden = false;
  }

  function closeManualPersona() {
    $("#personaManualModal").hidden = true;
  }

  function lineList(v) {
    return String(v || "")
      .split(/\n+/)
      .map(function (s) {
        return s.replace(/^[\s\-·•\d.、]+/, "").trim();
      })
      .filter(Boolean);
  }

  function saveManualPersona() {
    var name = $("#mpName").value.trim();
    if (!name) {
      toast("先填人物名称", "err");
      $("#mpName").focus();
      return;
    }
    var models = lineList($("#mpModels").value).map(function (s) {
      var parts = s.split(/[｜|:：]/);
      return { name: (parts[0] || "").trim(), desc: (parts[1] || "").trim(), evidence: "" };
    }).filter(function (m) {
      return m.name;
    });

    var dims = Engine.DIMS.map(function (d) {
      return { dim: d.name, weight: Math.round((1 / Engine.DIMS.length) * 100) / 100, standard: "" };
    });

    var persona = {
      id: uid("persona"),
      name: name,
      identity: $("#mpIdentity").value.trim(),
      niche: $("#pNiche").value,
      corpusChars: $("#pCorpus").value.replace(/\s/g, "").length,
      corpusCount: 0,
      oneLine: "",
      mentalModels: models,
      heuristics: [],
      voice: { signature: lineList($("#mpVoice").value), rhythm: "", taboo: [] },
      values: lineList($("#mpValues").value),
      antiPatterns: lineList($("#mpAnti").value),
      rubric: dims,
      confidence: "low",
      source: "manual",
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    state.personas.unshift(persona);
    state.activePersonaId = persona.id;
    state.uiPersona = persona.id;
    save();
    closeManualPersona();
    renderPersona();
    fillPersonaOptions();
    toast("人物卡已创建（手动版，评审标准为默认六维）");
  }



  function openSettings() {
    var s = state.settings;
    $("#setProvider").value = s.provider || "custom";
    $("#setBaseUrl").value = s.baseUrl || "";
    $("#setModel").value = s.model || "";
    $("#setKey").value = s.apiKey || "";
    if ($("#setAsrModel")) $("#setAsrModel").value = s.asrModel || "";
    if ($("#setVisionModel")) $("#setVisionModel").value = s.visionModel || "";
    $("#setPersist").checked = s.persistKey !== false;
    $("#testStatus").textContent = "";
    $("#testStatus").className = "modal-status";
    $("#settingsModal").hidden = false;
  }

  function closeSettings() {
    $("#settingsModal").hidden = true;
  }

  function readSettingsForm() {
    return {
      provider: $("#setProvider").value,
      baseUrl: $("#setBaseUrl").value.trim(),
      model: $("#setModel").value.trim(),
      apiKey: $("#setKey").value.trim(),
      asrModel: $("#setAsrModel") ? $("#setAsrModel").value.trim() : "",
      visionModel: $("#setVisionModel") ? $("#setVisionModel").value.trim() : "",
      persistKey: $("#setPersist").checked
    };
  }

  function saveSettings() {
    var s = readSettingsForm();
    if (s.apiKey && (!s.baseUrl || !s.model)) {
      toast("填了 Key 就要同时填 Base URL 和模型名", "err");
      return;
    }
    if (s.baseUrl && !/^https?:\/\//i.test(s.baseUrl)) {
      toast("Base URL 要以 http:// 或 https:// 开头", "err");
      return;
    }
    state.settings = s;
    save();
    renderStatus();
    closeSettings();
    toast(s.apiKey ? "已切到 AI 模式" : "已保存，当前为本地评分模式");
  }

  async function testAI() {
    var s = readSettingsForm();
    var status = $("#testStatus");
    if (!s.apiKey || !s.baseUrl || !s.model) {
      status.textContent = "三项都要填：Base URL、模型、Key。";
      status.className = "modal-status err";
      return;
    }
    status.textContent = "正在连接…";
    status.className = "modal-status";
    $("#btnTestAI").disabled = true;
    try {
      await Engine.testConnection(s);
      status.textContent = "连接成功，保存后即可启用 AI 分析。";
      status.className = "modal-status ok";
    } catch (e) {
      status.textContent =
        "失败：" + (e && e.message ? e.message : "未知错误") +
        "（若为跨域错误，请改用支持浏览器直连的服务商）";
      status.className = "modal-status err";
    } finally {
      $("#btnTestAI").disabled = false;
    }
  }

  /* ---------------- 备份 ---------------- */

  function exportData() {
    var data = JSON.parse(JSON.stringify(state));
    data.settings.apiKey = "";
    data.exportedAt = new Date().toISOString();
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "doucoach-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
    }, 2000);
    toast("已导出。文件里不含 API Key。");
  }

  function importData(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.works)) throw new Error("格式不对");
        if (!confirm("导入会覆盖当前作品、人物卡、对标库和训练进度，继续？")) return;
        var imported = defaultState();
        imported.works = parsed.works;
        imported.benchmarks = Array.isArray(parsed.benchmarks) ? parsed.benchmarks : [];
        imported.personas = Array.isArray(parsed.personas) ? parsed.personas : [];
        imported.camp = Array.isArray(parsed.camp) ? parsed.camp : [];
        imported.lastReport = parsed.lastReport || null;
        imported.activeWorkId = parsed.activeWorkId || null;
        imported.activePersonaId = parsed.activePersonaId || null;
        imported.uiPersona = parsed.uiPersona || "new";
        imported.settings = Object.assign(imported.settings, state.settings);
        state = imported;
        save();
        bootUI();
        toast("导入完成");
      } catch (e) {
        toast("导入失败：文件不是 DouCoach 备份", "err");
      }
    };
    reader.readAsText(file);
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindEvents() {
    $$(".nav-item").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchView(btn.dataset.view);
      });
    });

    $("#inScript").addEventListener("input", updateCharCount);

    var zone = $("#videoZone");
    var fileInput = $("#videoFile");
    zone.addEventListener("click", function (e) {
      if (e.target === fileInput) return;
      fileInput.click();
    });
    zone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    ["dragenter", "dragover"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault();
        zone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault();
        zone.classList.remove("dragover");
      });
    });
    zone.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleVideoFile(f);
    });
    fileInput.addEventListener("change", function () {
      if (this.files && this.files[0]) {
        handleVideoFile(this.files[0]);
        this.value = "";
      }
    });
    $("#btnRetranscribe").addEventListener("click", runTranscribe);
    $("#btnClearVideo").addEventListener("click", clearVideo);

    $("#btnAnalyze").addEventListener("click", function () {
      runAnalysis(false);
    });

    $("#btnSample").addEventListener("click", function () {
      fillForm(SAMPLE);
      toast("示例已载入，直接点「开始诊断」");
    });

    $("#btnQuickNew").addEventListener("click", clearForm);

    $("#btnSettings").addEventListener("click", openSettings);
    $("#btnSaveSettings").addEventListener("click", saveSettings);
    $("#btnTestAI").addEventListener("click", testAI);

    $("#setProvider").addEventListener("change", function () {
      var p = PROVIDERS[this.value];
      if (p) {
        $("#setBaseUrl").value = p.baseUrl;
        $("#setModel").value = p.model;
      }
    });

    $$("[data-close]").forEach(function (el) {
      el.addEventListener("click", closeSettings);
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        if (!$("#settingsModal").hidden) closeSettings();
        if (!$("#personaManualModal").hidden) closeManualPersona();
        if (!$("#shareModal").hidden) closeSharePreview();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        if (state.view === "diagnose") runAnalysis(false);
      }
    });

    $("#trackList").addEventListener("click", function (e) {
      var item = e.target.closest(".work-item");
      if (!item) return;
      state.activeWorkId = item.dataset.id;
      save();
      renderTrack();
    });

    $("#btnAddBench").addEventListener("click", addBenchmark);

    $("#btnClearBench").addEventListener("click", function () {
      if (!state.benchmarks.length) return;
      if (!confirm("清空全部对标作者？")) return;
      state.benchmarks = [];
      save();
      renderBench();
      toast("对标库已清空");
    });

    $("#btnNewPersona").addEventListener("click", function () {
      state.uiPersona = "new";
      save();
      renderPersona();
    });
    $("#pCorpus").addEventListener("input", updateCorpusChip);
    $("#btnDistill").addEventListener("click", runDistill);
    $("#btnManualPersona").addEventListener("click", openManualPersona);
    $("#btnSaveManual").addEventListener("click", saveManualPersona);
    $$("[data-mclose]").forEach(function (el) {
      el.addEventListener("click", closeManualPersona);
    });
    $$("[data-sclose]").forEach(function (el) {
      el.addEventListener("click", closeSharePreview);
    });

    $("#btnExport").addEventListener("click", exportData);

    $("#btnImport").addEventListener("click", function () {
      $("#fileImport").click();
    });

    $("#fileImport").addEventListener("change", function () {
      if (this.files && this.files[0]) {
        importData(this.files[0]);
        this.value = "";
      }
    });
  }

  /* ---------------- 启动 ---------------- */

  function bootUI() {
    renderStatus();
    $("#reportBody").hidden = true;
    $("#reportBody").innerHTML = "";

    if (state.lastReport && state.lastReport.input) {
      fillForm(state.lastReport.input);
      renderReport(state.lastReport);
    } else {
      fillForm({ niche: "知识口播", goal: "涨粉", stats: {} });
    }

    switchView(state.view || "diagnose", { silent: true });
    renderCamp();
    renderBench();
    renderTrack();
  }

  function seedBenchmarks() {
    return [
      {
        id: uid("b"),
        name: "阿May拆解室",
        niche: "知识口播",
        fans: "8.6w",
        score: 86,
        title: "别再瞎剪了：前 3 秒没留住人，问题其实在这里",
        signature: "反常识结论 + 3 个对比镜头 + 一句呛人的收尾，时长稳定在 35 秒。",
        hook: "先否定观众的默认做法",
        strength: "节奏剪辑和结论前置",
        play: 86000,
        finish: 38,
        at: Date.now()
      },
      {
        id: uid("b"),
        name: "老周讲职场",
        niche: "知识口播",
        fans: "12.4w",
        score: 82,
        title: "为什么你越努力做视频，反而越没有人看？",
        signature: "用一个真实案例讲完一个观点，全程白板手写，最后留一个问题。",
        hook: "直接甩结果，再倒叙原因",
        strength: "选题贴近痛点",
        play: 46000,
        finish: 31,
        at: Date.now()
      }
    ];
  }

  function buildSamplePersona() {
    return {
      id: uid("persona"),
      name: "老周",
      identity: "知识赛道操盘手 · 8 年编导",
      niche: "知识口播",
      corpusChars: 3260,
      corpusCount: 6,
      oneLine: "我做内容只认一个标准：前 3 秒不狠，后面全废。",
      mentalModels: [
        { name: "前 3 秒定生死", desc: "观众不是被内容说服的，是被开场拦住的。开场没给出留下来的理由，内容再好也没人看到。", evidence: "「别再瞎剪了」这类否定式开场，比「大家好」留存高一截" },
        { name: "一条只讲一个点", desc: "想讲三个点，等于一个都记不住。每条视频只服务一个结论，其余全删。", evidence: "拆 8 条爆款，中段都在反复强化同一个结论" },
        { name: "先给损失再给方法", desc: "人怕失去大于想得到。先说你会亏什么，再讲怎么避免，转化率高得多。", evidence: "「你可能一直在做错」比「教你三个方法」点击更高" },
        { name: "一次只改一个变量", desc: "一次改五个地方，数据变了也不知道为什么。这是全部方法论。", evidence: "「这版只换了开头第一句」" }
      ],
      heuristics: [
        { if: "开头还在自我介绍", then: "整段删掉，把结论提到第一个字" },
        { if: "中段超过 15 秒没有新结论", then: "切一刀，补一个小结" },
        { if: "结尾只是总结", then: "换成一个低门槛提问" },
        { if: "这条数据不好", then: "先看 3 秒留存，再决定改开头还是改长度" }
      ],
      voice: {
        signature: ["说白了", "记住一句话", "别不信"],
        rhythm: "短句为主，语速偏快，一句话一个意思，几乎不用形容词。",
        taboo: ["大家好我是", "干货满满", "点赞关注"]
      },
      values: ["只讲自己验证过的方法", "宁可短，不要凑时长", "数据说话，不追热点"],
      antiPatterns: ["自我介绍式开场", "堆关键词的标题", "一条视频讲五个点"],
      rubric: [
        { dim: "开场钩子", weight: 0.3, standard: "前 3 秒必须出现数字、冲突或损失感，否则不及格" },
        { dim: "信息密度", weight: 0.2, standard: "每 10 秒至少一个可验证的具体信息" },
        { dim: "结构节奏", weight: 0.2, standard: "钩子—给货—收尾清晰，中段不掉人" },
        { dim: "互动引导", weight: 0.15, standard: "结尾有一个低门槛、具体的动作指令" },
        { dim: "人设辨识度", weight: 0.15, standard: "不看名字能听出是他，有固定句式" }
      ],
      confidence: "high",
      source: "sample",
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  }

  async function runDemo(mode) {
    if (mode === "persona-review") {
      if (!state.personas.length) {
        var sp = buildSamplePersona();
        state.personas.unshift(sp);
        state.activePersonaId = sp.id;
        state.uiPersona = sp.id;
        save();
      }
      switchView("diagnose", { silent: true });
      fillPersonaOptions();
      fillForm(Object.assign({}, SAMPLE, { personaId: state.personas[0].id }));
      await runAnalysis(true);
      return;
    }

    if (mode === "persona") {
      if (!state.personas.length) {
        var p = buildSamplePersona();
        state.personas.unshift(p);
        state.activePersonaId = p.id;
        state.uiPersona = p.id;
        save();
      }
      switchView("persona", { silent: true });
      renderPersona();
      return;
    }

    fillForm(SAMPLE);
    await runAnalysis(true);
    if (mode === "track") {
      addReportToTrack();
    } else if (mode === "bench") {
      if (!state.benchmarks.length) {
        state.benchmarks = seedBenchmarks();
        save();
        renderBench();
      }
      switchView("bench", { silent: true });
    } else if (mode === "camp") {
      switchView("camp", { silent: true });
    }
  }

  function init() {
    state = loadState();
    bindEvents();
    bootUI();

    var demo = null;
    try {
      demo = new URLSearchParams(location.search).get("demo");
    } catch (e) {}

    if (demo) {
      runDemo(demo);
      return;
    }

    if (!state.works.length && !state.benchmarks.length) {
      setTimeout(function () {
        toast("第一次用？点「载入示例」看一份完整报告，再换成你自己的。");
      }, 700);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
