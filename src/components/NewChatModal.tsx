import { useEffect, useState } from 'react';
import { X, Search, Users, MessageCircle, Check, Loader2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { SearchProfileHit } from '../types/database';
import { Avatar } from './Avatar';

interface NewChatModalProps {
  initialTab?: 'direct' | 'group';
  onlineUserIds: Set<string>;
  onClose: () => void;
  onConversationReady: (conversationId: string) => void;
}

export function NewChatModal({
  initialTab = 'direct',
  onlineUserIds,
  onClose,
  onConversationReady,
}: NewChatModalProps) {
  const [tab, setTab] = useState<'direct' | 'group'>(initialTab);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchProfileHit[]>([]);
  const [searching, setSearching] = useState(false);

  const [groupTitle, setGroupTitle] = useState('');
  const [selectedUsers, setSelectedUsers] = useState<SearchProfileHit[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      const { data, error: rpcErr } = await supabase.rpc('search_profiles', {
        p_query: query.trim(),
        p_limit: 25,
      });
      if (!cancelled) {
        if (!rpcErr && data) {
          setResults(data);
        }
        setSearching(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const handleDirectClick = async (targetUser: SearchProfileHit) => {
    setError(null);
    setSubmitting(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        'get_or_create_direct_conversation',
        { p_other_user_id: targetUser.id }
      );
      if (rpcErr) throw rpcErr;
      if (data) {
        onConversationReady(data);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể mở cuộc trò chuyện.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const toggleGroupMember = (user: SearchProfileHit) => {
    setSelectedUsers((prev) =>
      prev.some((u) => u.id === user.id)
        ? prev.filter((u) => u.id !== user.id)
        : [...prev, user]
    );
  };

  const handleCreateGroup = async () => {
    if (!groupTitle.trim()) {
      setError('Vui lòng nhập tên nhóm.');
      return;
    }
    if (selectedUsers.length < 1) {
      setError('Vui lòng chọn ít nhất 1 thành viên để tạo nhóm.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        'create_group_conversation',
        {
          p_title: groupTitle.trim(),
          p_member_ids: selectedUsers.map((u) => u.id),
        }
      );
      if (rpcErr) throw rpcErr;
      if (data) {
        onConversationReady(data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo nhóm.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">
            Cuộc trò chuyện mới
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setTab('direct');
                setError(null);
              }}
              className={`py-2 text-xs font-medium rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'direct'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              Chat 1-1
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('group');
                setError(null);
              }}
              className={`py-2 text-xs font-medium rounded-lg flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'group'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Tạo nhóm chat
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-3 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            {error}
          </div>
        )}

        <div className="p-5 space-y-3 flex-1 overflow-hidden flex flex-col">
          {tab === 'group' && (
            <div>
              <input
                type="text"
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder="Nhập tên nhóm (ví dụ: Team Dự Án Web)..."
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              {selectedUsers.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2.5">
                  {selectedUsers.map((u) => (
                    <span
                      key={u.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-xs text-indigo-200"
                    >
                      {u.display_name}
                      <button
                        type="button"
                        onClick={() => toggleGroupMember(u)}
                        className="hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm theo tên hoặc username (hỗ trợ không dấu)..."
              className="w-full pl-10 pr-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 border border-slate-800/70 rounded-xl bg-slate-950/40">
            {searching ? (
              <div className="py-10 flex items-center justify-center text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Đang tìm người dùng...
              </div>
            ) : results.length === 0 ? (
              <div className="py-10 text-center text-slate-500 text-sm px-4">
                {query.trim()
                  ? 'Không tìm thấy người dùng phù hợp.'
                  : 'Chưa có người dùng khác đăng ký. Hãy mở tab ẩn danh để tạo thêm tài khoản test chat!'}
              </div>
            ) : (
              results.map((user) => {
                const isSelected = selectedUsers.some((u) => u.id === user.id);
                return (
                  <button
                    key={user.id}
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      tab === 'direct'
                        ? handleDirectClick(user)
                        : toggleGroupMember(user)
                    }
                    className="w-full px-3.5 py-2.5 flex items-center gap-3 hover:bg-slate-800/50 transition text-left cursor-pointer"
                  >
                    <Avatar
                      name={user.display_name}
                      url={user.avatar_url}
                      seed={user.id}
                      isOnline={onlineUserIds.has(user.id)}
                      size="md"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-white truncate">
                        {user.display_name}
                      </div>
                      <div className="text-xs text-slate-400 truncate">
                        {user.username ? `@${user.username}` : user.bio || 'Người dùng VChat'}
                      </div>
                    </div>
                    {tab === 'group' && (
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                          isSelected
                            ? 'bg-indigo-600 border-indigo-500 text-white'
                            : 'border-slate-700'
                        }`}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5" />}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {tab === 'group' && (
          <div className="px-5 py-3.5 border-t border-slate-800 flex justify-end gap-2 bg-slate-900/80">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-slate-800 transition cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={submitting || !groupTitle.trim() || selectedUsers.length < 1}
              onClick={handleCreateGroup}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white flex items-center gap-1.5 transition cursor-pointer"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Tạo nhóm ({selectedUsers.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
