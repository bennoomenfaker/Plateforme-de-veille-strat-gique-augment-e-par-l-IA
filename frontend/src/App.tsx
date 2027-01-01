import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import RegisterOrgPage from './pages/auth/RegisterOrgPage';
import InvitationPage from './pages/auth/InvitationPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import DashboardPage from './pages/dashboard/DashboardPage';
import ProjectsPage from './pages/projects/ProjectsPage';
import ProjectDetailPage from './pages/projects/ProjectDetailPage';
import ProjectRawItemsPage from './pages/projects/ProjectRawItemsPage';
import ProjectProcessedItemsPage from './pages/projects/ProjectProcessedItemsPage';
import ProjectQualificationsPage from './pages/projects/ProjectQualificationsPage';
import ProjectReviewPage from './pages/projects/ProjectReviewPage';
import ProjectQualificationConfigPage from './pages/projects/ProjectQualificationConfigPage';
import ProjectCraapPage from './pages/projects/ProjectCraapPage';
import ProjectCraapDetailPage from './pages/projects/ProjectCraapDetailPage';
import ProjectNoisePage from './pages/projects/ProjectNoisePage';
import ProjectSourceReliabilityPage from './pages/projects/ProjectSourceReliabilityPage';
import ProjectTriangulationPage from './pages/projects/ProjectTriangulationPage';
import ProjectDecisionToolsPage from './pages/projects/ProjectDecisionToolsPage';
import ProjectStrategicMapPage from './pages/projects/ProjectStrategicMapPage';
import ProjectTagDefinitionsPage from './pages/projects/ProjectTagDefinitionsPage';
import CollectionPlanDetailPage from './pages/projects/CollectionPlanDetailPage';
import ProjectEnrichedItemsPage from './pages/projects/ProjectEnrichedItemsPage';
import ProjectInsightDashboardPage from './pages/projects/ProjectInsightDashboardPage';
import ProjectSynthesisPage from './pages/projects/ProjectSynthesisPage';
import ProjectGuidedPage from './pages/projects/ProjectGuidedPage';
import ProjectWorkflowPage from './pages/projects/ProjectWorkflowPage';
import ProjectCockpitPage from './pages/projects/ProjectCockpitPage';
import ProjectCriticalityPage from './pages/projects/ProjectCriticalityPage';
import ProjectRisksPage from './pages/projects/ProjectRisksPage';
import ProjectDecisionsPage from './pages/projects/ProjectDecisionsPage';
import ProjectValidationPage from './pages/projects/ProjectValidationPage';
import ProjectDecisionReportPage from './pages/projects/ProjectDecisionReportPage';
import OrganisationPage from './pages/organisation/OrganisationPage';
import AnalysePage from './pages/analyse/AnalysePage';
import AdminPage from './pages/admin/AdminPage';
import CreateProjectWizard from './pages/wizard/CreateProjectWizard';
import ProfilePage from './pages/profile/ProfilePage';
import OverviewPage from './pages/dashboard/OverviewPage';
import AlertesPage from './pages/alertes/AlertesPage';
import GraphPage from './pages/graph/GraphPage';
import HomePage from './pages/home/HomePage';
import SettingsPage from './pages/settings/SettingsPage';
import NotFoundPage from './pages/NotFoundPage';

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  // Pendant l'amorçage (vérification du cookie), ne pas rediriger :
  // sinon un rechargement de page renverrait systématiquement à /login.
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center " style={{ background: 'var(--va-surface-sunken)' }}>
        <div className="text-sm" style={{ color: 'var(--va-text-muted)' }}>Chargement…</div>
      </div>
    );
  }
  return isAuthenticated ? <>{children}</> : <Navigate to="/login" />;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth();
  return !isAuthenticated ? <>{children}</> : <Navigate to="/home" />;
}

