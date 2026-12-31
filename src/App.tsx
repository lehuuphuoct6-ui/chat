import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  MessageSquarePlus,
  Search,
  Settings,
  LogOut,
  Pin,
  BellOff,
  Users,
  MessageSquareText,
  Loader2,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import type { ConversationSummary, Profile } from './types/database';
import { AuthScreen } from './components/AuthScreen';
import { Avatar } from './components/Avatar';
import { NewChatModal } from './components/NewChatModal';
import { SearchMessagesModal } from './components/SearchMessagesModal';
import { ProfileModal } from './components/ProfileModal';
import { ChatRoom } from './components/ChatRoom';
import { GroupInfoDrawer } from './components/GroupInfoDrawer';
import { formatRelativeTime } from './lib/format';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [myProfile, setMyProfile] = useState<Profile | null>(null);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [sidebarFilter, setSidebarFilter] = useState<'all' | 'unread' | 'group'>(
    'all'
  );
  const [localSearch, setLocalSearch] = useState('');

  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());

  const [showNewChat, setShowNewChat] = useState<'direct' | 'group' | null>(
    null
  );
  const [searchModal, setSearchModal] = useState<{
    open: boolean;
    scopeCurrent: boolean;
  }>({ open: false, scopeCurrent: false });
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showInfoDrawer, setShowInfoDrawer] = useState(false);
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(
    null
  );

  // 1. Auth session bootstrap
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      if (!newSession) {
        setMyProfile(null);
        setConversations([]);
        setActiveConvId(null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // 2. Load or ensure current user's profile
  useEffect(() => {
    if (!session?.user) return;
    let cancelled = false;

    const loadProfile = async () => {
      const uid = session.user.id;
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', uid)
        .maybeSingle();

      if (cancelled) return;

      if (data) {
        setMyProfile(data);
      } else {
        const fallbackName =
          (session.user.user_metadata?.display_name as string | undefined) ||
          session.user.email?.split('@')[0] ||
          'Người dùng';
        const { data: created } = await supabase
          .from('profiles')
          .upsert({ id: uid, display_name: fallbackName })
          .select('*')
          .single();
        if (!cancelled && created) {
          setMyProfile(created);
        }
      }

      void supabase.rpc('touch_last_seen');
    };

    void loadProfile();
    const interval = setInterval(() => {
      void supabase.rpc('touch_last_seen');
    }, 60_000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [session?.user]);

  // 3. Fetch sidebar conversations
  const fetchConversations = useCallback(async () => {
    if (!session?.user) return;
    const { data, error } = await supabase.rpc('get_my_conversations', {
      p_limit: 60,
      p_offset: 0,
    });
    if (!error && data) {
      setConversations(data);
    }
    setLoadingConvs(false);
  }, [session?.user]);

  useEffect(() => {
    if (!session?.user) return;
    setLoadingConvs(true);
    void fetchConversations();
  }, [session?.user, fetchConversations]);

  // 4. Global Presence (online/offline) & Sidebar Realtime refresh
  useEffect(() => {
    if (!session?.user) return;
    const uid = session.user.id;

    const presenceChannel = supabase.channel('presence:global', {
      config: { presence: { key: uid } },
    });

    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        const state = presenceChannel.presenceState();
        setOnlineUserIds(new Set(Object.keys(state)));
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await presenceChannel.track({
            online_at: new Date().toISOString(),
          });
        }
      });

    const sidebarChannel = supabase
      .channel(`sidebar:${uid}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'conversations',
        },
        () => {
          void fetchConversations();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'conversation_members',
          filter: `user_id=eq.${uid}`,
        },
        () => {
          void fetchConversations();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(presenceChannel);
      void supabase.removeChannel(sidebarChannel);
    };
  }, [session?.user, fetchConversations]);

  const activeConversation = useMemo(
    () =>
      conversations.find((c) => c.conversation_id === activeConvId) || null,
    [conversations, activeConvId]
  );

  const filteredConversations = useMemo(() => {
    const norm = localSearch
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd');

    return conversations.filter((c) => {
      if (sidebarFilter === 'unread' && c.unread_count <= 0) return false;
      if (sidebarFilter === 'group' && c.type !== 'group') return false;
      if (!norm) return true;
      const hay = `${c.title || ''} ${c.last_message_preview || ''}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd');
      return hay.includes(norm);
    });
  }, [conversations, sidebarFilter, localSearch]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="w-7 h-7 text-indigo-400 animate-spin" />
      </div>
    );
  }

  if (!session || !myProfile) {
    if (!session) return <AuthScreen />;
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400 text-sm gap-2">
        <Loader2 className="w-5 h-5 text-indigo-400 animate-spin" />
        Đang khởi tạo hồ sơ của bạn...
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 flex">
      {/* Sidebar */}
      <aside
        className={`${
          activeConversation ? 'hidden md:flex' : 'flex'
        } w-full md:w-88 lg:w-96 shrink-0 border-r border-slate-800/90 bg-slate-900/70 flex-col h-full`}
      >
        {/* Top User Bar */}
        <div className="h-16 px-4 border-b border-slate-800/90 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            className="flex items-center gap-2.5 min-w-0 hover:opacity-90 transition cursor-pointer text-left"
          >
            <Avatar
              name={myProfile.display_name}
              url={myProfile.avatar_url}
              seed={myProfile.id}
              isOnline={true}
              size="md"
            />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">
                {myProfile.display_name}
              </div>
              <div className="text-[11px] text-emerald-400 truncate">
                {myProfile.username ? `@${myProfile.username}` : 'Đang hoạt động'}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                setSearchModal({ open: true, scopeCurrent: false })
              }
              title="Tìm kiếm tin nhắn toàn cục"
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowNewChat('direct')}
              title="Tạo cuộc trò chuyện / nhóm mới"
              className="p-2 rounded-xl text-indigo-400 hover:text-white hover:bg-indigo-600 transition cursor-pointer"
            >
              <MessageSquarePlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              title="Cài đặt hồ sơ"
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => supabase.auth.signOut()}
              title="Đăng xuất"
              className="p-2 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search & Filter Tabs */}
        <div className="p-3 space-y-2.5 border-b border-slate-800/70">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Lọc nhanh hội thoại..."
              className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1">
              {(
                [
                  ['all', 'Tất cả'],
                  ['unread', 'Chưa đọc'],
                  ['group', 'Nhóm'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSidebarFilter(key)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                    sidebarFilter === key
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowNewChat('group')}
              className="px-2.5 py-1 rounded-lg text-xs font-medium text-indigo-300 hover:bg-indigo-500/15 flex items-center gap-1 transition cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" />
              Tạo nhóm
            </button>
          </div>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/40">
          {loadingConvs ? (
            <div className="py-12 flex items-center justify-center text-slate-400 text-xs gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Đang tải danh sách chat...
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-3">
              <p className="text-sm text-slate-400">
                {conversations.length === 0
                  ? 'Chưa có cuộc trò chuyện nào.'
                  : 'Không có hội thoại khớp bộ lọc.'}
              </p>
              {conversations.length === 0 && (
                <button
                  type="button"
                  onClick={() => setShowNewChat('direct')}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition cursor-pointer"
                >
                  Bắt đầu trò chuyện ngay
                </button>
              )}
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = conv.conversation_id === activeConvId;
              const isGroup = conv.type === 'group';
              const isOnline =
                !isGroup && conv.other_user_id
                  ? onlineUserIds.has(conv.other_user_id)
                  : undefined;

              return (
                <button
                  key={conv.conversation_id}
                  type="button"
                  onClick={() => {
                    setActiveConvId(conv.conversation_id);
                  }}
                  className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-600/15 border-l-2 border-l-indigo-500'
                      : 'hover:bg-slate-800/45'
                  }`}
                >
                  <Avatar
                    name={conv.title}
                    url={conv.avatar_url}
                    seed={conv.conversation_id}
                    isGroup={isGroup}
                    isOnline={isOnline}
                    size="lg"
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-sm truncate ${
                          conv.unread_count > 0
                            ? 'font-bold text-white'
                            : 'font-medium text-slate-200'
                        }`}
                      >
                        {conv.title || 'Hội thoại'}
                      </span>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        {formatRelativeTime(
                          conv.last_message_at || conv.created_at
                        )}
                      </span>
                    </div>

                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <p
                        className={`text-xs truncate ${
                          conv.unread_count > 0
                            ? 'text-slate-200 font-medium'
                            : 'text-slate-400'
                        }`}
                      >
                        {conv.last_message_sender_id === myProfile.id &&
                        conv.last_message_type !== 'system'
                          ? `Bạn: ${conv.last_message_preview || ''}`
                          : conv.last_message_preview || 'Chưa có tin nhắn'}
                      </p>

                      <div className="flex items-center gap-1 shrink-0">
                        {conv.is_pinned && (
                          <Pin className="w-3 h-3 text-indigo-400" />
                        )}
                        {conv.is_muted && (
                          <BellOff className="w-3 h-3 text-slate-500" />
                        )}
                        {conv.unread_count > 0 && (
                          <span className="min-w-5 h-5 px-1.5 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center">
                            {conv.unread_count > 99 ? '99+' : conv.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Chat Pane */}
      <main
        className={`${
          activeConversation ? 'flex' : 'hidden md:flex'
        } flex-1 h-full min-w-0`}
      >
        {activeConversation ? (
          <>
            <ChatRoom
              conversation={activeConversation}
              currentProfile={myProfile}
              onlineUserIds={onlineUserIds}
              highlightMessageId={highlightMessageId}
              onClearHighlight={() => setHighlightMessageId(null)}
              onBackMobile={() => setActiveConvId(null)}
              onOpenSearchInRoom={() =>
                setSearchModal({ open: true, scopeCurrent: true })
              }
              onToggleInfoDrawer={() => setShowInfoDrawer((v) => !v)}
              onConversationUpdated={fetchConversations}
            />

            {showInfoDrawer && (
              <GroupInfoDrawer
                conversation={activeConversation}
                currentUserId={myProfile.id}
                onlineUserIds={onlineUserIds}
                onClose={() => setShowInfoDrawer(false)}
                onRefreshConversations={fetchConversations}
                onLeftConversation={() => {
                  setShowInfoDrawer(false);
                  setActiveConvId(null);
                  void fetchConversations();
                }}
              />
            )}
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-slate-950">
            <div className="w-16 h-16 rounded-2xl bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center mb-4">
              <MessageSquareText className="w-8 h-8 text-indigo-400" />
            </div>
            <h2 className="text-lg font-semibold text-white">
              Chào mừng {myProfile.display_name} đến với VChat!
            </h2>
            <p className="text-sm text-slate-400 max-w-md mt-1.5">
              Chọn một cuộc trò chuyện ở thanh bên trái hoặc tạo phòng chat 1-1 /
              nhóm mới để bắt đầu nhắn tin realtime.
            </p>
            <div className="flex items-center gap-3 mt-5">
              <button
                type="button"
                onClick={() => setShowNewChat('direct')}
                className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition cursor-pointer"
              >
                Tin nhắn 1-1 mới
              </button>
              <button
                type="button"
                onClick={() => setShowNewChat('group')}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 transition cursor-pointer"
              >
                Tạo nhóm chat
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Modals */}
      {showNewChat && (
        <NewChatModal
          initialTab={showNewChat}
          onlineUserIds={onlineUserIds}
          onClose={() => setShowNewChat(null)}
          onConversationReady={async (convId) => {
            setShowNewChat(null);
            await fetchConversations();
            setActiveConvId(convId);
          }}
        />
      )}

      {searchModal.open && (
        <SearchMessagesModal
          currentConversationId={activeConversation?.conversation_id}
          currentConversationTitle={activeConversation?.title}
          defaultScopeCurrent={searchModal.scopeCurrent}
          onClose={() => setSearchModal({ open: false, scopeCurrent: false })}
          onJumpToMessage={(convId, msgId) => {
            setActiveConvId(convId);
            setHighlightMessageId(msgId);
          }}
        />
      )}

      {showProfileModal && (
        <ProfileModal
          profile={myProfile}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updated) => setMyProfile(updated)}
        />
      )}
    </div>
  );
}
