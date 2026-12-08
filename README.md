# 台灣電影時刻表

查台灣上映中、即將上映、剛下檔的電影，以及全台戲院今天起三天的場次。

## 運作方式

- GitHub Actions 每 12 小時（台灣時間 5:17、17:17）跑一次 `scripts/scrape.mjs`，從開眼電影網抓片單和各戲院場次，產生 `site/data/`，再部署到 GitHub Pages。
- 「剛下檔」靠 `data/history.json` 記錄每部片最後一天有上映的日期；從片單消失後會在「剛下檔」顯示 30 天。這份紀錄從第一次執行開始累積。
- 電影簡介抓自各片的開眼介紹頁，存在 `data/synopses.json`，之後只抓新出現的片。

## 本機執行

```sh
node scripts/scrape.mjs        # 需要 Node 22 以上，約 3 分鐘
npx serve site                 # 或任何靜態伺服器
```
