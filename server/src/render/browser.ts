import type { Config } from '../config.ts';
import { chromium, type Browser, type Page } from 'playwright-core';

const FOOTER = `<div style="width:100%;font-size:8px;font-family:sans-serif;color:#666;text-align:center">Pagina <span class="pageNumber"></span> van <span class="totalPages"></span></div>`;

type LaunchOpts = Pick<Config, 'chromiumPath' | 'chromiumNoSandbox'>;
const RENDER_TIMEOUT_MS = 30_000;

export class Renderer {
  private browser: Browser;
  private opts: LaunchOpts;
  private relaunching: Promise<Browser> | null = null;
  private constructor(browser: Browser, opts: LaunchOpts) { this.browser = browser; this.opts = opts; }

  private static start = (o: LaunchOpts) => chromium.launch({ executablePath: o.chromiumPath, args: o.chromiumNoSandbox ? ['--no-sandbox'] : [] });
  static async launch(opts: LaunchOpts): Promise<Renderer> { return new Renderer(await Renderer.start(opts), opts); }

  // A crashed browser is replaced on the next render.
  private async alive(): Promise<Browser> {
    if (this.browser.isConnected()) return this.browser;
    this.relaunching ??= Renderer.start(this.opts).finally(() => { this.relaunching = null; });
    return (this.browser = await this.relaunching);
  }

  // Fresh context per job; JS off and every request aborted (inlined data: URIs only).
  private async withPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
    const browser = await this.alive();
    const ctx = await browser.newContext({ javaScriptEnabled: false });
    let timer: NodeJS.Timeout | undefined;
    try {
      await ctx.route('**/*', (r) => r.abort());
      const page = await ctx.newPage();
      return await Promise.race([fn(page),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('render timeout')), RENDER_TIMEOUT_MS); })]);
    } finally {
      clearTimeout(timer);
      await ctx.close().catch(() => {});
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
