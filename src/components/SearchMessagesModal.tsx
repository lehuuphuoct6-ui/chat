import { useEffect, useState } from 'react';
import { X, Search, Loader2, MessageSquare } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { SearchMessageHit } from '../types/database';
import { Avatar } from './Avatar';
import { formatRelativeTime } from '../lib/format';

interface SearchMessagesModalProps {
  currentConversationId?: string | null;
  currentConversationTitle?: string | null;
  defaultScopeCurrent?: boolean;
  onClose: () => void;
  onJumpToMessage: (conversationId: string, messageId: string) => void;
}

export function SearchMessagesModal({
  currentConversationId,
  currentConversationTitle,
  defaultScopeCurrent = false,
  onClose,
  onJumpToMessage,
}: SearchMessagesModalProps) {
  const [query, setQuery] = useState('');
  const [scopeCurrent, setScopeCurrent] = useState(
    Boolean(defaultScopeCurrent && currentConversationId)
  );
  const [hits, setHits] = useState<SearchMessageHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      const { data, error } = await supabase.rpc('search_messages', {
        p_query: trimmed,
        p_conversation_id:
          scopeCurrent && currentConversationId
            ? currentConversationId
            : undefined,
        p_limit: 40,
        p_offset: 0,
      });

      if (!cancelled) {
        if (!error && data) {
          setHits(data);
        }
        setLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, scopeCurrent, currentConversationId]);

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              Tìm kiếm tin nhắn
            </h2>
            <p className="text-xs text-slate-400">
              Hỗ trợ tiếng Việt có dấu, không dấu (kể cả đ/d) và gõ gần đúng
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3 flex-1 overflow-hidden flex flex-col">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nhập từ khóa cần tìm (ví dụ: hen gap toi nay)..."
              className="w-full pl-10 pr-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {currentConversationId && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setScopeCurrent(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                  !scopeCurrent
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                Tất cả hội thoại
              </button>
              <button
                type="button"
                onClick={() => setScopeCurrent(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition truncate max-w-xs cursor-pointer ${
                  scopeCurrent
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                Trong: {currentConversationTitle || 'Phòng hiện tại'}
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70 border border-slate-800/70 rounded-xl bg-slate-950/40">
            {loading ? (
              <div className="py-12 flex items-center justify-center text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Đang tìm tin nhắn...
              </div>
            ) : !query.trim() ? (
              <div className="py-12 text-center text-slate-500 text-sm px-4 flex flex-col items-center gap-2">
                <MessageSquare className="w-7 h-7 text-slate-600" />
                Nhập từ khóa bất kỳ để tra cứu nhanh lịch sử tin nhắn.
              </div>
            ) : hits.length === 0 ? (
              <div className="py-12 text-center text-slate-500 text-sm px-4">
                Không tìm thấy tin nhắn nào khớp với &ldquo;{query.trim()}&rdquo;.
              </div>
            ) : (
              hits.map((hit) => (
                <button
                  key={hit.message_id}
                  type="button"
                  onClick={() => {
                    onJumpToMessage(hit.conversation_id, hit.message_id);
                    onClose();
                  }}
                  className="w-full p-3.5 flex items-start gap-3 hover:bg-slate-800/50 transition text-left cursor-pointer"
                >
                  <Avatar
                    name={hit.sender_name}
                    url={hit.sender_avatar_url}
                    seed={hit.sender_id}
                    size="sm"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-indigo-300 truncate">
                        {hit.conversation_title || 'Hội thoại'}
                      </span>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        {formatRelativeTime(hit.created_at)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {hit.sender_name || 'Người dùng'}:
                    </div>
                    <div className="text-sm text-slate-100 mt-0.5 line-clamp-2 break-words">
                      {hit.content}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
