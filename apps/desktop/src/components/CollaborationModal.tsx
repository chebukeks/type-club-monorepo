import { useState, useEffect, useRef, useCallback } from 'react';
import { collaborationApi, type Collaborator, type ShareLink } from '../api';
import { UserAutocompleteInput } from './UserAutocompleteInput';
import { useEditorTranslation } from '../context/EditorContext';
import { X, Copy, Check, Trash2, Link } from 'lucide-react';

interface Props {
  articleId: number;
  onClose: () => void;
}

export function CollaborationModal({ articleId, onClose }: Props) {
  const t = useEditorTranslation();
  const [editors, setEditors] = useState<Collaborator[]>([]);
  const [coauthors, setCoauthors] = useState<Collaborator[]>([]);
  const [shareLink, setShareLink] = useState<ShareLink | null>(null);
  const [authenticatedOnly, setAuthenticatedOnly] = useState(true);
  const [linkBusy, setLinkBusy] = useState(true);
  const [copiedRole, setCopiedRole] = useState<string | null>(null);
  const [error, setError] = useState('');

  const overlayMouseDownRef = useRef(false);

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    overlayMouseDownRef.current = (e.target === e.currentTarget);
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && overlayMouseDownRef.current) {
      onClose();
    }
    overlayMouseDownRef.current = false;
  };

  const fetchCollaborators = useCallback(async () => {
    try {
      const data = await collaborationApi.list(articleId);
      setEditors(data.filter((c) => c.role === 'editor'));
      setCoauthors(data.filter((c) => c.role === 'co_author'));
    } catch (e: any) {
      setError(e.message || t('collab.loadError'));
    }
  }, [articleId, t]);

  useEffect(() => {
    fetchCollaborators();
  }, [fetchCollaborators]);

  useEffect(() => {
    let cancelled = false;
    setLinkBusy(true);
    collaborationApi.getLink(articleId).then((link) => {
      if (cancelled) return;
      setShareLink(link);
      setAuthenticatedOnly(link?.authenticated_only ?? true);
    }).catch(() => {
      if (!cancelled) setError(t('collab.loadLinkError'));
    }).finally(() => {
      if (!cancelled) setLinkBusy(false);
    });
    return () => { cancelled = true; };
  }, [articleId, t]);

  const linkPolicyChanged = shareLink !== null && shareLink.authenticated_only !== authenticatedOnly;

  const handleInvite = async (nickname: string, role: 'editor' | 'co_author') => {
    setError('');
    try {
      await collaborationApi.invite(articleId, nickname, role);
      await fetchCollaborators();
    } catch (e: any) {
      setError(e.message || t('collab.inviteError'));
    }
  };

  const handleRemove = async (userId: number) => {
    setError('');
    try {
      await collaborationApi.remove(articleId, userId);
      await fetchCollaborators();
    } catch (e: any) {
      setError(e.message || t('collab.removeError'));
    }
  };

  const handleGenerateLink = async (role: 'editor' | 'co_author') => {
    setError('');
    setLinkBusy(true);
    try {
      setShareLink(await collaborationApi.generateLink(articleId, role, authenticatedOnly));
    } catch (e: any) {
      setError(e.message || t('collab.createLinkError'));
    } finally {
      setLinkBusy(false);
    }
  };

  const copyToClipboard = (text: string, roleKey: string) => {
    navigator.clipboard.writeText(text);
    setCopiedRole(roleKey);
    setTimeout(() => setCopiedRole(null), 2000);
  };

  const memberList = (members: Collaborator[]) => members.map((c) => (
    <div
      key={c.source + c.user_id}
      className="flex items-center justify-between rounded-lg hover:bg-[var(--bg-hover)] text-xs text-[var(--text-primary)] transition-colors"
      style={{ padding: '6px 10px' }}
    >
      <span className="font-medium">{c.nickname}{!c.accepted && <span className="ml-2 text-[var(--text-dim)]">{t('collab.pending')}</span>}</span>
      {c.source === 'project' ? <small>{t('project.projects')}</small> : <button
        onClick={() => handleRemove(c.user_id)}
        className="rounded-md hover:bg-red-500/10 text-[var(--text-dim)] hover:text-red-500 transition-colors"
        style={{ padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        title={t('common.delete')}
      >
        <Trash2 size={14} />
      </button>}
    </div>
  ));

  const linkSection = (role: 'editor' | 'co_author', link: string) => (
    <div style={{ marginTop: '12px' }}>
      <div className="text-[11px] font-semibold text-[var(--text-dim)] uppercase tracking-tight" style={{ marginBottom: '6px' }}>
        {t('collab.inviteByLink')}
      </div>
      {link ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div className="flex items-center" style={{ gap: '8px' }}>
            <input
              className="modal-input text-xs flex-1"
              value={link}
              readOnly
              onFocus={(e) => e.target.select()}
            />
            <button
              className="btn-primary shrink-0 flex items-center text-xs font-medium"
              style={{ width: 'auto', padding: '6px 12px', gap: '6px' }}
              onClick={() => copyToClipboard(link, role)}
            >
              {copiedRole === role ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedRole === role ? t('collab.copied') : t('collab.copy')}</span>
            </button>
          </div>
          <button
            className="w-full text-left text-xs text-[var(--text-dim)] hover:text-[var(--text-secondary)] transition-colors"
            style={{ padding: '2px 0' }}
            disabled={linkBusy}
            onClick={() => handleGenerateLink(role)}
          >
            {t('collab.regenerateLink')}
          </button>
        </div>
      ) : (
        <button
          className="w-full rounded-lg bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] text-xs font-medium hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-center"
          style={{ padding: '8px 12px', gap: '6px' }}
          disabled={linkBusy}
          onClick={() => handleGenerateLink(role)}
        >
          <Link size={14} />
          <span>{t('collab.generateLink')}</span>
        </button>
      )}
    </div>
  );

  return (
    <div className="modal-overlay" onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
      <div
        className="modal-panel"
        style={{ maxWidth: '448px', padding: '24px', borderRadius: '16px' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between" style={{ marginBottom: '16px' }}>
          <h3 className="text-lg font-bold text-[var(--text-primary)]">{t('collab.title')}</h3>
          <button onClick={onClose} className="modal-close" style={{ padding: '4px', borderRadius: '8px' }}>
            <X size={18} />
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--text-primary)]" style={{ marginBottom: '8px' }}>
          <input type="checkbox" checked={authenticatedOnly} disabled={linkBusy}
            onChange={(event) => setAuthenticatedOnly(event.target.checked)} />
          {t('collab.authenticatedOnly')}
        </label>
        {linkPolicyChanged && <p className="text-xs text-[var(--text-dim)]">{t('collab.applyLinkPolicy')}</p>}

        {error && <div className="modal-error" style={{ marginBottom: '12px' }}>{error}</div>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '75vh', overflowY: 'auto', paddingRight: '2px' }}>
          {/* Section 1: Advisors / Editors */}
          <div>
            <h4 className="text-xs font-bold text-[var(--text-dim)] uppercase tracking-wider" style={{ marginBottom: '4px' }}>
              {t('collab.editors')}
            </h4>
            <p className="text-xs text-[var(--text-muted)]" style={{ marginBottom: '10px' }}>
              {t('collab.editorsDesc')}
            </p>
            <div style={{ marginBottom: '8px' }}>
              <UserAutocompleteInput
                placeholder={t('collab.inviteEditorPlaceholder')}
                onSelect={(nickname) => handleInvite(nickname, 'editor')}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '8px' }}>
              {editors.length > 0 ? (
                memberList(editors)
              ) : (
                <div className="text-xs text-[var(--text-dim)] italic" style={{ padding: '4px 10px' }}>{t('collab.noInvited')}</div>
              )}
            </div>
            {linkSection('editor', shareLink?.role === 'editor' && !linkPolicyChanged ? shareLink.url : '')}
          </div>

          {/* Separator */}
          <div className="border-t border-[var(--border-default)]" style={{ margin: '16px 0' }} />

          {/* Section 2: Co-authors */}
          <div>
            <h4 className="text-xs font-bold text-[var(--text-dim)] uppercase tracking-wider" style={{ marginBottom: '4px' }}>
              {t('collab.coAuthors')}
            </h4>
            <p className="text-xs text-[var(--text-muted)]" style={{ marginBottom: '10px' }}>
              {t('collab.coAuthorsDesc')}
            </p>
            <div style={{ marginBottom: '8px' }}>
              <UserAutocompleteInput
                placeholder={t('collab.inviteCoAuthorPlaceholder')}
                onSelect={(nickname) => handleInvite(nickname, 'co_author')}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '8px' }}>
              {coauthors.length > 0 ? (
                memberList(coauthors)
              ) : (
                <div className="text-xs text-[var(--text-dim)] italic" style={{ padding: '4px 10px' }}>{t('collab.noInvited')}</div>
              )}
            </div>
            {linkSection('co_author', shareLink?.role === 'co_author' && !linkPolicyChanged ? shareLink.url : '')}
          </div>
        </div>
      </div>
    </div>
  );
}
