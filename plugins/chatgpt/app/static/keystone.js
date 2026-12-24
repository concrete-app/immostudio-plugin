/**
 * Vertical keystone correction (browser).
 *
 * Symmetric (legacy):
 *   scale(v) = 1 + s * (2v - 1)
 *   xs = cx + (xd - cx) * scale(v)
 *
 * Asymmetric (left/right pull independently):
 *   s(u) = sL*(1-u) + sR*u     with u = xd/(w-1)
 *   scale(v,u) = 1 + s(u)*(2v - 1)
 *   xs = cx + (xd - cx) * scale(v,u)
 *
 * So one side can be pulled/tilted more than the other — needed when
 * wide-angle / yaw leaves left walls needing different keystone than right.
 *
 * `strength` may be a number s, or { sL, sR }, or { s, asym } (sL=s-asym, sR=s+asym).
 * Positive s widens the top (tilt-up correction).
 */

export function clampStrength(s) {
  if (s >= 1) return 0.999;
  if (s <= -1) return -0.999;
  return s;
}

/** Normalize any strength form → { sL, sR }. */
export function normalizeStrengthParams(strength) {
  if (strength == null) return { sL: 0, sR: 0 };
  if (typeof strength === "number") {
    const s = clampStrength(strength);
    return { sL: s, sR: s };
  }
  if (typeof strength === "object") {
    if (strength.sL != null || strength.sR != null) {
      const base = strength.s != null ? strength.s : strength.strength != null ? strength.strength : 0;
      return {
        sL: clampStrength(strength.sL != null ? strength.sL : base),
        sR: clampStrength(strength.sR != null ? strength.sR : base),
      };
    }
    const s = strength.s != null ? strength.s : strength.strength != null ? strength.strength : 0;
    const a = strength.asym != null ? strength.asym : strength.asymmetry != null ? strength.asymmetry : 0;
    return { sL: clampStrength(s - a), sR: clampStrength(s + a) };
  }
  return { sL: 0, sR: 0 };
}

export function meanStrength(strength) {
  const p = normalizeStrengthParams(strength);
  return 0.5 * (p.sL + p.sR);
}

export function asymmetryOf(strength) {
  const p = normalizeStrengthParams(strength);
  return 0.5 * (p.sR - p.sL);
}

export function strengthAtU(u, strength) {
  const p = normalizeStrengthParams(strength);
  const t = u < 0 ? 0 : u > 1 ? 1 : u;
  return p.sL * (1 - t) + p.sR * t;
}

export function scaleAtV(v, strength) {
  // strength here is a *scalar* local s (not params object)
  return 1 + strength * (2 * v - 1);
}

function scaleAtVU(v, u, strengthParams) {
  return scaleAtV(v, strengthAtU(u, strengthParams));
}

function isIdentityStrength(strength) {
  const p = normalizeStrengthParams(strength);
  return Math.abs(p.sL) < 1e-15 && Math.abs(p.sR) < 1e-15;
}

/**
 * Inverse-map + bilinear sample from source ImageData into a new ImageData
 * of the same size. Returns { imageData, valid: Uint8Array HxW }.
 * `strength`: number | {sL,sR} | {s,asym}
 */
export function warpVerticalKeystone(sourceImageData, strength) {
  const p = normalizeStrengthParams(strength);
  const w = sourceImageData.width;
  const h = sourceImageData.height;
  const src = sourceImageData.data;
  const out = new ImageData(w, h);
  const dst = out.data;
  const valid = new Uint8Array(w * h);
  const cx = (w - 1) * 0.5;

  if (isIdentityStrength(p)) {
    dst.set(src);
    valid.fill(1);
    return { imageData: out, valid, width: w, height: h, params: p };
  }

  for (let y = 0; y < h; y++) {
    const v = h > 1 ? y / (h - 1) : 0;
    for (let x = 0; x < w; x++) {
      const u = w > 1 ? x / (w - 1) : 0.5;
      const scale = scaleAtVU(v, u, p);
      const xs = cx + (x - cx) * scale;
      const ys = y;
      const di = (y * w + x) * 4;
      if (xs < 0 || xs > w - 1 || ys < 0 || ys > h - 1) {
        dst[di] = dst[di + 1] = dst[di + 2] = 0;
        dst[di + 3] = 0;
        valid[y * w + x] = 0;
        continue;
      }
      valid[y * w + x] = 1;
      const x0 = Math.floor(xs);
      const y0 = Math.floor(ys);
      const x1 = Math.min(x0 + 1, w - 1);
      const y1 = Math.min(y0 + 1, h - 1);
      const wx = xs - x0;
      const wy = ys - y0;
      const i00 = (y0 * w + x0) * 4;
      const i10 = (y0 * w + x1) * 4;
      const i01 = (y1 * w + x0) * 4;
      const i11 = (y1 * w + x1) * 4;
      for (let c = 0; c < 4; c++) {
        const a = src[i00 + c] * (1 - wx) * (1 - wy);
        const b = src[i10 + c] * wx * (1 - wy);
        const d = src[i01 + c] * (1 - wx) * wy;
        const e = src[i11 + c] * wx * wy;
        dst[di + c] = a + b + d + e;
      }
    }
  }
  return { imageData: out, valid, width: w, height: h, params: p };
}

/**
 * Largest-area axis-aligned rectangle fully inside valid mask.
 * Returns { x0, y0, x1, y1 } exclusive ends.
 */
export function largestValidRectangle(valid, width, height) {
  const lefts = new Int32Array(height);
  const rights = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    let L = width;
    let R = -1;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (valid[row + x]) {
        if (x < L) L = x;
        if (x > R) R = x;
      }
    }
    lefts[y] = L;
    rights[y] = R;
  }

  let bestArea = 0;
  let best = { x0: 0, y0: 0, x1: 0, y1: 0 };
  for (let top = 0; top < height; top++) {
    if (rights[top] < lefts[top]) continue;
    let L = lefts[top];
    let R = rights[top];
    for (let bottom = top; bottom < height; bottom++) {
      if (rights[bottom] < lefts[bottom]) break;
      if (lefts[bottom] > L) L = lefts[bottom];
      if (rights[bottom] < R) R = rights[bottom];
      if (L > R) break;
      const area = (R - L + 1) * (bottom - top + 1);
      if (area > bestArea) {
        bestArea = area;
        best = { x0: L, y0: top, x1: R + 1, y1: bottom + 1 };
      }
    }
  }
  return best;
}

/** Warp + crop to valid rectangle. Returns ImageData of the crop.
 *  `strength`: number | {sL,sR} | {s,asym}
 */
export function applyVerticalKeystone(sourceImageData, strength, crop = true) {
  const p = normalizeStrengthParams(strength);
  const { imageData, valid, width, height } = warpVerticalKeystone(
    sourceImageData,
    p
  );
  if (!crop || isIdentityStrength(p)) {
    return {
      imageData,
      cropBox: { x0: 0, y0: 0, x1: width, y1: height },
      params: p,
    };
  }
  const box = largestValidRectangle(valid, width, height);
  if (box.x1 <= box.x0 || box.y1 <= box.y0) {
    return {
      imageData,
      cropBox: { x0: 0, y0: 0, x1: width, y1: height },
      params: p,
    };
  }
  const cw = box.x1 - box.x0;
  const ch = box.y1 - box.y0;
  const cropped = new ImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const si = ((box.y0 + y) * width + (box.x0 + x)) * 4;
      const di = (y * cw + x) * 4;
      cropped.data[di] = imageData.data[si];
      cropped.data[di + 1] = imageData.data[si + 1];
      cropped.data[di + 2] = imageData.data[si + 2];
      cropped.data[di + 3] = imageData.data[si + 3];
    }
  }
  return { imageData: cropped, cropBox: box, params: p };
}

// ---------------------------------------------------------------------------
// Roll (CW/CCW) — level shared lean BEFORE vertical keystone s
// ---------------------------------------------------------------------------

function cloneImageData(id) {
  const out = new ImageData(id.width, id.height);
  out.data.set(id.data);
  return out;
}

function sampleBilinear(src, w, h, xs, ys) {
  if (xs < 0 || xs > w - 1 || ys < 0 || ys > h - 1) return null;
  const x0 = Math.floor(xs);
  const y0 = Math.floor(ys);
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const wx = xs - x0;
  const wy = ys - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const rgba = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    rgba[c] =
      src[i00 + c] * (1 - wx) * (1 - wy) +
      src[i10 + c] * wx * (1 - wy) +
      src[i01 + c] * (1 - wx) * wy +
      src[i11 + c] * wx * wy;
  }
  return rgba;
}

function cropByValidMask(imageData, valid) {
  const width = imageData.width;
  const height = imageData.height;
  const box = largestValidRectangle(valid, width, height);
  if (box.x1 <= box.x0 || box.y1 <= box.y0) {
    return { imageData, cropBox: { x0: 0, y0: 0, x1: width, y1: height } };
  }
  const cw = box.x1 - box.x0;
  const ch = box.y1 - box.y0;
  const cropped = new ImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const si = ((box.y0 + y) * width + (box.x0 + x)) * 4;
      const di = (y * cw + x) * 4;
      cropped.data[di] = imageData.data[si];
      cropped.data[di + 1] = imageData.data[si + 1];
      cropped.data[di + 2] = imageData.data[si + 2];
      cropped.data[di + 3] = imageData.data[si + 3];
    }
  }
  return { imageData: cropped, cropBox: box };
}

/**
 * Weighted median of angle votes (radians).
 */
function weightedMedianAngle(votes) {
  if (!votes.length) return 0;
  const sorted = votes.slice().sort((a, b) => a.angle - b.angle);
  const wsum = sorted.reduce((a, v) => a + v.w, 0);
  if (wsum <= 0) return sorted[Math.floor(sorted.length / 2)].angle;
  let acc = 0;
  for (const v of sorted) {
    acc += v.w;
    if (acc >= wsum * 0.5) return v.angle;
  }
  return sorted[sorted.length - 1].angle;
}

/**
 * Fit angle ≈ a + b * u  (u = normalized midX in [-1,1]).
 * a = shared roll (constant lean of all uprights)
 * b = keystone gradient (left vs right opposite leans)
 * Weighted least squares; optional IRLS reweight; optional hard inlier mask.
 */
function fitRollKeystoneModel(votes, width, options = {}) {
  const cx = (width - 1) * 0.5;
  const half = Math.max(1, width * 0.5);
  const pts = votes.map((v) => ({
    a: v.angle,
    u: (v.midX - cx) / half,
    w: Math.max(1e-6, v.w),
  }));
  if (pts.length < 2) {
    return { a: pts[0] ? pts[0].a : 0, b: 0, rms: 0, nInliers: pts.length };
  }

  const solve = (rows) => {
    // Normal equations for min Σ w (a + b u - y)^2
    let Sww = 0,
      Swu = 0,
      Swuu = 0,
      Swy = 0,
      Swuy = 0;
    for (const p of rows) {
      Sww += p.w;
      Swu += p.w * p.u;
      Swuu += p.w * p.u * p.u;
      Swy += p.w * p.a;
      Swuy += p.w * p.u * p.a;
    }
    const det = Sww * Swuu - Swu * Swu;
    if (Math.abs(det) < 1e-12) {
      return { a: Swy / Math.max(Sww, 1e-12), b: 0 };
    }
    const a = (Swy * Swuu - Swu * Swuy) / det;
    const b = (Sww * Swuy - Swu * Swy) / det;
    return { a, b };
  };

  let working = pts;
  if (options.inlierMask && options.inlierMask.length === pts.length) {
    const kept = pts.filter((_, i) => options.inlierMask[i]);
    if (kept.length >= 2) working = kept;
  }

  let { a, b } = solve(working);
  // One robust pass: down-weight outliers from the plane
  const resid = working.map((p) => Math.abs(p.a - (a + b * p.u)));
  const sorted = resid.slice().sort((x, y) => x - y);
  const med = sorted[Math.floor(sorted.length / 2)] || 1e-3;
  const thr = Math.max(3 * 1.4826 * med, (1.2 * Math.PI) / 180);
  const robust = working.map((p, i) => ({
    ...p,
    w: resid[i] > thr ? p.w * 0.15 : p.w,
  }));
  ({ a, b } = solve(robust));

  let wsum = 0;
  let rss = 0;
  let nInliers = 0;
  const inlierTol =
    options.inlierTolRad != null
      ? options.inlierTolRad
      : Math.max((2.5 * Math.PI) / 180, 2.5 * 1.4826 * med);
  for (const p of pts) {
    const e = p.a - (a + b * p.u);
    rss += p.w * e * e;
    wsum += p.w;
    if (Math.abs(e) <= inlierTol) nInliers++;
  }
  const rms = Math.sqrt(rss / Math.max(wsum, 1e-12));
  return { a, b, rms, nInliers };
}

/**
 * RANSAC plane fit for roll+keystone: sample pairs → a,b, score inliers.
 * Resists diagonal furniture / roof lines that poison plain WLS.
 */
function ransacRollKeystoneModel(votes, width, options = {}) {
  const minInliers = options.minInliers != null ? options.minInliers : 3;
  const tolRad =
    options.tolRad != null ? options.tolRad : (2.8 * Math.PI) / 180;
  const cx = (width - 1) * 0.5;
  const half = Math.max(1, width * 0.5);
  const pts = votes.map((v) => ({
    a: v.angle,
    u: (v.midX - cx) / half,
    w: Math.max(1e-6, v.w),
  }));
  if (pts.length < 2) {
    return fitRollKeystoneModel(votes, width);
  }

  let best = { score: -1, mask: null };
  const n = pts.length;
  const maxTrials = Math.min(120, (n * (n - 1)) / 2 + 8);
  let trials = 0;
  for (let i = 0; i < n && trials < maxTrials; i++) {
    for (let j = i + 1; j < n && trials < maxTrials; j++) {
      trials++;
      const du = pts[j].u - pts[i].u;
      let a;
      let b;
      if (Math.abs(du) < 0.08) {
        // Nearly same column: estimate roll only
        a = (pts[i].a * pts[i].w + pts[j].a * pts[j].w) / (pts[i].w + pts[j].w);
        b = 0;
      } else {
        b = (pts[j].a - pts[i].a) / du;
        a = pts[i].a - b * pts[i].u;
        // Reject absurd keystone gradients (non-upright pairs)
        if (Math.abs(b) > 0.9) continue;
      }
      // Shared roll must stay in a phone-plausible band
      if (Math.abs(a) > (22 * Math.PI) / 180) continue;
      let score = 0;
      let nin = 0;
      const mask = new Array(n);
      for (let k = 0; k < n; k++) {
        const e = Math.abs(pts[k].a - (a + b * pts[k].u));
        const ok = e <= tolRad;
        mask[k] = ok;
        if (ok) {
          nin++;
          score += pts[k].w * (1 - e / tolRad);
        }
      }
      if (nin < minInliers) continue;
      // Prefer wide horizontal support of inliers
      let uMin = Infinity;
      let uMax = -Infinity;
      for (let k = 0; k < n; k++) {
        if (!mask[k]) continue;
        if (pts[k].u < uMin) uMin = pts[k].u;
        if (pts[k].u > uMax) uMax = pts[k].u;
      }
      const spanBonus = 0.55 + 0.45 * Math.min(1, (uMax - uMin) / 0.55);
      score *= spanBonus * (1 + 0.08 * nin);
      if (score > best.score) best = { score, mask, a, b, nin };
    }
  }

  if (!best.mask || best.score < 0) {
    return fitRollKeystoneModel(votes, width);
  }
  const refined = fitRollKeystoneModel(votes, width, {
    inlierMask: best.mask,
    inlierTolRad: tolRad,
  });
  // If RANSAC seed was better-supported, keep its a when refine collapses
  if (refined.nInliers < minInliers && best.a != null) {
    return { a: best.a, b: best.b || 0, rms: refined.rms, nInliers: best.nin };
  }
  return refined;
}

/**
 * Score lines as gravity-aligned uprights (doors/windows/wall edges).
 * Demotes ceiling rafters: upper image + steeper than wall uprights.
 * Attic rooms often poison VP/roll with long diagonal beams.
 *
 * @returns {Array<{ line, angle, angleDeg, midX, midY, span, score, isRoof }>}
 */
