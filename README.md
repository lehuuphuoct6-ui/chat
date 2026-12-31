# VChat — Web Nhắn Tin Trực Tuyến (React + Vite + TypeScript + Supabase)

Ứng dụng web nhắn tin thời gian thực sử dụng **Supabase** (PostgreSQL, Auth, Realtime, Storage, Row Level Security) và **React + Vite + TypeScript + Tailwind CSS**.

## Project Supabase đã kết nối
- **Tên project:** `web-nhan-tin`
- **Project Ref:** `huhjohqpzsfvfwragwgy` (Region: `ap-southeast-1` — Singapore)
- **API URL:** https://huhjohqpzsfvfwragwgy.supabase.co
- **Dashboard:** https://supabase.com/dashboard/project/huhjohqpzsfvfwragwgy
- **Cấu hình môi trường:** Đã được điền sẵn trong file `.env` (sử dụng Publishable Key `sb_publishable_...`).

## Tính năng đã hoàn thiện
1. **Xác thực & Hồ sơ (`profiles`, Edge Function `register-user`, bucket `avatars`):**
   - Đăng ký / Đăng nhập tức thì bằng **Email bất kỳ hoặc Tên tài khoản** & Mật khẩu (**đã tắt xác thực email**, vào thẳng ứng dụng ngay sau khi tạo tài khoản, trigger tự tạo hồ sơ & username).
   - Đổi tên hiển thị, `@username`, bio, tải lên ảnh đại diện.
2. **Chat 1-1 & Chat Nhóm (`conversations`, `conversation_members`):**
   - Chống tạo trùng phòng 1-1 bằng `direct_key` (`get_or_create_direct_conversation`).
   - Tạo nhóm, đổi tên nhóm, thêm thành viên, rời nhóm (tự chuyển quyền trưởng nhóm), ghim hội thoại, tắt thông báo, chặn/bỏ chặn người dùng.
3. **Tin nhắn, Đính kèm & Reaction (`messages`, `message_attachments`, `message_reactions`, bucket `chat-attachments`):**
   - Gửi tin nhắn văn bản, trả lời (reply), chỉnh sửa, thu hồi tin nhắn.
   - Đính kèm ảnh (có phóng to lightbox), video, âm thanh, tài liệu (tối đa 25 MB, bảo mật bằng Private Bucket + Signed URL).
   - Thả / gỡ cảm xúc (emoji reactions) đồng bộ tức thì (`REPLICA IDENTITY FULL`).
   - Đếm tin chưa đọc (`unread_count`) tự động cho từng thành viên.
4. **Tìm kiếm Tiếng Việt không dấu (`unaccent` + `pg_trgm` + xử lý `đ/Đ`):**
   - Tìm người dùng và tìm nội dung tin nhắn có dấu hoặc không dấu, lọc theo phòng hiện tại hoặc toàn bộ hội thoại, bấm để nhảy tới đúng tin nhắn.
5. **Realtime:**
   - Tin nhắn & Reaction mới qua `postgres_changes`.
   - Trạng thái **Đang trực tuyến (Online)** qua `Realtime Presence`.
   - Trạng thái **Đang nhập... (Typing)** qua `Realtime Broadcast` (không tốn lượt ghi DB).

## Cách chạy ứng dụng

```bash
npm run dev
```

Mở trình duyệt tại `http://localhost:5173`.

> **Mẹo kiểm thử nhanh 2 người chat:**
> 1. Hệ thống đã **tắt xác thực email**: bạn có thể nhập email bất kỳ (kể cả email giả như `user1@abc.com`) hoặc chỉ nhập tên tài khoản (ví dụ `user1`, `banhmeo`) để tạo tài khoản và vào thẳng VChat ngay lập tức.
> 2. Mở 1 cửa sổ trình duyệt thường và 1 cửa sổ ẩn danh (Incognito), tạo 2 tài khoản rồi bấm nút **Cuộc trò chuyện mới (+)** để test chat 1-1, tạo nhóm, thả reaction và tìm kiếm tiếng Việt realtime!
