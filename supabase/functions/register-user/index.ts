import { withSupabase } from 'npm:@supabase/server@1';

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

export default {
  fetch: withSupabase({ auth: ['publishable:*', 'secret:*'] }, async (req, ctx) => {
    if (req.method !== 'POST') {
      return Response.json({ ok: false, error: 'Method not allowed' }, { status: 405 });
    }

    try {
      const body = (await req.json()) as {
        account?: string;
        email?: string;
        password?: string;
        displayName?: string;
      };

      const rawAccount = typeof body.account === 'string' ? body.account : body.email ?? '';
      const normalized = normalizeAccountToEmail(rawAccount);
      if (normalized.error || !normalized.email) {
        return Response.json({
          ok: false,
          error: normalized.error || 'Tài khoản không hợp lệ.',
        });
      }

      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 6) {
        return Response.json({
          ok: false,
          error: 'Mật khẩu cần tối thiểu 6 ký tự.',
        });
      }

      const cleanDisplayName =
        (typeof body.displayName === 'string' ? body.displayName.trim() : '') ||
        normalized.email.split('@')[0];

      const { data, error } = await ctx.supabaseAdmin.auth.admin.createUser({
        email: normalized.email,
        password,
        email_confirm: true,
        user_metadata: {
          display_name: cleanDisplayName,
        },
      });

      if (error) {
        const lowerMsg = (error.message || '').toLowerCase();
        if (
          lowerMsg.includes('already been registered') ||
          lowerMsg.includes('already exists') ||
          error.code === 'email_exists'
        ) {
          return Response.json({
            ok: false,
            error: 'Tài khoản hoặc email này đã tồn tại. Vui lòng chuyển sang Đăng nhập.',
          });
        }
        return Response.json({
          ok: false,
          error: error.message || 'Không thể tạo tài khoản, vui lòng thử lại.',
        });
      }

      return Response.json({
        ok: true,
        email: normalized.email,
        userId: data.user?.id,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi xử lý yêu cầu đăng ký.';
      return Response.json({ ok: false, error: msg });
    }
  }),
};