function HomeRedirect() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" />;
  if (user.type_utilisateur === 'ORGANISATION') return <Navigate to="/organisation" />;
  return <Navigate to="/dashboard" />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Auth */}
        <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
        <Route path="/register" element={<PublicRoute><RegisterPage /></PublicRoute>} />
        <Route path="/register/organisation" element={<PublicRoute><RegisterOrgPage /></PublicRoute>} />
        <Route path="/invitation/:token" element={<InvitationPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
        <Route path="/admin" element={<AdminPage />} />

        {/* App */}
        <Route path="/home" element={<PrivateRoute><HomeRedirect /></PrivateRoute>} />
        <Route path="/dashboard" element={<PrivateRoute><OverviewPage /></PrivateRoute>} />
        <Route path="/dashboard/analyse" element={<PrivateRoute><DashboardPage /></PrivateRoute>} />
        <Route path="/profile" element={<PrivateRoute><ProfilePage /></PrivateRoute>} />
        <Route path="/settings" element={<PrivateRoute><SettingsPage /></PrivateRoute>} />

        {/* Projets */}
        <Route path="/projects" element={<PrivateRoute><ProjectsPage /></PrivateRoute>} />
        <Route path="/projects/new" element={<PrivateRoute><CreateProjectWizard /></PrivateRoute>} />
        <Route path="/projects/:id" element={<PrivateRoute><ProjectDetailPage /></PrivateRoute>} />

        {/* Sprint 3 */}
        <Route path="/projects/:id/cockpit" element={<PrivateRoute><ProjectCockpitPage /></PrivateRoute>} />
        <Route path="/projects/:id/raw-items" element={<PrivateRoute><ProjectRawItemsPage /></PrivateRoute>} />
        <Route path="/projects/:projectId/plans/:planId" element={<PrivateRoute><CollectionPlanDetailPage /></PrivateRoute>} />

        {/* Sprint 4 */}
        <Route path="/projects/:id/processed" element={<PrivateRoute><ProjectProcessedItemsPage /></PrivateRoute>} />

        {/* Qualification (T-5.7) */}
        <Route path="/projects/:id/qualifications" element={<PrivateRoute><ProjectQualificationsPage /></PrivateRoute>} />
        <Route path="/projects/:id/review" element={<PrivateRoute><ProjectReviewPage /></PrivateRoute>} />
        <Route path="/projects/:id/qualification-config" element={<PrivateRoute><ProjectQualificationConfigPage /></PrivateRoute>} />

        {/* CRAAP V1 — frontend branché sur l'API réelle (Lot F) */}
        <Route path="/projects/:id/craap" element={<PrivateRoute><ProjectCraapPage /></PrivateRoute>} />
        <Route path="/projects/:id/craap/evaluations/:evaluationId" element={<PrivateRoute><ProjectCraapDetailPage /></PrivateRoute>} />

        {/* P7 / P8 — bruit et fiabilité des sources */}
        <Route path="/projects/:id/noise" element={<PrivateRoute><ProjectNoisePage /></PrivateRoute>} />
        <Route path="/projects/:id/sources" element={<PrivateRoute><ProjectSourceReliabilityPage /></PrivateRoute>} />
        <Route path="/projects/:id/triangulation" element={<PrivateRoute><ProjectTriangulationPage /></PrivateRoute>} />
        <Route path="/projects/:id/decision-tools" element={<PrivateRoute><ProjectDecisionToolsPage /></PrivateRoute>} />
        <Route path="/projects/:id/strategic-map" element={<PrivateRoute><ProjectStrategicMapPage /></PrivateRoute>} />
        <Route path="/projects/:id/tags" element={<PrivateRoute><ProjectTagDefinitionsPage /></PrivateRoute>} />

        {/* Sprint 5 & 6 */}
        <Route path="/projects/:id/enriched" element={<PrivateRoute><ProjectEnrichedItemsPage /></PrivateRoute>} />
        <Route path="/projects/:id/guided" element={<PrivateRoute><ProjectGuidedPage /></PrivateRoute>} />
        <Route path="/projects/:id/synthesis" element={<PrivateRoute><ProjectSynthesisPage /></PrivateRoute>} />
        <Route path="/projects/:id/workflow" element={<PrivateRoute><ProjectWorkflowPage /></PrivateRoute>} />
        <Route path="/projects/:id/criticality" element={<PrivateRoute><ProjectCriticalityPage /></PrivateRoute>} />
        <Route path="/projects/:id/risks" element={<PrivateRoute><ProjectRisksPage /></PrivateRoute>} />
        <Route path="/projects/:id/decisions" element={<PrivateRoute><ProjectDecisionsPage /></PrivateRoute>} />
        <Route path="/projects/:id/validation" element={<PrivateRoute><ProjectValidationPage /></PrivateRoute>} />
        <Route path="/projects/:id/insights" element={<PrivateRoute><ProjectInsightDashboardPage /></PrivateRoute>} />
        <Route path="/projects/:id/report" element={<PrivateRoute><ProjectDecisionReportPage /></PrivateRoute>} />

        {/* Autres */}
        <Route path="/graph" element={<PrivateRoute><GraphPage /></PrivateRoute>} />
        <Route path="/organisation" element={<PrivateRoute><OrganisationPage /></PrivateRoute>} />
        <Route path="/analyse/:projectId" element={<PrivateRoute><AnalysePage /></PrivateRoute>} />
        <Route path="/alertes" element={<PrivateRoute><AlertesPage /></PrivateRoute>} />

        <Route path="/" element={<HomePage />} />
        {/* CH-2A PR3 : vraie 404 (avant : redirection aveugle vers /home).
            La page décide selon la session : connecté -> getRedirectPath(),
            non connecté -> accueil public, chargement -> attente. */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
