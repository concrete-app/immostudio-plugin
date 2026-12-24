/**
 * Auto straighten: straight-lines detect + vertical keystone only.
 * NO image rotation / roll.
 * Algorithm source: lib/perspective-correct/keystone.js
 */

import * as ks from "./keystone.js";

const MAX_SIDE = 1600;

/**
 * Downscale ImageData so detect stays snappy on phone photos.
 * @param {ImageData} imageData
 * @param {number} maxSide
 * @returns {ImageData}
 */
export function downscaleImageData(imageData, maxSide = MAX_SIDE) {
  const { width: w, height: h } = imageData;
  const side = Math.max(w, h);
  if (side <= maxSide) return imageData;

  const scale = maxSide / side;
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.putImageData(imageData, 0, 0);

  const out = document.createElement("canvas");
  out.width = nw;
  out.height = nh;
  const octx = out.getContext("2d", { willReadFrequently: true });
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";
  octx.drawImage(c, 0, 0, w, h, 0, 0, nw, nh);
  return octx.getImageData(0, 0, nw, nh);
}

/**
 * @param {ImageData} imageData
 * @returns {Promise<{ imageData: ImageData, applied: boolean, meta: object, messages: string[] }>}
 */
/**
 * Straight lines + vertical keystone only.
 * NO rotation / roll / phone-level — ever.
 */
export async function autoStraighten(imageData) {
  const messages = [];
  let working = downscaleImageData(imageData, MAX_SIDE);
  // Uncorrected source — manual sliders at 0 return this image
  const sourceImageData = cloneImageData(working);
  let keystoneParams = null;
  let applied = false;
  let method = "passthrough";
  let auto = null;

  let res;
  try {
    res = ks.detectStraightLines(working, { looseForVP: true });
  } catch (err) {
    messages.push(`detect failed: ${String(err)}`);
    return {
      imageData: working,
      sourceImageData,
      applied: false,
      meta: { method: "detect-error", rollDeg: 0, keystone: null },
      messages,
    };
  }
  messages.push(...(res.messages || []));
  let pending = (res.lines || []).map((L) => ({ ...L, selected: false }));

  // Optional VP pre-select (no rotation)
  try {
    const vp = ks.estimateVerticalVanishingPoint(
      pending,
      working.width,
      working.height,
      { minInliers: 3, deadbandDeg: 0.25, maxDeg: 20 }
    );
    messages.push(...(vp.messages || []));
    if (vp.ok && vp.inlierIds && vp.inlierIds.length) {
      const idSet = new Set(vp.inlierIds);
      pending.forEach((L) => {
        L.selected = idSet.has(L.id);
      });
    }
  } catch {
    /* optional */
  }

  if (pending.length < 3) {
    messages.push(
      pending.length
        ? `only ${pending.length} line(s) — skip keystone`
        : "no upright lines — skip keystone"
    );
    return {
      imageData: working,
      sourceImageData,
      applied: false,
      meta: { method, rollDeg: 0, keystone: null, lines: pending.length },
      messages,
    };
  }

  const preSelected = pending.filter((L) => L.selected);
  if (preSelected.length >= 3) {
    try {
      const fromVp = ks.estimateFromSelection(
        pending,
        working.width,
        working.height,
        3
      );
      if (fromVp && fromVp.ok) {
        auto = {
          ...fromVp,
          inlierIds: preSelected.map((L) => L.id),
          nSelected: preSelected.length,
          method: "vp-inliers-keystone",
        };
        messages.push(
          `--- keystone from ${preSelected.length} VP inliers ---`,
          ...(fromVp.messages || [])
        );
      }
    } catch (err) {
      messages.push(`estimateFromSelection failed: ${String(err)}`);
    }
  }

  if (!auto || !auto.ok) {
    try {
      auto = ks.autoSelectKeystoneCluster(
        pending,
        working.width,
        working.height
      );
      messages.push("--- auto cluster ---", ...(auto.messages || []));
    } catch (err) {
      messages.push(`autoSelectKeystoneCluster failed: ${String(err)}`);
      auto = null;
    }
  }

  if (auto && auto.ok) {
    const params =
      auto.params ||
      (auto.strength != null
        ? { sL: auto.strength, sR: auto.strength }
        : { sL: 0, sR: 0 });
    const mean =
      typeof params === "number"
        ? params
        : ((params.sL || 0) + (params.sR || 0)) * 0.5;
    const isIdentity =
      Math.abs(mean) < 0.008 &&
      (typeof params === "number" ||
        Math.abs((params.sL || 0) - (params.sR || 0)) < 0.01);

    if (!isIdentity) {
      try {
        const warped = ks.applyVerticalKeystone(working, params, true);
        working = warped.imageData;
        keystoneParams = params;
        applied = true;
        method = (auto.method || "keystone");
        messages.push(
          `keystone L=${(params.sL ?? params).toFixed?.(3) ?? params} R=${
            params.sR != null ? params.sR.toFixed(3) : "—"
          } → ${working.width}×${working.height}`
        );
      } catch (err) {
        messages.push(`applyVerticalKeystone failed: ${String(err)}`);
      }
    } else {
      messages.push("keystone ~identity");
    }
  } else {
    messages.push("keystone auto uncertain — keep original frame");
  }

  return {
    imageData: working,
    sourceImageData,
    applied,
    meta: {
      method,
      rollDeg: 0,
      keystone: keystoneParams,
      lines: pending.length,
      nSelected: auto && auto.ok ? auto.nSelected : 0,
    },
    messages,
  };
}

