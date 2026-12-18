// 智会简 · 核心逻辑层
// 这里放着四个工具的真正实现：语音转写、要素提炼、纪要生成、存档文件。
// 主入口 index.js 只负责把它们注册成模型能调用的工具。
//
// 和"本机开发版"的区别（重要）：
//   本机版把 API Key 路径、纪要保存路径写死成了 C:/Users/lenovo/...
//   仓库版改成"动态定位"——不管项目放在哪个盘、哪个文件夹、谁的电脑上，
//   都能自己找到根目录，克隆下来不用改一行路径就能跑。

import { createRequire } from 'module'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'fs'
import { basename, extname } from 'path'
import { tmpdir } from 'os'
import { spawnSync } from 'child_process'

// 用当前文件的位置反推出"仓库根目录"：
//   本文件在 <仓库根>/src/core.js，所以往上退两级就是仓库根。
//   fileURLToPath(import.meta.url) 拿到本文件的绝对路径，dirname 取所在目录。
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const ROOT = dirname(__dirname)            // 仓库根目录（src 的上一级）

// dsh 用 ESM 加载插件，而 @ffmpeg-installer 是 CommonJS 包，用 createRequire 桥接
const require = createRequire(import.meta.url)
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path

// ASR 接口限制：单段最多 120 秒、8MiB。我们切 110 秒留安全余量。
const SEGMENT_SECONDS = 110

// DeepSeek 接口地址
const ASR_URL = 'https://api.deepseek.com/v1/tools/asr'
const CHAT_URL = 'https://api.deepseek.com/v1/chat/completions'
const CHAT_MODEL = 'deepseek-flash' // 新版模型名（旧的 deepseek-chat 已停用）

// ---------------------------------------------------------------------------
// 工具函数 1：读取 API Key
// 优先读环境变量（老师可以 export DEEPSEEK_API_KEY=xxx）；
// 没有就读项目根目录的 .env 文件（克隆后把 .env.example 复制一份填好即可）。
// ---------------------------------------------------------------------------
function getApiKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim()

  const envPath = join(ROOT, '.env')      // 动态拼出"仓库根/.env"
  if (existsSync(envPath)) {
    const content = readFileSync(envPath, 'utf8')
    const match = content.match(/DEEPSEEK_API_KEY\s*=\s*(.+)/)
    if (match) return match[1].trim().replace(/^["']|["']$/g, '')
  }
  throw new Error('找不到 DeepSeek API Key。请把 .env.example 复制为 .env 并填入你的 Key，或设置环境变量 DEEPSEEK_API_KEY。')
}

// ---------------------------------------------------------------------------
// 工具函数 2：调用 ffmpeg 执行音视频处理命令
// spawnSync 会等命令执行完再返回，适合这种"处理完才能继续"的场景。
// ---------------------------------------------------------------------------
function runFfmpeg(args) {
  const result = spawnSync(ffmpegPath, args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`ffmpeg 处理失败：${(result.stderr || '').slice(-500)}`)
  }
}

