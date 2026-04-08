import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { AddCommentInput, CommentRecord } from '../../src/services/review.js'
import { ensureDir, hashProjectPath, readJsonFile, writeJsonFile } from './storage.js'

type CommentFile = {
  comments: CommentRecord[]
}

export class CommentStore {
  constructor(private readonly baseDir: string) {}

  private getFilePath(projectPath: string) {
    return path.join(this.baseDir, 'comments', `${hashProjectPath(projectPath)}.json`)
  }

  async list(projectPath: string) {
    const filePath = this.getFilePath(projectPath)
    const data = await readJsonFile<CommentFile>(filePath, { comments: [] })
    return data.comments
  }

  async add(input: AddCommentInput) {
    const comment: CommentRecord = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    }

    const comments = await this.list(input.projectPath)
    comments.push(comment)
    await this.save(input.projectPath, comments)
    return comment
  }

  async delete(projectPath: string, commentId: string) {
    const comments = await this.list(projectPath)
    const nextComments = comments.filter((comment) => comment.id !== commentId)
    await this.save(projectPath, nextComments)
  }

  private async save(projectPath: string, comments: CommentRecord[]) {
    const filePath = this.getFilePath(projectPath)
    await ensureDir(path.dirname(filePath))
    await writeJsonFile(filePath, { comments })
  }
}
