/**
 * Gestion des parties prenantes (stakeholders) d'un projet d'organisation.
 * Utilise les routes existantes GET/POST/DELETE /projects/:id/stakeholders.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatApiError, orgService, stakeholdersService } from '../services/api';

const ROLE_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  DECIDEUR: { label: 'Décideur', color: 'var(--va-warning)', bg: 'rgba(245,158,11,0.12)' },
  ANALYSTE: { label: 'Analyste', color: 'var(--va-text-secondary)', bg: 'rgba(165,119,255,0.12)' },
  OBSERVATEUR: { label: 'Observateur', color: 'var(--va-text-secondary)', bg: 'rgba(148,163,184,0.12)' },
};

export default function StakeholdersPanel({
  projectId,
  organisationId,
  canManage,
}: {
  projectId: string;
  organisationId?: string | null;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedRole, setSelectedRole] = useState<'DECIDEUR' | 'ANALYSTE' | 'OBSERVATEUR'>('ANALYSTE');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const { data: stakeholders = [], isLoading } = useQuery({
    queryKey: ['stakeholders', projectId],
    queryFn: () => stakeholdersService.list(projectId).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: orgData } = useQuery({
    queryKey: ['organisation'],
    queryFn: () => orgService.getMyOrg().then((r) => r.data),
    enabled: !!organisationId && canManage,
  });

  const addMutation = useMutation({
    mutationFn: () =>
      stakeholdersService.add(projectId, {
        user_id: selectedUserId,
        role: selectedRole,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stakeholders', projectId] });
      setSelectedUserId('');
      setErrorMsg('');
      setSuccessMsg('Partie prenante ajoutée.');
      setTimeout(() => setSuccessMsg(''), 3000);
    },
    onError: (err) => {
      setSuccessMsg('');
      setErrorMsg(formatApiError(err, "Impossible d'ajouter cette partie prenante."));
    },
  });

  const removeMutation = useMutation({
    mutationFn: (stakeholderId: string) =>
      stakeholdersService.remove(projectId, stakeholderId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stakeholders', projectId] });
      setErrorMsg('');
    },
    onError: (err) => {
      setErrorMsg(formatApiError(err, 'Impossible de retirer cette partie prenante.'));
    },
  });

  const assignedIds = new Set((stakeholders as any[]).map((s) => s.user_id));
  const availableMembers = ((orgData?.members ?? []) as any[]).filter(
    (m) => m.statut === 'ACTIF' && !assignedIds.has(m.user_id),
  );

  return (
    <div
      className="rounded-xl overflow-hidden"
      style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
    >
      <div
        className="px-5 py-3.5 flex items-center justify-between border-b"
        style={{ borderColor: 'var(--va-border)' }}
      >
        <div>
          <h3 className="text-sm font-semibold text-white">Parties prenantes</h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
            Décideurs, analystes et observateurs associés au cadrage du projet
          </p>
        </div>
        <span
          className="text-xs font-semibold px-2.5 py-0.5 rounded-full"
          style={{ background: 'var(--va-surface-elevated)', color: 'var(--va-text-secondary)' }}
        >
          {(stakeholders as any[]).length}
        </span>
      </div>

      <div className="p-5 space-y-4">
        {!organisationId ? (
          <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
            Les parties prenantes s’appliquent aux projets rattachés à une organisation.
          </p>
        ) : (
          <>
            {canManage && (
              <div className="flex flex-wrap gap-2 items-center">
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="flex-1 min-w-[200px] text-xs px-3 py-2 rounded-lg border outline-none"
                  style={{
                    background: 'var(--va-canvas)',
                    borderColor: 'var(--va-border)',
                    color: 'var(--va-text)',
                  }}
                >
                  <option value="">
                    {availableMembers.length
                      ? 'Sélectionner un membre actif…'
                      : 'Tous les membres actifs sont déjà assignés'}
                  </option>
                  {availableMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.user?.nom ?? m.user?.email} ({m.user?.email})
                    </option>
                  ))}
                </select>
                <select
                  value={selectedRole}
                  onChange={(e) =>
                    setSelectedRole(e.target.value as 'DECIDEUR' | 'ANALYSTE' | 'OBSERVATEUR')
                  }
                  className="text-xs px-3 py-2 rounded-lg border outline-none"
                  style={{
                    background: 'var(--va-canvas)',
                    borderColor: 'var(--va-border)',
                    color: 'var(--va-text)',
                  }}
                >
                  <option value="DECIDEUR">Décideur</option>
                  <option value="ANALYSTE">Analyste</option>
                  <option value="OBSERVATEUR">Observateur</option>
                </select>
                <button
                  type="button"
                  disabled={!selectedUserId || addMutation.isPending}
                  onClick={() => addMutation.mutate()}
                  className="text-xs font-semibold px-4 py-2 rounded-lg cursor-pointer disabled:opacity-40"
                  style={{ background: '#A577FF', color: 'white' }}
                >
                  {addMutation.isPending ? 'Ajout…' : 'Ajouter'}
                </button>
              </div>
            )}

            {errorMsg && (
              <p className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)' }}>
                {errorMsg}
              </p>
            )}
            {successMsg && (
              <p className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(16,185,129,0.1)', color: 'var(--va-success)' }}>
                {successMsg}
              </p>
            )}

            {isLoading ? (
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Chargement…</p>
            ) : (stakeholders as any[]).length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>
                Aucune partie prenante assignée pour le moment.
              </p>
            ) : (
              <ul className="divide-y" style={{ borderColor: 'var(--va-border)' }}>
                {(stakeholders as any[]).map((s) => {
                  const badge = ROLE_LABELS[s.role] ?? ROLE_LABELS.OBSERVATEUR;
                  return (
                    <li key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">
                          {s.user?.nom ?? 'Utilisateur'}
                        </p>
                        <p className="text-xs truncate" style={{ color: 'var(--va-text-muted)' }}>
                          {s.user?.email}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full"
                          style={{ color: badge.color, background: badge.bg }}
                        >
                          {badge.label}
                        </span>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => removeMutation.mutate(s.id)}
                            disabled={removeMutation.isPending}
                            className="text-xs px-2.5 py-1 rounded-lg border cursor-pointer hover:bg-red-500/10"
                            style={{ color: 'var(--va-danger)', borderColor: 'rgba(239,68,68,0.25)' }}
                          >
                            Retirer
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
