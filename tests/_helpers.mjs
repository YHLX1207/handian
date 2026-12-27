/**
 * 测试共享助手：临时知识库/项目夹具。
 *
 * 各模块测试文件按被测模块命名（不再按审计日期分批）。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const imp = (rel) => import('file:///' + path.join(ROOT, 'lib', 'host', rel).replace(/\\/g, '/'))
export const SRC = (rel) => fs.readFileSync(path.join(ROOT, 'src', 'host', rel), 'utf8')
export const REPO_ROOT = ROOT

const P = await imp('paths.js')
const dbMod = await imp('db/db.js')

/** 临时知识库 + 已上传/待审查目录 + 打开 SQLite。 */
export function fresh(prefix = 'hd-t-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  fs.mkdirSync(path.join(root, '待审查', '新译'), { recursive: true })
  const paths = P.resolvePaths({ kbRoot: kb, projectRoot: root })
  P.ensureDirs(paths)
  const db = dbMod.openDb(paths.dbPath)
  const write = (dir, name, mods) => {
    fs.writeFileSync(path.join(root, dir, name), JSON.stringify(mods), 'utf8')
    return path.join(root, dir, name)
  }
  return { root, kb, paths, db, write, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

export const leaf = (en, zh) => ({ OriginalText: en, 'Translated_zh-CN': zh })
export const db = { open: (p) => dbMod.openDb(p), close: () => dbMod.closeDb() }


/** 客户端完整源码（入口 + parts 拼接）：源码级断言用。 */
export function clientSource() {
  const dir = path.join(REPO_ROOT, 'src', 'client')
  const partsDir = path.join(dir, 'parts')
  const parts = fs.existsSync(partsDir)
    ? fs.readdirSync(partsDir).filter((f) => f.endsWith('.ts')).sort()
    : []
  return [fs.readFileSync(path.join(dir, 'client.ts'), 'utf8'), ...parts.map((f) => fs.readFileSync(path.join(partsDir, f), 'utf8'))].join('\n')
}
