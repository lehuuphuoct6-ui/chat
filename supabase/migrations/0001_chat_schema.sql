-- =============================================================================
-- 0001_chat_schema.sql
-- Schema database cho web nhắn tin trên Supabase (PostgreSQL)
-- Tính năng: Chat 1-1, nhóm, reaction, file đính kèm, tìm kiếm tiếng Việt,
--            đếm tin chưa đọc, trả lời tin nhắn, chặn người dùng, push token.
-- =============================================================================

-- 1. Schemas & Extensions (đặt extensions trong schema extensions theo chuẩn Supabase)
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS private;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- =============================================================================
-- 2. Helper functions cho tìm kiếm tiếng Việt (kể cả đ/Đ) & updated_at
-- =============================================================================
CREATE OR REPLACE FUNCTION public.normalize_search_text(p_input TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public, extensions
AS $$
BEGIN
  IF p_input IS NULL THEN
    RETURN '';
  END IF;
  RETURN translate(lower(extensions.unaccent(trim(p_input))), 'đĐ', 'dd');
END;
$$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 3. Bảng profiles (mở rộng từ auth.users của Supabase Auth)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id           UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username     TEXT UNIQUE,
  display_name TEXT NOT NULL,
  avatar_url   TEXT,
  bio          TEXT,
  last_seen_at TIMESTAMPTZ DEFAULT now(),
  search_text  TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT profiles_username_format CHECK (
    username IS NULL OR username ~ '^[a-zA-Z0-9_.-]{3,32}$'
  )
);

CREATE OR REPLACE FUNCTION public.trg_profiles_search_text()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.search_text = public.normalize_search_text(
    COALESCE(NEW.display_name, '') || ' ' || COALESCE(NEW.username, '')
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS profiles_set_search_text ON public.profiles;
CREATE TRIGGER profiles_set_search_text
  BEFORE INSERT OR UPDATE OF display_name, username ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_profiles_search_text();

-- Tự động tạo profile khi user đăng ký qua Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_base_username TEXT;
BEGIN
  v_base_username := regexp_replace(
    lower(split_part(COALESCE(NEW.email, ''), '@', 1)),
    '[^a-z0-9_.-]',
    '',
    'g'
  );
  IF char_length(v_base_username) < 3 THEN
    v_base_username := 'user_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
  ELSE
    v_base_username := left(v_base_username, 23) || '_' || substr(replace(NEW.id::text, '-', ''), 1, 6);
  END IF;

  INSERT INTO public.profiles (id, username, display_name, avatar_url)
  VALUES (
    NEW.id,
    v_base_username,
    COALESCE(
      NULLIF(trim(NEW.raw_user_meta_data ->> 'display_name'), ''),
      NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(trim(split_part(COALESCE(NEW.email, ''), '@', 1)), ''),
      'Người dùng'
    ),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'avatar_url'), '')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =============================================================================
-- 4. Bảng conversations (hội thoại 1-1 & nhóm)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.conversations (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type                    TEXT NOT NULL CHECK (type IN ('direct', 'group')),
  title                   TEXT,
  avatar_url              TEXT,
  -- Với chat 1-1: 'min_uuid:max_uuid' để chặn tạo trùng phòng chat
  direct_key              TEXT UNIQUE,
  created_by              UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- Snapshot tin nhắn cuối (denormalized để render danh sách chat cực nhanh)
  last_message_id         UUID,
  last_message_sender_id  UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_message_type       TEXT,
  last_message_preview    TEXT,
  last_message_at         TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT conversations_direct_key_check CHECK (
    (type = 'direct' AND direct_key IS NOT NULL)
    OR (type = 'group' AND direct_key IS NULL)
  )
);

DROP TRIGGER IF EXISTS conversations_set_updated_at ON public.conversations;
CREATE TRIGGER conversations_set_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =============================================================================
-- 5. Bảng conversation_members (thành viên phòng chat)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.conversation_members (
  conversation_id      UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id              UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role                 TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  nickname             TEXT,
  last_read_message_id UUID,
  last_read_at         TIMESTAMPTZ,
  unread_count         INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  is_muted             BOOLEAN NOT NULL DEFAULT false,
  is_pinned            BOOLEAN NOT NULL DEFAULT false,
  is_archived          BOOLEAN NOT NULL DEFAULT false,
  joined_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at              TIMESTAMPTZ,
  PRIMARY KEY (conversation_id, user_id)
);

