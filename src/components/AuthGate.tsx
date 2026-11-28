import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  AlertCircle,
  BellRing,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Loader2,
  Lock,
  Radar,
  UserRound,
} from 'lucide-react';
import { auth, googleAuthProvider, isFirebaseAuthAvailable } from '../lib/firebase';
import { api } from '../lib/api';
import { setLocalSession } from '../lib/localAuth';

export default function AuthGate() {
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submittingLocal, setSubmittingLocal] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLocalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUser = username.trim();
    if (!cleanUser) {
      setError('请输入账号（支持英文用户名或邮箱）');
      return;
    }
    if (password.length < 6) {
      setError('密码长度至少需要 6 位');
      return;
    }
    if (authTab === 'register' && password !== confirmPassword) {
      setError('两次输入的密码不一致，请重新核对');
      return;
    }

    setSubmittingLocal(true);
    try {
      const session =
        authTab === 'register'
          ? await api.registerLocal({ username: cleanUser, password })
          : await api.loginLocal({ username: cleanUser, password });
      setLocalSession(session);
    } catch (err) {
      setError((err as Error).message || (authTab === 'register' ? '注册失败，请稍后重试' : '登录失败，请检查账号和密码'));
    } finally {
      setSubmittingLocal(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!auth) {
      setError('当前环境未启用 Google 登录，请直接使用上方的账号密码登录或注册。');
      return;
    }
    setError(null);
    setSigningInGoogle(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const raw = (err as Error).message || '';
      if (/network|timeout|popup|unavailable|internal/i.test(raw)) {
        setError('无法连接 Google 登录服务（或弹窗被拦截），建议直接使用上方的「账号密码登录 / 快速注册」。');
      } else {
        setError(raw || 'Google 登录失败，请改用上方的账号密码登录');
      }
      setSigningInGoogle(false);
    }
  };

  const busy = submittingLocal || signingInGoogle;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] px-4 py-10 text-[#0F172A]">
      <div className="w-full max-w-md rounded-md border border-[#E2E8F0] bg-white p-7 sm:p-8">
        <div className="text-xs font-medium text-[#64748B]">小红书 · 闲鱼竞品情报与上架工作台</div>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[#0F172A]">价脉雷达</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
          同步你的竞品价格走势、降价提醒、五维雷达对比与上架文案草稿。
        </p>

        {/* Compact value highlights */}
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2.5 border-y border-[#E2E8F0] py-4 text-xs text-[#334155]">
          <div className="flex items-center gap-2">
            <Radar className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
            <span>批量截图 AI 解析</span>
          </div>
          <div className="flex items-center gap-2">
            <BellRing className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
            <span>降价阈值实时预警</span>
          </div>
          <div className="flex items-center gap-2">
            <FileText className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
            <span>竞品文案五维拆解</span>
          </div>
          <div className="flex items-center gap-2">
            <Layers className="h-3.5 w-3.5 shrink-0 text-[#0F172A]" />
            <span>三档报价一键生成</span>
          </div>
        </div>

        {/* Simple Local Account Login / Register (No Google network required) */}
        <div className="mt-5">
          <div className="flex items-center justify-between">
            <div className="inline-flex rounded-md bg-[#F1F5F9] p-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setAuthTab('login');
                  setError(null);
                }}
                className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                  authTab === 'login'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                账号登录
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setAuthTab('register');
                  setError(null);
                }}
                className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                  authTab === 'register'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                快速注册
              </button>
            </div>
            <span className="text-[11px] font-medium text-[#16A34A]">
              国内直连 · 无需 Google
            </span>
          </div>

          {error && (
            <div className="mt-3.5 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleLocalSubmit} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#334155]">
                账号（用户名或常用邮箱）
              </label>
              <div className="relative">
                <UserRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                <input
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="例如：myname 或 name@qq.com"
                  className="w-full rounded-md border border-[#CBD5E1] bg-white py-2 pr-3 pl-9 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#334155]">
                密码{authTab === 'register' ? '（至少 6 位）' : ''}
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={authTab === 'register' ? 'new-password' : 'current-password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={authTab === 'register' ? '设置 6 位以上登录密码' : '输入登录密码'}
                  className="w-full rounded-md border border-[#CBD5E1] bg-white py-2 pr-10 pl-9 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569]"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {authTab === 'register' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155]">
                  确认密码
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="再次输入密码确认"
                    className="w-full rounded-md border border-[#CBD5E1] bg-white py-2 pr-3 pl-9 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-[#0F172A] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50"
            >
              {submittingLocal && <Loader2 className="h-4 w-4 animate-spin" />}
              {authTab === 'register'
                ? submittingLocal
                  ? '正在创建账号...'
                  : '注册并进入工作台'
                : submittingLocal
                  ? '正在验证登录...'
                  : '登录工作台'}
            </button>
          </form>
        </div>

        {/* Optional Google / Firebase Sign-In */}
        {isFirebaseAuthAvailable && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-[#94A3B8]">
              <div className="h-px flex-1 bg-[#E2E8F0]" />
              <span>或使用 Google 账号</span>
              <div className="h-px flex-1 bg-[#E2E8F0]" />
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleSignIn}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-50"
            >
              {signingInGoogle && <Loader2 className="h-4 w-4 animate-spin" />}
              {signingInGoogle ? '正在打开 Google 登录...' : '使用 Google 账号登录'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
