/**
 * Validation contrôlée du routeur de sources sur des sites publics autorisés.
 *
 * Usage :
 *   cd backend && npx ts-node --transpile-only scripts/validate-browser.ts <url> [...]
 *
 * Aucun contournement : robots.txt, cadence par hôte, budget navigateur et
 * garde SSRF sont ceux du code de production. Les mesures affichées sont
 * réelles (durée, articles, provenance, requêtes bloquées, mémoire du process).
 */
import { execSync } from 'child_process';
import { HostLimiter, PoliteHttp, RobotsCache } from '../src/common/http-politeness';
import { BrowserSafety } from '../src/common/browser-safety';
import { BrowserService } from '../src/collection-engine/connectors/browser.service';
import { SourceRouter } from '../src/collection-engine/connectors/source-router.service';
import { WebService } from '../src/collection-engine/connectors/web.service';
import { RssService } from '../src/collection-engine/connectors/rss.service';

function chromiumRssMb(): number {
  try {
    const output = execSync(
      "ps -eo rss,cmd | grep '[m]s-playwright' | awk '{sum+=$1} END {print sum+0}'",
      { encoding: 'utf8' },
    ).trim();
    return Math.round(Number(output || 0) / 1024);
  } catch {
    return 0;
  }
}

async function main() {
  const urls = process.argv.slice(2);
  if (urls.length === 0) {
    console.error('Donner au moins une URL publique autorisée.');
    process.exit(1);
  }

  const robots = new RobotsCache();
  const limiter = new HostLimiter();
  const polite = new PoliteHttp(robots, limiter);
  const safety = new BrowserSafety();
  const browser = new BrowserService(safety, robots);
  const web = new WebService(new RssService(polite), polite);
  const router = new SourceRouter(web, browser);

  const reports: any[] = [];

  try {
    for (const url of urls) {
      router.startRun();
      const rssBefore = process.memoryUsage().rss;
      const chromeBefore = chromiumRssMb();
      const startedAt = Date.now();

      let report: any;
      try {
        const result = await router.fetchWebSource(url, 'AUTO');
        report = {
          url,
          ok: true,
          rendering: result.provenance.rendering,
          reason: result.provenance.reason,
          items: result.items.length,
          distinct_urls: new Set(result.items.map((item) => item.url)).size,
          content_chars: result.items.reduce(
            (sum, item) => sum + (item.content?.length ?? 0),
            0,
          ),
          duration_ms: Date.now() - startedAt,
          blocked_requests: result.provenance.browser?.blocked_requests ?? 0,
          browser_duration_ms: result.provenance.browser?.duration_ms ?? 0,
        };
      } catch (error: any) {
        report = {
          url,
          ok: false,
          error: String(error?.message ?? error).split('\n')[0].slice(0, 200),
          duration_ms: Date.now() - startedAt,
        };
      }

      report.rss_delta_mb = Math.round(
        (process.memoryUsage().rss - rssBefore) / 1024 / 1024,
      );
      report.chromium_rss_mb = Math.max(0, chromiumRssMb() - chromeBefore);
      reports.push(report);
      console.log(JSON.stringify(report));
    }
  } finally {
    await browser.close();
  }

  console.log(
    'TOTAL',
    JSON.stringify({
      urls: reports.length,
      browser: reports.filter((r) => r.rendering === 'BROWSER').length,
      http: reports.filter((r) => r.rendering === 'HTTP').length,
      failed: reports.filter((r) => r.ok === false).length,
      obstacles: safety.stats.blocked,
      chrome_left: chromiumRssMb(),
    }),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
