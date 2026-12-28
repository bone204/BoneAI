# BoneAI — Simap AI Auto-Reply & Live Chat Dashboard

Ứng dụng Web Dashboard (**Next.js**) + Backend (**NestJS**) + **Chrome Extension 1-Click Sync** tích hợp **Gemini API** (hỗ trợ cả **Gemini Vision** đọc hiểu hình ảnh) để theo dõi, trò chuyện trực tiếp và tự động trả lời tin nhắn trong phòng chat của [simap.mmlabs.online](https://simap.mmlabs.online/).

## Kiến trúc
- **`backend/` (NestJS — port `4000`)**:
  - `SimapModule`: kết nối API Simap (`GET /api/me`, `GET /api/rooms`, `GET /api/rooms/{roomId}/chat`, `POST /api/rooms/{roomId}/chat` hỗ trợ native `@mention` chuẩn Unicode codepoint, `GET /api/chat/mentionable`, tải ảnh chat `/api/rooms/{roomId}/chat/images/{messageId}`, luồng SSE `GET /api/rooms/{roomId}/events`), hỗ trợ tự gia hạn Bearer JWT 12h qua DaSSO (`POST https://api.mmlabs.online/api/v1/auth/token`).
  - `GeminiModule`: gọi **Gemini API** (mặc định `gemini-3.5-flash-lite`) kèm System Prompt, ngữ cảnh phòng chat gần nhất và hỗ trợ **multimodal Vision** (nhìn & bình luận nội dung ảnh).
  - `BotModule`: bật/tắt bot, chọn phòng theo dõi, chế độ trả lời mọi tin nhắn hoặc theo `@mention`/từ khóa, lệnh tự test `!test`, chống lặp vô hạn, cooldown chống spam, lưu cấu hình cục bộ tại `backend/data/config.json` (gitignored), đẩy realtime status/log/chat qua SSE `/api/bot/stream`.
- **`frontend/` (Next.js App Router + Tailwind CSS — port `3000`)**:
  - Bố cục 2 cột toàn màn hình:
    - **Cột trái:** thẻ **Kết nối Simap** tách riêng (phát sáng nổi bật khi chưa kết nối) + 3 tab công cụ (`Phòng & AI`, `Luật & Prompt` với 4 preset tính cách 1-click, `Gemini & Log` + AI Playground).
    - **Cột phải:** **Khung Chat Simap trực tiếp** full chiều cao — xem tin nhắn & ảnh thật realtime, tag `@mention`, chọn emoji nhanh, **AI viết nháp**, và nhắn trực tiếp lên Simap.
- **`extension/` (Chrome Extension Manifest V3)**:
  - Đồng bộ phiên đăng nhập Simap sang BoneAI chỉ với **1 click** (không cần mở F12 hay copy-paste token).

## Cách chạy nhanh

### 1. Cài đặt dependencies
```powershell
npm --prefix backend install
npm --prefix frontend install
```

### 2. Chạy Backend (NestJS — port 4000)
```powershell
npm --prefix backend run start:dev
```

### 3. Chạy Frontend (Next.js — port 3000)
```powershell
npm --prefix frontend run dev
```

Mở trình duyệt tại **`http://localhost:3000`**.

### 4. Kết nối Simap 1-Click bằng Chrome Extension (khuyên dùng)
1. Mở **`chrome://extensions`** → bật **Developer mode** → bấm **Load unpacked** → chọn thư mục **`extension/`**.
2. Đảm bảo đang mở tab `https://simap.mmlabs.online/` (đã đăng nhập).
3. Bấm icon **BoneAI — Simap 1-Click Sync** trên Chrome → bấm **Đồng bộ Simap → BoneAI**.

### 5. Tự test AI trong phòng Simap
- Bật công tắc AI cho phòng muốn theo dõi và bật nút **AI Auto-Reply: Đang BẬT**.
- Gõ **`!test <câu hỏi>`** trong khung chat để tự test luồng thật (SSE → Gemini → trả lời lên Simap) mà không bị lặp vô hạn.
