import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { robustZScore } from '../common/temporal-stats';

/** Seuil usuel du Z robuste (Iglewicz et Hoaglin), non calibré ici. */
const ROBUST_Z_THRESHOLD = 3.5;

export interface Anomaly {
  type: 'VOLUME_SPIKE' | 'SENTIMENT_SHIFT' | 'VOLUME_EXPLOSION';
  title: string;
  description: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  metricValue: number;
  baselineValue: number;
  deviation: number;
  date: Date;
}

@Injectable()
export class AnomalyDetectionService {
  private readonly logger = new Logger(AnomalyDetectionService.name);
  constructor(private prisma: PrismaService) {}

  async detectAnomalies(projectId: string): Promise<Anomaly[]> {
    const anomalies: Anomaly[] = [];

    const volumeAnomaly = await this.detectVolumeSpike(projectId);
    if (volumeAnomaly) anomalies.push(volumeAnomaly);

    const sentimentAnomaly = await this.detectSentimentShift(projectId);
    if (sentimentAnomaly) anomalies.push(sentimentAnomaly);

    const explosionAnomaly = await this.detectVolumeExplosion(projectId);
    if (explosionAnomaly) anomalies.push(explosionAnomaly);

    return anomalies;
  }

  private async detectVolumeSpike(projectId: string): Promise<Anomaly | null> {
    const now = new Date();
    const currentStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const baselineStart = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
    const baselineEnd = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const [currentCount, baselineCount] = await Promise.all([
      this.prisma.enrichedItem.count({
        where: { project_id: projectId, enriched_at: { gte: currentStart, lte: now } },
      }),
      this.prisma.enrichedItem.count({
        where: { project_id: projectId, enriched_at: { gte: baselineStart, lt: baselineEnd } },
      }),
    ]);

    // Dénominateurs harmonisés : jours calendaires des deux fenêtres.
    // L'ancien calcul divisait la baseline par ses seuls jours actifs et
    // la période récente par 7 jours calendaires, ce qui gonflait l'écart
    // quand la collecte avait des trous. Une interruption abaisse alors
    // les deux fréquences de la même façon au lieu de créer un faux pic.
    const baselineCalendarDays =
      (baselineEnd.getTime() - baselineStart.getTime()) /
      (24 * 60 * 60 * 1000);
    if (baselineCount === 0 || baselineCalendarDays <= 0) return null;
    const dailyAvg = baselineCount / baselineCalendarDays;
    const currentDaily = currentCount / 7;

    if (dailyAvg > 0 && currentDaily > dailyAvg * 1.5) {
      // Avec assez d'historique, l'écart doit aussi être inhabituel au regard
      // de la dispersion des semaines passées (médiane et MAD).
      const robust = robustZScore(currentCount, await this.weeklyHistory(projectId, currentStart));
      if (robust.value !== null && robust.value <= ROBUST_Z_THRESHOLD) return null;
      const deviation = Math.round(((currentDaily - dailyAvg) / dailyAvg) * 100);
      return {
        type: 'VOLUME_SPIKE',
        title: `Pic d'activité détecté`,
        description: `Volume en hausse de ${deviation}% cette semaine (${currentCount} articles vs ${Math.round(dailyAvg * 7)} attendus en moyenne journalière calendaire)`,
        severity: deviation > 200 ? 'HIGH' : deviation > 100 ? 'MEDIUM' : 'LOW',
        metricValue: currentCount,
        baselineValue: Math.round(dailyAvg * 7),
        deviation,
        date: now,
      };
    }
    return null;
  }

  /** Volumes des 8 semaines précédentes, depuis le premier document connu. */
  private async weeklyHistory(projectId: string, currentStart: Date): Promise<number[]> {
    const week = 7 * 24 * 60 * 60 * 1000;
    const items = await this.prisma.enrichedItem.findMany({
      where: {
        project_id: projectId,
        enriched_at: { gte: new Date(currentStart.getTime() - 8 * week), lt: currentStart },
      },
      select: { enriched_at: true },
    });
    const counts = new Array<number>(8).fill(0);
    let oldest = -1;
    for (const item of items) {
      const age = Math.min(7, Math.floor((currentStart.getTime() - 1 - item.enriched_at.getTime()) / week));
      counts[age]++;
      oldest = Math.max(oldest, age);
    }
    return counts.slice(0, oldest + 1);
  }

  private async detectSentimentShift(projectId: string): Promise<Anomaly | null> {
    const now = new Date();
    // Fenêtres égales : 14 jours récents contre les 14 jours précédents.
    // L'ancien calcul comparait 14 jours à 46 jours, ce qui lissait les
    // bascules récentes dans une longue période de référence.
    const currentStart = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const previousStart = new Date(now.getTime() - 28 * 24 * 60 * 60 * 1000);
    const previousEnd = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    const [currentItems, previousItems] = await Promise.all([
      this.prisma.enrichedItem.findMany({
        where: { project_id: projectId, enriched_at: { gte: currentStart, lte: now } },
        select: { sentiment: true },
      }),
      this.prisma.enrichedItem.findMany({
        where: { project_id: projectId, enriched_at: { gte: previousStart, lt: previousEnd } },
        select: { sentiment: true },
      }),
    ]);

    if (currentItems.length === 0 || previousItems.length === 0) return null;

    const calcRatio = (items: { sentiment: string | null }[]) => {
      const neg = items.filter(i => i.sentiment === 'NEGATIF').length;
      return neg / items.length;
    };

    const currentRatio = calcRatio(currentItems);
    const previousRatio = calcRatio(previousItems);

    if (Math.abs(currentRatio - previousRatio) > 0.2) {
      const shift = Math.round((currentRatio - previousRatio) * 100);
      return {
        type: 'SENTIMENT_SHIFT',
        title: shift > 0 ? 'Dégradation du sentiment' : 'Amélioration du sentiment',
        description: shift > 0
          ? `Proportion de contenu négatif en hausse de ${shift} points (${Math.round(previousRatio * 100)}% → ${Math.round(currentRatio * 100)}%)`
          : `Proportion de contenu négatif en baisse de ${Math.abs(shift)} points (${Math.round(previousRatio * 100)}% → ${Math.round(currentRatio * 100)}%)`,
        severity: Math.abs(shift) > 30 ? 'HIGH' : 'MEDIUM',
        metricValue: Math.round(currentRatio * 100),
        baselineValue: Math.round(previousRatio * 100),
        deviation: shift,
        date: now,
      };
    }
    return null;
  }

  private async detectVolumeExplosion(projectId: string): Promise<Anomaly | null> {
    const now = new Date();
    const todayStart = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);
    const yesterdayStart = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
    const yesterdayEnd = new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);

    const [todayCount, yesterdayCount] = await Promise.all([
      this.prisma.enrichedItem.count({
        where: { project_id: projectId, enriched_at: { gte: todayStart, lte: now } },
      }),
      this.prisma.enrichedItem.count({
        where: { project_id: projectId, enriched_at: { gte: yesterdayStart, lte: yesterdayEnd } },
      }),
    ]);

    if (yesterdayCount > 0 && todayCount > yesterdayCount * 3) {
      const deviation = Math.round(((todayCount - yesterdayCount) / yesterdayCount) * 100);
      return {
        type: 'VOLUME_EXPLOSION',
        title: 'Explosion de volume',
        description: `Volume +${deviation}% aujourd'hui (${todayCount} vs ${yesterdayCount} hier)`,
        severity: deviation > 500 ? 'HIGH' : 'MEDIUM',
        metricValue: todayCount,
        baselineValue: yesterdayCount,
        deviation,
        date: now,
      };
    }
    return null;
  }
}
