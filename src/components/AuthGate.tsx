import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { AlertCircle, BellRing, FileText, Layers, Loader2, Radar } from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase';

export default function AuthGate() {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const msg = (err as Error).message || 'Google 登录失败，请检查弹窗是否被浏览器拦截后重试';
      setError(msg);
      setSigningIn(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] px-4 py-12 text-[#0F172A]">
      <div className="w-full max-w-md rounded-md border border-[#E2E8F0] bg-white p-8">
        <div className="text-xs font-medium text-[#64748B]">小红书 · 闲鱼竞品情报与上架工作台</div>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[#0F172A]">价脉雷达</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#475569]">
          登录你的账号以同步竞品价格走势、降价提醒规则、商品描述拆解及「远程环境部署排错」上架草稿。
        </p>

        <div className="mt-6 space-y-3 border-y border-[#E2E8F0] py-5 text-xs text-[#334155]">
          <div className="flex items-start gap-2.5">
            <Radar className="mt-0.5 h-4 w-4 shrink-0 text-[#0F172A]" />
            <span>粘贴小红书/闲鱼图文或截图，AI 自动解析报价阶梯与历史波动</span>
          </div>
          <div className="flex items-start gap-2.5">
            <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-[#0F172A]" />
            <span>设定目标降价阈值，触发应用内预警与浏览器桌面实时弹窗</span>
          </div>
          <div className="flex items-start gap-2.5">
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#0F172A]" />
            <span>并排对比同行详情描述，提炼痛点钩子与防扯皮边界</span>
          </div>
          <div className="flex items-start gap-2.5">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[#0F172A]" />
            <span>结合市场 50–100 元主力价带，一键生成差异化上架文案</span>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          disabled={signingIn}
          onClick={handleGoogleSignIn}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-md bg-[#0F172A] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50"
        >
          {signingIn && <Loader2 className="h-4 w-4 animate-spin" />}
          {signingIn ? '正在打开 Google 登录...' : '使用 Google 账号登录'}
        </button>
      </div>
    </div>
  );
}