-- =============================================================================
-- 6. Bảng messages (tin nhắn)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.messages (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id   UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id         UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  type              TEXT NOT NULL DEFAULT 'text'
                    CHECK (type IN ('text', 'image', 'video', 'file', 'audio', 'system')),
  content           TEXT,
  reply_to_id       UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  forwarded_from_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  search_text       TEXT NOT NULL DEFAULT '',
  is_edited         BOOLEAN NOT NULL DEFAULT false,
  edited_at         TIMESTAMPTZ,
  deleted_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Thêm khóa ngoại vòng sau khi bảng messages đã tồn tại
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'conversations_last_message_id_fkey'
  ) THEN
    ALTER TABLE public.conversations
      ADD CONSTRAINT conversations_last_message_id_fkey
      FOREIGN KEY (last_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'conversation_members_last_read_message_id_fkey'
  ) THEN
    ALTER TABLE public.conversation_members
      ADD CONSTRAINT conversation_members_last_read_message_id_fkey
      FOREIGN KEY (last_read_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;
  END IF;
END;
$$;

-- Trigger cập nhật search_text cho tìm kiếm tiếng Việt không dấu
CREATE OR REPLACE FUNCTION public.trg_messages_search_text()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.type = 'system' THEN
    NEW.search_text = '';
  ELSE
    NEW.search_text = public.normalize_search_text(NEW.content);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS messages_set_search_text ON public.messages;
CREATE TRIGGER messages_set_search_text
  BEFORE INSERT OR UPDATE OF content, deleted_at, type ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.trg_messages_search_text();

-- Trigger cập nhật snapshot tin nhắn cuối + tăng unread_count khi có tin nhắn mới
CREATE OR REPLACE FUNCTION public.trg_after_message_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_preview TEXT;
BEGIN
  v_preview := CASE
    WHEN NEW.type = 'text'   THEN left(COALESCE(NEW.content, ''), 200)
    WHEN NEW.type = 'image'  THEN '[Hình ảnh]'
    WHEN NEW.type = 'video'  THEN '[Video]'
    WHEN NEW.type = 'audio'  THEN '[Tin nhắn thoại]'
    WHEN NEW.type = 'file'   THEN '[Tệp đính kèm]'
    WHEN NEW.type = 'system' THEN left(COALESCE(NEW.content, ''), 200)
    ELSE ''
  END;

  UPDATE public.conversations
  SET
    last_message_id        = NEW.id,
    last_message_sender_id = NEW.sender_id,
    last_message_type      = NEW.type,
    last_message_preview   = v_preview,
    last_message_at        = NEW.created_at,
    updated_at             = now()
  WHERE id = NEW.conversation_id;

  IF NEW.type <> 'system' THEN
    UPDATE public.conversation_members
    SET unread_count = unread_count + 1
    WHERE conversation_id = NEW.conversation_id
      AND left_at IS NULL
      AND user_id IS DISTINCT FROM NEW.sender_id;

    IF NEW.sender_id IS NOT NULL THEN
      UPDATE public.conversation_members
      SET
        last_read_message_id = NEW.id,
        last_read_at         = NEW.created_at,
        unread_count         = 0
      WHERE conversation_id = NEW.conversation_id
        AND user_id = NEW.sender_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_message_inserted ON public.messages;
CREATE TRIGGER on_message_inserted
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.trg_after_message_insert();

-- Trigger đồng bộ snapshot khi sửa hoặc thu hồi (soft-delete) tin nhắn cuối
CREATE OR REPLACE FUNCTION public.trg_after_message_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    UPDATE public.conversations
    SET
      last_message_preview = 'Tin nhắn đã bị thu hồi',
      updated_at           = now()
    WHERE id = NEW.conversation_id
      AND last_message_id = NEW.id;
  ELSIF NEW.content IS DISTINCT FROM OLD.content AND NEW.type = 'text' AND NEW.deleted_at IS NULL THEN
    UPDATE public.conversations
    SET
      last_message_preview = left(COALESCE(NEW.content, ''), 200),
      updated_at           = now()
    WHERE id = NEW.conversation_id
      AND last_message_id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_message_updated ON public.messages;
CREATE TRIGGER on_message_updated
  AFTER UPDATE OF content, deleted_at ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.trg_after_message_update();

-- =============================================================================
-- 7. Bảng message_attachments (ảnh, video, file, voice)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.message_attachments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id       UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  conversation_id  UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  storage_path     TEXT NOT NULL,
  file_name        TEXT NOT NULL,
  mime_type        TEXT,
  file_size        BIGINT CHECK (file_size IS NULL OR file_size >= 0),
  width            INTEGER,
  height           INTEGER,
  duration_seconds NUMERIC(10, 2),
  thumbnail_path   TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- 8. Bảng message_reactions (thả cảm xúc)
-- REPLICA IDENTITY FULL để Realtime nhận đủ conversation_id khi DELETE reaction
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.message_reactions (
  message_id      UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji           TEXT NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 32),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, emoji)
);