export function scoreUprightCandidates(linesOrTracks, width, height, options = {}) {
  const maxAngDeg = options.maxAngDeg != null ? options.maxAngDeg : 32;
  const scored = [];
  const cx = (width - 1) * 0.5;
  for (const raw of linesOrTracks || []) {
    const xs = raw.xs;
    const ys = raw.ys;
    if (!xs || xs.length < 3) continue;
    const t = {
      xs,
      ys,
      strength:
        raw.energy != null ? raw.energy : raw.strength != null ? raw.strength : 1,
    };
    const span = raw.span != null ? raw.span : trackSpanFrac(t, height);
    const lin = raw.lin != null ? raw.lin : trackLinearity(t);
    if (span < 0.07 || lin < 0.28) continue;
    const m = raw.slope != null ? raw.slope : linSlope(xs, ys);
    const angle = Math.atan(m); // 0 = vertical; + = CW lean
    const angleDeg = (angle * 180) / Math.PI;
    if (Math.abs(angleDeg) > maxAngDeg) continue;

    const midX =
      raw.midX != null
        ? raw.midX
        : xs[0] + (xs[xs.length - 1] - xs[0]) * 0.5;
    const midY =
      raw.midY != null
        ? raw.midY
        : 0.5 * (ys[0] + ys[ys.length - 1]);
    const yFrac = midY / Math.max(1, height);
    const xFrac = midX / Math.max(1, width);

    // Ceiling / roof rafter: lives high in the frame and is clearly diagonal
    const isRoof =
      (yFrac < 0.34 && Math.abs(angleDeg) > 9) ||
      (yFrac < 0.42 && Math.abs(angleDeg) > 16) ||
      (yFrac < 0.28 && Math.abs(angleDeg) > 6);

    // Wall band: windows/doors/furniture uprights sit mid-frame
    const bandW =
      yFrac >= 0.2 && yFrac <= 0.9 ? 1.15 : yFrac < 0.2 ? 0.35 : 0.55;

    // Verticality: Gaussian preference around 0° (σ ≈ 9°)
    const vertW = Math.exp(-0.5 * (angleDeg / 9) ** 2);

    // Longer tracks more trustworthy
    const spanW = 0.35 + 0.65 * Math.min(1, span / 0.28);

    // Slight prefer tracks not glued to left/right border (frame edges / crop)
    const edgeW =
      xFrac > 0.04 && xFrac < 0.96 ? 1 : 0.55;

    const energy = t.strength || 1;
    const eW = 0.55 + 0.45 * Math.min(1, energy / 25);

    let score = spanW * vertW * bandW * edgeW * eW;
    if (isRoof) score *= 0.06; // nearly kill roof rafters for roll family

    scored.push({
      line: raw,
      id: raw.id,
      angle,
      angleDeg,
      midX,
      midY,
      span,
      score,
      isRoof,
      w: score,
      m,
      side: midX < cx ? "L" : "R",
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

/**
 * Keep non-roof uprights; if too few, gradually re-admit steeper non-roof lines.
 */
function selectUprightVotes(scored, minVotes = 3) {
  const nonRoof = scored.filter((s) => !s.isRoof && s.score > 0.08);
  // Prefer strongly vertical non-roof first
  let picks = nonRoof.filter((s) => Math.abs(s.angleDeg) <= 10);
  if (picks.length < minVotes) {
    picks = nonRoof.filter((s) => Math.abs(s.angleDeg) <= 16);
  }
  if (picks.length < minVotes) {
    picks = nonRoof.slice();
  }
  // Still too few: allow mild roof only as last resort (attic-only scenes)
  if (picks.length < minVotes) {
    picks = scored.filter((s) => Math.abs(s.angleDeg) <= 18).slice(0, 12);
  }
  // Cap to best-scoring set so weak diagonals don't dilute
  picks = picks.slice().sort((a, b) => b.score - a.score).slice(0, 14);
  return picks;
}

/**
 * Estimate phone roll (radians from image vertical) from upright edge tracks.
 * Positive = lines lean clockwise (image y-down).
 *
 * Separates roll from keystone/pitch: fit angle_i ≈ θ_roll + b·u_i
 * where u is normalized horizontal position. θ_roll is the shared lean of the
 * room; b absorbs converging verticals. Works on rectangular phone stills
 * (after rotateExpandCrop) using only scene lines — not the frame border.
 *
 * Level: rotateExpandCrop(src, +θ).  Inject lean θ for QA: rotateExpandCrop(src, −θ).
 */
export function estimateRollAngle(linesOrTracks, width, height, options = {}) {
  const minVotes = options.minVotes != null ? options.minVotes : 3;
  const maxDeg = options.maxDeg != null ? options.maxDeg : 15;
  const deadbandDeg = options.deadbandDeg != null ? options.deadbandDeg : 0.35;
  const messages = [];
  const cx = (width - 1) * 0.5;

  const scored = scoreUprightCandidates(linesOrTracks, width, height, {
    maxAngDeg: options.maxVoteDeg != null ? options.maxVoteDeg : 32,
  });
  const votes = selectUprightVotes(scored, minVotes).map((s) => ({
    angle: s.angle,
    w: Math.max(0.05, s.score),
    m: s.m,
    midX: s.midX,
    side: s.side,
    id: s.id,
    isRoof: s.isRoof,
  }));

  const nRoofKill = scored.filter((s) => s.isRoof).length;
  messages.push(
    `Roll votes: ${votes.length} uprights` +
      (nRoofKill ? ` (demoted ${nRoofKill} roof/rafter-like)` : "") +
      ` from ${scored.length} scored.`
  );
  if (votes.length < minVotes) {
    messages.push(`Roll: need ≥${minVotes} votes — skip (θ=0).`);
    return {
      angleRad: 0,
      angleDeg: 0,
      ok: false,
      nUsed: votes.length,
      messages,
      method: "roll-need-votes",
      uprightIds: votes.map((v) => v.id).filter((x) => x != null),
    };
  }

  // Spatial rebalance: left / center / right bins get equal total weight so a
  // busy wall doesn't dominate over a clean opposite upright.
  const binOf = (midX) => {
    const u = (midX - cx) / Math.max(1, width * 0.5); // ~[-1,1]
    if (u < -0.28) return 0;
    if (u > 0.28) return 2;
    return 1;
  };
  const bins = [[], [], []];
  for (const v of votes) bins[binOf(v.midX)].push(v);
  const nBins = bins.filter((b) => b.length > 0).length;
  if (nBins >= 2) {
    for (const b of bins) {
      if (!b.length) continue;
      const sw = b.reduce((s, v) => s + v.w, 0) || 1;
      const target = 1 / nBins;
      for (const v of b) v.w = (v.w / sw) * target;
    }
    messages.push(
      `Roll spatial bins L/C/R: ${bins.map((b) => b.length).join("/")}`
    );
  }

  // Drop extreme angle outliers vs median before plane fit
  const seed = weightedMedianAngle(votes);
  const absDev = votes.map((v) => Math.abs(v.angle - seed)).sort((a, b) => a - b);
  const mad = absDev[Math.floor(absDev.length / 2)] || 1e-6;
  const thr = Math.max(3.0 * 1.4826 * mad, (3.5 * Math.PI) / 180);
  let inliers = votes.filter((v) => Math.abs(v.angle - seed) <= thr);
  if (inliers.length < minVotes) {
    inliers = votes;
    messages.push(`Roll: MAD loose — using all ${votes.length} votes for plane fit.`);
  }

  // Prefer RANSAC when we have enough candidates (resists residual clutter)
  const model =
    inliers.length >= 3
      ? ransacRollKeystoneModel(inliers, width, {
          minInliers: Math.min(3, minVotes),
          tolRad: Math.max((2.2 * Math.PI) / 180, 2.0 * 1.4826 * mad),
        })
      : fitRollKeystoneModel(inliers, width);
  let ang = model.a;
  const pitchDeg = (model.b * 180) / Math.PI;
  const rmsDeg = (model.rms * 180) / Math.PI;
  messages.push(
    `Roll plane: θ=${((ang * 180) / Math.PI).toFixed(2)}° pitchGrad≈${pitchDeg.toFixed(2)}° ` +
      `rms=${rmsDeg.toFixed(2)}° n=${inliers.length}` +
      (model.nInliers != null ? ` inl=${model.nInliers}` : "")
  );

  // Require some horizontal spread so "b" is identifiable (else fall back to median)
  const us = inliers.map((v) => (v.midX - cx) / Math.max(1, width * 0.5));
  const uMin = Math.min(...us);
  const uMax = Math.max(...us);
  let method = inliers.length >= 3 ? "roll-ransac" : "roll-plane";
  if (uMax - uMin < 0.22) {
    ang = weightedMedianAngle(inliers);
    method = "roll-median-narrow";
    messages.push(
      `Roll: narrow midX span — median ${((ang * 180) / Math.PI).toFixed(2)}°`
    );
  }

  // When strong pitch gradient, also compute bin-balanced median as cross-check
  const medAng = weightedMedianAngle(inliers);
  const medDeg = (medAng * 180) / Math.PI;
  if (
    Math.abs(pitchDeg) > 5 &&
    Math.abs(((ang * 180) / Math.PI) - medDeg) > 1.25 &&
    Math.abs(medDeg) < Math.abs((ang * 180) / Math.PI)
  ) {
    // Pitch-heavy scenes: median of wall uprights often less biased than a noisy plane intercept
    messages.push(
      `Roll: pitchGrad large — prefer wall median ${medDeg.toFixed(2)}° over plane ${((ang * 180) / Math.PI).toFixed(2)}°`
    );
    ang = medAng;
    method = "roll-median-pitch";
  }

  // High RMS → low confidence
  const nInl = model.nInliers != null ? model.nInliers : inliers.length;
  const confident =
    rmsDeg <= 3.5 ||
    (rmsDeg <= 5.0 && nInl >= Math.max(minVotes, 3)) ||
    method === "roll-median-pitch";

  const maxRad = (maxDeg * Math.PI) / 180;
  const rawAng = ang;
  if (ang > maxRad) ang = maxRad;
  if (ang < -maxRad) ang = -maxRad;
  const deg = (ang * 180) / Math.PI;
  const rawDeg = (rawAng * 180) / Math.PI;
  if (Math.abs(deg) < deadbandDeg) {
    messages.push(
      `Roll: |θ|=${Math.abs(deg).toFixed(2)}° < deadband ${deadbandDeg}° — treat as level.`
    );
    return {
      angleRad: 0,
      angleDeg: 0,
      ok: false,
      nUsed: inliers.length,
      messages,
      method: "roll-deadband",
      rawDeg,
      pitchGradDeg: pitchDeg,
      rmsDeg,
      confident: true,
      uprightIds: inliers.map((v) => v.id).filter((x) => x != null),
    };
  }
  messages.push(
    `Roll: θ=${deg >= 0 ? "+" : ""}${deg.toFixed(2)}° (${method}` +
      `${confident ? "" : ", low-conf"}) — level with rotateExpandCrop(+θ).`
  );
  return {
    angleRad: ang,
    angleDeg: deg,
    ok: true,
    nUsed: inliers.length,
    messages,
    method,
    rawDeg,
    pitchGradDeg: pitchDeg,
    rmsDeg,
    confident,
    uprightIds: inliers.map((v) => v.id).filter((x) => x != null),
  };
}

/**
 * Rotate image about center by angleRad (CCW positive for content, canvas/math convention).
 * To LEVEL a photo after estimateRollAngle (θ), call with +θ and expand:true.
 *
 * Options:
 *   expand: true  — grow canvas so all source pixels fit (no content crop; margins empty)
 *   crop: true    — after same-size rotate, tight crop to valid pixels (legacy; loses framing)
 * Prefer expand for phone-roll leveling; crop=false+expand=false keeps size and blacks corners.
 */
export function rotateImageData(sourceImageData, angleRad, { crop = true, expand = false } = {}) {
  const a = angleRad;
  const w = sourceImageData.width;
  const h = sourceImageData.height;
  if (Math.abs(a) < 1e-8) {
    return {
      imageData: cloneImageData(sourceImageData),
      angleRad: 0,
      cropBox: { x0: 0, y0: 0, x1: w, y1: h },
    };
  }
  const src = sourceImageData.data;
  const cx = (w - 1) * 0.5;
  const cy = (h - 1) * 0.5;
  // Inverse rotation (dest → source)
  const cosI = Math.cos(-a);
  const sinI = Math.sin(-a);

  let outW = w;
  let outH = h;
  let ocx = cx;
  let ocy = cy;
  if (expand) {
    const cosA = Math.abs(Math.cos(a));
    const sinA = Math.abs(Math.sin(a));
    outW = Math.max(1, Math.ceil(w * cosA + h * sinA));
    outH = Math.max(1, Math.ceil(w * sinA + h * cosA));
    ocx = (outW - 1) * 0.5;
    ocy = (outH - 1) * 0.5;
  }

  const out = new ImageData(outW, outH);
  const dst = out.data;
  const valid = new Uint8Array(outW * outH);

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const dx = x - ocx;
      const dy = y - ocy;
      const xs = cx + dx * cosI - dy * sinI;
      const ys = cy + dx * sinI + dy * cosI;
      const di = (y * outW + x) * 4;
      const rgba = sampleBilinear(src, w, h, xs, ys);
      if (!rgba) {
        dst[di] = dst[di + 1] = dst[di + 2] = 0;
        dst[di + 3] = 0;
        valid[y * outW + x] = 0;
        continue;
      }
      valid[y * outW + x] = 1;
      dst[di] = rgba[0];
      dst[di + 1] = rgba[1];
      dst[di + 2] = rgba[2];
      dst[di + 3] = rgba[3];
    }
  }

  if (expand) {
    return {
      imageData: out,
      angleRad: a,
      cropBox: { x0: 0, y0: 0, x1: outW, y1: outH },
      valid,
      expanded: true,
    };
  }
  if (!crop) {
    return {
      imageData: out,
      angleRad: a,
      cropBox: { x0: 0, y0: 0, x1: outW, y1: outH },
      valid,
    };
  }
  const cropped = cropByValidMask(out, valid);
  return { imageData: cropped.imageData, angleRad: a, cropBox: cropped.cropBox };
}

/**
 * Rotate about center, grow canvas so no content is lost, then crop to the
 * largest axis-aligned rectangle of fully valid pixels.
 *
 * Result is always a perfect rectangular bitmap (like a phone still) — no
 * black wedges. Scene content may still be rolled/keystoned inside that frame;
 * that is what estimateRollAngle / keystone must fix from line geometry alone.
 *
 * Level a photo with lean θ: rotateExpandCrop(src, +θ).
 * Inject lean θ for QA: rotateExpandCrop(src, −θ) so content leans +θ.
 */
export function rotateExpandCrop(sourceImageData, angleRad) {
  const w = sourceImageData.width;
  const h = sourceImageData.height;
  if (Math.abs(angleRad) < 1e-8) {
    return {
      imageData: cloneImageData(sourceImageData),
      angleRad: 0,
      cropBox: { x0: 0, y0: 0, x1: w, y1: h },
    };
  }
  const rotated = rotateImageData(sourceImageData, angleRad, {
    expand: true,
    crop: false,
  });
  const valid =
    rotated.valid ||
    (() => {
      // Fallback: treat non-transparent as valid
      const v = new Uint8Array(rotated.imageData.width * rotated.imageData.height);
      const d = rotated.imageData.data;
      for (let i = 0, p = 0; i < v.length; i++, p += 4) {
        v[i] = d[p + 3] > 8 ? 1 : 0;
      }
      return v;
    })();
  const cropped = cropByValidMask(rotated.imageData, valid);
  return {
    imageData: cropped.imageData,
    angleRad,
    cropBox: cropped.cropBox,
    expandedSize: {
      width: rotated.imageData.width,
      height: rotated.imageData.height,
    },
  };
}

/**
 * Smoothly animate roll leveling: interpolate 0 → targetAngleRad, then return
 * the final rotateExpandCrop result (perfect rectangle).
 *
 * Intermediate frames use expand-only rotate (no crop) so the scene visibly turns;
 * the last frame crops to the largest valid rect.
 *
 * @returns {Promise<{ cancelled: boolean, imageData?: ImageData, angleRad?: number }>}
 */
export async function animateRollLevel(
  ctx,
  sourceImageData,
  targetAngleRad,
  options = {}
) {
  const {
    durationMs = 900,
    reducedMotion = false,
    onProgress = null,
    tokenRef = null,
    fitCanvas = null, // optional (canvas) => void for display sizing
  } = options;
  const token0 = tokenRef ? tokenRef.n : 0;
  const cancelled = () => tokenRef && tokenRef.n !== token0;

  const ease = (u) => {
    const x = Math.min(1, Math.max(0, u));
    return x * x * (3 - 2 * x);
  };

  const paintAngle = (a) => {
    if (cancelled() || !ctx) return;
    // During motion: expand only (stable-ish framing); final call crops.
    const mid = rotateImageData(sourceImageData, a, { expand: true, crop: false });
    const id = mid.imageData;
    ctx.canvas.width = id.width;
    ctx.canvas.height = id.height;
    ctx.putImageData(id, 0, 0);
    if (typeof fitCanvas === "function") fitCanvas(ctx.canvas);
  };

  if (Math.abs(targetAngleRad) < 1e-8) {
    const final0 = rotateExpandCrop(sourceImageData, 0);
    if (ctx) {
      ctx.canvas.width = final0.imageData.width;
      ctx.canvas.height = final0.imageData.height;
      ctx.putImageData(final0.imageData, 0, 0);
      if (typeof fitCanvas === "function") fitCanvas(ctx.canvas);
    }
    if (onProgress) onProgress(1, "level");
    return { cancelled: false, imageData: final0.imageData, angleRad: 0 };
  }

  if (reducedMotion) {
    const final = rotateExpandCrop(sourceImageData, targetAngleRad);
    if (ctx) {
      ctx.canvas.width = final.imageData.width;
      ctx.canvas.height = final.imageData.height;
      ctx.putImageData(final.imageData, 0, 0);
      if (typeof fitCanvas === "function") fitCanvas(ctx.canvas);
    }
    if (onProgress) onProgress(1, "level");
    return {
      cancelled: false,
      imageData: final.imageData,
      angleRad: targetAngleRad,
    };
  }

  const t0 = performance.now();
  const dur = Math.max(durationMs, 120);
  await new Promise((resolve) => {
    function frame(now) {
      if (cancelled()) {
        resolve();
        return;
      }
      const u = ease((now - t0) / dur);
      const t = Math.min(1, u);
      const a = targetAngleRad * t;
      paintAngle(a);
      if (onProgress) {
        const deg = (a * 180) / Math.PI;
        onProgress(
          t,
          `Rotate ${deg >= 0 ? "+" : ""}${deg.toFixed(1)}°`
        );
      }
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    }
    requestAnimationFrame(frame);
  });

  if (cancelled()) return { cancelled: true };

  // Final: expand + crop to perfect rectangle
  const final = rotateExpandCrop(sourceImageData, targetAngleRad);
  if (ctx) {
    ctx.canvas.width = final.imageData.width;
    ctx.canvas.height = final.imageData.height;
    ctx.putImageData(final.imageData, 0, 0);
    if (typeof fitCanvas === "function") fitCanvas(ctx.canvas);
  }
  if (onProgress) onProgress(1, "level done");
  return {
    cancelled: false,
    imageData: final.imageData,
    angleRad: targetAngleRad,
  };
}

// ---------------------------------------------------------------------------
// Vertical vanishing point — true 3D uprights (not "steep in the bitmap")
// ---------------------------------------------------------------------------

/** Homogeneous line ax+by+c=0 through endpoints (x0,y0)-(x1,y1), unit normal. */
function lineHomogeneous(x0, y0, x1, y1) {
  let a = y0 - y1;
  let b = x1 - x0;
  let c = x0 * y1 - x1 * y0;
  const n = Math.hypot(a, b);
  if (n < 1e-9) return null;
  a /= n;
  b /= n;
  c /= n;
  return { a, b, c, len: Math.hypot(x1 - x0, y1 - y0) };
}

function lineFromTrackLike(L) {
  const xs = L.xs;
  const ys = L.ys;
  if (!xs || xs.length < 2) return null;
  return lineHomogeneous(xs[0], ys[0], xs[xs.length - 1], ys[ys.length - 1]);
}

/** Intersection of two homogeneous lines → finite point or null if parallel. */
function intersectHomLines(l1, l2) {
  const x = l1.b * l2.c - l2.b * l1.c;
  const y = l2.a * l1.c - l1.a * l2.c;
  const w = l1.a * l2.b - l2.a * l1.b;
  if (Math.abs(w) < 1e-10) return null;
  return { x: x / w, y: y / w };
}

/** Perpendicular distance from point to homogeneous line. */
function distPointToHomLine(px, py, L) {
  return Math.abs(L.a * px + L.b * py + L.c);
}

/**
 * RANSAC: find vanishing point that explains the most long edges as concurrent
 * (true 3D parallel family). Then pick the cluster that looks like **gravity
 * verticals** (not the horizontal/roof VP).
 *
 * @returns {{ ok, V:{x,y}, inlierIds, rollRad, rollDeg, messages, method }}
 */
export function estimateVerticalVanishingPoint(lines, width, height, options = {}) {
  const messages = [];
  const minInliers = options.minInliers != null ? options.minInliers : 3;
  const iterations = options.iterations != null ? options.iterations : 280;
  const distTol =
    options.distTol != null
      ? options.distTol
      : Math.max(6, Math.min(width, height) * 0.01);
  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;

  const prepared = [];
  for (const L of lines || []) {
    const hom = lineFromTrackLike(L);
    if (!hom || hom.len < Math.min(width, height) * 0.06) continue;
    const midX = L.midX != null ? L.midX : 0.5 * (L.xs[0] + L.xs[L.xs.length - 1]);
    const midY = L.midY != null ? L.midY : 0.5 * (L.ys[0] + L.ys[L.ys.length - 1]);
    const slope = L.slope != null ? L.slope : linSlope(L.xs, L.ys);
    const angDeg = (Math.atan(slope) * 180) / Math.PI;
    const yFrac = midY / Math.max(1, height);
    const isRoof =
      L.isRoof === true ||
      (yFrac < 0.34 && Math.abs(angDeg) > 9) ||
      (yFrac < 0.42 && Math.abs(angDeg) > 16);
    prepared.push({
      id: L.id,
      L: hom,
      midX,
      midY,
      span: L.span != null ? L.span : trackSpanFrac({ xs: L.xs, ys: L.ys }, height),
      energy: L.energy != null ? L.energy : 1,
      slope,
      isRoof,
      // Roof rafters get tiny weight so they rarely dominate VP
      wScale: isRoof ? 0.08 : 1,
    });
  }
  messages.push(`VP candidates: ${prepared.length} long smooth tracks.`);
  if (prepared.length < minInliers) {
    return {
      ok: false,
      V: null,
      inlierIds: [],
      rollRad: 0,
      rollDeg: 0,
      messages,
      method: "vp-need-lines",
    };
  }

  const scoreVP = (V) => {
    const inliers = [];
    let weight = 0;
    let nWall = 0;
    for (const p of prepared) {
      const d = distPointToHomLine(V.x, V.y, p.L);
      if (d <= distTol) {
        inliers.push(p);
        const ws = p.wScale != null ? p.wScale : 1;
        weight +=
          p.span *
          (0.5 + 0.5 * Math.min(1, p.energy / 30)) *
          p.L.len *
          ws;
        if (!p.isRoof) nWall++;
      }
    }
    // Need enough wall uprights — pure roof clusters are invalid gravity VPs
    if (inliers.length < minInliers || nWall < Math.min(2, minInliers)) {
      return { score: -1, inliers, weight: 0, nWall };
    }

    const dx = V.x - cx;
    const dy = V.y - cy;
    const r = Math.hypot(dx, dy) + 1e-6;
    const vertFrac = Math.abs(dy) / r;

    const mids = inliers.map((p) => p.midX).sort((a, b) => a - b);
    const midSpan = (mids[mids.length - 1] - mids[0]) / Math.max(width, 1);

    // Gravity verticals under pitch: V lies beyond the *top* of segments (y smaller)
    // or beyond the *bottom* (looking down). Prefer the dominant case.
    let above = 0;
    let below = 0;
    for (const p of inliers) {
      // ys on track: use midY as proxy; tops have smaller y
      if (V.y < p.midY - height * 0.05) above++;
      else if (V.y > p.midY + height * 0.05) below++;
    }
    const pole = Math.max(above, below) / inliers.length; // 1 = all on same side of V

    // Horizontal VP (doors/floors): V far left/right near mid height
    const horizPenalty =
      Math.abs(dx) > Math.abs(dy) * 1.25 && Math.abs(V.y - cy) < height * 0.4
        ? 0.25
        : 1;

    // Interior VP (inside/near the frame) is almost never gravity for room uprights —
    // those lie far above/below. Accidental intersections of mixed edges land inside.
    const marginX = width * 0.04;
    const marginY = height * 0.04;
    const inside =
      V.x >= -marginX &&
      V.x <= width + marginX &&
      V.y >= -marginY &&
      V.y <= height + marginY;
    // Slightly outside left/right still suspect for verticals
    const sideOutside =
      (V.x < -marginX || V.x > width + marginX) &&
      V.y >= -height * 0.15 &&
      V.y <= height * 1.15;
    const interiorPenalty = inside ? 0.08 : sideOutside ? 0.35 : 1;

    // Finite VP for pitch: not insanely far (parallel pure roll handled elsewhere)
    const diag = Math.hypot(width, height);
    const distNorm = r / diag;
    // Prefer V well outside (distNorm ≳ 0.55) but not astronomical
    const finiteBonus =
      distNorm > 0.55 && distNorm < 12
        ? 1.25
        : distNorm >= 12
          ? 0.55
          : distNorm > 0.25
            ? 0.7
            : 0.35;

    // Mean |slope| of inliers: pure verticals + mild pitch stay moderate
    let meanAbsM = 0;
    for (const p of inliers) meanAbsM += Math.abs(p.slope || 0);
    meanAbsM /= Math.max(1, inliers.length);
    const slopeBonus = meanAbsM < 0.55 ? 1.1 : meanAbsM < 0.9 ? 0.85 : 0.45;

    const score =
      weight *
      (0.4 + 0.6 * vertFrac) *
      (0.45 + 0.55 * Math.min(1, midSpan / 0.3)) *
      (0.4 + 0.6 * pole) *
      horizPenalty *
      interiorPenalty *
      finiteBonus *
      slopeBonus *
      (1 + 0.15 * inliers.length);

    return {
      score,
      inliers,
      weight,
      vertFrac,
      midSpan,
      pole,
      above,
      below,
      inside,
      distNorm,
    };
  };

  let best = { score: -1, V: null, inliers: [] };
  const ranked = [];
  const n = prepared.length;
  // Exhaustive pairs when N is small (typical); else RANSAC strides
  let trials = 0;
  const consider = (V) => {
    if (!V || !Number.isFinite(V.x) || !Number.isFinite(V.y)) return;
    if (Math.abs(V.x) > width * 20 || Math.abs(V.y) > height * 20) return;
    trials++;
    const sc = scoreVP(V);
    if (sc.score > 0) {
      ranked.push({ score: sc.score, V, inliers: sc.inliers, meta: sc });
    }
    if (sc.score > best.score) {
      best = { score: sc.score, V, inliers: sc.inliers, meta: sc };
    }
  };
  if (n <= 40) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        consider(intersectHomLines(prepared[i].L, prepared[j].L));
      }
    }
  } else {
    for (let t = 0; t < iterations; t++) {
      const i = (t * 7 + 3) % n;
      const j = (t * 13 + 11) % n;
      if (i === j) continue;
      consider(intersectHomLines(prepared[i].L, prepared[j].L));
    }
  }
  // Prefer "looking up" VPs (V above segments) — common for interior pitch-up.
  // Strong bonus: take best among above-VPs if within 70% of global best score.
  if (ranked.length) {
    ranked.sort((a, b) => b.score - a.score);
    const globalBest = ranked[0].score;
    const abovePool = ranked.filter(
      (c) => c.meta && c.meta.above > c.meta.below && c.score >= globalBest * 0.55
    );
    if (abovePool.length) {
      abovePool.sort((a, b) => b.score - a.score);
      best = abovePool[0];
    } else {
      best = ranked[0];
    }
  }
  messages.push(
    `VP search: ${trials} intersections, picked score=${best.score.toFixed(1)} ` +
      `(above=${best.meta ? best.meta.above : "?"}/${best.inliers.length}).`
  );

  if (!best.V || best.inliers.length < minInliers) {
    return {
      ok: false,
      V: null,
      inlierIds: [],
      rollRad: 0,
      rollDeg: 0,
      messages,
      method: "vp-no-consensus",
    };
  }

  // Refine V: least-squares intersection of inlier lines (homogeneous LS)
  // Solve min ||A v|| with v=[x,y,1], A rows = [a,b,c]
  const inl = best.inliers;
  let sxx = 0,
    sxy = 0,
    syy = 0,
    sxz = 0,
    syz = 0;
  for (const p of inl) {
    const a = p.L.a;
    const b = p.L.b;
    const c = p.L.c;
    sxx += a * a;
    sxy += a * b;
    syy += b * b;
    sxz += a * (-c);
    syz += b * (-c);
  }
  const det = sxx * syy - sxy * sxy;
  let V = best.V;
  if (Math.abs(det) > 1e-10) {
    V = {
      x: (sxz * syy - sxy * syz) / det,
      y: (sxx * syz - sxy * sxz) / det,
    };
  }
  // Re-score refined V
  const refined = scoreVP(V);
  if (refined.inliers.length >= minInliers) {
    best = { score: refined.score, V, inliers: refined.inliers, meta: refined };
  }

  const inlierIds = best.inliers.map((p) => p.id);
  // Roll for rotateExpandCrop(+rollRad): move V onto the image vertical through center.
  // Empirically on hard pitch-up interiors: rotate by −atan2(dx, −dy) when V is above.
  const dx = V.x - cx;
  const dy = V.y - cy;
  let rollRad = -Math.atan2(dx, -dy);
  if (best.meta && best.meta.below > best.meta.above) {
    rollRad = -Math.atan2(dx, dy);
  }
  while (rollRad > Math.PI / 2) rollRad -= Math.PI;
  while (rollRad < -Math.PI / 2) rollRad += Math.PI;
  const maxDeg = options.maxDeg != null ? options.maxDeg : 22;
  const maxRad = (maxDeg * Math.PI) / 180;
  const rawRollRad = rollRad;
  const rawRollDeg = (rawRollRad * 180) / Math.PI;
  let clamped = false;
  if (rollRad > maxRad) {
    rollRad = maxRad;
    clamped = true;
  }
  if (rollRad < -maxRad) {
    rollRad = -maxRad;
    clamped = true;
  }
  const rollDeg = (rollRad * 180) / Math.PI;

  // Mean lean of VP inliers (should agree with VP roll if V is real gravity VP)
  let meanLean = 0;
  let leanW = 0;
  for (const p of best.inliers) {
    const ang = Math.atan(p.slope || 0);
    const w = Math.max(0.05, p.span || 0.1);
    meanLean += ang * w;
    leanW += w;
  }
  meanLean = leanW > 0 ? meanLean / leanW : 0;
  const meanLeanDeg = (meanLean * 180) / Math.PI;
  const leanDisagree = Math.abs(rawRollDeg - meanLeanDeg);

  messages.push(
    `VP vertical: V=(${V.x.toFixed(0)},${V.y.toFixed(0)}) inliers=${inlierIds.length} ` +
      `ids=[${inlierIds.join(",")}] roll=${rollDeg >= 0 ? "+" : ""}${rollDeg.toFixed(2)}° ` +
      `raw=${rawRollDeg >= 0 ? "+" : ""}${rawRollDeg.toFixed(2)}° ` +
      `lean≈${meanLeanDeg >= 0 ? "+" : ""}${meanLeanDeg.toFixed(2)}° ` +
      `vertFrac=${(best.meta && best.meta.vertFrac != null ? best.meta.vertFrac : 0).toFixed(2)}` +
      `${best.meta && best.meta.inside ? " INSIDE" : ""}` +
      `${clamped ? " CLAMPED" : ""}`
  );

  const deadbandDeg = options.deadbandDeg != null ? options.deadbandDeg : 0.35;
  const diag = Math.hypot(width, height);
  const vpDist = Math.hypot(V.x - cx, V.y - cy);
  // Near-infinite VP (lines almost parallel) → roll from VP is unstable; caller should plane-fit inliers
  const finiteVP = vpDist < diag * 8;
  const inside = !!(best.meta && best.meta.inside);
  // Only trust VP roll when V is a plausible exterior gravity pole and agrees with inlier lean
  const okRoll =
    finiteVP &&
    !inside &&
    !clamped &&
    Math.abs(rollDeg) >= deadbandDeg &&
    leanDisagree <= 6.0 &&
    Math.abs(meanLeanDeg) < 14 &&
    vpDist >= Math.min(width, height) * 0.35;

  if (!finiteVP) {
    messages.push(
      `VP nearly at infinity (dist=${(vpDist / diag).toFixed(1)}·diag) — roll from mean lean of inliers instead.`
    );
  } else if (inside) {
    messages.push(
      `VP inside/near frame — ignore for roll (use plane fit); keep inliers for keystone only.`
    );
  } else if (clamped) {
    messages.push(
      `VP roll clamped at ±${maxDeg}° (raw ${rawRollDeg.toFixed(1)}°) — treat as unreliable; use plane fit.`
    );
  } else if (leanDisagree > 6.0 || Math.abs(meanLeanDeg) >= 14) {
    messages.push(
      `VP roll vs inlier lean disagree by ${leanDisagree.toFixed(1)}° ` +
        `(lean ${meanLeanDeg.toFixed(1)}°) — use plane fit.`
    );
  } else if (!okRoll && Math.abs(rollDeg) < deadbandDeg) {
    messages.push(`VP roll within deadband — treat as level.`);
  }

  return {
    ok: true,
    V,
    inlierIds,
    rollRad: okRoll ? rollRad : 0,
    rollDeg: okRoll ? rollDeg : 0,
    rawRollDeg,
    applyRoll: okRoll,
    messages,
    method: !finiteVP
      ? "vp-infinity"
      : inside
        ? "vp-interior"
        : okRoll
          ? "vp-ransac"
          : "vp-untrusted",
    nInliers: inlierIds.length,
    vpDist,
    inside,
    clamped,
    meanLeanDeg,
  };
}

