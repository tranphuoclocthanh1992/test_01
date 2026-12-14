# VOICE STUDIO – Xưởng giọng đọc tiếng Việt cho video drama

Ứng dụng web chạy trên máy bạn (Node.js + Express + FFmpeg). Tạo giọng bằng Gemini TTS, hoặc dùng giọng tự thu của chính bạn. Dữ liệu lưu trong thư mục `VOICE_STUDIO/` (không đưa lên Git).

## Cài đặt (Windows)
1. Cài **Node.js LTS** (https://nodejs.org), **Git**, và FFmpeg: `winget install Gyan.FFmpeg` (rồi mở PowerShell mới).
2. `git clone https://github.com/tranphuoclocthanh1992/test_01.git`, vào thư mục, `git checkout claude/relaxed-clarke-b64nue`.
3. Bấm đúp **`start.bat`** (lần đầu tự `npm install`). Trình duyệt mở http://localhost:3210. **Giữ cửa sổ đen mở.**
4. Vào **Cài đặt** → dán khóa Gemini API (lấy tại https://aistudio.google.com/apikey) → **Lưu khóa** → **Kiểm tra quyền truy cập model**.
5. Cập nhật bản mới: `Ctrl+C`, `git pull`, `npm install`, `start.bat`.

## Quy trình làm việc
1. **Dự án** → tạo dự án → dán hoặc nhập kịch bản (.txt/.docx) → **Phân tích** (miễn phí, không gọi API).
2. **Studio** → xem và sửa từng câu → **Tạo thử 1 câu** → nghe → chỉnh cảm xúc/giọng/model → tạo cả cảnh → **Duyệt**.
3. **Xuất file** → ghép các câu đã duyệt (nghỉ giữa câu/cảnh, chuẩn hóa, fade, nhạc nền tùy chọn) → WAV/MP3.

### Định dạng kịch bản
```
# Cảnh 1: Buổi tối cuối cùng              ← dòng # / "Cảnh 2:" / --- là cảnh mới
Trời đã khuya. Căn bếp chỉ còn đèn vàng.   ← không có nhãn = lời dẫn chuyện (VO01)
NU01 (giọng run run): Em đã chờ anh...     ← Tên hoặc mã nhân vật: lời thoại; (chỉ dẫn) chỉ dùng để chọn cảm xúc, không bị đọc
```
Xem `samples/kich_ban_mau.txt`.

### Giọng tự thu của bạn (không nhân bản, không tốn phí API)
**Thư viện giọng** → chọn nhân vật (ví dụ VO01) → loại giọng **Thu sẵn** → Lưu. Trong **Studio**, mỗi câu của nhân vật đó có nút **Tải audio thu sẵn** (WAV/MP3/M4A…): ứng dụng đổi sang WAV 24kHz mono, cắt khoảng lặng đầu/cuối, rồi duyệt và ghép như thường. Chỉ tải audio bạn có quyền sử dụng.

## Bảo vệ chi phí
Mọi lần gọi API đều có hộp xác nhận kèm ước tính; giới hạn số câu mỗi lần; gặp lỗi là dừng hẳn; bộ nhớ đệm theo nội dung + cấu hình; nút Dừng; thống kê token và chi phí. **Giá trong Cài đặt chỉ là số tham khảo, hãy sửa theo bảng giá Google của bạn.**

## Kiểm thử
- **Trong ứng dụng:** Cài đặt → "Kiểm thử toàn bộ bằng kịch bản mẫu" (gọi API thật, ~12 lượt, vài cent).
- **Tự động:** `npm test` (không gọi API thật; dùng máy chủ Gemini giả lập cục bộ và FFmpeg thật).

## Cấu trúc dữ liệu
```
VOICE_STUDIO/
  projects/project_001/{script,audio_draft,audio_approved,scenes,final,metadata}/
  voices/  settings/ (cài đặt, bộ nhớ đệm)  logs/ (thống kê API, báo cáo kiểm thử)
```
File câu: `SC01_LINE001_NU01_v001.wav` (mỗi lần tạo lại là một phiên bản mới, không ghi đè); file đã duyệt nằm ở `audio_approved/`.

## Giới hạn đã biết
- Nhận diện cảm xúc trong kịch bản là quy tắc từ khóa; hãy kiểm tra lại ở bảng câu.
- Model TTS không có tham số tốc độ/cao độ riêng; chúng chỉ được truyền qua chỉ dẫn diễn xuất ngắn.
- Gemini TTS không nhân bản giọng. Dùng giọng có sẵn hoặc giọng thu sẵn của bạn.
- Chưa kiểm chứng chất lượng nghe bằng tai với giọng Gemini thật trong môi trường phát triển.

## Tiến độ
Giai đoạn 1–7 đã hoàn thành: khung ứng dụng · Thư viện giọng · Gemini TTS · Phân tích kịch bản · Studio tạo/duyệt · Ghép/xuất FFmpeg · Kiểm thử toàn bộ.