/**
 * Visualization only: detect → green inliers → fade to clean source.
 * Keystone params are computed for the UI; the actual image morph is done
 * by animating the sliders (same path as manual adjust). No rotation.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {ImageData} imageData
 * @param {{ reducedMotion?: boolean, onLabel?: (s: string) => void, fitCanvas?: Function }} [options]
 */
export async function autoStraightenAnimated(canvas, imageData, options = {}) {
  const reduced = !!options.reducedMotion;
  const onLabel = options.onLabel || (() => {});
  const fitCanvas =
    options.fitCanvas ||
    ((c) => {
      c.style.maxWidth = "100%";
      c.style.maxHeight = "100%";
      c.style.width = "auto";
      c.style.height = "auto";
      c.style.objectFit = "contain";
    });

  const messages = [];
  let working = downscaleImageData(imageData, MAX_SIDE);
  const sourceImageData = cloneImageData(working);
  let keystoneParams = null;
  let applied = false;
  let method = "passthrough";
  let nSelected = 0;
  let auto = null;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = working.width;
  canvas.height = working.height;
  ctx.putImageData(working, 0, 0);
  fitCanvas(canvas);

  // --- 1. Detect ---
  onLabel("Linien erkennen…");
  let res;
  try {
    res = ks.detectStraightLines(working, { looseForVP: true });
  } catch (err) {
    messages.push(`detect failed: ${String(err)}`);
    return {
      imageData: working,
      sourceImageData,
      applied: false,
      meta: { method: "detect-error", rollDeg: 0, keystone: null },
      messages,
    };
  }
  messages.push(...(res.messages || []));
  let pending = (res.lines || []).map((L) => ({ ...L, selected: false }));

  // --- 2. Detect pipeline viz ---
  try {
    onLabel("Kanten & Linien…");
    await ks.animateDetectPipeline(ctx, working, res.stages, pending, {
      durationMs: reduced ? 80 : 2200,
      reducedMotion: reduced,
      onProgress: (_t, label) => {
        if (label) onLabel(String(label));
      },
    });
    fitCanvas(canvas);
  } catch (err) {
    messages.push(`animateDetect failed: ${String(err)}`);
  }

  // VP pre-select
  try {
    const vp = ks.estimateVerticalVanishingPoint(
      pending,
      working.width,
      working.height,
      { minInliers: 3, deadbandDeg: 0.25, maxDeg: 20 }
    );
    messages.push(...(vp.messages || []));
    if (vp.ok && vp.inlierIds && vp.inlierIds.length) {
      const idSet = new Set(vp.inlierIds);
      pending.forEach((L) => {
        L.selected = idSet.has(L.id);
      });
    }
  } catch {
    /* optional */
  }

  // Clean frame
  canvas.width = working.width;
  canvas.height = working.height;
  ctx.putImageData(working, 0, 0);
  fitCanvas(canvas);

  // --- 3. Cluster + thin green orientation lines (no warp yet) ---
  if (pending.length >= 3) {
    const preSelected = pending.filter((L) => L.selected);
    if (preSelected.length >= 3) {
      try {
        const fromVp = ks.estimateFromSelection(
          pending,
          working.width,
          working.height,
          3
        );
        if (fromVp && fromVp.ok) {
          auto = {
            ...fromVp,
            inlierIds: preSelected.map((L) => L.id),
            nSelected: preSelected.length,
            method: "vp-inliers-keystone",
          };
        }
      } catch {
        /* fall through */
      }
    }
    if (!auto || !auto.ok) {
      try {
        auto = ks.autoSelectKeystoneCluster(
          pending,
          working.width,
          working.height
        );
        messages.push("--- auto cluster ---", ...(auto.messages || []));
      } catch (err) {
        messages.push(`auto cluster failed: ${String(err)}`);
        auto = null;
      }
    }
  }

  if (auto && auto.ok) {
    const params =
      auto.params ||
      (auto.strength != null
        ? { sL: auto.strength, sR: auto.strength }
        : { sL: 0, sR: 0 });
    nSelected = auto.nSelected || (auto.inlierIds || []).length;
    const win = new Set(auto.inlierIds || []);
    pending.forEach((L) => {
      L.selected = win.has(L.id);
    });

    keystoneParams = params;
    const mean =
      ((params.sL || 0) + (params.sR || 0)) * 0.5;
    applied =
      Math.abs(mean) >= 0.008 ||
      Math.abs((params.sL || 0) - (params.sR || 0)) >= 0.01;
    method = auto.method || "keystone";

    onLabel("Orientierungslinien…");
    try {
      // Pulse-select green inliers (no image morph — sliders do that next)
      ctx.putImageData(working, 0, 0);
      const ids = auto.inlierIds || [];
      const selected = new Set();
      if (!reduced && ids.length) {
        for (let i = 0; i < ids.length; i++) {
          selected.add(ids[i]);
          const view = pending.map((L) => ({
            ...L,
            selected: selected.has(L.id),
          }));
          ctx.putImageData(working, 0, 0);
          ks.drawCandidates(ctx, working.width, working.height, view, {
            showGrid: false,
            dimUnselected: true,
            lineScale: 0.45,
            showLabels: false,
            pulseIds: [ids[i]],
          });
          fitCanvas(canvas);
          await sleep(Math.min(220, 900 / ids.length));
        }
        // Hold green pack
        ctx.putImageData(working, 0, 0);
        ks.drawCandidates(
          ctx,
          working.width,
          working.height,
          pending.map((L) => ({ ...L, selected: win.has(L.id) })),
          {
            showGrid: false,
            dimUnselected: true,
            lineScale: 0.45,
            showLabels: false,
          }
        );
        fitCanvas(canvas);
        await sleep(reduced ? 40 : 320);
      } else {
        ks.drawCandidates(
          ctx,
          working.width,
          working.height,
          pending.map((L) => ({ ...L, selected: win.has(L.id) })),
          {
            showGrid: false,
            dimUnselected: true,
            lineScale: 0.45,
            showLabels: false,
          }
        );
        await sleep(reduced ? 40 : 280);
      }
      // Fade lines → clean original source (slider anim takes over)
      await fadeCanvasToImageData(ctx, sourceImageData, {
        durationMs: reduced ? 40 : 400,
        fitCanvas,
      });
    } catch (err) {
      messages.push(`inlier viz failed: ${String(err)}`);
      ctx.putImageData(sourceImageData, 0, 0);
      fitCanvas(canvas);
    }
  } else {
    messages.push("keystone auto uncertain — keep source");
    await fadeCanvasToImageData(ctx, sourceImageData, {
      durationMs: reduced ? 40 : 300,
      fitCanvas,
    });
  }

  // Final imageData = what sliders would produce at auto values (for callers)
  const tiltAuto = tiltFromKeystone(keystoneParams);
  const finalImg =
    applied && keystoneParams
      ? applyManualTilt(sourceImageData, {
          rollDeg: 0,
          sL: keystoneParams.sL ?? tiltAuto.s,
          sR: keystoneParams.sR ?? tiltAuto.s,
          s: tiltAuto.s,
        })
      : sourceImageData;

  onLabel("Neigung anwenden…");
  return {
    imageData: finalImg,
    sourceImageData,
    applied,
    meta: {
      method,
      rollDeg: 0,
      keystone: keystoneParams,
      lines: pending.length,
      nSelected,
    },
    messages,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Cross-fade current canvas content to a clean ImageData (lines fade out). */
async function fadeCanvasToImageData(ctx, targetImageData, options = {}) {
  const durationMs = options.durationMs ?? 450;
  const fitCanvas = options.fitCanvas;
  const canvas = ctx.canvas;
  const w = targetImageData.width;
  const h = targetImageData.height;

  // If sizes differ, skip composite fade (avoids stretch/half-frame artifacts)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    ctx.putImageData(targetImageData, 0, 0);
    if (typeof fitCanvas === "function") fitCanvas(canvas);
    return;
  }

  const from = document.createElement("canvas");
  from.width = canvas.width;
  from.height = canvas.height;
  from.getContext("2d").drawImage(canvas, 0, 0);

  const to = document.createElement("canvas");
  to.width = w;
  to.height = h;
  to.getContext("2d").putImageData(targetImageData, 0, 0);

  if (typeof fitCanvas === "function") fitCanvas(canvas);

  const t0 = performance.now();
  const ease = (u) => {
    const x = Math.min(1, Math.max(0, u));
    return x * x * (3 - 2 * x);
  };

  await new Promise((resolve) => {
    function frame(now) {
      const u = ease((now - t0) / Math.max(durationMs, 40));
      const t = Math.min(1, u);
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.drawImage(to, 0, 0);
      ctx.globalAlpha = 1 - t;
      ctx.drawImage(from, 0, 0);
      ctx.globalAlpha = 1;
      if (t < 1) requestAnimationFrame(frame);
      else {
        ctx.putImageData(targetImageData, 0, 0);
        resolve();
      }
    }
    requestAnimationFrame(frame);
  });
}

/**
 * Load a File/Blob into ImageData (respects EXIF orientation via browser decode).
 * @param {Blob} blob
 * @returns {Promise<ImageData>}
 */
export async function blobToImageData(blob) {
  const bmp = await createImageBitmap(blob);
  try {
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  } finally {
    if (typeof bmp.close === "function") bmp.close();
  }
}

/**
 * Decode raw base64 JPEG/PNG into ImageData.
 * @param {string} b64
 * @returns {Promise<ImageData>}
 */
export async function jpegBase64ToImageData(b64) {
  const raw = (b64 || "").replace(/^data:[^;]+;base64,/, "");
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: "image/jpeg" });
  return blobToImageData(blob);
}

