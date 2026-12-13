import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { LICENCE_CONFIG, PROJECT_ROOT } from './config.ts';

/* ------------------------------------------------------------------ */
/* Snapshot types (only fields authorised for the face of the licence) */
/* ------------------------------------------------------------------ */

export interface LicencePetSnapshot {
  petId: string;
  petName: string;
  species: string;
  breed: string;
  gender: string;
  ageYears: string;
  ageMonths: string;
  ageRecordedOn: string;
  colour: string;
  identificationMark: string;
  microchipNumber: string | null;
  /** Photograph from the approved registration record (data URL), never generated */
  photoDataUrl: string | null;
}

export interface LicenceOwnerSnapshot {
  ownerId: string;
  fullName: string;
  doorNo: string;
  locality: string;
  streetName: string;
  zone: string;
  wardNo: string;
  pinCode: string;
  city: string;
  state: string;
}

export interface CertificateRenderInput {
  variant: 'official' | 'print';
  licenceNumber: string;
  registrationRef: string;
  versionNumber: number;
  lifecycleAction: 'INITIAL_ISSUE' | 'RENEWAL' | 'AMENDMENT';
  issueDateIso: string;
  expiryDateIso: string;
  approvalDateIso: string;
  approvalReference: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';
  officerName: string;
  officerDesignation: string;
  verificationToken: string;
  verificationUrl: string;
  pet: LicencePetSnapshot;
  owner: LicenceOwnerSnapshot;
}

/* ------------------------------ helpers ----------------------------- */

const NAVY = '#0F2342';
const NAVY_DEEP = '#0A1830';
const GOLD = '#B08D3F';
const GOLD_DARK = '#8A6A26';
const GOLD_LIGHT = '#D9BE7C';
const IVORY = '#FAF6EC';
const MAROON = '#7A1E1E';

const esc = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const f = (n: number) => n.toFixed(2);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function formatCertDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

let cachedFontCss: string | null = null;
function fontFaceCss(): string {
  if (cachedFontCss) return cachedFontCss;
  const dir = path.join(PROJECT_ROOT, 'server', 'assets', 'fonts');
  const list = JSON.parse(fs.readFileSync(path.join(dir, 'fonts.json'), 'utf8')) as Array<{
    family: string;
    weight: number;
    file: string;
    unicodeRange: string;
  }>;
  cachedFontCss = list
    .map((e) => {
      const b64 = fs.readFileSync(path.join(dir, e.file)).toString('base64');
      return `@font-face{font-family:'${e.family}';font-style:normal;font-weight:${e.weight};src:url(data:font/woff2;base64,${b64}) format('woff2');unicode-range:${e.unicodeRange};}`;
    })
    .join('\n');
  return cachedFontCss;
}

let cachedEmblem: string | null = null;
function emblemDataUrl(): string {
  if (cachedEmblem) return cachedEmblem;
  const bytes = fs.readFileSync(LICENCE_CONFIG.emblemFilePath);
  cachedEmblem = `data:image/png;base64,${bytes.toString('base64')}`;
  return cachedEmblem;
}

/* --------------------------- guilloche art -------------------------- */

/** Interwoven phase-shifted sinusoids along one straight border segment. */
function guillocheBandSide(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  amplitude: number,
  wavelength: number,
  curves: number,
): string[] {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / len;
  const uy = (y1 - y0) / len;
  const nx = -uy;
  const ny = ux;
  const waves = Math.max(1, Math.round(len / wavelength));
  const lambda = len / waves;
  const out: string[] = [];
  for (let k = 0; k < curves; k += 1) {
    const phase = (k * Math.PI) / (curves / 2);
    let d = '';
    for (let s = 0; s <= len + 0.001; s += 0.45) {
      const mod = 0.72 + 0.28 * Math.cos((2 * Math.PI * s) / (lambda * 3));
      const off = amplitude * mod * Math.sin((2 * Math.PI * s) / lambda + phase);
      const px = x0 + ux * s + nx * off;
      const py = y0 + uy * s + ny * off;
      d += `${d ? 'L' : 'M'}${f(px)} ${f(py)}`;
    }
    out.push(d);
  }
  return out;
}

