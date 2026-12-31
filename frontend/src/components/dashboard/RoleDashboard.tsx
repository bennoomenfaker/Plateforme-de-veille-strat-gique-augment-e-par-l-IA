import { Link } from 'react-router-dom';

export function RoleDashboard({ role, data, projectId, projectName }: { role: string; data: any; projectId: string; projectName: string }) {
  const analytical = data.analytical ?? {};
  const decisions = data.decisions ?? {};
  const recommendations = decisions.recommendationsByStatus ?? {};
  const risks = data.risks?.byValidation ?? {};
  const riskTotal = Object.values(risks).reduce((sum: number, count: any) => sum + Number(count), 0);
  const validatedRiskRate = riskTotal ? `${Math.round(((risks.VALIDATED ?? 0) / riskTotal) * 100)}%` : '—';
  const roleLabel: Record<string, string> = {
    DIRECTION: 'Direction / propriétaire',
    RESPONSABLE_VEILLE: 'Manager / responsable de veille',
    ANALYSTE: 'Analyste de veille',
    LECTEUR: 'Lecteur / décisionnaire',
  };

  const cardsByRole: Record<string, { label: string; value: string | number; formula: string; interpretation: string; href: string }[]> = {
    DIRECTION: [
      { label: 'Risques critiques ouverts', value: data.risks?.critical ?? 0, formula: 'Criticité ≥ 15/25, non rejetés', interpretation: 'À examiner en priorité avec leurs preuves.', href: `/projects/${projectId}/risks` },
      { label: 'Risques validés', value: validatedRiskRate, formula: `${risks.VALIDATED ?? 0} validés / ${riskTotal} risques`, interpretation: 'Part des risques formellement validés; — si aucun risque.', href: `/projects/${projectId}/risks` },
      { label: 'Rapports validés', value: decisions.validatedReports ?? 0, formula: 'Rapports au statut VALIDATED', interpretation: 'Synthèses prêtes pour consultation décisionnelle.', href: `/projects/${projectId}/report` },
      { label: 'Actions en retard', value: data.priority?.overdueActions ?? 0, formula: 'Échéance passée, statut TODO ou IN_PROGRESS', interpretation: 'Actions à réassigner ou replanifier.', href: `/projects/${projectId}/decisions` },
    ],
    RESPONSABLE_VEILLE: [
      { label: 'À valider', value: data.alerts?.pendingValidation ?? 0, formula: 'Alertes au statut PENDING_REVIEW', interpretation: 'Éléments qui attendent une décision du responsable.', href: '/alertes' },
      { label: 'Recommandations proposées', value: recommendations.PROPOSED ?? 0, formula: 'Statut PROPOSED', interpretation: 'À valider, modifier ou rejeter avant exécution.', href: `/projects/${projectId}/decisions` },
      { label: 'Actions en retard', value: data.priority?.overdueActions ?? 0, formula: 'Échéance passée, statut TODO ou IN_PROGRESS', interpretation: 'Relancer le responsable ou revoir l’échéance.', href: `/projects/${projectId}/decisions` },
      { label: 'Signaux faibles actifs', value: analytical.activeWeakSignals ?? 0, formula: 'Signal sans date de péremption', interpretation: 'Pistes de veille encore actives; leur détection ne vaut pas validation.', href: `/projects/${projectId}/insights` },
    ],
    ANALYSTE: [
      { label: 'Documents sans qualification', value: analytical.pendingQualifications ?? 0, formula: 'Documents traités − documents ayant une décision enregistrée', interpretation: 'File à traiter dans Qualifications.', href: `/projects/${projectId}/qualifications` },
      { label: 'Preuves non vérifiées', value: analytical.unverifiedEvidence ?? 0, formula: 'Preuves avec verified = false', interpretation: 'À vérifier avant de les utiliser comme éléments confirmés.', href: `/projects/${projectId}/guided` },
      { label: 'Signaux faibles actifs', value: analytical.activeWeakSignals ?? 0, formula: 'Signal sans date de péremption', interpretation: 'À examiner et qualifier; ce compte n’indique pas leur validation.', href: `/projects/${projectId}/insights` },
      { label: 'CRAAP moyen', value: analytical.craapMean == null ? '—' : `${analytical.craapMean} / 2`, formula: `${analytical.craapEvaluations ?? 0} évaluations, moyenne des 5 dimensions`, interpretation: 'Résumé descriptif, pas une probabilité de fiabilité.', href: `/projects/${projectId}/craap` },
    ],
    LECTEUR: [
      { label: 'Rapports validés', value: decisions.validatedReports ?? 0, formula: 'Rapports au statut VALIDATED', interpretation: 'Rapports disponibles pour éclairer une décision.', href: `/projects/${projectId}/report` },
      { label: 'Risques critiques ouverts', value: data.risks?.critical ?? 0, formula: 'Criticité ≥ 15/25, non rejetés', interpretation: 'Risques prioritaires à consulter avec leur niveau de validation.', href: `/analyse/${projectId}` },
      { label: 'Recommandations validées', value: recommendations.VALIDATED ?? 0, formula: 'Statut VALIDATED', interpretation: 'Propositions approuvées; vérifier l’avancement des actions associées.', href: `/projects/${projectId}/decisions` },
      { label: 'Insights validés', value: data.insights?.byStatus?.VALIDATED ?? 0, formula: 'Insights au statut VALIDATED', interpretation: 'Constats stratégiques examinés et validés humainement.', href: `/projects/${projectId}/insights` },
    ],
  };

  const cards = cardsByRole[role] ?? cardsByRole.LECTEUR;
  return (
    <section aria-label={`Indicateurs — ${roleLabel[role] ?? 'lecteur'}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold" style={{ color: 'var(--va-text)' }}>{roleLabel[role] ?? 'Vue de consultation'}</p>
            <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Périmètre : {projectName} · état courant du projet</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <article key={card.label} className="rounded-xl p-4" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
            <p className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--va-text-muted)' }}>{card.label}</p>
            <p className="mt-1 text-2xl font-bold" style={{ color: 'var(--va-text)' }}>{card.value}</p>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--va-text-muted)' }}>{card.interpretation}</p>
            <details className="mt-2 text-xs" style={{ color: 'var(--va-text-secondary)' }}><summary className="cursor-pointer font-semibold">Comment est-ce calculé ?</summary><p className="mt-1">{card.formula}</p></details>
            <Link to={card.href} className="mt-3 inline-flex text-xs font-bold underline" style={{ color: 'var(--va-accent-text)' }}>Ouvrir les éléments →</Link>
          </article>
        ))}
      </div>
      <p className="mt-3 text-xs" style={{ color: 'var(--va-text-muted)' }}>
        Les cartes affichent des volumes réellement enregistrés. Un taux est calculé uniquement si son dénominateur existe; les délais et taux de clic ne sont pas affichés tant que leur mesure n’est pas collectée.
      </p>
    </section>
  );
}
