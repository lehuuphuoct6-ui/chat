-- =============================================================================
-- 0003_functions_and_realtime.sql
-- RPC Functions (gọi từ client qua supabase.rpc(...)) & cấu hình Realtime
-- =============================================================================

-- =============================================================================
-- 1. Tạo hoặc lấy lại phòng chat 1-1 (chống trùng tuyệt đối bằng direct_key)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.get_or_create_direct_conversation(p_other_user_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_direct_key TEXT;
  v_conv_id UUID;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_other_user_id IS NULL OR p_other_user_id = v_me THEN
    RAISE EXCEPTION 'Invalid target user';
  END IF;
  IF private.is_blocked_between(v_me, p_other_user_id) THEN
    RAISE EXCEPTION 'Cannot start conversation due to block';
  END IF;

  v_direct_key := LEAST(v_me::text, p_other_user_id::text) || ':' || GREATEST(v_me::text, p_other_user_id::text);

  SELECT id INTO v_conv_id
  FROM public.conversations
  WHERE direct_key = v_direct_key;

  IF v_conv_id IS NOT NULL THEN
    UPDATE public.conversation_members
    SET left_at = NULL, is_archived = false
    WHERE conversation_id = v_conv_id
      AND user_id = v_me;
    RETURN v_conv_id;
  END IF;

  INSERT INTO public.conversations (type, direct_key, created_by)
  VALUES ('direct', v_direct_key, v_me)
  ON CONFLICT (direct_key) DO NOTHING
  RETURNING id INTO v_conv_id;

  IF v_conv_id IS NULL THEN
    SELECT id INTO v_conv_id
    FROM public.conversations
    WHERE direct_key = v_direct_key;
    RETURN v_conv_id;
  END IF;

  INSERT INTO public.conversation_members (conversation_id, user_id, role)
  VALUES
    (v_conv_id, v_me, 'member'),
    (v_conv_id, p_other_user_id, 'member')
  ON CONFLICT (conversation_id, user_id) DO NOTHING;

  RETURN v_conv_id;
END;
$$;

-- =============================================================================
-- 2. Tạo phòng chat nhóm
-- =============================================================================
CREATE OR REPLACE FUNCTION public.create_group_conversation(
  p_title TEXT,
  p_member_ids UUID[],
  p_avatar_url TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_conv_id UUID;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF trim(COALESCE(p_title, '')) = '' THEN
    RAISE EXCEPTION 'Group title is required';
  END IF;

  INSERT INTO public.conversations (type, title, avatar_url, created_by)
  VALUES ('group', trim(p_title), NULLIF(trim(p_avatar_url), ''), v_me)
  RETURNING id INTO v_conv_id;

  INSERT INTO public.conversation_members (conversation_id, user_id, role)
  VALUES (v_conv_id, v_me, 'owner');

  INSERT INTO public.conversation_members (conversation_id, user_id, role)
  SELECT DISTINCT v_conv_id, uid, 'member'
  FROM unnest(COALESCE(p_member_ids, ARRAY[]::UUID[])) AS uid
  WHERE uid IS NOT NULL
    AND uid <> v_me
    AND NOT private.is_blocked_between(v_me, uid)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;

  INSERT INTO public.messages (conversation_id, sender_id, type, content)
  VALUES (v_conv_id, v_me, 'system', 'Đã tạo nhóm "' || trim(p_title) || '"');

  RETURN v_conv_id;
END;
$$;

-- =============================================================================
-- 3. Thêm thành viên vào nhóm & Rời nhóm
-- =============================================================================
CREATE OR REPLACE FUNCTION public.add_group_members(
  p_conversation_id UUID,
  p_member_ids UUID[]
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_conv_type TEXT;
  v_added INT := 0;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT type INTO v_conv_type
  FROM public.conversations
  WHERE id = p_conversation_id;

  IF v_conv_type IS DISTINCT FROM 'group' THEN
    RAISE EXCEPTION 'Only group conversations support adding members';
  END IF;

  IF NOT private.is_conversation_admin(p_conversation_id) THEN
    RAISE EXCEPTION 'Only group owner or admin can add members';
  END IF;

  WITH inserted AS (
    INSERT INTO public.conversation_members (conversation_id, user_id, role, left_at)
    SELECT DISTINCT p_conversation_id, uid, 'member', NULL
    FROM unnest(COALESCE(p_member_ids, ARRAY[]::UUID[])) AS uid
    WHERE uid IS NOT NULL
      AND uid <> v_me
      AND NOT private.is_blocked_between(v_me, uid)
    ON CONFLICT (conversation_id, user_id)
    DO UPDATE SET left_at = NULL
    WHERE public.conversation_members.left_at IS NOT NULL
    RETURNING user_id
  )
  SELECT COUNT(*)::int INTO v_added FROM inserted;

  IF v_added > 0 THEN
    INSERT INTO public.messages (conversation_id, sender_id, type, content)
    VALUES (
      p_conversation_id,
      v_me,
      'system',
      'Đã thêm ' || v_added || ' thành viên vào nhóm'
    );
  END IF;

  RETURN v_added;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_group_conversation(p_conversation_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_conv_type TEXT;
  v_my_role TEXT;
  v_my_name TEXT;
  v_next_owner UUID;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT type INTO v_conv_type
  FROM public.conversations
  WHERE id = p_conversation_id;

  IF v_conv_type IS DISTINCT FROM 'group' THEN
    RAISE EXCEPTION 'Only group conversations support leaving';
  END IF;

  SELECT role INTO v_my_role
  FROM public.conversation_members
  WHERE conversation_id = p_conversation_id
    AND user_id = v_me
    AND left_at IS NULL;

  IF v_my_role IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.conversation_members
  SET left_at = now(), role = 'member'
  WHERE conversation_id = p_conversation_id
    AND user_id = v_me;

  IF v_my_role = 'owner' THEN
    SELECT user_id INTO v_next_owner
    FROM public.conversation_members
    WHERE conversation_id = p_conversation_id
      AND left_at IS NULL
    ORDER BY (role = 'admin') DESC, joined_at ASC
    LIMIT 1;

    IF v_next_owner IS NOT NULL THEN
      UPDATE public.conversation_members
      SET role = 'owner'
      WHERE conversation_id = p_conversation_id
        AND user_id = v_next_owner;
    END IF;
  END IF;

  SELECT display_name INTO v_my_name FROM public.profiles WHERE id = v_me;

  INSERT INTO public.messages (conversation_id, sender_id, type, content)
  VALUES (
    p_conversation_id,
    v_me,
    'system',
    COALESCE(v_my_name, 'Một thành viên') || ' đã rời nhóm'
  );
END;
$$;

-- =============================================================================
-- 4. Gửi tin nhắn (hỗ trợ reply & đính kèm file atomic)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.send_message(
  p_conversation_id UUID,
  p_content TEXT,
  p_type TEXT DEFAULT 'text',
  p_reply_to_id UUID DEFAULT NULL,
  p_attachments JSONB DEFAULT '[]'::jsonb
)
RETURNS public.messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_conv_type TEXT;
  v_other_user UUID;
  v_message public.messages;
  v_att JSONB;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT private.is_conversation_member(p_conversation_id) THEN
    RAISE EXCEPTION 'Not a member of this conversation';
  END IF;
  IF p_type = 'system' THEN
    RAISE EXCEPTION 'Cannot send system messages from client';
  END IF;
  IF p_type = 'text' AND trim(COALESCE(p_content, '')) = '' THEN
    RAISE EXCEPTION 'Message content cannot be empty';
  END IF;

  SELECT type INTO v_conv_type
  FROM public.conversations
  WHERE id = p_conversation_id;

  IF v_conv_type = 'direct' THEN
    SELECT user_id INTO v_other_user
    FROM public.conversation_members
    WHERE conversation_id = p_conversation_id
      AND user_id <> v_me
    LIMIT 1;

    IF v_other_user IS NOT NULL AND private.is_blocked_between(v_me, v_other_user) THEN
      RAISE EXCEPTION 'Cannot send message due to block';
    END IF;

    -- Tự động khôi phục hiển thị nếu bên kia từng ẩn đoạn chat
    UPDATE public.conversation_members
    SET is_archived = false, left_at = NULL
    WHERE conversation_id = p_conversation_id
      AND user_id = v_other_user
      AND (is_archived = true OR left_at IS NOT NULL);
  END IF;

  IF p_reply_to_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.messages
    WHERE id = p_reply_to_id AND conversation_id = p_conversation_id
  ) THEN
    RAISE EXCEPTION 'Reply target message not found in this conversation';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_id, type, content, reply_to_id)
  VALUES (p_conversation_id, v_me, p_type, p_content, p_reply_to_id)
  RETURNING * INTO v_message;

  IF jsonb_typeof(p_attachments) = 'array' AND jsonb_array_length(p_attachments) > 0 THEN
    FOR v_att IN SELECT * FROM jsonb_array_elements(p_attachments)
    LOOP
      IF COALESCE(v_att ->> 'storage_path', '') NOT LIKE (p_conversation_id::text || '/%') THEN
        RAISE EXCEPTION 'Invalid attachment storage_path for this conversation';
      END IF;

      INSERT INTO public.message_attachments (
        message_id,
        conversation_id,
        storage_path,
        file_name,
        mime_type,
        file_size,
        width,
        height,
        duration_seconds,
        thumbnail_path
      ) VALUES (
        v_message.id,
        p_conversation_id,
        v_att ->> 'storage_path',
        COALESCE(v_att ->> 'file_name', 'file'),
        v_att ->> 'mime_type',
        NULLIF(v_att ->> 'file_size', '')::bigint,
        NULLIF(v_att ->> 'width', '')::int,
        NULLIF(v_att ->> 'height', '')::int,
        NULLIF(v_att ->> 'duration_seconds', '')::numeric,
        v_att ->> 'thumbnail_path'
      );
    END LOOP;
  END IF;

  RETURN v_message;
END;
$$;

-- =============================================================================
-- 5. Sửa tin nhắn & Thu hồi tin nhắn
-- =============================================================================
CREATE OR REPLACE FUNCTION public.edit_message(
  p_message_id UUID,
  p_content TEXT
)
RETURNS public.messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_msg public.messages;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF trim(COALESCE(p_content, '')) = '' THEN
    RAISE EXCEPTION 'Message content cannot be empty';
  END IF;

  SELECT * INTO v_msg FROM public.messages WHERE id = p_message_id;
  IF v_msg.id IS NULL THEN
    RAISE EXCEPTION 'Message not found';
  END IF;
  IF v_msg.sender_id IS DISTINCT FROM v_me THEN
    RAISE EXCEPTION 'Only sender can edit message';
  END IF;
  IF v_msg.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot edit a revoked message';
  END IF;
  IF v_msg.type <> 'text' THEN
    RAISE EXCEPTION 'Only text messages can be edited';
  END IF;
  IF NOT private.is_conversation_member(v_msg.conversation_id) THEN
    RAISE EXCEPTION 'Not a member of this conversation';
  END IF;

  UPDATE public.messages
  SET
    content   = trim(p_content),
    is_edited = true,
    edited_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_msg;

  RETURN v_msg;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_message(p_message_id UUID)
RETURNS public.messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_msg public.messages;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_msg FROM public.messages WHERE id = p_message_id;
  IF v_msg.id IS NULL THEN
    RAISE EXCEPTION 'Message not found';
  END IF;
  IF v_msg.sender_id IS DISTINCT FROM v_me THEN
    RAISE EXCEPTION 'Only sender can revoke message';
  END IF;
  IF v_msg.deleted_at IS NOT NULL THEN
    RETURN v_msg;
  END IF;
  IF NOT private.is_conversation_member(v_msg.conversation_id) THEN
    RAISE EXCEPTION 'Not a member of this conversation';
  END IF;

  DELETE FROM public.message_reactions WHERE message_id = p_message_id;
  DELETE FROM public.message_attachments WHERE message_id = p_message_id;

  UPDATE public.messages
  SET
    content    = NULL,
    deleted_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_msg;

  RETURN v_msg;
END;
$$;

-- =============================================================================
-- 6. Toggle reaction (thả / gỡ emoji atomic)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.toggle_reaction(
  p_message_id UUID,
  p_emoji TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_conv_id UUID;
  v_deleted_at TIMESTAMPTZ;
  v_emoji TEXT := trim(COALESCE(p_emoji, ''));
  v_exists BOOLEAN;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF char_length(v_emoji) NOT BETWEEN 1 AND 32 THEN
    RAISE EXCEPTION 'Invalid emoji';
  END IF;

  SELECT conversation_id, deleted_at
  INTO v_conv_id, v_deleted_at
  FROM public.messages
  WHERE id = p_message_id;

  IF v_conv_id IS NULL OR v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Message not found or deleted';
  END IF;
  IF NOT private.is_conversation_member(v_conv_id) THEN
    RAISE EXCEPTION 'Not a member of this conversation';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.message_reactions
    WHERE message_id = p_message_id
      AND user_id = v_me
      AND emoji = v_emoji
  ) INTO v_exists;

  IF v_exists THEN
    DELETE FROM public.message_reactions
    WHERE message_id = p_message_id
      AND user_id = v_me
      AND emoji = v_emoji;
    RETURN jsonb_build_object(
      'action', 'removed',
      'message_id', p_message_id,
      'conversation_id', v_conv_id,
      'emoji', v_emoji
    );
  ELSE
    INSERT INTO public.message_reactions (message_id, conversation_id, user_id, emoji)
    VALUES (p_message_id, v_conv_id, v_me, v_emoji);
    RETURN jsonb_build_object(
      'action', 'added',
      'message_id', p_message_id,
      'conversation_id', v_conv_id,
      'emoji', v_emoji
    );
  END IF;
END;
$$;

-- =============================================================================
-- 7. Đánh dấu đã đọc & Cập nhật last_seen_at
-- =============================================================================
CREATE OR REPLACE FUNCTION public.mark_conversation_read(
  p_conversation_id UUID,
  p_message_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_read_msg_id UUID;
  v_read_at TIMESTAMPTZ;
  v_remaining INT;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT private.is_conversation_member(p_conversation_id) THEN
    RAISE EXCEPTION 'Not a member of this conversation';
  END IF;

  IF p_message_id IS NOT NULL THEN
    SELECT id, created_at INTO v_read_msg_id, v_read_at
    FROM public.messages
    WHERE id = p_message_id AND conversation_id = p_conversation_id;
  ELSE
    SELECT id, created_at INTO v_read_msg_id, v_read_at
    FROM public.messages
    WHERE conversation_id = p_conversation_id
    ORDER BY created_at DESC, id DESC
    LIMIT 1;
  END IF;

  IF v_read_at IS NULL THEN
    v_read_at := now();
    v_remaining := 0;
  ELSE
    SELECT COUNT(*)::int INTO v_remaining
    FROM public.messages m
    WHERE m.conversation_id = p_conversation_id
      AND m.type <> 'system'
      AND m.sender_id IS DISTINCT FROM v_me
      AND m.created_at > v_read_at;
  END IF;

  UPDATE public.conversation_members
  SET
    last_read_message_id = COALESCE(v_read_msg_id, last_read_message_id),
    last_read_at         = GREATEST(COALESCE(last_read_at, '-infinity'::timestamptz), v_read_at),
    unread_count         = v_remaining
  WHERE conversation_id = p_conversation_id
    AND user_id = v_me;
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_last_seen()
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.profiles
  SET last_seen_at = now()
  WHERE id = (SELECT auth.uid());
$$;

-- =============================================================================
-- 8. Lấy danh sách hội thoại cho sidebar (1 query duy nhất)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.get_my_conversations(
  p_limit INT DEFAULT 30,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (
  conversation_id        UUID,
  type                   TEXT,
  title                  TEXT,
  avatar_url             TEXT,
  my_role                TEXT,
  member_count           INT,
  other_user_id          UUID,
  other_user_username    TEXT,
  other_user_last_seen   TIMESTAMPTZ,
  unread_count           INT,
  is_muted               BOOLEAN,
  is_pinned              BOOLEAN,
  last_message_id        UUID,
  last_message_sender_id UUID,
  last_message_type      TEXT,
  last_message_preview   TEXT,
  last_message_at        TIMESTAMPTZ,
  created_at             TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id AS conversation_id,
    c.type,
    CASE
      WHEN c.type = 'direct' THEN COALESCE(other_member.nickname, other_profile.display_name, 'Người dùng')
      ELSE c.title
    END AS title,
    CASE
      WHEN c.type = 'direct' THEN other_profile.avatar_url
      ELSE c.avatar_url
    END AS avatar_url,
    cm.role AS my_role,
    (
      SELECT COUNT(*)::int
      FROM public.conversation_members m_cnt
      WHERE m_cnt.conversation_id = c.id
        AND m_cnt.left_at IS NULL
    ) AS member_count,
    CASE WHEN c.type = 'direct' THEN other_profile.id ELSE NULL END AS other_user_id,
    CASE WHEN c.type = 'direct' THEN other_profile.username ELSE NULL END AS other_user_username,
    CASE WHEN c.type = 'direct' THEN other_profile.last_seen_at ELSE NULL END AS other_user_last_seen,
    cm.unread_count,
    cm.is_muted,
    cm.is_pinned,
    c.last_message_id,
    c.last_message_sender_id,
    c.last_message_type,
    c.last_message_preview,
    c.last_message_at,
    c.created_at
  FROM public.conversation_members cm
  JOIN public.conversations c
    ON c.id = cm.conversation_id
  LEFT JOIN LATERAL (
    SELECT m2.user_id, m2.nickname
    FROM public.conversation_members m2
    WHERE c.type = 'direct'
      AND m2.conversation_id = c.id
      AND m2.user_id <> (SELECT auth.uid())
    LIMIT 1
  ) other_member ON true
  LEFT JOIN public.profiles other_profile
    ON other_profile.id = other_member.user_id
  WHERE cm.user_id = (SELECT auth.uid())
    AND cm.left_at IS NULL
    AND cm.is_archived = false
  ORDER BY
    cm.is_pinned DESC,
    COALESCE(c.last_message_at, c.created_at) DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 100)
  OFFSET GREATEST(p_offset, 0);
$$;

-- =============================================================================
-- 9. Tìm kiếm tin nhắn tiếng Việt (có dấu & không dấu, chịu lỗi gõ nhẹ)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.search_messages(
  p_query TEXT,
  p_conversation_id UUID DEFAULT NULL,
  p_limit INT DEFAULT 30,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (
  message_id         UUID,
  conversation_id    UUID,
  conversation_title TEXT,
  sender_id          UUID,
  sender_name        TEXT,
  sender_avatar_url  TEXT,
  type               TEXT,
  content            TEXT,
  created_at         TIMESTAMPTZ,
  rank               REAL
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_norm TEXT := public.normalize_search_text(p_query);
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF char_length(v_norm) < 1 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    m.id AS message_id,
    m.conversation_id,
    CASE
      WHEN c.type = 'direct' THEN (
        SELECT p2.display_name
        FROM public.conversation_members m2
        JOIN public.profiles p2 ON p2.id = m2.user_id
        WHERE m2.conversation_id = c.id AND m2.user_id <> v_me
        LIMIT 1
      )
      ELSE c.title
    END AS conversation_title,
    m.sender_id,
    p.display_name AS sender_name,
    p.avatar_url AS sender_avatar_url,
    m.type,
    m.content,
    m.created_at,
    extensions.similarity(m.search_text, v_norm) AS rank
  FROM public.messages m
  JOIN public.conversation_members cm
    ON cm.conversation_id = m.conversation_id
   AND cm.user_id = v_me
   AND cm.left_at IS NULL
  JOIN public.conversations c
    ON c.id = m.conversation_id
  LEFT JOIN public.profiles p
    ON p.id = m.sender_id
  WHERE m.deleted_at IS NULL
    AND m.type <> 'system'
    AND (p_conversation_id IS NULL OR m.conversation_id = p_conversation_id)
    AND (
      m.search_text ILIKE '%' || v_norm || '%'
      OR (char_length(v_norm) >= 3 AND m.search_text OPERATOR(extensions.%) v_norm)
    )
  ORDER BY
    (m.search_text ILIKE '%' || v_norm || '%') DESC,
    rank DESC,
    m.created_at DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 100)
  OFFSET GREATEST(p_offset, 0);
END;
$$;

-- =============================================================================
-- 10. Tìm kiếm / gợi ý người dùng tiếng Việt không dấu
-- (Nếu p_query rỗng, trả về danh sách người dùng gần đây để dễ bắt đầu chat)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.search_profiles(
  p_query TEXT DEFAULT '',
  p_limit INT DEFAULT 20
)
RETURNS TABLE (
  id           UUID,
  username     TEXT,
  display_name TEXT,
  avatar_url   TEXT,
  bio          TEXT,
  last_seen_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private, extensions
AS $$
DECLARE
  v_me UUID := (SELECT auth.uid());
  v_norm TEXT := public.normalize_search_text(p_query);
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF char_length(v_norm) < 1 THEN
    RETURN QUERY
    SELECT
      p.id,
      p.username,
      p.display_name,
      p.avatar_url,
      p.bio,
      p.last_seen_at
    FROM public.profiles p
    WHERE p.id <> v_me
      AND NOT private.is_blocked_between(v_me, p.id)
    ORDER BY p.last_seen_at DESC NULLS LAST, p.created_at DESC
    LIMIT LEAST(GREATEST(p_limit, 1), 50);
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.username,
    p.display_name,
    p.avatar_url,
    p.bio,
    p.last_seen_at
  FROM public.profiles p
  WHERE p.id <> v_me
    AND NOT private.is_blocked_between(v_me, p.id)
    AND (
      p.search_text ILIKE '%' || v_norm || '%'
      OR (char_length(v_norm) >= 3 AND p.search_text OPERATOR(extensions.%) v_norm)
    )
  ORDER BY
    (p.search_text ILIKE v_norm || '%') DESC,
    extensions.similarity(p.search_text, v_norm) DESC,
    p.display_name ASC
  LIMIT LEAST(GREATEST(p_limit, 1), 50);
END;
$$;

-- =============================================================================
-- 11. Bật Realtime cho các bảng cần lắng nghe thay đổi
-- =============================================================================
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'messages',
    'message_reactions',
    'conversations',
    'conversation_members'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY v_tables
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END LOOP;
  END IF;
END;
$$;

-- =============================================================================
-- 12. Phân quyền thực thi RPC (chỉ cho phép authenticated)
-- =============================================================================
REVOKE EXECUTE ON FUNCTION public.get_or_create_direct_conversation(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.create_group_conversation(TEXT, UUID[], TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.add_group_members(UUID, UUID[]) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.leave_group_conversation(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.send_message(UUID, TEXT, TEXT, UUID, JSONB) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.edit_message(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.revoke_message(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.toggle_reaction(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.mark_conversation_read(UUID, UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.touch_last_seen() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_my_conversations(INT, INT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.search_messages(TEXT, UUID, INT, INT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.search_profiles(TEXT, INT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_or_create_direct_conversation(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_group_conversation(TEXT, UUID[], TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_group_members(UUID, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_group_conversation(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_message(UUID, TEXT, TEXT, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_message(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_message(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_reaction(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.touch_last_seen() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_conversations(INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_messages(TEXT, UUID, INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_profiles(TEXT, INT) TO authenticated;