/** Polar guilloche rosette: overlapping rotated harmonic rings. */
function rosettePaths(
  cx: number,
  cy: number,
  baseR: number,
  amp: number,
  lobes: number,
  copies: number,
): string[] {
  const out: string[] = [];
  for (let j = 0; j < copies; j += 1) {
    const rot = (j * 2 * Math.PI) / (lobes * copies);
    let d = '';
    const steps = 540;
    for (let i = 0; i <= steps; i += 1) {
      const t = (i / steps) * 2 * Math.PI;
      const r = baseR + amp * Math.cos(lobes * t + rot * lobes);
      const x = cx + r * Math.cos(t);
      const y = cy + r * Math.sin(t);
      d += `${i === 0 ? 'M' : 'L'}${f(x)} ${f(y)}`;
    }
    out.push(`${d}Z`);
  }
  return out;
}

/** Spirograph (hypotrochoid) for dense engraved rosette centres. */
function hypotrochoid(cx: number, cy: number, R: number, r: number, dd: number, turns: number): string {
  let d = '';
  const steps = 1600;
  for (let i = 0; i <= steps; i += 1) {
    const t = (i / steps) * turns * 2 * Math.PI;
    const x = cx + (R - r) * Math.cos(t) + dd * Math.cos(((R - r) / r) * t);
    const y = cy + (R - r) * Math.sin(t) - dd * Math.sin(((R - r) / r) * t);
    d += `${i === 0 ? 'M' : 'L'}${f(x)} ${f(y)}`;
  }
  return d;
}

function fineLineBackground(): string {
  const lines: string[] = [];
  for (let i = 0; i < 128; i += 1) {
    const yBase = 15 + i * 1.42;
    let d = '';
    for (let x = 14; x <= 283; x += 0.9) {
      const y = yBase + 0.55 * Math.sin((2 * Math.PI * x) / 11 + i * 0.42) + 0.25 * Math.sin((2 * Math.PI * x) / 37 - i * 0.2);
      d += `${d ? 'L' : 'M'}${f(x)} ${f(y)}`;
    }
    lines.push(`<path d="${d}"/>`);
  }
  return lines.join('');
}

const MICROTEXT_UNIT = 'MUNICIPAL CORPORATION | PET REGISTRATION | OFFICIAL LICENCE | ';

function repeatMicro(times: number, unit = MICROTEXT_UNIT) {
  return esc(unit.repeat(times));
}

