import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { parseMarkdown } from '@type-club/editor/src/editor/markdownConfig.js'
import { visitTasks } from '@type-club/editor/src/editor/taskIdentity.js'
import type { TypeClubApiClient } from './apiClient.js'

const id = z.number().int().positive()
const stage = z.string().regex(/^(?:idea|writing|review|ready|[a-f0-9]{16})$/)
const project = { project_id: id }
const folder = z.string().max(320).default('')
const confirm = z.literal(true).describe('Only after the user approves sharing or sending')

async function result(run: () => Promise<unknown>) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await run()) }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: String(error) }] }
  }
}

export function registerWorkspaceTools(server: McpServer, api: TypeClubApiClient) {
  server.tool('list_projects', 'List projects and pending invitations (projects:read).', {},
    () => result(() => api.listProjects()))
  server.tool('get_project', 'Read project folders, members, article metadata and permissions (projects:read). Includes board_columns, board_archived and board_stage with board:read and project permission.',
    project, ({ project_id }) => result(() => api.getProject(project_id)))
  server.tool('move_project_card', 'Move a non-archived card using a board_columns ID from get_project, without publishing or editing text. Requires projects:read, board:read, board:move and project permissions.',
    { ...project, article_id: id, expected: stage.describe('Current board_stage from get_project'), stage },
    ({ project_id, article_id, expected, stage }) => result(() => api.moveProjectCard(project_id, article_id, expected, stage)))
  server.tool('create_project', 'Create a project (projects:write).',
    { name: z.string().trim().min(1).max(120) }, ({ name }) => result(() => api.createProject(name)))
  server.tool('create_project_folder', 'Create a folder using a slash-separated path (projects:write).',
    { ...project, folder: z.string().trim().min(1).max(320) },
    ({ project_id, folder }) => result(() => api.createFolder(project_id, folder)))
  server.tool('create_project_draft', 'Create a draft visible to the team (projects:write and articles:manage).',
    { ...project, title: z.string().trim().min(1).max(500), content: z.string().optional(), folder, confirm },
    ({ project_id, title, content, folder }) => result(() => api.createProjectDraft(project_id, { title, content, folder })))
  server.tool('place_project_article', 'Share an article with the team or move it within the project (projects:write and articles:manage).',
    { ...project, article_id: id, folder, confirm },
    ({ project_id, article_id, folder }) => result(() => api.placeArticle(project_id, article_id, folder)))
  server.tool('invite_project_member', 'Invite by nickname and send a notification (projects:invite).',
    { ...project, nickname: z.string().trim().min(1).max(255), role: z.enum(['editor', 'co_author']), confirm },
    ({ project_id, nickname, role }) => result(() => api.inviteProjectMember(project_id, nickname, role)))
  server.tool('list_project_messages', 'Read up to 50 project chat messages before an optional message ID (chat:read).',
    { ...project, before: id.optional() },
    ({ project_id, before }) => result(() => api.projectMessages(project_id, before)))
  server.tool('send_project_message', 'Send a project chat message or reply as the user (chat:send).',
    { ...project, body: z.string().trim().min(1).max(4000), reply_to_id: id.optional(), confirm },
    ({ project_id, body, reply_to_id }) => result(() => api.sendProjectMessage(project_id, body, reply_to_id)))
  server.tool('list_notifications', 'List account notifications (notifications:read).',
    { page: id.default(1), size: z.number().int().min(1).max(100).default(20), unread_only: z.boolean().default(false) },
    ({ page, size, unread_only }) => result(() => api.notifications(page, size, unread_only)))
  server.tool('mark_notification_read', 'Mark one notification as read (notifications:read and notifications:write).',
    { notification_id: id }, ({ notification_id }) => result(() => api.markNotificationRead(notification_id)))
  server.tool('list_article_tasks', 'List checkbox IDs, labels and states (articles:read).',
    { article_id: id }, ({ article_id }) => result(async () => {
      const article = await api.getArticleById(article_id)
      const tasks: { task_id: string; label: string; checked: boolean }[] = []
      visitTasks(parseMarkdown(article.content), (node, _, task_id) => {
        tasks.push({ task_id, label: node.firstChild?.textContent ?? '', checked: node.attrs.checked })
      })
      return tasks
    }))
  server.tool('set_article_task', 'Update a document-mode checkbox from list_article_tasks (tasks:write or articles:write).',
    { article_id: id, task_id: z.string().max(40).regex(/^\d+:\d+:\d+$/), checked: z.boolean() },
    ({ article_id, task_id, checked }) => result(() => api.setTask(article_id, task_id, checked)))
}
