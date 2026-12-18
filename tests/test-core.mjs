/**
 * 智会简 · 核心逻辑自测
 * 运行：node tests/test-core.mjs
 *
 * 测试不需要录音文件，也不写文件到磁盘（存档那步单独手动测）。
 * 需要 .env 里配好 Key（要素提炼会真实调用 DeepSeek）。
 */

import { extractKeyPoints, generateMinutes } from '../src/core.js'

const demoText = `今天下午开了 RBAC 项目周会。老王说登录模块下周要提测，让大家配合。
小李担心权限表设计有漏洞，怕越权。最后大家决定先补齐权限表的测试用例，
再推进登录模块提测。老王负责周三前出接口文档，小李负责补测试用例。
会上还提到要做压力测试，但这个暂时没定谁负责。`

console.log('=== 测试 1：要素提炼（调用 DeepSeek）===')
const points = await extractKeyPoints(demoText)
console.log(JSON.stringify(points, null, 2))

console.log('\n=== 测试 2：纪要生成 ===')
const md = generateMinutes(points)
console.log(md)

console.log('\n=== 断言检查 ===')
let ok = true
if (!Array.isArray(points.topics) || points.topics.length === 0) {
  console.log('FAIL: 议题提炼为空')
  ok = false
}
if (!md.includes('## 三、待办清单')) {
  console.log('FAIL: 纪要缺少待办清单')
  ok = false
}
if (ok) {
  console.log('PASS: 核心流程正常')
} else {
  process.exitCode = 1
}
