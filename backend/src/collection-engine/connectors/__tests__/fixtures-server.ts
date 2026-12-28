import * as http from 'http';
import { AddressInfo } from 'net';

/**
 * Serveur de fixtures pour les connecteurs.
 *
 * Il n'écoute que sur `127.0.0.1` et n'est jamais joignable depuis l'extérieur.
 * Chaque page reproduit un cas réel rencontré en collecte : HTML statique,
 * SPA, contenu différé, infinite scroll, liste virtualisée, pagination
 * dynamique, sous-ressource interdite et refus d'accès.
 */

const FILLER =
  "Le rapport détaille les volumes, les acteurs et les tendances du secteur sur la période étudiée. " +
  "Les données proviennent de sources publiques et sont agrégées par région. ";

function articleBody(extra = ''): string {
  return `<article><h1>Titre complet de l'article</h1>${extra}<p>${FILLER.repeat(6)}</p></article>`;
}

function articlePage(id: string, extra = ''): string {
  return `<!doctype html><html><head><title>Article ${id}</title></head><body>
<header><nav><a href="/">Accueil</a></nav></header>
${articleBody(extra)}
<footer>Pied de page</footer></body></html>`;
}

function linkList(count: number, from = 1): string {
  let html = '';
  for (let index = from; index < from + count; index++) {
    html += `<article><h2><a href="/a/article-${index}">Titre de l'article numéro ${index}</a></h2></article>\n`;
  }
  return html;
}

/** Page statique complète : aucun JavaScript nécessaire. */
function staticIndex(): string {
  return `<!doctype html><html><head><title>Index statique</title></head><body>
<main>${linkList(3)}</main></body></html>`;
}

/** Coquille SPA : le contenu n'existe qu'après exécution du script. */
function spaShell(script: string, extraHead = ''): string {
  return `<!doctype html><html><head><title>SPA</title>${extraHead}</head><body>
<div id="root"></div>
<script src="${script}"></script>
</body></html>`;
}

const SPA_JS = `
setTimeout(function () {
  document.getElementById('root').innerHTML =
    ${JSON.stringify(linkList(3))};
}, 300);
`;

const DELAYED_JS = `
setTimeout(function () {
  document.getElementById('root').innerHTML =
    ${JSON.stringify(linkList(3))};
}, 2000);
`;

const INFINITE_JS = `
var batch = 0;
var batches = ${JSON.stringify([linkList(3, 1), linkList(3, 4), linkList(3, 7)])};
var root = document.getElementById('root');
root.style.minHeight = '2200px';
function appendBatch() {
  if (batch >= batches.length) return;
  var div = document.createElement('div');
  div.innerHTML = batches[batch];
  batch += 1;
  while (div.firstChild) root.appendChild(div.firstChild);
  root.style.minHeight = (2200 + batch * 400) + 'px';
}
window.addEventListener('scroll', appendBatch);
`;

/**
 * Liste virtualisée : seuls les éléments proches de la fenêtre existent dans
 * le DOM. Un élément sorti de l'écran est retiré, donc une collecte unique du
 * DOM ne verrait jamais toute la liste.
 */
const VIRTUAL_JS = `
var items = [];
for (var i = 1; i <= 12; i++) items.push(i);
var root = document.getElementById('root');
root.style.position = 'relative';
root.style.height = (items.length * 300) + 'px';
function render() {
  var scrollY = window.scrollY || document.documentElement.scrollTop || 0;
  var first = Math.max(0, Math.floor(scrollY / 300) - 1);
  var last = Math.min(items.length, first + 4);
  root.innerHTML = '';
  for (var index = first; index < last; index++) {
    var n = items[index];
    var block = document.createElement('div');
    block.style.position = 'absolute';
    block.style.top = (index * 300) + 'px';
    block.style.height = '300px';
    block.innerHTML = '<article><h2><a href="/a/article-' + n +
      '">Titre de l\\'article numéro ' + n + '</a></h2></article>';
    root.appendChild(block);
  }
}
window.addEventListener('scroll', render);
render();
`;

const PAGINATED_JS = `
var page = 1;
var root = document.getElementById('root');
root.innerHTML = ${JSON.stringify(linkList(3, 1))};
root.insertAdjacentHTML('afterend', '<button data-next>Suivant</button>');
document.querySelector('[data-next]').addEventListener('click', function () {
  page += 1;
  root.insertAdjacentHTML('beforeend', ${JSON.stringify(linkList(3, 4))});
});
`;


