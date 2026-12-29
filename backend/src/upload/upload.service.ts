import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrgAccessService } from '../common/org-access.service';
import { Prisma } from '../../generated/prisma';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { Response } from 'express';
import { StorageService } from '../storage/storage.service';
import {
  StorageError,
  buildDocumentKey,
  matchesSignature,
  parseStorageReference,
} from '../storage/storage.types';
import { DocumentExtractorService } from '../pdf-extraction/document-extractor.service';
import { ClamAvService } from '../antivirus/clamav.service';
import {
  PdfExtractionResult,
  toPdfMetadataSummary,
  describePdfStatus,
} from '../pdf-extraction/pdf-extraction.types';

/** Types MIME servis explicitement : aucune détection implicite. */
const SERVED_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  // Le HTML fourni par un utilisateur reste un fichier texte inerte.
  '.html': 'text/plain; charset=utf-8',
  '.htm': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Types de documents acceptés à l'upload.
 *
 * `docx`, `xlsx`, `pptx`, `html` et les formats texte sont acceptés parce que
 * l'extracteur sait en lire le texte (OCR inclus pour les PDF scannés).
 * L'extension déclarée ne suffit jamais : la signature binaire est vérifiée
 * pour les formats qui en ont une.
 */
const UPLOAD_TYPES: Record<
  string,
  { contentType: string; extension: string; signature: string | null }
> = {
  pdf: { contentType: 'application/pdf', extension: '.pdf', signature: '.pdf' },
  docx: {
    contentType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: '.docx',
    signature: '.docx',
  },
  xlsx: {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: '.xlsx',
    signature: '.xlsx',
  },
  pptx: {
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: '.pptx',
    signature: '.xlsx',
  },
  html: { contentType: 'text/plain; charset=utf-8', extension: '.html', signature: null },
  htm: { contentType: 'text/plain; charset=utf-8', extension: '.html', signature: null },
  txt: { contentType: 'text/plain; charset=utf-8', extension: '.txt', signature: null },
  md: { contentType: 'text/plain; charset=utf-8', extension: '.md', signature: null },
  csv: { contentType: 'text/plain; charset=utf-8', extension: '.csv', signature: null },
};

/** Dossiers accessibles à tout utilisateur authentifié (avatars). */
const AUTHENTICATED_ONLY_DIRS = ['avatars'];

/**
 * Le MIME multipart est une indication client, jamais une preuve de contenu.
 * Les MIME vides ou génériques restent acceptés pour les clients qui ne les
 * renseignent pas correctement ; un MIME explicite et incompatible est rejeté.
 */
function isDeclaredMimeCompatible(
  declaredMime: unknown,
  uploadType: (typeof UPLOAD_TYPES)[string],
): boolean {
  const mime = String(declaredMime ?? '').split(';', 1)[0].trim().toLowerCase();
  if (!mime || mime === 'application/octet-stream') return true;

  const accepted = new Set<string>([
    uploadType.contentType.split(';', 1)[0].toLowerCase(),
  ]);
  if (uploadType.extension === '.pdf') {
    accepted.add('application/x-pdf');
  }
  if (uploadType.extension === '.html') {
    accepted.add('text/html');
    accepted.add('application/xhtml+xml');
  }
  if (['.txt', '.md', '.csv'].includes(uploadType.extension)) {
    accepted.add('text/csv');
    accepted.add('text/markdown');
    accepted.add('application/csv');
    accepted.add('application/vnd.ms-excel');
  }
  return accepted.has(mime);
}

@Injectable()
export class UploadService {
  private readonly logger = new Logger(UploadService.name);

  constructor(
    private prisma: PrismaService,
    private orgAccess: OrgAccessService,
    private storage: StorageService,
    private extractor: DocumentExtractorService,
    private antivirus: ClamAvService,
  ) {}

  async uploadPdf(file: any, planId: string, userId: string) {
    try {
      return await this.uploadPdfValidated(file, planId, userId);
    } finally {
      // Multer écrit avant l'autorisation; tous les refus et erreurs doivent
      // libérer le temporaire, y compris plan absent et lecteur seul.
      this.removeFileQuietly(file?.path);
    }
  }

