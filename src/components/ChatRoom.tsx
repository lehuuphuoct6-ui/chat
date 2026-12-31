import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Send,
  Paperclip,
  Smile,
  Reply,
  Pencil,
  Trash2,
  Search,
  Info,
  ArrowLeft,
  FileText,
  Download,
  X,
  Loader2,
  ChevronUp,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import type {
  ConversationSummary,
  Message,
  MessageAttachment,
  MessageReaction,
  Profile,
} from '../types/database';
import { Avatar } from './Avatar';
import {
  formatDayHeader,
  formatFileSize,
  formatMessageTime,
  formatRelativeTime,
  sanitizeFileName,
} from '../lib/format';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '🙏'];
const PAGE_SIZE = 35;

interface EnrichedMessage extends Message {
  attachments: MessageAttachment[];
  reactions: MessageReaction[];
}

interface ChatRoomProps {
  conversation: ConversationSummary;
  currentProfile: Profile;
  onlineUserIds: Set<string>;
  highlightMessageId?: string | null;
  onClearHighlight?: () => void;
  onBackMobile: () => void;
  onOpenSearchInRoom: () => void;
  onToggleInfoDrawer: () => void;
  onConversationUpdated: () => void;
}

export function ChatRoom({
  conversation,
  currentProfile,
  onlineUserIds,
  highlightMessageId,
  onClearHighlight,
  onBackMobile,
  onOpenSearchInRoom,
  onToggleInfoDrawer,
  onConversationUpdated,
}: ChatRoomProps) {
  const [messages, setMessages] = useState<EnrichedMessage[]>([]);
  const [profilesById, setProfilesById] = useState<Record<string, Profile>>({
    [currentProfile.id]: currentProfile,
  });
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);

  const [draft, setDraft] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [replyTo, setReplyTo] = useState<EnrichedMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<EnrichedMessage | null>(null);
  const [activeEmojiMsgId, setActiveEmojiMsgId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastTypingSentRef = useRef<number>(0);
  const signedUrlsRef = useRef<Record<string, string>>({});

  const ensureProfiles = useCallback(async (userIds: (string | null)[]) => {
    const unique = Array.from(
      new Set(userIds.filter((id): id is string => Boolean(id)))
    );
    if (unique.length === 0) return;

    const { data } = await supabase
      .from('profiles')
      .select('*')
      .in('id', unique);

    if (data && data.length > 0) {
      setProfilesById((prev) => {
        const next = { ...prev };
        for (const p of data) {
          next[p.id] = p;
        }
        return next;
      });
    }
  }, []);

  const ensureSignedUrls = useCallback(async (atts: MessageAttachment[]) => {
    const missing = atts.filter(
      (a) => a.storage_path && !signedUrlsRef.current[a.storage_path]
    );
    if (missing.length === 0) return;

    const entries = await Promise.all(
      missing.map(async (att) => {
        const { data } = await supabase.storage
          .from('chat-attachments')
          .createSignedUrl(att.storage_path, 3600);
        return [att.storage_path, data?.signedUrl || ''] as const;
      })
    );

    const updates: Record<string, string> = {};
    for (const [path, url] of entries) {
      if (url) updates[path] = url;
    }

    if (Object.keys(updates).length > 0) {
      signedUrlsRef.current = { ...signedUrlsRef.current, ...updates };
      setSignedUrls((prev) => ({ ...prev, ...updates }));
    }
  }, []);

  const hydrateMessages = useCallback(
    async (rawMessages: Message[]): Promise<EnrichedMessage[]> => {
      if (rawMessages.length === 0) return [];
      const msgIds = rawMessages.map((m) => m.id);

      const [{ data: atts }, { data: reacts }] = await Promise.all([
        supabase
          .from('message_attachments')
          .select('*')
          .in('message_id', msgIds),
        supabase
          .from('message_reactions')
          .select('*')
          .in('message_id', msgIds),
      ]);

      const attList = atts || [];
      const reactList = reacts || [];

      void ensureProfiles(rawMessages.map((m) => m.sender_id));
      void ensureSignedUrls(attList);

      const attByMsg = new Map<string, MessageAttachment[]>();
      for (const a of attList) {
        const arr = attByMsg.get(a.message_id) || [];
        arr.push(a);
        attByMsg.set(a.message_id, arr);
      }

      const reactByMsg = new Map<string, MessageReaction[]>();
      for (const r of reactList) {
        const arr = reactByMsg.get(r.message_id) || [];
        arr.push(r);
        reactByMsg.set(r.message_id, arr);
      }

      return rawMessages.map((m) => ({
        ...m,
        attachments: attByMsg.get(m.id) || [],
        reactions: reactByMsg.get(m.id) || [],
      }));
    },
    [ensureProfiles, ensureSignedUrls]
  );

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior });
    });
  }, []);

  // Load initial messages when switching conversation
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMessages([]);
    setReplyTo(null);
    setEditingMsg(null);
    setSendError(null);
    setTypingUsers({});

    const loadInitial = async () => {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', conversation.conversation_id)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(PAGE_SIZE);

      if (cancelled) return;
      if (!error && data) {
        const chronological = [...data].reverse();
        const hydrated = await hydrateMessages(chronological);
        if (cancelled) return;
        setMessages(hydrated);
        setHasMoreOlder(data.length === PAGE_SIZE);
        setLoading(false);
        scrollToBottom('auto');

        await supabase.rpc('mark_conversation_read', {
          p_conversation_id: conversation.conversation_id,
        });
        onConversationUpdated();
      } else {
        setLoading(false);
      }
    };

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [
    conversation.conversation_id,
    hydrateMessages,
    onConversationUpdated,
    scrollToBottom,
  ]);

  // Highlight & scroll to searched message
  useEffect(() => {
    if (!highlightMessageId || loading) return;
    const el = document.getElementById(`msg-${highlightMessageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const timer = setTimeout(() => {
        onClearHighlight?.();
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [highlightMessageId, loading, messages, onClearHighlight]);

  // Realtime subscription for messages, reactions, and typing broadcast
  useEffect(() => {
    const convId = conversation.conversation_id;
    const typingTimeouts: Record<string, ReturnType<typeof setTimeout>> = {};

    const channel = supabase
      .channel(`room:${convId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${convId}`,
        },
        async (payload) => {
          const newMsg = payload.new as Message;
          // Delay very slightly if message has attachments so transaction commits are visible
          const { data: atts } = await supabase
            .from('message_attachments')
            .select('*')
            .eq('message_id', newMsg.id);

          const attList = atts || [];
          void ensureProfiles([newMsg.sender_id]);
          void ensureSignedUrls(attList);

          setMessages((prev) => {
            if (prev.some((m) => m.id === newMsg.id)) {
              return prev.map((m) =>
                m.id === newMsg.id
                  ? {
                      ...m,
                      ...newMsg,
                      attachments:
                        attList.length > 0 ? attList : m.attachments,
                    }
                  : m
              );
            }
            return [
              ...prev,
              {
                ...newMsg,
                attachments: attList,
                reactions: [],
              },
            ];
          });

          scrollToBottom('smooth');

          if (newMsg.sender_id !== currentProfile.id) {
            await supabase.rpc('mark_conversation_read', {
              p_conversation_id: convId,
              p_message_id: newMsg.id,
            });
            onConversationUpdated();
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${convId}`,
        },
        (payload) => {
          const updated = payload.new as Message;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === updated.id
                ? {
                    ...m,
                    ...updated,
                    attachments: updated.deleted_at ? [] : m.attachments,
                    reactions: updated.deleted_at ? [] : m.reactions,
                  }
                : m
            )
          );
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'message_reactions',
          filter: `conversation_id=eq.${convId}`,
        },
        (payload) => {
          const added = payload.new as MessageReaction;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== added.message_id) return m;
              const exists = m.reactions.some(
                (r) =>
                  r.user_id === added.user_id && r.emoji === added.emoji
              );
              if (exists) return m;
              return { ...m, reactions: [...m.reactions, added] };
            })
          );
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'message_reactions',
          filter: `conversation_id=eq.${convId}`,
        },
        (payload) => {
          const removed = payload.old as Partial<MessageReaction>;
          if (!removed.message_id || !removed.user_id || !removed.emoji) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === removed.message_id
                ? {
                    ...m,
                    reactions: m.reactions.filter(
                      (r) =>
                        !(
                          r.user_id === removed.user_id &&
                          r.emoji === removed.emoji
                        )
                    ),
                  }
                : m
            )
          );
        }
      )
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const data = payload as {
          userId?: string;
          displayName?: string;
          isTyping?: boolean;
        };
        if (!data?.userId || data.userId === currentProfile.id) return;

        const uid = data.userId;
        if (typingTimeouts[uid]) clearTimeout(typingTimeouts[uid]);

        if (data.isTyping) {
          setTypingUsers((prev) => ({
            ...prev,
            [uid]: data.displayName || 'Ai đó',
          }));
          typingTimeouts[uid] = setTimeout(() => {
            setTypingUsers((prev) => {
              const next = { ...prev };
              delete next[uid];
              return next;
            });
          }, 3500);
        } else {
          setTypingUsers((prev) => {
            const next = { ...prev };
            delete next[uid];
            return next;
          });
        }
      })
      .subscribe();

    channelRef.current = channel;

    return () => {
      Object.values(typingTimeouts).forEach(clearTimeout);
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [
    conversation.conversation_id,
    currentProfile.id,
    ensureProfiles,
    ensureSignedUrls,
    onConversationUpdated,
    scrollToBottom,
  ]);

  const loadOlderMessages = async () => {
    if (loadingOlder || !hasMoreOlder || messages.length === 0) return;
    setLoadingOlder(true);
    const oldest = messages[0];

    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversation.conversation_id)
      .lt('created_at', oldest.created_at)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE_SIZE);

    if (!error && data) {
      const chronological = [...data].reverse();
      const hydrated = await hydrateMessages(chronological);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const uniqueOlder = hydrated.filter((m) => !existingIds.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setHasMoreOlder(data.length === PAGE_SIZE);
    }
    setLoadingOlder(false);
  };

  const broadcastTyping = (isTyping: boolean) => {
    if (!channelRef.current) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSentRef.current < 1500) return;
    lastTypingSentRef.current = now;

    void channelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: {
        userId: currentProfile.id,
        displayName: currentProfile.display_name,
        isTyping,
      },
    });
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sending) return;

    const text = draft.trim();

    if (editingMsg) {
      if (!text) return;
      setSending(true);
      setSendError(null);
      try {
        const { data, error } = await supabase.rpc('edit_message', {
          p_message_id: editingMsg.id,
          p_content: text,
        });
        if (error) throw error;
        if (data) {
          setMessages((prev) =>
            prev.map((m) => (m.id === data.id ? { ...m, ...data } : m))
          );
        }
        setEditingMsg(null);
        setDraft('');
        onConversationUpdated();
      } catch (err) {
        setSendError(
          err instanceof Error ? err.message : 'Không thể chỉnh sửa tin nhắn.'
        );
      } finally {
        setSending(false);
      }
      return;
    }

    if (!text && pendingFiles.length === 0) return;

    setSending(true);
    setSendError(null);
    broadcastTyping(false);

    try {
      const uploadedAttachments: {
        storage_path: string;
        file_name: string;
        mime_type: string;
        file_size: number;
      }[] = [];

      for (const file of pendingFiles) {
        const path = `${conversation.conversation_id}/${crypto.randomUUID()}_${sanitizeFileName(file.name)}`;
        const { error: upErr } = await supabase.storage
          .from('chat-attachments')
          .upload(path, file);
        if (upErr) throw upErr;

        uploadedAttachments.push({
          storage_path: path,
          file_name: file.name,
          mime_type: file.type || 'application/octet-stream',
          file_size: file.size,
        });
      }

      let msgType = 'text';
      if (uploadedAttachments.length > 0 && !text) {
        const firstMime = uploadedAttachments[0].mime_type;
        if (firstMime.startsWith('image/')) msgType = 'image';
        else if (firstMime.startsWith('video/')) msgType = 'video';
        else if (firstMime.startsWith('audio/')) msgType = 'audio';
        else msgType = 'file';
      } else if (uploadedAttachments.length > 0) {
        const firstMime = uploadedAttachments[0].mime_type;
        if (firstMime.startsWith('image/')) msgType = 'image';
        else msgType = 'file';
      }

      const { data: sentMsg, error: rpcErr } = await supabase.rpc(
        'send_message',
        {
          p_conversation_id: conversation.conversation_id,
          p_content:
            text ||
            (uploadedAttachments.length > 0
              ? uploadedAttachments[0].file_name
              : ''),
          p_type: msgType,
          p_reply_to_id: replyTo?.id,
          p_attachments: uploadedAttachments,
        }
      );

      if (rpcErr) throw rpcErr;

      if (sentMsg) {
        const [hydrated] = await hydrateMessages([sentMsg]);
        setMessages((prev) =>
          prev.some((m) => m.id === hydrated.id) ? prev : [...prev, hydrated]
        );
        scrollToBottom('smooth');
      }

      setDraft('');
      setPendingFiles([]);
      setReplyTo(null);
      onConversationUpdated();
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : 'Không thể gửi tin nhắn.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    setActiveEmojiMsgId(null);
    await supabase.rpc('toggle_reaction', {
      p_message_id: messageId,
      p_emoji: emoji,
    });
  };

  const handleRevoke = async (messageId: string) => {
    if (!window.confirm('Thu hồi tin nhắn này với mọi người trong phòng chat?'))
      return;
    const { data } = await supabase.rpc('revoke_message', {
      p_message_id: messageId,
    });
    if (data) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === data.id
            ? { ...m, ...data, attachments: [], reactions: [] }
            : m
        )
      );
      onConversationUpdated();
    }
  };

  const messageById = useMemo(() => {
    const map = new Map<string, EnrichedMessage>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  const isGroup = conversation.type === 'group';
  const isOtherOnline =
    !isGroup && conversation.other_user_id
      ? onlineUserIds.has(conversation.other_user_id)
      : false;
  const typingNames = Object.values(typingUsers);

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-950 min-w-0">
      {/* Header */}
      <header className="h-16 px-4 border-b border-slate-800/90 bg-slate-900/75 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            className="md:hidden p-1.5 -ml-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <Avatar
            name={conversation.title}
            url={conversation.avatar_url}
            seed={conversation.conversation_id}
            isGroup={isGroup}
            isOnline={!isGroup ? isOtherOnline : undefined}
            size="md"
          />

          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">
              {conversation.title || 'Hội thoại'}
            </h2>
            <p className="text-xs text-slate-400 truncate">
              {isGroup
                ? `${conversation.member_count} thành viên`
                : isOtherOnline
                  ? 'Đang trực tuyến'
                  : conversation.other_user_last_seen
                    ? `Hoạt động ${formatRelativeTime(conversation.other_user_last_seen)}`
                    : 'Ngoại tuyến'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenSearchInRoom}
            title="Tìm tin nhắn trong phòng này"
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleInfoDrawer}
            title="Thông tin hội thoại"
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Messages area */}
      <div
        className="flex-1 overflow-y-auto px-4 py-4 space-y-3"
        onClick={() => setActiveEmojiMsgId(null)}
      >
        {hasMoreOlder && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={loadOlderMessages}
              className="px-3.5 py-1.5 rounded-full bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs text-slate-300 flex items-center gap-1.5 transition cursor-pointer"
            >
              {loadingOlder ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
              Tải tin nhắn cũ hơn
            </button>
          </div>
        )}

        {loading ? (
          <div className="h-full flex items-center justify-center text-slate-400 text-sm gap-2">
            <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
            Đang tải tin nhắn...
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <Avatar
              name={conversation.title}
              url={conversation.avatar_url}
              seed={conversation.conversation_id}
              isGroup={isGroup}
              size="xl"
            />
            <p className="text-sm font-medium text-slate-200 mt-3">
              Bắt đầu trò chuyện với {conversation.title}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Gửi lời chào, chia sẻ hình ảnh/tệp hoặc thả cảm xúc bất kỳ!
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const prevMsg = idx > 0 ? messages[idx - 1] : null;
            const showDayDivider =
              !prevMsg ||
              new Date(prevMsg.created_at).toDateString() !==
                new Date(msg.created_at).toDateString();

            if (msg.type === 'system') {
              return (
                <React.Fragment key={msg.id}>
                  {showDayDivider && (
                    <div className="flex justify-center my-3">
                      <span className="px-3 py-0.5 rounded-full bg-slate-900/90 border border-slate-800 text-[11px] text-slate-400">
                        {formatDayHeader(msg.created_at)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-center my-2">
                    <span className="px-3 py-1 rounded-full bg-slate-900/60 text-xs text-slate-400">
                      {msg.content}
                    </span>
                  </div>
                </React.Fragment>
              );
            }

            const isMine = msg.sender_id === currentProfile.id;
            const sender = msg.sender_id ? profilesById[msg.sender_id] : null;
            const isRevoked = Boolean(msg.deleted_at);
            const repliedMsg = msg.reply_to_id
              ? messageById.get(msg.reply_to_id)
              : null;
            const isHighlighted = highlightMessageId === msg.id;

            // Group reactions by emoji
            const groupedReactions = new Map<
              string,
              { count: number; reactedByMe: boolean }
            >();
            for (const r of msg.reactions) {
              const cur = groupedReactions.get(r.emoji) || {
                count: 0,
                reactedByMe: false,
              };
              cur.count += 1;
              if (r.user_id === currentProfile.id) cur.reactedByMe = true;
              groupedReactions.set(r.emoji, cur);
            }

            return (
              <React.Fragment key={msg.id}>
                {showDayDivider && (
                  <div className="flex justify-center my-3">
                    <span className="px-3 py-0.5 rounded-full bg-slate-900/90 border border-slate-800 text-[11px] text-slate-400">
                      {formatDayHeader(msg.created_at)}
                    </span>
                  </div>
                )}

                <div
                  id={`msg-${msg.id}`}
                  className={`group flex items-end gap-2.5 rounded-xl transition-colors ${
                    isMine ? 'justify-end' : 'justify-start'
                  } ${isHighlighted ? 'bg-indigo-500/15 p-1.5 -mx-1.5 ring-1 ring-indigo-500/40' : ''}`}
                >
                  {!isMine && (
                    <Avatar
                      name={sender?.display_name || 'Người dùng'}
                      url={sender?.avatar_url}
                      seed={msg.sender_id}
                      size="sm"
                    />
                  )}

                  <div
                    className={`max-w-[78%] sm:max-w-[68%] flex flex-col ${
                      isMine ? 'items-end' : 'items-start'
                    }`}
                  >
                    {isGroup && !isMine && (
                      <span className="text-[11px] text-slate-400 ml-1 mb-0.5">
                        {sender?.display_name || 'Thành viên'}
                      </span>
                    )}

                    <div className="relative flex items-center gap-1.5">
                      {/* Hover actions (left side for my messages) */}
                      {isMine && !isRevoked && (
                        <div
                          className="opacity-0 group-hover:opacity-100 transition flex items-center gap-0.5 bg-slate-900 border border-slate-800 rounded-lg p-0.5 shadow-lg"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setActiveEmojiMsgId((cur) =>
                                cur === msg.id ? null : msg.id
                              )
                            }
                            title="Thả cảm xúc"
                            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                          >
                            <Smile className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsg(null);
                              setReplyTo(msg);
                            }}
                            title="Trả lời"
                            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                          {msg.type === 'text' && (
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(null);
                                setEditingMsg(msg);
                                setDraft(msg.content || '');
                              }}
                              title="Chỉnh sửa"
                              className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRevoke(msg.id)}
                            title="Thu hồi"
                            className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Message Bubble */}
                      <div
                        className={`px-3.5 py-2.5 rounded-2xl text-sm shadow-sm ${
                          isRevoked
                            ? 'bg-slate-900/60 border border-slate-800 text-slate-500 italic'
                            : isMine
                              ? 'bg-indigo-600 text-white rounded-br-md'
                              : 'bg-slate-900 border border-slate-800/90 text-slate-100 rounded-bl-md'
                        }`}
                      >
                        {/* Quoted Reply */}
                        {!isRevoked && msg.reply_to_id && (
                          <div
                            className={`mb-2 px-2.5 py-1.5 rounded-lg border-l-2 text-xs ${
                              isMine
                                ? 'bg-indigo-700/60 border-indigo-300 text-indigo-100'
                                : 'bg-slate-950/70 border-indigo-500 text-slate-300'
                            }`}
                          >
                            <div className="font-semibold text-[11px] opacity-90">
                              Trả lời{' '}
                              {repliedMsg?.sender_id
                                ? profilesById[repliedMsg.sender_id]
                                    ?.display_name || 'tin nhắn'
                                : 'tin nhắn'}
                            </div>
                            <div className="truncate opacity-80">
                              {repliedMsg?.deleted_at
                                ? 'Tin nhắn đã bị thu hồi'
                                : repliedMsg?.content || '[Đính kèm]'}
                            </div>
                          </div>
                        )}

                        {isRevoked ? (
                          <span>Tin nhắn đã bị thu hồi</span>
                        ) : (
                          <>
                            {/* Attachments */}
                            {msg.attachments.length > 0 && (
                              <div className="space-y-2 mb-1.5">
                                {msg.attachments.map((att) => {
                                  const url = signedUrls[att.storage_path];
                                  const mime = att.mime_type || '';

                                  if (mime.startsWith('image/')) {
                                    return url ? (
                                      <img
                                        key={att.id}
                                        src={url}
                                        alt={att.file_name}
                                        onClick={() => setLightboxUrl(url)}
                                        className="max-h-64 rounded-xl object-cover cursor-zoom-in border border-white/10"
                                      />
                                    ) : (
                                      <div
                                        key={att.id}
                                        className="w-48 h-32 rounded-xl bg-slate-800/60 animate-pulse"
                                      />
                                    );
                                  }

                                  if (mime.startsWith('video/') && url) {
                                    return (
                                      <video
                                        key={att.id}
                                        src={url}
                                        controls
                                        className="max-h-64 rounded-xl"
                                      />
                                    );
                                  }

                                  if (mime.startsWith('audio/') && url) {
                                    return (
                                      <audio
                                        key={att.id}
                                        src={url}
                                        controls
                                        className="max-w-full"
                                      />
                                    );
                                  }

                                  return (
                                    <a
                                      key={att.id}
                                      href={url || '#'}
                                      target="_blank"
                                      rel="noreferrer"
                                      className={`flex items-center gap-2.5 p-2.5 rounded-xl border ${
                                        isMine
                                          ? 'bg-indigo-700/50 border-indigo-400/30 hover:bg-indigo-700/70'
                                          : 'bg-slate-950/70 border-slate-800 hover:bg-slate-950'
                                      } transition`}
                                    >
                                      <FileText className="w-5 h-5 shrink-0 opacity-85" />
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-medium truncate">
                                          {att.file_name}
                                        </div>
                                        <div className="text-[10px] opacity-75">
                                          {formatFileSize(att.file_size)}
                                        </div>
                                      </div>
                                      <Download className="w-4 h-4 shrink-0 opacity-80" />
                                    </a>
                                  );
                                })}
                              </div>
                            )}

                            {msg.content &&
                              !(
                                msg.attachments.length > 0 &&
                                msg.content === msg.attachments[0].file_name
                              ) && (
                                <p className="whitespace-pre-wrap break-words leading-relaxed">
                                  {msg.content}
                                </p>
                              )}
                          </>
                        )}

                        <div
                          className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${
                            isMine ? 'text-indigo-200/80' : 'text-slate-500'
                          }`}
                        >
                          {msg.is_edited && !isRevoked && (
                            <span>(đã chỉnh sửa)</span>
                          )}
                          <span>{formatMessageTime(msg.created_at)}</span>
                        </div>
                      </div>

                      {/* Hover actions (right side for incoming messages) */}
                      {!isMine && !isRevoked && (
                        <div
                          className="opacity-0 group-hover:opacity-100 transition flex items-center gap-0.5 bg-slate-900 border border-slate-800 rounded-lg p-0.5 shadow-lg"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setActiveEmojiMsgId((cur) =>
                                cur === msg.id ? null : msg.id
                              )
                            }
                            title="Thả cảm xúc"
                            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                          >
                            <Smile className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsg(null);
                              setReplyTo(msg);
                            }}
                            title="Trả lời"
                            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* Quick Emoji Picker Popover */}
                      {activeEmojiMsgId === msg.id && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute bottom-full mb-1.5 z-20 flex items-center gap-1 px-2 py-1.5 rounded-full bg-slate-900 border border-slate-700 shadow-xl ${
                            isMine ? 'right-0' : 'left-0'
                          }`}
                        >
                          {QUICK_EMOJIS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() =>
                                handleToggleReaction(msg.id, emoji)
                              }
                              className="text-base hover:scale-125 transition px-1 cursor-pointer"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Reaction pills */}
                    {groupedReactions.size > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {Array.from(groupedReactions.entries()).map(
                          ([emoji, info]) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() =>
                                handleToggleReaction(msg.id, emoji)
                              }
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition cursor-pointer ${
                                info.reactedByMe
                                  ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-200'
                                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                              }`}
                            >
                              <span>{emoji}</span>
                              <span className="text-[11px] font-medium">
                                {info.count}
                              </span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}

        <div ref={bottomRef} />
      </div>

      {/* Typing Indicator */}
      {typingNames.length > 0 && (
        <div className="px-5 py-1 text-xs text-indigo-300 flex items-center gap-2">
          <span className="inline-flex gap-0.5">
            <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce" />
            <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce [animation-delay:150ms]" />
            <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce [animation-delay:300ms]" />
          </span>
          <span>
            {typingNames.join(', ')} đang nhập...
          </span>
        </div>
      )}

      {/* Composer */}
      <div className="p-3 border-t border-slate-800/90 bg-slate-900/75 backdrop-blur-md">
        {sendError && (
          <div className="mb-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between">
            <span>{sendError}</span>
            <button
              type="button"
              onClick={() => setSendError(null)}
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {(replyTo || editingMsg) && (
          <div className="mb-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0 text-xs">
              <div className="font-semibold text-indigo-400">
                {editingMsg
                  ? 'Đang chỉnh sửa tin nhắn'
                  : `Đang trả lời ${
                      replyTo?.sender_id
                        ? profilesById[replyTo.sender_id]?.display_name ||
                          'tin nhắn'
                        : 'tin nhắn'
                    }`}
              </div>
              <div className="text-slate-400 truncate">
                {(editingMsg || replyTo)?.content || '[Tệp đính kèm]'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (editingMsg) setDraft('');
                setEditingMsg(null);
                setReplyTo(null);
              }}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {pendingFiles.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {pendingFiles.map((file, i) => (
              <div
                key={`${file.name}-${i}`}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200"
              >
                <Paperclip className="w-3.5 h-3.5 text-indigo-400" />
                <span className="max-w-44 truncate">{file.name}</span>
                <span className="text-slate-500">
                  ({formatFileSize(file.size)})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPendingFiles((prev) =>
                      prev.filter((_, idx) => idx !== i)
                    )
                  }
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleSend} className="flex items-end gap-2">
          {!editingMsg && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length > 0) {
                    setPendingFiles((prev) => [...prev, ...files]);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Đính kèm ảnh, video hoặc tệp (tối đa 25 MB)"
                className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 transition shrink-0 cursor-pointer"
              >
                <Paperclip className="w-4 h-4" />
              </button>
            </>
          )}

          <textarea
            rows={1}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              broadcastTyping(e.target.value.trim().length > 0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Nhập tin nhắn... (Enter để gửi, Shift+Enter xuống dòng)"
            className="flex-1 max-h-32 px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 resize-none"
          />

          <button
            type="submit"
            disabled={
              sending || (!draft.trim() && pendingFiles.length === 0)
            }
            className="p-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white shadow-lg shadow-indigo-600/20 transition shrink-0 cursor-pointer"
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </form>
      </div>

      {/* Image Lightbox */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 cursor-zoom-out"
        >
          <img
            src={lightboxUrl}
            alt="Preview"
            className="max-w-full max-h-[90vh] rounded-xl shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
