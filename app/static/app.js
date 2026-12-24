/**
 * Immo Bilder Studio UI
 * Ablauf: Hochladen → Begradigen → Neigung nachkorrigieren → KI aufräumen → Objekt bearbeiten
 */

import {
  autoStraighten,
  autoStraightenAnimated,
  applyManualTilt,
  blobToImageData,
  cloneImageData,
  imageDataToJpegBase64,
  imageDataToObjectUrl,
  jpegBase64ToImageData,
  tiltFromKeystone,
} from "./straighten.js";

const MAX_IMAGES = 20;
const CONCURRENCY = 3;

/** @typedef {'loading'|'queued'|'straightening'|'straightened'|'ai'|'done'|'error'|'editing'} CardStatus */

let cards = [];
let mode = "standard";
let queueRunning = false;
/** @type {{ card: object, x: number, y: number, clientX: number, clientY: number } | null} */
let activePointEdit = null;

const canvas = document.getElementById("canvas");
const emptyState = document.getElementById("emptyState");
const fileInput = document.getElementById("fileInput");
const statusText = document.getElementById("statusText");
const queueText = document.getElementById("queueText");
const btnGenerate = document.getElementById("btnGenerate");
const btnClear = document.getElementById("btnClear");
const btnUploadNav = document.getElementById("btnUploadNav");
const btnUploadHero = document.getElementById("btnUploadHero");
const modeStandard = document.getElementById("modeStandard");
const modeEmpty = document.getElementById("modeEmpty");

function uid() {
  return "c_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function setMode(next) {
  mode = next;
  modeStandard.classList.toggle("active", mode === "standard");
  modeEmpty.classList.toggle("active", mode === "ausgeraeumt");
}

modeStandard.addEventListener("click", () => setMode("standard"));
modeEmpty.addEventListener("click", () => setMode("ausgeraeumt"));

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function badgeLabel(status) {
  switch (status) {
    case "loading":
      return "Bild wird geladen…";
    case "queued":
      return "Bereit";
    case "straightening":
      return "Begradigen…";
    case "straightened":
      return "Begradigt · Neigung prüfen · dann KI";
    case "ai":
      return "KI räumt auf…";
    case "editing":
      return "Objekt wird bearbeitet…";
    case "done":
      return "Fertig · klicken zum Bearbeiten";
    case "error":
      return "Fehler";
    default:
      return status;
  }
}

const LOAD_SPINNER_HTML =
  '<div class="spinner"></div><span class="load-msg">Bild wird hochgeladen…</span>';

