import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { DEFAULT_PROJECT_ID, type Project, projectDuration, emptyProject } from './model'

export * from './model'

const stores = new Map<string, ProjectStore>()

/** 同一 workspace 共用一条事务链：预览条人工改画布与 MCP 编辑并发时不互相覆盖。 */
export const projectStoreFor = (workspacePath: string): ProjectStore => {
  let store = stores.get(workspacePath)
  if (!store) {
    store = new ProjectStore(workspacePath)
    stores.set(workspacePath, store)
  }
  return store
}

export class ProjectStore {
  private chains = new Map<string, Promise<unknown>>()

  constructor(private workspacePath: string) {}

  projectDirectory(projectId: string): string {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(projectId)) throw new Error('project_id 只能包含字母、数字、下划线和连字符，长度 1-64')
    return path.join(this.workspacePath, 'projects', projectId)
  }

  projectPath(projectId: string): string {
    return path.join(this.projectDirectory(projectId), 'project.json')
  }

  async exists(projectId: string): Promise<boolean> {
    try {
      await fs.access(this.projectPath(projectId))
      return true
    } catch {
      return false
    }
  }

  /** 工作区里已有的剪辑工程；读不出来的目录直接跳过，一个坏工程不该挡住整张列表。 */
  async list(): Promise<Project[]> {
    let entries: string[]
    try {
      entries = await fs.readdir(path.join(this.workspacePath, 'projects'))
    } catch {
      return []
    }
    const projects: Project[] = []
    for (const id of entries.sort()) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) continue
      try {
        projects.push(await this.load(id))
      } catch {
        continue
      }
    }
    return projects
  }

  async load(projectId: string): Promise<Project> {
    const raw = await fs.readFile(this.projectPath(projectId), 'utf-8')
    const project = JSON.parse(raw) as Project
    if (project?.version !== 1 || !project.canvas_config || !project.materials || !Array.isArray(project.tracks)) {
      throw new Error(`project.json 结构无效：${this.projectPath(projectId)}`)
    }
    return project
  }

  async save(project: Project): Promise<void> {
    project.duration = projectDuration(project)
    const target = this.projectPath(project.id)
    await fs.mkdir(path.dirname(target), { recursive: true })
    const temporary = `${target}.${randomUUID()}.tmp`
    await fs.writeFile(temporary, `${JSON.stringify(project, null, 2)}\n`, 'utf-8')
    await fs.rename(temporary, target)
  }

  async create(options: { projectId?: string; width?: number; height?: number; fps?: number; name?: string }): Promise<Project> {
    const projectId = options.projectId ?? DEFAULT_PROJECT_ID
    if (await this.exists(projectId)) throw new Error(`剪辑工程已存在：${projectId}；换一个 project_id 或直接编辑现有剪辑工程`)
    const project = emptyProject(projectId, options.width ?? 1080, options.height ?? 1920, options.fps ?? 30, options.name ?? projectId)
    await this.save(project)
    return project
  }

  /** 省略 project_id 时用默认剪辑工程，首次写入自动创建，减少一次往返。 */
  async loadOrCreate(projectId: string | undefined, canvas?: { width?: number; height?: number }): Promise<Project> {
    const id = projectId ?? DEFAULT_PROJECT_ID
    if (await this.exists(id)) return this.load(id)
    if (projectId) throw new Error(`剪辑工程不存在：${projectId}；先调用 create_project`)
    return this.create({ projectId: id, width: canvas?.width, height: canvas?.height })
  }

  /** 同一剪辑工程的读改写串行化，避免并发调用互相覆盖。 */
  async transact<T>(projectId: string | undefined, canvas: { width?: number; height?: number } | undefined, run: (project: Project) => T | Promise<T>): Promise<{ project: Project; result: T }> {
    const id = projectId ?? DEFAULT_PROJECT_ID
    const previous = this.chains.get(id) ?? Promise.resolve()
    const task = previous.then(async () => {
      const project = await this.loadOrCreate(projectId, canvas)
      const result = await run(project)
      await this.save(project)
      return { project, result }
    })
    const chained = task.catch(() => undefined)
    this.chains.set(id, chained)
    try {
      return await task
    } finally {
      if (this.chains.get(id) === chained) this.chains.delete(id)
    }
  }
}