/**
 * Weighted median lean of wall uprights only (roof rafters excluded).
 */
function nearVerticalMedianRoll(lines, width, height, options = {}) {
  const maxNearDeg = options.maxNearDeg != null ? options.maxNearDeg : 10;
  const scored = scoreUprightCandidates(lines, width, height, {
    maxAngDeg: maxNearDeg + 4,
  });
  const votes = selectUprightVotes(scored, 2).filter(
    (s) => !s.isRoof && Math.abs(s.angleDeg) <= maxNearDeg
  );
  if (votes.length < 2) {
    return { ok: false, angleRad: 0, angleDeg: 0, n: votes.length };
  }
  const ang = weightedMedianAngle(
    votes.map((s) => ({ angle: s.angle, w: s.score }))
  );
  return {
    ok: true,
    angleRad: ang,
    angleDeg: (ang * 180) / Math.PI,
    n: votes.length,
    ids: votes.map((v) => v.id).filter((x) => x != null),
  };
}

/**
 * Residual roll after applying leveling angle, measured on the *same* wall uprights
 * (no re-detect). Points are rotated with the same convention as rotateExpandCrop.
 * This is the product residual: “are these uprights plumb after level?”
 */
export function residualRollAfterLevel(lines, width, height, appliedAngleRad, options = {}) {
  const scored = scoreUprightCandidates(lines, width, height, {
    maxAngDeg: options.maxAngDeg != null ? options.maxAngDeg : 32,
  });
  const walls = selectUprightVotes(scored, 2).filter((s) => !s.isRoof);
  if (walls.length < 2) {
    return {
      residualDeg: 0,
      ok: false,
      method: "residual-need-uprights",
      n: walls.length,
    };
  }
  const a = appliedAngleRad || 0;
  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const xf = walls.map((sc) => {
    const xs = [];
    const ys = [];
    const src = sc.line;
    for (let i = 0; i < src.xs.length; i++) {
      const x = src.xs[i] - cx;
      const y = src.ys[i] - cy;
      // Same forward rotation as canvas/rotateExpandCrop(+a)
      xs.push(cosA * x - sinA * y + cx);
      ys.push(sinA * x + cosA * y + cy);
    }
    return {
      ...src,
      xs,
      ys,
      midX: (xs[0] + xs[xs.length - 1]) * 0.5,
      midY: (ys[0] + ys[ys.length - 1]) * 0.5,
      slope: null,
      isRoof: false,
    };
  });
  const plane = estimateRollAngle(xf, width, height, {
    deadbandDeg: options.deadbandDeg != null ? options.deadbandDeg : 0.2,
    maxDeg: options.maxDeg != null ? options.maxDeg : 18,
    minVotes: 2,
  });
  const residualDeg = plane.ok
    ? plane.angleDeg
    : plane.rawDeg != null
      ? plane.rawDeg
      : 0;
  return {
    residualDeg,
    ok: true,
    method: plane.method || "residual-geo",
    n: walls.length,
    plane,
  };
}

/**
 * Hybrid phone-roll: upright-family plane is primary.
 * VP only when it agrees with plane on wall uprights (not roof beams).
 *
 * @returns {{ angleRad, angleDeg, ok, method, messages, vp, plane, near }}
 */
export function choosePhoneRoll(lines, width, height, options = {}) {
  const messages = [];
  const deadbandDeg = options.deadbandDeg != null ? options.deadbandDeg : 0.35;
  const maxDeg = options.maxDeg != null ? options.maxDeg : 18;
  const maxRad = (maxDeg * Math.PI) / 180;

  // Prefer wall uprights only for VP as well
  const scored = scoreUprightCandidates(lines, width, height, { maxAngDeg: 36 });
  const uprightLines = selectUprightVotes(scored, 3).map((s) => s.line);
  const vpLines = uprightLines.length >= 3 ? uprightLines : lines;

  const plane = estimateRollAngle(lines, width, height, {
    minVotes: options.minVotes != null ? options.minVotes : 3,
    maxDeg,
    deadbandDeg,
    maxVoteDeg: options.maxVoteDeg != null ? options.maxVoteDeg : 32,
  });
  messages.push(...plane.messages);

  let vp = null;
  try {
    vp = estimateVerticalVanishingPoint(vpLines, width, height, {
      minInliers: options.minInliers != null ? options.minInliers : 3,
      deadbandDeg,
      maxDeg: options.vpMaxDeg != null ? options.vpMaxDeg : 22,
    });
    messages.push(...vp.messages);
  } catch (err) {
    messages.push(`VP failed: ${String(err)}`);
  }

  const near = nearVerticalMedianRoll(lines, width, height, { maxNearDeg: 10 });
  if (near.ok) {
    messages.push(
      `Near-vertical median (walls): ${near.angleDeg >= 0 ? "+" : ""}${near.angleDeg.toFixed(2)}° (n=${near.n})`
    );
  }

  const planeOk = plane.ok && Math.abs(plane.angleRad) > 1e-6;
  const planeConf = plane.confident === true;
  const vpOk = !!(vp && vp.ok && vp.applyRoll && Math.abs(vp.rollRad) > 1e-6);

  let angleRad = 0;
  let angleDeg = 0;
  let ok = false;
  let method = "none";
  let measuredDeg = 0;

  const clampAng = (rad) => {
    let a = rad;
    if (a > maxRad) a = maxRad;
    if (a < -maxRad) a = -maxRad;
    return a;
  };

  // --- Decision tree: wall upright plane θ=a+b·u is the fundamental roll model.
  // VP atan2 is only a soft cross-check (noisy when V poorly localized).
  if (planeOk && planeConf) {
    angleRad = plane.angleRad;
    angleDeg = plane.angleDeg;
    method = plane.method;
    if (vpOk) {
      const delta = Math.abs(vp.rollDeg - plane.angleDeg);
      // Blend only when VP is close and plane is a clear non-trivial roll;
      // skip blend on mild pitch scenes where VP overestimates.
      if (
        delta <= 2.0 &&
        Math.abs(plane.angleDeg) >= 1.5 &&
        Math.abs(vp.rollDeg) <= Math.abs(plane.angleDeg) * 1.35
      ) {
        angleRad = 0.85 * plane.angleRad + 0.15 * vp.rollRad;
        angleDeg = (angleRad * 180) / Math.PI;
        method = "hybrid-plane-vp";
        messages.push(
          `Hybrid: plane+VP blend (Δ=${delta.toFixed(2)}°) → ${angleDeg >= 0 ? "+" : ""}${angleDeg.toFixed(2)}°`
        );
      } else {
        messages.push(
          `Hybrid: wall plane ${angleDeg >= 0 ? "+" : ""}${angleDeg.toFixed(2)}°` +
            (delta > 2.0 ? ` (VP Δ=${delta.toFixed(1)}° ignored)` : "")
        );
      }
    } else {
      messages.push(
        `Hybrid: wall plane ${angleDeg >= 0 ? "+" : ""}${angleDeg.toFixed(2)}°` +
          (vp && vp.method ? ` (VP ${vp.method})` : "")
      );
    }
    ok = true;
    measuredDeg = angleDeg;
  } else if (near.ok) {
    // Low-conf plane → near-vertical wall median (no roof)
    angleRad = clampAng(near.angleRad);
    angleDeg = (angleRad * 180) / Math.PI;
    measuredDeg = near.angleDeg;
    if (Math.abs(angleDeg) < deadbandDeg) {
      ok = false;
      method = "near-vert-deadband";
      angleRad = 0;
      angleDeg = 0;
      messages.push(
        `Hybrid: near-vert |θ|=${Math.abs(measuredDeg).toFixed(2)}° < deadband — skip.`
      );
    } else {
      ok = true;
      method = "near-vert-median";
      messages.push(
        `Hybrid: plane low-conf → near-vert walls ${angleDeg >= 0 ? "+" : ""}${angleDeg.toFixed(2)}°`
      );
    }
  } else if (planeOk) {
    // Unconfident plane, no good near-vert: mild shrink
    const shrink = Math.abs(plane.angleDeg) > 5 ? 0.5 : 0.85;
    angleRad = clampAng(plane.angleRad * shrink);
    angleDeg = (angleRad * 180) / Math.PI;
    measuredDeg = plane.angleDeg;
    if (Math.abs(angleDeg) < deadbandDeg) {
      ok = false;
      method = plane.method + "+shrink-deadband";
      angleRad = 0;
      angleDeg = 0;
      messages.push(`Hybrid: unconfident shrink in deadband — skip.`);
    } else {
      ok = true;
      method = plane.method + "+shrink";
      messages.push(
        `Hybrid: unconfident plane shrink×${shrink} → ${angleDeg >= 0 ? "+" : ""}${angleDeg.toFixed(2)}°`
      );
    }
  } else if (vpOk && Math.abs(vp.rollDeg) <= 6) {
    angleRad = vp.rollRad;
    angleDeg = vp.rollDeg;
    measuredDeg = angleDeg;
    ok = true;
    method = vp.method;
    messages.push(
      `Hybrid: last-resort VP ${angleDeg >= 0 ? "+" : ""}${angleDeg.toFixed(2)}°`
    );
  } else {
    measuredDeg = near.ok ? near.angleDeg : plane.rawDeg != null ? plane.rawDeg : 0;
    method = plane.method || "none";
    messages.push(`Hybrid: no roll correction (${method}).`);
  }

  return {
    angleRad: ok ? angleRad : 0,
    angleDeg: ok ? angleDeg : 0,
    ok,
    method,
    messages,
    vp,
    plane,
    near,
    measuredDeg,
    rawDeg: measuredDeg,
    uprightIds: plane.uprightIds || near.ids || [],
  };
}

