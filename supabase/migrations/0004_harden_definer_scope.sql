-- =============================================================================
-- 0004_harden_definer_scope.sql
-- Chuyển trigger SECURITY DEFINER nội bộ sang schema private & giảm đặc quyền
-- các RPC đủ điều kiện xuống SECURITY INVOKER theo Supabase Advisor.
-- =============================================================================

CREATE OR REPLACE FUNCTION private.handle_new_user()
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

CREATE OR REPLACE FUNCTION private.trg_after_message_insert()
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

CREATE OR REPLACE FUNCTION private.trg_after_message_update()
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

REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_after_message_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_after_message_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_user();

DROP TRIGGER IF EXISTS on_message_inserted ON public.messages;
CREATE TRIGGER on_message_inserted
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION private.trg_after_message_insert();

DROP TRIGGER IF EXISTS on_message_updated ON public.messages;
CREATE TRIGGER on_message_updated
  AFTER UPDATE OF content, deleted_at ON public.messages
  FOR EACH ROW EXECUTE FUNCTION private.trg_after_message_update();

DROP FUNCTION IF EXISTS public.handle_new_user();
DROP FUNCTION IF EXISTS public.trg_after_message_insert();
DROP FUNCTION IF EXISTS public.trg_after_message_update();

ALTER FUNCTION public.touch_last_seen() SECURITY INVOKER;
ALTER FUNCTION public.get_my_conversations(INT, INT) SECURITY INVOKER;
ALTER FUNCTION public.search_messages(TEXT, UUID, INT, INT) SECURITY INVOKER;
ALTER FUNCTION public.edit_message(UUID, TEXT) SECURITY INVOKER;
ALTER FUNCTION public.toggle_reaction(UUID, TEXT) SECURITY INVOKER;
