import type { Config } from '../config.ts';
import { chromium, type Browser, type Page } from 'playwright-core';

const FOOTER = `<div style="width:100%;font-size:8px;font-family:sans-serif;color:#666;text-align:center">Pagina <span class="pageNumber"></span> van <span class="totalPages"></span></div>`;

export class Renderer {
  private browser: Browser;
  private constructor(browser: Browser) { this.browser = browser; }

  static async launch(opts: Pick<Config, 'chromiumPath' | 'chromiumNoSandbox'>): Promise<Renderer> {
    const browser = await chromium.launch({
      executablePath: opts.chromiumPath,
      args: opts.chromiumNoSandbox ? ['--no-sandbox'] : [],
    });
    return new Renderer(browser);
  }

  // Fresh context per job; JS off and every request aborted (inlined data: URIs only).
  private async withPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
    const ctx = await this.browser.newContext({ javaScriptEnabled: false });
    try {
      await ctx.route('**/*', (r) => r.abort());
      return await fn(await ctx.newPage());
    } finally {
      await ctx.close();
    }
  }

  renderPdf(html: string): Promise<Buffer> {
    return this.withPage(async (page) => {
      await page.setContent(html, { waitUntil: 'load' });
      return page.pdf({
        format: 'A4', printBackground: true, displayHeaderFooter: true,
        headerTemplate: '<span></span>', footerTemplate: FOOTER,
        margin: { top: '18mm', bottom: '18mm' },
      });
    });
  }

  rasterize(input: Buffer, mime: string, maxPx: number): Promise<Buffer> {
    return this.withPage(async (page) => {
      const src = `data:${mime};base64,${input.toString('base64')}`;
      await page.setContent(
        `<style>html,body{margin:0;background:transparent}img{display:block;max-width:${maxPx}px;max-height:${maxPx}px}</style><img src="${src}">`,
        { waitUntil: 'load' });
      return page.locator('img').screenshot({ type: 'png', omitBackground: true });
    });
  }

  close(): Promise<void> {
    return this.browser.close();
  }
}