/**
 * Mild radial undistort (wide-angle barrel). k>0 pulls edges out (unbarrel).
 * Inverse map with one fixed-point iteration for sampling.
 */
export function applyRadialUndistort(sourceImageData, k, { crop = true } = {}) {
  const w = sourceImageData.width;
  const h = sourceImageData.height;
  if (Math.abs(k) < 1e-8) {
    return {
      imageData: cloneImageData(sourceImageData),
      k: 0,
      cropBox: { x0: 0, y0: 0, x1: w, y1: h },
    };
  }
  const src = sourceImageData.data;
  const out = new ImageData(w, h);
  const dst = out.data;
  const valid = new Uint8Array(w * h);
  const cx = (w - 1) * 0.5;
  const cy = (h - 1) * 0.5;
  const R = Math.hypot(cx, cy) || 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Want dest p = undistorted. Source was barrel-distorted.
      // p_u = c + (p_d - c) * (1 + k * r_d^2)  ⇒ sample src at p_d given p_u
      // Iterate: start p_d = p_u, refine
      let xd = x;
      let yd = y;
      for (let it = 0; it < 4; it++) {
        const nx = (xd - cx) / R;
        const ny = (yd - cy) / R;
        const r2 = nx * nx + ny * ny;
        const f = 1 + k * r2;
        if (Math.abs(f) < 1e-8) break;
        xd = cx + (x - cx) / f;
        yd = cy + (y - cy) / f;
      }
      const di = (y * w + x) * 4;
      const rgba = sampleBilinear(src, w, h, xd, yd);
      if (!rgba) {
        dst[di] = dst[di + 1] = dst[di + 2] = 0;
        dst[di + 3] = 0;
        valid[y * w + x] = 0;
        continue;
      }
      valid[y * w + x] = 1;
      dst[di] = rgba[0];
      dst[di + 1] = rgba[1];
      dst[di + 2] = rgba[2];
      dst[di + 3] = rgba[3];
    }
  }
  if (!crop) {
    return { imageData: out, k, cropBox: { x0: 0, y0: 0, x1: w, y1: h }, valid };
  }
  const cropped = cropByValidMask(out, valid);
  return { imageData: cropped.imageData, k, cropBox: cropped.cropBox };
}

/** Signed mid-chord bow in pixels (positive = mid to the right of chord). */
function trackMidBow(t) {
  const n = t.xs.length;
  if (n < 4) return 0;
  const x0 = t.xs[0];
  const y0 = t.ys[0];
  const x1 = t.xs[n - 1];
  const y1 = t.ys[n - 1];
  const midY = 0.5 * (y0 + y1);
  let midX = t.xs[Math.floor(n / 2)];
  for (let i = 0; i < n - 1; i++) {
    if (t.ys[i] <= midY && t.ys[i + 1] >= midY) {
      const u = (midY - t.ys[i]) / Math.max(t.ys[i + 1] - t.ys[i], 1e-9);
      midX = t.xs[i] + u * (t.xs[i + 1] - t.xs[i]);
      break;
    }
  }
  const u = (midY - y0) / Math.max(y1 - y0, 1e-9);
  const chordX = x0 + u * (x1 - x0);
  return midX - chordX;
}

/**
 * Estimate mild barrel k from bow of near-vertical tracks (wide-angle).
 * Fail-open: returns k=0 if not enough curved agreement.
 */
export function estimateBarrelK(linesOrTracks, width, height, options = {}) {
  const messages = [];
  const maxAbsK = options.maxAbsK != null ? options.maxAbsK : 0.22;
  const items = linesOrTracks || [];
  const bows = [];
  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;
  const R = Math.hypot(cx, cy) || 1;
  for (const raw of items) {
    const xs = raw.xs;
    const ys = raw.ys;
    if (!xs || xs.length < 5) continue;
    const t = { xs, ys, strength: raw.energy != null ? raw.energy : 1 };
    if (trackSpanFrac(t, height) < 0.14 || trackLinearity(t) < 0.25) continue;
    if (Math.abs(linSlope(xs, ys)) > 0.6) continue;
    const bow = trackMidBow(t);
    // Midpoint radius factor: bow ~ -k * r^2 * (offset from center in x sense)
    const midY = 0.5 * (ys[0] + ys[ys.length - 1]);
    let midX = xs[Math.floor(xs.length / 2)];
    const nx = (midX - cx) / R;
    const ny = (midY - cy) / R;
    const r2 = nx * nx + ny * ny;
    if (r2 < 0.04) continue;
    // Approximate: chord is near vertical; barrel moves mid radially.
    // For vertical near side, radial x-component ≈ nx/r * bow_radial ≈ bow
    // Use: bow ≈ k * (something). Fit k_i from bow / (radial scale).
    // Simple proxy: signed bow scaled by sign of nx and r2
    if (Math.abs(nx) < 0.05) continue;
    // undistort k that reduces barrel bow: if bow has same sign as nx, edges pulled in → barrel → k>0 for unbarrel
    const kVote = bow / (nx * r2 * R * 0.85 + 1e-6);
    if (!Number.isFinite(kVote) || Math.abs(kVote) > maxAbsK * 2) continue;
    bows.push({ k: kVote, w: trackWeight(t, height) * Math.abs(bow), bow });
  }
  messages.push(`Barrel votes: ${bows.length} bowed verticals.`);
  if (bows.length < 3) {
    return { k: 0, ok: false, nUsed: bows.length, messages, method: "barrel-need-votes" };
  }
  bows.sort((a, b) => a.k - b.k);
  const wsum = bows.reduce((a, b) => a + b.w, 0);
  let acc = 0;
  let kMed = bows[Math.floor(bows.length / 2)].k;
  for (const b of bows) {
    acc += b.w;
    if (acc >= wsum * 0.5) {
      kMed = b.k;
      break;
    }
  }
  // Only correct clear barrel (same-sign majority, |k| big enough)
  const meanAbsBow = bows.reduce((a, b) => a + Math.abs(b.bow), 0) / bows.length;
  if (meanAbsBow < 1.2 || Math.abs(kMed) < 0.02) {
    messages.push(
      `Barrel: weak bow (mean|bow|=${meanAbsBow.toFixed(2)}px, k≈${kMed.toFixed(3)}) — skip.`
    );
    return { k: 0, ok: false, nUsed: bows.length, messages, method: "barrel-weak" };
  }
  if (kMed > maxAbsK) kMed = maxAbsK;
  if (kMed < -maxAbsK) kMed = -maxAbsK;
  messages.push(`Barrel: k=${kMed >= 0 ? "+" : ""}${kMed.toFixed(3)} from ${bows.length} lines.`);
  return { k: kMed, ok: true, nUsed: bows.length, messages, method: "barrel-median" };
}

// ---------------------------------------------------------------------------
// Auto: steep edges (≥45°) + consensus (same tilt → vertical together)
// ---------------------------------------------------------------------------

function linSlope(xs, ys) {
  const n = xs.length;
  if (n < 2) return 0;
  let my = 0, mx = 0;
  for (let i = 0; i < n; i++) { my += ys[i]; mx += xs[i]; }
  my /= n; mx /= n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const dy = ys[i] - my;
    num += dy * (xs[i] - mx);
    den += dy * dy;
  }
  return den < 1e-12 ? 0 : num / den;
}

/**
 * Source → dest X under (possibly asymmetric) keystone.
 * With s(u), map is implicit in xd — fixed-point iterate.
 */
function sourceToDestX(xs, ys, width, height, strength) {
  const p = normalizeStrengthParams(strength);
  const cx = (width - 1) * 0.5;
  const out = new Float64Array(xs.length);
  for (let i = 0; i < xs.length; i++) {
    const v = height > 1 ? ys[i] / (height - 1) : 0;
    let xd = xs[i];
    for (let it = 0; it < 8; it++) {
      const u = width > 1 ? xd / (width - 1) : 0.5;
      let scale = scaleAtVU(v, u, p);
      if (Math.abs(scale) < 1e-12) scale = 1e-12;
      xd = cx + (xs[i] - cx) / scale;
    }
    out[i] = xd;
  }
  return out;
}

/** Map source polyline → dest coords under vertical keystone (same as image warp). */
export function warpPolyline(xs, ys, width, height, strength) {
  const xd = sourceToDestX(xs, ys, width, height, strength);
  return { xs: Array.from(xd), ys: ys.slice() };
}

function trackMidOffset(t, cx) {
  const midY = 0.5 * (t.ys[0] + t.ys[t.ys.length - 1]);
  let midX = t.xs[0];
  for (let i = 0; i < t.ys.length - 1; i++) {
    if (t.ys[i] <= midY && t.ys[i + 1] >= midY) {
      const u = (midY - t.ys[i]) / Math.max(t.ys[i + 1] - t.ys[i], 1e-9);
      midX = t.xs[i] + u * (t.xs[i + 1] - t.xs[i]);
      break;
    }
  }
  return midX - cx;
}

function trackDestSlope(t, width, height, strength) {
  const xd = sourceToDestX(t.xs, t.ys, width, height, strength);
  return linSlope(Array.from(xd), t.ys);
}

function trackAnalyticalS(t, width, height) {
  const cx = (width - 1) * 0.5;
  const m = linSlope(t.xs, t.ys);
  const K = trackMidOffset(t, cx);
  if (Math.abs(K) < Math.max(4, 0.02 * width)) return null;
  const s = (m * (height - 1)) / (2 * K);
  if (Math.abs(s) >= 0.95) return null;
  return s;
}

function trackSpanFrac(t, height) {
  return (t.ys[t.ys.length - 1] - t.ys[0]) / Math.max(height - 1, 1);
}

function trackLinearity(t) {
  if (t.xs.length < 3) return 0.5;
  const m = linSlope(t.xs, t.ys);
  const my = t.ys.reduce((a, b) => a + b, 0) / t.ys.length;
  const mx = t.xs.reduce((a, b) => a + b, 0) / t.xs.length;
  const b = mx - m * my;
  const errs = t.xs.map((x, i) => Math.abs(x - (m * t.ys[i] + b)));
  errs.sort((a, b) => a - b);
  const mad = errs[Math.floor(errs.length / 2)];
  return Math.max(0, Math.min(1, 1 - mad / 10));
}

function trackWeight(t, height) {
  const span = trackSpanFrac(t, height);
  const lin = trackLinearity(t);
  return t.xs.length * Math.max(t.strength, 1) * (0.35 + 0.65 * span) * (0.25 + 0.75 * lin);
}

function tracksResidual(tracks, width, height, strength) {
  if (!tracks.length) return 0;
  let num = 0, den = 0;
  for (const t of tracks) {
    const m = Math.abs(trackDestSlope(t, width, height, strength));
    const w = t.xs.length * Math.max(t.strength, 1);
    num += m * w;
    den += w;
  }
  return den > 0 ? num / den : 0;
}

function splitInliers(tracks, width, height, strength, slopeTol = 0.035) {
  const inliers = [], outliers = [];
  for (const t of tracks) {
    if (Math.abs(trackDestSlope(t, width, height, strength)) <= slopeTol) inliers.push(t);
    else outliers.push(t);
  }
  return { inliers, outliers };
}

function dedupeTracks(tracks, width, height) {
  const items = tracks.map((t) => {
    const cx = (width - 1) * 0.5;
    const midX = trackMidOffset(t, 0) + 0; // absolute mid via cx=0 offset trick
    const midY = 0.5 * (t.ys[0] + t.ys[t.ys.length - 1]);
    let mx = t.xs[0];
    for (let i = 0; i < t.ys.length - 1; i++) {
      if (t.ys[i] <= midY && t.ys[i + 1] >= midY) {
        const u = (midY - t.ys[i]) / Math.max(t.ys[i + 1] - t.ys[i], 1e-9);
        mx = t.xs[i] + u * (t.xs[i + 1] - t.xs[i]);
        break;
      }
    }
    const span = trackSpanFrac(t, height);
    const score = span * t.xs.length * Math.max(t.strength, 1) * (0.5 + 0.5 * trackLinearity(t));
    return { midX: mx, score, t };
  });
  items.sort((a, b) => b.score - a.score);
  const kept = [];
  const keptX = [];
  // Tight sep: only collapse near-identical copies of the same edge
  const minSep = Math.max(10, 0.022 * width);
  for (const it of items) {
    if (keptX.some((kx) => Math.abs(it.midX - kx) < minSep)) continue;
    kept.push(it.t);
    keptX.push(it.midX);
  }
  return kept;
}

