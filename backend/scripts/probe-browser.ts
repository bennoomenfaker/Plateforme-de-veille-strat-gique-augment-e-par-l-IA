/**
 * Sonde de diagnostic du connecteur navigateur (dev uniquement).
 *
 * Usage : cd backend && npx ts-node --transpile-only scripts/probe-browser.ts
 * Elle démarre le serveur de fixtures local, lance Chromium et affiche l'état
 * du DOM à chaque défilement. Aucun accès réseau externe.
 */
import { RobotsCache } from '../src/common/http-politeness';
import { BrowserSafety } from '../src/common/browser-safety';
import { BrowserService } from '../src/collection-engine/connectors/browser.service';
import { startFixtureServer } from '../src/collection-engine/connectors/__tests__/fixtures-server';

process.env.COLLECT_MIN_HOST_DELAY_MS = '0';
process.env.COLLECT_BROWSER_SETTLE_MS = '1500';
process.env.COLLECT_BROWSER_SCROLL_DELAY_MS = '150';
process.env.COLLECT_BROWSER_MIN_BROWSE_MS = '2200';

const robots = {
  isAllowed: async () => true,
  crawlDelayFor: () => undefined,
  clear: () => undefined,
} as unknown as RobotsCache;

async function main() {
  const fixtures = await startFixtureServer();
  const safety = new BrowserSafety({ allowLoopback: true, dnsCacheTtlMs: 0 });
  const browser = new BrowserService(safety, robots);

  try {
    const index = await browser.fetchIndex(`${fixtures.baseUrl}/infinite`);
    console.log(
      'infinite →',
      index.links.length,
      'liens,',
      index.scrolls,
      'défilements',
      index.links.map((link) => link.url.split('/').pop()).join(','),
    );

    // Diagnostic bas niveau : défilement manuel et comptage du DOM.
    const { chromium } = require('playwright');
    const raw = await chromium.launch({ headless: true });
    const page = await raw.newPage();
    await page.goto(`${fixtures.baseUrl}/infinite`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForTimeout(500);
    for (let step = 0; step < 4; step++) {
      const info = await page.evaluate(() => {
        const before = window.scrollY;
        window.scrollBy(0, 600);
        return {
          before,
          after: window.scrollY,
          anchors: document.querySelectorAll('a[href^="/a/"]').length,
          height: document.documentElement.scrollHeight,
        };
      });
      await page.waitForTimeout(200);
      const after = await page.evaluate(() => ({
        anchors: document.querySelectorAll('a[href^="/a/"]').length,
        scrollY: window.scrollY,
      }));
      console.log('  step', step, JSON.stringify(info), '→', JSON.stringify(after));
    }
    await raw.close();

    console.log(
      'check direct 169.254.169.254 →',
      JSON.stringify(await safety.check('http://169.254.169.254/latest/meta-data/')),
    );

    // Trace brute de toutes les requêtes du navigateur.
    const trace = await require('playwright').chromium.launch({ headless: true });
    const traceContext = await trace.newContext();
    await traceContext.route('**/*', async (route: any) => {
      console.log('  route:', route.request().url().slice(0, 80));
      await route.continue();
    });
    const tracePage = await traceContext.newPage();
    try {
      await tracePage.goto(`${fixtures.baseUrl}/redirect-private`, {
        waitUntil: 'domcontentloaded',
        timeout: 4000,
      });
    } catch (error: any) {
      console.log('  trace goto:', String(error?.message).split('\n')[0]);
    }
    await trace.close();

    const before = safety.stats.blocked;
    const checkedBefore = safety.stats.checked;
    try {
      await browser.fetchHtml(`${fixtures.baseUrl}/redirect-private`);
      console.log('redirect → aucune erreur');
    } catch (error: any) {
      console.log('redirect →', String(error?.message).split('\n')[0]);
    }
    console.log(
      'redirect → requêtes vérifiées',
      safety.stats.checked - checkedBefore,
      '| bloquées',
      safety.stats.blocked - before,
    );
  } finally {
    await browser.close();
    await fixtures.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
