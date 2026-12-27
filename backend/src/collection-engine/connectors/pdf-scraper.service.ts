import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as cheerio from 'cheerio';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PoliteHttp } from '../../common/http-politeness';
import { describeConnectorError, sanitizeUrl } from '../../common/sanitize-error';
import {
  MAX_DOWNLOAD_BYTES,
  assertSafeRedirectTarget,
  assertSafeUrl,
} from '../../common/url-safety';
import { StorageService } from '../../storage/storage.service';
import { buildDocumentKey } from '../../storage/storage.types';

/** Taille maximale d'un PDF téléchargé (30 Mo par défaut). */
const MAX_PDF_BYTES = Number(process.env.COLLECT_MAX_PDF_BYTES) || 30 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const PAGE_TIMEOUT_MS = 15_000;
const MAX_PDF_LINKS = 20;

/** Signature binaire d'un PDF : `%PDF-`. */
const PDF_MAGIC = Buffer.from('%PDF-');

/** Seuls ces caractères sont conservés dans un nom de fichier. */
export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw).replace(/\.[Pp][Dd][Ff]$/, '');
  const cleaned = base
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+/, '')
    .slice(0, 100);
  const safe = cleaned.length > 0 ? cleaned : `document-${Date.now()}`;
  return `${safe}.pdf`;
}

@Injectable()
export class PdfScraperService {
  private readonly logger = new Logger(PdfScraperService.name);
  private readonly uploadDir = path.resolve(process.cwd(), 'uploads', 'pdfs');

  constructor(
    private readonly polite: PoliteHttp,
    private readonly storage: StorageService,
  ) {
    if (!fs.existsSync(this.uploadDir)) {
      fs.mkdirSync(this.uploadDir, { recursive: true });
    }
  }