function rowEdgePeaks(energyRow, minEnergy, maxPeaks = 32, nmsRadius = 4) {
  const w = energyRow.length;
  const peaks = [];
  for (let i = 1; i < w - 1; i++) {
    const e = energyRow[i];
    if (e < minEnergy) continue;
    if (e >= energyRow[i - 1] && e >= energyRow[i + 1]) peaks.push([i, e]);
  }
  peaks.sort((a, b) => b[1] - a[1]);
  const taken = new Uint8Array(w);
  const out = [];
  for (const [i, e] of peaks) {
    let clash = false;
    const lo = Math.max(0, i - nmsRadius);
    const hi = Math.min(w, i + nmsRadius + 1);
    for (let x = lo; x < hi; x++) if (taken[x]) { clash = true; break; }
    if (clash) continue;
    for (let x = lo; x < hi; x++) taken[x] = 1;
    out.push([i + 0.5, e]);
    if (out.length >= maxPeaks) break;
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

function linkPeaks(peaksByY, ys, thr, maxStep) {
  let active = [];
  const finished = [];
  for (const y of ys) {
    const peaks = peaksByY[y] || [];
    if (!peaks.length) { finished.push(...active); active = []; continue; }
    const used = new Array(peaks.length).fill(false);
    const newActive = [];
    active.sort((a, b) => b.length - a.length || b[b.length - 1][2] - a[a.length - 1][2]);
    for (const track of active) {
      const xPrev = track[track.length - 1][0];
      let bestJ = -1, bestD = maxStep + 1;
      for (let j = 0; j < peaks.length; j++) {
        if (used[j]) continue;
        const d = Math.abs(peaks[j][0] - xPrev);
        if (d < bestD) { bestD = d; bestJ = j; }
      }
      if (bestJ >= 0 && bestD <= maxStep) {
        used[bestJ] = true;
        track.push([peaks[bestJ][0], y, peaks[bestJ][1]]);
        newActive.push(track);
      } else finished.push(track);
    }
    for (let j = 0; j < peaks.length; j++) {
      if (used[j]) continue;
      if (peaks[j][1] >= thr * 0.95) newActive.push([[peaks[j][0], y, peaks[j][1]]]);
    }
    active = newActive;
  }
  finished.push(...active);
  return finished;
}

/**
 * Track steep color+luma edges (default |dx/dy|≤1 ≈ ≥45° from horizontal).
 * options.maxAbsSlope raises that for hard pitch (true verticals as diagonals).
 */
export function trackVerticalColorEdges(imageData, options = {}) {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;
  const rowStride = options.rowStride || 2;
  const maxStep = options.maxStep || 12;
  const maxTracks = options.maxTracks || 48;
  const minTrackFrac = options.minTrackFrac ?? 0.18;
  const maxAbsSlope = options.maxAbsSlope != null ? options.maxAbsSlope : 1.0;

  let scale = 1;
  let ww = w, wh = h;
  let src = data;
  if (Math.max(w, h) > 900) {
    scale = 900 / Math.max(w, h);
    ww = Math.max(16, Math.round(w * scale));
    wh = Math.max(16, Math.round(h * scale));
    const workCanvas = document.createElement("canvas");
    workCanvas.width = ww; workCanvas.height = wh;
    const wctx = workCanvas.getContext("2d");
    const tmp = document.createElement("canvas");
    tmp.width = w; tmp.height = h;
    tmp.getContext("2d").putImageData(imageData, 0, 0);
    wctx.drawImage(tmp, 0, 0, ww, wh);
    src = wctx.getImageData(0, 0, ww, wh).data;
  }

  const colorE = new Array(wh);
  const lumaE = new Array(wh);
  const allColor = [], allLuma = [];
  for (let y = 0; y < wh; y++) {
    const crow = new Float64Array(ww - 1);
    const lrow = new Float64Array(ww - 1);
    const base = y * ww * 4;
    for (let x = 0; x < ww - 1; x++) {
      const i = base + x * 4, j = i + 4;
      const dr = src[i] - src[j], dg = src[i + 1] - src[j + 1], db = src[i + 2] - src[j + 2];
      const ce = Math.sqrt(dr * dr + dg * dg + db * db);
      const l0 = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
      const l1 = 0.2126 * src[j] + 0.7152 * src[j + 1] + 0.0722 * src[j + 2];
      crow[x] = ce; lrow[x] = Math.abs(l1 - l0);
      allColor.push(ce); allLuma.push(lrow[x]);
    }
    colorE[y] = crow; lumaE[y] = lrow;
  }
  allColor.sort((a, b) => a - b);
  allLuma.sort((a, b) => a - b);
  const cScale = allColor[Math.floor(allColor.length * 0.9)] || 1;
  const lScale = allLuma[Math.floor(allLuma.length * 0.9)] || 1;

  const energy = new Array(wh);
  const allFused = [];
  for (let y = 0; y < wh; y++) {
    const row = new Float64Array(ww - 1);
    for (let x = 0; x < ww - 1; x++) {
      row[x] = colorE[y][x] / cScale + lumaE[y][x] / lScale;
      allFused.push(row[x]);
    }
    energy[y] = row;
  }
  for (let y = 1; y < wh - 1; y++) {
    const prev = energy[y - 1], cur = energy[y], next = energy[y + 1];
    const blurred = new Float64Array(ww - 1);
    for (let x = 0; x < ww - 1; x++) blurred[x] = (prev[x] + cur[x] + next[x]) / 3;
    energy[y] = blurred;
  }
  allFused.sort((a, b) => a - b);
  const pct = (p) => Math.max(0.15, allFused[Math.floor(allFused.length * p)] || 0.15);
  const thresholds = [...new Set([pct(0.7), pct(0.78), pct(0.85), pct(0.9)])].sort((a, b) => a - b);
  const nmsR = Math.max(3, Math.floor(ww / 70));
  const ysUp = []; for (let y = wh - 1; y >= 0; y -= rowStride) ysUp.push(y);
  const ysDown = []; for (let y = 0; y < wh; y += rowStride) ysDown.push(y);

  const allRaw = [];
  for (const thr of thresholds) {
    const peaksByY = {};
    for (let y = 0; y < wh; y++) peaksByY[y] = rowEdgePeaks(energy[y], thr, 36, nmsR);
    allRaw.push(...linkPeaks(peaksByY, ysUp, thr, maxStep));
    allRaw.push(...linkPeaks(peaksByY, ysDown, thr, maxStep));
  }

  const minLen = Math.max(6, Math.floor((minTrackFrac * wh) / rowStride));
  const inv = 1 / scale;
  const tracks = [];
  const seen = new Set();
  for (const pts of allRaw) {
    if (pts.length < minLen) continue;
    pts.sort((a, b) => a[1] - b[1]);
    const xsW = pts.map((p) => p[0]);
    const ysW = pts.map((p) => p[1]);
    const dy = ysW[ysW.length - 1] - ysW[0];
    if (dy < Math.max(8, 0.12 * wh)) continue;
    const fitM = linSlope(xsW, ysW);
    if (Math.abs(fitM) > maxAbsSlope) continue;
    const dx = xsW[xsW.length - 1] - xsW[0];
    if (Math.abs(dx) / dy > maxAbsSlope) continue;
    const xs = xsW.map((x) => x * inv);
    const yss = ysW.map((y) => y * inv);
    let meanE = 0;
    for (const p of pts) meanE += p[2];
    meanE /= pts.length;
    const key = `${Math.round(xs[0] / 8)}_${Math.round(xs[xs.length - 1] / 8)}_${Math.round((yss[0] + yss[yss.length - 1]) / 16)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tracks.push({ xs, ys: yss, strength: meanE });
  }
  tracks.sort((a, b) => b.xs.length * b.strength - a.xs.length * a.strength);
  return tracks.slice(0, maxTracks);
}

function consensusStrength(tracksIn, width, height, messages) {
  let tracks = dedupeTracks(tracksIn, width, height);
  if (tracks.length < tracksIn.length) {
    messages.push(`Deduped tracks ${tracksIn.length}→${tracks.length} (same-column copies collapsed).`);
  }
  let reliable = [];
  for (const t of tracks) {
    const span = trackSpanFrac(t, height);
    const lin = trackLinearity(t);
    if (span < 0.12 || lin < 0.25) {
      messages.push(`  prefilter drop: n=${t.xs.length} span=${Math.round(span * 100)}% lin=${lin.toFixed(2)}`);
      continue;
    }
    reliable.push(t);
  }
  if (!reliable.length) {
    reliable = tracks.slice();
    messages.push("WARN: all tracks short/wiggly; using full set anyway.");
  }

  const votes = [];
  for (const t of reliable) {
    const sEst = trackAnalyticalS(t, width, height);
    if (sEst == null) continue;
    votes.push({ t, s: sEst, w: trackWeight(t, height) });
  }
  if (votes.length) {
    messages.push(
      "Per-track strength votes (steep + reliable): " +
        votes.slice(0, 12).map((v) => (v.s >= 0 ? "+" : "") + v.s.toFixed(3)).join(", ") +
        (votes.length > 12 ? ` … (n=${votes.length})` : "")
    );
  }

  const slopeTol = Math.max(0.025, Math.min(0.055, 14 / Math.max(height, 1)));
  const candidates = [];
  for (let i = 0; i < 85; i++) candidates.push(-0.85 + (1.7 * i) / 84);
  for (const v of votes) candidates.push(v.s);

  let bestS = 0;
  let bestKey = [-1, -1, -1e9];
  let bestIn = [], bestOut = tracks.slice();

  const keyBetter = (a, b) =>
    a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));

  for (let s of candidates) {
    s = clampStrength(s);
    const { inliers, outliers } = splitInliers(tracks, width, height, s, slopeTol);
    const relIn = inliers.filter((t) => reliable.includes(t));
    const use = relIn.length ? relIn : inliers;
    const wsum = use.reduce((a, t) => a + trackWeight(t, height), 0);
    const resid = use.length ? tracksResidual(use, width, height, s) : 1;
    const key = [use.length || inliers.length, wsum, -resid];
    if (keyBetter(key, bestKey)) {
      bestKey = key;
      bestS = s;
      bestIn = inliers;
      bestOut = outliers;
    }
  }

  if (votes.length >= 2) {
    let bestCluster = [];
    for (const seed of votes) {
      const cluster = votes.filter((v) => Math.abs(v.s - seed.s) <= 0.08);
      if (
        cluster.length > bestCluster.length ||
        (cluster.length === bestCluster.length &&
          cluster.reduce((a, v) => a + v.w, 0) > bestCluster.reduce((a, v) => a + v.w, 0))
      ) {
        bestCluster = cluster;
      }
    }
    if (bestCluster.length >= 2) {
      const wsum = bestCluster.reduce((a, v) => a + v.w, 0);
      const sCluster = clampStrength(bestCluster.reduce((a, v) => a + v.s * v.w, 0) / wsum);
      const { inliers, outliers } = splitInliers(tracks, width, height, sCluster, slopeTol);
      const relIn = inliers.filter((t) => reliable.includes(t));
      const use = relIn.length ? relIn : inliers;
      const keyC = [
        use.length || inliers.length,
        use.reduce((a, t) => a + trackWeight(t, height), 0),
        use.length ? -tracksResidual(use, width, height, sCluster) : -1,
      ];
      messages.push(
        `Vote-cluster: ${bestCluster.length} tracks agree on s≈${sCluster >= 0 ? "+" : ""}${sCluster.toFixed(3)}; ` +
          `inliers after apply=${inliers.length} (reliable=${relIn.length}).`
      );
      if (keyBetter(keyC, bestKey) || (bestCluster.length >= 3 && keyC[0] >= 2 && bestKey[0] <= 1)) {
        bestKey = keyC;
        bestS = sCluster;
        bestIn = inliers;
        bestOut = outliers;
      }
    }
  }

  let method = "consensus-inliers";
  if (bestIn.length >= 1) {
    const refine = bestIn.filter((t) => reliable.includes(t));
    const set = refine.length ? refine : bestIn;
    let residual0 = tracksResidual(set, width, height, bestS);
    const lo = Math.max(-0.9, bestS - 0.1);
    const hi = Math.min(0.9, bestS + 0.1);
    for (let i = 0; i < 41; i++) {
      const s = lo + ((hi - lo) * i) / 40;
      const r = tracksResidual(set, width, height, s);
      if (r < residual0) { residual0 = r; bestS = s; }
    }
    bestS = clampStrength(bestS);
    const split = splitInliers(tracks, width, height, bestS, slopeTol);
    bestIn = split.inliers;
    bestOut = split.outliers;
  } else {
    method = "consensus-weak";
    messages.push("WARN: no strength made ≥1 track vertical; noisy fallback.");
  }

  messages.push(
    `Common denominator s=${bestS >= 0 ? "+" : ""}${bestS.toFixed(3)}: ${bestIn.length} line(s) vertical together; ` +
      `${bestOut.length} disagree.`
  );
  return { strength: bestS, inliers: bestIn, outliers: bestOut, method, all: tracks };
}

const MIN_CONSENSUS_INLIERS = 3;
const MIN_INLIER_LINEARITY = 0.38;
const MIN_INLIER_SPAN = 0.1;
const MIN_INLIER_QUALITY = 0.35;

function qualityInliers(tracks, height) {
  const good = tracks.filter((t) => {
    const lin = trackLinearity(t);
    const span = trackSpanFrac(t, height);
    const q = 0.55 * lin + 0.3 * span + 0.15 * Math.min(t.strength / 15, 1);
    if (lin < MIN_INLIER_LINEARITY) return false;
    if (span < MIN_INLIER_SPAN) return false;
    if (q < MIN_INLIER_QUALITY) return false;
    const n = t.xs.length;
    if (n >= 8) {
      const mid = Math.floor(n / 2);
      const m1 = linSlope(t.xs.slice(0, mid + 1), t.ys.slice(0, mid + 1));
      const m2 = linSlope(t.xs.slice(mid), t.ys.slice(mid));
      const a1 = (Math.atan(m1) * 180) / Math.PI;
      const a2 = (Math.atan(m2) * 180) / Math.PI;
      if (Math.abs(a1 - a2) > 32) return false;
    }
    return true;
  });
  good.sort(
    (a, b) =>
      trackSpanFrac(b, height) * b.xs.length - trackSpanFrac(a, height) * a.xs.length
  );
  return good;
}

function uniqueColumnInliers(tracks, width, height) {
  const minSep = Math.max(12, 0.04 * width);
  const items = tracks.map((t) => {
    const midY = 0.5 * (t.ys[0] + t.ys[t.ys.length - 1]);
    let midX = t.xs[0];
    for (let i = 0; i < t.ys.length - 1; i++) {
      if (t.ys[i] <= midY && t.ys[i + 1] >= midY) {
        const u = (midY - t.ys[i]) / Math.max(t.ys[i + 1] - t.ys[i], 1e-9);
        midX = t.xs[i] + u * (t.xs[i + 1] - t.xs[i]);
        break;
      }
    }
    const score =
      trackSpanFrac(t, height) * (0.5 + 0.5 * trackLinearity(t)) * t.xs.length;
    return { midX, score, t };
  });
  items.sort((a, b) => b.score - a.score);
  const kept = [];
  const keptX = [];
  for (const it of items) {
    if (keptX.some((kx) => Math.abs(it.midX - kx) < minSep)) continue;
    kept.push(it.t);
    keptX.push(it.midX);
  }
  return kept;
}

/**
 * Estimate keystone: straight steep lines → shared s (need ≥3 quality inliers).
 */
export function estimateKeystoneStrength(imageData, tracks = null) {
  const w = imageData.width;
  const h = imageData.height;
  const messages = [];
  if (!tracks) {
    tracks = trackVerticalColorEdges(imageData, { minTrackFrac: 0.14, rowStride: 2 });
  }
  messages.push(
    `Fast pass: ${tracks.length} steep polylines (≥45°; color+luma).`
  );

  if (!tracks.length) {
    messages.push("ERROR: no steep lines found. No auto correction.");
    return {
      strength: 0, tracks, nTracksUsed: 0, residualBefore: 0, residualAfter: 0,
      method: "no-tracks", ok: false, messages, tiltHint: "unknown", confidence: 0,
      inlierTracks: [], outlierTracks: [],
    };
  }

  const cx = (w - 1) * 0.5;
  let usable = tracks.filter((t) => {
    if (Math.abs(linSlope(t.xs, t.ys)) > 1.0) return false;
    if (trackLinearity(t) < 0.4) return false;
    return Math.abs(trackMidOffset(t, cx)) >= 0.04 * w;
  });
  if (!usable.length) usable = tracks.filter((t) => Math.abs(linSlope(t.xs, t.ys)) <= 1.0);

  messages.push("Each straight line votes for the s that makes it vertical:");
  for (const t of usable) {
    const m = linSlope(t.xs, t.ys);
    const K = trackMidOffset(t, cx);
    const side = K < 0 ? "L" : "R";
    const vote = trackAnalyticalS(t, w, h);
    messages.push(
      `  line ${side}: lin=${trackLinearity(t).toFixed(2)} slope=${m >= 0 ? "+" : ""}${m.toFixed(4)} K=${K >= 0 ? "+" : ""}${K.toFixed(0)} ` +
        (vote != null ? `ŝ=${vote >= 0 ? "+" : ""}${vote.toFixed(3)}` : "ŝ=—")
    );
  }

  messages.push(`Residual at s=0: ${tracksResidual(usable, w, h, 0).toFixed(5)}`);

  let cons = consensusStrength(usable, w, h, messages);
  let bestS = cons.strength;
  let rawIn = cons.inliers;
  let outliers = cons.outliers;
  let qIn = qualityInliers(rawIn, h);
  let weak = rawIn.filter((t) => !qIn.includes(t));
  if (weak.length) {
    messages.push(`Dropped ${weak.length} weak inlier(s) (quality gate).`);
    outliers = outliers.concat(weak);
  }
  let inliers = uniqueColumnInliers(qIn, w, h);
  messages.push(
    `After quality: vertical_at_s=${rawIn.length}, quality=${qIn.length}, unique_columns=${inliers.length} (need ≥${MIN_CONSENSUS_INLIERS}).`
  );

  // Subtle ladder: denser + weaker edges until ≥3 unique columns
  const subtleOpts = [
    { minTrackFrac: 0.1, rowStride: 1, maxStep: 14, maxTracks: 64 },
    { minTrackFrac: 0.08, rowStride: 1, maxStep: 16, maxTracks: 80 },
    { minTrackFrac: 0.06, rowStride: 1, maxStep: 18, maxTracks: 96 },
  ];
  for (let li = 0; li < subtleOpts.length && inliers.length < MIN_CONSENSUS_INLIERS; li++) {
    messages.push(
      `Only ${inliers.length} unique-column inlier(s) — SUBTLE level ${li + 1}…`
    );
    const extra = trackVerticalColorEdges(imageData, subtleOpts[li]);
    const pool = [...tracks, ...extra];
    tracks = pool;
    usable = pool.filter((t) => {
      if (Math.abs(linSlope(t.xs, t.ys)) > 1.0) return false;
      if (trackLinearity(t) < 0.35) return false;
      return Math.abs(trackMidOffset(t, cx)) >= 0.035 * w;
    });
    messages.push(`  subtle-${li + 1}: +${extra.length} → usable ${usable.length}.`);
    if (!usable.length) continue;
    cons = consensusStrength(usable, w, h, messages);
    bestS = cons.strength;
    rawIn = cons.inliers;
    outliers = cons.outliers;
    qIn = qualityInliers(rawIn, h);
    weak = rawIn.filter((t) => !qIn.includes(t));
    if (weak.length) outliers = outliers.concat(weak);
    inliers = uniqueColumnInliers(qIn, w, h);
    messages.push(
      `  subtle-${li + 1} result: vertical_at_s=${rawIn.length}, unique_columns=${inliers.length}.`
    );
  }

  for (const t of outliers) {
    const m = linSlope(t.xs, t.ys);
    const K = trackMidOffset(t, cx);
    messages.push(
      `  OUTLIER ${K < 0 ? "L" : "R"}: slope=${m >= 0 ? "+" : ""}${m.toFixed(4)}`
    );
  }
  for (const t of inliers) {
    const m0 = linSlope(t.xs, t.ys);
    const m1 = trackDestSlope(t, w, h, bestS);
    const K = trackMidOffset(t, cx);
    messages.push(
      `  INLIER  ${K < 0 ? "L" : "R"}: ${m0 >= 0 ? "+" : ""}${m0.toFixed(4)}→${m1 >= 0 ? "+" : ""}${m1.toFixed(4)} @ s=${bestS >= 0 ? "+" : ""}${bestS.toFixed(3)} span=${Math.round(trackSpanFrac(t, h) * 100)}%`
    );
  }

  const measure = inliers.length ? inliers : usable;
  const residualBefore = tracksResidual(measure, w, h, 0);
  const residualAfter = tracksResidual(measure, w, h, bestS);

  const taggedIn = inliers.map((t) => ({ ...t, role: "inlier" }));
  const taggedOut = outliers.map((t) => ({ ...t, role: "outlier" }));

  if (inliers.length < MIN_CONSENSUS_INLIERS) {
    messages.push(
      `ERROR: need ≥${MIN_CONSENSUS_INLIERS} distinct straight lines that share one strength; ` +
        `vertical_at_s=${rawIn.length}, unique_columns=${inliers.length}. No auto correction.`
    );
    return {
      strength: 0,
      tracks: [...taggedIn, ...taggedOut],
      nTracksUsed: inliers.length,
      residualBefore,
      residualAfter: residualBefore,
      method: "need-3-inliers",
      ok: false,
      messages,
      tiltHint: "unknown",
      confidence: 0,
      inlierTracks: taggedIn,
      outlierTracks: taggedOut,
    };
  }

  let tiltHint = "none";
  if (bestS > 0.04) {
    tiltHint = "tilt-up";
    messages.push(`OK: s=${bestS >= 0 ? "+" : ""}${bestS.toFixed(3)} tilt-UP (${inliers.length} lines).`);
  } else if (bestS < -0.04) {
    tiltHint = "tilt-down";
    messages.push(`OK: s=${bestS.toFixed(3)} tilt-DOWN (${inliers.length} lines).`);
  } else {
    messages.push(`OK: s=${bestS >= 0 ? "+" : ""}${bestS.toFixed(3)} ≈ identity.`);
  }

  const improve = residualBefore > 1e-9 ? Math.max(0, 1 - residualAfter / residualBefore) : 0.5;
  const frac = inliers.length / Math.max(usable.length, 1);
  const confidence = Math.min(1, 0.15 + 0.4 * improve + 0.3 * frac);
  messages.push(
    `Inlier residual ${residualBefore.toFixed(5)}→${residualAfter.toFixed(5)} ` +
      `(inliers=${inliers.length}, conf≈${Math.round(confidence * 100)}%).`
  );

  return {
    strength: bestS,
    tracks: [...taggedIn, ...taggedOut],
    nTracksUsed: inliers.length,
    residualBefore,
    residualAfter,
    method: cons.method,
    ok: true,
    messages,
    tiltHint,
    confidence,
    inlierTracks: taggedIn,
    outlierTracks: taggedOut,
  };
}

/** Draw H+V guide grid. */
export function drawGuides(ctx, width, height, options = {}) {
  const { showGrid = true, gridStep = 0 } = options;
  if (!showGrid) return;
  const step = gridStep > 0 ? gridStep : Math.max(20, Math.round(Math.min(width, height) / 10));
  ctx.save();
  ctx.strokeStyle = "rgba(0, 220, 255, 0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= width; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
  }
  for (let y = 0; y <= height; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
  }
  ctx.stroke();
  ctx.strokeStyle = "rgba(255, 220, 60, 0.7)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(width * 0.5 + 0.5, 0);
  ctx.lineTo(width * 0.5 + 0.5, height);
  ctx.moveTo(0, height * 0.5 + 0.5);
  ctx.lineTo(width, height * 0.5 + 0.5);
  ctx.stroke();
  ctx.restore();
}

function strokePoly(ctx, xs, ys, color, widthPx, glow) {
  if (!xs || xs.length < 2) return;
  ctx.beginPath();
  ctx.strokeStyle = "rgba(0,0,0,0.75)";
  ctx.lineWidth = widthPx + 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = widthPx;
  ctx.shadowColor = glow ? color : "transparent";
  ctx.shadowBlur = glow ? Math.max(6, widthPx) : 0;
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function lineFitMetrics(xs, ys) {
  if (xs.length < 3) return { slope: 0, mad: 999, p90: 999, maxErr: 999, halfTurn: 999 };
  const slope = linSlope(xs, ys);
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const a = mx - slope * my;
  const err = xs.map((x, i) => Math.abs(x - (a + slope * ys[i])));
  const sorted = err.slice().sort((u, v) => u - v);
  const mad = sorted[Math.floor(sorted.length / 2)];
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  const maxErr = sorted[sorted.length - 1];
  const mid = Math.floor(xs.length / 2);
  let halfTurn = 0;
  if (mid >= 2 && xs.length - mid >= 2) {
    const b1 = linSlope(xs.slice(0, mid + 1), ys.slice(0, mid + 1));
    const b2 = linSlope(xs.slice(mid), ys.slice(mid));
    halfTurn = Math.abs(((Math.atan(b1) - Math.atan(b2)) * 180) / Math.PI);
  }
  return { slope, mad, p90, maxErr, halfTurn, intercept: a };
}

/**
 * @param {{ maxAbsSlope?: number, minSpan?: number }} [opts]
 * maxAbsSlope: |dx/dy|; default 0.55 ≈29° from vertical. Use ~1.4 for hard pitch
 * (true 3D verticals can be very diagonal when looking up).
 */
function isSmoothStraight(t, width, height, opts = {}) {
  const maxAbsSlope = opts.maxAbsSlope != null ? opts.maxAbsSlope : 0.55;
  const minSpan = opts.minSpan != null ? opts.minSpan : 0.12;
  if (t.xs.length < 8) {
    return { ok: false, reason: "short", mad: 999, p90: 999, halfTurn: 999 };
  }
  const span = trackSpanFrac(t, height);
  if (span < minSpan) {
    return { ok: false, reason: "short-span", mad: 999, p90: 999, halfTurn: 999 };
  }
  const m = lineFitMetrics(t.xs, t.ys);
  // Reject near-horizontal; allow steep diagonals when maxAbsSlope is raised (VP mode)
  if (Math.abs(m.slope) > maxAbsSlope) {
    return { ok: false, reason: "diagonal", ...m };
  }
  const scale = Math.max(Math.min(width, height) / 800, 0.75);
  if (m.mad > 2.5 * scale || m.p90 > 4.5 * scale || m.maxErr > 8.0 * scale) {
    return { ok: false, reason: "rough", mad: m.mad, p90: m.p90, halfTurn: m.halfTurn };
  }
  if (m.halfTurn > 12) {
    return { ok: false, reason: "zigzag", mad: m.mad, p90: m.p90, halfTurn: m.halfTurn };
  }
  return {
    ok: true,
    reason: "ok",
    mad: m.mad,
    p90: m.p90,
    halfTurn: m.halfTurn,
    slope: m.slope,
    intercept: m.intercept,
  };
}

/**
 * Downscaled horizontal-gradient energy for raw detect visualization.
 * Returns { width, height, values: Float32Array, vmax }.
 */
export function computeVerticalEdgeEnergyPreview(imageData, maxSide = 420) {
  const sw = imageData.width;
  const sh = imageData.height;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(8, Math.round(sw * scale));
  const h = Math.max(8, Math.round(sh * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const cx = c.getContext("2d");
  const tmp = document.createElement("canvas");
  tmp.width = sw;
  tmp.height = sh;
  tmp.getContext("2d").putImageData(imageData, 0, 0);
  cx.drawImage(tmp, 0, 0, w, h);
  const data = cx.getImageData(0, 0, w, h).data;
  const values = new Float32Array(w * h);
  let vmax = 1e-6;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const j = i + 4;
      const dr = data[i] - data[j];
      const dg = data[i + 1] - data[j + 1];
      const db = data[i + 2] - data[j + 2];
      const e = Math.sqrt(dr * dr + dg * dg + db * db);
      values[y * w + x] = e;
      if (e > vmax) vmax = e;
    }
  }
  return { width: w, height: h, values, vmax, scaleX: sw / w, scaleY: sh / h };
}

function straightenTrack(t, nSamples = 24) {
  const m = lineFitMetrics(t.xs, t.ys);
  const y0 = Math.min(...t.ys);
  const y1 = Math.max(...t.ys);
  if (y1 <= y0) return t;
  const ys = [];
  const xs = [];
  for (let i = 0; i < nSamples; i++) {
    const y = y0 + ((y1 - y0) * i) / (nSamples - 1);
    ys.push(y);
    xs.push(m.intercept + m.slope * y);
  }
  return { xs, ys, strength: t.strength };
}

/** Cue 2: Sobel vertical-structure edges linked into polylines. */
function tracksFromOrientedEdges(imageData) {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;
  const gray = new Float64Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  }
  const mag = new Float64Array(w * h);
  const gxA = new Float64Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -gray[(y - 1) * w + (x - 1)] +
        gray[(y - 1) * w + (x + 1)] -
        2 * gray[y * w + (x - 1)] +
        2 * gray[y * w + (x + 1)] -
        gray[(y + 1) * w + (x - 1)] +
        gray[(y + 1) * w + (x + 1)];
      const gy =
        -gray[(y - 1) * w + (x - 1)] -
        2 * gray[(y - 1) * w + x] -
        gray[(y - 1) * w + (x + 1)] +
        gray[(y + 1) * w + (x - 1)] +
        2 * gray[(y + 1) * w + x] +
        gray[(y + 1) * w + (x + 1)];
      gxA[i] = gx;
      mag[i] = Math.hypot(gx, gy);
    }
  }
  // percentile thr
  const sample = [];
  for (let i = 0; i < mag.length; i += 17) sample.push(mag[i]);
  sample.sort((a, b) => a - b);
  let thr = sample[Math.floor(sample.length * 0.82)] || 8;
  thr = Math.max(thr, 8);

  const peaksByY = {};
  for (let y = 0; y < h; y += 2) {
    const peaks = [];
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = mag[i];
      if (v < thr) continue;
      if (Math.abs(gxA[i]) < Math.abs(mag[i] * 0.55)) continue; // not vertical-ish
      if (v >= mag[i - 1] && v >= mag[i + 1]) peaks.push([x, v]);
    }
    peaks.sort((a, b) => b[1] - a[1]);
    const taken = [];
    const kept = [];
    for (const [x, v] of peaks) {
      if (taken.some((tx) => Math.abs(x - tx) < 5)) continue;
      taken.push(x);
      kept.push([x, v]);
      if (kept.length >= 28) break;
    }
    if (kept.length) peaksByY[y] = kept;
  }
  const ys = [];
  for (let y = 0; y < h; y += 2) ys.push(y);
  // reuse linkPeaks-like logic inline
  let active = [];
  const finished = [];
  const maxStep = 10;
  for (const y of ys) {
    const peaks = peaksByY[y] || [];
    if (!peaks.length) {
      finished.push(...active);
      active = [];
      continue;
    }
    const used = new Array(peaks.length).fill(false);
    const newActive = [];
    active.sort((a, b) => b.length - a.length);
    for (const track of active) {
      const xPrev = track[track.length - 1][0];
      let bestJ = -1,
        bestD = maxStep + 1;
      for (let j = 0; j < peaks.length; j++) {
        if (used[j]) continue;
        const d = Math.abs(peaks[j][0] - xPrev);
        if (d < bestD) {
          bestD = d;
          bestJ = j;
        }
      }
      if (bestJ >= 0 && bestD <= maxStep) {
        used[bestJ] = true;
        track.push([peaks[bestJ][0], y, peaks[bestJ][1]]);
        newActive.push(track);
      } else finished.push(track);
    }
    for (let j = 0; j < peaks.length; j++) {
      if (!used[j] && peaks[j][1] >= thr * 0.9) newActive.push([[peaks[j][0], y, peaks[j][1]]]);
    }
    active = newActive;
  }
  finished.push(...active);
  const out = [];
  for (const pts of finished) {
    if (pts.length < Math.max(10, h / 20)) continue;
    pts.sort((a, b) => a[1] - b[1]);
    const xs = pts.map((p) => p[0]);
    const yss = pts.map((p) => p[1]);
    let meanE = 0;
    for (const p of pts) meanE += p[2];
    meanE /= pts.length;
    out.push({ xs, ys: yss, strength: meanE });
  }
  return out;
}

/** Cue 3: column ridge peaks — long vertical energy columns (frames, walls). */
function tracksFromColumnRidges(imageData) {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;
  // horizontal gradient energy per pixel column band
  const col = new Float64Array(w - 1);
  for (let y = 0; y < h; y++) {
    const base = y * w * 4;
    for (let x = 0; x < w - 1; x++) {
      const i = base + x * 4;
      const j = i + 4;
      const dr = data[i] - data[j];
      const dg = data[i + 1] - data[j + 1];
      const db = data[i + 2] - data[j + 2];
      // weight upper/mid more lightly than furniture? uniform is fine
      col[x] += Math.sqrt(dr * dr + dg * dg + db * db);
    }
  }
  // smooth
  const sm = new Float64Array(w - 1);
  for (let x = 1; x < w - 2; x++) sm[x] = (col[x - 1] + col[x] + col[x + 1]) / 3;
  const vals = Array.from(sm).filter((v) => v > 0).sort((a, b) => a - b);
  const thr = vals.length ? vals[Math.floor(vals.length * 0.78)] : 0;
  const seeds = [];
  for (let x = 2; x < w - 3; x++) {
    if (sm[x] < thr) continue;
    if (sm[x] >= sm[x - 1] && sm[x] >= sm[x + 1]) seeds.push([x, sm[x]]);
  }
  seeds.sort((a, b) => b[1] - a[1]);
  const taken = [];
  const keep = [];
  for (const [x, v] of seeds) {
    if (taken.some((tx) => Math.abs(x - tx) < Math.max(8, w / 50))) continue;
    taken.push(x);
    keep.push(x);
    if (keep.length >= 30) break;
  }
  const out = [];
  for (const seed of keep) {
    const xs = [];
    const ys = [];
    let x = seed + 0.5;
    for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 60))) {
      // snap to local color edge
      let bestX = x;
      let bestE = -1;
      const lo = Math.max(0, Math.floor(x) - 8);
      const hi = Math.min(w - 2, Math.floor(x) + 8);
      const base = y * w * 4;
      for (let xi = lo; xi <= hi; xi++) {
        const i = base + xi * 4;
        const j = i + 4;
        const e = Math.hypot(
          data[i] - data[j],
          data[i + 1] - data[j + 1],
          data[i + 2] - data[j + 2]
        );
        if (e > bestE) {
          bestE = e;
          bestX = xi + 0.5;
        }
      }
      x = bestX;
      xs.push(x);
      ys.push(y);
    }
    if (xs.length >= 10) out.push({ xs, ys, strength: sm[seed] / h });
  }
  return out;
}

/**
 * Multi-cue detect: color/luma + gradient orientation + column ridges.
 * By default keeps smooth near-vertical segments. options.looseForVP widens
 * slope so hard pitch (true 3D verticals as long diagonals) still survive for
 * vanishing-point clustering.
 * Returns `stages` with real intermediate geometry for on-image visualization.
 *
 * @param {{ looseForVP?: boolean }} [options]
 */
export function detectStraightLines(imageData, options = {}) {
  const w = imageData.width;
  const h = imageData.height;
  const looseForVP = !!options.looseForVP;
  // |slope|=|dx/dy|: 0.55≈29° from vertical; 1.5≈56° — needed for looking-up rooms
  const maxAbsSlope = looseForVP ? 1.55 : 0.55;
  const minSpan = looseForVP ? 0.08 : 0.12;
  const messages = [];
  const pool = [];
  const cueStages = [];
  let nRaw = 0;

  const add = (arr, tag) => {
    messages.push(`cue ${tag}: ${arr.length} raw`);
    nRaw += arr.length;
    // clone track arrays for viz (detect must not mutate later)
    const tracks = arr.map((t) => ({
      xs: t.xs.slice(),
      ys: t.ys.slice(),
      strength: t.strength,
    }));
    cueStages.push({ name: tag, tracks });
    for (const t of arr) pool.push(t);
  };

  // Energy preview for stage 1 of the real viz (same math family as color edges)
  const energy = computeVerticalEdgeEnergyPreview(imageData, 420);

  const passes = looseForVP
    ? [
        { minTrackFrac: 0.1, rowStride: 2, maxStep: 14, maxTracks: 64, maxAbsSlope: 1.55 },
        { minTrackFrac: 0.07, rowStride: 1, maxStep: 16, maxTracks: 80, maxAbsSlope: 1.55 },
        { minTrackFrac: 0.05, rowStride: 1, maxStep: 18, maxTracks: 96, maxAbsSlope: 1.55 },
      ]
    : [
        { minTrackFrac: 0.12, rowStride: 2, maxStep: 12, maxTracks: 48 },
        { minTrackFrac: 0.08, rowStride: 1, maxStep: 14, maxTracks: 64 },
        { minTrackFrac: 0.06, rowStride: 1, maxStep: 16, maxTracks: 80 },
      ];
  for (let li = 0; li < passes.length; li++) {
    add(trackVerticalColorEdges(imageData, passes[li]), `color/luma-${li}`);
  }
  add(tracksFromOrientedEdges(imageData), "gradient-orientation");
  add(tracksFromColumnRidges(imageData), "column-ridges");

  let nReject = 0;
  const smooth = [];
  const rejected = [];
  for (const t of pool) {
    const r = isSmoothStraight(t, w, h, { maxAbsSlope, minSpan });
    if (!r.ok) {
      nReject++;
      rejected.push({
        xs: t.xs.slice(),
        ys: t.ys.slice(),
        reason: r.reason || "reject",
        mad: r.mad,
        p90: r.p90,
        halfTurn: r.halfTurn,
      });
      continue;
    }
    const st = straightenTrack(t);
    smooth.push({ t: st, mad: r.mad, p90: r.p90, halfTurn: r.halfTurn });
  }
  messages.push(
    `Zigzag/diagonal/rough rejected: ${nReject}; smooth kept: ${smooth.length} ` +
      `(from ${nRaw} raw; maxAbsSlope=${maxAbsSlope}${looseForVP ? ", VP-loose" : ""})`
  );

  let cands = smooth.map((s) => s.t);
  cands = dedupeTracks(cands, w, h);
  const final = [];
  for (const t of cands) {
    const hit = smooth.find(
      (s) => s.t.xs.length === t.xs.length && Math.abs(s.t.xs[0] - t.xs[0]) < 0.5
    );
    const r = hit || { mad: 0, p90: 0, halfTurn: 0, t };
    final.push({ t, mad: r.mad, p90: r.p90, halfTurn: r.halfTurn });
  }
  // Rank: wall uprights first (long + vertical + mid-frame), demote roof rafters
  final.sort((a, b) => {
    const scoreTrack = (item) => {
      const t = item.t;
      const span = trackSpanFrac(t, h);
      const midY = 0.5 * (t.ys[0] + t.ys[t.ys.length - 1]);
      const yFrac = midY / Math.max(1, h);
      const m = linSlope(t.xs, t.ys);
      const angDeg = (Math.atan(m) * 180) / Math.PI;
      const isRoof =
        (yFrac < 0.34 && Math.abs(angDeg) > 9) ||
        (yFrac < 0.42 && Math.abs(angDeg) > 16);
      const vertW = Math.exp(-0.5 * (angDeg / 10) ** 2);
      const bandW = yFrac >= 0.2 && yFrac <= 0.9 ? 1.2 : 0.4;
      const roofW = isRoof ? 0.12 : 1;
      return span * (0.5 + 0.5 * t.xs.length / 40) * vertW * bandW * roofW;
    };
    return scoreTrack(b) - scoreTrack(a);
  });

  const cx = (w - 1) * 0.5;
  const lines = final.map((item, i) => {
    const t = item.t;
    const midY = 0.5 * (t.ys[0] + t.ys[t.ys.length - 1]);
    const midX = t.xs[0] + (t.xs[t.xs.length - 1] - t.xs[0]) * 0.5;
    const slope = linSlope(t.xs, t.ys);
    const angDeg = (Math.atan(slope) * 180) / Math.PI;
    const yFrac = midY / Math.max(1, h);
    const isRoof =
      (yFrac < 0.34 && Math.abs(angDeg) > 9) ||
      (yFrac < 0.42 && Math.abs(angDeg) > 16);
    const K = midX - cx;
    const sHat = trackAnalyticalS(t, w, h);
    return {
      id: i + 1,
      xs: t.xs,
      ys: t.ys,
      midX,
      midY,
      span: trackSpanFrac(t, h),
      lin: trackLinearity(t),
      slope,
      K,
      sHat,
      n: t.xs.length,
      y0: t.ys[0],
      y1: t.ys[t.ys.length - 1],
      x0: t.xs[0],
      x1: t.xs[t.xs.length - 1],
      energy: t.strength,
      mad: item.mad,
      p90: item.p90,
      halfTurn: item.halfTurn,
      isRoof: !!isRoof,
      selected: false,
    };
  });

  const nRoof = lines.filter((L) => L.isRoof).length;
  messages.push(
    `Total smooth lines: ${lines.length}` +
      (nRoof ? ` (${nRoof} tagged roof/rafter-like)` : "")
  );
  messages.push("--- wall uprights preferred for roll; roof demoted ---");
  for (const L of lines) {
    const sh = L.sHat != null ? (L.sHat >= 0 ? "+" : "") + L.sHat.toFixed(3) : "—";
    const ang = ((Math.atan(L.slope) * 180) / Math.PI).toFixed(1);
    messages.push(
      `#${String(L.id).padStart(2, "0")} midX=${L.midX.toFixed(0)} span=${Math.round(L.span * 100)}% ` +
        `ang=${ang}° mad=${L.mad.toFixed(1)}px` +
        `${L.isRoof ? " ROOF" : ""} ` +
        `K=${L.K >= 0 ? "+" : ""}${L.K.toFixed(0)} ŝ=${sh}`
    );
  }
  if (!lines.length) messages.push("WARN: no near-vertical smooth lines found.");

  const stages = {
    energy,
    cues: cueStages,
    rejected,
    survivors: final.map((item) => ({
      xs: item.t.xs.slice(),
      ys: item.t.ys.slice(),
      mad: item.mad,
      p90: item.p90,
      halfTurn: item.halfTurn,
    })),
  };

  return { lines, width: w, height: h, messages, stages };
}

// ── Auto cluster: simulate s → largest set near 90° + mutually parallel ──

function lineAsTrack(L) {
  return {
    xs: L.xs,
    ys: L.ys,
    strength: L.energy != null ? L.energy : 1,
    _id: L.id,
    _midX: L.midX,
    _lin: L.lin != null ? L.lin : trackLinearity({ xs: L.xs, ys: L.ys }),
    _span: L.span != null ? L.span : trackSpanFrac({ xs: L.xs, ys: L.ys }, 1),
  };
}

function meanAbsSlope(tracks, width, height, strength) {
  if (!tracks.length) return 1;
  let num = 0;
  let den = 0;
  for (const t of tracks) {
    const w = trackWeight(t, height);
    num += Math.abs(trackDestSlope(t, width, height, strength)) * w;
    den += w;
  }
  return den > 0 ? num / den : 1;
}

function slopeSpread(tracks, width, height, strength) {
  if (tracks.length < 2) return 0;
  const slopes = tracks.map((t) => trackDestSlope(t, width, height, strength));
  const sorted = slopes.slice().sort((a, b) => a - b);
  const mid = sorted[Math.floor(sorted.length / 2)];
  const devs = slopes.map((m) => Math.abs(m - mid)).sort((a, b) => a - b);
  return devs[Math.floor(devs.length / 2)]; // MAD
}

/**
 * Greedy largest set at fixed s: near-vertical + mutually parallel + unique x columns.
 */
function growParallelVerticalCluster(tracks, width, height, strength, tauV, tauP) {
  const scored = tracks.map((t) => ({
    t,
    abs: Math.abs(trackDestSlope(t, width, height, strength)),
    midX: t._midX != null ? t._midX : trackMidOffset(t, (width - 1) * 0.5) + (width - 1) * 0.5,
    w: trackWeight(t, height),
  }));
  scored.sort((a, b) => a.abs - b.abs || b.w - a.w);

  // Prefer distinct columns but don't kill near-parallel door frames (~3% width)
  const minSep = Math.max(8, width * 0.022);
  const cluster = [];
  const usedX = [];

  for (const it of scored) {
    if (it.abs > tauV) continue;
    if (usedX.some((kx) => Math.abs(it.midX - kx) < minSep)) continue;
    const trial = cluster.concat([it.t]);
    if (trial.length >= 2 && slopeSpread(trial, width, height, strength) > tauP) continue;
    cluster.push(it.t);
    usedX.push(it.midX);
  }
  return cluster;
}

/**
 * Drop lines that diverge from the pack as params move 0 → p* while pack gets more vertical.
 * Works with scalar s or {sL,sR}.
 */
function filterTrajectoryFaults(cluster, width, height, sStar, messages) {
  const pStar = normalizeStrengthParams(sStar);
  if (cluster.length < 3 || isIdentityStrength(pStar)) return cluster;
  const steps = 7;
  const packVert0 = meanAbsSlope(cluster, width, height, 0);
  const packVert1 = meanAbsSlope(cluster, width, height, pStar);
  const packImproves = packVert1 < packVert0 * 0.92; // pack got meaningfully more vertical

  const keep = [];
  const dropped = [];
  for (const t of cluster) {
    let divergeWorse = 0;
    let prevDist = null;
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const s = { sL: pStar.sL * u, sR: pStar.sR * u };
      const slopes = cluster.map((x) => trackDestSlope(x, width, height, s));
      const sorted = slopes.slice().sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      const dist = Math.abs(trackDestSlope(t, width, height, s) - med);
      if (prevDist != null && dist > prevDist + 0.008) divergeWorse++;
      prevDist = dist;
    }
    const absAtStar = Math.abs(trackDestSlope(t, width, height, pStar));
    const slopesStar = cluster.map((x) => trackDestSlope(x, width, height, pStar));
    const medStar = slopesStar.slice().sort((a, b) => a - b)[Math.floor(slopesStar.length / 2)];
    const distStar = Math.abs(trackDestSlope(t, width, height, pStar) - medStar);
    const outlierAtStar = distStar > 0.04 && absAtStar > meanAbsSlope(cluster, width, height, pStar) * 1.8;

    // Faulty: pack improves toward 90° but this line peels away or is a star-outlier
    if (packImproves && (divergeWorse >= 3 || outlierAtStar)) {
      dropped.push(t);
    } else {
      keep.push(t);
    }
  }
  if (dropped.length && messages) {
    messages.push(
      `Trajectory filter dropped ${dropped.length} line(s) that did not stay parallel while approaching vertical.`
    );
  }
  // Only accept filter if we still have ≥3
  return keep.length >= 3 ? keep : cluster;
}