/**
 * @param {ImageData} imageData
 * @param {number} quality 0..1
 * @returns {Promise<string>} raw base64 (no data: prefix)
 */
export async function imageDataToJpegBase64(imageData, quality = 0.97) {
  const c = document.createElement("canvas");
  c.width = imageData.width;
  c.height = imageData.height;
  const ctx = c.getContext("2d");
  ctx.putImageData(imageData, 0, 0);
  const blob = await new Promise((resolve, reject) => {
    c.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
      "image/jpeg",
      quality
    );
  });
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * @param {ImageData} imageData
 * @returns {string} object URL
 */
export function imageDataToObjectUrl(imageData) {
  const c = document.createElement("canvas");
  c.width = imageData.width;
  c.height = imageData.height;
  c.getContext("2d").putImageData(imageData, 0, 0);
  // Prefer blob URL for memory; sync path uses data URL fallback
  return c.toDataURL("image/jpeg", 0.95);
}

/** @param {ImageData} imageData */
export function cloneImageData(imageData) {
  return new ImageData(
    new Uint8ClampedArray(imageData.data),
    imageData.width,
    imageData.height
  );
}

/**
 * Manual fine-tune from uncorrected source (slider 0 = original look).
 * Optional small rotation (Horizont) + vertical keystone — not in auto pipeline.
 *
 * @param {ImageData} sourceImageData  downscaled original (no auto warp)
 * @param {{ rollDeg?: number, sL?: number, sR?: number, s?: number }} params
 * @returns {ImageData}
 */
