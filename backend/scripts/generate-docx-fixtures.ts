/**
 * Génère des DOCX minimaux utilisés par les tests d'extraction.
 */
const fs = require('node:fs');
const path = require('node:path');
const { deflateRawSync } = require('node:zlib');
export {};

const OUT = path.resolve(__dirname, '..', 'test', 'fixtures', 'docx');
fs.mkdirSync(OUT, { recursive: true });

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(entries: Array<{ name: string; data: string }>): Buffer {
  const localRecords: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let localOffset = 0;
  const now = new Date();
  const year = Math.max(1980, now.getFullYear());
  const dosDate =
    ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const dosTime =
    (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);

  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = Buffer.from(entry.data);
    const compressed = deflateRawSync(data);
    const checksum = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localRecords.push(localHeader, name, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralRecords.push(centralHeader, name);

    localOffset += localHeader.length + name.length + compressed.length;
  }

  const centralSize = centralRecords.reduce((size, part) => size + part.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralSize, 12);
  endRecord.writeUInt32LE(localOffset, 16);

  return Buffer.concat([...localRecords, ...centralRecords, endRecord]);
}

const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const relationships = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

function document(paragraphs: string[]): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.join('')}</w:body></w:document>`
  );
}

function write(name: string, xml: string): void {
  const file = path.join(OUT, name);
  fs.writeFileSync(
    file,
    zip([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: relationships },
      { name: 'word/document.xml', data: xml },
    ]),
  );
  console.log(`${name.padEnd(16)} ${String(fs.statSync(file).size).padStart(8)} octets`);
}

write(
  'simple.docx',
  document([
    '<w:p><w:r><w:t>Rapport strategique 2026</w:t></w:r></w:p>',
    '<w:p><w:r><w:t xml:space="preserve">Croissance &amp; marges en hausse.</w:t></w:r><w:r><w:br/></w:r><w:r><w:t>Deuxieme ligne du paragraphe.</w:t></w:r></w:p>',
    '<w:p><w:r><w:t>Cellule A</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>Cellule B</w:t></w:r></w:p>',
  ]),
);

write(
  'empty.docx',
  document(['<w:p><w:r><w:t></w:t></w:r></w:p>', '<w:p></w:p>']),
);

const corruptFile = path.join(OUT, 'corrupt.docx');
fs.writeFileSync(
  corruptFile,
  zip([{ name: '[Content_Types].xml', data: contentTypes }]),
);
console.log(
  `${'corrupt.docx'.padEnd(16)} ${String(fs.statSync(corruptFile).size).padStart(8)} octets`,
);
