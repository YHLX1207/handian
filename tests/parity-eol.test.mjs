/**
 * parity fixture 在 Windows 默认 core.autocrlf=true 检出下也不能假红。
 *
 * 指纹对文本类输入统一做 CRLF→LF 归一；这里把仓库里的 fixture 复制一份、
 * 全部转成 CRLF 再跑 --fixture，结果必须与 LF 检出一样通过。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const SRC = path.join(HERE, 'fixtures', 'parity-data')
const TEXT_EXT = new Set(['.md', '.csv', '.json', '.jsonl', '.txt', '.yml', '.yaml'])

function copyAsCrlf(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name)
    const d = path.join(dst, name)
    if (fs.statSync(s).isDirectory()) copyAsCrlf(s, d)
    else if (TEXT_EXT.has(path.extname(name).toLowerCase())) {
      const text = fs.readFileSync(s, 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
      fs.writeFileSync(d, text, 'utf8')
    } else {
      fs.copyFileSync(s, d)
    }
  }
}

test('parity --fixture：CRLF 检出的输入与 LF 一样通过（指纹归一）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-parity-crlf-'))
  try {
    copyAsCrlf(SRC, tmp)
    const r = spawnSync(process.execPath, [path.join(HERE, 'parity.mjs'), '--fixture'], {
      cwd: ROOT,
      env: { ...process.env, HD_PARITY_FIXTURE: tmp },
      encoding: 'utf8',
    })
    const out = (r.stdout || '') + (r.stderr || '')
    assert.equal(r.status, 0, 'CRLF 输入不应假红：\n' + out)
    assert.match(out, /与基线一致/)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