export function applyManualTilt(sourceImageData, params = {}) {
  if (!sourceImageData) throw new Error("sourceImageData missing");
  // Always start from a clone of the original so 0/0/0 == original
  let working = cloneImageData(sourceImageData);

  let rollDeg = Number(params.rollDeg) || 0;
  rollDeg = Math.max(-8, Math.min(8, rollDeg));
  if (Math.abs(rollDeg) > 0.05) {
    const rad = (rollDeg * Math.PI) / 180;
    const rot = ks.rotateExpandCrop(working, rad);
    working = rot.imageData;
  }

  let sL = params.sL;
  let sR = params.sR;
  if (sL == null && sR == null && params.s != null) {
    sL = sR = Number(params.s) || 0;
  }
  sL = Number(sL) || 0;
  sR = Number(sR) || 0;
  sL = Math.max(-0.95, Math.min(0.95, sL));
  sR = Math.max(-0.95, Math.min(0.95, sR));

  if (Math.abs(sL) > 0.004 || Math.abs(sR) > 0.004) {
    const warped = ks.applyVerticalKeystone(working, { sL, sR }, true);
    working = warped.imageData;
  }

  return working;
}

/** Convert keystone params to UI tilt { rollDeg, s, asym }. */
export function tiltFromKeystone(keystone) {
  if (keystone == null) return { rollDeg: 0, s: 0, asym: 0 };
  if (typeof keystone === "number") {
    return { rollDeg: 0, s: Number(keystone) || 0, asym: 0 };
  }
  const sL = Number(keystone.sL) || 0;
  const sR = Number(keystone.sR) || 0;
  return {
    rollDeg: 0,
    s: (sL + sR) * 0.5,
    asym: (sR - sL) * 0.5,
  };
}
