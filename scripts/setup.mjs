/**
 * 智会简 · 安装脚本
 * ---------------------------------------------------------------
 * 老师把仓库克隆下来后，先运行一次这个脚本，它会：
 *   1. 找到 dsh 的用户配置目录（~/.dsh/profiles/web/）
 *   2. 把本插件的 index.js 用"绝对路径"写进挂载配置 cordis.patch.yml
 *   3. 幂等处理：重复运行不会重复添加、不会破坏已有配置
 *
 * 运行方式：在项目根目录执行   node scripts/setup.mjs
 *
 * 为什么需要它？
 *   dsh 加载本地插件靠的是 cordis.patch.yml 里的一行 insert 配置，
 *   里面必须写插件 index.js 的绝对路径。每个人的项目位置不同，
 *   所以用脚本在运行时动态生成，而不是把路径写死在文件里。
 */

import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'
import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'fs'
import { homedir } from 'os'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const ROOT = dirname(__dirname)                       // 仓库根目录

const PLUGIN_ENTRY = join(ROOT, 'src', 'index.js')    // 插件入口（绝对路径）
const PROFILE_DIR = join(homedir(), '.dsh', 'profiles', 'web')
const PATCH_FILE = join(PROFILE_DIR, 'cordis.patch.yml')
const BACKUP_FILE = join(PROFILE_DIR, 'cordis.patch.yml.zhihui-bak')

console.log('========================================')
console.log('  智会简 · 安装插件到 DeepSeek Harness')
console.log('========================================\n')

// 1. 确认插件入口存在
if (!existsSync(PLUGIN_ENTRY)) {
  console.error(`找不到插件入口：${PLUGIN_ENTRY}`)
  process.exit(1)
}
console.log(`插件入口：${PLUGIN_ENTRY}`)

// 2. 确认 dsh 配置目录存在（至少要启动过一次 dsh 才会有）
if (!existsSync(PROFILE_DIR)) {
  console.error(`找不到 dsh 配置目录：${PROFILE_DIR}`)
  console.error('请先启动一次 dsh（双击「一键启动.bat」），让它生成默认配置，再运行本脚本。')
  process.exit(1)
}

// 3. 读取现有配置（没有就建一个空数组）
let lines = []
if (existsSync(PATCH_FILE)) {
  // 先备份，防止改坏
  copyFileSync(PATCH_FILE, BACKUP_FILE)
  console.log(`已备份原配置到：${BACKUP_FILE}`)
  lines = readFileSync(PATCH_FILE, 'utf8').split(/\r?\n/)
}

// 4. 幂等检查：如果已经挂载过，就不重复加
const alreadyMounted = lines.some(l => l.includes('id: meeting-notes'))
if (alreadyMounted) {
  console.log('\n插件已经挂载过了，无需重复安装。')
  console.log('如果你是想更新路径，请先手动删除配置里的 meeting-notes 段再运行。')
  process.exit(0)
}

// 5. 追加挂载配置
//    Windows 路径里的反斜杠在 YAML 双引号字符串里要转义，这里统一成正斜杠
const pluginPathYaml = PLUGIN_ENTRY.replace(/\\/g, '/')
lines.push('- insert:')
lines.push('    - id: meeting-notes')
lines.push(`      name: "${pluginPathYaml}"`)

writeFileSync(PATCH_FILE, lines.join('\n') + '\n', 'utf8')
console.log('\n安装完成！插件已写入 dsh 挂载配置。')
console.log('现在双击「一键启动.bat」，在网页里就能看到「智会简」的四个工具了。')