/** Mean of signed dest slopes (for residual lean after s). */
function meanSignedSlope(tracks, width, height, strength) {
  if (!tracks.length) return 0;
  let num = 0;
  let den = 0;
  for (const t of tracks) {
    const w = trackWeight(t, height);
    num += trackDestSlope(t, width, height, strength) * w;
    den += w;
  }
  return den > 0 ? num / den : 0;
}

/** Worst |dest slope| in pack (wide-angle stragglers). */
function maxAbsSlope(tracks, width, height, strength) {
  let m = 0;
  for (const t of tracks) {
    const a = Math.abs(trackDestSlope(t, width, height, strength));
    if (a > m) m = a;
  }
  return m;
}

function plumbScoreParams(cluster, width, height, params, plumbTol = 0.018) {
  const r = meanAbsSlope(cluster, width, height, params);
  const mx = maxAbsSlope(cluster, width, height, params);
  const p = slopeSpread(cluster, width, height, params);
  let nPlumb = 0;
  for (const t of cluster) {
    if (Math.abs(trackDestSlope(t, width, height, params)) <= plumbTol) nPlumb++;
  }
  // Lower is better. Heavily reward more near-vertical lines.
  return r * 1.0 + mx * 0.55 + p * 0.35 - nPlumb * 0.012;
}