function borderSvg(): string {
  const W = 297;
  const H = 210;
  const bandIn = 8.4;
  const bandOut = 12.4;
  const mid = (bandIn + bandOut) / 2;
  const cornerPad = 12.5;

  const sides = [
    [cornerPad, mid, W - cornerPad, mid],
    [W - mid, cornerPad, W - mid, H - cornerPad],
    [W - cornerPad, H - mid, cornerPad, H - mid],
    [mid, H - cornerPad, mid, cornerPad],
  ];
  const navyPaths: string[] = [];
  const goldPaths: string[] = [];
  for (const [x0, y0, x1, y1] of sides) {
    const curves = guillocheBandSide(x0, y0, x1, y1, 1.75, 6.2, 8);
    curves.forEach((d, idx) => (idx % 2 === 0 ? navyPaths : goldPaths).push(d));
    const fine = guillocheBandSide(x0, y0, x1, y1, 0.95, 2.6, 4);
    fine.forEach((d) => goldPaths.push(d));
  }

  const corners = [
    [10.4, 10.4],
    [W - 10.4, 10.4],
    [W - 10.4, H - 10.4],
    [10.4, H - 10.4],
  ];
  const cornerArt = corners
    .map(([cx, cy]) => {
      const ring = rosettePaths(cx, cy, 4.1, 1.3, 12, 4)
        .map((d) => `<path d="${d}" stroke="${NAVY}" stroke-width="0.1" fill="none"/>`)
        .join('');
      const inner = `<path d="${hypotrochoid(cx, cy, 3.3, 1.1, 1.6, 1)}" stroke="${GOLD_DARK}" stroke-width="0.09" fill="none"/>`;
      return `<circle cx="${cx}" cy="${cy}" r="5.9" fill="${IVORY}" stroke="${NAVY}" stroke-width="0.3"/>
              <circle cx="${cx}" cy="${cy}" r="5.3" fill="none" stroke="${GOLD}" stroke-width="0.15"/>${ring}${inner}
              <circle cx="${cx}" cy="${cy}" r="0.7" fill="${GOLD_DARK}"/>`;
    })
    .join('');

  const microRect = (inset: number) =>
    `M${inset} ${inset} H${W - inset} V${H - inset} H${inset} Z`;

  return `
  <svg class="layer" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <path id="microInner" d="${microRect(13.95)}"/>
      <path id="microOuter" d="${microRect(7.85)}"/>
    </defs>
    <rect x="6.6" y="6.6" width="${W - 13.2}" height="${H - 13.2}" fill="none" stroke="${NAVY}" stroke-width="0.6"/>
    <rect x="7.3" y="7.3" width="${W - 14.6}" height="${H - 14.6}" fill="none" stroke="${GOLD}" stroke-width="0.18"/>
    <text font-family="Noto Sans" font-weight="600" font-size="0.5" fill="${NAVY}" letter-spacing="0.03">
      <textPath href="#microOuter">${repeatMicro(64)}</textPath>
    </text>
    <g fill="none" stroke-linecap="round">
      ${navyPaths.map((d) => `<path d="${d}" stroke="${NAVY}" stroke-width="0.11"/>`).join('')}
      ${goldPaths.map((d) => `<path d="${d}" stroke="${GOLD_DARK}" stroke-width="0.085"/>`).join('')}
    </g>
    <rect x="12.9" y="12.9" width="${W - 25.8}" height="${H - 25.8}" fill="none" stroke="${GOLD}" stroke-width="0.32"/>
    <text font-family="Noto Sans" font-weight="600" font-size="0.52" fill="${GOLD_DARK}" letter-spacing="0.03">
      <textPath href="#microInner">${repeatMicro(64)}</textPath>
    </text>
    <rect x="14.25" y="14.25" width="${W - 28.5}" height="${H - 28.5}" fill="none" stroke="${NAVY}" stroke-width="0.16"/>
    ${cornerArt}
  </svg>`;
}

function backgroundSvg(): string {
  const centre = rosettePaths(148.5, 112, 46, 9, 18, 6)
    .map((d) => `<path d="${d}"/>`)
    .join('');
  const centre2 = rosettePaths(148.5, 112, 30, 6, 24, 4)
    .map((d) => `<path d="${d}"/>`)
    .join('');
  return `
  <svg class="layer" viewBox="0 0 297 210" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs><clipPath id="inner"><rect x="14.4" y="14.4" width="268.2" height="181.2"/></clipPath></defs>
    <g clip-path="url(#inner)">
      <g fill="none" stroke="${GOLD}" stroke-width="0.06" opacity="0.32">${fineLineBackground()}</g>
      <g fill="none" stroke="${NAVY}" stroke-width="0.07" opacity="0.10">${centre}</g>
      <g fill="none" stroke="${GOLD_DARK}" stroke-width="0.07" opacity="0.14">${centre2}</g>
    </g>
  </svg>`;
}

