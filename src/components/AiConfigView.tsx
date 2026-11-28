import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  PlugZap,
  Trash2,
} from 'lucide-react';
import type { AiProviderConfigPublic, AiProviderTestResult } from '../types';
import { api, formatDateTime } from '../lib/api';

interface AiConfigViewProps {
  config: AiProviderConfigPublic | null;
  loading: boolean;
  onConfigChanged: (next: AiProviderConfigPublic) => void;
  onNotify: (message: string, tone?: 'neutral' | 'alert') => void;
}

interface ProviderPreset {
  id: string;
  label: string;
  providerName: string;
  baseUrl: string;
  model: string;
  visionNote: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    providerName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    visionNote: '支持截图识图与文本解析',
  },
  {
    id: 'dashscope',
    label: '通义千问 DashScope',
    providerName: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-vl-max',
    visionNote: 'qwen-vl-max / qwen-vl-plus 支持截图解析',
  },
  {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    providerName: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-VL-72B-Instruct',
    visionNote: 'Qwen2.5-VL 系列支持截图解析',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    providerName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    visionNote: '支持主流视觉与文本模型路由',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    providerName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    visionNote: '官方常用 deepseek-chat / deepseek-reasoner；上传截图时会自动先由内置视觉提字，再交由 DeepSeek 解析',
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容网关',
    providerName: '自定义网关',
    baseUrl: '',
    model: '',
    visionNote: '任意兼容 /v1/chat/completions 的 HTTPS 接口',
  },
];

