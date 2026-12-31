import React, { useEffect, useState } from 'react';
import { X, Camera, Loader2, ShieldOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { Profile } from '../types/database';
import { Avatar } from './Avatar';
import { sanitizeFileName } from '../lib/format';

interface ProfileModalProps {
  profile: Profile;
  onClose: () => void;
  onUpdated: (profile: Profile) => void;
}

interface BlockedEntry {
  blocked_id: string;
  display_name: string;
  username: string | null;
  avatar_url: string | null;
}

export function ProfileModal({
  profile,
  onClose,
  onUpdated,
}: ProfileModalProps) {
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [username, setUsername] = useState(profile.username || '');
  const [bio, setBio] = useState(profile.bio || '');
  const [avatarUrl, setAvatarUrl] = useState(profile.avatar_url || '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedUsers, setBlockedUsers] = useState<BlockedEntry[]>([]);

  useEffect(() => {
    const loadBlocks = async () => {
      const { data: blocks } = await supabase
        .from('user_blocks')
        .select('blocked_id')
        .eq('blocker_id', profile.id);

      if (!blocks || blocks.length === 0) {
        setBlockedUsers([]);
        return;
      }

      const ids = blocks.map((b) => b.blocked_id);
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, display_name, username, avatar_url')
        .in('id', ids);

      if (profiles) {
        setBlockedUsers(
          profiles.map((p) => ({
            blocked_id: p.id,
            display_name: p.display_name,
            username: p.username,
            avatar_url: p.avatar_url,
          }))
        );
      }
    };

    void loadBlocks();
  }, [profile.id]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);
    setUploading(true);
    try {
      const path = `${profile.id}/${Date.now()}_${sanitizeFileName(file.name)}`;
      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(path, file, { upsert: true });
      if (upErr) throw upErr;

      const { data } = supabase.storage.from('avatars').getPublicUrl(path);
      setAvatarUrl(data.publicUrl);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải ảnh đại diện lên.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError('Tên hiển thị không được để trống.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const cleanUsername = username.trim() || null;
      const { data, error: updErr } = await supabase
        .from('profiles')
        .update({
          display_name: displayName.trim(),
          username: cleanUsername,
          bio: bio.trim() || null,
          avatar_url: avatarUrl.trim() || null,
        })
        .eq('id', profile.id)
        .select('*')
        .single();

      if (updErr) throw updErr;
      if (data) {
        onUpdated(data);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể cập nhật hồ sơ (kiểm tra định dạng username 3-32 ký tự chữ/số).'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUnblock = async (blockedId: string) => {
    await supabase
      .from('user_blocks')
      .delete()
      .eq('blocker_id', profile.id)
      .eq('blocked_id', blockedId);
    setBlockedUsers((prev) => prev.filter((u) => u.blocked_id !== blockedId));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Hồ sơ cá nhân</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {error}
            </div>
          )}

          <div className="flex flex-col items-center gap-2">
            <div className="relative group">
              <Avatar
                name={displayName}
                url={avatarUrl || null}
                seed={profile.id}
                size="xl"
              />
              <label className="absolute inset-0 rounded-full bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center cursor-pointer transition">
                {uploading ? (
                  <Loader2 className="w-5 h-5 text-white animate-spin" />
                ) : (
                  <Camera className="w-5 h-5 text-white" />
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
              </label>
            </div>
            <span className="text-[11px] text-slate-400">
              Bấm vào ảnh để tải lên avatar mới (tối đa 5 MB)
            </span>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Tên hiển thị
            </label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Username (3–32 ký tự: chữ, số, _, ., -)
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="minhanh_99"
              className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Giới thiệu ngắn
            </label>
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Trạng thái hoặc lời giới thiệu..."
              className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white focus:outline-none focus:border-indigo-500 resize-none"
            />
          </div>

          {blockedUsers.length > 0 && (
            <div className="pt-2 border-t border-slate-800">
              <div className="text-xs font-medium text-slate-400 mb-2 flex items-center gap-1.5">
                <ShieldOff className="w-3.5 h-3.5" />
                Người dùng đang bị chặn ({blockedUsers.length})
              </div>
              <div className="space-y-1.5">
                {blockedUsers.map((b) => (
                  <div
                    key={b.blocked_id}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-950 border border-slate-800"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar
                        name={b.display_name}
                        url={b.avatar_url}
                        seed={b.blocked_id}
                        size="xs"
                      />
                      <span className="text-xs text-slate-200 truncate">
                        {b.display_name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleUnblock(b.blocked_id)}
                      className="text-xs text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
                    >
                      Bỏ chặn
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-slate-800 transition cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={saving || uploading}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white flex items-center gap-1.5 transition cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Lưu thay đổi
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
