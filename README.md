# 栖光 · 四合一私密 AI 角色扮演（RP）工作台

个人私有化、暖光私密读物风（Warm Editorial / Intimate Light）AI 角色扮演工作台，面向 Fedora Linux + RTX 3060 (6GB VRAM) 24/7 单机工作站与手机 PWA 跨端体验设计。

## 当前进度：Milestone 1 ~ 4 全部交付并已支持 Fedora 24/7 生产部署

- ✅ **后端骨架与 SQLite WAL 异步数据库**：Python 3.11+ / FastAPI 单进程异步引擎 + SQLAlchemy 2.0 + 12 张完整核心表 + Alembic 迁移 + 单端口 SPA/PWA 托管。
- ✅ **严格网络分流隔离**：外部付费 API（NanoGPT / Runware / Groq / OpenRouter）强制经 `OUTBOUND_PROXY_URL=http://127.0.0.1:7897` 出站；本地推理与 `edge-tts` 强制 `trust_env=False` 直连。
- ✅ **酒馆 V2 / V3 角色卡无损兼容 & 绿/蓝灯世界书引擎**：PNG `ccv3`/`chara` 双区块无损导入导出、多开场白转 Swipes、绿灯常驻（Zone 1 锁缓存）+ 蓝灯正则/次级逻辑/递归扫描与触发模拟器。
- ✅ **IndexTTS-2.5 6GB 显存极限加固 & 双引擎流式语音**：独立隔离 `.venv` 子进程、`PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`、强制离线防探测与禁 `hf-xet`、`use_bf16=True` + `use_qwen_emo=False`、25–35 字硬切短句防 BigVGAN OOM、`<status>.mood` 自动映射 8 维情绪向量、按句 SSE 流式播放（首句 3–4s 出声）与直连 `edge-tts` 无缝降级。
- ✅ **Runware Civitai+LoRA 画室 & NanoGPT Spicy 图生视频状态机**：NanoGPT 轻量模型画词润色、多 LoRA 独立滑块、`wan-22-spicy` / `ltx-2.3-spicy` 持久化异步轮询、重启崩溃恢复与全站媒体画廊 + 全屏灯箱。
- ✅ **移动端体验、PWA 与 Fedora 24/7 运维（M4）**：左边缘触摸手势抽屉、移动端底部 Bottom Sheet、`vite-plugin-pwa` 离线外壳与暖光图标、`deploy/rp-workbench.service` 用户级常驻守护及 `deploy/backup.sh` SQLite 在线热备脚本。

## 快速启动

### 1. 配置环境变量
```bash
cp .env.example .env
# 编辑 .env 填入 NANOGPT_API_KEY（不填也可使用内置「本地体验模拟」模型体验完整流程）
# 若需远程手机访问保护，设置 APP_PIN=你的数字密码
```

### 2. 启动后端（单进程异步模式）
```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
alembic upgrade head
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --reload
```

### 3. 启动前端开发服务器
```bash
cd frontend
npm install
npm run dev
```
访问 `http://localhost:5173` 即可进入工作台。

## 后续迭代计划
- **Milestone 2**：酒馆 V2/V3 `.png` (`ccv3`/`chara` tEXt 块) & `.json` 无损角色卡导入/导出、内嵌世界书与绿灯常驻/蓝灯关键词正则世界书完整引擎。
- **Milestone 3**：`IndexTTS-2.5` 独立懒加载子进程（BF16 适配 6GB 显存 + 闲置彻底释放）与直连 `edge-tts` 双引擎语音、Runware Civitai+LoRA 生图画室（NanoGPT 轻量画词润色）与 NanoGPT Spicy 图生视频状态机。
- **Milestone 4**：移动端手势抽屉与 Bottom Sheet 精修、PWA 安装支持、全站媒体画廊与 Fedora `systemd` + Tailscale HTTPS 部署脚本。