// CH-1A P2 : coquilles nommées React/Vue. Le comportement est identique aux
// SPA génériques ci-dessus ; seuls les marqueurs de framework diffèrent
// (`data-reactroot`, `__VUE__`), ce que `detectJavascriptRendering` doit voir.
const REACT_JS = `
setTimeout(function () {
  var root = document.querySelector('[data-reactroot]');
  root.innerHTML = ${JSON.stringify(linkList(3))};
}, 300);
`;

const VUE_JS = `
window.__VUE__ = true;
setTimeout(function () {
  document.getElementById('app').innerHTML =
    ${JSON.stringify(linkList(3))};
}, 300);
`;

export interface FixtureServer {
  baseUrl: string;
  close: () => Promise<void>;
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const sockets = new Set<import('net').Socket>();

  const server = http.createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    const path = url.pathname;

    if (path === '/robots.txt') {
      response.writeHead(404).end();
      return;
    }

    if (path === '/static.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(staticIndex());
      return;
    }

    if (path === '/spa') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(spaShell('/spa.js'));
      return;
    }

    if (path === '/spa.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(SPA_JS);
      return;
    }

    if (path === '/delayed') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(spaShell('/delayed.js'));
      return;
    }

    if (path === '/delayed.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(DELAYED_JS);
      return;
    }

    if (path === '/infinite') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(spaShell('/infinite.js'));
      return;
    }

    if (path === '/infinite.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(INFINITE_JS);
      return;
    }

    if (path === '/virtual') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(spaShell('/virtual.js'));
      return;
    }

    if (path === '/virtual.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(VIRTUAL_JS);
      return;
    }

    if (path === '/paginated') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(spaShell('/paginated.js'));
      return;
    }

    if (path === '/paginated.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(PAGINATED_JS);
      return;
    }

    if (path === '/react') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        `<!doctype html><html><head><title>React</title></head><body>` +
        `<div id="root" data-reactroot=""></div>` +
        `<script src="/react.js"></script></body></html>`,
      );
      return;
    }

    if (path === '/react.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(REACT_JS);
      return;
    }

    if (path === '/vue') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        `<!doctype html><html><head><title>Vue</title></head><body>` +
        `<div id="app"></div>` +
        `<script src="/vue.js"></script></body></html>`,
      );
      return;
    }

    if (path === '/vue.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end(VUE_JS);
      return;
    }

    if (path === '/empty') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        '<!doctype html><html><head><title>Vide</title></head><body>' +
        '<div id="root"></div><script src="/empty.js"></script></body></html>',
      );
      return;
    }

    if (path === '/empty.js') {
      response.writeHead(200, { 'content-type': 'application/javascript' });
      response.end('/* aucun contenu rendu */');
      return;
    }

    if (path === '/private-subresource') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html><head><title>Ressource privée</title></head><body>
<main>${linkList(3)}</main>
<img src="http://169.254.169.254/latest/meta-data/" alt="interdit">
<script src="http://10.0.0.1/internal.js"></script>
</body></html>`);
      return;
    }

    if (path === '/redirect-private') {
      response.writeHead(302, {
        location: 'http://169.254.169.254/latest/meta-data/',
      });
      response.end();
      return;
    }

    if (path === '/forbidden') {
      response.writeHead(403, { 'content-type': 'text/html' });
      response.end('<h1>403 Forbidden</h1>');
      return;
    }

    if (path === '/doc.pdf') {
      const pdf = Buffer.concat([
        Buffer.from('%PDF-1.4\n'),
        Buffer.from('Document de fixture VeilleAI — collecte PDF.\n'),
        Buffer.alloc(128, 3),
      ]);
      response.writeHead(200, {
        'content-type': 'application/pdf',
        'content-length': String(pdf.length),
      });
      response.end(pdf);
      return;
    }

    if (path === '/slow') {
      // Ne répond jamais : sert à vérifier le délai de navigation.
      return;
    }

    if (path === '/secret') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html><body>${linkList(3)}</body></html>`);
      return;
    }

    if (/^\/a\/article-\d+$/.test(path)) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        articlePage(path, '<time datetime="2026-01-02T10:00:00Z">2 janvier 2026</time>'),
      );
      return;
    }

    response.writeHead(404, { 'content-type': 'text/html' });
    response.end('<h1>404</h1>');
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
