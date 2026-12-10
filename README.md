# Ghép Sóng CGI

App Android nạp các file CSV đo sóng (xuất từ app **Đo Sóng CGI**), chọn 2 CGI khác nhau (cùng LAC, khác cell/eNB), vẽ lên bản đồ và tính:

- **Vùng giao**: nơi vùng phủ (dải bán kính R quanh đường đo) của 2 CGI chồng lên nhau — diện tích, tâm vùng (tọa độ).
- **Đoạn trùng**: phần đường đo của CGI này nằm trong vùng phủ của CGI kia — chiều dài, số điểm, sóng trung bình.
- Nếu chưa giao: khoảng cách gần nhất giữa 2 đường đo, bán kính tối thiểu để chạm nhau, điểm giữa 2 vùng.
- Xuất **KML** (Google Earth) và **CSV** vào `Download/GhepSongCGI`.

Thêm file: nút **+ Thêm file** (chọn nhiều file), hoặc từ app khác bấm Chia sẻ / Mở bằng → Ghép Sóng CGI.

APK được GitHub Actions build tự động, tải ở mục **Releases**.
