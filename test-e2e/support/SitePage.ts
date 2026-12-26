import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';

const FOLDER = fileURLToPath(new URL('../../site/', import.meta.url));
const ORIGIN = 'http://pagina.test';

/** A pasta site/ entregue ao navegador como está no disco, sem servidor e sem rede. */
export class SitePage {
  static async open(context: BrowserContext): Promise<Page> {
    await context.route(`${ORIGIN}/**`, (route) => {
      const { pathname } = new URL(route.request().url());
      return route.fulfill({ path: `${FOLDER}${pathname === '/' ? 'index.html' : pathname.slice(1)}` });
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/`);
    return page;
  }
}