/**
 * Multi-pass refine — symmetric s first, then independent sL/sR so one side
 * can pull harder. Maximizes near-plumb lines. Kept O(small) for interactive UI.
 * Returns { sL, sR }.
 */
function refineStrengthForCluster(cluster, width, height, s0) {
  const p0 = normalizeStrengthParams(s0);
  let best = { sL: p0.sL, sR: p0.sR };
  let bestScore = plumbScoreParams(cluster, width, height, best);

  // Pass A: coarse + fine symmetric around mean
  let sSym = meanStrength(best);
  for (const pass of [
    { half: 0.22, n: 33 },
    { half: 0.06, n: 25 },
  ]) {
    const lo = Math.max(-0.9, sSym - pass.half);
    const hi = Math.min(0.9, sSym + pass.half);
    for (let i = 0; i < pass.n; i++) {
      const s = lo + ((hi - lo) * i) / Math.max(pass.n - 1, 1);
      const cand = { sL: s, sR: s };
      const sc = plumbScoreParams(cluster, width, height, cand);
      if (sc < bestScore - 1e-9) {
        bestScore = sc;
        best = cand;
        sSym = s;
      }
    }
  }

  // Pass B: left/right analytical seeds
  const cx = (width - 1) * 0.5;
  let sLseed = best.sL;
  let sRseed = best.sR;
  let wL = 0;
  let wR = 0;
  let accL = 0;
  let accR = 0;
  for (const t of cluster) {
    const vote = trackAnalyticalS(t, width, height);
    if (vote == null) continue;
    const mid = t._midX != null ? t._midX : trackMidOffset(t, cx) + cx;
    const wt = trackWeight(t, height);
    if (mid < cx) {
      accL += vote * wt;
      wL += wt;
    } else {
      accR += vote * wt;
      wR += wt;
    }
  }
  if (wL > 0) sLseed = clampStrength(accL / wL);
  if (wR > 0) sRseed = clampStrength(accR / wR);

  // Pass C: small asymmetric grid around (best, side-seeds)
  const centers = [
    { sL: best.sL, sR: best.sR },
    { sL: sLseed, sR: sRseed },
  ];
  const deltas = [-0.18, -0.1, -0.05, 0, 0.05, 0.1, 0.18];
  for (const c of centers) {
    for (const dL of deltas) {
      for (const dR of deltas) {
        const cand = {
          sL: clampStrength(c.sL + dL),
          sR: clampStrength(c.sR + dR),
        };
        const sc = plumbScoreParams(cluster, width, height, cand);
        if (sc < bestScore - 1e-9) {
          bestScore = sc;
          best = cand;
        }
      }
    }
  }

  // Pass D: 2× coordinate descent per axis
  for (let iter = 0; iter < 2; iter++) {
    for (const axis of ["sL", "sR"]) {
      let localBest = best[axis];
      let localScore = bestScore;
      const half = iter === 0 ? 0.1 : 0.03;
      const n = 21;
      const lo = Math.max(-0.9, localBest - half);
      const hi = Math.min(0.9, localBest + half);
      for (let i = 0; i < n; i++) {
        const v = lo + ((hi - lo) * i) / Math.max(n - 1, 1);
        const cand = { sL: best.sL, sR: best.sR };
        cand[axis] = clampStrength(v);
        const sc = plumbScoreParams(cluster, width, height, cand);
        if (sc < localScore - 1e-9) {
          localScore = sc;
          localBest = cand[axis];
        }
      }
      best = { ...best, [axis]: localBest };
      bestScore = localScore;
    }
  }

  return { sL: clampStrength(best.sL), sR: clampStrength(best.sR) };
}

/** Back-compat: scalar mean of refined params (for old call sites that expect a number). */
function refineStrengthScalar(cluster, width, height, s0) {
  return meanStrength(refineStrengthForCluster(cluster, width, height, s0));
}

/**
 * Auto-select largest yellow-line cluster that goes vertical under keystone.
 * Supports *asymmetric* sL/sR so one side can pull harder (wide-angle / yaw).
 * Goal: maximize green lines that are almost perfectly plumb.
 */
export function autoSelectKeystoneCluster(lines, width, height, options = {}) {
  const minLines = options.minLines != null ? options.minLines : 3;
  const tauV = options.tauV != null ? options.tauV : 0.028;
  const tauP = options.tauP != null ? options.tauP : 0.02;
  const plumbTol = options.plumbTol != null ? options.plumbTol : 0.018;
  const messages = [
    "Auto cluster: asymmetric sL/sR → max lines near 90° + mutual parallel.",
  ];

  if (!lines || lines.length < minLines) {
    messages.push(
      `ERROR: need ≥${minLines} candidate lines; got ${lines ? lines.length : 0}.`
    );
    return {
      ok: false,
      strength: 0,
      params: { sL: 0, sR: 0 },
      method: "auto-need-candidates",
      messages,
      tiltHint: "unknown",
      confidence: 0,
      residualBefore: 0,
      residualAfter: 0,
      nSelected: 0,
      inlierIds: [],
      outlierIds: (lines || []).map((L) => L.id),
    };
  }

  const tracks = lines.map(lineAsTrack);
  let reliable = tracks.filter((t) => {
    const span = trackSpanFrac(t, height);
    const lin = trackLinearity(t);
    return span >= 0.1 && lin >= 0.35;
  });
  if (reliable.length < minLines) {
    messages.push("WARN: quality prefilter too strict; using all candidates.");
    reliable = tracks.slice();
  } else {
    messages.push(`Quality pool: ${reliable.length}/${tracks.length} lines.`);
  }

  const cx = (width - 1) * 0.5;
  const votes = [];
  for (const t of reliable) {
    const sEst = trackAnalyticalS(t, width, height);
    if (sEst == null) continue;
    const mid = t._midX != null ? t._midX : trackMidOffset(t, cx) + cx;
    votes.push({ t, s: sEst, w: trackWeight(t, height), mid, side: mid < cx ? "L" : "R" });
  }
  if (votes.length) {
    messages.push(
      "Per-line ŝ votes: " +
        votes
          .slice(0, 14)
          .map(
            (v) =>
              `#${v.t._id}${v.side}:${v.s >= 0 ? "+" : ""}${v.s.toFixed(3)}`
          )
          .join(" ")
    );
  }

  // Symmetric seeds (coarse grid + votes — refine does the polish)
  const symSeeds = [];
  for (let i = 0; i < 35; i++) symSeeds.push(-0.85 + (1.7 * i) / 34);
  for (const v of votes) symSeeds.push(v.s);
  for (const seed of votes) {
    const clusterVotes = votes.filter((v) => Math.abs(v.s - seed.s) <= 0.08);
    if (clusterVotes.length >= 2) {
      const wsum = clusterVotes.reduce((a, v) => a + v.w, 0);
      symSeeds.push(clusterVotes.reduce((a, v) => a + v.s * v.w, 0) / wsum);
    }
  }

  // Asymmetric seeds: left median vote × right median vote
  const leftVotes = votes.filter((v) => v.side === "L");
  const rightVotes = votes.filter((v) => v.side === "R");
  const med = (arr) => {
    if (!arr.length) return null;
    const s = arr.slice().sort((a, b) => a.s - b.s);
    return s[Math.floor(s.length / 2)].s;
  };
  const sLmed = med(leftVotes);
  const sRmed = med(rightVotes);
  const asymSeeds = [];
  if (sLmed != null && sRmed != null) {
    asymSeeds.push({ sL: sLmed, sR: sRmed });
    messages.push(
      `Side seeds: sL≈${sLmed >= 0 ? "+" : ""}${sLmed.toFixed(3)} (${leftVotes.length}L) · ` +
        `sR≈${sRmed >= 0 ? "+" : ""}${sRmed.toFixed(3)} (${rightVotes.length}R).`
    );
  }
  // Mix a few left/right votes (capped — refine does the heavy polish)
  for (let i = 0; i < Math.min(leftVotes.length, 4); i++) {
    for (let j = 0; j < Math.min(rightVotes.length, 4); j++) {
      asymSeeds.push({ sL: leftVotes[i].s, sR: rightVotes[j].s });
    }
  }

  let best = null;
  const keyBetter = (a, b) => {
    if (!b) return true;
    for (let i = 0; i < a.key.length; i++) {
      if (a.key[i] > b.key[i]) return true;
      if (a.key[i] < b.key[i]) return false;
    }
    return false;
  };

  const countPlumb = (cluster, params) => {
    let n = 0;
    for (const t of cluster) {
      if (Math.abs(trackDestSlope(t, width, height, params)) <= plumbTol) n++;
    }
    return n;
  };

  const evalParams = (params0, { polish = false } = {}) => {
    let params = normalizeStrengthParams(params0);
    let cluster = growParallelVerticalCluster(reliable, width, height, params, tauV, tauP);
    if (cluster.length < minLines) {
      cluster = growParallelVerticalCluster(
        reliable,
        width,
        height,
        params,
        tauV * 1.35,
        tauP * 1.25
      );
    }
    if (cluster.length < minLines) return null;
    // Cheap path for seed scan; full refine only for winners
    if (polish) {
      cluster = filterTrajectoryFaults(cluster, width, height, params, null);
      if (cluster.length < minLines) return null;
      params = refineStrengthForCluster(cluster, width, height, params);
      let cluster2 = growParallelVerticalCluster(reliable, width, height, params, tauV, tauP);
      cluster2 = filterTrajectoryFaults(cluster2, width, height, params, null);
      if (cluster2.length >= minLines) cluster = cluster2;
      params = refineStrengthForCluster(cluster, width, height, params);
    }

    const vert = meanAbsSlope(cluster, width, height, params);
    const para = slopeSpread(cluster, width, height, params);
    if (vert > tauV * 1.8 || para > tauP * 2.0) return null;

    const nPlumb = countPlumb(cluster, params);
    const worst = maxAbsSlope(cluster, width, height, params);
    const wsum = cluster.reduce((a, t) => a + trackWeight(t, height), 0);
    // Prefer: most plumb lines, then largest pack, then lowest residual
    const key = [nPlumb, cluster.length, -vert, -worst, -para, wsum];
    return { params, cluster, vert, para, worst, nPlumb, wsum, key };
  };

  const tried = new Set();
  const tryCand = (params, polish = false) => {
    const p = normalizeStrengthParams(params);
    const sk = `${p.sL.toFixed(3)}|${p.sR.toFixed(3)}|${polish ? 1 : 0}`;
    if (tried.has(sk)) return;
    tried.add(sk);
    const cand = evalParams(p, { polish });
    if (cand && keyBetter(cand, best)) best = cand;
  };

  // Fast seed scan (no polish)
  for (const s of symSeeds) tryCand(clampStrength(s), false);
  for (const a of asymSeeds) tryCand(a, false);
  if (best) {
    const m = meanStrength(best.params);
    const as = [-0.16, -0.08, 0.08, 0.16];
    for (const d of as) {
      tryCand({ sL: clampStrength(m - d), sR: clampStrength(m + d) }, false);
      tryCand({ sL: clampStrength(best.params.sL + d), sR: best.params.sR }, false);
      tryCand({ sL: best.params.sL, sR: clampStrength(best.params.sR + d) }, false);
    }
  }
  // Polish only the current winner (and a couple of near seeds)
  if (best) {
    tryCand(best.params, true);
    tryCand(
      { sL: best.params.sL, sR: best.params.sR },
      true
    );
    const m = meanStrength(best.params);
    tryCand({ sL: m, sR: m }, true);
    if (sLmed != null && sRmed != null) tryCand({ sL: sLmed, sR: sRmed }, true);
  }

  if (!best) {
    messages.push(
      "ERROR: no cluster of ≥3 lines converges under symmetric/asymmetric keystone. Pick lines manually."
    );
    return {
      ok: false,
      strength: 0,
      params: { sL: 0, sR: 0 },
      method: "auto-no-cluster",
      messages,
      tiltHint: "unknown",
      confidence: 0,
      residualBefore: meanAbsSlope(reliable, width, height, 0),
      residualAfter: meanAbsSlope(reliable, width, height, 0),
      nSelected: 0,
      inlierIds: [],
      outlierIds: lines.map((L) => L.id),
    };
  }

  // Final trajectory + plumb trim + regrow under asymmetric params
  best.cluster = filterTrajectoryFaults(
    best.cluster,
    width,
    height,
    best.params,
    messages
  );
  if (best.cluster.length >= minLines) {
    best.params = refineStrengthForCluster(best.cluster, width, height, best.params);
    best.vert = meanAbsSlope(best.cluster, width, height, best.params);
    best.para = slopeSpread(best.cluster, width, height, best.params);
    best.worst = maxAbsSlope(best.cluster, width, height, best.params);
    best.nPlumb = countPlumb(best.cluster, best.params);
  }

  if (best.cluster.length > minLines) {
    const tight = best.cluster.filter(
      (t) => Math.abs(trackDestSlope(t, width, height, best.params)) <= plumbTol
    );
    if (tight.length >= minLines && tight.length < best.cluster.length) {
      messages.push(
        `Plumb trim: dropped ${best.cluster.length - tight.length} straggler(s) |slope|>${plumbTol}.`
      );
      best.cluster = tight;
      best.params = refineStrengthForCluster(best.cluster, width, height, best.params);
      best.vert = meanAbsSlope(best.cluster, width, height, best.params);
      best.para = slopeSpread(best.cluster, width, height, best.params);
      best.worst = maxAbsSlope(best.cluster, width, height, best.params);
      best.nPlumb = countPlumb(best.cluster, best.params);
    }
  }

  {
    let grown = growParallelVerticalCluster(
      reliable,
      width,
      height,
      best.params,
      Math.min(tauV, plumbTol * 1.15),
      tauP
    );
    grown = filterTrajectoryFaults(grown, width, height, best.params, null);
    if (grown.length >= best.cluster.length) {
      const p2 = refineStrengthForCluster(grown, width, height, best.params);
      const vert2 = meanAbsSlope(grown, width, height, p2);
      const para2 = slopeSpread(grown, width, height, p2);
      const n2 = countPlumb(grown, p2);
      if (
        n2 >= best.nPlumb &&
        vert2 <= best.vert * 1.2 &&
        para2 <= Math.max(best.para * 1.25, tauP * 1.15)
      ) {
        if (n2 > best.nPlumb || grown.length > best.cluster.length || vert2 < best.vert) {
          messages.push(
            `Regrow: pack ${best.cluster.length}→${grown.length}, plumb ${best.nPlumb}→${n2}, ` +
              `vert ${best.vert.toFixed(4)}→${vert2.toFixed(4)}.`
          );
          best.cluster = grown;
          best.params = p2;
          best.vert = vert2;
          best.para = para2;
          best.nPlumb = n2;
          best.worst = maxAbsSlope(grown, width, height, p2);
        }
      }
    }
  }

  best.params = refineStrengthForCluster(best.cluster, width, height, best.params);
  best.vert = meanAbsSlope(best.cluster, width, height, best.params);
  best.para = slopeSpread(best.cluster, width, height, best.params);
  best.worst = maxAbsSlope(best.cluster, width, height, best.params);
  best.nPlumb = countPlumb(best.cluster, best.params);
  const signedRes = meanSignedSlope(best.cluster, width, height, best.params);
  const sMean = meanStrength(best.params);
  const asym = asymmetryOf(best.params);

  const inlierIds = best.cluster.map((t) => t._id);
  const inSet = new Set(inlierIds);
  const outlierIds = lines.filter((L) => !inSet.has(L.id)).map((L) => L.id);

  const residualBefore = meanAbsSlope(best.cluster, width, height, 0);
  const residualAfter = best.vert;

  messages.push(
    `Best: sL=${best.params.sL >= 0 ? "+" : ""}${best.params.sL.toFixed(3)} ` +
      `sR=${best.params.sR >= 0 ? "+" : ""}${best.params.sR.toFixed(3)} ` +
      `(mean=${sMean >= 0 ? "+" : ""}${sMean.toFixed(3)} asym=${asym >= 0 ? "+" : ""}${asym.toFixed(3)}) · ` +
      `pack=${best.cluster.length} plumb=${best.nPlumb} · vert=${best.vert.toFixed(4)} · worst=${best.worst.toFixed(4)} · ` +
      `para=${best.para.toFixed(4)} (residual ${residualBefore.toFixed(4)}→${residualAfter.toFixed(4)}).`
  );
  messages.push(`INLIERS: ${inlierIds.map((id) => "#" + id).join(" ")}`);
  if (outlierIds.length) {
    messages.push(`OUTLIERS (not in pack): ${outlierIds.map((id) => "#" + id).join(" ")}`);
  }
  for (const t of best.cluster) {
    const m0 = linSlope(t.xs, t.ys);
    const m1 = trackDestSlope(t, width, height, best.params);
    const deg = (Math.atan(m1) * 180) / Math.PI;
    const mid = t._midX != null ? t._midX : 0;
    const side = mid < cx ? "L" : "R";
    messages.push(
      `  #${t._id}(${side}): slope ${m0 >= 0 ? "+" : ""}${m0.toFixed(4)} → ${m1 >= 0 ? "+" : ""}${m1.toFixed(4)} ` +
        `(${deg >= 0 ? "+" : ""}${deg.toFixed(2)}° from vertical)`
    );
  }

  let tiltHint = "none";
  if (sMean > 0.04) tiltHint = "tilt-up";
  else if (sMean < -0.04) tiltHint = "tilt-down";
  if (Math.abs(asym) > 0.04) {
    tiltHint += asym > 0 ? "+pull-right" : "+pull-left";
  }

  const improve =
    residualBefore > 1e-9 ? Math.max(0, 1 - residualAfter / residualBefore) : 0.5;
  const plumbFrac = best.nPlumb / Math.max(best.cluster.length, 1);
  const confidence = Math.min(
    1,
    0.12 +
      0.28 * improve +
      0.08 * best.cluster.length +
      0.35 * plumbFrac +
      0.12 * Math.max(0, 1 - best.worst / 0.03)
  );

  const plumbOk = best.vert <= plumbTol && best.worst <= plumbTol * 1.6;
  messages.push(
    `OK auto: ${best.nPlumb}/${best.cluster.length} lines nearly vertical · plumb ${plumbOk ? "YES" : "soft"} · ` +
      `asym keystone · conf≈${Math.round(confidence * 100)}% · ${tiltHint}.`
  );

  return {
    ok: true,
    strength: sMean,
    params: best.params,
    sL: best.params.sL,
    sR: best.params.sR,
    asym,
    method: "auto-cluster-asym",
    messages,
    tiltHint,
    confidence,
    residualBefore,
    residualAfter,
    nSelected: best.cluster.length,
    nPlumb: best.nPlumb,
    inlierIds,
    outlierIds,
    verticalCost: best.vert,
    parallelCost: best.para,
    worstAbsSlope: best.worst,
    signedResidual: signedRes,
    plumbOk,
  };
}