  private async uploadPdfValidated(file: any, planId: string, userId: string) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: {
          include: {
            axis: {
              include: {
                objective: {
                  include: {
                    project: {
                      include: {
                        organisation: { include: { members: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!plan) throw new NotFoundException('Plan de collecte introuvable');

    const project = plan.hypothesis.axis.objective.project;
    await this.orgAccess.assertProjectWrite(project.id, userId);

    const uploadType = this.resolveUploadType(file.originalname);
    if (!uploadType) {
      this.removeFileQuietly(file.path);
      throw new BadRequestException(
        'Type de fichier non pris en charge (PDF, DOCX, XLSX, PPTX, HTML, TXT, MD, CSV)',
      );
    }

    if (!isDeclaredMimeCompatible(file.mimetype, uploadType)) {
      this.removeFileQuietly(file.path);
      throw new BadRequestException(
        'Le type MIME déclaré ne correspond pas à l’extension du fichier',
      );
    }

    const fileBuffer = fs.readFileSync(file.path);
    const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // Le `Content-Type` envoyé par le client ne prouve rien : la signature
    // binaire est vérifiée pour les formats qui en ont une.
    if (
      uploadType.signature &&
      !matchesSignature(uploadType.signature, fileBuffer.subarray(0, 8))
    ) {
      this.removeFileQuietly(file.path);
      throw new BadRequestException(
        "Le contenu du fichier ne correspond pas à son extension",
      );
    }
    if (fileBuffer.length === 0) {
      this.removeFileQuietly(file.path);
      throw new BadRequestException('Fichier vide');
    }
    if (fileBuffer.length > this.storage.maxObjectBytes) {
      this.removeFileQuietly(file.path);
      throw new BadRequestException('Fichier trop volumineux');
    }

    // Fail closed : aucun objet, RawItem ni extraction ne passe si clamd
    // n'a pas renvoyé explicitement `stream: OK`.
    const antivirus = await this.antivirus.scanBuffer(fileBuffer);
    if (antivirus.status !== 'CLEAN') {
      const infected = antivirus.status === 'INFECTED';
      const message = infected
        ? 'Fichier bloqué par l’analyse antivirus.'
        : antivirus.status === 'AV_UNAVAILABLE'
          ? 'Analyse antivirus indisponible; le fichier n’a pas été importé.'
          : 'Échec de l’analyse antivirus; le fichier n’a pas été importé.';
      throw new HttpException(
        { status: antivirus.status, message },
        infected ? 400 : 503,
      );
    }

    // Vérifier le doublon **dans le projet courant uniquement** : un fichier
    // identique déposé dans un autre projet ne doit jamais être renvoyé ici.
    const existing = await this.prisma.rawItem.findUnique({
      where: { project_id_hash: { project_id: project.id, hash } },
    });
    if (existing) {
      this.removeFileQuietly(file.path);
      return {
        message: 'Ce fichier existe déjà',
        raw_item_id: existing.id,
        duplicate: true,
      };
    }

    // 1. Écrire l'objet dans le stockage configuré (local ou MinIO).
    const documentId = crypto.randomUUID();
    const objectKey = this.buildUploadKey(
      project,
      documentId,
      file.originalname || `${hash}${uploadType.extension}`,
    );

    let stored;
    try {
      stored = await this.storage.upload({
        key: objectKey,
        body: fileBuffer,
        size: fileBuffer.length,
        contentType: uploadType.contentType,
        sha256: hash,
      });
    } finally {
      // Le fichier temporaire de Multer ne sert plus après l'upload.
      this.removeFileQuietly(file.path);
    }

    const reference = this.storage.reference(stored.key);

    // 2. Extraire le texte **après** le stockage réussi : un échec
    // d'extraction ne supprime jamais le fichier original (il reste
    // consultable et retraitable).
    const extraction = await this.extractQuietly(reference);
    const contentRaw = extraction.status === 'DONE' ? extraction.text : null;

    // 2. Créer la référence en base **après** le stockage réussi.
    try {
      const rawItem = await this.prisma.rawItem.create({
        data: {
          project_id: project.id,
          collection_plan_id: planId,
          source_type: 'UPLOAD',
          source_name: 'Upload utilisateur',
          source_url: null,
          article_url: null,
          file_path: reference,
          title: this.titleFromFilename(file.originalname),
          content_raw: contentRaw,
          published_at: new Date(),
          hash,
          metadata: {
            originalName: file.originalname,
            size: stored.size,
            mimetype: file.mimetype,
            fileType: uploadType.extension.replace('.', ''),
            pdf: toPdfMetadataSummary(extraction, reference),
            storage: {
              provider: stored.provider,
              bucket: stored.bucket,
              key: stored.key,
              sha256: stored.sha256 ?? hash,
              size: stored.size,
              content_type: stored.contentType,
            },
            antivirus: {
              status: 'CLEAN',
              engine: 'ClamAV',
              scanned_at: new Date().toISOString(),
            },
          } as any,
        },
      });

      return {
        message:
          extraction.status === 'DONE'
            ? 'Document importé et texte extrait'
            : 'Document importé, texte non exploitable',
        raw_item_id: rawItem.id,
        file_name: this.safeDisplayName(
          file.originalname,
          reference,
        ),
        duplicate: false,
        file_type: uploadType.extension.replace('.', ''),
        has_text: Boolean(contentRaw),
        extraction: {
          status: extraction.status,
          reason: extraction.reason,
          message: describePdfStatus(extraction.status, extraction.reason),
          pages: extraction.totalPages,
          characters: extraction.totalCharacters,
          truncated: extraction.truncated,
          ocr_required: extraction.ocrRequired,
        },
        storage: { provider: stored.provider },
        antivirus: { status: 'CLEAN' },
      };
    } catch (err) {
      // Course concurrente : un autre upload du même fichier dans ce projet a
      // gagné entre le `findUnique` et le `create`. Seul P2002 (unicité
      // project_id + hash) signifie « doublon » ; toute autre erreur est
      // remontée telle quelle (panne DB, FK, etc.).
      // Compensation : aucun objet orphelin si la ligne n'est pas créée.
      await this.storage.delete(stored.key).catch(() => undefined);
      if (this.isProjectHashUniqueError(err)) {
        const winner = await this.prisma.rawItem.findUnique({
          where: { project_id_hash: { project_id: project.id, hash } },
        });
        this.removeFileQuietly(file.path);
        if (winner) {
          return {
            message: 'Ce fichier existe déjà',
            raw_item_id: winner.id,
            duplicate: true,
          };
        }
      }
      this.removeFileQuietly(file.path);
      throw err;
    }
  }

  /**
   * Vrai uniquement pour une violation de l'unicité `(project_id, hash)`.
   *
   * Ne jamais classer en « doublon documentaire » une violation d'une autre
   * contrainte unique. Si Prisma ne fournit pas la cible de la contrainte, on
   * refuse de deviner : l'erreur reste une panne visible (aucune perte
   * silencieuse).
   */
  private isProjectHashUniqueError(err: unknown): boolean {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (err.code !== 'P2002') return false;
    const target = (err.meta as { target?: unknown } | undefined)?.target;
    return (
      this.targetIncludes(target, 'project_id') &&
      this.targetIncludes(target, 'hash')
    );
  }

  private targetIncludes(target: unknown, field: string): boolean {
    if (target == null) return false;
    if (Array.isArray(target)) return target.includes(field);
    return String(target).includes(field);
  }

  private removeFileQuietly(filePath: string) {
    try {
      if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Fichier déjà absent : rien à faire.
    }
  }

  /** Type d'upload autorisé, déduit de l'extension du nom de fichier. */
  private resolveUploadType(
    originalName: string,
  ): { contentType: string; extension: string; signature: string | null } | null {
    const match = /\.([A-Za-z0-9]+)$/.exec(String(originalName || ''));
    if (!match) return null;
    return UPLOAD_TYPES[match[1].toLowerCase()] ?? null;
  }

  /** Titre lisible : nom de fichier sans extension ni tirets bas. */
  private titleFromFilename(originalName: string): string {
    const base = String(originalName || 'document').replace(/\.[A-Za-z0-9]+$/, '');
    return base.replace(/[_-]+/g, ' ').trim() || 'Document';
  }

  /**
   * Extraction tolérante : un échec ne doit jamais annuler un import réussi.
   * Le fichier original reste stocké et le statut est enregistré.
   */
  private async extractQuietly(reference: string): Promise<PdfExtractionResult> {
    try {
      return await this.extractor.extract(reference);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Ne pas journaliser la référence interne complète (clé objet MinIO ou
      // chemin local) : seul le nom de fichier affichable est utile au debug.
      this.logger.warn(
        `[Upload] Extraction impossible (${this.safeDisplayName(null, reference) ?? 'document'}) : ${message}`,
      );
      const limits = this.extractor.limits;
      return {
        status: 'FAILED',
        reason: 'extraction_failed',
        text: '',
        totalPages: 0,
        extractedPages: 0,
        emptyPages: [],
        totalCharacters: 0,
        truncated: false,
        ocrRequired: false,
        pages: [],
        sha256: null,
        durationMs: 0,
        extractor: 'none',
        extractorVersion: '0',
        limits,
      };
    }
  }

  async getUploadsByPlan(planId: string, userId: string) {
    await this.assertPlanAccess(planId, userId);
    const items = await this.prisma.rawItem.findMany({
      where: { collection_plan_id: planId, source_type: 'UPLOAD' },
      orderBy: { fetched_at: 'desc' },
    });
    return items.map((item: any) => this.sanitizeRawItemForApi(item));
  }

  /**
   * Retire des réponses API les chemins internes et identifiants de stockage
   * (`file_path`, clé/bucket, chemins PDF). Le nom affichable reste disponible.
   */
  private sanitizeRawItemForApi(rawItem: any) {
    const metadata =
      rawItem?.metadata && typeof rawItem.metadata === 'object'
        ? { ...rawItem.metadata }
        : rawItem?.metadata;

    if (metadata && typeof metadata === 'object') {
      if (metadata.storage && typeof metadata.storage === 'object') {
        const { provider, sha256, size, content_type } = metadata.storage;
        metadata.storage = { provider, sha256, size, content_type };
      }
      if (metadata.pdf && typeof metadata.pdf === 'object') {
        const { filePath: _filePath, ...safePdf } = metadata.pdf;
        metadata.pdf = safePdf;
      }
    }

    const { file_path: filePath, ...rest } = rawItem || {};
    const originalName =
      typeof rawItem?.metadata?.originalName === 'string'
        ? rawItem.metadata.originalName
        : null;
    return {
      ...rest,
      metadata,
      file_name: this.safeDisplayName(originalName, filePath),
    };
  }

  /** Nom de fichier affichable uniquement (jamais le chemin de stockage). */
  private safeDisplayName(
    originalName: string | null | undefined,
    reference: string | null | undefined,
  ): string | null {
    const candidate =
      typeof originalName === 'string' && originalName.trim()
        ? originalName
        : reference
          ? String(reference).split(/[\\/]/).pop()
          : null;
    if (!candidate) return null;
    return path.basename(candidate).replace(/[\0\r\n]/g, '').slice(0, 255);
  }

  async deleteUpload(rawItemId: string, userId: string) {
    const rawItem = await this.prisma.rawItem.findUnique({
      where: { id: rawItemId },
      include: {
        processed_item: true,
      },
    });

    if (!rawItem) throw new NotFoundException('Document introuvable');
    if (rawItem.source_type !== 'UPLOAD') {
      throw new BadRequestException(
        'Seuls les PDF uploadés peuvent être supprimés',
      );
    }

    // Les documents d'un autre tenant doivent être indiscernables d'un
    // identifiant inexistant : 404, jamais 403 (pas d'oracle d'existence).
    const planProject = await this.getPlanProject(rawItem.collection_plan_id);
    try {
      await this.orgAccess.assertProjectWrite(planProject.id, userId);
    } catch {
      throw new NotFoundException('Document introuvable');
    }

    // Cohérence projet / plan : un document ne doit être supprimé que dans le
    // projet auquel son plan appartient réellement.
    if (planProject.id !== rawItem.project_id) {
      throw new ForbiddenException(
        "Le document n'appartient pas au projet de son plan de collecte",
      );
    }
    const processedId = rawItem.processed_item?.id;

    if (processedId) {
      // Décision fonctionnelle Lot 2 : un document qualifié est un document
      // d'historique. La contrainte FK `onDelete: Restrict` est volontaire :
      // on refuse la suppression avant toute écriture, sans supprimer la
      // qualification ni le ProcessedItem.
      const qualificationCount = await this.prisma.documentQualification.count({
        where: { processed_item_id: processedId },
      });
      if (qualificationCount > 0) {
        throw new ConflictException(
          'Suppression impossible : ce document possède un historique de qualification à conserver.',
        );
      }
    }

    // Valider la référence AVANT toute écriture : un chemin historique
    // invalide doit être refusé sans toucher ni la base ni le stockage.
    let objectKey: string | null = null;
    let historicalAbsolutePath: string | null = null;
    if (rawItem.file_path) {
      const parsed = parseStorageReference(rawItem.file_path);
      if (parsed.provider === 'minio' || !path.isAbsolute(parsed.key)) {
        objectKey = parsed.key;
      } else {
        // Chemins absolus historiques : n'effacer que sous uploads/.
        const uploadsRoot = path.resolve(process.cwd(), 'uploads');
        const absolute = path.resolve(parsed.key);
        if (!absolute.startsWith(uploadsRoot + path.sep)) {
          throw new BadRequestException('Référence de fichier historique invalide');
        }
        historicalAbsolutePath = absolute;
      }
    }

    // Transaction DB d'abord : si elle échoue, rien n'est supprimé (ni ligne,
    // ni objet) et l'utilisateur peut réessayer. L'ancien ordre (objet puis
    // DB) perdait définitivement le document quand la transaction échouait
    // après une suppression d'objet réussie.
    await this.prisma.$transaction(async (tx: any) => {
      if (processedId) {
        await tx.enrichedItem.deleteMany({
          where: { processed_item_id: processedId },
        });
        await tx.processedItem.delete({ where: { id: processedId } });
      }
      await tx.rawItem.delete({ where: { id: rawItemId } });
    });

    // Suppression de l'objet ensuite, en best-effort : la ligne a déjà
    // disparu, un échec laisse au pire un orphelin détectable par
    // StorageReferenceAuditService (lecture seule). NOT_FOUND = déjà absent.
    try {
      if (objectKey) {
        await this.storage.delete(objectKey);
      } else if (historicalAbsolutePath) {
        await fs.promises.unlink(historicalAbsolutePath);
      }
    } catch (error) {
      const alreadyGone =
        (error instanceof StorageError && error.code === 'NOT_FOUND') ||
        (error as NodeJS.ErrnoException)?.code === 'ENOENT';
      if (!alreadyGone) {
        this.logger.warn(
          `[Upload] Suppression objet différée échouée pour ${this.safeDisplayName(null, rawItem.file_path) ?? 'document'} : ${
            error instanceof Error ? error.message : String(error)
          } (orphelin possible, audit de stockage requis)`,
        );
      }
    }

    return { message: 'PDF supprimé avec succès', id: rawItemId };
  }

  /**
   * Sert un fichier de `uploads/` après authentification.
   *
   * Remplace le montage statique public : une URL seule ne suffit plus.
   * - `avatars/*` : tout utilisateur authentifié.
   * - tout autre fichier : doit appartenir à un `RawItem` d'un projet
   *   auquel l'utilisateur a accès en lecture.
   * Toute tentative de traversée de répertoire est refusée.
   */
  /**
   * Clé objet d'un document, selon le fournisseur actif.
   *  - MinIO : arborescence organisation / projet / document ;
   *  - local : chemin historique `uploads/pdfs/…` (les anciens fichiers
   *    restent lisibles).
   */
  private buildUploadKey(
    project: { id: string; organisation_id?: string | null },
    documentId: string,
    filename: string,
  ): string {
    if (this.storage.provider === 'minio') {
      return buildDocumentKey({
        organisationId: project.organisation_id ?? null,
        projectId: project.id,
        documentId,
        filename,
        variant: 'original',
      });
    }
    const safe =
      path
        .basename(filename)
        .replace(/[^A-Za-z0-9._-]/g, '_')
        .slice(-80) || 'document.pdf';
    return `uploads/pdfs/${documentId}-${safe}`;
  }

  /**
   * Sert le fichier d'un document après vérification des droits.
   * Fonctionne avec le stockage objet **et** avec les fichiers locaux
   * historiques : la référence en base décide.
   */
  async serveDocument(
    rawItemId: string,
    userId: string,
    res: Response,
  ): Promise<void> {
    const rawItem = await this.prisma.rawItem.findUnique({
      where: { id: rawItemId },
      select: { project_id: true, file_path: true },
    });
    // Un document d'un autre tenant est indiscernable d'un identifiant
    // inexistant : 404, jamais 403.
    if (!rawItem?.file_path) throw new NotFoundException('Fichier introuvable');

    try {
      await this.orgAccess.assertProjectRead(rawItem.project_id, userId);
    } catch {
      throw new NotFoundException('Fichier introuvable');
    }

    let parsed;
    try {
      parsed = parseStorageReference(rawItem.file_path);
    } catch {
      throw new NotFoundException('Fichier introuvable');
    }

    if (parsed.provider === 'minio') {
      let file;
      try {
        file = await this.storage.download(parsed.key);
      } catch {
        throw new NotFoundException('Fichier introuvable');
      }
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Length', String(file.size));
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      file.stream.pipe(res);
      return;
    }

    // Référence locale : chemin relatif à la racine `uploads/`.
    const relative = parsed.key.replace(/^uploads\//, '');
    return this.serveFile(relative, userId, res);
  }

  /**
   * URL d'accès temporaire à un document, après contrôle des droits.
   * En local, aucune URL présignée n'existe : la route authentifiée est
   * renvoyée (`url: null`).
   */
  async getDocumentUrl(rawItemId: string, userId: string) {
    const rawItem = await this.prisma.rawItem.findUnique({
      where: { id: rawItemId },
      select: { project_id: true, file_path: true },
    });
    if (!rawItem?.file_path) throw new NotFoundException('Fichier introuvable');

    try {
      await this.orgAccess.assertProjectRead(rawItem.project_id, userId);
    } catch {
      throw new NotFoundException('Fichier introuvable');
    }

    const parsed = parseStorageReference(rawItem.file_path);
    if (parsed.provider === 'minio') {
      const url = await this.storage.getPresignedUrl(parsed.key);
      return {
        url,
        expires_in: url ? this.presignTtlSeconds : 0,
        provider: parsed.provider,
      };
    }

    return {
      url: null,
      // Route authentifiée dédiée : aucun chemin de fichier interne exposé.
      path: `/uploads/raw-item/${rawItemId}/file`,
      expires_in: 0,
      provider: parsed.provider,
    };
  }

  /** Durée annoncée des URLs présignées (alignée sur la configuration). */
  private get presignTtlSeconds(): number {
    const raw = Number(process.env.STORAGE_PRESIGN_TTL_SECONDS);
    return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 3600) : 300;
  }

  async serveFile(relativePath: string, userId: string, res: Response) {
    const decoded = decodeURIComponent(relativePath || '');
    if (!decoded || decoded.includes('\0') || decoded.includes('..')) {
      throw new BadRequestException('Chemin invalide');
    }

    const uploadsRoot = path.resolve(process.cwd(), 'uploads');
    const target = path.resolve(uploadsRoot, decoded.replace(/^\/+/, ''));
    if (target !== uploadsRoot && !target.startsWith(uploadsRoot + path.sep)) {
      throw new BadRequestException('Chemin invalide');
    }

    const segments = decoded.replace(/^\/+/, '').split('/');
    const isPublicToAuthenticated = AUTHENTICATED_ONLY_DIRS.includes(
      segments[0],
    );

    if (!isPublicToAuthenticated) {
      // Correspondance exacte de la référence locale : un simple nom de
      // fichier identique dans un autre projet ne doit jamais donner accès.
      const cleanRelative = decoded.replace(/^\/+/, '');
      const localRef = `uploads/${cleanRelative}`;
      const rawItem = await this.prisma.rawItem.findFirst({
        where: {
          file_path: { in: [localRef, cleanRelative, target] },
        },
        select: { project_id: true },
      });
      if (!rawItem) throw new NotFoundException('Fichier introuvable');
      await this.orgAccess.assertProjectRead(rawItem.project_id, userId);
    }

    const ext = path.extname(target).toLowerCase();
    const type = SERVED_TYPES[ext];
    if (!type) throw new NotFoundException('Fichier introuvable');

    let stats: fs.Stats;
    try {
      stats = fs.statSync(target);
    } catch {
      throw new NotFoundException('Fichier introuvable');
    }
    if (!stats.isFile()) throw new NotFoundException('Fichier introuvable');

    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(stats.size));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(target).pipe(res);
  }

  private async getPlanProject(planId: string) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        hypothesis: {
          include: {
            axis: {
              include: {
                objective: {
                  include: {
                    project: {
                      include: { organisation: { include: { members: true } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plan de collecte introuvable');
    return plan.hypothesis.axis.objective.project;
  }

  private async assertPlanAccess(planId: string, userId: string) {
    const project = await this.getPlanProject(planId);
    if (!this.hasProjectAccess(project, userId)) {
      throw new ForbiddenException('Accès refusé');
    }
  }

  /**
   * Propriétaire du projet ou membre `ACTIF` de son organisation.
   * Même règle de lecture que `OrgAccessService` (Phase 0).
   */
  private hasProjectAccess(
    project: {
      owner_user_id: string | null;
      organisation?: {
        members: Array<{ user_id: string; statut: string }>;
      } | null;
    },
    userId: string,
  ): boolean {
    return (
      project.owner_user_id === userId ||
      !!project.organisation?.members.some(
        (m) => m.user_id === userId && m.statut === 'ACTIF',
      )
    );
  }
}
