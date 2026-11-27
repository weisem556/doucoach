/* ============================================================
   DouCoach · 视频处理
   - 本地读取元数据、抽关键帧、估算镜头节奏（不需要联网）
   - 语音识别（OpenAI 兼容 /audio/transcriptions）
   - 画面识别（多模态 chat/completions）
   ============================================================ */

(function (global) {
  "use strict";

  const MAX_SIZE = 200 * 1024 * 1024;
  const ASR_SIZE_LIMIT = 24 * 1024 * 1024;

  function isVideo(file) {
    return !!file && /^video\//.test(file.type || "");
  }

  function waitSeek(video, t) {
    return new Promise(function (resolve) {
      let done = false;
      const finish = function () {
        if (done) return;
        done = true;
        video.removeEventListener("seeked", finish);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 1600);
      video.addEventListener("seeked", finish);
      try {
        video.currentTime = t;
      } catch (e) {
        finish();
      }
    });
  }

  function thumb(video, width, quality) {
    const ratio = video.videoHeight && video.videoWidth ? video.videoHeight / video.videoWidth : 1.6;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.max(1, Math.round(width * ratio));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality || 0.55);
  }

  function tinySignature(video) {
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 40;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, 40, 40);
    return ctx.getImageData(0, 0, 40, 40).data;
  }

  function diffOf(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) {
      sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    }
    return sum / (a.length / 4) / 765;
  }

  async function probe(file, opts) {
    opts = opts || {};
    if (!isVideo(file)) throw new Error("请选择视频文件");
    if (file.size > MAX_SIZE) throw new Error("视频超过 200MB，请先压缩或截取片段");

    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = url;

    try {
      await new Promise(function (resolve, reject) {
        video.onloadedmetadata = resolve;
        video.onerror = function () {
          reject(new Error("浏览器读不了这个视频，可能是 H.265/MOV 编码，请导出为 MP4(H.264)"));
        };
        setTimeout(function () {
          reject(new Error("读取视频超时，请换一个文件试试"));
        }, 15000);
      });

      let duration = video.duration;
      if (!isFinite(duration) || duration <= 0) duration = 0;

      const shots = opts.shots === undefined ? 8 : opts.shots;
      const times = [];
      if (duration > 0) {
        for (let i = 0; i < shots; i++) {
          times.push(Math.min(duration - 0.06, Math.max(0.04, (duration * (i + 0.5)) / shots)));
        }
      }

      const frames = [];
      const signatures = [];
      const thumbTimes = [];
      for (let i = 0; i < times.length; i++) {
        await waitSeek(video, times[i]);
        signatures.push(tinySignature(video));
        // 只保留 4 张展示帧
        if (i % 2 === 0 && frames.length < 4) {
          frames.push(thumb(video, 360, 0.55));
          thumbTimes.push(Math.round(times[i] * 10) / 10);
        }
      }

      let cuts = 0;
      for (let i = 1; i < signatures.length; i++) {
        if (diffOf(signatures[i - 1], signatures[i]) > 0.2) cuts++;
      }
      const shotCount = signatures.length ? Math.max(1, cuts + 1) : 0;

      return {
        name: file.name,
        size: file.size,
        type: file.type,
        duration: Math.round(duration * 10) / 10,
        width: video.videoWidth,
        height: video.videoHeight,
        shotCount: shotCount,
        shotDensity: duration > 0 ? Math.round((shotCount / duration) * 60) : 0,
        frames: frames,
        frameTimes: thumbTimes,
        transcriptSource: "none",
        visualNote: ""
      };
    } finally {
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      video.load();
    }
  }

  function pickTitleFromFilename(name) {
    let base = String(name || "").replace(/\.[^.]+$/, "");
    base = base
      .replace(/【.*?】/g, " ")
      .replace(/\[.*?\]/g, " ")
      .replace(/抖音|douyin|dy/gi, " ")
      .replace(/[_\-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return base.slice(0, 40);
  }

  async function transcribe(file, settings) {
    const cfg = settings || {};
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.asrModel) {
      throw new Error("没有配置语音识别模型");
    }
    if (file.size > ASR_SIZE_LIMIT) {
      throw new Error("视频超过 24MB，多数语音接口会拒收，请先导出音频或压缩后再试");
    }
    const base = String(cfg.baseUrl).replace(/\/+$/, "");
    const fd = new FormData();
    fd.append("file", file, file.name || "video.mp4");
    fd.append("model", cfg.asrModel);
    fd.append("language", "zh");
    fd.append("response_format", "json");

    let res;
    try {
      res = await fetch(base + "/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: "Bearer " + cfg.apiKey },
        body: fd
      });
    } catch (e) {
      throw new Error("语音识别请求失败（可能是跨域或网络）：" + (e && e.message ? e.message : ""));
    }
    if (!res.ok) {
      let body = "";
      try {
        body = (await res.text()).slice(0, 140);
      } catch (e) {}
      throw new Error("语音识别返回 " + res.status + (body ? "：" + body : ""));
    }
    const data = await res.json();
    const text = (data && (data.text || data.result)) || "";
    if (!String(text).trim()) throw new Error("识别结果为空，视频里可能没有人声");
    return String(text).trim();
  }

  const VISION_PROMPT = [
    "这是一条抖音视频的若干关键帧。请只依据画面识别：",
    "1. 画面中的字幕/文字，尽量原样抄下来；",
    "2. 场景与人物动作（口播、实拍、产品特写、对比图等）；",
    "3. 画面信息密度与风格判断（一句话）。",
    '只输出 JSON：{"onScreenText":"","scene":"","densityNote":""}'
  ].join("\n");

  function parseLoose(text) {
    let t = String(text || "").trim();
    t = t.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const s = t.indexOf("{");
    const e = t.lastIndexOf("}");
    if (s === -1 || e === -1) throw new Error("视觉模型没有返回 JSON");
    return JSON.parse(t.slice(s, e + 1));
  }

  async function describeFrames(frames, settings) {
    const cfg = settings || {};
    if (!cfg.apiKey || !cfg.baseUrl || !cfg.visionModel) throw new Error("没有配置视觉识别模型");
    if (!frames || !frames.length) throw new Error("没有可识别的画面");

    const content = [{ type: "text", text: VISION_PROMPT }];
    frames.slice(0, 4).forEach(function (f) {
      content.push({ type: "image_url", image_url: { url: f } });
    });

    const res = await fetch(String(cfg.baseUrl).replace(/\/+$/, "") + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + cfg.apiKey
      },
      body: JSON.stringify({
        model: cfg.visionModel,
        temperature: 0.2,
        max_tokens: 700,
        messages: [{ role: "user", content: content }]
      })
    });

    if (!res.ok) {
      let body = "";
      try {
        body = (await res.text()).slice(0, 140);
      } catch (e) {}
      throw new Error("画面识别返回 " + res.status + (body ? "：" + body : ""));
    }
    const data = await res.json();
    const text =
      data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : "";
    const raw = parseLoose(text);
    return {
      onScreenText: String(raw.onScreenText || "").trim(),
      scene: String(raw.scene || "").trim(),
      densityNote: String(raw.densityNote || "").trim()
    };
  }

  global.DouCoachVideo = {
    isVideo: isVideo,
    probe: probe,
    transcribe: transcribe,
    describeFrames: describeFrames,
    pickTitleFromFilename: pickTitleFromFilename
  };
})(window);