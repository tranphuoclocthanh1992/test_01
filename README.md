# VOICE STUDIO – Xưởng giọng đọc tiếng Việt

Ứng dụng web chạy local (Node.js + Express + FFmpeg), dữ liệu lưu trong `VOICE_STUDIO/`.

## Chạy trên Windows
1. Cài Node.js LTS (https://nodejs.org) và FFmpeg (`winget install Gyan.FFmpeg`).
2. Bấm đúp `start.bat` (lần đầu tự `npm install`), trình duyệt mở http://localhost:3210.
3. Vào **Cài đặt** để dán khóa API Gemini (lưu trong `.env`, không gửi ra trình duyệt).

## Tiến độ
- [x] Giai đoạn 1: khung ứng dụng, dự án, lưu file, cài đặt, khóa API
- [x] Giai đoạn 2: Voice Library (7 nhân vật, voice ID cố định)
- [x] Giai đoạn 3: Gemini TTS (kiểm tra quyền, cache, thống kê chi phí, thử lại)
- [x] Giai đoạn 4: Nhập TXT/DOCX, tách cảnh/câu, nhận diện nhân vật & cảm xúc, chỉ dẫn diễn xuất
- [x] Giai đoạn 5: Studio – tạo audio từng câu/cảnh/toàn bộ, duyệt, phiên bản, dừng, xác nhận chi phí
- [x] Giai đoạn 6: Ghép audio bằng FFmpeg, chuẩn hóa, fade, nhạc nền/hiệu ứng tùy chọn, xuất WAV/MP3
- [ ] 7: Kiểm thử toàn bộ với kịch bản mẫu
