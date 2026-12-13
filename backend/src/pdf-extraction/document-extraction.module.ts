import { Global, Module } from '@nestjs/common';
import { PdfExtractorService } from './pdf-extractor.service';
import { DocumentExtractorService } from './document-extractor.service';

/**
 * Module global d'extraction du texte.
 *
 * Global parce que les deux parcours (`UploadService`, `CollectionManager`)
 * doivent utiliser **le même** extracteur, sans import circulaire.
 * `StorageService` est déjà global (étape 2) : aucune dépendance ajoutée.
 */
@Global()
@Module({
  providers: [PdfExtractorService, DocumentExtractorService],
  exports: [PdfExtractorService, DocumentExtractorService],
})
export class DocumentExtractionModule {}
