/**
 * Sonde : comment Playwright traite-t-il une redirection HTTP ?
 * Détermine si `route.fetch({maxRedirects:0})` expose la cible de redirection
 * au routeur (donc si la garde SSRF peut couvrir toutes les redirections).
 */
import { startFixtureServer } from '../src/collection-engine/connectors/__tests__/fixtures-server';

async function run(label: string, handlerFactory: (route: any) => Promise<void>) {
  const fixtures = await startFixtureServer();
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const seen: string[] = [];

  await context.route('**/*', async (route: any) => {
    seen.push(route.request().url());
    await handlerFactory(route);
  });

  const page = await context.newPage();
  page.on('request', (request: any) => seen.push('event:' + request.url()));

  try {
    await page.goto(`${fixtures.baseUrl}/redirect-private`, {
      waitUntil: 'domcontentloaded',
      timeout: 3500,
    });
    console.log(label, '→ goto OK');
  } catch (error: any) {
    console.log(label, '→', String(error?.message).split('\n')[0]);
  }

  console.log(
    label,
    '→ requêtes',
    seen.map((entry) => entry.replace(fixtures.baseUrl, 'LOCAL').slice(0, 60)),
  );
  await browser.close();
  await fixtures.close();
}

async function main() {
  await run('continue', async (route) => {
    await route.continue();
  });

  await run('fetch0', async (route) => {
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: 2500 });
      console.log(
        '   response:',
        response.status(),
        response.headers()['location'] ?? 'pas de location',
      );
      await route.fulfill({ response });
    } catch (error: any) {
      console.log('   fetch0 erreur:', String(error?.message).split('\n')[0]);
      await route.abort('blockedbyclient');
    }
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