/** Shared s from user-selected lines only. Need ≥ minLines. */
export function estimateFromSelection(lines, width, height, minLines = 3) {
  const selected = lines.filter((L) => L.selected);
  const messages = [
    `Estimate from ${selected.length} user-selected line(s) (need ≥${minLines}).`,
  ];
  if (selected.length < minLines) {
    messages.push(
      `ERROR: select ≥${minLines} lines; got ${selected.length}. No correction.`
    );
    return {
      ok: false,
      strength: 0,
      method: "need-3-selected",
      messages,
      tiltHint: "unknown",
      confidence: 0,
      residualBefore: 0,
      residualAfter: 0,
      nSelected: selected.length,
    };
  }
  for (const L of selected) {
    const sh = L.sHat != null ? (L.sHat >= 0 ? "+" : "") + L.sHat.toFixed(3) : "—";
    messages.push(
      `  #${L.id} midX=${L.midX.toFixed(0)} lin=${L.lin.toFixed(2)} span=${Math.round(L.span * 100)}% ŝ=${sh}`
    );
  }
  const tracks = selected.map((L) => ({
    xs: L.xs,
    ys: L.ys,
    strength: L.energy,
  }));
  const residualBefore = tracksResidual(tracks, width, height, 0);
  messages.push(`Residual at s=0 (selected): ${residualBefore.toFixed(5)}`);
  const cons = consensusStrength(tracks, width, height, messages);
  const params = refineStrengthForCluster(tracks, width, height, cons.strength);
  const residualAfter = tracksResidual(tracks, width, height, params);
  const worst = maxAbsSlope(tracks, width, height, params);
  const sMean = meanStrength(params);
  const asym = asymmetryOf(params);
  messages.push(
    `Plumb polish: sL=${params.sL >= 0 ? "+" : ""}${params.sL.toFixed(3)} ` +
      `sR=${params.sR >= 0 ? "+" : ""}${params.sR.toFixed(3)} ` +
      `(mean=${sMean.toFixed(3)} asym=${asym.toFixed(3)}) · mean|m|=${residualAfter.toFixed(5)} · worst=${worst.toFixed(5)}.`
  );
  let tiltHint = "none";
  if (sMean > 0.04) tiltHint = "tilt-up";
  else if (sMean < -0.04) tiltHint = "tilt-down";
  if (Math.abs(asym) > 0.04) tiltHint += asym > 0 ? "+pull-right" : "+pull-left";
  messages.push(
    `OK: asymmetric keystone from ${selected.length} selected ` +
      `(residual ${residualBefore.toFixed(5)}→${residualAfter.toFixed(5)}, ${tiltHint}).`
  );
  return {
    ok: true,
    strength: sMean,
    params,
    sL: params.sL,
    sR: params.sR,
    asym,
    method: "user-selection-asym",
    messages,
    tiltHint,
    confidence: Math.min(1, 0.45 + 0.08 * selected.length),
    residualBefore,
    residualAfter,
    nSelected: selected.length,
    worstAbsSlope: worst,
    plumbOk: residualAfter <= 0.018 && worst <= 0.028,
  };
}

/**
 * Draw candidates. Optional strength warps polylines into dest space (single-view morph).
 * @param {{ showGrid?: boolean, strength?: number|{sL,sR}, dimUnselected?: boolean, pulseIds?: number[] }} [options]
 */
export function drawCandidates(ctx, width, height, lines, options = {}) {
  const {
    showGrid = true,
    strength = 0,
    dimUnselected = false,
    pulseIds = null,
    lineScale = 1,
    showLabels = true,
  } = options;
  drawGuides(ctx, width, height, { showGrid });
  if (!lines || !lines.length) return;
  const p = normalizeStrengthParams(strength);
  const base = Math.max(
    1,
    Math.min(10, Math.round((Math.min(width, height) / 180) * (lineScale || 1)))
  );
  const pulse = pulseIds ? new Set(pulseIds) : null;

  const geom = (L) => {
    if (isIdentityStrength(p)) {
      return { xs: L.xs, ys: L.ys, midX: L.midX, midY: L.midY };
    }
    const w = warpPolyline(L.xs, L.ys, width, height, p);
    const midY = 0.5 * (w.ys[0] + w.ys[w.ys.length - 1]);
    const midX = w.xs[0] + (w.xs[w.xs.length - 1] - w.xs[0]) * 0.5;
    return { xs: w.xs, ys: w.ys, midX, midY };
  };

  for (const L of lines) {
    if (L.selected) continue;
    const g = geom(L);
    const col = dimUnselected ? "rgba(255, 200, 40, 0.22)" : "rgba(255, 200, 40, 0.95)";
    strokePoly(ctx, g.xs, g.ys, col, base + 1, false);
  }
  for (const L of lines) {
    if (!L.selected) continue;
    const g = geom(L);
    const pulsing = pulse && pulse.has(L.id);
    const col = pulsing ? "rgba(80, 255, 160, 1)" : "rgba(40, 255, 130, 1)";
    // thin orientation lines (not fat CAD strokes)
    const wSel = Math.max(1.25, base * (pulsing ? 1.6 : 1.15));
    strokePoly(ctx, g.xs, g.ys, col, wSel, true);
  }
  // Labels
  if (showLabels) {
    ctx.save();
    ctx.font = `bold ${Math.max(11, Math.round(base * 1.8))}px system-ui,sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const L of lines) {
      if (dimUnselected && !L.selected) continue;
      const g = geom(L);
      const label = `#${L.id}`;
      ctx.fillStyle = "rgba(0,0,0,0.7)";
      const tw = ctx.measureText(label).width + 8;
      ctx.fillRect(g.midX - tw / 2, g.midY - 10, tw, 20);
      ctx.fillStyle = L.selected ? "#50ff90" : "#ffd028";
      ctx.fillText(label, g.midX, g.midY);
    }
    ctx.restore();
  }
}

/**
 * Animate: pulse-select winning lines one-by-one, then morph image+lines 0→params* in-place.
 * targetStrength: number | {sL,sR}
 * @returns {Promise<{ cancelled: boolean }>}
 */
export async function animateAutoSelectAndMorph(ctx, imageData, lines, inlierIds, targetStrength, options = {}) {
  const {
    durationSelectMs = 1400,
    durationMorphMs = 1100,
    reducedMotion = false,
    onProgress = null,
    tokenRef = null, // { n } bump to cancel
    showGrid = true,
  } = options;
  const w = imageData.width;
  const h = imageData.height;
  const ids = (inlierIds || []).slice();
  const idSet = new Set(ids);
  const token0 = tokenRef ? tokenRef.n : 0;
  const pTarget = normalizeStrengthParams(targetStrength);

  const cancelled = () => tokenRef && tokenRef.n !== token0;

  const paint = (strength, selectedSoFar, pulseId) => {
    if (cancelled()) return;
    const { imageData: warped } = applyVerticalKeystone(imageData, strength, false);
    ctx.canvas.width = warped.width;
    ctx.canvas.height = warped.height;
    ctx.putImageData(warped, 0, 0);
    const viewLines = lines.map((L) => ({
      ...L,
      selected: selectedSoFar.has(L.id),
    }));
    drawCandidates(ctx, w, h, viewLines, {
      showGrid,
      strength,
      dimUnselected: selectedSoFar.size > 0,
      pulseIds: pulseId != null ? [pulseId] : null,
      lineScale: options.lineScale ?? 0.55,
      showLabels: options.showLabels !== false,
    });
  };

  const ease = (u) => {
    const x = Math.min(1, Math.max(0, u));
    return x * x * (3 - 2 * x);
  };

  if (reducedMotion) {
    const selected = new Set(ids);
    paint(targetStrength, selected, null);
    if (onProgress) onProgress(1, "done");
    return { cancelled: false };
  }

  // Phase 1: reveal correct lines one by one
  const selected = new Set();
  const nSel = Math.max(ids.length, 1);
  const perLine = durationSelectMs / nSel;
  for (let i = 0; i < ids.length; i++) {
    if (cancelled()) return { cancelled: true };
    selected.add(ids[i]);
    const t0 = performance.now();
    await new Promise((resolve) => {
      function frame(now) {
        if (cancelled()) {
          resolve();
          return;
        }
        const u = Math.min(1, (now - t0) / Math.max(perLine, 80));
        // pulse flash mid-hold
        const pulseOn = u < 0.55 || (u > 0.7 && u < 0.85);
        paint(0, selected, pulseOn ? ids[i] : null);
        if (onProgress) {
          onProgress((i + u) / (nSel + 1), `Selecting #${ids[i]} (${i + 1}/${ids.length})`);
        }
        if (u < 1) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
  }

  // Hold green pack briefly
  if (!cancelled()) {
    paint(0, selected, null);
    await new Promise((r) => setTimeout(r, 280));
  }

  // Phase 2: morph image + lines toward vertical together (asymmetric params)
  const tMorph0 = performance.now();
  await new Promise((resolve) => {
    function frame(now) {
      if (cancelled()) {
        resolve();
        return;
      }
      const u = ease((now - tMorph0) / Math.max(durationMorphMs, 60));
      const t = Math.min(1, u);
      const s = { sL: pTarget.sL * t, sR: pTarget.sR * t };
      paint(s, selected, null);
      if (onProgress) {
        onProgress(
          0.5 + 0.5 * t,
          `Straightening L=${s.sL.toFixed(2)} R=${s.sR.toFixed(2)}`
        );
      }
      if (u < 1) requestAnimationFrame(frame);
      else resolve();
    }
    requestAnimationFrame(frame);
  });

  if (!cancelled()) {
    paint(pTarget, selected, null);
    if (onProgress) onProgress(1, "done");
  }
  return { cancelled: cancelled() };
}

/** Nearest line id to click (canvas coords), or null. */
export function hitTestLine(lines, x, y, maxDist = 28) {
  let best = null;
  let bestD = maxDist;
  for (const L of lines) {
    for (let i = 0; i < L.xs.length; i++) {
      const d = Math.hypot(L.xs[i] - x, L.ys[i] - y);
      if (d < bestD) {
        bestD = d;
        best = L.id;
      }
    }
  }
  return best;
}

function strokeTrackPoly(ctx, xs, ys, color, lineWidth, maxPts) {
  if (!xs || xs.length < 2) return;
  const n = maxPts == null ? xs.length : Math.max(2, Math.min(xs.length, Math.floor(maxPts)));
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < n; i++) ctx.lineTo(xs[i], ys[i]);
  ctx.stroke();
}

function drawStageBadge(ctx, w, h, text) {
  ctx.save();
  const fs = Math.max(12, Math.round(Math.min(w, h) / 40));
  ctx.font = `600 ${fs}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const pad = 8;
  const tw = ctx.measureText(text).width + pad * 2;
  const th = fs + pad;
  ctx.fillStyle = "rgba(0,0,0,0.72)";
  ctx.fillRect(10, 10, tw, th);
  ctx.fillStyle = "#9ad4ff";
  ctx.fillText(text, 10 + pad, 10 + pad * 0.45);
  ctx.restore();
}

/**
 * Animate the *real* detect pipeline on the photo:
 * edge energy → cue tracks → reject flash → final survivors.
 * Uses geometry from detectStraightLines().stages — no fake trails.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ImageData} imageData
 * @param {object} stages  from detectStraightLines
 * @param {Array} finalLines
 * @param {{ durationMs?: number, reducedMotion?: boolean, onProgress?: (t:number, label?:string)=>void }} options
 */
export function animateDetectPipeline(ctx, imageData, stages, finalLines, options = {}) {
  const durationMs = options.durationMs ?? 5200;
  const reducedMotion = options.reducedMotion ?? false;
  const onProgress = options.onProgress ?? (() => {});
  const w = imageData.width;
  const h = imageData.height;
  const lines = finalLines || [];
  const st = stages || {};
  const energy = st.energy || null;
  const cues = st.cues || [];
  const rejected = st.rejected || [];
  const survivors = st.survivors || [];

  const base = document.createElement("canvas");
  base.width = w;
  base.height = h;
  base.getContext("2d").putImageData(imageData, 0, 0);

  // Pre-render energy overlay at full image size (once)
  let energyCanvas = null;
  if (energy && energy.values && energy.width && energy.height) {
    energyCanvas = document.createElement("canvas");
    energyCanvas.width = energy.width;
    energyCanvas.height = energy.height;
    const ectx = energyCanvas.getContext("2d");
    const img = ectx.createImageData(energy.width, energy.height);
    const vmax = energy.vmax || 1;
    for (let i = 0; i < energy.values.length; i++) {
      const v = energy.values[i] / vmax;
      const o = i * 4;
      // raw cyan heat
      img.data[o] = Math.min(255, Math.round(40 + v * 80));
      img.data[o + 1] = Math.min(255, Math.round(120 + v * 135));
      img.data[o + 2] = Math.min(255, Math.round(160 + v * 95));
      img.data[o + 3] = Math.min(220, Math.round(v * 200));
    }
    ectx.putImageData(img, 0, 0);
  }

  const cueRGB = [
    [80, 180, 255],
    [100, 200, 255],
    [140, 220, 255],
    [220, 120, 255],
    [240, 240, 240],
  ];

  function finishFrame() {
    ctx.drawImage(base, 0, 0);
    if (lines.length) {
      drawCandidates(
        ctx,
        w,
        h,
        lines.map((L) => ({ ...L, selected: false })),
        { showGrid: false }
      );
    }
    onProgress(1, "done");
  }

  if (reducedMotion || durationMs <= 50) {
    finishFrame();
    return Promise.resolve();
  }

  // Timeline fractions of total duration
  // 0–0.18 energy | 0.12–0.55 cues (overlap) | 0.50–0.78 reject | 0.72–1.0 keep
  const t0 = performance.now();

  return new Promise((resolve) => {
    function frame(now) {
      const elapsed = now - t0;
      const t = Math.min(1, elapsed / durationMs);

      ctx.drawImage(base, 0, 0);

      let label = "detect";

      // --- 1. Edge energy (real horizontal-gradient field) ---
      if (energyCanvas && t < 0.42) {
        const eAlpha =
          t < 0.05
            ? t / 0.05
            : t < 0.22
              ? 0.85
              : Math.max(0, 0.85 * (1 - (t - 0.22) / 0.2));
        if (eAlpha > 0.02) {
          ctx.save();
          ctx.globalAlpha = eAlpha;
          ctx.drawImage(energyCanvas, 0, 0, w, h);
          ctx.restore();
          label = `edge energy (${energy.width}×${energy.height} preview)`;
        }
      }

      // --- 2. Cue tracks (real polylines from each detector) ---
      if (cues.length && t >= 0.1 && t < 0.62) {
        const cuePhase = (t - 0.1) / 0.52; // 0..1 over cue window
        const nCues = cues.length;
        const cueIdx = Math.min(nCues - 1, Math.floor(cuePhase * nCues));
        const local = cuePhase * nCues - cueIdx;

        for (let ci = 0; ci <= cueIdx; ci++) {
          const cue = cues[ci];
          const [cr, cg, cb] = cueRGB[ci % cueRGB.length];
          const grow = ci < cueIdx ? 1 : Math.min(1, local * 1.15);
          const alpha = ci < cueIdx ? 0.55 : 0.35 + 0.55 * grow;
          const tracks = cue.tracks || [];
          const maxDraw = Math.min(tracks.length, 80);
          for (let ti = 0; ti < maxDraw; ti++) {
            const tr = tracks[ti];
            if (!tr || !tr.xs) continue;
            const maxPts = 2 + Math.floor((tr.xs.length - 1) * grow);
            strokeTrackPoly(
              ctx,
              tr.xs,
              tr.ys,
              `rgba(${cr},${cg},${cb},${alpha})`,
              Math.max(1.2, Math.min(w, h) / 400),
              maxPts
            );
          }
        }
        const active = cues[cueIdx];
        label = `cue: ${active ? active.name : "?"} · ${active ? active.tracks.length : 0} tracks`;
      }

      // --- 3. Reject flash (real failed isSmoothStraight tracks) ---
      if (t >= 0.48 && t < 0.82) {
        const rj = (t - 0.48) / 0.34;
        // show strong then fade out
        let rejAlpha;
        if (rj < 0.2) rejAlpha = rj / 0.2;
        else if (rj < 0.55) rejAlpha = 1;
        else rejAlpha = Math.max(0, 1 - (rj - 0.55) / 0.45);

        // survivors under rejects (dim yellow)
        const keepAlpha = 0.35 + 0.45 * Math.min(1, Math.max(0, (rj - 0.15) / 0.5));
        for (const s of survivors) {
          strokeTrackPoly(
            ctx,
            s.xs,
            s.ys,
            `rgba(255, 210, 40, ${keepAlpha})`,
            Math.max(1.5, Math.min(w, h) / 320),
            null
          );
        }

        if (rejAlpha > 0.02) {
          const maxRej = Math.min(rejected.length, 120);
          for (let i = 0; i < maxRej; i++) {
            const r = rejected[i];
            // stagger: early indices appear first
            const appear = i / Math.max(1, maxRej);
            if (rj < appear * 0.35) continue;
            const reason = r.reason || "reject";
            const col =
              reason === "diagonal"
                ? `rgba(255, 140, 40, ${rejAlpha})`
                : reason === "zigzag" || reason === "rough"
                  ? `rgba(255, 60, 70, ${rejAlpha})`
                  : `rgba(255, 90, 90, ${rejAlpha * 0.85})`;
            strokeTrackPoly(
              ctx,
              r.xs,
              r.ys,
              col,
              Math.max(1.2, Math.min(w, h) / 380),
              null
            );
          }
          label = `reject ${rejected.length} bad tracks (red) · keep ${survivors.length}`;
        } else {
          label = `filter done · ${survivors.length} survivors`;
        }
      }

      // --- 4. Final candidates ---
      if (t >= 0.75) {
        const fin = Math.min(1, (t - 0.75) / 0.25);
        ctx.save();
        ctx.globalAlpha = fin;
        if (lines.length) {
          drawCandidates(
            ctx,
            w,
            h,
            lines.map((L) => ({ ...L, selected: false })),
            { showGrid: false }
          );
        } else {
          for (const s of survivors) {
            strokeTrackPoly(
              ctx,
              s.xs,
              s.ys,
              "rgba(255, 210, 40, 1)",
              Math.max(2, Math.min(w, h) / 280),
              null
            );
          }
        }
        ctx.restore();
        label = `keep ${lines.length} straight near-vertical lines`;
      }

      drawStageBadge(ctx, w, h, `${label} · ${Math.round(t * 100)}%`);
      onProgress(t, label);

      if (t < 1) {
        requestAnimationFrame(frame);
      } else {
        finishFrame();
        resolve();
      }
    }
    requestAnimationFrame(frame);
  });
}
