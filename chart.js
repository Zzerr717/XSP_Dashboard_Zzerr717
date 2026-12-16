const ET = "America/New_York";

function theme() {
  const css = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  return {
    grid: pick("--line", "#263140"),
    text: pick("--muted", "#9aabbd"),
    up: pick("--up", "#3dd68c"),
    down: pick("--down", "#ff5d73"),
    ema9: pick("--ema9", "#f5b042"),
    ema20: pick("--ema20", "#6cb6ff"),
    vwap: pick("--vwap", "#d2a8ff"),
  };
}

function formatTick(epoch, intervalSec) {
  const date = new Date(epoch * 1000);
  const options = intervalSec <= 300
    ? { hour: "numeric", minute: "2-digit", timeZone: ET }
    : { month: "short", day: "numeric", hour: "numeric", timeZone: ET };
  return new Intl.DateTimeFormat("en-US", options).format(date);
}

export function createChart(canvas) {
  const state = {
    candles: [],
    levels: [],
    intervalSec: 3600,
    start: 0,
    count: 48,
    hover: null,
    drag: null,
    dpr: 1,
  };
  let frame = 0;

  function requestDraw() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    state.dpr = dpr;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    draw();
  }

  function clampView() {
    const total = state.candles.length;
    state.count = Math.max(15, Math.min(state.count, Math.max(total, 15)));
    const maxStart = Math.max(0, total - 5);
    state.start = Math.max(0, Math.min(state.start, maxStart));
    if (state.start + state.count > total) state.start = Math.max(0, total - state.count);
  }

  function setCount(next, anchorRatio = 1) {
    const total = state.candles.length || 1;
    const count = Math.round(Math.max(15, Math.min(next, total)));
    const end = state.start + state.count;
    state.count = count;
    state.start = Math.round(end - count * anchorRatio);
    clampView();
    requestDraw();
  }

  function setSeries(spec, options = {}) {
    const previous = state.candles;
    const next = spec?.candles || [];
    const same =
      options.preserve &&
      previous.length === next.length &&
      previous.length > 0 &&
      previous[previous.length - 1].t === next[next.length - 1].t;
    state.candles = next;
    state.levels = spec?.levels || [];
    state.intervalSec = spec?.intervalSec || 3600;
    if (!same) {
      state.count = Math.min(spec?.defaultCount || 60, next.length || 15);
      state.start = Math.max(0, next.length - state.count);
    }
    clampView();
    requestDraw();
  }

  function draw() {
    const ctx = canvas.getContext("2d");
    const dpr = state.dpr || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = theme();
    ctx.fillStyle = "#0c1117";
    ctx.fillRect(0, 0, width, height);
    if (!state.candles.length) {
      ctx.fillStyle = colors.text;
      ctx.font = "13px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText("No completed bars", 16, 28);
      return;
    }

    const pad = { l: 8, r: 64, t: 12, b: 22 };
    const plotW = Math.max(10, width - pad.l - pad.r);
    const plotH = Math.max(10, height - pad.t - pad.b);
    const volH = Math.max(36, plotH * 0.18);
    const priceH = plotH - volH - 8;
    const start = Math.max(0, Math.min(state.start, state.candles.length - 1));
    const end = Math.min(state.candles.length, start + state.count);
    const visible = state.candles.slice(start, end);
    let min = Infinity;
    let max = -Infinity;
    let maxV = 1;
    for (const candle of visible) {
      min = Math.min(min, candle.l);
      max = Math.max(max, candle.h);
      if (candle.v > maxV) maxV = candle.v;
      for (const key of ["ema9", "ema20", "vwap", "u1", "l1"]) {
        if (candle[key] != null) {
          min = Math.min(min, candle[key]);
          max = Math.max(max, candle[key]);
        }
      }
    }
    const span = Math.max(max - min, 0.5);
    const activeLevels = [];
    for (const level of state.levels) {
      if (level.price > max + span || level.price < min - span) continue;
      activeLevels.push(level);
      min = Math.min(min, level.price);
      max = Math.max(max, level.price);
    }
    const gutter = (max - min) * 0.06 || 0.5;
    min -= gutter;
    max += gutter;
    const slot = plotW / Math.max(visible.length, 1);
    const yOf = (price) => pad.t + ((max - price) / (max - min)) * priceH;
    const xOf = (index) => pad.l + slot * index + slot / 2;

    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
    ctx.fillStyle = colors.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (let i = 0; i < 4; i++) {
      const price = max - ((max - min) * i) / 3;
      const y = yOf(price);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(pad.l + plotW, y);
      ctx.stroke();
      ctx.fillText(price.toFixed(2), pad.l + plotW + 6, y);
    }

    const volTop = pad.t + priceH + 8;
    ctx.strokeStyle = colors.grid;
    ctx.beginPath();
    ctx.moveTo(pad.l, volTop);
    ctx.lineTo(pad.l + plotW, volTop);
    ctx.stroke();

    function stroke(key, color, width, dash) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      let drawing = false;
      visible.forEach((candle, index) => {
        const value = candle[key];
        if (value == null) {
          drawing = false;
          return;
        }
        const x = xOf(index);
        const y = yOf(value);
        if (!drawing) {
          ctx.moveTo(x, y);
          drawing = true;
        } else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    stroke("u2", "rgba(210,168,255,0.28)", 1, [3, 4]);
    stroke("l2", "rgba(210,168,255,0.28)", 1, [3, 4]);
    stroke("u1", "rgba(210,168,255,0.55)", 1, [4, 3]);
    stroke("l1", "rgba(210,168,255,0.55)", 1, [4, 3]);
    stroke("vwap", colors.vwap, 1.5);
    stroke("ema20", colors.ema20, 1.5);
    stroke("ema9", colors.ema9, 1.5);

    const labelY = [];
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.l, pad.t, plotW, priceH);
    ctx.clip();
    const labeled = [...activeLevels].sort((a, b) => b.price - a.price);
    for (const level of labeled) {
      const y = yOf(level.price);
      ctx.strokeStyle = level.color;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(pad.l + plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (labelY.some((used) => Math.abs(used - y) < 13)) continue;
      labelY.push(y);
      ctx.fillStyle = level.color;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(level.label, pad.l + 4, y - 3);
    }
    ctx.restore();

    visible.forEach((candle, index) => {
      const x = xOf(index);
      const up = candle.c >= candle.o;
      const color = up ? colors.up : colors.down;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yOf(candle.h));
      ctx.lineTo(x, yOf(candle.l));
      ctx.stroke();
      const top = yOf(Math.max(candle.o, candle.c));
      const bottom = yOf(Math.min(candle.o, candle.c));
      const body = Math.max(1, bottom - top);
      const bw = Math.max(1.5, Math.min(slot * 0.62, 14));
      ctx.fillRect(x - bw / 2, top, bw, body);
      const vh = (candle.v / maxV) * (volH - 4);
      ctx.globalAlpha = 0.55;
      ctx.fillRect(x - bw / 2, volTop + volH - vh, bw, vh);
      ctx.globalAlpha = 1;
    });

    const last = visible[visible.length - 1];
    if (last && end === state.candles.length) {
      const y = yOf(last.c);
      ctx.strokeStyle = last.c >= last.o ? colors.up : colors.down;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(pad.l + plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ctx.strokeStyle;
      const tag = last.c.toFixed(2);
      const tw = ctx.measureText(tag).width + 8;
      ctx.fillRect(pad.l + plotW + 2, y - 8, tw, 16);
      ctx.fillStyle = "#07110c";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, pad.l + plotW + 6, y);
    }

    ctx.fillStyle = colors.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const ticks = Math.min(4, visible.length);
    for (let i = 0; i < ticks; i++) {
      const index = Math.round((i * (visible.length - 1)) / Math.max(ticks - 1, 1));
      ctx.fillText(formatTick(visible[index].t, state.intervalSec), xOf(index), height - 6);
    }

    if (state.hover != null && !state.drag) {
      const index = Math.floor((state.hover - pad.l) / slot);
      if (index >= 0 && index < visible.length) {
        const candle = visible[index];
        const x = xOf(index);
        ctx.strokeStyle = "rgba(231,238,247,0.35)";
        ctx.beginPath();
        ctx.moveTo(x, pad.t);
        ctx.lineTo(x, pad.t + priceH);
        ctx.stroke();
        const label = `${formatTick(candle.t, state.intervalSec)}  O ${candle.o.toFixed(2)}  H ${candle.h.toFixed(2)}  L ${candle.l.toFixed(2)}  C ${candle.c.toFixed(2)}`;
        ctx.fillStyle = "rgba(7,9,12,0.85)";
        ctx.fillRect(pad.l + 4, pad.t + 4, Math.min(plotW - 8, ctx.measureText(label).width + 12), 18);
        ctx.fillStyle = "#e7eef7";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(label, pad.l + 10, pad.t + 13);
      }
    }
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button != null && event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    state.drag = { x: event.clientX, start: state.start };
  });
  canvas.addEventListener("pointermove", (event) => {
    const rect = canvas.getBoundingClientRect();
    state.hover = event.clientX - rect.left;
    if (state.drag) {
      const slot = (rect.width - 72) / Math.max(state.count, 1);
      const shift = Math.round((state.drag.x - event.clientX) / Math.max(slot, 1));
      state.start = state.drag.start + shift;
      clampView();
    }
    requestDraw();
  });
  canvas.addEventListener("pointerup", () => {
    state.drag = null;
  });
  canvas.addEventListener("pointerleave", () => {
    if (state.drag) return;
    state.hover = null;
    requestDraw();
  });
  canvas.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setCount(state.count * (event.deltaY > 0 ? 1.2 : 0.84));
  }, { passive: false });

  const observer = new ResizeObserver(() => resize());
  observer.observe(canvas.parentElement || canvas);
  resize();

  return {
    setSeries,
    zoomIn: () => setCount(state.count * 0.8),
    zoomOut: () => setCount(state.count * 1.25),
    fit: () => setCount(state.candles.length || 15, 0),
    resize,
  };
}
