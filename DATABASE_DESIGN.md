# Thiết kế Database Web Nhắn Tin (Supabase / PostgreSQL)

Bộ migration SQL đã được đẩy trực tiếp lên project Supabase **`web-nhan-tin`** (`huhjohqpzsfvfwragwgy` — Singapore `ap-southeast-1`) và lưu trong thư mục `supabase/migrations/`:

1. [0001_chat_schema.sql](supabase/migrations/0001_chat_schema.sql) — Extensions (`pgcrypto`, `unaccent`, `pg_trgm` trong schema `extensions`), 8 bảng, triggers đồng bộ & toàn bộ FK/GIN indexes.
2. [0002_rls_and_storage.sql](supabase/migrations/0002_rls_and_storage.sql) — Row Level Security (RLS), helper trong schema `private` tránh đệ quy, Storage buckets `chat-attachments` (private) & `avatars` (public).
3. [0003_functions_and_realtime.sql](supabase/migrations/0003_functions_and_realtime.sql) — Các RPC function (chat 1-1, nhóm, thêm/rời nhóm, gửi/sửa/thu hồi tin, reaction, đọc tin, tìm kiếm tiếng Việt) & bật Supabase Realtime.
4. [0004_harden_definer_scope.sql](supabase/migrations/0004_harden_definer_scope.sql) — Cô lập các trigger `SECURITY DEFINER` nội bộ sang schema `private` và hạ đặc quyền các RPC đủ điều kiện xuống `SECURITY INVOKER`.

---

## Sơ đồ quan hệ dữ liệu (ERD)

```mermaid
erDiagram
    PROFILES ||--o{ CONVERSATION_MEMBERS : joins
    CONVERSATIONS ||--o{ CONVERSATION_MEMBERS : has
    CONVERSATIONS ||--o{ MESSAGES : contains
    PROFILES ||--o{ MESSAGES : sends
    MESSAGES ||--o{ MESSAGE_ATTACHMENTS : has
    MESSAGES ||--o{ MESSAGE_REACTIONS : has
    PROFILES ||--o{ MESSAGE_REACTIONS : reacts
    PROFILES ||--o{ USER_BLOCKS : blocks
    PROFILES ||--o{ USER_DEVICES : registers

    PROFILES {
        uuid id PK
        text username UK
        text display_name
        text avatar_url
        timestamptz last_seen_at
        text search_text
    }

    CONVERSATIONS {
        uuid id PK
        text type "direct | group"
        text title
        text direct_key UK
        uuid last_message_id FK
        text last_message_preview
        timestamptz last_message_at
    }

    CONVERSATION_MEMBERS {
        uuid conversation_id PK
        uuid user_id PK
        text role "owner | admin | member"
        uuid last_read_message_id FK
        timestamptz last_read_at
        int unread_count
        boolean is_muted
        boolean is_pinned
        boolean is_archived
    }

    MESSAGES {
        uuid id PK
        uuid conversation_id FK
        uuid sender_id FK
        text type "text | image | video | file | audio | system"
        text content
        uuid reply_to_id FK
        text search_text
        boolean is_edited
        timestamptz deleted_at
        timestamptz created_at
    }

    MESSAGE_ATTACHMENTS {
        uuid id PK
        uuid message_id FK
        uuid conversation_id FK
        text storage_path
        text file_name
        text mime_type
        bigint file_size
    }

    MESSAGE_REACTIONS {
        uuid message_id PK
        uuid user_id PK
        text emoji PK
        uuid conversation_id FK
        timestamptz created_at
    }

    USER_BLOCKS {
        uuid blocker_id PK
        uuid blocked_id PK
        timestamptz created_at
    }

    USER_DEVICES {
        uuid id PK
        uuid user_id FK
        text platform "web | ios | android"
        text push_token UK
    }
```

---

## Cách cài đặt lên Supabase

### Cách 1: Dán trực tiếp vào Supabase SQL Editor
Chạy lần lượt đúng thứ tự:
1. `0001_chat_schema.sql`
2. `0002_rls_and_storage.sql`
3. `0003_functions_and_realtime.sql`

### Cách 2: Dùng Supabase CLI
```bash
supabase link --project-ref <PROJECT_REF>
supabase db push
```

---

## Các quyết định kỹ thuật quan trọng

* **Chống trùng phòng chat 1-1:** Cột `direct_key` có dạng `min(uid):max(uid)` kèm `UNIQUE`. RPC `get_or_create_direct_conversation` xử lý an toàn cả khi 2 người bấm nhắn cùng lúc (`ON CONFLICT DO NOTHING`).
* **Tìm kiếm tiếng Việt không dấu & gõ gần đúng:** Trigger tự lưu `search_text = lower(unaccent(content))` + chỉ mục GIN `pg_trgm`. RPC `search_messages` tìm được cả có dấu, không dấu và chịu lỗi chính tả nhẹ mà không cần Algolia/Meilisearch.
* **Tránh lỗi đệ quy RLS:** Hàm `is_conversation_member()` và `is_conversation_admin()` dùng `SECURITY DEFINER` nên không gặp lỗi `infinite recursion detected in policy` trên `conversation_members`.
* **Reaction sạch & không đụng độ ghi:** Tách bảng `message_reactions` với khóa chính `(message_id, user_id, emoji)` + RPC `toggle_reaction` thực hiện atomic.
* **Sidebar siêu nhanh:** `conversations` lưu snapshot tin nhắn cuối (`last_message_*`), còn `conversation_members.unread_count` được trigger cập nhật khi có tin mới và reset/tính lại qua `mark_conversation_read`.
* **Thu hồi tin nhắn (soft delete):** Đặt `deleted_at` và xóa `search_text` để không còn xuất hiện trong kết quả tìm kiếm hay preview sidebar.
* **File đính kèm riêng tư:** Bucket `chat-attachments` đặt `public = false`, đường dẫn `{conversation_id}/{message_id}/{file_name}`, chỉ thành viên phòng chat mới đọc/upload được qua Signed URL.

