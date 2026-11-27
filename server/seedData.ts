import type { StoreData } from '../src/types.ts';

function daysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

export const INITIAL_STORE_DATA: StoreData = {
  items: [
    {
      id: 'item-xhs-fastgpt-01',
      platform: 'xiaohongshu',
      title: 'FastGPT 本地部署+知识库向量库报错排错 远程一对一搞定',
      sellerName: '老周AI部署工坊',
      category: 'FastGPT',
      sourceUrl: 'https://www.xiaohongshu.com/explore/sample-fastgpt-01',
      currentPrice: 68,
      originalPrice: 99,
      salesSignal: '214收藏 · 63次私信咨询',
      serviceTiers: [
        { name: '单次报错排查（连不上向量库/502）', price: 48, scope: 'ToDesk远程定位并修复单一报错，30分钟内' },
        { name: '完整本地部署+OneAPI接入', price: 68, scope: 'Docker Compose全套拉起+Mongo/PGVector配置+跑通对话' },
        { name: '企业私有化调优+HTTPS域名反代', price: 148, scope: '云服务器生产部署+Nginx证书+备份脚本' },
      ],
      description: `照着B站教程一步步敲命令，结果 Docker 容器一直 Restarting？FastGPT 打开白屏、MongoDB 副本集报错、PGVector 向量库死活连不上？

别再截图问 AI 来回折腾两小时了！
本人全栈运维工程师，累计远程解决 300+ 台 Win / Mac / Linux 环境问题，专注「最后一公里排错」：

【可解决高频问题】
1. Windows WSL2 网络代理不通、Docker 拉镜像超时失败
2. FastGPT + OneAPI 联动报错、Embedding 模型维度不匹配
3. 知识库上传文档卡死、向量检索无结果、502 Bad Gateway
4. 本地 Ollama 模型接入 FastGPT 显存溢出（OOM）调优

【服务流程与保障】
- 使用 ToDesk / 向日葵全程可见远程操作，不碰私人文件
- 拍前先发报错截图评估，确认能修再下单
- 核心承诺：问题不解决全额退款，交付后附带 1 份排错操作备忘录
- 支持 Win10/11、macOS Apple Silicon、Ubuntu/CentOS 服务器`,
      priceHistory: [
        { id: 'ph-101', price: 99, recordedAt: daysAgo(28), note: '初始上架价', source: 'seed' },
        { id: 'ph-102', price: 89, recordedAt: daysAgo(21), note: '周末小幅调价', source: 'seed' },
        { id: 'ph-103', price: 89, recordedAt: daysAgo(14), note: '价格稳定', source: 'seed' },
        { id: 'ph-104', price: 78, recordedAt: daysAgo(7), note: '同行卷价跟降', source: 'seed' },
        { id: 'ph-105', price: 68, recordedAt: daysAgo(1), note: '笔记引流特惠档', source: 'seed' },
      ],
      alertConfig: {
        enabled: true,
        targetPrice: 70,
        dropPercentThreshold: 12,
      },
      copyBreakdown: {
        painHooks: [
          '精准击中「照着教程敲命令却跑不起来」的挫败感，直接点名 Restarting、白屏、向量库连不上',
          '用「省下截图问 AI 折腾两小时」锚定时间价值，弱化纯技术劳务感',
        ],
        deliveryGuarantees: [
          'ToDesk/向日葵全程可见操作，消除远程隐私顾虑',
          '明确「先发截图评估再下单」和「不解决全额退款」降低决策门槛',
          '附赠排错操作备忘录，提升交付获得感',
        ],
        antiDisputeClauses: [
          '将单次排错限定在 30 分钟内单一故障，避免无限延伸需求',
          '先发报错截图评估，提前过滤硬件不支持或网络硬性限制单',
        ],
        conversionTriggers: [
          '三档 SKU 阶梯把 68 元设为中间主推项，形成锚定对比',
          '强调 300+ 台多系统实操背书',
        ],
        differentiationGap:
          '该竞品未说明「后续升级/重启后复发是否免费看一次」以及未覆盖最新 AI 编程环境联动排错；你可以主打「7天内同报错免费复查 + 显存/网络代理根治清单」形成差异化。',
        analyzedAt: daysAgo(1),
      },
      createdAt: daysAgo(28),
      updatedAt: daysAgo(1),
    },
    {
      id: 'item-xy-ollama-02',
      platform: 'xianyu',
      title: 'Ollama本地大模型部署 DeepSeek/Qwen显存溢出 显卡不调用远程修复',
      sellerName: '极客阿凯远程修电脑',
      category: 'Ollama本地大模型',
      sourceUrl: 'https://www.goofish.com/item?id=sample-ollama-02',
      currentPrice: 55,
      originalPrice: 80,
      salesSignal: '389人想要 · 近期成交 27 笔',
      serviceTiers: [
        { name: 'GPU不生效/显存溢出救急', price: 55, scope: '排查CUDA驱动/量化版本选择/OpenWebUI连接修复' },
        { name: '全套本地大模型+知识库桌面端', price: 88, scope: 'Ollama + Cherry Studio / AnythingLLM 完整配置与模型下载加速' },
      ],
      description: `自己装 Ollama 跑 DeepSeek / Qwen2.5 遇到这些问题直接找我：
- 明明有 4060/4070 显卡，运行却全吃 CPU 卡成 PPT？
- 模型加载报 CUDA out of memory 显存溢出直接崩？
- 下载模型速度只有几十 KB，动不动断流失败？
- Open WebUI / Cherry Studio 死活连不上本地 11434 端口？

【收费透明 · 先看后拍】
基础排错 55 元/次，全套安装+选对量化版本+对接客户端 88 元。
向日葵/ToDesk 远程 20-40 分钟搞定，不成功分文不收！

【拍前须知】
请先发我你的电脑配置截图（显卡型号+内存大小）和报错界面，帮您判断是否带得动对应参数模型，避免白花钱。`,
      priceHistory: [
        { id: 'ph-201', price: 80, recordedAt: daysAgo(26), note: '常规标价', source: 'seed' },
        { id: 'ph-202', price: 69, recordedAt: daysAgo(18), note: '调低引流SKU门槛', source: 'seed' },
        { id: 'ph-203', price: 65, recordedAt: daysAgo(10), note: '闲鱼擦亮调价', source: 'seed' },
        { id: 'ph-204', price: 55, recordedAt: daysAgo(2), note: '拆分出55元纯排错档', source: 'seed' },
      ],
      alertConfig: {
        enabled: true,
        targetPrice: 50,
        dropPercentThreshold: 15,
      },
      copyBreakdown: {
        painHooks: [
          '四个反问直击本地大模型小白最痛的显卡不调用、爆显存、下载龟速与端口连不上',
          '直接点出 4060/4070 消费级显卡和 DeepSeek/Qwen 热门词，搜索流量精准',
        ],
        deliveryGuarantees: [
          '标明 20-40 分钟明确耗时预期',
          '拍前免费看配置评估是否带得动，显著降低差评和退款率',
        ],
        antiDisputeClauses: [
          '要求先发显卡+内存配置截图，提前挡掉 4G 核显硬跑 32B 模型的无效单',
        ],
        conversionTriggers: [
          '闲鱼风格极度简洁直给，首屏即见价格与核心承诺「不成功分文不收」',
        ],
        differentiationGap:
          '未提供「模型迁移到非C盘（解决C盘爆红）」和「局域网手机访问配置」等高感知增值项，你可将此打包进 89 元进阶档提高客单价。',
        analyzedAt: daysAgo(2),
      },
      createdAt: daysAgo(26),
      updatedAt: daysAgo(2),
    },
    {
      id: 'item-xy-dify-03',
      platform: 'xianyu',
      title: 'Dify 1.x 本地Docker部署 升级报错 插件装不上 远程协助代装',
      sellerName: '云原生老陈',
      category: 'Dify',
      sourceUrl: 'https://www.goofish.com/item?id=sample-dify-03',
      currentPrice: 85,
      originalPrice: 120,
      salesSignal: '142人想要 · 好评率 100%',
      serviceTiers: [
        { name: 'Dify报错排错（插件/Nginx/数据库迁移）', price: 60, scope: '针对已有环境修复启动失败、插件市场超时、500报错' },
        { name: 'Dify 全新部署 + 本地模型对接', price: 85, scope: '含Docker镜像加速源配置、.env参数调优、跑通工作流' },
        { name: 'Dify 私有服务器生产部署+版本无损升级', price: 160, scope: '数据库备份迁移+旧工作流无损升级到新版' },
      ],
      description: `Dify 升级 1.x 后插件市场装不上？docker compose up 一堆报错起不来？端口冲突、sandbox 沙箱无法执行代码？

专注 Dify / n8n / Coze 开源工作流环境排错与部署：
1. Docker Desktop 启动卡死、Hyper-V / WSL2 内核报错一键修复
2. 国内环境拉取镜像失败、插件依赖 pip 安装超时彻底解决
3. 接入 DeepSeek API / 硅基流动 / 本地 Ollama 模型
4. 解决知识库分段报错、Sandbox 权限与网络隔离问题

服务说明：
- 仅收一次费：纯排错 60 元，全新部署 85 元，版本升级数据迁移 160 元
- 全程可录屏，顺带讲清楚关键配置文件位置，方便您日后自己改参数
- 非工作时间（晚 8 点-12 点）及周末均可约，急单请先私信确认在线状态`,
      priceHistory: [
        { id: 'ph-301', price: 120, recordedAt: daysAgo(30), note: '早期高客单定价', source: 'seed' },
        { id: 'ph-302', price: 98, recordedAt: daysAgo(19), note: '调整至百元内', source: 'seed' },
        { id: 'ph-303', price: 88, recordedAt: daysAgo(9), note: '小降测试转化', source: 'seed' },
        { id: 'ph-304', price: 85, recordedAt: daysAgo(3), note: '当前主力价', source: 'seed' },
      ],
      alertConfig: {
        enabled: true,
        targetPrice: 75,
        dropPercentThreshold: 15,
      },
      copyBreakdown: {
        painHooks: [
          '紧跟 Dify 1.x 插件市场装不上与 Sandbox 报错的最新版本痛点，搜索意图极强',
        ],
        deliveryGuarantees: [
          '允许录屏并讲解配置文件位置，建立专业信任感',
          '明确晚间 8-12 点与周末可约，精准匹配上班族折腾时间',
        ],
        antiDisputeClauses: [
          '清晰拆开「纯排错」「全新部署」「无损升级迁移」三档边界，防止升级单按基础价拍',
        ],
        conversionTriggers: [
          '从 120 元稳步回落至 85 元，落在 50-100 元高成交舒适区',
        ],
        differentiationGap:
          '该卖家未强调响应速度承诺（如 10 分钟内接单响应），在闲鱼急单场景下「即时响应 + 15 分钟初诊」是非常强的转化杠杆。',
        analyzedAt: daysAgo(3),
      },
      createdAt: daysAgo(30),
      updatedAt: daysAgo(3),
    },
    {
      id: 'item-xhs-docker-04',
      platform: 'xiaohongshu',
      title: 'Windows/Mac Docker起不来 WSL2报错 镜像拉不动 30分钟远程救场',
      sellerName: '运维救火队小宇',
      category: 'Docker排错',
      sourceUrl: 'https://www.xiaohongshu.com/explore/sample-docker-04',
      currentPrice: 49,
      originalPrice: 69,
      salesSignal: '468点赞 · 312收藏',
      serviceTiers: [
        { name: 'Docker 单项故障救场', price: 49, scope: '解决WSL2更新失败、镜像超时、容器反复重启、端口占用' },
        { name: 'Docker + 任意开源项目跑通', price: 79, scope: '修好底层Docker并帮你把GitHub项目完整跑通' },
      ],
      description: `是不是每次想玩个开源 AI 项目，第一步就被 Docker 劝退？
- Docker Desktop 一直转圈 Docker Engine stopped
- 报错 WslRegisterDistribution failed / 虚拟化未开启
- pull 镜像卡在 0% 或报错 connection reset by peer
- 明明开了梯子，容器里面还是连不上外网！

别重装系统了！也别问 AI 越改越乱！
49 元一次，30 分钟远程把你的 Docker 底层环境、代理穿透、镜像源彻底理顺，以后装任何 AI 项目都不再卡壳。

适合人群：产品经理、设计师、在校生、刚接触开源项目的自学者。
交付方式：向日葵/ToDesk 远程，修不好分文不取！`,
      priceHistory: [
        { id: 'ph-401', price: 69, recordedAt: daysAgo(24), note: '首月原价', source: 'seed' },
        { id: 'ph-402', price: 59, recordedAt: daysAgo(15), note: '笔记爆文期间促销', source: 'seed' },
        { id: 'ph-403', price: 49, recordedAt: daysAgo(4), note: '降到49元冲单量', source: 'seed' },
      ],
      alertConfig: {
        enabled: true,
        targetPrice: 50,
        dropPercentThreshold: 15,
      },
      copyBreakdown: {
        painHooks: [
          '把「明明开了梯子，容器里面连不上外网」这一极度高频的隐性卡点写出来，共鸣极强',
          '「别重装系统、别问 AI 越改越乱」精准戳中小白心理状态',
        ],
        deliveryGuarantees: [
          '承诺一次性把底层代理与镜像源理顺，赋予「一劳永逸」的高价值感',
        ],
        antiDisputeClauses: [
          '精准圈定目标人群（PM/设计师/学生），暗含仅处理个人桌面环境而非复杂企业集群',
        ],
        conversionTriggers: [
          '49 元心理低价锚点 + 79 元顺带跑通 GitHub 项目，天然形成二次升单',
        ],
        differentiationGap:
          '49 元价格战较卷，可作为引流基础档，但必须配套高毛利「AI项目联调/排错包（88-99元）」拉升整体单价。',
        analyzedAt: daysAgo(4),
      },
      createdAt: daysAgo(24),
      updatedAt: daysAgo(4),
    },
    {
      id: 'item-xhs-coding-05',
      platform: 'xiaohongshu',
      title: 'Cursor / Claude Code / MCP 环境配置报错 Python Node 代理远程排错',
      sellerName: 'AI编程陪跑手记',
      category: 'AI编程环境',
      sourceUrl: 'https://www.xiaohongshu.com/explore/sample-coding-05',
      currentPrice: 92,
      originalPrice: 118,
      salesSignal: '176收藏 · 49条评论求联系',
      serviceTiers: [
        { name: '单一环境报错修复（Node/Python/MCP）', price: 68, scope: '修复命令行找不到、代理不生效、MCP服务器红灯连接失败' },
        { name: 'AI编程全家桶环境配置+跑通首个Demo', price: 92, scope: 'Git/Node/Python虚拟环境/MCP工具链一站配齐并跑通项目' },
      ],
      description: `想用 AI 编程工具自己做个小程序或网页，结果卡在环境配置第一步？
- 终端报错 command not found / npm ERR! / pip 超时
- 配置 MCP Server 一直显示红点连不上
- GitHub 拉代码失败、终端走不了代理、Python 多版本打架
- AI 生成了一堆代码，但你本地就是 npm run dev 跑不起来

专为零基础/非科班 Vibe Coding 玩家设计的远程排错服务：
1. 帮你理顺 Mac / Windows 终端代理与环境变量
2. 解决 Node.js / Python / uv / conda / Git 版本冲突
3. 排查 MCP 工具配置与 API Key 环境变量加载问题
4. 现场把你的项目跑起来看到页面再结束！

价格：单项排错 68 元，全套环境配置+跑通项目 92 元。不成功不收费。`,
      priceHistory: [
        { id: 'ph-501', price: 118, recordedAt: daysAgo(22), note: '新品上架', source: 'seed' },
        { id: 'ph-502', price: 99, recordedAt: daysAgo(12), note: '调入百元心理线', source: 'seed' },
        { id: 'ph-503', price: 92, recordedAt: daysAgo(5), note: '维持高客单微调', source: 'seed' },
      ],
      alertConfig: {
        enabled: true,
        targetPrice: 80,
        dropPercentThreshold: 15,
      },
      copyBreakdown: {
        painHooks: [
          '紧扣「Vibe Coding 玩家看到代码却 npm run dev 跑不起来」的新兴增量痛点',
          '具体列出 MCP 红点、终端不走代理、Python 版本打架等细节词',
        ],
        deliveryGuarantees: [
          '「现场看到页面跑起来再结束」——极具画面感的验收标准',
        ],
        antiDisputeClauses: [
          '区分了「修环境」与「写业务代码」，避免客户要求顺手开发整套功能',
        ],
        conversionTriggers: [
          '面向非科班人群定价可达 92 元，利润空间明显优于纯 Docker 排错',
        ],
        differentiationGap:
          '可把「防踩坑环境变量速查卡」作为交付附赠品，并明确不代改复杂业务逻辑的边界声明。',
        analyzedAt: daysAgo(5),
      },
      createdAt: daysAgo(22),
      updatedAt: daysAgo(5),
    },
  ],
  alerts: [
    {
      id: 'alert-seed-01',
      itemId: 'item-xhs-fastgpt-01',
      itemTitle: 'FastGPT 本地部署+知识库向量库报错排错 远程一对一搞定',
      platform: 'xiaohongshu',
      previousPrice: 78,
      newPrice: 68,
      targetPrice: 70,
      dropPercent: 12.8,
      reason: '最新报价 ¥68 已跌破目标提醒价 ¥70（单次降幅 12.8%）',
      triggeredAt: daysAgo(1),
      read: false,
    },
    {
      id: 'alert-seed-02',
      itemId: 'item-xhs-docker-04',
      itemTitle: 'Windows/Mac Docker起不来 WSL2报错 镜像拉不动 30分钟远程救场',
      platform: 'xiaohongshu',
      previousPrice: 59,
      newPrice: 49,
      targetPrice: 50,
      dropPercent: 16.9,
      reason: '最新报价 ¥49 已跌破目标提醒价 ¥50（单次降幅 16.9%）',
      triggeredAt: daysAgo(4),
      read: false,
    },
  ],
  drafts: [
    {
      id: 'draft-seed-01',
      platform: 'xianyu',
      titleOptions: [
        'FastGPT/Dify/Ollama本地部署排错 远程协助解决Docker报错 显存溢出',
        'AI开源项目装不上？远程代部署排错 30分钟搞定 不成功不收费',
        '最后一公里排错｜Docker起不来 向量库连不上 本地大模型远程配置',
      ],
      selectedTitle: 'FastGPT/Dify/Ollama本地部署排错 远程协助解决Docker报错 显存溢出',
      description: `照着教程一步步操作，却卡在最后一步跑不起来？截图问 AI 来回折腾两小时还是报错？

专治 AI 本地部署「最后一公里」疑难杂症，替你省下两小时试错时间：
1. Docker / WSL2 报错：容器反复重启、拉取镜像超时、容器内无法走代理
2. FastGPT / Dify 排错：向量库连不上、插件装不上、502白屏、知识库上传失败
3. Ollama 本地大模型：显卡不调用、CUDA 显存溢出（OOM）、模型下载卡死、对接桌面客户端
4. AI 编程环境：Cursor / Claude Code / MCP 红灯报错、Node/Python 环境变量冲突

【透明三档收费】
- 救急单项排错：¥50（30分钟内定位并解决 1 个卡点报错）
- 标准远程代部署：¥79（从零配齐底层环境并跑通目标 AI 项目）
- 深度联调+调优：¥119（多组件联调、显卡/显存优化、附赠复查保障）

【服务保障】
ToDesk / 向日葵全程屏幕可见，不碰私人文件；先发报错截图评估，确认能修再拍，装不好全额退款！`,
      preOrderNotice:
        '下单前请先私信发送：① 你的电脑系统（Win/Mac）及显卡内存配置；② 当前报错截图或想部署的项目名称。确认可行后拍下，仅处理环境部署与运行排错，不含二次代码功能开发。',
      autoReplyScript:
        '你好！在线可接单。麻烦直接发我一下你的【系统版本 + 报错截图】（或想装的项目名如 FastGPT / Dify / Ollama），我先免费帮你看一眼原因，确认能搞定再拍，装不好不收费。',
      tags: ['FastGPT部署', 'Dify排错', 'Ollama本地大模型', 'Docker报错修复', '远程协助'],
      tiers: [
        {
          id: 't-1',
          name: '救急单项排错',
          price: 50,
          duration: '约 20–30 分钟',
          scope: '针对单一报错（容器起不来、向量库连不上、代理超时、端口冲突）快速定位修复',
          guarantee: '修不好全额退款',
        },
        {
          id: 't-2',
          name: '标准远程代部署',
          price: 79,
          duration: '约 40–60 分钟',
          scope: 'FastGPT / Dify / Ollama / AI编程工具从零部署并跑通核心功能，含镜像源与代理理顺',
          guarantee: '交付验收跑通 + 附操作备忘录',
        },
        {
          id: 't-3',
          name: '深度联调与调优',
          price: 119,
          duration: '约 60–90 分钟',
          scope: '多工具联动（如 Ollama+FastGPT/Dify 向量库）、显存溢出调优、服务器部署与7天同问题免费复查',
          guarantee: '7天内同报错免费复查一次',
        },
      ],
      referencedItemIds: ['item-xhs-fastgpt-01', 'item-xy-ollama-02', 'item-xy-dify-03'],
      updatedAt: daysAgo(1),
    },
  ],
};
