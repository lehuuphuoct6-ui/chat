-- =============================================================================
-- 0002_rls_and_storage.sql
-- Row Level Security (RLS), Phân quyền tối thiểu & Storage Bucket policies
-- =============================================================================

-- =============================================================================
-- 1. Helper SECURITY DEFINER functions đặt trong schema private (không lộ ra Data API)
-- Luôn kiểm tra (SELECT auth.uid()) bên trong để tránh lỗ hổng dò thông tin
-- =============================================================================
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.is_conversation_member(p_conversation_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_members cm
    WHERE cm.conversation_id = p_conversation_id
      AND cm.user_id = (SELECT auth.uid())
      AND cm.left_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION private.is_conversation_admin(p_conversation_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_members cm
    WHERE cm.conversation_id = p_conversation_id
      AND cm.user_id = (SELECT auth.uid())
      AND cm.left_at IS NULL
      AND cm.role IN ('owner', 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION private.is_blocked_between(
  p_user_a UUID,
  p_user_b UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_blocks b
    WHERE (b.blocker_id = p_user_a AND b.blocked_id = p_user_b)
       OR (b.blocker_id = p_user_b AND b.blocked_id = p_user_a)
  );
$$;

REVOKE ALL ON FUNCTION private.is_conversation_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_conversation_member(UUID) TO authenticated;

REVOKE ALL ON FUNCTION private.is_conversation_admin(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_conversation_admin(UUID) TO authenticated;

REVOKE ALL ON FUNCTION private.is_blocked_between(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 2. Grants cho Data API & Bật RLS trên tất cả bảng
-- =============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, UPDATE ON public.conversations TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.conversation_members TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT SELECT, INSERT ON public.message_attachments TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.message_reactions TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.user_blocks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_devices TO authenticated;

-- Giới hạn cột được phép UPDATE trực tiếp trên conversation_members & messages
REVOKE UPDATE ON public.conversation_members FROM authenticated;
GRANT UPDATE (nickname, is_muted, is_pinned, is_archived)
  ON public.conversation_members TO authenticated;

REVOKE UPDATE ON public.messages FROM authenticated;
GRANT UPDATE (content, is_edited, edited_at, deleted_at)
  ON public.messages TO authenticated;

ALTER TABLE public.profiles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_attachments  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reactions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices         ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- 3. Policies: profiles (bọc (SELECT auth.uid()) để cache initPlan)
-- =============================================================================
DROP POLICY IF EXISTS profiles_select_authenticated ON public.profiles;
CREATE POLICY profiles_select_authenticated
  ON public.profiles FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own
  ON public.profiles FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

-- =============================================================================
-- 4. Policies: conversations
-- =============================================================================
DROP POLICY IF EXISTS conversations_select_member ON public.conversations;
CREATE POLICY conversations_select_member
  ON public.conversations FOR SELECT
  TO authenticated
  USING (private.is_conversation_member(id));

DROP POLICY IF EXISTS conversations_update_admin ON public.conversations;
CREATE POLICY conversations_update_admin
  ON public.conversations FOR UPDATE
  TO authenticated
  USING (type = 'group' AND private.is_conversation_admin(id))
  WITH CHECK (type = 'group' AND private.is_conversation_admin(id));

-- =============================================================================
-- 5. Policies: conversation_members
-- =============================================================================
DROP POLICY IF EXISTS conv_members_select_same_room ON public.conversation_members;
CREATE POLICY conv_members_select_same_room
  ON public.conversation_members FOR SELECT
  TO authenticated
  USING (private.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS conv_members_update_self ON public.conversation_members;
CREATE POLICY conv_members_update_self
  ON public.conversation_members FOR UPDATE
  TO authenticated
  USING (user_id = (SELECT auth.uid()) AND left_at IS NULL)
  WITH CHECK (user_id = (SELECT auth.uid()) AND left_at IS NULL);

DROP POLICY IF EXISTS conv_members_insert_admin ON public.conversation_members;
CREATE POLICY conv_members_insert_admin
  ON public.conversation_members FOR INSERT
  TO authenticated
  WITH CHECK (
    private.is_conversation_admin(conversation_id)
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id AND c.type = 'group'
    )
  );

DROP POLICY IF EXISTS conv_members_delete_admin_or_self ON public.conversation_members;
CREATE POLICY conv_members_delete_admin_or_self
  ON public.conversation_members FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id AND c.type = 'group'
    )
    AND (
      user_id = (SELECT auth.uid())
      OR private.is_conversation_admin(conversation_id)
    )
  );

-- =============================================================================
-- 6. Policies: messages
-- =============================================================================
DROP POLICY IF EXISTS messages_select_member ON public.messages;
CREATE POLICY messages_select_member
  ON public.messages FOR SELECT
  TO authenticated
  USING (private.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS messages_insert_member ON public.messages;
CREATE POLICY messages_insert_member
  ON public.messages FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND private.is_conversation_member(conversation_id)
    AND type <> 'system'
  );

DROP POLICY IF EXISTS messages_update_sender ON public.messages;
CREATE POLICY messages_update_sender
  ON public.messages FOR UPDATE
  TO authenticated
  USING (
    sender_id = (SELECT auth.uid())
    AND private.is_conversation_member(conversation_id)
  )
  WITH CHECK (sender_id = (SELECT auth.uid()));

-- =============================================================================
-- 7. Policies: message_attachments
-- =============================================================================
DROP POLICY IF EXISTS attachments_select_member ON public.message_attachments;
CREATE POLICY attachments_select_member
  ON public.message_attachments FOR SELECT
  TO authenticated
  USING (private.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS attachments_insert_member ON public.message_attachments;
CREATE POLICY attachments_insert_member
  ON public.message_attachments FOR INSERT
  TO authenticated
  WITH CHECK (
    private.is_conversation_member(conversation_id)
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_id
        AND m.conversation_id = message_attachments.conversation_id
        AND m.sender_id = (SELECT auth.uid())
    )
  );

-- =============================================================================
-- 8. Policies: message_reactions
-- =============================================================================
DROP POLICY IF EXISTS reactions_select_member ON public.message_reactions;
CREATE POLICY reactions_select_member
  ON public.message_reactions FOR SELECT
  TO authenticated
  USING (private.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS reactions_insert_member ON public.message_reactions;
CREATE POLICY reactions_insert_member
  ON public.message_reactions FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND private.is_conversation_member(conversation_id)
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_id
        AND m.conversation_id = message_reactions.conversation_id
        AND m.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS reactions_delete_own ON public.message_reactions;
CREATE POLICY reactions_delete_own
  ON public.message_reactions FOR DELETE
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND private.is_conversation_member(conversation_id)
  );

-- =============================================================================
-- 9. Policies: user_blocks & user_devices
-- =============================================================================
DROP POLICY IF EXISTS blocks_manage_own ON public.user_blocks;
CREATE POLICY blocks_manage_own
  ON public.user_blocks FOR ALL
  TO authenticated
  USING (blocker_id = (SELECT auth.uid()))
  WITH CHECK (blocker_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS devices_manage_own ON public.user_devices;
CREATE POLICY devices_manage_own
  ON public.user_devices FOR ALL
  TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- =============================================================================
-- 10. Storage Buckets: chat-attachments (Private) & avatars (Public)
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'chat-attachments',
    'chat-attachments',
    false,
    26214400, -- 25 MB
    ARRAY[
      'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'video/mp4', 'video/webm',
      'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4',
      'application/pdf',
      'text/plain',
      'application/zip',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    ]
  ),
  (
    'avatars',
    'avatars',
    true,
    5242880, -- 5 MB
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  )
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policies cho chat-attachments: {conversation_id}/{message_or_random_id}/{file_name}
DROP POLICY IF EXISTS chat_files_select_member ON storage.objects;
CREATE POLICY chat_files_select_member
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'chat-attachments'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND private.is_conversation_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS chat_files_insert_member ON storage.objects;
CREATE POLICY chat_files_insert_member
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'chat-attachments'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND private.is_conversation_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS chat_files_delete_owner ON storage.objects;
CREATE POLICY chat_files_delete_owner
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'chat-attachments'
    AND owner = (SELECT auth.uid())
  );

-- Policies cho avatars: {user_id}/{file_name} (hỗ trợ cả upsert: SELECT + INSERT + UPDATE)
DROP POLICY IF EXISTS avatars_select_public ON storage.objects;
CREATE POLICY avatars_select_public
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS avatars_insert_own ON storage.objects;
CREATE POLICY avatars_insert_own
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

DROP POLICY IF EXISTS avatars_update_own ON storage.objects;
CREATE POLICY avatars_update_own
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

DROP POLICY IF EXISTS avatars_delete_own ON storage.objects;
CREATE POLICY avatars_delete_own
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
