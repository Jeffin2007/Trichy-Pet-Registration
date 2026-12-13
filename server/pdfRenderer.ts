import fs from 'node:fs';
import { chromium, type Browser } from 'playwright-core';
import { LICENCE_CONFIG } from './config.ts';

let browserPromise: Promise<Browser> | null = null;

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    if (!fs.existsSync(LICENCE_CONFIG.chromeExecutablePath)) {
      throw new Error(
        `RENDERER_ERROR: Chromium executable not found at ${LICENCE_CONFIG.chromeExecutablePath}. Set CHROME_EXECUTABLE_PATH.`,
      );
    }
    browserPromise = chromium
      .launch({
        executablePath: LICENCE_CONFIG.chromeExecutablePath,
        headless: true,
        args: ['--disable-gpu', '--font-render-hinting=none'],
      })
      .catch((err) => {
        browserPromise = null;
        throw err;
      });
  }
  return browserPromise;
}

export interface RenderedCertificate {
  pdf: Buffer;
  previewPng?: Buffer;
}

/**
 * Renders the certificate HTML to an exact A4 landscape (297 x 210 mm) PDF.
 * Vector artwork (guilloche, microtext, QR, text) is resolution independent; raster assets
 * (emblem, pet photograph) are embedded at their native resolution without downsampling.
 */
export async function renderCertificatePdf(
  html: string,
  opts: { withPreview?: boolean; title: string },
): Promise<RenderedCertificate> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: 1123, height: 794 },
    deviceScaleFactor: 2,
    javaScriptEnabled: false,
    offline: true,
  });
  try {
    const page = await context.newPage();
    // Defense-in-depth: abort any external or file:// subresource request during HTML-to-PDF rendering
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('data:') || url === 'about:blank') {
        void route.continue();
      } else {
        void route.abort('blockedbyclient');
      }
    });
    await page.setContent(html, { waitUntil: 'load', timeout: 60_000 });
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({
      width: '297mm',
      height: '210mm',
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
      tagged: true,
    });
    let previewPng: Buffer | undefined;
    if (opts.withPreview) {
      await page.emulateMedia({ media: 'screen' });
      previewPng = await page.screenshot({ type: 'png', fullPage: false });
    }
    return { pdf: Buffer.from(pdf), previewPng: previewPng ? Buffer.from(previewPng) : undefined };
  } finally {
    await context.close();
  }
}

export async function closeRenderer(): Promise<void> {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    browserPromise = null;
    await b?.close();
  }
}
