export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: '17.2';
  };
  public: {
    Tables: {
      conversation_members: {
        Row: {
          conversation_id: string;
          is_archived: boolean;
          is_muted: boolean;
          is_pinned: boolean;
          joined_at: string;
          last_read_at: string | null;
          last_read_message_id: string | null;
          left_at: string | null;
          nickname: string | null;
          role: string;
          unread_count: number;
          user_id: string;
        };
        Insert: {
          conversation_id: string;
          is_archived?: boolean;
          is_muted?: boolean;
          is_pinned?: boolean;
          joined_at?: string;
          last_read_at?: string | null;
          last_read_message_id?: string | null;
          left_at?: string | null;
          nickname?: string | null;
          role?: string;
          unread_count?: number;
          user_id: string;
        };
        Update: {
          conversation_id?: string;
          is_archived?: boolean;
          is_muted?: boolean;
          is_pinned?: boolean;
          joined_at?: string;
          last_read_at?: string | null;
          last_read_message_id?: string | null;
          left_at?: string | null;
          nickname?: string | null;
          role?: string;
          unread_count?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'conversation_members_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversation_members_last_read_message_id_fkey';
            columns: ['last_read_message_id'];
            isOneToOne: false;
            referencedRelation: 'messages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversation_members_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      conversations: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          created_by: string | null;
          direct_key: string | null;
          id: string;
          last_message_at: string | null;
          last_message_id: string | null;
          last_message_preview: string | null;
          last_message_sender_id: string | null;
          last_message_type: string | null;
          title: string | null;
          type: string;
          updated_at: string;
        };
        Insert: {
          avatar_url?: string | null;
          created_at?: string;
          created_by?: string | null;
          direct_key?: string | null;
          id?: string;
          last_message_at?: string | null;
          last_message_id?: string | null;
          last_message_preview?: string | null;
          last_message_sender_id?: string | null;
          last_message_type?: string | null;
          title?: string | null;
          type: string;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string;
          created_by?: string | null;
          direct_key?: string | null;
          id?: string;
          last_message_at?: string | null;
          last_message_id?: string | null;
          last_message_preview?: string | null;
          last_message_sender_id?: string | null;
          last_message_type?: string | null;
          title?: string | null;
          type?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'conversations_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_last_message_id_fkey';
            columns: ['last_message_id'];
            isOneToOne: false;
            referencedRelation: 'messages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'conversations_last_message_sender_id_fkey';
            columns: ['last_message_sender_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      message_attachments: {
        Row: {
          conversation_id: string;
          created_at: string;
          duration_seconds: number | null;
          file_name: string;
          file_size: number | null;
          height: number | null;
          id: string;
          message_id: string;
          mime_type: string | null;
          storage_path: string;
          thumbnail_path: string | null;
          width: number | null;
        };
        Insert: {
          conversation_id: string;
          created_at?: string;
          duration_seconds?: number | null;
          file_name: string;
          file_size?: number | null;
          height?: number | null;
          id?: string;
          message_id: string;
          mime_type?: string | null;
          storage_path: string;
          thumbnail_path?: string | null;
          width?: number | null;
        };
        Update: {
          conversation_id?: string;
          created_at?: string;
          duration_seconds?: number | null;
          file_name?: string;
          file_size?: number | null;
          height?: number | null;
          id?: string;
          message_id?: string;
          mime_type?: string | null;
          storage_path?: string;
          thumbnail_path?: string | null;
          width?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'message_attachments_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'message_attachments_message_id_fkey';
            columns: ['message_id'];
            isOneToOne: false;
            referencedRelation: 'messages';
            referencedColumns: ['id'];
          },
        ];
      };
      message_reactions: {
        Row: {
          conversation_id: string;
          created_at: string;
          emoji: string;
          message_id: string;
          user_id: string;
        };
        Insert: {
          conversation_id: string;
          created_at?: string;
          emoji: string;
          message_id: string;
          user_id: string;
        };
        Update: {
          conversation_id?: string;
          created_at?: string;
          emoji?: string;
          message_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'message_reactions_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'message_reactions_message_id_fkey';
            columns: ['message_id'];
            isOneToOne: false;
            referencedRelation: 'messages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'message_reactions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      messages: {
        Row: {
          content: string | null;
          conversation_id: string;
          created_at: string;
          deleted_at: string | null;
          edited_at: string | null;
          forwarded_from_id: string | null;
          id: string;
          is_edited: boolean;
          reply_to_id: string | null;
          search_text: string;
          sender_id: string | null;
          type: string;
        };
        Insert: {
          content?: string | null;
          conversation_id: string;
          created_at?: string;
          deleted_at?: string | null;
          edited_at?: string | null;
          forwarded_from_id?: string | null;
          id?: string;
          is_edited?: boolean;
          reply_to_id?: string | null;
          search_text?: string;
          sender_id?: string | null;
          type?: string;
        };
        Update: {
          content?: string | null;
          conversation_id?: string;
          created_at?: string;
          deleted_at?: string | null;
          edited_at?: string | null;
          forwarded_from_id?: string | null;
          id?: string;
          is_edited?: boolean;
          reply_to_id?: string | null;
          search_text?: string;
          sender_id?: string | null;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'messages_conversation_id_fkey';
            columns: ['conversation_id'];
            isOneToOne: false;
            referencedRelation: 'conversations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'messages_forwarded_from_id_fkey';
            columns: ['forwarded_from_id'];
            isOneToOne: false;
            referencedRelation: 'messages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'messages_reply_to_id_fkey';
            columns: ['reply_to_id'];
            isOneToOne: false;
            referencedRelation: 'messages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'messages_sender_id_fkey';
            columns: ['sender_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          bio: string | null;
          created_at: string;
          display_name: string;
          id: string;
          last_seen_at: string | null;
          search_text: string;
          updated_at: string;
          username: string | null;
        };
        Insert: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          display_name: string;
          id: string;
          last_seen_at?: string | null;
          search_text?: string;
          updated_at?: string;
          username?: string | null;
        };
        Update: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          display_name?: string;
          id?: string;
          last_seen_at?: string | null;
          search_text?: string;
          updated_at?: string;
          username?: string | null;
        };
        Relationships: [];
      };
      user_blocks: {
        Row: {
          blocked_id: string;
          blocker_id: string;
          created_at: string;
        };
        Insert: {
          blocked_id: string;
          blocker_id: string;
          created_at?: string;
        };
        Update: {
          blocked_id?: string;
          blocker_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_blocks_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'user_blocks_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      user_devices: {
        Row: {
          id: string;
          platform: string;
          push_token: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          id?: string;
          platform: string;
          push_token: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          id?: string;
          platform?: string;
          push_token?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'user_devices_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      add_group_members: {
        Args: { p_conversation_id: string; p_member_ids: string[] };
        Returns: number;
      };
      create_group_conversation: {
        Args: { p_avatar_url?: string; p_member_ids: string[]; p_title: string };
        Returns: string;
      };
      edit_message: {
        Args: { p_content: string; p_message_id: string };
        Returns: Database['public']['Tables']['messages']['Row'];
      };
      get_my_conversations: {
        Args: { p_limit?: number; p_offset?: number };
        Returns: {
          avatar_url: string | null;
          conversation_id: string;
          created_at: string;
          is_muted: boolean;
          is_pinned: boolean;
          last_message_at: string | null;
          last_message_id: string | null;
          last_message_preview: string | null;
          last_message_sender_id: string | null;
          last_message_type: string | null;
          member_count: number;
          my_role: string;
          other_user_id: string | null;
          other_user_last_seen: string | null;
          other_user_username: string | null;
          title: string | null;
          type: string;
          unread_count: number;
        }[];
      };
      get_or_create_direct_conversation: {
        Args: { p_other_user_id: string };
        Returns: string;
      };
      leave_group_conversation: {
        Args: { p_conversation_id: string };
        Returns: undefined;
      };
      mark_conversation_read: {
        Args: { p_conversation_id: string; p_message_id?: string };
        Returns: undefined;
      };
      normalize_search_text: { Args: { p_input: string }; Returns: string };
      revoke_message: {
        Args: { p_message_id: string };
        Returns: Database['public']['Tables']['messages']['Row'];
      };
      search_messages: {
        Args: {
          p_conversation_id?: string;
          p_limit?: number;
          p_offset?: number;
          p_query: string;
        };
        Returns: {
          content: string | null;
          conversation_id: string;
          conversation_title: string | null;
          created_at: string;
          message_id: string;
          rank: number;
          sender_avatar_url: string | null;
          sender_id: string | null;
          sender_name: string | null;
          type: string;
        }[];
      };
      search_profiles: {
        Args: { p_limit?: number; p_query?: string };
        Returns: {
          avatar_url: string | null;
          bio: string | null;
          display_name: string;
          id: string;
          last_seen_at: string | null;
          username: string | null;
        }[];
      };
      send_message: {
        Args: {
          p_attachments?: Json;
          p_content: string;
          p_conversation_id: string;
          p_reply_to_id?: string;
          p_type?: string;
        };
        Returns: Database['public']['Tables']['messages']['Row'];
      };
      toggle_reaction: {
        Args: { p_emoji: string; p_message_id: string };
        Returns: Json;
      };
      touch_last_seen: { Args: Record<PropertyKey, never>; Returns: undefined };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export type Profile = Database['public']['Tables']['profiles']['Row'];
export type Message = Database['public']['Tables']['messages']['Row'];
export type MessageAttachment = Database['public']['Tables']['message_attachments']['Row'];
export type MessageReaction = Database['public']['Tables']['message_reactions']['Row'];
export type ConversationSummary =
  Database['public']['Functions']['get_my_conversations']['Returns'][number];
export type SearchMessageHit =
  Database['public']['Functions']['search_messages']['Returns'][number];
export type SearchProfileHit =
  Database['public']['Functions']['search_profiles']['Returns'][number];
