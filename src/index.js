// 智会简 · 会议纪要助手插件（正式版 v2）
// 主入口：只负责把 core.js 里的四个功能注册成模型可调用的工具。
//
// v2 修复说明（联调发现的坑）：
//   模型调用工具时，"可选参数"经常被填成 null 或非字符串，导致 dsh 参数校验失败。
//   修复办法：把所有可选参数（title / filename）删掉，每个工具只保留一个必填 string 参数。
//   标题、文件名改由插件内部自动生成 —— 接口越简单，模型越不容易传错。
//
// 四个工具：
//   1. transcribe_meeting_audio —— 录音转文字（转码+切片+ASR）
//   2. extract_meeting_points   —— 提炼议题/决议/待办
//   3. generate_minutes         —— 生成 Markdown 纪要
//   4. save_meeting_minutes     —— 存档成文件

import {
  transcribeAudio,
  extractKeyPoints,
  generateMinutes,
  saveMinutes,
} from './core.js'

// 插件唯一标识
export const name = 'meeting-notes'

// 声明依赖 tools 服务（工具注册中心）
export const inject = ['tools']

// 把对象序列化成给模型看的可读文本（用于结构化结果的渲染）
function renderJson(value) {
  return JSON.stringify(value, null, 2)
}

// 插件入口
export function apply(ctx) {
  console.log('[meeting-notes] 智会简插件加载成功（v2 防呆版）')

  // ===== 工具 1：语音转写 =====
  ctx.tools.register({
    name: 'transcribe_meeting_audio',
    description:
      '把会议录音文件转成文字。支持 mp3/m4a/wav 等常见格式，自动转码、自动切片、逐段识别后拼接成完整文字稿。当用户提供录音文件路径并要求转文字、整理纪要时使用。这是处理录音的第一步。',
    parameters: {
      audioPath: {
        type: 'string',
        description: '录音文件的完整路径，例如 C:/Users/xxx/会议录音.m4a',
      },
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value) }]
      },
    },
    timeoutMs: 10 * 60 * 1000, // 长录音可能要几分钟，给 10 分钟超时
    async execute({ audioPath }) {
      try {
        const result = await transcribeAudio(audioPath)
        return (
          `语音转写完成，共 ${result.segments} 段、${result.charCount} 字。\n\n` +
          `【文字稿】\n${result.text}`
        )
      } catch (err) {
        return `语音转写失败：${err.message}`
      }
    },
  })

  // ===== 工具 2：要素提炼 =====
  ctx.tools.register({
    name: 'extract_meeting_points',
    description:
      '从会议文字记录中提炼四类关键信息：议题、决议、待办（含负责人和截止时间）、待跟进事项。当用户已经拿到会议文字稿（手打的或录音转出来的）并要求整理重点、提取待办时使用。',
    parameters: {
      text: {
        type: 'string',
        description: '会议的文字记录内容',
      },
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value) }]
      },
    },
    timeoutMs: 120000,
    async execute({ text }) {
      try {
        const points = await extractKeyPoints(text)
        return `要素提炼完成：\n\n${renderJson(points)}`
      } catch (err) {
        return `要素提炼失败：${err.message}`
      }
    },
  })

  // ===== 工具 3：纪要生成 =====
  ctx.tools.register({
    name: 'generate_minutes',
    description:
      '把提炼好的会议要素排版成一份规范的 Markdown 会议纪要。通常在 extract_meeting_points 之后使用。只需要一个参数：上一步提炼出的要素 JSON 字符串。',
    parameters: {
      pointsJson: {
        type: 'string',
        description:
          '从 extract_meeting_points 得到的要素 JSON 字符串。注意：必须是 JSON 格式的字符串，包含 topics/decisions/todos/followups 四个字段，不要传对象、不要传 null。',
      },
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value) }]
      },
    },
    async execute({ pointsJson }) {
      try {
        // 容错：万一模型传的是对象而非字符串，也接住（正常应传字符串）
        const points = typeof pointsJson === 'string' ? JSON.parse(pointsJson) : pointsJson
        const md = generateMinutes(points || {})
        return md
      } catch (err) {
        return `纪要生成失败：JSON 解析错误 —— ${err.message}`
      }
    },
  })

  // ===== 工具 4：存档文件 =====
  ctx.tools.register({
    name: 'save_meeting_minutes',
    description:
      '把会议纪要内容保存成文件，写入工作区的"会议纪要"文件夹，文件名按日期自动生成。当用户要求保存、存档、导出纪要时使用。',
    parameters: {
      content: {
        type: 'string',
        description: '要保存的纪要正文内容（Markdown 格式），通常是上一步 generate_minutes 的输出',
      },
    },
    output: {
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: String(value) }]
      },
    },
    async execute({ content }) {
      try {
        const path = saveMinutes(content)
        return `纪要已保存到：${path}`
      } catch (err) {
        return `存档失败：${err.message}`
      }
    },
  })

  console.log('[meeting-notes] 四个工具已全部注册：转写 / 提炼 / 生成 / 存档')
}
