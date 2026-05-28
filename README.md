# TsinghuaELT-Bot

清华社英语在线 (www.tsinghuaelt.com) 自动答题 Tampermonkey 油猴脚本。

> **仅供学习交流使用，请勿用于实际考试或作业。**

## 功能特性

- **一键自动答题** — 检测题型后自动完成整个流程
- **自动连答模式** — 完成一题后自动跳转下一题，循环作答
- **30 秒超时保护** — 卡住超过 30 秒自动跳过，防止卡死
- **支持 7 种题型**：
  - 填空题
  - 问答题
  - 判断题 (T/F)
  - 单选题
  - 多选题
  - 拖拽匹配题
  - 开放题 (Answers will vary.)

## 安装

1. 安装浏览器扩展 [Tampermonkey](https://www.tampermonkey.net/)
2. 点击 Tampermonkey 图标 → 添加新脚本
3. 将 `tsinghuaelt-auto-answer.user.js` 的内容粘贴进去
4. Ctrl+S 保存

## 使用

访问 www.tsinghuaelt.com 的练习页面，右下角会出现控制面板：

| 按钮 | 功能 |
|------|------|
| 一键答题 | 当前题自动完成 |
| 自动连答 | 连续自动答题，跳过卡死题 |
| 停止连答 | 终止自动模式 |
| 下一题 | 手动跳转下一题 |

## 工作原理

**填空题 / 问答题：**
1. 填入临时数据 → 提交触发答案显示
2. 提取正确答案 → Retry → 填入正确答案 → 提交

**判断题 / 单选题 / 多选题：**
1. 选择临时选项 → 提交
2. 提取正确答案 → Retry → 选择正确选项 → 提交

**拖拽匹配题：**
1. 随机拖拽选项到放置区 → 提交
2. 提取正确答案 → Retry
3. 通过 XMLHttpRequest 拦截器替换请求体中的 choiceId → 提交

**开放题：**
- 检测到 "Answers will vary." 时跳过重填，直接提交

## API 签名机制

平台 API 请求需要 `sign` 请求头：

```
sign = MD5(serverTime + clientTime + paramKeys + userId)
```

详见 `gen_sign.py` 和 `tsinghuaelt_sign.py`。

## 版本历史

- **v9.5** — 新增自动连答模式 + 30 秒超时保护
- **v9.4** — 支持拖拽匹配题 + XMLHttpRequest 拦截
- **v9.0** — 支持判断题、单选题、多选题
- **v8.0** — 支持填空题、问答题

## License

MIT
