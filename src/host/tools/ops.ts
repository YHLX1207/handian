/**
 * 工具注册 · ops 领域（由 `tools.ts` 的 registerTools 调度）。
 */
import { add as kbsAdd, list as kbsList, remove as kbsRemove, searchMulti as kbsSearch, setDefault as kbsSetDefault, stats as kbsStats } from '../kbs.ts'
import { exportAllJson, exportAllMd, exportDocMd, exportToFile, importDocs } from '../transfer.ts'
import { createBackup as backupCreate, listBackups as backupList, previewBackup as backupPreview, pruneBackups as backupPrune, restoreBackup as backupRestore } from '../storage.ts'
import { describe as describeSettings, read as readSettings, reset as resetSettings, write as writeSettings } from '../settings.ts'
import { resetRuntime } from '../index.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type ToolCtx, OUTPUT, str, num } from './shared.ts'
import { assertSafePath } from './shared.ts'

export function registerOpsTools(ctx: ToolCtx): void {
  const { reg, runtime } = ctx
  // ── 多知识库 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_kb',
    description:
      '多知识库：列出/注册/注销/设默认，以及**跨库检索**（scope=user 的库可跨项目共享）。' +
      '注册表在知识库根（hd-kbs.yml），**不复制知识** —— 每篇正文只有一份。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          description: 'list（默认）/ add / remove / use / search',
        },
        id: { type: 'string', description: '库 id（add/remove/use 需要）' },
        root: { type: 'string', description: '库的绝对路径（add 需要）' },
        name: { type: 'string', description: '显示名（add 可选）' },
        scope: { type: 'string', description: 'user（可跨项目）或 project（默认）' },
        query: { type: 'string', description: 'search 时的关键词（多词按 AND）' },
        limit: { type: 'number', description: 'search 返回几条，默认 30' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = str(args.action) || 'list'
      try {
        if (act === 'add') {
          const added = kbsAdd(rt.paths, str(args.id), str(args.root), {
            ...(args.name ? { name: str(args.name) } : {}),
            ...(args.scope ? { scope: str(args.scope) as 'user' | 'project' } : {}),
          })
          return { ok: true, added, kbs: kbsList(rt.paths) }
        }
        if (act === 'remove') {
          return { ok: true, ...kbsRemove(rt.paths, str(args.id)), kbs: kbsList(rt.paths) }
        }
        if (act === 'use') {
          return { ok: true, ...kbsSetDefault(rt.paths, str(args.id)), kbs: kbsList(rt.paths) }
        }
        if (act === 'search') {
          const query = str(args.query)
          if (!query) return { ok: false, error: 'search 需要 query' }
          const results = kbsSearch(rt.paths, rt.db, query, { limit: num(args.limit, 30) })
          return { ok: true, query, crossKb: true, total: results.length, results }
        }
        return { ok: true, kbs: kbsList(rt.paths), stats: kbsStats(rt.paths, rt.db) }
      } catch (e) {
        return { ok: false, error: (e as Error).message, code: 'KBS_INVALID' }
      }
    },
  })

  // ── 导出 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_export',
    description:
      '导出汉典的知识：整库（Markdown 或 JSON）或指定一篇。' +
      'Markdown 带 frontmatter，人类可读写、可进 Git。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        slug: { type: 'string', description: '只导出这一篇（留空=整库）' },
        format: { type: 'string', description: 'markdown（默认）或 json' },
        out: { type: 'string', description: '写到这个路径（留空=只返回内容）' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const slug = str(args.slug)
      const fmt = str(args.format) === 'json' ? 'json' : 'markdown'
      try {
        if (slug) {
          const text = exportDocMd(rt.db, slug)
          if (args.out) {
            const out = str(args.out)
            assertSafePath(out, [rt.paths.kbRoot, rt.paths.projectRoot, os.tmpdir()])
            fsWrite(out, text)
            return { ok: true, file: out, slug, bytes: Buffer.byteLength(text, 'utf8') }
          }
          return { ok: true, slug, format: 'markdown', text }
        }
        if (args.out) {
          const out = str(args.out)
          assertSafePath(out, [rt.paths.kbRoot, rt.paths.projectRoot, os.tmpdir()])
          const w = exportToFile(rt.db, out, fmt)
          return { ok: true, ...w, format: fmt }
        }
        if (fmt === 'json') {
          const out = exportAllJson(rt.db)
          return { ok: true, format: 'json', count: out.count, data: out.data }
        }
        const out = exportAllMd(rt.db)
        return { ok: true, format: 'markdown', count: out.count, text: out.text }
      } catch (e) {
        return { ok: false, error: { code: 'EXPORT_FAILED', message: (e as Error).message } }
      }
    },
  })

  // ── 导入 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_import',
    description:
      '导入知识（Markdown 或 JSON）。**默认落草稿**，即使文件里写 approved 也不绕过审核。' +
      '同名跳过；同正文异 slug 也判重。默认只预演，要 --apply 才真写。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: '要导入的内容（Markdown 或 JSON）' },
        file: { type: 'string', description: '改为从文件读（与 text 二选一）' },
        into: { type: 'string', description: '导入到哪个目录，默认 50_知识' },
        statusAsIs: { type: 'boolean', description: '保留文件里的 status（默认 false=强制草稿）' },
        apply: { type: 'boolean', description: '真正写入；默认只预演' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      let text = str(args.text)
      if (!text && args.file) {
        const f = str(args.file)
        try {
          assertSafePath(f, [rt.paths.kbRoot, rt.paths.projectRoot, os.tmpdir()])
          text = fsRead(f)
        } catch (e) {
          return { ok: false, error: { code: (e as { code?: string }).code ?? 'READ_FAILED', message: (e as Error).message } }
        }
      }
      if (!text.trim()) return { ok: false, error: '没有可导入的内容（给 text 或 file）' }
      try {
        const out = importDocs(rt.db, rt.paths, text, {
          into: str(args.into) || undefined,
          statusAsIs: args.statusAsIs === true,
          dryRun: args.apply !== true,
        })
        return {
          ok: true, ...out,
          note: out.dryRun ? '预演结果（未写入）。确认后加 apply: true' : '已导入',
        }
      } catch (e) {
        return { ok: false, error: { code: 'IMPORT_FAILED', message: (e as Error).message } }
      }
    },
  })

  // ── 备份与恢复 ───────────────────────────────────────────────────
  reg({
    name: 'hd_backup',
    description:
      '备份与恢复派生态（索引/审核/版本/任务）。action: list（列出）/ preview（预览一个）' +
      '/ create（现在做一份）/ restore（恢复）/ prune（清理旧备份）。**恢复前会自动给当前状态再备份一份**，' +
      '恢复错了用那份再恢复即可。恢复会替换数据库文件，之后连接需要重建。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          description: 'list（默认）/ preview / create / restore',
        },
        name: { type: 'string', description: '备份名（preview / restore 需要）' },
        note: { type: 'string', description: 'create 时的说明' },
        keep: { type: 'number', description: 'prune 时保留几份，默认 5' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = str(args.action) || 'list'
      try {
        if (act === 'preview') {
          const name = str(args.name)
          if (!name) return { ok: false, error: '需要 name' }
          return { ok: true, preview: backupPreview(rt.paths, name) }
        }
        if (act === 'create') {
          const out = backupCreate(rt.paths, str(args.note) || 'agent 手动备份')
          // 建完立刻按设置保留份数清理更旧的（2026-12-23：备份曾累积到 27 MB / 9 份）。
          let pruned: ReturnType<typeof backupPrune> | null = null
          try {
            const keep = readSettings(rt.db).backupKeep
            if (keep > 0) pruned = backupPrune(rt.paths, keep)
          } catch { /* 清理失败不影响本次备份 */ }
          return { ok: true, created: out, pruned, backups: backupList(rt.paths) }
        }
        if (act === 'restore') {
          const name = str(args.name)
          if (!name) return { ok: false, error: '需要 name' }
          /**
           * ⚠️ `resetRuntime()` 必须在 `finally` 里（2026-10-31 修）。
           *
           * `restoreBackup()` 无论成败都 `closeDb()` + `openDb()`，调用方手里的
           * `_runtime.db` 因此永久失效。早先只在成功路径重置 —— 抛错时（计数不符、
           * 复制失败）运行时留着已关闭的句柄，之后**每个** `hd_*` 调用都报
           * `database is not open`，只能重载插件。实测复现。
           */
          try {
            const out = backupRestore(rt.paths, name)
            return {
              ok: true, ...out,
              note: '恢复完成；连接已重建，后续调用正常',
            }
          } finally {
            resetRuntime()
          }
        }
        if (act === 'prune') {
          // 只留最新 N 份 —— 恢复会不断新增安全备份，不清会无限涨
          const keep = Math.max(1, Math.trunc(num(args.keep, 5)))
          const out = backupPrune(rt.paths, keep)
          return { ok: true, ...out, backups: backupList(rt.paths) }
        }
        return { ok: true, backups: backupList(rt.paths) }
      } catch (e) {
        return {
          ok: false,
          error: { code: (e as { code?: string }).code ?? 'BACKUP_ERROR', message: (e as Error).message },
        }
      }
    },
  })

  // ── 设置 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_settings',
    description:
      '查看或修改汉典的设置（自动批准阈值、批量上限、注入预算、导入限制、提炼开关…）。' +
      '不传 values 就是查；传了就是改，会做类型与范围校验。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        values: {
          type: 'object',
          description: '要修改的键值对，如 {"injectEnabled": false}。留空则只查看',
          additionalProperties: true,
        },
        reset: {
          type: 'array',
          description: '要重置回默认的键名数组（留空数组=全部重置）',
          items: { type: 'string' },
        },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      try {
        if (Array.isArray(args.reset)) {
          const n = resetSettings(rt.db, args.reset as string[])
          return { ok: true, reset: n, effective: readSettings(rt.db) }
        }
        const values = args.values as Record<string, unknown> | undefined
        if (values && Object.keys(values).length) {
          const written = writeSettings(rt.db, values)
          return { ok: true, written, effective: readSettings(rt.db) }
        }
        return {
          ok: true,
          items: describeSettings(rt.db),
          effective: readSettings(rt.db),
        }
      } catch (e) {
        return { ok: false, error: { code: 'SETTINGS_INVALID', message: (e as Error).message } }
      }
    },
  })}
