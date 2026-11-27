/* ============================================================
   DouCoach · 分析引擎
   - 本地规则评分（无 Key 也能用）
   - OpenAI 兼容接口调用 + 结果归一化
   ============================================================ */

(function (global) {
  "use strict";

  const DIMS = [
    { key: "hook", name: "开场钩子", weight: 0.26 },
    { key: "density", name: "信息密度", weight: 0.18 },
    { key: "emotion", name: "情绪张力", weight: 0.14 },
    { key: "rhythm", name: "结构节奏", weight: 0.18 },
    { key: "interact", name: "互动引导", weight: 0.12 },
    { key: "persona", name: "人设辨识度", weight: 0.12 }
  ];

  const STOP = new Set(
    ("的 了 是 我 你 他 她 它 们 这 那 就 都 也 在 有 和 不 一个 然后 所以 因为 但是 " +
      "可以 这个 那个 什么 怎么 时候 自己 我们 你们 他们 还是 已经 如果 这样 那样 真的 " +
      "一下 一些 很多 非常 就是 不是 没有 知道 觉得 其实 大家 里面 出来 起来 东西 事情 " +
      "第一 第二 第三 一条 两条 三条 视频 内容 抖音").split(/\s+/)
  );

  const NICHE_TAGS = {
    知识口播: ["#知识分享", "#自媒体干货", "#涨知识"],
    美妆护肤: ["#护肤分享", "#化妆技巧", "#变美日记"],
    美食探店: ["#美食探店", "#吃货日常", "#做饭教程"],
    剧情搞笑: ["#搞笑日常", "#剧情演绎", "#段子"],
    穿搭时尚: ["#穿搭分享", "#每日穿搭", "#时尚"],
    母婴育儿: ["#育儿经验", "#宝妈日常", "#亲子"],
    健身运动: ["#健身打卡", "#减脂塑形", "#运动日常"],
    数码测评: ["#数码测评", "#科技数码", "#好物分享"],
    生活vlog: ["#记录生活", "#vlog日常", "#生活碎片"],
    职场成长: ["#职场干货", "#个人成长", "#打工人"],
    其他: ["#日常分享", "#创作者", "#新手做抖音"]
  };

  const VIRTUAL_CHARS =
    /[的了是在和就也都我你他她它们个把被让给对从到要会能可很太更最没别再又还只才已将着过得地吗呢吧啊呀哦嗯之与及或但而如若因所为以于]/;
  const GENERIC_WORDS = new Set([
    "问题", "内容", "东西", "事情", "时候", "地方", "方面", "情况", "视频", "大家",
    "自己", "感觉", "一定", "知道", "觉得", "其实", "现在", "今天", "然后", "所以",
    "因为", "但是", "如果", "已经", "就是", "不是", "这个", "那个", "什么", "怎么",
    "一样", "这样", "那样", "起来", "出来", "一个", "两个", "三个"
  ]);
  const NOUN_SUFFIX =
    "率法式感力区类品术点步招条者家师客量度期价费单表图案例题课赛场景店餐妆肤衣搭饭菜肉蛋奶茶酒馆房车球鞋包裙裤衫帽镜盘杯锅牌";
  const BAD_END = "差好坏多少大小高低快慢新旧难易强弱真假聊说讲看做弄搞想去来走跑买吃玩";
  const BAD_START = "聊说讲看做弄搞想去来拿给让把被对从到和跟与";

  const CTA = /(评论区|点赞|关注|收藏|转发|双击|留言|告诉我|扣个?[0-9一二三]|打在评论区|你们觉得|你选哪)/;
  const SELF_INTRO = /^(大家好|哈喽|hello|hi|我是|欢迎来到|今天给大家)/i;
  const LOSS = /(别|不要|千万别|亏|坑|错|后悔|毁|白费|血亏|划走|浪费)/;
  const BENEFIT = /(教你|方法|秘诀|搞定|学会|避免|技巧|免费|省|赚|涨|提升|解决)/;
  const CONTRA = /(其实|真相|反而|根本不是|恰恰|颠覆|错了|别信|不一定|未必)/;

  /* ---------------- 小工具 ---------------- */

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function toNum(v, fallback) {
    const n = parseFloat(v);
    return isFinite(n) ? n : fallback === undefined ? 0 : fallback;
  }

  function splitSentences(text) {
    return String(text || "")
      .split(/[。！？!?\n]+/)
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
  }

  function firstSentence(text) {
    const t = String(text || "").trim();
    const m = t.match(/^[\s\S]*?(?=[。！？!?\n]|$)/);
    return (m ? m[0] : "").trim();
  }

  function countRe(text, re) {
    const m = String(text || "").match(re);
    return m ? m.length : 0;
  }

  function countWord(text, word) {
    let n = 0;
    let i = 0;
    const t = String(text || "");
    while ((i = t.indexOf(word, i)) !== -1) {
      n++;
      i += word.length;
    }
    return n;
  }

  function isKernelWord(w) {
    if (w.length < 2 || w.length > 4) return false;
    if (!/^[\u4e00-\u9fa5]+$/.test(w)) return false;
    if (/(.)\1/.test(w)) return false;
    if (GENERIC_WORDS.has(w)) return false;
    if (VIRTUAL_CHARS.test(w)) return false;
    if (BAD_END.indexOf(w.charAt(w.length - 1)) !== -1) return false;
    if (BAD_START.indexOf(w.charAt(0)) !== -1) return false;
    return true;
  }

  function wordsOverlap(a, b) {
    if (a.indexOf(b) !== -1 || b.indexOf(a) !== -1) return true;
    for (let i = 0; i + 2 <= a.length; i++) {
      if (b.indexOf(a.substr(i, 2)) !== -1) return true;
    }
    return false;
  }

  function extractKeywords(text, title, limit) {
    const counts = Object.create(null);

    function collect(src, weight) {
      const cleaned = String(src || "")
        .replace(/[^\u4e00-\u9fa5]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned) return;
      cleaned.split(" ").forEach(function (chunk) {
        const maxLen = Math.min(4, chunk.length);
        for (let len = 2; len <= maxLen; len++) {
          for (let i = 0; i + len <= chunk.length; i++) {
            const w = chunk.substr(i, len);
            if (!isKernelWord(w)) continue;
            const wgt = len === 2 ? 1 : len === 3 ? 1.15 : 0.85;
            counts[w] = (counts[w] || 0) + weight * wgt;
          }
        }
      });
    }

    collect(text, 1);
    collect(title, 3);
    if (!Object.keys(counts).length) return [];

    function weightOf(w) {
      let s = counts[w];
      const last = w.charAt(w.length - 1);
      if (NOUN_SUFFIX.indexOf(last) !== -1) s += 2;
      if (title && title.indexOf(w) !== -1) s += 1.2;
      return s;
    }

    const ranked = Object.keys(counts).sort(function (a, b) {
      return weightOf(b) - weightOf(a);
    });

    const picked = [];
    for (let i = 0; i < ranked.length && picked.length < (limit || 3); i++) {
      const w = ranked[i];
      if (weightOf(w) < 0.8) continue;
      let dup = false;
      for (let j = 0; j < picked.length; j++) {
        if (wordsOverlap(picked[j], w)) {
          dup = true;
          break;
        }
      }
      if (!dup) picked.push(w);
    }
    return picked;
  }

  /* ---------------- 本地规则评分 ---------------- */

  function localAnalyze(input) {
    const script = String(input.script || "").trim();
    const title = String(input.title || "").trim();
    const niche = input.niche || "其他";
    const goal = input.goal || "涨粉";
    const duration = toNum(input.duration, 0);
    const stats = input.stats || {};
    const first = firstSentence(script) || title;
    const sentences = splitSentences(script);
    const sentenceCount = Math.max(sentences.length, 1);
    const avgLen = script.replace(/\s/g, "").length / sentenceCount;
    const keywords = extractKeywords(script, title, 3);
    const kw = keywords[0] || (niche && niche !== "其他" ? niche : "这条内容");

    const numCount = countRe(script, /\d+(?:\.\d+)?/g);
    const shortSentences = sentences.filter(function (s) {
      return s.replace(/\s/g, "").length <= 12;
    }).length;

    /* ---- 开场钩子 ---- */
    let hook = 4.4;
    const hookHits = [];
    if (/^(别|不要|千万|千万别)/.test(first)) {
      hook += 0.3;
      hookHits.push("否定指令");
    }
    if (/\d/.test(first)) {
      hook += 1.5;
      hookHits.push("具体数字");
    }
    if (/[？?]|为什么|怎么|到底|是不是|哪一/.test(first)) {
      hook += 1.2;
      hookHits.push("提问缺口");
    }
    if (LOSS.test(first)) {
      hook += 1.5;
      hookHits.push("损失感");
    }
    if (BENEFIT.test(first)) {
      hook += 0.9;
      hookHits.push("收益承诺");
    }
    if (CONTRA.test(first)) {
      hook += 1.3;
      hookHits.push("反常识");
    }
    if (SELF_INTRO.test(first)) {
      hook -= 2.6;
    }
    if (first.replace(/\s/g, "").length < 6 && !hookHits.length) hook -= 0.7;
    if (first.replace(/\s/g, "").length > 34) hook -= 1.3;
    hook = round1(clamp(hook, 1, 10));

    let hookReason;
    if (SELF_INTRO.test(first)) {
      hookReason = "开头是自我介绍，观众在这一句就已经决定划走，没有给到继续看的理由。";
    } else if (hook >= 8) {
      hookReason = "开头有" + (hookHits.slice(0, 2).join("、") || "明确信息点") + "，能在 3 秒内把人钉住。";
    } else if (hook >= 6) {
      hookReason = "开头有" + (hookHits.slice(0, 2).join("、") || "一点信息") + "，但结论出现得太晚，钩子力度只算中等。";
    } else {
      hookReason = "开头更像铺垫而不是钩子，没有数字、冲突或损失感，前三秒留不住人。";
    }

    /* ---- 信息密度 ---- */
    let density = 3.8;
    density += Math.min(numCount * 0.5, 2.2);
    if (avgLen <= 16) density += 1.3;
    else if (avgLen <= 26) density += 0.9;
    else if (avgLen > 40) density -= 1.2;
    if (/(第一|第二|第三|首先|其次|因为|所以|换句话说|本质上)/.test(script)) density += 1;
    if (/(比如|举个例子|我试过|我朋友|客户|那天|有个粉丝)/.test(script)) density += 0.9;
    if (/(大家都知道|众所周知|其实很简单|非常重要|很有用|不言而喻)/.test(script)) density -= 0.9;
    if (numCount >= 3) density += 0.4;
    density = round1(clamp(density, 1, 10));

    const densityReason =
      numCount >= 3
        ? "有 " + numCount + " 处具体数字，信息可被验证，密度够。"
        : numCount >= 1
        ? "只有 " + numCount + " 处数字，观点偏多、证据偏少，听完记不住一个点。"
        : "通篇没有数字和具体例子，全是判断句，观众无法验证你在说什么。";

    /* ---- 情绪张力 ---- */
    const emoHits = countRe(
      script,
      /(真的太|竟然|居然|离谱|崩溃|扎心|破防|绝了|气死|后悔|真香|惊了|无语|没想到|笑死|窒息|划走|白干|狠|吃亏|肉疼)/g
    );
    let emotion = 3.6 + Math.min(emoHits * 0.9, 3.2);
    if (/[！!]/.test(script)) emotion += 0.5;
    if (/(你以为|你是不是|你有没有|你有没有发现)/.test(script)) emotion += 0.8;
    if (emoHits === 0 && !/[！!？?]/.test(script)) emotion -= 0.9;
    if (/(我觉得|个人认为|应该是|可能吧)/.test(script)) emotion -= 0.5;
    emotion = round1(clamp(emotion, 1, 10));

    const emotionReason =
      emoHits >= 3
        ? "情绪词出现了 " + emoHits + " 次，有起伏，观众容易被带着走。"
        : emoHits >= 1
        ? "有一点情绪词，但整体还是陈述语气，缺少一个能让人想转发的瞬间。"
        : "全篇是平铺直叙的说明文语气，没有冲突、反转或具体情绪，观众很难有反应。";

    /* ---- 结构节奏 ---- */
    let rhythm = 4.2;
    const shortRatio = shortSentences / sentenceCount;
    if (shortRatio > 0.55) rhythm += 1.6;
    else if (shortRatio > 0.32) rhythm += 0.9;
    if (/(首先|然后|接着|最后|第一步|第二步)/.test(script)) rhythm += 0.7;
    const paragraphs = String(script).split(/\n+/).filter(function (p) {
      return p.trim();
    }).length;
    if (paragraphs >= 3) rhythm += 0.5;
    let pacNote = "";
    if (duration > 0) {
      const ratio = script.replace(/\s/g, "").length / (duration * 4.4);
      if (ratio >= 0.7 && ratio <= 1.4) {
        rhythm += 1.1;
        pacNote = "文案字数和 " + duration + " 秒时长匹配，念出来不会赶或空。";
      } else if (ratio > 1.6) {
        rhythm -= 1.2;
        pacNote = "文案对 " + duration + " 秒来说太满，语速会被迫加快，观众跟不上。";
      } else if (ratio < 0.5) {
        rhythm -= 0.4;
        pacNote = "文案对 " + duration + " 秒来说偏少，中间容易出现空镜和冷场。";
      }
    }
    if (CTA.test(script)) rhythm += 0.5;
    if (input.video && input.video.shotDensity) {
      if (input.video.shotDensity >= 14) rhythm += 0.7;
      else if (input.video.shotDensity < 4) rhythm -= 0.5;
    }
    rhythm = round1(clamp(rhythm, 1, 10));

    const rhythmReason =
      pacNote ||
      (shortRatio > 0.5
        ? "短句比例高，念起来有节奏，适合口播。"
        : "句子偏长、段落偏少，中段容易掉人，需要切出 8–10 秒一个小结论。");

    /* ---- 互动引导 ---- */
    let interact = 2.6;
    if (CTA.test(script)) interact += 2.6;
    const askCount = countRe(script, /[？?]/g);
    interact += Math.min(askCount * 0.6, 1.6);
    if (/(你|你们)/.test(script)) interact += 0.7;
    if (/(收藏|转发给|@|艾特)/.test(script)) interact += 0.5;
    if (/(记得点赞|求关注|点个赞吧)/.test(script)) interact -= 0.3;
    interact = round1(clamp(interact, 1, 10));

    const interactReason = CTA.test(script)
      ? "结尾有明确的动作指令，观众知道下一步该干什么。"
      : "全篇没有一句引导，看完的人不知道要评论什么、收藏什么，互动只能靠运气。";

    /* ---- 人设辨识度 ---- */
    const meCount = countWord(script, "我");
    let persona = 3.4;
    persona += Math.min(meCount * 0.35, 1.5);
    if (/(我做|我干了|我拿|我测|我拆|我试|我对比|我拍了|作为|从业|年了|带了|陪跑|操盘)/.test(script)) {
      persona += 1.4;
    }
    if (/(记住|说白了|本质|一句话|我常说|我的原则)/.test(script)) persona += 1;
    if (meCount === 0) persona -= 1.2;
    persona = round1(clamp(persona, 1, 10));

    const personaReason =
      meCount === 0
        ? "通篇没有“我”，看不出是谁在讲，观众记不住你这个人。"
        : persona >= 7
        ? "有“我”的视角和经验声明，人格是立住的，重复出现会形成记忆点。"
        : "有第一人称，但没有身份标签或固定口头禅，换个人讲也成立。";

    const dims = [
      { key: "hook", name: "开场钩子", score: hook, reason: hookReason },
      { key: "density", name: "信息密度", score: density, reason: densityReason },
      { key: "emotion", name: "情绪张力", score: emotion, reason: emotionReason },
      { key: "rhythm", name: "结构节奏", score: rhythm, reason: rhythmReason },
      { key: "interact", name: "互动引导", score: interact, reason: interactReason },
      { key: "persona", name: "人设辨识度", score: persona, reason: personaReason }
    ];

    const total = Math.round(
      dims.reduce(function (sum, d) {
        const meta = DIMS.find(function (m) {
          return m.key === d.key;
        });
        return sum + d.score * meta.weight;
      }, 0) * 10
    );

    const sorted = dims.slice().sort(function (a, b) {
      return a.score - b.score;
    });
    const weakest = sorted[0];
    const strongest = sorted[sorted.length - 1];

    let verdict;
    if (total >= 80) {
      verdict = "结构已经跑通，接下来别再加花样，把有效的钩子固定成模板反复用。";
    } else if (total >= 65) {
      verdict = "骨架没问题，卡在留存的某一环，改对 1–2 个地方就能上一个量级。";
    } else if (total >= 50) {
      verdict = "选题有料，但前 3 秒没把价值亮出来，观众等不到你的重点。";
    } else {
      verdict = "现在最该补的不是拍摄，是开场：第一句没给出继续看的理由。";
    }
    verdict += " 最大短板是「" + weakest.name + "」。";

    const hooks = buildHooks(kw, numCount);
    const titles = buildTitles(kw, numCount);
    const tags = buildTags(niche, keywords);
    const retention = buildRetention(dims, duration);
    const strengths = buildStrengths(dims);
    const issues = buildIssues(dims, first, hooks, stats);
    const nextActions = buildActions(issues, goal);

    return {
      total: total,
      verdict: verdict,
      dims: dims,
      strengths: strengths,
      issues: issues,
      hooks: hooks,
      titles: titles,
      tags: tags,
      retention: retention,
      nextActions: nextActions,
      source: "rule",
      confidence:
        script.replace(/\s/g, "").length < 40
          ? "low"
          : script.replace(/\s/g, "").length < 120
          ? "mid"
          : "high",
      weakKey: weakest.key,
      strongKey: strongest.key
    };
  }

  /* ---------------- 文案生成 ---------------- */

  function buildHooks(kw, numCount) {
    const n = numCount > 0 ? Math.max(numCount, 3) : 3;
    return [
      "先给结论：" + kw + "的问题，九成出在前 3 秒 —— 观众还没等到重点就划走了。",
      "我拆了 " + n + " 条同赛道视频才发现：能把" + kw + "做起来的人，都只做对了同一件事。",
      "关于" + kw + "，你以为是不够努力，其实是第一步就反了。"
    ];
  }

  function buildTitles(kw, numCount) {
    const n = numCount > 0 ? numCount : 3;
    return [
      kw + "做错这一步，后面全白费",
      "拆了 " + n + " 条视频，我把" + kw + "的关键压成了 3 句话",
      "关于" + kw + "，你可能一直理解反了"
    ];
  }

  function buildTags(niche, keywords) {
    const base = (NICHE_TAGS[niche] || NICHE_TAGS["其他"]).slice(0, 2);
    const extra = [];
    if (keywords[0] && keywords[0].length >= 2) extra.push("#" + keywords[0]);
    return base.concat(extra);
  }

  function buildRetention(dims, duration) {
    const map = {};
    dims.forEach(function (d) {
      map[d.key] = d.score;
    });
    const total = duration > 0 ? duration : 0;
    const seg = function (a, b) {
      if (!total) return a + "s–" + b + "s";
      return a + "–" + b + "s";
    };
    return [
      {
        seg: "0–3s",
        note:
          map.hook >= 8
            ? "钩子成立，有明确信息点，这一层能过。"
            : map.hook >= 6
            ? "有一半的人会留下，但还能更强：把最狠的结论提到第一个字。"
            : "最大漏点就在这。没有数字、冲突或损失感，大部分人在这一句划走。"
      },
      {
        seg: "3–10s",
        note:
          map.density >= 7
            ? "给货速度够，观众能马上拿到一个可用信息。"
            : "这里开始变虚。补一个具体数字或真实案例，别急着讲道理。"
      },
      {
        seg: seg(10, total ? Math.max(20, Math.round(total * 0.6)) : 30),
        note:
          map.rhythm >= 7
            ? "节奏有起伏，短句推进，掉人速度可控。"
            : "中段最容易掉人。切成 8–10 秒一个小结论，每段只讲一件事。"
      },
      {
        seg: "结尾",
        note:
          map.interact >= 7
            ? "结尾有动作指令，能把看的人变成互动的人。"
            : "结尾没有落点。加一句低门槛提问，比“记得点赞”有效得多。"
      }
    ];
  }

  function buildStrengths(dims) {
    const good = dims
      .filter(function (d) {
        return d.score >= 6.5;
      })
      .sort(function (a, b) {
        return b.score - a.score;
      });
    if (!good.length) {
      return ["至少把一件事讲完整了，这是可以继续迭代的基础。", "选题方向清楚，问题集中在表达顺序，不是内容本身。"];
    }
    return good.slice(0, 2).map(function (d) {
      return d.name + "是当前最强项：" + d.reason;
    });
  }

  function buildIssues(dims, first, hooks, stats) {
    const issues = [];
    const byKey = {};
    dims.forEach(function (d) {
      byKey[d.key] = d;
    });

    if (byKey.hook.score < 7) {
      issues.push({
        title: "前 3 秒没给出留下来的理由",
        detail: "开头是「" + (first.slice(0, 30) || "（空）") + "」。" + byKey.hook.reason,
        fix: "把结论或损失感挪到第一句，可以直接用这一版：「" + hooks[0] + "」",
        severity: byKey.hook.score <= 4 ? "high" : "mid"
      });
    }
    if (byKey.density.score < 6.5) {
      issues.push({
        title: "信息密度偏低，听完记不住一个点",
        detail: byKey.density.reason,
        fix: "删掉铺垫，补 3 个具体证据：一个数字、一个场景、一个反例。每个只说一句。",
        severity: byKey.density.score <= 4 ? "high" : "mid"
      });
    }
    if (byKey.interact.score < 6.5) {
      issues.push({
        title: "结尾没有给观众动作",
        detail: byKey.interact.reason,
        fix: "结尾换成低门槛提问：「你卡在哪一步？评论区打 1 / 2 / 3。」比“记得点赞”有效。",
        severity: byKey.interact.score <= 4 ? "mid" : "low"
      });
    }
    if (byKey.rhythm.score < 6) {
      issues.push({
        title: "中段结构松散，容易掉人",
        detail: byKey.rhythm.reason,
        fix: "切成「钩子 → 给货 → 收尾」三段。每 8–10 秒必须出现一个新结论。",
        severity: byKey.rhythm.score <= 4 ? "high" : "mid"
      });
    }
    if (byKey.persona.score < 6) {
      issues.push({
        title: "看不出你是谁，记不住这个人",
        detail: byKey.persona.reason,
        fix: "加一句固定标签：「我做这行 X 年，只讲验证过的方法。」每条视频用同一句，重复才有记忆。",
        severity: "low"
      });
    }
    if (byKey.emotion.score < 6) {
      issues.push({
        title: "情绪是平的，没有转发冲动",
        detail: byKey.emotion.reason,
        fix: "第二句加一个具体冲突：「我以为 A，结果 B。」把抽象评价换成看得见的画面。",
        severity: "mid"
      });
    }
    if (stats && stats.finish > 0 && stats.finish < 20) {
      issues.unshift({
        title: "完播率 " + stats.finish + "% ，还没到推荐门槛",
        detail: "平台在这一层主要看完播和 3 秒留存。现在的内容长度对观众来说可能太长。",
        fix: "先把时长压到 25–35 秒，只留一个核心结论，跑通留存再拉长。",
        severity: "high"
      });
    }

    return issues.slice(0, 4);
  }

  function buildActions(issues, goal) {
    const actions = issues.slice(0, 3).map(function (i) {
      return i.fix;
    });
    const goalLine =
      goal === "完播"
        ? "这条只盯一个指标：完播率。其他数据先不看。"
        : goal === "互动"
        ? "这条只盯互动率（评论 + 收藏 ÷ 播放），别被播放量带跑。"
        : goal === "转化"
        ? "这条只盯主页点击和私信咨询，播放再高不转化也没用。"
        : "这条只盯关注转化：看完的人里有多少点进主页并关注。";
    actions.push(goalLine);
    return actions.slice(0, 4);
  }

  /* ---------------- AI 调用 ---------------- */

  const SYSTEM_PROMPT = [
    "你是抖音内容运营教练，专门带 0–1 万粉的新手创作者。",
    "你的判断要具体、可执行，禁止使用“提升质量”“优化内容”这类空话。",
    "每条建议都必须落到可以替换的具体句子或具体动作上。",
    "对标作者是学习样本，只吸收标题信息顺序、开场机制和结构节奏，禁止照抄对方的原句。",
    "评分要克制，大多数新手作品总分在 45–70 之间。",
    "只输出 JSON，不要输出任何解释文字。"
  ].join("\n");

  function benchmarkScoreOf(b) {
    var explicit = Number(b.score);
    if (Number.isFinite(explicit) && explicit > 0) return Math.round(Math.min(100, explicit));
    var finish = Number(b.finish) || 0;
    var play = Number(b.play) || 0;
    var playScore = play > 0 ? Math.min(100, (Math.log10(play + 1) / 6) * 100) : 0;
    return Math.round(Math.max(0, finish) * 0.72 + playScore * 0.28);
  }

  function buildUserPrompt(input, benchmarks) {
    const stats = input.stats || {};
    const v = input.video || null;
    let videoLine = "";
    if (v) {
      const parts = [];
      if (v.duration) parts.push("时长 " + v.duration + "s");
      if (v.width) parts.push("画面 " + v.width + "×" + v.height);
      if (v.shotCount) parts.push("估算镜头 " + v.shotCount + " 个（" + (v.shotDensity || 0) + "/分）");
      if (v.transcriptSource === "asr") parts.push("文案来自语音识别");
      if (v.visualNote) parts.push("画面判断：" + v.visualNote);
      if (v.onScreenText) parts.push("画面文字：" + String(v.onScreenText).slice(0, 200));
      videoLine = parts.length ? "【视频事实】" + parts.join("；") : "";
    }
    const benchText = (benchmarks || [])
      .slice(0, 5)
      .map(function (b) {
        return (
          "- " +
          b.name +
          "（" +
          (b.niche || "同赛道") +
          "，粉丝 " +
          (b.fans || "未知") +
          (benchmarkScoreOf(b) ? "，样本评分 " + benchmarkScoreOf(b) : "") +
          "）：高分标题=" +
          (b.title || "未知") +
          "；开场=" +
          (b.hook || "未知") +
          "；结构=" +
          (b.signature || "未知") +
          "；强项=" +
          (b.strength || "未知")
        );
      })
      .join("\n");

    return [
      "请诊断这条抖音作品。",
      "",
      "【赛道】" + (input.niche || "未填"),
      "【时长】" + (input.duration ? input.duration + " 秒" : "未填"),
      videoLine,
      "【本次目标】" + (input.goal || "涨粉"),
      "【标题】" + (input.title || "未填"),
      "【文案 / 口播稿】",
      input.script || "（空）",
      "",
      "【已有数据】播放 " +
        (stats.play || 0) +
        " / 点赞 " +
        (stats.like || 0) +
        " / 评论 " +
        (stats.comment || 0) +
        " / 分享 " +
        (stats.share || 0) +
        " / 完播率 " +
        (stats.finish || 0) +
        "%",
      benchText ? "\n【同赛道对标作者】\n" + benchText : "",
      benchText ? "标题候选和开场必须重新表达：学习样本的信息顺序与机制，不能复用原句。" : "",
      "",
      "按以下 JSON 结构输出（不要加 markdown 代码块）：",
      JSON.stringify(
        {
          total: 0,
          verdict: "一句话结论，40 字内，指出最大问题",
          dims: [
            { key: "hook", score: 0, reason: "为什么给这个分，20–40 字" },
            { key: "density", score: 0, reason: "" },
            { key: "emotion", score: 0, reason: "" },
            { key: "rhythm", score: 0, reason: "" },
            { key: "interact", score: 0, reason: "" },
            { key: "persona", score: 0, reason: "" }
          ],
          strengths: ["具体优点 1", "具体优点 2"],
          issues: [
            {
              title: "问题标题，15 字内",
              detail: "结合原文具体说明，指出是哪一句/哪一段",
              fix: "具体怎么改，最好给出可以直接替换的句子",
              severity: "high"
            }
          ],
          hooks: ["改写后的开场第 1 版", "第 2 版", "第 3 版"],
          titles: ["标题 1", "标题 2", "标题 3"],
          tags: ["#话题1", "#话题2", "#话题3"],
          retention: [
            { seg: "0–3s", note: "这一段观众会怎样，怎么改" },
            { seg: "3–10s", note: "" },
            { seg: "10–30s", note: "" },
            { seg: "结尾", note: "" }
          ],
          nextActions: ["下一步动作 1", "动作 2", "动作 3"]
        },
        null,
        0
      ),
      "",
      "要求：dims 固定 6 项且 key 不能改；score 为 0–10 的一位小数；issues 给 2–4 条，severity 只能是 high / mid / low；hooks 必须能直接念，不要写“建议你…”。"
    ].join("\n");
  }

  function parseJsonLoose(text) {
    let t = String(text || "").trim();
    t = t.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) {
      throw new Error("模型没有返回 JSON");
    }
    return JSON.parse(t.slice(start, end + 1));
  }

  async function postChat(settings, messages, withJsonFormat) {
    const base = String(settings.baseUrl || "").replace(/\/+$/, "");
    if (!base) throw new Error("没有配置 Base URL");
    if (!settings.apiKey) throw new Error("没有配置 API Key");

    const payload = {
      model: settings.model,
      messages: messages,
      temperature: 0.55,
      max_tokens: 2200
    };
    if (withJsonFormat) payload.response_format = { type: "json_object" };

    let res;
    try {
      res = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + settings.apiKey
        },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      throw new Error("网络或跨域失败：" + (err && err.message ? err.message : String(err)));
    }

    if (res.status === 400 && withJsonFormat) {
      return postChat(settings, messages, false);
    }
    if (!res.ok) {
      let body = "";
      try {
        body = (await res.text()).slice(0, 180);
      } catch (e) {}
      throw new Error("接口返回 " + res.status + (body ? "：" + body : ""));
    }

    const data = await res.json();
    const content =
      data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : "";
    if (!content) throw new Error("接口没有返回内容");
    return parseJsonLoose(content);
  }

  function severityOf(v) {
    const s = String(v || "").toLowerCase();
    if (s === "high" || s === "高" || s === "严重" || s === "p0") return "high";
    if (s === "low" || s === "低" || s === "轻微" || s === "p3") return "low";
    return "mid";
  }

  function normalizeAi(raw, input) {
    const base = localAnalyze(input);
    const out = {
      total: base.total,
      verdict: typeof raw.verdict === "string" && raw.verdict.trim() ? raw.verdict.trim() : base.verdict,
      dims: [],
      strengths: [],
      issues: [],
      hooks: [],
      titles: [],
      tags: [],
      retention: [],
      nextActions: [],
      source: "ai",
      confidence: base.confidence,
      weakKey: base.weakKey,
      strongKey: base.strongKey
    };

    const rawDims = Array.isArray(raw.dims) ? raw.dims : [];
    out.dims = DIMS.map(function (meta) {
      const hit = rawDims.find(function (d) {
        return d && (d.key === meta.key || d.name === meta.name);
      });
      const fb = base.dims.find(function (d) {
        return d.key === meta.key;
      });
      const score = hit ? clamp(toNum(hit.score, fb.score), 0, 10) : fb.score;
      return {
        key: meta.key,
        name: meta.name,
        score: round1(score),
        reason: hit && hit.reason ? String(hit.reason) : fb.reason
      };
    });

    out.total = Math.round(
      out.dims.reduce(function (sum, d) {
        const meta = DIMS.find(function (m) {
          return m.key === d.key;
        });
        return sum + d.score * meta.weight;
      }, 0) * 10
    );

    const take = function (v, n) {
      return (Array.isArray(v) ? v : [])
        .map(function (x) {
          return typeof x === "string" ? x.trim() : "";
        })
        .filter(Boolean)
        .slice(0, n);
    };

    out.strengths = take(raw.strengths, 3);
    out.hooks = take(raw.hooks, 3);
    out.titles = take(raw.titles, 3);
    out.tags = take(raw.tags, 5);
    out.nextActions = take(raw.nextActions, 4);

    out.issues = (Array.isArray(raw.issues) ? raw.issues : [])
      .map(function (i) {
        if (!i || !i.title) return null;
        return {
          title: String(i.title).trim(),
          detail: String(i.detail || "").trim(),
          fix: String(i.fix || "").trim(),
          severity: severityOf(i.severity)
        };
      })
      .filter(Boolean)
      .slice(0, 4);

    out.retention = (Array.isArray(raw.retention) ? raw.retention : [])
      .map(function (r) {
        if (!r) return null;
        return { seg: String(r.seg || "").trim(), note: String(r.note || "").trim() };
      })
      .filter(function (r) {
        return r && (r.seg || r.note);
      })
      .slice(0, 4);

    if (!out.strengths.length) out.strengths = base.strengths;
    if (!out.issues.length) out.issues = base.issues;
    if (!out.hooks.length) out.hooks = base.hooks;
    if (!out.titles.length) out.titles = base.titles;
    if (!out.tags.length) out.tags = base.tags;
    if (!out.retention.length) out.retention = base.retention;
    if (!out.nextActions.length) out.nextActions = base.nextActions;

    const weakest = out.dims.slice().sort(function (a, b) {
      return a.score - b.score;
    })[0];
    const strongest = out.dims.slice().sort(function (a, b) {
      return b.score - a.score;
    })[0];
    out.weakKey = weakest.key;
    out.strongKey = strongest.key;

    return out;
  }

  async function aiAnalyze(input, settings, benchmarks) {
    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(input, benchmarks) }
    ];
    const raw = await postChat(settings, messages, true);
    return normalizeAi(raw, input);
  }

  async function testConnection(settings) {
    const messages = [
      { role: "system", content: "只回复两个字：可用" },
      { role: "user", content: "连接测试" }
    ];
    const data = await postChat(settings, messages, false);
    if (!data) throw new Error("返回为空");
    return true;
  }

  /* ---------------- 人物蒸馏（女娲式） ---------------- */

  const DISTILL_SYSTEM = [
    "你是「女娲」式人物蒸馏器。任务：从一个人的真实语料里提炼他的判断方式，产出一张能替代他做内容判断的人物卡。",
    "规则：",
    "1. 只依据语料中出现的证据，不编造。证据不足的条目标注 [推断]。",
    "2. 提炼的是「他怎么想、怎么判断」，不是生平简介。",
    "3. 语言指纹要具体到能仿写：高频词、句式、标点习惯、爱用的比喻。",
    "4. 反模式（他讨厌、会直接否定的做法）和价值观同样重要，必须写。",
    "5. 只输出 JSON，不要输出任何解释。"
  ].join("\n");

  function asStringArray(v, limit) {
    return (Array.isArray(v) ? v : [])
      .map(function (x) {
        return typeof x === "string" ? x.trim() : "";
      })
      .filter(Boolean)
      .slice(0, limit || 8);
  }

  function buildDistillPrompt(meta, depth) {
    const deep = depth === "deep";
    const corpus = String(meta.corpus || "").trim();
    return [
      "请蒸馏这个内容人物。",
      "",
      "【名称】" + (meta.name || "未命名"),
      "【身份】" + (meta.identity || "未填"),
      "【赛道】" + (meta.niche || "未填"),
      "【蒸馏强度】" +
        (deep ? "深度：心智模型 5–7 个，启发式 7–9 条，反模式 5 条" : "标准：心智模型 3–5 个，启发式 4–6 条，反模式 3 条"),
      "",
      "【语料】",
      corpus || "（空）",
      "",
      "输出 JSON（不要加 markdown 代码块）：",
      JSON.stringify(
        {
          oneLine: "第一人称自我定位，25 字内，例如：我做内容只认一个标准——前 3 秒不狠，后面全废。",
          mentalModels: [
            { name: "模型名 4–8 字", desc: "他如何理解这件事，20–50 字", evidence: "语料依据，可引用原句片段" }
          ],
          heuristics: [{ if: "遇到什么情况", then: "他会怎么做" }],
          voice: {
            signature: ["他爱说的句式或口头禅", "再举一条"],
            rhythm: "说话节奏（快/慢、长短句、停顿习惯）",
            taboo: ["他绝不会说的词或腔调"]
          },
          values: ["他坚持的原则"],
          antiPatterns: ["他反感、会直接否定的做法"],
          rubric: [
            { dim: "开场钩子", weight: 0.25, standard: "这个维度的及格线，要具体到可判断" }
          ],
          confidence: "high"
        },
        null,
        0
      ),
      "",
      "要求：rubric 3–5 条，weight 之和约等于 1；dim 尽量落在：开场钩子、信息密度、情绪张力、结构节奏、互动引导、人设辨识度，也可以补充「选题价值」「真实可信度」。"
    ].join("\n");
  }

  function normalizePersona(raw, meta) {
    const rr = raw || {};
    const voice = rr.voice || {};
    const rubric = (Array.isArray(rr.rubric) ? rr.rubric : [])
      .map(function (r) {
        if (!r || !r.dim) return null;
        return {
          dim: String(r.dim).trim(),
          weight: clamp(toNum(r.weight, 0.2), 0.02, 1),
          standard: String(r.standard || "").trim()
        };
      })
      .filter(Boolean)
      .slice(0, 6);

    const wsum = rubric.reduce(function (s, r) {
      return s + r.weight;
    }, 0);
    if (wsum > 0) {
      rubric.forEach(function (r) {
        r.weight = Math.round((r.weight / wsum) * 100) / 100;
      });
    }

    return {
      id: meta.id,
      name: meta.name,
      identity: meta.identity || "",
      niche: meta.niche || "其他",
      corpusChars: String(meta.corpus || "").replace(/\s/g, "").length,
      corpusCount: String(meta.corpus || "").split(/\n\s*\n/).filter(function (s) {
        return s.trim();
      }).length,
      oneLine: String(rr.oneLine || "").trim(),
      mentalModels: (Array.isArray(rr.mentalModels) ? rr.mentalModels : [])
        .map(function (m) {
          if (!m || (!m.name && !m.desc)) return null;
          return {
            name: String(m.name || "").trim(),
            desc: String(m.desc || "").trim(),
            evidence: String(m.evidence || "").trim()
          };
        })
        .filter(Boolean)
        .slice(0, 8),
      heuristics: (Array.isArray(rr.heuristics) ? rr.heuristics : [])
        .map(function (h) {
          if (!h || (!h.if && !h.then)) return null;
          return { if: String(h.if || "").trim(), then: String(h.then || "").trim() };
        })
        .filter(Boolean)
        .slice(0, 10),
      voice: {
        signature: asStringArray(voice.signature, 6),
        rhythm: String(voice.rhythm || "").trim(),
        taboo: asStringArray(voice.taboo, 6)
      },
      values: asStringArray(rr.values, 8),
      antiPatterns: asStringArray(rr.antiPatterns, 8),
      rubric: rubric,
      confidence: ["high", "mid", "low"].indexOf(rr.confidence) !== -1 ? rr.confidence : "mid",
      source: "ai",
      createdAt: meta.createdAt,
      updatedAt: Date.now()
    };
  }

  async function distillPersona(meta, settings, depth) {
    const messages = [
      { role: "system", content: DISTILL_SYSTEM },
      { role: "user", content: buildDistillPrompt(meta, depth) }
    ];
    const raw = await postChat(settings, messages, true);
    return normalizePersona(raw, meta);
  }

  function personaToText(p) {
    const lines = [];
    lines.push("人物：" + p.name + (p.identity ? "（" + p.identity + "）" : ""));
    if (p.oneLine) lines.push("自我定位：" + p.oneLine);
    if (p.mentalModels && p.mentalModels.length) {
      lines.push("心智模型：");
      p.mentalModels.forEach(function (m) {
        lines.push("- " + m.name + "：" + m.desc);
      });
    }
    if (p.heuristics && p.heuristics.length) {
      lines.push("决策启发式：");
      p.heuristics.forEach(function (h) {
        lines.push("- 如果" + h.if + "，就" + h.then);
      });
    }
    if (p.voice) {
      const sig = (p.voice.signature || []).join("；");
      if (sig) lines.push("语言特征：" + sig);
      if (p.voice.rhythm) lines.push("节奏：" + p.voice.rhythm);
      if (p.voice.taboo && p.voice.taboo.length) lines.push("绝不说：" + p.voice.taboo.join("、"));
    }
    if (p.values && p.values.length) lines.push("坚持：" + p.values.join("；"));
    if (p.antiPatterns && p.antiPatterns.length) lines.push("反感：" + p.antiPatterns.join("；"));
    if (p.rubric && p.rubric.length) {
      lines.push(
        "评审标准：" +
          p.rubric
            .map(function (r) {
              return r.dim + "（权重" + r.weight + "，及格线：" + r.standard + "）";
            })
            .join("；")
      );
    }
    return lines.join("\n");
  }

  const REVIEW_SYSTEM = [
    "你现在就是下面这个人物，用你自己的判断标准和说话方式评价一条抖音作品。",
    "不客套、不铺垫、不总结，直接说问题和该怎么改。",
    "只输出 JSON，不要输出任何解释文字。"
  ].join("\n");

  async function personaReview(input, analysis, persona, settings) {
    const dims = analysis.dims
      .map(function (d) {
        return d.name + " " + d.score + "/10";
      })
      .join("；");
    const user =
      "你的人物卡：\n" +
      personaToText(persona) +
      "\n\n【待评价作品】\n" +
      "赛道：" + (input.niche || "未填") + "；时长：" + (input.duration ? input.duration + "秒" : "未填") + "\n" +
      "文案：\n" + (input.script || "") +
      "\n\n【另一位教练的诊断，仅供参考】总分 " + analysis.total + "；" + dims + "\n" +
      "\n按你的标准评价，输出 JSON：\n" +
      JSON.stringify(
        {
          score: 0,
          verdict: "一句话结论，30 字内",
          speech: "第一人称点评，2–4 句，像你会说的话",
          focus: "你最在意的那个问题",
          changes: ["你会要求的具体改动 1", "具体改动 2"],
          hitAntiPattern: "如果撞了你的反模式，指出是哪一条；没撞就填空字符串"
        },
        null,
        0
      );

    const raw = await postChat(
      settings,
      [
        { role: "system", content: REVIEW_SYSTEM + "\n\n" + personaToText(persona) },
        { role: "user", content: user }
      ],
      true
    );

    return {
      score: clamp(Math.round(toNum(raw.score, analysis.total)), 0, 100),
      verdict: String(raw.verdict || "").trim(),
      speech: String(raw.speech || "").trim(),
      focus: String(raw.focus || "").trim(),
      changes: asStringArray(raw.changes, 3),
      hitAntiPattern: String(raw.hitAntiPattern || "").trim(),
      source: "ai",
      personaName: persona.name
    };
  }

  const DIM_ALIAS = {
    hook: /钩子|开场|前\s*3\s*秒|前三秒|开头|hook|抓人/i,
    density: /信息|密度|干货|价值|内容量|含金量/i,
    emotion: /情绪|张力|感染|共鸣|冲突|共情/i,
    rhythm: /节奏|结构|逻辑|叙事|完播/i,
    interact: /互动|引导|评论|转发|行动|cta|关注/i,
    persona: /人设|辨识|人格|风格|真实|可信/i
  };

  function localPersonaReview(input, analysis, persona) {
    const checks = [];
    let wsum = 0;
    let acc = 0;

    (persona.rubric || []).forEach(function (r) {
      let key = null;
      Object.keys(DIM_ALIAS).forEach(function (k) {
        if (!key && DIM_ALIAS[k].test(r.dim)) key = k;
      });
      const dim = key
        ? analysis.dims.find(function (d) {
            return d.key === key;
          })
        : null;
      const got = dim ? dim.score : null;
      const pass = got !== null ? got >= 6.5 : null;
      if (got !== null) {
        wsum += r.weight;
        acc += r.weight * got * 10;
      }
      checks.push({
        dim: r.dim,
        standard: r.standard,
        matched: key,
        score: got,
        pass: pass
      });
    });

    const score = wsum > 0 ? Math.round(acc / wsum) : null;

    const hits = [];
    (persona.antiPatterns || []).forEach(function (ap) {
      const frag = String(ap).replace(/[^\u4e00-\u9fa5]/g, "").slice(0, 4);
      if (frag.length >= 2 && String(input.script || "").indexOf(frag) !== -1) {
        hits.push(ap);
      }
    });

    const failed = checks.filter(function (c) {
      return c.pass === false;
    });

    return {
      score: score,
      verdict: null,
      speech: null,
      focus: failed.length ? "按 " + persona.name + " 的标准，没达标的是「" + failed.map(function (c) { return c.dim; }).join("、") + "」" : "按 " + persona.name + " 的标准，主要维度基本过线。",
      changes: failed.map(function (c) {
        return c.dim + "：" + (c.standard || "需要继续加强");
      }),
      hitAntiPattern: hits.length ? "撞上他的雷区：" + hits.join("；") : "",
      checks: checks,
      source: "local",
      personaName: persona.name
    };
  }

  global.DouCoachEngine = {
    DIMS: DIMS,
    localAnalyze: localAnalyze,
    aiAnalyze: aiAnalyze,
    testConnection: testConnection,
    extractKeywords: extractKeywords,
    distillPersona: distillPersona,
    normalizePersona: normalizePersona,
    personaReview: personaReview,
    localPersonaReview: localPersonaReview,
    personaToText: personaToText
  };
})(window);