---

## Mẫu code gọi từ Frontend (`@supabase/supabase-js`)

### 1. Danh sách hội thoại & tạo chat 1-1
```ts
// Danh sách sidebar
const { data: conversations } = await supabase.rpc('get_my_conversations', {
  p_limit: 20,
  p_offset: 0,
});

// Mở hoặc tạo chat 1-1
const { data: conversationId } = await supabase.rpc(
  'get_or_create_direct_conversation',
  { p_other_user_id: targetUserId }
);
```

### 2. Tải lịch sử tin nhắn (cursor pagination)
```ts
let query = supabase
  .from('messages')
  .select(`
    id, conversation_id, sender_id, type, content, reply_to_id,
    is_edited, edited_at, deleted_at, created_at,
    message_attachments (*),
    message_reactions (emoji, user_id)
  `)
  .eq('conversation_id', conversationId)
  .order('created_at', { ascending: false })
  .order('id', { ascending: false })
  .limit(30);

if (cursorCreatedAt) {
  query = query.lt('created_at', cursorCreatedAt);
}

const { data: messages } = await query;
```

### 3. Gửi tin nhắn & thả reaction
```ts
// Gửi tin nhắn văn bản
await supabase.rpc('send_message', {
  p_conversation_id: conversationId,
  p_content: 'Chào bạn!',
  p_type: 'text',
  p_reply_to_id: replyToId ?? null,
});

// Toggle reaction
await supabase.rpc('toggle_reaction', {
  p_message_id: messageId,
  p_emoji: '❤️',
});

// Đánh dấu đã đọc
await supabase.rpc('mark_conversation_read', {
  p_conversation_id: conversationId,
});
```

### 4. Tìm kiếm tin nhắn tiếng Việt
```ts
// Tìm trong tất cả hội thoại (hoặc truyền p_conversation_id để lọc 1 phòng)
const { data: hits } = await supabase.rpc('search_messages', {
  p_query: 'hen gap toi nay',
  p_conversation_id: null,
  p_limit: 30,
  p_offset: 0,
});
```

### 5. Realtime: Tin nhắn, Reaction, Typing & Online
```ts
const channel = supabase
  .channel(`room:${conversationId}`, {
    config: { presence: { key: currentUser.id } },
  })
  // Tin nhắn mới / sửa / thu hồi
  .on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'messages',
      filter: `conversation_id=eq.${conversationId}`,
    },
    (payload) => handleMessageChange(payload)
  )
  // Reaction
  .on(
    'postgres_changes',
    {
      event: '*',
      schema: 'public',
      table: 'message_reactions',
      filter: `conversation_id=eq.${conversationId}`,
    },
    (payload) => handleReactionChange(payload)
  )
  // Đang nhập... (không ghi xuống DB)
  .on('broadcast', { event: 'typing' }, ({ payload }) => {
    handleTypingIndicator(payload);
  })
  // Online / offline
  .on('presence', { event: 'sync' }, () => {
    const onlineUsers = channel.presenceState();
    console.log('Online:', onlineUsers);
  })
  .subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      await channel.track({ online_at: new Date().toISOString() });
    }
  });

// Phát sự kiện đang nhập
await channel.send({
  type: 'broadcast',
  event: 'typing',
  payload: { userId: currentUser.id, isTyping: true },
});
```

### 6. Upload & lấy Signed URL cho file đính kèm
```ts
const filePath = `${conversationId}/${crypto.randomUUID()}/${file.name}`;
const { error: uploadErr } = await supabase.storage
  .from('chat-attachments')
  .upload(filePath, file);

if (!uploadErr) {
  await supabase.rpc('send_message', {
    p_conversation_id: conversationId,
    p_content: file.name,
    p_type: file.type.startsWith('image/') ? 'image' : 'file',
    p_attachments: [
      {
        storage_path: filePath,
        file_name: file.name,
        mime_type: file.type,
        file_size: file.size,
      },
    ],
  });
}

// Tạo link xem file riêng tư (hết hạn sau 1 giờ)
const { data } = await supabase.storage
  .from('chat-attachments')
  .createSignedUrl(filePath, 3600);
```

---

## Lưu ý khi mở rộng (scale lớn)
* Khi nhóm có **vài trăm–hàng nghìn người online cùng lúc**, hãy chuyển từ `postgres_changes` sang đẩy event qua **Realtime Broadcast** (hoặc trigger `realtime.send`) để giảm tải kiểm tra RLS cho từng kết nối.
* Nếu cần **thông báo đẩy (push notification)** khi user đóng tab/app, giữ bảng `user_devices` và gọi **Firebase Cloud Messaging (FCM)** hoặc Web Push từ Supabase Edge Function / Database Webhook khi có dòng mới trong `messages`.