function sealSvg(): string {
  const cx = 16;
  const cy = 16;
  const ring = rosettePaths(cx, cy, 12.1, 0.7, 36, 3)
    .map((d) => `<path d="${d}" fill="none" stroke="${GOLD_DARK}" stroke-width="0.09"/>`)
    .join('');
  const sealText = `${LICENCE_CONFIG.corporationName.toUpperCase()} \u2022 PET LICENSING AUTHORITY \u2022 `;
  return `
  <svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" class="seal-svg" aria-label="Official Authority Seal">
    <defs><path id="sealArc" d="M${cx} ${cy} m-13.1 0 a13.1 13.1 0 1 1 26.2 0 a13.1 13.1 0 1 1 -26.2 0"/></defs>
    <circle cx="${cx}" cy="${cy}" r="15.6" fill="${IVORY}" stroke="${NAVY}" stroke-width="0.55"/>
    <circle cx="${cx}" cy="${cy}" r="14.9" fill="none" stroke="${GOLD}" stroke-width="0.22"/>
    <text font-family="Noto Serif" font-weight="700" font-size="1.62" fill="${NAVY}" letter-spacing="0.12">
      <textPath href="#sealArc" textLength="81.5" lengthAdjust="spacing">${esc(sealText)}</textPath>
    </text>
    <circle cx="${cx}" cy="${cy}" r="11.55" fill="none" stroke="${NAVY}" stroke-width="0.3"/>
    ${ring}
    <circle cx="${cx}" cy="${cy}" r="10.1" fill="#fff" stroke="${GOLD}" stroke-width="0.25"/>
    <image href="${emblemDataUrl()}" x="${cx - 9.4}" y="${cy - 9.4}" width="18.8" height="18.8"/>
  </svg>`;
}

async function qrSvg(url: string): Promise<string> {
  const svg = await QRCode.toString(url, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 0,
    color: { dark: '#0A1426', light: '#FFFFFF' },
  });
  return svg.replace('<svg ', '<svg class="qr-svg" shape-rendering="crispEdges" ');
}

function field(label: string, value: string, opts: { span?: boolean; mono?: boolean; strong?: boolean } = {}) {
  return `<div class="field${opts.span ? ' span' : ''}">
    <div class="lbl">${esc(label)}</div>
    <div class="val${opts.mono ? ' mono' : ''}${opts.strong ? ' strong' : ''}">${esc(value) || '&mdash;'}</div>
  </div>`;
}

/* ----------------------------- template ----------------------------- */

const SAFE_RASTER_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

/**
 * Strictly allows only base64-encoded raster images (PNG/JPEG/WebP) from the registration record.
 * Rejects file://, http(s)://, javascript:, and SVG data URIs to prevent SSRF/LFI in Chromium PDF rendering.
 */
export function sanitizePetPhotoDataUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed.length > 8 * 1024 * 1024) return null;
  return SAFE_RASTER_DATA_URL_RE.test(trimmed) ? trimmed : null;
}