  /**
   * Liste les liens PDF d'une page.
   * Toute URL est validée avant requête ; robots.txt et la limite par hôte
   * s'appliquent. Une erreur remonte à l'appelant au lieu de renvoyer `[]`.
   */
  async fetchPdfLinks(pageUrl: string): Promise<any[]> {
    const response = await this.polite.run(pageUrl, () =>
      axios.get(pageUrl, {
        timeout: PAGE_TIMEOUT_MS,
        headers: { 'User-Agent': 'VeilleAI/2.0 (+collecte responsable)' },
        maxContentLength: MAX_DOWNLOAD_BYTES,
        maxRedirects: 5,
        httpAgent: this.polite.httpAgent(),
        httpsAgent: this.polite.httpsAgent(),
        beforeRedirect: (options) => assertSafeRedirectTarget(options as any),
      }),
    );

    const $ = cheerio.load(response.data);
    const baseUrl = new URL(pageUrl).origin;
    const items: any[] = [];

    const candidates = $('a[href]')
      .map((_, el) => {
        const href = $(el).attr('href');
        if (!href) return null;
        const isPdf =
          /\.pdf($|[?#])/i.test(href) ||
          /pdf/i.test($(el).attr('type') || '');
        if (!isPdf) return null;

        let absolute: string;
        try {
          absolute = new URL(href, baseUrl).toString();
        } catch {
          return null;
        }
        return {
          title: $(el).text().trim() || 'Document PDF',
          url: absolute,
        };
      })
      .get()
      .filter(Boolean) as Array<{ title: string; url: string }>;

    for (const candidate of candidates.slice(0, MAX_PDF_LINKS)) {
      try {
        // Une cible non publique est écartée avant toute tentative.
        await assertSafeUrl(candidate.url);
      } catch {
        this.logger.warn(`[PDF] Lien ignoré (adresse non publique) : ${candidate.url}`);
        continue;
      }

      const hash = crypto
        .createHash('sha256')
        .update(`${candidate.title}${candidate.url}`.trim())
        .digest('hex');

      items.push({
        title: candidate.title,
        url: candidate.url,
        content: null,
        // Un lien PDF ne publie aucune date de publication : ne pas inventer
        // la date de collecte.
        publishedAt: null,
        publishedAtRaw: null,
        contentHash: hash,
        isPdf: true,
      });
    }

    this.logger.log(`[PDF] ${items.length} PDF retenus sur ${pageUrl}`);
    return items;
  }

  /**
   * Télécharge un PDF vers `uploads/pdfs`.
   *
   * Contrôles avant écriture :
   *  - URL et redirections sures (DNS + adresses privées) ;
   *  - robots.txt et limite par hôte ;
   *  - `Content-Type` compatible PDF ;
   *  - taille annoncée puis taille réelle bornées ;
   *  - signature `%PDF-` vérifiée ;
   *  - nom de fichier nettoyé, chemin confiné au dossier d'upload ;
   *  - écriture atomique (`.part` puis `rename`).
   *
   * En cas d'échec, aucun fichier partiel n'est laissé derrière.
   */
  async downloadPdf(
    pdfUrl: string,
    filename: string,
    scope: { organisationId?: string | null; projectId: string } = {
      projectId: 'unassigned',
    },
  ): Promise<string | null> {
    const safeName = sanitizeFilename(filename);
    const target = path.join(this.uploadDir, safeName);

    // Utilisé uniquement pour le fournisseur local (temporaire de contrôle).
    const tempPath = `${target}.part`;

    try {
      const response = await this.polite.run(pdfUrl, () =>
        axios.get(pdfUrl, {
          responseType: 'arraybuffer',
          timeout: DOWNLOAD_TIMEOUT_MS,
          maxContentLength: MAX_PDF_BYTES,
          maxBodyLength: MAX_PDF_BYTES,
          maxRedirects: 5,
          headers: { 'User-Agent': 'VeilleAI/2.0 (+collecte responsable)' },
          httpAgent: this.polite.httpAgent(),
          httpsAgent: this.polite.httpsAgent(),
          beforeRedirect: (options) => assertSafeRedirectTarget(options as any),
        }),
      );

      const contentType = String(response.headers?.['content-type'] || '');
      if (contentType && !/application\/pdf|application\/octet-stream/i.test(contentType)) {
        this.logger.warn(`[PDF] Type refusé (${contentType}) : ${pdfUrl}`);
        return null;
      }

      const buffer = Buffer.from(response.data);
      if (buffer.length === 0) {
        this.logger.warn(`[PDF] Réponse vide : ${pdfUrl}`);
        return null;
      }
      if (buffer.length > MAX_PDF_BYTES) {
        this.logger.warn(
          `[PDF] Fichier trop volumineux (${buffer.length} octets) : ${pdfUrl}`,
        );
        return null;
      }
      if (!buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
        this.logger.warn(`[PDF] Signature PDF absente : ${pdfUrl}`);
        return null;
      }

      // Stockage centralisé : un seul chemin pour l'upload manuel et la
      // collecte automatique.
      if (this.storage.provider === 'minio') {
        const key = buildDocumentKey({
          organisationId: scope.organisationId ?? null,
          projectId: scope.projectId,
          documentId: crypto.randomUUID(),
          filename: safeName,
          variant: 'original',
        });
        const stored = await this.storage.upload({
          key,
          body: buffer,
          size: buffer.length,
          contentType: 'application/pdf',
          sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
        });
        this.logger.log(
          `[PDF] Stocké (${stored.provider}) : ${stored.key} (${buffer.length} octets)`,
        );
        return this.storage.reference(stored.key);
      }

      fs.writeFileSync(tempPath, buffer, { mode: 0o600 });
      fs.renameSync(tempPath, target);

      this.logger.log(`[PDF] Téléchargé : ${safeName} (${buffer.length} octets)`);
      return path.join('uploads', 'pdfs', safeName);
    } catch (error: any) {
      this.logger.error(`[PDF] Échec ${sanitizeUrl(pdfUrl)} : ${describeConnectorError(error)}`);
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      } catch {
        // Fichier partiel déjà absent.
      }
      return null;
    }
  }
}