export default function AiConfigView({
  config,
  loading,
  onConfigChanged,
  onNotify,
}: AiConfigViewProps) {
  const [enabled, setEnabled] = useState(false);
  const [providerName, setProviderName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearStoredKey, setClearStoredKey] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<AiProviderTestResult | null>(null);

  useEffect(() => {
    if (!config) return;
    setEnabled(config.enabled);
    setProviderName(config.providerName);
    setBaseUrl(config.baseUrl);
    setModel(config.model);
    setClearStoredKey(false);
  }, [config]);

  const applyPreset = (preset: ProviderPreset) => {
    setProviderName(preset.providerName);
    if (preset.baseUrl) setBaseUrl(preset.baseUrl);
    if (preset.model) setModel(preset.model);
    setError(null);
    setTestResult(null);
  };

  const hasEffectiveKey =
    Boolean(apiKeyInput.trim()) || (Boolean(config?.hasApiKey) && !clearStoredKey);

  const handleTest = async () => {
    setError(null);
    setTestResult(null);
    if (!baseUrl.trim()) {
      const msg = '请先填写第三方 AI 接口地址（HTTPS Base URL）后再测试连接。';
      setError(msg);
      onNotify(`错误提示：${msg}`);
      return;
    }
    if (!hasEffectiveKey) {
      const msg = '请先输入第三方 API Key（或保留已加密保存的密钥）后再测试连接。';
      setError(msg);
      onNotify(`错误提示：${msg}`);
      return;
    }

    setTesting(true);
    try {
      const res = await api.testAiConfig({
        providerName: providerName.trim() || '第三方 AI',
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKeyInput.trim() || undefined,
      });
      if (!res?.result) {
        throw new Error('服务端未返回有效的连接测试结果，请刷新重试。');
      }
      setTestResult(res.result);
      onNotify(
        `连接成功：${res.result.pingEndpoint || 'Ping'} 响应正常（耗时 ${res.result.latencyMs} ms）`,
        'alert'
      );
    } catch (err) {
      const msg = (err as Error).message || '无法连接到第三方 AI 接口，请检查地址与密钥。';
      setError(msg);
      onNotify(`错误提示：${msg}`);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (enabled) {
      if (!baseUrl.trim()) {
        setError('启用第三方 AI 前，请填写 HTTPS 接口地址（Base URL）。');
        return;
      }
      if (!model.trim()) {
        setError('启用第三方 AI 前，请填写模型名称。');
        return;
      }
      if (!hasEffectiveKey) {
        setError('启用第三方 AI 前，请填写有效的第三方 API Key。');
        return;
      }
    }

    setSaving(true);
    try {
      const res = await api.saveAiConfig({
        enabled,
        providerName: providerName.trim() || '第三方 AI',
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKeyInput.trim() || undefined,
        clearApiKey: clearStoredKey,
      });
      onConfigChanged(res.config);
      setApiKeyInput('');
      setShowKey(false);
      setClearStoredKey(false);
      setTestResult(null);
      onNotify(
        res.config.enabled
          ? `已保存并启用第三方 AI（${res.config.providerName || '自定义'} / ${res.config.model}）`
          : '已保存配置，当前使用系统内置默认 AI 引擎'
      );
    } catch (err) {
      setError((err as Error).message || '保存配置失败，请检查表单内容。');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAll = async () => {
    setDeleting(true);
    setError(null);
    try {
      const res = await api.deleteAiConfig();
      onConfigChanged(res.config);
      setEnabled(false);
      setProviderName('');
      setBaseUrl('');
      setModel('');
      setApiKeyInput('');
      setClearStoredKey(false);
      setTestResult(null);
      setConfirmReset(false);
      onNotify('已清空第三方 AI 配置与加密密钥，已切回默认引擎');
    } catch (err) {
      setError((err as Error).message || '清空配置失败');
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !config) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[#64748B]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        正在加载 AI 接入配置...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Status Strip (flat bordered, zero pills) */}
      <section className="rounded-md border border-[#E2E8F0] bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#64748B]">
              <span>当前生效解析引擎</span>
              <span aria-hidden="true">·</span>
              <span
                className={`font-semibold ${
                  config?.enabled ? 'text-[#16A34A]' : 'text-[#0F172A]'
                }`}
              >
                {config?.enabled
                  ? `已启用第三方 AI（${config.providerName || '自定义'} / ${config.model}）`
                  : '内置默认 AI 引擎'}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#475569]">
              启用第三方 AI 后，商品图文/截图解析入库、文案深度拆解、上架文案生成及降价辅助决策将全部通过你配置的接口执行；关闭开关即可随时切回内置引擎。
            </p>
          </div>
          {config?.updatedAt && (
            <div className="shrink-0 font-mono text-xs tabular-nums text-[#64748B]">
              上次更新：{formatDateTime(config.updatedAt)}
            </div>
          )}
        </div>
      </section>

      {/* Main Split Form & Guidance */}
      <form
        onSubmit={handleSave}
        className="grid grid-cols-1 divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0] bg-white lg:grid-cols-12 lg:divide-x lg:divide-y-0"
      >
        {/* Left 8 Cols: Provider Presets + Form Fields */}
        <div className="space-y-6 p-6 lg:col-span-8">
          {/* Enable Switch Row */}
          <div className="flex items-center justify-between gap-4 border-b border-[#E2E8F0] pb-5">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">启用第三方 AI 接入</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                兼容 OpenAI Chat Completions 标准协议（支持常见官方接口及合规中转服务）
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setEnabled((v) => !v)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                enabled ? 'bg-[#0F172A]' : 'bg-[#CBD5E1]'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Quick Presets */}
          <div>
            <div className="mb-2 text-xs font-semibold text-[#334155]">常用服务商快速填充</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PROVIDER_PRESETS.map((preset) => {
                const isMatched =
                  preset.baseUrl && baseUrl.trim().startsWith(preset.baseUrl);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`rounded-md border px-3 py-2 text-left transition-colors ${
                      isMatched
                        ? 'border-[#0F172A] bg-[#F8FAFC] text-[#0F172A]'
                        : 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="truncate text-xs font-medium">{preset.label}</div>
                    <div className="mt-0.5 truncate text-[11px] text-[#64748B]">
                      {preset.model || '手动填写地址与模型'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Fields */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ai-provider-name"
                className="block text-xs font-medium text-[#334155]"
              >
                服务商名称（便于识别）
              </label>
              <input
                id="ai-provider-name"
                type="text"
                value={providerName}
                onChange={(e) => setProviderName(e.target.value)}
                placeholder="例如：OpenAI / 通义千问 / 硅基流动"
                className="mt-1.5 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ai-model" className="block text-xs font-medium text-[#334155]">
                模型名称（Model ID）
              </label>
              <input
                id="ai-model"
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="例如：gpt-4o-mini / qwen-vl-max"
                className="mt-1.5 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-sm text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ai-base-url" className="block text-xs font-medium text-[#334155]">
              接口地址（HTTPS Base URL）
            </label>
            <input
              id="ai-base-url"
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
              className="mt-1.5 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-[#64748B]">
              仅支持公网 HTTPS 接口地址；服务端会自动拼接 <span className="font-mono">/chat/completions</span>。
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ai-api-key" className="block text-xs font-medium text-[#334155]">
                第三方 API Key（服务端加密存储）
              </label>
              {config?.hasApiKey && !clearStoredKey && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono text-[#16A34A]">
                    已加密保存：{config.apiKeyMasked}
                  </span>
                  <span className="text-[#CBD5E1]" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setClearStoredKey(true);
                      setApiKeyInput('');
                    }}
                    className="text-[#64748B] hover:text-[#DC2626]"
                  >
                    清除已存密钥
                  </button>
                </div>
              )}
              {clearStoredKey && (
                <div className="flex items-center gap-2 text-xs text-[#B45309]">
                  <span>保存时将清除已存密钥</span>
                  <button
                    type="button"
                    onClick={() => setClearStoredKey(false)}
                    className="underline hover:text-[#0F172A]"
                  >
                    撤销
                  </button>
                </div>
              )}
            </div>

            <div className="relative mt-1.5">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
              <input
                id="ai-api-key"
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => {
                  setApiKeyInput(e.target.value);
                  if (e.target.value.trim()) setClearStoredKey(false);
                }}
                autoComplete="new-password"
                placeholder={
                  config?.hasApiKey && !clearStoredKey
                    ? '留空则继续使用已加密保存的密钥，输入新密钥将覆盖原密钥'
                    : '请输入第三方服务商 API Key（例如 sk-...）'
                }
                className="w-full rounded-md border border-[#CBD5E1] bg-white py-2 pl-9 pr-10 font-mono text-sm text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#64748B] hover:text-[#0F172A]"
                aria-label={showKey ? '隐藏密钥' : '显示密钥'}
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Action Row */}
          <div className="space-y-3 border-t border-[#E2E8F0] pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {saving ? '加密保存中...' : '保存配置'}
                </button>

                <button
                  type="button"
                  disabled={testing}
                  onClick={handleTest}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
                  ) : (
                    <PlugZap className="h-3.5 w-3.5 text-[#2563EB]" />
                  )}
                  {testing ? '连接测试中...' : '测试连接'}
                </button>
              </div>

              {(config?.hasApiKey || config?.baseUrl) && (
                <div>
                  {confirmReset ? (
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={handleDeleteAll}
                        className="font-medium text-[#DC2626] hover:underline disabled:opacity-50 whitespace-nowrap"
                      >
                        {deleting ? '清空中...' : '确认清空全部配置'}
                      </button>
                      <span className="text-[#CBD5E1]" aria-hidden="true">
                        /
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] hover:text-[#DC2626] whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      清空配置与密钥
                    </button>
                  )}
                </div>
              )}
            </div>

            {testing && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-xs text-[#475569]"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
                <span>
                  正在向 <span className="font-mono text-[#0F172A]">{baseUrl.trim()}</span> 发送轻量级 ping 请求，验证地址与密钥有效性...
                </span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-semibold">错误提示</div>
                  <div className="mt-0.5 leading-relaxed">{error}</div>
                </div>
              </div>
            )}

            {testResult && (
              <div
                role="status"
                className="space-y-1.5 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs text-[#15803D]"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    连接成功
                    {testResult.pingEndpoint && (
                      <span className="font-mono text-[11px] font-normal text-[#166534]">
                        · {testResult.pingEndpoint} (HTTP {testResult.httpStatus || 200})
                      </span>
                    )}
                  </span>
                  <span className="font-mono tabular-nums">耗时 {testResult.latencyMs} ms</span>
                </div>
                {testResult.replyPreview && (
                  <div className="text-[#166534]">{testResult.replyPreview}</div>
                )}
                {testResult.modelWarning && (
                  <div className="border-t border-[#BBF7D0] pt-1.5 font-medium text-[#B45309]">
                    提示：{testResult.modelWarning}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right 4 Cols: Encryption & Model Capability Notes */}
        <aside className="space-y-5 bg-[#F8FAFC]/60 p-6 lg:col-span-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
              <Lock className="h-3.5 w-3.5 text-[#16A34A]" />
              密钥加密与隔离机制
            </div>
            <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-[#475569]">
              <li>• 提交的 API Key 经由服务端使用 AES-256-GCM 随机向量加密后才写入云端数据库，数据库不存明文。</li>
              <li>• 保存完成后页面仅显示脱敏掩码，服务端接口不会将原始密钥回传到浏览器。</li>
              <li>• 每个登录账号的配置相互隔离，仅在你发起 AI 解析请求时由后端临时解密并代理请求第三方地址。</li>
            </ul>
          </div>

          <div className="border-t border-[#E2E8F0] pt-4">
            <div className="text-xs font-semibold text-[#0F172A]">截图识图解析提示</div>
            <p className="mt-2 text-xs leading-relaxed text-[#475569]">
              如果你常用「粘贴/上传商品截图」一键入库，请确保所填第三方模型支持视觉多模态输入（如{' '}
              <span className="font-mono text-[#0F172A]">gpt-4o-mini</span>、
              <span className="font-mono text-[#0F172A]">qwen-vl-max</span>、
              <span className="font-mono text-[#0F172A]">Qwen/Qwen2.5-VL-72B-Instruct</span>）。若配置纯文本模型（如{' '}
              <span className="font-mono text-[#0F172A]">deepseek-chat</span>），请以粘贴商品文案的方式解析。
            </p>
          </div>

          <div className="border-t border-[#E2E8F0] pt-4">
            <div className="text-xs font-semibold text-[#0F172A]">生效范围</div>
            <ul className="mt-2 space-y-1.5 text-xs text-[#475569]">
              <li>1. 收录竞品 · 图文/截图 AI 解析入库</li>
              <li>2. 竞品文案拆解 · AI 深度结构化拆解</li>
              <li>3. 我的上架工坊 · AI 生成差异化上架文案</li>
              <li>4. 降价提醒中心 · AI 辅助决策建议</li>
            </ul>
          </div>
        </aside>
      </form>
    </div>
  );
}