export async function buildCertificateHtml(input: CertificateRenderInput): Promise<string> {
  const { pet, owner } = input;
  const ageText = `${pet.ageYears || '0'} yr ${pet.ageMonths || '0'} mo (est. as on ${formatCertDate(
    pet.ageRecordedOn,
  )})`;
  const addressText = [owner.doorNo, owner.locality, owner.streetName]
    .filter((s) => s && s.trim())
    .join(', ');
  const addressLine2 = `Ward ${owner.wardNo}, Zone ${owner.zone}, ${owner.city} \u2013 ${owner.pinCode}, ${owner.state}`;

  const statusClass = input.status === 'ACTIVE' ? 'st-active' : 'st-inactive';
  const qr = await qrSvg(input.verificationUrl);

  const safePhotoUrl = sanitizePetPhotoDataUrl(pet.photoDataUrl);
  const photo = safePhotoUrl
    ? `<img class="pet-photo" src="${esc(safePhotoUrl)}" alt="Photograph of ${esc(pet.petName)}"/>`
    : `<div class="no-photo"><div>NO PHOTOGRAPH<br/>ON RECORD</div></div>`;

  const approvalBlock = `<div class="appr">
      <div class="appr-h">AUTHORISED OFFICER APPROVAL</div>
      <div class="appr-row"><span>Approved by</span><b>${esc(input.officerName)}</b></div>
      <div class="appr-row"><span>Designation</span><b>${esc(input.officerDesignation)}</b></div>
      <div class="appr-row"><span>Authority</span><b>${esc(LICENCE_CONFIG.departmentName)}, ${esc(LICENCE_CONFIG.corporationName)}</b></div>
      <div class="appr-two">
        <div class="appr-row"><span>Approval Date</span><b>${esc(formatCertDate(input.approvalDateIso))}</b></div>
        <div class="appr-row"><span>Approval Ref.</span><b class="mono">${esc(input.approvalReference)}</b></div>
      </div>
      <div class="appr-row"><span>Licence No.</span><b class="mono">${esc(input.licenceNumber)}</b></div>
      <div class="appr-note">Issued following official verification and approval. Confirm authenticity and live status against the Corporation's register via the QR code.</div>
    </div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<title>${esc(input.licenceNumber)} &middot; Pet Registration Licence &middot; ${esc(LICENCE_CONFIG.corporationName)}</title>
<style>
${fontFaceCss()}
@page { size: 297mm 210mm; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 297mm; height: 210mm; }
body { background: ${IVORY}; color: ${NAVY_DEEP}; font-family: 'Noto Sans', 'Noto Sans Tamil', sans-serif;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { position: relative; width: 297mm; height: 210mm; overflow: hidden; background: ${IVORY}; }
.layer { position: absolute; inset: 0; width: 297mm; height: 210mm; }
.abs { position: absolute; }
.serif { font-family: 'Noto Serif', serif; }
.mono { font-family: 'Noto Sans Mono', monospace; letter-spacing: 0.02em; }
.watermark { position: absolute; left: 104.5mm; top: 70mm; width: 88mm; height: 88mm; opacity: 0.055; filter: grayscale(1); }

/* Header */
.emblem { left: 19mm; top: 17.5mm; width: 27mm; height: 27mm; }
.hdr { left: 50mm; width: 182mm; top: 17.6mm; text-align: center; }
.hdr .ta { font-family: 'Noto Sans Tamil'; font-weight: 700; font-size: 9.6pt; color: ${NAVY}; letter-spacing: 0.02em; }
.hdr .corp { font-family: 'Noto Serif'; font-weight: 700; font-size: 15.6pt; color: ${NAVY}; letter-spacing: 0.05em; margin-top: 0.8mm; line-height: 1.05; }
.hdr .dept { font-weight: 600; font-size: 7.6pt; color: ${GOLD_DARK}; letter-spacing: 0.32em; margin-top: 1.6mm; }
.orn { display: flex; align-items: center; justify-content: center; gap: 2mm; margin-top: 1.2mm; }
.orn i { display: block; height: 0; border-top: 0.25mm solid ${GOLD}; width: 38mm; }
.orn b { display: block; width: 1.6mm; height: 1.6mm; background: ${GOLD}; transform: rotate(45deg); }
.serial { right: 19mm; top: 18mm; width: 44mm; text-align: right; border-left: 0.2mm solid ${GOLD}; }
.serial .k { font-size: 5.6pt; font-weight: 700; letter-spacing: 0.22em; color: ${GOLD_DARK}; }
.serial .v { font-family: 'Noto Sans Mono'; font-weight: 500; font-size: 10.4pt; color: ${MAROON}; margin-top: 0.4mm; letter-spacing: 0.04em; }
.serial .s { font-size: 6pt; color: ${NAVY}; margin-top: 0.6mm; font-weight: 600; }

/* Title */
.title { left: 15mm; width: 267mm; top: 46.5mm; text-align: center; }
.title h1 { font-family: 'Noto Serif'; font-weight: 700; font-size: 24pt; letter-spacing: 0.16em; color: ${NAVY}; line-height: 1; }
.title .sub { margin-top: 1.8mm; font-weight: 600; font-size: 8pt; letter-spacing: 0.46em; color: ${GOLD_DARK}; }
.title .rule { display: flex; align-items: center; justify-content: center; gap: 3mm; margin-top: 1.6mm; }
.title .rule i { display: block; width: 62mm; border-top: 0.2mm solid ${NAVY}; border-bottom: 0.2mm solid ${GOLD}; height: 0.9mm; }
.title .rule span { font-family: 'Noto Sans Tamil'; font-weight: 500; font-size: 7.2pt; color: ${NAVY}; }

/* Photo column */
.photo-col { left: 19mm; top: 68.5mm; width: 47mm; }
.cap { font-size: 5.4pt; font-weight: 700; letter-spacing: 0.18em; color: ${GOLD_DARK}; text-align: center; }
.frame { margin-top: 1.4mm; width: 47mm; height: 56mm; padding: 1.3mm; border: 0.5mm solid ${NAVY}; background: #fff;
  outline: 0.2mm solid ${GOLD}; outline-offset: 0.8mm; }
.pet-photo { width: 100%; height: 100%; object-fit: contain; object-position: center; background: #FAF7EE; display: block; }
.no-photo { width: 100%; height: 100%; display: grid; place-items: center; text-align: center; font-size: 6.5pt;
  font-weight: 700; letter-spacing: 0.15em; color: ${NAVY}; background: repeating-linear-gradient(45deg, #f3eee1 0 1mm, #fbf8f0 1mm 2mm); }
.photo-col .ref { margin-top: 2.8mm; text-align: center; font-size: 5.4pt; color: ${NAVY}; }
.photo-col .ref b { display: block; font-family: 'Noto Sans Mono'; font-size: 7.4pt; color: ${NAVY_DEEP}; margin-top: 0.4mm; font-weight: 500; }

/* Particulars */
.parts { left: 72mm; top: 68mm; width: 124mm; }
.sec { font-family: 'Noto Serif'; font-weight: 700; font-size: 7.4pt; letter-spacing: 0.16em; color: ${NAVY};
  border-bottom: 0.3mm solid ${NAVY}; padding-bottom: 0.7mm; margin-bottom: 1.4mm; display: flex; justify-content: space-between; }
.sec span { font-family: 'Noto Sans Tamil'; font-weight: 500; letter-spacing: 0; font-size: 6.4pt; color: ${GOLD_DARK}; }
.grid { display: grid; grid-template-columns: 1fr 1fr; column-gap: 5mm; row-gap: 1mm; }
.field { border-bottom: 0.15mm dotted ${GOLD_DARK}; padding-bottom: 0.6mm; min-width: 0; }
.field.span { grid-column: 1 / -1; }
.lbl { font-size: 5.3pt; font-weight: 700; letter-spacing: 0.14em; color: ${GOLD_DARK}; text-transform: uppercase; }
.val { font-size: 8.6pt; font-weight: 600; color: ${NAVY_DEEP}; margin-top: 0.2mm; line-height: 1.22; overflow-wrap: anywhere; }
.val.strong { font-family: 'Noto Serif'; font-size: 10.4pt; font-weight: 700; }
.val.mono { font-family: 'Noto Sans Mono'; font-weight: 500; font-size: 8.6pt; }
.gap { height: 2mm; }

/* Licence panel */
.lic { left: 201mm; top: 68mm; width: 77mm; border: 0.5mm solid ${NAVY}; outline: 0.2mm solid ${GOLD}; outline-offset: 0.7mm; background: rgba(255,255,255,0.72); }
.lic .h { background: ${NAVY}; color: #fff; font-family: 'Noto Serif'; font-weight: 700; font-size: 7.4pt; letter-spacing: 0.2em; text-align: center; padding: 1.4mm 0; }
.lic .h small { display: block; font-family: 'Noto Sans Tamil'; font-weight: 500; letter-spacing: 0; font-size: 6pt; color: ${GOLD_LIGHT}; margin-top: 0.3mm; }
.lic .b { padding: 2mm 3mm 2.4mm; display: grid; row-gap: 1.35mm; }
.lic .num { font-family: 'Noto Sans Mono'; font-size: 12.4pt; color: ${MAROON}; font-weight: 500; letter-spacing: 0.03em; }
.lic .two { display: grid; grid-template-columns: 1fr 1fr; column-gap: 3mm; }
.badge { display: inline-block; padding: 0.4mm 2.4mm; border-radius: 0.6mm; font-weight: 700; font-size: 8pt; letter-spacing: 0.18em; }
.st-active { color: #fff; background: #1E5A3A; }
.st-inactive { color: #fff; background: ${MAROON}; }
.lic .auth { font-size: 6.6pt; font-weight: 600; line-height: 1.3; color: ${NAVY_DEEP}; }

/* Bottom band */
.seal { left: 22mm; top: 151.5mm; width: 33mm; text-align: center; }
.seal-svg { width: 33mm; height: 33mm; display: block; }
.seal .cap { margin-top: 0.4mm; font-size: 4.6pt; letter-spacing: 0.1em; }
.sign { left: 64mm; top: 150.5mm; width: 168mm; }
.appr { border: 0.28mm solid ${NAVY}; border-left: 1.4mm solid ${GOLD}; background: rgba(255,255,255,0.82); padding: 2mm 3mm 2mm; }
.appr-h { font-family: 'Noto Serif'; font-size: 6.4pt; font-weight: 700; letter-spacing: 0.16em; color: ${NAVY}; margin-bottom: 1.2mm; border-bottom: 0.18mm solid ${GOLD}; padding-bottom: 0.6mm; }
.appr-row { display: flex; gap: 2.4mm; font-size: 7.4pt; line-height: 1.48; }
.appr-row span { width: 27mm; flex: none; color: ${GOLD_DARK}; font-weight: 700; text-transform: uppercase; font-size: 5.8pt; letter-spacing: 0.08em; padding-top: 0.35mm; }
.appr-row b { font-weight: 700; color: ${NAVY_DEEP}; overflow-wrap: anywhere; }
.appr-two { display: grid; grid-template-columns: 1fr 1fr; column-gap: 4mm; margin-top: 0.3mm; }
.appr-note { font-size: 5.2pt; color: #3a4659; margin-top: 1.1mm; line-height: 1.32; }
.legal { left: 19mm; top: 187.2mm; width: 210mm; font-size: 4.9pt; line-height: 1.35; color: #3a4659; }
.qr { right: 19mm; top: 151mm; width: 46mm; text-align: center; }
.qr-box { width: 31mm; height: 31mm; margin: 0 auto; background: #fff; padding: 1.6mm; border: 0.35mm solid ${NAVY}; outline: 0.2mm solid ${GOLD}; outline-offset: 0.6mm; }
.qr-svg { width: 100%; height: 100%; display: block; }
.qr .cap { margin-top: 1.6mm; font-size: 5.2pt; font-weight: 800; letter-spacing: 0.04em; color: ${NAVY}; white-space: nowrap; }
.qr .tok { display: none; }
</style></head>
<body><div class="page">
  ${backgroundSvg()}
  <img class="watermark" src="${emblemDataUrl()}" alt=""/>
  ${borderSvg()}

  <img class="abs emblem" src="${emblemDataUrl()}" alt="Emblem of ${esc(LICENCE_CONFIG.corporationName)}"/>
  <div class="abs hdr">
    <div class="ta">${esc(LICENCE_CONFIG.corporationNameTamil)}</div>
    <div class="corp">${esc(LICENCE_CONFIG.corporationName.toUpperCase())}</div>
    <div class="orn"><i></i><b></b><i></i></div>
    <div class="dept">${esc(LICENCE_CONFIG.departmentName.toUpperCase())}</div>
  </div>
  <div class="abs serial">
    <div class="k">LICENCE NO.</div>
    <div class="v">${esc(input.licenceNumber)}</div>
  </div>

  <div class="abs title">
    <h1>PET REGISTRATION LICENCE</h1>
    <div class="rule"><i></i><span>செல்லப்பிராணி பதிவு உரிமம்</span><i></i></div>
    <div class="sub">OFFICIAL LICENCE CERTIFICATE</div>
  </div>

  <div class="abs photo-col">
    <div class="cap">PHOTOGRAPH OF THE ANIMAL</div>
    <div class="frame">${photo}</div>
    <div class="ref">Registration Reference<b>${esc(input.registrationRef)}</b></div>
  </div>

  <div class="abs parts">
    <div class="sec">PARTICULARS OF THE REGISTERED ANIMAL <span>விலங்கின் விவரங்கள்</span></div>
    <div class="grid">
      ${field('Pet Name', pet.petName, { strong: true })}
      ${field('Species', pet.species)}
      ${field('Breed', pet.breed)}
      ${field('Gender', pet.gender)}
      ${field('Date of Birth / Estimated Age', ageText)}
      ${field('Colour', pet.colour)}
      ${field('Identifying Marks', pet.identificationMark || 'None recorded')}
      ${field('Microchip Number', pet.microchipNumber ? pet.microchipNumber : 'Not applicable', { mono: Boolean(pet.microchipNumber) })}
    </div>
    <div class="gap"></div>
    <div class="sec">PARTICULARS OF THE REGISTERED OWNER <span>உரிமையாளர் விவரங்கள்</span></div>
    <div class="grid">
      ${field("Registered Owner's Full Name", owner.fullName, { span: true, strong: true })}
      ${field('Registered Residential Address', `${addressText}, ${addressLine2}`, { span: true })}
      ${field('Registration Reference Number', input.registrationRef, { mono: true })}
      ${field('Zone / Ward', `Zone ${owner.zone} \u00b7 Ward ${owner.wardNo}`)}
    </div>
  </div>

  <div class="abs lic">
    <div class="h">LICENCE PARTICULARS<small>உரிம விவரங்கள்</small></div>
    <div class="b">
      <div><div class="lbl">Unique Licence Number</div><div class="num">${esc(input.licenceNumber)}</div></div>
      <div><div class="lbl">Registration Number</div><div class="val mono">${esc(input.registrationRef)}</div></div>
      <div class="two">
        <div><div class="lbl">Date of Issue</div><div class="val">${esc(formatCertDate(input.issueDateIso))}</div></div>
        <div><div class="lbl">Date of Expiry</div><div class="val">${esc(formatCertDate(input.expiryDateIso))}</div></div>
      </div>
      <div>
        <div class="lbl">Licence Status</div>
        <div style="margin-top:0.6mm"><span class="badge ${statusClass}">${esc(input.status)}</span></div>
      </div>
      <div><div class="lbl">Issuing Authority</div><div class="auth">${esc(LICENCE_CONFIG.issuingAuthorityTitle)}</div></div>
    </div>
  </div>
  <div class="abs seal">
    ${sealSvg()}
    <div class="cap">OFFICIAL AUTHORITY SEAL</div>
  </div>

  <div class="abs sign">
    ${approvalBlock}
  </div>

  <div class="abs legal">${esc(
    `This licence is issued by the ${LICENCE_CONFIG.corporationName} following verification and approval of the registration record. It is valid only for the animal and owner described above and only while its status in the Corporation's register is ACTIVE. Authenticity must be confirmed against the Corporation's register via the QR code. Any alteration renders this licence invalid.`,
  )}</div>

  <div class="abs qr">
    <div class="qr-box">${qr}</div>
    <div class="cap">SCAN TO VERIFY LICENCE AUTHENTICITY</div>
  </div>
</div></body></html>`;
}