// ---------------------------------------------------------------------------
// 功能 1 · 语音转写
// 输入：任意格式的录音文件路径（mp3/m4a/wav...）
// 输出：完整的文字稿
// 流程：① 转码为 16kHz 单声道 WAV → ② 按 110 秒切片 → ③ 逐段调 ASR → ④ 拼接
// ---------------------------------------------------------------------------
export async function transcribeAudio(audioPath) {
  const key = getApiKey()

  // 检查输入文件存在
  if (!existsSync(audioPath)) {
    throw new Error(`找不到录音文件：${audioPath}`)
  }

  // 建一个临时目录放中间文件（处理好就删掉，不留垃圾）
  const workDir = join(tmpdir(), `zhihui-jian-${Date.now()}`)
  mkdirSync(workDir, { recursive: true })

  try {
    // ① 转码：不管什么格式，统一转成 16kHz / 单声道 / 16位 PCM 的 WAV
    // 这正是 ASR 接口要求的格式，也是切片能正确工作的基础
    const normalized = join(workDir, 'normalized.wav')
    runFfmpeg([
      '-i', audioPath,
      '-ar', '16000',      // 采样率 16kHz
      '-ac', '1',          // 单声道
      '-c:a', 'pcm_s16le', // 16位 PCM
      '-y', normalized,    // -y 表示覆盖已有文件
    ])

    // ② 切片：每 110 秒一段，命名 seg_000.wav / seg_001.wav ...
    const segPattern = join(workDir, 'seg_%03d.wav')
    runFfmpeg([
      '-i', normalized,
      '-f', 'segment',
      '-segment_time', String(SEGMENT_SECONDS),
      '-c:a', 'pcm_s16le',
      '-y', segPattern,
    ])

    // 找出所有切片文件，按名字排序（保证顺序正确）
    const segments = readdirSync(workDir)
      .filter(f => /^seg_\d+\.wav$/.test(f))
      .sort()
      .map(f => join(workDir, f))

    if (segments.length === 0) {
      throw new Error('音频切片失败，没有生成任何片段')
    }

    // ③ 逐段调用 ASR 接口（multipart/form-data，file 字段）
    const texts = []
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]

      // 用 Node 内置的 FormData + Blob 组装上传请求（Node 22 原生支持）
      const form = new FormData()
      const bytes = readFileSync(seg)
      form.append('file', new Blob([bytes], { type: 'audio/wav' }), basename(seg))

      const resp = await fetch(ASR_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}` },
        body: form,
      })

      if (!resp.ok) {
        const errText = await resp.text()
        throw new Error(`ASR 第 ${i + 1} 段识别失败（HTTP ${resp.status}）：${errText.slice(0, 200)}`)
      }

      const data = await resp.json()
      texts.push((data.text || '').trim())
    }

    // ④ 拼接所有片段的文字，用换行连接
    const fullText = texts.filter(Boolean).join('\n')

    if (!fullText) {
      throw new Error('语音识别完成，但没有识别出任何文字（录音可能是静音或纯音乐）')
    }

    return {
      text: fullText,
      segments: segments.length,
      charCount: fullText.length,
    }
  } finally {
    // 无论成功失败，都清理临时目录
    try { rmSync(workDir, { recursive: true, force: true }) } catch {}
  }
}

// ---------------------------------------------------------------------------
// 工具函数 3：调用 DeepSeek 大模型（Chat Completions，OpenAI 兼容格式）
// ---------------------------------------------------------------------------
async function chat(messages) {
  const key = getApiKey()
  const resp = await fetch(CHAT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: CHAT_MODEL,
      messages,
      temperature: 0.3, // 低温度 = 更稳定、更忠实原文，适合信息抽取
      stream: false,
    }),
  })

  if (!resp.ok) {
    const errText = await resp.text()
    throw new Error(`大模型调用失败（HTTP ${resp.status}）：${errText.slice(0, 300)}`)
  }

  const data = await resp.json()
  return data.choices?.[0]?.message?.content || ''
}

// ---------------------------------------------------------------------------
// 功能 2 · 要素提炼
// 输入：会议文字稿
// 输出：结构化 JSON（议题、决议、待办、待跟进）
// ---------------------------------------------------------------------------
export async function extractKeyPoints(text) {
  // 系统提示词：告诉模型它的角色和输出格式要求
  const systemPrompt = `你是一个专业的会议纪要整理助手。请你从用户提供的会议原始记录中，准确抽取以下四类信息：
1. 议题（topics）：这次会议讨论了哪些主题
2. 决议（decisions）：最后达成了哪些决定
3. 待办（todos）：谁负责做什么、截止时间是哪天
4. 待跟进（followups）：提到但未明确结论或负责人的事项

要求：
- 严格基于原文，不要编造原文没有的信息
- 待办必须尽量提取"负责人""事项""截止时间"三个要素，不知道的填"待定"
- 只输出一个 JSON 对象，不要输出任何解释文字、不要用 markdown 代码块包裹
- JSON 格式如下：
{"topics":["议题1","议题2"],"decisions":["决议1"],"todos":[{"owner":"张三","task":"做什么","deadline":"周三前"}],"followups":["待跟进事项"]}`

  const raw = await chat([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: `以下是会议原始记录，请整理：\n\n${text}` },
  ])

  // 模型有时会用 ```json ... ``` 包裹，这里做兼容清理
  let cleaned = raw.trim()
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')

  try {
    const parsed = JSON.parse(cleaned)
    return {
      topics: parsed.topics || [],
      decisions: parsed.decisions || [],
      todos: parsed.todos || [],
      followups: parsed.followups || [],
    }
  } catch {
    // 万一模型没按格式输出，把原文包进去，保证程序不崩
    return {
      topics: [],
      decisions: [],
      todos: [],
      followups: [],
      rawFallback: cleaned,
    }
  }
}

// ---------------------------------------------------------------------------
// 功能 3 · 纪要生成
// 输入：结构化要素（extractKeyPoints 的输出）
// 输出：一份规范的 Markdown 会议纪要
// ---------------------------------------------------------------------------
export function generateMinutes(points, title = '会议纪要') {
  const lines = []

  // 标题 + 生成时间
  lines.push(`# ${title}`)
  lines.push('')
  lines.push(`> 生成时间：${new Date().toLocaleString('zh-CN')}`)
  lines.push('')

  // 一、议题
  lines.push('## 一、议题')
  lines.push('')
  if (points.topics?.length) {
    points.topics.forEach((t, i) => lines.push(`${i + 1}. ${t}`))
  } else {
    lines.push('（无）')
  }
  lines.push('')

  // 二、决议
  lines.push('## 二、决议')
  lines.push('')
  if (points.decisions?.length) {
    points.decisions.forEach(d => lines.push(`- ${d}`))
  } else {
    lines.push('（无）')
  }
  lines.push('')

  // 三、待办清单（表格形式，最直观）
  lines.push('## 三、待办清单')
  lines.push('')
  if (points.todos?.length) {
    lines.push('| 负责人 | 事项 | 截止时间 |')
    lines.push('|--------|------|----------|')
    points.todos.forEach(t => {
      lines.push(`| ${t.owner || '待定'} | ${t.task || ''} | ${t.deadline || '待定'} |`)
    })
  } else {
    lines.push('（无）')
  }
  lines.push('')

  // 四、待跟进
  lines.push('## 四、待跟进')
  lines.push('')
  if (points.followups?.length) {
    points.followups.forEach(f => lines.push(`- ${f}`))
  } else {
    lines.push('（无）')
  }
  lines.push('')

  // 如果有兜底原文，附在最后便于人工核对
  if (points.rawFallback) {
    lines.push('## 附：原始提炼结果（格式异常，供人工核对）')
    lines.push('')
    lines.push(points.rawFallback)
    lines.push('')
  }

  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// 功能 4 · 存档文件
// 输入：纪要内容 + 文件名（可选）
// 输出：保存后的完整路径
// 保存到"仓库根/会议纪要/"，同样用 ROOT 动态定位，换台电脑也不影响。
// ---------------------------------------------------------------------------
export function saveMinutes(content, filename) {
  const workspace = join(ROOT, '会议纪要')   // 动态拼出"仓库根/会议纪要"
  mkdirSync(workspace, { recursive: true })

  // 没给文件名就用一个带时间戳的默认名
  let name = filename || `会议纪要_${new Date().toISOString().slice(0, 10)}`
  // 清理文件名里的非法字符，自动补 .md 后缀
  name = name.replace(/[\\/:*?"<>|]/g, '_')
  if (!extname(name)) name += '.md'

  const fullPath = join(workspace, name)
  writeFileSync(fullPath, content, 'utf8')
  return fullPath
}
