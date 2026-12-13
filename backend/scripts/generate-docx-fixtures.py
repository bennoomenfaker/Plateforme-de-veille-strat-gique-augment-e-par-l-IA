"""Génère le corpus DOCX des tests d'extraction.

Un DOCX est une archive ZIP contenant `word/document.xml`. Les fichiers
produits ici sont minimaux : ils servent à vérifier la lecture du texte, pas la
compatibilité complète avec Word.

    python3 scripts/generate-docx-fixtures.py
"""
import os
import zipfile

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "fixtures", "docx")
os.makedirs(OUT, exist_ok=True)

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"""

RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""

NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


def document(paragraphs):
    body = "".join(paragraphs)
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        f"<w:document {NS}><w:body>{body}</w:body></w:document>"
    )


def write(name, document_xml):
    path = os.path.join(OUT, name)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", RELS)
        archive.writestr("word/document.xml", document_xml)
    print(f"{name:16} {os.path.getsize(path):8} octets")


write(
    "simple.docx",
    document(
        [
            "<w:p><w:r><w:t>Rapport strategique 2026</w:t></w:r></w:p>",
            "<w:p><w:r><w:t xml:space=\"preserve\">Croissance &amp; marges en hausse.</w:t></w:r>"
            "<w:r><w:br/></w:r><w:r><w:t>Deuxieme ligne du paragraphe.</w:t></w:r></w:p>",
            "<w:p><w:r><w:t>Cellule A</w:t></w:r><w:r><w:tab/></w:r>"
            "<w:r><w:t>Cellule B</w:t></w:r></w:p>",
        ]
    ),
)

write(
    "empty.docx",
    document(["<w:p><w:r><w:t></w:t></w:r></w:p>", "<w:p></w:p>"]),
)

# Archive valide mais sans document.xml : cas d'un DOCX corrompu.
corrupt = os.path.join(OUT, "corrupt.docx")
with zipfile.ZipFile(corrupt, "w", zipfile.ZIP_DEFLATED) as archive:
    archive.writestr("[Content_Types].xml", CONTENT_TYPES)
print(f"{'corrupt.docx':16} {os.path.getsize(corrupt):8} octets")