/** Map click on object-fit:contain image → normalized 0–1 coords in natural image. */
function imageClickNorm(img, clientX, clientY) {
  const rect = img.getBoundingClientRect();
  const nw = img.naturalWidth || 1;
  const nh = img.naturalHeight || 1;
  const rw = rect.width;
  const rh = rect.height;
  const scale = Math.min(rw / nw, rh / nh);
  const dw = nw * scale;
  const dh = nh * scale;
  const ox = (rw - dw) / 2;
  const oy = (rh - dh) / 2;
  const x = (clientX - rect.left - ox) / dw;
  const y = (clientY - rect.top - oy) / dh;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

function closePointEditUi() {
  activePointEdit = null;
  const pop = document.getElementById("pointEditPop");
  if (pop) pop.hidden = true;
  document.querySelectorAll(".click-pin").forEach((el) => el.remove());
}

function openPointEdit(card, img, evt) {
  if (card.status !== "done" || !card.resultB64) return;
  if (queueRunning || card.status === "editing") return;

  const norm = imageClickNorm(img, evt.clientX, evt.clientY);
  if (!norm) return;

  closePointEditUi();
  activePointEdit = {
    card,
    x: norm.x,
    y: norm.y,
    clientX: evt.clientX,
    clientY: evt.clientY,
  };

  // Pin on the pane
  const pane = img.closest(".pane");
  if (pane) {
    const pin = document.createElement("div");
    pin.className = "click-pin";
    const prect = pane.getBoundingClientRect();
    pin.style.left = evt.clientX - prect.left + "px";
    pin.style.top = evt.clientY - prect.top + "px";
    pane.appendChild(pin);
  }

  const pop = document.getElementById("pointEditPop");
  const input = document.getElementById("pointEditInput");
  if (!pop || !input) return;

  pop.hidden = false;
  // Keep popover in viewport
  const pad = 12;
  const pw = 320;
  let left = evt.clientX + 14;
  let top = evt.clientY + 14;
  if (left + pw > window.innerWidth - pad) left = evt.clientX - pw - 14;
  if (top + 160 > window.innerHeight - pad) top = evt.clientY - 170;
  pop.style.left = Math.max(pad, left) + "px";
  pop.style.top = Math.max(pad, top) + "px";
  input.value = "";
  input.focus();
}

async function submitPointEdit() {
  if (!activePointEdit) return;
  const { card, x, y } = activePointEdit;
  const input = document.getElementById("pointEditInput");
  const prompt = (input && input.value ? input.value : "").trim();
  if (!prompt) {
    if (input) {
      input.focus();
      input.placeholder = "z. B. entferne die Lampe / ersetze den Teppich…";
    }
    return;
  }
  if (!card.resultB64) return;

  closePointEditUi();
  card.status = "editing";
  card.error = null;
  renderCard(card);

  try {
    const res = await fetch("/api/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_base64: card.resultB64,
        mime_type: "image/jpeg",
        filename: card.name,
        prompt,
        x,
        y,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    card.resultB64 = data.image_base64;
    card.resultName = data.filename || card.resultName;
    card.status = "done";
    card.error = null;
    card.lastEdit = prompt;
    // New KI base after object edit (tilt applies on top without re-run)
    try {
      card.kiSourceImageData = await jpegBase64ToImageData(card.resultB64);
    } catch {
      /* keep */
    }
    if (!card.tiltByTarget) card.tiltByTarget = {};
    card.tiltByTarget.ki = emptyTilt();
    if (tiltTarget(card) === "ki") card.tilt = emptyTilt();
  } catch (err) {
    card.status = "error";
    card.error = err && err.message ? err.message : String(err);
    // Keep previous result if we still have it
    if (card.resultB64) card.status = "done";
  }
  renderCard(card);
}

function updateChrome() {
  const n = cards.length;
  btnGenerate.disabled = n === 0 || queueRunning;
  btnClear.disabled = n === 0 || queueRunning;

  // Leer: grosses Upload im Canvas · mit Bildern: kompakt in der Navbar
  if (emptyState) emptyState.hidden = n > 0;
  if (btnUploadNav) btnUploadNav.hidden = n === 0;
  if (btnUploadHero) btnUploadHero.hidden = n > 0;

  const done = cards.filter((c) => c.status === "done").length;
  const loading = cards.filter((c) => c.status === "loading").length;
  const straightening = cards.filter((c) => c.status === "straightening").length;
  const ai = cards.filter((c) => c.status === "ai").length;
  const failed = cards.filter((c) => c.status === "error").length;

  if (!n) {
    statusText.textContent = "Bereit — Fotos unten hochladen.";
    queueText.textContent = "";
    return;
  }
  const ready = cards.filter((c) => c.status === "straightened").length;
  if (queueRunning) {
    const bits = [];
    if (loading) bits.push(`Laden: <strong>${loading}</strong>`);
    if (straightening) bits.push(`Begradigen: <strong>${straightening}</strong>`);
    if (ai) bits.push(`KI: <strong>${ai}</strong>`);
    statusText.innerHTML = bits.join(" · ") || "Verarbeitung…";
  } else if (done === n && n > 0) {
    statusText.innerHTML = `Fertig: <strong>${done}</strong> Bild${done === 1 ? "" : "er"}`;
  } else if (ready) {
    statusText.innerHTML = `<strong>${ready}</strong> begradigt — Neigung prüfen, dann <strong>KI mit dieser Neigung</strong>`;
  } else {
    statusText.innerHTML = `<strong>${n}</strong> Bild${n === 1 ? "" : "er"} · ${done} fertig${failed ? ` · ${failed} Fehler` : ""}`;
  }
  queueText.textContent =
    mode === "ausgeraeumt" ? "Modus: Ausgeräumt" : "Modus: Standard";
}

function emptyTilt() {
  return { rollDeg: 0, s: 0, asym: 0 };
}

function tiltParams(card) {
  const t = card.tilt || emptyTilt();
  const s = Number(t.s) || 0;
  const asym = Number(t.asym) || 0;
  let rollDeg = Number(t.rollDeg) || 0;
  rollDeg = Math.max(-8, Math.min(8, rollDeg));
  return {
    rollDeg,
    sL: s - asym,
    sR: s + asym,
    s,
    asym,
  };
}

function tiltTarget(card) {
  return card.tiltTarget === "ki" ? "ki" : "begradigt";
}

function syncTiltControls(card) {
  const bar = card.el.querySelector(".tilt-bar");
  if (!bar) return;
  const hasBegradigt = !!card.sourceImageData;
  const hasKi = !!card.kiSourceImageData || !!card.resultB64;
  bar.hidden = !hasBegradigt && !hasKi;
  if (!hasBegradigt && !hasKi) return;

  // Target toggle
  const btnTBe = bar.querySelector(".tilt-target-begradigt");
  const btnTKi = bar.querySelector(".tilt-target-ki");
  const target = tiltTarget(card);
  if (btnTBe) {
    btnTBe.classList.toggle("active", target === "begradigt");
    btnTBe.disabled = !hasBegradigt;
  }
  if (btnTKi) {
    btnTKi.classList.toggle("active", target === "ki");
    btnTKi.disabled = !hasKi;
    btnTKi.hidden = !hasKi;
  }

  const p = tiltParams(card);
  const roll = bar.querySelector(".tilt-roll");
  const ks = bar.querySelector(".tilt-ks");
  const asym = bar.querySelector(".tilt-asym");
  const rollNum = bar.querySelector(".tilt-roll-num");
  const ksNum = bar.querySelector(".tilt-ks-num");
  const asymNum = bar.querySelector(".tilt-asym-num");
  const dirty = bar.querySelector(".tilt-dirty");
  const title = bar.querySelector(".tilt-title");
  const btnAi = bar.querySelector(".tilt-ai");
  const btnReset = bar.querySelector(".tilt-reset");
  const btnAuto = bar.querySelector(".tilt-auto");

  if (title) {
    title.textContent =
      target === "ki"
        ? "Neigung auf KI-Bild · 0 = reines KI-Ergebnis · speichert sich live"
        : "Neigung auf Begradigt · 0 = Originalfoto";
  }

  const focus = document.activeElement;
  if (roll && focus !== roll && focus !== rollNum) roll.value = String(p.rollDeg);
  if (ks && focus !== ks && focus !== ksNum) ks.value = String(p.s);
  if (asym && focus !== asym && focus !== asymNum) asym.value = String(p.asym);
  if (rollNum && focus !== rollNum) rollNum.value = p.rollDeg.toFixed(1);
  if (ksNum && focus !== ksNum) ksNum.value = p.s.toFixed(2);
  if (asymNum && focus !== asymNum) asymNum.value = p.asym.toFixed(2);

  const isZero =
    Math.abs(p.rollDeg) < 0.05 && Math.abs(p.s) < 0.004 && Math.abs(p.asym) < 0.004;
  if (dirty) {
    dirty.hidden = isZero;
    dirty.textContent =
      target === "ki"
        ? "· manuell auf KI (ohne Neu-Generieren)"
        : "· manuell (0 = Original)";
  }
  const guidesBtn = bar.querySelector(".tilt-guides-btn");
  if (guidesBtn) {
    guidesBtn.classList.toggle("active", !!card.showGuides);
    guidesBtn.setAttribute("aria-pressed", card.showGuides ? "true" : "false");
    guidesBtn.textContent = card.showGuides ? "Hilfslinien an" : "Hilfslinien aus";
  }
  const busy =
    queueRunning ||
    card.tiltAnimating ||
    card.status === "loading" ||
    card.status === "straightening" ||
    card.status === "ai" ||
    card.status === "editing";
  [roll, ks, asym, rollNum, ksNum, asymNum, btnAi, btnReset, btnAuto, btnTBe, btnTKi].forEach(
    (el) => {
      if (el) el.disabled = busy;
    }
  );
  // Auto-Werte only for begradigt path
  if (btnAuto) {
    btnAuto.hidden = target === "ki";
    btnAuto.disabled = busy || target === "ki";
  }
  // KI button only makes sense for begradigt source
  if (btnAi) {
    btnAi.hidden = target === "ki";
    btnAi.disabled = busy || target === "ki" || !card.straightB64;
  }
  if (btnReset) {
    btnReset.textContent = target === "ki" ? "KI (0)" : "Original (0)";
    btnReset.title =
      target === "ki"
        ? "Neigung auf 0 — reines KI-Ergebnis ohne Extra-Tilt"
        : "Alle Werte auf 0 — Originalfoto";
  }
}

/** Two frames so the browser can paint before heavy JS. */
function waitPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

/** Wait until an <img> has decoded (or failed). */
async function waitImage(img) {
  if (!img) return;
  if (!(img.complete && img.naturalWidth > 0)) {
    await new Promise((resolve) => {
      const done = () => resolve();
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
    });
  }
  // decode() waits until pixels are ready to paint
  if (typeof img.decode === "function") {
    try {
      await img.decode();
    } catch {
      /* ignore decode errors — still painted after load */
    }
  }
}

const GUIDE_INNER =
  '<span class="g-line g-v g-v1"></span><span class="g-line g-v g-v2"></span><span class="g-line g-h g-h1"></span><span class="g-line g-h g-h2"></span>';

/**
 * Fit guide overlay exactly to the painted image box (object-fit: contain).
 * Never covers pane chrome / labels / letterbox.
 */
function fitGuidesToImage(pane) {
  if (!pane) return;
  const g = pane.querySelector(":scope > .tilt-guides");
  const img = pane.querySelector(":scope > img");
  if (!g || !img || !img.naturalWidth) {
    if (g) g.style.visibility = "hidden";
    return;
  }
  const pr = pane.getBoundingClientRect();
  const ir = img.getBoundingClientRect();
  // Image not laid out yet
  if (ir.width < 2 || ir.height < 2) {
    g.style.visibility = "hidden";
    return;
  }
  const top = ir.top - pr.top;
  const left = ir.left - pr.left;
  g.style.visibility = "visible";
  g.style.top = `${Math.max(0, top)}px`;
  g.style.left = `${Math.max(0, left)}px`;
  g.style.width = `${ir.width}px`;
  g.style.height = `${ir.height}px`;
  g.style.right = "auto";
  g.style.bottom = "auto";
}

/** Toggle guide lines without destroying pane images. */
function setPaneGuides(pane, show) {
  if (!pane) return;
  let g = pane.querySelector(":scope > .tilt-guides");
  if (!show) {
    if (g) g.remove();
    return;
  }
  if (!g) {
    g = document.createElement("div");
    g.className = "tilt-guides";
    g.setAttribute("aria-hidden", "true");
    g.innerHTML = GUIDE_INNER;
    pane.appendChild(g);
  }
  const img = pane.querySelector(":scope > img");
  const apply = () => fitGuidesToImage(pane);
  if (img) {
    if (img.complete && img.naturalWidth) {
      requestAnimationFrame(apply);
    } else {
      img.addEventListener("load", apply, { once: true });
    }
  }
  requestAnimationFrame(apply);
}

function refitAllGuides() {
  document.querySelectorAll(".pane").forEach((pane) => {
    if (pane.querySelector(":scope > .tilt-guides")) fitGuidesToImage(pane);
  });
}

/**
 * Update a pane image without recreating the <img> when src is unchanged
 * (avoids re-decode flicker; original stays visible while straighten runs).
 */
function setPaneImage(pane, { label, src, className, title, placeholderHtml }) {
  if (!pane) return null;
  let labelEl = pane.querySelector(":scope > .pane-label");
  if (!labelEl) {
    labelEl = document.createElement("span");
    labelEl.className = "pane-label";
    pane.insertBefore(labelEl, pane.firstChild);
  }
  labelEl.textContent = label;

  // clear placeholders when showing an image
  if (src) {
    // CRITICAL: remove viz canvas / status — otherwise flex shows canvas+img
    // side-by-side (= looks like image cut in half and stitched wrong)
    pane
      .querySelectorAll(
        ":scope > .placeholder, :scope > canvas.straight-viz, :scope > .viz-status, :scope > .tilt-guides"
      )
      .forEach((el) => el.remove());
    let img = pane.querySelector(":scope > img");
    if (!img) {
      img = document.createElement("img");
      pane.appendChild(img);
    }
    if (className) img.className = className;
    else img.removeAttribute("class");
    if (title) img.title = title;
    else img.removeAttribute("title");
    img.alt = label;
    // Only set src if different — keeps original painted while other panes update
    if (img.getAttribute("src") !== src) {
      img.setAttribute("src", src);
    }
    return img;
  }

  // placeholder mode — also clear viz leftovers
  pane
    .querySelectorAll(
      ":scope > img, :scope > canvas.straight-viz, :scope > .viz-status, :scope > .tilt-guides"
    )
    .forEach((el) => el.remove());
  let ph = pane.querySelector(":scope > .placeholder");
  if (!ph) {
    ph = document.createElement("div");
    ph.className = "placeholder";
    pane.appendChild(ph);
  }
  ph.innerHTML = placeholderHtml || "…";
  return null;
}

function renderCard(card) {
  const badge = card.el.querySelector(".badge");
  badge.textContent = badgeLabel(card.status);
  badge.className = "badge " + card.status;

  const straightPane = card.el.querySelector(".straight-pane");
  const resultPane = card.el.querySelector(".result-pane");
  const origPane = card.el.querySelector(".original-pane");
  const errBox = card.el.querySelector(".card-err");
  const metaLine = card.el.querySelector(".straight-meta");
  const btnRegen = card.el.querySelector(".btn-regen");
  const btnDl = card.el.querySelector(".btn-dl");

  // 1) Original — Spinner bis fertig geladen, erst dann Bild
  if (origPane) {
    if (card.status === "loading" || !card.originalReady) {
      setPaneImage(origPane, {
        label: "Original",
        placeholderHtml: LOAD_SPINNER_HTML,
      });
      setPaneGuides(origPane, false);
    } else if (card.originalUrl) {
      setPaneImage(origPane, {
        label: "Original",
        src: card.originalUrl,
      });
      setPaneGuides(origPane, !!card.showGuides);
    }
  }

  // 2) Begradigt
  if (card.status === "loading") {
    setPaneImage(straightPane, {
      label: "1 · Begradigt",
      placeholderHtml: '<div class="spinner"></div><span class="load-msg">Wartet auf Original…</span>',
    });
    setPaneGuides(straightPane, false);
  } else if (card.status === "straightening") {
    // viz canvas may own this pane — only set placeholder if no canvas
    if (!straightPane.querySelector("canvas.straight-viz")) {
      setPaneImage(straightPane, {
        label: "1 · Begradigt",
        placeholderHtml:
          '<div class="spinner"></div><span class="load-msg">Perspektive wird berechnet…</span>',
      });
    }
    setPaneGuides(straightPane, false);
  } else if (card.straightUrl) {
    setPaneImage(straightPane, {
      label: "1 · Begradigt · Neigung",
      src: card.straightUrl,
    });
    setPaneGuides(straightPane, !!card.showGuides);
  } else if (card.status === "error" && !card.straightUrl) {
    setPaneImage(straightPane, {
      label: "1 · Begradigt",
      placeholderHtml: "—",
    });
    setPaneGuides(straightPane, false);
  } else {
    setPaneImage(straightPane, {
      label: "1 · Begradigt",
      placeholderHtml: "Wartet auf Original…",
    });
    setPaneGuides(straightPane, false);
  }

  // 3) KI
  if (card.status === "loading") {
    setPaneImage(resultPane, {
      label: "2 · KI",
      placeholderHtml: '<div class="spinner"></div><span class="load-msg">Wartet…</span>',
    });
    setPaneGuides(resultPane, false);
  } else if (card.status === "ai") {
    setPaneImage(resultPane, {
      label: "2 · KI",
      placeholderHtml: '<div class="spinner"></div><span class="load-msg">Bild wird aufgeräumt…</span>',
    });
    setPaneGuides(resultPane, false);
  } else if (card.status === "editing") {
    setPaneImage(resultPane, {
      label: "2 · KI · Bearbeiten",
      placeholderHtml: '<div class="spinner"></div><span class="load-msg">Objekt wird geändert…</span>',
    });
    setPaneGuides(resultPane, false);
  } else if ((card.status === "done" || card.status === "error") && card.resultB64) {
    setPaneImage(resultPane, {
      label: "2 · KI · klicken = bearbeiten",
      src: "data:image/jpeg;base64," + card.resultB64,
      className: "editable",
      title: "Klicken: Objekt entfernen oder ändern",
    });
    setPaneGuides(resultPane, !!card.showGuides);
  } else if (card.status === "error") {
    setPaneImage(resultPane, {
      label: "2 · KI",
      placeholderHtml: "Fehlgeschlagen",
    });
    setPaneGuides(resultPane, false);
  } else {
    setPaneImage(resultPane, {
      label: "2 · KI",
      placeholderHtml: "Nach Begradigen…",
    });
    setPaneGuides(resultPane, false);
  }

  if (card.straightMeta || card.tilt) {
    const m = card.straightMeta || {};
    const p = tiltParams(card);
    const bits = [];
    if (
      Math.abs(p.rollDeg) > 0.05 ||
      Math.abs(p.s) > 0.004 ||
      Math.abs(p.asym) > 0.004
    ) {
      bits.push(
        `manuell Horizont ${p.rollDeg >= 0 ? "+" : ""}${p.rollDeg.toFixed(1)}° · Sturz ${p.s.toFixed(2)} · Asym. ${p.asym.toFixed(2)}`
      );
    } else if (m.keystone) {
      const kp = m.keystone;
      if (typeof kp === "number") bits.push(`Sturz ${kp.toFixed(2)}`);
      else bits.push(`Sturz L=${(kp.sL ?? 0).toFixed(2)} R=${(kp.sR ?? 0).toFixed(2)}`);
    }
    if (!bits.length && !m.applied) bits.push("unverändert");
    metaLine.textContent = bits.join(" · ");
    metaLine.hidden = false;
  } else {
    metaLine.hidden = true;
  }

  if (card.error) {
    errBox.hidden = false;
    errBox.textContent = card.error;
  } else {
    errBox.hidden = true;
    errBox.textContent = "";
  }

  syncTiltControls(card);

  btnRegen.disabled =
    queueRunning ||
    card.status === "loading" ||
    card.status === "straightening" ||
    card.status === "ai" ||
    card.status === "editing";
  btnDl.disabled = !card.resultB64;
  updateChrome();
}

let tiltPreviewTimer = null;

async function ensureKiSource(card) {
  if (card.kiSourceImageData) return true;
  if (!card.resultB64) return false;
  try {
    card.kiSourceImageData = await jpegBase64ToImageData(card.resultB64);
    return true;
  } catch (err) {
    console.warn("ki source decode failed", err);
    return false;
  }
}

async function applyTiltPreview(card, { encode = true } = {}) {
  const target = tiltTarget(card);
  const p = tiltParams(card);
  const isZero =
    Math.abs(p.rollDeg) < 0.05 &&
    Math.abs(p.s) < 0.004 &&
    Math.abs(p.asym) < 0.004;

  try {
    if (target === "ki") {
      // Geometric tilt on AI result — updates result in place (no re-run KI)
      if (!(await ensureKiSource(card))) return;
      const warped = applyManualTilt(card.kiSourceImageData, p);
      if (encode) {
        card.resultB64 = await imageDataToJpegBase64(warped, 0.97);
      } else {
        // still show live preview via object URL without waiting encode on every frame
        card._kiPreviewUrl = imageDataToObjectUrl(warped);
      }
      card.tiltDirty = !isZero;
      const resultPane = card.el.querySelector(".result-pane");
      if (resultPane && (card.status === "done" || card.resultB64)) {
        const src = encode
          ? "data:image/jpeg;base64," + card.resultB64
          : card._kiPreviewUrl;
        setPaneImage(resultPane, {
          label: isZero ? "2 · KI" : "2 · KI · Neigung gespeichert",
          src,
          className: "editable",
          title: "Klicken: Objekt entfernen oder ändern",
        });
        setPaneGuides(resultPane, !!card.showGuides);
      }
    } else {
      // Begradigt path — 0/0/0 = original photo
      if (!card.sourceImageData) return;
      const warped = applyManualTilt(card.sourceImageData, p);
      card.straightUrl = imageDataToObjectUrl(warped);
      if (encode) {
        card.straightB64 = await imageDataToJpegBase64(warped, 0.97);
      }
      card.tiltDirty = !isZero;
      const straightPane = card.el.querySelector(".straight-pane");
      if (straightPane && card.status !== "straightening" && card.straightUrl) {
        setPaneImage(straightPane, {
          label: isZero ? "1 · Original (0°)" : "1 · Begradigt · Neigung",
          src: card.straightUrl,
        });
        setPaneGuides(straightPane, !!card.showGuides);
      }
    }

    const origPane = card.el.querySelector(".original-pane");
    if (origPane && card.originalUrl && card.originalReady) {
      setPaneImage(origPane, {
        label: "Original",
        src: card.originalUrl,
      });
      setPaneGuides(origPane, !!card.showGuides);
    }
    syncTiltControls(card);
    const metaLine = card.el.querySelector(".straight-meta");
    if (metaLine) {
      metaLine.hidden = false;
      const scope = target === "ki" ? "KI" : "Begradigt";
      if (isZero) {
        metaLine.textContent =
          target === "ki" ? "KI · Werte 0 — reines KI-Ergebnis" : "Werte 0 — wie Original";
      } else {
        metaLine.textContent = `${scope} · Horizont ${p.rollDeg >= 0 ? "+" : ""}${p.rollDeg.toFixed(1)}° · Sturz ${p.s.toFixed(2)} · Asym. ${p.asym.toFixed(2)}`;
      }
    }
  } catch (err) {
    console.warn("tilt preview failed", err);
  }
}

async function setTiltTarget(card, next) {
  if (card.tiltAnimating) return;
  const prev = tiltTarget(card);
  if (prev === next) return;
  // Persist current sliders per target
  if (!card.tiltByTarget) card.tiltByTarget = {};
  card.tiltByTarget[prev] = { ...(card.tilt || emptyTilt()) };
  if (next === "ki") {
    if (!(await ensureKiSource(card))) return;
  }
  card.tiltTarget = next;
  card.tilt = {
    ...(card.tiltByTarget[next] || emptyTilt()),
  };
  syncTiltControls(card);
  await applyTiltPreview(card, { encode: true });
}

function scheduleTiltPreview(card) {
  if (card.tiltAnimating) return; // don't fight the intro animation
  if (tiltPreviewTimer) clearTimeout(tiltPreviewTimer);
  tiltPreviewTimer = setTimeout(() => {
    void applyTiltPreview(card, { encode: true });
  }, 60);
}

/**
 * Animate sliders + image together from `from` → `to` (coherent intro).
 * After this, user can tweak manually.
 */
async function animateTiltTo(card, toTilt, durationMs = 1100) {
  if (!card.sourceImageData) return;
  const from = {
    rollDeg: Number(card.tilt?.rollDeg) || 0,
    s: Number(card.tilt?.s) || 0,
    asym: Number(card.tilt?.asym) || 0,
  };
  const to = {
    rollDeg: Number(toTilt?.rollDeg) || 0,
    s: Number(toTilt?.s) || 0,
    asym: Number(toTilt?.asym) || 0,
  };
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dur = reduced ? 80 : durationMs;

  card.tiltAnimating = true;
  // lock controls during intro
  syncTiltControls(card);

  const ease = (u) => {
    const x = Math.min(1, Math.max(0, u));
    return x * x * (3 - 2 * x);
  };
  const t0 = performance.now();

  await new Promise((resolve) => {
    function frame(now) {
      const u = ease((now - t0) / Math.max(dur, 40));
      const t = Math.min(1, u);
      card.tilt = {
        rollDeg: from.rollDeg + (to.rollDeg - from.rollDeg) * t,
        s: from.s + (to.s - from.s) * t,
        asym: from.asym + (to.asym - from.asym) * t,
      };
      // encode only on last frames — keeps 60fps
      void applyTiltPreview(card, { encode: t >= 1 });
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    }
    requestAnimationFrame(frame);
  });

  card.tilt = { ...to };
  await applyTiltPreview(card, { encode: true });
  card.tiltAnimating = false;
  card.tiltDirty = false;
  syncTiltControls(card);
}

async function rerunAiFromStraight(card) {
  if (!card.straightB64) {
    await applyTiltPreview(card, { encode: true });
  }
  if (!card.straightB64) return;

  card.status = "ai";
  card.error = null;
  card.resultB64 = null;
  renderCard(card);

  try {
    const res = await fetch("/api/stage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_base64: card.straightB64,
        mime_type: "image/jpeg",
        filename: card.name,
        mode,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    card.resultB64 = data.image_base64;
    card.resultName = data.filename || null;
    card.status = "done";
    card.error = null;
    card.tiltDirty = false;
    // Fresh KI base for optional post-AI geometric tilt (no re-run needed)
    try {
      card.kiSourceImageData = await jpegBase64ToImageData(card.resultB64);
    } catch {
      card.kiSourceImageData = null;
    }
    if (!card.tiltByTarget) card.tiltByTarget = {};
    card.tiltByTarget.ki = emptyTilt();
  } catch (err) {
    card.status = "error";
    card.error = err && err.message ? err.message : String(err);
  }
  renderCard(card);
}

function createCardEl(card) {
  const el = document.createElement("article");
  el.className = "card";
  el.dataset.id = card.id;
  el.innerHTML = `
    <div class="card-head">
      <div class="meta">
        <div class="name" title="${escapeHtml(card.name)}">${escapeHtml(card.name)}</div>
        <div class="badge queued">Warteschlange</div>
        <div class="straight-meta" hidden></div>
      </div>
      <div class="card-actions">
        <button type="button" class="btn btn-sm btn-regen">Neu starten</button>
        <button type="button" class="btn btn-sm btn-primary btn-dl" disabled>Herunterladen</button>
      </div>
    </div>
    <div class="pair triple">
      <div class="pane original-pane">
        <span class="pane-label">Original</span>
        <div class="placeholder"><div class="spinner"></div><span class="load-msg">Bild wird hochgeladen…</span></div>
      </div>
      <div class="pane straight-pane">
        <span class="pane-label">1 · Begradigt</span>
        <div class="placeholder"><div class="spinner"></div><span class="load-msg">Wartet…</span></div>
      </div>
      <div class="pane result-pane">
        <span class="pane-label">2 · KI</span>
        <div class="placeholder"><div class="spinner"></div><span class="load-msg">Wartet…</span></div>
      </div>
    </div>
    <div class="tilt-bar" hidden>
      <div class="tilt-bar-head">
        <div class="tilt-target-seg" role="group" aria-label="Neigung anwenden auf">
          <button type="button" class="btn btn-sm tilt-target-begradigt active">Begradigt</button>
          <button type="button" class="btn btn-sm tilt-target-ki" hidden>KI-Bild</button>
        </div>
        <span class="tilt-title">Neigung manuell · 0 = Originalbild</span>
        <span class="tilt-dirty" hidden></span>
        <button type="button" class="btn btn-sm tilt-guides-btn" aria-pressed="false" title="Hilfslinien ein- und ausschalten">Hilfslinien aus</button>
      </div>
      <div class="tilt-rows">
        <div class="tilt-row">
          <label title="Manuell: leichte Drehung (±8°). Nur hier — nicht in Auto.">HORIZONT</label>
          <button type="button" class="btn btn-sm tilt-nudge" data-axis="roll" data-delta="-0.5">−</button>
          <input type="range" class="tilt-roll" min="-8" max="8" step="0.1" value="0" />
          <button type="button" class="btn btn-sm tilt-nudge" data-axis="roll" data-delta="0.5">+</button>
          <input type="number" class="tilt-roll-num mono" min="-8" max="8" step="0.1" value="0" aria-label="Horizont Grad" />
          <span class="tilt-unit mono">°</span>
        </div>
        <div class="tilt-row">
          <label title="Stürzende Linien (positiv = oben breiter)">STURZ</label>
          <button type="button" class="btn btn-sm tilt-nudge" data-axis="s" data-delta="-0.02">−</button>
          <input type="range" class="tilt-ks" min="-0.45" max="0.45" step="0.01" value="0" />
          <button type="button" class="btn btn-sm tilt-nudge" data-axis="s" data-delta="0.02">+</button>
          <input type="number" class="tilt-ks-num mono" min="-0.45" max="0.45" step="0.01" value="0" aria-label="Sturz" />
          <span class="tilt-unit mono"></span>
        </div>
        <div class="tilt-row">
          <label title="Links/rechts unterschiedlich">ASYM. L/R</label>
          <button type="button" class="btn btn-sm tilt-nudge" data-axis="asym" data-delta="-0.02">−</button>
          <input type="range" class="tilt-asym" min="-0.35" max="0.35" step="0.01" value="0" />
          <button type="button" class="btn btn-sm tilt-nudge" data-axis="asym" data-delta="0.02">+</button>
          <input type="number" class="tilt-asym-num mono" min="-0.35" max="0.35" step="0.01" value="0" aria-label="Asymmetrie" />
          <span class="tilt-unit mono"></span>
        </div>
      </div>
      <div class="tilt-actions">
        <button type="button" class="btn btn-sm tilt-reset" title="Alle Werte auf 0 — Original">Original (0)</button>
        <button type="button" class="btn btn-sm tilt-auto" title="Auto-Sturz-Werte wiederherstellen">Auto-Werte</button>
        <button type="button" class="btn btn-sm btn-primary tilt-ai">KI mit dieser Neigung</button>
      </div>
    </div>
    <div class="card-err" hidden></div>`;

  // default tilt state
  if (!card.tilt) card.tilt = emptyTilt();
  if (!card.tiltAuto) card.tiltAuto = emptyTilt();
  if (!card.tiltByTarget) card.tiltByTarget = { begradigt: emptyTilt(), ki: emptyTilt() };
  if (!card.tiltTarget) card.tiltTarget = "begradigt";
  card.showGuides = false;
  card.tiltDirty = false;

  const bar = el.querySelector(".tilt-bar");
  const readTiltFromSliders = () => ({
    rollDeg: parseFloat(bar.querySelector(".tilt-roll").value) || 0,
    s: parseFloat(bar.querySelector(".tilt-ks").value) || 0,
    asym: parseFloat(bar.querySelector(".tilt-asym").value) || 0,
  });
  const onTiltInput = () => {
    if (card.tiltAnimating) return;
    card.tilt = readTiltFromSliders();
    // Persist per target
    if (!card.tiltByTarget) card.tiltByTarget = {};
    card.tiltByTarget[tiltTarget(card)] = { ...card.tilt };
    scheduleTiltPreview(card);
  };
  bar.querySelector(".tilt-roll").addEventListener("input", onTiltInput);
  bar.querySelector(".tilt-ks").addEventListener("input", onTiltInput);
  bar.querySelector(".tilt-asym").addEventListener("input", onTiltInput);

  bar.querySelector(".tilt-target-begradigt")?.addEventListener("click", () => {
    void setTiltTarget(card, "begradigt");
  });
  bar.querySelector(".tilt-target-ki")?.addEventListener("click", () => {
    void setTiltTarget(card, "ki");
  });

  // Editable number fields (same values, changeable)
  const bindNum = (sel, axis, min, max) => {
    const inp = bar.querySelector(sel);
    if (!inp) return;
    const apply = () => {
      let v = parseFloat(inp.value);
      if (Number.isNaN(v)) v = 0;
      v = Math.max(min, Math.min(max, v));
      if (!card.tilt) card.tilt = { rollDeg: 0, s: 0, asym: 0 };
      card.tilt[axis] = v;
      syncTiltControls(card);
      scheduleTiltPreview(card);
    };
    inp.addEventListener("change", apply);
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        apply();
      }
    });
  };
  bindNum(".tilt-roll-num", "rollDeg", -8, 8);
  bindNum(".tilt-ks-num", "s", -0.45, 0.45);
  bindNum(".tilt-asym-num", "asym", -0.35, 0.35);

  bar.querySelectorAll(".tilt-nudge").forEach((btn) => {
    btn.addEventListener("click", () => {
      const axis = btn.getAttribute("data-axis");
      const delta = parseFloat(btn.getAttribute("data-delta") || "0");
      if (!card.tilt) card.tilt = { rollDeg: 0, s: 0, asym: 0 };
      if (axis === "roll") {
        card.tilt.rollDeg = Math.max(
          -8,
          Math.min(8, (card.tilt.rollDeg || 0) + delta)
        );
      } else if (axis === "s") {
        card.tilt.s = Math.max(-0.45, Math.min(0.45, (card.tilt.s || 0) + delta));
      } else if (axis === "asym") {
        card.tilt.asym = Math.max(-0.35, Math.min(0.35, (card.tilt.asym || 0) + delta));
      }
      syncTiltControls(card);
      scheduleTiltPreview(card);
    });
  });

  // 0 / 0 / 0 → original photo (begradigt) or pure KI (ki target)
  bar.querySelector(".tilt-reset").addEventListener("click", () => {
    card.tilt = emptyTilt();
    card.tiltDirty = false;
    if (!card.tiltByTarget) card.tiltByTarget = {};
    card.tiltByTarget[tiltTarget(card)] = emptyTilt();
    syncTiltControls(card);
    void applyTiltPreview(card, { encode: true });
  });

  // Restore auto-detected sturz values (begradigt only)
  bar.querySelector(".tilt-auto").addEventListener("click", () => {
    card.tilt = { ...(card.tiltAuto || emptyTilt()) };
    if (!card.tiltByTarget) card.tiltByTarget = {};
    card.tiltByTarget.begradigt = { ...card.tilt };
    syncTiltControls(card);
    void applyTiltPreview(card, { encode: true });
  });

  bar.querySelector(".tilt-ai").addEventListener("click", () => {
    void (async () => {
      await applyTiltPreview(card, { encode: true });
      await rerunAiFromStraight(card);
    })();
  });

  bar.querySelector(".tilt-guides-btn").addEventListener("click", () => {
    card.showGuides = !card.showGuides;
    renderCard(card);
  });

  el.querySelector(".btn-regen").addEventListener("click", () => {
    closePointEditUi();
    card.status = "loading";
    card.originalReady = false;
    card.error = null;
    card.resultB64 = null;
    card.straightUrl = null;
    card.straightB64 = null;
    card.straightMeta = null;
    card.baseImageData = null;
    card.tilt = { rollDeg: 0, s: 0, asym: 0 };
    card.tiltDirty = false;
    renderCard(card);
    processQueue([card]);
  });

  el.querySelector(".btn-dl").addEventListener("click", () => {
    if (!card.resultB64) return;
    const a = document.createElement("a");
    a.href = "data:image/jpeg;base64," + card.resultB64;
    a.download =
      card.resultName ||
      card.name.replace(/\.[^.]+$/, "") + " - bearbeitet.jpg";
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  el.querySelector(".result-pane").addEventListener("click", (e) => {
    const img = e.target.closest("img.editable");
    if (!img) return;
    e.preventDefault();
    openPointEdit(card, img, e);
  });

  return el;
}

/** Mount a viz canvas in the straighten pane (letterboxed). */
function mountStraightenCanvas(card) {
  const pane = card.el.querySelector(".straight-pane");
  if (!pane) return null;
  pane
    .querySelectorAll(
      ":scope > img, :scope > .placeholder, :scope > canvas.straight-viz, :scope > .viz-status, :scope > .tilt-guides"
    )
    .forEach((el) => el.remove());

  let labelEl = pane.querySelector(":scope > .pane-label");
  if (!labelEl) {
    labelEl = document.createElement("span");
    labelEl.className = "pane-label";
    pane.appendChild(labelEl);
  }
  labelEl.textContent = "1 · Begradigt";

  const statusEl = document.createElement("div");
  statusEl.className = "viz-status";
  statusEl.textContent = "Analyse…";
  pane.appendChild(statusEl);

  const canvas = document.createElement("canvas");
  canvas.className = "straight-viz";
  pane.appendChild(canvas);
  return { canvas, statusEl, pane };
}

function fitVizCanvas(canvas) {
  if (!canvas) return;
  canvas.style.display = "block";
  canvas.style.maxWidth = "100%";
  canvas.style.maxHeight = "100%";
  canvas.style.width = "auto";
  canvas.style.height = "auto";
  canvas.style.objectFit = "contain";
}

/**
 * Spinner until original pixels are ready, then show Original, then return.
 */
async function ensureOriginalLoaded(card) {
  if (card.originalReady && card.el.querySelector(".original-pane img")) {
    return true;
  }

  card.status = "loading";
  card.error = null;
  card.originalReady = false;
  renderCard(card); // spinner: «Bild wird hochgeladen…»
  await waitPaint();

  // Decode off the visible path first
  const preload = new Image();
  preload.src = card.originalUrl;
  await waitImage(preload);

  // Now show Original (bitmap already decoded)
  card.originalReady = true;
  card.status = "queued";
  renderCard(card);

  const origImg = card.el.querySelector(".original-pane img");
  if (origImg) await waitImage(origImg);
  await waitPaint();
  await waitPaint();
  return true;
}


/** First "Badzimmer.jpg", then "Badzimmer 2.jpg", … */
function nextRoomFilename(roomKey, roomLabel, exceptId) {
  const key = String(roomKey || "sonstiges").toLowerCase();
  const label = String(roomLabel || "Sonstiges").trim() || "Sonstiges";
  let count = 0;
  for (const c of cards) {
    if (!c || c.id === exceptId) continue;
    if (c.roomKey && String(c.roomKey).toLowerCase() === key) {
      count += 1;
      continue;
    }
    const stem = String(c.name || "").replace(/\.[^.]+$/, "").trim();
    const m = stem.match(/^(.+?)(?:\s+(\d+))?$/);
    if (m && m[1].toLowerCase() === label.toLowerCase()) count += 1;
  }
  const base = count === 0 ? label : `${label} ${count + 1}`;
  return `${base}.jpg`;
}

function applyCardName(card, filename, roomKey, roomLabel) {
  if (!card || !filename) return;
  card.name = filename;
  card.nameAuto = true;
  if (roomKey) card.roomKey = roomKey;
  if (roomLabel) card.roomLabel = roomLabel;
  const nameEl = card.el && card.el.querySelector(".name");
  if (nameEl) {
    nameEl.textContent = filename;
    nameEl.title = filename;
  }
}

/** Vision: classify room → Badzimmer / Badzimmer 2 / Wohnzimmer … */
async function renameCardFromVision(card) {
  if (!card || card.nameAuto) return;
  try {
    statusText.textContent = "Raum wird erkannt…";
    if (!card.originalB64) {
      card.originalB64 = await fileToBase64(card.file);
    }
    const res = await fetch("/api/analyze-name", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_base64: card.originalB64,
        mime_type: card.mime || "image/jpeg",
        filename: card.name || "bild.jpg",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      console.warn("auto-name failed", data.error || res.status);
      return;
    }
    const roomKey = data.room_key || "sonstiges";
    const roomLabel = data.room_label || data.stem || "Sonstiges";
    applyCardName(card, nextRoomFilename(roomKey, roomLabel, card.id), roomKey, roomLabel);
  } catch (err) {
    console.warn("auto-name error", err);
  }
}

async function processOne(card) {
  try {
    await ensureOriginalLoaded(card);
  } catch (err) {
    console.warn("original load failed", err);
    card.status = "error";
    card.error = "Bild konnte nicht geladen werden.";
    renderCard(card);
    return;
  }

  // Content-based rename (before straighten so downloads use the new name)
  if (!card.nameAuto) {
    await renameCardFromVision(card);
  }

  // Original is on screen — now algorithm visualization
  card.status = "straightening";
  const badge = card.el.querySelector(".badge");
  if (badge) {
    badge.textContent = badgeLabel("straightening");
    badge.className = "badge straightening";
  }
  const mounted = mountStraightenCanvas(card);
  await waitPaint();

  try {
    const id = await blobToImageData(card.file);
    let out;
    if (mounted && mounted.canvas) {
      out = await autoStraightenAnimated(mounted.canvas, id, {
        reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        fitCanvas: fitVizCanvas,
        onLabel: (s) => {
          if (mounted.statusEl) mounted.statusEl.textContent = s;
        },
      });
    } else {
      out = await autoStraighten(id);
    }

    card.straightMeta = { ...out.meta, applied: out.applied };
    // Source = uncorrected (0 = original). Auto result → animate sliders there.
    card.sourceImageData = cloneImageData(
      out.sourceImageData || out.imageData
    );
    card.baseImageData = card.sourceImageData;
    card.tiltAuto = tiltFromKeystone(out.meta && out.meta.keystone);
    card.tilt = { rollDeg: 0, s: 0, asym: 0 };
    card.tiltDirty = false;
    card.status = "straightened";
    // Drop viz canvas before showing img (avoid side-by-side split)
    const sp = card.el.querySelector(".straight-pane");
    if (sp) {
      sp.querySelectorAll("canvas.straight-viz, .viz-status").forEach((el) =>
        el.remove()
      );
    }
    // Start at original (0), show controls, then animate sliders + image together
    await applyTiltPreview(card, { encode: true });
    renderCard(card);
    await waitPaint();
    // Coherent: image + sliders ease into auto sturz; then user can tweak
    await animateTiltTo(card, card.tiltAuto, 1200);
    renderCard(card);
  } catch (err) {
    console.warn("straighten failed", err);
    card.straightMeta = { applied: false, method: "error-passthrough", rollDeg: 0 };
    try {
      if (!card.originalB64) {
        card.originalB64 = await fileToBase64(card.file);
      }
      card.straightB64 = card.originalB64;
      card.straightUrl = card.originalUrl;
      card.status = "straightened";
      renderCard(card);
    } catch {
      card.status = "error";
      card.error = "Begradigen fehlgeschlagen: " + (err.message || String(err));
      renderCard(card);
      return;
    }
  }

  // Schritt 2 (KI) nur manuell — «KI mit dieser Neigung»
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const i = result.indexOf(",");
      resolve(i >= 0 ? result.slice(i + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

async function processQueue(onlyCards) {
  const work = onlyCards || cards;
  // Don't clobber loading/straightening — processOne owns the flow
  for (const c of work) {
    if (
      c.status !== "straightening" &&
      c.status !== "ai" &&
      c.status !== "loading" &&
      c.status !== "editing"
    ) {
      if (c.status !== "loading") {
        c.error = null;
      }
    }
  }

  queueRunning = true;
  updateChrome();

  let idx = 0;
  const list = work.slice();
  async function worker() {
    while (idx < list.length) {
      const i = idx++;
      const card = list[i];
      if (!card) break;
      await processOne(card);
    }
  }

  const nWorkers = Math.min(CONCURRENCY, list.length || 1);
  await Promise.all(Array.from({ length: nWorkers }, () => worker()));

  queueRunning = false;
  updateChrome();
  for (const c of cards) renderCard(c);
}

async function addFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;

  const room = MAX_IMAGES - cards.length;
  if (room <= 0) {
    statusText.textContent = `Maximum ${MAX_IMAGES} Bilder erreicht.`;
    return;
  }
  const take = files.slice(0, room);
  const newCards = [];
  for (const file of take) {
    const id = uid();
    const originalUrl = URL.createObjectURL(file);
    const card = {
      id,
      file,
      name: file.name || "bild.jpg",
      nameAuto: false,
      roomKey: null,
      roomLabel: null,
      originalUrl,
      originalReady: false,
      originalB64: null,
      mime: file.type || "image/jpeg",
      straightUrl: null,
      straightB64: null,
      straightMeta: null,
      resultB64: null,
      resultName: null,
      status: /** @type {CardStatus} */ ("loading"),
      error: null,
      el: null,
    };
    card.el = createCardEl(card);
    // Start with spinner on original (createCardEl may put img — renderCard fixes)
    cards.push(card);
    newCards.push(card);
    canvas.appendChild(card.el);
    renderCard(card); // shows «Bild wird hochgeladen…»
  }
  updateChrome();
  // processOne: loading → original visible → algorithm viz
  processQueue(newCards);
}

btnGenerate.addEventListener("click", () => {
  for (const c of cards) {
    c.status = "loading";
    c.originalReady = false;
    c.error = null;
    c.resultB64 = null;
    c.straightUrl = null;
    c.straightB64 = null;
    c.straightMeta = null;
    c.baseImageData = null;
    c.tilt = { rollDeg: 0, s: 0, asym: 0 };
    c.tiltDirty = false;
    renderCard(c);
  }
  processQueue(cards);
});

btnClear.addEventListener("click", () => {
  if (queueRunning) return;
  for (const c of cards) {
    URL.revokeObjectURL(c.originalUrl);
    c.el.remove();
  }
  cards = [];
  updateChrome();
});

function bindUploadClick(btn) {
  if (btn && fileInput) {
    btn.addEventListener("click", () => fileInput.click());
  }
}
bindUploadClick(btnUploadNav);
bindUploadClick(btnUploadHero);

fileInput.addEventListener("change", () => {
  addFiles(fileInput.files);
  fileInput.value = "";
});

function setUploadDragover(on) {
  [btnUploadNav, btnUploadHero].forEach((el) => {
    if (el) el.classList.toggle("dragover", on);
  });
}

// Drag-Highlight + Ablegen auf der Seite
["dragenter", "dragover"].forEach((ev) => {
  document.addEventListener(ev, (e) => {
    e.preventDefault();
    setUploadDragover(true);
  });
});
["dragleave", "dragend"].forEach((ev) => {
  document.addEventListener(ev, () => {
    setUploadDragover(false);
  });
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  setUploadDragover(false);
  const dt = e.dataTransfer;
  if (dt && dt.files && dt.files.length) addFiles(dt.files);
});

window.addEventListener("paste", (e) => {
  const items = e.clipboardData && e.clipboardData.files;
  if (items && items.length) addFiles(items);
});

// Point-edit popover wiring
const pointEditPop = document.getElementById("pointEditPop");
const pointEditInput = document.getElementById("pointEditInput");
const pointEditGo = document.getElementById("pointEditGo");
const pointEditCancel = document.getElementById("pointEditCancel");

if (pointEditGo) {
  pointEditGo.addEventListener("click", () => {
    void submitPointEdit();
  });
}
if (pointEditCancel) {
  pointEditCancel.addEventListener("click", () => closePointEditUi());
}
if (pointEditInput) {
  pointEditInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitPointEdit();
    } else if (e.key === "Escape") {
      closePointEditUi();
    }
  });
}
// Quick chips
document.querySelectorAll("[data-edit-chip]").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!pointEditInput) return;
    const chip = btn.getAttribute("data-edit-chip") || "";
    pointEditInput.value = chip;
    // Red «Entfernen»: start immediately
    if (btn.getAttribute("data-edit-submit") === "1") {
      void submitPointEdit();
      return;
    }
    pointEditInput.focus();
  });
});

// Close popover when clicking outside
document.addEventListener("mousedown", (e) => {
  if (!activePointEdit || !pointEditPop || pointEditPop.hidden) return;
  if (pointEditPop.contains(e.target)) return;
  if (e.target.closest && e.target.closest("img.editable")) return;
  closePointEditUi();
});

window.addEventListener("resize", () => {
  refitAllGuides();
});

updateChrome();
