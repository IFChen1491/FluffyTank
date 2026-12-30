# 毛球戰車大作戰（Fluffy Tank）

原創萌系回合制 2D 砲擊對戰遊戲，採純 **HTML5 / CSS3 / 原生 JavaScript ES Modules / Canvas 2D / Web Audio API** 製作，零建置步驟、靜態 HTTP 即可完整遊玩，並相容 GitHub Pages 子路徑部署。線上雙人模式透過 CDN 載入 **PeerJS** 進行純前端 WebRTC P2P 連線，無需自架後端。

---

## 專案結構

```text
FluffyTank/
├── index.html          # 主頁面、手機安全區與響應式介面結構
├── style.css           # 100dvh、safe-area-inset 與 >=44x44 觸控元件樣式
├── README.md           # 本地預覽與 GitHub Pages 部署說明
└── js/
    ├── main.js         # 遊戲狀態機、觸控瞄準、技能執行、AI 與 UI 控制
    ├── characters.js   # 四大角色資料、技能數值、表情與五關 PVE 關卡
    ├── physics.js      # 2D 重力/風場彈道（預測與出彈同源）、地形破壞、三類掩體與 AI 求解
    ├── renderer.js     # 全 Canvas 向量角色、深棕描邊、待機/蓄力/後座/蚊香眼、雷射與彩帶粒子
    ├── audio.js        # Web Audio API 即時合成短音效（啾/砰噗/叮咚/結冰/金色雷射/勝利歡呼）
    ├── network.js      # PeerJS CDN WebRTC P2P、5 碼房號、房主權威同步與重連快照
    └── storage.js      # localStorage 持久化、關卡星等、最近 10 場、JSON 匯出與重置
```

---

## 角色與核心規則

| 角色 | 最大 HP | 專屬被動 | 招牌技（冷卻：自己 2 回合） | 覺醒技（HP 嚴格 < 40%，每場 1 次） |
|---|---:|---|---|---|
| **小企鵝** | 105 | 風阻減半、常駐角色最長預測線 | **極地冰晶飛彈**：範圍傷害並凍結敵方下一回合（大幅降低準度與力道） | **絕對零度暴風雪**：全畫面傷敵並獲得一次吸收 50% 傷害的冰盾 |
| **賓士貓** | 90 | 全場最快砲速 | **黑白雙煞三連彈**：飛行途中點擊戰鬥畫面分裂為兩黑一白俯衝覆蓋轟炸 | **暗夜七連影**：發射 5 顆高速追蹤微偏光球，可繞過部分掩體 |
| **橘貓** | 125 | 超高血量、強效抗擊退 | **超大罐頭泰山壓頂**：巨罐對掩體雙倍破壞、震飛敵方、回復 15 HP | **暴食大橘砸地**：天降巨罐造成深坑與高額傷害，並回復 25 HP |
| **小夫（隱藏）** | 120 | 無視風、超長預測線、每自己回合回復 5 HP | **黃金軌道衛星砲**：定位信標落地觸發垂直雷射，貫穿全部掩體（招牌技傷害與範圍最高） | **皇者領域・雙星天罰**：雙束黃金雷射貫穿掩體，並回復 30 HP |

- **隱藏角色解鎖方式**：在未解鎖狀態下，於**「角色整備室」頂部標題 Logo**、**首頁「毛球戰車大作戰」大標題**、**線上大廳標題**，或直接於**選角畫面／線上大廳的鎖定 `？？？` 隱藏角色卡**連續點擊 **5 下** 開啟密碼視窗，輸入 `1234` 即可金光解鎖並透過 `localStorage` 永久保存（已解鎖後不再重複跳出提示）。
- **操作方式**：於空白戰鬥畫面任意位置按住並往後拖曳即可調整角度與力道（預設開啟 **🎯 精準瞄準**，顯示完整彈道至落點、準星十字、爆炸半徑圈與「🎯 鎖定命中！」提示；右上 `🎯` 按鈕可隨時切換回經典短預測線），放開即發射；左下切換普攻／招牌／覺醒，右下發送四款頭頂表情動畫（窄屏直向自動排列為 2×2 表情區以兼顧 ≥44×44 px 觸控熱區）。
- **線上模式備註**：線上對戰依賴公開 PeerJS CDN 與公用 WebRTC 信令／STUN 伺服器，偶有外部網路波動；連線逾時（約 9 秒）會自動回落並提供「重新連線」與「退出房間」按鈕，單人與本機雙人模式完全可離線遊玩。

---

## 本地靜態預覽方式

由於本專案使用原生 ES Modules（`<script type="module">`），請以任意靜態 HTTP 伺服器開啟（請勿直接用 `file://` 開啟）：

### 方法一：使用 Python 內建伺服器（推薦）

於專案**上一層目錄**啟動，即可同時驗證子路徑（模擬 GitHub Pages）：

```bash
# Windows PowerShell / macOS / Linux
cd <FluffyTank 上一層目錄>
python -m http.server 8765
```

接著在瀏覽器開啟：
- 子路徑預覽（模擬 GitHub Pages）：`http://localhost:8765/FluffyTank/`
- 或在 `FluffyTank` 目錄內啟動 `python -m http.server 8765` 後開啟 `http://localhost:8765/`

### 方法二：使用 Node.js `npx serve`

```bash
npx serve -l 8765 .
```

---

## GitHub Pages 部署步驟

本專案目前版本為 **`v1.0.7`**（工作分支 `main`），所有資源引用皆採相對路徑（`./style.css?v=1.0.7`、`./js/main.js?v=1.0.7` 與相對 ES Module import），可直接部署於 GitHub Pages 子路徑（如 `https://<username>.github.io/<repo-name>/`）：

1. 將 `FluffyTank` 專案檔案推送至 GitHub Repository 的 `main` 分支根目錄（確認 `index.html` 位於發佈分支根目錄）。
2. 開啟 Repository 的 **Settings → Pages**。
3. 在 **Build and deployment → Source** 選擇 **Deploy from a branch**。
4. Branch 選擇 `main`、資料夾選擇 `/ (root)`，點擊 **Save**。
5. 等待約 1 分鐘部署完成，即可透過 `https://<username>.github.io/<repo-name>/` 遊玩，線上模式邀請網址會自動保留子路徑並帶入 `?room=XXXXX`。
