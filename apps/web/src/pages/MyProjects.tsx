import { useInstance, usePublicationRights } from "../context/InstanceContext";
import ProjectMaterials from "../components/ProjectMaterials";
import { Projects } from "@type-club/editor";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";

export default function MyProjects() {
  const instance = useInstance();
  const publicationRights = usePublicationRights();
  const { user } = useAuth();
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  if (!user) return null;

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-8">
      <Projects
        publicationRights={publicationRights}
        privateInstance={instance.private}
        Materials={ProjectMaterials}
        pageNavigation={id => setParams(id ? { project: String(id) } : {})}
        initialProject={Number(params.get("project")) || undefined}
        chat={Number(params.get("chat")) || undefined}
        message={Number(params.get("message")) || undefined}
        siteUrl={window.location.origin}
        api={api} t={t} userId={user.id}
        open={(id, project, suggest) => navigate("/editor/" + id + (suggest ? "?mode=suggest" : ""), { state: { project } })}
      />
    </div>
  );
}
