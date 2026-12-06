# 更新日志 / Changelog

本文件记录 Pagehand 的重要变更。
All notable changes to Pagehand are documented in this file.

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/)。
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### 新增 / Added

- 设置页改为整页分区：通用、模型、隐私与安全、高级、关于。站点授权可以逐条撤销；可以设置打开侧边栏时默认展示上次会话、新对话或历史列表；可以清除本机会话数据或恢复默认偏好。所有设置立即生效，不需要点保存。

- Rebuilt settings as a full page with sections for general, model, privacy, advanced and about. Site grants can be revoked one by one; the panel can open on the last session, a new chat or history; local session data can be cleared or preferences reset. Changes apply immediately without a save step.

- 新增 `tab` 标签页工具：支持默认后台打开、切换和刷新网页标签页；普通浏览器操作不额外确认，高风险动作仍每次确认。

- Added the `tab` tool for opening tabs in the background by default, switching tabs, and reloading pages. Routine browser actions do not require extra confirmation; high-risk actions still require confirmation each time.
