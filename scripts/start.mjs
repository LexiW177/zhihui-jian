/**
 * 智会简 Agent · 一键启动器（仓库版）
 * ---------------------------------------------------------------
 * 双击「一键启动.bat」就会运行本程序。它自动完成三件事：
 *   1. 启动 dsh 服务（加载我们做的会议纪要插件）
 *   2. 从服务输出里抓取本次的登录网址（token 每次会变，不用你管）
 *   3. 自动打开浏览器完成登录，之后浏览器记住 cookie，就能一直用
 *
 * 和本机版的唯一区别：WORKSPACE 改成运行时动态获取项目根目录，
 * 不再写死 C:/Users/lenovo/...，所以换台电脑、换个文件夹照样能跑。
 */

import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const WORKSPACE = dirname(__dirname)            // 项目根目录（scripts 的上一级）

const REGISTRY = 'https://registry.npmjs.org'
const FIXED_URL = 'http://127.0.0.1:3080/'

console.log('========================================')
console.log('  智会简 Agent 正在启动...')
console.log(`  工作目录：${WORKSPACE}`)
console.log('  首次启动需下载依赖，约 1-2 分钟，请稍候')
console.log('========================================\n')

// 启动 dsh web 服务
const child = spawn(
  'npx',
  ['--yes', '@deepseek-ai/dsh@0.2.1-rc.5', 'web', '--no-open'],
  {
    cwd: WORKSPACE,
    env: { ...process.env, npm_config_registry: REGISTRY },
    shell: true,
  }
)

let buffer = ''
let opened = false

function handleOutput(chunk) {
  const text = chunk.toString()
  buffer += text
  process.stdout.write(text)

  // 抓取服务打印的登录网址（含 token）
  if (!opened) {
    const match = buffer.match(/http:\/\/127\.0\.0\.1:3080\/\?token=[A-Za-z0-9_-]+/)
    if (match) {
      opened = true
      const loginUrl = match[0]
      console.log('\n>>> 检测到登录链接，正在自动打开浏览器...')
      console.log(`>>> ${loginUrl}\n`)

      // Windows 下用 start 打开默认浏览器；mac/linux 用 open / xdg-open
      const opener =
        process.platform === 'win32' ? 'start' :
        process.platform === 'darwin' ? 'open' : 'xdg-open'
      const args = process.platform === 'win32'
        ? ['/c', 'start', '', loginUrl]
        : [opener, loginUrl]
      const launcher = process.platform === 'win32' ? 'cmd' : opener

      try {
        const b = spawn(launcher, args, { shell: true, detached: true, stdio: 'ignore' })
        b.unref()
        console.log('>>> 浏览器已打开，请在网页里使用「智会简」')
      } catch (err) {
        console.log('>>> 自动打开浏览器失败，请手动复制上面的网址到浏览器')
      }
      console.log(`>>> 以后也可以直接访问固定地址：${FIXED_URL}`)
      console.log('>>> 登录状态会记住 30 天，期间无需再输 token\n')
    }
  }
  // 防止 buffer 无限增长
  if (buffer.length > 20000) buffer = buffer.slice(-8000)
}

child.stdout.on('data', handleOutput)
child.stderr.on('data', handleOutput)

child.on('exit', (code) => {
  console.log(`\n服务已停止（退出码 ${code}）。`)
})

// 让用户按 Ctrl+C 或关窗口来停止
process.on('SIGINT', () => {
  console.log('\n正在关闭服务...')
  child.kill()
  process.exit(0)
})
