/**
 * Génère le corpus de PDF utilisé par les tests d'extraction.
 *
 * Aucun PDF n'est versionné comme un fichier opaque non reproductible : il est
 * régénéré par ce script (`node scripts/generate-pdf-fixtures.js`).
 *
 * Chaque fichier correspond à un cas réel du pipeline :
 *   simple.pdf        PDF numérique d'une page
 *   multipage.pdf     3 pages numérotées
 *   empty-pages.pdf   4 pages dont 2 sans texte
 *   long-text.pdf     3 pages de texte long (troncature)
 *   no-text.pdf       2 pages sans couche texte (cas d'un scan)
 *   corrupt.pdf       en-tête PDF suivi d'octets invalides
 *   encrypted.pdf     protégé par mot de passe (Ghostscript)
 *   empty.pdf         0 octet
 *   ten-pages.pdf     10 pages (limite de pages)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const PDFDocument = require('pdfkit');

const OUT = path.resolve(__dirname, '..', 'test', 'fixtures', 'pdf');
fs.mkdirSync(OUT, { recursive: true });

const PARAGRAPH =
  "La veille strategique suit les signaux faibles d'un secteur. " +
  'Chaque document collecte est converti en texte, puis indexe par paragraphe. ' +
  'Une preuve doit toujours renvoyer a une page precise du document original.';

function render(name, pages, options = {}) {
  return new Promise((resolve, reject) => {
    const file = path.join(OUT, name);
    const doc = new PDFDocument({ size: 'A4', margin: 50, ...options });
    const stream = fs.createWriteStream(file);
    stream.on('finish', () => resolve(file));
    stream.on('error', reject);
    doc.pipe(stream);
    pages.forEach((paint, index) => {
      if (index > 0) doc.addPage();
      paint(doc, index);
    });
    doc.end();
  });
}

function textPage(doc, index) {
  doc.fontSize(16).text(`Section ${index + 1}`, { underline: true });
  doc.moveDown();
  doc.fontSize(11).text(PARAGRAPH, { align: 'justify' });
  doc.moveDown();
  doc.fontSize(11).text(`Paragraphe de la page ${index + 1}. Fin de la page.`);
}

async function main() {
  await render('simple.pdf', [(doc) => textPage(doc, 0)]);

  await render('multipage.pdf', [
    (doc) => textPage(doc, 0),
    (doc) => textPage(doc, 1),
    (doc) => textPage(doc, 2),
  ]);

  await render('empty-pages.pdf', [
    (doc) => textPage(doc, 0),
    (doc) => {
      // Page sans texte : uniquement un trait vectoriel.
      doc.moveTo(60, 300).lineTo(500, 300).stroke();
    },
    (doc) => {
      doc.rect(60, 200, 400, 120).stroke();
    },
    (doc) => textPage(doc, 3),
  ]);

  await render('long-text.pdf', [0, 1, 2].map((i) => (doc) => {
    doc.fontSize(11);
    for (let line = 0; line < 60; line++) {
      doc.text(`Page ${i + 1} ligne ${line + 1} : ${PARAGRAPH}`, { align: 'justify' });
    }
  }));

  await render('no-text.pdf', [
    (doc) => {
      doc.rect(50, 50, 480, 700).fill('#dddddd');
      doc.rect(120, 200, 200, 200).fill('#888888');
    },
    (doc) => {
      doc.circle(300, 400, 150).fill('#aaaaaa');
    },
  ]);

  await render('ten-pages.pdf', Array.from({ length: 10 }, (_, i) => (doc) => textPage(doc, i)));

  fs.writeFileSync(
    path.join(OUT, 'corrupt.pdf'),
    Buffer.concat([
      Buffer.from('%PDF-1.7\n'),
      Buffer.from('ceci nest pas un pdf valide '.repeat(20)),
    ]),
  );

  fs.writeFileSync(path.join(OUT, 'empty.pdf'), Buffer.alloc(0));

  // Chiffrement : pdfkit n'écrit pas de PDF protégé, Ghostscript le fait.
  try {
    execFileSync(
      'gs',
      [
        '-q',
        '-dBATCH',
        '-dNOPAUSE',
        '-sDEVICE=pdfwrite',
        '-sOwnerPassword=veille-owner',
        '-sUserPassword=veille-user',
        '-dEncryptionR=3',
        '-dKeyLength=128',
        '-dPermissions=-3904',
        `-sOutputFile=${path.join(OUT, 'encrypted.pdf')}`,
        path.join(OUT, 'simple.pdf'),
      ],
      { stdio: 'pipe' },
    );
  } catch (error) {
    console.warn(
      'Ghostscript indisponible : encrypted.pdf non généré.',
      error.message.slice(0, 200),
    );
  }

  for (const file of fs.readdirSync(OUT).sort()) {
    const size = fs.statSync(path.join(OUT, file)).size;
    console.log(`${file.padEnd(18)} ${String(size).padStart(8)} octets`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
