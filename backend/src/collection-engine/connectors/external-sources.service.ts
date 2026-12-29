/**
 * Catalogue vérifié des sources externes et API ouvertes/institutionnelles.
 *
 * Aucune API imaginaire : chaque entrée indique exactement ce qui est
 * disponible, les conditions d'accès, les quotas/coûts connus et le mode
 * d'intégration recommandé dans VeilleAI.
 */
import { Injectable } from '@nestjs/common';

export interface ExternalSourceCapability {
  id: string;
  name: string;
  category: 'GOOGLE' | 'SCIENTIFIC' | 'INSTITUTIONAL' | 'AUTOMATION';
  hasOfficialPublicApi: boolean;
  recommendedConnector: 'RSS' | 'API' | 'WEB' | 'OPTIONAL_WORKFLOW' | 'NONE';
  authRequired: string;
  costAndQuota: string;
  integrationNote: string;
  endpointExample: string | null;
}

const EXTERNAL_SOURCES_CATALOG: readonly ExternalSourceCapability[] = [
  {
    id: 'google-alerts',
    name: 'Google Alerts',
    category: 'GOOGLE',
    hasOfficialPublicApi: false,
    recommendedConnector: 'RSS',
    authRequired: 'Compte Google uniquement pour créer l’alerte et activer le mode « Flux RSS »',
    costAndQuota: 'Gratuit ; pas d’API REST officielle ni de SLA de rafraîchissement',
    integrationNote:
      'Configurer l’alerte avec sortie « Flux RSS », puis ajouter l’URL générée dans une source RSS du plan de collecte.',
    endpointExample: 'https://www.google.com/alerts/feeds/<id>/<token>',
  },
  {
    id: 'google-trends',
    name: 'Google Trends',
    category: 'GOOGLE',
    hasOfficialPublicApi: false,
    recommendedConnector: 'NONE',
    authRequired: 'Aucune API publique officielle ouverte (accès restreint sur candidature)',
    costAndQuota: 'Ne pas intégrer de scraping non officiel instable sans accord explicite',
    integrationNote:
      'Préférer les exports CSV manuels ou les tendances calculées en interne par VeilleAI à partir des corpus collectés.',
    endpointExample: null,
  },
  {
    id: 'google-ads',
    name: 'Google Ads API',
    category: 'GOOGLE',
    hasOfficialPublicApi: true,
    recommendedConnector: 'API',
    authRequired: 'Compte Google Ads + Developer Token approuvé + OAuth 2.0',
    costAndQuota: 'Gratuit à l’usage API mais quotas stricts par niveau d’accès (Test / Basic / Standard)',
    integrationNote:
      'Utile uniquement pour les volumes de recherche / mots-clés commerciaux (KeywordPlanIdeaService), après validation métier.',
    endpointExample: 'https://googleads.googleapis.com/',
  },
  {
    id: 'openalex',
    name: 'OpenAlex',
    category: 'SCIENTIFIC',
    hasOfficialPublicApi: true,
    recommendedConnector: 'API',
    authRequired: 'Aucune clé obligatoire (paramètre `mailto` recommandé pour le polite pool)',
    costAndQuota: 'Gratuit et ouvert (limite de débit polie, ~10 req/s / 100k req/jour)',
    integrationNote:
      'Excellent connecteur natif API JSON pour la veille scientifique, brevets liés et réseaux de co-auteurs.',
    endpointExample: 'https://api.openalex.org/works?search=<query>&per-page=20',
  },
  {
    id: 'arxiv',
    name: 'arXiv',
    category: 'SCIENTIFIC',
    hasOfficialPublicApi: true,
    recommendedConnector: 'RSS',
    authRequired: 'Aucune authentification',
    costAndQuota: 'Gratuit et ouvert (politesse : ≥ 3 secondes entre requêtes)',
    integrationNote:
      'Réponse Atom compatible avec le connecteur RSS/Atom pour la veille IA, physique, mathématiques et informatique.',
    endpointExample: 'https://export.arxiv.org/api/query?search_query=all:<query>&max_results=20',
  },
  {
    id: 'crossref',
    name: 'Crossref',
    category: 'SCIENTIFIC',
    hasOfficialPublicApi: true,
    recommendedConnector: 'API',
    authRequired: 'Aucune clé obligatoire (header User-Agent avec mailto recommandé)',
    costAndQuota: 'Gratuit (métadonnées bibliographiques publiques)',
    integrationNote:
      'Permet de vérifier les dates, auteurs, éditeurs et DOIs des publications scientifiques.',
    endpointExample: 'https://api.crossref.org/works?query=<query>&rows=20',
  },
  {
    id: 'hal',
    name: 'HAL (Archives ouvertes)',
    category: 'INSTITUTIONAL',
    hasOfficialPublicApi: true,
    recommendedConnector: 'API',
    authRequired: 'Aucune authentification',
    costAndQuota: 'Gratuit et ouvert',
    integrationNote:
      'Archive ouverte institutionnelle francophone/internationale, retour JSON directement exploitable en source API.',
    endpointExample: 'https://api.archives-ouvertes.fr/search/?q=<query>&wt=json&rows=20',
  },
  {
    id: 'eur-lex',
    name: 'EUR-Lex',
    category: 'INSTITUTIONAL',
    hasOfficialPublicApi: true,
    recommendedConnector: 'RSS',
    authRequired: 'Aucune pour les flux RSS publics (compte EU Login pour webservice SOAP)',
    costAndQuota: 'Gratuit',
    integrationNote:
      'Couvre la veille réglementaire européenne via flux RSS officiels ou endpoint SPARQL Cellar.',
    endpointExample: 'https://eur-lex.europa.eu/oj/direct-access.html',
  },
  {
    id: 'n8n-optional',
    name: 'n8n (optionnel : Gmail / Outlook / Calendar / Drive / SharePoint)',
    category: 'AUTOMATION',
    hasOfficialPublicApi: true,
    recommendedConnector: 'OPTIONAL_WORKFLOW',
    authRequired: 'Jeton API utilisateur / OAuth côté n8n uniquement',
    costAndQuota: 'Auto-hébergeable (facultatif)',
    integrationNote:
      'Recommandé uniquement pour connecter des outils bureautiques (Gmail, Outlook, Drive, SharePoint). Aucun accès direct à PostgreSQL : ingestion obligatoire via l’API HTTP VeilleAI.',
    endpointExample: null,
  },
  {
    id: 'feedly',
    name: 'Feedly',
    category: 'AUTOMATION',
    hasOfficialPublicApi: true,
    recommendedConnector: 'RSS',
    authRequired:
      'Flux RSS public sans jeton ; API v3 avec jeton OAuth utilisateur/compte connecté pour les flux privés et les quotas d’offre',
    costAndQuota:
      'RSS gratuit ; API soumise aux quotas de l’offre (requêtes/jour, flux privés selon palier) — le jeton est stocké chiffré dans le compte connecté',
    integrationNote:
      'Mode simple : ajouter l’URL du flux RSS Feedly dans une source RSS du plan. Mode avancé : pousser les articles via POST /collection-engine/ingest avec le jeton du compte connecté Feedly (canal FEEDLY_RELAY), normalisation VeilleAI obligatoire.',
    endpointExample: 'https://cloud.feedly.com/v3/streams/<id>/contents',
  },
  {
    id: 'hexabot',
    name: 'Hexabot (adaptateur conversationnel)',
    category: 'AUTOMATION',
    hasOfficialPublicApi: true,
    recommendedConnector: 'OPTIONAL_WORKFLOW',
    authRequired: 'Jeton de compte connecté VeilleAI (JWT utilisateur pour les actions, jeton d’ingestion pour les pushes)',
    costAndQuota: 'Auto-hébergeable / instance Hexabot existante',
    integrationNote:
      'Adaptateur complémentaire uniquement : déclenchement de collecte, lecture des résultats/preuves et ingestion via POST /collection-engine/hexabot/action. Aucune logique d’analyse, de qualification ou de preuve hors de VeilleAI.',
    endpointExample: null,
  },
];

@Injectable()
export class ExternalSourcesService {
  getCatalog(): readonly ExternalSourceCapability[] {
    return EXTERNAL_SOURCES_CATALOG;
  }
}
