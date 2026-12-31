import { useEffect, useState } from 'react';
import {
  X,
  Pin,
  BellOff,
  Bell,
  UserPlus,
  LogOut,
  ShieldBan,
  ShieldCheck,
  Check,
  Edit3,
  Loader2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { ConversationSummary, SearchProfileHit } from '../types/database';
import { Avatar } from './Avatar';

interface GroupInfoDrawerProps {
  conversation: ConversationSummary;
  currentUserId: string;
  onlineUserIds: Set<string>;
  onClose: () => void;
  onRefreshConversations: () => void;
  onLeftConversation: () => void;
}

interface RoomMember {
  user_id: string;
  role: string;
  display_name: string;
  username: string | null;
  avatar_url: string | null;
}

export function GroupInfoDrawer({
  conversation,
  currentUserId,
  onlineUserIds,
  onClose,
  onRefreshConversations,
  onLeftConversation,
}: GroupInfoDrawerProps) {
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [isBlocked, setIsBlocked] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [newTitle, setNewTitle] = useState(conversation.title || '');

  const [addingMembers, setAddingMembers] = useState(false);
  const [candidateQuery, setCandidateQuery] = useState('');
  const [candidates, setCandidates] = useState<SearchProfileHit[]>([]);
  const [busy, setBusy] = useState(false);

  const isGroup = conversation.type === 'group';
  const isAdmin =
    conversation.my_role === 'owner' || conversation.my_role === 'admin';

  const fetchMembers = async () => {
    setLoadingMembers(true);
    const { data: cmRows } = await supabase
      .from('conversation_members')
      .select('user_id, role')
      .eq('conversation_id', conversation.conversation_id)
      .is('left_at', null);

    if (cmRows && cmRows.length > 0) {
      const ids = cmRows.map((r) => r.user_id);
      const { data: profs } = await supabase
        .from('profiles')
        .select('id, display_name, username, avatar_url')
        .in('id', ids);

      const profMap = new Map((profs || []).map((p) => [p.id, p]));
      const merged: RoomMember[] = cmRows.map((r) => {
        const p = profMap.get(r.user_id);
        return {
          user_id: r.user_id,
          role: r.role,
          display_name: p?.display_name || 'Người dùng',
          username: p?.username || null,
          avatar_url: p?.avatar_url || null,
        };
      });
      merged.sort((a, b) => {
        const rank = (role: string) =>
          role === 'owner' ? 0 : role === 'admin' ? 1 : 2;
        return rank(a.role) - rank(b.role);
      });
      setMembers(merged);
    }
    setLoadingMembers(false);
  };

  useEffect(() => {
    void fetchMembers();

    if (!isGroup && conversation.other_user_id) {
      supabase
        .from('user_blocks')
        .select('blocked_id')
        .eq('blocker_id', currentUserId)
        .eq('blocked_id', conversation.other_user_id)
        .maybeSingle()
        .then(({ data }) => setIsBlocked(Boolean(data)));
    }
  }, [conversation.conversation_id, conversation.other_user_id, currentUserId, isGroup]);

  useEffect(() => {
    if (!addingMembers) return;
    const timer = setTimeout(async () => {
      const { data } = await supabase.rpc('search_profiles', {
        p_query: candidateQuery.trim(),
        p_limit: 20,
      });
      if (data) {
        const existingIds = new Set(members.map((m) => m.user_id));
        setCandidates(data.filter((u) => !existingIds.has(u.id)));
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [addingMembers, candidateQuery, members]);

  const togglePin = async () => {
    await supabase
      .from('conversation_members')
      .update({ is_pinned: !conversation.is_pinned })
      .eq('conversation_id', conversation.conversation_id)
      .eq('user_id', currentUserId);
    onRefreshConversations();
  };

  const toggleMute = async () => {
    await supabase
      .from('conversation_members')
      .update({ is_muted: !conversation.is_muted })
      .eq('conversation_id', conversation.conversation_id)
      .eq('user_id', currentUserId);
    onRefreshConversations();
  };

  const handleSaveTitle = async () => {
    if (!newTitle.trim()) return;
    setBusy(true);
    await supabase
      .from('conversations')
      .update({ title: newTitle.trim() })
      .eq('id', conversation.conversation_id);
    setEditingTitle(false);
    setBusy(false);
    onRefreshConversations();
  };

  const handleAddMember = async (userId: string) => {
    setBusy(true);
    await supabase.rpc('add_group_members', {
      p_conversation_id: conversation.conversation_id,
      p_member_ids: [userId],
    });
    await fetchMembers();
    onRefreshConversations();
    setBusy(false);
  };

  const handleLeaveGroup = async () => {
    if (!window.confirm('Bạn có chắc muốn rời khỏi nhóm chat này?')) return;
    setBusy(true);
    await supabase.rpc('leave_group_conversation', {
      p_conversation_id: conversation.conversation_id,
    });
    setBusy(false);
    onLeftConversation();
  };

  const handleToggleBlock = async () => {
    if (!conversation.other_user_id) return;
    setBusy(true);
    if (isBlocked) {
      await supabase
        .from('user_blocks')
        .delete()
        .eq('blocker_id', currentUserId)
        .eq('blocked_id', conversation.other_user_id);
      setIsBlocked(false);
    } else {
      await supabase.from('user_blocks').insert({
        blocker_id: currentUserId,
        blocked_id: conversation.other_user_id,
      });
      setIsBlocked(true);
    }
    setBusy(false);
  };

  return (
    <div className="w-80 shrink-0 border-l border-slate-800 bg-slate-900/95 flex flex-col h-full">
      <div className="h-16 px-4 border-b border-slate-800 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-white">Thông tin hội thoại</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        <div className="flex flex-col items-center text-center">
          <Avatar
            name={conversation.title}
            url={conversation.avatar_url}
            seed={conversation.conversation_id}
            isGroup={isGroup}
            isOnline={
              !isGroup && conversation.other_user_id
                ? onlineUserIds.has(conversation.other_user_id)
                : undefined
            }
            size="xl"
          />

          {isGroup && editingTitle ? (
            <div className="mt-3 flex items-center gap-1.5 w-full">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="flex-1 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveTitle}
                className="p-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 cursor-pointer"
              >
                <Check className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="mt-3 flex items-center gap-1.5">
              <h4 className="text-base font-semibold text-white">
                {conversation.title || 'Hội thoại'}
              </h4>
              {isGroup && isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setNewTitle(conversation.title || '');
                    setEditingTitle(true);
                  }}
                  className="p-1 rounded text-slate-400 hover:text-white cursor-pointer"
                  title="Đổi tên nhóm"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <p className="text-xs text-slate-400 mt-0.5">
            {isGroup
              ? `${members.length || conversation.member_count} thành viên`
              : conversation.other_user_username
                ? `@${conversation.other_user_username}`
                : 'Trò chuyện trực tiếp'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={togglePin}
            className={`py-2.5 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
              conversation.is_pinned
                ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-300'
                : 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
            {conversation.is_pinned ? 'Bỏ ghim' : 'Ghim chat'}
          </button>

          <button
            type="button"
            onClick={toggleMute}
            className={`py-2.5 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
              conversation.is_muted
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {conversation.is_muted ? (
              <>
                <Bell className="w-3.5 h-3.5" />
                Bật thông báo
              </>
            ) : (
              <>
                <BellOff className="w-3.5 h-3.5" />
                Tắt thông báo
              </>
            )}
          </button>
        </div>

        {isGroup && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Thành viên ({members.length})
              </span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setAddingMembers((v) => !v)}
                  className="text-xs text-indigo-400 hover:text-indigo-300 font-medium flex items-center gap-1 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {addingMembers ? 'Đóng' : 'Thêm'}
                </button>
              )}
            </div>

            {addingMembers && (
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <input
                  type="text"
                  value={candidateQuery}
                  onChange={(e) => setCandidateQuery(e.target.value)}
                  placeholder="Tìm người dùng để thêm..."
                  className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-indigo-500"
                />
                <div className="max-h-36 overflow-y-auto space-y-1">
                  {candidates.length === 0 ? (
                    <div className="text-[11px] text-slate-500 text-center py-2">
                      Không có người dùng mới để thêm
                    </div>
                  ) : (
                    candidates.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-slate-900"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar
                            name={c.display_name}
                            url={c.avatar_url}
                            seed={c.id}
                            size="xs"
                          />
                          <span className="text-xs text-slate-200 truncate">
                            {c.display_name}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleAddMember(c.id)}
                          className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-[11px] text-white cursor-pointer"
                        >
                          Thêm
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1">
              {loadingMembers ? (
                <div className="py-4 flex justify-center">
                  <Loader2 className="w-4 h-4 text-slate-400 animate-spin" />
                </div>
              ) : (
                members.map((m) => (
                  <div
                    key={m.user_id}
                    className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-slate-800/40"
                  >
                    <Avatar
                      name={m.display_name}
                      url={m.avatar_url}
                      seed={m.user_id}
                      isOnline={onlineUserIds.has(m.user_id)}
                      size="sm"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium text-white truncate">
                        {m.display_name}{' '}
                        {m.user_id === currentUserId && (
                          <span className="text-slate-400">(Bạn)</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {m.role === 'owner'
                          ? 'Trưởng nhóm'
                          : m.role === 'admin'
                            ? 'Quản trị viên'
                            : 'Thành viên'}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-slate-800">
          {isGroup ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleLeaveGroup}
              className="w-full py-2.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Rời khỏi nhóm chat
            </button>
          ) : (
            conversation.other_user_id && (
              <button
                type="button"
                disabled={busy}
                onClick={handleToggleBlock}
                className={`w-full py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                  isBlocked
                    ? 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/30 text-rose-300'
                }`}
              >
                {isBlocked ? (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    Bỏ chặn người dùng này
                  </>
                ) : (
                  <>
                    <ShieldBan className="w-4 h-4" />
                    Chặn người dùng này
                  </>
                )}
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
