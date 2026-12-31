import React, { useState } from 'react';
import { MessageSquareText, AtSign, Lock, User, Loader2, Sparkles } from 'lucide-react';
import { supabase } from '../lib/supabase';

function normalizeAccountToEmail(raw: string): { email?: string; error?: string } {
  const trimmed = raw.trim().toLowerCase().replace(/^@+/, '');
  if (!trimmed) {
    return { error: 'Vui lòng nhập email hoặc tên tài khoản.' };
  }

  if (trimmed.includes('@')) {
    const parts = trimmed.split('@');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { error: 'Định dạng tài khoản hoặc email không hợp lệ.' };
    }
    if (/\s/.test(trimmed)) {
      return { error: 'Tài khoản hoặc email không được chứa khoảng trắng.' };
    }
    const [local, domain] = parts;
    const normalizedDomain = /\.[a-z]{2,}$/.test(domain) ? domain : `${domain}.app`;
    return { email: `${local}@${normalizedDomain}` };
  }

  if (!/^[a-z0-9_.-]{2,40}$/.test(trimmed)) {
    return {
      error:
        'Tên tài khoản chỉ gồm chữ cái không dấu, số và ký tự . _ - (2–40 ký tự), hoặc nhập địa chỉ email bất kỳ.',
    };
  }

  return { email: `${trimmed}@vchat.app` };
}

function translateAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Sai tài khoản hoặc mật khẩu. Nếu chưa có tài khoản, hãy chuyển sang tab "Tạo tài khoản".';
  }
  if (lower.includes('password should be at least')) {
    return 'Mật khẩu cần tối thiểu 6 ký tự.';
  }
  return message;
}

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const normalized = normalizeAccountToEmail(account);
      if (normalized.error || !normalized.email) {
        throw new Error(normalized.error || 'Tài khoản không hợp lệ.');
      }

      if (mode === 'login') {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: normalized.email,
          password,
        });
        if (signInErr) throw signInErr;
      } else {
        const cleanDisplayName =
          displayName.trim() || normalized.email.split('@')[0];

        const { data: regData, error: regErr } = await supabase.functions.invoke<{
          ok: boolean;
          email?: string;
          error?: string;
        }>('register-user', {
          body: {
            account: account.trim(),
            password,
            displayName: cleanDisplayName,
          },
        });

        if (regErr) {
          throw new Error('Không thể kết nối dịch vụ đăng ký, vui lòng thử lại.');
        }

        if (!regData?.ok) {
          throw new Error(
            regData?.error || 'Không thể tạo tài khoản, vui lòng thử lại.'
          );
        }

        const loginEmail = regData.email || normalized.email;
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: loginEmail,
          password,
        });
        if (signInErr) throw signInErr;
      }
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Đã có lỗi xảy ra, vui lòng thử lại.';
      setError(translateAuthError(rawMsg));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute -top-32 -left-32 w-96 h-96 bg-indigo-600/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md bg-slate-900/90 backdrop-blur-xl border border-slate-800 rounded-2xl shadow-2xl p-7 relative z-10">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-13 h-13 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/25 mb-3">
            <MessageSquareText className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">VChat</h1>
          <p className="text-sm text-slate-400 mt-1 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            Chat 1-1 & nhóm, reaction, tìm kiếm tiếng Việt realtime
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950/80 rounded-xl border border-slate-800 mb-6">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`py-2 text-sm font-medium rounded-lg transition cursor-pointer ${
              mode === 'login'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`py-2 text-sm font-medium rounded-lg transition cursor-pointer ${
              mode === 'register'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Tạo tài khoản
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Tên hiển thị <span className="text-slate-500 font-normal">(tuỳ chọn)</span>
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ví dụ: Nguyễn Minh Anh"
                  className="w-full pl-10 pr-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Tài khoản hoặc Email
            </label>
            <div className="relative">
              <AtSign className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                autoComplete="username"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                placeholder="Email bất kỳ hoặc tên tài khoản (vd: banhmeo)"
                className="w-full pl-10 pr-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Mật khẩu
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tối thiểu 6 ký tự"
                className="w-full pl-10 pr-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-semibold rounded-xl shadow-lg shadow-indigo-600/25 transition flex items-center justify-center gap-2 cursor-pointer"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'login' ? 'Đăng nhập vào VChat' : 'Tạo tài khoản & vào ngay'}
          </button>

          {mode === 'register' && (
            <p className="text-xs text-slate-400 text-center">
              Không cần xác thực email — dùng email bất kỳ hoặc tên tài khoản tuỳ chọn để vào thẳng VChat.
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
