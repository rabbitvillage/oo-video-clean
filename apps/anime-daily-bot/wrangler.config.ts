// 建置設定：告訴工具「要一起上架的檔案（每天的圖）在哪個資料夾」。
// 格式跟影視站根目錄那一份一樣（cf 工具的格式，還在測試階段，日後可能會變）。
import { defineWranglerConfig } from "wrangler/experimental-config";

export default defineWranglerConfig({
  assetsDirectory: "public",
});
