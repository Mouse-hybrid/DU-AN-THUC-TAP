#!/usr/bin/env python3
"""Seed dữ liệu tối thiểu để test thủ công các luồng API (Swagger/Postman/curl)
trên DB local (SQLite hoặc Postgres, tùy DATABASE_URL).

Tạo đủ 4 tài khoản staff theo đúng 4 role thật trong BRD (Cashier/Waiter/
Kitchen/Supervisor) để test được ranh giới RBAC, không chỉ 1 tài khoản "admin"
có toàn quyền; cùng menu mẫu (9 nhóm, 9 trạm bếp, 70 món) và 14 bàn B1–B14 chia 3 khu.
Kèm 2 khu dữ liệu thử cho QA (outlet riêng, KHÔNG phải chi nhánh thật — dự án là
1 nhà hàng nhiều tầng): QA 2 (không menu, thử cách ly) và khu thử nghiệm QA 3 (đủ
menu, chạy trọn luồng có ghi dữ liệu mà không đụng dữ liệu demo).

Trên staging: scripts/deploy-staging.sh tự chạy script này sau mỗi lần migrate
(CI/CD, không cần SSH). Mật khẩu 4 tài khoản lấy từ biến SEED_PASSWORD trong
.env.staging trên server — ngoài development KHÔNG dùng mật khẩu mặc định trong
file này (repo public). Thiếu SEED_PASSWORD thì vẫn seed menu/bàn, bỏ qua tạo
tài khoản. Có SEED_PASSWORD thì tài khoản seed luôn được đưa về đúng mật khẩu đó
(dùng để đổi mật khẩu staging: sửa .env.staging rồi deploy lại).

Chạy (PowerShell, sau khi đã `alembic upgrade head`):
    cd backend
    .venv\\Scripts\\Activate.ps1
    $env:DATABASE_URL = "sqlite:///./test_local.db"
    python scripts/seed_dev_data.py

Idempotent theo tên: chạy lại nhiều lần không tạo trùng (check tồn tại trước khi insert).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import or_, select  # noqa: E402

from app.core.config import APP_ENV  # noqa: E402
from app.core.security import hash_password, verify_password  # noqa: E402
from app.db.base import SessionLocal  # noqa: E402
from app.db.models import (  # noqa: E402
    KitchenStation,
    LoyaltyRule,
    MenuCategory,
    MenuItem,
    ModifierGroup,
    ModifierOption,
    Outlet,
    RestaurantTable,
    Reward,
    Staff,
    TableArea,
)

SEED_OUTLET_NAME = "Chi nhánh Demo"

# Menu mẫu dùng chung cho BE/QA/FE (menu soạn sẵn, không có luồng thêm món dần).
# Sẽ thay bằng bộ Master Menu của QA (DAT-QA-01) khi có file.
SEED_STATIONS = (
    "Bếp Á",
    "Bếp Âu",
    "Bếp Ấn",
    "Bếp bánh ngọt",
    "Bếp lạnh",
    "Bếp bánh mì",
    "Quầy đồ uống nhẹ",
    "Quầy bar",
    "Quầy rượu vang",
)
# category -> (sort_order, [(tên món, giá, trạm, prep_minutes, image_url)])
# prep_minutes ước lượng theo cách chế biến của từng món, khai tường minh (không dùng mặc định 10).
SEED_MENU: dict[str, tuple[int, list[tuple[str, str, str, int, str | None]]]] = {
    "Món Á": (
        1,
        [
            (
                "Nem cuốn tôm thịt",
                "115000.00",
                "Bếp Á",
                3,
                "https://images.unsplash.com/photo-1695712641569-05eee7b37b6d?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Chả giò hải sản",
                "135000.00",
                "Bếp Á",
                8,
                "https://images.unsplash.com/photo-1679310290259-78d9eaa32700?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Phở bò tái nạm đặc biệt",
                "185000.00",
                "Bếp Á",
                6,
                "https://images.unsplash.com/photo-1766050586763-723571af4dde?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Bún thịt nướng",
                "165000.00",
                "Bếp Á",
                12,
                "https://images.unsplash.com/photo-1742893368398-128bded9c656?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cơm sườn nướng mật ong",
                "175000.00",
                "Bếp Á",
                12,
                "https://images.unsplash.com/photo-1734771146123-b3bfa6e0fdd0?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Gỏi ngó sen tôm thịt",
                "135000.00",
                "Bếp Á",
                3,
                "https://images.unsplash.com/photo-1749146878349-b6dc0f931d5d?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cá kho tộ",
                "225000.00",
                "Bếp Á",
                25,
                "https://images.unsplash.com/photo-1786114912412-e74772ebe62a?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Thịt kho trứng",
                "185000.00",
                "Bếp Á",
                25,
                "https://images.unsplash.com/photo-1733197013172-95597433e89e?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cơm chiên Dương Châu",
                "165000.00",
                "Bếp Á",
                8,
                "https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Dimsum tổng hợp",
                "175000.00",
                "Bếp Á",
                12,
                "https://images.unsplash.com/photo-1678026582164-24a5460c447a?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Món Âu": (
        2,
        [
            (
                "Súp kem nấm",
                "145000.00",
                "Bếp Âu",
                5,
                "https://images.unsplash.com/photo-1608376630927-d064ac74866e?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Thăn bò Úc sốt tiêu đen",
                "695000.00",
                "Bếp Âu",
                15,
                "https://images.unsplash.com/photo-1761582861462-ee72cf21336e?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cá hồi áp chảo sốt bơ chanh",
                "455000.00",
                "Bếp Âu",
                15,
                "https://images.unsplash.com/photo-1773113634819-8869cc893ea3?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Spaghetti Carbonara",
                "265000.00",
                "Bếp Âu",
                12,
                "https://images.unsplash.com/photo-1608756687911-aa1599ab3bd9?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Burger bò phô mai",
                "295000.00",
                "Bếp Âu",
                15,
                "https://images.unsplash.com/photo-1757834787931-ddd70f3379a5?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Sườn cừu nướng thảo mộc",
                "785000.00",
                "Bếp Âu",
                25,
                "https://images.unsplash.com/photo-1692106914421-e04e1066bd62?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Risotto nấm truffle",
                "345000.00",
                "Bếp Âu",
                20,
                "https://images.unsplash.com/photo-1680420574628-225def8eea0a?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Món Ấn": (
        3,
        [
            (
                "Gà Tikka Masala",
                "265000.00",
                "Bếp Ấn",
                18,
                "https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Gà Tandoori",
                "285000.00",
                "Bếp Ấn",
                25,
                "https://images.unsplash.com/photo-1705359573325-f2006d5e459f?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cà ri cừu Rogan Josh",
                "345000.00",
                "Bếp Ấn",
                30,
                "https://images.unsplash.com/photo-1710091691771-96b2e6d17dac?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Đậu lăng Dal Makhani",
                "175000.00",
                "Bếp Ấn",
                12,
                "https://images.unsplash.com/photo-1789983665266-f1a6ea13b311?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cơm Biryani gà",
                "255000.00",
                "Bếp Ấn",
                20,
                "https://images.unsplash.com/photo-1631515243349-e0cb75fb8d3a?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Bánh Naan bơ tỏi",
                "65000.00",
                "Bếp Ấn",
                6,
                "https://images.unsplash.com/photo-1697155406014-04dc649b0953?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Samosa rau củ",
                "95000.00",
                "Bếp Ấn",
                8,
                "https://images.unsplash.com/photo-1622715395488-71045e2a4990?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Paneer Butter Masala",
                "225000.00",
                "Bếp Ấn",
                15,
                "https://images.unsplash.com/photo-1690401767645-595de0e0e5f8?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Bánh ngọt": (
        4,
        [
            (
                "Tiramisu",
                "145000.00",
                "Bếp bánh ngọt",
                2,
                "https://images.unsplash.com/photo-1639744211487-b27e3551b07c?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Bánh sô-cô-la nhân chảy",
                "165000.00",
                "Bếp bánh ngọt",
                15,
                "https://images.unsplash.com/photo-1617305855058-336d24456869?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Crème brûlée",
                "135000.00",
                "Bếp bánh ngọt",
                3,
                "https://images.unsplash.com/photo-1676300184943-09b2a08319a3?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cheesecake chanh dây",
                "145000.00",
                "Bếp bánh ngọt",
                2,
                "https://images.unsplash.com/photo-1524351199678-941a58a3df50?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Tart trái cây",
                "125000.00",
                "Bếp bánh ngọt",
                2,
                "https://images.unsplash.com/photo-1620980776848-84ac10194945?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Macaron (6 cái)",
                "185000.00",
                "Bếp bánh ngọt",
                1,
                "https://images.unsplash.com/photo-1634118520179-0c78b72df69a?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Kem vani (2 viên)",
                "95000.00",
                "Bếp bánh ngọt",
                2,
                "https://images.unsplash.com/photo-1560008581-09826d1de69e?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Món lạnh": (
        5,
        [
            (
                "Đĩa thịt nguội tổng hợp",
                "395000.00",
                "Bếp lạnh",
                5,
                "https://images.unsplash.com/photo-1616631124348-c63521eb484c?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Đĩa phô mai châu Âu",
                "425000.00",
                "Bếp lạnh",
                5,
                "https://images.unsplash.com/photo-1668094497457-29f4bd775c95?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Salad Caesar gà",
                "195000.00",
                "Bếp lạnh",
                5,
                "https://images.unsplash.com/photo-1550304943-4f24f54ddde9?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Salad Niçoise cá ngừ",
                "225000.00",
                "Bếp lạnh",
                6,
                "https://images.unsplash.com/photo-1604909052743-94e838986d24?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cá hồi xông khói",
                "285000.00",
                "Bếp lạnh",
                4,
                "https://images.unsplash.com/photo-1784043436597-e4bcc08ec4cc?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Carpaccio bò",
                "265000.00",
                "Bếp lạnh",
                6,
                "https://images.unsplash.com/photo-1562967915-5ca331d76a50?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Salad bơ tôm",
                "215000.00",
                "Bếp lạnh",
                5,
                "https://images.unsplash.com/photo-1749146878355-12966d7a83e0?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Bánh mì các loại": (
        6,
        [
            (
                "Bánh mì pa-tê thịt nguội",
                "95000.00",
                "Bếp bánh mì",
                4,
                "https://images.unsplash.com/photo-1600454309261-3dc9b7597637?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Croissant bơ",
                "65000.00",
                "Bếp bánh mì",
                3,
                "https://images.unsplash.com/photo-1681218079567-35aef7c8e7e4?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Pain au chocolat",
                "75000.00",
                "Bếp bánh mì",
                3,
                "https://images.unsplash.com/photo-1681218424681-b4f8228ecea9?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Bánh mì bơ tỏi",
                "75000.00",
                "Bếp bánh mì",
                5,
                "https://images.unsplash.com/photo-1598785244280-7a428600d053?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Baguette kèm bơ",
                "55000.00",
                "Bếp bánh mì",
                2,
                "https://images.unsplash.com/photo-1768203631307-62bca6d91d82?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Sourdough nướng",
                "85000.00",
                "Bếp bánh mì",
                4,
                "https://images.unsplash.com/photo-1619095956510-24c12e2c4b9a?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Sandwich Club",
                "225000.00",
                "Bếp bánh mì",
                8,
                "https://images.unsplash.com/photo-1567234669013-216f3a40e02e?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Đồ uống nhẹ": (
        7,
        [
            (
                "Trà đào cam sả",
                "85000.00",
                "Quầy đồ uống nhẹ",
                3,
                "https://images.unsplash.com/photo-1601390395693-364c0e22031a?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cà phê phin truyền thống",
                "75000.00",
                "Quầy đồ uống nhẹ",
                3,
                "https://images.unsplash.com/photo-1671014594641-262cc4b9a16d?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Nước ép cam tươi",
                "95000.00",
                "Quầy đồ uống nhẹ",
                3,
                "https://images.unsplash.com/photo-1600271886742-f049cd451bba?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Espresso",
                "65000.00",
                "Quầy đồ uống nhẹ",
                2,
                "https://images.unsplash.com/photo-1772134141698-c47b78663c55?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Cappuccino",
                "85000.00",
                "Quầy đồ uống nhẹ",
                3,
                "https://images.unsplash.com/photo-1506372023823-741c83b836fe?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Trà Earl Grey",
                "75000.00",
                "Quầy đồ uống nhẹ",
                3,
                "https://images.unsplash.com/photo-1563911892317-47551470aed8?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Sinh tố bơ",
                "95000.00",
                "Quầy đồ uống nhẹ",
                4,
                "https://images.unsplash.com/photo-1630252595285-3bbcb51378d8?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Nước khoáng 500ml",
                "55000.00",
                "Quầy đồ uống nhẹ",
                1,
                "https://images.unsplash.com/photo-1616118132534-381148898bb4?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Nước ngọt có gas",
                "45000.00",
                "Quầy đồ uống nhẹ",
                1,
                "https://images.unsplash.com/photo-1581636625402-29b2a704ef13?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Đồ uống có cồn": (
        8,
        [
            (
                "Bia tươi (ly 330ml)",
                "85000.00",
                "Quầy bar",
                1,
                "https://images.unsplash.com/photo-1777558578003-e65755409d8e?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Bia chai nhập khẩu",
                "95000.00",
                "Quầy bar",
                1,
                "https://images.unsplash.com/photo-1436076863939-06870fe779c2?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Mojito",
                "195000.00",
                "Quầy bar",
                4,
                "https://images.unsplash.com/photo-1653542772393-71ffa417b1c4?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Margarita",
                "205000.00",
                "Quầy bar",
                4,
                "https://images.unsplash.com/photo-1763544161321-26b8ac2f8d69?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Negroni",
                "225000.00",
                "Quầy bar",
                3,
                "https://images.unsplash.com/photo-1640703935509-3df3b3dfe150?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Old Fashioned",
                "235000.00",
                "Quầy bar",
                4,
                "https://images.unsplash.com/photo-1514362545857-3bc16c4c7d1b?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Gin tonic",
                "195000.00",
                "Quầy bar",
                2,
                "https://images.unsplash.com/photo-1675370734208-120b43d3c7ac?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Whisky (ly 40ml)",
                "245000.00",
                "Quầy bar",
                1,
                "https://images.unsplash.com/photo-1649640547107-6bf197e3a30f?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
    "Rượu vang": (
        9,
        [
            (
                "Vang đỏ Cabernet Sauvignon (ly)",
                "225000.00",
                "Quầy rượu vang",
                1,
                "https://images.unsplash.com/photo-1610458034932-dc165f29499e?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Vang đỏ Merlot (chai)",
                "1350000.00",
                "Quầy rượu vang",
                2,
                "https://images.unsplash.com/photo-1610631787813-9eeb1a2386cc?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Vang trắng Chardonnay (ly)",
                "215000.00",
                "Quầy rượu vang",
                1,
                "https://images.unsplash.com/photo-1585553616435-2dc0a54e271d?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Vang trắng Sauvignon Blanc (chai)",
                "1250000.00",
                "Quầy rượu vang",
                2,
                "https://images.unsplash.com/photo-1611571940159-425a28706d6f?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Vang hồng Rosé (ly)",
                "205000.00",
                "Quầy rượu vang",
                1,
                "https://images.unsplash.com/photo-1771583102699-f79a6c6d08c8?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Vang nổ Prosecco (ly)",
                "245000.00",
                "Quầy rượu vang",
                1,
                "https://images.unsplash.com/photo-1669067166033-75781a8e6376?auto=format&fit=crop&w=480&q=70",
            ),
            (
                "Champagne (chai)",
                "3200000.00",
                "Quầy rượu vang",
                2,
                "https://images.unsplash.com/photo-1580657274234-7339717f4541?auto=format&fit=crop&w=480&q=70",
            ),
        ],
    ),
}
# Menu cũ (8 món, 3 nhóm, trạm Bếp chính) đã bỏ: seed chỉ ẩn đi một lần, không xóa vì đơn và hóa
# đơn cũ còn tham chiếu (xem _ensure_menu_and_tables).
LEGACY_ITEMS = (
    "Gỏi cuốn",
    "Chả giò",
    "Phở bò",
    "Bún chả",
    "Cơm tấm sườn",
    "Trà đá",
    "Cà phê sữa đá",
    "Nước cam",
)
LEGACY_CATEGORIES = ("Món khai vị", "Món chính", "Đồ uống")

# Thứ tự ra món (menu_item.course): khai vị/đồ uống ra trước, tráng miệng ra sau món chính.
CATEGORY_COURSE = {
    "Bánh ngọt": "DESSERT",
    "Món lạnh": "STARTER",
    "Bánh mì các loại": "STARTER",
    "Đồ uống nhẹ": "STARTER",
    "Đồ uống có cồn": "STARTER",
    "Rượu vang": "STARTER",
}
STARTER_DISHES = {
    "Nem cuốn tôm thịt",
    "Chả giò hải sản",
    "Gỏi ngó sen tôm thịt",
    "Dimsum tổng hợp",
    "Súp kem nấm",
    "Samosa rau củ",
}
MAIN_DISHES = {"Bánh mì pa-tê thịt nguội", "Sandwich Club"}  # bánh mì ăn như bữa chính


def seed_course(category_name: str, item_name: str) -> str:
    if item_name in STARTER_DISHES:
        return "STARTER"
    if item_name in MAIN_DISHES:
        return "MAIN"
    return CATEGORY_COURSE.get(category_name, "MAIN")
RETIRED_STATIONS = ("Bếp chính",)
# món -> [(nhóm, min_select, max_select, [(tùy chọn, giá cộng thêm)])]. Bản demo chỉ dùng
# nhóm tùy ý: nhóm bắt buộc sẽ làm luồng gọi món hiện tại (chưa gửi tùy chọn) nhận 422.
SEED_MODIFIERS: dict[str, list[tuple[str, int, int, list[tuple[str, str]]]]] = {
    "Phở bò tái nạm đặc biệt": [
        ("Thêm topping", 0, 2, [("Thêm trứng", "5000.00"), ("Thêm thịt", "15000.00")])
    ],
    "Cà phê phin truyền thống": [
        ("Độ ngọt", 0, 1, [("Ít đường", "0.00"), ("Không đường", "0.00")])
    ],
}
# Riêng khu QA 3 có thêm nhóm bắt buộc để test thiếu tùy chọn.
QA3_MODIFIERS: dict[str, list[tuple[str, int, int, list[tuple[str, str]]]]] = {
    **SEED_MODIFIERS,
    "Trà đào cam sả": [("Size", 1, 1, [("Vừa", "0.00"), ("Lớn", "3000.00")])],
}
# 10.000đ = 1 điểm, 1 điểm = 100đ, đổi tối đa 50% đơn, điểm hết hạn sau 12 tháng.
SEED_LOYALTY_RULE = {
    "earn_amount_per_point": "10000.00",
    "redeem_value_per_point": "100.00",
    "max_redeem_percent": 50,
    "points_expire_days": 365,
}
SEED_REWARDS = (
    {"name": "Đổi điểm", "reward_type": "POINTS"},
    {
        "name": "Giảm 10% đơn từ 200.000đ",
        "reward_type": "PERCENT",
        "value": "10.00",
        "min_order_amount": "200000.00",
        "max_discount": "50000.00",
    },
)
# (mã bàn, số ghế)
SEED_TABLES = (
    ("B1", 4),
    ("B2", 4),
    ("B3", 2),
    ("B4", 2),
    ("B5", 6),
    ("B6", 6),
    ("B7", 4),
    ("B8", 4),
    ("B9", 4),
    ("B10", 6),
    ("B11", 6),
    ("B12", 4),
    ("B13", 4),
    ("B14", 2),
)
# tên khu -> (sort_order, mã bàn). Sơ đồ minh họa theo Figma màn 03, không phải sơ đồ
# thật; bố trí thật cấu hình qua /api/v1/areas và PATCH /api/v1/tables/{id}.
SEED_AREAS: dict[str, tuple[int, tuple[str, ...]]] = {
    "Tầng 1": (1, ("B1", "B2", "B3", "B4", "B5", "B6")),
    "Tầng 2": (2, ("B7", "B8", "B9", "B10", "B11")),
    "Sân vườn": (3, ("B12", "B13", "B14")),
}

# username -> (role, full_name). "admin" giữ nguyên tên đăng nhập cũ cho quen,
# role thật là SUPERVISOR (full access, không phải role riêng "admin").
SEED_STAFF: dict[str, tuple[str, str]] = {
    "admin": ("SUPERVISOR", "Supervisor Demo"),
    "cashier": ("CASHIER", "Cashier Demo"),
    "waiter": ("WAITER", "Waiter Demo"),
    "kitchen": ("KITCHEN", "Kitchen Demo"),
}
# Chi nhánh thứ 2 chỉ để QA kiểm cách ly dữ liệu giữa chi nhánh; cố ý không có menu.
QA_OUTLET_NAME = "Chi nhánh QA 2 (không menu)"
QA_OUTLET_TABLES = (("Q2-1", 4),)
# Một trạm bếp, KHÔNG có món: P2-QR-008 (issue #118) tự tạo món tạm gắn trạm này rồi ẩn đi sau
# khi chạy, vì chưa có API tạo trạm bếp (backlog R10). GET /menu của QA 2 vẫn rỗng.
QA_OUTLET_STATION = "Bếp QA 2"
QA_OUTLET_STAFF: dict[str, tuple[str, str]] = {
    "qa2_admin": ("SUPERVISOR", "Supervisor QA chi nhánh 2"),
    "qa2_cashier": ("CASHIER", "Cashier QA chi nhánh 2"),
}
# Khu thử nghiệm QA 3 (outlet riêng, không phải chi nhánh thật): QA chạy trọn luồng
# POS -> bếp -> thanh toán mà không đụng dữ liệu demo: đủ menu mẫu, 2 trạm bếp, 4 vai.
# Outlet QA 2 giữ KHÔNG có menu (TC_API_03_004). Món QA3_SOLD_OUT_ITEM được reset
# --with-fixtures đặt hết hàng.
QA3_OUTLET_NAME = "Khu thử nghiệm QA (luồng đầy đủ)"
QA3_OUTLET_TABLES = (("Q3-1", 4), ("Q3-2", 4), ("Q3-3", 2))
QA3_AREAS: dict[str, tuple[int, tuple[str, ...]]] = {
    "Tầng 1": (1, ("Q3-1", "Q3-2")),
    "Sân vườn": (2, ("Q3-3",)),
}
QA3_OUTLET_STAFF: dict[str, tuple[str, str]] = {
    "qa3_admin": ("SUPERVISOR", "Supervisor QA khu thử nghiệm"),
    "qa3_cashier": ("CASHIER", "Cashier QA khu thử nghiệm"),
    "qa3_waiter": ("WAITER", "Waiter QA khu thử nghiệm"),
    "qa3_kitchen": ("KITCHEN", "Kitchen QA khu thử nghiệm"),
}
QA3_SOLD_OUT_ITEM = "Nước ép cam tươi"
# CHỈ dùng khi APP_ENV=development (máy local). Môi trường khác bắt buộc env SEED_PASSWORD.
DEV_SEED_PASSWORD = "password123"
# Độ dài tối thiểu ngoài development. Tên hằng cố ý không chứa chữ "password":
# CodeQL (py/clear-text-logging-sensitive-data) nhận diện theo tên biến và báo
# nhầm khi in con số này ra log.
# Hạ từ 12 xuống 6 ngày 21/10 theo quyết định của nhóm (dễ nhớ cho demo). Rủi ro đã
# biết: staging mở công khai qua IP, login chưa giới hạn số lần thử sai (SEC-02,
# Pha 2) — nên nâng lại hoặc thêm giới hạn thử sai trước khi dùng dữ liệu thật.
_MIN_CHARS_NON_DEV = 6


def resolve_seed_password() -> tuple[str | None, bool]:
    """Trả (mật khẩu, có_set_tường_minh). None = không tạo/đổi tài khoản."""
    explicit = os.getenv("SEED_PASSWORD")
    if explicit:
        if APP_ENV != "development" and len(explicit) < _MIN_CHARS_NON_DEV:
            print(f"! SEED_PASSWORD quá ngắn (< {_MIN_CHARS_NON_DEV} ký tự), bỏ qua tài khoản")
            return None, False
        return explicit, True
    if APP_ENV == "development":
        return DEV_SEED_PASSWORD, False
    print(f"! Chưa set SEED_PASSWORD cho APP_ENV={APP_ENV} — bỏ qua tạo/đổi tài khoản seed")
    return None, False


def _ensure_staff(session, outlet, username, role, full_name, password, explicit) -> None:
    """Tạo tài khoản nếu chưa có; có SEED_PASSWORD thì đưa mật khẩu về đúng giá trị đó."""
    staff = session.execute(select(Staff).where(Staff.username == username)).scalar_one_or_none()
    if password is None:
        if staff is None:
            print(f"- bỏ qua tạo staff {role} (username={username})")
        return
    if staff is None:
        staff = Staff(
            outlet_id=outlet.id,
            username=username,
            password_hash=hash_password(password),
            full_name=full_name,
            role=role,
        )
        session.add(staff)
        session.flush()
        print(f"+ staff {role}: {staff.id} (username={username})")
    elif explicit and not verify_password(password, staff.password_hash):
        staff.password_hash = hash_password(password)
        print(f"~ staff {role}: đặt lại mật khẩu theo SEED_PASSWORD (username={username})")
    else:
        print(f"= staff {role} đã tồn tại: {staff.id} (username={username})")


def _ensure_qa_second_outlet(session, password, explicit) -> None:
    """Chi nhánh thứ 2 cho QA: KHÔNG có món (TC_API_03_004: GET /menu rỗng), có 1 trạm bếp
    rỗng (P2-QR-008), tài khoản + bàn riêng để thử truy cập chéo chi nhánh (TC_EXT_019).
    Order mẫu trên bàn Q2-1 do reset_staging_data.py --with-fixtures tạo."""
    outlet = session.execute(
        select(Outlet).where(Outlet.name == QA_OUTLET_NAME)
    ).scalar_one_or_none()
    if outlet is None:
        outlet = Outlet(name=QA_OUTLET_NAME, address="Dữ liệu kiểm thử QA")
        session.add(outlet)
        session.flush()
        print(f"+ outlet QA 2: {outlet.id}")
    for username, (role, full_name) in QA_OUTLET_STAFF.items():
        _ensure_staff(session, outlet, username, role, full_name, password, explicit)
    for code, seats in QA_OUTLET_TABLES:
        exists = session.execute(
            select(RestaurantTable).where(
                RestaurantTable.outlet_id == outlet.id, RestaurantTable.code == code
            )
        ).scalar_one_or_none()
        if exists is None:
            session.add(RestaurantTable(outlet_id=outlet.id, code=code, seats=seats))
            session.flush()
            print(f"+ restaurant_table {code} (outlet QA 2)")
    station = session.execute(
        select(KitchenStation).where(
            KitchenStation.outlet_id == outlet.id, KitchenStation.name == QA_OUTLET_STATION
        )
    ).scalar_one_or_none()
    if station is None:
        session.add(KitchenStation(outlet_id=outlet.id, name=QA_OUTLET_STATION))
        session.flush()
        print(f"+ kitchen_station {QA_OUTLET_STATION} (outlet QA 2, không có món)")


def _ensure_menu_and_tables(session, outlet, tables, label: str = "") -> None:
    """Trạm bếp, menu mẫu (SEED_MENU) và bàn cho một chi nhánh. Idempotent theo tên."""
    stations: dict[str, KitchenStation] = {}
    for station_name in SEED_STATIONS:
        station = session.execute(
            select(KitchenStation).where(
                KitchenStation.outlet_id == outlet.id, KitchenStation.name == station_name
            )
        ).scalar_one_or_none()
        if station is None:
            station = KitchenStation(outlet_id=outlet.id, name=station_name)
            session.add(station)
            session.flush()
            print(f"+ kitchen_station {station_name}: {station.id}")
        stations[station_name] = station

    for category_name, (sort_order, items) in SEED_MENU.items():
        category = session.execute(
            select(MenuCategory).where(
                MenuCategory.outlet_id == outlet.id, MenuCategory.name == category_name
            )
        ).scalar_one_or_none()
        if category is None:
            category = MenuCategory(outlet_id=outlet.id, name=category_name, sort_order=sort_order)
            session.add(category)
            session.flush()
            print(f"+ menu_category {category_name}: {category.id}")

        for item_name, price, station_name, prep_minutes, image_url in items:
            menu_item = session.execute(
                select(MenuItem).where(MenuItem.outlet_id == outlet.id, MenuItem.name == item_name)
            ).scalar_one_or_none()
            if menu_item is None:
                menu_item = MenuItem(
                    outlet_id=outlet.id,
                    station_id=stations[station_name].id,
                    category_id=category.id,
                    name=item_name,
                    price=price,
                    prep_minutes=prep_minutes,
                    image_url=image_url,
                    course=seed_course(category_name, item_name),
                )
                session.add(menu_item)
                session.flush()
                print(f"+ menu_item {item_name}: {menu_item.id}")
            elif menu_item.image_url is None and image_url:
                # Món seed trước khi có ảnh: điền ảnh còn trống, không ghi đè ảnh đã sửa.
                menu_item.image_url = image_url
            if menu_item.category_id is None:
                # Món seed từ bản cũ (trước khi có nhóm món) -> gán nhóm.
                menu_item.category_id = category.id

    session.flush()
    # Menu cũ không còn dùng: ẩn món (hết món), nhóm và trạm, chỉ MỘT LẦN lúc chuyển menu (còn nhóm
    # cũ đang bật). Không xóa vì đơn/phiếu bếp cũ còn tham chiếu. Sau lần đó seed không đụng lại,
    # nên Supervisor bật lại món/trạm cũ hay tạo món trùng tên cũ thì giữ nguyên.
    # shortcut: Supervisor tự bật lại nhóm cũ thì lần seed sau ẩn lại; cần cờ "đã chuyển menu" nếu
    # có người làm vậy thật.
    legacy_categories = list(
        session.execute(
            select(MenuCategory).where(
                MenuCategory.outlet_id == outlet.id,
                MenuCategory.name.in_(LEGACY_CATEGORIES),
                MenuCategory.is_active.is_(True),
            )
        ).scalars()
    )
    if not legacy_categories:
        retired_stations = []
    else:
        for old_item in session.execute(
            select(MenuItem).where(
                MenuItem.outlet_id == outlet.id,
                MenuItem.name.in_(LEGACY_ITEMS),
                or_(
                    MenuItem.category_id.in_([c.id for c in legacy_categories]),
                    MenuItem.category_id.is_(None),
                ),
                MenuItem.is_available.is_(True),
            )
        ).scalars():
            old_item.is_available = False
        for category in legacy_categories:
            category.is_active = False
        session.flush()
        retired_stations = session.execute(
            select(KitchenStation).where(
                KitchenStation.outlet_id == outlet.id,
                KitchenStation.name.in_(RETIRED_STATIONS),
                KitchenStation.is_active.is_(True),
            )
        ).scalars()
    for station in retired_stations:
        in_use = session.execute(
            select(MenuItem.id)
            .where(MenuItem.station_id == station.id, MenuItem.is_available.is_(True))
            .limit(1)
        ).first()
        if in_use is None:
            station.is_active = False

    for code, seats in tables:
        table = session.execute(
            select(RestaurantTable).where(
                RestaurantTable.outlet_id == outlet.id, RestaurantTable.code == code
            )
        ).scalar_one_or_none()
        if table is None:
            table = RestaurantTable(outlet_id=outlet.id, code=code, seats=seats, status="AVAILABLE")
            session.add(table)
            session.flush()
            print(f"+ restaurant_table {code}{label}: {table.id}")


def _ensure_areas(session, outlet, areas) -> None:
    """Tạo khu và gán bàn. Bàn đã có khu thì giữ nguyên: seed chạy sau mỗi lần deploy,
    không được ghi đè bố trí Supervisor đã cấu hình."""
    for area_name, (sort_order, codes) in areas.items():
        area = session.execute(
            select(TableArea).where(TableArea.outlet_id == outlet.id, TableArea.name == area_name)
        ).scalar_one_or_none()
        if area is None:
            area = TableArea(outlet_id=outlet.id, name=area_name, sort_order=sort_order)
            session.add(area)
            session.flush()
            print(f"+ table_area {area_name}: {area.id}")
        tables = session.scalars(
            select(RestaurantTable).where(
                RestaurantTable.outlet_id == outlet.id,
                RestaurantTable.code.in_(codes),
                RestaurantTable.area_id.is_(None),
            )
        )
        for table in tables:
            table.area_id = area.id
    session.flush()


def _ensure_modifiers(session, outlet, spec) -> None:
    """Chỉ tạo nhóm chưa có theo tên; không sửa nhóm đã tồn tại vì Supervisor có thể đã
    cấu hình lại, và seed chạy sau mỗi lần deploy."""
    for item_name, groups in spec.items():
        item = session.execute(
            select(MenuItem).where(MenuItem.outlet_id == outlet.id, MenuItem.name == item_name)
        ).scalar_one_or_none()
        if item is None:
            continue
        existing = {group.name for group in item.modifier_groups}
        for sort_order, (name, min_select, max_select, options) in enumerate(groups):
            if name in existing:
                continue
            item.modifier_groups.append(
                ModifierGroup(
                    name=name,
                    min_select=min_select,
                    max_select=max_select,
                    sort_order=sort_order,
                    options=[
                        ModifierOption(name=option, price_delta=price, sort_order=index)
                        for index, (option, price) in enumerate(options)
                    ],
                )
            )
            print(f"+ modifier_group {item_name} / {name}")
    session.flush()


def _ensure_loyalty_rule(session, outlet) -> None:
    """Luật và ưu đãi mặc định tạm, chờ PO chốt. Đã có thì giữ nguyên."""
    exists = session.scalars(
        select(LoyaltyRule.id).where(LoyaltyRule.outlet_id == outlet.id).limit(1)
    ).first()
    if exists is None:
        session.add(LoyaltyRule(outlet_id=outlet.id, version=1, **SEED_LOYALTY_RULE))
        session.flush()
        print(f"+ loyalty_rule v1 ({outlet.name})")
    for spec in SEED_REWARDS:
        found = session.scalars(
            select(Reward.id).where(Reward.outlet_id == outlet.id, Reward.name == spec["name"])
        ).first()
        if found is None:
            session.add(Reward(outlet_id=outlet.id, **spec))
            session.flush()
            print(f"+ reward {spec['name']} ({outlet.name})")


def _ensure_qa_third_outlet(session, password, explicit) -> None:
    """Khu thử nghiệm QA 3: đủ menu mẫu, trạm bếp, bàn Q3-1..Q3-3 và 4 vai, để QA chạy
    trọn luồng có ghi dữ liệu mà không đụng dữ liệu demo."""
    outlet = session.execute(
        select(Outlet).where(Outlet.name == QA3_OUTLET_NAME)
    ).scalar_one_or_none()
    if outlet is None:
        outlet = Outlet(name=QA3_OUTLET_NAME, address="Dữ liệu kiểm thử QA")
        session.add(outlet)
        session.flush()
        print(f"+ outlet khu thử nghiệm QA 3: {outlet.id}")
    for username, (role, full_name) in QA3_OUTLET_STAFF.items():
        _ensure_staff(session, outlet, username, role, full_name, password, explicit)
    _ensure_menu_and_tables(session, outlet, QA3_OUTLET_TABLES, label=" (khu thử nghiệm QA 3)")
    _ensure_areas(session, outlet, QA3_AREAS)
    _ensure_modifiers(session, outlet, QA3_MODIFIERS)
    _ensure_loyalty_rule(session, outlet)


def main() -> None:
    if SessionLocal is None:
        raise RuntimeError("DATABASE_URL chưa được set — xem docstring đầu file")

    with SessionLocal() as session:
        outlet = session.execute(
            select(Outlet).where(Outlet.name == SEED_OUTLET_NAME)
        ).scalar_one_or_none()
        if outlet is None:
            outlet = Outlet(name=SEED_OUTLET_NAME, address="123 Đường Demo, Q.1, TP.HCM")
            session.add(outlet)
            session.flush()
            print(f"+ outlet: {outlet.id}")
        else:
            print(f"= outlet đã tồn tại: {outlet.id}")

        # Không in password ra log/console: CodeQL bắt đúng
        # (py/clear-text-logging-sensitive-data) — output lọt vào CI log của deploy.
        password, explicit = resolve_seed_password()
        for username, (role, full_name) in SEED_STAFF.items():
            _ensure_staff(session, outlet, username, role, full_name, password, explicit)

        _ensure_menu_and_tables(session, outlet, SEED_TABLES)
        _ensure_areas(session, outlet, SEED_AREAS)
        _ensure_modifiers(session, outlet, SEED_MODIFIERS)
        _ensure_loyalty_rule(session, outlet)

        _ensure_qa_second_outlet(session, password, explicit)
        _ensure_qa_third_outlet(session, password, explicit)

        session.commit()

        print("\n--- Dùng để test API ---")
        print("Lấy id bàn/món/nhóm/trạm qua GET /api/v1/tables, /menu, /menu/categories,")
        print("/kitchen/stations (Postman tự lấy: docs/api/pos-api.postman_collection.json).")
        print(
            "Tất cả tài khoản dùng chung 1 password: local = DEV_SEED_PASSWORD trong file này; "
            "staging = SEED_PASSWORD trong .env.staging trên server."
        )
        for username, (role, _) in SEED_STAFF.items():
            print(f'  {role:<10} -> POST /api/v1/auth/login  {{"username": "{username}"}}')
        for username, (role, _) in QA_OUTLET_STAFF.items():
            print(f'  {role:<10} (chi nhánh QA 2) -> {{"username": "{username}"}}')
        for username, (role, _) in QA3_OUTLET_STAFF.items():
            print(f'  {role:<10} (khu thử nghiệm QA 3) -> {{"username": "{username}"}}')


if __name__ == "__main__":
    main()
