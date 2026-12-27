import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'
const yaml = await imp('yamlite.js')


test('A6 YAML：与键同缩进的块序列被正确解析，后续键不丢失', () => {
  const r = yaml.parseYaml('title: 测试\ntags:\n- 容器\n- 易错\nstatus: approved\nkind: convention')
  assert.deepEqual(r.tags, ['容器', '易错'], '块序列应被解析（早先是 null）')
  assert.equal(r.status, 'approved', '**后续键不能丢**（早先整段消失 → status 掉回 draft）')
  assert.equal(r.kind, 'convention')
})

test('A6 YAML：清单里 include 与键同缩进时，后续根与其它字段不丢', () => {
  const text = [
    'knowledge_roots:',
    '  - path: 30_语料',
    '    include:',
    '    - *.md',
    '  - path: 50_知识',
    '  - path: 40_模组档案',
    'scan_exclude:',
    '  dirs:',
    '  - .git',
    '  - .hd',
  ].join('\n')
  const r = yaml.parseYaml(text)
  assert.equal(r.knowledge_roots.length, 3, '**三个根都要在**（早先只剩 1 个）')
  assert.deepEqual(r.knowledge_roots[0].include, ['*.md'])
  assert.deepEqual(r.scan_exclude.dirs, ['.git', '.hd'])
})

test('A6 YAML：真实 .hd/sources.yml 仍解析出 4 个知识根', () => {
  const real = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'handian', '.hd', 'sources.yml')
  if (!fs.existsSync(real)) return       // 没装到本机时跳过
  const r = yaml.parseYaml(fs.readFileSync(real, 'utf8'))
  assert.equal(r.knowledge_roots.length, 4)
  assert.deepEqual(r.knowledge_roots.map((x) => x.path), ['10_规范', '30_语料', '40_模组档案', '50_知识'])
})
