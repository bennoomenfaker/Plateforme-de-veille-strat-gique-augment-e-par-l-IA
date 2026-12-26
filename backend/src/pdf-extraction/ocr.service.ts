/**
 * OCR des pages de PDF sans couche texte (scans).
 *
 * Chaîne strictement bornée, dans des répertoires temporaires privés :
 *   `pdftoppm -r <dpi> -png -f <p> -l <p> <pdf> <prefixe>` rend la page en
 *   image, puis `tesseract <image> stdout -l <langues>` la reconnaît.
 *
 * Garde-fous :
 *  - désactivable par `PDF_OCR_ENABLED=false` ;
 *  - si `pdftoppm` ou `tesseract` est absent, `available` est faux et
 *    l'appelant conserve le comportement historique (SKIPPED/no_text_layer) ;
 *  - pages OCRisées plafonnées (`PDF_OCR_MAX_PAGES`, défaut 20), délai global
 *    (`PDF_OCR_TIMEOUT_MS`, défaut 120 s), langues (`PDF_OCR_LANGS`, défaut
 *    `fra+eng` repliées sur les langues réellement installées) ;
 *  - aucun shell : les processus sont lancés avec `execFile` et des arguments
 *    fixes ; les chemins temporaires sont générés côté serveur.
 */
import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';

export interface OcrPageResult {
  n: number;
  text: string;
}

const DEFAULT_DPI = 300;

function readIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function runFile(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

@Injectable()
export class OcrService {
  private readonly logger = new Logger(OcrService.name);
  private availabilityCache: { tesseract: boolean; pdftoppm: boolean; langs: string[] } | null = null;

  /** OCR activé ? (`PDF_OCR_ENABLED=false` pour couper). */
  get enabled(): boolean {
    return process.env.PDF_OCR_ENABLED !== 'false';
  }

  get maxPages(): number {
    return readIntEnv('PDF_OCR_MAX_PAGES', 20);
  }

  get timeoutMs(): number {
    return readIntEnv('PDF_OCR_TIMEOUT_MS', 120_000);
  }

  get dpi(): number {
    return readIntEnv('PDF_OCR_DPI', DEFAULT_DPI);
  }

  /** Langues demandées, repliées sur celles installées (fra/eng/osd). */
  private async resolveLangs(): Promise<string | null> {
    const available = await this.probe();
    if (!available.tesseract) return null;
    const requested = (process.env.PDF_OCR_LANGS || 'fra+eng')
      .split('+')
      .map((lang) => lang.trim())
      .filter(Boolean);
    const usable = requested.filter((lang) => available.langs.includes(lang));
    if (usable.length > 0) return usable.join('+');
    const fallback = ['fra', 'eng'].filter((lang) => available.langs.includes(lang));
    return fallback.length > 0 ? fallback.join('+') : 'eng';
  }

  private async probe(): Promise<{ tesseract: boolean; pdftoppm: boolean; langs: string[] }> {
    if (this.availabilityCache) return this.availabilityCache;
    const probe = async (command: string, args: string[]) => {
      try {
        const { stdout, stderr } = await runFile(command, args, 10_000);
        return `${stdout}\n${stderr}`;
      } catch {
        return null;
      }
    };
    const [tesseractOut, pdftoppmOut] = await Promise.all([
      probe('tesseract', ['--list-langs']),
      probe('pdftoppm', ['-v']),
    ]);
    let langs: string[] = [];
    if (tesseractOut) {
      const section = tesseractOut.split(/languages in/i)[1] ?? tesseractOut;
      langs = section
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^[a-z]{2,3}$/.test(line));
    }
    this.availabilityCache = {
      tesseract: tesseractOut !== null,
      pdftoppm: pdftoppmOut !== null,
      langs,
    };
    return this.availabilityCache;
  }

  /** Vrai si l'OCR peut réellement tourner sur cette machine. */
  async isAvailable(): Promise<boolean> {
    if (!this.enabled) return false;
    const available = await this.probe();
    return available.tesseract && available.pdftoppm;
  }

  /**
   * Reconnaît le texte des pages demandées d'un PDF déjà sur disque.
   * Retourne une entrée par page reconnue (texte éventuellement vide).
   * En cas d'échec global, retourne une liste vide : l'appelant retombe sur
   * le statut « OCR requis » historique.
   */
  async ocrPdfPages(
    pdfPath: string,
    pageNumbers: number[],
  ): Promise<OcrPageResult[]> {
    if (!(await this.isAvailable()) || pageNumbers.length === 0) return [];
    const langs = await this.resolveLangs();
    if (!langs) return [];

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veille-ocr-'));
    const deadline = Date.now() + this.timeoutMs;
    const results: OcrPageResult[] = [];
    try {
      for (const page of pageNumbers.slice(0, this.maxPages)) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          this.logger.warn('[OCR] Délai global dépassé, pages restantes abandonnées');
          break;
        }
        const prefix = path.join(dir, `page-${page}`);
        await runFile(
          'pdftoppm',
          ['-png', '-r', String(this.dpi), '-f', String(page), '-l', String(page), pdfPath, prefix],
          Math.min(remaining, 60_000),
        );
        const image = `${prefix}-${String(page).padStart(6, '0')}.png`;
        if (!fs.existsSync(image)) {
          // pdftoppm ne padde pas toujours : chercher le fichier produit.
          const produced = fs
            .readdirSync(dir)
            .filter((name) => name.startsWith(`page-${page}-`) && name.endsWith('.png'))
            .sort()[0];
          if (!produced) continue;
          const { stdout } = await runFile('tesseract', [path.join(dir, produced), 'stdout', '-l', langs], Math.min(deadline - Date.now(), 60_000));
          results.push({ n: page, text: stdout });
          continue;
        }
        const { stdout } = await runFile('tesseract', [image, 'stdout', '-l', langs], Math.min(deadline - Date.now(), 60_000));
        results.push({ n: page, text: stdout });
      }
    } catch (error) {
      this.logger.warn(`[OCR] Échec de reconnaissance : ${(error as Error).message}`);
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Répertoire temporaire déjà supprimé.
      }
    }
    return results;
  }
}

// `randomUUID` est réexporté pour les futurs appels parallèles bornés.
export { randomUUID as ocrTempId };