ALTER TABLE public.message_reactions REPLICA IDENTITY FULL;

-- =============================================================================
-- 9. Bảng user_blocks (chặn người dùng) & user_devices (push token FCM/WebPush)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.user_blocks (
  blocker_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_no_self CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS public.user_devices (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  platform   TEXT NOT NULL CHECK (platform IN ('web', 'ios', 'android')),
  push_token TEXT NOT NULL UNIQUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS user_devices_set_updated_at ON public.user_devices;
CREATE TRIGGER user_devices_set_updated_at
  BEFORE UPDATE ON public.user_devices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =============================================================================
-- 10. Indexes tối ưu hiệu năng & đầy đủ cho toàn bộ Foreign Keys
-- =============================================================================
-- conversations FKs & sort
CREATE INDEX IF NOT EXISTS idx_conversations_created_by
  ON public.conversations (created_by);

CREATE INDEX IF NOT EXISTS idx_conversations_last_message_id
  ON public.conversations (last_message_id);

CREATE INDEX IF NOT EXISTS idx_conversations_last_message_sender_id
  ON public.conversations (last_message_sender_id);

CREATE INDEX IF NOT EXISTS idx_conversations_last_msg_at
  ON public.conversations (last_message_at DESC NULLS LAST);

-- conversation_members FKs & user lookup
CREATE INDEX IF NOT EXISTS idx_conv_members_user_conv
  ON public.conversation_members (user_id, conversation_id);

CREATE INDEX IF NOT EXISTS idx_conv_members_last_read_msg
  ON public.conversation_members (last_read_message_id);

-- messages pagination, FKs & Vietnamese trigram search
CREATE INDEX IF NOT EXISTS idx_messages_conv_created
  ON public.messages (conversation_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_sender_id
  ON public.messages (sender_id);

CREATE INDEX IF NOT EXISTS idx_messages_reply_to_id
  ON public.messages (reply_to_id);

CREATE INDEX IF NOT EXISTS idx_messages_forwarded_from_id
  ON public.messages (forwarded_from_id);

CREATE INDEX IF NOT EXISTS idx_messages_search_trgm
  ON public.messages USING GIN (search_text extensions.gin_trgm_ops)
  WHERE deleted_at IS NULL AND type <> 'system';

-- profiles Vietnamese trigram search
CREATE INDEX IF NOT EXISTS idx_profiles_search_trgm
  ON public.profiles USING GIN (search_text extensions.gin_trgm_ops);

-- message_attachments FKs
CREATE INDEX IF NOT EXISTS idx_attachments_message
  ON public.message_attachments (message_id);

CREATE INDEX IF NOT EXISTS idx_attachments_conversation
  ON public.message_attachments (conversation_id, created_at DESC);

-- message_reactions FKs (message_id đã là cột đầu của PRIMARY KEY)
CREATE INDEX IF NOT EXISTS idx_reactions_conversation
  ON public.message_reactions (conversation_id);

CREATE INDEX IF NOT EXISTS idx_reactions_user_id
  ON public.message_reactions (user_id);

-- user_blocks & user_devices FKs
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked_id
  ON public.user_blocks (blocked_id);

CREATE INDEX IF NOT EXISTS idx_user_devices_user_id
  ON public.user_devices (user_id);
