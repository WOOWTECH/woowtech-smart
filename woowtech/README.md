# woowtech smart（渥屋智能）

這個 repo 是 [getpaseo/paseo](https://github.com/getpaseo/paseo)（Apache-2.0）的商用 fork。
運作方式跟 Home Assistant Core 加 HA App 一樣：使用者在自己的電腦上跑 daemon，App 只連自己的 daemon。
v1 平台是 iOS、Android、macOS 桌面版和 CLI。Windows 桌面版照 Mac 版的行為移植中（第 31 節）：2026-11-04 在一台 Windows 10 x64 上用未簽章的測試版實測過安裝、通知和更新；Windows 11、真人點通知、手機推播和簽章還沒測。

`woowtech/` 放 fork 專屬的東西。上游的檔案盡量不動，之後合併上游才不會一直衝突。

## 分支與上游

- `main` 是我們的產品線：上游 `836f1a9`（v0.8.0）加上我們的 commit。
- 本機的 remote `upstream` 指向 getpaseo/paseo，同步上游用：

  ```bash
  git fetch upstream
  git merge upstream/main   # 或只 cherry-pick 需要的修正
  npx tsx woowtech/tools/generate-zh-tw.mjs   # 上游改了簡體中文就重新產生繁體
  npm run format:files -- packages/app/src/i18n/resources/zh-TW.ts   # 產生器不排版（第 7 節）
  npx tsx woowtech/tools/generate-skills.mjs  # 上游改了 skills/ 就重新產生我們的 agent 技能（第 13 節）
  npm run build:server              # 守門從原始碼跑，但跨套件的匯入讀各套件的 dist
  node --test woowtech/*.test.mjs   # 合併後確認沒有帶回原版的更新來源、預設值、名稱、指令和連結，也沒有新的 workflow
  ```

  守門發現新的 workflow 檔時，push 之前先照第 18 節處理：GitHub 會啟用新的 workflow，觸發條件有 push 的話，加進它的那次 push 就會跑。

  推播、T1 通知導頁和配對連結另外要跑的單元測試，分別列在第 16 節的「合併上游之後」和第 19 節的「上游合併後要再確認」；網頁版的部署工具和守門在第 27 節，Hub 開關在第 28 節的「上游合併後要再確認」。

  只挑需要的修正時，照「上游同步紀錄」的做法，並在那一節記下拿了什麼、沒拿什麼。

- 改動原則：新程式放新檔案，接點只改上游很少動的檔案。上游每週大約有 100 個 commit，下面這幾個是熱檔，盡量別碰：
  `packages/server/src/server/agent/providers/claude/agent.ts`、`packages/server/package.json`、`packages/server/src/server/bootstrap.ts`。
- GitHub Actions 只開 CI、只跑 Ubuntu 上的測試，其他 10 個上游 workflow 在 GitHub 停用。Playwright 只在手動觸發並勾選時跑。typecheck job 也跑 `woowtech/*.test.mjs` 守門。理由、打開的步驟、前兩次執行的結果和修正見第 18 節。

## 跟上游的差異

### 1. App 身分與 EAS

- `woowtech/apply-identity.mjs` 會把 `packages/app/app.config.js` 裡的 Expo owner、slug、EAS project id 和 bundle id 換成我們的（預設 `io.woowtech.smart`）。
  repo 裡的 `app.config.js` 仍是上游原值，建置前再執行這個腳本，用法寫在檔案開頭。
- 連結 scheme 見第 5 節。
- `packages/app/eas.json` 多了 `preview` profile：產生內部發佈用的 release APK，並略過 lint。

### 2. 拿掉本地語音

- 原因：`sherpa-onnx-node` 靜態連結了 GPL-3.0 的 eSpeak NG，第一次啟動還要下載約 985MB 的模型。
- 做法：`packages/server/src/server/speech/providers/local/local-speech-runtime.ts` 會偵測這個套件有沒有安裝，沒裝就不產生本地語音設定。
  接點在 `local/config.ts` 的 `shouldIncludeLocalProviderConfig`。
- 影響：語音模式不能用，因為輪替偵測只有本地版。聽寫可以改走 OpenAI，要另外設定 `PASEO_DICTATION_STT_PROVIDER=openai`。
- 要恢復地端語音（例如企業版），把 `sherpa-onnx-node` 裝回去就好，不用改程式。
- daemon log 會出現「Local … selected but local provider config is missing」，真正原因是套件沒裝。這則訊息之後再改。

### 3. Claude Agent SDK 第一次用到才下載

- 原因：SDK 是 Anthropic 的專有授權（All rights reserved），不隨產品散佈。
- 載入順序（`packages/server/src/server/agent/providers/claude/claude-agent-sdk-runtime.ts`）：
  1. node_modules 裡有就直接用。開發機會有，因為它是 devDependency。
  2. 否則讀 `$PASEO_HOME/runtime-deps/claude-agent-sdk-<版本>.json` 指向的同版本 generation；沒有 pointer 時仍相容舊的 `claude-agent-sdk-<版本>/` 目錄。
  3. 沒有可載入副本，才從 npm registry 或鏡像下載；sha512 對不上就拒絕。下載約 1.33 MB，解壓後約 4.6 MB；首次等待時間取決於網路。
     解壓用 JS（`woowtech-npm-tarball.ts`），不呼叫 PATH 上的 `tar`：Windows 上它可能是 Git 的 GNU tar，會把 `C:\…` 當成「主機:路徑」（plan G15）。只收一般檔案和資料夾、路徑都在 `package/` 底下、不含 Windows 會另作解釋的名稱（`..`、磁碟代號、`:`、結尾的點或空白、`CON` 這類裝置名稱），大小和數量有上限，整份驗過才開始寫；結果跟系統 `tar` 解開的逐檔相同。Windows 上解壓後的改名，遇到 Defender 暫時鎖檔（EPERM、EACCES、EBUSY）會等一下重試（`utils/woowtech-rename-retry.ts`）。
- 受管理副本缺檔、語法錯誤或初始化失敗時，只把選中的副本移到同層 quarantine，重新下載一次。新副本用獨立實體 generation 目錄，完整性驗證與真正 import 成功後才原子更新 pointer，避免 Node 把舊 entry／相對依賴的失敗快取帶回來。local/dev SDK 的其他載入錯誤不自動修復。
- pointer 只接受同版本、合法 UUID 的 basename；格式錯誤、越界或含符號連結的路徑安全拒絕。失敗時清自己的 partial／未發布副本，不刪其他 generation 或整個 runtime-deps；舊副本與 quarantine 不自動回收。這是路徑檢查，不是防同權限惡意程序競態的檔案系統沙箱。
- `claudeQuery()` 必須立刻回傳 Query，所以 SDK 還沒載入時，它會先回傳 `DeferredQuery`（`deferred-query.ts`）。
  Query 的每個方法都寫明轉發，SDK 升版改了介面時會直接編譯失敗，不會默默漏掉某個呼叫。
- Claude 本身一律使用使用者自己安裝的 `claude`，這是上游原本的設計，SDK 內附的執行檔用不到。
- 找 `claude` 的順序：
  1. 使用者在 `agents.providers.claude.command` 手動指定的指令一律優先，解析方式跟上游一樣，不看下面兩步：找不到就顯示不可用，不會改用別的 `claude`。指令寫的是 `claude` 這個名字時也只找 PATH；要在 Dock 啟動的桌面版加自訂參數，請寫絕對路徑。
  2. daemon 的 PATH：`which -a claude`，每個候選各跑一次 `--version`（2 秒逾時），跟上游一樣。
  3. PATH 沒有可用的 `claude`，才依序試 `~/.local/bin/claude`、`~/.claude/local/claude`、`/opt/homebrew/bin/claude`、`/usr/local/bin/claude`。`~` 是 daemon 環境的 home（`os.homedir()`）。
     Windows 依序試 `%USERPROFILE%\.local\bin\claude.exe`（原生安裝程式和 WinGet 的 bootstrap）、`%APPDATA%\npm\claude.cmd`（npm 全域安裝）。WinGet 的套件資料夾上游本來就會找。Windows 的原生安裝程式不一定把 `.local\bin` 加進 PATH（plan G14）。
  - 原因：桌面版從 Dock 啟動時用的是登入 shell 的 PATH，裡面不一定有 `~/.local/bin`，而 Claude Code 的原生安裝程式把 `claude` 放在那裡。
  - 備援位置只算存在、可執行（Windows 沒有執行權限，看副檔名）、不是資料夾的檔案，也要通過同樣的 `--version`。符號連結指向的檔案也算：原生安裝程式的 `~/.local/bin/claude` 就是指向版本資料夾的連結。回傳連結本身的路徑，Claude Code 更新換版後照樣有效。
  - PATH 查詢本身出錯（不是找不到）時照上游拋出錯誤，不改試備援位置。
  - 寫在 fork 檔 `packages/server/src/executable-resolution/woowtech-claude-fallback.ts`。接點只有上游 `provider-launch-config.ts` 的 `checkProviderLaunchAvailable`（+4／-2 行）：呼叫端沒給 launch default、指令是預設的 `claude` 時補上備援。Claude 的可用狀態、診斷、版本和啟動都經過這裡；其他 provider 和熱檔 `agent.ts` 都沒動。
  - 測試：`woowtech-claude-fallback.test.ts` 在暫存目錄模擬 home、PATH 和 `/opt/homebrew`、`/usr/local`，不碰真的 home，也不執行真的 `claude`：四個位置各自、前面的位置優先、PATH 優先、手動指令優先（也不會改用備援）、不可執行／資料夾／`--version` 失敗的檔案跳過、原生安裝程式的連結、都沒有時找不到、Windows 的兩個位置和順序。守門 `woowtech/claude-executable.test.mjs` 把 HOME、PATH 指到暫存目錄，從原始碼確認 Claude provider 真的找得到 `~/.local/bin/claude`、版本由那個檔案回報，手動指令照舊；上游改寫 `checkProviderLaunchAvailable` 或 Claude provider 改傳自己的 launch default 時會失敗。
  - 上游測試 `provider-availability.test.ts` 的「Claude reports unavailable when the default command cannot be resolved」原本只把 PATH 指到空資料夾，現在也把 HOME 指過去（+8 行）。`/opt/homebrew/bin`、`/usr/local/bin` 沒辦法用環境變數隔開：在那裡裝了 `claude` 的機器上，這個上游測試會找到它、執行它的 `--version` 而失敗。
- 登入狀態：設定頁的供應商列表（App、桌面版）和 Claude 的診斷會顯示 Claude 的登入狀態。**只顯示，不擋**：可用狀態（ready）、`isAvailable` 和建立 Agent 都不看它。有些 API 設定偵測不到，擋下來反而錯。
  - 判斷順序照 Claude Code 的認證優先序（code.claude.com/docs/en/authentication）。先看 provider 的有效環境：daemon 的環境加上 provider 設定的 `env`，值是空字串等於沒設。環境決定不了，才執行 `claude auth status`（5 秒逾時）：

    | 偵測到的                                                       | 狀態                      | 設定頁（zh-TW／英文）                                                                                                                              |
    | -------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
    | `CLAUDE_CODE_USE_BEDROCK`／`VERTEX`／`FOUNDRY` 為真            | unknown                   | 可用 · 無法確認登入狀態／Login status unknown                                                                                                      |
    | `ANTHROPIC_AUTH_TOKEN`                                         | configured                | 可用 · 已設定 ANTHROPIC_AUTH_TOKEN／ANTHROPIC_AUTH_TOKEN is set                                                                                    |
    | `ANTHROPIC_API_KEY`                                            | configured（api_key）     | 可用 · 使用 API key（按用量計費），不是 Claude 訂閱／Uses an API key (billed per use), not a Claude subscription                                   |
    | `CLAUDE_CODE_OAUTH_TOKEN`                                      | configured                | 可用 · 已設定 CLAUDE_CODE_OAUTH_TOKEN／CLAUDE_CODE_OAUTH_TOKEN is set                                                                              |
    | `ANTHROPIC_PROFILE`，或聯邦的兩個變數都有                      | unknown                   | 可用 · 無法確認登入狀態                                                                                                                            |
    | 登入狀態 `loggedIn:false`                                      | needs_login               | **需要登入**（警告色）· 請在主機上執行 claude auth login，或設定 API key。／Login required · Run claude auth login on the host, or set an API key. |
    | claude.ai 登入、有方案、沒有 API key                           | signed_in（subscription） | 可用 · 已使用 Claude 訂閱登入／Signed in with a Claude subscription                                                                                |
    | Claude 設定檔裡的 API key（`apiKeySource: ANTHROPIC_API_KEY`） | configured（api_key）     | 同上面的 API key                                                                                                                                   |
    | apiKeyHelper、雲端供應商（`third_party`、非 firstParty）       | unknown                   | 可用 · 無法確認登入狀態                                                                                                                            |
    | Claude 設定檔裡的 token（`oauth_token`）                       | configured                | 可用 · 已設定認證資訊／Credentials are set                                                                                                         |
    | 其他已登入（例如 Console 的 API key、沒有方案資訊）            | signed_in                 | 可用 · 已登入／Signed in                                                                                                                           |
    | 找不到 `claude`、逾時、被中止、輸出不是 JSON                   | unknown                   | 可用 · 無法確認登入狀態                                                                                                                            |

  - 先看環境變數的原因：Agent 用的非互動模式只要有 `ANTHROPIC_API_KEY` 就一定用它，即使同時登入了訂閱；這時 `claude auth status` 仍回報 claude.ai 登入。
  - 不外洩：`claude auth status` 的輸出含帳號 email 和組織。程式只把固定欄位分類成上表的狀態，診斷、snapshot、log 和錯誤訊息都不帶原始輸出、email、key 或 token；變數只寫名稱。
  - 更新時機：跟著供應商重新整理（daemon 啟動、在供應商視窗按重新整理或重新跑診斷）。在主機上登入後要按一次重新整理；不另外監看登入檔。
  - 偵測不到、會顯示成別的：同時設了 `CLAUDE_CODE_OAUTH_TOKEN` 和 apiKeyHelper 時，Claude 用 apiKeyHelper，這裡顯示「已設定 CLAUDE_CODE_OAUTH_TOKEN」；Anthropic 的 active profile（`~/.config/anthropic`）和企業的 Claude apps gateway 不讀，gateway 使用者設了 `ANTHROPIC_API_KEY` 時會看到 API key 那一行。都只影響說明文字，不影響能不能用。
  - protocol：provider snapshot 的 entry 多一個選填欄位 `auth: { state, method? }`（fork 檔 `packages/protocol/src/woowtech-provider-auth.ts`，接到 `messages.ts`、`agent-types.ts` 各 +3 行）。兩個值在線上都是字串：App 遇到之後才加的值，顯示成「無法確認登入狀態」，不會整份 snapshot 解析失敗。舊 App 收到新 daemon 的 entry 會略過這欄；新 App 連舊 daemon 沒有這欄，照舊顯示「可用」。
  - 其他接點：
    - server：`AgentClient` 多一個選填的 `getAuthStatus`（`agent-sdk-types.ts`）；`provider-snapshot-manager.ts` 在 provider 可用後跟 `fetchCatalog` 同時讀（fork 檔 `server/agent/woowtech-provider-auth.ts`，失敗一律當沒有，只抄 `state`、`method` 兩欄）；`provider-registry.ts` 的包裝 client 轉接它（+2 行），所以繼承 Claude 的自訂 provider 讀自己的 `env`。
    - Claude：分類寫在 fork 檔 `providers/claude/woowtech-auth.ts`，機器 I/O 走 `woowtech-auth-io.ts`（測試換成假的）。熱檔 `agent.ts` 改了三處：`getDiagnostic` 的 Auth 行改用 fork 檔、刪掉上游把 `auth status` 原始輸出串進診斷的 `resolveClaudeAuth`、多一個 `getAuthStatus`。合併上游時如果上游又改回原始輸出，保留 fork 的版本。
    - App：`screens/settings/providers-section.tsx` 只在 provider 啟用且 ready 時套用（+34／-7 行）；文字與判斷在 fork 檔 `woowtech-provider-auth.ts`、`woowtech-provider-auth-detail.tsx`，文案在 `i18n/woowtech-copy.ts` 的 `claudeAuth`（只譯繁中，其他語言用英文）。CLI 的 `provider ls` 沒改。
      - 手機（compact）的列不畫狀態文字，只有圓點，所以名稱下一行在需要登入時以狀態開頭（「需要登入：請在主機上執行 claude auth login，或設定 API key。」／「Login required: …」）；圓點有無障礙文字（需要登入時是「需要登入」，其他狀態是下一行那句，例如「已使用 Claude 訂閱登入」）；整列的無障礙名稱也接上下一行（「Claude 供應商詳情，需要登入：…」）。
      - 原因（integ0929 iOS、Android 驗收）：手機畫面和無障礙樹都看不到「需要登入」。VoiceOver 把整列當成一個按鈕，只念它的名稱，裡面的圓點和說明都不在無障礙樹裡，所以狀態也要放進列的名稱。桌面寬的列不變。
  - 測試（都不執行真的 `claude`、不讀真的 `~/.claude`，也不看跑測試那台機器的環境變數）：
    - `providers/claude/agent.woowtech-auth.test.ts`：假的 `claude auth status` 含 email、org 和像 key 的字串，逐一驗證上表每個狀態的診斷行和 `getAuthStatus`、環境變數的優先序（含 API key 優先於訂閱）、空字串覆蓋、旗標為 0，以及診斷和結果都不含那些字串（斷言只印布林值）。
    - `server/agent/woowtech-provider-auth.test.ts`：snapshot 帶 `auth` 且仍是 ready、需要登入時 `validateAgentConfiguration`／`resolveCreateConfig` 照常通過、讀取失敗時仍 ready 且沒有這欄、不可用的 provider 不讀、重新整理後更新、繼承 Claude 的自訂 provider 與加了模型的 Claude 都讀得到。
    - `protocol/src/woowtech-provider-auth.test.ts`：新 App 保留、舊 daemon 沒有、舊 App 略過、之後才加的值、compact 編解碼、App 實際用的 generated validator。
    - App：`woowtech-provider-auth.test.ts` 用真的翻譯檢查 zh-TW、英文每個狀態的標籤、顏色和說明；`woowtech-provider-auth-row.test.tsx` 實際 render 供應商列表（zh-TW、英文），確認需要登入、token、API key、訂閱、未知和舊 daemon 的列；手機的列另外確認下一行、圓點的無障礙文字和整列的無障礙名稱，寬的列圓點沒有無障礙文字。

- 升級 SDK 時，這三個地方要一起改：
  - `CLAUDE_AGENT_SDK_VERSION`
  - `CLAUDE_AGENT_SDK_INTEGRITY`，用 `npm view @anthropic-ai/claude-agent-sdk@<版本> dist.integrity` 取得
  - `packages/server/package.json` 的 devDependency
- 不要開 TypeScript 的 `verbatimModuleSyntax`。一開，`agent.ts` 的 `import { type … } from "@anthropic-ai/claude-agent-sdk"` 會被編譯成 `import {} from …`，SDK 又變回啟動必要的相依套件，沒裝的話 daemon 會起不來。
- 第一次使用需要連到 npm registry 或設定的鏡像站。失敗不快取：不論用哪個模型，同一段對話的下一則訊息就會重新下載，不必重開對話，也不會自動重送失敗的訊息。下載連同讀取 body 的總逾時是 120 秒。
  - SDK 還沒載入時，對話的 Query 是 `DeferredQuery`；載入失敗後，它的每個呼叫都只會重複同一個失敗。熱檔 `agent.ts` 的 `ensureQuery()` 遇到這種 Query（`query.ts` 的 `claudeQueryLoadFailed()`）就換一個新的，新的會再向 daemon 的 SDK 來源要一次（+4 行，import 多一個名稱）。
  - 原因（integ0929 桌面驗收）：支援 fast mode 的模型，包括預設的 Opus 5.5（fast mode 關著也一樣），建 Query 時要先等 `applyFlagSettings`，載入失敗就在那裡浮現，失敗的 Query 卻留在對話上：下一則訊息沒有任何網路請求就以同一個錯誤失敗，第三則才重新下載。App 在第一則訊息前查 slash 指令或改權限模式時，也會先碰到失敗，情況相同。
  - 測試 `woowtech-claude-sdk-retry.test.ts`：假的 SDK 來源第一次載入失敗、之後成功。沒有指定模型、Sonnet 5、Opus 5.5（fast mode 關／開）、先查指令或改模式，以及經過 AgentManager 的 Opus 5.5，都要第二則訊息就成功、只載入兩次、不重送第一則。
- App 對 loader 自己的完整錯誤格式提供繁中提示（其他語言顯示英文），說明首次需要下載、來源無法連線，以及下一則訊息會重試；完整性與安裝失敗各有自己的提示。不翻一般 Agent 輸出或未知錯誤，也不把原始 URL、代理認證或 cause 帶進新提示。
  - daemon 把失敗的 turn 寫進時間軸時是一則 Agent 訊息：`[System Error] <錯誤>`（上游 `agent-manager.ts`）。時間軸（熱檔 `agent-stream/view.tsx` 的 `renderAssistantMessageItem`，+4 行）遇到整則剛好是 `[System Error] ` 加上完整自有格式時，改用錯誤通知顯示翻譯後的提示；error notification 本身也照舊翻譯（`utils/claude-sdk-error.ts`）。其他 `[System Error]`、多帶 code 或診斷的訊息照原文顯示。複製按鈕仍複製原文，回報問題時看得到錯誤代碼。
  - 原因（integ0929 桌面驗收）：原本只接在錯誤通知，失敗的 turn 不走那裡，桌面版時間軸一直顯示英文原文。
  - 測試：`utils/claude-sdk-error.test.ts` 用 App 的 reducer 和 i18n 確認 daemon 那一則在 zh-TW、英文顯示的文字，以及不該翻的訊息；`woowtech-claude-sdk-retry.test.ts` 釘住 daemon 經 AgentManager 寫出的那一則；守門 `woowtech/claude-sdk-error-display.test.mjs` 檢查 `view.tsx`、`message.tsx` 的接點，合併上游時接點被拿掉就會失敗。
- 公司網路設定（只影響 SDK 下載，不更換 daemon 的全域 dispatcher）：
  - `https_proxy`／`HTTPS_PROXY`、`http_proxy`／`HTTP_PROXY`：小寫優先；HTTPS 沒有專用代理（或設為空字串）時使用 HTTP 代理。代理 URL 可含認證，錯誤不回傳 URL、headers 或原始網路錯誤。
  - `no_proxy`／`NO_PROXY`：小寫優先（含空字串），支援主機、主機加 port、子網域 suffix、逗號或空白分隔清單，以及 `*` 全部直連。
  - `NODE_EXTRA_CA_CERTS=/absolute/path/company-ca.pem`：在啟動 daemon **之前**設定；使用 Node 預設的額外 CA 機制，不關閉 TLS 驗證。已用測試 CA 在 Node 22.23.2、24.11.0 與 Electron 44.2.0 的 Node 24.20.0 驗證 direct／CONNECT；沒有 CA 時拒絕，有 CA 時成功。這不是實際公司代理的驗收。
  - `npm_config_registry`／`NPM_CONFIG_REGISTRY`：小寫優先，預設 `https://registry.npmjs.org/`。HTTP(S) URL 可含子路徑，尾端有無 `/` 都可以；不支援帶帳密、query 或 fragment 的 registry URL，會明確拒絕。不讀 `.npmrc` 認證，也不讀 registry metadata 的 integrity；版本與 sha512 仍然釘死。
  - 桌面版從 Dock 啟動會繼承登入 shell 的環境變數；請把 registry、代理或 CA 設定寫進 shell 設定檔，再重新啟動桌面版。不要為此設定 `NODE_USE_ENV_PROXY`，它會影響其他連線。
- `woowtech/claude-sdk.test.mjs` 用 TypeScript AST 守住純型別 import 與 loader 唯一的 literal dynamic import；`query.ts`／`rewind.ts` 只能透過 ensure 載入。另檢查 SDK 是 devDependency、undici 是 server 的直接 production dependency，並用 electron-builder 純依賴收集確認包含 undici、排除 SDK。這不是實際 asar 驗證。CI 的 typecheck job 會跑所有 woowtech 守門（第 18 節）。
- 關閉對話時會出現「close query interrupt … ProcessTransport is not ready for writing」的警告，這是上游原本就有的（先 close 再 interrupt），跟這項改動無關。

### 4. 更新來源改成我們自己的

原版有三條路會把我們的產品換回原版 Paseo，都已改掉。手機 App 沒有 OTA 更新，不受影響。

- 桌面版自動更新：`packages/desktop/electron-builder.yml` 的 `publish` 改指向公開的發佈專用 repo `WOOWTECH/woowtech-smart-releases`。
  原始碼 repo 是私有的，使用者電腦上的 App 讀不到它的 Releases，所以安裝檔要放在另一個公開 repo。這個 repo 第一次正式發佈時再建。
- daemon 自我更新：原版會執行 `npm install -g @getpaseo/cli@latest`。
  現在預設改用 `unavailable-npm-global-cli.ts`，一律拒絕並提示改更新桌面版，不會執行 npm。
  v1 的 daemon 跟著桌面版一起發佈。不改成「我們自己的 npm 套件名」，是因為萬一那個名字被別人搶先註冊，對方就能把程式推到使用者電腦上。
- 下載連結：App 的 Apple Silicon 版下載連結（`desktop-updates.ts`）、Rosetta 提示的備用網址、CLI 的 `open` 和 `onboard` 指令，都改成我們的發佈頁。
- `woowtech/update-sources.test.mjs` 會檢查打包設定裡的每一個 `publish`，並掃描 app、cli、desktop、server 的原始碼，確認沒有原版的下載或發佈網址。
- Apple Silicon 版的下載連結用的是 `Paseo-<版本>-arm64.dmg` 這個檔名。之後改品牌、動到 `electron-builder.yml` 的 `mac.artifactName` 時，`desktop-updates.ts` 的 `buildMacAppleSiliconDownloadUrl` 要一起改。

### 5. 跟官方 Paseo 共存（品牌識別第一步）

同一台電腦裝了官方 Paseo 時，原本兩邊共用資料夾、port、連結 scheme 和桌面版身分：後啟動的 daemon 搶不到 port，App 甚至可能連到官方的 daemon。現在全部分開：

| 項目                 | 原版                               | woowtech smart                                       |
| -------------------- | ---------------------------------- | ---------------------------------------------------- |
| daemon 資料夾        | `~/.paseo`                         | `~/.woowtech-smart`                                  |
| 預設 port            | 6767                               | 6770                                                 |
| 連結 scheme          | `paseo://`                         | `woowtech-smart://`                                  |
| 桌面版 appId         | `sh.paseo.desktop`                 | `io.woowtech.smart.desktop`                          |
| 桌面版名稱／執行檔   | `Paseo`                            | `woowtech smart`（`woowtech smart.app`）             |
| 桌面版更新下載快取   | `@getpaseodesktop-updater`         | `io.woowtech.smart.desktop-updater`                  |
| Linux 的桌面項目     | `Paseo.desktop`                    | `woowtech smart.desktop`                             |
| CLI 指令             | `paseo`（`~/.local/bin/paseo`）    | `woowtech-smart`（`~/.local/bin/woowtech-smart`）    |
| daemon 行程名        | `Paseo Supervisor`、`Paseo Daemon` | `woowtech smart Supervisor`、`woowtech smart Daemon` |
| agent 技能           | `paseo`、`paseo-advisor`…          | `woowtech-smart`、`woowtech-smart-advisor`…          |
| 技能儲存的暫存資料夾 | `.paseo-skills-transaction-*`      | `.woowtech-smart-skills-transaction-*`               |

- 右欄的值都寫在品牌設定 `woowtech/brands/woowtech.json`，程式從那裡讀（第 30 節）。Apporo smart 有自己的一組，跟上游和渥屋智能都不同，三者可以裝在同一台電腦和同一支手機。
- port 在 daemon、App（本機備援位址、手動新增主機的預設值）、CLI 說明和 SSH 連線的預設值都一致。
- 桌面版啟動時會併入登入 shell 的環境變數，但不採用其中的 `PASEO_HOME` 和 `PASEO_HOST`。使用官方 Paseo 的人可能在 shell 設定檔 export 這兩個值，指向官方的 `~/.paseo` 或 daemon；採用的話，我們的 daemon 會搬進官方的資料夾，桌面版呼叫的 CLI 也會連到官方的 daemon。
  - App 自己啟動時就帶著的值照樣有效，桌面版的 e2e 和 smoke 測試靠這個指定暫存 home。
  - 寫在 `packages/desktop/src/login-shell-daemon-target.ts`，測試是旁邊的 `login-shell-env.daemon-target.test.ts`。`woowtech/coexistence.test.mjs` 也從原始碼實際跑一次，上游合併後跟其他守門一起檢查。
  - CLI 仍然照 `PASEO_HOME`、`PASEO_HOST` 走：在 export 了這兩個值的 shell 裡執行 `woowtech-smart`，會連到它們指的 daemon。
- daemon 的行程名不同，在活動監視器和 `ps` 裡分得出來，`pkill -f 'Paseo Daemon'` 也不會停掉我們的。沒有程式用行程名找 daemon。
  - 本地語音的 worker 叫 `woowtech smart Voice`（上游是 `Paseo Voice`）。本地語音已拿掉（第 2 節），平常不會啟動；企業版裝回去時名稱就是對的。
  - `woowtech/names.test.mjs` 檢查這三個行程名。
- scheme 同時用在桌面版載入介面的來源、系統註冊的連結、手機 App、深層連結、舊的配對連結（2026-10-26 以前的 QR Code，第 19 節）和 daemon 的 CORS 白名單。原版的 `paseo://` 連結留給官方 Paseo，我們不接；診斷報告會把兩種連結都遮掉，也會遮掉 https 連結的 `#offer=`。
- electron-builder 用 `executableName` 命名 `.app` 和主執行檔，用 `productName` 命名 helper，所以兩個設成一樣，跟上游相同。
- 用名稱找桌面版的地方都改了：CLI 的 `open`、`bin/paseo`（透過 helper 執行 CLI）、打包腳本、Linux 啟動器。
- 更新下載快取在系統的快取資料夾底下（macOS 是 `~/Library/Caches/`）。資料夾名稱由 electron-builder 從 `package.json` 的 `name` 算出來寫進 `app-update.yml`，`publish` 裡設的值會被蓋掉。
  上游的 `@getpaseo/desktop` 會算出跟官方 Paseo 同一個資料夾，所以 `electron-builder.yml` 用 `extraMetadata.name` 把打包進去的名稱改成 appId。
  - 跟著改成我們的：Windows 安裝時留給差異更新用的安裝檔副本、解除安裝加上 `--delete-app-data` 時清掉的 `%APPDATA%\<名稱>`。Linux deb/rpm 的套件名稱從 `woowtech smart` 變成 `io.woowtech.smart.desktop`。
  - 不受影響：`main.ts` 一啟動就用 `app.setName` 改名，userData 和 log 資料夾看的是那個名稱。
  - electron-builder 用套件名稱在 workspace 裡找桌面版的相依套件，改名後找不到，會改成逐一走訪 `node_modules`。兩種做法收集到的模組完全相同（277 筆，連版本和來源路徑都一樣），升級 electron-builder 後要再比對一次。
    會退回逐一走訪，是因為在 repo 根目錄也找不到：根目錄的 `package.json` 沒有 `dependencies` 和 `optionalDependencies`（上游 2026-04 才拿掉）。合併上游後如果又出現，electron-builder 會改打包根目錄的相依套件，桌面版自己的（electron-log、electron-updater、`@getpaseo/server` 等）都不會進 app.asar，打包本身不會報錯。
- Linux 的桌面項目：electron-builder 用 `executableName` 命名 `.desktop` 檔，打包進去的 package.json 用 `desktopName` 指出哪個是這個 App 的。上游在 `packages/desktop/package.json` 寫死 `Paseo.desktop`，那個檔上游常改，所以同樣用 `extraMetadata` 改成 `woowtech smart.desktop`。`main.ts` 啟動時也設同一個名稱；桌面版的打包 smoke 檢查兩者一致。
- `woowtech/coexistence.test.mjs` 檢查以上所有值彼此一致，也掃描原始碼裡不能再出現 `~/.paseo` 和 6767。快取資料夾名稱和打包後的 `desktopName` 直接交給桌面版的 electron-builder 計算。
- CLI 指令改叫 `woowtech-smart`，兩邊的 CLI 可以裝在同一個 PATH 上，見第 12 節。
- agent 技能和它們的暫存資料夾改用我們的名字，兩邊的 daemon 不會改寫、刪除或復原對方的，見第 13 節。
- 還沒處理的：
  - 安裝檔檔名仍是 `Paseo-…`，第二步改名稱時跟 `desktop-updates.ts` 的 DMG 連結一起改。
  - 手機 App 的 bundle id 仍在建置前由 `apply-identity.mjs` 套用。
  - Linux 的執行檔名稱含空白。Linux 不在 v1，要支援時再考慮 `linux.executableName`。

### 6. 看得到的名稱（品牌識別第二步）

- 介面文字：`packages/app/src/i18n/brand.ts` 在語系載入時把「Paseo」換掉，語系檔本身不動（英文語系檔上游 90 天改了 133 次）。
  - 中文顯示「渥屋智能」，「Paseo Desktop」變成「渥屋智能桌面版」。中文字之間的空格會拿掉，與英文單字之間的空格保留。
  - 其他語言顯示「woowtech smart」。
  - 只替換語系資源，不動插入的值，使用者自己叫 Paseo 的專案名稱不會被改。`$PASEO_PORT`、`paseo.json` 這類全大寫或小寫的技術名稱也不受影響。
  - 翻譯裡的 `paseo <指令>` 也在這裡換成 `woowtech-smart`，見第 12 節。
- App 裡寫死的 4 句英文，以及網頁版的名稱和標題都已改。`git/use-actions.tsx` 裡有一句要跟 daemon 的英文錯誤訊息完全一致，是刻意保留的例外；使用者看到的是翻譯後的文字，已經替換過。
- 安裝檔改名為 `woowtech-smart-<版本>-<架構>.dmg` 等，App 的 Apple Silicon 下載連結跟著改。Linux 套件的維護者欄位改成 WoowTech。
- agent 透過 ACP 看到的 `clientInfo.name` 改成 `woowtech smart`。
- 手機 App 的名稱和 bundle id 直接寫在 `app.config.js`：正式版 `io.woowtech.smart`，Debug 版 `io.woowtech.smart.debug`。
  - 中文手機桌面顯示「渥屋智能」（Debug 版是「渥屋智能 Debug」），兩個平台都由 Expo 的 `locales` 寫入：`ios` 底下的 `CFBundleDisplayName`、`CFBundleName` 進 iOS 的 `InfoPlist.strings`，`android` 底下的 `app_name` 進 `values-b+zh+Hans`、`values-b+zh+Hant` 的 `strings.xml`（fixes-0928）。
    - Expo 54 的 prebuild 會把 `ios`、`android` 以外的鍵同時寫進兩個平台。原本 `CFBundle*` 放在共用層，Android 多出兩筆預設語系沒有的字串，本機 `assembleRelease` 的 `lintVitalRelease` 報 4 個 ExtraTranslation（2026-09-27 Android 輪次），只能略過 lint 才建得起來。
    - `plugins/with-localized-app-name.js` 和它的單元測試已刪除（integration-0928，協調者決定）。它當初替 Android 補上 `app_name`：那時共用層只有 iOS 的鍵，Expo 寫到 Android 的只是用不到的 `CFBundle*`。現在 `android` 底下直接給 `app_name`、由 Expo 寫入，fixes-0928 已從 `app.config.js` 拿掉註冊；它讀的是共用層的 `CFBundleDisplayName`，分平台之後就算再註冊也不會寫任何東西。
  - `apply-identity.mjs` 現在只處理 Expo 帳號相關的 owner、slug、project id。
- iOS 的主畫面顯示名稱欄位是 `CFBundleDisplayName`，`CFBundleName` 是 bundle 的短名稱（[Apple 欄位說明](https://developer.apple.com/library/archive/documentation/General/Reference/InfoPlistKeyReference/Articles/CoreFoundationKeys.html)）。沒有證據能保證名稱太長時會切換到短名稱，也不能僅憑截圖判斷改讀了 `PRODUCT_NAME`。
  - `app.config.js` 的 `ios.infoPlist.CFBundleName` 是「woowtech smart」，`locales` 的 zh-Hans、zh-Hant 設「渥屋智能」。這次只更正說明，不改顯示名稱、Xcode 的 `PRODUCT_NAME`、執行檔或 `.app` 名稱。
  - iOS 26.5 英文模擬器驗收：Debug 產物的 `CFBundleDisplayName` 已是「woowtech smart Debug」、`CFBundleName` 已是「woowtech smart」，主畫面仍顯示「woowtechsmart…」，「設定 → App」則顯示完整名稱。短名設定沒有修好主畫面標籤；需再確認 SpringBoard 的空白與截斷行為。正式版顯示名稱較短，但主畫面結果尚未驗證，不宣稱兩版相同。中文 Debug 主畫面已觀察到「渥屋智能 Debug」。
  - 已經 prebuild 過的 `packages/app/ios` 要重新 prebuild 才會套用。
  - iOS 的相機、麥克風、照片和區域網路權限提示（`app.config.js` 的 `iosPermissionText`；區域網路是 2026-10-08 補的，第一次連到區網位址的主機時跳出）：寫出 App 名稱和用途，跟著手機語言顯示英文、繁中或簡中。原本是 `$(PRODUCT_NAME)`（Debug 版顯示成 woowtechsmartDebug）加只有英文，照片那句還沒說用途；Apple 曾因權限說明退件渥屋的 App（App Store 審查準則 5.1.1）。
    - 繁中、簡中寫在 `locales` 的 `ios` 底下，進 `InfoPlist.strings`。那裡不會展開 `$(PRODUCT_NAME)`，所以名稱直接寫「渥屋智能」。`android` 底下仍只有 `app_name`。
    - 英文寫在 `ios.infoPlist`；相機那句同時給 `expo-camera` 的 `cameraPermission`，照片那句會蓋過 `expo-image-picker` 的預設文字。
    - 守門 `woowtech/ios-permissions.test.mjs` 用 `expo config` 查兩個版本。prebuild 驗過：`zh-Hans.lproj`、`zh-Hant.lproj` 的 `InfoPlist.strings` 都有三句。已經 prebuild 過的 `packages/app/ios` 要重新 prebuild 才會套用。
    - 相機被拒絕之後系統就不再問（iOS 第一次，Android 第二次），掃描頁的「授予權限」改成開啟 App 在系統設定裡的頁面（`app/pair-scan.tsx` 的 `handleRequestPermission`，註解 `woowtech smart:`）；上游的按鈕這時什麼都不做，2026-10-14 POCO 實測發現。測試在 `components/pair-scan.app-link.test.tsx`。
  - iOS 的隱私清單 `PrivacyInfo.xcprivacy`（2026-10-08）：清單少宣告「需要理由的 API」（required reason API），App Store Connect 就不收那個建置。
    - API 的理由不用自己寫：`pod install` 時 React Native 把每個 pod 宣告的理由和它自己核心用到的合併進 App 的清單，所以 `expo-build-properties` 的 `ios.privacyManifestAggregationEnabled` 不能關。Firebase 的 SDK 各自帶清單（`.app` 裡的 `*_Privacy.bundle`）。
    - 2026-10-08 掃過 iPad 驗收版（Debug）的執行檔和三個內嵌 framework：`nm -u` 看 C 函式和常數，`strings` 看 selector。用到檔案時間、磁碟空間、UserDefaults 三類，清單都有，另外有 React Native 核心的開機時間；沒用到 `activeInputModes`。正式版上傳前用同樣方法再掃一次。
    - `app.config.js` 的 `ios.privacyManifests` 只寫 App 自己的部分：不追蹤；收集裝置 ID，用途是 App 功能，不連結到使用者身分。裝置 ID 是 FCM token：daemon 把它交給推播中繼，中繼為了每日上限保留它的 SHA-256，到那一天（UTC）結束（第 16 節）。2026-10-14 加上「其他使用者內容」（同樣是 App 功能、不連結身分、不追蹤）：AI 內容回報在使用者打開「附上這則訊息」時會帶一則 AI 回覆的文字，回報服務保存 30 天。App Store Connect 的「App 隱私權」問卷要跟這裡、跟 Firebase 清單宣告的一致。
    - Apple「常用第三方 SDK」名單上的 `hermes` 是 Imgur 的 SDK，不是 React Native 的 Hermes 引擎（Apple DTS 在開發者論壇的回答），`hermes.framework` 裡沒有清單是正常的。
    - 守門 `woowtech/ios-privacy-manifest.test.mjs`：`ios.privacyManifests` 的內容，以及合併沒有被關掉。
  - Android 的權限（2026-10-08）：Expo prebuild 的範本會要求 `SYSTEM_ALERT_WINDOW`（在其他應用程式上層顯示），只有 React Native 的除錯工具用得到，Google Play 卻會列在商店頁上。`app.config.js` 的 `android.blockedPermissions` 把它拿掉，prebuild 會寫成 `tools:node="remove"`。守門 `woowtech/android-permissions.test.mjs`。
  - 背景播放／錄音（2026-12-26，0.18.1 送審前）：expo-audio 57 預設 `enableBackgroundPlayback: true`，會在 Android 加 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MEDIA_PLAYBACK` 和 `AudioControlsService`（前景服務類型 mediaPlayback），iOS 加 `UIBackgroundModes` 的 `audio`。0.10.1 用的 expo-audio 1.0 沒有這些。App 只在畫面開著時播放和錄音；Play 要 target 34 以上的 App 在 Console 聲明每一種前景服務並附影片（https://support.google.com/googleplay/android-developer/answer/13392821 ），Apple 2.5.4 會退沒用到的背景模式。`app.config.js` 給 expo-audio `enableBackgroundPlayback: false`、`enableBackgroundRecording: false`。守門 `woowtech/android-permissions.test.mjs`（沒有任何 FOREGROUND_SERVICE 權限）和 `woowtech/ios-permissions.test.mjs`（沒有背景音訊模式）。
- 桌面版（macOS）的「關於」視窗和 Finder 的「取得資訊」：版權是 `© 2026 WOOW TECH CO., LTD.`，「關於」視窗另外顯示官網 `https://aiot.woowtech.io/`。原本 electron-builder 用 `package.json` 的 author 產生「Copyright © 2026 Mohamed Boudra」，那是上游作者。
  - `electron-builder.yml` 的 `copyright` 寫進 Info.plist 的 `NSHumanReadableCopyright`，Windows 執行檔的版權欄也用它。
  - `main.ts` 在 `app.setName` 後面呼叫 `app.setAboutPanelOptions(woowtechAboutPanelOptions())`（+3 行）。內容在 fork 的 `src/features/woowtech-about-panel.ts`：同一行版權，官網放在 `credits`，因為 macOS 不顯示 `website`（Linux 才顯示）。官網取自 `BRAND_LINKS.website`。App 名稱和版本照預設，從 Info.plist 讀。沒打包的開發版也顯示同樣的版權和官網。
  - 選單的「關於 woowtech smart」是 Electron 原生的 `role: "about"`，顯示的就是這些設定。
  - 不改 `packages/desktop/package.json` 的 `homepage`、`author`：`scripts/sync-workspace-versions.mjs` 同步版本時會從根目錄的 `package.json` 蓋回上游的值，macOS 版也用不到它們（見「接下來」）。
  - 測試 `src/features/woowtech-about-panel.test.ts`。守門 `woowtech/desktop-about.test.mjs`：請 electron-builder 算出寫進 Info.plist 的版權；從原始碼跑 `woowtechAboutPanelOptions`，版權要跟它相同、官網在 `credits`；`main.ts` 在 `app.whenReady()` 之前呼叫一次，沒有別的地方改「關於」的設定；選單仍是 `role: "about"`。
- 桌面版（macOS）的麥克風權限提示（聽寫用）：寫出 App 名稱和用途，跟著系統語言顯示英文、繁中或簡中，句子跟 iOS 相同。原本是 Electron 的「This app needs access to the microphone」。
  - 英文寫在 `electron-builder.yml` 的 `mac.extendInfo`。繁中、簡中是 `packages/desktop/assets/lproj/zh_TW.lproj`、`zh_CN.lproj` 裡的 `InfoPlist.strings`，由 `mac.extraResources` 複製到 App 的 `Contents/Resources/` 同名資料夾。electron-builder 沒有放 `InfoPlist.strings` 的專用設定。
  - 資料夾用 Electron（Chromium）本來就有的 `zh_TW.lproj`、`zh_CN.lproj`，Chrome 也放在這兩個。另外加 `zh-Hant.lproj` 的話，App 會有兩個繁中語系。CoreFoundation 把 zh-Hant-TW、zh-Hant-HK 對到 `zh_TW`，zh-Hans-CN、zh-Hans-SG 對到 `zh_CN`。
  - `electronLanguages` 沒設。設了的話，electron-builder 先刪掉不要的語系資料夾，再複製 `extraResources`，這兩個檔案照樣會放進去。
  - 只加麥克風：桌面版只用到它（`getUserMedia` 只要聲音，`entitlements.mac.plist` 也只有 `audio-input`）。Electron 預設的相機、藍牙、系統聲音擷取說明不動，用不到。
  - 檔案放 `assets/`，不放 `build/`：根目錄的 `.gitignore` 忽略 `build/`，新檔案容易漏加。
  - 守門 `woowtech/desktop-permissions.test.mjs`：請 electron-builder 讀設定，檢查英文句子、兩個 `InfoPlist.strings` 的鍵和開頭（在 macOS 上另外用 `plutil` 讀一次）、`extraResources` 的對應，以及 Electron 有這兩個資料夾。
- App 的 vitest 原本只跑 `src/`，`plugins/` 的測試（包含上游的 `with-paste-input.test.ts`）從來沒被執行過，已加進單元測試的 include。
- `woowtech/names.test.mjs` 檢查安裝檔名稱與下載連結一致、App 裡寫死的文字、agent 看到的名稱，並用 `expo config` 檢查手機 App 的實際設定。
  - iOS 短名稱查兩處，也查不超過 15 字：`expo config --type prebuild` 裡 `app.config.js` 自己設的 `ios.infoPlist.CFBundleName`；`expo config --type introspect`（`woowtech/expo-config.mjs` 的 `expoIntrospectedConfig`）算出的 Info.plist，和 zh-Hans／zh-Hant 的 `ios.CFBundleName`。
  - Android 的中文資源交給 Expo 自己的產生器（`expo/config-plugins` 的 `AndroidConfig.Locales.setLocalesAsync`）用實際設定寫一次，`values-b+zh+Hans`、`values-b+zh+Hant` 只能有 `app_name`：多出預設語系沒有的名字，正式版 lint 就會報 ExtraTranslation。
  - 只看 introspect 不夠：它會先讀既有的 `packages/app/ios/*/Info.plist` 再蓋上設定。prebuild 過的 `ios/` 裡已經有這個值時，`app.config.js` 的設定被拿掉，檢查照樣通過。
- CLI 的說明文字跟 CLI 改名一起處理，見第 12 節。
- 刻意沒改的：
  - `maestro/` 的 UI 測試流程還指向 `sh.paseo`：要用 Maestro 時再改 appId。
  - `fastlane/` 是上游的商店上架文案：上架前另外準備。
- bundle id 換了，之前裝在模擬器和手機上的開發版要重新 prebuild、重新建置；新版會以另一個 App 的身分安裝。

### 7. 繁體中文

- 上游只把 zh、zh-CN、zh-Hans 對應到簡體中文，**系統語言是繁體（台灣、香港）的裝置原本會顯示英文**。現在所有中文系統語言都顯示繁體中文，語言選單只列「繁體中文」。
  簡體語系（zh-CN）仍然可以載入，上游有很多測試拿它當範例，所以沒拿掉，只是不再對應也不列在選單上。
- `packages/app/src/i18n/resources/zh-TW.ts` 是產生的檔案，不要手改。
  - 產生方式：`woowtech/tools/generate-zh-tw.mjs` 把上游的簡體中文（連同外掛設定的翻譯）用 OpenCC 轉成台灣用語的繁體，再套 `woowtech/tools/zh-tw-terms.mjs` 的用詞修正。
  - 要改用詞，就改修正表再重新產生。
  - 產生器寫出的是 JSON 排版。重新產生後要再跑 `npm run format:files -- packages/app/src/i18n/resources/zh-TW.ts`，才會跟提交的檔案逐位元組相同；不跑的話，pre-commit 的格式檢查會擋下。
- 修正表處理 OpenCC 沒轉成台灣習慣的詞：
  - 一般詞彙，例如會話→工作階段、二維碼→QR Code、許可權→權限、日誌→記錄、歸檔→封存、新建→新增、命令→指令、退出→結束、地址→位址、超時→逾時、主機名→主機名稱，引號改成「」。
  - 看上下文的規則：
    - 英文原文講 tab 的「標籤」才改成「分頁」，工作區的 Labels 維持「標籤」。
    - 「通過」後面接東西才改成「透過」，「檢查通過」不變。
    - 插入英文詞時自動在中文前後補空格。
  - 上游簡中句子裡留下的英文名詞改成台灣用語：project 專案、workspace 工作區、provider 供應商、server 伺服器、terminal 終端機、model 模型、script 腳本、client 用戶端、relay 中繼、repository 儲存庫、branch 分支、remote 遠端、mode 模式、feature 功能、thinking 思考、runtime 執行環境、prompt 提示詞（system prompt 系統提示詞）、subagent 子 Agent、review 審查、draft 草稿、skill 技能、tools 工具、commands 指令、setup 初始化、teardown 清理、realtime voice 即時語音、turn 回合、desktop app 桌面版 App；「System Settings > Notifications」改成「系統設定」>「通知」。
  - 維持英文：Agent、Daemon、worktree（Agent、App 一律大寫單數）、Git 指令（commit、push、pull、merge、stash、rebase、squash、auto-merge）、PR、MR、issue、pull request、diff、hooks、token、縮寫、產品和品牌名稱。
- Host 統一譯為「主機」；Agent 保留英文。localhost、hostname、`--host`、網址、路徑、插值與使用者主機名稱不翻譯。
- Schedules 譯為「排程」。上游簡中把側欄的 Schedules 譯成「计划」，轉出來是「計畫」，跟 Plan 模式的「計畫」撞在一起，測試員也把那一頁當成 Plan。修正表只在英文原文有 schedule 時把「計畫」改成「排程」，Plan 相關的「計畫模式」「建議計畫」不動。
- 連線一律用「連線」，「連接」只用在「連接埠」。桌面版連上既有的 daemon 時，顯示「已連線到現有的 daemon」。
- 上游簡中留下的英文，產生器分兩種處理：
  - 句子裡的英文名詞（「新建 project」「设置 providers」）和只有一個英文名詞的標籤（「Workspaces」）：`zh-tw-terms.mjs` 的 `inChinese()` 和 `label()`，詞表見上面。
    - `inChinese()` 只改含中文的字串，依前後是中文還是英文決定要不要空格。
    - 路徑、檔名、網域、`/commands`、`@files`、`{{placeholder}}` 不動。後面接「.」和字母的英文詞也不動（`app.paseo.sh`、`AGENTS.md`、`project.json`），句尾的「.」和「...」不算。
    - 產生器和 `woowtech/zh-tw.test.mjs` 共用 `asWord()` 判斷字的邊界，規則由 `fixTerms()` 套用。
  - 整句沒翻的字串（原本 141 句，例如整個「終端機」設定頁、Daemon 更新卡片、版面配置、診斷、外掛記錄）：`woowtech/tools/zh-tw-untranslated.mjs` 以翻譯 key 記錄「上游英文＋繁中」。
    - 只有 zh-CN 和英文都還是那句英文時才套用。上游翻了或改了英文，產生器會列出「no longer apply」並回傳 1，照提示更新或刪掉那一筆。
    - 刻意保留英文的 key 列在同一個檔案的 `KEEP_ENGLISH`，例如專有名詞、Git 指令與合併方式、語言和主題名稱、輸入範例。
- 產生器只裝在 `woowtech/tools/`（自己的 package.json），不動上游的相依套件。第一次使用先 `npm ci --prefix woowtech/tools`。
- 測試：
  - `packages/app/src/i18n/zh-tw.test.ts` 檢查每個英文鍵值都有繁體、插入值的佔位符一致、沒有簡體專用字，並抽驗實際顯示的句子，包括測試員回報的「新增專案」「設定供應商」「工作區」「終端機」「輸入渥屋智能伺服器的位址。」和「已連線到現有的 daemon」。完整性檢查跟載入後的英文比，fork 自己的字串（第 14 節）也算在內。
  - `woowtech/zh-tw.test.mjs` 確認提交的繁體檔跟重新產生的一致，上游改了簡體卻沒重新產生時會失敗。另外檢查：中文句子裡不再出現上面那些英文名詞，也沒有只寫英文名詞的標籤；`fixTerms()` 不改檔名和網域；沒有中文字的字串都列在 `KEEP_ENGLISH`。

### 8. 圖示與 logo（品牌識別第三步）

- 採白底藍字（WOOW 標誌 #6183fc），跟 WOOW Home 的藍底白字做出區隔。桌面版的開發版用藍底白字，一眼能分辨。
- 白色底板只用在 App 圖示（iOS 主圖示、Android 自適應圖示的底色、macOS／Windows 圖示、網頁的主畫面圖示）。標誌放在 App 自己的背景上時一律去背（2026-10-07，owner：「logo 都要用去背的」）：Android 深色模式的啟動畫面原本是黑底上一塊白色圓角底板。
  - 啟動畫面 `splash-icon.png`：透明背景上的藍色標誌，800px。Android 12 以後系統把它畫在一個直徑三分之二畫布的圓裡，所以標誌寬 50%（對角線 64%，不會被切到）。
  - Android 的啟動圖是 prebuild 產生的：`@expo/prebuild-config` 的 `withAndroidSplashImages` 先用啟動畫面的背景色畫一塊 288dp 的方塊，再把標誌疊上去；`dark` 有 `image` 才會產生 `drawable-night-*`。原本 `dark` 只有背景色，深色模式就用淺色那張（白方塊），這才是黑底上出現白方塊的原因。所以 `dark.image` 也指向 `splash-icon.png`，深色版畫在黑方塊上。iOS 直接用原圖疊在背景色上，所以原圖本身也要去背。
  - favicon（網頁和桌面版視窗的小圖示，含執行中、需要注意兩種狀態點）：透明背景，標誌寬 92%。
  - iOS 18 的深色圖示（`ios-icon-dark.png`，透明背景上的藍色標誌，`app.config.js` 的 `ios.icon`）：系統自己畫深色背景。主圖示仍是不透明的白底，App Store 不收有透明通道的圖示。沒有提供染色圖示：prebuild 的 `withIosIcons` 會把染色圖示鋪到白底上（白色剪影就變成一整塊白），iOS 沒拿到染色圖示時會自己把主圖示染色；要做專用的染色圖示，先在實機上確認 iOS 怎麼替白底的圖上色。
  - Android 13 以後的主題圖示（`android-icon-monochrome.png`，`adaptiveIcon.monochromeImage`）：白色剪影，幾何跟自適應前景一樣（寬 40%），使用者開啟「主題圖示」時系統依桌布配色上色。
  - 通知圖示本來就是白色剪影；App 畫面裡的 logo 是向量繪製，本來就沒有底板。
- 來源是 `woowtech/brand/woowtech-symbol.svg`：設計系統的官方字形，是 PDF 轉出的 SVG，已經裁切到字形的範圍。
  - `woowtech/tools/flatten-symbol.py` 把它攤平成 `woowtech-symbol-path.svg`，共 10 筆路徑，畫出來跟原檔逐像素相同。
  - 不能合成一條路徑：筆畫會重疊，合成後在非零環繞規則下，交叉處會被挖成空洞。
  - 這 10 筆路徑和 viewBox 也抄在品牌設定 `woowtech.json` 的 `logo`，App 和圖示產生器讀的是那份（第 30 節）；`icons.test.mjs` 檢查兩份相同。
- `woowtech/tools/generate-icons.mjs` 產生全部 25 個圖示，需要 Google Chrome、sips 和 iconutil。加 `--out <資料夾>` 可以只輸出預覽。
  - 預設畫目前套用的品牌；`--brand apporo --out woowtech/brands/apporo/assets` 畫 Apporo 的那一套，放在品牌資料夾，換品牌時由 `apply-brand.mjs` 蓋到原位。
  - Chrome 用暫時的使用者資料夾，不會動到開著的 Chrome。
  - iOS：1024 滿版、沒有透明通道。
  - Android：自適應圖示的字形寬度 40%，落在安全區內，底色白色；通知圖示是白色剪影。
  - Headless Chrome 偶爾在寫完截圖後、關閉時當掉（exit code 2，「Teardown watchdog expired」），所以產生器看截圖檔是否寫出，最多試三次。只想換其中幾張圖時，用 `--out` 輸出到別的資料夾再挑檔案複製：Chrome 版本不同時，沒改的圖也會有像素差異。
  - favicon：字形放大，16px 也看得出輪廓。狀態點沿用上游的顏色，執行中是 #3b82f6、需要注意是 #22c55e。
  - macOS：照 824/1024 的格線畫，含陰影。
- App 裡的 logo 元件（`paseo-logo.tsx`，有 5 個地方在用）畫品牌設定的 `logo.paths`：渥屋智能是 WOOW 標誌，顏色見第 9 節。
- 網頁版和桌面版的啟動畫面用 CSS 遮罩畫標誌，沒有經過 logo 元件，到 2026-09-29 都還是上游 Paseo 的蝴蝶（手機版一直是 WOOW 標誌）。現在遮罩用 `paseo-logo.tsx` 的 `woowSymbolMaskSvg()`，跟元件同樣的 10 筆筆畫。上游留下的 `assets/images/butterfly-*.svg`、`favicon-*.svg` 在整個 repo（含官網）都沒有引用，已刪；App 用的 favicon 是 `generate-icons.mjs` 產生的 PNG。
- `woowtech/icons.test.mjs` 檢查以下幾件事，合併上游時如果被換回 Paseo 的圖示就會失敗：
  - 圖示內容：有品牌藍、沒有上游的黑色方塊。
  - 啟動畫面、favicon、iOS 深色圖示、Android 主題圖示的邊緣是透明的，沒有白色底板；主題圖示是白色剪影；`app.config.js` 接上這些圖，深色啟動畫面有自己的圖。
  - 尺寸和格式。
  - Android 的底色和通知的強調色。
  - logo 元件跟品牌檔一致。
  - 啟動畫面的標誌用品牌藍。
  - 出貨的檔案裡沒有上游 Paseo 蝴蝶的路徑資料（App、網頁、桌面版、server、CLI）。
- 換 logo 的步驟：
  1. 更新 `woowtech/brand` 裡的來源檔。
  2. 跑 `flatten-symbol.py`。
  3. 跑 `generate-icons.mjs`。
  4. 更新 `paseo-logo.tsx` 的路徑（測試會提醒）。

### 9. 品牌色

- 強調色用品牌藍 #6183fc，出現在主要按鈕（例如歡迎頁的「直接連線」）、開關和選取狀態。
  - 這是看過 A/B 兩版截圖後選定的。
  - 已知取捨：按鈕上的白字對比是 3.4:1，低於無障礙 AA 標準的 4.5:1。
- 深色背景上的連結用比較淡的 #8fa6fd，確保讀得清楚。
- 預設的深色主題原本帶上游的綠色調，現在背景改成中性灰（沿用 Zinc 的灰階），紅色也改用 Zinc 那組中性紅。其他深色主題（Zinc、Midnight、陶土、Ghostty）維持原樣。陶土原本叫 Claude，改名見第 22 節。
- 品牌色是品牌設定的 `colors.primary`（第 30 節）。App 從 `packages/app/src/styles/brand.ts` 的 `BRAND_COLOR` 讀，主題的強調色直接引用它；深色背景的連結色是 `colors.accentOnDark`（`BRAND_COLOR_ON_DARK`）。
  主題清單裡代表預設深色主題的色塊（上游是綠色 #2D8B62）也引用它。選單上深色主題顯示的是月亮圖示，這個色塊目前沒有畫出來。
- 另外兩處用到品牌色，上游都是綠色 #20744A：
  - Android 通知的強調色，通知的小圖示會染成這個顏色。`packages/app/app.config.js` 的 expo-notifications 外掛設定從品牌設定讀。
  - 網頁版的鍵盤焦點框。桌面版載入的是同一份網頁，所以也一起改了。寫在 `packages/app/public/index.html` 的 `*:focus-visible`，換品牌時由 `apply-brand.mjs` 寫入。
- 有意義的綠色維持上游原樣，色值也跟品牌綠不同：成功狀態、diff 的新增行、健康檢查通過的執行中腳本、自動接受模式（快速模式是黃色、規劃模式是藍色）、終端機的 ANSI 綠。
- logo 元件不管呼叫端傳什麼顏色，一律畫品牌藍，因為品牌標誌不應該跟著主題變色。
  - 啟動畫面也一樣。網頁版和桌面版的標誌是 CSS 遮罩，不經過 logo 元件（第 8 節），上游填的是主題的前景色，深色主題是白色、淺色主題是黑色。2026-10-05 起改成品牌藍，跟手機版一致。
- 測試：
  - `styles/theme.test.ts` 檢查品牌色和中性背景，`components/icons/paseo-logo.test.tsx` 檢查 logo 一律是品牌藍。
  - `woowtech/brand-colors.test.mjs` 掃描出貨的 App、網頁和桌面版檔案，連同 `app.config.js` 和 `electron-builder.yml`，不准出現上游的品牌綠。
    範圍包括 #20744A、上游主題的兩個亮色（淺色 #239956、深色 #7ccba0）和代表色 #2D8B62，十六進位和 `rgb()`／`rgba()` 寫法都算。

### 10. 說明與求助連結（品牌識別第四步）

- 對外連結都寫在 `packages/protocol/src/brand-links.ts`（`BRAND_LINKS`），App 和 CLI 共用。要改連結，只改這個檔案。
- 說明文件：官網 aiot.woowtech.io 還沒有說明頁，App 的 8 處和 CLI 的 2 處都先開官網首頁。哪個主題有了頁面，就改 `docs` 裡對應的那一項。
- 回報問題：寄信到 woowtech@designsmart.com.tw。
- AI 內容回報：**2026-11-25 起 App 不再顯示回報入口**（owner：「並且現在對話中會有那個回報的都要拿掉，paseo沒有這個」）。原本掛在 `components/message.tsx` 每則完成的 AI 訊息底下（訊息分段時每段都有一個旗子）；這次只拿掉那個接點（import、`getReportContent`、render 共 3 行），`components/ai-content-report/`、收件服務和 Worker 都留著，要恢復就把接點加回去。隱私權政策第 5 節和兩個商店的揭露（`plans/store-privacy-ai-report-1014.md`）還寫著這項功能，下次送審前要跟 owner 確認怎麼改；Google Play 的 AI 生成內容政策和 Apple 1.2 可能要求 App 內回報，送審被問到時再決定。以下是原本的說明。
  原本：已完成的 AI 訊息提供 App 內回報入口，預設只送原因與版本／平台／語言；附加單則訊息需使用者選擇並檢查可編輯預覽。建置時以 `WOOWTECH_AI_CONTENT_REPORT_URL` 指定 HTTPS 收件網址。未設定時不可送出，不把本機草稿視為已送達。
  - 上線方案（2026-10-14 owner 決定照 aiot／platform 的做法，**同日已上線**）：Cloud Run 服務 `smart-reports` ＋ Firestore ＋ Cloudflare Worker（`reports.woowtech.io`），與 `smart-push` 同一套，專案 woowtech-smart、asia-east1。程式、部署腳本與維運手冊都在 `woowtech/ai-content-report-cloudrun`（先讀它的 `README.md`）。收件網址 `https://reports.woowtech.io/v1/ai-content-reports`，0.8.1 的正式建置帶這個網址。回報由 owner 處理：通知信一到就看，另外每週看一次 Firestore。
  - 通知與保存：收到回報時，Cloud Monitoring 的 log 警示寄信到 woowtech@designsmart.com.tw（信中只有收件編號；Google 限制每個警示政策每天最多 20 封）。回報保存 30 天，由 Firestore TTL 刪除（到期後通常 24 小時內，期間仍讀得到）；沒有備份；每天最多收 2000 筆，超過回 429。查看與刪除走 Firestore 主控台或該資料夾的 `admin.mjs`。
  - 來源：手機 App 不帶 Origin；桌面版 `woowtech-smart://app`、網頁版 `https://smart.woowtech.io` 是跨來源請求，Worker 只對這兩個來源回 CORS（`DEFAULT_ALLOWED_ORIGINS`）。其他來源的 POST 回 403、預檢回 405，都不帶 CORS 標頭。Worker 的變數 `ALLOWED_ORIGINS` 會整份蓋掉這份清單：`wrangler deploy` 會清掉儀表板上設的 Text 值，設成 Secret 的卻會留著，儀表板貼程式的備案兩種都留著，所以每次重新部署前要先看線上有沒有設（步驟見 `woowtech/ai-content-report-cloudrun/README.md` 的「只更新 Worker」）。Origin 不是防濫用：不帶 Origin 的請求照樣收，防濫用靠每 IP 限流和每天 2000 筆的上限。網頁版的收件網址只能在 `expo export` 時寫進 bundle（`app.config.js` 的 `extra.aiContentReportUrl` → `APP_MANIFEST`）：`deploy-web.sh` 建置時帶這個網址，`check-export.mjs` 建置後檢查它在 bundle 裡（第 27 節）。
  - 上線時（10/14，owner 逐項核准）部署了服務與 Worker、實際收到警示信、把收件網址寫進建置，隱私權政策加了第 5 節「AI 內容回報」；兩個商店的揭露答案在 `plans/store-privacy-ai-report-1014.md`。之後改收件方式、保存期限或通知內容，政策與商店揭露要一起改。收件編號代表已寫入 Firestore，不代表已人工處理；逾時可能已送達，重試可能產生重複記錄。
  - 網頁版回報的現況（D4）：Worker 的程式從 2026-10-27 起放行網頁版（`74b8710ae`），但線上跑的還是 2026-10-14 那一版（2026-10-27 17:14 CST 實測：網頁版來源的預檢得 405、沒有 CORS 標頭，桌面版來源得 204）。owner 照 `woowtech/ai-content-report-cloudrun/README.md` 的「只更新 Worker」重新部署並跑完 V1–V5、V8 之前，網頁版送不出回報。桌面版與網頁版的回報平台欄位分別是 `desktop` 與 `web`（D5，`2bd750531`；O10 未決，不要的話先 `git rm` 它的客戶端測試檔，再 `git revert 2bd750531`）。
  - 回報 Worker 的 wrangler 登入：固定用 `XDG_CONFIG_HOME=~/.local/share/woowtech-smart/wrangler-reports`、wrangler 4.149.0，scopes 只有 `account:read user:read workers_scripts:write workers_routes:write zone:read`，用完一定 logout（O12 只放寬 Pages 的登入，因為這組 scopes 含 `workers_routes:write`，能改 zone 的 Worker 路由；第 27 節）。接收器 README 的指令寫成 shell 函式 `wr`，不是變數 `$WR`：zsh 不會把變數拆成指令和參數。Worker 更新流程的查證來源是 wrangler 4.149.0 自己的 `wrangler-dist/cli.js`（2026-10-27 唯讀讀過，沒有用它部署）；Tail Worker 在儀表板的哪裡看得到、這五個 scopes 夠不夠做 `custom_domain` 加 `ratelimits`，還沒確認，README 裡也這麼寫。
  - 第一版接收器（檔案佇列＋Gmail 通知）留在 `woowtech/ai-content-report-service`，**不是上線路徑**：它要常駐主機與持久磁碟，Gmail 通知要 OAuth，這兩樣都沒有。它的 `contract.mjs` 是兩個接收器共用的契約（Cloud Run 版有一份副本，`contract-sync.test.mjs` 檢查兩份一致；App 端的送出邏輯在 `packages/app/src/components/ai-content-report`），測試也保留。以下是它的細節，改用該方案時才用得上：
    - 獨立接收器位於 `woowtech/ai-content-report-service`，使用 Node 20 以上。`AI_REPORT_QUEUE_DIR` 必須是絕對路徑，目錄權限 0700、記錄 0600；預設僅監聽 loopback。`AI_REPORT_ALLOWED_ORIGINS` 是網頁來源的逗號分隔清單，不接受萬用字元。
    - 接收器附非 root `Dockerfile`，build context 為 repo 根目錄。單一 instance 使用私有持久化 volume；不能直接放到無持久磁碟或多 instance 的環境。`queue-admin.mjs show|delete <receipt>` 僅供受限管理終端使用；`show` 會顯示使用者選擇附加的內容，不能導入集中 log。刪除會同步目錄並確認記錄已消失。
    - 正式啟用前需安排 HTTPS、持久化儲存、限制佇列的讀取權限及回報處理人員。預設以 socket 來源 IP 限流。反向代理部署時須一起設定 `AI_REPORT_TRUSTED_PROXY_ADDRESS`（Node 實際看到的單一代理 IP）與 `AI_REPORT_CLIENT_ADDRESS_HEADER`；僅信任該 peer，要求一個合法 IP。代理必須覆寫此 header（例如 `X-Real-IP`），不能附加或轉交用戶提供的值。收件檔案及目錄均 fsync 後才回傳 201。預設保存 30 天，啟動及每日清除到期資料（正常運作下可能延後最多一天）；上限 10,000 筆／100 MiB；可透過 `AI_REPORT_RETENTION_DAYS`、`AI_REPORT_MAX_QUEUE_RECORDS`、`AI_REPORT_MAX_QUEUE_BYTES` 調整，變更期限也要更新政策。
    - Gmail 通知是獨立 CLI one-shot：`AI_REPORT_QUEUE_DIR=/absolute/private/queue AI_REPORT_GMAIL_ENV_FILE=/absolute/private/gmail.env node woowtech/ai-content-report-service/notification-worker.mjs`。只掃當次 queue；退避到期後須再次執行，不會等待或自建排程。**排程、背景看信及正式寄送均未啟用，也不會啟用**（上線改走上面的 Cloud Run 版）。Dockerfile 只納入執行模組，預設仍只啟動接收器。
    - Gmail 專用 env 不從 connector 或一般 process env 取憑證。env 所在目錄及 queue／notifications 須由執行 UID 擁有且為 0700；env、queue 記錄及狀態為 0600 regular file，拒絕 symlink（包含路徑祖先）與 hard link；macOS 請使用 canonical 絕對路徑。env 必填 `GMAIL_CLIENT_ID`、`GMAIL_CLIENT_SECRET`、`GMAIL_REFRESH_TOKEN`、`GMAIL_SENDER`、`GMAIL_RECIPIENT`，每行 `KEY=value`，不加引號、不使用 export／插值。sender 是授權信箱或已驗證寄件別名；recipient 是部署者設定的單一固定信箱，可換部署 env，不採用 report 欄位。文件及測試範例僅用 `sender@example.invalid`／`review@example.invalid`，不得填入真憑證或信箱到 repo。
    - 憑證須由管理者另行提供具 `gmail.send` scope 的一般 Bearer OAuth offline refresh token；本工具不建立 OAuth client、不執行授權流程，也不支援 DPoP-bound token。寄送採 [Google users.messages.send](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send) 的 base64url MIME，refresh 依 [OAuth offline 文件](https://developers.google.com/identity/protocols/oauth2/web-server#offline)。郵件只有固定文字與伺服器 receipt；使用者原因、內容、版本等均不進入郵件或 log。
    - 通知狀態在 queue 的 `notifications/<receipt>.json`，先 fsync `sending` 再呼叫 transport，結果為 `sent`／`retry`／`blocked`／`unknown`。`sent` 只代表 API 回覆成功且附 message id，不保證投遞或已讀；沒有 exactly-once 保證。重啟遇到 `sending` 轉為 `unknown`，不再寄。send 的 timeout、網路中斷、429、5xx 或無法辨識的回覆一律 `unknown`；這是本工具為避免重複通知採用的保守規則，參見 [Gmail 錯誤與寄送限制](https://developers.google.com/workspace/gmail/api/guides/handle-errors)。只有 send 401 或尚未開始 send 的暫時 refresh 失敗可重試，最多 5 次，間隔 1／2／4／8 分鐘；耗盡轉 `blocked`。
    - stdout 只含本輪 `processed` 與持久化 `unresolved` 狀態計數。退出碼 0 表示沒有未解決狀態；2 表示仍有 retry／blocked／unknown／sending，即使本輪沒寄也不回 0；1 表示設定、鎖或儲存錯誤。`notifications/worker.lock` 排他且不自動清 stale lock。程序異常後，管理者須先確認所有 worker 已停、檢查私有狀態，再手動移除該 lock 並重新執行，讓 sending 轉 unknown；不能因 PID 不存在就當成未寄。
    - 人工核對 unknown 時，用授權寄件帳戶的已寄出郵件與收件端搜尋完整 receipt，並核對時間。找到信件且確認後，可在停妥所有 worker 的受限終端將該狀態改為 sent（保留 version／attempts／updatedAt 結構及 0600，原子替換並同步）；找不到郵件**不能證明未接受**，應保留 unknown，不刪狀態、不盲重寄。blocked 也不會因更換 env 自動重送；修好原因後仍需人工核對再決定處置。無法確認時直接依原始 queue 做人工回報處理。
    - 到期或已刪回報的通知狀態由接收器 retention cleanup 及每次 worker 清除；busy 時接收器略過 metadata 清理，由 worker 收尾或下次 cleanup 完成。stale lock 仍須人工處理。`queue-admin.mjs delete` 使用同一排他鎖並驗證回報及通知狀態都不存在，busy／stale 時失敗，不宣稱刪除完成。不要還原舊狀態備份或單獨刪除有效記錄的通知狀態，否則可能重新寄送。
- 隱私權政策（2026-10-08）：官網 Help Center 網誌的一篇文章（Odoo `blog.post` 391，中英文在同一頁），網址是 `BRAND_LINKS.privacyPolicy`，也是兩個商店要填的隱私權政策網址。
  - 設定「關於」頁的「隱私權政策」那一列打開它（`screens/settings/woowtech-privacy-policy-row.tsx`，`settings-screen.tsx` 的 `AboutSection` 加一行）：App Store 審查準則 5.1.1 和 Google Play 都要求 App 裡找得到隱私權政策。
  - 改政策就在 Odoo 改那篇文章。網址靠結尾的 391 找文章，標題改了，舊網址也會轉到新的。App 的資料流變了（例如加了分析或當機回報 SDK），政策和商店的隱私填答要一起改。
  - 守門 `woowtech/help-links.test.mjs`；測試 `woowtech-privacy-policy-row.test.tsx`（繁中、英文、點了開政策網址）。
    上游的外部連結開啟器只放行 http/https。現在 App 的 `utils/open-external-url.ts` 和桌面版的 `features/opener.ts` 多放行 `mailto:`，`file:`、`javascript:` 照樣擋掉。
  - 網頁版的修改稿（owner 發佈；不在 repo 裡，在 `~/.local/share/woowtech-smart/plans/web-server-20261026/`）：`privacy-391-web-draft.md`；完整 HTML 是 `privacy-391-draft-required.html`（P1–P4）和 `privacy-391-draft-recommended.html`（P1–P8，P7 已補瀏覽器通知）。兩份都有 6 個待填記號（4 個日期、2 個包住 P3），P3（「也不保存」）要等 Worker 的 Observability（含 Tail Worker）、限流和 V8 看到 429 都確認後才保留。原內容備份在同一個資料夾的 `privacy-391-backup-20261027/content.html`。發佈後在本節加一行「政策於 <日期> 加入網頁版」。
  - 政策於 2026-10-30 加入網頁版：P1–P8 都發佈（含 P3），中文和英文兩個語言的內容都寫入，公開頁面跟發佈檔逐字相同，細節在驗證紀錄。文章的小標題和 SEO 描述還是「手機與桌面 App」。
- 社群與快速求助：官網首頁 aiot.woowtech.io（`BRAND_LINKS.website`）。2026-09-26 起不再導向 LINE 官方帳號（擁有者決定）。
  - 說明選單的 Discord 改成「官方網站」。
  - 設定的「關於」頁和專案首頁底部，原本有 GitHub Star、贊助上游作者、Discord 三個按鈕，現在只留「官方網站」（地球圖示）。
  - help 技能的「Questions and quick help」也改成官網（`woowtech/tools/skill-rewrites.mjs`，改完用 `generate-skills.mjs` 重新產生）。
  - 標籤是上游 key `sidebar.help.discord`，十種語言的譯文在 `packages/app/src/i18n/support-copy.ts`。
  - `woowtech/help-links.test.mjs` 擋住 LINE：出貨原始碼和技能檔都不准出現 line.me、lin.ee 或帳號 ID；說明選單與「關於」頁的按鈕都要開 `BRAND_LINKS.website`。
- 更新紀錄：App 讀發佈 repo 的 `CHANGELOG.md`，右上角的外部連結開發佈頁。
  - 發佈 repo 還沒有 `CHANGELOG.md`（HTTP 404），或檔案裡還沒有任何版本時，「新功能」顯示「還沒有釋出說明／第一個版本釋出後，釋出說明就會顯示在這裡。」，沒有重試按鈕。狀態是 `changelog-source.ts` 的 `empty`，畫面在 `changelog/internal/changelog-empty.tsx`，文字在 `woowtech-copy.ts`（第 14 節）。
  - 連不上網路或其他 HTTP 錯誤，才顯示「無法載入更新記錄／請檢查網路連線後重試。」和重試按鈕。
- 官網：歡迎頁的連結（只在手機上顯示）改成 aiot.woowtech.io。
- 文案：
  - 上游的翻譯 key 仍叫 `discord`、`github`。顯示的文字在 `packages/app/src/i18n/support-copy.ts` 換掉，10 種語言都有。上游之後新增的語言先顯示英文。
  - 跟改名一樣在載入翻譯時套用，不改上游的語言檔。
  - 啟動失敗畫面的按鈕本來就是寫死的英文，「Open GitHub issue」改成「Email support」。
- 還沒改的：
  - 外掛的相容性訊息和 `plugin init` 的範本仍連到 paseo.sh 的外掛文件。外掛 API 還是上游的，CLI 改名時決定保留。
  - Hub（`hub.paseo.sh`）仍是上游的；daemon 的 Hub 關係預設關閉（`daemon.hub.enabled`，第 28 節）。配對連結打開我們自己的網頁版（第 19、27 節）。
  - e2e 測試（`packages/app/e2e/` 的瀏覽器與手機腳本、`packages/desktop/e2e/`）的預期值已改成我們的名稱、連結、port 和 scheme，但還沒實際跑過。
    e2e 用的隔離 daemon 不准用 6767 和 6770；手機 composer 腳本的預設 port 從 6770 改成 6771，因為 6770 現在是 woowtech smart 本身的 daemon。
    Maestro 流程（`packages/app/maestro/`）仍是上游的值。
- 測試：
  - `woowtech/help-links.test.mjs` 掃描出貨的程式，不准出現 paseo.sh 網站（子網域除外）、上游的 GitHub（含贊助頁）和 Discord 邀請連結。
  - `changelog/internal/changelog-source.test.ts` 檢查實際抓取的網址，以及 404、沒有任何版本、網路錯誤、503 各得到什麼狀態。`changelog-sheet.test.tsx` 用繁中 render 整個「新功能」sheet。
  - `utils/open-external-url.test.ts` 和桌面版的 `features/opener.test.ts` 檢查能開 mailto，也仍然擋掉 file: 和 javascript:。
  - `i18n/brand.test.ts` 檢查每種語言的說明選單都不再提 Discord 或 GitHub。

### 11. 自己的 relay：relay.woowtech.io，預設開啟

relay 讓手機不在同一個網路時也連得到 daemon，流量端對端加密，relay 看不到內容。上游的 relay.paseo.sh 不是我們營運的，所以之前預設關閉。現在 WoowTech 自己跑 relay：WoowTech 的 Cloudflare 帳號（`9c27f623ee596e0b67be56263bcb1974`，zone woowtech.io）裡的 Worker `woowtech-smart-relay`，網址 `relay.woowtech.io`。daemon 預設打開 relay、連到這裡，使用者可以關掉。

Worker：

- 程式是上游的 `packages/relay/src/cloudflare-adapter.ts`，只加一個接點：每個 daemon（serverId）一個 Durable Object `RelayDurableObject`，用 WebSocket hibernation 轉送 daemon 和 App 之間的 WebSocket，不存資料。`/health` 回 `{"status":"ok"}`，`/ws` 是 relay。
- 接點：`webSocketClose` 第一行呼叫 `answerCloseFrame`（`src/woowtech-close-reply.ts`），回覆對方的 Close frame。`compatibility_date` 是 2024-12-01，runtime 不會替 hibernation 的 socket 回覆，關閉的一方只能等到自己逾時：2026-10-07 對 relay.woowtech.io 實測是 20 秒，最後是 1006。停止 daemon 時要等 relay 的 socket 關掉，每次都撐到 10 秒的期限被強制結束（`Forcing shutdown - HTTP server didn't close in time`，worker exit code 1）。對方的代碼是 1004、1005、1006、1015 時（這幾個不能放進 Close frame）回 1000。上游沒有這個接點，`wrangler.toml` 的部署也一樣有這個問題。
- daemon 那邊不再等 relay 回覆：`relay-transport.ts` 的 `stop()` 用 `terminate()` 切斷控制和資料 socket，不做關閉握手（relay 連不上時也永遠等不到）。relay 收到斷線，照原本的邏輯關掉配對的 App socket（1012），App 會重連。
- 上游的 `wrangler.toml` 設了 `PASEO_RELAY_UPSTREAM = "https://paseo-relay-next.fly.dev"`：上游把正式流量搬到了 Fly，Cloudflare 上的 Worker 只把請求原樣轉過去。沒設這個變數時，Worker 自己當 relay。
- 我們用 fork 自己的 `packages/relay/wrangler.woowtech.toml` 部署，上游的 `wrangler.toml` 不動：
  - 帳號 `9c27…`、Worker 名稱 `woowtech-smart-relay`、custom domain `relay.woowtech.io`（部署時自動建 DNS 記錄和憑證）、`workers_dev = false`（不開 workers.dev 網址）。
  - Durable Object 綁定、SQLite migration（`new_sqlite_classes`）跟上游一樣，沒有任何變數。observability 跟上游不同：關閉（見下一項）。
- 方案：不需要付費方案。SQLite 的 Durable Object 在 Workers 免費方案就能用，custom domain 也免費。
  - 免費額度：Worker 和 Durable Object 各是每天 10 萬個請求，Durable Object 另有每天 13,000 GB-s。每條 WebSocket 連線算一個請求，收到的訊息 20 則算 1 個，送出的訊息和 ping 不算。超過就失敗，UTC 00:00（台灣 08:00）重置。用量大了再升 Workers Paid（每月 5 美元）。
  - woowtech.io 的 Pro 是 zone 的方案，跟 Workers 的方案無關。
- Workers Logs 關閉（擁有者 2026-09-26 決定，最終驗收後關）：relay 自己印的是連線、斷線、serverId 和 connectionId，沒有內容（內容是加密的），但沒有必要留在 Cloudflare。`wrangler.woowtech.toml` 的 `[observability]` 是 `enabled = false`，`relay-worker.test.mjs` 擋住它被打開。要除錯時暫時改成 `true` 再部署，查完改回來並重新部署；也可以不開 Logs，改用 `wrangler tail --config wrangler.woowtech.toml` 即時看。上游開著。

部署（在 Cloudflare 帳號的操作由 coordinator 和 owner 做）：

```bash
cd packages/relay
npx wrangler login                                              # 瀏覽器授權 WoowTech 的 Cloudflare 帳號
npx wrangler deploy --config wrangler.woowtech.toml --dry-run   # 綁定只有 env.RELAY，沒有變數
npx wrangler deploy --config wrangler.woowtech.toml
npx wrangler logout                                             # 不再用 wrangler 時撤銷授權
```

- 一定要加 `--config wrangler.woowtech.toml`。不加會讀上游的 `wrangler.toml`，帳號是上游的，部署會因為沒有權限而失敗。
- 第一次部署建立 Worker、Durable Object namespace（migration `v1`），以及 relay.woowtech.io 的 DNS 記錄和憑證。relay.woowtech.io 已經有 DNS 記錄的話，custom domain 會建不起來。
- 不要在儀表板替這個 Worker 加 `PASEO_RELAY_UPSTREAM`。`keep_vars` 沒開，下次部署會清掉；但清掉之前，relay 會轉到上游。
- `.github/workflows/deploy-relay.yml` 是上游的，部署的是上游的設定，在 GitHub 停用（第 18 節）。我們的 relay 照上面手動部署，repo 不放 Cloudflare 的 token。
- 部署後的檢查：`curl https://relay.woowtech.io/health` 回 `{"status":"ok"}`；`/ws?serverId=smoke&role=server&v=2` 不帶 WebSocket 升級時回 426；完整的加密往返用 `RUN_LIVE_RELAY_E2E=1 PASEO_LIVE_RELAY_URL=wss://relay.woowtech.io npx vitest run src/live-relay.e2e.test.ts`（在 `packages/relay` 執行）。

還原：

- 回到前一版 Worker：`npx wrangler rollback --config wrangler.woowtech.toml`，或指定 `npx wrangler versions list --config wrangler.woowtech.toml` 列出的版本 ID。版本還原不會撤銷 Durable Object 的 migration。
- 整個停掉：儀表板的 Worker → Settings → Domains & Routes 拿掉 relay.woowtech.io，或 `npx wrangler delete --config wrangler.woowtech.toml`。relay 不存資料，停掉只會斷開現在的連線，daemon 會每 1～30 秒重試。
- daemon 這邊：使用者照下面的方法關 relay；要讓新版預設不連，還原 commit `00fe79933`。

daemon 的預設：

- 端點寫在 `packages/protocol/src/brand-relay.ts`（`BRAND_RELAY`：`relay.woowtech.io:443`，port 443 表示 TLS）。protocol 的 `DEFAULT_RELAY_ENDPOINT` 讀它；`config.ts`、`pairing-offer.ts`、`bootstrap.ts` 原本各自寫死 relay.paseo.sh，現在都用這個常數。改了這個檔案，要重建 protocol 和 server 的 dist。
- 什麼時候開：
  - 新的 home：`persisted-config.ts` 在 `config.json` 寫入 `daemon.relay.enabled: true`。
  - `config.json` 沒寫 `enabled`（例如 `scripts/dev-home.sh` 寫的 dev 設定）：一律開，重新載入設定後也一樣，寫在 `config.ts` 的 `resolveConfigFromPersisted`。上游只對「啟動時就沒寫」的設定開（`relayOptInDefault`），而且打算 2027-01-31 後改成關。
  - 寫了 `enabled: false` 的照樣關。之前的內部測試版建立的 home 都寫著 `false`（舊預設），要自己打開。
- 關掉的方法：
  - 桌面版「配對裝置」：QR Code 下方的「停用中繼」（fork 的 `desktop/components/relay-off-action.tsx`）。寫進 `config.json` 並立刻停掉 relay，畫面回到上游的「啟用中繼？」。
  - `woowtech-smart daemon config set daemon.relay.enabled false`，或 `woowtech-smart onboard --no-relay`。`daemon config unset daemon.relay.enabled` 則回到預設的開。
  - 直接改 `config.json`，再 `woowtech-smart daemon reload`。
  - 前景執行的 `woowtech-smart daemon run` 還可以用 `PASEO_RELAY_ENABLED=false`，只管那一次啟動；`daemon start` 和桌面版啟動的 daemon 不看這個環境變數。
- 打開的方法：桌面版「配對裝置」的「啟用中繼」、`woowtech-smart daemon pair --relay`、`woowtech-smart onboard --relay`、`config.json`。
- relay 開著時：桌面版「配對裝置」直接顯示 QR Code 和「停用中繼」；`woowtech-smart daemon pair` 印出 QR Code 和配對連結（daemon 沒在跑時是離線的配對連結）；`onboard` 不再先問。
- relay 關著時，畫面是上游原本的：桌面版顯示「啟用中繼？」；`daemon pair` 印出「Relay pairing is disabled for this daemon.」，結束碼 1；`onboard` 在互動終端機裡問要不要打開（預設否），說明文字改成「WoowTech cannot read your code or messages」。
- 先部署 relay，再發佈這一版：relay.woowtech.io 還沒有 DNS 時，daemon 連不上，每 1～30 秒重試一次，log 裡一直有連線錯誤。
- 直接連線不受影響：daemon 預設只監聽 `127.0.0.1:6770`。要讓手機直接連，把 `daemon.listen` 改成區網或 Tailscale 的位址，並用 `woowtech-smart daemon set-password` 設密碼。

配對連結的主機：配對連結和 QR Code 打開我們的網頁版 `https://smart.woowtech.io/#offer=…`（owner 2026-10-26 決定，取代 2026-09-25 的「直接叫起 App」），見第 19 節。新 home 的 CORS 白名單是 `https://smart.woowtech.io`；上游的網頁版不寫入新 home，舊 home 解析時也會拿掉。

測試：

- `packages/server/src/server/config-relay.test.ts`：什麼都沒設、dev daemon 的設定、沒有 `enabled` 的 `relay: {}` 都是開的，重新載入設定後也一樣；預設端點是 relay.woowtech.io:443 和 TLS；`enabled: false` 和 `PASEO_RELAY_ENABLED=false` 會關。上游「拿掉 enabled 就保持關閉」的測試改成預期開。
- `persisted-config.test.ts`：新 home 寫入 `enabled: true`（上游預期 `false`）。`pairing-offer.relay.test.ts`：沒指定端點的配對連結指向 relay.woowtech.io:443、TLS。`daemon-config-store.test.ts` 有兩個上游測試原本靠新 home 預設關，改成自己寫好狀態。
- CLI：`commands/daemon/pair.relay.test.ts` 檢查新 home 的離線配對連結和 `daemon pair` 的輸出；`pair.test.ts` 和 `next-command.test.ts` 改在 relay 關著的 home 裡跑。e2e 的 `tests/03-daemon.test.ts`（Test 2、4）改成預期離線配對連結，`tests/17-onboard.test.ts` 先把 relay 關掉再測直接連線的說明；這兩支會連到 relay，還沒跑過。
- App：`desktop/components/pair-device-section.relay-off.test.tsx` render 配對畫面，按「停用中繼」後確認送出 `relay.enabled: false` 並回到「啟用中繼？」，也檢查繁中文字。
- relay：`packages/relay/src/e2e.test.ts` 用 `wrangler dev --local --config wrangler.woowtech.toml` 跑，只改了這個參數。上游的設定會把測試流量轉到 Fly。
- 守門：
  - `woowtech/relay-worker.test.mjs` 用 wrangler 自己的讀取函式讀 `wrangler.woowtech.toml`：帳號、網域、沒有 workers.dev、daemon 的預設端點就是這個網域；沒有 `PASEO_RELAY_UPSTREAM`、沒有 `[env.*]`、沒開 `keep_vars`，並用設定裡的變數實際跑 Worker，確認 `/health` 和 `/ws` 不會往外轉；程式、Durable Object、migration、observability 跟上游的設定一致（上游改了 migration 時會失敗，照著改）；relay 的 e2e 用的是我們的設定。
  - `woowtech/relay.test.mjs` 透過 tsx 從原始碼呼叫 `loadConfig`、`editPersistedConfig` 和 `generateLocalPairingOffer`：新 home、沒寫 `enabled` 的設定都是開、連 relay.woowtech.io；`enabled: false`、環境變數和 `daemon config set` 都能關；配對連結指向我們的 relay；出貨的原始碼（連同 Worker 程式和設定）不准出現 relay.paseo.sh。跨套件的匯入讀 dist，合併上游後先 `npm run build:server`。
- 其他還用上游設定的測試工具，都不出貨：`packages/cli/tests/e2e/relay-host.test.ts` 起的 `wrangler dev` 會轉到 Fly；server 的 `daemon-e2e/relay-transport.e2e.test.ts` 只有一個測試用 `--var PASEO_RELAY_UPSTREAM:` 在本機跑，其他的也轉到 Fly；`test-utils` 的測試 daemon 預設連 relay.paseo.sh。

### 12. CLI 改名（品牌識別最後一步）

官方 Paseo 的指令叫 `paseo`，它的桌面版「安裝 CLI」會寫 `~/.local/bin/paseo`，daemon 也把同名的 agent 技能裝進同一批資料夾。我們的指令叫 `woowtech-smart`，兩邊可以裝在同一台電腦、同一個 PATH 上，不會互相覆蓋或刪掉對方的。技能見第 13 節，daemon 行程名和登入 shell 的 `PASEO_HOME` 見第 5 節。

- 指令名只寫在 `packages/protocol/src/brand-cli.ts`（`CLI_COMMAND`），桌面版的安裝、CLI、daemon 的訊息和 App 都讀這裡。
- 桌面版「安裝 CLI」：
  - 建立 `~/.local/bin/woowtech-smart`（Windows 是 `woowtech-smart.cmd`），指向 App 內的 `Resources/bin/woowtech-smart`。
  - 「已安裝」只看這個路徑，而且連結要解析到這個 App 內附的 CLI，判斷寫在 `cli-install/ownership.ts`。指向官方 Paseo 的連結、App 搬家後留下的舊連結，都算沒裝，設定頁會再給安裝按鈕。
  - 不讀、不建、不改、也不刪 `~/.local/bin/paseo`。上游本來就沒有「解除安裝 CLI」。
  - 加進 shell 設定檔的註解是 `# Added by woowtech smart`。設定檔裡已經有 `.local/bin` 就不加，這是上游原本的判斷，兩邊不會重複加。
- App 內的 CLI shim 打包成兩個名字，內容相同：
  - `bin/woowtech-smart`：安裝的連結指向它，桌面版啟動 daemon 時也把它設成 `PASEO_CLI`。
  - `bin/paseo`：留給上游原樣的 OpenCode hook 外掛，它直接執行 `paseo`。
  - daemon 開的終端機會把 `bin` 放在 PATH 最前面，所以在我們的終端機裡打 `woowtech-smart` 或 `paseo` 都跑我們的 CLI。使用者自己的 PATH 上不會有 `paseo`。
  - 例外：使用者的 shell 設定檔（例如 `~/.zshrc` 的 `export PATH="$HOME/.local/bin:$PATH"`）在終端機啟動後又把別的資料夾放到更前面。裝了官方 Paseo 的 CLI 時，OpenCode 外掛執行的 `paseo` 就是官方的；它照樣回報到我們 daemon 給的 `PASEO_TERMINAL_ACTIVITY_URL`。Claude 和 Codex 的 hooks 用 `PASEO_HOOK_CLI` 的絕對路徑，不受 PATH 順序影響。
- 終端機活動 hooks 的指令文字和 OpenCode 外掛跟上游一字不差：
  - 兩邊寫進同一批 agent 設定檔，靠文字辨識。文字不同的話，兩邊的 daemon 每次啟動都會改寫對方的。
  - hooks 執行的是 `"${PASEO_HOOK_CLI:-paseo}"`。daemon 開終端機時，把 `PASEO_CLI`（桌面版給的 `bin/woowtech-smart`）交給 `PASEO_HOOK_CLI`，所以我們終端機裡的 hooks 跑的是我們的 CLI。這是上游原本的做法，沒有改。
  - 已知取捨：任一邊關掉 hooks，會把另一邊的一起刪掉，直到另一邊的 daemon 重啟。
- CLI 的輸出：
  - 程式名是 `woowtech-smart`，所有 Usage 行都從這裡來。
  - 說明文字不改上游的字串，在印出時改寫（`packages/cli/src/brand.ts`，`createCli()` 最後呼叫）：`paseo <指令>` 換成 `woowtech-smart <指令>`，產品名 Paseo 換成 woowtech smart。「Paseo Hub」保留，Hub 仍是上游的服務，跟自架 Hub 一起換。上游之後新增的指令也會套用。
  - 錯誤訊息在 `output/render.ts` 的 `renderError` 統一改寫指令名，表格、JSON、YAML 都一樣，agent 讀 JSON 錯誤時拿到的也是我們的指令。錯誤訊息可能帶有使用者自己取的名字，所以這裡只換指令，不換產品名。
  - 只換會執行的指令（`brand-cli.ts` 的 `withCliCommand`）：`paseo` 前面是開頭、空白、引號或括號，後面接已知的子指令或旗標才換。`~/.paseo`、`paseo.json`、`PASEO_*`、`@getpaseo/*`、`paseo://`、路徑，以及叫做 paseo 的 agent 都不動。
  - 子指令清單 `CLI_TOP_LEVEL_COMMANDS` 要跟 CLI 同步，上游新增指令時 `cli/src/brand.test.ts` 會失敗。
  - `hub init` 精靈不經過 `renderError`，自己印訊息，所以它的出口（`reportMessage` 和停止時的 `cancel`）也套同一個改寫。
  - 直接印出或放在結果欄位裡的下一步提示，不經過上面兩個出口，逐條改用 `CLI_COMMAND`：`onboard` 的下一步和 CLI 速查、`daemon pair` 的離線與 relay 提示、`daemon config` 的 `nextCommand`、`daemon reload` 和 `daemon set-password` 的 `restartCommand`、`wait` 逾時訊息（agent 會照著再跑），以及 `attach`、`logs` 找不到 agent 時的提示。
  - CLI 自己寫的產品名也逐條改成 woowtech smart：`onboard` 的歡迎和完成訊息、`daemon pair` 要求更新 daemon 的錯誤、`open` 找不到桌面版、`script` 找不到工作區、`heartbeat` 和 `schedule --target self` 要在 agent 裡執行、`clone` 要求更新主機、`plugin install` 的信任提醒、`hub connect` 要求更新。
  - `onboard` 顯示 daemon 資料夾的那個框，標題是「Daemon data folder」。上游是「Paseo home」，照上面的規則換成「woowtech smart home」會被讀成智慧家庭。
  - daemon 的訊息：`server/src/server/daemon-instance.ts` 在 daemon 沒啟動、沒準備好、supervisor 沒發布 lock 時提示的指令直接用 `CLI_COMMAND`，CLI 和桌面版都照原文顯示。daemon 自己的訊息裡的產品名見第 17 節。
- App 的文字：
  - 翻譯載入時，`i18n/brand.ts` 除了換產品名，也套同一個 `withCliCommand`。桌面版設定「完整狀態」的說明在 10 種語言都顯示 `woowtech-smart daemon status`，上游之後新增的翻譯也會套用。插入的值、`paseo.json`、`PASEO_*`、`@getpaseo`、網址都不動。
  - 寫死在程式裡的介面文字沒有 `paseo` 指令。
  - 設定 →「整合」→「命令列」在說明下面顯示指令名 `woowtech-smart`。安裝前後都顯示，狀態載入時版面不會跳動。安裝位置 `~/.local/bin` 沒有顯示，要顯示得改桌面版回傳的安裝狀態。
- 沒改的：
  - `PASEO_*` 環境變數、`paseo.json`、`@getpaseo/*` 套件名、testID、翻譯 key：程式和設定檔用的名字，使用者不用打。
  - App 內的 `bin/paseo`（見上面的 shim），和 `packages/cli` 的 `paseo` bin：後者只給 workspace 開發和 CLI 的 e2e（`packages/cli/tests/` 用 zx 執行 `paseo`）。我們不發 npm 套件，它不會進使用者的 PATH。
  - 終端機活動 hooks 的文字和 OpenCode 外掛，原因見上面。
  - Paseo Hub（`hub.paseo.sh`）和它的聊天機器人 `@Paseo`：Hub 仍是上游經營的，跟自架 Hub 一起換。
  - 外掛範本（`plugin/scaffold.ts`）和外掛文件連結 `paseo.sh/docs/plugins`：外掛 API 仍是上游的（第 10 節）。
  - agent 看到的 MCP server 名 `paseo`：protocol 的工具名稱轉換（`tool-name-normalization.ts`）靠它辨識。
- 沒寫遷移：之前的內部測試版按過「安裝 CLI」的電腦，`~/.local/bin/paseo` 會指向 `woowtech smart.app` 裡的 `bin/paseo`，新版不會動它，要手動刪。刪之前先用 `readlink ~/.local/bin/paseo` 確認指向的不是 `Paseo.app`。
- 上游合併後：
  - 上游改了 `skills/`，照最上面的步驟跑 `generate-skills.mjs` 重新產生技能（第 13 節）。
  - 上游新增 CLI 子指令時，`cli/src/brand.test.ts` 會失敗，把新指令加進 `CLI_TOP_LEVEL_COMMANDS`。
  - CLI 直接印出的提示（`console.*`、`process.stderr.write`、`log.*`、`note`）不經過 `renderError`。守門只掃描 `cli-name.test.mjs` 的 `printsHints` 列出的檔案，上游在別的檔案新增這類提示時抓不到：合併時看一下 CLI 新增的輸出，有 `paseo <指令>` 就改用 `CLI_COMMAND`，並把檔案加進 `printsHints`。
  - 守門測試會從原始碼實際跑 CLI 的說明和錯誤、App 的翻譯、桌面版的安裝、登入 shell 環境和 daemon 的技能操作，改名的接點在合併時被蓋掉就會失敗。
- 測試：
  - `protocol/src/brand-cli.test.ts`：哪些 `paseo` 會換、哪些不動。
  - `cli/src/brand.test.ts`：程式名和 Usage 行；每個指令的說明都沒有上游的指令和產品名（Paseo Hub 除外）；錯誤在表格、JSON、YAML 都換；子指令清單跟 CLI 一致。
  - `cli/src/commands/hub/init-flow.test.ts`、`init-brand.test.ts`：Hub 精靈的提示和停止訊息。
  - `cli/src/commands/daemon/next-command.test.ts`：`daemon pair` 在暫存 home 印出的下一步（一般輸出和 `--json`）。
  - `cli/src/commands/onboard.home-note.test.ts`：在互動終端機跑 `onboard`，顯示 daemon 資料夾的框標題是「Daemon data folder」，不含 smart home。停在那個框，不問語音、不啟動 daemon。
  - `cli/src/commands/daemon/lifecycle.e2e.test.ts` 檢查 CLI 在 HOME 底下自己的 home 權限是 700。資料夾名稱從 `resolvePaseoHome({})` 取，上游和 fork 都成立（上游寫死 `.paseo`，在 fork 會 ENOENT）。
  - `server/src/server/daemon-instance.commands.test.ts`：daemon 沒在跑、沒準備好時訊息裡的指令。
  - `cli/tests/17-onboard.test.ts` 的速查預期值已改成 `woowtech-smart`。這是會啟動 daemon 的 e2e，還沒跑過。
  - `cli/tests/32-daemon-set-password.test.ts` 和 `03-daemon.test.ts` 的 `restartCommand` 預期值也改成 `woowtech-smart daemon restart`。32 從原始碼在暫存 home 跑，已實跑；03 會從 server 的 dist 起 daemon 並透過 relay 配對，還沒跑過。
  - `desktop/src/integrations/cli-install/install.test.ts` 用暫存 HOME 測安裝：官方 Paseo 的 `paseo` 連結不動、不算我們的；指向別處的 `woowtech-smart` 算沒裝；透過安裝的連結執行時，會經由 `woowtech smart Helper` 啟動 CLI，`PASEO_CLI` 是 App 內的 `woowtech-smart`。
  - `server/src/terminal/terminal-cli-env.test.ts` 確認 `PASEO_CLI` 叫 `woowtech-smart` 時，終端機的 `PASEO_HOOK_CLI` 和 PATH 都指到它。
  - `desktop/e2e/packaged-app-smoke.js` 改成執行打包後的 `bin/woowtech-smart`，打包設定有沒有真的產生這個檔案，只有它會實際確認。要打包後才能跑，還沒跑過。
  - `app/src/i18n/brand.test.ts`：「完整狀態」的說明在英文、繁中、日文、阿拉伯文顯示 `woowtech-smart`；每種語言的翻譯都沒有 `paseo <指令>`；插入的值和技術名稱不動。
  - `app/src/desktop/components/integrations-section.test.tsx`：命令列那一列在安裝前後都顯示 `woowtech-smart`。
  - `woowtech/cli-name.test.mjs`：
    - 透過 `woowtech/source-modules.mjs` 用 tsx 從原始碼跑：CLI 每個指令印出的說明頁（含 `addHelpText` 加的文字）；錯誤的表格、JSON、YAML 輸出；App 每種語言的翻譯；桌面版在暫存 HOME「安裝 CLI」，旁邊已有官方 Paseo 的 `paseo` 連結和 App 搬家留下的舊連結。
    - 檢查打包設定的兩個 shim 名字、cli-install 沒有寫到 `paseo`，以及 hooks 文字和 OpenCode 外掛仍是上游的原文。
    - 掃描原始碼：直接印提示的那幾個檔案，以及 server、desktop、app、client、protocol，不准出現 `paseo <指令>`（hooks 標記除外；翻譯另外照顯示的結果檢查）；CLI 除了說明文字、Hub、relay 說明和外掛範本以外，不准出現產品名 Paseo。
    - 偵測 `paseo <指令>` 的條件比改寫寬：上游新增的指令，或前面沒有空白的寫法，也會被抓到。

### 13. agent 技能 `woowtech-smart*`

daemon 把 agent 技能裝進 `~/.agents/skills`、`~/.claude/skills`、`~/.codex/skills`，每次啟動時修正有差異的檔案，按「解除安裝」時刪掉。官方 Paseo 用同樣的資料夾，技能叫 `paseo`、`paseo-advisor`…。名字相同的話，兩邊的 daemon 每次啟動都會改寫對方的技能，任一邊解除安裝也會刪掉另一邊的。上游的 `paseo-help` 還會叫 agent 去看 6767、`~/.paseo`、`Paseo.app`、GitHub 和 Discord。

- 出貨的技能是 `woowtech/skills/` 底下的 6 個：`woowtech-smart`、`woowtech-smart-advisor`、`-committee`、`-handoff`、`-help`、`-plugin`。
  - 由 `woowtech/tools/generate-skills.mjs` 從上游的 `skills/` 產生，不要手改。上游改了 `skills/` 就重新產生：`npx tsx woowtech/tools/generate-skills.mjs`。
  - 改寫規則在 `woowtech/tools/skill-rewrites.mjs`，分兩種：
    - 到處套用的：技能名和互相引用（`**paseo**`、`/paseo-advisor`）、`paseo <指令>`（跟 CLI 用同一個 `withCliCommand`）、`~/.paseo`、6767、產品名 Paseo。`Paseo Hub` 和 `Paseo SDK` 不換：Hub 仍是上游的服務（跟 CLI 一樣），SDK 是外掛 API 的名字。
    - 手寫的段落：指令找不到時改用 `"$PASEO_CLI"`、help 技能的說明文件（官網）、relay 是 WoowTech 的 relay.woowtech.io（預設開，關掉後怎麼打開）和 daemon 只聽 `127.0.0.1:6770`、App 內附 CLI 的位置和「Settings → Integrations → Command line → Install」、Docker、求助管道（客服信箱、LINE）。每段都要在上游原文裡剛好出現一次。上游改了那段，產生器會停下來，要你更新規則。
  - 連結、指令名、relay 網址、daemon 資料夾和 port 從原始碼讀（`brand-links.ts`、`brand-cli.ts`、`brand-relay.ts`、`paseo-home.ts`、`config.ts` 的 `DEFAULT_PORT`），改了這些要重新產生。
  - 產生器用 oxfmt 排版，跟 pre-commit 的格式檢查一致。
  - 外掛 API 仍是上游的，所以 `woowtech-smart-plugin` 保留 paseo.sh 的外掛文件、`llms.txt`、SDK 文件和 GitHub 上的外掛範例；`usePaseo()`、`{ paseo }`、`requirements.paseo`、`@getpaseo/plugin` 也不動。
- `"$PASEO_CLI"`：桌面版啟動 daemon 時把 App 內附的 `bin/woowtech-smart` 設成 `PASEO_CLI`，daemon 開的 agent 會繼承。使用者沒按「安裝 CLI」時，agent 用它也叫得到我們的 CLI。從原始碼跑的開發 daemon 沒有這個變數。
- 接線：
  - server 的 `build:lib` 把 `../../woowtech/skills` 複製到 `dist/server/skills`，桌面版打包的就是這份。只改了熱檔 `packages/server/package.json` 裡的一個路徑。
  - 從原始碼跑的 daemon（`npm run dev`、還沒建 dist 的桌面版開發模式）讀 `woowtech/skills`，寫在 `orchestration-skills/internal/paths.ts`。
  - 設定頁的技能清單直接顯示 daemon 回報的名字，所以是 `woowtech-smart*`。「Update Paseo skills?」這類文字由第 6 節的載入時替換改成我們的名稱。
- daemon 只管自己的名字：
  - 出貨的技能資料夾就是技能清單，所以現在只裝、只修、只刪 `woowtech-smart*`。
  - 以前出貨過的名字：上游的 `paseo-chat`、`paseo-epic`、`paseo-orchestrate`、`paseo-orchestrator` 經過 `brandSkillName`（`packages/protocol/src/brand-skills.ts`）變成 `woowtech-smart-chat` 等。官方舊版留下的 `paseo-chat` 等不算我們的，不會出現在刪除確認裡，也不會被刪。
  - 儲存技能選擇時的暫存資料夾叫 `.woowtech-smart-skills-transaction-*`，隔離區叫 `.woowtech-smart-skills-recovered-*`。每個技能操作都會先復原中斷的交易；共用前綴的話，我們會把官方 Paseo 中斷的交易丟掉，或因為選擇對不上而讓所有技能操作失敗。交易檔的 owner 欄位維持上游的值，兩邊靠前綴分開。
  - 技能資料夾裡的 `.paseo-managed-files.json` 沒改名，它在我們自己的資料夾裡。
- 沒寫遷移：內部測試時裝過的 `paseo*` 技能要手動刪，刪之前先確認不是官方 Paseo 裝的。
- 合併到 main 之後要重建 server 的 dist（至少 `build:lib`），不然開發模式的桌面版會從舊的 `dist/server/skills` 裝上游名字的技能。
- 測試：
  - `woowtech/skills.test.mjs`：提交的技能等於重新產生的結果；6 個名字和 frontmatter；不准出現 6767、`~/.paseo`、`Paseo.app`、官方 App 的資料夾、`paseo <指令>`、上游技能名、Discord、GitHub issues 和 discussions，paseo.sh 和上游 GitHub 只准外掛技能用在外掛 API 文件；指令、port、資料夾、log、`$PASEO_CLI`、relay、官網（含「Questions and quick help」的官網連結）、信箱都要出現；`build:lib` 複製的是 `woowtech/skills`；改寫規則對上游日後可能加的文字（`/paseo`、`Paseo Hub`、`/paseo-plugin.json` 這種路徑）也對。
    另外從原始碼在暫存 HOME 跑 daemon 的技能操作，裡面已經有官方的現行和舊名技能：daemon 管理的名字只有 `woowtech-smart*`，安裝和解除安裝都不動官方的，儲存時暫存在 `.woowtech-smart-skills-transaction-*`。開發路徑、舊名清單或暫存前綴在合併時被改回上游的，這項會失敗。
  - `server/src/server/orchestration-skills/internal/coexistence.test.ts`：把真正出貨的技能裝進已經有官方技能（現行和舊名）的暫存 HOME。安裝、啟動時修正、更新、縮小選擇、解除安裝都不碰官方的，舊名只刪我們的；儲存時的暫存資料夾用我們的前綴；官方中斷的交易原樣保留，也不會讓我們的操作失敗。
  - 改了預期值的上游測試：`paths.test.ts`（開發路徑）、`desktop-packaging.test.ts`（`build:lib`）、`operations.test.ts` 和 `controller.test.ts`（舊名和暫存資料夾前綴）。

### 14. fork 自己的介面文字

- `packages/app/src/i18n/woowtech-copy.ts` 放 fork 自己的文字，也用來翻譯上游寫死在程式裡的英文。
  - 跟第 10 節的 `support-copy.ts` 一樣由 `i18n/brand.ts` 在載入翻譯時套用：放在每個語言的 `woowtech` 底下，元件用 `t("woowtech.…")` 取用。
  - 每種語言都提供相同的 key；既有文案保留各語系翻譯。新增專案與主機選擇器提供 zh-TW、zh-CN，其他語言使用英文。上游之後新增的語言先顯示英文。
- 目前的內容：更新紀錄的空狀態（第 10 節）、設定頁的瀏覽器工具卡、「封存 PR 已合併的工作區」、終端機 Agent hooks 開關、「Unknown error」、側欄的「工作區」標題、配對畫面的「停用中繼」（第 11 節）、配對確認畫面和「連到這台電腦」（`woowtech.pairingConfirmation`，第 19 節，文字列在下面）。側欄的「顯示偏好」提示改用上游自己的 `sidebar.display.trigger`。
- 配對確認畫面和「連到這台電腦」的文字（`woowtech.pairingConfirmation`，B8；用法在第 19 節）：只有繁中和英文，其他語言用英文（`i18n/woowtech-copy.test.ts` 的 `TRADITIONAL_CHINESE_ONLY_SURFACES` 列著 `pairingConfirmation.`）。這是安全警語，**owner 在第一次部署前過目並定稿**。下面 26 個 key 都是這一輪新加的，沒有改到既有的 key；前 7 個（`title`、`description`、`descriptionChanged`、`hostLabel`、`fingerprintLabel`、`relayLabel`、`connect`）跟上游 `en.ts` 的 `pairing.hostConfirmation` 逐字相同。文字不寫網址（網頁版的網址只寫在 `protocol/src/brand-web-app.ts`）。取消和關閉用 `common.actions.cancel`、`common.actions.close`，連線中用 `common.connectionStatus.connecting`。`{{label}}`、`{{endpoint}}`、`{{relay}}` 是畫面代入的主機名稱、位址和中繼。
  - `title`（新主機（`newHost`）、連線改變（`changedConnection`）和網頁版新增直連主機（`newDirectHost`）的標題）
    - 繁中：要連線到這台主機嗎？
    - English: Connect to this host?
  - `description`（新主機和網頁版新增直連主機的說明）
    - 繁中：這台主機將可以在渥屋智能裡執行程式，也能存取你其他已連線的主機。只有在你認得這台主機時才連線。
    - English: This host will be able to run code in this app and reach your other connected hosts. Only connect if you recognize it.
  - `descriptionChanged`（連線改變（同一把金鑰換 relay 或 TLS）的說明）
    - 繁中：這個連結會改變你連到這台主機的方式。這台主機將可以在渥屋智能裡執行程式，也能存取你其他已連線的主機。只有在你認得這台主機時才連線。
    - English: This link changes how you connect to this host. The host will be able to run code in this app and reach your other connected hosts. Only connect if you recognize it.
  - `hostLabel`（「主機」列的標籤（主機 ID 或已存的主機名稱））
    - 繁中：主機
    - English: Host
  - `fingerprintLabel`（金鑰指紋列的標籤）
    - 繁中：金鑰指紋
    - English: Key fingerprint
  - `relayLabel`（中繼列的標籤）
    - 繁中：中繼
    - English: Relay
  - `connect`（Connect 按鈕）
    - 繁中：連線
    - English: Connect
  - `otherRelay`（用的不是渥屋智能的中繼時的警語；`{{relay}}` 是 `BRAND_RELAY.endpoint`）
    - 繁中：這個連結用的不是渥屋智能的中繼（{{relay}}）。除非那是你自己架設的中繼，否則不要繼續。
    - English: This link uses a relay other than woowtech smart's ({{relay}}). Continue only if you set up that relay yourself.
  - `compareFingerprint`（新主機畫面說明下面的一行）
    - 繁中：請和你電腦上「配對裝置」畫面顯示的金鑰指紋比對。
    - English: Compare the key fingerprint with the one shown under Pair device on your computer.
  - `savedRelayLabel`（連線改變畫面裡「已存的中繼」列的標籤）
    - 繁中：已存的中繼
    - English: Saved relay
  - `endpointLabel`（位址列的標籤（直連、`hostIdChanged`））
    - 繁中：位址
    - English: Address
  - `webWarning`（只在瀏覽器裡出現（testID `host-confirmation-web-warning`））
    - 繁中：在瀏覽器裡，你加入的主機會存在這個瀏覽器：能使用這個瀏覽器的人，都能控制這些主機。你核准的主機，也能操作這台電腦上允許這個網站直接連線的 daemon。只在你自己的瀏覽器配對。
    - English: In a browser, the hosts you add are kept in this browser: anyone who can use it can control them. A host you approve can also reach daemons on this computer that let this site connect directly. Only pair in your own browser.
  - `keyChangedTitle`（金鑰改變（`keyChanged`，只能關閉）的標題）
    - 繁中：這台主機的金鑰變了
    - English: This host's key has changed
  - `keyChangedDescription`（金鑰改變的說明；也用在「已存主機沒有金鑰、但它自己的 daemon 回報另一把金鑰」，那時「跟這裡為「X」存的不一樣」對沒存金鑰的主機不完全準確，owner 要的話可以拆一組文字）
    - 繁中：這個連結裡的金鑰，跟這裡為「{{label}}」存的不一樣，所以什麼都沒有改。如果你重設過那台電腦上的 daemon，請先在設定裡移除這台主機，再重新配對。
    - English: The key in this link is not the one saved for "{{label}}", so nothing was changed. If you reset the daemon on that computer, remove this host in Settings first, then pair again.
  - `savedHostTitle`（直連撞到已存主機（`directConnectionToSavedHost`）的標題）
    - 繁中：要替「{{label}}」加入這條連線嗎？
    - English: Add this connection to "{{label}}"?
  - `savedHostDescription`（直連撞到已存主機的說明）
    - 繁中：{{endpoint}} 說它是你已存的主機「{{label}}」。直接連線沒有金鑰，無法確認這件事。只有在你確定這個位址就是那台電腦時才加入：加入後，這台主機可以在渥屋智能裡執行程式。
    - English: {{endpoint}} says it is your saved host "{{label}}". A direct connection has no key, so this cannot be checked. Add it only if you are sure this address is that computer: the host will be able to run code in this app.
  - `relayNoTls`（只在該中繼沒有 TLS 時，加在「中繼」和「已存的中繼」兩列；`{{endpoint}}` 是中繼的 host:port）
    - 繁中：{{endpoint}}（無 TLS）
    - English: {{endpoint}} (no TLS)
  - `keyUnverifiedTitle`（核對不了金鑰（`keyUnverified`，只能關閉）的標題）
    - 繁中：無法核對這個連結的金鑰
    - English: This link's key could not be checked
  - `keyUnverifiedDescription`（核對不了金鑰的說明；只有「關閉」鈕）
    - 繁中：「{{label}}」加入時沒有金鑰，所以只能向那台電腦本身核對這個連結的金鑰，而剛才沒有成功。什麼都沒有改。請確認那台電腦已開機、並已連上這裡，再試一次。如果你重設過那台電腦上的 daemon，請先在設定裡移除這台主機，再重新配對。
    - English: "{{label}}" was added without a key, so this link's key can only be checked with that computer itself, and that did not work just now. Nothing was changed. Make sure the computer is on and connected here, then try again. If you reset the daemon on it, remove this host in Settings first, then pair again.
  - `hostIdChangedTitle`（主機 ID 改變（`hostIdChanged`）的標題）
    - 繁中：這還是「{{label}}」嗎？
    - English: Is this still "{{label}}"?
  - `hostIdChangedDescription`（主機 ID 改變的說明）
    - 繁中：這條連線（{{endpoint}}）原本存在「{{label}}」底下，但現在帶來的主機 ID 不一樣。如果你連線，「{{label}}」就會變成那台主機，並可以在渥屋智能裡執行程式。只有在你重設或重新安裝了這條連線後面的 daemon 時才連線。
    - English: This connection ({{endpoint}}) is saved for "{{label}}", but it now comes with a different host ID. If you connect, "{{label}}" becomes that host, and it will be able to run code in this app. Connect only if you reset or reinstalled the daemon behind this connection.
  - `savedServerIdLabel`（`hostIdChanged` 的「已存的主機 ID」列（testID `host-confirmation-saved-server-id`））
    - 繁中：已存的主機 ID
    - English: Saved host ID
  - `reportedServerIdLabel`（`hostIdChanged` 的「現在的主機 ID」列（testID `host-confirmation-server-id`））
    - 繁中：現在的主機 ID
    - English: Host ID now
  - `thisComputer`（歡迎頁「連到這台電腦」按鈕的標籤（testID `welcome-this-computer`））
    - 繁中：連到這台電腦
    - English: Connect to this computer
  - `thisComputerWaiting`（連線超過 3 秒時，按鈕的標籤）
    - 繁中：請在瀏覽器的詢問視窗按「允許」…
    - English: Choose Allow in your browser's prompt…
  - `thisComputerFailedTitle`（找不到 daemon 時 toast 的第一行）
    - 繁中：這台電腦上找不到 daemon
    - English: No daemon found on this computer
  - `thisComputerFailed`（找不到 daemon 時 toast 的第二行）
    - 繁中：請先打開渥屋智能桌面版或啟動 daemon（localhost:6770），再試一次。瀏覽器詢問是否允許存取這部裝置上的應用程式和服務時，請按「允許」。剛按下「允許」的話，請再按一次「連到這台電腦」。
    - English: Start the woowtech smart desktop app or its daemon (localhost:6770), then try again. If your browser asks to access apps and services on this device, choose Allow. If you chose Allow just now, press the button again.
- `screens/settings/**` 寫死的英文已經全部盤點過，使用者看得到的 14 處都改用 `t()`。刻意沒改的：
  - `daemon-lifecycle.ts` 的技術性錯誤細節，顯示在已經翻譯的失敗訊息裡。
  - `plugins-page.tsx` 裡執行不到的離線錯誤。
  - 外觀預覽的範例程式碼和「px」。
- `browser-tools-config.ts` 回傳的卡片狀態仍帶上游英文，上游的單元測試會檢查它；畫面上的文字由 `browser-tools-card.tsx` 翻譯。
- 新增專案整個流程與主機選擇器的本地文案已接到 `woowtech.addProject`、`woowtech.hostPicker`。繁中「Clone from GitHub」用「從 GitHub 複製專案」，進行中用「正在複製專案…」。原始 daemon 錯誤、儲存庫說明、網址、路徑與使用者名稱不翻譯。
- 主機選擇器顯示與搜尋共用同一份選項文字；包含 `host-filter.tsx` 的觸發器在內，文字快取依賴翻譯函式，切語言時更新。其他設定頁外的硬編碼仍需逐頁盤點。
- Renderer 共用 `utils/confirm-dialog.ts` 的 Cancel 預設使用既有 `common.actions.cancel`；Confirm 沒有通用既有 key，使用 fork 的 `woowtech.confirmDialog.confirm`（繁中「確認」，其他語系沿用英文）。兩者依呼叫當下 App 語言取值，caller 的 label（含空字串）優先。子 Agent 的 archive／detach 確認也使用同一個 Cancel key，其餘文字不在這次範圍。這兩個檔把上游寫死的 `cancelLabel: "Cancel"` 改成 `i18n.t("common.actions.cancel")`，沒有直接刪掉那一行交給 `confirm-dialog.ts` 的預設：上游的 `archive-subagent.test.ts`、`detach-subagent.test.ts` 共 6 處斷言解析出的 `cancelLabel: "Cancel"`，刪掉就要再改這兩個上游測試檔。Electron main 選單／原生對話框 fallback、瀏覽器系統按鈕不改（html lang 後來改了，見下面 fixes-0928）。`utils/woowtech-confirm-dialog.test.ts` 與 `subagents/woowtech-subagent-dialogs.test.ts` 透過 public ports 檢查 label、布林及錯誤行為，不新增 module mock；`woowtech/zh-tw.test.mjs` 守住接點。
- 合併上游後要注意：T5 在 `components/add-project-flow.tsx` 約 171 行差異，另接到 `add-project-flow/options.ts`、`components/hosts/host-picker.tsx`、`host-picker-constants.ts`、`host-filter.tsx`；上游重整這些流程時，保留 fork 翻譯接點與 `t` 的快取依賴，並重跑下列定向測試。
- 2026-09-27 Android 與桌面輪次在繁中介面看到的英文（fixes-0928），原因都是上游寫死或沒用翻譯，不是產生器漏掉；`zh-tw-untranslated.mjs` 和 `KEEP_ENGLISH` 都沒有這些 key。文字只給繁中和英文（`woowtechCopyFor` 用 `language === "zh-TW"` 選），其他語言沿用英文：
  - 「排程」頁（`woowtech.schedules`）：上游整個功能沒有翻譯 key。接點是 `screens/schedules-screen.tsx`、`components/schedules/` 的 row、table、cadence editor、form sheet，以及純函式 `utils/schedule-format.ts`（頻率說明、cron 錯誤、下次執行）、`schedules/schedule-cadence-options.ts`（預設頻率）、`schedule-derivation.ts`、`schedule-form-model.ts`。純函式讀全域 `i18n.t`，英文與上游逐字相同，上游的英文單元測試照樣過；元件用 `t`，切語言時跟著更新。共用的 cron 驗證（protocol）只有一組固定的英文訊息，`validateCron` 依格式換成翻譯。「Schedule／Heartbeat」這兩種產品名的文字改用 `scheduleCopy()`；`scheduleProductName()` 沒改（上游的單元測試還在用），介面不再用它組字。daemon 回的錯誤（例如排程不存在）照原文顯示。
  - 相對時間與時間長度（`woowtech.time`）：`utils/time.ts` 的 `describeTimeAgo`／`formatTimeAgo`（剛剛、N 分鐘前）、`describeCompactTimeAgo`（精簡版）、`formatDuration`（「工作了 25 秒」和進行中的計時）。前兩者共用上游的 `describeAge`，不到一分鐘一律「剛剛」（上游 `05874e289`，第三批）。一週以上的日期用 `woowtech.time.dateLocale` 指定的語系排版（en-US 的「Sep 27」、zh-TW 的「9月27日」）。
    - Agent 清單、排程、匯入工作階段、提交清單和供應商設定的列用 `hooks/use-time-ago.ts` 的 `useTimeAgo`，側欄和分頁用 `useCompactTimeAgo`。標籤存在 state，靠共用的計時器更新；fork 讓它在 App 語言改變時立刻重算（註解 `woowtech smart:`），否則還開著的列會停在舊語言。測試是 `hooks/woowtech-use-time-ago.test.tsx`。
  - 主機狀態徽章「Online」：`utils/daemons.ts` 改用上游本來就有、卻沒人用的 `common.connectionStatus.*`（線上／正在連線／離線）。
  - 「工作區不可用」的內文：daemon 的 recovery inspect 回應有 `reason` 代碼，`workspace-recovery/woowtech-recovery-copy.ts` 依代碼顯示繁中翻譯（`woowtech.workspaceRecovery`）；其他語言和不認得的代碼照舊顯示 daemon 原文。
  - 「Transport not connected (status: disconnected)」：client 連線中斷時的英文錯誤。`utils/error-messages.ts` 的 `toErrorMessage` 遇到它、socket 已關但 client 還沒發現時的「WebSocket not open」，或 `DaemonConnectionError` 的 `DAEMON_CONNECTION_LOST`，改顯示上游的「主機未連線」；檔案總管的清單和預覽錯誤改經 `toErrorMessage`。
  - 「Worked for 15s」：`components/message.tsx` 的 `AssistantTurnFooter`（`woowtech.message`）。
  - `<html lang>`：Expo 的網頁模板固定寫 `en`，中文字會用英文頁面的預設 CJK 字型、報讀也當英文。`i18n/woowtech-document-language.web.ts` 讓它跟著 App 語言變，手機版是空函式；接點是 `i18n/i18next.ts` 的一行呼叫。
- 守門：
  - `woowtech/zh-tw.test.mjs`「the translated schedule screens have no hardcoded English」掃描排程頁的五個元件檔：JSX 文字、使用者看得到或聽得到的屬性、選項物件的 label、英文片語字串、以英文開頭或在插值後接英文的 template literal。上游合併帶進新的英文就會紅，要改成 `t()`。
  - `i18n/woowtech-copy.test.ts` 的 `REPLACED_ENGLISH` 加了純函式和其他接點已經換掉的字面值。
  - `i18n/woowtech-zh-tw-screens.test.ts` 把整個 i18n 切到 zh-TW，檢查上面每一處實際產生的文字，以及 `<html lang>` 跟著語言變。
- 測試：
  - `i18n/woowtech-copy.test.ts`：既有文案與新文案各按上述語言政策驗證，檢查 key、插值一致及英文 fallback；已遷移的硬編碼不能回到原始碼裡。新增專案選項與主機選擇器的純 helper 測試也驗證切語言及使用者資料原樣保留，不以元件 mock 代替 UI 驗收。
  - `screens/settings/host-page-translations.test.tsx`：用 zh-TW 實際 render「終端機」「工作區」設定頁和瀏覽器工具卡，也檢查「終端機設定檔」和空狀態的文字。

### 15. agent 和終端機不繼承啟動 daemon 的 Claude Code 工作階段

- 原因：從 Claude Code 裡（Bash 指令或 hook）啟動的 daemon，會繼承那個工作階段的環境變數，再傳給它啟動的每個 agent 和開的每個終端機。驗收時 dev daemon 把工作階段的 `CLAUDE_CODE_MESSAGING_TOKEN` 交給了 Claude agent。有了這個 token，agent 執行的指令可以投遞訊息到上層工作階段的收件匣，而且會被當成那個工作階段自己的子程序。
- 上游只拿掉 `CLAUDECODE`、`CLAUDE_CODE_ENTRYPOINT`、`CLAUDE_CODE_SSE_PORT`、`CLAUDE_AGENT_SDK_VERSION` 四個：
  - Pi 和 OMP 經 JSONL RPC 啟動，連這四個也沒拿掉。
  - Claude 用 node 執行時（例如 provider 的 command 設成 `["node", "cli.js"]`），環境從 daemon 自己的重新組起，拿掉的變數又全部回來。
  - 終端機一個都沒拿掉。終端機裡跑 `claude`（包括終端機設定檔啟動的），會因為 `CLAUDECODE` 把自己當成巢狀工作階段。
- 做法：其餘的工作階段變數只列在 fork 檔 `packages/server/src/server/agent/parent-claude-session-env.ts`，接點有四處：
  - `provider-launch-config.ts` 把清單展開進上游的清單。Claude、Codex、OpenCode、ACP 系列和診斷都經過這裡。
  - `providers/jsonl-rpc-process.ts` 改用 `createProviderEnvSpec` 產生環境，涵蓋 Pi 和 OMP。
  - `providers/claude/query.ts` 用 node 執行 Claude 時，把要拿掉的變數也交給 `buildSelfNodeCommand`。
  - 終端機：`packages/server/src/terminal/terminal.ts` 的 `buildTerminalEnvironment` 把組好的環境交給 `withoutClaudeCodeSession()`，拿掉上游的四個加上 fork 清單（`CLAUDE_CODE_SESSION_ENV_VARS`）。終端機的 pty 環境只從這裡來；終端機 worker 是 daemon fork 出來的，繼承 daemon 的環境。daemon 明確交給終端機的變數也照樣拿掉，跟 agent 一樣。
- 拿掉的變數，依據是 Claude Code 2.1.282 加給 Bash 工具和 hook 子程序、或自己匯出的變數，以及 code.claude.com/docs/en/env-vars：
  - 工作階段身分與上層程序標記：`CLAUDE_CODE_SESSION_ID`、`CLAUDE_CODE_CHILD_SESSION`、`CLAUDE_CODE_SESSION_ATTENDED`、`CLAUDE_PID`、`CLAUDE_EFFORT`、`CLAUDE_CODE_EXECPATH`、`CLAUDE_CODE_INVOKED_SKILLS`、`AI_AGENT`。
  - 收件匣：`CLAUDE_CODE_MESSAGING_SOCKET`、`CLAUDE_CODE_MESSAGING_TOKEN`。
  - Remote Control 與背景工作：`CLAUDE_CODE_BRIDGE_SESSION_ID`、`CLAUDE_JOB_DIR`。
  - 上層程序啟動時拿到的檔案描述符：`CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR`、`CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR`、`CLAUDE_CODE_GATEWAY_TOKEN_FILE_DESCRIPTOR`、`CLAUDE_CODE_WEBSOCKET_AUTH_FILE_DESCRIPTOR`。agent 只拿到 stdin、stdout、stderr，這些編號在 agent 裡指不到原本的檔案。
- 沒拿掉時的影響舉例：巢狀的互動式 `claude` 看到 `CLAUDE_CODE_CHILD_SESSION`，會把自己排除在 `--resume`、`--continue` 和歷史紀錄之外；讀 `CLAUDE_PID` 的腳本會對上層的 Claude Code 發訊號。
- 照常傳給 agent 和終端機的：
  - 使用者設定：`CLAUDE_CODE_OAUTH_TOKEN`、`CLAUDE_CODE_USE_BEDROCK`、`CLAUDE_CODE_USE_VERTEX`、`ANTHROPIC_MODEL`、`CLAUDE_CODE_MAX_OUTPUT_TOKENS`、`CLAUDE_CODE_SUBAGENT_MODEL`、`CLAUDE_CODE_EFFORT_LEVEL`、`CLAUDE_CONFIG_DIR`、`CLAUDE_CODE_TMPDIR` 等。
  - Agent SDK 自己設給子程序的旗標，例如 `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING`。這些不能列進清單：spawn 時會再套一次清單，SDK 自己要傳的也會被刪掉。
  - 雲端工作階段的 `CLAUDE_CODE_REMOTE*`，它描述的是整個容器。
  - 終端機另外保留 shell 要用的一切（`PATH`、`HOME`、`SHELL`、語系、`TMPDIR`、`SSH_AUTH_SOCK`、`EDITOR`、`PASEO_CLI` 等），以及 daemon 交給終端機的 `PASEO_*`（活動回報、hooks 用的 `PASEO_HOOK_CLI`、工作區和 worktree 的變數）。
- 升級 Claude Code 後，如果文件新增了標示「Set automatically」或「Set by Claude Code, not by you」的變數，要加進這份清單。
- 還沒處理的：
  - Claude Code 也把 `GIT_EDITOR=true` 加給每個 Bash 指令。這不是 Claude 專屬的變數，所以沒拿掉：從 Claude Code 裡啟動的 daemon，agent 執行 `git commit` 時不會開編輯器，終端機裡不帶 `-m` 的 `git commit` 會因為訊息是空的而中止。要避免，就從一般終端機啟動 daemon。`TRACEPARENT`（開了 trace 轉送才會有）同樣沒拿掉。
  - 清單只有 Claude Code 的變數。從別的 agent 宿主裡啟動 daemon 時，它的變數照樣會傳給 agent，例如 Omnigent 的 `OMNIGENT_*`（包含 `OMNIGENT_RUNNER_DELEGATED_AUTH`）。
- 測試：
  - `provider-launch-config.test.ts`：20 個工作階段變數全部拿掉，10 個使用者設定全部保留。
  - `providers/jsonl-rpc-process.test.ts`：經 JSONL RPC 啟動的子程序（Pi、OMP）拿不到工作階段變數。
  - `providers/claude/query.test.ts`：用 node 執行的 Claude 拿不到工作階段變數。
  - `terminal/terminal-parent-session-env.test.ts`（fork 的檔）：20 個工作階段變數都不會進到終端機；使用者的 shell 設定、憑證和 Claude 設定，以及 daemon 給終端機的 `PASEO_*`、`PATH`、`TERM` 都保留。只比對測試的名字，失敗時不會印出整個環境。
  - `woowtech/agent-env.test.mjs` 透過 tsx 直接呼叫原始碼，檢查前兩個接點和終端機。合併上游後，如果清單沒展開、Pi 和 OMP 又繞過 `createProviderEnvSpec`，或 `buildTerminalEnvironment` 被改回上游，這個測試就會失敗。
  - 前兩個是上游的測試檔，這次共加了 96 行，合併上游時可能衝突。衝突時可以放掉這兩個檔案裡我們加的測試，`agent-env.test.mjs` 涵蓋同樣兩個接點。

### 16. 推播：走 WoowTech 的推播中繼，不帶使用者的內容

- 原因：手機推播要經過 Google（FCM）和 Apple（APNs）才到手機，會離開使用者的電腦。上游經 Expo（`exp.host`）送出，帶著 agent 回覆的前 220 字、權限要求的標題和說明（沒有的話是指令內容），terminal 的推播帶著 terminal 名稱和資料夾路徑。owner 決定：
  - 推播不帶任何使用者的內容：沒有 agent 名稱、回覆預覽、權限內容，也沒有專案、工作區和檔案名稱。
  - 不用 Expo。兩個平台都經 WoowTech 的推播中繼用 FCM 送出，daemon 從不連 `exp.host`。
  - 通知文字由中繼組：每種原因一句固定的句子，語言跟著手機 App 的介面語言（繁中或英文）。

整條路：

1. App 取得這支手機的 FCM token：iOS 用 React Native Firebase（RNFB），Android 用 `expo-notifications`。
2. App 把 `wsp1:<zh-TW|en>:<FCM token>` 經既有的 `register_push_token` 交給 daemon，訊息格式不變。只對 `server_info.features.woowtechPush === true` 的 daemon 註冊：官方 Paseo 的 daemon 沒有這個旗標，token 交給它的話，它會連同 agent 的回覆送到 Expo。
3. daemon 把整個字串當成不透明的 token，照舊存在 `push-tokens.json`，48 小時租約。
4. 有推播時，daemon 對每支手機發一個 `POST https://push.woowtech.io/api/smart/v1/notify`，本文只有 `{ token, locale, reason, target }`。
5. push.woowtech.io 是 Cloudflare Worker（`smart-push-proxy`）：只放行這條路徑、每個 IP 每分鐘 120 次（Worker 的 `IP_RATE_LIMITER` binding，每個 Cloudflare 據點各自計數，沒有建 WAF 規則），加上 edge key 標頭後轉給 Cloud Run。
6. Cloud Run 的 `smart-push`（GCP 專案 `woowtech-smart`，asia-east1）跑中繼 repo `woowtech-push-relay` 的 smart 模式（`RELAY_PROFILE=smart`）：驗證格式、查每個 token 的上限（每分鐘 10 則、每天 500 則）、從 `functions/smart-messages.js` 挑句子，用 Cloud Run 的服務帳戶呼叫 FCM。
7. FCM 送到 Android，中繼依原因指定 App 的通知通道（見下面 Android 的「通知通道」）；iOS 由 FCM 用上傳到 Firebase 的 APNs 金鑰轉給 APNs。
8. 點通知：`expo-notifications` 回報點擊，`notification-routing.ts`（沒改）開到那個 agent 或 terminal。iOS 的 ID 放在 APNs payload 的 `body`（`expo-notifications` 只讀 `userInfo["body"]`），Android 的在 FCM `data`，點下去時成為啟動 intent 的 extras。

中繼的程式、文字和部署步驟在中繼 repo（`WOOWTECH/woowtech-push-relay`，`smart-mode` 分支），這裡只記 smart 這邊。

token 字串：

- `wsp1:<zh-TW|en>:<FCM token>`，`wsp1` 是 woowtech smart push 第 1 版。編碼、解析和語言對應都在 `packages/protocol/src/woowtech-push.ts`（fork 自有，App 和 daemon 共用，只有它讀寫這個字串）。解析時只切前兩個冒號，因為 FCM token 本身含冒號。
- FCM token 的契約：20 到 512 字元，只能有英數字、`_`、`-`、`:`，而且要含冒號。不符的 token App 不註冊，daemon 收到也會撤銷。
- 語言跟著 App 的介面語言（i18next）：中文（`zh` 開頭，簡體也算，跟 App 一樣，第 7 節）對到 `zh-TW`，其他對到 `en`。

離開電腦的只有中繼要的四個欄位：

- `token`：FCM token。`locale`：`zh-TW` 或 `en`。
- `reason`：

  | 推播            | `data.reason` | `reason`     |
  | --------------- | ------------- | ------------ |
  | agent 完成      | `finished`    | `finished`   |
  | agent 要權限    | `permission`  | `permission` |
  | agent 出錯      | `error`       | `attention`  |
  | terminal 完成   | `finished`    | `finished`   |
  | terminal 等輸入 | `needs_input` | `attention`  |
  | 其他或沒有原因  | —             | `attention`  |

- `target`：一定送，可能是 `{}`，只放 daemon 產生格式的 ID：`serverId` 是 `srv_` 加 12 個字元、`workspaceId` 是 `wks_` 加 16 個十六進位數字、`agentId` 和 `terminalId` 是小寫 UUID，後兩者最多一個（都有時留 agent）。不合格的 ID 不送：2026-06-14 以前，上游把工作區的資料夾路徑當成工作區 ID，舊的 ID 不會重新產生；`PASEO_SERVER_ID` 也能設成任何文字。少了 ID，點通知就開得淺一點。格式分不出 ID 是誰取的：`PASEO_SERVER_ID`（上游說是給測試用，設過一次就寫進 `$PASEO_HOME/server-id`，之後不設也沿用）剛好是 `srv_` 加 12 個 URL 安全字元時，例如 `srv_alexs-laptop`，會跟產生的 ID 一樣送出。
- 不會離開電腦的：推播的標題和內文（agent 回覆預覽、權限要求、terminal 名稱）、`data.cwd` 和其他路徑、專案和工作區名稱，以及不合格的 ID。

daemon：`packages/server/src/server/push/woowtech-relay.ts`

- 接點：`push/index.ts` 的 `createPushNotifications` 沒注入 `deliver` 時用 `createDaemonRelayDeliver`，上游 90 天只改過這個檔案 1 次。上游的 Expo 送出器 `push-service.ts` 留著不動，沒有人呼叫，`index.ts` 只從它拿 `PushPayload` 型別。
- 網址寫死 `https://push.woowtech.io/api/smart/v1/notify`。環境變數 `WOOWTECH_PUSH_RELAY_URL` 可以蓋掉，給測試和預備環境用，daemon 啟動時讀一次。
- 不是 `wsp1:` 的字串（官方 App 或舊測試版註冊的 Expo token）和格式不合的 `wsp1:` 字串：從 store 撤銷，不送。
- 每支手機只留一個字串，也就是最後註冊的那個：daemon 收到註冊或 heartbeat 續約時，撤銷同一個 FCM token 的其他字串（`push/index.ts` 的 `renew` 呼叫 `revokeSupersededPushTokens`）。App 換語言時自己也會先撤銷舊字串，但那個請求可能逾時沒送到，而 store 照字串第一次加入的順序排，不能拿順序當成註冊先後。送出時同一個 FCM token 仍只送一次：舊版 daemon 留下兩個字串時，用 store 排在後面的那個。
- 完全不讀 `title`、`body` 和 `data.cwd`。送出前再用 `validateRelayNotifyBody` 檢查一次，送的是檢查後只剩四個欄位的那份。
- 中繼的回應，逾時 10 秒：

  | 回應                                                      | daemon                                    |
  | --------------------------------------------------------- | ----------------------------------------- |
  | 201                                                       | 完成                                      |
  | 410 `token_invalid`                                       | 撤銷這個 FCM token 的每一個字串           |
  | 503、網路錯誤、逾時                                       | 2 到 4 秒後重試一次，再失敗就丟棄（warn） |
  | 400、413                                                  | 記 error，代表 daemon 有 bug，不重試      |
  | 403                                                       | 記 error，不重試                          |
  | 429                                                       | 丟棄（info），不重試                      |
  | 502 `upstream_auth`（APNs 金鑰，或說不清的 FCM 權限錯誤） | 記 warn，不重試，不撤銷                   |
  | 其他，包括轉址（3xx，不跟著轉）                           | 記 warn，不重試                           |

- log 只記數量和結果代碼，不記 token。要追查時開 debug：每支手機一行「The push relay answered」，用 FCM token 的 SHA-256 前 8 碼代表那支手機。
- `send()` 裡照樣先跑 `woowtech-push-content.ts`：交給任何 `deliver` 的推播都已經換成產品名和每種原因一句的通用句子，`data` 只留 ID 和 `reason`。手機上顯示的是中繼的句子，所以這一步的句子和它的語言判斷（依序看 `LC_ALL`、`LC_MESSAGES`、`LANG`，macOS 讀系統語言）現在只影響注入的 `deliver`。留著是多一層保護：測試注入的、或以後改接的送出器也拿不到使用者的內容。中繼的送出器不讀文字，中繼收到的位元組有沒有這一步都一樣，所以守門另外注入記錄用的 `deliver` 來釘住這一步。
- `server_info.features.woowtechPush`：`packages/protocol/src/messages.ts` 加了一個 optional 的旗標（註解標明 fork 自有），`websocket-server.ts` 設成 `true`（2 行）。舊 App 看不到就忽略；沒有這個旗標的 daemon（官方 Paseo，或這個改版以前的我們），新 App 不註冊推播，照 `docs/protocol-compatibility.md` 不做退路。
- 上游 terminal 的推播沒有帶原因，`websocket-server.ts` 加了一行 `reason`（main 上就有）。沒有它，terminal 完成時中繼也會說「需要你的注意」。

App：`packages/app/src/push-notifications/internal/woowtech-subscriptions.ts`

- 接點：`push-notifications/index.native.ts` 的 import 從上游的 `./internal/subscriptions` 改成它（1 行），匯出的函式名稱跟上游一樣。上游的 `subscriptions.ts`（向 Expo 要 push token，註冊給任何 daemon）留著不動、沒有人引用。
- 只有連上宣告 `woowtechPush` 的 daemon 才要通知權限和 FCM token：每個 daemon 的訂閱最多問一次權限，連官方 Paseo 的 daemon 時完全不問，也不碰 Firebase。Android 的通知通道也在這時建立，在問權限之前（見下面 Android 的「通知通道」）。
- 快取沿用上游的 key `@paseo:expo-push-token:<serverId>`，存註冊出去的字串。升級後第一次同步會在那裡找到舊的 Expo token，先撤銷它。連的是沒有 `woowtechPush` 的 daemon（官方 Paseo，或這個改版以前的我們）也撤銷：那種 daemon 會把 agent 的回覆送到 Expo，直到舊 token 的 48 小時租約到期。daemon 宣告了 `pushTokenRevocation` 才撤銷並刪掉快取，不問權限、不碰 Firebase；沒宣告的，快取留著。
- 換 token、換語言時先撤銷舊字串（我們的 daemon 宣告了 `pushTokenRevocation`）再註冊新的，同一支手機才不會收到兩則；通知權限被拒時撤銷並刪快取（上游只刪快取）；每次重新連線都再註冊一次，續 48 小時的租約。
- FCM token 更新的監聽在第一次拿到 token 之後才開始，而且只有 token 真的換了才重新同步：Android 的 `expo-notifications` 每次 `getDevicePushTokenAsync` 都會把同一個 token 當成新 token 再發一次事件（`PushTokenModule.kt`），不比對的話，同步取 token、事件又排下一次同步，會一直重新註冊。token 不符契約時不註冊，warn 只寫長度。
- App 啟動時透過 `turnOffExpoPushRegistration` 停用 Expo 自動登記，不管有沒有主機；每個訂閱同步前都等同一次呼叫完成。iOS 的 fork adapter `push-notifications/internal/woowtech-expo-registration.ts` 直接向 `NotificationsServerRegistrationModule` 寫入 `{"isEnabled":false}` 字串；Expo 0.32.16 的公開 `setAutoServerRegistrationEnabledAsync(false)` 會傳 `null`，但 iOS 原生參數是非 optional `String`，因此舊版停用必定失敗，留下的 enabled 登記可能在後續每次啟動與 APNs token 事件回報 exp.host，不只升級第一次。Android 仍使用原公開 API（原生接受 null）。
- 舊登記未清除的風險只影響曾經以相同 bundle ID 登記 Expo 的裝置。使用者已確認目前沒有任何 iPhone 裝過這種舊版，所以本輪只做原生字串的最小修正，不封鎖 Expo import 副作用。
- 這項修正只保證成功寫入後的登記狀態停用，不是零 Expo 請求保證：`expo-notifications` 在 import 時已讀取設定，較早讀到 enabled 的工作可能仍在取 token 或已上傳；直接寫原生設定也不會取消既有上傳。封鎖 import 副作用另行決定。寫入失敗仍會 warn，這次啟動不重試。這條 Expo 更新路徑包含 device token、安裝識別碼、App ID 與環境，不含 agent 內容；不要把 warning 消失當成網路驗證通過。
- 各平台的 FCM token 來源，Metro 依副檔名只打包對應的檔：
  - iOS `fcm-token.ios.ts`：RNFB 的 modular API，先 `registerDeviceForRemoteMessages` 再 `getToken`（`firebase.json` 關掉了自動註冊，見下面）。
    - 第二次以後的啟動，iOS 回報 App 已經註冊過，RNFB 就直接回來、不呼叫 UIKit 的 `registerForRemoteNotifications`，而 Firebase 的 APNs token 只放在記憶體，沒有它 `getToken` 就失敗。所以 `getAPNSToken` 是 null 時，改用 `expo-notifications` 的 `getDevicePushTokenAsync()`（一定會呼叫 UIKit）等 iOS 交出 APNs token，最多等 10 秒，跟 RNFB 自己的註冊一樣。這一段在模擬器上測不到，實機驗收要看第二次啟動。
    - 同時要 token 的呼叫共用同一次註冊：每台 daemon 的訂閱各要一次，換語言和第一次允許通知時幾乎同時，而 RNFB 會把被後來的呼叫蓋掉的註冊以 `registration-superseded` 拒絕。`registration-superseded` 和 `registration-timeout` 再試一次；拿不到 token 時 warn 寫出錯誤代碼。ARM64 模擬器上 RNFB 刻意不呼叫 UIKit，註冊 10 秒逾時、再試一次，約 20 秒後放棄。
    - RNFB 在函式裡才 `require`：沒連結原生模組的建置，import RNFB 就會丟錯（「Native module RNFBAppModule is not registered」），靜態 import 會讓 App 一啟動就當掉。
  - Android `fcm-token.android.ts`：`expo-notifications` 的 `getDevicePushTokenAsync()`，在 Android 上回傳的就是 FCM token；更新用 `addPushTokenListener`。一樣延遲 `require`：F-Droid 版用的 stub 沒有這些函式，vitest 也載入不了 `expo-notifications`。
  - 其他平台（網頁、桌面版）`fcm-token.ts`：沒有 token。
  - 拿不到 token 時回 null，App 不會當掉；快取裡的舊字串先留著，是 Expo token 的話 daemon 第一次推播時會撤銷。
- 點通知導頁：`notification-routing.ts` 沒改。`src/utils/notification-routing.woowtech-push.test.ts` 鎖住兩種點擊資料的形狀：Android extras（字串值，混著 `google.message_id` 這類鍵）和 iOS 的 `body` 字典。
- 上游的 Expo 專案值（`extra.eas.projectId`、`owner`）App 執行時已經沒人用，只剩 EAS 的建置工具在用（`eas.json`、`.eas/workflows`、`woowtech/apply-identity.mjs`，第 1 節），所以留著。

iOS 的原生設定：

- `@react-native-firebase/app` 和 `messaging` 固定在同一個精確版本（26.4.0，Firebase iOS SDK 12.18.0），升級時兩個一起改。
- Firebase SDK 從 CocoaPods 來，不用 Swift Package Manager：`app.config.js` 的 `[withWoowtechPush, { disableSPM: true }]`，加上 `expo-build-properties` 的 `ios.useFrameworks: "static"` 和 `forceStaticLinking: ["RNFBApp", "RNFBMessaging", "react-native-paste-input"]`。
  - 不能用 dynamic：Expo 54 用預編譯的 React Native 時，會把 ExpoModulesCore 等 pod 做成 static library，CocoaPods 在 dynamic 下不接受，`pod install` 就失敗（SPM 需要 dynamic）。
  - `react-native-paste-input` 也要留在 static library：改成 framework 之後，bridging header 裡上游 `with-paste-input` 外掛加的 `<react-native-paste-input/PasteInputModule.h>` 會找不到。
  - Firebase 在 2026 年 10 月以後不再把新版發到 CocoaPods（`pod install` 會警告），這條路會停在 CocoaPods 上的最後一版。要回到 SPM，得等 Expo 支援預編譯模組（RNFB 已經為後續 SDK 的 `Expo::PrecompiledModules` 寫好處理），或改成從原始碼建 React Native。
- `plugins/with-woowtech-push.js` 只套 RNFB app 外掛的 iOS 部分：AppDelegate 加 `FirebaseApp.configure()`、把 plist 放進 Xcode 專案、SPM 開關。RNFB 的 `package.json` `exports` 只公開 `app.plugin.js`（它也會改 Android 的 Gradle），所以用檔案路徑載入 `@react-native-firebase/app/plugin/build/ios`。升級 RNFB 時要確認這個路徑還在，而且仍匯出 `withFirebaseAppDelegate`、`withIosGoogleServicesFile`、`withIosDisableSPM`。
- `packages/app/firebase.json` 把 `messaging_auto_init_enabled` 和 `messaging_ios_auto_register_for_remote_messages` 都設成 `false`：App 註冊推播之前不會自己連 FCM 或 APNs。這份設定由 RNFB 的「[RNFB] Core Configuration」build phase 寫進 Info.plist（`FirebaseMessagingAutoInitEnabled = false`）。
- 沒有 `GoogleService-Info.plist` 的建置完全不連結 RNFB：`plugins/woowtech-ios-firebase.js` 同時替 `app.config.js`（`ios.googleServicesFile` 和上面的外掛）和 `react-native.config.js`（autolinking）決定。
  - plist 從 `GOOGLE_SERVICE_INFO_PLIST_PROD` 或 `GOOGLE_SERVICE_INFO_PLIST_DEBUG`（依 `APP_VARIANT`）來，沒設就找 `.secrets/GoogleService-Info.prod.plist` 或 `.debug.plist`。
  - 變數指向不存在的檔，當成沒有 Firebase，只印 warning（上游其他 secret 檔的變數寫錯時會讓 prebuild 失敗）：autolinking 不能失敗，兩邊要用同一種方式判斷。
  - `pod install` 要帶跟 prebuild 一樣的 `APP_VARIANT` 和 plist 變數，否則 AppDelegate 會 import FirebaseCore 卻沒有連結 pod，或反過來。`expo run:ios` 和 EAS 會自動一致，手動分兩步跑時要自己帶。
  - autolinking 把 `react-native.config.js` 的設定蓋在套件自己的設定上，只合併一層：只寫 `platforms: { android: null }` 會把 iOS 的「[RNFB] Core Configuration」build phase 一起弄掉，所以要把套件自己的設定展開回去。
  - `react-native.config.js` 丟錯時，autolinking 不會失敗，而是當成沒有設定，兩個平台都連結 RNFB。
- Metro：RNFB messaging import `@react-native-firebase/app/dist/module/internal/nativeModule`，Metro 經套件的 `exports` 直接解析成網頁版的 `nativeModule.js`，把 Firebase JS SDK（`firebase/app`、`@firebase/*`）拉進 iOS bundle：`exports` 會略過旁邊的 `nativeModule.ios.js`。`plugins/woowtech-metro-resolver.js` 只把這一個 import 在 iOS 和 Android 改成平台的檔，`metro.config.cjs` 加 3 行包住 `resolveRequest`。

Android：

- 不連結 RNFB，`react-native.config.js` 在 Android 設成 `null`，有沒有 plist 都一樣。`expo-notifications` 本來就依賴 `firebase-messaging`，`google-services.json` 照上游放在 `.secrets/`。
- 不能多一個 FCM 服務：`expo-notifications` 的 FirebaseMessagingService 在 manifest 裡的優先序是 -1，有 RNFB 的服務時會讓給它，前景訊息和 token 更新就不會進 `expo-notifications`。
- App 在背景時由 FCM SDK 顯示通知。點擊由 `expo-notifications` 的 `ExpoNotificationLifecycleListener` 從啟動 intent 的 extras 轉成點擊事件；它的原始碼註解說 SDK 55 可能拿掉這個 class，升 Expo SDK 55 時要重測 Android 的點擊。
- 通知通道（2026-10-05）：
  - 原因：原本 App 只建一個 `default` 通道，重要性 DEFAULT，中繼每則推播都指定它，所以 Android 從不跳出橫幅（heads-up）。橫幅要重要性 HIGH，而 Android 不讓 App 調高已經存在的通道，所以改用新的通道 ID。
  - 兩個通道，重要性都是 HIGH，定義在 fork 自有的 `push-notifications/internal/woowtech-notification-channels.ts`：

    | 通道 ID           | 繁中名稱   | 英文名稱      | 中繼的推播                 |
    | ----------------- | ---------- | ------------- | -------------------------- |
    | `agent-attention` | 需要你處理 | Needs you     | `permission`、`attention`  |
    | `agent-finished`  | 工作完成   | Work finished | `finished`、每日上限的通知 |

  - 名稱是系統設定裡的通知類別，跟中繼的句子同一種語言，用同一個 `pushLocaleFor` 決定：`zh` 開頭（簡中也算）用繁中，其他用英文。中繼只有這兩種語言，所以名稱不放第 14 節依介面語言給字的 `woowtech-copy.ts`，跟通道 ID 寫在同一個檔。
  - 時機：連上宣告 `woowtechPush` 的 daemon、問通知權限之前、拿 FCM token 之前，每次同步都設一次。**一定要在問權限之前**：Android 13 以後，系統要等 App 至少建了一個通道才會跳出通知權限視窗（Expo 的 Notifications 文件「Permissions > Android」）。上游和這個 fork 原本都是先問權限、後建通道，全新安裝的 Android 13+ 手機從來不會被問，也就不會登記推播；之前的實機驗收都用 `adb shell pm grant` 預先授權，繞過了權限視窗，所以一直沒發現（10/14 POCO 清資料、不授權重測才發現）；驗收至少要有一輪不預先授權。權限被拒時通道照樣留著，使用者之後到系統設定開通知就找得到。同一個 ID 再設一次只改名稱，不會調高重要性。所以換語言後，把註冊換成新語言的那次同步也改名（daemon 沒連上時等下次連上）；使用者在系統設定調低的通道也不會被調回來。
  - `app.config.js` 的 `expo-notifications` 外掛加上 `defaultChannel: "agent-finished"`，外掛把它寫成 manifest 的 `com.google.firebase.messaging.default_notification_channel_id`。推播指定的通道手機上沒有時，FCM SDK 改用這個通道；manifest 沒寫的話，會落到 FCM 自己建的「Miscellaneous」（重要性 DEFAULT，沒有橫幅）。F-Droid 版沒有這個外掛，也沒有 FCM；它的 `expo-notifications` stub 多了 `AndroidImportance.HIGH`。
  - `default` 不再建立。照 owner 的決定這一版不刪，等中繼部署而且確定不回滾之後，下一版再用 `deleteNotificationChannelAsync` 刪掉。中繼部署前還是指定 `default`：已經有它的手機照舊收在 `default`（沒有橫幅），新裝的手機沒有它，就收在 `agent-finished`。
  - 上線順序：先發 App，再部署中繼（中繼的改動和步驟見「接下來」）。中繼先部署的話，還沒更新的 App 沒有這兩個通道，manifest 也沒有預設通道，推播會落到「Miscellaneous」。
  - 還要實機驗：POCO 上 App 在背景和被滑掉時，`finished` 和 `permission` 的推播都跳出橫幅；系統設定的通知類別是「需要你處理」和「工作完成」（英文介面是 Needs you、Work finished），換語言後跟著換；只把「工作完成」調低時，完成的通知不再跳出，要授權的仍然跳出。從裝過舊版的手機升級也看一次：`default` 還在，新的推播進新通道。沒有橫幅時，先看系統設定裡這個 App 的「懸浮通知」（MIUI、HyperOS 另有這個開關）。

契約 fixture：

- `packages/protocol/tests/fixtures/smart-notify-v1.fixtures.json` 是中繼 repo `functions/test/fixtures/smart-notify-v1.fixtures.json` 的逐位元組副本，列出合法和不合法的請求。中繼 `smart-mode` 分支從 `3363c60` 到部署的 `dff78a1` 這份檔案都相同，`shasum -a 256` 是 `f78591d8…c8f667`。這份檔案不會打包進 npm 套件（`files` 只有 `dist`）。
- 契約由中繼那邊改。改了之後：
  1. 把整份檔案複製過來，不要在這裡改。
  2. 兩份的 `shasum -a 256` 要相同。
  3. 跑 protocol 的 `woowtech-push.test.ts` 和守門 `woowtech/push.test.mjs`：合法的案例要通過 `validateRelayNotifyBody`，而且就是 daemon 會送的位元組；不合法的要在中繼回報的同一個欄位被擋，daemon 也送不出來。
  4. 契約變了，`woowtech-push.ts` 的檢查就要跟著改（例如 FCM token 的上限），App 和 daemon 都要重建。

接點（上游的檔），行數以上游 v0.8.0 為準：

- server 和 protocol：`push/index.ts`（13 行增、4 行刪：預設 `deliver`、`send()` 裡的 `toRemotePushPayload`、`renew` 撤銷同一支手機的其他字串）、`websocket-server.ts`（3 行：`woowtechPush` 旗標 2 行、terminal 推播的 `reason` 1 行）、`protocol/src/messages.ts`（3 行）。
- App：`push-notifications/index.native.ts`（8 行增、1 行刪：import 和載入時呼叫 `turnOffExpoPushRegistration()`）、`app.config.js`（2 行 require、plist 改由 `woowtech-ios-firebase.js` 決定（上游 variants 裡的兩個 `googleServiceInfoPlist` 留著不用，少改上游的行）、外掛 1 行、`expo-build-properties` 的 `ios` 區塊、`expo-notifications` 外掛的 `defaultChannel` 1 行和 2 行註解）、`metro.config.cjs`（3 行）、`src/fdroid/expo-notifications.ts`（F-Droid stub 的 `AndroidImportance` 加 `HIGH`，1 行和 1 行註解）、`package.json`（2 個相依）、`package-lock.json`（只有新增）。
- `knip.json`：server 的 `ignore` 放 `push-service.ts`（它還提供 `PushPayload` 型別，但 `PushService` 沒人用），App 的 `ignoreFiles` 放 `subscriptions.ts`，knip 才不會建議刪掉這兩個上游的檔。`npm run knip` 本身在 main 也會停在 knip 的 Expo 外掛（`app.config.js` 的外掛有函式，knip 5.86 當成字串處理），要看報告就分 workspace 跑，packages/app 要先在暫時的設定裡關掉 Expo 外掛。
- App 根目錄的新檔 `react-native.config.js` 和 `firebase.json` 上游沒有；上游以後加了同名檔會衝突，合併時把兩邊的設定合在一起。
- 上游的測試檔加了案例：`protocol/src/messages.test.ts`（1 組）、`websocket-server.notifications.test.ts`（4 個，兩個是下面「誰收到通知」的）、`websocket-server.terminal-notifications.test.ts`（2 組，一組是停止中不推播）。合併時衝突的話，可以先放掉我們加的測試：守門涵蓋 `send()` 的改寫、terminal 推播的 `reason`、`register_push_token` 的路徑、`woowtechPush` 旗標和 App 的接點（`index.native.ts`、`react-native.config.js`、`app.config.js`、`metro.config.cjs`）。
- fork 自有的檔（各自附測試）：protocol 的 `woowtech-push.ts`；server 的 `push/woowtech-relay.ts`、`push/woowtech-push-content.ts`；App 的 `push-notifications/internal/` 裡的 `woowtech-subscriptions.ts`、`woowtech-notification-channels.ts`、`fcm-token-source.ts`、`fcm-token.ts`、`fcm-token.ios.ts`、`fcm-token.android.ts`，`plugins/` 裡的 `with-woowtech-push.js`、`woowtech-ios-firebase.js`、`woowtech-metro-resolver.js`；守門 `woowtech/push.test.mjs`、`woowtech/push-content.test.mjs`。

測試：

- protocol `woowtech-push.test.ts`：字串來回和冒號、語言、token 契約（長度、字元、冒號）、`reason` 和 `target` 的對應、不帶文字，以及契約 fixture 的每一個案例。`messages.test.ts`：帶 `woowtechPush` 的 server_info 解析得到值，不帶的照樣解析。
- server `push/woowtech-relay.test.ts`：用本機的 `node:http` 伺服器當假中繼，檢查收到的原始位元組。只有四個欄位；標題、內文、`cwd` 裡的標記字串不外流；Expo token 撤銷不送；同一支手機兩種語言只送一次；App 換語言又換回來、兩次撤銷都沒送到時，中繼收到的是最後註冊的語言，store 只剩那個字串；410 撤銷；503、連線被切、連不到、逾時各重試一次；400、403、413、429、502 不重試也不撤銷；307、308、302 轉址不跟著轉，另一個位址收不到任何請求；log 沒有 token，debug 只有雜湊前 8 碼；store 撤銷失敗不影響其他手機。另一個測試不注入 `deliver`，用 `diagnostics_channel`（`undici:request:create`、`http.client.request.start`）記下 `send()` 期間程序發出的每一個請求：只有假中繼那一個。
- server `push/woowtech-push-content.test.ts`、`websocket-server.notifications.test.ts`、`websocket-server.terminal-notifications.test.ts`：通用句子、ID 格式、語言判斷；`woowtechPush` 經 protocol 解析後是 `true`；App 的 attention 訊息保有回覆預覽，交給 `deliver` 的推播只有通用句子；terminal 完成和等輸入的 `reason`。
- App：
  - `plugins/woowtech-ios-firebase.test.ts`：plist 從哪裡來，以及用 `expo-modules-autolinking` 自己的解析函式確認 RNFB 只在有 plist 的 iOS 連結、保留 build phase。
  - `plugins/with-woowtech-push.test.ts`：外掛只加 iOS 的設定，沒有 plist 時什麼都不做。`plugins/woowtech-metro-resolver.test.ts`：用真的 `metro-resolver` 確認包裝前會解析到網頁版的 `nativeModule.js`，包裝後是平台的檔。
  - `src/push-notifications/internal/` 的 `fcm-token.test.ts`、`fcm-token.ios.test.ts`、`fcm-token.android.test.ts`、`woowtech-notification-channels.test.ts`、`woowtech-subscriptions.test.ts`：注入有型別的假模組，不用 `vi.mock`。訂閱的測試涵蓋上面 App 的每一條規則；Android 那一項用真的 `fcm-token.android.ts` 配照 `PushTokenModule.kt` 行為的假 `expo-notifications`（取 token 時也發事件，事件在 token 之前或之後到），每次連線只註冊一次。通道的測試：兩個通道的 ID 和名稱（每種中文都是繁中，其他語言是英文），經 `expo-notifications` 用 `AndroidImportance.HIGH` 設定；訂閱的測試另外確認通道名稱跟著註冊換語言、daemon 沒連上時不改，沒有通知權限時不建立。
  - `src/utils/notification-routing.woowtech-push.test.ts`：兩種點擊資料都開到那個 agent 或 terminal，中繼的每日上限通知開到 `/`。
- 守門 `woowtech/push-content.test.mjs`：從原始碼跑沒有注入 `deliver` 的 `createPushNotifications`，`fetch` 換成記錄器，中英文各一次：只有一個請求，打到 `https://push.woowtech.io/api/smart/v1/notify`；位元組裡沒有 agent 名稱、回覆、權限內容、資料夾、terminal 名稱和工作區名稱；本文不隨內容改變；Expo token 被撤銷；`WOOWTECH_PUSH_RELAY_URL` 蓋得掉網址。注入記錄用的 `deliver`：交給它的標題和內文不含任何使用者的內容、不隨內容改變，`data` 只有 ID 和 `reason`（拿掉 `send()` 裡的 `toRemotePushPayload` 時，只有這一項會失敗）。用最小的 `this` 呼叫 `websocket-server.ts` 的 `broadcastTerminalAttention`：terminal 完成和等輸入的推播帶著 `reason`，中繼分別收到 `finished` 和 `attention`。另外掃描出貨的原始碼：Expo 的網址只在 `push-service.ts`，沒有任何地方 `new PushService` 或呼叫 `.sendPush(`，`push.woowtech.io` 只在 `woowtech-relay.ts`。
- 守門 `woowtech/push.test.mjs`，11 項，接點被蓋回上游時失敗：
  - 沒注入 `deliver` 的 `createPushNotifications` 只打 `WOOWTECH_PUSH_RELAY_URL`（本機的 `node:http` 假中繼），本文正好是那四個欄位，沒有放在標題、內文和 `cwd` 的標記字串。`fetch` 在載入原始碼之前就換掉，只放行假中繼，其他位址在本機回應並記下，接點被改回 Expo 時也不會真的送到 `exp.host`；`diagnostics_channel` 另外記下 undici 和 `node:http` 開出的請求。
  - daemon 的 server_info（從原始碼呼叫 `buildServerInfoStatusPayload`）經 protocol 的 `parseServerInfoStatusPayload` 解析後 `woowtechPush` 是 `true`。
  - App 送的 `register_push_token`（`wsp1:` 字串）經 protocol 的 `WSInboundMessageSchema` 解析，再用最小的 `this` 呼叫 `session.ts` 的 `dispatchMiscMessage`：字串原樣進到 push store，下一則推播交給 `deliver` 的就是它。上游在 schema 或 handler 加上 Expo token 的格式檢查時，這一項會失敗；App 的 `registerPushToken` 不等回應，否則只會靜靜地收不到推播。
  - `index.native.ts` 的 `startSubscription`、`revokeSubscription`、`turnOffExpoPushRegistration` 來自 `woowtech-subscriptions`，而且載入時就呼叫 `turnOffExpoPushRegistration()`；App 的原始碼沒有任何地方引用上游的 `subscriptions.ts`。
  - `woowtech-subscriptions.ts` 在 iOS 用 `woowtech-expo-registration.ts` 的 `disableIosExpoRegistration`（原生模組 `NotificationsServerRegistrationModule`）停用 Expo 登記，不落到 Expo 傳 `null` 的公開 API。
  - `getExpoPushTokenAsync` 只出現在上游的 `subscriptions.ts`（F-Droid stub 的定義那一行除外）。
  - 用 `expo-modules-autolinking` 自己的 `loadConfigAsync` 和 `resolveReactNativeModule`，每種情況開一個乾淨的子程序：Android 不連結 RNFB（有 plist 也一樣），iOS 正式版和 Debug 版沒有 plist 時不連結，有 plist 時連結並保留「[RNFB] Core Configuration」。守門讀的是 `expo-modules-autolinking/build/reactNativeConfig/` 的內部模組，升級 Expo 時如果搬家，守門會失敗，要改路徑。
  - `expo config --type prebuild`（正式版和 Debug 版，plist 變數各指向一個暫存檔和一個不存在的檔）：plugins 有 `[withWoowtechPush, { disableSPM: true }]`；`expo-build-properties` 的 `ios.useFrameworks` 是 `static`，`forceStaticLinking` 有 `RNFBApp`、`RNFBMessaging`、`react-native-paste-input`；`ios.googleServicesFile` 是給的那個 plist，檔案不存在時沒有這個欄位。少了外掛，iOS 照樣連結 RNFB，但 AppDelegate 沒有 `FirebaseApp.configure()`，App 靜靜地註冊不到推播。
  - `expo config --type introspect`（正式版和 Debug 版）產生的 Android manifest：`com.google.firebase.messaging.default_notification_channel_id` 是 `agent-finished`，`woowtech-notification-channels.ts` 建的通道是 `agent-attention` 和 `agent-finished`。F-Droid stub 有 `AndroidImportance.HIGH` 和 `setNotificationChannelAsync`。introspect 在記憶體裡跑 prebuild 會跑的 manifest 外掛，不寫出 `android/`；升級 Expo 後 `_internal.modResults` 搬家時，這一項會失敗，要改讀法。
  - 載入 `metro.config.cjs`（`woowtech-metro-resolver` 換成做記號的替身）：最後的 `resolveRequest` 是 `withNativeRnFirebaseModules` 包過的。包裝實際解析到哪個檔由 `plugins/woowtech-metro-resolver.test.ts` 檢查，也包括用 `metro.config.cjs` 本身解析。
  - 契約 fixture 在，合法和不合法的案例都跟 `validateRelayNotifyBody` 一致。

合併上游之後：

```bash
npm run build:server   # 守門從原始碼跑，但跨套件的匯入讀 dist
node --test woowtech/*.test.mjs
(cd packages/protocol && npx vitest run src/woowtech-push.test.ts src/messages.test.ts --bail=1)
(cd packages/server && npx vitest run src/server/push src/server/websocket-server.notifications.test.ts src/server/websocket-server.terminal-notifications.test.ts src/server/woowtech-attention-presence.test.ts src/server/woowtech-shutdown-push.test.ts src/server/woowtech-attention-fallback.test.ts src/server/woowtech-attention-fallback-daemon.test.ts --bail=1)
(cd packages/protocol && npx vitest run src/woowtech-attention-fallback.test.ts --bail=1)
(cd packages/app && npx --no-install vitest run src/utils/woowtech-notification-fallback.test.ts --project unit --bail=1)
(cd packages/desktop && npx --no-install vitest run src/features/woowtech-notification-settings.test.ts --bail=1)
(cd packages/app && npx vitest run plugins/woowtech-ios-firebase.test.ts plugins/with-woowtech-push.test.ts plugins/woowtech-metro-resolver.test.ts src/push-notifications src/utils/notification-routing.woowtech-push.test.ts --bail=1)
(cd packages/app && npx --no-install vitest run src/screens/workspace/missing-workspace-directory-demand.test.ts src/runtime/directory-sync/index.test.ts src/navigation/woowtech-workspace-open-intent.test.ts src/navigation/woowtech-welcome-host-online.test.ts src/navigation/woowtech-cold-start-tap.test.ts src/navigation/woowtech-notification-response.test.ts --project unit --maxWorkers=1 --no-file-parallelism --bail=1)   # T1，見下面的 T1、T1 S3、「配對後第一次點通知」和 RC-I-21c 小節
```

- 守門失敗時照訊息把接點改回來：預設 `deliver`、`woowtechPush` 旗標、`index.native.ts` 的 import 和載入時的 `turnOffExpoPushRegistration()`、`react-native.config.js`、`app.config.js` 的外掛、`expo-build-properties` 的 `ios` 和 `expo-notifications` 的 `defaultChannel`、plist 由 `iosGoogleServiceInfoPlist()` 決定、`metro.config.cjs` 最後那行包裝、F-Droid stub 的 `AndroidImportance.HIGH`。上游改了 `subscriptions.ts` 的註冊流程（例如新的時機或欄位），要照樣搬到 `woowtech-subscriptions.ts`。
- 升級 RNFB：檢查上面 iOS 外掛的路徑、`woowtech-metro-resolver.js` 改寫的 import、`firebase.json` 的鍵和 `forceStaticLinking` 的 pod 名稱。升級 Expo：檢查 static frameworks 和 SPM 的限制、Android 的點擊（SDK 55），以及守門讀的 autolinking 模組。

- 各種組合：新 App 加新 daemon 正常；新 App 加官方 daemon，不註冊，舊版 App 在那台 daemon 註冊過的 Expo token 在第一次連上時撤銷，之後不推播（撤銷沒送到的話，那台 daemon 會繼續送到 Expo，最多到舊 token 的 48 小時租約到期）；官方 App 或舊測試版加新 daemon，它們註冊的 Expo token 在第一次推播時被撤銷，不送出，更新 App 後重新註冊。
- 留在電腦上的通知照舊有內容：桌面版的系統通知和 App 裡的提醒，用的是 daemon 經自己的連線（直接連線，或端對端加密的 relay）送給 App 的 attention 訊息，裡面仍有回覆預覽和 terminal 名稱。手機 App 不顯示本機通知，只收推播。
- 中繼和 push.woowtech.io 在 2026-09-25 部署：中繼 `smart-mode` 的 `dff78a1`，Cloud Run `smart-push`（`woowtech-smart`、asia-east1，revision `smart-push-00001-8v9`），前面是 Worker `smart-push-proxy`（自訂網域 push.woowtech.io，workers.dev 和 Workers Logs 都關掉）。還沒做的是實機驗收，見「接下來」。

#### T1：通知指向尚未載入的工作區

- C-020 的 Android 既有取證（2026-09-26，非本次修法驗收）：三次卡住時 host、workspace、route key 都正確，但 store 沒有 descriptor、沒有 tab，full demand 為 0、agent route demand 為空，daemon 沒收到 `fetch_workspaces`。只開側欄、不點列就取得 descriptor，同 key 在 8–230 ms 內變 ready，接著消費 agent intent。重裝後首次尚未 hydrated 的「Loading workspace」也由只開側欄解除。這排除了 epoch 去重、#5079、key 和 memo 的先前猜測。
- 根因是未知工作區等 descriptor 才建 tab，沒有 tab 就沒有 agent demand；原 `prepareWorkspaceRoute` 只查 cache。`screens/workspace/use-missing-workspace-directory-demand.ts` 補上暫時的目錄 owner：聚焦且缺 descriptor 時持有既有 `acquireDirectoryDemand`，不等首次 hydration，也不因離線提早放棄；descriptor 到達、失焦或卸載時釋放。已知工作區、cache 準備與原 agent intent／subscriber 交接不改，不加 probe、路由或 protocol。
- 審查找到的 race（2026-09-27 修）：hook 是這台主機唯一的 directory demand 時，descriptor 一到就釋放，這時它自己那次 refresh 還沒結束：`refreshAll()` 最後在等工作區標籤的訂閱，裝置上 descriptor 到達後還要 1.4–2.25 秒。釋放讓 `releaseSubscriptions()` 丟掉所有 live subscription，refresh 結束時卻照樣把這個連線 epoch 記成已滿足。之後直到重連，這台主機的工作區和 agent 清單不再更新，開側欄也不 refresh，同一個連線裡第二則指向另一個新工作區的通知又卡在「Workspace unavailable」。先前裝置測試沒遇到，是因為 agent 清單比 descriptor 早約 100 ms 到，tab 先接手了 demand。
- 修法在上游檔 `runtime/directory-sync/index.ts`（連同下一點共 +14／−2 行，註解以 `woowtech smart:` 開頭），hook 不變、仍在 descriptor 到達時釋放：`releaseSubscriptions()` 每次把 `subscriptionGeneration` 加一；demand refresh 開始時清掉已滿足記號，成功而且期間 generation 沒變才記成已滿足；結束時不論成敗，只要期間 generation 變了又有 demand，就再 refresh 一次。例如 tab 的 route demand 在釋放後才加入同一次 refresh；或從缺工作區 A 切到缺工作區 B：A 的釋放讓還在等的訂閱失敗，B 在同一個 tick 加入那次注定失敗的 refresh。失敗的 refresh（包括換掉原本 live 訂閱的 pull-to-refresh）不留下已滿足記號，也不自己重試；訂閱請求逾時會讓 client 斷線，由重連 refresh 一次；一直等不到的已刪除或封存工作區，每個聚焦期間、每個連線只 refresh 一次（離開再回來會再 refresh 一次）。
- 失敗後有 owner 加入就重試（2026-09-27 第 2 輪）：hook 持有 demand 時 refresh 失敗而連線沒斷（daemon 回錯誤，或 `listProjects`、第二頁這類非訂閱請求逾時），原本開側欄不會再 refresh，因為 `setDemand` 只在 full demand 從 0 變 1 時 refresh；T1 之前，開側欄就是那次 0 變 1。現在 `setDemand` 在已有 full demand 時又有 owner（側欄、專案清單這類 `acquireDirectoryDemand`）加入，只要在線就呼叫 `requestDemandRefresh()`：已滿足直接返回，refresh 進行中就併入，所以只有這個連線還沒滿足時才多送一次請求。沒有 owner 加入時，失敗的 refresh 仍不自己重試，要用側欄的重新整理、重連，或離開再進入。
- 這是上游本來就有的潛在 race，跟 fork 無關：側欄在自己那次 refresh 結束前關掉，同一個連線裡再打開也不 refresh。`missing-workspace-directory-demand.test.ts` 的「upstream: a sidebar reopened after closing mid-refresh…」不經 fork 的 hook 重現它，可以連同 `index.ts` 的差異回報上游。同一段還有一個上游行為沒改：demand 在 refresh 中途離開時，還在等的 agent 訂閱以「Subscription released」失敗，agent 目錄狀態停在錯誤，直到下一個 demand 再 refresh。T1 在 descriptor 比 agent 清單早到時會碰到（裝置上 agent 清單通常早約 100 ms 到）；回報時可以建議把 DirectorySync 自己釋放造成的失敗當成 superseded。
- 另外一個上游本來就有的缺口，fork 不修：
  - 孤兒訂閱：demand 在 refresh 送出訂閱之前就離開（例如同一個 tick 內 acquire 再 release），`fetchAgents` 和 `fetchWorkspaceSnapshot` 照樣訂閱，留下沒有 demand 的 agents、workspaces 訂閱各一條。不會累積，下一個 demand 的 refresh 會換掉，全部釋放後歸 0。T1 主流程碰不到：descriptor 到了才釋放，那時訂閱已經建立。回報上游時可以建議這兩個函式在 generation 已變或沒有 demand 時不再訂閱。「witness: a demand that leaves before its refresh subscribes…」斷言現況：同一個 tick 內 acquire 再 release，剩 2 條訂閱。上游改成不訂閱時它會紅，確認後連同這一點刪掉。
- 維護接點：`workspace-screen.tsx` 的 import 和 cache prepare effect 旁的一次 hook 呼叫，以及 `directory-sync/index.ts` 的 `subscriptionGeneration` 和 `setDemand` 的加入重試。合併上游時保留 hook 的 host／workspace／focus／descriptor-presence 四個依賴與 effect cleanup 回傳；上游改寫 `requestDemandRefresh`、`releaseSubscriptions` 或 `setDemand` 時，保留四件事：refresh 開始時清掉已滿足記號、期間丟過訂閱就不算滿足、期間丟過訂閱而結束時又有 demand 就再 refresh 一次、已有 demand 時新加入的 owner 也要求 refresh。上游自己的 `releaseSubscriptions()` 也必須清掉已滿足記號：refresh 結束後才釋放的非 race 路徑（沒有標籤的主機，或標籤比 React cleanup 早到）靠它，同一個連線的第二則通知、離開再回來才會再 refresh。這一行由 vitest 的「directory demand that leaves after its own refresh finished」和「leaving a deleted or archived workspace and coming back…」守，原始碼守門不看。純 acquisition seam 的測試使用真實 HostRuntimeStore、DirectorySync、DaemonClient 和 typed memory ports（假主機可以支援工作區標籤並延後標籤回覆、延後 agent 清單，或對工作區請求回錯誤；跟真的 daemon 一樣，只有帶 subscribe 的請求才開訂閱），斷言序列化 RPC、訂閱釋放、首次 hydration、新 epoch、agent target，以及上面的 race、非 race、失敗、逾時和不迴圈。race 案例等到「有一個被扣住的標籤請求」（`heldLabelRequests()`）才讓 demand 離開，不數標籤請求總數：合併上游 #5079 後，連線時就會先要一次標籤，那次照常回覆。agent tab 最後離開的案例用 `timeline.dispose()` 結束 route demand：上游 #5040 讓隱藏的 chat 在 tab 關掉前仍保留訂閱，合併後只把可見清單設成空的，route demand 不會歸零，案例會卡在等訂閱歸零，量不到 race。`woowtech/workspace-directory-demand.test.mjs` 只守原始碼：hook 呼叫必須是 `WorkspaceScreenContent` 本體的直接陳述式（不在 if、?:、&&、區塊或 callback 裡），前面沒有 early return，descriptor-presence 傳 `Boolean(workspaceDescriptor)`（跟 cache prepare effect 一樣看真值，查不到時不管回 `null` 還是 `undefined` 都算缺）；hook 自己的 `useEffect` 也必須是 hook 本體的直接陳述式，前面沒有 early return；`index.ts` 的 generation 遞增和上面四件事都在，每個把連線記成已滿足的寫入都在 generation 比對之下。它不能當成 hook runtime 或 GUI 證據。上游如果用別的寫法修好這個 race，這個守門會紅：先確認拿掉 fork 的修法後 T1 vitest 仍全綠，再改守門。
- 首次修法（`ff410974f`）的紅綠：兩個現況見證先綠；cache-only 基線對「owner 應發 request」斷言得到 0 而非 1，補 demand 後 14/14 綠、接線守門 2/2 綠。八個定向突變都 exit 1（cache-only、少 focus、少 missing、丟 cleanup、等 hydration、拔 hook、漏 descriptor dependency、effect 不回 cleanup），還原後再驗。測試 adapter 的 metadata／wire 欄位錯誤與測試期待值修正不算修法紅燈。修後 Android 三情境仍由 Claude 排程；沒有新增裝置驗收結論。
- S1 的「工作區不可用」閃爍（fixes-0928）：通知指向 App 在背景時建立的工作區，App 回前景時重連，工作區清單在新連線的目錄刷新裡才到；在那之前 `hasHydratedWorkspaces` 早就是 true（背景前載過），畫面照舊判定工作區不見了，recovery inspect 也照送，daemon 回 `workspace_not_archived`（工作區在，只是沒封存），「工作區不可用」閃 0.6–0.9 秒後才變成 Agent（`logs/integ0927-android-s1-*.txt`）。
  - 修法：`DirectorySync` 在一次 demand refresh 結束、而且這條連線不會再有下一次時（成功或失敗都算），經新的 callback `markDemandRefreshSettled` 通知 controller；snapshot 多一個選填欄位 `demandRefreshSettledFor`（這次結束的是哪一條連線）。`screens/workspace/woowtech-workspace-directory-settled.ts` 只在它跟目前連線（`clientGeneration`、`connectionEpoch`）相同時算「已結束」。`workspace-screen.tsx` 用「已 hydrate 而且這條連線的刷新已結束」取代原本只看 hydrate 的兩處：要不要做 recovery inspect，以及路由狀態。之前的連線結束的不算，所以重連後要等新連線的刷新；刷新失敗也算結束，畫面不會一直轉圈；離線時照舊是「無法連線到主機」。
  - 上游檔：`runtime/directory-sync/index.ts`（callback 型別和 `finally` 裡的一個 else-if）、`runtime/host-runtime.ts`（snapshot 欄位、controller 方法、兩處建立 `DirectorySync` 的 callback）、`workspace-screen.tsx`（一次 hook 呼叫和兩個參數），註解以 `woowtech smart:` 開頭。上面守門要求的單一 `finally` 和 generation 重試判斷不變。
  - 測試：`screens/workspace/woowtech-workspace-directory-settled.test.ts` 用 T1 的記憶體主機（真的 HostRuntimeStore、DirectorySync、DaemonClient）：S1（重連的刷新還在等時是「載入中」，資料到了變 ready；原本只看 hydrate 會是「工作區不可用」）、主機真的沒有這個工作區時最後仍是「工作區不可用」、刷新失敗後照樣判定、離線是無法連線，新連線要等它自己的刷新。裝置上的 S1 在定向輪（integration-0928）重驗過，見「驗證紀錄」。

定向檢查就是本節「合併上游之後」的 `node --test woowtech/*.test.mjs` 和 T1 那行 vitest；依賴與 dist 已備妥時不需 build。

#### T1 S3：從根層畫面經通知進入工作區後，之後的通知停在前一個 agent

- Android（2026-09-27，`logs/ultra-device.md` 的 S2、S3、S3b、S3c）：重裝後停在主機首頁，點新工作區的通知（S2），T1 讓它載入後開出 agent X。同一個 App 行程裡再點已知工作區 B 的通知（S3），B 先加了通知的 agent，接著又加進 X 並聚焦，畫面停在 X；換成另一個已知工作區也一樣（S3b）。重開 App 行程就正常（S3c）。T1 之前 S2 一直卡在 Loading workspace，意圖從來沒被消費，所以碰不到這條路。
- 原因在上游，跟 fork 的推播無關：中繼只換了送達的路，點擊照樣走上游的 `PushNotificationRouter`、`navigateToAgent`、`navigateToWorkspace`。
  - 重裝後主機還沒有上次的工作區，主機首頁是根層的 Open Project（`/open-project`，歡迎頁連線後也是 `router.replace` 到這裡），根 stack 沒有 `h/[serverId]`。工作區未知，`navigateToWorkspace` 把 agent 延後成 `?open=agent:X`；`navigateToHostWorkspaceRoute` 找不到掛著的主機路由，改用 `router.dismissTo`。
  - expo-router 6.0.23 在根 stack 分歧時用 `getPayloadFromStateRoute` 組 action：每一層的 params 都併進更深路由的 params，所以新建的 `h/[serverId]` 路由也帶著 `open`。在根層畫面點 terminal 通知（`router.navigate(buildNotificationRoute(...))`）一樣會帶。
  - 工作區路由 `app/h/[serverId]/workspace/[workspaceId]/index.tsx` 原本用 `useGlobalSearchParams` 讀 `open`，那是從根到葉合併每一層 params 的結果；消費後只用 `navigation.setParams` 清掉自己那份。之後每次 `dismissTo` 換工作區，工作區路由的 params 整個換掉，主機路由那份又露出來。消費 key 含 workspaceId，於是當成新意圖，在新工作區加開並聚焦 X，直到 App 行程結束。
  - 上游 `5e5fc9779`（2026-05-06）把消費從 `workspace/[workspaceId]/_layout.tsx` 搬到葉路由時沿用了 `useGlobalSearchParams`：搬之前 `open` 在 layout 底下的子路由，layout 才需要合併的 params。merge-base `836f1a9c2` 到 upstream/main `d7b7016cc` 沒動這兩個檔，歷史裡也沒有相關修正。terminal 通知在上游不需要 T1 就碰得到，可以回報上游。
- 修法：工作區路由只讀自己路由上的 `open`。`index.tsx` 拿掉 `useGlobalSearchParams`，改從 `useLocalSearchParams` 經 fork 的 `navigation/woowtech-workspace-open-intent.ts`（`readWorkspaceRouteOpenParam`）取值（+4／−4 行，註解 `woowtech smart:`）。每一條進入的路，工作區路由自己都帶著 `open`：解析網址時 query 只放在葉路由，攤平時葉路由也有一份，`dispatchHostWorkspacePopTo` 只放在巢狀的 params。主機路由那份還在，但沒有人讀；網址列只序列化葉路由的 params。
  - 沒採用：清主機路由的 `open`（`getParent().setParams`）。React Navigation 7.16 看到父路由換成新的 params 物件，會用裡面的 `screen`／`params` 再導覽一次子 stack，把人帶回 S2 的工作區，`open` 也跟著回來。也沒採用只改 `navigateToHostWorkspaceRoute`：terminal 通知不經過它。
- 測試：
  - `navigation/woowtech-workspace-open-intent.test.ts`（7 個）：reader 本身；S1（從工作區畫面點通知，`open` 只在工作區路由）；S2；S3（B 只開通知的 agent）；換到別的工作區再回來都不重開 X；在 Open Project 點 terminal 通知後換工作區，terminal 不跟過去；見證：主機路由的 params 跟裝置的 navstate（`logs/ultra-device-s3b.txt`）一樣，用合併的 params 讀會在 B 的通知 agent 之後再加開 X，就是裝置上的樣子。
  - `navigation/woowtech-workspace-open-intent.test-support.ts`：用真的 App 通知與導覽程式（`resolveNotificationTarget`、`resolveNavigateToAgent`、`navigateToWorkspace`、`navigateToHostWorkspaceRoute`、`buildNotificationRoute`、`prepareWorkspaceTab`）、React Navigation 的 `StackRouter`，以及 expo-router 從 `src/app` 檔名建出的路由樹。expo-router 的路由模組會載入 react-native，unit project 載不起來（`vitest.setup.ts` 也 mock 了 `expo-router`），所以 `router.navigate`、`router.dismissTo` 的 action（`findDivergentState`、`getPayloadFromStateRoute`）和 `useGlobalSearchParams` 的合併照 6.0.23 的原始碼轉寫。另外模型化兩段：巢狀 navigator 依父路由的 `screen`／`params` 啟動，以及工作區路由的 open-intent effect。升級 expo-router 時，對照 `build/global-state/routing.js` 和 `routeInfo.js` 更新轉寫。
  - 守門 `woowtech/workspace-open-intent.test.mjs` 只看原始碼：工作區路由沒有 `useGlobalSearchParams`，`openValue` 是 `readWorkspaceRouteOpenParam` 讀 `useLocalSearchParams` 的結果。vitest 裡的路由讀法照這一行寫，所以把 `index.tsx` 改回上游時，紅的是守門。
- 合併上游：上游改成讀自己的 params，或用別的方式修好時，先確認新測試仍綠，再拿掉 fork 的讀法和守門。

#### 配對後第一次點通知：底下的歡迎頁把工作區換掉

- Android（2026-09-29，`logs/integ0929-real-android.md` 的 run 1 和 mock 對照 M1）：全新 App 用 relay 配對連結加第一台主機、允許通知後進背景。daemon 約 50 秒後關掉連線，約 190 秒後新工作區的 agent 要授權。點「需要你的授權」後 App 重連，卻停在主機首頁（新增專案／匯入工作階段），75 秒內沒有授權卡：lastSelection 是新工作區但 layout 沒有 agent 分頁，router 在 `/open-project`，root stack 是 `[welcome, open-project, *open-project]`。冷啟動後 stack 沒有歡迎頁，同樣的點擊 8.6 秒開出 agent、12.7 秒出現授權卡。
- 原因在上游，跟 fork 的推播無關：
  - `components/welcome-screen.tsx` 的 effect 在 `anyOnlineServerId` 由 null 變成某台主機時 `router.replace(buildOpenProjectRoute())`。expo-router 6.0.23 的 `replace` 不帶 `source`，React Navigation 7.5.3 的 `StackRouter` 換掉的是 stack 最上面那一頁，不是呼叫的那一頁；native stack 不卸載被蓋住的頁，歡迎頁在底下時照樣換。
  - 歡迎頁會被埋在底下：配對連結（第 19 節）進來時，expo-router 的 linking 先把 index 推到歡迎頁上面，`OfferLinkListener` 的 `openProject` 換掉的是那一頁；上游 App 內的「掃描 QR」（歡迎頁的主要按鈕）也是 push `/pair-scan` 再換成主機。兩條路都留下 `[welcome, open-project]`。只有歡迎頁自己的「直接連線」「貼上配對連結」視窗換掉的是歡迎頁本身。
  - 點通知時主機還離線：工作區未知，`navigateToWorkspace` 記住新工作區、把 agent 延後成 `?open=agent:X`，`dismissTo` 把工作區路由放到最上面。主機一上線，底下的歡迎頁就把它換成 `/open-project`，T1 的目錄還沒到，意圖沒被消費。不只通知：歡迎頁在底下時，每次背景回前景重連，使用者正在看的那頁都會被換掉。裝置上多的那層 `open-project`，是 run 1 之前從設定返回時 `returnFromSettings` 換上的。
  - 上游 `68df30486`（2026-03-26）加入這個 effect；`d8243bfb7`（04-01）加過只看 `window.location` 的 `/welcome` 判斷，`5c3cc99d8`（04-18）拿掉；`a49c658d1`（06-26）目標改成 `/open-project`。main `ea9f49e49`、upstream/main `4965af219` 都一樣，不是回歸。9/27 第 5 步沒遇到，是因為那個 App 的第一台主機是在歡迎頁用「直接連線」加的，歡迎頁已經被換掉。
- 修法：歡迎頁只在自己是 focused 畫面時轉頁。fork 的 `navigation/woowtech-welcome-host-online.ts`（`shouldWelcomeMoveOnToHost`）判斷「有主機上線而且 focused」；`welcome-screen.tsx` 加 `useIsFocused`，effect 先問它，依賴加 `isFocused`（+4／−2 行，註解 `woowtech smart:`）。被蓋住時主機上線不動；之後返回露出歡迎頁、主機還在線，就照舊轉到 `/open-project`，例如從歡迎頁的設定加主機再返回（上游是在設定頁裡直接被換走）。
  - 沒採用：只讓配對連結把歡迎頁移出 stack，上游的 QR 掃描一樣會留下；只在有待開的通知時不轉，重連時換掉使用者畫面的問題還在。
- 測試：
  - `navigation/woowtech-welcome-host-online.test.ts`（4 個）：run 1 的路徑（全新 App、配對連結、背景斷線、點權限通知、主機重新上線、目錄到）開出 agent；見證：換成上游的 effect、照 run 1 的步驟（含設定來回），得到裝置記下的 stack `[welcome, open-project, *open-project]`（`logs/integ0929-real-android-tap-probe.txt`），記住的是通知的工作區，沒有 agent 分頁；歡迎頁在最上面時主機上線照樣轉頁；從歡迎頁開設定時主機上線，設定頁不被換掉，返回後轉頁。
  - 共用 T1 S3 的 `woowtech-workspace-open-intent.test-support.ts`：加了 `/`、`/welcome`、`/settings`，`router.push`／`replace` 的 action（沒有 `source`）、返回，以及歡迎頁 effect 的模型，每個掛著的歡迎頁在依賴改變時重跑。
  - 守門 `woowtech/welcome-host-online.test.mjs` 只看原始碼：`isFocused` 來自 `useIsFocused`，`WelcomeScreen` 裡唯一會轉頁的 effect 第一行問 `shouldWelcomeMoveOnToHost({ anyOnlineServerId, isFocused })`，依賴有這兩個。vitest 的歡迎頁 effect 照這幾行寫，所以把 `welcome-screen.tsx` 改回上游時，紅的是守門。
  - 紅綠與突變：修之前主案例的焦點是 `open-project`、設定那個案例也紅，修後 4/4；拿掉修法時 vitest 2 個紅、守門紅，依賴拿掉 `isFocused` 時守門紅。Android 模擬器複驗見 `logs/fix-first-tap.md`。
- 合併上游：上游改成只在 focused 時轉頁，或拿掉這個 effect 時，先確認新測試仍綠，再拿掉 fork 的判斷和守門。

#### 誰收到 agent 和 terminal 的通知

上游的規則（`agent-attention-policy.ts`）：每個連著的 App 用 heartbeat 回報裝置種類（手機是 `mobile`，網頁和桌面版都是 `web`）、`appVisible`、正在看的 agent 和 terminal、最後一次操作的時間。最後一次操作在 180 秒內的算「在場」。有人在場而且正看著那個 agent，誰都不通知；有人在場就只讓最近操作的那一個顯示 App 內或桌面的通知，不推播；沒人在場才推播。fork 改了兩條（owner 2026-10-05 同意）：

- 背景中的手機不算在場：手機 App 只靠推播，不顯示 App 內通知，上游卻在它切到背景後 180 秒內仍選它當通知對象，結果什麼都沒有。`woowtech-attention-presence.ts` 的 `woowtechClientPresenceState()` 把 `mobile` 而且 `appVisible=false` 的 App 當成沒有活動時間；網頁和桌面版照上游（桌面版在背景仍會跳系統通知）。只改 daemon，舊版 App 也有效，因為兩個欄位本來就有送。
- daemon 停止時不通知：停 daemon 會關掉每個 agent，正在跑的 agent 被中斷後從 running 變 idle，上游當成「完成」，每個 agent 多推一則「工作完成了」；等權限的 agent 也會再推一次。`websocket-server.ts` 的兩個 attention 廣播在第一個 `await` 之前讀 `connectionLifecycle === "stopping"`（`bootstrap` 的 `stop()` 先呼叫 `prepareForShutdown()` 再關 agent），停止中交給 `woowtechNotificationPlanWhileStopping()`，誰都不通知；attention 事件本身照送。
- 桌面版和網頁的視窗沒有焦點就不算「正在看」（owner 2026-10-05 的決定 (c)）：上游的 `appVisible` 只看分頁有沒有被藏起來，視窗開著那個 agent、你卻在用別的 App 時，daemon 當成你正在看，Mac 和手機都不通知。`use-client-activity.ts` 改用上游自己的 `getIsAppActivelyVisible()`（看得到而且有焦點；手機照舊看 AppState），視窗的 `focus`／`blur` 也更新，切走和切回來都馬上送 heartbeat（不經 5 秒的操作節流），每次定時 heartbeat 前也重讀一次焦點，掛上 listener 之前錯過的焦點變化不會一直卡著。daemon 的 `appVisible && focusedTerminalId` 清 terminal 提醒也跟著改成要有焦點。
- 沒有手機可推播時，改讓最近用過的電腦跳通知（owner 2026-11-14 同意：「去主力做這個」）：上游在沒人在場時只推播。沒有任何手機登記推播（`push/index.ts` 的 `hasActiveTokens()`，token 租約 48 小時）時，推播送不到人，電腦也不跳，人回來時 Mac 的通知中心、Windows 的通知中心什麼都沒留。2026-11-06 Apporo 的 Windows 實機就是這樣：使用者 28 分鐘沒動，agent 做完一則通知都沒有。
  - 現在 `woowtech-attention-presence.ts` 的 `woowtechNotificationPlanWithoutPhone()` 接在上游的計畫後面：沒人在場、又沒有手機有推播 token 時，從算計畫的那些用戶端裡挑最後一次操作最近的電腦（`deviceType: "web"`：桌面版、瀏覽器；同時間挑前面那個），當成它在場，請它顯示通知，不推播。
  - 不挑手機（手機只靠推播），也不挑沒送過 heartbeat 的用戶端。有人在場卻沒被上游選上，代表它正看著那個 agent 或 terminal，照上游誰都不通知。daemon 停止時照樣誰都不通知（停止的規則最後套）。
  - `error` 也照這樣交給電腦。電腦在 2026-11-15 前不會顯示它：上游的 App 丟掉每一則 `error` 通知，見下面「出錯也推播」的 App 那段。有手機時，`error` 推播。
  - 這則通知一樣進下面的帳本：電腦回報顯示不出來時回 `no_device`；3 分鐘沒人理的補推，到期時有手機才推（這段時間有人登記手機就會推）。
  - 只改 daemon（`websocket-server.ts` 多一個 `woowtechPlanWithoutPhone()`，兩個 attention 廣播的計畫先經過它），舊版 App 也有效。
- 出錯也推播（owner 2026-11-14：「這個去優化出錯也要推播來讓使用者在調整工作內容跟對話內容」）：上游只推「完成」和「要權限」（`agent-attention-policy.ts` 的 `isPushEligibleAttentionReason()` 把 `error` 排除），所以有手機、沒人在場時 agent 出錯誰都不通知，使用者不知道要回來改工作內容或對話。
  - `woowtech-attention-presence.ts` 的 `woowtechIsPushEligibleAttentionReason()`：`error` 推，其他照上游。`websocket-server.ts` 的 agent 廣播兩處都改用它：算計畫的 `pushEligible`（沒人在場就推），和交給在場電腦時記進帳本（電腦回報顯示不出來就改推、3 分鐘沒人理就補推）。上游的函式不動。
  - 手機上的句子是中繼的「需要你的注意」（`woowtech-push.ts` 把 `error` 對到 `attention`），Android 走「需要你處理」的通道，中繼不用改。terminal 沒有 `error`，不變。
  - agent 標成「需要注意」之後，要有人打開它才會清掉，在那之前不會再通知（`agent-manager.ts` 的 `checkAndSetAttention()`），所以一直出錯的 agent 也只推一次；每支手機另有中繼的上限（每分鐘 10 則、每天 500 則）。
  - 推播的部分只改 daemon（`websocket-server.ts` 的 import 和兩處呼叫），舊版 App 也有效。
  - 電腦上顯示（2026-11-15 在 elmomac 實測時發現）：上游 `session-context.tsx` 的 `notifyAgentAttention` 遇到 `error` 就 return，所以桌面版和網頁從來不顯示 agent 出錯的通知。daemon 交給在場電腦的 `error` 什麼都沒顯示，要等 3 分鐘沒人理才補推手機；沒有手機的人完全收不到。現在拿掉那行，`error` 跟另外兩種一樣顯示。標題照舊是「需要你的注意」；內文 daemon 一律送上游的英文 `Encountered an error.`，所以照原因換成「工作出錯停下了，點一下查看。」（`woowtech-agent-notification.ts`，英文和其他語言照上游）。手機照舊只靠推播（手機上 `sendOsNotification` 回 false）。這部分要新版桌面版和網頁版才有。
  - 怎麼在真機讓 agent 出錯：用不存在的模型沒用（Claude 回一則說明模型有問題的訊息，turn 照樣算完成）。要讓 Claude 的行程在回覆途中結束：先請它寫一篇長文，再對這個 agent 的 Claude 行程送 SIGTERM，daemon 記 `Claude Code process exited with code 143`，agent 變成 error。
- 每種通知預設都開（owner 2026-11-28 選「改回 Smart 原本的做法」）：上游 0.18 起每台裝置在「設定 → 通知」自己選要收哪些，預設關掉「Agent finished」和「Terminal finished」。0.17 沒有這些開關，升級的人都沒存過偏好，會直接套預設值，照上游的話這兩種通知就默默停了。所以 `packages/protocol/src/notification-preferences.ts` 的 `DEFAULT_NOTIFICATION_PREFERENCES` 五種事件全開：App 的設定、手機註冊推播時帶給 daemon 的偏好都從它開始，每台裝置仍可自己關。沒帶偏好的舊版手機走 `push/index.ts` 的 `LEGACY_PUSH_NOTIFICATION_PREFERENCES`，本來就全開。守門是 `woowtech/desktop-notifications.test.mjs` 的「every notification event is on by default」。合併上游時，上游改了預設或斷言預設的測試，保留全開、跟著改測試。
- Mac 顯示不出通知時改推手機（提案 4，owner 2026-10-05 同意；2026-10-06 加上 B：沒人理就補推）：daemon 只交給一個在場的用戶端顯示，不推播；Mac 的通知被關掉、還沒按允許、或 5 秒沒結果時，什麼都不會出現。現在：
  - daemon 交出通知時記下來（`woowtech-attention-fallback.ts`）：agent 用 agent ID 加這則訊息的 `timestamp`，terminal 用 terminal ID（同一個 terminal 只留最新的），也記下交給哪個 session。只記可以推播的（2026-11-14 起 `error` 也推，見下面「出錯也推播」），停止中本來就沒有對象。最多 64 則、60 秒。
  - App 的 `sendOsNotification` 回報沒顯示（桌面版是 `failed` 或 5 秒 `unconfirmed`，丟出錯誤也算）時，`utils/woowtech-notification-fallback.ts` 送 `attention.notification.report_display_failure.request`。手機不送：手機本來就只靠推播。只送給 `server_info.features.woowtechAttentionFallback` 是 true 的 daemon，官方 Paseo 不會有。
  - daemon 只在回報的是當初那個 session、60 秒內、還沒處理過時推一次，回 `pushed`；否則回 `unknown` 或 `expired`。沒有任何手機登記推播（`push/index.ts` 的 `hasActiveTokens()`）時不推，回 `no_device`，側欄提示不提手機。舊 App 不回報，行為跟以前一樣。
  - 不靠偵測（owner 2026-10-06 決定 B）：10/6 在 macOS 26 實測，通知在系統設定被關掉或樣式是「無」時，Electron 的 `show` 事件照樣成功，系統只記 `Presenting … as none`，App 偵測不到，上面的回報不會觸發。所以交給電腦（`deviceType: "web"`：桌面版、瀏覽器）的通知另外等：`ATTENTION_ESCALATION_MS`（3 分鐘，環境變數 `WOOWTECH_ESCALATION_SECONDS` 可改，0 關掉）後再看一次，還沒人理就把原本略過的推播送給手機，一則只推一次（判斷在 `woowtech-attention-escalation.ts`，計時放在 `woowtech-attention-fallback.ts` 的帳本裡）。
  - 「有人理」：接收的用戶端在通知之後有輸入（桌面版的活動時間含系統閒置時間，所以在電腦前用任何 App 的鍵盤滑鼠都算）、可見的 App 正看著那個 agent 或 terminal、agent 的 attention 被清掉（看過或點過通知）、權限請求已回答、agent 不見了。接收的用戶端斷線（睡眠、結束）算沒人理。手機收到的通知不等。到期時沒有任何手機登記推播就什麼都不做。回報失敗和等待誰先到誰推，只推一次。daemon 停止時（`prepareForShutdown`）所有等待取消。
  - 桌面版同一次啟動第一次沒顯示時，側欄出現提示（`desktop/woowtech-notification-display-callout-source.tsx`，文案在 `i18n/woowtech-copy.ts` 的 `notificationDisplay`，只有繁中和英文）。daemon 回 `pushed` 才說「已改送到你的手機」；daemon 沒有旗標（舊版或官方 Paseo）時說這台主機無法改送、請更新；其他情況不提手機。只要這次啟動有一則改送成功，提示就一直這樣說。按鈕用固定網址開系統的通知設定（`desktop/src/features/woowtech-notification-settings.ts`：macOS 的 `x-apple.systempreferences:com.apple.Notifications-Settings.extension`、Windows 的 `ms-settings:notifications`；preload 只在這兩個平台提供，Linux 沒有按鈕）。一般的 `paseo:opener:openUrl` 仍只開 http(s) 和 mailto。關掉提示只到這次結束。
  - terminal 的通知沒有 timestamp，同一個 terminal 只記最新一則：第一則 5 秒沒結果、第二則 2 秒後已顯示時，第一則的回報會推出第二則的內容。很少見，照設計；要分得清楚，得在上游的 `terminal_attention_required` 加通知 ID。
  - 樣式設成「無」（只進通知中心）、通知關掉或專注模式時，系統回報已顯示，App 看不出來，改由等待補推：電腦前沒有動靜、也沒人點，3 分鐘後手機收到；這段時間有任何鍵盤滑鼠活動就不推。
- 全新安裝時通知預設是關的（2026-10-07 用沒見過的 bundle ID 實測，ACCEPTANCE 第 4b 層）：第一次啟動時，上游的 `ensureNotificationCenterRegistration()` 送出啟動探測通知，系統跳出「允許通知」提示。在有人按允許之前，通知都被系統以「無」處理，`show` 照樣成功，App 收到 `shown`。Electron 44 沒有讀取通知授權狀態的 API，App 自己偵測不到。
- 請使用者確認（A，owner 2026-10-07 同意，跟上面的補推一起）：
  - 設定 → 通知的「傳送測試通知」在系統回報顯示後問「你有看到通知橫幅嗎？」。有看到：記在這台電腦（AsyncStorage `@woowtech:notification-banner-confirmed`），那一列下面顯示「已確認」。沒看到，或系統直接回報失敗、5 秒沒結果：說明到「系統設定 → 通知」打開 woowtech smart、選橫幅或提示、確認專注模式沒開，附「打開通知設定」和「再測一次」。狀態在 `utils/woowtech-notification-banner-check.ts`，畫面在 `desktop/components/notification-banner-check-prompt.tsx`。
  - 桌面版側欄（`desktop/woowtech-notification-banner-check-callout-source.tsx`，priority 100，比「這台電腦沒有顯示通知」的 200 低）：這台電腦還沒確認過就出現「確認通知會跳出來」，按「傳送測試通知」後換成同一個問題和說明。回答有看到，或按 ✕ 關掉（`dismissalKey`，記在這台電腦），之後都不再出現。設定頁和側欄共用同一個狀態，在哪裡回答都算。側欄一次只顯示一個提示，同樣優先順序時先登記的贏，而這個提示每換一次內容就重新登記：問問題和說明的時候優先順序是 250（worktree 設定是 100、「這台電腦沒有顯示通知」是 200、Rosetta 是 300），回答到一半不會被別的提示蓋掉（2026-10-07 驗收版上被 worktree 設定的提示蓋掉過）。
  - 回答沒看到，或系統回報測試失敗，就取消之前的「有看到」（狀態和 AsyncStorage 都清掉）：橫幅現在不會跳，設定頁不能同時顯示「已確認」和「通知沒有跳出來」。
  - 文案在 `i18n/woowtech-copy.ts` 的 `notificationBannerCheck`，只有繁中和英文。測試：`utils/woowtech-notification-banner-check.test.ts`、`desktop/components/notification-banner-check-prompt.test.tsx`、`desktop/woowtech-notification-banner-check-callout-source.test.tsx`；守門 `woowtech/desktop-notifications.test.mjs`。
- 接點：`websocket-server.ts` 的 import、`getClientActivityState` 回傳 `woowtechClientPresenceState(activity)`、兩個 attention 廣播外面包 `woowtechNotificationPlanWhileStopping`、交出通知時的 `remember`、terminal 推播抽成 `sendPush`、`woowtechAttentionFallback` 旗標和傳給 Session（+61／−20 行）；`session.ts`（選項、欄位、`dispatchMiscMessage` 的一個 case，+18 行）；`authorization/operation-permissions.ts`（+4 行）；protocol `messages.ts`（import、兩個 union、旗標，+11 行）；client `daemon-client.ts`（兩個方法，+20 行）；App `session-context.tsx`（+24／−1 行）、`_layout.tsx`（+3 行）、`desktop/host.ts`（+2 行）、`hooks/use-client-activity.ts`（+14／−3 行）；desktop `preload.ts`、`features/notifications.ts`（各 +3 行）。沒有手機時改給電腦（2026-11-14）另外在 `websocket-server.ts`：import、`woowtechPlanWithoutPhone()`、兩個 attention 廣播的計畫先經過它（+40／−10 行）。
- 測試（改推手機和焦點）：server `woowtech-attention-fallback.test.ts`（記錄、只認原來的 session、只推一次、過期、terminal 只留最新、上限 64）和 `woowtech-attention-fallback-daemon.test.ts`（行程內真的 daemon：桌面版在場、收到 `shouldNotify`、別的用戶端回報是 `unknown`、自己回報後推一次、再報是 `unknown`）；protocol `woowtech-attention-fallback.test.ts`；App `utils/woowtech-notification-fallback.test.ts`（手機不報、已顯示不報、舊 daemon 不送、送不到不丟例外、提示只通知一次）；desktop `features/woowtech-notification-settings.test.ts`。守門 `woowtech/attention-fallback.test.mjs` 看所有接點和焦點規則。突變：拿掉 `remember` 時 daemon 測試紅（`unknown`），拿掉手機的排除時 App 測試紅。
- 測試（在場和停止）：`woowtech-attention-presence.test.ts`（presence 對應和停止中的 plan）、`woowtech-shutdown-push.test.ts`（行程內的 daemon 真的停止：修之前推出 `['permission','finished']` 和 `['finished']`，修之後 0 則）、`websocket-server.notifications.test.ts` 和 `websocket-server.terminal-notifications.test.ts` 各加的案例。守門 `woowtech/attention-presence.test.mjs`：接點被改回上游時失敗。
- 測試（沒有手機時改給電腦）：
  - `woowtech-attention-presence.test.ts` 的 `woowtechNotificationPlanWithoutPhone` 10 個：挑最近用的電腦、有手機照推、有人被選上就不問手機、有人正在看照樣不通知、不挑手機和沒 heartbeat 的、背景手機比較近仍挑電腦、`error` 也顯示、不推播的通知也一樣、同時間挑前面那台、沒有用戶端時不變。
  - `websocket-server.notifications.test.ts` 的 `with nobody present` 6 個（沒手機給最近的電腦、有手機照推、有手機時 `error` 推播、沒手機時 `error` 給電腦、背景手機不算、停止中照樣不通知），`websocket-server.terminal-notifications.test.ts` 的 `with nobody present` 2 個。
  - `woowtech-attention-without-phone-daemon.test.ts`：行程內真的 daemon、`e2e-fast-stream` 的 mock agent，桌面版 10 分鐘沒動、沒有手機時收到 `shouldNotify`；登記手機後下一則改推播。
  - 上游的 `client-activity.e2e.test.ts`（要真的 Claude，不在 CI 跑）每個用戶端都登記同一支手機的 token，維持它的規則 3（沒人在場就推播）。
  - 守門 `woowtech/attention-presence.test.mjs` 加一個：兩個廣播都經過 `woowtechPlanWithoutPhone()`、計畫和它用同一串用戶端、問的是 `hasActiveTokens()`。
  - 紅綠：把規則拿掉時 9 個測試失敗；只拿掉「不挑手機」或「有人正在看」時各 1 個失敗；把 terminal 廣播的接點改回上游時守門 2 個失敗。
- 測試（出錯也推播）：
  - `woowtech-attention-presence.test.ts` 的 `woowtechIsPushEligibleAttentionReason` 3 個：三種原因都推、沒人在場時 `error` 推給手機、有人在場時 `error` 只給那台電腦、不推。
  - `websocket-server.notifications.test.ts`：上游「`error` 不推」那個案例（只有沒送過 heartbeat 的用戶端）改成也推（加了 woowtech 註解）；加「有手機、沒人在場時 `error` 推播」和「在場電腦的 `error` 記進帳本」。
  - 守門 `woowtech/attention-presence.test.mjs` 加一個：agent 廣播的兩處都用 fork 的函式，不再呼叫上游的；`woowtech/attention-fallback.test.mjs` 的帳本條件跟著改名。
  - 紅綠：把兩處改回上游的規則時 3 個測試、2 個守門失敗；把規則本身改回上游時 5 個測試失敗。
  - 電腦上顯示（2026-11-15）：`utils/woowtech-agent-notification.test.ts` 的 error 案例改成內文也翻譯，加一個：error 的內文照原因翻成繁中、英文和其他語言保持上游原文。`i18n/woowtech-copy.test.ts` 把新的 `agentNotificationBodies.` 列進只翻繁中的區塊。守門 `woowtech/desktop-notifications.test.mjs` 原本鎖住上游那行 `return`，改成確認 `notifyAgentAttention` 不再略過 `error`。
- 測試（沒人理就補推）：server `woowtech-attention-escalation.test.ts`（等待秒數、誰要等、什麼算有人理）、`woowtech-attention-fallback.test.ts` 的 `a computer's notice nobody deals with`（假計時器：到期才推、推一次、有人理不推、先回報不重複、過期回報不取消、沒手機不推、關掉等待、取代、上限 64、停止時取消）、`woowtech-attention-fallback-daemon.test.ts` 加 4 個（行程內真的 daemon，等待 1 秒：沒人理推一次、之後有輸入不推、看過 agent 不推、等待關掉不推）。守門 `woowtech/attention-fallback.test.mjs` 加一個。紅綠：把「有人理」的判斷拿掉，1 個帳本測試和 2 個 daemon 測試失敗。
- 還要實機：手機切到背景後約 30 秒和 120 秒觸發，兩支手機都要收到推播；Android 的連線在背景保持多久、iOS 多久斷，還沒量過。Mac 簽章的打包版：橫幅、點通知、關窗後點、App 結束後點、視窗開著沒焦點、看著同一個 agent 都在 10/6 測過（ACCEPTANCE 第 4b 層）；系統關掉通知後 3 分鐘補推手機，要讓 Mac 的 App 連 daemon B（有 POCO 的推播）實測。點進桌面版內建瀏覽器的網頁（`<webview>`）時，`document.hasFocus()` 可能是 false，要確認這時不會被當成離開（terminal 通知照跳、提醒不清掉）。

#### RC-I-21c：冷啟動點通知，工作區對了，聚焦的卻是上次記住的 agent

- iOS（2026-09-30 上架候選驗收，舊 Mac 的 `rc0930-ios.md`，`33f2fa8ac`）：App 被滑掉後點 agent B 的通知，開到對的工作區，聚焦的卻是之前記住的 agent A。點到別的工作區時，聚焦那個工作區上次的 agent。同一條 JS 路徑 Android 也走。
- 原因在上游，跟 fork 的推播無關，是兩條上游規則疊在一起：
  - 冷啟動時 `PushNotificationRouter` 在根 layout 第一次 commit 就讀啟動的那次點擊，那時主機清單還沒載入、沒有 session。`navigateToWorkspace` 認不得工作區，把 agent 延後成 `?open=agent:B`。
  - 工作區路由在 `hasHydratedWorkspaces` 之前不消費 agent 意圖（上游 `5da6548af`，#2002，2026-07-16，給封存工作區的 recovery 用）。這個旗標只有 live 目錄的 snapshot 會設。後來加的目錄快取（`workspace-replica.ts` 的 `commitCached`／`commitCachedWorkspace`：上游 #3907 加入，之後經 #3975、#4160、#4421 和撤回 #4421 的 #4436 調整）在主機清單載入後就讓工作區存在，但不設這個旗標。
  - 等的期間路由照樣畫工作區，分頁和聚焦來自持久化的 layout，所以是 A。live snapshot 到了才換成 B，主機連不上時一直停在 A。熱啟動不等：工作區已經在 store，`navigateToWorkspace` 直接開分頁。
  - 一起修的另一個上游缺口：`expo-notifications` 的原生模組一直留著最後一次點擊，App 從不清掉，`PushNotificationRouter` 用 `useRef` 去重，remount 就重置。根 error boundary 的 Reload 或 Fast Refresh 之後會重播那次點擊，把使用者拉回已經離開的 agent。真正的冷啟動碰不到這條。
- 修法：
  - fork 的 `navigation/woowtech-workspace-open-intent.ts` 加 `isAgentOpenIntentWaitingForWorkspace`：agent 意圖只在 store 不認得工作區時等，快取來的也算認得。工作區路由 `index.tsx` 改用它（註解 `woowtech smart:`）。沒見過的工作區照舊等，T1 的目錄 demand 和 recovery 不變；這跟熱啟動點通知的行為一樣。
  - 同一個檔案的 `shouldLatchWorkspaceRecovery`、`isWorkspaceRecoveryLatchHeld`：在 live 目錄之前消費的 agent 意圖，路由記住那個工作區，`WorkspaceDeck` 的 `recoveryRequested` 一直帶著，直到 live 目錄裡有這個工作區（上游消費意圖、不再要 recovery 的那一刻）。live 目錄沒有它（App 被滑掉時封存了）時照上游 #2002 顯示「Workspace archived」和 Restore。換工作區時放掉。路由合計 +32／−5 行。
  - fork 的 `navigation/woowtech-notification-response.ts`（`subscribeToNotificationTaps`）：處理過的那次送達（通知 identifier 加上 `notification.date`）記在模組層，整個 App 行程有效（最多 32 個），處理後呼叫 `clearLastNotificationResponse()`。只用 identifier 不行：relay 把 `apns-collapse-id` 設成 agent ID，iOS 拿它當 request identifier，同一個 agent 的每則通知 identifier 都一樣；date 是那次送達的時間（iOS 的 `UNNotification.date`、Android 的 FCM sent time），listener 和 `getLastNotificationResponse` 送的同一次點擊 date 相同。啟動的那次點擊在掛載 router 的那次 commit 跑完 effect 之後才交出去（下一個 microtask，跟上游 `getLastNotificationResponseAsync().then` 同一個時機）；交出之前 router 就卸載的話，不清原生那份，留給下一次掛載。`_layout.tsx` 的 effect 改成回傳它（+4／−27 行）。F-Droid 的 `expo-notifications` stub 加上 `getLastNotificationResponse` 和 `clearLastNotificationResponse`。
  - 沒採用：等 live 目錄時畫空白，不畫記住的 agent。主機連不上時會一直空白。
- 測試：
  - `navigation/woowtech-cold-start-tap.test.ts`（21 個）：同一個工作區、跨工作區，快取到了就聚焦 B，live 目錄晚到或不來（主機連不上）都一樣；沒見過的工作區等 live 目錄（T1）；啟動還原在程式允許的五種順序下都不蓋掉點擊；點擊比快取晚到時走熱啟動的路；layout hydrate 之前不開分頁；router remount 後不重播、之後的點擊照常。見證：上游的等待規則在 live 目錄之前顯示 A（跨工作區是 C），上游的 router remount 後把人拉回 B，沒帶 ID 的點擊回到記住的工作區（iOS 的 ID 不在 `userInfo["body"]` 時就是這樣）。recovery（7 個）：快取有、live 目錄沒有的工作區（同一個、跨工作區）在 live 目錄到之前就要 recovery、到了之後 inspect；live 目錄有它時放掉，之後再封存也不要；主機連不上時一直要但不 inspect；live 目錄之後的點擊不記住。見證：上游的等待規則在同樣情況也 inspect。
  - `navigation/woowtech-cold-start-tap.test-support.ts`：延伸 T1 S3 的 harness，加上根 index 和主機 index 的啟動還原、比 live 早到的目錄快取（live snapshot 取代快取，跟 `WorkspaceReplica.commitSnapshot` 一樣）、路由的 recovery 要求（真的 latch 函式）、真的 `createWorkspaceLayoutStore`（持久化、hydrate、`reconcileTabs`），以及真的 `subscribeToNotificationTaps`。等待規則用真的 `isAgentOpenIntentWaitingForWorkspace`；T1 S3 的 harness 也改用它，不再轉寫路由那一行。
  - `navigation/woowtech-notification-response.test.ts`（13 個）：啟動的點擊在掛載的那次 commit 之後才送、交出前卸載就留給下一次掛載、只送一次、listener 再送一次不重複、處理後清掉原生那份、remount 不重播（F-Droid stub 清不掉也不重播）、之後的點擊照常、取消訂閱、沒有 data；identifier 相同的不同送達：同一個 agent 的新通知、B→C→B、remount 後同一個 agent 的新通知都照常開。
  - 守門：`woowtech/workspace-open-intent.test.mjs` 多一個，看 `isOpenIntentWaitingForWorkspace` 是 `isAgentOpenIntentWaitingForWorkspace({ openIntent, workspaceExists })`、`workspaceExists` 來自 `useWorkspaceExists`，`hasHydratedWorkspaces` 只出現在 latch 的兩個函式和 effect 的依賴；另一個看 latch 在消費意圖的 effect 裡設、`WorkspaceDeck` 收到 `{isAgentOpenIntent || isRecoveryLatchHeld}`。新的 `woowtech/notification-taps.test.mjs`：`PushNotificationRouter` 的 effect 回傳 `subscribeToNotificationTaps(Notifications, openNotification)`，自己不讀 `getLastNotificationResponseAsync`、不加 listener；F-Droid stub 有那三個函式。把 `index.tsx` 或 `_layout.tsx` 改回上游時，紅的是守門。
  - 紅綠與突變：修之前，新的 vitest 檔載入失敗（還沒有 fork 的函式和模組），三個新守門紅、舊的那個綠；同樣的斷言換成上游的等待規則和 router 時 9/14 紅，畫面是 `wks_w/agent-a`、`wks_w2/agent-c`。修後 vitest 33/33、守門 4/4。六個突變都 exit 1：規則一律等、規則從不等、不清原生那份、每次訂閱各自去重、路由改回上游那行、router 自己讀 `getLastNotificationResponseAsync`。`b1628889`（啟動點擊的時機）之後 vitest 34/34：改回在 effect 裡直接交出時 2 個紅，拿掉卸載的檢查時 1 個紅。harness 的兩種 router 都在下一個 microtask 交出啟動的點擊（上游原本就是），harness 的 container 一直是 ready，所以重現不了下面這個退步，要靠模擬器。
- 審查找到的兩個問題（2026-10-01 修，第二個 commit）：
  - 去重只看 identifier：iOS 上同一個 agent 的通知 identifier 都是 agent ID（`apns-collapse-id`），點過一次之後，同一個 agent 的新通知整個行程都不開，B→C→B 的第三下也不開（上游只漏連續兩次同一個）。改成 identifier 加 date。Android 的 identifier 是 FCM message ID（relay 把 tag 放在 `android.notification`，不在 data），本來就不撞。
  - 提早消費意圖拿掉了上游 #2002 的封存 recovery：快取還列著、live 目錄已經沒有的工作區，`open` 清掉後 `recoveryRequested` 變 false，live 目錄到了只顯示「Workspace unavailable」。所有 `?open=agent` 的入口都會碰到（通知、網頁 deep link、重新整理後的 History），例如 e2e `worktree-restore.spec.ts` 封存後立刻帶 `?open=agent:` 重新載入、刪除還沒寫進 IndexedDB 時。原本寫「熱啟動點通知本來就這樣」不對：live 目錄之後的熱啟動點擊找不到封存的工作區，會延後成 `?open`、等、然後 recovery。改成上面的 latch。
  - 突變：去重改回只看 identifier 時新的 vitest 3 個紅；latch 永遠不設時 3 個紅（兩個封存案例和主機連不上那個）；`WorkspaceDeck` 改回 `{isAgentOpenIntent}`、或等待加回 `!hasHydratedWorkspaces` 時守門紅。
- 還沒處理的：
  - live 目錄之前的熱啟動點擊（例如重連時 store 還留著已封存的工作區）：`navigateToWorkspace` 直接開分頁，不帶 `?open`，所以不要 recovery。這是上游的行為，跟這次的修改無關。
  - Android 從「最近使用」重開被系統殺掉的行程：新行程從啟動 intent 的 extras 重建那次點擊（`ExpoNotificationLifecycleListener`），行程內的去重擋不到，會再開一次那個 agent。要擋得跨行程記住 identifier。
  - 上游 `navigation/workspace-route-navigation.ts`：bridge 註冊時只看 `isReady()` 就 flush 掛著的意圖。同一次 commit 裡比 bridge 先掛的意圖會被吃掉（上面的退步）。上游自己沒有在這個時間點導頁的地方，所以沒改它；在掛載的 effect 裡導頁的新程式要晚一個 microtask。
- Android 模擬器驗收（2026-10-03，release-dev APK：JS 內嵌、沒有 dev launcher；測試 daemon 只有 mock agent、推播擋掉）：
  - 做法：先在 App 裡開記住的 agent，`am force-stop`，再冷啟動。點通知用 FCM 點擊會送的同一個 intent（MAIN／LAUNCHER 到 `.MainActivity`，relay 的 data 當 string extras，`google.sent_time` 是 long）；deep link 用 `woowtech-smart:///h/<srv>/workspace/<wks>?open=agent:<id>`。30 秒內一直讀標題。工作區 W1 有 A、B，W2 有 C、D。
  - main：同一個工作區，點通知和 deep link 各 3 次都是先 A 再 B；跨工作區先 D（W2 記住的）再 C，點通知 1/3、deep link 2/3；點之前讓主機連不上，點通知 3/3 一直停在 A。
  - 修正版第一版（`32fda709`）：deep link 3/3 直接 B；點通知 3/3 停在 A，30 秒內都沒到 B，比 main 還差。
  - 原因（logcat 追蹤，只在本機的除錯分支）：`subscribeToNotificationTaps` 在 router 的 effect 裡直接交出啟動的點擊，`navigateToWorkspace` 掛起 `?open=agent:B` 的意圖時 `WorkspaceRouteNavigationBridge` 還沒註冊。bridge 在同一次 commit 稍後註冊、當場 flush，這時 `isReady()` 已經是 true，但根 stack 還沒進 container 的 state（root state 只有 `__root`，沒有巢狀的 state）。expo-router 據此排了一個對 `__root` 的 `POP_TO`，React Navigation 有處理（不是 noop），根 stack 卻照樣從 `index` 開始，`?open` 從沒出現在導覽 state 裡；接著啟動還原把人帶到記住的工作區，顯示 A。上游用 `.then` 晚一個 microtask，那時整個 commit 的 effect 都跑完了，所以沒事。同一個除錯 APK 改回在 effect 裡交出就重現，在 microtask 交出就直接開到 B。
  - 修正版（`b1628889`）：同一個工作區點通知 3/3、deep link 3/3 直接 B；跨工作區點通知 3/3 直接 C；主機連不上時點通知 3/3 直接 B、跨工作區 3/3 直接 C。都沒有先出現記住的 agent。跨工作區 deep link 8 次都開到 C，第 1 次在 C 之前讀到約 3 秒的 A（W1 記住的 agent），之後 7 次（其中 5 次每次換標題都截圖）沒再出現；帶追蹤的除錯 APK 另跑 3 次，導覽都直接到 W2。那一次的原因沒查到。
  - 還要實機：iPad 和 POCO 照「接下來」的 RC-I-21c 那條做（真的 FCM／APNs 點擊、iOS 啟動點擊的送達時機、Reload、重複通知、封存工作區）。
- 合併上游：上游改成快取到了就消費 agent 意圖，或自己清掉最後一次點擊時，先確認新測試仍綠，再拿掉 fork 的函式、模組和守門。

#### Mac：App 結束後從通知中心點通知，開到那個 agent（D2a）

- owner 2026-10-02 決定 Mac 和 Windows 都要開到那個 agent（D2 選 a）；2026-10-05 決定 Mac 不等 Windows 分支，自己先做。
- macOS 在 App 結束後點通知中心的舊通知時，重新啟動 App，把那則通知的 identifier 放在 Electron `ready` 事件的 launchInfo。`features/notifications.ts` 在 macOS 建 agent 通知時給 `id`：`woowtech-agent:<uuid>:<agent 連結>`（`features/woowtech-notification-launch.ts`，uuid 讓同一個 agent 的兩則通知不互相取代）；`main.ts` 在 `app.whenReady()` 之前掛 `app.once("ready")`，讀回 agent，交給第一個視窗開啟（跟 argv 的 agent 連結同一條路）。沒有 agent 的通知（terminal）照舊只打開 App。
- Windows 不用這個 id：agent 通知是協定 toast，自己帶 agent 連結（第 31 節）。這些函式只在這個檔；Windows 分支原本在 `features/woowtech-launch-links.ts` 的同一份，10/5 合併 main 時拿掉了。
- 接點：`notifications.ts`（import 和 `id`，+11 行）、`main.ts`（import 和 ready listener，+12 行）。測試 `woowtech-notification-launch.test.ts`，守門 `woowtech/desktop-notification-launch.test.mjs`。
- 要實機：簽章的打包版，App 結束後從通知中心點舊的 agent 通知，要直接開到那個 agent；點 terminal 通知只打開 App。

#### 桌面通知的回饋

- Electron 的通知支援不代表系統已授權；設定頁顯示尚未確認，仍可按「傳送測試通知」。不拿瀏覽器的授權值冒充原生通知授權。
- 桌面測試通知分三種結果：原生 `show` 顯示「通知已顯示」；`failed` 或同步錯誤顯示「通知顯示失敗」；5 秒內沒有結果顯示「無法確認通知是否顯示」。`show` 不代表使用者一定看到橫幅。後兩者的說明不重複標題，直接引導到「系統設定 → 通知」，並說明未簽章測試版可能無法顯示；這不表示已證明所有 ad-hoc 版本都會失敗。
- 生命週期放在 `packages/desktop/src/features/woowtech-notification-delivery.ts`；上游接點是 `features/notifications.ts`。一般通知逾時只結束等待，不關通知、不清引用；之後點擊仍導頁，關閉、點擊、失敗時才清引用。晚到的 show 不改已回報的未確認結果。只允許靜音註冊 probe 逾時關閉，它仍是 best effort，不當成授權證據。
- 三態只新增桌面內部 `sendNotificationWithResult` bridge／IPC，接點另有 `preload.ts` 與 App `desktop/host.ts`；沒有修改網路 protocol。App 與 Electron 各自宣告三態 union，由守門核對一致，不跨套件引用 sibling `src`。一般 `sendOsNotification` 與既有 `sendNotification` IPC 仍回布林，僅 show 為 true。舊 bridge 仍能傳送測試，但舊布林不能證明是否收到 show，畫面一律回報未確認；不以重送來猜測結果。相容接點帶 `COMPAT(notificationDeliveryResult)` 標記。
- Renderer 接點是 `desktop-permissions.ts`、`use-desktop-permissions.ts`、`desktop-notifications-section.tsx`；測試狀態放 fork helper，文案放 `i18n/woowtech-copy.ts`，繁中以外先沿用英文。合併上游後跑 `node --test woowtech/desktop-notifications.test.mjs`，再跑同名 fork helper 與 permission 的定向 Vitest。沒有變更手機推播。
- Agent 通知標題由 renderer 依 reason 與當下 App 語言翻譯：繁中 finished「工作完成了」、permission「需要你的授權」、attention「需要你的注意」；其他語言（含簡中）沿用上游英文。`utils/woowtech-agent-notification.ts` 只改 title，不比較或翻譯 body，保留 daemon 預覽與導頁 data。`contexts/session-context.tsx` 是上游接點，保留聚焦抑制、去重與 error 不送出的行為；翻譯函式存入 ref 並在 render 同步更新，通知 callback 只依賴 `serverId`，避免切換語言使 `observeEvents` 拆掉再訂閱；送出時仍讀最新翻譯。
- 通知圖示：上游從 `dist/features` 找 `../assets`，指到從來不會產生的 `dist/assets`，所以圖示一直是空的（macOS 仍用 App 圖示，Windows 與 Linux 橫幅沒有圖示）。改由 `features/woowtech-notification-icon.ts` 決定：打包版讀 resources 的 `icon.png`，開發版讀 `packages/desktop/assets`。`electron-builder.yml` 原本只有 mac 複製 `icon.png`，現在 linux 與 win 也複製；main.ts 打包版的視窗圖示本來就找這個檔，因此 Linux 視窗，以及 Windows 打包版（之前 `icon.ico`、`icon.png` 都沒有出貨）的視窗也會有圖示。macOS 不給通知圖示（`notificationIconCandidates` 對 darwin 回空清單）：橫幅本來就顯示 App 圖示，Electron 在 macOS 會把另外給的圖示畫成右側的內容圖片，等於多出第二個圖示，所以 macOS 維持修正前的外觀。
- 沒有視窗時點通知：macOS 關掉所有視窗後 App 仍在，上游點擊只送給既有視窗，所以沒反應。`features/woowtech-notification-click.ts` 先找發出通知的視窗，再找任何視窗；都沒有時呼叫 `desktopWindowOwner.restoreWhenActivated()` 重開主視窗。目標先排隊，等該視窗 renderer 的 `PushNotificationRouter` 訂閱點擊後，以 `woowtech:notification:takePendingClick` 取走，再走原本的 `openNotification`（agent 或 `buildNotificationRoute`）。視窗重新載入時回到未就緒，關閉時丟棄。macOS 的 activate 與點擊可能同時要求視窗，所以 `restoreWhenActivated` 共用同一次開窗。上游接點：`notifications.ts`、`main.ts`、`preload.ts`、`window/desktop-window-owner.ts`、App 的 `desktop/host.ts` 與 `app/_layout.tsx`（取件放 `utils/woowtech-notification-click.ts`）。
- App 結束後從通知中心點舊通知（冷啟動）：macOS 從 `ready` 的 `launchInfo` 讀回通知 id，Windows 用協定 toast，都開到那個 agent（第 31 節）。App 開著時點上一次執行留下的舊通知，macOS 仍只把 App 帶到前面。
- Windows：`features/woowtech-app-user-model-id.ts` 在 `app.setName` 後、whenReady 前呼叫 `app.setAppUserModelId` 和 `app.setToastActivatorCLSID`。打包版用 `io.woowtech.smart.desktop`（與 `electron-builder.yml` 的 appId 一致，NSIS 捷徑用的就是它，守門核對），未打包用 `io.woowtech.smart.desktop.dev`（第 31 節）；macOS 與 Linux 不做事。
- 合併上游後跑 `node --test woowtech/desktop-notifications.test.mjs woowtech/windows-desktop.test.mjs`，以及 desktop 的 `woowtech-notification-{icon,click,delivery}.test.ts`、`woowtech-app-user-model-id.test.ts`、`window/desktop-window-owner.test.ts`、第 31 節列的測試與 App 的 `utils/woowtech-notification-click.test.ts`。
- 正式簽章產物仍須另驗首次授權、拒絕、通知中心／橫幅及點擊；單元測試不能證明 macOS 實際顯示。圖示、關窗後點擊與 Windows AppUserModelID 也只有單元測試與守門，實機驗證待做：macOS 要簽章的打包版；Windows 與 Linux 的圖示和點擊要各自的打包版與機器。

### 17. daemon 自己的訊息用 woowtech smart

- 原因：daemon 寫給人看、或會離開電腦的文字仍叫 Paseo：請舊版 App 更新的提示、「Another Paseo daemon is already running」、App 和 CLI 顯示的 worktree 錯誤、使用者寄給我們的診斷報告，以及本地語音 worker 的行程名。
- 產品名寫在 `packages/protocol/src/brand-name.ts`（`PRODUCT_NAME`），這些訊息都讀它。改了這個檔案，要重建 protocol 和 server 的 dist。行程名照第 5 節寫字面值，守門直接讀。
- 改了的（server 共 19 行）：
  - PR fallback 內文目前留空，不加產品署名，見第 20 節；這行不算在 19 行裡。
  - App 和 CLI 顯示的：
    - 舊版 App 打開子 agent 對話時的「Please upgrade the woowtech smart app…」，以及 fork 來的 PR 在等核准時給舊版 App 的「Update woowtech smart to review and run setup.」（`session.ts`）。
    - 「Another woowtech smart daemon is already running」（`pid-lock.ts`）。
    - worktree 錯誤（`worktree/commands.ts`、`agent/create-agent/create.ts`、`agent/create-agent-lifecycle-dispatch.ts`、`utils/worktree.ts`、`utils/worktree-metadata.ts`）。兩句「not a Paseo-owned worktree」和「non-Paseo worktree」改寫成「not managed by woowtech smart」：產品名中間有空白，接連字號讀起來不順。
  - 診斷報告的標題「woowtech smart diagnostics」（`session/daemon/diagnostics.ts`、`daemon-session.ts`）。欄位「Paseo home」改成「Daemon data folder」，跟 `onboard` 一樣避開 smart home（第 12 節）。
  - 本地語音 worker 的行程名 `woowtech smart Voice`，以及它當掉時的提示（`speech/providers/local/`）。
- 保留上游原文的（48 行），各有理由：
  - 外掛 API（4 行）：API 就叫 Paseo（`usePaseo()`、`{ paseo }`），外掛寫的是 Paseo 的版本號，遷移指南在 paseo.sh（第 10、12 節）。
  - 只有 agent 看的工具說明和工具結果（30 行，`agent/tools/paseo-tools.ts`、`browser-tools/tools.ts`）：agent 透過名叫 `paseo` 的 MCP server 用這些工具，上游的工具名稱轉換靠這個名字（第 12 節）。
  - 寫給 agent 的提示（6 行）：語音模式的指示（`voice-config.ts`；語音模式要本地語音，我們不出貨），以及 fork 出來的 agent 收到的對話紀錄、review 留言的開頭。App 把後兩者顯示成附件，不顯示內文。
  - daemon 和 provider 自己的外掛或擴充之間的訊息（7 行）：OpenCode 橋接、Pi 的內部指令、OMP 的 host tool。錯誤只會到 agent 那裡。
  - daemon.log 的一行記錄。
  - Hub：server 裡 Hub 的程式沒有提到 Paseo。
- `session.ts` 是熱檔（上游 90 天改了 82 次），只動了兩句和一行 import。
- 測試：
  - `woowtech/names.test.mjs` 掃描 server 出貨的原始碼：上面保留的幾類以外，不准出現 Paseo。上游改回、或新增一句提到 Paseo 的文字時會失敗。這時看那句是誰在讀：人看得到的改用 `PRODUCT_NAME`，只給 agent 或外掛的，在守門的清單加一條並寫理由。同一個檔案也檢查三個行程名（第 5 節）。
  - 上游測試改了預期值：`pid-lock.test.ts`（5 處）、`wire-compat.test.ts`（2 處）、`selective-timeline-delivery.e2e.test.ts`。合併時衝突的話，照上游改完再把產品名換成我們的。`session/checkout/git-metadata-generator.test.ts` 和 `session.test.ts` 的 PR fallback 內文期待值是空字串，屬第 20 節。
  - protocol 的 `messages.test.ts` 和 `messages.wire-compat.test.ts` 用「Paseo diagnostics」「Update Paseo…」當範例資料，不是在檢查 daemon 的輸出，沒改。

### 18. GitHub Actions：只跑 Ubuntu 上的 CI 測試

本機功能對齊網頁版時，另外手動執行 `settings-desktop-verify.yml` 與 `settings-android-emulator.yml`。兩者以同一個 commit 分別套用 woowtech／Apporo 品牌，在隔離 runner 建置並操作 macOS、Windows、iOS Simulator、Android Emulator。只有 `workflow_dispatch`／`workflow_call`，權限唯讀，不帶簽章或部署憑證、不發佈。桌面驗證使用真正 Electron，手機驗證使用內嵌 bundle 的 Release 組態與 development app ID；APK 只有模擬器的 x86_64，不能當手機發行包。畫面、日誌及測試結果保存在帶有品牌、平台、commit 的 Actions artifact。一般 CI 的 Ubuntu 設定照舊。

2026-11-27 的本機對齊分支以網頁 PR #20 的 `45b736705` 起始，並合併至 `77f18127a`（Paseo 0.17.5）。這是候選版本的對齊，不表示已安裝的正式 App 或正式網站已更新。網頁修正與原生驗證的對應如下；「共用」只表示原始碼已包含，不能代替裝置測試結果。

| 網頁更新                                        | 共用修正           | 原生驗證／本機補強                                                                                                                  |
| ----------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| 快捷鍵錄製不誤觸設定關閉或主機動作              | `2b012f9f9`        | Electron 額外抑制錄製視窗的原生選單快捷鍵；以主行程輸入驗證重新整理、開新視窗、縮小與取消後恢復。手機無實體鍵盤時不顯示快捷鍵設定。 |
| 設定儲存收到相同 revision 後仍可繼續儲存        | `a61efefca`        | 共用外掛狀態修正；桌面及手機另驗 Terminal 設定重開保存，這不等同已測過手機外掛同步競速。                                            |
| Metadata 快速切換以最後選擇為準                 | `9a5167a64`        | 共用設定頁修正；原生裝置上的快速連點仍須另驗。                                                                                      |
| 取消語音啟動後可以立即重試                      | `872a0492c`        | 共用 dictation sender；真實麥克風、權限與背景恢復仍須實機驗。                                                                       |
| Reset 還原文字、取消指令編輯不留下草稿          | `07f6d4666`        | 共用輸入元件與專案設定頁；裝置鍵盤與輸入法仍須另驗。                                                                                |
| 排程在背景狀態變動後更新可見清單                | `67fc6574a`        | 共用 schedules hook；手機背景／前景切換仍須另驗。                                                                                   |
| 內建外掛設定與命令入口恢復                      | `64704fb0d`        | 桌面驗外掛及工作區；手機直連隔離主機後驗 Devices 與外掛入口。                                                                       |
| Sidebar、Chat、Terminal、Files 設定與主機管理頁 | 共用 0.17.5 基線   | 桌面輪巡 27 個設定目的地、檢查捲動與記憶體；手機檢查四個設定頁、重開保存及連線後頁面。                                              |
| woowtech／Apporo 品牌隔離                       | 品牌設定與共用來源 | 兩品牌分別建置；Windows 品牌工具和桌面 Metro 啟動器改由 Node 啟動專案內 CLI。                                                       |
| Tasks 目前欄位的無障礙選取狀態                  | `a7bfd65a3`        | 網頁補上 `aria-selected`；原生既有 `accessibilityState.selected` 保留。                                                             |
| 後設資料生成說明依連線主機政策區分              | `e5ecfdf5b`        | 共用中英文文案同步；完整 Smart 主機仍停用，其他相容主機可能呼叫模型。候選包須核對包含本提交。                                       |
| 更新紀錄與第三方授權的展開狀態                  | `77f18127a`        | 補上網頁 `aria-expanded`；原生既有 `accessibilityState.expanded` 保留。33a91390d 的八組原生驗證先於此合併，兩者來源須分開記錄。     |

平台能力差異也要分開判讀：內建 Browser 設定僅桌面可用，Editor 設定依 web renderer 能力顯示，Shortcuts 需要實體鍵盤，手機 Chat 頁不顯示網頁的聊天大綱開關。本輪保留共用來源的這些條件，沒有把缺少相應能力的設定強行顯示在手機上。

iOS 實測另外發現共用 `FormTextInput` 的外層 Pressable 會把輸入欄位合併成單一無障礙元素，遮住內層的識別、數值與編輯操作；Android 的同一流程沒有這個現象。`33a91390d` 把只負責外觀狀態的外層設為 `accessible={false}`，讓真正的輸入元件提供無障礙介面。手機驗證仍以欄位識別操作、修改數值並重開確認保存；修正後須重新建置，不能沿用修正前的候選包當作通過證據。

macOS 主題測試的小型視窗以最小化取得背景狀態，避免 accessory 視窗 `hide()` 後仍回報 visible 的平台差異；真正 App 的 BrowserWindow 隱藏、零影格、截圖像素與恢復動畫仍另行驗證。未簽章的 macOS artifact 不保證可直接啟動；本機補驗曾在獨立副本上使用臨時 ad hoc 簽章，這不代表完成 Developer ID 簽章、公證或正式發佈。

手機若只修改驗證腳本、產品程式沒有變更，可傳 `android_apk_run_id=<前一輪 run ID>` 或 `ios_app_run_id=<前一輪 run ID>`，下載同一個 repo、指定品牌及該 run commit 命名的 APK／simulator app 重驗，省去重編譯。證據另存候選包的來源與 run；`result.json` 的 `source` 是候選包 commit，`testSource`／`hostSource` 是本輪測試與主機的 commit。這種重驗不等同重新編譯本輪 commit，產品程式有變更時應留空該欄重新建置。編譯前先執行 runner 的 `--check`，確認 Node／tsx 能載入隔離主機 fixture。

重驗時先確認待驗分支已推送，再以 `gh workflow run -R WOOWTECH/woowtech-smart settings-desktop-verify.yml --ref <branch> -f platform=all -f brand=all` 與 `gh workflow run -R WOOWTECH/woowtech-smart settings-android-emulator.yml --ref <branch> -f platform=all -f brand=all` 啟動。單平台可選 `macos`／`windows` 或 `ios`／`android`，單品牌可選 `woowtech`／`apporo`。核對 run 的 commit 與 artifact 內的來源，再看每個 matrix job 的結果；編譯成功、可下載 APK 或 simulator app 都不代表操作驗證通過。桌面候選包只在打包後 smoke 通過才上傳；手機編譯成功即保留包供診斷，須另看 Maestro 結果。相機實掃、真正 relay／推播、舊版資料升級、正式簽章和商店安裝仍是獨立驗收項目。

2026-11-29 owner 同意（手機線，選項 A）：實機開發版 `native-android-arm64-dev.yml` 加 `firebase` 選項，從 repo secrets 拿 debug 版 Firebase 設定（`WOOWTECH_FIREBASE_ANDROID_DEBUG`、`WOOWTECH_FIREBASE_IOS_DEBUG`，內容是 `packages/app/.secrets/` 兩個 debug 檔的 base64，只含 io.woowtech.smart.debug），建出收得到真推播的 App；Apporo 的檔還沒放，選 apporo 會直接失敗。repo 是公開的，任何登入 GitHub 的人都能下載 artifact，所以這種 App 只上傳用 `woowtech/keys/device-build-recipient.crt` 加密的檔（CMS、RSA-OAEP＋AES-256），私鑰只在 woowtechmacbook 的 `~/.local/share/woowtech-smart/keys/`。解開：`openssl cms -decrypt -binary -inform DER -in <檔>.cms -inkey <私鑰> -out <檔>`（OpenSSL 3）。這是 `workflows.test.mjs` 手動驗證不讀 secrets 的唯一例外，守門要求讀 secrets 的步驟只在 `inputs.firebase` 時跑、加密後才上傳、只上傳 `.cms` 和收據。換測試的 Mac 就重產金鑰、換掉這個憑證。

2026-11-14 owner 授權 Pi Agent 共用 eSigner 簽章：新增 `pi-agent-signing.yml`，只有 `workflow_call`，由 Desktop Release 的手動 `platform=pi-agent`、`publish=false` 呼叫。它不會因 push／PR 自動簽章，不發佈 release；使用方式見 `docs/release.md` 的 Pi Agent Windows signing。一般 CI 的 Ubuntu 限制照舊。

- owner 的決定：只跑 CI 的測試，只用 Ubuntu；Windows 不在 v1；不部署、不發佈。Playwright 的瀏覽器測試只在有人手動觸發並勾選時跑（它有已知的失敗，K-54）。
- 計費：owner 2026-10-08 把 repo 改成公開，標準 runner 不再計分鐘，Linux runner 也和上游一樣是 4 核心、16 GB。在那之前 repo 是私有的，GitHub Free 每月 2,000 分鐘、2 核心 7 GB 的 runner，CI 因此改成每週跑一次，10/8 當天額度用完、CI 跑不了；現在改回上游的 push main 就跑。下面為 2 核心 runner 加的設定（每個 app 測試一分鐘、Metro 4 GB）留著，在 4 核心上也沒壞處。
- 上游的 11 個 workflow 只開 `ci.yml`。其他 10 個留在 repo 裡，合併上游時才不會衝突，在 GitHub 上停用：

| 檔案                      | 做什麼                                                                                                                     | 觸發                                                                                                                                      | 需要的 secret 和外部服務                                        | 不停用的話，在我們的 repo 會怎樣                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`（開著）          | 格式、lint、typecheck、各套件的測試                                                                                        | 上游：push main、PR、merge queue、手動                                                                                                    | 三把模型 API key，CI 跑的測試用不到（見下面）                   | 上游的設定每次 push main 都跑完整一輪，含 Playwright 和兩個 Windows job，約 415 分鐘，一個工作天就用完當月額度                                                                                |
| `android-apk-release.yml` | 在 EAS 建 APK，上傳到 GitHub Release                                                                                       | 推 `v*`、`android-v*` tag；手動                                                                                                           | `EXPO_TOKEN`、可寫的 `GITHUB_TOKEN`                             | 先在我們的 repo 建「Paseo v…」草稿 release，再因為沒有 `EXPO_TOKEN` 在 EAS 失敗。`app.config.js` 裡仍是上游的 Expo 專案                                                                       |
| `deploy-app.yml`          | 跑 `deploy:web`，現在會呼叫 `woowtech/scripts/deploy-web.sh`（要 owner 在 Mac 上登入 wrangler，第 27 節），GitHub 上仍停用 | 推 `v*`（beta 除外）、`app-v*` tag；手動                                                                                                  | `CLOUDFLARE_API_TOKEN`，帳號 ID 寫死成上游的                    | `deploy-web.sh` 不用 token，CI 上也沒有 owner 的登入，所以在建置前就停下（代碼 2 或 4）                                                                                                       |
| `deploy-relay.yml`        | 用上游的 `wrangler.toml` 部署 relay                                                                                        | 只有手動                                                                                                                                  | `CLOUDFLARE_API_TOKEN`，上游的帳號和 relay.paseo.sh             | 沒人按就不跑；按了會因為沒有上游帳號的權限而失敗。我們的 relay 照第 11 節手動部署                                                                                                             |
| `deploy-website.yml`      | 把 paseo.sh 官網（`packages/website`）部署到 Cloudflare Workers                                                            | push main 且改到 `CHANGELOG.md`、`public-docs/`、`packages/website/`、`package.json`、`package-lock.json`、`patches/`；release 發佈；手動 | `CLOUDFLARE_API_TOKEN`，上游的帳號和 paseo.sh                   | 改到 `package-lock.json` 就跑，每次在部署那步失敗                                                                                                                                             |
| `desktop-release.yml`     | 建 macOS（arm64、x64）、Linux、Windows 桌面版，上傳到 GitHub Release，全部成功就發佈                                       | 推 `v*`、`desktop-v*` 等 tag；手動                                                                                                        | Apple 的簽章憑證和帳號（`APPLE_*`）、可寫的 `GITHUB_TOKEN`      | 推一個 `v*` tag，光兩個 macOS job（10 倍）就可能用掉幾百分鐘；沒有憑證也照樣建出沒簽章的安裝檔，放進我們 repo 的「Paseo v…」release。桌面版看的是 `woowtech-smart-releases`，已安裝的不會拿到 |
| `desktop-rollout.yml`     | 改已發佈 release 的分批更新時數                                                                                            | 只有手動                                                                                                                                  | 可寫的 `GITHUB_TOKEN`                                           | 沒人按就不跑                                                                                                                                                                                  |
| `docker.yml`              | 用 QEMU 建 amd64、arm64 兩種 daemon 映像，tag 時推到 GHCR                                                                  | PR（改到大部分套件）、push main、推 `v*` tag；手動                                                                                        | 可寫 packages 的 `GITHUB_TOKEN`                                 | 每次 push main 都建兩種架構的映像（arm64 是模擬的，很慢）；推 `v*` tag 會把映像發佈到 `ghcr.io/woowtech/paseo`                                                                                |
| `nix-update-hash.yml`     | 更新 Nix 的相依 hash，commit 並 push 回 main                                                                               | push main 且改到 `package-lock.json`、`packages/server/`、`packages/cli/` 等                                                              | 上游 bot app 的 `PASEO_BOT_APP_ID`、`PASEO_BOT_APP_PRIVATE_KEY` | 第一步就因為沒有 secret 失敗，幾乎每次 push 都多一個紅叉                                                                                                                                      |
| `nix.yml`                 | 在 Linux 用 Nix 建 daemon 並試跑，在 macOS 建桌面版                                                                        | PR（改到大部分套件）                                                                                                                      | 無                                                              | 每個 PR 都跑一個 macOS job（10 倍）；Nix 的桌面版找 `Paseo.app`（`nix/desktop-package.nix`），我們的是 `woowtech smart.app`，會失敗                                                           |
| `release-notes-sync.yml`  | 用 `CHANGELOG.md` 更新 GitHub Release 的內文                                                                               | 推 `v*` tag；push main 且改到 `CHANGELOG.md`；手動                                                                                        | 可寫的 `GITHUB_TOKEN`                                           | 推 `v*` tag 會在我們的 repo 建草稿 release，內文是上游的更新紀錄                                                                                                                              |

`ci.yml` 跟上游不同的地方：

- 觸發：和上游一樣（push main、PR、merge queue、手動）。個人帳號的 repo 沒有 merge queue，那個觸發不會發生，留著是因為上游的 `scripts/ci-workflow.test.mjs` 檢查它。
- Playwright：4 個分片只在手動觸發、勾了 `run_playwright`（Run workflow 裡的「Also run the Playwright browser tests (4 long shards)」）時跑。每個分片的 `if` 最前面加 `github.event_name == 'workflow_dispatch' && inputs.run_playwright && `，push、PR、merge queue 和沒勾的手動執行都顯示為略過。run 2 的 4 個分片各跑 26～44 分鐘，合計約 150 計費分鐘。沒有 job 依賴這 4 個分片；GitHub 把被 `if` 略過的 job 算成成功，當 required check 也不會擋合併。沒有刪掉，因為上游的 `ci-workflow.test.mjs` 要求它們存在。
- Windows：兩個 Windows job 的 `if` 最前面加上 `vars.WOOWTECH_CI_WINDOWS == 'true' &&`。repo 沒設這個變數，兩個 job 顯示為略過，不佔 runner。沒有刪掉，因為上游的 `ci-workflow.test.mjs` 要求它們存在。要跑 Windows 時，在 Settings → Secrets and variables → Actions → Variables 新增 `WOOWTECH_CI_WINDOWS`，值是 `true`，並把下面 2 核心、7 GB 的設定也加到兩個 Windows job（私有 repo 的 Windows runner 也是 2 核心）。
- Ubuntu 的 job 都固定用 `ubuntu-24.04`（上游只有桌面版 job 固定，其他 15 個用 `ubuntu-latest`）。GitHub 從 2026-10-19 起把 `ubuntu-latest` 改指 Ubuntu 26；固定之後，什麼時候換 Ubuntu 由我們決定，不會在某次 push 時突然換掉。要換時一起改 16 個 `runs-on`，先在分支上手動跑一次。job 名稱 `server-tests (ubuntu-latest)`、`desktop-tests (ubuntu-latest)` 照上游不改：那是 status check 的名稱，上游的 `ci-workflow.test.mjs` 檢查它們。
- 桌面版的 RPM smoke 先用 `dpkg --remove` 移除前一步裝的 deb。我們的 deb 叫 `io.woowtech.smart.desktop`（electron-builder 取 `extraMetadata.name`，第 5 節），上游的叫 `paseo`。用上游的名字時 dpkg 只會警告、不會移除，deb 留下的檔案會補上 RPM 沒裝到的東西，smoke 就看不出 RPM 的問題。
- typecheck job 在「Build server stack」之後多一步「Check woowtech fork guards」（2026-09-29），跑：

  ```bash
  node --test --test-concurrency=1 --test-skip-pattern="^Traditional Chinese is regenerated from upstream's current Simplified Chinese$" woowtech/*.test.mjs
  ```

  - 放在 typecheck job：這個 job 已經跑過 `npm ci` 和 `npm run build:server`，守門跨套件的匯入讀各套件的 dist。沒有新增 job；觸發、排程、Playwright 的手動 gate、Windows 開關、runner、逾時和 concurrency 都沒動。
  - 只跳過一項：zh-TW 重新產生（`zh-tw.test.mjs` 第一項）。它要 OpenCC，OpenCC 裝在 `woowtech/tools`（自己的 package.json），`npm ci` 不裝。用完整名稱跳過，同一個檔的其他 5 項照跑；本機照第 7 節裝好 tools 就會跑到它。`cli-name.test.mjs` 的 Install CLI 那一項照原本的規則只在 macOS 跑。Node 22 會把名稱被跳過的測試整個濾掉，報告裡不會列成 skipped。
  - `--test-concurrency=1`：一次跑一個檔。2 核 runner 的預設本來就是 1（核心數減一），寫出來讓本機的結果跟 CI 一樣。
  - checkout 抓完整歷史（`fetch-depth: 0`，2026-09-30）：第 22 節的廠商圖示檢查用 `git show` 讀 `UPSTREAM_REF` 時的上游圖示檔，`actions/checkout` 預設只抓最新一個 commit。CI #10（run 36642688479）因此失敗：`fatal: invalid object name '130705c02^'`；本機的 clone 有完整歷史，所以沒發現。`woowtech/workflows.test.mjs` 檢查這個設定。
  - typecheck 看 `quality` 這組路徑（`.github/ci-paths.yml`）：PR 只改到 `.md`、`.svg` 這類檔案時它不跑，守門也跟著不跑；push main 和手動執行都會跑。
  - 守門：上游的 `scripts/ci-workflow.test.mjs` 多一項（在 `changes` job 的 Validate CI contracts 跑，不需要安裝）：typecheck 有這一步、指令完全一樣、在 build 之後、沒有 `if` 和 `continue-on-error`。拿掉這一步、加條件、改跳過的條件、縮小 glob 都會失敗。`woowtech/workflows.test.mjs` 另外檢查跳過的條件只對到 zh-TW 重新產生那一項。
  - 本機模擬（2026-09-29，這台 Mac，不是 Ubuntu）：Node 22.23.2、`CI=true`、全新的 HOME、PATH 沒有 `~/.local/bin`，`woowtech/tools/node_modules` 暫時移開（沒有 OpenCC）。先 `npm run build:server`，再跑 `changes` job 的三個契約檔（28 項全過）和這一步（132 項全過，36 秒）；被跳過的那一項單獨跑，因為沒有 OpenCC 而失敗，證明它不能在 CI 跑。macOS 會多跑 Install CLI 那一項。Ubuntu 2 核 runner 上的結果和時間見「驗證紀錄」的 F11 驗證輪（CI #9）。

- 2 核心、7 GB 的設定，前兩次執行後加的（見下面）。上游的 CI 在公開 repo 的 4 核心、16 GB runner 上跑，這些上限在那裡夠用；變數沒設時照上游：
  - Playwright 的 4 個分片和桌面版 job 設 `E2E_METRO_WARMUP_TIMEOUT_MS=600000`，網頁版冷打包最多等 10 分鐘。讀它的是 Playwright 的 globalSetup（`packages/app/e2e/support/global-setup.ts`，上游 120 秒，桌面版的 renderer E2E 也用它）、桌面版 lifecycle E2E 第一次開視窗（`packages/desktop/e2e/daemon-lifecycle-renderer.electron.mjs`，上游 90 秒），以及桌面版 browser E2E 第一次點 Settings 之前等 Settings 按鈕出現（`packages/desktop/e2e/browser-tabs.e2e.mjs`，上游只有點擊本身的 Playwright 預設 30 秒；變數沒設時不多等）。
  - 桌面版 job 的上限從 30 分鐘改成 60 分鐘。
  - app-tests 設 `PASEO_APP_TEST_HOOK_TIMEOUT_MS=120000`，`packages/app/vitest.config.ts` 讀它，unit 和 browser 兩個 project 的 hook 上限（vitest 預設 10 秒和 30 秒）都改成 2 分鐘。沒設時設定檔不給值，照 vitest 的預設；給 10 秒當預設值會把 browser 的 30 秒一起降成 10 秒。在命令列加 `--hookTimeout` 沒用：vitest 4.1.7 只把固定幾個命令列選項傳給 projects，`hookTimeout` 不在裡面。
  - app-tests 的指令加 `-- --testTimeout=60000`，兩個 project 每個 test 的上限（vitest 預設 5 秒和 15 秒）都改成 1 分鐘。`testTimeout` 在 vitest 傳給 projects 的那幾個選項裡，所以不用改上游的檔。旗標要放在 `--` 後面，放在前面會被 npm 自己拿走。
  - Playwright 的測試那一步設 `NODE_OPTIONS=--max-old-space-size=4096`。Node 預設的 heap 上限跟著機器的記憶體走：7 GB 的 runner 約 1.8 GB，上游 16 GB 的 runner 是 4 GB。這是上限不是預留，同一步的 Metro、Playwright 和兩個 daemon 各自用多少還是看需要；Metro、兩個 Chromium、兩個 daemon 連同系統估計 5～6 GB，在 7 GB 內。`global-setup.ts` 用這一步的環境起 Metro，所以 Metro 拿得到。桌面版 job 沒加：它的三個 E2E 各自起的 Metro 都只打包 App 一個入口，run 2 都撐過去了。
  - 桌面版 job 的「Build Linux desktop artifacts」這一步也設 `NODE_OPTIONS=--max-old-space-size=4096`（2026-09-29 起）。它跑 `npm run build:desktop`，裡面的 `expo export` 會打包整個網頁版 App；CI #8 在打包到 81% 時用完 Node 預設的 heap（約 1.8 GB）失敗。F11 和第三批上游讓 App 變大，#7 那時其實已經接近上限。本機打包一直都要 4096 MB，這次把 CI 對齊。守門 `woowtech/workflows.test.mjs` 會檢查這一步的設定。
  - cli-tests 設 `PASEO_CLI_TEST_CONCURRENCY=2`，CLI 的 e2e 一次跑 2 個檔（上游預設 4 個）。分片維持 3 個，job 名稱和上游的 `ci-workflow.test.mjs` 都不用改。
  - Metro 的快取不跨次保存（每週跑一次的那段期間決定的：GitHub 會刪掉 7 天沒用到的快取）。push main 又會跑之後，要不要保存再看執行時間。

secret 和外部服務：

- `ci.yml` 把 `CLAUDE_CODE_OAUTH_TOKEN`、`OPENAI_API_KEY`、`OPENROUTER_API_KEY` 交給 server 測試和 Playwright。CI 跑的是 server 的單元測試（排除 `*.e2e.test.ts`）和 6 個用假 agent 的整合測試，以及 Playwright 的 `browser` project（排除 `*.real.spec.ts`），都不讀這三把 key。
- repo 不要設這三個 secret，也不要設 Cloudflare、Expo、Apple 的 secret：停用的 workflow 被重新打開時會拿去用。
- CI 會連公開的服務：npm registry（安裝、`npm audit signatures`、全域安裝 claude-code、codex、opencode）、Playwright 和 Electron 的下載、Ubuntu 的套件庫，以及測試裡 Expo CLI、opencode 自己連的。不連上游的 relay、Hub 和網站：測試用的 daemon 預設關 relay 或指到本機，Hub 的測試用本機的假伺服器，relay 的 e2e 用 `wrangler dev --local`。CLI 的 e2e 有兩支會打開 relay（`03-daemon`、`17-onboard`），連的是我們的 relay.woowtech.io。

第一次執行（run 36115544173，2026-09-25 在 main `03824427e` 手動觸發）失敗。實際 18 分 50 秒，工作時間合計 1 小時 42 分 39 秒，每個 job 各自進位後約 110 計費分鐘。兩個 Windows job 照設計略過。修正在分支 `woowtech/ci-green`：

| job             | 時間     | 結果 | 原因                                                                                                      | 修正                                  |
| --------------- | -------- | ---- | --------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| changes         | 18s      | 過   |                                                                                                           |                                       |
| format          | 1m52s    | 失敗 | 兩個 fork 的 `.mjs` 沒照 oxfmt 排版                                                                       | 重新排版                              |
| lint            | 2m33s    | 失敗 | `woowtech/png.mjs` 的 `readPng` 複雜度 24、巢狀三元；fork 加的 `echo-client-info-acp-agent.mjs` 的 no-new | `readPng` 拆成小函式；連線存進變數    |
| typecheck       | 4m2s     | 過   |                                                                                                           |                                       |
| server-tests    | 11m0s    | 過   |                                                                                                           |                                       |
| desktop-tests   | 3m7s     | 失敗 | 12 個只在 Linux 跑的測試：launcher 9 個、CLI 安裝 3 個                                                    | 夾具改用我們的名字和 Linux 的安裝位置 |
| app-tests       | 6m11s    | 失敗 | `input-draft.live.test.tsx` 的 beforeAll 超過 10 秒                                                       | hook 上限 2 分鐘                      |
| sdk-tests       | 3m42s    | 過   |                                                                                                           |                                       |
| playwright 1～4 | 各 5～6m | 失敗 | globalSetup 等冷打包 120 秒，停在 91%，測試一個都沒跑                                                     | 等 10 分鐘                            |
| relay-tests     | 1m53s    | 過   |                                                                                                           |                                       |
| cli-tests 1/3   | 15m25s   | 失敗 | `03-daemon` Test 8：IPC 的狀態查詢每次都超過 1.5 秒                                                       | 一次跑 2 個檔                         |
| cli-tests 2/3   | 11m46s   | 過   |                                                                                                           |                                       |
| cli-tests 3/3   | 18m23s   | 失敗 | `25-daemon-restart-supervisor`：重啟後 20 秒內等不到新的 worker                                           | 一次跑 2 個檔                         |

- format、lint：CI 對整個 repo 跑 `npm run format:check` 和 `npm run lint`。這三個檔都是 `.mjs`，lefthook 的 format 和 lint 用的 glob 沒有 `mjs`，commit 時從沒檢查過（`lefthook run pre-commit --job lint --file woowtech/png.mjs` 顯示「no files for inspection」）。`lefthook.yml` 的兩個 glob 已加上 `mjs`（上游的檔，改兩行）：同一個指令現在會檢查這個檔，拿 main 版的 `png.mjs` 來跑，lint 和 format 都失敗，錯誤跟 run 1 相同。`.cjs` 還是不在 glob 裡（repo 只有上游的 3 個），改了要自己跑 `npm run format:files -- <檔案>` 和 `npm run lint -- <檔案>`。
  - 各 worktree 的 `lefthook.yml` 不同時（例如這個改動合進 main 之前），lefthook 每次發現設定跟上次不同，就重裝共用 `.git` 裡的 hook（輸出「sync hooks」），hook 會改成指向執行它的那份 lefthook。手動跑 lefthook 時加 `--no-auto-install`。commit 時 hook 自己呼叫的 `lefthook run` 也會重裝；這時用 hook 支援的 `LEFTHOOK_BIN` 指向一個替 `run` 加上 `--no-auto-install` 的包裝，format、lint、typecheck 照跑，共用的 hook 不動。
- Linux 的桌面版測試：產品碼一致，錯的是夾具。electron-builder 替我們的設定算出的 Linux 執行檔是 `woowtech smart`，after-pack、linux-sandbox 的啟動器、`bin/paseo` 和打包 smoke 都用這個名字，launcher 測試卻還建上游的 `Paseo`，after-pack 改名時 ENOENT。CLI 安裝在 Linux 找 `<安裝資料夾>/resources/bin/woowtech-smart`，測試只建了 macOS 的 `.app`。
- run 1 沒跑到的步驟裡另外修了兩處：
  - 桌面版的打包 smoke 檢查打包後 package.json 的 `desktopName` 是 `woowtech smart.desktop`，實際是上游的 `Paseo.desktop`。改在 `electron-builder.yml` 的 `extraMetadata` 設（第 5 節）。
  - 桌面版的 lifecycle E2E 是 job 裡第一個打包網頁版的步驟，視窗只等 90 秒；Playwright 的同一份冷打包在 120 秒時才到 91%。改成跟 Playwright 一樣讀 `E2E_METRO_WARMUP_TIMEOUT_MS`。
- CLI 的兩個測試：daemon 每次回狀態都會對裝好的 provider 各跑一次 `--version`（CI 裝了 claude、codex、opencode），一次跑 4 個檔時 2 核心忙不過來。

第二次執行（run 36151706446，2026-09-25 在 `woowtech/ci-green` 的 `b6d442a73` 手動觸發）失敗，實際 44 分 45 秒。run 1 的問題都沒再出現，剩下的是 2 核心、7 GB 撐不住的地方。修正在同一個分支：

| job                                                                    | 時間                   | 結果 | 原因                                                                                                                                                                                           | 修正             |
| ---------------------------------------------------------------------- | ---------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| changes、format、lint、typecheck、server-tests、sdk-tests、relay-tests | 沒記                   | 過   | server 5,686 個全過                                                                                                                                                                            |                  |
| cli-tests 1～3                                                         | 19m26s／18m16s／13m52s | 過   | 一次跑 2 個檔，run 1 的兩個計時失敗沒再出現                                                                                                                                                    |                  |
| desktop-tests                                                          | 19m53s                 | 失敗 | vitest 391 個全過（含 run 1 的 12 個 Linux 測試），lifecycle、renderer E2E 過；browser E2E 截隱藏視窗時拿到 retryable 的 `screenshot_no_frame`，沒有重試。後面的 Linux 打包和三個 smoke 沒跑到 | 重試到 90 秒     |
| app-tests                                                              | 7m9s                   | 失敗 | 5,326 個只剩 `unistyles-module-scope.test.ts:71` 超過 5 秒                                                                                                                                     | 每個 test 1 分鐘 |
| playwright 1/4                                                         | 44m19s                 | 失敗 | 151 過、4 失敗（重試也失敗）、1 略過                                                                                                                                                           | 待分類（見下面） |
| playwright 2/4                                                         | 38m46s                 | 失敗 | 153 過、1 失敗、1 flaky、8 略過                                                                                                                                                                | 待分類           |
| playwright 3/4                                                         | 25m59s                 | 過   |                                                                                                                                                                                                |                  |
| playwright 4/4                                                         | 43m6s                  | 失敗 | Metro 的 heap 用完，之後 135 個失敗（`net::ERR_CONNECTION_REFUSED`）                                                                                                                           | heap 4 GB        |

- Playwright 改成手動才跑：owner 的決定（見上面 `ci.yml` 的差異）。push main、PR 和 merge queue 不跑 Playwright；瀏覽器測試的問題要等有人手動勾選才看得到。
- Metro 的 heap：分片 4 的 `root-error-recovery.spec.ts` 要 Metro 另外打包 `e2e/support/recovery-app.tsx`。Metro 同時留著 App 和這個入口，碰到 Node 預設的 heap 上限（log：`[metro] FATAL ERROR: Reached heap limit ... JavaScript heap out of memory`），掛了以後後面的 test 都連不上。其他分片沒有這個 spec。
- app 的 test 上限：`unistyles-module-scope.test.ts` 用 TypeScript 解析 App 的每個原始檔，純 CPU，這台 Mac 1.4 秒。用 CI 的指令加一個檔案篩選實測：`--testTimeout=1` 讓它在 1ms 逾時，`--testTimeout=60000` 通過，旗標有傳到 project。
- browser E2E 的截圖：桌面版每次截圖最多等 5 秒讓分頁畫出一格，隱藏的視窗在 2 核心上沒趕上。腳本裡其他截圖本來就用 `callBrowserToolUntilReady` 重試，只有 `verifyHiddenBrowserScreenshots` 直接呼叫一次，因為它要回應裡的圖（structured 的結果不帶圖）。重試的迴圈抽成回傳整個回應的 `callToolUntilReady`，這個截圖也用它：retryable 就重試到腳本原本的 90 秒，其他錯誤照樣失敗（上游檔，+7／-5 行）。沒用 `E2E_METRO_WARMUP_TIMEOUT_MS`：那是給 Metro 冷打包的 10 分鐘，跟分頁畫不畫得出來無關。
- 待分類：Playwright 分片 1、2 的 5 個失敗都跟時間有關，要在本機對照上游分類（fork 的缺陷，還是 2 核心的環境問題），還沒做：
  - `agent-consecutive-turns.spec.ts:816`（transition violations）
  - `agent-message-rewind.spec.ts:119`
  - `agent-stream-ui.spec.ts:188`
  - `agent-timeline-pagination.spec.ts:182`
  - `daemon-lifecycle.spec.ts:11`「settings restart waits for a replacement worker」
  - 另有 flaky 的 `command-center-host.spec.ts:12`。
  - 分類完之前，勾了 Playwright 的手動執行會是紅的；push main 不受影響。

第三次執行（[run 36163380457](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36163380457)，main `1f4b2b00f`，手動、不勾 Playwright）**成功**。實際 41 分 15 秒，各 job 工作時間合計約 131 分鐘。來源是本機 `/Users/elmolin/.local/share/woowtech-smart/plans/ci-run-1-findings.md` 的「CI 第三次執行」紀錄，本次文件更新沒有重新查詢 GitHub。

| job                           | 時間                  | 結果                            |
| ----------------------------- | --------------------- | ------------------------------- |
| changes                       | 20s                   | 過                              |
| format                        | 2m7s                  | 過                              |
| lint                          | 2m56s                 | 過                              |
| typecheck                     | 4m12s                 | 過                              |
| server-tests                  | 16m41s                | 過                              |
| app-tests                     | 6m19s                 | 過，每個 test 60 秒的上限下全綠 |
| sdk-tests                     | 3m15s                 | 過                              |
| relay-tests                   | 2m2s                  | 過                              |
| cli-tests 1～3                | 19m2s／15m38s／17m58s | 全過                            |
| desktop-tests                 | 40m45s                | 過，包含 Linux 打包與三個 smoke |
| Playwright 1～4、Windows 兩組 | —                     | 照設計略過，不是測試通過        |

桌面版步驟：desktop tests 21s、lifecycle E2E 4m42s、renderer E2E 10m20s、browser E2E 2m31s、Linux 打包 13m52s、三個 smoke 2m20s／2m0s／50s，全部通過。

分鐘估算：repo 私有時為每月 2,000 分鐘額度做的估算和比較表（每週一次約 594 分鐘），2026-10-08 改成公開 repo、標準 runner 不計分鐘後拿掉，要看去 git 歷史。

手動跑一次（在 GitHub 上操作）：Actions → 左邊的 CI → 右邊的 Run workflow → 選分支 → 要跑 Playwright 就勾「Also run the Playwright browser tests (4 long shards)」→ Run workflow。不勾時跟 push main 一樣，跑 Playwright 以外的全部 job。跑的是所選分支上的 `ci.yml`，所以合併前可以先 push 分支、選它跑；這個選項要所選分支的 `ci.yml` 已經有這個輸入才有。登入過的 gh 也可以用 `gh workflow run ci.yml --ref <分支> -f run_playwright=true`（這台 Mac 的 gh 沒登入）。

第三次執行已確認（Linux 結果來自 CI，不是這台 Mac）：

- `desktopName` 的修正經三個打包 smoke 驗到；Linux 打包與安裝 smoke 全過。
- desktop browser E2E 2m31s 通過，截圖重試在這次執行有效。
- app-tests 6m19s 全綠，每個 test 60 秒的設定通過本次驗證。
- Linux 打包 13m52s，含該步的整個 desktop-tests 40m45s，60 分鐘 job 上限足夠完成這次執行；打包的網頁輸出也未再因 heap 中斷。
- 不勾 Playwright 的 job 組合（push main 跑的就是這組）已透過「手動、不勾 Playwright」驗證：Playwright 四組與 Windows 兩組略過，整次綠。

仍待確認：

- Playwright（手動勾選）的完整執行：2026-09-30 在整合分支跑過一次（CI #10，run 36642688479，見「驗證紀錄」的整合輪驗收）。四片都沒有 heap 用完；60 秒上限只有 `creation-old-daemon.spec.ts:95` 碰到一次，重試通過。上面待分類的 6 個裡 4 個通過，`agent-consecutive-turns.spec.ts:816`、`agent-message-rewind.spec.ts:119` 仍失敗；加上 main 既有的 2 個失敗和計時造成的 flaky，還沒有整次綠過。
- 改回 push main 觸發後，第一次由 push 觸發的執行（2026-10-08 合併這項改動時）。
- GitHub 在 run 1 的提示：actions 的 Node 20 已淘汰，被強制改用 Node 24 跑。每個 job 的「Set up job」映像版本未在本次重新核對。

打開 Actions（在 GitHub 上的操作由 coordinator 和 owner 做）：

1. 先 push 含這些改動的 main。這時 Actions 還關著，什麼都不會跑。
2. Settings → Actions → General → Actions permissions：選「Allow WOOWTECH, and select non-WOOWTECH, actions and reusable workflows」，只勾「Allow actions created by GitHub」，允許清單填 `dorny/paths-filter@d1c1ffe0248fe513906c8e24db8ea791d46f8590`。CI 只用 GitHub 自己的 actions 和這一個。不要勾「Require actions to be pinned to a full-length commit SHA」，CI 用的是 `@v4` 這種標籤。
3. 同一頁的 Workflow permissions：選「Read repository contents and packages permissions」，不勾「Allow GitHub Actions to create and approve pull requests」。
4. 馬上到 Actions 分頁，把上表 CI 以外的 10 個 workflow 逐一停用：點 workflow → 右上角 ··· → Disable workflow。停用完之前不要 push、推 tag 或開 PR。
5. 手動跑一次 CI，看每個 job 的結果和用掉的分鐘數，更新上面的估計。前兩次失敗、第三次 main 不勾 Playwright 成功，結果在上面。
6. 確認 Actions 用完免費額度時會停下，而不是收費：帳號沒有付款方式時本來就會停；有的話，在 Billing and licensing → Budgets and alerts 替 Actions 設 0 元預算並選到達上限就停止。

合併上游時：

- `woowtech/workflows.test.mjs` 列出每個 workflow 檔：開著的 `ci.yml`，以及在 GitHub 停用的 10 個和原因。多一個、少一個都會失敗。
- GitHub 會啟用新的 workflow 檔，觸發條件有 push 的話，加進它的那次 push 就會跑。守門發現新檔時，push 之前先看它的觸發條件：
  - 這次 push 不會觸發它（只有手動、tag 或 PR）：照常 push，再到 Actions 停用它。
  - 這次 push 會觸發它：先在 Settings → Actions → General 選「Disable actions」，push 完選回原本的設定（確認允許清單還在），再停用它。
  - 然後把檔名和原因加進守門的 `DISABLED_IN_UI`；CI 需要它的話，改加進 `ENABLED`。
- 同一個守門也檢查：`ci.yml` 的觸發和上游一樣（push main、PR、merge queue、手動）；每個 job 都在 Ubuntu 上，Windows job 要先過變數的條件；`runs-on` 和 matrix 都沒有 `ubuntu-latest`；開著的 workflow 只用那三把 key、不要求寫入權限；lefthook 的 format、lint glob 有 `mjs`；RPM smoke 移除的是 electron-builder 算出的 deb 名稱；上面 2 核心的時間設定都在，程式碼（不算註解）也還在讀那些變數；app 的 hook 上限請 vitest 自己解析設定：設了變數時每個 project 都是 2 分鐘，沒設時照 vitest 的預設；Playwright 的 4 個分片只在手動勾 `run_playwright` 時跑（輸入是預設不勾的 boolean，只有它們的 `if` 看事件和輸入）；Playwright 那一步的 heap 是 4 GB，`global-setup.ts` 用這一步的環境起 Metro；app-tests 在 `--` 後面帶的參數請 vitest 解析，每個 project 的 test 上限都是 1 分鐘；桌面版 browser E2E 的每個 `browser_screenshot` 呼叫都經過 `…UntilReady`；typecheck 跑 fork 守門的那一步只跳過 zh-TW 重新產生（上游的 `scripts/ci-workflow.test.mjs` 另外檢查這一步還在）。上游改到這些時會失敗，照訊息改回來。

### 19. 配對連結打開網頁版 smart.woowtech.io（2026-10-26；取代「直接叫起 App」）

owner 2026-10-26 決定照上游的做法（D2）：配對連結和 QR Code 打開渥屋智能的網頁版 `https://smart.woowtech.io`（第 27 節），在瀏覽器裡就能用。這推翻 2026-09-25 的「直接叫起 App」，那時連結是 `woowtech-smart:///#offer=…`。原生 App 照樣接受任何含 `#offer=` 的連結：App 內掃描、貼上，以及舊 QR Code 的 `woowtech-smart:///#offer=…`。

連結格式：

- `https://smart.woowtech.io/#offer=<base64url JSON>`。JSON 跟以前一樣（serverId、daemon 公鑰、relay 端點），拿到連結就能連上這個 daemon，所以連結要當密碼看待。組法仍是 `connection-offer.ts` 的 `encodeOfferToFragmentUrl`：`app.baseUrl` 去掉一個結尾斜線，再接 `/#offer=`。
- 網址只寫在 `packages/protocol/src/brand-web-app.ts`（`BRAND_WEB_APP`，`host` 和不帶結尾斜線的 `origin`）。`BRAND_PAIRING.appBaseUrl`、新 home 的 CORS 預設和 `onboard` 的說明都從它取值；daemon 比對 Origin 是字串完全相同，瀏覽器送的 Origin 也不帶結尾斜線。改了 protocol 的檔，要重建 protocol 和 server 的 dist。
- 舊的 App 連結 `woowtech-smart:///#offer=` 仍落在 index 路由：Expo Router 把自訂 scheme 連結的 host 和路徑當成路由，fragment 不算；三條斜線是 App 的根網址。iOS 和 Android 都還註冊 `woowtech-smart`，所以舊 QR Code 仍會叫起 App。

網頁版怎麼讀 offer：

- `_layout.tsx` 的 `OfferLinkListener` 照舊把 `Linking.getInitialURL()` 和 `url` 事件的網址交給 `runtime/woowtech-pairing-link.ts` 的 `handlePairingLink`。在網頁上，`getInitialURL()` 回傳呼叫當下的 `location.href`（帶著 hash）；`url` 事件其實是 window 的 `message` 事件，任何 `postMessage`（外掛、mermaid 的 iframe）都會把當下的網址再送一次（expo-linking 8.0.11 的 `RNLinking.web.js`）。
- 處理順序：一進來就同步把 hash 從網址列拿掉 → 不是配對連結就停 → 同一條連結正在處理，或（網頁上）這個頁面已經處理過，就忽略 → 等主機清單載入 → 問（確認畫面）→ 同意才匯入 → 轉到「開啟專案」。取消就什麼都沒有：不存、不連、不轉頁。
- 先等主機清單載入，理由跟以前一樣：用相機叫起 App 的冷啟動，連結可能比清單先讀到，先匯入的話新主機會加進空的清單並存檔，蓋掉存好的主機。也要等清單才分得出「新主機」和「已存的主機」。
- 什麼算配對連結（全 App 只有 `runtime/woowtech-offer-link.ts` 一個定義）：先 trim，第一個 `#` 後面要緊接 `offer=`。`https://smart.woowtech.io/#offer=…`、`/?a=1#offer=…`、`woowtech-smart:///#offer=…` 都算。`/#x#offer=…` 這種 fragment 別處才有 `offer=` 的不算：不問、不匯入，只 warn（訊息裡不放連結本身，那是憑證），網址列照樣清掉。匯入走 `host-runtime.ts` 的 `indexOf("#offer=")`，而合格連結第一次出現的 `#offer=` 就是第一個 `#`，所以問的和存的一定是同一個 offer。

確認畫面（上游 364e6456e 有，fork 自己做一份對等的）：

- 三個連結入口都在 probe 和存檔之前問：`handlePairingLink`（網頁版開連結、原生 App 被連結叫起）、`components/pair-link-modal.tsx`（網頁版和桌面版的「貼上配對連結」）、`app/pair-scan.tsx`（原生 App 的掃描器）。三個都經過 `runtime/woowtech-pairing-confirmation.ts` 的 `confirmPairingLink`。
- 模組：`runtime/woowtech-offer-link.ts`（連結的定義、欄位驗證、金鑰指紋、`displayText`）、`runtime/woowtech-host-confirmations.ts`（確認的 store，全 App 一個 `hostConfirmations`）、`runtime/woowtech-pairing-confirmation.ts`（先驗證、等主機清單載入、再問；向已存主機自己的 daemon 要金鑰也在這裡）、`hosts/woowtech-host-confirmation-sheet.tsx`（畫面；`_layout.tsx` 在 `HostChooserModal` 後面掛一個，位置跟上游相同）、`hosts/woowtech-confirm-arming.ts`（防誤按）。型別和 API 名稱照上游的 `HostConfirmations`，日後挑上游時好換；fork 多了 `keyChanged`、`keyUnverified`、`hostIdChanged`、`newDirectHost` 幾種問題，`confirmLink` 也是非同步的（要向 daemon 要金鑰）。
- 分類（`HostConfirmations.confirmLink`，依序判斷）：
  - 別的已存主機已經有同一條連線、但主機 ID 不同（`hostIdChanged`）：問「這還是「X」嗎？」，列出主機名稱、已存的主機 ID、現在的主機 ID 和位址。存檔時 store 也依「完全相同的連線」合併，並把那台已存主機改成新的 id，所以同意就是把「X」換成另一台主機。所有平台都問（原生、桌面、SSH、loopback 也一樣）；id 以 `local:` 開頭的暫代主機不算（`HostRuntimeStore` 本來就要用探測到的真 id 取代它）。
  - 沒存過（`newHost`）：問。畫面跟上游一樣列出主機 ID、金鑰指紋、中繼，另加一句請和電腦上「配對裝置」顯示的指紋比對。
  - 跟已存的連線完全相同：不問。
  - 已存的主機有同一個 serverId、但沒有這條連線：先比金鑰。已存的主機有 relay 連線時，拿它們存的金鑰比（連結的金鑰是其中一把才算相同）；沒有 relay 連線（用「連到這台電腦」或直連表單加的），就沒有已存的金鑰可比，改向這台主機自己的 daemon 要金鑰：`client.getDaemonPairingOffer()`，也就是 `daemon.get_pairing_offer.request`，桌面版「配對裝置」用的同一個 RPC；走主機目前上線的那條連線，要 `server_info.features.daemonStatusRpc`，逾時 8 秒。結果有三種：
    - 同一把金鑰，relay 或 TLS 不同（`changedConnection`）：問，用更強的說明，並列出已存的標籤和新舊中繼。
    - 金鑰不同（`keyChanged`）：**不問、直接擋下**（O3，`BLOCK_KEY_CHANGE = true`），畫面只有「關閉」，請使用者先在設定裡移除這台主機再重新配對。理由：relay 連線的 id 不含金鑰，存檔又依 id 取代，同意就等於用另一把金鑰蓋掉真的那把，標籤和偏好的連線都不變。要改回上游的「問」，把常數改成 false；那時照上游問、不呼叫 RPC。
    - 核對不了（`keyUnverified`）：也不問、只能關閉，畫面寫「無法核對這個連結的金鑰」。發生在要向 daemon 要金鑰、而主機沒上線、daemon 太舊、daemon 的 relay 關著（沒有配對連結可給）、呼叫失敗或逾時，或 daemon 回報的 id 不是這台。這一步是審查之後補的洞：沒有它，連結帶同一個 serverId 和別把金鑰，對沒存金鑰的主機只會得到普通的「連線改變」問題，同意就把對方的金鑰綁到這台主機。
- 欄位先驗證，不合格就顯示錯誤、不問：serverId 符合 `^[A-Za-z0-9_-]{1,64}$`；金鑰（trim 後）只含 base64 或 base64url 的字元，解碼後剛好 32 bytes；relay 端點（trim 後）不含空白，是 ASCII 的主機名稱或中括號裡的 IPv6，加上 port。畫面上每一個來自連結、遠端或已存資料的值都經過 `displayText`：去掉控制字元、bidi 和零寬字元，換行變空白、合成單行，太長（預設 80 字）就截斷。錯誤訊息是英文，不含連結（那是憑證）。
- 用的不是 WOOWTECH 的中繼時，多一行警語；該中繼沒有 TLS 時，「中繼」和「已存的中繼」兩列的位址後面加「（無 TLS）」，只把 TLS 關掉的連結不會再讓兩列看起來一樣。在瀏覽器裡（不是 Electron）再多一行：主機存在這個瀏覽器，別人用這個瀏覽器就能控制它；核准的主機也能操作這台電腦上允許這個網站直連的 daemon；只在自己的瀏覽器配對。
- 防誤按（DoubleClickjacking）：畫面看得見而且有焦點連續 1000 ms，Connect 才「武裝」；blur、focus、visibilitychange、pagehide、pageshow、resize（原生是 AppState 的變化）任何一個發生都從頭計時，換題也是。武裝後還要一個新的手勢：畫面內的 pointermove（滑鼠）、觸控或筆的 pointerdown，或用 Tab 移動焦點（keydown 和 keyup 都算，因為焦點陷阱會吞掉繞回的 Tab 的 keydown）；觸控和原生的按壓本身就是手勢。武裝前就開始的按壓、按住不放的鍵都不算。沒有 press-in 就送到的 `onPress`（TalkBack、VoiceOver 的無障礙點擊，程式送的 click）：手機上 Connect 武裝後算；瀏覽器裡只有「Connect 是在武裝之後由鍵盤取得焦點」才算（用瀏覽器的 `:focus-visible` 判斷）。初始焦點在 Cancel（每題只在取消按鈕出現時聚焦一次，用 callback ref，所以緊湊版面裡比 sheet 晚掛上的內容也找得到），未武裝時 Connect 是停用的；Connect 在未武裝時取得焦點（程式呼叫 `focus()`），焦點立刻移回 Cancel，之後的 Enter 只會按到取消。雙擊的第二下點在停用的 Connect 上時，Chrome 不會把焦點給 Connect：焦點落在 sheet 本身，之後的 Enter 什麼都不做，既不連線也不取消（2026-10-29 在 Chrome 實測，見驗證紀錄）。COOP 不是這個攻擊的防護（攻擊頁導覽的是自己的分頁）。
- 文字在 `i18n/woowtech-copy.ts` 的 `pairingConfirmation`（繁中和英文，其他語言用英文）；前 7 個 key 跟上游 en.ts 逐字相同。這是安全警語，全部 26 個 key 的繁中和英文列在第 14 節，owner 過目後定稿（B8）。
- 文字明講「這台主機將可以在渥屋智能裡執行程式」：核准一台主機之後，它在 `server_info` 宣告 `features.plugins`，App 就會用 `globalThis.eval` 執行它送來的外掛 client bundle（`plugins/evaluate.ts`）。上游一樣。
- 指紋可以跟桌面版「配對裝置」QR Code 下方顯示的比對（`desktop/components/woowtech-pairing-fingerprint.tsx`，testID `pair-device-fingerprint`，讀不出連結就不顯示）。CLI 的 `daemon pair` 這一輪不顯示指紋（「接下來」）。

開機探測（O2）：

- 公開的 https 網域（smart.woowtech.io、pages.dev、自架的）不在開機時探測 `localhost:6770`。桌面瀏覽器的歡迎頁多一顆「連到這台電腦」（`hosts/woowtech-this-computer-action.ts`，testID `welcome-this-computer`），按了才探測（呼叫 `probeAndUpsertDirectConnection`，端點跟開機探測的 `LOCALHOST_FALLBACK_ENDPOINT` 相同；連線中顯示「正在連線」且不重複送，被拒絕不提示，其他錯誤用 toast 顯示兩句說明）。瀏覽器的本機網路詢問會把連線擋住，直到使用者回答，而讀完詢問要的時間常常超過直連預設的 6 秒（2026-11-02 Firefox 159 實測：詢問還沒讀完，畫面就先說「找不到 daemon」，按了允許還要再按一次）。所以這顆按鈕等 30 秒（`connectTimeoutMs`；daemon 沒開時連線會立刻被拒，不會多等），連線超過 3 秒按鈕改顯示「請在瀏覽器的詢問視窗按『允許』…」，失敗 toast 多一句「剛按下『允許』的話，請再按一次」。連線客戶端自己也有一個 15 秒的連線上限（`DEFAULT_CONNECT_TIMEOUT_MS`，`packages/client/src/daemon-client.ts`），所以光把探測的等待改成 30 秒，實際上等到 15 秒就斷：單元測試只看得到 `connectToDaemon` 收到的參數，2026-11-06 用真的 Chrome 加一個故意拖住連線的假 daemon 才量到 15.65 秒就放棄。`utils/test-daemon-connection.ts` 現在在探測等得比 15 秒久時，把客戶端的上限一起調成同樣的秒數，等 15 秒或更短的探測照舊。真瀏覽器的測試在 `~/.local/share/woowtech-smart/plans/release-0.10.0-20261105/connect-wait-e2e/`（0.9.0 的網頁版：6.7 秒放棄；補洞前：12 秒的拖延過關、永遠不回應的 15.65 秒放棄；補洞後見下面的驗證紀錄）。`connectTimeoutMs` 跟給背景探測用的 `timeoutMs` 分開，所以不會被當成背景探測：使用者按的每一次都照樣會被問（`runtime/woowtech-probe-guard.test.ts`）；手機瀏覽器（`userAgentData.mobile`、UA 含 Android、iPhone、iPad、iPod，或 MacIntel 而且 `maxTouchPoints` 大於 1）不出這顆。原生 iOS、Android 的正式版也不探測，開發版照舊（iOS 模擬器和 Mac 共用 localhost）。
- dev server、http 的頁面（例如 daemon 自帶的網頁介面）、loopback 的頁面和沒有 `window` 的測試環境照上游探測。判斷看「https 而且不是 loopback」，不比對網址常數，pages.dev 和自架的網址也算公開。
- 政策在 `runtime/woowtech-localhost-probe-policy.ts`（`decideLocalhostProbe`）。`host-runtime.ts` 的 `runBoot` 在 initial connection hint 之後多一行 `if (!shouldAutoProbeLocalhost()) return;`，`EXPO_PUBLIC_LOCAL_DAEMON` 設定的位址和預設的 localhost 探測都在它後面，所以兩者都受政策管。`deploy-web.sh` 另外不准公開建置帶 `EXPO_PUBLIC_LOCAL_DAEMON`（第 27 節）。
- 原生正式版沒有 `window.location`（React Native 設了 `window`，但 `app.config.js` 的 `router: {}` 沒有 origin，`@expo/metro-runtime` 就不裝 `location`）。政策的 `currentLocation()` 用 `window.location ?? null`，探測 hook 只在瀏覽器讀頁面的主機名稱，出任何例外都先關掉探測的 client 再丟出。
- 理由：Chrome 151 起，網頁建立到本機位址的 WebSocket 就跳「存取這部裝置上的其他應用程式和服務」的提示，沒有 daemon 的訪客也會看到；同一支手機或電腦上的惡意程式先佔 `localhost:6770` 時，自動探測會零點擊把它加進來。能做的事不變：按「連到這台電腦」，或在直接連線表單填 localhost。
- 要改回上游的自動探測：`PUBLIC_WEB_AUTO_PROBE`、`NATIVE_RELEASE_AUTO_PROBE` 改成 true。

探測和直連的確認：

- `host-runtime.ts` 的 `probeAndUpsertConnection` 在拿到對方的 serverId 之後、存檔之前呼叫 `confirmProbedHost`。開機探測、「連到這台電腦」、直連和 SSH 都走這裡，因為探測之前不知道對方是誰。
- 問的情況：回報的 serverId 撞到已存的主機、但那台主機沒有這條連線（`directConnectionToSavedHost`；直連沒有金鑰，無法確認對方是誰）；別的已存主機已經有這條連線、但 id 不同（`hostIdChanged`，所有平台都問，同上面的分類）；網頁版新增非 loopback 的直連主機（`newDirectHost`；端點的主機等於頁面自己的主機名稱時不問，那是 daemon 自帶網頁介面的 initial hint）。原生和桌面版新增的直連主機、SSH 的新主機和 loopback 照上游不問。
- 拒絕就關掉探測的 client，丟 `HostConfirmationDeclinedError`，不合併、不切換連線。拒絕只記在「App 自己發起、會重試」的探測（開機探測、`EXPO_PUBLIC_LOCAL_DAEMON`、initial connection hint）：同一組 serverId 加連線這次執行不再問。判斷方式是 `probeAndUpsertConnection` 有沒有帶 `timeoutMs`（這三個呼叫者都帶，直連表單、SSH 表單、「連到這台電腦」不帶），hook 傳 `background: input.timeoutMs !== undefined`。使用者發起的每次都再問；被新問題取代（使用者沒回答）的問題不算拒絕。
- `add-host-modal.tsx`、`add-remote-ssh-host-modal.tsx` 遇到拒絕時不顯示「連線失敗」，視窗保持開著。

網址列和歷史：

- 一進 `handlePairingLink` 就用 `replaceState` 拿掉整段 hash，保留 `history.state`（expo-router 把 id 存在裡面），只要 hash 裡有 `offer=` 就清（`runtime/woowtech-pairing-address-bar.web.ts`；原生版什麼都不做）。重新整理不會再問，書籤和分享不會帶出憑證，`message` 事件也不會一直把同一條連結送回來。
- 清不掉的：瀏覽器的全域歷史、同步和網址自動完成已經記下最初的網址（MDN replaceState）。offer 沒有期限，撤銷只能輪替金鑰（下面）。fragment 不會送到伺服器，也不在 Referer 裡，Pages 和 Cloudflare 的紀錄看不到。
- 診斷報告（App 和 daemon）也會把 `#offer=` 後面遮成 `[redacted]`，連 https 連結一起（第 5 節）。

金鑰輪替（撤銷配對；網站或某台裝置可能外洩時）：

```bash
woowtech-smart daemon stop           # 桌面版：先結束 App
mv ~/.woowtech-smart/daemon-keypair.json ~/.woowtech-smart/daemon-keypair.json.revoked-$(date +%Y%m%d)
woowtech-smart daemon start          # 桌面版：重新打開 App；daemon 會產生新的金鑰（daemon-keypair.ts）
woowtech-smart daemon pair           # 新的 QR Code 和連結
woowtech-smart daemon set-password   # 有設直連密碼的話，一起換掉
```

- 舊的連結和 QR Code 從此連不上：relay 的加密對不上新金鑰。serverId 不變。
- 每台裝置都要先在設定裡移除舊主機再配對：金鑰不同的連結會被確認畫面擋下（O3）。

網站可能外洩之後，使用者在自己的電腦上要做的事：輪替金鑰只是第 1 步，後面還有 Hub、設定和重啟，寫在第 27 節事故流程的第 5 項。

共用的瀏覽器：網頁版的主機、配對資訊和直連密碼都存在瀏覽器的 `@paseo:daemon-registry`（localStorage），確認畫面在瀏覽器裡會提醒。離開借用的電腦前，在設定裡逐台移除主機，或清除這個網站的瀏覽資料。「從這個瀏覽器移除所有主機」的按鈕還沒有（「接下來」）。

原生 App 和桌面版：

- 原生 App：掃描和貼上接受任何 `#offer=`；舊的 `woowtech-smart:///` 連結仍會叫起 App；用手機相機掃新的 QR Code 會開瀏覽器的網頁版，跟上游一樣。
- 桌面版：https 的配對連結在預設瀏覽器打開網頁版，配對結果存在那個瀏覽器裡，跟上游一樣。macOS 的 `open-url` 只處理 agent 連結。

預設值和遷移（daemon 端照第 11 節的原則，只在解析時處理）：

- 新 home 的 `config.json` 寫入 `app.baseUrl: "https://smart.woowtech.io"`。
- `config.json` 的 `app.baseUrl` 正好是下面三種舊預設值之一時當成沒設，連結改用網頁版：上游的 `https://app.paseo.sh`、`https://app.paseo.sh/`（2026-09-25 以前的內部測試版），以及 `woowtech-smart:///`（2026-09-25 到 2026-10-26，含公開的 0.8.1）。只認字串完全相同；其他值照用，`PASEO_APP_BASE_URL` 照樣優先，也是不遷移的逃生口。寫在 fork 的 `packages/server/src/server/app-base-url.ts`。
- 不改寫 `config.json`：`woowtech-smart daemon config get app.baseUrl` 仍顯示檔案裡的舊值，實際的連結看 `woowtech-smart daemon pair`。
- 已知取捨：刻意設成 `woowtech-smart:///` 的人也會被改掉；想繼續發 App 連結，只能對執行中的 daemon 設 `PASEO_APP_BASE_URL`。

CORS（D3）：

- 新 home 的 `daemon.cors.allowedOrigins` 是 `["https://smart.woowtech.io"]`：網頁版可以直接連這台電腦上的 daemon，跟上游放行自己的網頁版一樣。owner 已知道並接受風險：daemon 預設沒有密碼，網站一旦被入侵，就能操作訪客電腦上的 daemon（前提是訪客在 Chrome 或 Firefox 允許過本機連線）。
- 這個來源不放進 `bootstrap.ts` 的固定清單，所以關得掉：`woowtech-smart daemon config set daemon.cors.allowedOrigins '[]'`，**再執行 `woowtech-smart daemon restart`**。只改設定只擋新的連線，不是立即生效：白名單只在連線建立時檢查（WebSocket 升級和 HTTP 請求；`bootstrap.ts` 的 `cors.allowedOrigins` 處理只重填那個集合，`websocket-server.ts` 的 `verifyWsUpgrade` 才讀它），已經開著的連線不會被關，會一直是 owner 權限，直到它斷線或 daemon 重啟。`daemon config unset daemon.cors.allowedOrigins` 也是不放行（跟 relay 的 unset 回到預設「開」不同），一樣要重啟才會斷掉開著的連線。
- 直連放行網頁版之後，網頁版的連線（包括跑在網頁版來源裡的外掛程式碼）就是 owner 連線，有所有權限，Hub 的開關擋不住它：能寫檔或跑程式的連線可以改 `config.json`、要求重啟，再連 Hub（下面和第 28 節）。
- 既有的 home 不遷移：0.8.1 和之後的內部版寫的是 `[]`，2026-09-25 以前的內部版寫的是上游網頁版（解析時拿掉，第 11 節），這些 home 的網頁版只能走 relay。要開直連時合併原本的清單，不要整份蓋掉：

  ```bash
  woowtech-smart daemon config get daemon.cors.allowedOrigins
  woowtech-smart daemon config set daemon.cors.allowedOrigins '["https://smart.woowtech.io"]'   # 原本有其他來源就一起列進去
  ```

- 為什麼 `app.baseUrl` 遷移、CORS 不遷移：前者只決定連結長什麼樣子；CORS 是安全白名單，`[]` 是唯一關得掉的寫法，在解析時把它補成網頁版，就沒有人關得掉了。解析時只拿掉來源、不補上，白名單才查得清楚。
- 瀏覽器實際能不能直連，看第 27 節「瀏覽器限制」：Chrome 和 Firefox 會先問；Safari 和所有 iOS 瀏覽器擋下 `ws://`，只能走 relay。

Hub 關係預設關閉（A-HUB，owner 2026-10-27 已知悉；細節、限制和測試在第 28 節）：

- daemon 設定鍵 `daemon.hub.enabled`（boolean），預設關。關著的時候，`hub connect`、`hub init` 和 `hub permissions` 被拒（錯誤碼 `hub_disabled`），不對 Hub 發任何請求、不寫 `hub-relationship.json`；之前存下的關係不會在啟動時續連，`daemon.log` 有一行警告，點名 Hub 網址和這個設定鍵。打開之後照上游。
- 理由：上游讓任何 owner 連線（CLI、配對過的 App、直連 daemon 的網頁版、跑在網頁版來源裡的外掛程式碼）都能要求 daemon 連到任意 http(s) 網址的 Hub；daemon 把關係存在 `$PASEO_HOME/hub-relationship.json`，之後每次啟動都重連，連上的 socket 不檢查 daemon 密碼。WOOWTECH 沒有經營 Hub，`hub.paseo.sh` 是上游的服務。D3 之後這條路更容易被碰到。
- **這個開關不是擋 owner 連線的邊界**：owner 連線有所有權限，能寫檔或跑程式的連線可以改 `config.json`、要求重啟，再連 Hub。它防的是 App 和 CLI 在使用者沒注意時把 daemon 接上 Hub（包括上游託管的那個）。要連這條也擋，是 owner 另外要決定的事（第 28 節），這一輪沒做。
- 真的要用 Hub 時：`woowtech-smart daemon config set daemon.hub.enabled true`，再 `woowtech-smart daemon restart`。移除已有的關係：daemon 執行中用 `woowtech-smart hub disconnect --force`（開關關著也能用），停著時直接刪 `$PASEO_HOME/hub-relationship.json`。

文案：

- `onboard` 的下一步補回上游的「Web app」那一行，網址換成我們的：`2. Web app: https://smart.woowtech.io`（取自 `BRAND_WEB_APP.origin`），後面照上游編號。
- 「貼上配對連結」的範例是 `https://smart.woowtech.io/#offer=...`，由 `BRAND_PAIRING.linkExample` 提供，每種語言都一樣，不放進翻譯。

取捨：

- 手機相機掃新的 QR Code 會開瀏覽器，不是開 App，跟上游一樣，寫在版本說明裡。要讓手機 App 配對，在 App 裡掃描或貼上。在台灣，從 LINE 打開的連結會進 LINE 的內建瀏覽器，儲存跟一般瀏覽器分開。
- 日後要做 universal links 和 App Links：同一個網域加 Associated Domains 和 `assetlinks.json`，App 加 `src/app/+native-intent.tsx`，把 `/#offer=` 改寫成 `/`（`expo-router/build/fork/extractPathFromURL` 對 https 連結會回傳 `#offer=…`）。上游也沒有。
- 確認畫面跟上游 364e6456e 的差異：金鑰改變直接擋下（已存主機沒有金鑰時，向它自己的 daemon 核對）、主機 ID 改變的確認、中繼警語和「（無 TLS）」標示、瀏覽器警語、防誤按、欄位驗證、兩種直連的確認、繁中文字、清 hash 和去重。

已知限制（這一輪不處理）：

- Android 10–11（`minSdk` 29）上，有「顯示在其他應用程式上層」權限的 App 可以用會穿透觸控的覆蓋層，對確認畫面做點擊劫持；平台要到 Android 12 才擋穿透不受信任覆蓋層的觸控。要修需要原生程式（`filterTouchesWhenObscured`，或檢查 `MotionEvent.FLAG_WINDOW_IS_OBSCURED`）和實機測試。
- 只有直連、沒有 relay 連線的已存主機，遇到同 serverId 的配對連結時要向它自己的 daemon 要金鑰；daemon 不回報 `server_info.features.daemonStatusRpc`（`protocol/src/messages.ts` 的 COMPAT 註解寫它是 v0.1.76 加的，所以只有更舊的 daemon 沒有）的話永遠核對不了，連結被擋成「無法核對這個連結的金鑰」，要先移除那台主機再重新配對。冷啟動的連結可能在直連主機上線之前就走到這一步，被擋一次，主機連上後再開就行。這個檢查最多等 8 秒才顯示畫面（貼上視窗會顯示儲存中；從網址列開的連結在這段時間什麼都不顯示）。
- 「App 自己發起」和「使用者發起」的探測，靠 `probeAndUpsertConnection` 有沒有帶 `timeoutMs` 這個慣例區分。`woowtech-probe-guard.test.ts` 用真的 store 鎖住現在的行為，但上游若替表單的探測加了逾時，那個表單的拒絕就會又被記住。
- `keyChangedDescription` 的文字也出現在「已存主機沒有金鑰、但它自己的 daemon 回報另一把金鑰」，寫的是「跟這裡為「X」存的不一樣」，對沒存金鑰的主機不完全準確；owner 要的話可以再拆一組文字（第 14 節）。

接點（上游的檔；行數是 `git diff acb733872` 的結果，以下 +新增／−刪除）：

- protocol：`connection-offer.ts`（+1／−1，一行註解）。新檔 `brand-web-app.ts`；`brand-pairing.ts`（fork 的檔）。
- server：`persisted-config.ts`（+11／−2：CORS 預設換成網頁版並加 import；`daemon.hub.enabled` 的 schema）、`config.ts`（+2／−1，只改註解）、`session/daemon/diagnostics.ts`（+1，遮罩）、`session/daemon/daemon-session.ts`（+3／−1，A-HUB 的 `hub_disabled` 碼）、`hub/relationship-controller.ts`（+9／−2，A-HUB）。`bootstrap.ts`（熱檔）的固定 CORS 清單不放網頁版，沒有改。
- CLI：`onboard.ts`（+5／−3：加 import 和「Web app」一行，後面的編號順延）。
- App：`_layout.tsx`（熱檔，+3／−1：import、一行 JSX、一行註解）、`runtime/host-runtime.ts`（熱檔，+21 行，全是新增、沒有改到上游的行：2 行 import、`runBoot` 的條件 2 行、`probeAndUpsertConnection` 的 hook 8 行；2026-11-05 再加 9 行：`connectTimeoutMs` 貫穿 `probeAndUpsertDirectConnection` 的型別和實作、`probeAndUpsertConnection`）、`utils/test-daemon-connection.ts`（+12 行，只動 `connectToDaemon`：探測等得比客戶端自己的 15 秒久時，把探測的秒數一起放進客戶端的設定；`buildClientConfig` 沒動，它的複雜度已在 lint 上限，2026-11-06）、`components/pair-link-modal.tsx`（+3）、`app/pair-scan.tsx`（+5／−1；掃描器的 catch 拿掉 `lastScannedRef.current = null`，連線失敗後同一個 QR Code 不會每一格畫面都重問）、`components/welcome-screen.tsx`（+5／−1，「連到這台電腦」）、`components/add-host-modal.tsx`、`add-remote-ssh-host-modal.tsx`（各 +3）、`desktop/components/pair-device-section.tsx`（+2）、`diagnostics/app-diagnostic-report.ts`（+1，遮罩）、`package.json`（`deploy:web` 一行，第 27 節）。

連線後補主機名稱：

- 深連結可先離線匯入，不為取名字另開 probe。後續正常連線的 `server_info` 有非空 hostname、serverId 相符時，才把仍是 serverId 或空白的 label 補成主機名稱並存檔；重連與已連線後的新 server_info 都走同一條路。
- 已有名字不覆蓋，等待連線期間的手動 rename 優先；已移除主機不重建，舊連線或舊主機世代的 callback 不處理。registry 尚未載入不寫入，載入完成後再讀目前連線快取的 server_info，避免遺漏先到的名稱。
- 沿用上游 label 判別慣例，沒有新增名稱來源欄位：使用者若刻意把名稱設成完全相同的 serverId，無法與自動 fallback 區分，仍會被 hostname 取代。可先取其他名字以保留手動名稱。
- 政策與監聽在 `runtime/woowtech-host-label.ts`，上游只接 `runtime/host-runtime.ts` 的 controller 生命週期、registry 載入完成與 label 持久化。只改 label 時不呼叫會啟動 probe cycle 的 updateHost；沒有改連線探測、路由或網路 protocol。`woowtech-host-label.test.ts` 只有第一個整合案例使用 15 秒上限，吸收冷啟動成本；其他案例與全域上限不變。

測試與守門：

- protocol `brand-pairing.test.ts`（7 項）：`appBaseUrl` 等於 `BRAND_WEB_APP.origin`，`new URL(origin).origin` 不變；範例文字是網頁版的連結；網頁版的連結、舊 QR Code 的 App 連結（`woowtech-smart:///`）、daemon 被設定成發出的別種網頁連結，都讀得到 offer；兩個根網址（網頁版的和 App 的）都沒有 offer。
- server：
  - `pairing-link.test.ts`（18 項）：新 home 的連結是網頁版的根網址加 offer，沒給 `app.baseUrl` 的 offer 也是；三種舊預設值（`https://app.paseo.sh`、`https://app.paseo.sh/`、`woowtech-smart:///`）改發網頁版的連結，daemon 重新載入 `config.json` 時同一條規則也成立（2 項）；自己設的 4 種值，和 5 種長得像舊預設值的字串（前後有空白、大小寫不同、少一個斜線、多一個斜線）都照用；`PASEO_APP_BASE_URL` 照用，設成 App 的 scheme 也照用。
  - `cors-defaults.test.ts`（8 項）：新 home 的 `config.json` 和 CLI 對還沒建的 home 的預設都是網頁版；自己或開發環境加的來源照算；實際起 daemon，網頁版、桌面版（`woowtech-smart://app`）和 daemon 自帶的網頁介面能連（HTTP 拿到 ACAO、WebSocket 能開），上游網頁版和長得像我們的來源（`http://`、別的 port、子網域、`smart.woowtech.io.evil.test`、`woowtech-smart-web.pages.dev` 等）都被拒；沒列任何來源的 home、`[]` 在 daemon 重新載入之後、沒有 `daemon.cors` 的 `config.json`，都不放行網頁版。
  - `woowtech-cors-origins.test.ts`（8 項）：只拿掉上游網頁版，不補任何來源；環境變數 `PASEO_CORS_ORIGINS` 和重新載入也一樣；網頁版跟上游並列時留下網頁版。
  - `session/daemon/woowtech-offer-redaction.test.ts`（3 項）：daemon 診斷裡的 `#offer=` 後面被遮成 `[redacted]`（引號、JSON、標記裡，任何主機的連結都一樣），舊 App 連結照樣整段遮。
  - Hub 開關的測試在第 28 節。
- CLI：`commands/daemon/pair.app-link.test.ts`（3 項：新 home、上游預設的 home 和 0.8.1 寫著 `woowtech-smart:///` 的 home 都產生網頁版連結）、`utils/daemon-target.app-link.test.ts`（1 項）。
- App，`runtime/`：`woowtech-offer-link.test.ts`（16 項）、`woowtech-host-confirmations.test.ts`（33 項）、`woowtech-pairing-confirmation.test.ts`（7 項）、`woowtech-pairing-link.test.ts`（17 項）、`woowtech-pairing-address-bar.test.ts`（5 項）、`woowtech-localhost-probe-policy.test.ts`（17 項）、`woowtech-probe-guard.test.ts`（8 項；真的 `HostRuntimeStore`：撞到已存主機時問、拒絕時 registry 不變）、`woowtech-host-label.test.ts`（11 項）；`hosts/`：`woowtech-confirm-arming.test.ts`（26 項）、`woowtech-host-confirmation-sheet.test.tsx`（19 項）、`woowtech-this-computer-action.test.ts`（6 項）；`desktop/components/woowtech-pairing-fingerprint.test.tsx`（3 項）、`pair-device-section.relay-off.test.tsx`（2 項）；`components/pair-link-modal.app-link.test.tsx`（5 項）、`pair-scan.app-link.test.tsx`（8 項）；`i18n/woowtech-copy.test.ts`（9 項）；`diagnostics/woowtech-offer-redaction.test.ts`（3 項）；`navigation/woowtech-welcome-host-online.test.ts`（4 項）。熱檔測試 `runtime/host-runtime.test.ts`（73 項）不改，但整個檔要過。
- 守門 `woowtech/pairing.test.mjs`（13 項）：1 新 home 的連結是網頁版的根網址加 offer；2 網頁版拿到連結時 offer 只在 fragment、`search` 是空的，`src/app/index.tsx` 還在；3 舊 QR Code 的 App 連結仍進啟動畫面（iOS、Android 的 scheme 註冊照舊）；4 `OfferLinkListener` 把每個連結交給 `handlePairingLink`，不在條件裡、沒有平台判斷；5 早期預設的 `app.baseUrl` 會遷移，其他值不動；6 新 home 只放行網頁版這一個網頁來源；7 內部測試版的 home 不再放行上游網頁版；8 出貨的原始碼沒有 `app.paseo.sh`；9 連結用 `BRAND_WEB_APP` 的 origin，只有 `brand-web-app.ts` 寫出它的主機；10 `onboard` 的第二個下一步是網頁版；11 `bootstrap.ts` 的固定 CORS 清單沒有網頁版；12 補主機名稱用正常的 `server_info`，有 hydration 和世代的保護；13 host label 的冷啟動預算只在第一個整合案例。
- 守門 `woowtech/pairing-confirmation.test.mjs`（8 項，每項附突變 fixture）：1 掃描器和貼上欄位先問再連；2 `handlePairingLink` 本體裡清網址列、問、匯入的先後；3 會存主機或解析 offer 的每個 API 只准白名單裡的檔案呼叫（`upsertConnectionFromOfferUrl`、`upsertConnectionFromOffer`、`upsertRelayConnection`、`probeAndUpsertConnection`、`upsertDirectConnection`、`probeAndUpsertDirectConnection`、`probeAndUpsertRemoteSshConnection`、`upsertConnectionFromListen`、`ConnectionOfferSchema.parse`，各有自己的白名單）；4 `_layout.tsx` 不帶條件地掛一個確認畫面；5 `host-runtime.ts` 在探測之後問，而且 `runBoot` 裡 `if (!shouldAutoProbeLocalhost()) return;` 要在 `this.bootstrapConfiguredOverride(` 和 `this.bootstrapDefaultLocalhost(` 之前，整個檔沒有別處呼叫這兩個；6 直連和 SSH 表單被拒絕時安靜關閉；7 「連到這台電腦」的端點跟開機探測的 `LOCALHOST_FALLBACK_ENDPOINT` 相同；8 確認 store 在執行期不匯入 `host-runtime`（只准 `import type`）。它讀 `packages/app/src` 全部非測試檔（約 3 秒），CI 的 `node --test woowtech/*.test.mjs` 會跑到；上游合併帶進新的加主機入口時第 3 項會失敗，白名單在檔內的 `ALLOWED_CALLERS`。
- 守門 `woowtech/hub-gate.test.mjs`（7 項）：Hub 開關，見第 28 節。
- 診斷報告：`diagnostics/woowtech-offer-redaction.test.ts`（App）和 `session/daemon/woowtech-offer-redaction.test.ts`（daemon）檢查 `#offer=` 後面被遮成 `[redacted]`。
- 已測和沒測：這些是單元、jsdom 和行程內 daemon 的測試。需要在真的瀏覽器和裝置上看一次的，列在「接下來」的實機驗收。

上游合併後要再確認：

```bash
npm run build:server   # 守門從原始碼跑，但跨套件的匯入讀 dist
node --test woowtech/*.test.mjs
(cd packages/protocol && npx vitest run src/brand-pairing.test.ts --bail=1)
(cd packages/server && npx vitest run src/server/pairing-link.test.ts src/server/cors-defaults.test.ts src/server/woowtech-cors-origins.test.ts src/server/session/daemon/woowtech-offer-redaction.test.ts --bail=1)
(cd packages/cli && npx vitest run src/commands/daemon/pair.app-link.test.ts src/utils/daemon-target.app-link.test.ts --bail=1)
(cd packages/app && npx vitest run --maxWorkers=1 src/runtime/woowtech-offer-link.test.ts src/runtime/woowtech-host-confirmations.test.ts src/runtime/woowtech-pairing-confirmation.test.ts src/runtime/woowtech-pairing-link.test.ts src/runtime/woowtech-pairing-address-bar.test.ts src/runtime/woowtech-localhost-probe-policy.test.ts src/runtime/woowtech-probe-guard.test.ts src/runtime/woowtech-host-label.test.ts src/runtime/host-runtime.test.ts src/hosts/woowtech-confirm-arming.test.ts src/hosts/woowtech-host-confirmation-sheet.test.tsx src/hosts/woowtech-this-computer-action.test.ts src/desktop/components/woowtech-pairing-fingerprint.test.tsx src/desktop/components/pair-device-section.relay-off.test.tsx src/components/pair-link-modal.app-link.test.tsx src/components/pair-scan.app-link.test.tsx src/i18n/woowtech-copy.test.ts src/navigation/woowtech-welcome-host-online.test.ts src/diagnostics/woowtech-offer-redaction.test.ts --bail=1)
```

- 守門的出貨原始碼掃描失敗時，看新出現的地方是誰在用：預設值改用 `BRAND_PAIRING` 或 `BRAND_WEB_APP`，給人看的文字改成我們的。
- 上游改了 `encodeOfferToFragmentUrl` 的組法或 `config.ts` 的 `app.baseUrl` 解析：保持連結是 `https://smart.woowtech.io/#offer=…`，舊 scheme 仍進 index。
- 挑上游 364e6456e（連同它依賴的 e1c769c0）時：改用上游的 `HostConfirmations` 和 `HostConfirmationSheet`，`_layout.tsx` 那一行會衝突（改用上游的，再補回 fork 的部分）。fork 加的部分改成補丁：防誤按、中繼警語和「（無 TLS）」、瀏覽器警語、金鑰改變擋下和向 daemon 核對、主機 ID 改變的確認、兩種直連的確認、欄位驗證、繁中文字、去重和清 hash。之後刪掉 fork 的確認模組，`pairing-confirmation.test.mjs` 的白名單也要改。
- 上游改到 `runBoot`（`bootstrapConfiguredOverride`、`bootstrapDefaultLocalhost` 或它們前面的條件）或 `probeAndUpsertConnection`：保留我們的兩處 hook，`pairing-confirmation.test.mjs` 第 5 項會擋掉漏接的情況（`runBoot` 要保持「提早 return」的形狀，不能改回 `else if`）。
- 升級 expo-router：守門直接讀 `expo-router/build/fork/extractPathFromURL`，搬家時會失敗。確認新版仍把 `woowtech-smart:///` 對到 index，再改守門的路徑。
- 上游新增 `src/app/+native-intent.tsx`、改了 `src/app/index.tsx`，或把 index 放進 `Stack.Protected`：舊的 App 連結可能不再落在啟動畫面，要在模擬器上用 `xcrun simctl openurl` 和 `adb shell am start` 重新確認。
- 上游在新 home 的 CORS 預設或 `bootstrap.ts` 的固定清單加回網頁版：`cors-defaults.test.ts` 和守門會失敗。
- 上游改寫 `resolveCorsAllowedOrigins`（例如多一個來源）：`withoutUpstreamWebApp` 要包住最後的回傳值，接點不見時 `woowtech-cors-origins.test.ts` 和守門的 CORS 那一項會失敗。
- 上游新增的 Hub 測試或程式：見第 28 節的「上游合併後要再確認」。

### 20. 暫停工作區自動命名與 Git metadata 生成

- 依 owner 的 D4 修正，daemon 暫時完全停用工作區的 LLM 自動命名，不做開關。上游會把第一則 Agent 提示與附件交給 metadata provider，可能與使用者操作的 provider 不同；先停止這條額外內容傳送與額度消耗路徑，之後再另做明確開啟、只用同一家 provider 的功能。
- 政策在 `packages/server/src/server/woowtech-metadata-policy.ts`。`WorkspaceAutoName` 的 directory/worktree 入口都在排程前拒絕：沒有 timer、沒有 generator、provider snapshot 列舉、instructions 載入或 structured generation。新舊 home 一樣關閉，不讀任何命名設定，也不從既有 metadata provider 清單推定使用者同意。
- 保留建立時的名稱、初始 prompt title 與分支；不回改以前的命名，不阻擋手動改名。正常 Agent 工作與 OpenCode 設定頁探測維持現狀；這不是全域禁止 provider 網路使用。
- 上游接點只有 `workspace-auto-name.ts` 的排程 gate 與 typed policy/scheduler ports，以及 `worktree-branch-name-generator.ts` 的 instructions-builder 測試 port。production bootstrap 不傳 policy override；既有上游行為測試明確注入 enabled policy 以保留原斷言，另以真正預設 OFF 的 service 驗零呼叫，不能用測試開啟值當 production 預設。
- OFF 基線與 positive control 放 `woowtech-workspace-auto-name.test.ts`；上游 `workspace-auto-name.test.ts` 僅保留 ON policy 注入，原斷言不變。合併上游後跑這兩檔與 `node --test woowtech/workspace-auto-name.test.mjs`。守門鎖住 production OFF、兩個 daemon 入口、排程前 gate 與 bootstrap 接點，並以 AST 掃 server production sources：命名 generator 只能由 `workspace-auto-name.ts` 存取。守存取而非只找函式呼叫，才能攔住 import alias、間接引用、namespace、dynamic import 與 re-export；函式宣告本身和測試不當作新 caller。
- D5 修正（F8-min）：commit 訊息與 PR 草稿的 AI 產生也先完全關閉，共用 `woowtech-metadata-policy.ts`，但使用獨立的 Git metadata policy。`git-metadata-generator.ts` 兩個入口在讀 diff、載入 metadata instructions、讀 provider 偏好、列舉 provider 或呼叫生成前直接返回既有固定文字：commit `Update files`；PR title `Update changes`、body 空字串（依 C-022 使用者決定，不再加自動產生或品牌文字）。AI 回應 schema 的 body 最小長度仍是 1；OFF 不經該 schema，真實 CheckoutSession 與本機 forge port 測試確認空 body 可以送到建立 PR 路徑。
- 手填 commit 訊息與 PR 文字照舊使用（維持原有 trim）；PR 只有一欄空白時只補空欄。真正的 Git commit、push、建立 PR 流程不變。沒有 env/home 開關，不清除既有磁碟設定；未來明確 provider 選擇與手寫介面依 F8 計畫另做，這次不新增。
- metadata 設定頁保留，用 fork copy 覆寫總說明與三段模型提示，明說完整 Smart daemon 仍停用生成，其他相容主機依其自身政策，可能呼叫模型與使用額度；儲存偏好不改變主機的啟用政策。比隱藏頁面更少改動，也讓使用者知道舊設定仍保留。專案設定的後設資料區塊亦說明指令保存在連線主機，是否用於生成由該主機決定；表單與磁碟設定不變。繁中使用「後設資料」及「提交訊息」，英文與其他語系使用英文；不改上游語系檔或 OpenCode 探測流程。
- Git metadata 測試放 `session/checkout/woowtech-git-metadata.test.ts`：預設 OFF 零呼叫、固定值、原 instructions builder 接點、明確 ON 的 positive control，以及真實 handler 的手填／部分手填行為。handler 測試只寫臨時 Git repo 與本機 bare remote，forge 用 typed fake，不發外部請求。原 `git-metadata-generator.test.ts` 僅注入 ON policy 保留原斷言；`session.test.ts` 在既有 mock 區塊以測試端 ON 覆寫保留 prompt 行為測試（C-022 明確核准的既有 mock 例外）。production `session.ts` 不傳 override，守門禁止測試用 policy 覆寫出現在 server production source：提供 policy 的物件成員（屬性、簡寫、方法、getter、有值的 class field）、對同名成員的 `=`、`??=`、`||=`、`&&=`、解構和參數的預設值（`const { name = … } = deps`、`{ name: local = … }`、`(name = …)`），以及用字串寫出 policy 名稱（`defineProperty`、`Reflect.set`、computed key）都算覆寫；唯一放行的是 `x.name = options.name ?? <fork policy>`，也就是 `WorkspaceAutoName` 建構子的接線。字串相加組出的名稱（`deps["isGeneration" + "Enabled"]`）和區域變數的初始值（`const name = deps.name ?? …`）不在範圍內；生成器入口那一行由第 2 項的 regex 釘住。合併上游後務必逐檔跑這兩檔與 fork OFF suite；不要只跑 generator 單元測試而漏掉 Session 接線。另跑 `node --test woowtech/git-metadata.test.mjs woowtech/workspace-auto-name.test.mjs` 鎖住兩個 gate、policy 預設與 production 接點；`woowtech-copy.test.ts` 守住限定語系政策、placeholder 與頁面文案接點。

- 主機相容範圍：以上 hard-OFF gate 由本 repo 的完整 Smart daemon 提供。Agent Connect 若使用官方 server 加品牌／PID／builtin patch，不會因為套用相同 builtin 而帶入此政策；不能從 Web 品牌或外掛版本推定 host 已停用生成。Metadata 與專案頁文案須區分完整 Smart 主機和其他相容主機；後者依自身政策，可能呼叫模型及使用額度。此文案更正不改任何 server policy，也不替 Agent Connect 的 Paseo target 新設 OFF 規則。

### 21. 附件上傳撐過重連

- 現象（2026-09-27 Android 輪次，`logs/integ0927-android-u-attach.txt`）：檔案挑選器開超過 daemon 的 socket lease，daemon 斷線；選好檔案時 App 正在重連，上傳中的附件轉一下就消失，沒有錯誤，daemon 也沒收到檔案。logcat 是 daemon 回的「Upload chunks arrived before file begin.」。挑選器只開 20 秒時正常。
- 原因在上游的 client（`packages/client/src/daemon-client.ts` 的 `uploadFile`）：連線中（`connecting`）時，`file.upload.request` 這則 JSON 會排進送出佇列，但 FileBegin 等二進位框不排隊。App 的 client 設了 `suppressSendErrors`，所以 FileBegin 被默默丟掉；第一個 chunk 前連線剛好完成，佇列補送 request，chunk 照送，daemon 就回那個錯誤。App 收到失敗只在 catch 裡跳 toast，並把上傳中的附件拿掉；裝置輪次沒看到任何錯誤訊息。上游 main（`30178c4f5`）這兩處都沒改。
- 修法：
  - client：`uploadFile` 先等連線完成（`waitUntilConnected`，只在 `connecting` 時等，逾時跟送出佇列一樣），整個檔案都走同一條連線；沒連線、連線失敗或逾時就回 `DaemonConnectionError`，什麼都不送。上游檔 +40 行，註解 `woowtech smart:`。
  - App：`composer/woowtech-upload-reconnect.ts`。上傳因為連線中斷（`DAEMON_CONNECTION_LOST`、「Transport not connected」或 socket 已關的「WebSocket not open」）失敗時，附件留在上傳中，等這台主機的 client 重新連上（同一個 client 自己重連，或 host runtime 換成新的 client，最多等 60 秒）再重送，一個檔案最多送 3 次。其他錯誤、逾時和等不到主機照舊失敗。接點是 `composer/actions.ts` 的 `uploadFileAttachments`（多一個 `reconnect` 參數）和 `composer/index.tsx` 的 `uploadSelectedFiles`。
  - 最後還是失敗時，連線中斷的錯誤改顯示「與主機的連線中斷，檔案沒有上傳。主機連回來後請再加入一次。」（`woowtech.composer.uploadConnectionLost`，只有繁中和英文）。
  - 順手修上游的 key：composer 在 client 不在時 toast `composer.errors.daemonClientDisconnected`，但這個 key 不存在，畫面會顯示 key 本身；改用 `common.errors.daemonClientDisconnected`。
- 檔名含 `#`、`?`、`%` 的附件（RC 驗收發現）：上游的 `pathToFileUri` 直接把路徑接成 `file://…`，解析網址的地方（`URL`、fetch、expo-file-system）會把 `shot#1.png` 讀成 `shot`，`100%.png` 直接出錯，`a%20b.png` 被當成 `a b.png`。現在這三個字元先做百分比編碼，`fileUriToPath` 照舊解回來；其他路徑的 URI 不變（`attachments/utils.ts`）。手機版附件的預覽網址原本自己接 `file://`，改用同一個函式（`native-file-attachment-store.ts`）。
- 桌面版的副檔名（9/30 RC-D-12c1，第 25 節）：主程序照副檔名命名附件的複本，只收 1～16 個英數字（`packages/desktop/src/features/attachments.ts` 的 `normalizeExtension`），否則丟英文錯誤、還帶出本機路徑。上游在檔名沒有副檔名時拿整條來源路徑找最後一個點，檔案放在名稱有點的資料夾（`~/.config/tool/Makefile`）就得到 `.config/tool/Makefile`。`desktop/attachments/woowtech-attachment-extension.ts` 只看最後一段，而且只回主程序收的副檔名；`desktop-attachment-store.ts` 的 `extensionForAttachment` 檔名和來源路徑都經過它。10/8 在 Mac 驗收版實際用開檔對話框選檔，發現另一條路還是壞的：「上傳檔案」（`hooks/use-file-picker.ts` → `attachments/selected-file.ts`）和「新增圖片」（`hooks/image-attachment-picker.ts`）用的是上游 `attachments/file-types.ts` 的 `getFileExtension`。它把整串在第一個 `#`、`?` 切斷再找最後一個點：本機的 `shot#1.png`、`what?.png` 被當成不是圖片，選的那批圖整批沒加上，畫面上也沒有提示；`.config-test/x/Makefile` 則得到 `.config-test/x/makefile`，跳出英文錯誤。`getFileExtension` 改由 `pathExtension` 回答：先用完整的檔名，沒有副檔名才去掉 `?query`、`#fragment` 再試，所以上游測的 `/tmp/screenshot.PNG?cache=1` 仍然是 PNG；兩次都只看最後一段、只回主程序收的副檔名。
- 還沒做：上傳最後失敗時附件仍會從 composer 消失，只留 toast。要照 `docs/testing.md` 的 fallible action 規則把失敗的附件留在原處、可以重試，要另外做 composer 的 UI。
- 測試：`packages/client/src/daemon-client.test.ts` 加了兩個（連線中開始的上傳在連上後送出完整的 begin、chunk、end；沒連線時什麼都不送並回連線錯誤）；`composer/woowtech-upload-reconnect.test.ts`（重送、不重送的錯誤、等不到主機、次數上限、等 client 重連或換 client、訊息翻譯）。裝置上的重連重送在定向輪（integration-0928）驗過，見「驗證紀錄」。

### 22. 廠商標誌改用文字徽章（品牌合規）

- 原因：Anthropic 的條款不准把它的名稱或標誌當成產品自己功能的名稱，使用標誌也要書面許可。owner 在 2026-09-27 先把 Claude 標誌換成文字徽章，2026-09-29 決定所有廠商都照這個做法，不逐家做法律審查。git 平台（GitHub、GitLab、Gitea、Forgejo、Codeberg）的圖示保留（2026-09-30 起 GitLab 改用徽章，第 24 節）。owner 之後要逐家查能不能用（上游 Paseo 都用標誌），查過可以用的廠商會改回上游的標誌，做法見下面「改回上游標誌」。
- 徽章：圓角方框裡是廠商名稱的縮寫，一個大寫字母，或大寫加一個小寫（C、Cx、Gh、Ge），線條用呼叫端傳進來的顏色（主題的前景色或次要前景色）。沒有廠商的標誌，也沒有廠商的代表色（Claude 的 #D97757 這類）。
  - 字母是路徑畫的單線字形，不用 `<text>`：iOS、Android 和網頁不必靠字型，畫出來都一樣。viewBox 24 裡，一個字母高 10；兩個字母高 8.5，放不進方框時再縮，但至少 7（12 px 時 3.5 px），線寬至少 1.8。
  - 廠商名稱照舊用文字顯示在徽章旁邊，所以縮寫可以重複；內建 7 家在模型選單裡並列，縮寫都不同。
- fork 檔 `packages/app/src/components/icons/vendor-badge.ts`：方框、字形、縮寫表（`VENDOR_MONOGRAMS`，依 provider id、ACP 圖示 id、終端機設定檔圖示、桌面版編輯器 id）和 SVG 字串。沒列在表上的 id 用 id 的第一個英文字母。`vendor-badge-icon.tsx` 是 react-native-svg 的元件；`claude-badge.ts` 只剩 `CLAUDE_BADGE_SVG` 和哪些 id 算 Claude。
- 哪一家顯示徽章、哪一家顯示上游標誌，是 `woowtech/vendor-marks.mjs` 的資料：每一家一筆，`show` 是 `"badge"` 或 `"upstream"`，另外列出它的圖示檔（`files`）、在 `acp-provider-icons.ts` 的項目（`acpIcons`）和標誌路徑資料的開頭（`logoPaths`，守門用）。`woowtech/tools/write-vendor-badges.mjs` 照這份資料寫檔：顯示徽章的廠商，圖示元件改成 `createVendorBadgeIcon("<id>")`、vendored `.svg` 寫成徽章、ACP 項目寫成 `vendorBadgeSvg("<id>")`、桌面版的 PNG 刪掉；顯示上游標誌的廠商，這些檔和 ACP 項目從 `UPSTREAM_REF`（`130705c02^`，fork 改任何廠商圖示之前的最後一個 commit；除了 Claude 以外內容跟 main `fde226d05` 相同）原樣還原。`--check` 只檢查。
- 用到它的上游檔：
  - `components/icons/{claude,codex,copilot,opencode,pi,omp,minimax,discord}-icon.tsx`：整個換成 `createVendorBadgeIcon("<id>")`，匯出名稱不變，`provider-icons.ts` 的內建對照不用改。Discord 那個沒有地方在用（第 10 節拿掉了 Discord 連結），換掉是為了不出貨它的路徑資料。
  - `assets/acp-provider-icons.ts`：由上面的工具寫，不要手改。repo 裡沒有上游的產生器，上游每次都手改它；合併時上游新增的一筆會帶廠商的 SVG，守門會擋：在 `vendor-marks.mjs` 加那一家，再跑工具。
  - `assets/acp-provider-icons/*.svg`（37 個）、`assets/icons/{claude,codex}.svg`：沒有程式讀，留著是為了合併上游時不衝突，內容由工具寫。
  - `components/provider-icon-name.ts`（+5／-3 行）：已知的 id（內建、ACP、終端機設定檔）先於主機快照的 SVG，主機替這些 id 送來的 SVG 不會用到。
  - `components/provider-icons.ts`（+4／-1 行）：主機送來的 SVG 不畫，改畫這個 provider 的徽章。放在繪製這一層、不放在 `resolveProviderIconName`，是因為上游的 `providers-snapshot.test.ts` 用解析結果裡的 SVG 判斷哪一份快照生效。
- 主機送來的 SVG：外掛 provider 或自訂 provider 的圖示是執行時才拿到的內容，可能是任何廠商的標誌，App 認不出來，所以一律不畫，改畫徽章：縮寫表有的用表（`codex-acp` 顯示 Cx），沒有的用 id 的第一個字母（外掛範例 `direct-example` 顯示 D）。代價是外掛自己設計的圖示看不到（協調者 2026-09-29 同意）。原本「外掛用別的 id 帶 Claude 標誌時照樣顯示」的例外取消。沒有送 SVG 的未知 provider 照舊顯示機器人圖示。
- 桌面版「在…中開啟」：上游其實有出貨編輯器標誌，`packages/desktop/assets/editor-targets/` 的 7 張 PNG（VS Code、Cursor、Zed、WebStorm、Android Studio、Antigravity、Finder），由 electron-builder 打包成 `editor-target-icons`，執行時讀檔。現在：
  - 7 張 PNG 刪掉。`electron-builder.yml` 不改：來源資料夾不在時 electron-builder 只記一行 `file source doesn't exist` 警告，照常打包；哪天某家改回上游標誌，還原它的 PNG 就會打包進去。
  - `runtime.ts` 的 `loadBundledIcon` 改呼叫 fork 檔 `features/editor-targets/woowtech-editor-icons.ts`（+3／-3 行）：PNG 在就照上游顯示圖片，不在就回傳 `{ kind: "badge", vendor }`，App 用同一個徽章畫；Finder 用資料夾符號（Explorer、Files 本來就用它）。
  - 圖示多一種 `badge`：桌面版的 `target.ts`、App 的 `desktop/host.ts` 和 `workspace/desktop-open-targets.ts`；`components/icons/editor-target-icon.tsx` 畫徽章。
  - 上游本來就沒有標誌的編輯器（VSCodium、VS Code Insiders、JetBrains 各 IDE、Kiro、Trae 等）照舊是終端機符號。
- 改回上游標誌（例如 Cursor 查過可以用）：
  1. `woowtech/vendor-marks.mjs` 裡 `cursor` 那一筆的 `show: "badge"` 改成 `show: "upstream"`（一行）。
  2. `node woowtech/tools/write-vendor-badges.mjs`：從 `UPSTREAM_REF` 還原 `acp-provider-icons/cursor.svg`、桌面版的 `editor-targets/cursor.png`，並把 `acp-provider-icons.ts` 的 `cursor` 項目換回上游的 SVG。
  3. `node --test woowtech/*.test.mjs`，再照驗證流程跑 App、桌面版的測試與 typecheck。守門會照資料自動放行這一家的檔案，同時繼續擋其他廠商。Claude 也一樣：改 `claude` 那一筆，守門裡 Claude 專用的三項會自動略過。
  - 改回徽章：把 `show` 改回 `"badge"` 再跑一次工具。
  - 解析和繪製的程式不用改：內建 provider 看圖示元件檔，ACP 看 `acp-provider-icons.ts`，桌面版看 PNG 在不在；主機送來的 SVG 不論哪一家都畫徽章。
- 顯示上游標誌的廠商（2026-09-30，逐家研究的第一部分）：
  - 依據：協調資料夾的 `coord/reports/logo-usage-research.md`（不在 repo 裡）§2.0、§2.2、§3.1 (a)。這 13 家都判 A：圖示是廠商或專案作者自己送進官方 ACP registry 的（作者本人加的 Gajae Code 例外，它不在 registry，是作者在上游 PR #3471 加的），而且找不到相反的規則。registry 要求圖示用 `currentColor`，就是設計來讓 ACP 客戶端照主題色顯示，跟我們的畫法相同。上游的檔案就是 registry 的檔案，工具從 `130705c02^` 原樣還原，沒有下載任何檔案。
  - 13 家與判定：
    - agoragentic（Agoragentic 本人送）、autohand（創辦人送）、crow（作者本人）、dirac（dirac-run）、fast-agent（作者本人）、nova（主要貢獻者）、sigit（第二大貢獻者）、stakpak（Stakpak 工程師重送）、vtcode（作者本人）：A（registry）。
    - cortex-code（Snowflake 員工送）：A（registry，弱）；另外不能把 Snowflake、Cortex 放進自家產品名。
    - dimcode（ArcShips）：A（registry）；條款只禁止會造成混淆的用法。
    - qoder（Qoder 開發者送）：A（registry）。
    - gajae-code（`gjc`）：A（作者本人），作者的 README 把 Paseo 列為支援的客戶端。
  - 條件（研究 §2.2 的 R 條件）：用 registry 原檔；照主題色顯示；旁邊有 agent 名稱，不暗示背書或合作；registry 更新時跟著更新；廠商要求撤下時改回徽章。
  - 「旁邊有 agent 名稱」的現況（只讀程式，沒有改）：
    - 有名稱：設定頁的供應商列表、新增 ACP 供應商的目錄（圖示＋名稱＋版本＋說明）、模型選單的供應商列和供應商頁的標題（混合清單的模型列寫「供應商 · 說明」）、匯入工作階段的供應商篩選、用量卡、指令選單的模型路徑。
    - 圖示旁是標題，不是 agent 名稱：側欄的 Agent 列（對話標題）、工作區的 Agent 分頁（對話標題；供應商名稱只在副標題「{供應商} agent」和 tooltip）、子 Agent 列和分頁（子 Agent 名稱；分頁副標題有供應商）、排程列（排程標題）、匯入工作階段的列（工作階段標題）、composer 的模型按鈕（模型名稱）。終端機設定檔顯示的是使用者自己取的設定檔名稱。
  - 哪一家要求撤下，就把它在 `woowtech/vendor-marks.mjs` 的 `show` 改回 `"badge"`（一行）再跑工具。
  - 其他廠商繼續顯示徽章，等 owner 決定條件怎麼做：junie、zed、webstorm、android-studio 要先加商標歸屬聲明或改標籤；研究 §3.1 (b) 的 opencode、cursor、cline、kilo 要先核對跟官方素材一致；(c) 的 codex、vscode、gemini、antigravity、grok、mistral-vibe 要換官方檔或改色（工具只能還原上游檔）；B、C 兩類照研究維持徽章。
- 主題：內部名稱 `claude` 的深色主題改叫「陶土」，英文 Terracotta。
  - 名稱寫在 fork 檔 `i18n/theme-copy.ts`，跟 `support-copy.ts` 一樣由 `brand.ts` 在載入翻譯時套用，不改上游的語系檔：繁中和簡中「陶土」、英文 Terracotta、日文テラコッタ、韓文테라코타、西班牙文和葡萄牙文 Terracota、法文 Terre cuite、俄文 Терракота、阿拉伯文 تيراكوتا。上游之後新增的語言顯示英文。
  - `zh-TW.ts` 不用重新產生：產生器照舊留英文（`zh-tw-untranslated.mjs` 的 `KEEP_ENGLISH` 把這個 key 從「主題名稱」移到「載入時替換」那組），顯示時換成「陶土」。
  - id、unistyles 名稱 `darkClaude` 和顏色（強調色 #d97757、代表色 #D97757）都不變，已經選了這個主題的人設定照舊。
- 刻意沒改的：
  - git 平台的圖示（owner 決定保留；2026-09-30 起 GitLab 改用徽章，GitHub 和 Codeberg 只畫純黑或純白，第 24 節）。
  - 檔案總管的檔案類型圖示（`components/material-file-icons.ts`，material-icon-theme 的程式語言和工具圖形）：owner 在 2026-09-30 決定換掉 8 個，第一階段審查依所有者原文再換掉 Astro、Gradle、GraphQL、Lua 4 個，其餘保留，見第 24 節。
  - `packages/app/assets/images/editor-apps/*.png`：上游放在 App 套件裡的編輯器標誌，App 沒有任何地方引用，不會打包；上游官網引用其中的 `finder.png`。
  - 上游官網 `packages/website`（我們不部署，第 18 節）。
- 測試（App 和桌面版的測試不看哪一家顯示什麼，改回上游標誌時不用改測試；照資料檢查的都在守門）：
  - `components/woowtech-vendor-badge.test.ts`：縮寫表和沒列在表上的 id；每一種大寫、大寫加小寫都放得進方框並留邊，字高和線寬不低於上面的下限，而且置中；SVG 只用 currentColor；徽章元件在四種圖示尺寸（12、14、16、20）和淺色、深色主題的前景色下畫出正確的縮寫；ACP 目錄的每一家就算主機送了 SVG 也畫目錄自己的圖示；其他 provider 的主機 SVG 畫成徽章；每個 ACP 圖示 id 都有縮寫。
  - `components/woowtech-claude-badge.test.ts`：Claude 的徽章是 C；`claude-acp` 不論主機有沒有送 SVG 都跟 `claude` 同一個圖示。
  - 上游的 `provider-icons.test.ts`：主機 SVG 的預期值改成徽章（註解 `woowtech smart:`）。`provider-icon-name.test.ts`、`providers-snapshot.test.ts` 不用改。
  - e2e `plugin-provider-icons.spec.ts` 的 helper：設定頁、新工作區的模型選單、窄版和既有 Agent 的 composer 都畫 `direct-example` 的徽章，而且沒畫外掛 `icon.svg` 的路徑。本機沒跑（要 Metro 和 daemon），交給 CI。
  - 桌面版 `features/editor-targets/woowtech-editor-icons.test.ts`：用暫存資料夾，PNG 不在時編輯器是徽章、Finder 是資料夾，PNG 在時照上游回傳圖片。
  - `i18n/woowtech-theme-copy.test.ts`：陶土、Terracotta；每種語言的主題名稱都不含 Claude（含各語言的音譯，例如西文的 claudio）；id、unistyles 名稱和顏色不變。
  - 守門 `woowtech/claude-badge.test.mjs`（沿用檔名，範圍擴大到所有廠商，照 `vendor-marks.mjs` 檢查）掃 App（`src`、`assets`、`public`、`plugins`）、桌面版（`src`、`assets`）、server 和 CLI 出貨的檔案：
    1. Claude 顯示徽章時，不准出現 Claude 標誌的兩份路徑資料；其他顯示徽章的廠商也不准出現各自的標誌路徑資料（取自上游，去掉空白和逗號後比對開頭）。
    2. Claude 顯示徽章時，Claude 的圖示檔不准寫死顏色（hex、`rgb()`、`hsl()`），兩個 `.svg` 和 ACP 那一筆等於 Claude 的徽章。
    3. 每個廠商圖示檔都跟資料一致：顯示徽章的是徽章（元件、`.svg`、ACP 項目），PNG 不在；顯示上游標誌的跟 `UPSTREAM_REF` 逐位元組相同。徽章檔不准寫死顏色。
    4. 上游出貨的每個廠商圖示（vendored `.svg`、桌面版 PNG、ACP 項目）都要在資料裡，而且只屬於一家。
    5. 只有白名單的檔案可以有 SVG 路徑資料：徽章的字形、4 個 git 平台標誌（GitLab 改成徽章後由資料檢查）、WOOW 標誌、齒輪、勾和叉、檔案類型圖示、Mermaid、終端機字形，每一項寫了理由；顯示上游標誌的廠商的檔案自動放行。白名單的檔案不再畫圖時也會失敗。
    6. 出貨的點陣圖只能是我們自己的圖示（App、favicon、PWA、桌面版）和資料放行的廠商標誌；`editor-apps` 的編輯器標誌不准被引用。
    7. 只有白名單的地方可以渲染 SVG 文件（`SvgXml`、`SvgCss`、`SvgIcon` 等）：provider 圖示、ACP 目錄、檔案類型圖示、使用者自己的專案圖示、配對 QR Code。上游 main 的 `usage/source-icon.tsx`（用量來源的 SVG）這類新地方合併進來就會失敗，要先決定怎麼換成徽章。
    8. 主機替已知 provider 送 SVG 時解析結果不是那份 SVG，`provider-icons.ts` 在主機 SVG 的位置畫徽章。
    9. 每種語言的主題名稱都不含 Claude（含音譯），繁中「陶土」、英文 Terracotta，`theme.ts` 的 id 和 unistyles 名稱不變。
  - 變異測試（2026-09-30，在 `c057fae60` 上）：每次只改一處，跑 `claude-badge.test.mjs` 和 `icons.test.mjs`（共 18 項），看它變紅，再還原，每次還原後樹都是乾淨的：
    - 放回上游的 Codex 元件：2 項失敗（標誌路徑、圖示檔跟資料不符）。
    - `acp-provider-icons.ts` 的 Cursor 那一筆放回上游的 SVG：3 項（標誌路徑、圖示檔、畫圖白名單）。
    - 放回桌面版的 `cursor.png`：1 項（圖示檔）。
    - `provider-icons.ts` 改回畫主機的 SVG：1 項。
    - 繁中的主題名稱改回 Claude：1 項。
    - 放回上游的 Claude 元件：2 項（Claude 標誌、圖示檔）。
    - 網頁版啟動畫面放回 Paseo 的蝴蝶：2 項（畫圖白名單、Paseo 標誌）。
    - 新增一個用 `SvgXml` 的檔案：1 項（渲染 SVG 的地方）。
    - ACP 圖示資料夾多一個資料沒列的 SVG（上游的 Cursor 圖）：2 項（標誌路徑、資料沒列）。
  - 改回上游標誌的演練（同一天）：把 `cursor` 改成 `"upstream"` 再跑工具。工具改了 3 個檔（`acp-provider-icons/cursor.svg`、`editor-targets/cursor.png`、`acp-provider-icons.ts` 的 cursor 項目），內容跟 `130705c02^` 逐位元組相同。守門 18/18、App 的 5 個廠商相關測試檔 37/37、桌面版 3 檔 14/14、App 的 typecheck 都通過，程式和測試都不用改。改回 `"badge"` 再跑一次工具，樹回到乾淨。
  - 小尺寸和深淺色主題上看不看得清楚，要在實機上看，單元測試證明不了。

### 23. 帳號用量：跟隨上游，預設開啟

- owner 在 2026-11-25 決定恢復帳號用量、預設開啟；2026-11-26 的 web 對齊採用 Paseo 0.17.4 的 usage-source 外掛架構。這取代 2026-09-29 的固定關閉政策，不再保留舊 `quota-fetcher/` 與 App 的 `provider-usage/woowtech-usage-visibility.ts` gate。
- App 使用上游 `packages/app/src/usage/`：側欄用量、卡片、顯示已用／剩餘額度、釘選和主機選擇。主機設定仍可關閉用量；已有的明確關閉設定不能被升級覆寫。
- daemon 由內建 usage-source 外掛查詢各 provider，使用主機上現有登入所需的憑證；帳號 token 不透過用量回應交給網頁。`UsageSession` 保留舊 `provider.usage.list.request` 的相容回應，新版使用 `usage.list_reports`。依照上游 capability 決定可用功能，舊主機缺少新 API 時不得假裝已有用量資料。
- 每個工作階段本身的 token、context 和費用沿用 agent 事件；帳號額度與這些數字是不同來源。
- 原先斷言用量永遠隱藏、永遠不讀憑證的兩個 `woowtech/provider-usage*.test.mjs` 與 hidden E2E 已隨政策移除。對應驗證改由上游 `usage/preferences`、usage runtime、`server/session/usage/usage-session`、`server/plugins/usage-sources.e2e`，以及瀏覽器 `usage-settings`、`usage-modal`、`usage-off`、`usage-sidebar-item` 測試負責。測試使用假憑證／fixture，不使用真實帳號查詢。

### 24. 商標與第三方授權（上架合規）

- 2026-10-13 擴充：Paseo 的 Apache-2.0 全文與版權，加上行動版軟體清單 `screens/settings/mobile-third-party-licenses.json`；`woowtech-mobile-licenses-section.tsx` 提供搜尋、每頁 20 筆、一次展開一個套件全文，支援繁中／英文及螢幕閱讀器的套件名稱與展開狀態。條款保留原文，Android SDK／ML Kit 專用條款不標成開源授權。
- 第一次盤點（10/13）共 747 筆、189 份去重全文。2026-11-28 依上游 v0.18.1 重新產生：691 筆、156 份。手機的終端機已改用原生 grid（xterm 網頁版只在瀏覽器版用），舊的 terminal WebView 內嵌 bundle 項目移除。預編譯原生庫（Skia、Fresco、libavif、Hermes、NDK libc++、React Native 的 Folly／glog 等、SQLite）逐項對到 v0.18.1 的版本與平台，補上原本漏列的 Adobe DNG SDK、NDK cpu-features，以及 Hermes V1 帶進來的 Boost.Context；SQLite 的全文改成 SQLite 原始碼裡的公有領域聲明（舊版誤放 Unlicense 範本）。Hermes LLVH／dtoa 保留精確 source commit 的保守 notices，不宣稱每段原始碼都存留於 dead-stripped binary。
- 重新產生用手動 workflow `mobile-license-evidence.yml`（工具 `woowtech/tools/mobile-licenses.mjs`）：從正式版 iOS／Android bundle 的 source map、Gradle `releaseRuntimeClasspath`、Podfile.lock 與 CocoaPods acknowledgements 收集證據，和現有清單比對後產生提案與報告（run 的 Step summary）。沒有證據的預編譯原生庫照舊沿用，報告會列出來要人對版本；「Needs a person's look」的項目逐一處理後才提交，手動補的全文之後重跑會依名稱沿用。報告最前面的「Change with the list」列出要跟著清單一起改的地方：`packages/app/e2e/browser/sidebar-help.spec.ts` 寫死的總頁數（每頁 20 筆），以及授權全文裡網頁打包檢查（`woowtech/web/check-export.mjs`）還沒列的網址，要加進兩份 export-baseline（11/28 漏過這兩項，CI 和 elmomac 的預覽建置才擋下來）。清單會進網頁打包，所以改完要開 Playwright 跑一次 CI。依賴更新後重跑：`gh workflow run mobile-license-evidence.yml -f source_ref=<ref> -f brand=woowtech`。它不是舊商店安裝檔的逐位元驗證。開發快取移到外接位置時，可用 `WOOWTECH_METRO_WATCH_FOLDERS` 提供以系統 path delimiter 分隔的實際依賴根目錄，供 Metro 建立完整 file map。

- 依據：協調資料夾的 `coord/reports/logo-usage-research.md`（逐家研究，不在 repo 裡，不是法律意見）。
- owner 的決定（2026-09-30）：
  - 06:5x 同意協調者的四項建議：
    1. 規則允許使用標誌的 14 家（codex、opencode、cursor、cline、kilo、gemini、antigravity（含 agy）、grok、mistral-vibe、junie、zed、webstorm、android-studio、vscode），等 App 符合各家的條件後改回標誌。
    2. GitLab 的 forge 標誌改成文字徽章。
    3. 檔案類型圖示 go、swift、terraform、hcl、vue、sass、dart、elixir 改成通用檔案圖示。
    4. 只去問 GitHub（Copilot）、Pi 和 OMP：協調者擬稿，owner 寄出。對方同意之前維持徽章。
  - 07:0x 補充：「同意前先用徽章，後面可以改版更新再優化，目前以可以先上架為目的」。所以分兩階段：
    - 第一階段是上架前一定要有的，單獨先出：第 2、3 項和授權頁（本節，分支 `woowtech/logo-compliance-0930`）。
    - 第二階段是之後的改版，不能擋第一階段：第 1 項（`woowtech/logo-restore-0930`）。第 4 項不改程式。
- 設定的「商標與第三方授權」頁（英文 Trademarks and third-party notices）：
  - 位置：設定的 App 區段，排在「關於」後面，網址 `/settings/notices`。桌面版在側欄，手機在設定首頁的列表，點進去有返回鍵。iOS、Android、網頁和桌面版是同一份程式。
  - 內容依序：
    1. 商標：渥屋智能跟列出的公司或專案沒有從屬關係，也沒有獲得它們的贊助或背書；名稱與標誌屬於各自的所有者，只用來標示它們代表的 Agent、服務與檔案類型。
    2. Agent：顯示自己標誌的廠商，就是 `vendor-marks.mjs` 裡 `show: "upstream"` 的（目前是 13 家 ACP agent），列名稱和所有者。
    3. Git 平台：GitHub、Gitea、Forgejo、Codeberg。Forgejo 附 CC BY-SA 4.0 署名「Forgejo logo by Caesar Schinas」（照原文），另一行說明改成單色（`changes: "singleColor"`，繁中「修改：重新繪製成單色」）；Codeberg 附它的商標聲明和 CC0；Gitea 的 logo 在它 MIT 授權的 repo 裡，列進 MIT。GitLab 是徽章，不列。
    4. 檔案類型圖示：第一列說明改作（material-icon-theme 重新繪製、渥屋智能調淡顏色；改作自 CC BY-SA 標誌的圖示以同一授權分享），接著 24 個標誌（25 個圖示，React 的 .jsx、.tsx 共用一個），每個都有所有者。授權要求署名的照原文附上署名、授權連結和來源：Rust（CC BY 4.0）、PHP、R、Zig、SVG（CC BY-SA 4.0）、Ruby（CC BY-SA 2.5）、HTML5（「HTML5 Logo by W3C」，CC BY 3.0）、Nix（CC BY 4.0，NixOS 指定的 TASL 格式）。Python 附 PSF 要求放在法律聲明頁的句子；Kotlin、Apache Groovy 附各自的商標聲明。Haskell、Markdown 的標誌屬公眾領域。
    5. MIT 授權：material-icon-theme（Copyright (c) 2025 Material Extensions）、JS、TOML、Gitea 標誌的版權行，加上 MIT 授權全文（MIT 要求隨附）。
  - 名稱、所有者、署名和授權條文照原文，不翻譯；標籤（所有者、授權、來源、修改）、段落標題和說明有繁中和英文（`woowtech.thirdPartyNotices`，其他語言顯示英文）。不是任何所有者原文的字也翻譯：公眾領域（`LICENSES.publicDomain` 用 `nameKey`，不是授權名稱）、渥屋智能改了什麼（`changes`）、MIT 段作品標題裡的「標誌」（`logo: true`，繁中「JS 標誌」）。文字可以選取，方便複製授權網址。
  - 署名的核對：每一項都讀過來源頁原文（2026-09-30），存在協調資料夾外的 `logs/logo-s1-sources/`。研究沒列、原文卻要求署名的有 4 項，已經補上：Nix（CC BY 4.0）、SVG（W3C 的 CC BY-SA 4.0，署名「W3C SVG Logo」）、JS logo 和 TOML logo（MIT）。
  - 檔案：
    - 資料 `screens/settings/woowtech-third-party-notices.ts`：商標與圖示的資料來源（`VENDOR_MARK_NOTICES`、`FORGE_MARK_NOTICES`、`FILE_TYPE_MARK_NOTICES`、`GENERIC_FILE_ICONS`、`MIT_NOTICES`、`MIT_LICENSE_TEXT`），和組出整頁文字的 `buildThirdPartyNotices(t)`。
    - 畫面 `screens/settings/woowtech-third-party-notices-section.tsx`：跟其他設定頁一樣用 `SettingsSection` 和卡片；每段的用途放在標題旁的 info 提示，改作說明和商標聲明是卡片裡的列，一定看得到。
    - 上游檔的接點（註解 `woowtech smart:`）：`utils/host-routes.ts` 的 `SETTINGS_SECTION_SLUGS` 加 `"notices"`；`screens/settings-screen.tsx` 的 `SIDEBAR_SECTION_ITEMS` 加一列（lucide 的 `Scale`），區段的 switch 加 `default`，交給 fork 的 `renderWoowtechSettingsSection`（在 `woowtech-third-party-notices-section.tsx`）。用 `default` 而不是再加一個 `case`，是因為那個函式的 complexity 已經是 lint 的上限 20。
  - 新增一筆（例如第二階段把 codex 改回標誌）：
    1. `woowtech/vendor-marks.mjs` 把它改成 `show: "upstream"`，跑 `node woowtech/tools/write-vendor-badges.mjs`。
    2. `node --test woowtech/third-party-notices.test.mjs` 會紅，列出沒有條目的廠商。
    3. 在 `VENDOR_MARK_NOTICES` 加一筆，key 跟 `vendor-marks.mjs` 相同：`name`（App 在標誌旁顯示的名稱）、`owner`，加上那家規則要求的 `credit`（照原文，例如 OpenAI 要承認標誌屬於 OpenAI、JetBrains 的「X and the X logo are trademarks of JetBrains s.r.o.」、Google 的法律聲明）；有授權時加 `license` 和 `source`，CC BY 系列三者都要有，守門會檢查。
    4. 守門和 `woowtech-third-party-notices.test.ts` 綠了就好，畫面不用改。
    - forge 或檔案類型圖示有增減時一樣：守門從 forge 的 view 模組和 `material-file-icons.ts` 算出會顯示的標誌，新標誌要有條目，通用圖形要列進 `GENERIC_FILE_ICONS`。
    - App 不用 lucide 的品牌圖示（`Github`、`Gitlab`、`Figma` 等 18 個，任何別名，例如 `GithubIcon`、`LucideGitlab`）：lucide 的是自己重畫的線條版，而且跟著呼叫端的顏色（多半是灰），不是各家允許的官方圖。要畫 forge 標誌，用 `components/icons` 的元件，放在旁邊有平台名稱、不會變半透明的地方；其他地方用通用圖示。
- GitLab（研究 §2.5）：GitLab 的商標指引只允許散佈 GitLab CE 時使用 logo，名稱可以用。
  - `vendor-marks.mjs` 加了 `gitlab`（`show: "badge"`、tanuki 的路徑資料），工具把 `components/icons/gitlab-icon.tsx` 寫成 `createVendorBadgeIcon("gitlab")`，縮寫 Gl（`vendor-badge.ts`）。第 22 節的守門照資料一併檢查它，tanuki 的路徑資料不再出貨。
  - `git/forges/gitlab.view.tsx` 的 `brandColor` 改成 `null`：徽章跟著呼叫端的顏色，不用 GitLab 的橘色（第 22 節：徽章沒有廠商的代表色）。
  - 「Open on GitLab」、MR 這些文字不變。
- GitHub、Codeberg（研究 §2.5）：GitHub 只允許黑、白（少數情況灰、綠），Codeberg 不准改色。
  - fork 檔 `components/icons/woowtech-monochrome-mark.tsx` 的 `createMonochromeMarkIcon`：不管呼叫端傳什麼顏色（次要前景色、前景色或品牌色，隨 hover、選取、分頁狀態變），淺色主題畫純黑 #000000、深色主題畫純白 #FFFFFF，看 `theme.colorScheme` 決定，外掛主題也一樣。
  - `github-icon.tsx`、`codeberg-icon.tsx` 改用它，路徑資料不變；`codeberg.view.tsx` 的 `brandColor`（#2185D0）改成 `null`。
  - PR 動作（建立、檢視、合併 PR 和自動合併；分割按鈕、下拉選單和指令中心用同一個圖示）遇到 GitHub、Codeberg 時畫通用的 PR 圖示（lucide `GitPullRequest`，次要前景色），第一階段審查（2026-09-30）時改的：
    - 原因：這些動作停用或無法使用時整列變半透明，分割按鈕停用 `opacity: 0.6`（`git/actions-split-button.tsx`），選單項停用 0.5、無法使用 0.72（`components/ui/menu/menu-item.tsx`）。淺色主題的純黑會變成約 #808080、#666666、#474747 的灰，深色主題的純白也一樣變灰；GitHub 只在少數情況允許灰色，Codeberg 不准染色。這些動作的文字（Create PR、Merge PR）也沒有平台名稱。
    - 做法：`createMonochromeMarkIcon` 登記它做出的元件（`isMonochromeMarkIcon`）；fork 檔 `git/woowtech-forge-marks.ts` 的 `dimmableForgeIconKind` 遇到這種標誌就回傳沒有平台註冊的 icon kind，`ForgeBrandIcon` 對沒註冊的 kind 畫通用 PR 圖示。上游檔只改 `git/use-actions.tsx` 的 `renderForgePrIcon` 一行和一個 import。以後有新的純黑白標誌也自動適用。
    - 其他畫 GitHub、Codeberg 標誌的地方都不會變半透明：「Open on GitHub」這類選單項、「用…開啟」主按鈕（進行中改顯示轉圈）、hover card 的檢查列、輸入框的附加選單、檔案總管的 PR 分頁。
  - Gitea、Forgejo 照上游：一般是次要前景色，PR 動作按鈕上是 Gitea 綠、Forgejo 橘。
- 檔案類型圖示（研究 §2.4）：`material-file-icons.ts` 拿掉 go、swift、terraform、hcl、vue、sass、dart、elixir 八個 SVG 和它們的副檔名對應（.go、.swift、.tf、.hcl、.vue、.scss、.dart、.ex、.exs），這些檔案顯示通用的 `_default`。原因：Go、Swift、HashiCorp（Terraform、HCL）要許可，Vue、Sass 不准商用，Dart、Elixir 不准改色（`file-icon-svg.ts` 會降飽和）。
  - 第一階段審查（2026-09-30）照所有者的原文，另外拿掉 astro、gradle、graphql、lua 四個 SVG 和副檔名對應（.astro、.gradle、.graphql、.gql、.lua）。它們符合研究自己的 B 定義（要事先許可，或明文禁止這種用法，包括禁止改色），跟 Dart、Elixir 同一個理由：
    - Astro（press 頁）：「Don't modify the Astro logo or change its colors」。
    - Gradle（商標使用指引）：「You may not use any of the Trademarks unless you have a written agreement with Gradle」、「A logo should not be displayed with color variations」。
    - Lua（lua.org/images）：允許任何用途，但「The only modification you can make is to adapt the orbiting text」；material 的圖示是重畫、改色的版本。
    - GraphQL（brand 頁）：商標與 logo 受 LF Projects 商標政策約束，「any other commercial purpose」要先許可；研究 §2.2 的 goose 依同一份政策判 B。
    - 原文存在協調資料夾外的 `logs/logo-s1-sources/`（gradle-tm-guidelines、astro-press、lua-images、graphql-brand）。研究把這四個判成 A 或 C，owner 06:5x 的決定是依研究的判定做的，沒看過這些原文；這裡依 owner 07:0x「同意前先用徽章」的原則先換成通用圖示，只降低風險。要改回，等所有者同意，或在第二階段換成不改色、不改形的官方檔（Gradle 仍要書面同意）。
  - 留下 42 個：25 個畫標誌的圖示（24 個標誌）列在授權頁，17 個通用圖形（含 `_default`）列在 `GENERIC_FILE_ICONS`。
- 上架規則：商店截圖、商店的宣傳圖、官網和其他行銷素材，不能出現第三方的標誌（廠商標誌、Git 平台標誌、檔案類型圖示）。
  - 原因：Google 要求含 Android 或 Google 商標的行銷素材先送審（研究 §2.3、§3.4 第 6 點），多數廠商不准把標誌用在行銷或周邊，例如 Kotlin、Astro、LF Projects（goose、GraphQL）、Kimi、Rust。
  - 做法：截圖避開檔案總管的語言圖示、設定的供應商列表、新增 ACP 供應商的目錄、Git 平台的按鈕和這一頁；需要時用只有徽章和通用圖示的示範專案拍。第二階段改回標誌之後同樣適用。
- 守門 `woowtech/third-party-notices.test.mjs`（11 項）：
  1. 顯示自己標誌的 Agent（`vendor-marks.mjs` 的 `show: "upstream"`）都有條目，沒有多的。
  2. 畫自己標誌的 forge（view 模組的圖示不是徽章）都有條目，沒有多的。
  3. App 不畫 lucide 的品牌圖示。名單和別名從 lucide 自己的型別宣告讀（標成 deprecated 的「Brand icons」，0.546.0 有 18 個，各有 3 到 6 個匯出名稱）；擋具名匯入和 re-export（含 `as` 改名）、整包匯入或 `icons` 物件的成員、直接匯入圖示檔。
  4. CC BY 系列的條目都有署名、授權連結和來源；每個條目都有名稱和所有者。
  5. 畫標誌的檔案類型圖示都有條目，通用圖形列在 `GENERIC_FILE_ICONS`，沒有多的或重複的。
  6. MIT 的版權行和條文跟 `material-icon-theme/LICENSE` 一致（升級套件改了年份也會紅）。
  7. 設定從 `/settings/notices` 開這頁：slug、側欄那一列（沒有限平台）、switch 的 case、畫面用 `buildThirdPartyNotices(t)`。
  8. GitLab 是徽章、沒有 brandColor，tanuki 的路徑資料不出貨。
  9. GitHub、Codeberg 用 `createMonochromeMarkIcon`、不收顏色，view 沒有 brandColor。
  10. PR 動作的圖示經過 `dimmableForgeIconKind`（`use-actions.tsx` 的 `renderForgePrIcon`，所有 PR 動作共用它），fork 檔依標誌本身（`isMonochromeMarkIcon`）判斷。
  11. 十二個換掉的檔案類型標誌不在表裡、副檔名不對應、路徑資料不出貨，表裡是 42 個。
  - 第 22 節的 `claude-badge.test.mjs`：`ALLOWED_DRAWINGS` 拿掉 `gitlab-icon.tsx`，GitHub、Codeberg 和檔案類型圖示的理由改成這一節的決定。
  - 變異測試（2026-09-30，在 `dcb7de72d` 上）：每次只改一處，跑 `third-party-notices.test.mjs` 和 `claude-badge.test.mjs`（共 22 項），看它變紅，再還原，每次還原後樹都是乾淨的：
    - `VENDOR_MARK_NOTICES` 少了 agoragentic：1 項（第 1 項）。
    - `FORGE_MARK_NOTICES` 多了 GitLab：1 項（第 2 項）。
    - App 的檔案 import lucide 的 `Gitlab`：1 項（第 3 項）。
    - Rust 那一筆少了 `source`：1 項（第 4 項）。
    - `GENERIC_FILE_ICONS` 少了 lock：1 項（第 5 項）。
    - MIT 版權行的年份改成 2024：1 項（第 6 項）。
    - 設定的這一列加上 `desktopOnly: true`：1 項（第 7 項）。
    - 放回上游的 GitLab 元件（tanuki）：4 項（第 22 節的標誌路徑和圖示檔，這一節的第 2、8 項）。
    - 放回上游的 GitHub 元件（照呼叫端的顏色畫）：1 項（第 9 項）。
    - 放回上游的 `material-file-icons.ts`（八個標誌回來）：2 項（第 5、10 項）。
  - vitest 的對照：`createMonochromeMarkIcon` 改成把呼叫端的顏色傳下去時，`woowtech-forge-marks.test.ts` 的 GitHub、Codeberg 兩項照斷言失敗（呼叫端的 #666666 畫到了標誌上）；還原後 17/17 通過。
- 第一階段審查的修正（2026-09-30）：審查找到四個 blocker，都已修正，每個都先寫測試、看它失敗再改：
  1. 新增專案的「從 GitHub 複製專案」和 GitHub 儲存庫列原本用 lucide 的 `Github` 線條圖示，畫成次要前景色（灰），這一列停用時還會變半透明；授權頁卻寫 GitHub 只用黑白。現在兩處都用通用的 `FolderGit2`（`components/add-project-flow.tsx`，上游檔），列的文字仍寫 GitHub。守門第 3 項改成不准任何 lucide 品牌圖示。
  2. Astro、Gradle、GraphQL、Lua 換成通用圖示，見上面「檔案類型圖示」。
  3. PR 動作遇到 GitHub、Codeberg 畫通用 PR 圖示，見上面「GitHub、Codeberg」。
  4. 繁中頁面原本有 fork 自己寫、沒有繁中的英文：Haskell、Markdown 的「授權：Public domain」，Forgejo 署名後面的「, redrawn in a single color」。現在是「授權：公眾領域」和另一行「修改：重新繪製成單色」，MIT 段的標題也改成「JS 標誌」這種寫法。
  - 變異測試（在修正後的工作樹上，`logs/logo-s1-fix-mutate.sh`）：每次只改一處，跑 `third-party-notices.test.mjs` 和 `claude-badge.test.mjs`（共 23 項），每次都變紅，還原後檔案的 sha256 相同，最後 23/23：
    - 新增專案放回 lucide `Github`：第 3 項。
    - 匯入別名 `GithubIcon`：第 3 項。
    - 匯入別名 `LucideGitlab` 並改名：第 3 項。
    - 整包匯入的成員 `LucideIcons.Github`（`plugins/icons.ts`）：第 3 項。
    - 直接匯入 `lucide-react-native/dist/esm/icons/gitlab`：第 3 項。
    - `renderForgePrIcon` 改回上游那一行：第 10 項。
    - fork 檔不再問標誌是不是純黑白：第 10 項。
    - 放回 Lua 的 SVG 和 .lua 對應：第 5、11 項。
    - 授權頁多一筆 Astro（圖示已不出貨）：第 5 項。
- 測試：
  - `screens/settings/woowtech-third-party-notices.test.ts`：`/settings/notices`；繁中與英文的頁名；商標聲明；13 家 Agent 與所有者；4 個 forge 與 Forgejo 的署名（照原文）和改成單色的說明；8 個檔案類型標誌的署名、授權和來源，Python 的聲明；授權頁列的 24 個檔案類型標誌；MIT 版權行和條文跟 LICENSE 一致；整頁的段落、列和每列的文字（英文和繁中），公眾領域、MIT 段標題的繁中；繁中頁面除了所有者的原文（名稱、所有者、署名、來源、授權名稱、版權行）和 App 刻意保留的「Agent」，沒有英文。
  - `git/woowtech-forge-marks.test.ts`：GitLab 畫 Gl 徽章、沒有品牌色；GitHub、Codeberg 在每個註冊的主題、呼叫端傳任何顏色時都是淺色 #000000、深色 #FFFFFF，而且沒有品牌色；Gitea、Forgejo 照舊；PR 動作對 GitHub、Codeberg 畫通用圖示（次要前景色），其他平台畫自己的圖示和品牌色。
  - `components/woowtech-file-type-logos.test.ts`：十二種標誌的檔案（14 個檔名，含 .exs、.gql）顯示通用圖示；其他 41 種副檔名各有自己的圖示，連同通用圖示共 42 個。
  - `i18n/woowtech-copy.test.ts`：`thirdPartyNotices.` 只翻繁中，其他語言用英文。
- 還沒處理的（列給 owner，不擋這一版）：
  - Rust：研究判 A（標誌是 CC BY 4.0）。rust-artwork 的 README 摘要寫「most commercial uses require permission」，但 Rust Foundation 商標政策的全文只講文字「Rust」可以用來說明軟體用 Rust 寫成，沒有提到在軟體介面裡用標誌。依據比上面四個弱，這次保留，要不要一起換成通用圖示由 owner 決定。
  - 標誌旁沒有平台名稱的地方（審查的建議，不是 blocker）：hover card 的檢查列（標誌＋「Checks」）、輸入框的附加選單（標誌＋「Add issue or PR」）、檔案總管的 PR 分頁（標誌＋PR 編號）、「用…開啟」主按鈕選了 forge 時（標誌＋「Open」，`hideLabels` 時只剩圖示）。研究對 GitHub 的條件之一是旁邊有「GitHub」。
  - 外掛可以用名稱指定任何 lucide 圖示（`plugins/icons.ts` 的 `Reflect.get`），包括品牌圖示；守門只看 App 自己的程式。本 repo 沒有出貨的外掛用到品牌圖示。
  - GitHub 標誌的路徑資料來源不明（上游 `1a01e836b` 加入，沒寫出處），沒有核對是不是官方 Invertocat 原檔；研究的條件是官方原檔、不改形。要換官方檔，由能下載品牌檔的步驟處理。
  - Codeberg 官方 logo 包是藍色和白色兩版；淺色主題畫黑色是照研究「黑或白」的條件。
  - App 沒有開放原始碼授權頁：上游 Paseo（Apache-2.0）和打包進去的 npm 套件的授權聲明，手機版和桌面版都沒有地方顯示。

### 25. 上架候選全面驗收（2026-09-30）找到的介面問題

9/30 在三個模擬器平台驗收 33f2fa8ac（清單和結果 10/8 從舊 Mac 搬到工作資料夾的 `oldmac-0930/`，逐項現況在 `plans/rc-reverify-1008.md`）。owner 2026-10-08 要這些都處理（分支 `woowtech/rc-fixes-1008`）：

- iOS 設定頁不能從左邊緣滑回上一頁（RC-I-09f），標題列的返回鍵照常。兩個原因：一是根 stack 一律不做換頁動畫（`app/_layout.tsx` 的 `ROOT_STACK_SCREEN_OPTIONS`，上游），react-native-screens 把沒有動畫的 pop 交給自己的 animator，滑動推不動它；二是螢幕邊緣手勢在這個 App 裡不會啟動：10/8 在 iOS 27 模擬器用 XCUITest 從左邊緣拖，系統「設定」App 會回上一頁，我們的 App 不管是 UIKit 自己的滑動返回，還是 react-native-screens 給自訂動畫用的邊緣手勢都沒反應，只有它的全畫面拖曳手勢（`fullScreenGestureEnabled`）有。`navigation/woowtech-settings-swipe-back.ts`：iOS、視窗寬度小於 720（unistyles 的 md，跟 `useIsCompactFormFactor` 同一條線）時，設定的 7 個畫面用平台的推入動畫，滑動返回用全畫面拖曳手勢，但只接從左邊緣 50 點以內開始的拖曳（`gestureResponseDistance`），所以還是邊緣滑動，在頁面中間橫拖不會離開。實測（iPhone 17e 模擬器，iOS 27.0）：外觀頁中間橫拖留在原頁，邊緣滑回設定首頁；連線頁邊緣滑回設定首頁；設定首頁再滑回主畫面。較寬的版面不改：設定換頁用的是 replace（`settings-screen.tsx` 的 `handleSelectSection`），有動畫的話每換一個分頁都會滑一次。寬度讀 `useWindowDimensions`，不讀 Unistyles，route tree 才不會每次 Unistyles 更新都重畫（[docs/expo-router.md](../docs/expo-router.md)）。
- 檔案總管斷線後主機回來，仍停在「主機未連線」，要按「重試」（RC-A-14、RC-D-12b；iOS 當時是切到設定再回來才恢復）：上游只在工作區開啟時和按「重試」時載入。`components/woowtech-file-explorer-reconnect.ts`：主機從斷線變成連線、檔案總管正顯示錯誤時，自動重試一次，跟按「重試」一樣。
- 繁中介面寫死的英文（K-37）：側欄工作區選單「Mark as read／unread」、快捷鍵「Pin chat」（`keyboard-shortcuts.ts` 的 `SHORTCUT_HELP_LABEL_KEYS` 沒有 `pin-workspace`，退回英文 label）、新工作區的專案選單「Project」「Search projects」「No projects available.」和主機選單標題「Host」、匯入工作階段的主機選擇「Search hosts...」「No matching hosts」、匯入清單篩選的報讀「Filter: 全部」、新工作區三個選單的報讀「Workspace project」「Host」「Workspace isolation」、問題卡分頁的報讀「Question N of M」。還沒改：底部面板的報讀名稱「Bottom sheet backdrop／handle」「Bottom Sheet」是 @gorhom/bottom-sheet 的預設值，6 個地方各自畫 backdrop，要一起改。文字在 `woowtech-copy.ts` 的 `interfaceText`（繁中和英文，英文照上游）；`woowtech-copy.test.ts` 的 `REPLACED_ENGLISH` 擋住字面值回來。
- 兩台同名主機在選單裡分不出來（K-34）：設定和側欄的主機選單本來就在名字下面顯示連線位址（`showActiveConnection`），新工作區、歷史和排程的主機篩選、排程表單、匯入工作階段的主機選擇沒有（匯入那個顯示完整的 server id）。位址的寫法抽成 `components/hosts/host-picker.tsx` 的 `useHostConnectionLabel`，這幾處都用它。只有位址還不夠：手機經同一個 relay 連每一台主機，兩台同名主機的位址都是 relay.woowtech.io（10/8 POCO 實測）。名字跟另一台相同時，位址後面再加 server id 的前 4 碼（`relay.woowtech.io · 9t3U`，`host-picker-constants.ts` 的 `hostSubtitle`），沒有開位址的選單也會顯示這一行。
- 桌面附件（RC-D-12c1）見第 21 節。
- 10/8 重驗時多找到一個：daemon 的工作目錄被刪掉之後，從 App 設定按「重啟」，daemon 就停了。supervisor 啟動的 worker 沿用 supervisor 的工作目錄，新 worker 一載入就呼叫 `process.cwd()`（相依套件 depd），丟出 ENOENT，還沒就緒就退出，supervisor 隨即結束。當時 Mac 驗收版是從一個之後被刪掉的 worktree 啟動的；從 Finder 或 Dock 開的 App 工作目錄是 `/`，不會遇到，但用 CLI 在某個專案或暫存資料夾啟動 daemon、之後刪掉那個資料夾，就會遇到。`packages/server/scripts/woowtech-worker-cwd.ts`：那個目錄不在了，worker 就改在家目錄啟動（Node 會快取 `process.cwd()`，所以要到磁碟上確認）。`woowtech-worker-cwd.test.ts` 真的跑一個 supervisor：第一個 worker 刪掉 supervisor 的目錄後當掉，第二個 worker 要能讀到自己的工作目錄並就緒；拿掉修正就會紅。
- 10/8 在 iPad 實測時又找到一個：主機沒有語音轉文字服務時，按「開始聽寫」會跳出英文「Dictation is unavailable: speech-to-text service is not ready.」。daemon 用英文說明聽寫和語音模式為什麼不能用（`speech/speech-runtime.ts`），主機資訊裡只有這句話，沒有原因代碼，App 就原樣顯示。`voice/woowtech-voice-readiness-copy.ts`：App 認得的句子換成介面語言（`woowtech.voiceReadiness`，「模型下載中」那句會帶出模型名稱）；沒有自己譯文的語言，和 App 不認得的句子，都維持 daemon 的原文。接點在 `utils/server-info-capabilities.ts` 的 `resolveVoiceUnavailableMessage`，聽寫和語音模式都經過這裡。測試會讀 daemon 的原始碼，句子改了就會紅。
- RC-I-27（composer 長草稿）在 iPad 實測時找到：橫放的 iPad 在「新增工作區」畫面打開螢幕鍵盤，整個置中的表單被推到最上面，蓋住標題列，專案和隔離方式選單被擠出畫面。原因是置中表單整塊位移一個鍵盤高，又預留兩倍鍵盤高的空間，iPad 橫放時鍵盤 353 點、可視區 742 點，算出來的高度上限是 0。上游 2026-10-05 已修（getpaseo/paseo a50e14b69，#6093：表單只位移鍵盤碰到它的部分，高度照鍵盤上方的空間算），這裡照搬。`composer/dock/index.native.tsx` 少了上游 #5680 的內容寬度設定，所以手動搬，其他檔照原樣套用。之後合併上游時以上游為準。實測（iPad 第 9 代橫放）：鍵盤打開時標題、選單、輸入框都在鍵盤上方；30 行時輸入框填滿標題列到鍵盤之間；刪光後回到原本版面。
- RC-A-20（英文走一遍）在 POCO 找到：App 選英文、手機系統是繁中時，回合標籤讀成「Worked for 1s, ended 星期三 下午4:52」。反過來（手機英文、App 選繁中）會是「工作了 1 秒，結束於 Wednesday 4:52 PM」。上游的 `formatMessageTimestamp` 用系統語言排星期、日期和時間（`toLocaleDateString(undefined, …)`），相對時間早就跟著 App 語言走（`formatMonthDay` 用 `woowtech.time.dateLocale`）。`utils/time.ts`：時間戳記也改用 `woowtech.time.dateLocale`，12／24 小時制仍照系統設定。測試：`utils/woowtech-message-timestamp.test.ts`。
- 同一天在 iPad 開終端機分頁，標題是英文「Terminal 1」：daemon 給新終端機的預設名稱是「Terminal N」（`terminal/terminal-manager.ts`），沒給名稱的是「Terminal」（`terminal.ts`），App 拿來當分頁標題。`terminal/woowtech-terminal-name.ts` 把這兩種預設名稱換成介面語言（繁中「終端機 1」「終端機」），別人取的名稱和 shell 設的標題不動。接點：`panels/terminal-panel.tsx` 的分頁標題、`screens/workspace/use-workspace-tab-rename.tsx` 重新命名時預先填入的文字。
- 守門：`woowtech/rc0930-fixes.test.mjs`（上面每個上游接點）。測試：`navigation/woowtech-settings-swipe-back.test.ts`、`components/woowtech-file-explorer-reconnect.test.ts`、`desktop/attachments/woowtech-attachment-extension.test.ts`、`i18n/woowtech-interface-text.test.ts`、`voice/woowtech-voice-readiness-copy.test.ts`、`terminal/woowtech-terminal-name.test.ts`、`utils/woowtech-message-timestamp.test.ts`。每個修正都改回原樣跑過一次，對應的測試或守門都會紅。
- 10/9 準備商店截圖時找到：Claude 計畫模式的核准卡片在繁中介面顯示英文「Reject」「Implement」。按鈕的文字是 provider 送來的（`providers/claude/agent.ts` 的 `buildClaudePlanPermissionActions`，Codex 送「Dismiss」「Implement」），上游的 `agent-stream/view.tsx` 有 provider 給的按鈕就原樣顯示，只有沒給時才用翻譯。現在 `agent-stream/woowtech-permission-actions.ts` 依 `intent` 換成 App 的文字：`dismiss` 用「拒絕」（`agentStream.permission.deny`）、`implement` 用 `agentStream.permission.implement`、`implement_resume` 的「Implement with <模式>」換成「以「<模式>」實作」（`woowtech.permissionActions`）；英文介面維持 provider 的原文，其他 intent 不動。接點是 `view.tsx` 的 `resolvedActions`（+3 行）。同時 `zh-tw-terms.mjs` 把 OpenCC 的「實施」改成「實作」（繁中只有這一處）。測試 `agent-stream/woowtech-permission-actions.test.ts`。
- 同一天在 iPad 截圖看到：輸入框的模式晶片和模式選單顯示 provider 送來的英文模式名稱（「Always ask」「Accept file edits」）。`agent-controls/woowtech-mode-labels.ts` 給內建 provider 的模式名稱繁中（`packages/protocol/src/provider-manifest.ts` 列的那些，例如一律詢問、自動接受檔案編輯、自動模式、略過權限、計畫模式、完整權限）；不認得的名稱和其他語言照上游的格式。接點是 `agent-controls/labels.ts` 的 `formatAgentModeLabel`（+5 行），輸入框和 Agent 設定檔經過它。排程表單的已選模式（`schedules/schedule-form-model.ts`）和模式選單（`components/schedules/schedule-form-sheet.tsx`）沒有經過它，2026-11-24 在 smart.woowtech.io 看到「Always Ask」；兩處改成直接用 `woowtechModeLabel`，英文照舊。思考強度（Low／Medium／High）維持英文。測試 `agent-controls/woowtech-mode-labels.test.ts` 也檢查內建 provider 的每個模式名稱都有繁中，provider 改名時會失敗；排程表單的繁中在 `schedules/schedule-form-model.test.ts`。
- 2026-11-24 用 smart.woowtech.io 連 Paseo 0.11.2 的 daemon 實測，又看到兩處英文：
  - Codex 的速度選單：daemon 送來的功能文字是英文（提示「Select speed」、選項「Normal」）。`agent-controls/woowtech-feature-labels.ts` 給 0.11.2 送的 Codex 速度和計畫功能的文字繁中；不認得的文字和其他語言照 daemon。接點是 `composer/agent-controls/index.tsx` 的 `ControlledAgentControls`（+6 行），桌面、手機面板和指令中心都從那裡拿功能清單。測試 `agent-controls/woowtech-feature-labels.test.ts`。
  - 對話裡思考區塊的名稱：protocol 的 `tool-call-display.ts` 寫死「Thinking」。app 的 `utils/tool-call-display.ts` 在繁中時改用 `woowtech.interfaceText.thinking`（思考，第 14 節），其他語言照上游。
  - Commit 按鈕維持英文：第 7 節的規則，Git 指令不翻。
- 刻意沒改的（上游，不擋上架）：Android 停止串流時偶發的 `RetryableMountingLayerException`（RC-A-04d，RN 0.81.5＋Reanimated 4.3.1，正式版實測時留意）、新增 ACP 供應商探測逾時的訊息、桌面 App 內瀏覽器的新分頁預設開 example.com、排程表單的 cron 錯誤訊息被鍵盤擋住（RC-A-18）。

### 26. 桌面版的 Electron fuse（2026-10-08）

上游沒設 fuse，全是 Electron 的預設值。設定寫在 `packages/desktop/scripts/woowtech-fuses.js`，`after-pack.js` 一開始就用 electron-builder 的 `addElectronFuses` 翻，在簽章、Linux 啟動腳本和打包冒煙測試之前，每個平台都套用。不用設定檔的 `electronFuses`：它在 afterPack 之後才翻，那時 Linux 的執行檔已經換成啟動腳本，CI 的 Linux 打包就失敗（`Could not find sentinel in the provided Electron binary`）。

| fuse                                  | 設定 | 原因                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| RunAsNode                             | 開   | 內建 daemon、supervisor、終端機 worker 和 CLI（`bin/paseo`）都用 `ELECTRON_RUN_AS_NODE` 跑 App 的執行檔                                                                                                                                                                                                      |
| EnableNodeOptionsEnvironmentVariable  | 開   | 它也管 `NODE_EXTRA_CA_CERTS`，在公司 TLS 代理後面的使用者要靠它讓 daemon 連得出去。打包版的主程序本來就只吃 `NODE_OPTIONS` 裡的兩個選項；別的程式用 Node 模式叫起這個執行檔時，Electron 也會忽略這些變數（log：`Node.js environment variables are disabled because this process is invoked by other apps.`） |
| EnableNodeCliInspectArguments         | 關   | 主程序不接受 `--inspect` 和 SIGUSR1。所以對主程序送 SIGUSR1 會照系統預設結束它。Node 模式下 `--inspect` 照樣有效，這個 fuse 管不到                                                                                                                                                                           |
| OnlyLoadAppFromAsar                   | 開   | 只從 `app.asar` 載入程式                                                                                                                                                                                                                                                                                     |
| EnableEmbeddedAsarIntegrityValidation | 開   | `app.asar` 的內容跟 electron-builder 記下的雜湊不符時（Mac 記在 Info.plist 的 `ElectronAsarIntegrity`，Windows 記在執行檔的資源），App 啟動就結束；Node 模式讀到被改過的檔案也會停                                                                                                                           |
| GrantFileProtocolExtraPrivileges      | 關   | 畫面從 App 自己的 `woowtech-smart://` 協定載入，主視窗也不准導到 `file://`                                                                                                                                                                                                                                   |

- 沒動 EnableCookieEncryption：打開之後就不能再關。App 內瀏覽器的 cookie 會改用鑰匙圈加密，簽章不同的版本（驗收版和正式版）在同一台 Mac 上會跳鑰匙圈提示。之後再決定。
- 留下的風險：RunAsNode 開著，本機的惡意程式可以先用 `launchctl setenv` 設好 `ELECTRON_RUN_AS_NODE`，再經 LaunchServices 打開 App，借用 App 的 TCC 權限（桌面版只申請麥克風）。要關掉 RunAsNode，daemon 和 CLI 得改用獨立的 Node 執行環境，原生模組也要針對它重新編譯。上游一樣有這個風險，之後再排。
- 2026-10-08 在 Mac 驗收版的複本上實測：翻好 fuse、用同一個 Apple Development 身分重新簽章後，主視窗從 `woowtech-smart://app` 載入，內建 daemon 和 supervisor 都起得來，`bin/paseo --version` 和 `daemon status` 都正常。把 `app.asar` 改掉一個位元組後，App 一啟動就結束（`ASAR Integrity Violation`），Node 模式讀那個檔也一樣。
- 打包冒煙測試（Linux、Windows 在 afterPack，Mac 在 afterSign）跑的都是翻過 fuse 的執行檔。正式版仍要用 `npx @electron/fuses read --app <.app>` 確認一次。
- Windows：electron-builder 26 會把 asar 雜湊寫進 Windows 執行檔，同一組 fuse 要在 Windows 上再驗一次。
- 守門 `woowtech/desktop-fuses.test.mjs`：fuse 的設定、after-pack 在 Linux 啟動腳本之前翻、設定檔沒有 `electronFuses`、electron-builder 還有這兩個方法，以及 daemon 和 CLI 還用 Node 模式。等兩邊都不用了，就把 RunAsNode 關掉。

### 27. 網頁版 smart.woowtech.io（Cloudflare Pages）

上游在 app.paseo.sh 放了一份公開的網頁版，誰都能打開來連自己的 daemon。owner 2026-10-26 決定照做（D1）：`https://smart.woowtech.io` 是 `packages/app` 的 `expo export --platform web`，放在 Cloudflare Pages 的專案 `woowtech-smart-web`（Direct Upload；WOOWTECH 的帳戶 `9c27f623ee596e0b67be56263bcb1974`，woowtech.io 的 zone 也在這個帳戶）。網站只有靜態檔：網頁版跟其他 App 一樣直接或經 relay.woowtech.io 連到使用者的電腦，對話和程式碼都不經過這個網站。設計和查證在 `~/.local/share/woowtech-smart/plans/web-server-20261026/web-spec.md`。

跟上游的 app.paseo.sh 比：

| 項目                | app.paseo.sh                            | smart.woowtech.io                                                                   |
| ------------------- | --------------------------------------- | ----------------------------------------------------------------------------------- |
| 配對連結            | `https://app.paseo.sh/#offer=…`         | `https://smart.woowtech.io/#offer=…`（第 19 節）                                    |
| 加主機前的確認      | 有（364e6456e）                         | 有，fork 自己做；金鑰改變直接擋下、防誤按（第 19 節）                               |
| 開機探測本機 daemon | 每位訪客都探測 `localhost:6767`         | 不探測；桌面瀏覽器的歡迎頁按「連到這台電腦」才探測 `localhost:6770`（第 19 節，O2） |
| daemon 的 CORS 預設 | 放行官方網頁版                          | 新 home 放行 `https://smart.woowtech.io`（第 19 節，D3）                            |
| 標頭                | 只有 nosniff、Referrer-Policy、ACAO `*` | 加上 CSP、XFO、HSTS、COOP、Permissions-Policy，HTML 帶 `no-transform`（下面）       |
| AI 內容回報         | 沒有                                    | 有，Worker 放行網頁版的來源（第 10 節，D4）                                         |

兩個品牌（2026-10-30 起）：Apporo smart 的網頁版用同一套工具，加 `--brand=apporo`。

| 項目            | 渥屋智能（預設）                                    | Apporo smart                                            |
| --------------- | --------------------------------------------------- | ------------------------------------------------------- |
| 網址            | `https://smart.woowtech.io`                         | `https://smart.apporo.ai`                               |
| Pages 專案      | `woowtech-smart-web`                                | `apporo-smart-web`                                      |
| Cloudflare 帳戶 | WOOWTECH `9c27f623ee596e0b67be56263bcb1974`         | Alan 的 `9f14a17191df1e77889566d848f063ad`（apporo.ai） |
| AI 回報收件網址 | `https://reports.woowtech.io/v1/ai-content-reports` | `https://www.apporo.ai/api/smart/v1/ai-content-reports` |
| 基準檔          | `woowtech/web/export-baseline.json`                 | `woowtech/web/export-baseline.apporo.json`              |
| 網域標記檔      | `wrangler-pages/domain-attached`                    | `wrangler-pages/domain-attached-apporo`                 |
| 匯出            | `web-dist/<sha 前 12 碼>`                           | `web-dist/apporo-<sha 前 12 碼>`                        |

- 這些值寫在 `deploy-web.sh` 的品牌預設（`case "$BRAND"`）。網址和收件網址要跟品牌設定檔的 `web.host`、`services.aiContentReportUrl` 一致，兩個品牌也不能共用專案、帳戶、網址、基準檔或標記檔：`web-deploy.test.mjs` 都會檢查。
- checkout 永遠套用渥屋（第 30 節），所以其他品牌在複本裡建置：
  - 腳本用 `git archive` 把 HEAD 的追蹤檔解到 `web-dist/.tree-<品牌>-<sha 前 12 碼>.*`，把 checkout 的每個 `node_modules` 複製進去（APFS 上是 copy-on-write；workspace 的連結照樣指向複本裡的 `packages/*`），再在複本裡跑 `woowtech/tools/apply-brand.mjs <品牌>`，確認 `brand-values.ts` 的 `BRAND_ID` 是那個品牌，才在複本裡跑同一個建置（代碼 3）。
  - 被 `.gitignore` 忽略的檔（`.env*`、建置輸出、`.secrets/`）不會帶進複本。建置完就刪掉複本；被 kill 而留下一天以上的，下次建置時清掉。
  - 複本是 HEAD 而不是工作樹，所以其他品牌不能配 `WOOW_ALLOW_DIRTY=1`（代碼 2），要先 commit；dry-run 也要先推上 origin。
- 兩個品牌用同一組 `wrangler-pages` 登入（O12）：它看得到兩個帳戶，每次執行只對品牌的帳戶（`CLOUDFLARE_ACCOUNT_ID`）。
- `check-export.mjs --brand <品牌>` 從品牌設定檔讀網站和 bundle 必須有的四個字串（收件網址、relay、網址、名稱）。另一個品牌的名稱、scheme、網址、relay、推播和回報的主機、官網、客服信箱、發佈 repo 出現在 bundle 裡，就算失敗。`hosted-web-smoke.mjs --brand <品牌>` 也讀品牌的網址、relay 和收件網址。
- Apporo 第一次上傳前要先做的事（Cloudflare 的 2FA、建專案、通知寄 `info@apporo.ai`、掛網域、轉址、回報 Worker 放行網頁版）和順序，寫在 `~/.local/share/woowtech-smart/plans/apporo-smart-web-20261030/RESUME.md`。

建置：

- `woowtech/scripts/deploy-web.sh` 經 heavy.sh 跑 `npm run build:app-deps`，再在 `packages/app` 跑 `npx expo export --platform web --output-dir <STAGE>/export --clear --max-workers 2`。`<STAGE>` 是 `web-dist/` 底下每次新建的 `.stage-<sha 前 12 碼>.*` 目錄（下面）。
- 帶 `APP_VARIANT=production`、`WOOWTECH_AI_CONTENT_REPORT_URL=<品牌的收件網址>`（上表）、`NODE_OPTIONS=--max-old-space-size=4096`，拿掉呼叫端的 `EXPO_PUBLIC_LOCAL_DAEMON`、`EXPO_PUBLIC_PASEO_DEV_BUILD_LABEL`、`PASEO_WEB_PLATFORM`、`PASEO_FDROID_BUILD`、`PASEO_PROFILE_BUILD`。收件網址只能在建置時寫進 bundle（`app.config.js` 的 `extra.aiContentReportUrl` → `APP_MANIFEST`），`check-export.mjs` 建置後檢查它在不在。
- `--clear`：Metro 的 transform 快取可能留著舊的內嵌 manifest。`--max-workers 2`：這台 Mac 只有 8 GB。
- 輸出在 repo 外面：`~/.local/share/woowtech-smart/web-dist/<sha 前 12 碼>`（其他品牌是 `web-dist/<品牌>-<sha 前 12 碼>`；下面叫 `<OUT>`），才不會蓋掉 `packages/app/dist`（daemon 自帶的網頁介面和桌面版用的）。建置先寫進 `web-dist/.stage-<sha 前 12 碼>.*` 這個新目錄；建置成功、建置後的來源檢查（下面）也過了，才搬成 `<OUT>`。建置失敗或來源檢查沒過時，原來的 `<OUT>` 原封不動，stage 也會刪掉（被 kill 而留下一天以上的 stage，下次建置時清掉）。所以同一個 sha 的另一次執行（例如本機 E2E 的 dry-run）不會在上傳到一半時刪掉或改寫正在用的匯出。旁邊的 `<OUT>.build.json` 記下 commit、`package-lock.json` 的 SHA-256、是否在 `npm ci` 的安裝上建置、工作樹是否乾淨，以及匯出裡**每個檔的 SHA-256**；它放在匯出的外面，因為匯出裡的每個檔都會上傳成公開檔。
- 上傳的不是 `<OUT>` 本身，是腳本自己暫存目錄裡的一份複本（`upload/`）：複本的每個檔都要跟 `<OUT>.build.json` 的清單相同，`check-export.mjs` 跑在複本上，`wrangler pages deploy` 和 `verify-live.mjs` 用的也是這份複本。檢查過的位元組就是上傳的位元組，上傳前後有人改 `<OUT>` 也影響不到。複本跟清單對不上時，當作沒有這個匯出，重建。
- 上傳時遇到同一個 commit、同一個 lockfile、乾淨的工作樹建出來、而且清單對得上的匯出，直接重用（檢查照樣重跑），所以可以先 dry-run 建好，再上傳（第一次部署前也先 dry-run，才不必等建置才發現護欄檔案要核准）；加了 `WOOW_FRESH_INSTALL=1` 時，只重用在 `npm ci` 的安裝上建的。dry-run 一律重建。
- 不准有 `packages/app/.env*`，環境裡也不准設 `EXPO_PUBLIC_LOCAL_DAEMON`（連空字串也算；代碼 2）：Expo 會自動讀這些檔，也會把 `EXPO_PUBLIC_*` 寫進 bundle，而 `EXPO_PUBLIC_LOCAL_DAEMON` 會讓每位訪客的瀏覽器每秒探測那個位址、永不停止（Lane B 的資安審查提出）。Lane B 之後讓這個設定也受 O2 的政策管（`runBoot` 的提早 return 在它前面，公開的 https 頁面不探測，第 19 節），但它不該出現在公開的建置裡，所以腳本照樣擋。這些檔被 `.gitignore` 忽略，`git status` 看不到，所以腳本另外檢查，建置指令裡也再拿掉一次。

`deploy-web.sh`：

```bash
WOOW_DRY_RUN=1 woowtech/scripts/deploy-web.sh   # 建置加檢查，不跑 wrangler
woowtech/scripts/deploy-web.sh --preview        # 上傳到 preview 分支
woowtech/scripts/deploy-web.sh                  # 上傳到正式站（main 分支）；npm run deploy:web 一樣
woowtech/scripts/deploy-web.sh --brand=apporo   # Apporo smart 的網頁版（上面三種都可以加）
```

- 登入一次就一直有效（O12，2026-10-27）：上傳用 owner 在 `~/.local/share/woowtech-smart/wrangler-pages` 這個獨立目錄做的 wrangler 登入（下面），腳本每次用 `whoami --json` 檢查 scopes，**結束時不登出**；正式站的上傳不要求終端機確認，agent 可以在 owner 登入後部署。**owner 接受的代價：登入有效期間，這台 Mac 上任何 agent 都能部署到正式站。**這組登入（`pages:write`）做得到的也不只是部署：它能刪掉部署（回復要用的那幾版）、把自訂網域從專案拿掉、刪掉整個 Pages 專案；後兩者會讓 daemon 設定裡永久寫著的 `smart.woowtech.io` 變成懸空的 CNAME（見「這個網域的承諾」）。`--help` 也這麼寫。
- 腳本擋的是意外，不是刻意的 agent（agent 讀得到腳本，也能自己跑 wrangler）。它仍然擋住：沒提交或沒推上去的程式、建置途中被改掉的程式、把線上正式站退回舊版或別的分支、沒人看過就改了的護欄檔案、別的帳戶、權限更大的登入、多出來的第三方程式碼。
- 正式站的來源檢查（代碼 2；預覽不檢查）：`git fetch --prune origin` 之後，HEAD 要在某個 `origin/*` 分支上（GitHub 上已刪掉的分支留在本機的舊 ref 不算）；而且線上正式站現在跑的 commit（`pages deployment list` 最新一筆的 `Source`，7 碼）要是 HEAD 的祖先（`git merge-base --is-ancestor`，同一個 commit 也算）。第一次部署（還沒有 production 部署）不受限。線上那個 commit 不是祖先（退版、換到別的分支）、本機沒有那個 commit（fetch 之後也沒有）或讀不出來時就退出；真的要這樣做，要同時設 `WOOW_ALLOW_DOWNGRADE=1` **和**在終端機輸入 HEAD 的前 7 碼（沒有終端機的 agent 做不到，`WOOW_CONFIRM_SHA` 也不算）。「在 origin 上」只是前提，不等於有人審過，也不等於是最新的。注意：在儀表板按過 Rollback 之後，`deployment list` 最新一筆不是目前上線的那版；這個檢查會往安全的方向拒絕，回復之後的修正要走 `WOOW_ALLOW_DOWNGRADE=1`，由 owner 在場。
- 護欄檔案的 diff（代碼 7；只有正式站）：品牌的基準檔（`woowtech/web/export-baseline.json`，Apporo 是 `woowtech/web/export-baseline.apporo.json`）、`woowtech/web/_headers`、`woowtech/web/check-export.mjs`、`woowtech/web/verify-live.mjs`、`woowtech/scripts/deploy-web.sh` 這五個檔跟線上正式站那版的 commit 有任何差異，或根本沒有線上那版（第一次部署，五個檔都算新的），腳本就先印出檔案清單、diff（最多 200 行，完整的指令一併印出）和它的 12 碼 sha256，然後退出（代碼 7）。要設 `WOOW_ACK_GUARD_DIFF=<那 12 碼>`，或在終端機輸入那 12 碼，才會往下；diff 又變了，雜湊就對不上。agent 要做的是：把這個 diff 貼給 owner 看，等 owner 說好，再用 `WOOW_ACK_GUARD_DIFF` 跑第二次。**這只擋意外的自我核准，擋不住刻意的 agent**：任何 agent 都能自己算出雜湊，或自己改護欄檔案再核准；基準檔也只抓得到意外多出來的第三方程式碼和 `eval` 類呼叫，抓不到有意寫進 bundle 的程式（外掛系統本身就是 `eval`，見下面）。第一次部署之前，owner 要自己看過真正的基準檔。
- 可選的確認：`WOOW_CONFIRM_SHA=<HEAD 的前 7 碼以上>` 不問就確認（打錯會在建置前就退出）；從終端機跑正式上傳時，先印出這次的 commit、正式站目前的 commit 和之間的 `git diff --stat`，再要你輸入 sha 的前 7 碼（等 10 分鐘，沒答就退出）。兩者都沒有、也沒有終端機（agent）就不問，直接上傳。**在終端機裡跑腳本的 agent（Omnigent 終端、tmux 都算終端機）一定要設 `WOOW_CONFIRM_SHA`，否則會停在提示，等 10 分鐘後失敗。**
- `WOOW_FRESH_INSTALL=1`：先在這個 worktree 跑 `npm ci`（經 heavy.sh，這台約 21 分鐘），除非 `node_modules/.woow-npm-ci` 記著這個 lockfile 已經是 `npm ci` 裝的。`npm ci` 會整個換掉 `node_modules`，所以只准在 linked worktree 裡用，例如 `git worktree add --detach ~/projects/woowtech-smart-web-deploy <sha>`，不准在主 checkout。這是選做：不設時，就用 worktree 現有的 `node_modules` 建置。
- 其他設定：`WOOW_ALLOW_DIRTY=1`（只能配 dry-run，給本機 E2E 跳過「乾淨」和「已推上」）、`WOOW_HEAVY_LABEL`（heavy.sh 的 label，預設 `web-export`；本機 E2E 用自己外層的 label，heavy.sh 同一個 label 才會直接放行）、`WOOW_NODE22_BIN`（node 不是 22 時放到 PATH 前面的目錄）、`WOOW_VERIFY_ATTEMPTS`、`WOOW_VERIFY_WAIT`（上傳後檢查幾次、隔幾秒，預設 3 次、20 秒）、`WOOW_ACK_GUARD_DIFF`、`WOOW_ALLOW_DOWNGRADE`（上面）。`WOOW_HEAVY`、`WOOW_WRANGLER`、`WOOW_TTY` 只給測試換掉工具用。`--help` 印出這些設定、退出代碼和 O12 的取捨（英文）。
- 依序檢查，任何一項失敗就退出，什麼都不上傳：
  1. node 是 22 版；commit 的標題不是 `-` 開頭（見第 7 步）；`WOOW_CONFIRM_SHA` 對得上；環境沒有 `EXPO_PUBLIC_LOCAL_DAEMON`；`git fetch --prune origin` 之後，HEAD 沒變、工作樹乾淨、沒有被設成 assume-unchanged 或 skip-worktree 的追蹤檔（`git status` 看不到它們）、沒有 `packages/app/.env*`，HEAD 在某個 `origin/*` 分支上（代碼 2）。
  2. 上傳模式：沒有 `~/.wrangler`（有的話 wrangler 會改讀那裡的登入）；wrangler 正好是 4.149.0；`whoami --json` 是 owner 的 OAuth 登入，`tokenPermissions` 只有 `account:read`、`user:read`、`pages:write`、`offline_access`，而且能用品牌的帳戶；帳戶裡有品牌的專案（渥屋是 `woowtech-smart-web`）；有品牌的標記檔（渥屋是 `domain-attached`）時，專案要列著品牌的網址（下面；代碼 4，同時印出登入和建專案的指令）。這一步在建置之前，登入過期時幾秒就知道，不必等建置。
  3. `WOOW_FRESH_INSTALL=1` 不在主 checkout（代碼 2）；`npm ci`、其他品牌的複本和建置（代碼 3）。
  4. 建置後：HEAD、工作樹、`.env*`、`~/.wrangler` 再查一次（代碼 2 或 4）；通過才把 stage 搬成 `<OUT>`（匯出裡已放進 `woowtech/web/_headers`）；再複製一份、對照清單，在複本上用品牌的值和基準檔跑 `check-export.mjs`（代碼 3）。dry-run 到這裡結束，印出 `<OUT>`。
  5. 正式站：來源檢查、護欄檔案的 diff、確認（上面；代碼 2 或 7）。
  6. 上傳前：HEAD、工作樹、`.env*`、`~/.wrangler`，以及 wrangler 的版本、登入的 scopes 和帳戶、專案，全部再查一次（確認提示可能讓人想了很久；代碼 2 或 4）。
  7. `wrangler pages deploy <複本> --project-name=<品牌的專案> --branch=main|preview --commit-hash=<sha> --commit-message=<主旨> --commit-dirty=false --cwd=<空目錄>`（代碼 5）。每個值都跟它的旗標在同一個參數裡（`--flag=value`）：以 `-` 開頭的主旨若是獨立的參數，wrangler 會把它當成選項，例如 `--cwd=<目錄>` 會讓它把 `<目錄>/functions` 編成 Pages Functions，跑在網站前面，`check-export.mjs` 看不到。主旨以 `-` 開頭的 commit 腳本直接拒絕。
  8. `pages deployment list` 最新一筆是這個 commit、環境和分支正確；`verify-live.mjs` 一律對這次部署自己的網址（`<hash>.woowtech-smart-web.pages.dev`）比對每個檔，用的是上傳的那份複本；正式站在專案的 `Project Domains` 列著 `smart.woowtech.io` 時，也對它比對一次。`woowtech-smart-web.pages.dev` 本身不是檢查對象：O6 的 Bulk Redirect 開了之後它回 301，而 `<hash>.…pages.dev`（沒開 Include subdomains）仍回 200。部署自己的網址沒過是代碼 6，同時印出回復的方法；`smart.woowtech.io` 已在專案裡卻連不上（連線失敗或 5xx，通常是網域還沒 Active）是代碼 8，不印回復的方法（部署本身是好的），等 Active 後手動跑 `verify-live.mjs`；它回了但內容或標頭不對，是代碼 6。預覽對這次部署的網址，被 Access 保護時印出 `skipped`。
- 退出代碼：0 完成，2 建置前的檢查、來源檢查或確認，3 `npm ci`、其他品牌的複本、建置或 `check-export`，4 wrangler（版本、登入、scopes、帳戶、專案、少了自訂網域、登出沒成功），5 上傳，6 上傳後的檢查，7 護欄檔案的 diff 還沒核准，8 已上傳、部署自己的網址檢查過了，但品牌的網址（`smart.woowtech.io`）在專案裡卻連不上，75 heavy.sh 等不到鎖。
- 自訂網域的標記檔：掛好網域、狀態變成 Active 之後，建一個空檔 `~/.local/share/woowtech-smart/wrangler-pages/domain-attached`（`touch` 就好；Apporo 是同一個目錄的 `domain-attached-apporo`）。有了它，專案的 `Project Domains` 裡缺 `smart.woowtech.io` 就是硬失敗（代碼 4，指向事故流程）：有人把網域拿掉了。沒有它（第一次部署）時，網域不在清單裡不算錯，只檢查部署自己的網址。
- 每一次 wrangler 都在一個新的空目錄裡跑，**標準輸入是 `/dev/null`**，`CLOUDFLARE_ACCOUNT_ID` 固定是品牌的帳戶（渥屋是 WOOWTECH 的），`WRANGLER_CACHE_DIR` 是空的暫存目錄（`pages project list` 和 `pages deployment list` 會先讀快取的帳戶 id，快取還會往上找 `node_modules/.cache`），`WRANGLER_SEND_METRICS=false`。呼叫端的 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_API_KEY`、`CLOUDFLARE_EMAIL`、`WRANGLER_CF_AUTHORIZATION_TOKEN` 和舊名的 `CF_*` 都拿掉：只用 owner 的 OAuth 登入，CI 不部署（`woowtech/workflows.test.mjs`）。能把 API 請求或 refresh token 送去別處的 `CLOUDFLARE_API_BASE_URL`（舊名 `CF_API_BASE_URL`）、`WRANGLER_TOKEN_URL`、`WRANGLER_REVOKE_URL`、`WRANGLER_AUTH_URL`、`WRANGLER_AUTH_DOMAIN`、`WRANGLER_CLIENT_ID`、`WRANGLER_API_ENVIRONMENT`、`CLOUDFLARE_COMPLIANCE_REGION`，以及能在 wrangler 行程裡插程式的 `NODE_OPTIONS`，也一律拿掉。
- 為什麼關掉標準輸入：wrangler 在 stdin 和 stdout 都是終端機時算「互動」。登入的 refresh 失敗時（建置要約 20 分鐘，heavy.sh 又可能排很久，登入可能在這段時間過期或被撤銷），互動的 wrangler 會自己開瀏覽器登入，用它預設那一大串 scopes，並把那個 token 存進 `wrangler-pages`。`pages deploy` 是唯一輸出直接印在終端機上的呼叫，所以只有它會踩到。stdin 是 `/dev/null` 時，過期的登入直接失敗（代碼 5），不會換成權限更大的登入；確認提示讀的是 `/dev/tty`，不受影響。
- **不要把 `$HOME` 當成 wrangler 的工作目錄**：wrangler 會在工作目錄建 `.wrangler`（專案快取）。從 `$HOME` 跑就建出 `~/.wrangler`；wrangler 看到 `~/.wrangler` 是目錄，就把它當舊式的全域設定目錄，不再看 `XDG_CONFIG_HOME`，回報「未登入」，`wrangler logout` 也會登出那個目錄、報告成功，`wrangler-pages` 的 refresh token 卻還有效（2026-10-27 真的發生過）。所以腳本每次在新的空目錄裡跑 wrangler，`~/.wrangler` 存在時拒絕往下（代碼 4），這份 README 裡每一個 wrangler 指令也都這樣寫。
- `deploy-web.sh --logout [pages|reports]`：在上面那個乾淨的環境裡對 `wrangler-pages`（預設）或 `wrangler-reports` 跑 `wrangler logout`，`~/.wrangler` 存在時拒絕，最後一定要 `wrangler whoami --json` 回 `loggedIn:false` 才算成功（沒成功是代碼 4）。不看工作樹，緊急時也能用。
- 腳本要能在 macOS 的 `/bin/bash` 3.2 跑（`deploy:web` 用 `bash` 叫它）：不用陣列、`mapfile`、`${x,,}`，`set -e` 下不用 `&&` 當 if。
- 已停用的 `deploy-app.yml`（第 18 節）被打開也部署不了：CI 上沒有 owner 的登入，腳本在建置前就停下（代碼 2 或 4）。

wrangler 登入（owner；一次）。每一行都從空的暫存目錄跑，而且在 `~/.wrangler` 存在時不跑（見上面「不要把 `$HOME` 當成 wrangler 的工作目錄」）：

```bash
test ! -d ~/.wrangler && cd "$(mktemp -d)" && XDG_CONFIG_HOME=$HOME/.local/share/woowtech-smart/wrangler-pages npx --yes wrangler@4.149.0 login --device --scopes account:read user:read pages:write   # 在任何裝置上按允許，代碼 5 分鐘內有效
test ! -d ~/.wrangler && cd "$(mktemp -d)" && CLOUDFLARE_ACCOUNT_ID=9c27f623ee596e0b67be56263bcb1974 XDG_CONFIG_HOME=$HOME/.local/share/woowtech-smart/wrangler-pages WRANGLER_CACHE_DIR=$(mktemp -d) npx --yes wrangler@4.149.0 whoami --json
#   loggedIn: true；accounts 有 9c27f623…；tokenPermissions 只有 account:read、user:read、pages:write、offline_access
```

- owner 常透過 Omnigent 遠端操作，所以用 `--device`（4.119.0 起才有）。登入、部署都用 4.149.0（2026-10-08），它有 `login --device`、`login --scopes`、`whoami --json`。不再用 `packages/app` 的 4.105.0。
- 已知限制：腳本和這份 README 把 wrangler 釘在 4.149.0，但 `npx --yes wrangler@4.149.0` 在 npx 快取裡沒有它時，會重新解析它的間接相依套件，這些套件的版本範圍不是固定的（審查時數過，當時的 `~/.npm/_npx` 快取裡約有 19 個；之後沒有重數），而且 npx 會執行安裝腳本。要固定的話：commit 一份 wrangler 4.149.0 的 `package.json` 和 lockfile，用 `npm ci --ignore-scripts` 安裝。這一輪沒做（C 的決定：不做），留給 owner 決定。
- 兩個登入目錄，各自只有自己的 scopes：`wrangler-pages`（上面三個；不能改 DNS、加 Worker 或路由）和 `wrangler-reports`（回報 Worker 用的 `account:read user:read workers_scripts:write workers_routes:write zone:read`，見 `woowtech/ai-content-report-cloudrun/README.md`）。`wrangler-reports` 固定用 wrangler 4.149.0，用完一定 logout：O12 只放寬 Pages 的登入，因為這組 scopes 含 `workers_routes:write`，能改 zone 的 Worker 路由（這個分開的做法要 owner 確認）。接收器 README 的指令寫成 shell 函式 `wr`，不是變數 `$WR`：zsh 不會把變數拆成指令和參數。舊的 `wrangler-home` 不再使用，也不要在那裡重新登入：它是 wrangler 預設的一大串 scopes（Workers 腳本和路由、Tunnel、Secrets Store、憑證、Email Routing）。
- wrangler 一定帶 `offline_access`，refresh token 存在 `wrangler-pages` 的檔案裡，這台 Mac 上同一個使用者的程式都讀得到。所以 scopes 只給 Pages：拿到它的人能部署網站，也能刪部署、拿掉自訂網域、刪專案，但不能在 zone 加一條 Worker 路由繞過所有部署檢查。
- 撤銷：`woowtech/scripts/deploy-web.sh --logout`（回報 Worker 的那組用 `--logout reports`），再到 Cloudflare 儀表板撤銷 wrangler 的 OAuth 授權。儀表板那一步不能省：`wrangler logout` 把 refresh token 送去撤銷，但不看對方的回應就清掉本機的檔案。為什麼不直接敲 `wrangler logout`：`~/.wrangler` 存在時 wrangler 不看 `XDG_CONFIG_HOME`，會「成功」登出錯的那個目錄，`wrangler-pages` 的 refresh token 還有效；環境裡設了 `CLOUDFLARE_API_TOKEN` 時它什麼都不做就回報成功。`--logout` 在乾淨的環境裡跑，最後要 `whoami --json` 回 `loggedIn:false` 才算成功。手動做的話，每個目錄（`wrangler-pages`、`wrangler-reports`）各做兩行，第二行要印出 `loggedIn: false`：

  ```bash
  test ! -d ~/.wrangler && cd "$(mktemp -d)" && XDG_CONFIG_HOME=$HOME/.local/share/woowtech-smart/wrangler-pages env -u CLOUDFLARE_API_TOKEN npx --yes wrangler@4.149.0 logout
  test ! -d ~/.wrangler && cd "$(mktemp -d)" && CLOUDFLARE_ACCOUNT_ID=9c27f623ee596e0b67be56263bcb1974 XDG_CONFIG_HOME=$HOME/.local/share/woowtech-smart/wrangler-pages WRANGLER_CACHE_DIR=$(mktemp -d) env -u CLOUDFLARE_API_TOKEN npx --yes wrangler@4.149.0 whoami --json   # {"loggedIn": false}
  ```

- 建專案（一次；這會佔用 `woowtech-smart-web.pages.dev`，Direct Upload 的專案之後不能改接 Git）：

  ```bash
  test ! -d ~/.wrangler && cd "$(mktemp -d)" && \
  CLOUDFLARE_ACCOUNT_ID=9c27f623ee596e0b67be56263bcb1974 XDG_CONFIG_HOME=$HOME/.local/share/woowtech-smart/wrangler-pages WRANGLER_CACHE_DIR=$(mktemp -d) \
    npx --yes wrangler@4.149.0 pages project create woowtech-smart-web --production-branch main
  ```

`_headers`（`woowtech/web/_headers`；部署時複製進匯出，不放 `packages/app/public/`，否則桌面版和 daemon 自帶的網頁介面都會多一個公開的 `/_headers`）：

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' https: wss: ws: data: blob:; worker-src 'self' blob:; child-src 'self' blob:; frame-src 'self' blob: data:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Frame-Options: DENY
  Strict-Transport-Security: max-age=31536000
  Cross-Origin-Opener-Policy: same-origin
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=(), browsing-topics=()
  Cache-Control: public, max-age=0, must-revalidate, no-transform

/_expo/static/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
```

- CSP 是「對等版」（O1，2026-10-27）：app.paseo.sh 做得到的這裡都做得到。`'unsafe-inline'` 給 mermaid 圖和 HTML 檔案預覽（`srcdoc` 的 iframe 繼承頁面的 CSP，裡面跑 inline script）；`'unsafe-eval'` 給外掛的 client bundle（`plugins/evaluate.ts` 的 `globalThis.eval`）和 HTML 預覽；`'wasm-unsafe-eval'` 給 xterm 的圖片 addon；`blob:` 給 HTML 預覽。script-src 沒有任何主機來源，所以第三方網域的 script 和 worker 裡的 `importScripts`（例如 expo-camera 去 jsdelivr 載的 jsQR）都會被擋。
- `connect-src https: wss: ws:`：relay、回報、更新紀錄（raw.githubusercontent.com）、使用者自己輸入的圖示網址，以及任何直連的主機。IP 和 IPv6 沒辦法寫成主機來源，所以只能用 scheme。`data:`、`blob:` 給選圖和附件。不加 `upgrade-insecure-requests`：它會把 `ws://localhost` 改寫成 `wss://`，直連就壞了。
- `object-src`、`base-uri`、`form-action`、`frame-ancestors` 都是 `'none'`，加上 `X-Frame-Options: DENY`：擋點擊劫持（被框住時誘騙使用者按 Connect）。`frame-ancestors` 只能放在標頭。srcdoc 的 frame 不受它影響。
- COOP `same-origin`：用 `window.open` 打開網頁版的頁面拿不到視窗把手。App 沒有用 `window.opener`，外部連結都用 `noopener,noreferrer` 開。它不是 DoubleClickjacking 的防護（第 19 節）。
- `Referrer-Policy: no-referrer` 不會讓 Origin 變成 null：CORS 請求和 WebSocket 一定送真正的 Origin。
- Permissions-Policy 不列 `microphone`（預設 self，聽寫照樣能用），也**不准**把 `local-network`、`loopback-network`、`local-network-access` 設成 `()`，否則直連（D3）就失效了。`camera=()`：網頁版的掃描畫面本來就顯示不支援。
- HSTS 只對 smart.woowtech.io 這個主機，不加 includeSubDomains 和 preload；設了之後有一年的黏著期。不加 X-Content-Type-Options：Pages 預設已經送 nosniff。
- `no-transform`：HTML 的回應帶它時，Cloudflare 不注入 zone 的 Bot JavaScript Detections（woowtech.io 的 zone 開著，aiot.woowtech.io 的每一頁都有 `/cdn-cgi/challenge-platform/…`），Rocket Loader 這類改寫應該也一起停掉。注入的程式會在這個 origin 裡執行、讀得到 localStorage 裡的配對憑證。`/_expo/static/*` 先用 `! Cache-Control` 卸掉上面那條（同名標頭會用逗號合併），JS 照常壓縮，再設 immutable（檔名有 hash）。先卸再設是否有效、`_headers` 會不會套用在 SPA fallback 上，都要等第一次部署由 `verify-live.mjs` 確認；設不上 immutable 就刪掉那一行。
- 不加 `Clear-Site-Data`：只有事故時的清除版才加（下面），平常加了每次載入都會清掉使用者的主機。
- 中間版和嚴格版（O1 沒選，留著備用）：中間版把 script-src 改成 `'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: 'sha256-<mermaid runtime 的 hash>'`，外掛照常，只有 HTML 預覽裡的 inline script 不跑；嚴格版是 `'self' 'wasm-unsafe-eval' 'sha256-Ecv/2doT3zwQn0Z1wP1yCJvUF6pQjJvphxR9mBdzjhk='`（hash 沒重算過），外掛 UI 和預覽的 script 都不能用。換版本時，`web-deploy.test.mjs` 的 `_headers` 那一項要一起改（它檢查對等版），mermaid 的 hash 要用 `html.gen.ts` 重算。

不載入第三方程式：

- 先講限制：在 `'unsafe-eval'` 加 `connect-src https:` 之下，`fetch(url).then((r) => r.text()).then(eval)` 不受 CSP 管，外掛系統本身就是這樣。所以下面幾層擋的是「不小心帶進來的」第三方程式；刻意寫進 bundle 的，靠部署前的程式審查。
- CSP：script-src 沒有外部主機。
- `woowtech/web/check-export.mjs <匯出>`（部署腳本每次都跑）：
  - `index.html` 是唯一的 HTML 檔。每個 `<script>` 都要有名字剛好是 `src` 的屬性（`data-src` 不算，那會是一段 inline 程式）；任何標籤都不准有 `on*` 屬性或 `javascript:` 網址（連 `jav&#x09;ascript:`、`javascript&colon;` 這種用字元參照拆開的也算）；每個 script 網址用 `new URL(src, "https://smart.woowtech.io")` 解開，要在本站（或在基準檔的 `scriptUrls` 裡）；而且剛好一個 `/_expo/static/js/web/index-*.js` 入口。標籤用能處理引號裡的 `>` 的方式拆開，所以 `<div title=">" onclick=…>` 藏不住 `onclick`。
  - JavaScript 只准在 `_expo/static/js/web/` 底下，副檔名 `.js`（入口和 lazy chunk 都在那裡）；別處的 `.js`、`.mjs`、`.cjs` 一律失敗，基準檔也不能放行。
  - 沒有 `404.html`、`_redirects`、`_worker.js`、`_routes.json`、`functions/`、source map、`.env*`、symlink，也沒有檔名像 service worker 的檔（`sw.js`、`sw-*.js`、`service-worker*.js`、含 `workbox` 的）。
  - 每個檔不超過 25 MiB（Pages 的上限；23 MiB 以上警告並列出最大的檔），總數不超過 20,000。上游的 bundle 是 22.5 MiB，fork 的大小要建置後才知道；超過時拆 chunk，或把 3.5 MB 的 mermaid runtime 改成獨立的檔。
  - 其他的檔都要是 Expo 會匯出的資料：圖片（`png jpg jpeg gif webp avif bmp ico`）、字型（`ttf otf woff woff2`）、聲音和影片（`wav mp3 ogg m4a mp4 webm`）、`css`、`json`、`txt`。別的失敗，除非基準檔的 `files` 列著它的路徑和 SHA-256：`.svg`、`.xml` 這類文件可以帶 script，`.wasm` 是程式碼，沒有副檔名的檔不知道是什麼。上游 0.10.3 的實際匯出只有 `png`、`ico`、`css`、`json`、`txt`、`js`、`html`；fork 的匯出會不會多出別的（`packages/app/assets/` 底下有兩個 `.svg` 和一個 `.wav`），第一次真的 dry-run 看過了：`a494c7688` 的匯出 40 個檔，只有 `png`（28）、`js`（5）、`json`（2）、`txt`、`ico`、`html`、`css` 各 1，加 `_headers`，沒有 `.svg`、`.xml`、`.wasm`，基準檔的 `files` 是空的。
  - `_headers` 跟 `woowtech/web/_headers` 完全相同，不超過 100 條規則、每行不超過 2,000 字。
  - bundle 裡要有收件網址、`relay.woowtech.io`、`smart.woowtech.io`（證明 `BRAND_WEB_APP` 在裡面）和 `woowtech smart`；不能有 `app.paseo.sh`、`relay.paseo.sh`、上游的 CHANGELOG 網址、`cloudflareinsights`、`googletagmanager`、`google-analytics`、`posthog`、`sentry.io`、`cdn.segment.com`、`cdn.segment.io`、`api.segment.io`。不擋 `segment.`：React Navigation 一定有 `current.segment.replace(...)`。
  - 跟基準檔 `woowtech/web/export-baseline.json` 比：所有絕對 `http(s)`、`ws(s)` 網址的來源（scheme 加 host；`connect-src` 允許任何 ws 主機，所以 ws 也算）、所有像 script 的網址（`.js`、`.mjs` 結尾的網址，以及 cdn.jsdelivr.net、unpkg.com、cdnjs.cloudflare.com 底下的任何網址）、`eval(`、`new Function(`、`importScripts(`、`serviceWorker` **剛好**各出現幾次、`files` 的路徑和 SHA-256。多出基準沒有的來源、script 網址或檔案就失敗；四個計數多或少都失敗（只准往下的計數，會替日後悄悄加回來的程式留位子；計數真的變少時，看過原因再把基準檔往下調）；基準有、這次匯出沒有的來源和檔案只印出來。
- 基準檔：
  - Lane C 提交的是空的（`origins`、`scriptUrls`、`sinks` 都空），空的基準一律以「not initialized」失敗，所以第一次真的部署之前，一定要先跑一次真的 dry-run 寫好它。2026-10-28 已用第一次真的 dry-run 寫好並提交（`a494c7688`），逐項看過的結果在驗證紀錄。
  - 寫入：`node woowtech/web/check-export.mjs <匯出> --write-baseline`（其他檢查都過才寫，而且不看原來的基準檔），再 `npm run format:files -- woowtech/web/export-baseline.json`，提交。基準檔是 `{ origins, scriptUrls, sinks, files }`；`files` 可以沒有（Lane C 提交的空檔就沒有）。
  - 寫完要逐一看：每個 `scriptUrls` 都要是不會被載入的說明連結，或已知被 CSP 擋下的 jsQR（`https://cdn.jsdelivr.net/npm/jsqr@1.2.0/dist/jsQR.min.js`）；上游的 bundle 也有一個說明連結 `https://github.com/jquery/jquery/blob/master/src/event.js`。`origins` 裡的 `ws://`、`wss://` 項目是哪裡來的，每個 `files` 項目是什麼檔（`.svg` 的內容有沒有 script）。`serviceWorker` 的次數記下來：fork 在網頁上也匯入整個 `expo-notifications`，它的 `getDevicePushTokenAsync.web.js` 有 `navigator.serviceWorker.register`；`app.config.js` 沒設 `notification.serviceWorkerPath`，那段程式只會丟錯、不會註冊（守門檢查）。來源清單很長（上游約 100 個，多半是說明連結），只看新出現的。看過的結果寫進下面的驗證紀錄。
  - 之後每次有變動（新增或減少），部署前先更新並提交。基準檔是五個護欄檔案之一：它跟線上正式站那版的 commit 有任何差異，`deploy-web.sh` 就停在代碼 7，要 owner 看過 diff（上面）。`web-deploy.test.mjs` 對提交的基準檔只檢查形狀（空的，或格式正確：字串陣列、非負整數的計數、`files` 的值是 SHA-256、除了上面那個 jsQR 之外沒有來自 CDN 的 script 網址），所以提交真正的基準檔不會讓 CI 變紅；內容對不對，由 owner 看那份 diff 判斷。
- `woowtech/web/verify-live.mjs <網址> <匯出>`（部署腳本上傳後跑；手動也可以）：`/` 和 `/settings/general`（SPA fallback）回 200 `text/html`、跟匯出的 `index.html` 逐 byte 相同、帶 `_headers` 的每一個標頭、`Cache-Control` 有 `no-transform`；匯出的每一個檔用同樣的路徑去抓，SHA-256 相同，`/_expo/static/` 底下沒有 `no-transform`；`/_headers` 不會回那個檔本身；頁面裡沒有 `challenge-platform`、`cloudflareinsights`、`/cdn-cgi/`。另外要一個 `/_expo/static/js/web/` 底下不存在的檔：SPA fallback 回的是 `index.html`，在 `/_expo/static/*` 的規則下拿到 immutable 的 `Cache-Control`、沒有 `no-transform`，zone 的 JavaScript Detections 可能只注入這種回應，兩個頁面卻乾淨；`_headers` 分不出 fallback 的 HTML 跟真的 chunk，這個缺口只有這個探測在擋（抓到注入時回到 O4）。輸出 JSON。退出代碼：0 通過，1 有檢查沒過，2 用法錯誤，3 網站根本沒回應（兩個頁面都連不上或都是 5xx，例如自訂網域還沒 Active）。它能發現檢查當下 Worker 路由或 zone 設定改了內容，擋不住只對部分訪客動手的情況。
- Cloudflare 的設定：Pages 的 Web Analytics 保持關閉（開了之後下次部署會自動注入，也違反隱私權政策「沒有分析或追蹤工具」）；不開 Zaraz、Rocket Loader，不替 smart.woowtech.io 加 Cache Rules。
- Workers 路由：zone 裡任何會比對到 smart.woowtech.io 的 Worker 路由（`smart.woowtech.io/*`，或儀表板選了 Zone 時預填的 `*.woowtech.io/*`）都會跑在 Pages 前面，可以送任意 JS 給所有訪客，完全不經過部署檢查；Cloudflare 沒有路由變更的通知。部署用的登入沒有路由權限，owner 每次部署 session 在儀表板看一次（下面）。

owner 在 Cloudflare 的步驟：

- 建好專案後：確認 Web Analytics 沒開；Notifications → Add → Pages 的「Project updates」，專案選 `woowtech-smart-web`，Deployment started、failed、success 都寄給 owner。
- 自訂網域：Workers & Pages → `woowtech-smart-web` → Custom domains → Set up a domain → `smart.woowtech.io` → Activate domain，CNAME 會自動建立。**不要**先手動建 CNAME（會變成 522）。woowtech.io 沒有 CAA。驗證：`dig +short A smart.woowtech.io`、`curl -sSI https://smart.woowtech.io/`、`openssl s_client` 看憑證。狀態變成 Active 之後，建標記檔 `touch ~/.local/share/woowtech-smart/wrangler-pages/domain-attached`（上面）；再啟用 pages.dev 的 Bulk Redirect（下面 O6）。第一次部署在這之前，所以它檢查的是部署自己的網址。
- 每次部署 session：Websites → woowtech.io → Workers Routes，確認沒有任何 pattern 比對到 smart.woowtech.io（包括 `*.woowtech.io/*`、`*woowtech.io/*`；這個 zone 已經有 bni-events、emqx-mcp、emqx-mcp-oauth、simon-sales 的路由），清單記進驗證紀錄；之後看 Manage Account → Audit Log 有沒有不是自己做的 Pages、Workers、DNS 變更。
- 選做（O6）：Pages 的 Settings → General → Enable access policy 保護預覽部署；Bulk Redirect 把 `woowtech-smart-web.pages.dev` 轉到正式網址；定期刪掉舊部署（每次部署的網址會一直公開）。CORS 和回報的 Worker 都不放行 pages.dev，在那裡 relay 照樣能用，但憑證會存在另一個 origin。
- O4：只有在 `verify-live.mjs` 加了 `no-transform` 之後仍看到 `challenge-platform` 時才要決定：關掉整個 zone 的 JavaScript Detections（aiot 等站也受影響），或保留並在隱私權政策加一句 Cloudflare 會加入安全檢查程式。

這個網域的承諾：smart.woowtech.io 永遠只服務這個 App；不刪 Pages 專案、不拿掉自訂網域、不改作他用。新 home 的 `config.json` 永久寫著這個網址，網域被改作他用，或專案被刪、CNAME 懸空（`woowtech-smart-web.pages.dev` 是全域的名稱），都會變成直通 daemon 的入口。出事時的回復方法是部署維護頁，不是拿掉網域。真的要停用時，先發一版 daemon 在解析設定時拿掉這個來源（比照 `woowtech-cors-origins.ts` 的 `withoutUpstreamWebApp`），等使用者都更新後才動網域。

回復：

- Pages：儀表板 Deployments → ⋯ → Rollback to this deployment，立即生效，只限成功的 production 部署；或 API `POST https://api.cloudflare.com/client/v4/accounts/9c27f623ee596e0b67be56263bcb1974/pages/projects/woowtech-smart-web/deployments/<id>/rollback`。wrangler 沒有 Pages 的 rollback 指令。
- 要回到哪一版：腳本在正式站上傳前讀下線上最新一筆 production 部署的 Id 和 commit。上傳（代碼 5）或上傳後的檢查（代碼 6）失敗時，它印出那個 Id、commit 和儀表板的網址（`https://dash.cloudflare.com/<帳戶>/pages/view/woowtech-smart-web/<Id>`）。沒有自動重傳：重傳也是部署，要有人決定。注意 `deployment list` 排的是建立時間：在儀表板按過 Rollback 之後，最新一筆不一定是正在上線的那版。上傳失敗時先看 Deployments 清單，wrangler 可能已經建好部署才在等它完成時失敗。
- 第一次部署沒有上一版可以回：部署另一個 commit，或部署維護頁（只有 `index.html` 和 `_headers`，寫「維護中」；它過不了 `check-export.mjs` 的入口檢查，所以由 owner 用上面的登入在暫存目錄手動 `wrangler pages deploy`）。
- daemon 的預設（第 19 節）發佈之後只能再出一版。使用者的暫時做法：`PASEO_APP_BASE_URL`，以及 `woowtech-smart daemon config set daemon.cors.allowedOrigins '[]'`，**再執行 `woowtech-smart daemon restart`**（只改設定只擋新的連線，已經開著的網頁版連線要重啟才會斷）。

事故流程（網站、Cloudflare 帳號或部署登入疑似被入侵）：

1. 回復到最後一個確定乾淨的 production 部署。
2. 撤銷登入：`woowtech/scripts/deploy-web.sh --logout` 和 `woowtech/scripts/deploy-web.sh --logout reports`（`wrangler-pages`、`wrangler-reports` 兩個都做；各自要 `whoami --json` 回 `loggedIn:false` 才算成功，腳本會檢查）。沒有腳本可用時，照上面「撤銷」的手動兩行對兩個目錄各做一次，一樣要看到 `loggedIn: false`：直接敲 `wrangler logout` 在 `~/.wrangler` 存在時會登出錯的目錄，`wrangler-pages` 的 refresh token 還有效。然後到儀表板撤銷 wrangler 的 OAuth 授權；換 Cloudflare 密碼、檢查 2FA；看 audit log、Workers Routes 和 Pages 的部署清單（部署被刪、網域被拿掉、專案被刪，都是 `pages:write` 做得到的）。
3. 找 service worker：在攻擊者那一版的部署檔案裡搜尋 `serviceWorker`，記下 worker 腳本的路徑。回復之後那個路徑會被 SPA fallback 回成 `text/html`，瀏覽器的更新檢查因為 MIME 不符而失敗，舊的 worker 可能繼續攔截導覽，所以光回復不夠。
4. 部署「清除版」：同一個乾淨的 commit，`_headers` 的 `/*` 加 `Clear-Site-Data: "cache", "storage"`；找到 worker 路徑的話，在那個路徑放一支自我解除的 worker（`install` 時 `skipWaiting()`，`activate` 時 `registration.unregister()`，再把所有 client 重新導覽一次），那個路徑的回應也帶 `Clear-Site-Data`。至少放 30 天（瀏覽器至少每 24 小時檢查一次 worker 更新）。代價：所有網頁版使用者都要重新配對。平常的 `_headers` 不准有 `Clear-Site-Data`（守門），所以清除版由 owner 手動上傳，或在事故分支上連測試一起改。
5. 通知使用者（版本說明、支援頁、LINE 官方帳號）。對象有兩種人：曾在網頁版配對過的人，以及曾讓 smart.woowtech.io 連到這台電腦的人（按過「連到這台電腦」，或直連過 localhost）。後者沒有配對過，但被入侵的網站可以不經提示連上他的 daemon、以 owner 身分操作，網站修好之後它留下的東西還在。請他們在自己的電腦上依序做：
   1. 輪替 daemon 金鑰（第 19 節「金鑰輪替」）。有設直連密碼的人，一併用 `woowtech-smart daemon set-password` 換掉。做完之後 daemon 是開著的。
   2. 看有沒有被接上別人的 Hub：`woowtech-smart hub status`。HUB 欄有網址的話，執行 `woowtech-smart hub disconnect --force`，再執行 `woowtech-smart daemon config set daemon.hub.enabled false`（第 28 節）。
   3. 檢查設定：`woowtech-smart daemon config get`，逐項看 `daemon.cors.allowedOrigins`、`app.baseUrl`、`daemon.terminalProfiles`、`agents.providers`、`plugins`（還有 `pluginsEnabled`）有沒有自己沒設過的值；不用 Hub 的人 `daemon.hub.enabled` 應該沒設或是 false。有不認得的，整個欄位移除：`woowtech-smart daemon config unset <路徑>`；要保留自己的項目就用 `woowtech-smart daemon config set <路徑> '<JSON>'` 重寫整個欄位（`plugins` 和 `agents.providers` 的內層是動態鍵，不能只指一項）。不再需要網頁直連的人：`woowtech-smart daemon config set daemon.cors.allowedOrigins '[]'`。
   4. `woowtech-smart daemon restart`（桌面版：結束 App 再重新打開）。`daemon.hub.enabled`、`plugins` 的變更要重啟才生效；已經開著的網頁版連線也要重啟才會斷，第 3 步的 `'[]'` 只擋新的連線。

   daemon 不在預設 home（`~/.woowtech-smart`）時，每個指令都加 `--home "<路徑>"`。偷走的 offer 沒有期限，只有第 1 步能撤銷。owner 連線能開終端機、跑 agent，這份清單只清得到 daemon 這一層留下的東西；懷疑對方真的連上來過的人，也要檢查電腦上有沒有別的殘留（登入項目、`~/Library/LaunchAgents`、crontab、`~/.ssh/authorized_keys`、shell 設定檔）。

6. 事後檢討寫進驗證紀錄：時間線、影響範圍、哪一層沒擋住。

部署後檢查（正式站掛好網域之後；沒過就不能發佈帶新預設的 daemon、CLI 和桌面版）：

- 線上內容：`node woowtech/web/verify-live.mjs https://smart.woowtech.io <匯出>`；`curl -sSI https://smart.woowtech.io/` 看標頭；入口 JS 的回應是 200、沒有 `no-transform`；`/` 和 `/settings/general` 的 `challenge-platform` 都是 0 次。
- Playwright：`node woowtech/web/hosted-web-smoke.mjs --base https://smart.woowtech.io --pair-url <daemon pair 的連結> --direct 127.0.0.1:6791 --grant-local-network`，daemon 用新的 home 起在 6791（不准用 6770 和 6767）。情境 S1–S10：首頁沒有 CSP 違規、只連該連的主機；貼上配對（確認畫面、500 ms 的合成點擊不算、武裝後滑鼠移過去按下才算、經 relay 上線）；開連結（hash 一秒內清掉、`postMessage` 不會重問、取消後重新整理不再問、`#x#offer=` 不問）；連線後的頁面和返回鍵；直連；回報的 CORS；更新紀錄；公開網址不探測 `localhost:6770`、桌面看得到「連到這台電腦」、手機模擬看不到；沒有註冊 service worker；金鑰改變的連結被擋下、已存的連線不變。不加 `--grant-local-network` 再跑一次：直連要失敗，relay 照樣要過。無頭模式裡 Connect 一直停用時，加 `--headed` 重跑。S1 和 S8 在公開的 https 網址上，對任何 loopback（任何 port）、`0.0.0.0`、私有（RFC 1918）、共用（100.64/10，Tailscale）、link-local、unique-local 位址或 `.local` 主機的請求或 WebSocket，在還沒按任何東西之前就算失敗，不只是 `localhost:6770`（上游的 6767、其他 loopback 位址和區網探測都擋得到）；本機 E2E 的 loopback 頁面不受這條限制。輸出和錯誤訊息裡的 `#offer=…`、配對連結本身都換成 `[redacted]`，可以貼進驗證紀錄。
- 回報 Worker 的 V1–V5、V8（`woowtech/ai-content-report-cloudrun/README.md`）。
- 實機（owner）：見「接下來」的「配對連結打開網頁版的實機驗收」。

瀏覽器限制（直連；relay 在所有瀏覽器都能用）：

| 目標                                                            | Chrome 桌面／Android 151+                                                        | Firefox 154+                           | Safari 和所有 iOS 瀏覽器       |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------ |
| `ws://localhost:6770`（daemon 預設）                            | 跳提示「存取這部裝置上的其他應用程式和服務」，允許後可以連；拒絕後要到網站設定改 | 有 daemon 回應時才跳提示，允許後可以連 | 擋下（混合內容），只能走 relay |
| `ws://<區網 IP>` 或 `ws://<名稱>.local`（要改 `daemon.listen`） | 跳「存取區域網路上的其他裝置」；macOS 15 起 Chrome 另外要系統的區域網路權限      | 擋下                                   | 擋下                           |
| `ws://<其他主機名稱>`（例如 Tailscale 的 100.64/10）            | 擋下（混合內容）                                                                 | 擋下                                   | 擋下                           |
| `wss://<主機>`（受信任的憑證）                                  | 可以；私有位址連上後跳區域網路提示                                               | 可以                                   | 可以                           |

- Safari 的 ITP 在 7 天沒有互動後清掉這個網站能寫的所有儲存，存好的主機就不見了；加到主畫面的網頁 App 有自己的一份儲存。跟上游一樣。
- 從 LINE 打開的連結會進 LINE 的內建瀏覽器，儲存跟一般瀏覽器分開。
- 來源和沒實際開瀏覽器看過的格子見 web-spec.md 第 4 節（Chrome 的 websocket.cc、Firefox 的 `network.lna.*`、WebKit 的 MixedContentChecker）。

每次發版：App 發新版時，從同一個 commit 跑一次 `deploy-web.sh`，網頁版才會跟 App 同版。fork 的 daemon 不會自己更新，網頁版要能連舊版的 daemon（0.8.x），靠上游 protocol 的 COMPAT 機制。新的外部網域或 eval 類呼叫會讓 `check-export.mjs` 失敗：看過才更新基準檔並提交。每次部署 session 後看一次 audit log 和 Workers Routes。

測試與守門：

- `woowtech/web-deploy.test.mjs`（CI 會跑；不建置、不登入、不連網）：
  - 只有 `deploy:web` 部署到 Pages，而且它正好是 `bash ../../woowtech/scripts/deploy-web.sh`（上游那行會用我們的登入在 WOOWTECH 的帳戶建出 `paseo-app` 專案）。
  - `deploy-web.sh` 在一個暫存 repo（本機的 bare repo 當 origin）裡用假的 wrangler、heavy.sh、npm、npx 跑：dry-run 在 stage 裡建置、不跑 wrangler、建置指令和環境、heavy.sh 的 label；正式上傳的每一個 wrangler 參數（`--flag=value` 的形式，`--cwd` 是空目錄）、帳戶、登入目錄、空的快取和工作目錄、stdin 不是終端機、呼叫端的憑證和端點變數都沒傳下去、不登出、上傳的是複本、沒有終端機也上傳、掛上網域後多對 `smart.woowtech.io` 檢查（`woowtech-smart-web.pages.dev` 本身不檢查）、網域列著卻連不上是代碼 8 而且沒有回復提示、標記檔存在而專案沒有網域是代碼 4；預覽（不做來源檢查和護欄 diff）；`/bin/bash` 跑完整的正式上傳和確認；`WOOW_CONFIRM_SHA`（打錯在建置前就退出）；確認時列出正式站的 commit 和 diff；來源檢查（祖先才放行；退版、本機沒有的 commit、讀不出的清單都拒絕；`WOOW_ALLOW_DOWNGRADE=1` 加終端機的答案才放行；被 `--prune` 清掉的遠端分支不算在 origin 上）；護欄檔案的 diff（第一次部署、改過、雜湊對不上、在終端機輸入雜湊、超長的 diff 被截斷而雜湊算全部）；`WOOW_FRESH_INSTALL=1` 一個 lockfile 只 `npm ci` 一次、之後重用匯出；重用 dry-run 的匯出，但不重用不乾淨的，也不重用清單對不上的（被改過的匯出會重建，上傳的是複本）；建置失敗時留下舊的匯出、沒有 stage；建置途中改了追蹤檔、換了 HEAD、冒出 `.env`、冒出 `~/.wrangler`，都在建置後被發現、匯出沒有被放到位；assume-unchanged 和 skip-worktree 的檔；`--logout`；`-` 開頭的 commit 標題，和含引號、`$`、反引號、`--branch=` 的標題；在 pseudo-terminal 裡跑（macOS 的 `script`，其他平台顯示 skipped）：提示出現、錯的答案被拒、wrangler 的 stdin 都不是終端機；以及每一種拒絕：不乾淨、沒推、`.env`、`EXPO_PUBLIC_LOCAL_DAEMON`、設定用錯地方、確認不符或讀不到、沒登入、scopes 太多、只有 `account:read` 加 `user:read`（沒有 `pages:write`）、建置後 scopes 變多、別的帳戶、API token、沒有專案、wrangler 版本不對、`~/.wrangler`、`check-export` 擋下的匯出（inline script、`404.html`、第二個 HTML、`app.paseo.sh`、超過 25 MiB 的 sparse file）、上傳失敗（印出前一個部署的 Id、commit 和儀表板網址）、最新部署不是這個 commit、環境或分支不對、線上內容不符、heavy.sh 的 75。假工具都是 POSIX sh：這台 Mac 忙的時候 node 要一秒才啟動。需要 node 22 的項目在沒有 node 22 的機器上顯示 skipped（這台 Mac 和 CI 都有，看到 skipped 就是沒跑到）。
  - `_headers`：四個 `'none'`、script-src 沒有主機或 scheme 來源而且是對等版、connect-src 有 `https:` `wss:` `ws:`、沒有 `upgrade-insecure-requests`、XFO、HSTS、COOP、Permissions-Policy 沒關掉麥克風和區域網路、HTML 有 `no-transform` 而 JS 先卸掉、沒有 `Clear-Site-Data`、規則數和行長。
  - `packages/app/public/` 沒有 Pages 的設定檔，`public/index.html` 沒有 `<script>`。
  - Expo 的 SPA 匯出（`serializeHtml.js` 的 `htmlFromSerialAssets`）只寫 `<script src=… defer>`，唯一的 inline `<script type="module">` 只給 hydrate；`app.config.js` 的 `web.output` 仍是 `"single"`。真正的檢查是 `check-export.mjs` 看實際的產物。
  - `check-export.mjs` 的小匯出：React Navigation 的 `segment.replace` 和 Expo 的 `importScripts(ASYNC_WORKER_BASE)` 會過；像 Expo 寫的 `index.html` 會過；不在基準裡的 jsQR 網址失敗、列進去就過；空的基準失敗；`serviceWorker` 變多、像 worker 的檔名失敗；`app.config.js` 沒有 `serviceWorkerPath`；新的來源（含 `ws://`、`wss://`）、多一個 `eval(` 失敗，少一個也失敗，`--write-baseline` 寫出的檔再檢查會過；`_worker.js`、`_routes.json`、`_redirects`、`functions/index.js`、`.env`、`assets/.env.local` 各自放進匯出都失敗；`.js`、`.mjs`、`.cjs` 在 `_expo/static/js/web/` 之外失敗；圖片、字型、`css`、`json`、`txt` 直接過，`.svg`、`.xml`、`.wasm` 和沒有副檔名的檔要基準檔列著路徑和 SHA-256，列了錯的雜湊失敗；`data-src` 的 inline 程式、`onload`、引號裡有 `>` 後面的 `onclick`、`javascript:`（含字元參照拆開的）、外站、`//` 開頭和 `\` 開頭的 script 網址都失敗，列在基準檔裡的外站網址過；第二個 HTML、source map、symlink、超過 25 MiB（用磁碟上的大小）、少了必要的字串都失敗；提交的基準檔是空的或格式正確（形狀檢查本身也有它抓得到的壞例子）。
  - `verify-live.mjs` 對一個照 Pages 的方式服務匯出的本機伺服器（檔案、SPA fallback、`_headers` 的規則；ephemeral port）：照實服務時通過；HTML 被注入 `/cdn-cgi/`、bundle 被改、SPA fallback 少了 CSP、JS 帶 `no-transform` 都失敗；`/_expo/static/js/web/` 底下不存在的檔會被要一次，只有那個回應被注入也會失敗；兩個頁面都連不上或都是 5xx 是代碼 3，一個頁面壞掉仍是 1；被 Access 轉址的預覽只有加 `--allow-access` 才略過。`hosted-web-smoke.mjs` 沒有配對連結就不啟動（smoke 本身要真的匯出和 daemon，在本機 E2E 和正式站跑）。
  - `hosted-web-smoke.mjs` 的輔助函式（匯入時不啟動 Chrome）：哪些主機算 loopback 或私有位址（各種 loopback、`0.0.0.0`、RFC 1918 的邊界 172.16–172.31、100.64–100.127、link-local、unique-local、IPv4 映射的 IPv6、`.local`，以及剛好在範圍外的位址）；公開的頁面連到任何一個都算失敗，本機 E2E 的頁面連自己的 loopback daemon 不算，區網位址仍算意外；配對連結和它的 `#offer=` 不會留在輸出或錯誤訊息裡。smoke 本身要真的匯出和 daemon，在本機 E2E 和正式站跑。
  - 一致性：`deploy-web.sh` 的 `SITE_ORIGIN`、`check-export.mjs` 的 `SITE_ORIGIN`、smoke 的預設網址、`BRAND_WEB_APP.origin` 相同，回報 Worker 的 `DEFAULT_ALLOWED_ORIGINS` 包含它；`deploy-web.sh` 的 `WRANGLER_VERSION` 跟這一節、`woowtech/ai-content-report-cloudrun/README.md` 和 `cloudflare-worker-smart-reports.wrangler.jsonc` 寫的相同，三處的 wrangler 指令都釘到完整的版本號；`deploy-web.sh` 的護欄檔案清單就是測試算雜湊的那五個。`BRAND_WEB_APP` 和回報 Worker 那兩項靠 protocol 的 `brand-web-app.ts`（Lane A）和回報 Worker 的改動（Lane D）；兩條 lane 合併進 `woowtech/web-1026` 之後這兩項都過了（驗證紀錄）。
- `woowtech/workflows.test.mjs`：`deploy-app.yml` 仍在 GitHub 停用，CI 不拿部署憑證。
- 改了腳本後：`node --test --test-concurrency=1 woowtech/web-deploy.test.mjs woowtech/workflows.test.mjs woowtech/update-sources.test.mjs`，加上 `bash -n` 和 `/bin/bash -n woowtech/scripts/deploy-web.sh`。

### 28. Hub 連線預設關閉（daemon.hub.enabled）

為什麼：上游讓任何 owner 連線（CLI、配對過的 App、直連 daemon 的網頁版、跑在網頁版來源裡的外掛程式碼）都能要求 daemon 連到任意 http(s) 網址的 Hub（`hub.management.daemon.connect.request`，權限 `tunnel.manage`）。daemon 把這段關係存在 `$PASEO_HOME/hub-relationship.json`，之後每次啟動都重連，一次請求就留下長期的遠端控制通道。渥屋不營運 Hub，`hub.paseo.sh` 是上游的服務。新 home 放行網頁版直連（第 19 節）之後，這條路更容易被碰到。owner 在 2026-10-27 已被告知這個開關（A-HUB）；原先的說法是「擋住持久後門」，說過頭了，審查後已更正，也已告訴 owner。

規則：

- 設定鍵 `daemon.hub.enabled`（boolean），預設關。沒設、`false`、不是 boolean、`config.json` 讀不了，都當關。只看 `config.json`，沒有環境變數（跟 `daemon.browserTools.enabled`、`pluginsEnabled` 一樣）。daemon 啟動時讀一次，所以 `daemon config set` 之後要重啟才生效（它不在 `daemon-config-store.ts` 的 `RELOADABLE_PATHS` 裡，reload 的結果會把它列在 `restartRequiredPaths`）。
- 開啟：`woowtech-smart daemon config set daemon.hub.enabled true`，再 `woowtech-smart daemon restart`。daemon 不在預設 home（`~/.woowtech-smart`）時，指令要加 `--home "<路徑>"`；daemon 的拒絕訊息已經帶好。
- 關著的時候：
  - `hub connect`、`hub init`（連線）和 `hub permissions`（改權限）被拒，錯誤碼 `hub_disabled`（RPC 的 `rpc_error.code`；CLI 的 `--json` 輸出是 `error.code`；以前所有失敗都是 `handler_error`），訊息點名這個鍵和要執行的指令。被拒時不會對 Hub 發任何請求，也不會寫 `hub-relationship.json`。拒絕碼和訊息是用 controller、`daemon-session` 和行程內的 daemon 加 `DaemonClient` 測過的；CLI 端怎麼呈現（人看的輸出尾巴多一段 `requestType=… code=hub_disabled`、`--json` 的 `error.code`）是讀 `DaemonRpcError` 和 `toCommandError` 的程式推的，還沒有用打包好的 CLI 對真的 daemon 跑過。
  - 已經存著的關係不會在啟動時續連，`daemon.log` 有一行警告（點名 Hub 網址和這個鍵），`hub-relationship.json` 原樣留著。
  - `hub status` 的狀態是 `not_connected`，ERROR 欄寫原因，HUB 欄仍顯示存著的 Hub。`hub disconnect`（含 `--force`）照上游運作，清得掉存著的關係。
- 開著的時候：跟上游一樣。啟動時如果續連存著的關係（active 或 pending），`daemon.log` 有一行警告，點名 Hub 網址和這個鍵；不然沒有人看得出 daemon 又接上了 Hub。
- App 和桌面版沒有 Hub 畫面（`packages/app`、`packages/desktop` 裡沒有 Hub 的呼叫），Hub 只能用 CLI 管，所以這些訊息只會出現在 CLI。

**這不是擋 owner 連線的邊界**：owner 連線有所有權限。能寫檔或跑程式的連線可以改 `config.json`、要求重啟（`daemon.manage`），然後連 Hub：檔案寫入 RPC（`fs.file.write.request`）可以指定任何目錄、只要 `workspace.write`；終端機、agent 和外掛都能執行指令。daemon 設定的 RPC（`set_daemon_config_request`）改不了這個鍵，環境變數也不行，但這只關掉了這兩扇門。這個開關的用途，是不讓 App 和 CLI 在使用者沒注意時把這台 daemon 接上 Hub（包括上游託管的那個）。

待 owner 決定：連 owner 連線也擋的做法。在 `session/files/workspace-files-session.ts` 的寫入入口（`fs.file.write`、`fs.entry.create`、`rename`、`duplicate`）各加一行 hook，拒絕解析後落在 `paseoHome`（`config.json`、`hub-relationship.json`、`daemon-keypair.json`）裡的寫入，再加一項守門。代價：熱檔上多幾行；而且終端機（`create_terminal_request`，一樣只要 `workspace.write`）和 agent 照樣繞得過，文件得寫明它擋不了。這一輪沒做。

接點（上游的檔）：`hub/relationship-controller.ts`（+9／−2：gate 欄位和 constructor 一行，`start`、`connect`、`updatePermissions` 各一行，`status` 包一層）、`persisted-config.ts`（schema 的 `daemon.hub.enabled`）、`session/daemon/daemon-session.ts`（+3／−1：拒絕時保留 `hub_disabled` 碼）。邏輯都在新檔 `hub/woowtech-hub-gate.ts`。測試用的 Hub harness（`hub/test-utils/relationship-harness.ts`）和 `relationship-remote.test.ts` 在自己的 home 寫 `{"version":1,"daemon":{"hub":{"enabled":true}}}`；`test-utils/paseo-daemon.ts` 的 `hubEnabled` 選項做同一件事（`owned-subscriptions.e2e.test.ts` 的 Hub 測試用它）。

測試與守門：

- server `hub/woowtech-hub-gate.test.ts`（23 項）：新 home（沒有 `config.json`、或 daemon 寫的 `config.json`）連線被拒，沒有任何請求送到 Hub、沒寫檔；錯誤碼 `hub_disabled`，訊息和狀態的 `lastError` 帶 `--home "<home>"`；`false`、空物件、字串 `"true"`、壞掉的 JSON 都維持關；`daemon.hub.enabled` 只收 boolean；開了之後照上游流程（enroll、存關係、撥 Hub）；存著的 active／pending 關係在關著時不續連、一行警告點名 Hub 和鍵、檔案不動；關著時再連線和改權限都被拒；`disconnect`（含 `--force`）關著也清得掉；開著時續連並警告一次；gate 層：active／pending 不論開關各警告一次、沒有關係或已撤銷時不吭聲；拒絕指令的 `--home` 規則（預設 home 不加；其他 home，含空白和引號的路徑，加並用 JSON 引號）。
- server `hub/woowtech-hub-gate-daemon.test.ts`（2 項，真的起 daemon，CI 的 `test:unit` 會跑）：新 daemon 對 connect 和 permissions update 回 `DaemonRpcError`，code 是 `hub_disabled`，訊息帶指令；`hub status` 是 `not_connected` 且 `lastError` 說明原因；`hub-relationship.json` 沒被寫。`config.json` 開了之後 `lastError` 是 null。
- server `session/daemon/daemon-session.test.ts`（新增 1 項）：connect 和 permissions update 被 gate 拒絕時，`rpc_error` 的 code 是 `hub_disabled`（其他錯誤維持 `handler_error`，原有那項測試照舊）。
- 守門 `woowtech/hub-gate.test.mjs`（7 項）：1 新 home 連線被拒，Hub 和磁碟都沒被碰，訊息帶 `--home`；2 開了之後照上游；3 存著的關係不續連也不被改；4 controller 的 hook 都在第一行；5 `daemon-session.ts` 的 `hub_disabled` 碼；6 `new HubRelationshipController(` 只有 `bootstrap.ts`、`HubRelationshipManagement` 只有一個實作、`hub.management.*` 請求只有四個；7 daemon 設定的 RPC（`pickSupportedPatchFields`、`MutableDaemonConfigSchema`）碰不到這個鍵，出貨的原始碼除了 gate 沒有人讀或提到 `PASEO_HUB_ENABLED`、`hub.enabled`。
- 單行突變都被抓到（Lane A 實跑 10 種，每種守門都失敗在預期的項目上，檔案已還原）：預設改成沒設就開（1、3）；`connect()` 少了 `assertEnabled()`（1、4）；`updatePermissions()` 少了它（3、4）；`start()` 少了 `allowsStart()`（3、4）；`status()` 不經過 gate（3、4）；`daemon-session.ts` 不送 `hub_disabled`（5）；拒絕訊息少了 `--home`（1）；`pickSupportedPatchFields` 多了 `hub`（7）；多一個 `new HubRelationshipController(`（6）；多一處讀 `PASEO_HUB_ENABLED`（7）。

上游合併後要再確認：

```bash
npm run build:server   # 守門從原始碼跑，但跨套件的匯入讀 dist
node --test woowtech/hub-gate.test.mjs
(cd packages/server && npx vitest run src/server/hub/woowtech-hub-gate.test.ts src/server/hub/woowtech-hub-gate-daemon.test.ts src/server/hub/relationship-remote.test.ts src/server/session/daemon/daemon-session.test.ts --bail=1)
(cd packages/server && npx vitest run --maxWorkers=1 src/server/hub/relationship-controller.test.ts src/server/hub/daemon-executions.test.ts --bail=1)   # 這兩個靠 harness 寫的 config.json 開著開關
(cd packages/server && npx vitest run --maxWorkers=1 src/server/owned-subscriptions.e2e.test.ts -t "Hub bootstrap")   # CI 不跑 e2e 檔
```

- 守門第 4 項失敗：上游改了 `HubRelationshipController` 的 `start`／`connect`／`updatePermissions`／`status`，照訊息把 hook 放回第一行。
- 守門第 5 項失敗：上游改了 `handleHubRelationshipRequest` 的 catch，把 `error instanceof HubDisabledError ? error.code : "handler_error"` 放回去。
- 守門第 6 項失敗：上游多了新的 Hub 管理路徑（新的 `hub.management.*` 請求、第二個管理類別）；新路徑也要過 gate。
- 上游新增的測試用 `createTestPaseoDaemon` 起 daemon 再呼叫 `connectHub`：會被拒，傳 `hubEnabled: true`（或在那個 home 寫 `config.json`）。
  - 自己用 `createPaseoDaemon` 起 daemon、在 home 先寫 `hub-relationship.json` 的測試也一樣：`bootstrap.smoke.test.ts` 的「relay config changes during Hub enrollment reach the live runtime」沒寫 `config.json`，註冊永遠不會開始，等到 30 秒逾時。本機只跑改到的測試檔，所以 2026-10-30 的 CI 第 53 次（run 41059859953）才發現；已在它的 home 寫 `{"version":1,"daemon":{"hub":{"enabled":true}}}`，跟 `test-utils/paseo-daemon.ts` 的 `hubEnabled: true` 寫的一樣。

版本說明（發佈帶新預設的 daemon、CLI 和桌面版時加上，第 19 節和「接下來」）：

- 中：Hub 連線預設關閉。已經用 `woowtech-smart hub connect` 把 daemon 接上 Hub 的人，升級後 daemon 不會自動續連（`daemon.log` 會有一行警告）；要繼續用，先執行 `woowtech-smart daemon config set daemon.hub.enabled true`，再執行 `woowtech-smart daemon restart`。
- English: Hub connections are now off by default. If you connected this daemon to a Hub with `woowtech-smart hub connect`, it will not reconnect after the update (daemon.log carries one warning). To keep using it, run `woowtech-smart daemon config set daemon.hub.enabled true`, then `woowtech-smart daemon restart`.
- 關直連的說法（版本說明和支援頁）：`woowtech-smart daemon config set daemon.cors.allowedOrigins '[]'` 之後要再執行 `woowtech-smart daemon restart`，已經開著的網頁版連線才會斷（第 19 節）。

### 29. 桌面版在 Apple 晶片 Mac 上建 Intel 版（2026-10-30）

npm 只裝執行 `npm install` 那台機器的 esbuild 執行檔（`@esbuild/<平台>-<架構>`；esbuild 的 postinstall 還會把它複製成 `esbuild/bin/esbuild`）。上游的 `desktop-release.yml` 每個架構各用一台機器建（arm64 用 `macos-14`、x64 用 `macos-15-intel`），不會遇到。0.8.1 在同一台 Apple 晶片 Mac 上建兩個架構，x64 版就帶了 arm64 的 esbuild：公證紀錄裡 x64 版的 31 個項目只有 `esbuild/bin/esbuild` 和 `@esbuild/darwin-arm64/bin/esbuild` 是 arm64。daemon 編譯本機外掛時直接執行 `app.asar.unpacked/node_modules/@esbuild/darwin-<架構>/bin/esbuild`（`packages/server/src/server/plugins/compiler.ts`），所以 0.8.1 在 Intel Mac 上編譯不了本機外掛。OpenCode 的橋接外掛在打包版讀預先編好的檔，不受影響。

- `packages/desktop/scripts/woowtech-native-arch.js`，`after-pack.js` 在修剪原生模組之後、翻 fuse 和簽章之前呼叫（只有 Mac）：App 裡只留目標架構的 `@esbuild` 套件，`esbuild/bin/esbuild` 換成它；目標架構的套件不在，建置就失敗。最後檢查整個 `.app`：每個 Mach-O 執行檔和函式庫都要含目標架構（略過符號連結和 `.o`），有一個不含就失敗並列出檔名。
- 在 Apple 晶片 Mac 上建 x64 之前，在 repo 根目錄把 lockfile 記的 x64 套件放到 server 的 esbuild 旁邊（App 打包的是 server 那一份 esbuild）。下載的檔案跟 `package-lock.json` 的 integrity 相同才解開：

  ```sh
  lock=packages/server/node_modules/@esbuild/darwin-x64
  v=$(node -p "require('./package-lock.json').packages['$lock'].version")
  want=$(node -p "require('./package-lock.json').packages['$lock'].integrity")
  tmp=$(mktemp -d)
  npm pack "@esbuild/darwin-x64@$v" --pack-destination "$tmp" --json > "$tmp/pack.json"
  if [ "$(node -p "require('$tmp/pack.json')[0].integrity")" = "$want" ]; then
    mkdir "$lock"
    tar -xzf "$tmp/$(node -p "require('$tmp/pack.json')[0].filename")" --strip-components 1 -C "$lock"
  else
    echo "integrity 跟 package-lock.json 不同，沒有解開"
  fi
  ```

  建完把 `$lock` 刪掉。留著也不會進 arm64 版（after-pack 會拿掉），只是開發環境用不到。

- 2026-10-30 實測：上面的指令抓到 0.25.12（4.5 MB），integrity 跟 lockfile 相同，`bin/esbuild` 是 x86_64。用真的 esbuild 執行檔組一個假 App：x64 缺 x64 套件時建置會停，補上後通過、arm64 套件被拿掉、`esbuild/bin/esbuild` 變成 x86_64；arm64 原樣通過。同一天實際打包一次沒簽章的 x64 `--dir`（照上面的指令放好 x64 套件，`build:app-deps:clean`、Electron 版的 `expo export`、electron-builder 共約 2.5 分鐘）：App 裡 29 個 Mach-O 檔都是 x86_64，`@esbuild` 只剩 `darwin-x64`，`esbuild/bin/esbuild` 換成了 x86_64。在 Rosetta 下用 App 自己的執行檔（`ELECTRON_RUN_AS_NODE`）載入 `app.asar` 裡的 esbuild，指向 `compiler.ts` 會用的那個 unpacked 執行檔，`transformSync` 和帶外掛的 `build` 都成功；同樣在 x64 行程裡載入只有 `darwin-arm64` 的 esbuild（0.8.1 的情況）會報「You installed esbuild for another platform than the one you're currently using」。簽章和公證過的 x64 下次發版時建，公證紀錄（`notarytool log`）的 ticketContents 每個檔都要是 x86_64。
- 守門 `woowtech/desktop-native-arch.test.mjs`（8 項）：Mach-O 架構判讀、0.8.1 的情況會停、補上 x64 套件後只留它、arm64 原樣、JavaScript 啟動檔不動、任何不含目標架構的檔都會停、after-pack 的呼叫順序，以及 lockfile 還記著 server 那份 esbuild 的 x64 套件且版本相同。拿掉 after-pack 的呼叫時，接線那一項會失敗。

### 30. 品牌層：渥屋智能和 Apporo smart 用同一份程式（2026-10-15）

owner 2026-10-15 決定做 Apporo 品牌版，程式照 Apporo platform 的做法：同一份程式，建置時選品牌，不另開 fork。另開 fork 的代價見 aiot 的紀錄（文案走樣、修正要做兩次）。研究和決定在 `~/.local/share/woowtech-smart/team/apporo-smart-1015/`。

- **品牌資料**：`woowtech/brands/<品牌>.json`，一個品牌一份，欄位一樣：
  - 名稱、中文名、桌面版中文名
  - 手機 App ID、Firebase 檔所在的資料夾
  - scheme、CLI 指令、daemon 資料夾和 port
  - 桌面版 appId、Windows 通知啟動器的 CLSID（打包版和未打包執行各一個）、安裝檔前綴
  - 版權和營運者
  - 網站、隱私權政策、客服信箱、發佈 repo
  - relay、推播中繼、AI 回報的網址
  - 品牌色
- **TypeScript 怎麼讀**：從 protocol 的品牌模組讀：
  - `brand-name`、`brand-cli`、`brand-links`、`brand-relay`、`brand-pairing`
  - `brand-daemon`（port、資料夾）、`brand-desktop`（appId、名稱、介面來源）、`brand-push`

  這些模組讀 `packages/protocol/src/brand-values.ts`。那個檔是 `woowtech/tools/apply-brand.mjs` 從 JSON 產生的，repo 裡放的永遠是 woowtech 版。

- **JS 設定檔怎麼讀**：`app.config.js`、iOS Firebase 外掛、桌面版打包腳本和守門經由 `woowtech/brands/index.cjs` 讀 JSON。它先從 `brand-values.ts` 認出目前套用哪個品牌，所以整個建置只有一個開關，App 和 daemon 不會是不同品牌。
- **換品牌**：在發版樹跑 `node woowtech/tools/apply-brand.mjs apporo`，不要在要提交的 checkout 跑。它做三件事：
  - 重新產生 `brand-values.ts`。
  - 把品牌寫進讀不了常數的檔：`electron-builder.yml`（照欄位改，註解留著）、`bin/paseo`、`bin/paseo.cmd`、Mac 的中文麥克風說明、網頁殼的 `index.html` 和 `manifest.json`、Windows 安裝程式的 `build/installer.nsh`（只改檔頭的 `!define`）。清單在 `woowtech/brands/apply.mjs`。
  - 回到渥屋：`git checkout .`。
- **中文名**：Apporo smart 沒有中文名，中文介面也寫「Apporo smart」。`packages/app/src/i18n/product-name.ts` 處理名字兩旁的空格：
  - 名字兩旁的空格，只有兩邊都是中文字時才拿掉。渥屋智能照舊緊貼中文；Apporo smart 跟中文之間留空格。
  - fork 自己的文字（`woowtech-copy.ts`）用 `{productName}`（英文名）和 `{productNameZh}`（中文名）佔位，由 `woowtechCopyFor` 換成品牌的名字。
  - 「Paseo Desktop」在中文寫成品牌設定的 `desktopNameZh`。
- **守門**：
  - `woowtech/brand-layer.test.mjs`：
    - 兩份 JSON 欄位一致、格式對。
    - 共存的值跟上游和彼此都不同。
    - `brand-values.ts` 等於 JSON。
    - 靜態檔帶著目前品牌的值。
    - repo 是 woowtech。
    - 出貨的原始碼裡沒有另一個品牌的字樣，Apporo 版裡不能有 woowtech、渥屋、woowtech.io、#6183fc，渥屋版裡不能有 Apporo。
    - 打包時會跑的檔案也一樣：after-pack、after-sign、Windows 簽章 hook、`installer.nsh`、打開 App 的冒煙測試。CI 的 typecheck 最後一步套用 Apporo 跑這個檔（2026-11-06 起）。
  - 其他守門的期望值都改成讀目前套用的品牌。
  - CI 的 typecheck 最後一步（2026-12-25 起）套用 Apporo 之後，先重建 `packages/protocol` 的 dist（`npm run build:protocol`：`pairing` 和 `push-content` 跑的 daemon 原始碼從 dist 讀品牌值，不重建會讀到前面步驟建的渥屋值），再跑讀品牌的手機守門：`brand-layer`、`android-permissions`、`brand-colors`、`help-links`、`icons`、`ios-permissions`、`names`、`pairing`、`push-content`。改這一步要同時改 `scripts/ci-workflow.test.mjs` 的 `APPORO_GUARD_COMMAND`。
  - Apporo 的發版樹套用之後，用 `WOOWTECH_BRAND=apporo` 跑全部守門。
- **改品牌的值**：改 JSON，跑 `node woowtech/tools/apply-brand.mjs woowtech` 重產 `brand-values.ts`，再跑守門。
- **不改的內部命名**：使用者看不到，改了只會讓上游合併一直衝突。包括 `woowtech-*.ts` 檔名、`WOOWTECH_*` 環境變數、i18n 的 `woowtech.*` key、`woowtechPush` 旗標、Firestore 集合和 Cloud Run 服務名。
- **2026-10-15 改成讀品牌設定時，確認了渥屋版沒變**：
  - App 十種語言的翻譯（`rebrandResources` 的輸出）逐字相同。
  - `expo config` 的 production 和 development 兩種、public 和 prebuild 兩層都相同。
  - `electron-builder.yml` 沒改。
  - 守門 223 項全過。
  - 相關的單元測試全過：protocol、CLI、桌面版、App、server，共 509 項。
- **Logo 和圖示**：品牌設定的 `logo` 有路徑、viewBox、樣式、顏色和各種圖示裡標誌的寬度（`markWidths`）。
  - `style`：兩個品牌都是 `mark`，App 裡和透明背景上畫去背的標誌。owner 2026-10-30：「所有跟 apporo logo 相關的都要用去背的方式呈現，如果是淺色的就用深灰色的線條，如果是深色的就用白色的線條」。在這之前（10/15 起）Apporo 是 `badge`：白色圓盤加淺灰外框，裡面是灰色標誌。程式還留著 `badge` 這個樣式，沒有品牌在用。
  - `color` 和 `colorOnDark`：去背標誌在淺色背景、深色背景上的顏色。渥屋兩個都是品牌藍；Apporo 是深灰 `#4D4D4D` 和白色。App 的 logo（`components/icons/paseo-logo.tsx`）和啟動畫面依主題的明暗選色（`styles/brand.ts` 的 `brandLogoColor`）。圖示也分兩組：淺色的啟動畫面、favicon 用 `color`，深色啟動畫面（`splash-icon-dark.png`）、瀏覽器深色模式的 `favicon-dark*`、iOS 深色圖示用 `colorOnDark`。
  - `tileColor`：App 圖示白底上的標誌顏色。渥屋是品牌藍；Apporo 照它其他 App 的慣例，用深灰。App 圖示一定要有底色（iOS 和 PWA 不收透明圖示），所以維持白底，剛好也符合「淺色用深灰」。
  - `markWidths`：App 圖示裡標誌佔多寬。Apporo 跟它其他 App 一樣幾乎填滿（92%），渥屋是 62%（owner 2026-10-15）。
  - Apporo 的 25 個圖示在 `woowtech/brands/apporo/assets/`，由 `generate-icons.mjs --brand apporo` 產生。渥屋的在原位；2026-10-30 多了 `splash-icon-dark.png`，因為渥屋兩種背景同色，它跟 `splash-icon.png` 一模一樣。
- **Apporo 的 relay 設定**：`packages/relay/wrangler.apporo.toml`（`relay.apporo.ai`），還沒部署；apporo.ai 的 DNS 在客戶的 Cloudflare 帳號，第一次部署前要填 `account_id`。
- **2026-10-15 在 Apporo 套用後的暫存樹跑全部守門**：除了一項要 git 歷史的（暫存樹沒有），全過。
- **只准同品牌配對**（owner 2026-10-15）：每個品牌的推播中繼只送得到自己 Firebase 專案的 App，跨品牌配對的手機永遠收不到通知，所以不讓它配。寫在 `packages/protocol/src/brand-match.ts`：
  - daemon 在 `server_info` 帶 `brand`（id 和名稱）；用戶端在 `hello` 帶 `brand`（id）。兩個欄位都是選填，舊版看不到也不影響。
  - 用戶端（App、CLI、桌面版）遇到不同品牌的 daemon 就斷線，錯誤寫「This computer runs ○○. Pair it with the ○○ app …」，之後照常重試。
  - daemon 只擋 App（`mobile`、`browser`），因為推播 token 在 App 手上；CLI、MCP、Hub、外掛照舊。擋的時候先送一個只有品牌的 `server_info`，再用 4004 關閉：經過 relay 時，關閉的原因傳不到 App，App 要靠 `server_info` 才說得出是哪個品牌。
  - 沒帶品牌的 daemon 和 App（0.8.2 以前）一律當成渥屋智能。所以渥屋智能照舊能配上游 Paseo；Apporo smart 的 daemon 會擋掉舊版渥屋智能 App。
  - 測試：`packages/server/src/server/websocket-server.brand.test.ts`、`packages/client/src/daemon-client.test.ts` 的品牌兩項。
- **線上服務**（2026-10-30 從外面查過）：relay.apporo.ai 的 `/health` 回 200；`www.apporo.ai/api/smart/v1/notify`（推播）和 `…/ai-content-reports`（AI 回報）兩條路徑由 Alan 帳戶裡的 Worker 回應。Apporo 的推播中繼程式在私有 repo `WOOWTECH/woowtech-push-relay` 的 `apporo-smart` 分支。
- **還沒做**：桌面版和 CLI 發版腳本的品牌參數。網頁版的 `deploy-web.sh` 已經有 `--brand`（第 27 節）。

### 31. Windows 桌面版：跟 Mac 版一樣

owner 的決定（2026-10-02）：Windows 版跟 Mac 版的定位和使用效果一樣，只是換作業系統實作。缺口編號（G1–G27）沿用 Windows 規劃書。

關窗與系統匣（G1）：

- 關掉最後一個視窗，App 留在通知區域（系統匣），跟 macOS 留在 Dock 一樣：daemon 和 agent 繼續跑；沒有畫面就不算在場，agent 完成時推到手機。
- 點系統匣圖示，或從開始功能表再開一次：有視窗就叫到前面，沒有才開主視窗（`desktopWindowOwner.showOrOpenPrimary`）。上游在 Windows 再開一次會多開一個視窗。帶專案路徑的重開（CLI `woowtech-smart <path>`）照舊開新視窗；Linux 維持上游。
- 系統匣選單的「結束」等於 Cmd+Q，daemon 要不要一起停照 `keepRunningAfterQuit`。沒有開機自動啟動，跟 Mac 一樣。
- 選單文字看系統語言：繁中是「開啟 woowtech smart」「結束」，其他（含簡中）用英文。主程序讀不到 App 裡的語言設定。
- 建不出系統匣圖示（找不到圖示檔）時，關窗照上游結束 App，免得留下看不到的程序。圖示是 resources 的 `icon.ico`（16–256 px，含 125%、175%、200% 縮放用的 20、28、36、40 px），由 `electron-builder.yml` 的 win `extraResources` 出貨。
- Windows 11 把新的系統匣圖示放在「隱藏的圖示」裡，App 不能自己移出來。第一次關窗時跳一則提示（`showTrayHintOnce`，userData 裡的 `woowtech-tray-hint-shown` 記錄已經提示過），說明圖示在 ^ 裡，點提示會叫回視窗。
- 把視窗帶到前面（`features/woowtech-windows-focus.ts`）：Windows 不讓背景程式搶前景，從通知啟動時第二個實例交出的前景權限也常常失效。所以先切一次「永遠在最上層」再 focus，這是 Signal Desktop 用的作法；已經顯示的視窗不再呼叫 `show()`，以免移動貼齊的視窗。用在點通知、second-instance、系統匣，以及晚建立的視窗第一次顯示時。實機用 `GetForegroundWindow` 判定（WD-14），不夠的話改成送一次無害的按鍵。
- 政策在 `features/woowtech-windows-shell.ts`，Electron 接點在 `features/woowtech-windows-tray.ts`。上游接點：`main.ts`（`window-all-closed`、`second-instance`、bootstrap）、`window/desktop-window-owner.ts`。

點通知開到 agent（G2–G5，加上 macOS 的冷啟動）：

- Windows 打包版每次啟動呼叫 `app.setAsDefaultProtocolClient("woowtech-smart")`，寫在 HKCU。electron-builder 的 NSIS 範本只登記檔案關聯，不登記協定。只有安裝程式放好的那一份會登記（執行檔旁邊有 `Uninstall woowtech smart.exe`）；開發版、解壓出來的那一份都不登記，免得把協定指到別的副本。Windows 也不再出 zip：解壓出來的副本會把協定、開始功能表捷徑和通知啟動器都搶過去。
- Windows 啟動時先建立通知元件（`Notification.isSupported()`）。Electron 這時就把通知啟動器寫進開始功能表捷徑，不必等第一則通知；通知中心只保留捷徑帶有啟動器的通知。
- Windows 打包版的 agent 通知用自己組的 `toastXml`（`features/woowtech-windows-toast.ts`）：`activationType="protocol"`，`launch` 是 `woowtech-smart://h/<server>/agent/<agent>`。點通知時 Windows 執行 `"woowtech smart.exe" "<連結>"`：App 在跑（含縮在系統匣）走 `second-instance`，沒在跑走 argv 冷啟動，兩條都是原本的 agent 連結處理。通知滑進通知中心、App 結束過、電腦重開過都有效，不依賴記憶體裡的通知物件。協定登記失敗、開發版、終端機通知（沒有 agentId）仍用 Electron 預設的 toast。
- App 開著時，協定 toast 也可能觸發 Electron 的 `click`。兩條路都走 `receiveAgentTarget`，2 秒內同一個 agent 只開一次（second-instance 收到的 agent 連結也走這裡）。
- `toastXml` 會取代 title、body、icon 和 silent，所以 XML 自己帶文字、圖示（`appLogoOverride`）和靜音。XML 1.0 不允許的字元先拿掉，不然整則通知會被拒。
- Windows 的 toast 在橫幅結束、滑進通知中心時觸發 `close`（reason 是 `timedOut`），之後還能點。`keepAfterTimedOutClose` 讓它保留監聽和引用，點擊或使用者關掉時才釋放。引用最多 50 則，超過先丟最舊的；丟掉的協定 toast 仍能開到 agent。
- AUMID 與 toast activator：打包版用 `io.woowtech.smart.desktop` 加固定的 CLSID；開發版改用 `io.woowtech.smart.desktop.dev` 和另一個固定 CLSID（原本是執行檔路徑，含空白和反斜線）。Electron 40.5 起，第一次發通知時會自己寫開始功能表捷徑和 HKCU 的 CLSID，沒固定的話每次執行都換。兩組分開，開發用的 Electron 才不會改寫安裝版的登記。
- macOS：agent 通知的 id 是 `woowtech-agent:<uuid>:<agent 連結>`（`features/woowtech-notification-launch.ts`，第 16 節）。App 結束後從通知中心點舊通知，macOS 重開 App，並在 `ready` 事件的 `launchInfo` 帶回這個 id；主程序在 bootstrap 開第一個視窗前讀出 agent。uuid 讓同一個 agent 的兩則通知不會互相取代。

連結與 log（G24、G25）：

- 第二個實例的命令列，以及 `PASEO_DEBUG` 的 argv，寫進 log 前先遮蔽：woowtech-smart: 連結只留 `?`、`#` 之前的部分，其他參數從 `offer=` 起拿掉。協定登記後，配對連結（第 19 節）也會出現在命令列，不遮蔽的話密鑰會留在 main.log。
- 不是 agent 的 woowtech-smart: 連結（例如配對連結）只把現有視窗帶到前面，不多開視窗。冷啟動帶這種連結時一律當成開 App，不會被當成 CLI 參數執行（`hasPendingGuiLaunchRequest`）。
- Windows 自己加的啟動參數也一樣當成開 App：更新後安裝程式用 `--updated` 重開 App；App 結束後點一般通知，COM 用 `-Embedding` 啟動（路徑沒加引號，資料夾名稱還會被切成好幾個參數）。原本這兩種都會被當成 CLI 參數，執行完 App 就結束，更新後的 App 打不開。
- 拿不到單一實例鎖的第二個實例交出參數後用 `app.exit(0)` 結束，不跑第一個實例的結束流程。
- main.log 的觀察點：`[launch] agent link via …`（argv、second-instance、open-url、notification center、notification-click）、`[launch] duplicate agent link … ignored`、`[launch] agent link protocol registered`（含 `isDefault`）和 `protocol handler`、`[tray] created`、`[notification] presenter`、`[notification] posting／show／failed／click／close`（帶 kind：protocol 或 default，以及 close 的 reason）。

daemon 不跳主控台視窗（G11）：

- daemon 自己沒有主控台。在 Windows 上，它啟動的主控台程式沒加 `windowsHide` 就會各自跳出一個黑色視窗。大部分指令走 `utils/spawn.ts`，本來就隱藏；這次補上 supervisor 的 worker、終端機 worker、外掛 runtime 和本地語音 worker。`fork()` 的型別沒有 `windowsHide`（執行時 Node 會照用），所以經 `utils/woowtech-hidden-fork.ts`。
- tree-kill 1.2.2 在 Windows 透過 cmd.exe 執行 `taskkill`，不隱藏視窗。改由 `utils/woowtech-process-tree-kill.ts` 直接執行 System32 的 `taskkill.exe`，並隱藏視窗。跟 tree-kill 一樣強制結束整棵程序樹，不看 signal。
- 開瀏覽器（`rundll32`）和開編輯器的程序不加 `windowsHide`：它會把對方要開的視窗一起藏起來。
- 工作區的 setup、teardown 指令（`utils/worktree.ts`）在 Windows 用 PowerShell 執行，也要隱藏視窗。它用 `execFile`，守門的 `fork()`／`spawn()` 掃描抓不到，另有一條守門。

關閉終端機（G10）：

- node-pty 在 Windows 的 `kill()` 會關掉 pseudoconsole；再呼叫一次會重複關閉、弄壞記憶體（node-pty #983），終端機 worker 和所有終端機一起掛掉，worker 也不會重開。上游的關閉流程在 Windows 最多會呼叫三次。
- `terminal/woowtech-pty-kill.ts`：Windows 只呼叫一次 `kill()`；之後的 SIGKILL 改用隱藏的 taskkill 結束 shell 的整棵程序樹，不再碰 pseudoconsole。macOS、Linux 照上游傳 signal。
- node-pty 自帶的 `conpty.dll`＋`OpenConsole.exe`（#965，可能減少 conhost 外洩）先用 `WOOWTECH_CONPTY_DLL=1` 才開；#983 正是在它開著時重現的，要等實機 WT-2 的數字再決定預設。

通知測試的說明（G19）：

- 測試通知失敗或無法確認時，Windows 版改成指向「設定 › 系統 › 通知」，並提醒「請勿打擾」會擋橫幅、Smart App Control 可能擋未簽章的測試版（`desktop/permissions/woowtech-notification-help.ts`，依桌面 App 回報的 `platform` 決定）。macOS、Linux 維持原本的「系統設定 → 通知」。

終端機 agent hook（G9 v1）：

- Windows 主機一律不裝 hook（`terminal/agent-hooks/woowtech-hook-platform.ts`）：Claude 會拿到 PowerShell 跑不動的 POSIX 指令，Codex 的 hook 會在這台電腦的每個 Codex 工作階段失敗（上游 #3632）。設定打開時只記一行 log；關掉時照樣清掉舊版本裝過的 hook。
- daemon 用 fork 自己的 `server_info.features.woowtechTerminalAgentHooks` 告訴 App。設定頁看的是主機的系統，不是 App 的：Windows 主機的開關變灰，說明改成「Windows 主機尚未支援」；手機或 Windows 桌面連到 Mac 主機時照常可以開。舊 daemon 沒有這個欄位，當成支援。
- v1.1 再把上游 #3877、#4591 合成一個 PowerShell `-EncodedCommand` helper 移植過來（兩者會互相衝突）。

不執行專案帶來的程式（G28）：

- Windows 找沒寫路徑的指令時，會先找目前的資料夾。daemon 在使用者的專案資料夾裡執行 `git`，也用名稱啟動 Copilot、Pi，專案裡放一個 `git.exe` 或 `copilot.cmd` 就會被執行。
- supervisor 啟動 worker 前，在 worker 的環境設 `NoDefaultCurrentDirectoryInExePath=1`（`utils/woowtech-windows-exe-search.ts`）。libuv 1.48 起和 cmd.exe 都會因此跳過目前的資料夾；agent 和它們的子程序也會繼承。
- App 內的終端機把它拿掉，使用者的 shell 照 Windows 原本的行為找指令。只拿掉我們自己設的（另記一個標記變數），使用者自己設過就保留。
- 第二批的 G17、G30 讓 daemon 用完整路徑啟動程式（見下一段），這個設定留作第二道防線。
- 守門 `woowtech/windows-daemon.test.mjs`：daemon 新增的 `fork()`、直接 `spawn()` 沒有隱藏視窗，或有程式直接引用 tree-kill，就會失敗。

Windows 怎麼啟動程式（G17、G30）：

- 上游在 Windows 把 `.cmd`、`.bat` 和沒寫副檔名的指令都交給 cmd.exe。cmd.exe 會先找目前資料夾，重新解析每個參數（`"fix (wip)"` 會變成 `fix ^(wip^)`），遇到換行就把參數截斷。
- daemon 的 `spawnProcess`、`execCommand` 在 Windows 先經過 `utils/woowtech-windows-spawn.ts` 規劃：
  - 沒寫路徑的指令照 PATH 和 PATHEXT 找，不找目前資料夾，也跳過相對路徑的 PATH 項目（`woowtech-windows-path-search.ts`）。
  - 找到 `.exe`、`.com` 就直接執行，參數原樣送到。
  - npm 產生的 `.cmd`（npm 7 以後的 cmd-shim 範本，例如用 npm 裝的 Claude、Codex）改成直接執行它背後的程式：`node.exe` 加腳本，或它包裝的 exe（`woowtech-npm-cmd-shim.ts`）。node 跟 shim 一樣，先找 shim 旁邊的 `node.exe`，再找 PATH。會設環境變數或用其他直譯器的 shim 不算，照舊經 cmd.exe。
  - 其他 `.cmd`、`.bat` 仍經 cmd.exe，參數用跟終端機同一套的跳脫，另加 `/d /v:off`（`woowtech-cmd-escape.ts`）。參數有換行時直接報錯（D18），不默默截斷。
  - 呼叫端自己要求 shell（`shell: true` 或指定 shell）、找不到程式，或設了環境變數 `WOOWTECH_LEGACY_WINDOWS_SPAWN=1` 時，照上游的方式。
- 守門 `woowtech/windows-daemon.test.mjs` 確認兩個函式都先經過規劃。實機：WT-3（npm 裝的 agent 能啟動）、WT-4（路徑有空白、中文、`&`、`%`）、WT-7（GitHub PR 狀態，`gh` 的多行 GraphQL）。

App 開著時才裝的工具（G29）：

- App 和 daemon 一直用啟動時 Explorer 給的 PATH。App 常駐系統匣（G1），這個 PATH 可能是好幾天前的；安裝程式把新資料夾寫進登錄裡的 PATH（npm、WinGet 的 Links、GitHub CLI、Claude 的 `.local\bin`），App 看不到。macOS 只在啟動時讀一次登入 shell 的 PATH（`login-shell-env.ts`）。
- daemon 在 Windows 找程式（`findExecutable`）找不到時，用 Windows PowerShell 讀一次登錄裡電腦和使用者的 PATH，把目前沒有的資料夾接在後面，再找一次（`utils/woowtech-windows-registry-path.ts`）。不刪、不重排；還含 `%變數%` 的項目跳過。
- 最多每 10 秒讀一次，同時發生的查詢共用一次讀取。讀不到（PowerShell 被擋、逾時）只記一次 log，PATH 不變。改的是 daemon 自己的 `process.env`，之後啟動的 agent 和終端機都會繼承。
- 桌面 App 在 Windows 不讀登入 shell（Windows 沒有），main.log 只記一行 `[login-shell-env] skipped on Windows`，不再每次啟動都記一筆失敗。
- 找到新資料夾時 log 一行 `[woowtech] PATH refreshed from registry`。所以裝完 CLI 後，到「供應商」按重新整理就找得到，不用從系統匣結束 App。
- 守門：`woowtech/windows-daemon.test.mjs`。實機：WT-6。

Windows 偵測 agent（G14 第一部分）：

- Claude 的 Windows 備援位置見第 3 節。
- 用 WinGet 裝的 Codex，在套件資料夾裡叫 `codex-x86_64-pc-windows-msvc.exe`；只有 WinGet 能建符號連結時才有 `codex` 這個名字（winget-cli #4043）。上游只找 `<名稱>.exe`，現在也找這種檔名（`executable-resolution/woowtech-winget-names.ts`）。
- Windows 上 `--version` 逾時不算找到（上游算找到）：舊版 Claude Desktop 的 alias 會開視窗，不會回答。逾時至少 10 秒，讓 Defender 第一次掃描大檔案也來得及（`executable-resolution/woowtech-windows-probe.ts`）。macOS 照上游。
- 還沒做：Copilot、OpenCode、Pi、omp 的 Windows 安裝位置，以及檢查 `--version` 的輸出含 `(Claude Code)`。等實機（WT-3）看到真的安裝結果再補。

終端機的預設 shell（G27、D16）：

- macOS 開使用者的 `$SHELL`。上游在 Windows 開 cmd.exe；Windows Terminal 開 PowerShell，上游的工作區 setup 指令本來也在 Windows PowerShell 跑。所以 Windows 的新終端機依序用：環境變數 `WOOWTECH_TERMINAL_SHELL`（等於 Mac 的 `$SHELL`）→ PATH 上的 `pwsh` → `%ProgramFiles%\PowerShell\7\pwsh.exe` → Microsoft Store 版的 `pwsh` → Windows PowerShell → cmd.exe（`terminal/woowtech-default-shell.ts`）。
- PowerShell 加 `-NoLogo`，不印開頭的 4 行說明（手機畫面很小）；使用者的 profile 照樣載入。
- 工作區腳本也在這個終端機跑。`a && b` 要 PowerShell 7 才支援（`winget install Microsoft.PowerShell`），或設 `WOOWTECH_TERMINAL_SHELL=cmd.exe` 改回 cmd。
- 開新終端機前先重讀一次登錄裡的 PATH（最多等 2 秒，見 G29），跟 Windows Terminal 開新分頁一樣，看得到 daemon 啟動後才裝的工具。
- 指定了 profile 指令的終端機（claude、codex 等）不受影響。守門：`woowtech/windows-daemon.test.mjs`。實機：WT-1。

Windows 的 CLI 安裝（G16）：

- 設定頁的「安裝 CLI」在 Windows 寫 `%USERPROFILE%\.local\bin\woowtech-smart.cmd`。cmd.exe 用主控台的字碼頁（繁中 Windows 是 950）讀批次檔，原本把安裝路徑原樣寫進 UTF-8 檔案，使用者名稱有中文時就讀成亂碼，CLI 找不到（上游 #4684）。
- 現在移植上游 PR #4696（還沒合併）：路徑改寫成 `%LOCALAPPDATA%` 等變數開頭，檔案只有 ASCII、CRLF；安裝在這些位置以外、路徑又有中文時，只有那一行切到 UTF-8（`chcp 65001`）讀（`cli-install/woowtech-windows-cli-shim.ts`）。
- 跟 #4696 不同的地方：第二行是解除安裝要認的標記；`setlocal`，變數不留在使用者的主控台；訊息裡的路徑加引號（`Program Files (x86)` 的 `)` 會提早結束區塊）；最後直接跳到內附的 CLI，不用 `call`，參數裡的 `%` 和 `^` 不會再被展開一次。
- 同時把 `%USERPROFILE%\.local\bin` 加進使用者 PATH，等於 Mac 在 shell rc 加的那一行（`cli-install/woowtech-windows-user-path.ts`）：已經在使用者或電腦的 PATH 裡就不動；保留登錄值原本的型別（`REG_EXPAND_SZ` 寫 `%USERPROFILE%\.local\bin`），不用 `setx`（會改成 `REG_SZ`、還可能截斷）；寫完廣播設定變更，新開的終端機就看得到。失敗只記 log，安裝照樣成功。
- `woowtech-smart open <路徑>` 在 Windows：內附的 CLI 是在 App 自己的 exe 裡跑的，所以直接開那個 exe，裝在自訂資料夾也找得到；啟動時不隱藏視窗（`spawnProcess` 會把子程序的視窗都藏起來，Windows 會套用到 App 的第一個視窗），App 沒開時也看得到視窗（`cli/src/commands/woowtech-windows-desktop-app.ts`，H5 F4）。
- 設定頁的「已安裝」也認新寫法（`ownership.ts`）。`.gitattributes` 讓 `*.cmd`、`*.bat` 一律 CRLF，送到 Windows 電腦的 `git archive` 也是。
- 守門：`woowtech/windows-desktop.test.mjs`。實機：WI-9（含中文帳號 WI-7）。

Windows 的更新（G37、D20）：

- Windows 不在結束 App 時安裝下載好的更新：結束後馬上關機，Windows 會把正在跑的靜默安裝程式砍掉，App 就變成沒安裝（electron-builder #7807）；App 常駐系統匣，結束後常常就是關機。
- 只在使用者按「安裝並重啟」時安裝，而且安裝程式靜默執行，跟 Mac 的重新啟動一樣，不再跳出安裝精靈。裝完 App 會帶 `--updated` 自己重開（B1 已經把它當成開 App；這個參數不會寫進 `main.log`，要驗證更新看版本號和 `quitAndInstall` 那一行）。
- 政策在 `features/woowtech-windows-update.ts`，接點是 `auto-updater.ts` 的 `installAppUpdateOnQuit` 和 `quitAndInstall`。macOS、Linux 照上游。
- 實機（2026-11-04，WI-6）：下載好後從系統匣結束，30 秒內沒有安裝、版本不變、下載保留；再開按「安裝並重啟」，沒有精靈、沒有 UAC，19 秒內以新版重開、daemon 回來，更新前的 agent 還在。0.8.0 更新到合併後的 0.9.0 也一樣（20 秒）。測的是本機更新來源，來源沒有舊版 blockmap，走完整下載；差異下載、有 agent 正在跑時的更新，以及真 agent 的對話歷史沒測到（假 agent 不存歷史，連只重啟 daemon 都會消失）。
- 還沒做：下次啟動時自動安裝已下載的更新、更新前一律正常停掉 daemon（不管是誰啟動的）、系統匣的更新選項。WI-6 沒看到需要馬上做的問題。

daemon 的埠被保留或占用（G12）：

- Windows 可能把預設埠 6770 劃進 Hyper-V 或 WSL 的保留範圍（`netsh interface ipv4 show excludedportrange protocol=tcp`），或被別的程式占用，內建 daemon 就啟動不了（上游 #1552、#3333，都還沒修）。
- Windows 版啟動內建 daemon 前，先試著綁定 127.0.0.1:6770。遇到 EACCES 或 EADDRINUSE 時，依序試 16770、26770、36770、46770，都不行就用系統分配的埠，以 `PASEO_LISTEN` 傳給 daemon，並寫進 main.log（`default listen address unavailable, using a fallback`）。App 和 CLI 都從 daemon 的執行紀錄（`paseo.pid`）讀位址，會跟著換。政策在 `daemon/woowtech-listen-fallback.ts`。
  - **2026-11-05 雲端 Windows 11 實測抓到一個洞，已修**：另一支程式佔住 6770 時，main.log 寫了「using a fallback … 127.0.0.1:16770」，daemon 卻照舊去搶 6770 然後 `listen EADDRINUSE`、「Worker exited before successful readiness」。原因是 App 用 managed 模式啟動 daemon，managed 模式會把所有 daemon 設定環境變數（含 `PASEO_LISTEN`）刪掉，只讀 config.json（`daemon-instance.ts` 的 `daemonLaunchEnvironment`；上游同時拿掉了 `--listen` 啟動旗標）。單元測試只測了「選哪個位址」，沒測「位址到不到 daemon」。現在這次啟動改用 deployment 模式（它保留環境變數），環境先照 managed 的規則刪一遍設定變數、再把 `PASEO_LISTEN` 放回去（`desktopDaemonLaunch`），守門在 `daemon-manager.test.ts`（用真的 `daemonLaunchEnvironment` 算出 spawn 時的環境）。沒有備用埠時行為不變（照舊 managed）。
  - Windows 的保留埠（`netsh int ipv4 add excludedportrange`）在雲端機器（管理員 session）擋不住綁定，所以只能驗到「埠被別的程式佔住」這條路（EADDRINUSE），EACCES 那條沒有實機證據。
- 使用者自己設的位址不換：`PASEO_LISTEN`，或 config.json 裡不是預設值的 `daemon.listen`。新 home 的 config.json 本來就寫著 `127.0.0.1:6770`，所以這個值算預設。從終端機用 CLI 啟動的 daemon 不在這個範圍。
- 保留範圍可能在重開機後改變，所以備用埠不寫回設定。存著 localhost 連線的主機遇到 daemon 換埠時，App 把新位址加進這台主機（`runtime/woowtech-local-daemon-address.ts`），主機會探測每個位址；只靠 relay 的主機照上游，不加 localhost。
- worker 啟動後連續當掉時，supervisor 改成等 1、2、4 秒……最多 30 秒再重開；跑滿 60 秒就重新計算，第一次當掉仍然馬上重開（`utils/woowtech-crash-backoff.ts`）。所有平台都適用，只影響連續當掉的情況。

在 Windows 電腦上建置（2026-11-04 實機時補上）：

- `toolsets.winCodeSign: "1.1.0"`：舊的 winCodeSign 壓縮檔裡有 macOS 符號連結，一般 Windows 帳號沒有「建立符號連結」的權限，解壓失敗、建置停在 exit status 2。這個工具組是純 zip，不用開發人員模式。
- 只出 x64（D11）：`win.target` 的架構清單比命令列的 `--x64` 優先。清單裡有第二個架構時，electron-builder 會多建一個 259 MB 的合併安裝檔，`latest.yml` 也會指向它。
- 發行者：electron-builder 從 `author.name` 取 exe 和安裝檔的 CompanyName，以及「應用程式與功能」的發行者，從 `description` 取安裝檔的 FileDescription，`package.json` 裡都還是上游的，所以寫在 `extraMetadata`。值由 `woowtech/brands/apply.mjs` 從品牌的版權人和客服信箱帶入。
- 網址：安裝程式把 `package.json` 的 `homepage` 寫成「應用程式與功能」那一筆的說明連結、關於連結和更新資訊連結（登錄 `URLInfoAbout`、`HelpLink`、`URLUpdateInfo`），Linux 套件拿它當 Homepage；上游的值是 `https://paseo.sh`。2026-11-05 在 `extraMetadata.homepage` 補上品牌的網站（`links.websiteHost`，渥屋是 `https://aiot.woowtech.io/`，跟 macOS「關於」視窗同一個），守門 `woowtech/windows-desktop.test.mjs`。
- `.gitattributes` 讓文字檔一律 LF：Windows 上的 Git 預設 `core.autocrlf=true` 會換成 CRLF，讀原始碼的守門測試就會失敗。
- `install.test.ts`（CLI 安裝）不在 Windows 上跑：要建立連結的權限，而且 `os.homedir()` 不看 `HOME`，會寫進真的家目錄。Windows 的 CLI 寫法有 `woowtech-windows-cli-shim` 的單元測試。
- 8 GB 記憶體的電腦：Metro 預設開 11 個 worker 會把記憶體用完，匯出網頁時加 `--max-workers 2`，並設 `NODE_OPTIONS=--max-old-space-size=2048`。

通知橫幅檢查（第 16 節）：

- 「你有看到通知橫幅嗎？」在 Windows 改說右下角，教學改成「設定 › 系統 › 通知」和專注輔助（`desktop/permissions/woowtech-notification-help.ts` 的 `desktopBannerCheckKeys`）。提示照 Mac 版也會出現在側欄：Windows 同樣會在系統回報「已顯示」時收起橫幅（專注輔助、關掉通知）。

測試專用建置（G26）：

- 實測桌面通知和「關窗後推播」時，內建 daemon 要有 mock provider，才不用花真的 agent 額度。打包版的內建 daemon 固定是正式模式，沒有 mock。
- 建置時加 `-c.extraMetadata.woowtechTestBuild=true`，例如：

  ```bash
  npm run build:desktop -- --win --x64 --publish never -c.extraMetadata.woowtechTestBuild=true -c.win.artifactName='woowtech-smart-TEST-Setup-${version}-${arch}.${ext}'
  ```

  electron-builder 把欄位寫進打包後的 package.json。打包版讀到它，啟動 daemon 和 CLI 時用開發模式，在 daemon 裡只會多出 mock provider（`features/woowtech-test-build.ts`、`daemon/node-entrypoint-launcher.ts`）。正式建置沒有這個欄位，環境變數也打不開。main.log 的 `[desktop] app startup` 會記 `testBuild`。Windows 的系統匣提示寫「woowtech smart（測試版）」（英文系統是 `(test build)`），裝好後也分得出來。

- 測通知（2026-11-06 Apporo 實機學到的）：
  - 用 10 秒的假 agent：`<CLI 指令>.cmd run --provider mock --model ten-second-stream "say hello"`。不指定模型時，mock 用的是給負載測試的 `five-minute-stream`（`mock-load-test-agent.ts`），要 5 分鐘才回來。
  - 桌面通知只在使用者 3 分鐘內動過鍵盤或滑鼠時才跳（`server/agent-attention-policy.ts` 的 `PRESENCE_THRESHOLD_MS`，桌面版用系統的閒置時間回報）。沒人在場就只推播到手機；0.10.0 和之前的版本沒配對手機就什麼都沒有，控制中心也不會留下，所以測試時要有人在電腦前，或在 agent 跑完前把滑鼠移動 1 像素。2026-11-14 起（第 16 節「沒有手機可推播時，改讓最近用過的電腦跳通知」），沒有手機登記推播時改由最近用過的電腦跳，沒配對手機的測試機不用再動滑鼠；有配對手機時照舊。
  - `[desktop] app startup` 那筆 log 跨好幾行，`testBuild` 在後面幾行。點通知時 Windows 會先開第二個程序，它把連結交給開著的那一個就結束，所以 log 會多一筆 `app startup`，這是正常的。
- 守門：`.github/workflows/` 裡不能出現 `woowtechTestBuild`。

安裝與解除安裝（G6、D14、D15）：

- 雙擊安裝檔後直接安裝，完成即開啟 App（`oneClick: true`、`runAfterFinish: true`），沒有精靈的下一步或安裝位置選擇。`/S` 靜默安裝不主動開 App；更新器需要重啟時仍由 `--force-run` 控制。安裝程式只裝給目前的使用者（`build/installer.nsh` 的 `customInstallMode`）。Electron 的通知啟動器、開始功能表捷徑和協定本來就只登記給目前的使用者。不再出現「所有使用者」那一頁，也不用系統管理員權限，非靜默的更新也一樣。
- 解除安裝時清掉 Windows 還指向 App 的東西：
  - `woowtech-smart:` 協定和通知啟動器的 CLSID，都只在還指向這一份時才刪。開發版的 CLSID 不碰。
  - Windows 對這個 App 的通知設定（`Notifications\Settings\io.woowtech.smart.desktop`）。
  - 「安裝 CLI」寫的 `%USERPROFILE%\.local\bin\woowtech-smart.cmd`，第二行是我們的標記（`rem woowtech-smart CLI trampoline`）才刪。
  - electron-updater 的下載快取 `%LOCALAPPDATA%\io.woowtech.smart.desktop-updater`。
  - 開始功能表捷徑由範本刪。Electron 寫的是同一個檔案。
- 使用者資料保留，跟把 Mac 版丟進垃圾桶一樣：`%APPDATA%\woowtech smart`（設定、log）和 `%USERPROFILE%\.woowtech-smart`（agent、配對金鑰、可能有沒 commit 內容的 worktree）。`.local\bin` 和使用者 PATH 也不動，Claude Code 的 `claude.exe` 裝在那裡。要連設定和 log 一起刪，用 `"Uninstall woowtech smart.exe" /S --delete-app-data`；`.woowtech-smart` 仍會保留。
- 每次更新和重新安裝，新的安裝程式都會帶 `--updated` 執行舊版的解除安裝程式。清理全部包在 `${ifNot} ${isUpdated}` 裡，所以更新時什麼都不刪。這段程式會留在已安裝的版本裡，直到那一版更新，所以只做盡力而為：不中止、不跳對話框。
- electron-builder 自動帶入 `build/installer.nsh`，用 `makensis -WX` 編譯兩次（解除安裝程式、安裝程式），任何警告都會讓建置失敗，所以裡面不宣告變數、不寫函式。不要改成完整的 `nsis.script`：那樣 electron-builder 就不簽解除安裝程式。根目錄的 `.gitignore` 忽略 `build/`，這個檔案（跟 entitlements 一樣）是用 `git add -f` 加進來的。
- 在 Mac 上建 Windows 安裝檔可以確認 NSIS 編譯得過，但產出的解除安裝程式是壞的（electron-builder #10258），不能拿去測或發佈。10/3 在 Mac 上用 `--win nsis --x64 -c.win.signAndEditExecutable=false` 編過一次：兩次編譯都過；electron-builder 的 makensis 3.04 比對巨集名稱不分大小寫，範本檢查的 `customInstallmode` 也認得我們的 `customInstallMode`。
- 安裝資料夾（2026-11-05 owner 決定：固定）：安裝程式沒有「選擇安裝位置」那一頁（`nsis.allowToChangeInstallationDirectory: false`），一律裝在 `%LOCALAPPDATA%\Programs\woowtech smart`。理由：只裝給目前使用者、不跳 UAC，選到要系統管理員權限的資料夾會寫不進去；路徑有中文、空格、`&`、`%` 的組合要各自測；更新永遠更新同一個位置。預設位置在中文帳號下已在雲端 Windows 11 驗過（見驗證紀錄第一條），自訂路徑沒測過所以不開放。公司 IT 做靜默安裝應該仍可以用 `Setup.exe /S /D=<資料夾>`（NSIS 內建參數，`/D=` 要放最後、路徑不加引號；還沒在我們的安裝檔上實測，下一次雲端測試要補）。守門 `woowtech/windows-desktop.test.mjs`。
- 另外三件事（2026-11-06 Apporo 實機看到的，woowtech 也一樣，都是 electron-builder 的做法）：
  - 解除安裝項目（`HKCU\…\Uninstall\<GUID>`）沒有 `InstallLocation`：安裝位置只寫在 `HKCU\Software\<GUID>`（範本 `include/installer.nsh`）。
  - 安裝程式會把自己複製一份到更新快取（`%LOCALAPPDATA%\<appId>-updater\installer.exe`，約 130 MB），electron-updater 拿它當差量更新的基準。解除安裝時，`installer.nsh` 連同整個快取資料夾一起刪。
  - 預設會建開始功能表和桌面兩個捷徑。

程式碼簽章（D8，2026-10-04 付款）：

- 憑證是 SSL.com 的 OV 程式碼簽章憑證，私鑰在 SSL.com 的 eSigner 雲端，發行流程用 jsign 7.5 簽。憑證最長 460 天，大約每 12–15 個月續一次；續約不要換公司名稱或 CA，SmartScreen 的信譽會重新累積。
- `electron-builder.yml` 的 `win.signtoolOptions.sign` 指到 `scripts/woowtech-sign-windows.js`。只有發行流程設 `WOOWTECH_SIGN=1` 才簽，其他建置（含測試版）都不簽。只簽 SHA-256，時間戳用 RFC 3161（`ts.ssl.com`，連不上改用 DigiCert 的），憑證到期後簽章仍有效。
- Smart App Control 檢查每個載入的模組，只簽安裝程式不夠，所以 `signExts` 把每個 `.dll`、`.node` 都交給簽章函式。已經有簽章的檔案保留原簽章：Electron 的 `d3dcompiler_47.dll`、`dxil.dll` 和 node-pty 的 `conpty.dll`、`OpenConsole.exe` 是微軟簽的，都有時間戳。x64 一版要簽 11 個檔案：App 執行檔、`dxcompiler.dll`、`ffmpeg.dll`、`vk_swiftshader.dll`、`vulkan-1.dll`、兩個 `conpty*.node`、`esbuild.exe`、`resources\elevate.exe`、解除安裝程式和安裝程式（2026-11-14 Apporo smart 0.10.0 的簽章版，desktop-release run 43541861226，eSigner 簽了這 11 個）。算 eSigner 的簽章次數時，一個品牌一版是 11 次。
- 發行流程（`desktop-release.yml` 的 Windows job）每次都簽，只出 x64：裝 Java 21，下載 jsign 7.5 並比對 SHA-256（GitHub release 和 Maven Central 的檔案相同）。要在 GitHub 設的 secrets：`ESIGNER_STOREPASS`（`<SSL.com 帳號>|<密碼>`）、`ESIGNER_CREDENTIAL_ID`、`ESIGNER_TOTP_SECRET`（QR code 的秘密碼，**必須是 Base64**：jsign 7.5 的 `ESignerSigningService.generateOTP` 用 `Base64.getDecoder()` 解碼它，再以 HMAC-SHA1、30 秒、6 位數算驗證碼；手機驗證器用的是 Base32。Base32 的字串也是合法的 Base64，貼錯不會當場報錯，簽章時才一直 `invalid otp`。2026-11-05 之前這裡寫成「QR code 旁的 base64 secret」，沒有講清楚）；變數 `WIN_PUBLISHER_DN`。三個 secret 和變數用 `~/.local/share/woowtech-smart/jobs/windows-signing-wizard.sh` 設定：它用手機上現在的 6 位數對答案，自動判斷秘密碼的格式並轉成 Base64，再用 `gh` 寫進 GitHub（`gh` 沒登入就改成把值放進剪貼簿，由人貼進網頁）；值不印在畫面、不寫進檔案。測試在 `plans/release-0.10.0-20261105/wizard-tests/`（RFC 6238 標準向量、隨機金鑰、七種情境的假演練，故意改壞兩處確認測試會紅）。jsign 用 `env:` 前綴從環境變數讀密碼和 TOTP，不會出現在 log 或程序清單。少任何一個，建置就失敗：有自訂簽章函式時，`win.forceCodeSigning` 擋不住未簽的建置。
- `WIN_PUBLISHER_DN` 是憑證的 Subject，例如 `CN="WOOW TECH CO., LTD.", O="WOOW TECH CO., LTD.", C=TW`（值裡有逗號要加引號），由發行流程用 `-c.win.signtoolOptions.publisherName` 帶入；electron-updater 只接受這個發行者簽的更新。不寫在設定檔：沒有它，electron-updater 不驗更新檔的簽章；測試版帶了它，會拒絕自己未簽的更新。
- `scripts/woowtech-windows-signatures.ps1` 列出每個 `.exe`、`.dll`、`.node` 的簽章；加 `-RequireSigned -Publisher '<憑證的 CN>'` 時，有任何一個不是有效簽章加時間戳，或簽署者不是我們也不是微軟，就失敗（微軟簽自己的檔案有兩個名字：「Microsoft Corporation」和「Microsoft Windows」，2026-11-06 的簽章演練才發現後者，見驗證紀錄第一條）。發行流程建完先檢查 release 資料夾，再靜默安裝、檢查安裝好的資料夾（解除安裝程式只在安裝程式裡，要裝了才看得到），最後解除安裝。在測試電腦上不加 `-RequireSigned`、指向安裝好的資料夾，可以看 Smart App Control 會看到什麼。
- 手動執行發行流程、`platform=windows`、`publish=false`，就是一個已簽章的測試版（workflow 的 artifact），可以拿去 Smart App Control 開著的電腦測。eSigner 前 30 天不限簽章次數。
- 10/4 在 Mac 上用 jsign 7.5 和拋棄式的本機金鑰實簽過 `esbuild.exe`、`conpty.node`，確認參數、`.node` 簽得了、SSL.com 時間戳拿得到；檢查腳本用 Mac 的 pwsh 換上假的 `Get-AuthenticodeSignature` 測過全簽、缺簽、缺時間戳、簽署者不符四種結果；workflow 用 actionlint 1.7.12 檢查過，裡面的 PowerShell 用 pwsh 剖析過。真的 eSigner 簽章要等憑證核發後第一次執行；runner 上的簽章檢查、安裝、解除安裝已在 2026-11-06 用拋棄式憑證演練過（見驗證紀錄第一條），只剩「jsign 向 SSL.com 的 eSigner 簽」這一段沒走過。
- SSL.com 帳號裡要看的地方（2026-11-05 讀官方說明整理，**還沒登入實測**，畫面可能和這裡不同）：登入 `https://login.ssl.com/user_session/new`，帳號首頁 `https://secure.ssl.com/account`；Orders → 那一筆訂單的 download 連結（核發後狀態標 `eSigner Ready`）；憑證在設好 4 位數 PIN 時才建立 eSigner 憑證，QR 碼出現在下載表格上方、只出現一次，之後要輸入 PIN 按 Show QR Code 才看得到，`click to reset eSigner PIN or get new QR Code` 底下的 Reset QR Code 會換新的（官方沒寫舊的會不會失效）；憑證 ID 在同一頁往下的 SIGNING CREDENTIALS；方案與用量：OV 每月 20／100／300／1000 次（20／85／175／250 美元，超過每次 1.00／0.85／0.58／0.25 美元，SSL.com 頁面 2026-03-25 更新），前 30 天不限次數，本月已簽次數在訂單頁 END ENTITY CERTIFICATES → Show Details → Signings This Month。官方沒說一個檔案算一次還是一批算一次，而一版 Windows 要簽 10 個檔案。官方的 QR 碼說明頁沒提到文字形式的秘密碼，他們的自動化說明頁卻寫「複製 QR 碼旁的 secret code」；兩邊都沒有的話，QR 碼本身就是 `otpauth://totp/…?secret=<Base32>`，精靈也吃這種整串。
- `WIN_PUBLISHER_DN` 怎麼比對：electron-updater 把它拆成各個欄位，**只比對你寫了的欄位**是否和憑證主旨相同（`CN`、`O`、`C` 逐字相等，主旨裡其他欄位如 `L`、`S` 不管）；只寫 CN 也行，但它會警告「請補完整 DN」。發行流程的簽章檢查（`woowtech-windows-signatures.ps1 -Publisher`）只比對 CN。所以 CN 寫錯建置會立刻紅；`O` 或 `C` 寫錯只有在使用者更新時才被拒收，第一次簽章測試要用簽好的檔案核對實際的主旨。

Electron 與 electron-builder（G7、G8）：

- Electron 44.2.0 升到 44.5.1：44.4.1 修了通知物件的生命週期問題。在 macOS 用 dev 模式測通知時，換版後要用 Apple Development 身分重新簽 `node_modules/electron/dist/Electron.app`（`codesign --force --deep --sign <身分>`），未簽的 Electron 發通知會失敗。
- `generateFuseConfig` 在 26.17.0 變成非同步，`scripts/woowtech-fuses.js` 要 `await`，否則每個平台都停在 `Unsupported fuse version number: undefined`（合併 0.9.0 時發現，`woowtech/desktop-fuses.test.mjs` 守著）。
- electron-builder 26.8.1 升到 26.17.0：26.8.1 的 NSIS 首次安裝可能當掉、更新時會殺掉 daemon、遇到中文使用者名稱可能卡住（上游 PR #5481、#5663）。26.15.0–26.15.5 的安裝檔是壞的，不要用；npm 的 `latest` 標籤目前停在 26.15.3。
- 新版的相依套件不再提升到根目錄，`app-builder-lib` 留在 `packages/desktop/node_modules`，守門 `claude-sdk.test.mjs` 改從 desktop 解析。
- lockfile 只收這次升級的變動。這台的 npm 10.9.9 重新整理 lockfile 時會順手刪掉 35 個選用的 peer（`@react-native/metro-config` 一系），跟升級無關，沒有收進來。

另一個品牌的 Windows 版（2026-11-06，owner 要 Apporo smart 也出 Windows 版）：

- 跟 Mac 版一樣，從套用了品牌的發版樹建：在 Mac 上跑 `node woowtech/tools/apply-brand.mjs apporo`。除了第 30 節列的檔案，它也改 `build/installer.nsh` 檔頭的 `!define`：scheme、通知啟動器的 CLSID、更新快取資料夾、CLI 指令和它的標記（`woowtech/brands/apply.mjs` 的 `brandInstallerScript`）。簽章 hook 從 `woowtech/brands/index.cjs` 讀名稱和網站，所以簽章寫的是 Apporo smart 和 `https://www.apporo.ai`。
- 品牌不在 runner 上套用：`apply-brand.mjs` 用 `spawnSync` 直接叫 `node_modules/.bin/oxfmt` 和 `tsx`（Unix 的 shell 腳本），Windows 上要經過 `.cmd` 和 shell 才叫得起來：2026-11-06 在 Windows 10 上實測，`spawnSync('node_modules/.bin/oxfmt')` 回 `ENOENT`。做法是把套用好的樹 commit 到一條發版分支（例如 `release/apporo-0.10.0`），再手動執行發行流程：`tag=v<版本>`、`platform=windows`、`checkout_ref=<那條分支>`、`publish=false`。
- 建完的檢查照樹裡品牌的名稱找東西：安裝檔 `<artifactPrefix>-Setup-*-x64.exe`、安裝資料夾 `%LOCALAPPDATA%\Programs\<名稱>`、解除安裝程式。另一個品牌的樹就算 `publish=true`，也不會上傳到這個 repo 的 release；安裝檔、`.blockmap`、`latest.yml` 從 workflow 的 artifact 拿，傳到那個品牌自己的發佈 repo。守門 `woowtech/windows-desktop.test.mjs`。
- 簽章：同一張 SSL.com 憑證、同樣的 secrets 和 `WIN_PUBLISHER_DN`。安裝時看到的發行者是 WOOW TECH CO., LTD.，跟 Apporo 的 Mac 版用 WOOW TECH 的 Developer ID 簽一樣。
- 兩個品牌能裝在同一台 PC：appId（AppUserModelID、NSIS 的解除安裝登錄機碼）、scheme、CLI 指令、daemon 資料夾和 port、更新快取都不同。通知啟動器的 CLSID 原本是寫死的同一個，兩個品牌都裝時，點通知會打開最後登記的那個 App。2026-11-06 改成品牌設定的 `desktop.windowsToastActivatorClsid`，未打包執行用 `windowsDevToastActivatorClsid`。woowtech 的值沒變（`{202C5D44-…}`、`{F6B7577F-…}`），Apporo 的是新產生的。守門：`brand-layer.test.mjs` 檢查每個品牌的 CLSID 格式對、彼此不同；`windows-desktop.test.mjs` 檢查 App 和 `installer.nsh` 都用品牌的 CLSID。

驗證：

- 單元測試：desktop 的 `woowtech-launch-links`、`woowtech-windows-toast`、`woowtech-windows-shell`、`woowtech-app-user-model-id`、`woowtech-notification-delivery`、`window/desktop-window-owner`；desktop 的 `daemon/woowtech-listen-fallback`、`features/woowtech-test-build`、`daemon/node-entrypoint-launcher`；server 的 `utils/woowtech-process-tree-kill`、`utils/woowtech-hidden-fork`、`utils/woowtech-crash-backoff`、`utils/woowtech-windows-path-search`、`utils/woowtech-cmd-escape`、`utils/woowtech-npm-cmd-shim`、`utils/woowtech-windows-spawn`、`utils/woowtech-windows-registry-path`、`executable-resolution/woowtech-winget-names`、`executable-resolution/woowtech-windows-probe`、`executable-resolution/woowtech-claude-fallback`、`terminal/woowtech-default-shell`；desktop 的 `cli-install/woowtech-windows-cli-shim`、`cli-install/woowtech-windows-user-path`、`scripts/woowtech-sign-windows`；App 的 `runtime/woowtech-local-daemon-address` 和 `runtime/daemon-start-service`。守門：`woowtech/windows-desktop.test.mjs`、`woowtech/windows-daemon.test.mjs`。
- 實機（2026-11-04，一台 Windows 10 22H2 x64，未簽章的測試版，只測 x64）：建置、安裝（沒有 UAC、沒有「所有使用者」那頁）、SmartScreen 畫面（不明的發行者）、內建 daemon、系統匣、通知橫幅和控制中心、關窗常駐、更新、解除安裝都走過。通知的點擊是用程式注入的，路徑正確，但前景落在哪裡沒有定論（連記事本也一樣），要真人點一次（WD-14）。fuse 也實測過：改動 `app.asar` 表頭後，App 以 `Integrity check failed` 拒絕啟動。
- 實機（2026-11-06，同一台 Windows 10 22H2 x64；Apporo smart 0.10.0 未簽章測試版和 woowtech smart 0.9.0 裝在一起）：
  - 在那台建 Apporo：`release/apporo-0.10.0`、Node 22、Expo 加 `--max-workers 2`（那台 8 GB，可用記憶體不到 1 GB）。
  - 兩個 App 下面這些都各自分開：安裝資料夾、解除安裝項目、捷徑、AUMID、協定（`woowtech-smart`／`apporosmart`）、通知啟動器的 CLSID（`{202C5D44-…}`／`{88869780-…}`）、daemon（6770／6772，都只聽 127.0.0.1）、資料夾（`.woowtech-smart`／`.apporo-smart`）。兩邊的 log 都沒出現對方的名字，Apporo 的 daemon 連的是 `relay.apporo.ai`。
  - Apporo 跳出「工作完成了」的通知，點下去打開的是 Apporo，woowtech 的 log 一行都沒多。點完 Apporo 的視窗在最上層，但鍵盤焦點留在 ShellExperienceHost。這次的點擊是模擬的，跟 11/04 的 woowtech 和記事本一樣，所以仍算 WD-14。
  - 移除：woowtech 開著時先靜默移除 Apporo，Apporo 的協定、CLSID、通知設定、更新快取（連那份安裝檔）、解除安裝項目、開始功能表和桌面捷徑都清掉，`%APPDATA%\Apporo smart` 和 `.apporo-smart` 留著；woowtech 的程序（PID 都沒變）、6770、協定、CLSID、安裝資料夾、解除安裝項目、捷徑都跟移除前一樣。再移除 woowtech，也一樣清乾淨。移除後跟安裝前的快照比，三百多項只差 woowtech 自己資料夾裡多的兩個檔（它開著時寫的 log 和狀態）。
- 實機還沒做：Windows 11 上的 Smart App Control 和 SmartScreen 畫面（雲端機器的 Smart App Control 是關的）、真人點通知（WD-14）、手機推播（WP、D6、D12）、「安裝 CLI」（設定頁的按鈕，會改使用者 PATH）；真的簽章要等憑證核發後在發行流程上跑；macOS 的冷啟動點通知要簽章的打包版和真人點擊。2026-11-05 在 GitHub 雲端的 Windows 11 ARM64 和 Server 2025 補測了 Windows 11 的安裝／啟動、備用埠、中文帳號（WI-7）、WT-1、WT-3、WT-4、WT-6，見驗證紀錄第一條。
- 沒配對手機、人又離開超過 3 分鐘時，agent 做完桌面一則通知都沒有，控制中心也不會留（2026-11-06 記下，上游的設計，兩個品牌都一樣）。owner 2026-11-14 決定改（「去主力做這個」），兩個品牌下一版一起出。做法見第 16 節「誰收到 agent 和 terminal 的通知」：改的是 fork 自己的 `woowtech-attention-presence.ts`，上游的 `agent-attention-policy.ts` 沒動。
- 章節撞號：main 的第 25 節是「上架候選全面驗收」，Windows 原本也編 25，第 30 節是品牌層 ⇒ Windows 改成第 31 節，指向它的引用一併改掉。
- 品牌層：Windows 的程式碼用品牌的名字。2026-11-06 起 `build/installer.nsh`、`scripts/woowtech-sign-windows.js` 和發行流程的安裝檢查也照品牌走，見上面「另一個品牌的 Windows 版」。Apporo 的 Windows 版還沒在 runner 上建過，要等簽章的 secrets 設好。

## 上游同步紀錄（2026-09-27 起，挑選式）

### 第一批：上游 `836f1a9..d6861f81e`

- 範圍：上游 `836f1a9`（v0.8.0）到本機 `upstream-main` 的 `d6861f81e`（上游 0.9.1），共 79 個 commit。沒有 fetch，`d6861f81e` 不一定是 GitHub 上最新的上游。
- 分支 `woowtech/upstream-picks-0927`，從 `woowtech/integration-0926` 的 `ce3dffa70` 開出，含 T1 修正。沒有 push。
- owner 的原則：只拿產品需要的。我們有出貨的功能，拿它的錯誤、安全、資料完整性、穩定性和效能修正；新功能、我們拿掉的功能（例如本地語音）、網站、Windows、發版、版本號和 lock 簽章／Nix hash 都不拿。
- 做法：照上游的時間順序 `git cherry-pick -x`，每個 commit 保留上游作者，訊息最後有 `(cherry picked from commit …)`。「條件式」的只在程式碼我們有、又不需要不拿的 commit 時才拿。fork 自己的調整各自一個 commit。
- 結果：拿 39 個（32 個原本就要拿、7 個條件式），1 個只拿一部分（`d8dd189b9`），不拿 39 個。9/27 的審查後補拿了其中的 `f9fb992dc`（見第二批的「審查後補拿」），現在不拿的是 38 個。

拿進來的：

| 上游 commit                  | 內容                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `77c5c8f17`（#4839）         | 模型目錄有重複的選項時，Agent 草稿不再當掉；讀舊的目錄時也先去重                               |
| `13979e9c3`（#4862）         | 分支的 remote 寫成網址時，也找得到 fork 來的 PR                                                |
| `0aca3b605`（#4675，條件式） | 外掛的 timeline 轉換拿到完整的項目，在工具分組和 Markdown 切段之前處理                         |
| `c3bcad687`（#4844）         | 工作區版面的存檔壞掉時不再一直當掉，會自己復原；桌面版瀏覽器分頁 resize 後截圖不再卡住         |
| `b21c004ff`（#4863）         | 開著的聊天在背景也保持最新，網頁版凍結隱藏的聊天；重新連線時顯示進度；建立回執不會在替換時被讀 |
| `4be34f05e`（#4701）         | ACP 沒有 messageId 的片段接在同一個 timeline 項目                                              |
| `5ae0c5b83`（#4895）         | 連到舊版主機時，建立工作區和 Agent 照樣可用                                                    |
| `425157595`（#4925）         | 重新連線提示的轉場不中斷                                                                       |
| `7557992df`（#4902，條件式） | composer 高度穩定，打字不再讓整個聊天重繪                                                      |
| `0eac75be7`（#4912）         | application lease 到期不再永久斷掉外掛的連線                                                   |
| `a78949d1d`（#4926）         | 恢復封存的工作區時保留已 commit 的變更（用原本的比較基準和分支 HEAD）                          |
| `0e8a71a5f`（#4946，條件式） | 手機的 composer 編輯後尺寸穩定，長按刪除後回到原本的高度                                       |
| `0f20e6dfe`（#4945，條件式） | 歷史搜尋照時間排序，標出每個欄位命中的地方；選單的進場動畫等位置確定後才開始                   |
| `46529146a`（#4958）         | 上傳中的檔案先顯示載入中的附件，上傳不卡住輸入                                                 |
| `a8a8da047`（#4970，條件式） | 外掛 provider 的巢狀子 Agent 保留直接上層和開它的工具呼叫                                      |
| `6830c46e9`（#4973，條件式） | 聊天、工作區草稿和新增工作區共用 composer 的停靠和鍵盤處理；Android 閒置時捲動不被攔截         |
| `92b92a81c`（#5007）         | 桌面版和 CLI 改從輕量的子入口載入 daemon 管理，不再載入整個 daemon，省記憶體                   |
| `9696f4226`（#5040）         | 只訂閱這次開過的聊天；恢復的 Agent 不再改寫最後使用時間，也不清掉「待檢視」                    |
| `ee7949ae2`（#4413）         | Pi 依每個模型的 thinking 設定篩選和夾限                                                        |
| `83f9fba20`（#5168）         | 從草稿建立聊天時，交接一直保留到新的聊天成為目前的聊天                                         |
| `4c051388e`（#5174）         | 「匯入工作階段」列得出所有 Codex 對話                                                          |
| `c8a7667a0`（#5189）         | 依序補齊（sequenced catch-up）之後，側欄不會少掉對話                                           |
| `aeb98f813`（#5200）         | 加入 Claude Opus 5.5，並依模型版本判斷能力                                                     |
| `d22737c77`                  | heap snapshot 不進 git                                                                         |
| `a3fc59e81`（#5205）         | 資料夾名稱結尾有空白的專案留在側欄                                                             |
| `5db3bc82f`（#5079）         | 連線恢復時重新接上工作區標籤                                                                   |
| `17c505021`（#5221）         | fork 的 checkout 也顯示它的 PR                                                                 |
| `3a36cc33c`（#5227）         | 磁碟或網路分享沒掛上時保留工作區，不當成已刪除                                                 |
| `290306fd1`（#5229）         | worktree 刪掉以後，封存的 Agent 記錄照樣讀得到                                                 |
| `81ad00790`（#5235）         | Pi、OMP 的執行環境已經結束時，按停止能讓 Agent 結束                                            |
| `530331363`（#5238）         | 重新匯入失敗後，封存的 worktree 仍然可以恢復                                                   |
| `8269a0ea7`（#5239）         | Codex 除了 Auto-review，其他模式的核准都留給使用者                                             |
| `3eaf0be0b`（#5240）         | Claude 的斜線指令放在最後一個內容區塊送出                                                      |
| `90737e1de`（#5243）         | OMP 被停止的回合顯示為取消，不是失敗                                                           |
| `d161b5987`（#5245）         | Android 按返回先關掉底部面板，不會離開畫面                                                     |
| `94ab368e4`（#5248）         | daemon 替 ACP 開的終端機帶著該 Agent 的啟動環境                                                |
| `6d37f7fd9`（#5253）         | 關機時先關 Agent 再停外掛，每個關閉最多等 5 秒                                                 |
| `3054f8005`（#5258）         | MiniMax 帳號沒有 token 方案時，用量顯示無法取得                                                |
| `d6861f81e`（#5255，條件式） | 多鍵快捷鍵在兩個按鍵之間重繪也不會中斷                                                         |

`d8dd189b9`（#4868，CI 精簡與去 flaky）只拿一部分，做成 fork 的 `9c7006242`，訊息寫了拿了什麼、沒拿什麼：

- 拿：`client/src/daemon-client.ts` 的修正，`attemptConnect` 清掉排好的重試，重連等待中又明確 `connect()` 時，舊的計時器不會把新連線拆掉（附上游的單元測試）；桌面版 `npm test` 先跑一次 `install-electron`，vitest 的 worker 才不會同時下載 Electron 44；只在 Windows 跑的 OpenCode npm shim 測試改用假的執行環境；Playwright 的 5 個去 flaky：「載入較舊的一頁時即時輸出繼續」改用 30 分鐘的串流並等要驗的那一頁（第 18 節待分類的 `agent-timeline-pagination.spec.ts:182` 就是這個案例）、字型放行後的新請求直接通過、重連回歸測試等 Agent 面板出現才斷線、外掛啟動失敗的指令用 rename 放上去、GitHub 附件 pill 用標題找。
- 不拿：`.github/`（`ci.yml`、新的 `desktop-packages.yml`、`docker.yml`、`nix.yml`）和 `scripts/ci-workflow.test.mjs`；描述 CI 與打包搬家的 `docs/testing.md`；刪掉我們還在跑的測試（startup-wire-metrics、replica-cache-measurement 和它的 helper、user-message 的 ui-contract、command-center-host、檔案總管的透明度測試、pagination 刪掉的案例）；把多個測試併成一個旅程的改寫；Hub relationship 的測試工具從 CLI 子程序改成直接呼叫 client（連同 `hub-cli-contract`、`relationship-controller` 的期待值）：這是合併，不是去 flaky，而且會少掉我們改名後的 CLI 的覆蓋。

不拿的，依原因：

- 新功能：`0c5f472da`（外掛讀伺服器設定）、`174055a63`（Changes 總覽）、`4f710d993`（偵測到 PR 時自動開分頁）、`72e3d6957`、`6ce6f4c96`（外掛跨主機導覽與 SDK）、`c7db3c5a8`（外掛開外部連結和工作區瀏覽器；它也改寫通用的網址開啟器，我們的 mailto 維持第 10 節的做法）、`047f40e62`（npm 外掛安裝與更新審閱）。
- Find（我們沒有這個功能）：`26e0273ac`、`326a37cc8`、`80b4387bc`（還會帶進 markdown-it）、`bb4763b38`、`2c8e8a826`、`135a3b4c9`、`b2ce2bcb8`。
- 串流淡入：`6215e08ef`（之後被 `5d70ab2ab` 還原；0.8 本來就是逐字串流）、`0474c3e0a`（它的測試）、`5d70ab2ab`（還原淡入並加上原生捲動模組）。`5d70ab2ab` 也帶了反轉清單在 Android 上的文字選取修正，這次一起延後。
- 本地語音（第 2 節已拿掉）：`64b1a62ed`。
- 只有 Windows：原本列了 `f9fb992dc`，它其實全平台都改了外掛建置的環境，審查後補拿（見第二批）。
- 外觀：`cb9080604`。
- 網站：`1e4ba65c6`、`3dbbbb535`。
- 發版與版本號：`7c1958f5b`、`e9d32a17d`、`7f7e60bcb`、`818658520`；更新紀錄：`ed9b51f94`、`0fd1db574`、`8b6e9447f`、`eb665a55a`；發佈 workflow（我們的 GitHub 停用）：`0e965bcd7`、`3cc4ae286`。
- lock 簽章／Nix hash：`c5c0536b4`、`7d74916f8`、`dc682adb2`、`2f3272490`、`d636abd7a`、`91d9cf1db`、`bc5bc969c`。

衝突與調整：

- `c3bcad687`：`packages/desktop/e2e/browser-tabs.e2e.mjs` 衝突。上游拿掉 `callBrowserToolUntilReady`，截圖改成只呼叫一次。保留 fork 的兩個重試 helper（`callToolUntilReady` 回傳整個回應，圖留著）；上游新加的 resize 後截圖（含尺寸和 devicePixelRatio 斷言）和閒置分頁的截圖都改用 `callBrowserToolUntilReady`（第 18 節）。
- `b21c004ff`：lock 只多 App 的 `"react-freeze": "1.0.4"` 一行。1.0.4 原本就在 lock 裡（react-native-screens 的相依），沒有新的套件。
- `46529146a`：`composer-attachments.spec.ts` 衝突，因為 `d8dd189b9` 把這個檔併成旅程的改寫沒拿。保留我們的「Plus menu」測試，加上上游新的上傳中附件測試。
- `6830c46e9`：上游在 `e2e/mobile/composer-keyboard/android.sh` 新加的 Agent 連結寫成 `paseo://`，App 只註冊 `woowtech-smart://`（第 5 節），改成我們的 scheme（fork 的 `47956d14b`，1 行）。
- `92b92a81c`：
  - `packages/server/src/server/config.ts`：留上游 re-export persisted config 的區塊，接著是我們的 `DEFAULT_PORT = 6770`。上游的 relay、app 網址常數不放回來：relay 讀 protocol 的 `DEFAULT_RELAY_ENDPOINT`，app 網址走 `appBaseUrlFromConfig`（第 11、19 節）。沒有重複宣告。
  - `packages/cli/src/commands/daemon/lifecycle.e2e.test.ts`：三個符號都從 `@getpaseo/server/daemon-control` 匯入（`daemon-instance.ts` 現在也 re-export `resolvePaseoHome`），第 12 節的 home 斷言不變。
  - `packages/server/package.json` 自動合併：多了 `daemon-control`、`configuration`、`process`、`auth`、`pairing`、`agent-activity`、`agent-response` 七個子入口。SDK 仍是 devDependency，`build:lib` 仍複製 `woowtech/skills`，版本號沒動。
  - 打包：七個子入口和 protocol 新拆出的 `agent-profile`、`plugin-config`、`terminal-profile` 都在 `dist` 底下。用 electron-builder 自己的 minimatch 拿 `electron-builder.yml` 的 10 條排除規則比對，這 13 個目標都會進 app.asar，打包設定不用改。`plugin-config.ts` 跟我們 `messages.ts` 原本的定義相同，只有 directory 來源，沒有帶進 npm 外掛來源。
- `83f9fba20`：`agent-message-submission.spec.ts` 的 import 衝突，留我們的，只加 `recordPanelToasts`。
- `0eac75be7`：server 的 `test:integration` 多跑 `plugin-paseo-api.e2e.test.ts`，這是上游這個修正的回歸測試，用假 agent、不讀 key。第 18 節的整合測試數跟著改成 6 個。
- 繁中：只有 `b21c004ff` 動到語系（`agentPanel.states.reconnecting` 改成「Reconnecting to host」，新增 `updating`「Updating messages」）。照第 7 節用產生器重新產生 zh-TW（fork 的 `10b72a731`）：「正在重新連線主機」「正在更新訊息」。其他挑進來的沒有新的介面文字，用到的 key 都是既有的。
- 檢查過沒有帶回原版的東西：品牌和 CLI 名、home、port、官方版共存、技能路徑；推播（FCM、push.woowtech.io、`woowtechPush`、不帶內容的推播、Expo 登記停用）；配對 scheme、relay 預設與明確 false；LINE 仍拿掉，官網、客服信箱和通用開啟器的 mailto 不變；工作區自動命名、commit 訊息和 PR 的 AI 生成仍關閉，沒有新的入口；Claude Agent SDK 仍第一次用到才下載，出貨程式沒有 SDK 的值 import，沒開 `verbatimModuleSyntax`；沒有本地語音；更新來源不變；`.github/`、`website/` 和版本號都沒動；lock 只多一行。
- cherry-pick 和 commit 都設 `LEFTHOOK=0`：共用 `.git` 的 hook 才不會被重裝成指向這個 worktree（第 18 節），每個 commit 也不用各跑一次全部 workspace 的 typecheck。format、lint 和 typecheck 最後另外跑，見下面。

測試（這台 Mac，Node 22，`--maxWorkers=1 --no-file-parallelism`）：

- 每一步之前確認記憶體至少 25% 空閒，沒有開機的模擬器、Android 模擬器、xcodebuild 或 Gradle。只開著、沒有開機裝置的 Simulator.app 不算。
- 建置：依序 `build:client`（含 protocol）、`build:highlight`、`build:plugin`、`build:relay`、server、CLI 和 `expo-two-way-audio`。沒用 `build:server`，因為它用 `concurrently` 同時建三個套件。
- typecheck：11 個 workspace 逐一跑 `npm run typecheck --workspace=…`，全過（挑選改到的 7 個，加上沒改到的 4 個，等於根目錄的 `npm run typecheck`）。
- format、lint：`BASE..HEAD` 改到的 315 個檔 `format:check:files` 通過，297 個檔 `lint` 0 個 warning、0 個 error。
- 守門 `node --test woowtech/*.test.mjs`：121/121，沒有改任何守門。
- 挑進來的 commit 新增或改過的測試（Playwright、桌面版 e2e 和手機腳本除外）：
  - protocol 4 檔 220/220（含 `woowtech-push`、`messages`）；client 2 檔 145/145（含 `d8dd189b9` 的重試計時器測試）；plugin 1 檔 31/31。
  - server：Claude、Codex、Pi、OMP、ACP、OpenCode 和外掛 provider 等 17 檔，1150 過、1 略過（只在 Windows 跑的 OpenCode 測試）；session、checkout、封存、恢復、重新匯入、磁碟沒掛上和 worktree 等 22 檔，1044 過、6 略過（BASE 就有的 skip）；in-process 的 e2e 6 檔，35 過、1 失敗（見最後一項）。
  - CLI：`lifecycle.e2e.test.ts` 和 pair、onboard、說明頁等 8 檔，30 過、1 略過（Windows 限定）；`tests/32-daemon-set-password` 3/3、`tests/25-daemon-restart-supervisor` 2/2，照 `run-all.ts` 的方式用暫存 HOME、不帶 `PASEO_*`。
  - desktop 7 檔 89/89（含 `desktop-packaging`、`login-shell-env.daemon-target`）。
  - App 24 檔 748/748。`use-agent-history.test.ts` 第一次跑時，beforeAll 冷載入超過 vitest 預設的 10 秒；照 CI 設 `PASEO_APP_TEST_HOOK_TIMEOUT_MS=120000` 後 18/18，之後的 App 測試都用這個設定。
- T1：`missing-workspace-directory-demand` 25/25、`directory-sync/index` 23/23、`host-runtime` 72/72、`sidebar-workspace-list` 3/3、`use-projects` 2/2、`viewed-timeline-sync` 39/39，共 164/164。守門 `workspace-directory-demand.test.mjs` 在上面的 121 項裡。
- fork 自己的：server 的推播、工作區自動命名和 Git metadata 關閉、config、relay、配對、CORS、daemon 指令訊息和 SDK 載入器 17 檔 190/190；App 的推播、配對、主機補名、通知標題、桌面通知權限和 zh-TW／品牌／fork 文案 18 檔 128/128；網址開啟器 App 2/2、桌面版 3/3。更正：`host-page-translations.test.tsx` 從 `8010f71b1` 起整個檔載入失敗、3 個都沒跑（這一批的 `425157595` 讓 toast 在模組載入時就用 `FadeIn`，測試的 mock 沒有），第二批的 fork `f5ae3f039` 補上 mock 才恢復 3/3。
- 打包：7 個子入口和 protocol 的 3 個新檔 build 後都在 `dist`。從桌面版用 Node 解析並載入 7 個子入口都成功，經 `daemon-control` 拿到的 `resolvePaseoHome({})` 是 `.woowtech-smart`。
- 沒過的 1 個：`session.create-agent-worktree-autoarchive.e2e.test.ts` 的「auto-archiving a created worktree keeps the directory when a sibling workspace references it」，錯誤是 `spawn git ENOENT`。假 agent 的第一回合馬上結束，自動封存先刪掉 worktree，測試才建立旁邊的工作區。BASE（`git archive ce3dffa70`，另外建 dist）同樣失敗，2/2。這個檔、`test-utils` 和相關程式跟 upstream-main 相同，不是這次挑選造成的。CI 的 `test:integration` 只跑這個檔的第一個案例，所以 CI 不會報它。

留給 CI 和裝置驗證的：

- push 之後手動跑一次 CI 並勾 Playwright（第 18 節）。這台 Mac 只跑了上面的定向測試，還要看：
  - server 全部的單元測試和 `test:integration`（現在 6 個檔）；CLI 的 e2e 分片，包括改了期待值的 `tests/15-provider.test.ts`（Opus 5.5，會查真的 provider，本機沒跑）和改了 import 的 `tests/e2e/relay-host.test.ts`（`wrangler dev` 會轉到上游的 Fly，本機沒跑）。
  - Playwright：挑進來的 commit 新增或改過的 spec，例如 model-search、plugin-timeline、chat-outline、explorer 的版面復原、viewed-agent-timelines、agent-message-submission、creation-old-daemon、composer-attachments、worktree-restore、sessions-search、keyboard-shortcut-sequence、sidebar-project-name-whitespace、streaming-markdown、command-center-agent-controls、composer-whitespace，以及 `d8dd189b9` 去 flaky 的 5 處。
  - 桌面版：browser-tabs（新的 resize 後截圖和 devicePixelRatio 斷言，都經過 `…UntilReady`）、lifecycle、renderer，以及 Linux 打包和三個 smoke。只有打包後的 smoke 會在 app.asar 裡實際載入新的 server 子入口；打包 smoke 現在先按「Agent」再找輸入框。
  - Windows 限定的測試（Windows 不在 v1）。
- iOS、Android 正式版實機：
  - composer（`7557992df`、`0e8a71a5f`、`6830c46e9`）：長草稿、長按刪除、收起再打開鍵盤、新增工作區的 composer、送出後閒置時捲動（Android 用 `e2e/mobile/composer-keyboard/android.sh`）、iOS 的點擊判定。
  - Android 按返回關掉底部面板（`d161b5987`）。
  - 開著的聊天和重新連線（`b21c004ff`、`425157595`、`9696f4226`、`83f9fba20`）：手機上保留的聊天不凍結、從背景回來後補齊、重新連線提示。T1 的通知導頁在這些改動之後照第 16 節重驗。
  - 上傳中的附件（`46529146a`）。
- 延後：`5d70ab2ab` 裡反轉清單在 Android 上的文字選取修正。
- 這個分支沒有 push。`woowtech/integration-0926` 已經前進到 `30207e6a7`，合回去時再 rebase 或 merge，之後重跑守門和 T1 測試。

### 第二批：上游 `d6861f81e..d7b7016cc`

- 範圍：本機 `upstream-main` 的 `d6861f81e`（第一批的終點）到 9/27 抓的 `upstream/main` `d7b7016cc`，共 67 個 commit，含上游 0.9.2（9/24）。固定用 `d7b7016cc`，不用會移動的 ref，之後沒有再 fetch。
- 接在第一批的 `8010f71b1` 後面，同一條分支。原則和做法照第一批：照上游的時間順序 `cherry-pick -x`，fork 的調整各自一個 commit。
- 挑選清單標了 38 個「拿」、16 個「條件式」、11 個「不拿」、2 個「延後」。
- 結果：拿 55 個：清單上的 38 個「拿」、15 個「條件式」，加上審查後改判要拿的 2 個「不拿」（`e68553f75`、`513f2a9ea`，見下面的「審查後補拿」）。不拿 10 個（清單上其他 9 個「不拿」，加上條件式的 `829cc5e17`），延後 2 個。

拿進來的：

| 上游 commit                      | 內容                                                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `9a3f3a0dc`（#5272，條件式）     | 多鍵快捷鍵的第二鍵按著修飾鍵時也能完成（第一批拿了 `d6861f81e`）                                                                            |
| `34c9fd03c`（#5273）             | Codex 的 GPT-6 Sol、GPT-6 Luna 顯示 Fast                                                                                                    |
| `ba4595d4e`（#5274，條件式）     | Cursor 在沒有 Fast 版本的模型上也能啟動 Agent                                                                                               |
| `faee1cd95`（#5277）             | 重開機後舊 PID 被別的程序拿走時 daemon 照樣啟動：lock 的時間早於這次開機就當成棄置，也不會對那個 PID 發訊號                                 |
| `c4771ca46`（#5285）             | Claude 對話可以回溯到沒有回應的回合之前                                                                                                     |
| `897a0abb1`（#5286）             | Agent 重新整理時 timeline 只留一份                                                                                                          |
| `ec43e9067`（#5287，條件式）     | 改綁的窗格焦點快捷鍵在打字時也能用                                                                                                          |
| `89073d4c5`（#5289）             | Claude 回溯的錨點不落在子 Agent 的訊息上                                                                                                    |
| `8768500fc`（#5290）             | 副本快取的儲存拒絕寫入時，讀取不再空轉                                                                                                      |
| `9978988e3`                      | 對話關閉後 daemon 的 heap 不再持續增長                                                                                                      |
| `c3e1e084a`                      | 晚出現的忽略目錄會更新 Git 排除規則，Linux 和原生監看的分類工作有上限（CI 的部分沒拿，見下面）                                              |
| `222d45a2f`（#5298）             | 外掛 provider 的請求失敗不讓 daemon 當掉                                                                                                    |
| `2c7b38bc7`（#5296）             | OpenCode Agent 照給定的權限規則執行                                                                                                         |
| `48384cafd`（#5249）             | 新分支不設 upstream，第一次 push 不會推到預設分支                                                                                           |
| `ae42b0afb`（#3258）             | OMP 送出自訂訊息後等終止事件                                                                                                                |
| `e998e0a08`（#5170）             | 監看不到的 repo 不再讓 daemon 吃滿一顆 CPU                                                                                                  |
| `fbe5005aa`（#5224，條件式）     | 自訂快捷鍵可以用 Backspace                                                                                                                  |
| `d615d3d42`（#5190）             | 新增專案的目錄建議掃描變便宜，搜尋不再逾時                                                                                                  |
| `b2bb512b3`（#5231）             | 外掛重新載入時子程序不會當掉                                                                                                                |
| `c976e2e5a`（#5303）             | 測試：等 repo 觀察完成再斷言 ref 更新                                                                                                       |
| `f4efdbded`（#5301）             | schedules 資料夾有不是排程的檔案時 daemon 照樣啟動，那個檔案只記錄一次                                                                      |
| `7fa78244f`（#5305）             | CLI 的 `permit ls`、`allow`、`deny` 顯示完整的權限請求 ID                                                                                   |
| `1bf531229`（#5306）             | 留下空的 `paseo.pid` 時 daemon 照樣啟動                                                                                                     |
| `e6085c1e9`（#5310，條件式）     | CLI 認證失敗時提示設定 `PASEO_PASSWORD`，不再叫人啟動 daemon                                                                                |
| `c356394bf`（#5315）             | 有 UTF-8 BOM 的 `config.json` 也讀得進來                                                                                                    |
| `fbc83613c`（#5317）             | 對話上傳保留原始檔名，只換掉各平台檔名不能用的字元，長度限 255 bytes                                                                        |
| `8e858f0e3`（#5320）             | 多選問題的勾選項和「其他」答案一起送出                                                                                                      |
| `6016ed705`（#5322）             | Agent 建立本機工作區時拒絕不存在或不是資料夾的路徑                                                                                          |
| `bbf8cce3f`（#5326）             | 列出 Claude `settings.json` 對應的 Fable 模型                                                                                               |
| `27d6a7185`（#5332）             | 背景啟動在開 log 之前就失敗時說明原因，也寫進 `daemon.log`                                                                                  |
| `e07da55f8`（#5335，條件式）     | 有密碼的桌面版 daemon 也顯示「在編輯器開啟」：`daemon status` 不用密碼也回報 server id                                                      |
| `49f9cec6b`（#5337）             | CLI 解析失敗時指名 `config.json`                                                                                                            |
| `e3c853df5`（條件式）            | Android 商店建置略過 lint，避免記憶體不足                                                                                                   |
| `db4fd3340`（#5338）             | 舊的 OpenCode server 結束後，Agent 重連新的 server                                                                                          |
| `28507224d`（#5341）             | 上週同一個星期幾的訊息顯示完整日期                                                                                                          |
| `84304b553`（#5343）             | 沒指定模型的 Pi Agent 用 Pi 設定的預設模型                                                                                                  |
| `5c9f767d5`（#5347，條件式）     | `send_agent_prompt` 等超過 30 秒時，結果改用完成通知告訴呼叫者                                                                              |
| `bf4dc22c2`（#5358，條件式）     | `daemon set-password` 的輸入是管線時，說明需要終端機                                                                                        |
| `315803688`（#5372，條件式）     | provider 檢查超過 1.5 秒的 daemon 也能從設定頁更新和重啟                                                                                    |
| `a048094da`（#5374，條件式）     | 外掛主題太多時，主題清單可以捲動                                                                                                            |
| `90d978ab6`（#3628）             | OMP 保留有說明的選項                                                                                                                        |
| `43a2a7969`（#5383）             | Pi 回溯過一次後，仍能回溯到指定的訊息                                                                                                       |
| `dc9799f6f`（#5388，條件式）     | 終端機的 OSC 8 連結和一般網址一樣開                                                                                                         |
| `e68553f75`（#5392，審查後補拿） | `run --host`／`--home` 在帶著別台 daemon 的 `PASEO_AGENT_ID` 的 shell 裡跑時，照樣建立 Agent，不再報「Caller agent not found」              |
| `04c3e003f`（#5404）             | 網頁版模型選擇列不再有巢狀按鈕                                                                                                              |
| `8cd989529`（#5407，條件式）     | 提示還在執行的子 Agent 時，呼叫者只收到一次通知                                                                                             |
| `513f2a9ea`（#5411，審查後補拿） | 一般 ACP Agent 的 / 選單列得出它的斜線指令（原本永遠是空的）；`mcp-server.test.ts` 先清空 AgentManager 和 AgentStorage 的寫入再刪暫存資料夾 |
| `aa3ffaeb6`（#5415，條件式）     | checkout 切換分支後，/ 選單的專案技能重新整理                                                                                               |
| `26f227bed`（#5432）             | daemon 重啟後 Pi 仍能回溯                                                                                                                   |
| `a272a22d7`（#5434）             | 隱藏 OpenCode 標為合成的使用者訊息                                                                                                          |
| `76a9781ba`（#5437）             | 從 provider 自己的設定目錄（`CLAUDE_CONFIG_DIR`）讀 Claude 歷史                                                                             |
| `3dc17b7f3`（#5439）             | ACP Agent 起不來時 daemon 繼續運作                                                                                                          |
| `cb9654a65`（#5445）             | `daemon.log` 寫不進去時 daemon 繼續運作，之後再重試                                                                                         |
| `d2e2154a8`（#5394）             | 目錄重新整理時保留已還原的工作區（directory-sync，T1 的修正保留）                                                                           |
| `fffd76e8f`（#5446，條件式）     | 「匯入工作階段」列出自訂 Codex provider 的對話                                                                                              |

條件式的都先確認過功能我們有、也不需要不拿的 commit：多鍵快捷鍵（第一批拿了 `d6861f81e`）、自訂快捷鍵、Cursor provider、daemon 密碼（`daemon set-password`）、Android 的 EAS 設定、`send_agent_prompt`、設定頁的更新和重啟、外掛主題、終端機連結、/ 選單的專案技能、自訂 Codex provider。

不拿的，依原因：

- 新功能：
  - `829cc5e17`（#5206，條件式）：providerOptions 新增 `extraArgs`，把任意 Claude Code CLI 旗標（例如 `--chrome`）原樣交給 SDK。這是新能力，不是我們出貨功能的修正；後面拿的 commit 都沒用到它，`d7b7016cc` 上 Claude 的 `extraArgs` 只出現在它自己改的 4 個檔。沒拿它，`providerOptions.extraArgs` 會被 strict 的 `ClaudeProviderOptionsSchema` 拒絕，錯誤指出這個路徑。
  - `c081e0350`（#5309，Pi 擴充的轉接，48 檔、5773 行）。
- 放寬 Hub 的權限：`067937bac`（#5302）讓只有 `hub.execute` 的連線也能用 `workspace.title.set` 改工作區標題（原本要 `workspace.manage`）。Hub 仍是上游經營的服務（第 12 節），我們不擴大它的權限。這跟第 20 節的 LLM 自動命名無關。
- 本地語音（第 2 節已拿掉）：`05bfffad4`（#5281）。
- 外觀：`d7b7016cc`（#5459，設定頁的導覽和控制項改版，36 檔）。
- 網站：`373da7069`（#5297）。
- 發版與版本號：`c67b7158b`（0.9.2）；更新紀錄：`91dc92733`。
- lock 簽章／Nix hash：`ea7a74185`、`e2de6df2e`。

延後，要 owner 決定：

- `c906c2f4a`（#5198）：OpenCode v2，並自動選版本。45 檔、5199 行。
- `e1c769c01`（#5393）：有密碼的 daemon 在本機和遠端連線都能用。77 檔、2800 行，動到連線和 relay（第 11 節）。

審查後補拿（9/27 的獨立審查之後，接在上面的帳本 commit 後面）：

- `513f2a9ea`（#5411）：清單把它當成新能力，其實是修正。一般 ACP Agent 在 `session/new` 之後才用 `available_commands_update` 送出斜線指令，新 Agent 的 / 選單一建立就問，所以永遠是空的（Closes #4759）；改成預設等第一批指令，沿用既有的逾時。我們出貨 ACP provider 目錄。同一個 commit 讓 `mcp-server.test.ts` 用到真實儲存的 3 個測試先 flush AgentManager 和 AgentStorage 再刪暫存資料夾，其中 2 個是我們拿的 `5c9f767d5`、`8cd989529` 加的；不 flush 的話，在 Linux CI（我們唯一的 CI）上會偶發 `ENOTEMPTY`。
- `e68553f75`（#5392）：清單把它當成新能力，其實是 `run` 的錯誤修正（Closes #5313）。shell 帶著別台 daemon 的 `PASEO_AGENT_ID` 時，`run --host`／`--home` 會被拒絕（Caller agent not found）。在官方 Paseo 的 Agent 終端機裡跑 `woowtech-smart run` 就是這個情況（第 5 節）。只改 CLI 的 `run.ts`：先問目標 daemon 有沒有這個 Agent，沒有就當頂層 Agent 跑。環境變數照第 12 節不改名，沒有新的訊息文字。
- `f9fb992dc`（#4776，第一批的範圍）：第一批當成只有 Windows。它讓外掛的建置指令改走 `spawnProcess`，而 `spawnProcess` 在每個平台都用 `createExternalCommandProcessEnv` 清掉 daemon 的控制變數。桌面版用 `ELECTRON_RUN_AS_NODE=1` 起 daemon，外掛編譯時也會暫設 `ESBUILD_BINARY_PATH`，以前這些都會傳進外掛的建置指令。在這台 Mac 實測同一個建置指令：拿之前 `ELECTRON_RUN_AS_NODE`、`ESBUILD_BINARY_PATH`、`PASEO_SUPERVISED`、`PASEO_NODE_ENV` 都傳進去，拿之後都沒有，一般的變數照樣在。
- 三個都乾淨套上，跟上游一字不差：`78d8b7398`（`f9fb992dc`）、`477dcfd73`（`e68553f75`）、`5a128efb7`（`513f2a9ea`）。
- fork 的測試修正：
  - `cf4e4cfd4`：`explorer-pane-placement.spec.ts`（`c3bcad687`）和 `sidebar-project-name-whitespace.spec.ts`（`a3fc59e81`）用「Paseo ran into a problem.」出現 0 次確認沒有當掉，在 fork 永遠成立。改數我們的標題「woowtech smart ran into a problem.」，寫法跟 `root-error-recovery.spec.ts` 一樣。Playwright 沒在本機跑。
  - `0cc3bc800`：`daemon-instance.test.ts` 和 `tests/40-daemon-stale-boot-lock.test.ts`（都來自 `faee1cd95`）的假 lock 位址從官方 Paseo 的 `127.0.0.1:6767` 改成沒人聽的 `127.0.0.1:1`。
- 手機終端機的 webview bundle（fork 的 `301b4e894`）：手機的終端機跑的是 repo 裡預先建好的 `packages/app/src/terminal/webview/terminal-emulator-webview-html.ts`，上次重建是上游的 `863090e0d`（2026-08-19）。上游只在 EAS 的 `eas-build-post-install` 重建它，我們在本機建置，所以 `dc9799f6f` 原本到不了手機。用 `npm run build:terminal-webview --workspace=@getpaseo/app` 重建（esbuild 0.28.1，跟 `863090e0d` 同版），再用 `format:files` 排版：
  - 內嵌的 HTML 從 1,212,910 字元變成 1,213,076 字元。跟舊的比，只差 `dc9799f6f` 那一段：OSC 8 連結經過 xterm 的 `linkHandler` 交給 `onOpenExternalUrl`，webview 再用 `openExternalUrl` 訊息交給原生端的 `openExternalUrl()`（只放行 http、https 和 mailto）。以前 xterm 會先問一次，再在 webview 裡 `window.open()`。
  - bundle 的 19 個 esbuild 輸入裡，9 個原始碼（`packages/app` 的 7 個，加上 protocol 的 `terminal-input-mode`、`terminal-snapshot`）從 `863090e0d` 之後只有 `c93cb0053`（`dc9799f6f`）改過，`@xterm` 套件的版本也沒變。所以這次帶進手機的終端機改動只有 OSC 8 這一個。
  - 本機建置前要先重建，寫在「Mac 開發環境」的注意事項。
- 測試（跟下面第二批的測試同樣的環境，重的都經過 `heavy.sh`）：
  - server 6 檔 151 過、2 略過：`generic-acp-agent.commands`（新）2/2、`generic-acp-agent` 2/2、`mcp-server` 121/121、`plugins/preparation`（新）5 過、2 略過（只在 Windows 跑的 `.cmd` 案例）、會跑建置指令的 `plugins/index.posix` 17/17、`daemon-instance` 4/4。
  - CLI：`run.test.ts` 11/11；`tests/40-daemon-stale-boot-lock` 2/2。
  - typecheck：server、cli、app 全過。lint：改到的 13 個檔（含重建的 bundle）0 個 warning、0 個 error。`format:check` 整個 repo 4671 檔通過。守門 121/121。
  - 兩個 Playwright spec 只改了字串，沒在本機跑，留給 CI。

衝突與調整：

- `c3e1e084a`：沒拿 `.github/workflows/ci.yml` 新增的 macOS server 測試 job，和 `scripts/ci-workflow.test.mjs` 對應的一行（第 18 節：`.github/` 不動，CI 只跑 Ubuntu）。其他照上游，commit 訊息有寫。上游用這個 job 在 macOS 上測原生監看，所以這次在這台 Mac 跑了 file-observer 和 Git 觀察的測試（見下面）。
- `3dc17b7f3`：上游把 `acp-agent.ts` 的 ACP 初始化併成一個 helper，搬動了寫著 `clientInfo` 的那兩行；兩處都留我們的 `woowtech smart`（第 17 節）。第二批的 55 個 pick 和補拿的 `f9fb992dc` 都逐一跟上游比對過增刪的行，除了這裡和上面 `c3e1e084a` 少拿的 CI 設定，其他都跟上游一字不差。
- `bf4dc22c2`：新的 `PASSWORD_TTY_REQUIRED` 錯誤寫死 `paseo daemon set-password`。`set-password.ts` 在守門的 `printsHints` 清單裡，改用 `CLI_COMMAND`（fork 的 `20c50018f`，1 行）。說明裡的 `PASEO_PASSWORD` 照第 12 節不改。
- fork 的 `f5ae3f039`：`host-page-translations.test.tsx` 的 reanimated mock 補上 `FadeIn`、`FadeOut`，頁面程式沒改。第一批的 `425157595`（#4925）讓 `toast-host.tsx` 在模組載入時就建立轉場，設定頁經過 `toast-context` 載入它。佐證：把 `8010f71b1` 版的這個測試放成暫存檔在 HEAD 跑，整個檔載入失敗、3 個都沒跑，錯誤是 mock 沒有 `FadeIn`，位置 `toast-host.tsx:56`；`host-page.tsx` 在 `8010f71b1..HEAD` 只改了 1.5 秒逾時，所以 `8010f71b1` 一樣失敗。
- `e6085c1e9`（條件式）：新的提示只提 `PASEO_PASSWORD`，沒有指令名和產品名。同一個函式原本的「Start with: paseo daemon start …」照第 12 節由 `renderError` 換成 `woowtech-smart`。
- `e3c853df5`（條件式）：`eas.json` 的 `production` 改成跟我們的 `preview`、`production-apk` 一樣略過 lint（第 1 節）。
- `dc9799f6f`（條件式）：OSC 8 連結改交給 `onOpenExternalUrl`，也就是我們的 `openExternalUrl`：只放行 http、https 和 mailto，桌面版交給 Electron 的開啟器（第 10 節）。之前 xterm 會自己問一次再 `window.open()`。這個 pick 只改 `terminal-emulator-runtime.ts`，桌面版和網頁版直接用；手機的終端機要等重建 webview bundle 才有，見上面「審查後補拿」。
  - fixes-0928 查證（2026-09-28）：pick 本身沒問題。上游的 `terminal-emulator-runtime.browser.test.ts` 在這台 Mac 改用已安裝的 Chrome 跑，25/25 過；提交的 webview bundle 在 headless Chrome 裡，滑鼠移到 OSC 8 連結上變 pointer，點下去交給 `onOpenExternalUrl`（桌面的滑鼠路徑、DOM 渲染器、⌘-點、分段寫入都一樣）。2026-09-27 裝置上點不開，是下面幾個上游缺口，要改 protocol 或 xterm，fork 不修，開啟器的放行清單也不動：
    - 終端機重新訂閱後就沒有連結。daemon 的畫面快照不帶超連結（`TerminalCellSchema` 只有 `underline`，`renderTerminalSnapshotToAnsi` 只發 SGR 4），重新訂閱（`visible-snapshot` restore）、重連、輸出過量改送快照時，OSC 8 連結都變成一般的底線文字；headless 終端機的公開 API 也讀不到連結。桌面輪次剛印出來時是虛線（`shots/integ0927-desktop-20b-osc8.png`，xterm 的 OSC 8 樣式），點擊之後的 `-20c` 變實線；daemon 在那 30 秒收到 4 次 `subscribe_terminal_request`。純文字網址由 WebLinksAddon 從文字裡找，所以照樣能點。
    - xterm 6.1.0-beta.213 的 Linkifier 按列快取連結結果，那一列的內容變了也不重算：滑鼠先停在某一列，那一列之後才印出 OSC 8 連結，在同一列移動都認不出來，要移到別列再回來（headless Chrome 重現）。
    - 觸控：舊版 WebView 渲染器裡，xterm 的手勢處理（`browser/scrollable/touch.ts`）在 touchstart、touchend 呼叫 `preventDefault`，瀏覽器不產生相容的滑鼠事件，Linkifier 收不到移入和點擊，OSC 8 和純文字網址都點不開（headless Chrome 用觸控 tap 重現）。Android 預設的 native-grid 渲染器本來就沒有連結功能。
    - xterm 只把 http、https 的 OSC 8 目標當成連結（`linkHandler` 沒開 `allowNonHttpProtocols`），OSC 8 的 mailto、file:、javascript: 都不是連結，不會送到開啟器。
- `315803688`（條件式）：只拿掉設定頁讀 daemon 狀態的 1.5 秒逾時。npm 自我更新仍停用（第 4 節）。
- 繁中：這批沒有新的介面文字或翻譯 key，不用重新產生 zh-TW。
- lock：`package-lock.json` 沒變。
- 檢查過沒有帶回原版的東西：品牌和 CLI 名、home、port、官方版共存、技能路徑；推播（FCM、push.woowtech.io、`woowtechPush`、不帶內容的推播、Expo 登記停用）；配對 scheme（沒有新的 `paseo://`）、relay 預設與明確 false；LINE 仍拿掉，官網、客服信箱和通用開啟器的 mailto 不變；工作區自動命名、commit 訊息和 PR 的 AI 生成仍關閉；Claude Agent SDK 仍第一次用到才下載，出貨程式沒有 SDK 的值 import，沒開 `verbatimModuleSyntax`，SDK 仍是 devDependency；沒有本地語音；更新來源不變；`.github/`、`website/` 沒動，版本號都還是 0.8.0。
- 逐檔比對第二批改到的 128 個檔：第一批之後 fork 自己加的行都還在（只有上面 ACP 那行換了縮排），fork 刪掉的上游行沒有回來。
- cherry-pick 和 commit 都設 `LEFTHOOK=0`，理由同第一批。

測試（這台 Mac，Node 22，`--maxWorkers=1 --no-file-parallelism`，每個重的指令都經過 `heavy.sh`，一次一個）：

- 環境：`env -i`，PATH 只有 node@22 和系統資料夾（沒有 claude、codex、opencode、pi、gemini），HOME 和 TMPDIR 用暫存資料夾；除了 `tests/35`（見下面）都在 `sandbox-exec` 裡跑，只准連 loopback，擋 6767、6768、6770，也擋讀寫 `~/.woowtech-smart`、`~/.paseo`。
- typecheck：改到的 4 個 workspace（server、app、cli、desktop）逐一 `npm run typecheck --workspace=…`，全過。
- format、lint：`npm run format:check` 整個 repo 4669 檔通過；改到的 124 個 ts／tsx／js 檔 `lint` 0 個 warning、0 個 error。
- 守門 `node --test woowtech/*.test.mjs`：121/121，沒有改任何守門。
- 挑進來的 commit 新增或改過的測試（Playwright、桌面版 e2e、App 的 browser 模式和要真的 provider 的除外，見最後）：
  - server 36 檔：Claude（含新的 rewind 錨點測試）、Codex、Cursor、OpenCode、Pi、OMP、ACP、外掛 provider、agent manager、MCP 和 in-process 的 agent-mcp e2e 16 檔 1102/1103；daemon 啟動（`pid-lock`、`daemon-instance`、supervisor 的 logging 和 readiness）、config、排程、上傳、目錄建議、file-observer（含 macOS 的 `native-recursive`）、Git 觀察（含 integration）、git-mutation、owned-subscriptions、外掛生命週期 e2e 和新的 `claude-provider-config-dir-history` e2e 20 檔 339/340。沒過的 2 個見下面。
  - App 8 檔 242/242（快捷鍵 131、`directory-sync` 28、副本快取 28、時間 28、checkout 狀態 14、問題表單 6、指令查詢 4、`host-page-translations` 3）。
  - CLI：`lifecycle.e2e.test.ts` 17 過、1 略過（Windows 限定；含這批新加的 2 個），`permit-output` 2/2；`tests/32-daemon-set-password` 4/4（含新的管線輸入）、`tests/40-daemon-stale-boot-lock` 2/2、`tests/41-daemon-auth-command-errors` 2/2，照 `run-all.ts` 的方式用暫存 HOME、不帶 `PASEO_*`。`tests/40` 的假 lock 原本寫官方 Paseo 的 `127.0.0.1:6767`，跑的時候 sandbox 擋了這個埠；審查後改成沒人聽的 `127.0.0.1:1`（見「審查後補拿」）。
- T1：`missing-workspace-directory-demand` 25/25、`directory-sync/index` 28/28、`host-runtime` 72/72、`sidebar-workspace-list` 3/3、`use-projects` 2/2、`viewed-timeline-sync` 39/39，共 169/169。`directory-sync` 比第一批多 5 個，都是 `d2e2154a8` 新加的。
- fork 自己的：
  - server 30 檔 229/229：推播 4 檔、配對 4 檔、relay 5 檔（含 `config-relay`）、工作區自動命名和 Git metadata 關閉 4 檔、daemon 指令訊息、`paseo-home`、config 3 檔、CORS、daemon 設定、bootstrap、supervisor 的 lifecycle、自我更新停用 3 檔和 SDK 載入器。
  - App 17 檔 105/105：推播（含兩個 Expo config plugin、FCM token、Expo 登記停用）、配對連結、relay 關閉時的配對畫面、主機補名、fork 文案、通知導頁和網址開啟器。
  - CLI 7 檔 17/17：品牌和 Usage、`daemon pair` 的 App 連結與 relay、配對輸出、App 連結的 daemon 目標、下一步提示。
- daemon 的啟動、停止和 supervisor（CLI 腳本，照 `run-all.ts` 的方式跑）：`tests/22`、`23`、`24`、`25`、`33`、`34-daemon-status-auth`、`34-daemon-stop-stale-reachable` 全過。`tests/35-daemon-worker-supervisor-disconnect` 用 `/bin/ps` 找 worker，macOS 的 sandbox 不准執行 setuid 的程式，所以在 sandbox 裡失敗；不包 sandbox、其他條件一樣（`env -i`、Node 22、暫存 HOME、系統分配的 port）重跑，2/2。server 端的 `pid-lock`、`daemon-instance` 和 supervisor 的測試在上面。
- 上面 server 沒過的 2 個都要 PATH 上找得到 `claude` 執行檔，這裡照規定不放真的 claude，不是回歸：
  - `claude/agent.test.ts` 的「resolves the installed Claude Code version」直接執行 `claude --version`（c9fb31f70 起就有，`resolveClaudeCodeVersion` 在這個範圍沒改）。
  - 新的 `claude-provider-config-dir-history` e2e 的「an agent's timeline survives a daemon restart」：`extends: "claude"` 的 provider 要找得到 claude 執行檔才算可用（`checkProviderLaunchAvailable` 只找路徑，不執行），否則回 `Provider 'claude-secondary' is not available`。
  - PATH 最前面放一個假的 `claude`（只回答 `--version`，其他呼叫一律失敗並記錄；跑完記錄是空的）重跑這兩個檔，85/85。
  - 裝了真的 claude 以後：`claude/agent.test.ts` 在 CI 的 `test:unit` 裡跑，CI 會先 `npm install -g @anthropic-ai/claude-code`。`claude-provider-config-dir-history` 是 `*.e2e.test.ts`，`test:unit` 排除它，`test:integration` 也沒列，CI 不會跑，要手動跑（本機用假的 claude 是 2/2）。
- 這一批沒有找到回歸，沒有另外的修正 commit。跑過的檔案在 HEAD 沒有剩下的失敗；`8010f71b1` 就壞的只有上面 `f5ae3f039` 修掉的那一個。

留給 CI 和裝置驗證的：

- push 之後手動跑一次 CI 並勾 Playwright（第 18 節）。這台 Mac 只跑了上面的定向測試，還要看：
  - server 全部的單元測試（包括上面要真的 claude 的 `claude/agent.test.ts`）和 `test:integration`；CLI 的 e2e 分片。
  - Playwright：`agent-profiles-picker`、`daemon-lifecycle`、`keyboard-chord-modifier-step`、`plugin-theme`、`sidebar-workspace`；桌面版 e2e 的 `keyboard-shortcut-unassign`。
  - App 的 browser 模式單元測試 `question-form-card.browser.test.tsx`、`terminal-emulator-runtime.browser.test.ts`：要 Playwright 的 Chromium，這台 Mac 沒裝，沒跑。
- CI 不跑、要手動跑的：`claude-provider-config-dir-history.e2e.test.ts`，在 PATH 上有 claude 的機器上跑（見上面）。
- 要真的 provider 才能跑、CI 也不跑的：`codex-custom-provider-import.local.e2e`（codex）、`opencode-bridge.local.e2e`（OpenCode）、`pi-rewind.real.e2e`（Pi）。照規定不在這台 Mac 執行真的 provider，沒跑。
- iOS、Android 正式版實機：多選問題的「其他」答案（`8e858f0e3`）、上傳的檔名（`fbc83613c`）、終端機的 OSC 8 連結（`dc9799f6f`：桌面版在終端機重新訂閱之前，點 http、https 的 OSC 8 連結會交給開啟器；手機點不開，mailto 也不算連結，見上面的 fixes-0928 查證）、訊息日期（`28507224d`）。Android 的 `production` 建置改了 gradle 指令（`e3c853df5`），下一次 EAS 正式建置時確認。
- 桌面版：有密碼的 daemon 顯示「在編輯器開啟」（`e07da55f8`）；多鍵、改綁和 Backspace 的快捷鍵（`9a3f3a0dc`、`ec43e9067`、`fbe5005aa`）；主題清單捲動（`a048094da`）；網頁版模型選擇列（`04c3e003f`）；從設定頁更新和重啟 daemon（`315803688`）。
- daemon：重開機後 PID 被占用（`faee1cd95`）要實際重開機才驗得到；`daemon.log` 寫不進去（`cb9654a65`）；大型 repo 的監看 CPU 和記憶體（`c3e1e084a`、`e998e0a08`、`9978988e3`）。
- 審查後補拿的：用一般 ACP Agent 開新 Agent，/ 選單要列出它的斜線指令（`513f2a9ea`）；在官方 Paseo 的 Agent 終端機裡跑 `woowtech-smart run`，要建立頂層 Agent，不報「Caller agent not found」（`e68553f75`）；桌面版載入有建置指令的目錄外掛，建置照常成功（`f9fb992dc`）。
- 延後的 `c906c2f4a`、`e1c769c01` 要 owner 決定。
- 這個分支沒有 push。`woowtech/integration-0926` 已經前進到 `2a706980b`，從 `ce3dffa70` 起兩邊都改到的只有這個 README；合回去之後重跑守門和 T1 測試。

### 第三批：上游 `d7b7016cc..4965af219`

- 範圍：第二批的終點 `d7b7016cc` 到 `4965af219`（上游 0.10.1 的更新紀錄，9/28），共 30 個 commit，含上游 0.10.0-beta.1（9/27）和 0.10.0（9/28）。commit 已經在本機，這次沒有 fetch。
- 分支 `woowtech/upstream-picks-0929`，從 main 的 `ea9f49e49` 開出（worktree `woowtech-smart-b3`）。原則和做法照前兩批：照上游的時間順序 `cherry-pick -x`，保留上游作者；衝突的解法寫在該 commit 訊息的 `woowtech:` 段落；fork 的調整各自一個 commit。
- 挑選清單標了 6 個「拿」、6 個「條件式」、2 個「延後」、16 個「不拿」。
- 結果：拿 11 個：6 個「拿」和 5 個「條件式」，其中 `940dbfd24` 只拿 OpenCode v1 的部分。不拿 17 個（16 個「不拿」，加上條件式的 `da48803a4`），延後 2 個。fork 的調整 3 個 commit，第 3 個是這批之後補修的分頁提示框。

拿進來的：

| 上游 commit                           | 內容                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `827178df9`                           | Codex 回溯（fork 出新 thread）時帶上原本的設定：自訂 provider 和 Paseo 工具不再掉回預設（Closes #4542、#3205）         |
| `dffde6ae8`（#5450）                  | 自訂 Codex provider 從它自己的 `CODEX_HOME` 讀自訂提示詞和技能，/ 選單不再列出別的 home 的提示詞                       |
| `8de52a3c9`（#5386）                  | 背景的 `send_agent_prompt` 等 provider 接受回合才回報，狀態是執行中，不是閒置                                          |
| `7bb7d4ed0`（#5451，條件式）          | 分割窗格裡，從某個 Agent 開的子 Agent 放在那個 Agent 所在的窗格，不是目前聚焦的窗格                                    |
| `b85b44aea`（#5351，條件式）          | daemon 重啟或升級後，主機頁和說明選單顯示新的版本：每次連線變化都把 server_info 寫進 session store，斷線時保留上次的值 |
| `05874e289`（#5340，條件式）          | Agent 清單、排程、匯入工作階段、提交清單和供應商設定的相對時間會自己更新；不到一分鐘一律「剛剛」                       |
| `9d010211a`（#5572）                  | 封存自訂 Codex provider 的 Agent 時，一併封存它的 Codex 對話，「匯入工作階段」不再列出它                               |
| `f4ba16a0b`（#5577，條件式）          | 串流中的一段以縮排結尾時保留換行，Codex 的 Mermaid 圖不再被併成一行                                                    |
| `849a876bc`（#5579）                  | 外掛重新載入時，已經完成的外掛 provider 工作階段不再多出「Provider connection closed」錯誤，只有進行中的回合會中斷     |
| `434060709`（#5583）                  | 加入 Claude Sonnet 5.5（Claude Code 2.1.284 起才列出），Sonnet 5 改標 Previous release                                 |
| `940dbfd24`（#5587，條件式，只拿 v1） | OpenCode 換模型時，清掉新模型不支援的 thinking 選項，並立刻更新續接資料，重新載入不會回到舊的選項                      |

條件式的都先確認過功能我們有、也不需要不拿或延後的 commit：

- `7bb7d4ed0`：`open-beside.ts` 跟上游的前一版相同，分割窗格、`parentTabId` 和 `findPaneContainingTab` 都是既有的，修的是既有行為（#5433），不是新能力。
- `b85b44aea`：只改 server_info 進 session store 的路（`host-runtime.ts`、`session-store.ts`、`session-context.tsx`）和測試用的 daemon。沒有碰 daemon 自我更新、`unavailable-npm-global-cli.ts` 和桌面版的更新來源（第 4 節）。新的 e2e 只讓測試 daemon 回報 0.8.0 和 0.9.1 兩個版本，不跑 npm。
- `05874e289`：碰到 fixes-0928 的繁中（`time.ts` 的「剛剛」、排程頁），兩邊都保住，見下面。它改的 `usage/card.tsx` 來自延後的 `792715e76`，只是 hook 改名，沒帶。
- `f4ba16a0b`：修的是 `presentation.ts` 裡來自 `0aca3b605`（第一批拿了）的結尾換行處理，不需要第一批沒拿的串流淡入（`6215e08ef`、`5d70ab2ab`）。
- `940dbfd24`：我們出貨的是 OpenCode v1（`providers/opencode-agent.ts`）。v1 的修正用到的 `reconnectIfServerExited`、`parseModel`、`thinking_option_changed`、`refreshSessionPersistence` 和測試 harness 都是既有的，不需要 v2 或 `792715e76`。
- `434060709`（拿）：Sonnet 5.5 的條目跟第一批的 Opus 5.5（`aeb98f813`）同一種形狀：`minimumClaudeCodeVersion`、預設 thinking `medium`、1M context、沒有 `supportsThinkingDisabled`（Sonnet 5.5 拒絕關掉 thinking）。沒有動到 Claude Agent SDK 的 import。

不拿的，依原因：

- 要 OpenCode v2（`c906c2f4a`，第二批延後）：`da48803a4`（#5526，條件式）。改的 4 個檔有 3 個是 `opencode/v2/`，第 4 個（`provider-launch-config.ts`）只把 `createProviderEnv` 的回傳型別改給 v2 的呼叫點用。v1 在 `opencode/server-manager.ts` 用 launch env 起專屬的 `opencode serve`，沒有 v2 重新連線後遺失 session 環境的問題。
- 新的介面能力、廠商標誌：`a43c8d888`（#5379，執行 cursor-agent 的終端機設定檔顯示 Cursor 圖示），要 owner 決定。第 22 節之後它顯示的是 Cursor 的文字徽章（Cu），不再有標誌的顧慮。
- 只有 Windows：`cf4509631`（#1987）。
- 網站：`dec2d861e`（#5538）、`7f5d32cdd`（#5537）、`c54f20e53`（#5138）、`d0a30ed4d`（#5555）、`8b5201fed`（#5575）。
- 發版與版本號：`52d345db7`（0.10.0-beta.1）、`c481ecf3e`（0.10.0）；更新紀錄：`a50a47600`、`dfc9add77`、`4965af219`；發版前的 lock 排序：`6ca001c3e`。
- lock 簽章／Nix hash：`30178c4f5`、`c7e7e52b0`、`dd5df9ec6`。

延後，要 owner 決定：

- `78a0f093e`（#5488）：OpenCode v2 的 helper 結束後恢復對話，要先有 v2（`c906c2f4a`）。
- `792715e76`（#5465）：用量來源改成內建外掛並跟著工作階段的帳號，189 檔、約 1.4 萬行的新能力。這批挑進來的 commit 碰到它的地方都沒帶：`usage/card.tsx`、`formatCompactTimeAgoAsProse`、`opencode-agent.test.ts` 的兩個 usage 測試。

衝突與調整：

- `b85b44aea`：`e2e/support/helpers/isolated-host-daemon.ts` 衝突。上游把挑 port 抽成 `getAvailableHostDaemonPort()`（新的可重啟測試 daemon 也用它）；取上游的寫法，函式裡保留 fork 的保留埠 6767、6768、6770 和 `E2E_DAEMON_PORT`（第 10 節），新的 helper 也不會用到 woowtech smart 自己的 port。`test-utils/paseo-daemon.ts` 自動合併，沒有帶回 `792715e76` 的 `BuiltinPluginLoader`。
- `05874e289`：
  - `utils/time.ts`：用上游的 `describeAge`（散文和精簡兩種共用，不到一分鐘一律「剛剛」），但經過的時間帶單位和數字，不是上游的「5m」，`describeTimeAgo` 和 `describeCompactTimeAgo` 照舊經 `woowtech.time` 的翻譯組字，日期照舊用 `formatMonthDay`。`woowtech-copy.test.ts` 的 `REPLACED_ENGLISH` 擋的上游英文字面值都沒有回來。
  - `components/schedules/schedule-row.tsx`：上游的 `ScheduleMeta` 用 `useTimeAgo`；`buildMeta` 照舊用 `woowtech.schedules.meta` 的翻譯（建立、上次執行、從未執行），`stateBadge` 照舊用 `t`。守門「the translated schedule screens have no hardcoded English」照樣通過。
  - `screens/workspace/workspace-desktop-tabs-row.tsx`：只把 `useCompactTimeAgo` 的 import 改到 `hooks/use-time-ago`。
  - `usage/card.tsx`：來自延後的 `792715e76`，不帶。
- `f4ba16a0b`：測試只是位置衝突。上游下一個測試來自第一批沒拿的 Find（`135a3b4c9`），新測試改放在我們的下一個測試前面，內容一字不差。
- `940dbfd24`：只拿 v1。`opencode/v2/session.ts`、`opencode/v2/agent.test.ts` 不存在（`c906c2f4a` 延後），不帶；`opencode-agent.test.ts` 新的 `test.each` 放在 `buildConfig` 後面，它旁邊的兩個 usage 測試和這個 commit 改的 `model_changed` 期待值來自 `792715e76`，不帶。v1 的修正、`agent-manager.ts` 的一行和兩個測試檔的新測試跟上游一字不差。
- fork 的調整：
  - `04813c06f`：`05874e289` 之後不到一分鐘都是「剛剛」，`i18n/woowtech-zh-tw-screens.test.ts` 原本期待 30 秒前是「30 秒前」，改成「剛剛」，並加上整一分鐘是「1 分鐘前」。沒有人再讀的 `woowtech.time.ago.seconds` 從英文和繁中拿掉。
  - `6bf542525`：`05874e289` 讓這些列改用 `useTimeAgo`，標籤存在 state，只在共用的計時器觸發時重算。fork 的標籤是翻譯過的，換語言後，還開著的列會停在舊語言，直到下一次觸發：最多一分鐘、一小時或一天，一週以上的日期永遠不會觸發；排程列會混成「建立：5m ago」。挑之前這些列在 render 時組字，換語言立刻跟著變。現在 `hooks/use-time-ago.ts` 經 `useTranslation` 讀 App 語言，語言改變時重算（註解 `woowtech smart:`）。`useCompactTimeAgo`（側欄和分頁）共用同一個 hook，fixes-0928 以來就有同樣的缺口，一起修好。新的 `hooks/woowtech-use-time-ago.test.tsx` 在改之前 0/3（切到 zh-TW 後仍是「5m ago」「Jan 15」「5m」），改之後 3/3。
- 這批之後補修（協調者要求；fixes-0928 以來就有，不是這批造成的）：桌面版分頁的 Agent 提示框原本在已經翻譯的精簡標籤後面再接英文的「 ago」，繁中顯示「5 分 ago」「9月27日 ago」。現在提示框經 fork 的 `screens/workspace/woowtech-agent-tab-tooltip.ts`（`useAgentTabTooltipActivity`，內容就是 `useTimeAgo`）取整句翻譯好的時間；上游檔 `workspace-desktop-tabs-row.tsx` 改一個 import 和一行呼叫（註解 `woowtech smart:`），拿掉 `formatAgentTooltipActivity`，英文跟之前一字不差。`woowtech-agent-tab-tooltip.test.tsx` 12 個：把上游原本的算法原封不動搬進 fork 檔時 8/12（繁中 4 個出現「5 分 ago」「2 小時 ago」「3 天 ago」「1月15日 ago」），改用 `useTimeAgo` 後 12/12；最後一個測試從原始碼確認提示框用的就是這個 hook。
- 繁中：這批沒有新的翻譯 key，也沒有改到簡體中文，不用重新產生 zh-TW。
- lock：`package-lock.json` 沒變。
- 檢查過沒有帶回原版的東西：品牌和 CLI 名、home、port（新的測試 helper 也避開 6770）、官方版共存、技能路徑；推播（FCM、push.woowtech.io、`woowtechPush`、不帶內容的推播、Expo 登記停用）；配對 scheme（沒有新的 `paseo://`）、relay；LINE 仍拿掉，官網、客服信箱和通用開啟器的 mailto 不變；工作區自動命名、commit 訊息和 PR 的 AI 生成仍關閉；Claude Agent SDK 仍是 devDependency，出貨程式沒有新的值 import，沒開 `verbatimModuleSyntax`；沒有本地語音；更新來源不變；`.github/`、`packages/website` 沒動，版本號都還是 0.8.0。新加的 `6767` 只在測試的假資料裡（`host-runtime.test.ts` 本來就有 104 處、`codex-app-server-agent.test.ts` 的 MCP 設定網址交給假的 Codex），不會真的連線。
- 11 個 pick 的增刪行逐一跟上游比對：8 個一字不差（`f4ba16a0b` 只換了位置）；`b85b44aea`、`05874e289`、`940dbfd24` 只差上面寫的地方。
- cherry-pick 和 commit 都設 `LEFTHOOK=0`，理由同第一批。

測試（這台 Mac，Node 22，`--maxWorkers=1 --no-file-parallelism`，重的都經過 `heavy.sh`）：

- 環境：同第二批。`env -i`，PATH 只有 node@22 和系統資料夾（沒有 claude、codex、opencode、pi），HOME 和 TMPDIR 用暫存資料夾，在 `sandbox-exec` 裡跑：只准連 loopback，擋 6767、6768、6770，也擋讀寫 `~/.woowtech-smart`、`~/.paseo`。
- 相依套件：沒有 `npm install`。`node_modules` 從相依狀態跟 main 相同的 `woowtech-smart-links` 用 APFS clone（`cp -c -R`）複製，守門要的 `woowtech/tools/node_modules`（opencc-js）一起複製；內部磁碟可用空間前後都是 13 GB。
- 建置：挑之前在 `ea9f49e49` 跑一次 `npm run build:server`，守門 123/123 當基準；挑完再建一次。
- typecheck：改到的 3 個 workspace（server、app、cli）逐一 `npm run typecheck --workspace=…`，全過。desktop、protocol、client 沒有改到。
- format、lint：`npm run format:check` 整個 repo 4690 檔通過；改到的 53 個 ts／tsx 檔 `lint` 0 個 warning、0 個 error。
- 守門 `node --test woowtech/*.test.mjs`：123/123，沒有改任何守門。
- 挑進來的 commit 新增或改過的測試（Playwright 和要真的 provider 的除外，見最後）：
  - server 10 檔 838/839：agent-manager 190、mcp-server 123、codex-app-server-agent 163、opencode-agent 140、provider-registry 50、plugin-provider 26、外掛生命週期 e2e 8、test-utils 的 `paseo-daemon`（新）2、Claude 的 models 53 和 agent 83/84。沒過的 1 個見下面。
  - App 6 檔 144/144：`host-runtime` 73、`time` 34、`presentation` 16、`woowtech-zh-tw-screens` 9、`woowtech-copy` 9、fork 新的 `woowtech-use-time-ago` 3。
- 直接受影響的：
  - server 28 檔 396 過、1 略過（只在 Windows 跑的 OpenCode npm shim）：Codex 另外 7 檔 118、OpenCode 另外 13 檔 135、Claude 的 query、SDK 載入器和子 Agent 重播 7 檔 129、`agent-prompt` 14（`send_agent_prompt` 等回合開始）。
  - App 67 檔 820/820，都是用到這批改的模組的測試：相對時間的計時器 6、排程 6 檔 38 和 `schedule-format` 12、匯入工作階段 2 檔 77、提交清單 1、分割窗格的 `workspace-layout-store` 133 和 `workspace-subagents-integration` 5、設定頁的 `host-page-translations` 3、zh-TW 7、品牌 10，以及其他 import 這些模組（多半是 session store）的 51 檔 528，包括下面 T1 的 5 檔。
- T1：`missing-workspace-directory-demand` 29/29、`directory-sync/index` 28/28、`woowtech-workspace-open-intent` 7/7、`host-runtime` 73/73、`sidebar-workspace-list` 3/3、`use-projects` 2/2、`viewed-timeline-sync` 39/39、`woowtech-workspace-directory-settled` 4/4，共 185/185。`host-runtime` 比之前多 1 個，是 `b85b44aea` 新加的。
- fork 自己的：server 29 檔 225/225（推播、配對、relay、自動命名和 Git metadata 關閉、config、CORS、daemon 指令訊息、自我更新停用、supervisor）；App 16 檔 96/96（推播、配對、主機補名、通知標題、網址開啟器等）。`b85b44aea` 改到的 `session-context.tsx`（通知標題的接點）和 `host-runtime.ts`（主機補名、配對、T1 的接點）都在這些測試裡。
- 沒過的 1 個：`claude/agent.test.ts` 的「resolves the installed Claude Code version」直接執行 `claude --version`，這裡照規定 PATH 上沒有 claude（Claude binary not found）。這個測試的內容在 `ea9f49e49` 和 HEAD 完全相同。PATH 最前面放第二批那個只回答 `--version` 的假 claude 重跑整個檔，84/84，其他呼叫的記錄是空的。跟第二批一樣是環境造成，不是回歸。
- 這一批沒有找到回歸。fork 的 `6bf542525` 補的是 `05874e289` 在 fork 才有的缺口（見上面）。

留給 CI 和裝置驗證的：

- push 之後手動跑一次 CI 並勾 Playwright（第 18 節）。這台 Mac 只跑了上面的定向測試，還要看：
  - server 全部的單元測試（包括要真的 claude 的 `claude/agent.test.ts`）和 `test:integration`；CLI 的 e2e 分片，包括改了期待值的 `tests/15-provider.test.ts`（Sonnet 5.5，會查真的 provider，本機沒跑）。
  - Playwright：新的 `subagent-origin-pane`、`host-version-after-daemon-restart`、`agent-relative-time`、`schedules-relative-time`，改過的 `import-session-flow`、`commit-diff-panel`、`provider-settings-refresh`。新的時間 spec 期待英文的「just now」「3m ago」「Created just now」，跟我們的英文文案相同。
- 要真的 provider 才能跑、CI 也不跑的：`codex-custom-provider-archive.local.e2e`（codex，`9d010211a`）、`opencode-model-switch.real.spec.ts`（OpenCode 和免費模型，`940dbfd24`；Playwright 預設的 project 不跑 `*.real.spec.ts`）。照規定不在這台 Mac 執行真的 provider，沒跑。
- 實機和桌面版：
  - 相對時間（`05874e289`、`6bf542525`）：Agent 清單、排程頁、匯入工作階段、提交清單和供應商設定頁開著不動，標籤從「剛剛」變成「1 分鐘前」再往上走；繁中和英文各看一次；在設定換語言後回到這些畫面，標籤立刻是新語言，排程列不會混成「建立：5m ago」；桌面版分頁的 Agent 提示框在繁中是「5 分鐘前」這種整句，沒有「ago」。
  - daemon 重啟或升級（`b85b44aea`）：主機頁的版本和說明選單的版本不用重開 App 就換成新的；斷線時保留舊版本。這條路也經過 T1 的接點，照第 16 節再點一次指向新工作區和已知工作區的通知。
  - 桌面版分割窗格（`7bb7d4ed0`）：焦點在另一個窗格時，從 Agent 開子 Agent，子 Agent 出現在那個 Agent 的窗格。
  - 模型：Claude Code 2.1.284 以上列出 Sonnet 5.5，thinking 沒有「關閉」；舊版不列。OpenCode 選了 Medium 之後換到沒有這個選項的模型，thinking 選項被清掉，重新載入也不回來（`940dbfd24`）。
  - 自訂 Codex provider（`827178df9`、`dffde6ae8`、`9d010211a`）：回溯後仍是同一個 provider、工具還在；/ 選單列的是它自己 `CODEX_HOME` 的提示詞；封存後「匯入工作階段」不再列出它。
  - Codex 串流中的 Mermaid 圖（`f4ba16a0b`）、背景 `send_agent_prompt` 回報執行中（`8de52a3c9`）、外掛 provider 重新載入後已完成的工作階段沒有錯誤（`849a876bc`）。
- 延後的 `78a0f093e`、`792715e76` 和不拿的 `a43c8d888`（Cursor 圖示）要 owner 決定。2026-09-29 owner 決定先關掉用量功能，`792715e76` 仍延後，見第 23 節。
- 這個分支沒有 push。main 仍在 `ea9f49e49`；合進 main 之後重跑守門和 T1 測試，並重建 server 的 dist。

### Windows 準備：單項挑選（2026-10-02 起）

- 分支 `woowtech/windows-v1`（Windows 規劃的 Phase 0，第 31 節）。這個 clone 沒有上游 remote，上游 commit 也不在本機，所以照 PR 的 diff 套用，commit 訊息註明上游 PR、merge commit 和作者。

| 上游                                             | 內容                                                                                                                                                                                                                                                     |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #5636（`87818812a`，paseo-bot）                  | 沒有本機 daemon 時，桌面版的狀態輪詢在主程序直接回「已停止」，不再每秒啟動一次 CLI（Windows 上游標一直轉圈，#4805）。測試對 `daemon-control` 的 mock 改成保留原本的匯出，跟上游一樣                                                                      |
| #5560（未合併就關閉，head `fb2d13a86`，wonfeel） | cmd.exe 逐行解析命令列，含換行的參數會被截斷：`gh api graphql` 的查詢在 Windows 全壞，PR 狀態一直重試。有換行的參數改成不經 shell 直接執行，GraphQL 查詢也先把換行換成空白。上游的新貢獻規則預設關閉社群 PR，所以由我們維護                              |
| #5845（上游 issue，還沒修）                      | Claude Code 的 Notification hook 把原因放在 `notification_type`，原本只看 `matcher`／`reason`，「需要你的注意」永遠不會觸發（Mac 也一樣）。改成也認 `notification_type` 的 `idle_prompt`、`permission_prompt`（`terminal/agent-hooks/claude/claude.ts`） |
| #1987（`cf4509631`，boudra）                     | Windows 的檔案連結提示改成顯示相對於工作區的路徑（原本是完整的 `C:\…` 路徑），開檔時也用同一套路徑判斷。上游已合併，diff 原樣套用                                                                                                                        |
| #3891（未合併，head `16dc251d2`，kueronya）      | Windows 的 Git 狀態用 `C:\repo`、工作區用 `C:/repo`，兩個快取鍵對不上，標題列停在舊的「Push」（上游 #4028）。daemon 推來和抓回來的狀態都先統一路徑格式。`checkout-status-cache.ts` 在 fork 裡多了上游後來的分支切換處理，所以手動移植                    |
| #5198 的 Windows 片段（`c906c2f4a`，boudra）     | 新版 OpenCode 的 npm 套件把 `opencode.exe` 放在平台套件 `opencode-windows-<arch>`，原本只找舊的 `opencode-ai/bin/opencode.exe`，找不到就退回 `opencode.cmd`。只搬 `resolveOpenCodeBinary` 這一段；整個 PR（OpenCode v2）不搬                             |

## Mac 開發環境

`woowtech/scripts/mac/` 是在 M2、8GB RAM 的 Mac 上建置和測試用的腳本。路徑是寫死的：repo 在 `~/projects/woowtech-smart`，腳本透過 `~/.local/share/woowtech-smart/` 的 symlink 呼叫，log 和截圖也存在那裡。

```bash
mkdir -p ~/.local/share/woowtech-smart
ln -sf ~/projects/woowtech-smart/woowtech/scripts/mac/*.sh ~/.local/share/woowtech-smart/
```

| 腳本                                     | 用途                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `env.sh`                                 | 用 source 載入：把 Node 22（Homebrew `node@22`）放到最前面，並載入 Android 工具鏈（`~/.local/share/woow-android-toolchain`） |
| `dev-daemon.sh`                          | 精簡版 dev daemon，監聽 `127.0.0.1:6768`，資料放在 `.dev/paseo-home`                                                         |
| `run-bg.sh <名稱> <指令…>`               | 在背景跑長時間工作，log 寫到 `~/.local/share/woowtech-smart/logs/`，最後一行是 `EXIT=`                                       |
| `build-android.sh [ABI] [gradlew 參數…]` | 建置 Android debug APK，預設只建 arm64-v8a。ABI 之後的參數原樣交給 gradlew；第一個參數是 `-` 開頭時，ABI 用預設              |
| `android-test-up.sh`                     | 依序啟動 daemon、模擬器、Metro，然後安裝並開啟 App                                                                           |
| `adb-shot.sh <名稱>`                     | 擷取模擬器畫面，存到 `~/.local/share/woowtech-smart/shots/`                                                                  |

注意事項：

- 這台 Mac 記憶體只有 8GB。跑重的建置之前，先確認沒有其他 `xcodebuild` 或 Gradle 在跑：`pgrep -x xcodebuild`。
- 在本機建 iOS 或 Android 之前，先跑 `npm run build:terminal-webview --workspace=@getpaseo/app`，有變動就 commit。手機的終端機跑的是 repo 裡預先建好的 `packages/app/src/terminal/webview/terminal-emulator-webview-html.ts`，上游只在 EAS 的 `eas-build-post-install` 重建它；本機的 prebuild、`xcodebuild` 和 `build-android.sh` 都不會重建，`src/terminal/` 的改動就不會進手機。
- Android 建置需要 JDK 17（Homebrew `openjdk@17`）。少了它，Gradle 會改從 GitHub 下載 JDK，而且會卡住但不報錯。
- 內部磁碟不夠時，把 Gradle home 放到外接碟 WOOW-BUILD。冷建置光 transforms 就要約 3.7 GB，2026-09-25 驗收時就這樣把內部磁碟寫滿，建置中途停掉。`env.sh` 固定把 `GRADLE_USER_HOME` 指到內部磁碟的共用 gradle-home，所以要用 `WOOW_GRADLE_USER_HOME` 覆寫：

  ```bash
  G=/Volumes/WOOW-BUILD/woowtech-smart/gradle-home
  # 第一次：複製 Gradle 本體（約 146 MB），免得 gradlew 重新下載。
  # 版本看 packages/app/android/gradle/wrapper/gradle-wrapper.properties，目前是 8.14.3。
  mkdir -p "$G/wrapper/dists"
  ditto ~/.local/share/woow-android-toolchain/gradle-home/wrapper/dists/gradle-8.14.3-bin "$G/wrapper/dists/gradle-8.14.3-bin"
  # 先看解析出來的設定，不會建置
  WOOW_DRY_RUN=1 WOOW_GRADLE_USER_HOME="$G" ~/.local/share/woowtech-smart/build-android.sh
  # 建置
  WOOW_GRADLE_USER_HOME="$G" ~/.local/share/woowtech-smart/run-bg.sh android-build ~/.local/share/woowtech-smart/build-android.sh
  ```

  - 已經下載過的相依套件，直接從共用 gradle-home 的 `caches` 讀取（腳本會自動設 `GRADLE_RO_DEP_CACHE`），不會重新下載。Gradle 讀這個快取時不上鎖，所以這時不要再用共用 gradle-home 跑其他 Gradle 建置。如果自己設了 `GRADLE_RO_DEP_CACHE`，就用你設的。
  - 外接碟沒掛載（`/Volumes/WOOW-BUILD/woowtech-smart` 不存在）或給的是相對路徑時，腳本會在啟動 Gradle 之前停下。
  - WOOW-BUILD 至少要留 5 GB。
  - `WOOW_DRY_RUN=1` 只印出 ABI、`JAVA_HOME`、`GRADLE_USER_HOME`、`GRADLE_RO_DEP_CACHE`、工作目錄和 gradlew 指令，不建置，也不建立資料夾。
  - 不設 `WOOW_GRADLE_USER_HOME` 時，行為跟以前一樣。

- 改了 `build-android.sh` 之後，跑 `node --test woowtech/scripts/mac/build-android.test.mjs`。它用假的 HOME 和只記錄參數的假 gradlew，不會真的建置；沒有 Homebrew 的 JDK 17 時會略過。
- Android 模擬器映像放在外接碟 WOOW-BUILD 上，沒接的話模擬器開不起來。
- 如果有實體 Android 手機透過無線偵錯配對，adb 一律鎖定 `ANDROID_SERIAL=emulator-*`，腳本已經處理好了。
- 用瀏覽器看網頁版 App：`run-bg.sh web-app bash -c 'cd packages/app && npx expo start --web --port 8081'`。不要設 `CI=1`，那會關掉檔案監看，改了程式也看不到。第一次打包在這台 Mac 上要好幾分鐘。
- commit 時 lefthook 會對所有 workspace 跑 typecheck。desktop 和 cli 依賴 server 的 dist 型別，所以 clone 下來後要先跑一次 `npm run build:server`。

## 驗證紀錄

- Windows 簽章演練和 Intel Mac 原生啟動測試（2026-11-06，GitHub 雲端；owner 同意這一次；公開 repo 免費、不用金鑰、不碰公司的憑證、不發佈；暫時分支和 workflow 測完已刪、已停用；腳本和報告在 `~/.local/share/woowtech-smart/plans/release-0.10.0-20261105/rehearsal/`）。Windows（`windows-latest`，Server 2025）：當場建一張拋棄式的自簽程式碼簽章憑證（只在那台機器上信任），用**真的** `woowtech-sign-windows.js` 簽（只把 jsign 的參數從 eSigner 換成本機金鑰庫，其餘一樣：簽哪些檔、已有簽章的保留、重試、時間戳伺服器），再走發行流程後面的每一步。第一次推上去在第一步就倒了：從 PowerShell 7 叫出的 Windows PowerShell 5.1 繼承了 7 的 `PSModulePath`，找不到憑證功能（我的腳本錯，修後重推一次）。結果：
  - 簽了 10 個檔案（安裝檔、App 執行檔、`dxcompiler.dll`、`ffmpeg.dll`、`vk_swiftshader.dll`、`vulkan-1.dll`、`elevate.exe`、`esbuild.exe`、兩個 `conpty*.node` 等，跟第 31 節寫的數目一樣）；另外 10 個本來就有微軟的簽章（8 個「Microsoft Corporation」、2 個「Microsoft Windows」）。20 個全部有效、有時間戳（SSL.com 的時間戳伺服器有答），安裝檔演算法 sha256RSA，解除安裝程式也簽了。
  - **找到並修好一個會讓第一次正式發行失敗的錯**：`woowtech-windows-signatures.ps1 -RequireSigned` 只認「Microsoft Corporation」，Electron 的 `d3dcompiler_47.dll` 和 `dxil.dll` 是「Microsoft Windows」簽的，所以發行流程的簽章檢查會在簽完之後失敗——簽章本身沒問題，但每失敗一次就白用約 10 次簽章額度。現在兩個名字都認，守門 `windows-desktop.test.mjs`（改前紅、改後綠）。
  - 檢查會失敗（不是空轉）：換成別的發行者名稱被拒；一個位元組被改過的 `ffmpeg.dll` 被拒（`HashMismatch`）。
  - electron-updater 自己的簽署者檢查（App 檢查更新時用的那個，`WIN_PUBLISHER_DN` 的用途）：完整 DN（`CN="…", O="…", C=TW`）接受、只寫 CN 接受（會警告「請補完整 DN」）、別的 CN 拒絕、國別不同拒絕。公司真正的 DN 含逗號（`CN="WOOW TECH CO., LTD.", O="WOOW TECH CO., LTD.", C=TW`），另外在本機用同一個解析器（`builder-util-runtime` 的 `parseDn`）試過：Windows 印出的兩種 Subject 寫法（值加引號、逗號用反斜線跳脫）都接受。
  - 簽好章的安裝檔：靜默安裝到固定資料夾、App 和內附 CLI 能啟動、解除安裝清乾淨（App、「安裝 CLI」寫的 `.cmd`、`woowtech-smart:` 協定、更新快取、通知設定、「應用程式與功能」那一筆）；使用者資料和 PATH 裡的 `.local\bin` 照設計保留。`app-update.yml` 的 `publisherName` 是建置時帶入的 DN。
  - 「安裝 CLI」（用 App 自己的指令：透過 DevTools 埠從 App 的頁面呼叫 `install_cli`，等於設定頁的按鈕）：狀態從未安裝變已安裝，寫出 `%USERPROFILE%\.local\bin\woowtech-smart.cmd`（有標記行），使用者 PATH 是 `REG_EXPAND_SZ`、尾端多了 `%USERPROFILE%\.local\bin`，新開的終端機（PATH 從登錄重讀）打 `woowtech-smart --version` 得到 0.10.0。
  - `Setup.exe /S /D=<資料夾>`：資料夾含中文加空格、含 `&` 兩種都裝到指定位置、沒有裝到預設位置，App、CLI、daemon 都能跑，解除安裝乾淨。
  - 沒涵蓋：真的 eSigner（SSL.com 的認證、OTP、額度）、Smart App Control（機器上關著）、SmartScreen 的信譽、用拋棄式憑證做一次真的更新下載（只測了簽署者比對那一段）。「應用程式與功能」的 `InstallLocation` 是空的（NSIS 沒寫，只影響顯示）。
  - Intel Mac（`macos-15-intel`：Intel Core i7-8700B、macOS 15.7.9、不是轉譯）：未簽章的 x64 App 原生建置，打包後啟動測試通過（daemon 冷啟動、畫面和 preload、內附 CLI、終端機）；主執行檔 x86_64、沒有別的架構的 Mach-O、兩個 esbuild 都是 x86_64；建置加測試約 14 分鐘。這補上了「x64 沒在 Intel 上跑過」（M2 的 Rosetta 跑不完 60 秒的啟動測試）。沒涵蓋：簽章、公證和 Gatekeeper（這次沒簽）。

- 「連到這台電腦」等瀏覽器詢問的真瀏覽器實測（2026-11-06，這台 Mac，Chrome 156，全在本機、不對外）。工具是 `~/.local/share/woowtech-smart/plans/release-0.10.0-20261105/connect-wait-e2e/connect-wait-e2e.mjs`：在 127.0.0.1:6770 放一個每條新連線先擋住一段時間才轉給後面的 TCP 代理（瀏覽器的詢問視窗對頁面做的就是這件事），後面接一個真的 daemon（設定都用預設，所以預設的跨來源白名單也一起驗了）；用 Playwright 把 `https://smart.woowtech.io` 的請求餵成本機的網頁匯出（連 `_headers` 的回應標頭），頁面以為自己在公開站，才會出現按鈕。網頁匯出來自 `jobs/web-dryrun-1105.sh`（部署腳本的 dry-run，`check-export` 通過：40 個檔、118 個來源＝基準檔、5 個 script URL、sinks 不變，兩次都一樣）。結果：
  - 對照（0.9.0 的網頁版，擋 12 秒）：6.7 秒放棄，顯示「No daemon found on this computer」，沒有「按允許」的提示、沒存主機。重現了 11/02 在 Firefox 看到的回報。
  - 補洞前（`4be423ae2`：探測等 30 秒、客戶端仍是自己的 15 秒）：擋 12 秒的過關；擋不完的在 **15.65 秒**就放棄，不是 30 秒。單元測試看不到這個（它們把 `connectToDaemon` 換成假的），這是 `fca387cfa` 的理由。
  - 補洞後（`fca387cfa`）：擋 12 秒：3.18 秒按鈕改成「Choose Allow in your browser's prompt…」、6 秒後沒有失敗訊息、12.19 秒存好主機；一直擋住：**30.61 秒**才放棄，toast 多了「If you chose Allow just now, press the button again.」、沒存；沒有 daemon：0.74 秒就失敗、顯示「No daemon found…」；繁中、擋 5 秒：3.31 秒按鈕改成「請在瀏覽器的詢問視窗按「允許」…」、5.37 秒存好。截圖在同資料夾 `results/shots-*`。
  - 測的方法跟真實的差別：用 `local-network-access` 權限預先允許加上代理拖延，來模擬「詢問視窗開著、使用者還沒回答」；沒有跳出 Chrome 真的詢問視窗，也沒測 Firefox、Safari 和手機瀏覽器。

- Windows 版在 GitHub 雲端機器補測（2026-11-05；owner 對每一輪都先同意，公開 repo 免費，不簽章、不發佈、不用金鑰；暫時分支與 workflow 測完已刪、已停用）。原因：Mac 上的 Parallels Windows 11 虛擬機試用 11/02 到期，喚醒被拒。四輪（第一輪只建安裝檔，後三輪檢查），兩台機器：`windows-11-arm`（Windows 11 Enterprise 10.0.26200，ARM64，有互動 session 和 explorer，Smart App Control 關，x64 的 App 靠轉譯跑）和 `windows-latest`（Server 2025 x64）。腳本、workflow 和各輪報告在 `~/.local/share/woowtech-smart/plans/windows-cloud-checks-20261105/`。
  - 安裝與啟動：未簽章的 x64 安裝檔靜默安裝 29–31 秒、不跳 UAC；exe 和安裝檔的 CompanyName、版權都是 WOOW TECH CO., LTD.；開始功能表捷徑、系統匣（`[tray] created: true`）、通知元件（`presenter supported: true`）、`woowtech-smart:` 協定（第一次啟動後登錄）都在；主視窗和內建 daemon 約 8 秒內起來。Server 上靜默安裝加靜默解除安裝成功（解除安裝程式沒壞）。官方的打包後啟動測試（`PASEO_DESKTOP_SMOKE=1`）在原生 x64 Windows 上三次都通過。**抓到並修好**：「應用程式與功能」的說明、關於、更新連結原本是 `https://paseo.sh`（`b9e6a880f`，現在是 `https://aiot.woowtech.io/`）。
  - 備用埠（G12）：另一支程式佔住 6770 時，App 選了 16770 並寫 log，**daemon 卻仍去搶 6770 而死掉**（managed 啟動刪掉 `PASEO_LISTEN`，見第 31 節的更正）。修好（`298746ef7`）後兩台都確認：daemon 在 16770 起來、`daemon status` 顯示 `listen: 127.0.0.1:16770`（`configuredListen` 仍是 6770）、CLI 跟得過去。Windows 的保留埠（`netsh int ipv4 add excludedportrange`）在這種管理員 session 擋不住綁定，所以 EACCES 那條路沒有實機證據。
  - agent 偵測（G14、G29、WT-1、WT-3）：Claude 的原生安裝程式裝到 `%USERPROFILE%\.local\bin\claude.exe`，**不會**加進 PATH（它自己說），daemon 靠備援位置找到（診斷：Resolved path `…\.local\bin\claude.exe`、Version `2.1.318 (Claude Code)`、Status Ready、Auth 要登入）。codex、copilot、opencode 用 npm 裝到 `%APPDATA%\npm`（Node 安裝程式會加進使用者 PATH），**App 開著之後才裝、才加 PATH**：daemon 重讀登錄 PATH（log `[woowtech] PATH refreshed from registry { added: [...\npm] }`），診斷找到 `…\npm\codex.CMD`（`codex-cli 0.166.0`，Ready）、`copilot.CMD`（1.0.105，Authentication required）、`opencode.CMD`（1.19.5，Ready）；新開的終端機（預設 PowerShell）`where.exe` 也找得到。裝在不在 PATH 的資料夾的 pi 找不到（對照組）。`omp` 的 npm 套件需要 Bun 才能跑。**Copilot、OpenCode、Pi、omp 沒有需要加的 Windows 備援位置**（只有 Claude 的原生安裝程式不加 PATH）。注意 `woowtech-smart provider ls` 讀的是快取的快照，裝完工具後仍可能顯示 unavailable，要看即時結果用 `provider diagnostic <名稱>`（設定頁的重新整理對應 `refresh_providers_snapshot`，CLI 沒有）。
  - 中文帳號（WI-7）：建一個名稱 5 個中文字的本機使用者，用排程工作以他的身分跑（`Start-Process -Credential` 不會載入該使用者的環境，不能用）：USERPROFILE 是 `C:\Users\測試使用者`，安裝、`woowtech-smart --version`（主控台字碼頁 437、950 都行）、daemon 啟動／狀態／停止都正常，daemon 的家在 `C:\Users\測試使用者\.woowtech-smart`。
  - 路徑含中文、空格、`&`、`%`（WT-4）：`terminal create --cwd "…\專案 & test %x%"`，從 PowerShell 和從 cmd.exe（批次檔最後一行，不加 `call`——`call` 會把 `%x%` 再展開一次）啟動 CLI 都成功，中文帳號下也成功，終端機裡的提示字元和 `echo` 正常。截取畫面時寬字元後面會多一個空格（`專 案`），這是終端機畫面的格式，不是路徑壞了。
  - Windows 上的單元測試：`daemon-manager.test.ts`、`woowtech-listen-fallback.test.ts` 在原生 x64 Windows 上 15／15 過。
  - 沒涵蓋：Smart App Control 和 SmartScreen 的畫面、真人點通知後前景視窗落在哪（WD-14）、手機推播、設定頁的「安裝 CLI」按鈕、簽章版、Windows 11 實機（雲端機器是 VM，ARM64 靠轉譯跑 x64）、繁中的 Windows（兩台的系統語言都是 en-US，繁中主控台字碼頁 950 只用 `chcp 950` 模擬過）。

- 0.9.0 實機：桌面瀏覽器（2026-11-02）。owner：「1/2/3都去做，並且2/3都想辦法自己去操作」。這台 Apple 晶片的 Mac 從公開的發佈頁下載 arm64 dmg（sha256 跟建置的相同），裝進 /Applications：codesign、stapler、`syspolicy_check distribution` 都過，打開後 daemon 0.9.0 在 6770，新安裝的設定只放行 `https://smart.woowtech.io`、relay 開、Hub 沒設、`app.baseUrl` 是網頁版；桌面版內建的 `woowtech-smart daemon pair` 給新格式連結。
  - Chrome 156（每次全新的設定檔，CDP 操作頁面，Chrome 自己的權限詢問用 accessibility 對那一個 pid 讀和按）：第一次打開沒有詢問、沒有本機請求；按「連到這台電腦」後 0.7 秒跳出「smart.woowtech.io 要求存取這部裝置上的其他應用程式和服務」（封鎖／允許）；3.9 秒按允許，`ws://localhost:6770/ws` 立刻連上並存成主機；按封鎖則顯示「這台電腦上找不到 daemon」、沒有本機連線，再按不會再問。確認畫面：0.3 秒的真實點擊被忽略；切到另一個分頁再回來，0.1 秒內「連線」又是 disabled、點了沒用，1.4 秒後才能按，經中繼配對成功。`hosted-web-smoke.mjs` 用桌面版的連結和 `--direct 127.0.0.1:6770` S1–S10 全過。
  - Safari 26.4（safaridriver，自動化視窗）：從網頁版連 `ws://localhost:6770` 和 `http://localhost:6770` 都被擋（混合內容）；「連到這台電腦」顯示「這台電腦上找不到 daemon」；貼上配對連結，確認畫面 0.25 秒的點擊被忽略，之後經中繼配對成功（桌面版的 daemon 收到 relay 的連線）。
  - 測法的坑：用 Playwright 附加的頁面永遠看起來在前景（focus emulation），切分頁不會 hidden、收不到 blur，「換分頁要重新等 1 秒」只能用原生 CDP 加點分頁列測；System Events 會把第二個 Chrome 和使用者自己的 Chrome 搞混（給測試 Chrome 的 pid 卻回傳使用者的視窗），要用 `AXUIElementCreateApplication(pid)`；Safari 的按鈕要用 WebDriver 的 pointer 動作按（`element/click` 對 react-native-web 的按鈕沒反應），還沒武裝的「連線」對 WebDriver 是 not interactable，要用畫面座標按。測試時有人在用這台 Mac、按到了測試視窗：每一步前後讀 HIDIdleTime，期間有輸入就重跑。
  - 收尾：結束桌面版，配對金鑰改名成 `.revoked-…`（測試用的連結全部失效），刪掉連結檔和下載的 dmg。macOS 點連結開瀏覽器、iOS、原生確認畫面還沒測（「接下來」那一條）。
  - Android（同一天，POCO C85、Android 15、HyperOS 2.0、繁中；USB 偵錯，adb 用 Google 的 platform-tools）。桌面版重開、產生新金鑰。https 連結在手機上預設由 Chrome 開（`resolve-activity`），所以相機掃新 QR Code 會進網頁版；`woowtech-smart:` 有正式版和舊 debug 版兩個 App 能開，掃舊 QR Code 會先跳選擇 App。
    - Chrome 156（CDP 經 adb forward 讀頁面，點擊都是真的觸控 `input tap`）：網頁版沒有「連到這台電腦」、沒有權限詢問；VIEW intent 開配對連結（等於相機掃完開啟）2.7 秒後出現確認畫面，同時沒有權限詢問、hash 已清；0.6 秒的觸控被忽略，1.5 秒後的觸控經中繼配對成功（daemon 收到 relay 連線）。手機確認畫面的金鑰指紋和桌面版「設定 → 配對裝置」顯示的相同（桌面版用 AXManualAccessibility 讀）。
    - 商店的 App 0.8.1（`io.woowtech.smart`；手機 App 還沒有 0.9.0）：「貼上配對連結」貼新格式的 https 連結，直接配對（0.8.1 沒有確認畫面），daemon 收到 appVersion 0.8.1 的 relay 連線並登記推播；移除主機後用 VIEW intent 開舊格式 `woowtech-smart:///#offer=`，App 也直接配對。0.8.1 的掃描和貼上用同一段解析（只看 `#offer=`），所以 App 內掃新 QR Code 也會成功（相機那一步沒測）。`adb shell input text` 打長字串會掉最後幾個字，要讀回欄位核對、補打。
    - 收尾：App 和手機 Chrome 裡的測試主機都移除（App 移除主機時也取消了推播，push-tokens 0 筆），只關自己開的分頁；金鑰再改名一次。手機的原生確認畫面要等手機 App 有 0.9.0 才能測。
  - 桌面版和網頁版補測（同一天晚上）：
    - 0.8.1 自動更新到 0.9.0：把 /Applications 的桌面版換成公開頁的 0.8.1（sha512 跟 0.8.1 的 latest-mac.yml 相同），打開後 1 分鐘內 `[auto-updater] update available 0.9.0`、21 秒後 `update downloaded`，畫面出現「有可用更新、v0.9.0 已準備好安裝」；「更新內容」顯示發佈 repo CHANGELOG 的 0.9.0（2026 年 11 月 2 日，七段都在）和 0.8.1；按「安裝並重啟」16 秒後 App 換成 0.9.0 重新打開，codesign、Gatekeeper（Notarized Developer ID）都過，daemon 0.9.0。G1 憑證簽的 0.8.1 接受 G2 憑證簽的 0.9.0。
    - Lane B (a)，Chrome 156 全新設定檔：「連到這台電腦」加入的主機只有 directTcp；主機在線上時在 App 裡貼上（設定 →「新增主機」→「貼上配對連結」）：daemon 自己的連結會問（「這個連結會改變你連到這台主機的方式…」，有「連線」，取消後已存的連線不變）；換過金鑰的連結被擋成「這台主機的金鑰變了」；結束桌面版後再貼，被擋成「無法核對這個連結的金鑰」。從網址列冷啟動開連結時兩種都被擋成「無法核對」——就是上面寫的「冷啟動的連結可能在直連主機上線之前就走到這一步」。
    - 鍵盤（Chrome 用原生 CDP 送按鍵，Safari 用 safaridriver）：初始焦點在「取消」；武裝後 Tab 把焦點移到「連線」（`:focus-visible`），Enter 經中繼配對（Chrome、Safari 都過；Safari 不用 Option+Tab）；未滿 1 秒的 Tab 加 Enter 不會配對；焦點在「取消」時 Enter 關掉、不配對（Lane B (d)，兩個瀏覽器都過）。武裝後滑鼠在「連線」上按下、拖到外面放開（按壓取消，焦點由滑鼠給了「連線」，`:focus-visible` 是 false），再按 Enter 會配對——這是設計的行為，不是漏洞：React Native Web 從按鍵事件開始按壓，Enter 是一次有 press-in 的鍵盤按壓（`pressOf` 的 kind `keyboard`），武裝後只要有過一個新手勢（這裡是滑鼠移動）就算，跟焦點從哪裡來無關；`:focus-visible` 那條規則只管沒有 press-in 的啟用（程式送的 click、螢幕閱讀器）。對照組（焦點用程式放到「連線」上，`:focus-visible` false）：先移一下滑鼠再 Enter 會配對，什麼都不動直接 Enter 不會配對。一開始以為是取消的按壓沒清掉 `pressedIn`，對照組否定了：按 Enter 時會重新記一次 press-in。
    - macOS：`NSWorkspace.urlForApplication` 把 `https://smart.woowtech.io/#offer=…` 交給 Google Chrome（預設瀏覽器）、`woowtech-smart:///#offer=…` 交給桌面版；桌面版只登記 `woowtech-smart` scheme，沒有 associated-domains。實際 `open` 一個 smart.woowtech.io 的網址，前景變成 Chrome。
    - 收尾：桌面版結束、金鑰再改名（`.revoked-20261102-update`），刪掉連結檔、0.8.1 安裝檔和更新前的備份；/Applications 留著更新後的 0.9.0。

- Apporo 發版準備：把 main 的 0.9.0 合進 `woowtech/apporo-web-1030`（2026-10-31，owner 說「開始」發 Apporo 的桌面版和 CLI）。這次在 cluster1（Linux，沒有 repo 也沒有 `node_modules`）做，所以只跑不需安裝套件的守門，其餘留給 GitHub CI。
  - 合併 `origin/main`（`d5496f786`，0.9.0）：兩個衝突。`packages/desktop/scripts/after-pack.js` 兩邊各加一行 import，兩行都留；main 的 `prepareWoowtechNativeArch(…${EXECUTABLE_NAME}.app…)` 搭配品牌版的 `EXECUTABLE_NAME = appliedBrand().name`，Apporo 版會檢查 `Apporo smart.app`。
  - **章節撞號**：main 的第 29 節是「桌面版在 Apple 晶片 Mac 上建 Intel 版」，品牌層原本也編 29 ⇒ 品牌層改成**第 30 節**，指向它的 6 處一起改（`brand-match.ts`、`brand-layer.test.mjs` 的 §30，README 的第 162、289、321、1712 行）。`desktop-native-arch.test.mjs` 指的是 main 那一節，維持 29。
  - **合併抓到一個真的會變紅的地方**：main 新加的 `woowtech/desktop-native-arch.test.mjs` 斷言 `const EXECUTABLE_NAME = "woowtech smart";`，跟品牌層衝突。改成斷言它讀 `appliedBrand().name` 和 `brands/index.cjs`，fixture 的 `.app` 名稱也改成讀套用品牌（Apporo 版會變 `Apporo smart.app`）。改前 7／8，改後 **8／8**。
  - 其他檢查：版本根目錄和 11 個 workspace 都是 0.9.0；兩份品牌設定完好（`web.host`、`logo.style=mark`、Apporo `#4D4D4D`／`#FFFFFF`）；套用的品牌還是渥屋；改過的腳本 `bash -n`／`node --check` 都過；Apporo 基準檔是合法 JSON；回報服務守門 41／41。
  - **還沒做**：GitHub 完整 CI（要 owner 同意才跑，決定 18）、合進 main、桌面版的 Developer ID 簽章與公證（跟 woowtech 0.9.0 卡在同一件事：要 owner 先登入 developer.apple.com 建憑證）、上傳與公開、tag。版本號照決定 17 跟渥屋同為 0.9.0。
- 0.9.0：版本、GitHub CI、合進 main、網頁版重新部署（2026-10-30）。owner 對「版本號 0.9.0、實機驗收、合進 main、GitHub 完整測試」回「實機驗收之外的都去做」，CI 第一次沒過後回「好的再跑一次」，對「桌面版正式發佈、網頁版用同一個 commit 重新部署、發佈時打 tag」回「都同意」。實機驗收沒做，版本說明裡跟瀏覽器有關的句子維持「預期」。
  - 版本（`563401bf9`）：照 `6be6f0127`（0.8.1）的做法，根目錄改 0.9.0、`scripts/sync-workspace-versions.mjs`、`package-lock.json` 的根目錄和 11 個 workspace 項目（lockfile 裡第三方的 `@cspotcode/source-map-support`、`rou3` 也是 0.8.1，沒動）、手機授權清單的 6 列 `@getpaseo/*`。14 個檔、65 行增、65 行減，跟 0.8.1 那次相同；不寫 CHANGELOG 和 F-Droid 的更新說明，tag 等發佈時再打。守門 318／318，`npm ls --workspaces` 全是 0.9.0。
  - CI 第 53 次（run 41059859953，手動、沒勾 Playwright）：server-tests 6244 個測試只有 `bootstrap.smoke.test.ts` 的 Hub 註冊測試 30 秒逾時，原因和修正在第 28 節（`d5496f786`）。第 54 次（run 41075016088）12 個 job 全過，6 個照設計略過（2 個 Windows、4 個 Playwright）。
  - main：推之前確認 origin/main 還是 `acb733872`、分支還是 `d5496f786`、main 是祖先，`git push origin d5496f786:refs/heads/main`（不是 force），`acb733872..d5496f786`，多 37 個 commit。推 main 只觸發 `ci.yml`（第 55 次），其他 10 個 workflow 停用中，repo 沒有任何 secret。
  - 網頁版（第 27 節）：部署用的 worktree 切到 `d5496f786`，`WOOW_FRESH_INSTALL=1 WOOW_DRY_RUN=1` 先跑（`npm ci` 加建置，`check-export` 跟上一版相同：40 個檔、116 個來源、5 個 script URL、sinks 不變），再用 `WOOW_CONFIRM_SHA=d5496f786` 正式上傳：五個護欄檔跟線上的 `a494c76` 相同，沒有要核准的 diff；只上傳 2 個檔（37 個沿用），部署 `edfe6dea`，腳本在部署自己的網址和 smart.woowtech.io 都檢查過。`web-health.py --full --deployments` 14 過、0 警告、0 失敗（`verify-live.mjs` 38 個檔的 SHA-256 全對）。
  - 桌面版（2026-11-02）：owner 登入 developer.apple.com 並選了憑證申請檔，建出 Developer ID Application（G2，2027-12-02 到期，Apple 現在只給約 13 個月）。在 Apple 晶片的 Mac 上，從 `d5496f786` 的 `npm ci` 安裝建 arm64 和 x64（Intel 版照第 29 節放 x64 esbuild），帶回報網址，用 p12 簽章、App Store Connect 金鑰公證並 staple。兩個 App 都通過：codesign、Developer ID／團隊／時間戳記／hardened runtime、0.8.1 的 designated requirement（0.8.1 能自動更新到它）、spctl「Notarized Developer ID」、staple、版本、每個 Mach-O 的架構（@esbuild 只剩對的）、回報網址；加上隔離屬性的 dmg 複本，spctl 和 `syspolicy_check distribution` 也過；latest-mac.yml 四個檔的大小和 sha512 都對。先上傳成草稿，9 個檔跟 GitHub 算的 sha256 相符，owner 事先說「可以公開」，2026-11-02 12:44（台北）公開成最新版；發佈 repo 的 CHANGELOG.md 加了 0.9.0，原始碼 repo 打 annotated tag `v0.9.0` 指向 `d5496f786`（推 tag 沒有觸發 workflow）。公開後 `releases/latest/download/latest-mac.yml` 跟建置的一樣、9 個檔都下載得到，App 的 `parseChangelog` 讀得到線上 CHANGELOG 的 0.9.0。

- 隱私權政策加入網頁版（2026-10-30，Odoo `blog.post` 391；web-spec.md 6.8；文字在 plans 的 `privacy-391-web-draft.md`）：owner 看過要貼的文字後說「幫我貼」；照建議發佈 P1–P8（P3 的前提在下一條確認過），日期 2026-10-30。
  - 做法：Odoo 後台的文章表單沒有內文欄位，所以在 owner 已登入的瀏覽器分頁裡用 JSON-RPC（`/web/dataset/call_kw`）讀寫 `blog.post.content`。寫入前先讀：網站語言是 zh_TW（預設）和 en_US，兩個語言的內文相同（13,154 字），跟 10/27 的備份逐位元組相同；全文另存在 plans 的 `privacy-publish-20261030/`。寫入時先再確認一次 `write_date` 和內文的 SHA-256 都沒變，再依序寫 en_US、zh_TW。讀回時兩個語言都跟發佈檔逐字相同；發佈檔是 `make-privacy-html.py 2026-10-30 recommended keep` 產生的，SHA-256 `3a39d969…`。
  - 公開頁面（中文和 `/en/`）：抓下內容欄位、還原 Cloudflare 的信箱混淆後，跟發佈檔逐字相同。`smart.woowtech.io` 出現 6 次，待填記號 0，「跨來源請求／cross-origin request」2 次；生效日期與頁尾日期都是 2026-10-30；`cf-cache-status: DYNAMIC`。
  - 當時沒改：文章的小標題和 SEO 描述（`website_meta_description`）還是「手機與桌面 App」、舊頁 `/woowtech-smart/privacy(-en)`（O7）沒動。2026-11-05 owner 說「要去優化」，兩項都做了，見下面「接下來」的第 7 條。
  - 回復：把 `privacy-publish-20261030/content-before-*.html` 寫回兩個語言。

- 回報 Worker 重新部署，放行網頁版（2026-10-30，Worker `smart-reports-proxy`，來源 `3d288ed63`；做法照 `woowtech/ai-content-report-cloudrun/README.md` 的「只更新 Worker」；web-spec.md 6.7）：owner 在對話裡明確說「同意部署可以」。
  - 變更：跟 10/14 部署的 `6be6f0127` 比，Worker 和它的 wrangler 設定只差一行：`DEFAULT_ALLOWED_ORIGINS` 多了 `https://smart.woowtech.io`；其餘 43 行都是註解。
  - 部署前（17:29–17:43）：Cloudflare 用 `wrangler login --device` 登入另一個目錄 `wrangler-reports`（owner 在瀏覽器核准），`whoami` 的權限剛好是 `account:read`、`user:read`、`workers_scripts:write`、`workers_routes:write`、`zone:read` 加 `offline_access`。`deployments list`：線上是 10/14 的 `fd4262ff`（Secret Change，前一筆是 Upload `ce5f91fa`）。owner 重新登入 gcloud 後，`gcloud run services describe smart-reports` 回的網址（最新可用 revision `smart-reports-00001-8bw`）跟儀表板上的 `RELAY_ORIGIN`（Text）相同；部署時的 `--var` 用的是 gcloud 回的值。儀表板（唯讀）：`EDGE_KEY` 是 Secret，沒有 `ALLOWED_ORIGINS`，`IP_RATE_LIMITER`（namespace 4102）在；Logs、Traces、Issues 關，沒有匯出、沒有 Logpush、沒有 Tail Worker。`reports-worker-verify.py --expect old`（腳本在 plans 目錄，不進 repo）9／9 過；dry-run 5.52 KiB。
  - 部署（17:43:57–17:44:06）：`wrangler deploy --config … --var RELAY_ORIGIN:<gcloud 的網址>` 代碼 0，新版本 `3632b58e`，custom domain `reports.woowtech.io`；沒有出現「Could not apply service and environment tags」。
  - 部署後（17:44）：`reports-worker-verify.py --expect new --rate-limit` 11／11 過。V1 網頁版的預檢 204，CORS 標頭逐一跟 Worker 程式的固定值相等；V2 網頁版送 `{}` 得 400 `unsupported_schema` 並帶 CORS；V3 桌面版的預檢照舊；V4 不帶 Origin 得 400、沒有 ACAO；V5 五個相似來源都是 POST 403／OPTIONS 405／沒有 ACAO；V8 連送 40 次，不帶 Origin 的 5×400、15×429，網頁版來源的 4×400、16×429，網頁版收到的 429 也帶 CORS 和 `retry-after`。儀表板再看一次，設定跟部署前相同（Logs、Traces、Issues 關，沒有 Logpush、沒有 Tail Worker，限流在）。之後 `wrangler logout`：`whoami` 回 not authenticated，登入檔已刪。`web-health.py` 的回報 Worker 那一列變成「已放行網頁版」。
  - 所以隱私權政策網頁版那一段（「不轉給回報服務，也不保存」）的兩個前提都成立了：Observability 全關、限流看得到 429。
  - 紀錄在 `~/.local/share/woowtech-smart/plans/web-server-20261026/takeover-1027/`：`reports-worker-before-20261029.txt`（部署前兩次）、`reports-worker-deploy-20261030.log`、`reports-worker-after-20261030.txt`。

- 掛上 `smart.woowtech.io`（2026-10-29，部署仍是 `a494c76`，第 27 節；web-spec.md 6.4）：owner 在對話裡明確說「可以」。
  - 掛網域（11:34）：Workers & Pages → `woowtech-smart-web` → Custom domains → Set up a custom domain → `smart.woowtech.io` → Continue → 確認畫面只加一筆 `CNAME smart → woowtech-smart-web.pages.dev`（TTL Auto）→ Activate domain。用 owner 指定的 Chrome MCP 擴充功能（本機 12306 埠）在新視窗操作儀表板（Woowtech 帳戶是 owner 已登入的）；官方的 Claude in Chrome 當時沒連上。Audit log：11:34:29 建 DNS 記錄、11:34:30 新增 Pages 自訂網域、11:35:32 custom hostname 轉 active、11:36:59 系統向 CA 申請憑證；那之前的紀錄與這個專案無關。儀表板 11:37 顯示 Active、SSL enabled；憑證 `CN=smart.woowtech.io`，Google Trust Services 簽發，2026-10-29 至 2027-01-27。
  - `wrangler pages project list --json` 的 `Project Domains`：`woowtech-smart-web.pages.dev, smart.woowtech.io`。標記檔 `domain-attached` 11:39 建立：之後專案上少了這個網域，部署腳本會以代碼 4 停下。
  - 標頭（`curl --resolve`）：HTTP/2 200，CSP、HSTS、COOP、Permissions-Policy、Referrer-Policy、X-Frame-Options 都在，`cache-control: public, max-age=0, must-revalidate, no-transform`。Cloudflare 另外加了 `report-to` 和 `nel`（網路錯誤回報，`success_fraction` 是 0，只回報連不上的請求）：這兩個不是 `_headers` 的內容，Cloudflare 對代理的主機都會加。
  - `verify-live.mjs https://smart.woowtech.io <a494c7688b0d 的匯出>`（11:46，DNS 固定和不固定各一次）：`/` 和 `/settings/general` 都 200，38 個檔逐一比對，沒有失敗。另外用 curl（含瀏覽器的 `Accept`、`Sec-Fetch-*`、User-Agent）取兩個頁面：沒有 `challenge-platform`、`cdn-cgi`、`beacon.min.js`、Rocket Loader、Zaraz、email-protection、cloudflareinsights；`index.html` 的 sha256 跟 pages.dev 上的相同。**所以 O4 沒有出現。**
  - 儀表板檢查（唯讀）：woowtech.io 的 Workers Routes 共 8 筆，全是指定主機或路徑，沒有萬用路由會攔到 `smart.woowtech.io`；Rocket Loader 關；Zaraz 沒有設定任何工具；Web Analytics 只有 `woowtech.io` 一筆，Disabled；DNS 記錄搜尋 `smart`，只有那一筆 CNAME（Proxied）和兩筆不相干的 Tunnel。
  - 剛掛上的前十幾分鐘，這台 Mac 的解析器解析不到（`curl: (6) Could not resolve host`）：所在網路的路由器對這個名字回格式錯誤的封包，而 1.1.1.1 和 Tailscale 的解析器都正確回出 Cloudflare 的位址；11:46 自己恢復。這段期間的 `verify-live` 和 smoke 用預載檔把 `smart.woowtech.io` 固定到 Cloudflare 的位址（Node 的查詢，加 Playwright 啟動 Chrome 時的 `--host-resolver-rules`），TLS 照真實網域檢查；預載檔在 scratchpad，不進 repo。剛掛上網域後驗證不通，先分清是網站還是本機解析。
  - 入口 JS（`/_expo/static/js/web/index-786ace…js`）：200，`cache-control: public, max-age=31536000, immutable`，沒有 `no-transform`，22,493,370 bytes，SHA-256 跟本機匯出的相同。
  - 正式站 smoke（11:45–11:51，`hosted-web-smoke.mjs --base https://smart.woowtech.io --direct 127.0.0.1:6791 --report-mock`；daemon 用 `a494c76` 的 dist、暫存 home、relay 開、`PASEO_CORS_ORIGINS` 設成 `https://smart.woowtech.io`；經 `heavy.sh`）：第 1 輪加 `--grant-local-network`，S1–S10 全過（S1 沒有 CSP 違規、沒有未預期的主機、沒有本機請求；S2 經 relay 配對；S5 直連；S6 用模擬的接收端；S8 不探測本機；S9 沒有 service worker；S10 金鑰改變的連結被擋）。第 2 輪不加：只有 S5 失敗，是預期的（Chrome 的本機網路存取）；S2 經 relay 照樣過。跑完 daemon 已停、暫存 home 已刪、6791 已空。
  - 只靠預設白名單的一輪（12:37–12:40；daemon 起動時不設 `PASEO_CORS_ORIGINS`，其餘同上，只跑有本機網路授權的那輪）：S1–S10 全過，S5（直連）是 `asked: false`、`online: true`、`saved: true`。所以新 home 的預設值（`DEFAULT_PERSISTED_CONFIG` 的 `daemon.cors.allowedOrigins`，由 `cors-defaults.test.ts` 等測試固定）確實讓 `https://smart.woowtech.io` 連得進來。這一輪原本排在 11:51，因為這台 Mac 的內建碟剩不到 3 GB、`heavy.sh` 不放行而取消；空間回到 5 GB 以上並加了一道「跑的時候盯磁碟」的保險後重跑。
  - 啟用 pages.dev 轉址（11:52）：儀表板 Bulk Redirects → 規則「woowtech-smart-web pages.dev to smart.woowtech.io」→ Enable，約 5 秒後生效。curl：`https://woowtech-smart-web.pages.dev/` 回 301、`location: https://smart.woowtech.io/`；`/pair-scan?x=1` 回 301、`location: https://smart.woowtech.io/pair-scan?x=1`；`https://smart.woowtech.io/` 回 200；這次部署自己的網址 `https://526ccee4.woowtech-smart-web.pages.dev/` 回 200，沒被轉走（Include subdomains 關）。fragment：在 Chrome 開 `https://woowtech-smart-web.pages.dev/favicon.ico#keepme`，停在 `https://smart.woowtech.io/favicon.ico#keepme`（301 的 `location` 沒有 `#`，瀏覽器保留原本的）。`pages-dev-redirect.md` 寫的測法（開 `/#offer=test` 看網址列）已經不適用：網頁版處理完 `#offer=` 會把它從網址清掉，開過去停在 `/welcome`，分不出轉址有沒有保留。
  - 沒涵蓋：Safari、Firefox、手機、螢幕閱讀器；回報 Worker 還沒重新部署（S6 是模擬的）。

- 網頁版第一次部署到 Pages（2026-10-28，整合分支 `woowtech/web-1026` 的 `a494c7688`，第 19、27 節；web-spec.md 6.3）：
  - 基準檔：第一次 dry-run（`WOOW_DRY_RUN=1 WOOW_FRESH_INSTALL=1`，`npm ci` 和建置各約 20 分鐘）照預期以代碼 3 結束，因為基準檔是空的。用 `check-export.mjs <匯出> --write-baseline` 寫出基準檔，逐項看過（下面）後提交成 `a494c7688`，在整合頂端 `16dc61a70` 之上一個 commit；`woowtech/web-1026` 推上 origin，不是 main。sha 換了，所以重建一次，第二次 dry-run 代碼 0。
  - 逐項看過（第 27 節「基準檔」的要求）：
    - 匯出 40 個檔：`png` 28、`js` 5、`json` 2，`txt`、`ico`、`html`、`css` 各 1，加 `_headers`。入口 JS 22,493,370 bytes（21.45 MiB；Pages 單檔上限 25 MiB，腳本 23 MiB 起警告）。沒有 `.svg`、`.xml`、`.wasm`，`files` 是空的。
    - 來源 116 個，沒有 `ws://`、`wss://`。多半是程式庫和說明的連結（Google、Expo、Chromium、GitHub 的文件）。會被請求的只有 `https://reports.woowtech.io`（回報）和 `https://raw.githubusercontent.com`（更新紀錄）；`https://paseo.sh` 一處是外掛搬遷說明，在錯誤訊息的字串裡。
    - script 網址 5 個：jsQR 的 jsdelivr 網址（expo-camera 在 worker 裡載入，被 CSP 擋下，網頁版的掃描畫面本來就顯示不支援），其餘 4 個是 jquery、logo.js、xterm.js 的 GitHub 連結（註解和說明）。
    - `eval(` 2 處（uuid 只在 Node 用的備援、Metro 的拆包載入器）、`new Function(` 1 處（功能偵測，傳空字串）、`importScripts(` 2 處（blob worker）、`serviceWorker` 5 處（都在 expo-notifications 的網頁推播；`app.config.js` 沒設 `notification.serviceWorkerPath`，那段程式只會丟錯，不會註冊）。
    - 限制：基準檔只算字面的 `eval(`。程式庫裡有一處間接的 `(0,eval)(t)`，不在計數裡。
  - 第一次正式模式：用只會拒絕 `deploy` 的 wrangler 替身（腳本不進 repo）跑到護欄檔案那一關。線上沒有部署，五個護欄檔都算新的，印出 diff 後代碼 7，雜湊 `6b2128f5918e`；`pages deployment list` 當時是 `[]`。五個檔的行數：`deploy-web.sh` 792、`check-export.mjs` 520、`verify-live.mjs` 259、`_headers` 12、`export-baseline.json` 134。這些、標頭與 CSP、基準檔的意義、護欄只擋意外的限制，都給 owner 看過；owner 在 10/28 13:39 前後回「可以」。
  - 上傳（13:40）：`WOOW_ACK_GUARD_DIFF=6b2128f5918e WOOW_CONFIRM_SHA=a494c76 deploy-web.sh` 代碼 0。deployment `526ccee4`，Production，`a494c76`；上傳 39 個檔加 `_headers`，14.70 秒。`verify-live.mjs` 對部署自己的網址：`/` 和 `/settings/general` 都 200，38 個檔逐一比對，沒有失敗。另外用 curl 對 `woowtech-smart-web.pages.dev`：CSP、HSTS、COOP、Permissions-Policy、Referrer-Policy、X-Frame-Options 都在，HTML 帶 `no-transform`，入口 JS 是 immutable、大小相同，`/settings/general` 也是 200 並帶 CSP。
  - pages.dev 上的 smoke（13:45–13:53）：daemon 用 `a494c76` 建，暫存 home，relay 開啟，`127.0.0.1:6791`，`PASEO_CORS_ORIGINS` 設成 pages.dev 的來源；`hosted-web-smoke.mjs --direct 127.0.0.1:6791 --report-mock`。第 1 輪加 `--grant-local-network`：S1–S10 全過。第 2 輪不加：只有 S5（直連）失敗，是預期的；S2 經 relay 照樣過。跑完 daemon 已停、暫存 home 已刪、6791 已空。
  - Lane B 在瀏覽器裡的項目（2026-10-29，同一個 `a494c76`、同一個站，無頭 Chrome，真的滑鼠和鍵盤事件；程式送的 click 用 `dispatchEvent("click")`；腳本不進 repo）：
    - 金鑰核對對真的 daemon（主機先用直連加入，所以沒有存 relay 金鑰；頁面開著、主機在線時才送連結，跟貼上一樣）：自己的配對連結出確認畫面（問，有 Connect 和 Cancel），按 Connect 後這台主機多一條 relay 連線；同 serverId、別把金鑰 → `host-confirmation-key-changed`，沒有 Connect、只有「關閉」，已存的連線沒變；daemon 停掉後貼自己的連結 → `host-confirmation-key-unverified`，只能關閉，已存的連線沒變。
    - `:focus-visible` 規則：武裝後，Connect 沒有鍵盤焦點時，程式送的 click 被忽略（畫面還在、沒存主機）；按一次 Tab 到 Connect 後，程式送的 click 算數，Enter 也算。
    - Enter 按在取消上：初始焦點在 Cancel，武裝後按 Enter 取消、沒存主機。程式呼叫 `focus()` 把焦點給未武裝的 Connect：焦點立刻回到 Cancel，武裝後 Enter 取消、沒連線。雙擊停用的 Connect：焦點落在 sheet 本身，武裝後 Enter 什麼都不做，既不連線也不取消。第一次寫的測試預期這裡焦點會回到 Cancel，所以失敗；加了診斷才看出來，第 19 節那句已改成實況。
    - 無障礙樹（不等於螢幕閱讀器）：1 個 dialog，Connect 和 Cancel 各 1 個 button，未武裝時 Connect 是 disabled。
  - 沒跑的（`smart.woowtech.io`、Workers Routes 和 Audit log 之後在 2026-10-29 補上，見上一條）：S6 用真的回報接收端（Worker 還沒重新部署，預檢請求回 405、沒有 CORS 標頭）；螢幕閱讀器（VoiceOver、TalkBack）；Safari、Firefox；手機和 Mac 桌面版的實機；網頁版裡真的 agent 對話或終端機；有頭（headed）Chrome；部署通知信有沒有收到。

- 網頁版四條 lane 的整合（2026-10-27，分支 `woowtech/web-1026`，第 19、27、28 節；web-spec.md 7.2）：A、B、D、C 依序用 `git merge --no-ff` 合進從 `acb733872`（main）開出的分支。
  - 合併：merge commit 是 `111c4336a`（A，lane 的頂端 `0989fb808`）、`df60a98d3`（B，`80e4d0d3c`）、`120a89cfb`（D，`9cbc24b0a`）、`9f25ffd46`（C，`a33a2f5cf`）。四條 lane 一共改了 86 個檔，兩兩沒有重疊，沒有衝突；合併後每條 lane 的檔案都跟它的頂端逐檔相同，樹裡沒有衝突標記。整合時沒有推上 origin。
  - `npm run build:server`（Node 22.23.2）：合併 A 之後一次、全部合併之後一次，兩次 exit 0。
  - 改到的 vitest 檔，每個套件 `--maxWorkers=1`，沒有加 CI 的 `--testTimeout=60000`（整合的第一個視窗，這台的 load average 約 20，下面七項逾時都出在這個視窗）：
    - protocol：`brand-pairing.test.ts` 7/7 過。
    - server（15 個檔：`pairing-link`、`cors-defaults`、`woowtech-cors-origins`、`persisted-config`、`persisted-config-edit`、`config-relay`、`pairing-offer.relay`、`daemon-config-store`、`woowtech-offer-redaction`、`daemon-session`、`woowtech-hub-gate`、`woowtech-hub-gate-daemon`、`relationship-remote`、`relationship-controller`、`daemon-executions`）：262/263 過、1 失敗；失敗的一項是 `relationship-controller.test.ts` 的「a stale enrollment rejection cannot discard a fresh pending ceremony」（逾時 30 秒）。
    - server 的 `owned-subscriptions.e2e.test.ts` 整檔（CI 不跑 e2e 檔）：26/29 過、3 失敗；失敗的三項是「checkout diff reads are snapshots and identical observers release independently」「a modern connection and pure reads retain no client observation producers」「dictation failure belongs only to its requesting source and releases speech demand」，都卡在 `SubscriptionPeer.request` 的 `expect.poll`（預設 1000 ms）等不到回應。Hub 的那一項（「Hub bootstrap sends its server ID before the producer's synchronous snapshot」）過了。
    - CLI（`pair.app-link`、`pair.relay`、`pair`、`daemon-target.app-link`）：7/7 過。
    - App（22 個檔：Lane B 的全部測試檔、`pair-device-section.relay-off`、`woowtech-welcome-host-online`、`app-diagnostic-report`、`woowtech-offer-redaction`、`ai-content-report-logic`、`ai-content-report-client`，以及 `host-runtime.test.ts` 整檔 73 項）：278/281 過、3 失敗；失敗的三項都是 5 秒逾時：`woowtech-host-label.test.ts` 的「ignores unrelated server identity and empty hostname, then fills a later server_info once」、`woowtech-host-confirmation-sheet.test.tsx` 的「shows the host, its key fingerprint and the relay, and connects once armed」、`woowtech-probe-guard.test.ts` 的「adds a new direct host without asking, though window has no location」。
  - 逾時的七項單獨重跑（第二個視窗）：
    - `relationship-controller.test.ts` 單獨跑：46/46 過（那一項這次 7.9 秒過）。
    - 上面三個 App 測試檔單獨跑：38/38 過（那三項這次分別是 980、489、1211 ms）。
    - `owned-subscriptions.e2e.test.ts` 的三項單獨跑：1/29 過、2 失敗、26 沒選到。「checkout diff reads…」這次過了；另外兩項還是失敗，同樣等不到 `diagnostics.request` 的回應（診斷要逐一執行外部指令，這台忙的時候超過 1 秒）。第三個視窗把 `packages/server/src` 換成基底 `acb733872` 的（dist 和 node_modules 不變，跟 Lane A 的做法一樣，跑完用 `git checkout HEAD -- packages/server/src` 還原，`git status` 乾淨），同樣這兩項各跑兩次：兩次都是這兩項失敗，也卡在同樣的 `diagnostics.request`（測試檔的第 809、1164 行）。所以這兩項在基底上本來就會失敗，跟合併無關。
  - Hub 的另外兩個用 `HubRelationshipHarness` 的測試檔（第一個視窗沒跑；CI 單獨跑 `hub-cli-contract.test.ts`；Lane A 的 harness 改動讓它們的 home 開著 Hub 開關），在合併後的樹上：18/19 過、1 失敗（`hub-cli-contract` 1 項、`execution-session.websocket` 17 項過）；失敗的一項是 `execution-session.websocket.test.ts` 的「ordinary Hub requests survive daemon restart and restore an archived workspace」，撞到它自己設的 20 秒逾時。那個檔單獨重跑：17/18 過、1 失敗，還是那一項。只跑那一項，合併後的樹和基底各兩次、交錯著跑：合併後 19.6 秒過、21.9 秒逾時；基底 20.0 秒過、20.3 秒逾時。所以它在這台忙的時候本來就在 20 秒上下，跟合併無關。
  - 守門（跟 `ci.yml` 同一行）：`node --test --test-concurrency=1 --test-skip-pattern="^Traditional Chinese is regenerated from upstream's current Simplified Chinese$" woowtech/*.test.mjs` 是 309 項、309 過、0 失敗、0 跳過；`node --test --test-concurrency=1 woowtech/ai-content-report-cloudrun/*.test.mjs` 是 69 項、69 過、0 失敗、0 跳過。Lane C 合併前的兩項紅燈（`brand-web-app.ts` 不存在、回報 Worker 的 README 沒寫 wrangler 版本）都過了。`bash -n` 和 `/bin/bash -n woowtech/scripts/deploy-web.sh` 都過（這台兩個都是 bash 3.2.57，CI 的 bash 5 沒跑到）。
  - `npm run typecheck`（11 個 workspace）exit 0，沒有錯誤；`npm run format:check:files` 對 83 個符合 lefthook 格式 glob 的改動檔全部合格；`npm run lint` 對 78 個改動的 js、mjs、ts、tsx 檔是 0 個警告、0 個錯誤。86 個改動檔裡有 3 個不在這兩個 glob 裡（`deploy-web.sh`、`woowtech-smart-reports-deploy.sh`、`_headers`）。
  - 沒跑的：整套 vitest（照規則只跑改到的檔）；真的 `expo export`、wrangler、Cloudflare（不准）；`hosted-web-smoke.mjs` 本身（要 Chrome、真的匯出和 daemon，下一階段的本機 E2E 跑）；用打包好的 CLI 對真的 daemon 看 `hub status`、`hub connect` 的輸出；`provider-policy.real.e2e.test.ts`（要真的 provider）；加了 CI 的 `--testTimeout=60000` 的 App 測試；CI 上的 bash 5。
  - Lane A（HEAD `0989fb808`，daemon 的預設和 Hub 開關）：Hub 的六個測試檔在一個視窗裡 `--maxWorkers=1` 跑，117/117（314 秒；`woowtech-hub-gate` 23、`woowtech-hub-gate-daemon` 2、`daemon-session` 12、`relationship-remote` 22、`relationship-controller` 46、`daemon-executions` 12）；`hub-gate.test.mjs` 7/7，`pairing.test.mjs` 13/13；`hub-gate.test.mjs` 的 10 種單行突變都被抓到，檔案已還原。`owned-subscriptions.e2e.test.ts` 整檔 29 項過 27 項，失敗的兩項都等不到 `diagnostics.request` 的回應（`expect.poll` 預設 1000 ms），不是 Hub 的測試；基底 `acb733872` 同一個檔 28/29，失敗的是同一項「a modern connection and pure reads retain no client observation producers」。lefthook（format、lint、所有 workspace 的 typecheck）通過。server 的 typecheck 排除測試檔，`daemon-session.test.ts` 有 3 個上游留下的型別錯（139、153、477 行）沒有人看。
  - Lane B（HEAD `80e4d0d3c`，App 的配對確認）：11 個檔 228/228（`woowtech-host-confirmations` 33、`woowtech-pairing-confirmation` 7、`woowtech-pairing-link` 17、`woowtech-probe-guard` 8、`woowtech-localhost-probe-policy` 17、`woowtech-host-label` 11、`woowtech-confirm-arming` 26、`woowtech-host-confirmation-sheet` 19、`pair-scan.app-link` 8、`woowtech-copy` 9，加 `host-runtime.test.ts` 整檔 73）；App 的 typecheck exit 0；改到的 16 個檔 lint 0 個警告、0 個錯誤；守門 `pairing-confirmation.test.mjs` 8 項加 `pairing.test.mjs`（當時還是 9 項）共 17/17，守門第 5 項的 7 種突變 fixture 都因預期的理由失敗；lefthook 通過。
  - Lane D（HEAD `9cbc24b0a`，回報 Worker 和 D5）：`worker.test.mjs` 13/13；`woowtech/ai-content-report-cloudrun/*.test.mjs` 69/69（Node 22.23.2）；`ai-content-report-logic.test.ts` 加 `ai-content-report-client.test.ts` 6/6，兩個突變（改回 D5 之前的算式、用 `isWeb` 取代 `getIsElectron()`）都讓客戶端測試失敗；lefthook（format、lint、完整 typecheck）在 `3fe93a1e5`、`e5fd13660`、`9cbc24b0a` 通過。README 的 V5 迴圈和部署區塊在 bash 與 zsh 用替身 curl、npx、gcloud 跑過。
  - Lane C（HEAD `a33a2f5cf`）的紀錄在下面。它合併前的 2 項紅燈（`brand-web-app.ts` 還不存在、回報 Worker 的 README 沒有寫 wrangler 版本）在 Lane A、D 合併之後都過了（上面的守門 309/309）。

- 網頁版的部署工具（2026-10-27，分支 `woowtech/web-1026-c-hosting`，第 27 節；web-spec.md 的 Lane C，O12 的版本）：`deploy-web.sh`、`woowtech/web/` 的 `_headers`、`check-export.mjs`、`verify-live.mjs`、`hosted-web-smoke.mjs` 和空的 `export-baseline.json`，`deploy:web` 改成呼叫腳本。
  - `node --test --test-concurrency=1 woowtech/web-deploy.test.mjs`：37 項中 35 項過。沒過的 2 項是一致性檢查，等 Lane A 的 `brand-web-app.ts` 和 Lane D 的回報 Worker 改動合併（合併之後兩項都過了，見最上面整合的紀錄）：在 worktree 暫時放上兩者的最小版本時兩項都過，再分別拿掉 Worker 的網頁版來源、改回 jsonc 沒釘版本的 `npx wrangler`，各自失敗（之後都已還原）。`workflows.test.mjs` 18/18、`update-sources.test.mjs` 2/2。`bash -n` 和 `/bin/bash -n`（3.2.57）都過，假工具的正式上傳也用 `/bin/bash` 跑過。
  - 假工具的測試在這台用 `/opt/homebrew/opt/node@22/bin/node` 的 symlink（預設的 node 是 v24），沒有 skipped。跑的時候這台很忙（load average 20～34，node 一次要一秒多才啟動），整個檔要 4～10 分鐘，所以假工具都用 POSIX sh 寫；CI 上應該快得多（沒量）。
  - 測試寫的過程中抓到的：解析 Expo `serializeHtml.js` 的大括號計數被一行註解（沒閉合的 `${`）弄亂；第 27 節的切段從標題本身開始找下一個標題。都已修正，修正前那兩項是紅的。
  - 沒跑的：真的 `expo export`、真的 wrangler 和 Cloudflare、`hosted-web-smoke.mjs` 本身（要真的匯出和 daemon，整合者在本機 E2E 跑）。基準檔仍是空的，第一次真的 dry-run 後由整合者寫入。
  - 審查後的修正（2026-10-27，兩個 fix commit：`28997c4a8` 是腳本、`verify-live.mjs` 和第 27 節，第二個是 `check-export.mjs`、smoke 和基準檔的測試）。規格審查 5 項、資安審查 12 項、Lane B 資安審查要求的 1 項，能對照原始碼的都核過了（wrangler 4.149.0 的 `cli.js`：互動的判斷、登入的預設 scopes、`~/.wrangler` 優先於 `XDG_CONFIG_HOME`、yargs 對 `-` 開頭的值的解析、`--cwd`、`logout` 的行為、`deployment list` 的欄位），都成立，沒有不同意的。
  - `node --test --test-concurrency=1 woowtech/web-deploy.test.mjs woowtech/workflows.test.mjs woowtech/update-sources.test.mjs`：87 項中 85 項過（`web-deploy.test.mjs` 67 項、`workflows.test.mjs` 18 項、`update-sources.test.mjs` 2 項）。沒過的 2 項還是那兩個一致性檢查，原因也一樣：`packages/protocol/src/brand-web-app.ts is missing`（Lane A）、回報 Worker 的 README 沒有寫 wrangler 版本（Lane D），兩條 lane 合併後才會過（合併之後已經過了，見最上面整合的紀錄）。`bash -n` 和 `/bin/bash -n` 都過；這台的 `bash` 和 `/bin/bash` 都是 3.2.57，所以假工具的測試都是在 bash 3.2 上跑的。oxfmt、oxlint 對改到的檔案沒有問題；第一個 commit 的 pre-commit（format、lint、所有 workspace 的 typecheck）過了。
  - 突變檢查（在暫存的複本上，每次拿掉一條規則，跑對應的測試，測試要失敗）：`deploy-web.sh` 24 項（wrangler 的 stdin 不關、fetch 不加 `--prune`、`--commit-message` 拆成兩個參數、不擋 `-` 開頭的標題、上傳前不再查登入、建置後不查工作樹、不查 assume-unchanged 和 skip-worktree、不查祖先、不擋護欄檔案的 diff、不擋 `EXPO_PUBLIC_LOCAL_DAEMON`、重用匯出時不比清單、上傳 `<OUT>` 而不是複本、標記檔規則、代碼 8、回復提示沒有 Id、`--logout` 不驗證、`CF_API_BASE_URL` 沒拿掉、`NODE_OPTIONS` 傳給 wrangler、stage 沒清、建置前先刪舊的匯出、提示沒有逾時，加上環境、分支、`pages:write` 三項比較），`verify-live.mjs` 2 項（代碼 3、fallback 探測），`check-export.mjs` 和 smoke 12 項（`_worker.js`、`_redirects`、`functions/`、`.env` 的禁令，`on*` 屬性，JavaScript 的位置，檔案類型清單，計數往下，`ws://` 的來源，172.16/12，本機位址規則，`#offer=` 的遮蔽）。全部都被抓到；不改任何東西的對照照樣通過。第一輪有一項沒抓到：`_worker.js` 的禁令被新的 JavaScript 位置規則蓋住，兩者的訊息都含「must not be in the export」；測試改成各檔案檢查自己的理由之後才抓到。
  - 測試抓到的真問題：在終端機裡跑時，`git diff` 會啟動 pager 等一個按鍵，pager 還會清掉終端機裡等著的輸入，確認提示因此等不到答案（舊版的 `git diff --stat` 也一樣，從終端機跑正式上傳的人會卡在這裡）。腳本現在設 `GIT_PAGER=cat`。這是 pseudo-terminal 的測試（macOS 的 `script`）才碰得到的：`WOOW_TTY` 的檔案走不到 `[ -t 0 ]` 那條路。
  - 沒跑的：真的 wrangler、Cloudflare 和 `expo export`（不准）；`hosted-web-smoke.mjs` 本身（要 Chrome 和 daemon）；Linux 和 CI 上的執行（pseudo-terminal 那一項只在 macOS 跑，其他平台顯示 skipped；這台沒有 bash 5）。`check-export.mjs` 的檔案類型清單沒有對照 fork 真正的匯出，只對照過上游 0.10.3（`Paseo.app` 裡的匯出：`png`、`ico`、`css`、`json`、`txt`、`js`、`html`）。建置後的 `git status` 檢查會不會被建置步驟弄髒的檔案絆倒，要等第一次真的乾淨 dry-run 才知道。

- 桌面版的「關於」視窗和麥克風權限提示（2026-10-05，分支 `woowtech/desktop-about-cors-1005`，第 6 節）：每次突變只改一個地方，改完用 sha256 確認還原。
  - 守門 `desktop-about.test.mjs` 先紅（electron-builder 算出「Copyright © 2026 Mohamed Boudra」、`main.ts` 沒有呼叫）後綠 3/3。8 種突變都被抓到：yml 的版權拿掉或改年份、fork 檔的版權或 `credits` 改掉、`main.ts` 的呼叫拿掉、移到 `app.whenReady()` 之後、之後又設別的值、選單的「關於」改成自訂項目。
  - 守門 `desktop-permissions.test.mjs` 先紅後綠 1/1。10 種突變都被抓到：拿掉 `extendInfo`、英文改回 Electron 的、多一句沒有翻譯的相機說明、少一個 `extraResources`、對到 `zh-Hans.lproj`、繁中改成英文、簡中用 `$(PRODUCT_NAME)`、少分號、清空檔案、鍵拼錯。
  - 桌面版 `woowtech-about-panel.test.ts` 先紅（yml 沒有 `copyright`）後綠 2/2；`desktop-packaging`、AppUserModelID 的測試照樣全過。全部守門 `node --test woowtech/*.test.mjs` 189/189。
  - 沒有完整打包（`electron-builder --mac` 太重）。改用 electron-builder 26.8.1 自己的 `createMacApp` 和 extraResources 複製，在去掉 Electron Framework 的 Electron.app 副本上跑：Info.plist 的 `NSHumanReadableCopyright` 是 `© 2026 WOOW TECH CO., LTD.`，`NSMicrophoneUsageDescription` 是新的英文句子，Electron 其他的說明不變；`Contents/Resources/zh_TW.lproj`、`zh_CN.lproj` 各有 `InfoPlist.strings`，沒有多出別的中文語系資料夾。
  - 再用 CoreFoundation（`CFBundleCopyLocalizationsForPreferences`）查這個副本：zh-Hant-TW、zh-Hant-HK 選 `zh_TW`，zh-Hans-CN、zh-Hans-SG 選 `zh_CN`，讀到的都是我們的句子；英文沒有翻譯檔，用 Info.plist 的句子。`plutil -lint` 兩個檔都過。
  - 沒看到的：實際的「關於」視窗和權限提示，要在打包、簽章後的 App 上看（接下來）。
- 舊 home 的 CORS 白名單拿掉上游網頁版（2026-10-05，分支 `woowtech/desktop-about-cors-1005`，第 19 節）：`npm run build:server` 之後，`woowtech-cors-origins.test.ts` 先紅（4 個：解析、`PASEO_CORS_ORIGINS`、重新載入、實際起 daemon，上游網頁版拿到 CORS 標頭）後綠 6/6；`cors-defaults`、`pairing-link` 和 config 相關 6 檔照樣全過。守門 `pairing.test.mjs` 9/9，5 種突變都被抓到（第 19 節），每次只改一個地方，改完用 sha256 確認還原。
- 第一階段驗收：商標與第三方授權（2026-09-30，分支 `woowtech/logo-compliance-0930` 的 `33f2fa8ac`，第 22、24 節）：main `7aee17b77` 加上第一階段從 `8c19faee0` 起的 11 個 commit（建置 6 個 `85775f63b`～`272aabfa9`、審查後的修正 5 個 `223de0c69`～`a0d8eec29`）和合併 main 的 `33f2fa8ac`，共 12 個 commit，都有 Co-Authored-By。對 main 改 24 檔（+1926／−77，新增 8 檔，沒有刪檔）：App 的 `packages/app/src` 20 檔、`woowtech/` 4 檔（README、`vendor-marks.mjs` 和兩個守門）；沒有 e2e、server、桌面版的檔案，package.json 和 lock 沒有變更，`.github` 跟 main 相同。每一步的步驟紀錄和證據在 `~/.local/share/woowtech-smart/logs/logo-s1-*`（`logo-s1-<步驟>.md`），截圖在 `~/.local/share/woowtech-smart/shots/logo-s1-*`，CI 的 API 回應和 job log 在同一個 logs 目錄的 `logo-s1-ci-*`。
  - 為什麼：協調資料夾的逐家研究 `coord/reports/logo-usage-research.md`（不在 repo 裡，不是法律意見），和 owner 在 2026-09-30 的決定：06:5x 同意協調者的四項建議，07:0x 補充「同意前先用徽章，後面可以改版更新再優化，目前以可以先上架為目的」。所以分兩階段：第一階段只做上架前一定要有的，廠商標誌改回是第二階段。
  - 這一輪的內容（細節在第 24 節）：
    - 設定 App 區段「關於」後面的「商標與第三方授權」頁（英文 Trademarks and third-party notices，`/settings/notices`）：商標聲明；顯示自己標誌的 13 家 Agent、4 個 Git 平台、24 個檔案類型標誌的所有者，各家要求的署名、授權和來源照原文；MIT 條文。
    - GitLab 的 forge 標誌改成文字徽章 Gl，不用 GitLab 的橘色，tanuki 的路徑資料不再出貨。
    - GitHub、Codeberg 的標誌不管呼叫端傳什麼顏色，淺色主題畫純黑、深色主題畫純白。PR 動作遇到這兩家改畫通用的 PR 圖示，新增專案的「從 GitHub 複製專案」和 GitHub 儲存庫列改用通用的 `FolderGit2`（都是審查後的修正）。
    - 檔案總管 12 種檔案類型改畫通用檔案圖示：owner 決定的 go、swift、terraform、hcl、vue、sass、dart、elixir，加上審查依所有者原文換掉的 astro、gradle、graphql、lua；表裡留 42 個。
    - 上架規則：商店截圖、宣傳圖、官網和其他行銷素材不出現第三方的標誌。
    - 守門 `woowtech/third-party-notices.test.mjs`（11 項）照資料檢查授權頁跟 App 畫的標誌一致；第 22 節的 `claude-badge.test.mjs` 白名單跟著改。
  - 審查與修正：
    - 三份獨立審查（`272aabfa9`，測試、合規、介面三個角度，`logo-s1-review-*.md`）共 4 個 blocker。合規 3 個：新增專案用 lucide 的 GitHub 線條圖示（灰色）；Astro、Gradle、GraphQL、Lua 依所有者原文要事先許可或不准改色，卻還保留；PR 動作停用或無法使用時，GitHub、Codeberg 的標誌跟著變成 0.5／0.6／0.72 的半透明灰。介面 1 個：繁中頁有 fork 自己寫的英文（「Public domain」「redrawn in a single color」）。測試 0 個。
    - 修正（`logo-s1-fix.md`，每個都先寫測試、看它失敗再改）：`223de0c69`（新增專案改用 `FolderGit2`，守門第 3 項改成不准任何 lucide 品牌圖示）、`22e227a00`（PR 動作的通用圖示）、`07f62a056`（換掉 Astro、Gradle、GraphQL、Lua）、`74e007f88`（繁中頁的「公眾領域」「修改：重新繪製成單色」）、`a0d8eec29`（README）。
    - 複查（`logo-s1-recheck.md`，`a0d8eec29`）：4 個 blocker 都已修正，沒有新的 blocker。守門 172/172；App 9 檔 69/69；typecheck app、lint、format 檢查通過；舊實作配新測試有 7 個失敗，forge 標誌的測試檔載入失敗；三種變異共 5 個失敗。
    - 合進 main 前的審查（`logo-s1-final-review.md`，兩輪）blocker 0，守門（`logo-s1-gate.md`）go。留下的建議，不是 blocker：授權頁元件沒有畫面或 e2e 測試；守門抓不到 import 大括號裡夾註解的 lucide 品牌圖示，也抓不到不經 `renderForgePrIcon`、直接畫 forge 標誌的 PR 動作；繁中的結構測試信任資料欄位。記錄下來的規則偏差（低，都不影響證據）：桌面版輪的腳本用 `pgrep`、`lsof`、`ps -axo` 查程序，Android 輪的資源監看用 `pgrep -g` 看自己的 process group；修正輪用 `perl` 的 `setsid` 在背景排 heavy 鎖，沒用 `run_in_background`。
  - 合併 main（`logo-s1-merge.md`，`33f2fa8ac`，父 `a0d8eec29`＋`7aee17b77`）：只有 README 的「接下來」衝突，兩邊都保留（第一階段 +115／−5、main +33／−6）。本機（`env -i`、只准連 loopback 的 sandbox）：`build:server` 通過；守門 175/175，照 CI 拿掉 OpenCC 那一項後 174/174；`write-vendor-badges.mjs --check` 通過；typecheck 11 個 workspace；App 20 檔 227/227；`format:check` 4747 檔、lint 26 檔 0 個 warning、0 個 error。`a0d8eec29..33f2fa8ac` 只改 `ci.yml`、桌面版的 e2e 腳本、README 和兩個守門，`packages/app/src` 的樹跟 `a0d8eec29` 相同，所以下面在 `a0d8eec29` 上的裝置結果也適用 `33f2fa8ac`。
  - CI：[run 36697759152](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36697759152)（CI #13，`33f2fa8ac`，手動、勾 Playwright）：失敗，失敗的只有 Playwright 分片 1/4、4/4。18 個 job：14 個成功、2 個失敗，Windows 兩組照設計略過；attempt 1，沒有重跑。typecheck 的「Check woowtech fork guards」成功：174 項、173 通過、0 失敗、1 略過（只在 macOS 跑的「Install CLI」那一項），`third-party-notices.test.mjs` 的 11 項都過。desktop-tests（ubuntu）的 browser E2E、Linux 打包和三個打包 smoke 都成功。
    - Playwright 四片共 669 個：630 通過、7 失敗、4 個 flaky、28 略過。CI #10（`8c19faee0`，第一階段之前）是 633、5、3、28，一樣是 669 個 test、188 個 spec 檔，略過的 28 個也相同。第一階段沒改任何 e2e 的 spec 和 helper（`packages/app/e2e` 的樹跟 main、CI #10 相同），兩次的差別只在第一階段的 App 原始碼和 runner。下面 7 個失敗、4 個 flaky 沒有一個是第一階段造成的。PR 分頁、附件和新工作區的 11 個 test 照舊略過（多半要 GitHub 認證，CI 沒有）。
    - main 既有、CI #10 同樣失敗（兩次嘗試的錯誤和行號都相同）：`sidebar-help.spec.ts:80`（官網 `/` 轉到 `/en`，期待值不接受）、`viewed-agent-timelines.spec.ts:384`（fork 把錯誤改成「Host is not connected」，spec 還期待「Transport not connected」）。
    - CI #10 同樣兩次都失敗、錯誤和堆疊行號相同，整合輪驗收歸為原因不明或計時造成：`agent-consecutive-turns.spec.ts:816`、`agent-message-rewind.spec.ts:119`、`agent-message-submission.spec.ts:1298`。
    - `creation-old-daemon.spec.ts:95`（已發佈的 0.7.2 daemon）：CI #10 重試才過，這次重試也失敗。第一次跟 CI #10 一樣在 `page.goto` 逾時，那時另一個 worker 的 `root-error-recovery.spec.ts` 正讓 Metro 冷打包 recovery-app；重試失敗在 spec 第 122 行的 `expectPromptOnce`：第一個 agent 的 timeline 還沒有使用者訊息（前一步的 `waitForFinish` 逾時只回傳狀態、不丟錯）。同一個 spec 的 0.2.5、0.8.0 兩組都過。本機沒跑（要從 npm 下載已發佈的上游 daemon）。
    - `agent-stream-ui.spec.ts:188`：CI #10 通過，這次兩次都失敗，串流中往上捲以後 `distanceFromBottom` 一直是 0（要大於 300）。第 18 節的 run 2（`b6d442a73`，第一階段之前）就兩次都失敗；spec 和 helper 在 run 2、CI #10 和這次是同一個 blob，第一階段沒碰 agent 串流和捲動。本機（`logo-s1-final-repair.md`）在 `33f2fa8ac` 跑 6 次過 5 次，失敗的是 Metro 冷打包後的第一個 test，錯誤跟 CI 相同；App 原始碼換成 main 的跑 4 次、換回來再跑 4 次，都過。判定是間歇的計時問題，不是第一階段造成。
    - 重試才過的 flaky：`provider-settings-refresh.spec.ts:122`（CI #10 同錯，也是 flaky）、`command-center-host.spec.ts:12`（run 2 也是 flaky）、`launcher-tab.spec.ts:217`（終端機分頁出現後只讀一次分頁、沒有輪詢；本機 2/2）、`root-error-recovery.spec.ts:83`（`beforeAll` 等 Metro 冷打包 recovery-app 的 120 秒上限被超過：這一片的 runner 比 CI #10 慢約三分之一，主 bundle 134.6 秒對 101.1 秒、recovery-app 136.7 秒對 103.0 秒；重試 16.5 秒通過，本機 2/2）。CI #10 是 flaky 的 `sidebar-context-menu.spec.ts:17` 這次通過。
    - 沒有重跑：只重跑失敗的 job 仍是同一個 commit，分片 4/4 的 main 既有失敗每次都紅，分片 1/4 的三個計時失敗在 CI #10 和這次都兩次失敗，重跑看不到第一階段的新資訊（`logo-s1-final-repair.md`）。
  - 平台矩陣（證據在 `~/.local/share/woowtech-smart/logs/logo-s1-desktop*`、`logo-s1-android*` 和 `shots/` 底下同樣的前綴；逐項結果表在各步驟紀錄的最後，「未測」都寫了原因）：
    - Mac 桌面版（`logo-s1-desktop.md`，打包 `a0d8eec29`，未簽章、`--dir`、arm64，用假 claude、假 gh，git 的傳輸協定全部擋掉）：通過。包裡 tanuki 的路徑資料 0、12 個換掉的檔案類型標誌 0，授權頁的文字在 web bundle 裡（負向對照：`8c19faee0` 的包找得到 tanuki 和 12 個標誌，沒有授權頁）。授權頁在繁中的淺色、深色和 English 的深色、淺色：`/settings/notices`、5 段 48 列、沒有截斷，捲到底 MIT 條文完整，側欄的英文列名 228 px 放得進 263 px。GitHub、Codeberg 在「在…中開啟」選單、附件選單和標題列主按鈕（一般和 hover）淺色純黑、深色和陶土純白，切主題時即時變色；GitLab 三處都是 Gl 徽章；「建立 PR」是通用的 PR 圖示。檔案總管 12 種類型的 14 個檔案和檔案分頁是通用圖示，.py、.rs、.ts、.md 照舊；新增專案流程的 GitHub 那一列是 `FolderGit2`。回歸：供應商列表、ACP 目錄的 22 個徽章和 13 家上游圖示，設定沒有用量。daemon 背景的 `git fetch` 18 次都在連線前被擋。
    - Android 模擬器（`logo-s1-android.md`，`a0d8eec29`，沿用 Debug App，JS 從這個分支的 Metro 載入，daemon 用 mock）：通過。授權頁在繁中的淺色、深色和 English 的深色、淺色（聲明、5 段、info 提示、抽查的署名、捲到底、可選取、返回鍵回設定）；附件選單的 GitHub、Codeberg 淺色純黑、深色純白（GitHub 按下時也一樣），GitLab 是 Gl 徽章，「建立 PR」是通用圖示；12 種類型的 13 個檔案，圖示跟沒有對應的 `a.zzz`（通用圖示）逐像素相同；ACP 目錄 38 列（徽章 22、上游圖示 13、通用符號 3），設定沒有用量。
    - 兩個平台都未測：要有 PR 才出現的地方（PR 分頁、hover card 的檢查列、PR 面板），要主機的 gh 登入和真的 open PR，這一輪照規則不登入、不連網；這些地方在 CI 也略過，只有 vitest 檢查標誌元件本身。另外 Android 沒測小螢幕上的長段落。
    - iOS 模擬器：第一階段的 iOS 輪還沒跑，等 owner 回到 Mac 前重開機再做（FileVault 開著，遠端重開會連不回來）。另一條線的上架候選驗收（`rc0930-ios.md`，`33f2fa8ac`）只看到設定 App 區段有「商標與第三方授權」這一列，19:57 內建碟降到 1.4 GB 照停止規則停下，授權頁的內容、forge 標誌和檔案圖示都還沒在 iOS 上看。
  - 還沒做的：
    - iOS 輪（見上）。
    - 第二階段（`woowtech/logo-restore-0930`）：研究判定規則允許的 14 家補齊條件後改回標誌，放之後的改版，不擋第一階段上架。
    - 授權信：GitHub（Copilot 的圖示）、Pi、OMP 三份草稿在協調資料夾的 `coord/reports/vendor-permission-drafts.md`（不在 repo 裡），都還沒寄，寄不寄由 owner 決定；對方同意前維持徽章。
    - 要實機或正式簽章才驗得到的：手機實機上的授權頁、純黑白標誌和通用圖示；桌面版 Developer ID 簽章與公證後的正式版、Android 正式簽章版、TestFlight。實機項目列在「接下來」。
    - 上架規則：拍商店截圖、做宣傳圖和其他行銷素材時照第 24 節，不出現第三方的標誌；第二階段改回標誌以後也一樣。
    - 第 24 節「還沒處理的」等 owner 決定：Rust 標誌、旁邊沒有平台名稱的 forge 標誌、外掛用名稱指定的 lucide 品牌圖示、GitHub 標誌路徑資料的出處、Codeberg 的顏色、開放原始碼授權頁。
    - Playwright 還沒有整次綠過，見「接下來」。
  - 同一個 commit 也改了：第 22 節「刻意沒改的」檔案類型圖示改成換掉 12 個；「接下來」授權頁實機那一項照第 24 節改（PR 動作是通用的 PR 圖示，標誌列在實際會畫的地方），上架前那一項拿掉已經換掉的 lucide GitHub 圖示，Playwright 那一項加上 CI #13。
- 整合輪驗收（2026-09-30，整合分支 `woowtech/integration-0930` 的 `917fa512b`，第 8、9、18、22、23 節）：main `fde226d05` 加上帳號用量關掉（`woowtech/usage-off-0929` 的 4 個 commit）、廠商徽章（`woowtech/vendor-badges-0929` 的 8 個 commit）、兩次合併和 CI 的兩個修正（`63f74cf62`、`917fa512b`），共 16 個 commit、98 檔（+3266／−482）。新增的 17 檔都是文字；刪掉的 15 檔是上游的 8 個蝴蝶和 favicon SVG、桌面版的 7 張編輯器 PNG；package.json 和 lock 沒有變更，版本都是 0.8.0；`.github` 只改了 `ci.yml` 一處（`63f74cf62`）。每一步的步驟紀錄和證據在 `~/.local/share/woowtech-smart/logs/integ0930-*`（`integ0930-<步驟>.md`），截圖在 `~/.local/share/woowtech-smart/shots/integ0930-*`，CI 的 log 在同一個 logs 目錄的 `ci-0930/`。
  - 這一輪的內容：
    - 帳號用量關掉（第 23 節）：設定的主機清單沒有「用量」，舊的用量路由開到「連線」，context 圓環的 tooltip 只有上下文；daemon 收到用量請求回空清單，不讀憑證和鑰匙圈，也不打額度 API。
    - 廠商徽章（第 22 節）：`woowtech/vendor-marks.mjs` 的 48 家裡 35 家顯示文字徽章；桌面版「在…中開啟」的 7 張編輯器 PNG 刪掉，改畫徽章，Finder 是資料夾。
    - 研究後改回上游圖示的 13 家（第 22 節「顯示上游標誌的廠商」；除了 Gajae Code，都是廠商或作者自己送進 ACP registry 的檔案）：工具從 `130705c02^` 原樣還原，13 個 `.svg` 跟 `130705c02^`、`fde226d05` 是同一個 blob。
    - 深色主題 `claude` 改叫「陶土」，英文 Terracotta（第 22 節）；id、unistyles 名稱和顏色不變。
    - 網頁版和桌面版的啟動畫面改畫 WOOW 標誌，上游的蝴蝶拿掉（第 8 節）。
  - 本機（`integ0930-merge.md`，`8c19faee0`，`env -i`、只准連 loopback 的 sandbox）：`build:server` 通過；守門 161/161，照 CI 拿掉 OpenCC 那一項後 160/160；`write-vendor-badges.mjs --check` 通過；typecheck app、server、client、cli、desktop 各一次；App 34 檔 364/364、server 32 檔 422/422、desktop 3 檔 14/14；`format:check` 4739 檔、lint 53 檔 0 個 warning、0 個 error。`8c19faee0..917fa512b` 只改 `ci.yml`、桌面版的 e2e 腳本、README 和兩個守門，沒有 App、server、桌面版的執行程式，所以下面在 `8c19faee0` 上的裝置結果也適用 `917fa512b`（`integ0930-review.md`）。
  - CI：
    - [run 36642688479](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36642688479)（CI #10，`8c19faee0`，手動、勾 Playwright）：Playwright 四片 633 個通過、5 個失敗、3 個 flaky、28 個略過，四片都沒有 heap 用完。兩條分支加或改的 spec 都過：`woowtech-provider-usage-hidden.spec.ts` 2/2、`plugin-provider-icons.spec.ts`、`appearance-theme-picker.spec.ts` 4 個、`settings-host-page.spec.ts` 9 個；上游兩個用量 spec 的 5 個照設計略過。失敗和 flaky 的 8 個 spec 這一輪都沒改，協調資料夾的分類報告（`coord/reports/ci-0930-triage.md`，不在 repo 裡）判定是 main 既有或 flaky，見下面「還沒做的」。另外兩個 job 失敗，都是這一輪造成、已修：typecheck 的守門（淺層 checkout 讀不到 `130705c02^`）和 desktop-tests 的 browser E2E（設定輪播還在找「Usage」，30 秒逾時）。
    - [run 36645249296](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36645249296)（CI #11，`63f74cf62`，不勾 Playwright）：驗守門的修正。typecheck 轉綠；desktop-tests 仍在設定輪播逾時。
    - [run 36659321759](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36659321759)（CI #12，`917fa512b`，手動、不勾 Playwright）：成功。第 1 次 attempt 只有 cli-tests（shard 2/3）失敗，是已知的 `lifecycle.e2e.test.ts:368` race（「Unexpected end of JSON input」，CI #9 同一行同錯，`packages/cli` 這一輪沒改）；attempt 2 只重跑這個 job，11 分 18 秒通過。最後 18 個 job：12 個成功；Playwright 四片和 Windows 兩組照設計略過，不算通過；沒有失敗。typecheck 的「Check woowtech fork guards」64 秒成功；desktop-tests（ubuntu）的 browser E2E、Linux 打包（`editor-targets` 資料夾刪掉後第一次在 CI 打包）和三個打包 smoke 都成功。
    - 兩個修正：`63f74cf62` 讓 typecheck job 的 checkout 抓完整歷史（第 18 節），`woowtech/workflows.test.mjs` 檢查這個設定；`917fa512b` 把「Usage」從桌面版的設定輪播拿掉（第 23 節），`provider-usage-app.test.mjs` 掃 App 和桌面版的 e2e，不准再開用量頁。
  - 平台矩陣（逐項結果表在各步驟紀錄的最後，「未測」都寫了原因）：
    - Mac 桌面版（`integ0930-desktop.md`，打包 `8c19faee0`，未簽章、`--dir`、arm64，用假 claude、假 ACP agent 和 dev 的 mock）：通過：包裡顯示徽章的廠商標誌路徑資料、Claude 標誌、蝴蝶、編輯器 PNG、`wrangler*.toml`、relay.paseo.sh 都是 0（審查再用每家所有的路徑元素掃一次，也是 0：`integ0930-review-pkg-allpaths.json`）；徽章在繁中的淺色和深色、English 的淺色和陶土都對，看了供應商列表、ACP 目錄、模型選單、歷史的 Agent 列和 Agent 分頁；還原的 13 家顯示上游圖示；外掛送來的 SVG 不畫，改畫徽章 D；主題選單是「陶土」／Terracotta，選了以後重開仍是它；設定沒有用量，`/usage` 開到「連線」，tooltip 沒有用量、App 送出 0 次用量請求，直接問 daemon 也回空清單；第一次啟動（淺色）和重開（陶土）的啟動畫面都是 WOOW；「在…中開啟」是 Cu、Vs、Z、As 的徽章和 Finder 的資料夾。
    - Android 模擬器（`integ0930-android.md`，`8c19faee0`，沿用 Debug App，JS 從這個分支的 Metro 載入，daemon 用 mock）：通過：徽章的淺色、深色（供應商列表、ACP 目錄、模型選單、Agent 列、Agent header）；還原的 13 家；主題「陶土」／Terracotta，重開 App 後仍選著；設定沒有用量、tooltip 只有上下文、`/usage` 開到「連線」（繁中、English），daemon 沒有用量查詢（正向對照有記到）。啟動畫面、「在…中開啟」和打包掃描只有網頁、桌面版有，未測。
    - iOS 模擬器（`integ0930-ios.md`，`8c19faee0`）：守門 161/161、Metro、兩個 daemon、外開攔截通過。11:57 內建碟剩 1.6 GiB，照停止規則停下，徽章、主題、用量都未測；協調者改排在 `woowtech/logo-compliance-0930` 的 iOS 實測一起看。
    - Playwright 只在 CI 跑（上面的 CI #10），本機沒跑。
  - 審查與合併前守門（`integ0930-review.md`、`integ0930-gate.md`）：審查的 blocker 0；守門 go。記錄下來的規則偏差：Android 步驟的 adb server 自動連上別人的模擬器約 3 分鐘，沒有對它下指令，之後自己關掉；審查用了一次 `pgrep -f`，兩個暫存 SVG 寫到 `/tmp` 後同一個指令就刪掉。都不影響這一輪的證據。
  - 還沒做的：
    - 標誌：上架前必做的合規（授權與第三方聲明頁、GitLab 徽章、GitHub 和 Codeberg 改純黑白、8 個檔案類型圖示換成通用圖示）在 `woowtech/logo-compliance-0930`；另外 14 家補齊條件後改回標誌是之後的版本，在 `woowtech/logo-restore-0930`。
    - Playwright（CI #10，分類報告）：main 既有的失敗 2 個：`sidebar-help.spec.ts:80`（官網 `/` 轉到 `/en`，期待值不接受）、`viewed-agent-timelines.spec.ts:384`（fork 把錯誤改成「Host is not connected」，spec 還期待「Transport not connected」）。不是這一輪造成、原因不明或計時造成：`agent-consecutive-turns.spec.ts:816`、`agent-message-rewind.spec.ts:119`（第 18 節的 run 2 就已失敗）、`agent-message-submission.spec.ts:1298`。重試才過的 flaky：`provider-settings-refresh.spec.ts:122`、`creation-old-daemon.spec.ts:95`、`sidebar-context-menu.spec.ts:17`。修法建議在分類報告；要一次綠的 Playwright，先修 main 既有的 2 個。
    - 發現、跟這一輪無關：新工作區的專案選單搜尋欄在繁中顯示英文「Search projects」（main 既有）；從主機清單新增主機後，在外觀換主題又跳出「新增連線」sheet（同 F11 驗證輪）；autohand 的 registry 圖示在 12～16 px 認不出內容（廠商原檔）。
    - 要實機或正式簽章才驗得到的：手機實機上的徽章（12～24 px 讀不讀得出縮寫）、主題選單和沒有用量的設定；用舊版 App 連新的 daemon 時 tooltip 沒有紅字、用量頁只顯示「No usage data」；瀏覽器裡的網頁版啟動畫面；桌面版 Developer ID 簽章與公證後的正式版、Android 正式簽章版、TestFlight。徽章、主題、用量和啟動畫面的實機項目列在「接下來」。
  - 「接下來」的兩項 Playwright 合成一項、照 CI #10 改寫，第 18 節「仍待確認」的 Playwright 完整執行也照 CI #10 改寫；「接下來」第 23 節那一項的 Playwright 已拿掉。
- 帳號用量關掉（2026-09-29，分支 `woowtech/usage-off-0929` 的 `8dfa03bd2`，第 23 節）：步驟紀錄在 `~/.local/share/woowtech-smart/logs/usage-off.md`，log 在同目錄的 `usage-off-*`。
  - 先紅後綠：實作前，server 的 fork 測試 2 紅 4 綠（OFF 基線的 service 和 RPC 都拿到 stub 與 Claude 的用量，fetcher、鑰匙圈 stub 和 fetch stub 都被叫到）；App 的 meter 測試 tooltip 多出「ClaudeMax 20xSession42%」，visibility 測試還沒有模組；兩個守門 13 個紅 5 個。實作後 server 32 檔 421/422、App 4 檔 47/47、守門 13/13；`format:check`、改到的檔的 lint、server 和 App 的 typecheck 都通過。
  - server 唯一的紅是 `omp/agent.diagnostic.test.ts`：它斷言診斷輸出不含 `.pi/agent`，這台 Mac 的 PATH 有 `~/.pi/agent/bin`。9/25 的 main 一樣紅，跟這次改動無關；PATH 拿掉那一段後 5/5。
  - 突變（`usage-off-mutation.sh`，每個之後從 HEAD 還原，最後樹是乾淨的）：
    - 政策改回 true：daemon 守門紅，fork 測試 5 紅（OFF 基線 3 個，Pi、OMP 的計數測試也斷言政策是關的）。
    - service 的預設改成打開：守門紅，fork 測試 OFF 基線的 service 和 RPC 紅。
    - meter 換回上游：App 守門紅，meter 測試紅（tooltip 又出現方案卡）。
    - 設定清單和路由換回上游：App 守門紅。
  - 最終驗證（`8dfa03bd2`）：`build:server` 通過；全部 `woowtech/*.test.mjs`（比照 CI 略過 zh-TW 重新產生那一個）150/150；server 32 檔 421/422（同上，只有 OMP 診斷那一個）；App 4 檔 47/47。
  - 沒跑：Playwright（`woowtech-provider-usage-hidden.spec.ts`、`settings-host-page.spec.ts`）和實機，見「接下來」的第 23 節那一項。
- F11 驗證輪（2026-09-29，整合分支 `woowtech/integration-0929` 的 `b8c8f4954`，第 3、16、18、22 節與「上游同步紀錄」第三批）：main `ea9f49e49` 加上 F11 Claude 補強（`woowtech/f11-b` 的 10 個 commit，含 pi 在 `woowtech/pi-fixes-4` 的 2 個）、上游第三批（`woowtech/upstream-picks-0929` 的 15 個）和整合分支自己的 6 個（兩次合併、徽章那節改成第 22 節、合併 F11 驗收發現的 D1～D3 修正、首次點通知修正 `7ccdd372e`、CI 的 heap 設定 `b8c8f4954`），共 31 個 commit、115 檔（+7021／−420）。沒有刪檔和二進位檔，依賴只多 server 的 undici，版本都是 0.8.0，金鑰掃描沒有真的金鑰。每一步的步驟紀錄和證據在 `~/.local/share/woowtech-smart/logs/integ0929-*`（`integ0929-<步驟>.md`）、`fix-first-tap*` 和 `first-tap-real*`，截圖在 `~/.local/share/woowtech-smart/shots/` 底下同樣的前綴。
  - 本機（`env -i`、只准連 loopback 的 sandbox）：
    - 合併（`integ0929-merge.md`，`06bf83240`）：守門 134/134，照 CI 拿掉 OpenCC 那一項後 133/133；CI 契約 28/28；typecheck app、server、client、cli、desktop 各一次，三次 commit hook 的 11 個 workspace 也過；App 117 檔 1453/1453；server 非 Claude 的 67 檔 1541/1542、1 略過；Claude provider 36 檔 506/506（假 claude 只回 `--version`）；protocol 218/218；CLI 15/15；`format:check` 4718 檔、lint 100 檔 0 個 warning、0 個 error。沒過的 1 個是 `provider-availability` 的「Codex Microsoft Store」：Homebrew 的 node@22 複製到別的資料夾後載不到 libnode，給 dyld 路徑就 6/6，受測程式沒改，CI 用官方的 Node，不受影響。main 和 f11-b 都新增了第 21 節，`06bf83240` 把徽章那節改成第 22 節。
    - 合併 D1～D3 的修正（`integ0929-fixmerge.md`，`b828b79c5`）：守門 136/136；server 的 F11 8 檔 95/95、`agent.test.ts` 84/84；App 7 檔 65/65；typecheck server、app，`format:check`、lint 通過。
    - 最終 head `b8c8f4954` 的守門 138/138（`integ0929-repair-guards.log`、`integ0929-review-r3-guards.log`）。
  - CI（`integ0929-ci3.md`、`integ0929-ci3-final.txt`、`integ0929-gate.md`）：[run 36542041624](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36542041624) 是第 9 次，手動、不勾 Playwright，commit `b8c8f4954`，成功。
    - 第 1 次 attempt 從建立（08:19:56Z）到最後一個 job 結束（08:58:39Z）約 38 分 43 秒，只有 cli-tests（shard 3/3）失敗：1 個失敗、314 個通過。`lifecycle.e2e.test.ts:368` 一看到 `paseo.pid` 就 `JSON.parse`，上游的 `writeNewPidLock` 先建空檔再寫入，讀到空檔就是「Unexpected end of JSON input」。這是上游測試的 race，這個分支沒改那個測試和 pid lock。attempt 2 只重跑這個 job，09:49:44Z～10:01:22Z（11 分 38 秒）通過。
    - 最後 18 個 job：12 個成功；Windows 兩個（沒開 `vars.WOOWTECH_CI_WINDOWS`）和 Playwright 四片照設計略過，不算通過；沒有失敗。最久的是 desktop-tests（ubuntu）38 分 14 秒、server-tests（ubuntu）14 分 41 秒、cli-tests（shard 1/3）14 分 37 秒。
    - typecheck 的「Check woowtech fork guards」成功，59 秒（08:23:14Z～08:24:13Z）。這一輪只准下載失敗 job 的 log，所以沒有取得 CI 上的測試數。`changes` job 的 Validate CI contracts 也成功。
    - desktop-tests 的「Build Linux desktop artifacts」13 分 26 秒成功。CI #8（run 36533790263，`7ccdd372e`）在這一步用完 heap，其他 11 個 job 通過；owner 同意加 4 GB（第 18 節）後再跑一次完整 CI，就是這一次。同一個 job 的「Run desktop browser E2E」2 分 33 秒成功。
  - 真的 Claude（owner 在 2026-09-29 授權）：Claude Code 2.1.284、訂閱登入。daemon 用 `env -i`、真的 HOME（claude 要讀登入）、暫存的 PASEO_HOME 和 scratch repo，不設 API key，claude 的指令加 `--strict-mcp-config`（R2 例外）。共 6 個回合，Claude Code 工作階段檔裡的 `mcp__` 呼叫都是 0：
    - `integ0929-real-desktop.md`（打包 `b828b79c5`）：R3 用 Sonnet 5.5（`claude-sonnet-5-5`）1 個，回「ok」，SDK 估算 0.0619596 USD。R2 用 Haiku 4.5（`claude-haiku-4-5`）1 個：daemon 用 Dock 式的最小 PATH，從 `~/.local/bin/claude` 備援找到 claude，經本機代理第一次下載 SDK 0.3.246，回「ok」，0.0215864 USD。R1 只跑 `--version` 和 `auth status`。
    - `integ0929-real-android.md`（`b828b79c5`）：Haiku 4.5 2 個，背景約 199 秒後的權限推播，接受後執行 Bash 的 `touch`，0.0251732、0.018481 USD。
    - `first-tap-real.md`（`b8c8f4954`）：Haiku 4.5 2 個，複驗首次點通知修正。這一步沒記 SDK 的費用，token 是 in 18／out 554 和 in 18／out 322。
    - 有記的 4 個回合 SDK 估算共約 0.127 USD。訂閱登入時這是 SDK 算的估計值，不是帳單。
    - 偏離（owner 已知悉）：`integ0929-desktop` 的 GUI 第一次啟動時，daemon 的探測執行了真的 claude 的 `--version`、`auth status`（0 回合，HOME 是暫存的），之後改成 `env -i` 加上明確的假 claude 重做。R2 為了走備援不設 command，不能加 `--strict-mcp-config`，owner 的 user-scope MCP 被載入，home-assistant 經代理找 pypi.org 被擋，沒有 `mcp__` 呼叫。
  - 首次點通知修正（`7ccdd372e`，第 16 節「配對後第一次點通知」）：`integ0929-real-android` 的 run 1 發現（高）：配對第一台主機後，第一次點權限通知停在主機首頁，root stack 是 `[welcome, open-project, *open-project]`；mock 也重現，App 冷啟動後正常。原因是上游歡迎頁「主機上線就轉頁」的 effect，不是回歸。
    - 測試（`fix-first-tap.md`）：修之前 11 個 2 紅（`fix-first-tap-red.json`），修之後 11/11（`-green.json`）；拿掉修法時 vitest 2 紅、守門紅，依賴拿掉 `isFocused` 時守門紅，還原後跟開始時相同（`-mutation.log`）。App 17 檔 271/271、protocol 152/152、App typecheck、`format:check` 4722 檔、守門 137/137。
    - Android 模擬器：mock（`fix-first-tap.md` 的 run 1）背景 201.6 秒後點通知，15.9 秒出現 agent 分頁、27.3 秒出現計畫卡，stack 是 `[welcome, *h/[serverId] → workspace]`。真的 Haiku（`first-tap-real.md` 的 R1、R2，每次都 `pm clear` 後重新配對）背景 201.4、208.7 秒，點後 2.8、5.5 秒 router 已在工作區、之後沒被換掉，agent 分頁 53.8、51.8 秒，授權卡 87.5～115.5、85.6 秒，接受後檔案建立。S1（mock）錄影 1233 格，沒有「工作區不可用」。
    - 慢的原因是這台 Mac 當時的記憶體壓力（swap 6.6～7.2 GB、load average 約 9）：daemon 都在毫秒內回，慢在 App 的 JS。正常負載下要再量一次。`fix-first-tap` 的 run 2 和 S1 沒做完（WOOW-BUILD 在 16:15 卸載），由 `first-tap-real` 補上；它留下的 adb server 和暫存由協調者清掉（`integ0929-coordinator-cleanup.txt`）。
  - 平台矩陣（逐項結果表在各步驟紀錄的最後，「未測」都寫了原因）：
    - Mac 桌面版（`integ0929-desktop.md` 打包 `06bf83240`、用假 claude；`integ0929-real-desktop.md` 打包 `b828b79c5`）：未簽章、`--dir`、arm64。通過：app.asar 有 undici、沒有 SDK，SDK 的載入、下載和修復模組都在；Claude 標誌的路徑資料 0，沒有 `wrangler*.toml`、relay.paseo.sh；Dock 式的最小 PATH 從 `~/.local/bin` 找到 claude，PATH 和手動指令優先，裸名不備援，不可執行的檔跳過；登入狀態在 CLI 的 11 種情況和 GUI 的淺色、深色、英文都對，也不外洩；未登入時建立 agent 不被擋；代理走 `CONNECT registry.npmjs.org:443`，`NO_PROXY` 直連；壞的 SDK 副本移到 quarantine 後重新下載；徽章在挑選器、設定和 agent 分頁的淺色、深色；R1 顯示「已使用 Claude 訂閱登入」，email、組織名稱和 id 在診斷、snapshot、daemon.log、PASEO_HOME 和頁面裡都是 0；第三批的 Sonnet 5.5、相對時間、串流縮排、分頁提示框的整句繁中。第一次不通過、已修：D1 SDK 下載錯誤在時間軸顯示英文原文（`7a18b6005`）；D2 Opus 5.5 這類支援 fast mode 的模型，下一則不重試、第三則才重新下載（`68dd77afb`）。`b828b79c5` 的包複驗 D1（繁中、英文）和 D2（Opus 5.5 的 GUI 和 CLI、Sonnet 5.5 的 CLI）都通過。部分通過：重啟後的主機版本（版本號改變只在 iOS 驗）。未測：分割窗格的子 Agent、自訂 Codex、OpenCode thinking、背景 `send_agent_prompt`、外掛重載（要真的 provider 或子 Agent）；R1 的全螢幕截圖（TCC 不讓這個工作階段錄製螢幕）。最終 head 沒有重新打包：`b828b79c5` 之後出貨的程式只有歡迎頁的修正，守門重掃了 `b828b79c5` 的包（`integ0929-gate-pkg2.txt`）。
    - Android 模擬器（`integ0929-android.md` 在 `06bf83240`，`integ0929-real-android.md` 在 `b828b79c5`）：沿用 Debug APK，JS 從這個分支的 Metro 載入。通過：徽章的淺色、深色；登入狀態的繁中、英文和重新整理；未登入時建立 agent 不被擋；上一輪未測的斷線檔案總管「主機未連線」；第三批的 Sonnet 5.5、相對時間、串流，T1 的 S1、S3；背景約 199 秒後的權限推播「需要你的授權」送到模擬器，推播和 relay 不帶 prompt 或指令，App 冷啟動後點通知 8.6 秒開出 agent、12.7 秒出現授權卡，接受後檔案建立。第一次不通過、已修：D3 手機的 Claude 列沒有「需要登入」、圓點沒有無障礙文字（`676ef9f93`），`b828b79c5` 複驗繁中、英文通過；配對後第一次點通知（見上）。部分通過：重啟後的主機版本。未測：提交清單的相對時間（沒有領先 base 的提交，iOS 補了）；D1、D2（dev daemon 從 node_modules 載入 SDK，不會下載）。
    - iOS 模擬器（`integ0929-ios.md`，`06bf83240`）：沿用 Debug 建置，不重建，通知用 `simctl push`。通過：徽章的淺色、深色；登入狀態、重新整理、診斷的 Auth 行；未登入時建立 agent；第三批的 Sonnet 5.5、相對時間（含提交清單）、串流、daemon 重啟和升級後的主機版本（v0.8.0 換成 v0.9.1，不用重開 App）、T1 的 S1（點擊到分頁約 1.1 秒）和 S3。不通過：D3，同 Android，修正沒在 iOS 複驗。未測：首次點通知修正、真的 Claude、D1、D2。
  - 審查與合併前守門（`integ0929-review.md`、`integ0929-repair.md`、`integ0929-gate.md`）：審查的 blocker 1 個：merge 步驟的 4 個 log 有 owner 的 email（git 提交身分，9 處），`integ0929-repair` 遮掉後，重新審查 blocker 0。守門第一次 no-go：內建碟在 20:47 低於 3 GB；`fix-first-tap` 留下 adb server 和含 token 的暫存；`first-tap-real` 的真 Claude 要 owner 本人確認；ship 的規則沒寫 NODE_OPTIONS。殘留清掉、owner 確認之後，第二次只因磁碟 no-go（21:20～21:33 別的工作階段的模擬器讓 swap 長到 12 GB，最低剩 2.28 GB），第三次 go。
  - 發現、還沒修：
    - 上游 `lifecycle.e2e.test.ts:368` 的 race（見上面的 CI）：改成輪詢到 JSON 能解析，再回報上游。
    - 上游的用量頁和 composer 的 context 圓環 tooltip 會讀 macOS 鑰匙圈的「Claude Code-credentials」、不看 HOME，拿到就呼叫 api.anthropic.com。這台 Mac 上任何測試 daemon 都可能用到 owner 的 Claude 帳號，這一輪刻意不開。2026-09-29 已關掉，見第 23 節。
    - `config.json` 的 claude 只能整個取代 command（會關掉備援），不能只加參數；dev 限定的 mock、mock-slow 在 config 裡關不掉。
    - 切換 App 語言後，設定頁的主機跳回第一台；在外觀換主題後，設定頁又跳出「新增連線」sheet。
    - 兩台主機時「從主機匯入」的搜尋框寫死英文「Search hosts...」，兩台同名時副標題顯示完整 server id；zh-TW 有兩處把 Agent 譯成「代理」；VoiceOver 念英文的「Filter: 全部」和側欄工作區的狀態；iPhone 17 的排程列第三行被截斷。
  - 要實機、正式簽章或公司網路才驗得到的：
    - 手機實機：iOS 的 APNs／FCM token 登記和推播送達、Android 實機的推播和點擊（這一輪都是模擬器）；首次點通知修正在實機上的點擊和正常負載下的時間（iOS 連模擬器都還沒驗）；徽章在 12～20 px 讀不讀得出來；VoiceOver、TalkBack 念不念得出「需要登入」。
    - 正式簽章：桌面版 Developer ID 簽章與公證（這一輪都是未簽章的 `--dir`）後的通知授權和自動更新，從 Dock 實際開正式版時的 claude 備援和 SDK 第一次下載；Android 正式簽章版（EAS `production`）；TestFlight 的 production APNs。
    - 公司網路：真的公司代理、SDK 鏡像站和 `NODE_EXTRA_CA_CERTS`，這一輪只有單元測試和本機代理。
  - 待 owner 決定：深色主題「Claude」（#D97757）要不要改名換色、其他廠商的標誌（第 22 節）；用量頁要不要改成看 `CLAUDE_CONFIG_DIR` 或 HOME，或改成選用（2026-09-29 決定先關掉，第 23 節）；config 要不要能只加參數（例如 `strictMcpConfig`）；「上游同步紀錄」第二、三批延後和不拿的 commit。Playwright 這一輪照 owner 的決定沒跑，仍在「接下來」。
  - 「接下來」的 CI fork 守門步驟就是上面的 CI，已從清單拿掉。

- 定向輪驗收（2026-09-28～29，整合分支 `woowtech/integration-0928` 的 `8985ff2a7`，第 6、7、14、16、21 節與「上游同步紀錄」的 OSC 8 查證）：main `f272fc8b6` 加上 `woowtech/fixes-0928`（`b7bd33075`，7 個 fork commit）和刪掉 `with-localized-app-name` 外掛的 `8985ff2a7`，共 9 個 commit、41 檔（+2008／−344）。只驗 fixes-0928 改到的五項：F1 繁中、F2 App 名稱的 locales 分平台、F3 附件撐過重連、F4 OSC 8、F5 S1 的「工作區不可用」閃爍；pi 的 F11 不在這一輪。每一步的步驟紀錄和證據在 `~/.local/share/woowtech-smart/logs/integ0928-*`（`integ0928-<步驟>.md`），截圖在 `~/.local/share/woowtech-smart/shots/integ0928-*`。
  - 本機（`integ0928-merge.md`，`env -i`、只准連 loopback 的 sandbox）：守門 123/123；typecheck app、server、client、cli、desktop 各一次，commit hook 的 11 個 workspace 也過；App 57 檔 672/672，含 T1 203、路由 119、fixes-0928 改到的 4 檔 34；client 的 `daemon-client` 138/138；server 33 檔 537/537；protocol 180/180；CLI 15/15；`format:check` 4681 檔、lint 38 檔 0 個 warning、0 個 error。`.github/` 沒動，版本都是 0.8.0，金鑰掃描 0 筆，沒有二進位檔。
  - CI（`integ0928-ci.md`）：[run 36374983426](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36374983426) 是第 7 次，手動、不勾 Playwright，commit `8985ff2a7`，成功，總時長 37 分 23 秒。有執行的 12 個 job 都過，最久的是 desktop-tests（ubuntu）36 分 58 秒和 server-tests（ubuntu）14 分 50 秒；測試報告裡 server 5929 個、desktop 401 個、App 5586 個通過，沒有失敗。Windows 兩個（沒開 `vars.WOOWTECH_CI_WINDOWS`）和 Playwright 四片照設計略過，不算通過。12 則 annotation 都是 Node.js 20 淘汰警告。
  - 平台矩陣（逐項結果表在各步驟紀錄的最後，「未測」都寫了原因）：
    - Android 模擬器（`integ0928-android.md`、`integ0928-repair.md`、`integ0928-gatefix-android.md`）：原生只差中文名稱資源，沿用上一輪的 Debug APK，JS 從這個分支的 Metro 載入。通過：連線後推播剛好登記一筆，T1 的通知經 push.woowtech.io 和 FCM 真的送到模擬器，重裝後舊 token 回 410、daemon 撤銷；F5 的 S1 三次逐格都沒有「工作區不可用」（上一輪 0.61–0.78 秒），S2、S3、S4、S5 沒有退步，真的刪除兩種（專案被刪、主機不認得的工作區 id）最後停在「工作區不可用」、內文繁中；同一個 App 行程 S2、S3、S3b 加側欄切換，沒有工作區加開或聚焦 S2 的 agent；F1 的側欄「排程」、排程頁、表單、頻率選單、cron 錯誤、「剛剛」、「線上」、「工作了 N 秒」、「工作區不可用」的內文；F2 prebuild 後 `values-b+zh+Hans`、`values-b+zh+Hant` 只有 `app_name`，不略過 lint 的本機 `:app:assembleRelease` 18 分 29 秒建置成功（`lintVitalRelease` 有執行、0 個錯誤），aapt 的 zh-TW 標籤是「渥屋智能 Debug」；F3 三種情境（repair 用同一個 commit、APK、AVD 和檔案重跑）：挑選器開超過 lease、daemon 斷線後選 14.2 MB 的檔，重連後約 26 秒傳完、內容相同，挑選器開 27 秒也正常，主機回不來時約 62 秒後出現繁中錯誤。主輪的 F3 第一種不通過：當時 memory free 30–34%、swap 在長，上傳約 190 KB/s，60 秒逾時只傳了 11 MiB，附件消失；repair 判定是環境加上上游整個檔案共用一個 60 秒回應逾時，不是這個分支的回歸。未測：斷線檔案總管的「主機未連線」（模擬器兩次在 memory free 約 30% 時當掉；同一份 JS 在 iOS 和桌面版通過）。
    - iOS 模擬器（`integ0928-ios.md`、`integ0928-gatefix-ios.md`）：不重建，沿用 `b103338e7` 的 Debug 建置（iOS 原生沒變），JS 從這個分支的 Metro 載入，通知用 `simctl push`。通過：F2 prebuild 後 zh-Hans、zh-Hant 的 `InfoPlist.strings` 仍是 `CFBundleDisplayName`、`CFBundleName`，跟上一輪的 prebuild 逐位元相同；F5 的 S1 兩次逐格都沒有「工作區不可用」（上一輪 0.33、0.32 秒），S2、S3、S3b、S4、S5 和真的刪除兩種；F1 的排程頁、表單、頻率選單、10 種 cron 錯誤、「剛剛」、「線上」、「工作了 N 秒」、「工作區不可用」的內文、斷線檔案總管的「主機未連線」；F3：挑選器開 144 秒後選檔，2 秒傳完、內容相同；挑選器開著時停掉主機、主機不在時選檔，主機回來後上傳完成、內容相同；主機回不來時約 61 秒後出現繁中錯誤。iOS 的文件挑選器在 App 行程裡，App 一直 ping，daemon 的 lease 不會到期，所以「挑選器開超過 lease」做不出來，用停掉主機代替。S3 切回的觀察：通知第一次打開 App 還沒開過的已知工作區時聚焦被推的 agent，從側欄切走再切回，改成顯示工作區原本那個「需要注意」的 agent。main `f272fc8b6` 和 Android 都重現：上游 `navigateToWorkspace` 沒帶目標時由 `pickAttentionAgent` 挑 agent（上游測試 `navigation.test.ts` 的「focuses the attention agent's tab when a workspace has one」），不是這個分支造成。
    - Mac 桌面版（`integ0928-desktop.md`）：從這個分支重新打包，未簽章、`--dir`、arm64。通過：靜態檢查（app.asar 沒有 `wrangler*.toml`、沒有 relay.paseo.sh、Claude Agent SDK 不在 app.asar、SDK 載入器在）；F1 的 `<html lang="zh-TW">`、排程頁、表單、cron 錯誤、排程列「剛剛」、暫停與刪除確認、「線上」、「工作了 N 秒」、斷線檔案總管的「主機未連線」；F3：上傳到一半重啟 daemon，重連後自動重送，uploads 只多一個檔、SHA-256 相同，原生開啟面板開約 63 秒後選檔正常，主機回不來時 60.1 秒後出現繁中錯誤。F4 記為上游限制、不算不通過：剛印出的 OSC 8 連結點下去交給我們的開啟器；切到別的工作區再回來，daemon 收到 1 次 `subscribe_terminal_request`，連結變成實線、點不開，純文字網址照常；只切到別的 App 再回來不會重新訂閱，連結仍可點。
  - 審查與合併前守門（`integ0928-review.md`、`integ0928-gate.md`、`integ0928-gate2.md`）：第二次審查 blocker 0。第一次守門 no-go：缺 Android 的 S3b 與側欄切換和 F2 Gradle 建置，iOS S3 切回的原因不明，另有兩項流程偏離（owner 已接受）。補證（`integ0928-gatefix-android.md`、`integ0928-gatefix-ios.md`，Android 另補了 F1）之後，第二次守門 go。
  - 發現、還沒修：F3 最後失敗時三個平台都只跳約 3 秒的 toast，待上傳的附件同時被移除（第 21 節「還沒做」）；整個檔案是一個 `file.upload.request`、回應只等 60 秒（上游），連線慢時會逾時，逾時不算連線中斷、不會重送；重連時會短暫出現「無法連線」畫面（Android 每次約 0.2–0.8 秒、iOS 不到 0.04 秒），錯誤原文是英文的「Transport closed (code 1006)」「Stream end encountered」；桌面版 daemon worker 重啟後終端機分頁不見（重啟確認只說 Agent 會繼續執行），內建 daemon 停掉後主機頁的「重啟」停用、也沒有「啟動」。
  - 要實機或正式簽章才驗得到的：iOS 真的 APNs／FCM token 登記、推播送達、第二次啟動重新登記、TestFlight 的 production APNs 和正式版冷啟動；Android 正式簽章版（EAS `production`）在實機上的推播與點擊，這一輪的 F2 是本機 development 設定（`io.woowtech.smart.debug`）的 release 建置，沒有裝到模擬器；兩個平台正式版的中文名稱「渥屋智能」（這一輪只看了 Debug 版）；F3 在真的手機網路上的上傳速度（模擬器的速度跟著這台 Mac 的負載走）；桌面版 Developer ID 簽章與公證後的通知授權、橫幅、點擊與自動更新。上一輪列的其他實機項目（例如相機掃配對 QR Code）不變。不綁實機、還沒做的：Android 的「主機未連線」；CI 手動勾 Playwright 完整跑一次。

- 合併輪驗收（2026-09-27～28，整合分支 `woowtech/integration-0927` 的 `b103338e7`，第 16、20 節與「上游同步紀錄」）：main `a6d169ee3` 之後 126 個 commit，三條線一起驗。每一步的步驟紀錄和證據在 `~/.local/share/woowtech-smart/logs/integ0927-*`（`integ0927-<步驟>.md`），截圖在 `~/.local/share/woowtech-smart/shots/integ0927-*`。
  - 三條線：T1 通知路由（第 16 節），含 directory-sync 的 race 修正、三輪審查和 S3 open-intent 修正 `885ee8790`；metadata 政策（第 20 節），commit 與 PR 的 AI 產生關閉，守門另外抓複合、反射、解構和參數預設值的覆寫；挑選式上游同步 `836f1a9..d7b7016cc`，95 個 `cherry-pick -x`、`d8dd189b9` 的部分移植和 11 個 fork commit。合併 `24d70ea89` 沒有衝突，`b103338e7` 刪掉 #5079 合進來後照預期變紅的 T1 標籤見證。跟 main 比 464 檔、+24550／−4822，沒有二進位檔，`.github/` 沒動，金鑰掃描 0 筆。
  - 本機（`integ0927-merge.md`，`env -i`、只准連 loopback 的 sandbox）：守門 122/122；typecheck app、server、cli、desktop 各一次，commit hook 的 11 個 workspace 也過；App 38 檔 445/445（T1 203、路由 119、fork 推播／配對／relay／metadata 123）；server 33 檔 537/537；protocol 180/180；CLI 15/15；`format:check` 4675 檔、lint 401 檔 0 個 warning、0 個 error。
  - CI（`integ0927-ci.md`）：[run 36313608117](https://github.com/WOOWTECH/woowtech-smart/actions/runs/36313608117) 是第 5 次，手動、不勾 Playwright，commit `b103338e7`，成功，總時長 37 分 57 秒。有執行的 12 個 job 都過，最久的是 desktop-tests（ubuntu）37 分 32 秒和 server-tests（ubuntu）15 分 11 秒。Windows 兩個（沒開 `vars.WOOWTECH_CI_WINDOWS`）和 Playwright 四片照設計略過，不算通過。12 則 annotation 都是 Node.js 20 淘汰警告。
  - 平台矩陣（逐項結果表在各步驟紀錄的最後，「未測」都寫了原因）：
    - Android 模擬器（`integ0927-android.md`）：原生沒變，沿用 main `1f4b2b00f` 的 Debug APK，JS 從這個分支的 Metro 載入。通過：官網連結、繁中用語、配對連結的主機名稱、確認框的「取消」、commit「Update files」與命名關閉；T1 的 S1 三次、S2、S3 兩次加側欄切換、S4、S5（S1 仍閃 0.61–0.78 秒「工作區不可用」）；推播經 push.woowtech.io 和 FCM 真的送到模擬器，換成 English 後只收到 1 則英文通知；Claude 授權推播（1 個 Haiku 回合），通知只有「需要你的授權／點一下查看要求。」；release 建置（`assembleRelease`、debug 簽章）冷啟動點通知開到被推的 agent，沒有 dev launcher；daemon 啟動韌性 3 項（空 pid、非排程檔、BOM）。不通過：OSC 8 連結。未測：PR（要 GitHub 與 gh）、多選問題的「其他」、舊 PID 與 `daemon.log` 寫不進去（桌面版、iOS 驗了）。
    - iOS 模擬器（`integ0927-ios.md`）：Debug 重建，xcodebuild 16 分 02 秒。通過：官網連結、繁中用語、Expo 登記停用（4 次啟動都沒有「Failed to turn off Expo push registration」，exp.host 0 次）、配對連結的主機名稱、確認框的「取消」、commit「Update files」、daemon 啟動韌性 5 項；T1 的背景新工作區兩次（閃 0.33、0.32 秒「工作區不可用」）、同一連線的第二個新工作區、已知工作區、重裝後、S3 加側欄切換、冷啟動；英文主畫面名稱：標籤取 CFBundleDisplayName，正式版的「woowtech smart」完整顯示，Debug 的「woowtechsmart…」是截斷時拿掉空格。不通過：OSC 8 連結。未測：真的推播（模擬器拿不到 APNs／FCM token，T1 用 `simctl push` 只驗點擊導頁）、PR、多選問題的「其他」、上週日期（模擬器時鐘跟 Mac 走）。
    - Mac 桌面版（`integ0927-desktop.md`）：從這個分支重新打包，未簽章、`--dir`、arm64。通過：靜態檢查（沒有 relay.paseo.sh、名稱、bundle id、URL scheme、SDK 不在 app.asar）、新 home 的 relay 開啟、官網連結、繁中用語、確認框的「取消」、通知標題（繁中與 English）、命名不呼叫 provider、commit「Update files」、配對 QR、快捷鍵 3/3、daemon 啟動韌性 5/5（含舊 PID、`daemon.log` 寫不進去）、ACP 的 / 選單（`513f2a9ea`）、`e68553f75`。不通過：OSC 8 連結。測試通知只出現「通知顯示失敗」那一態：未簽章的版本 macOS 不詢問就拒絕通知授權。未測：PR、上週日期、封存與恢復、多選問題的「其他」。
    - 上傳的原檔名（`fbc83613c`）三個平台都通過；訊息日期（`28507224d`）只在 Android 驗過。
  - 審查與合併前守門（`integ0927-review.md`、`integ0927-gate.md`）：blocker 0，結論 go。不通過的只有 OSC 8（`dc9799f6f`，三個平台都點不開，純文字網址正常）。app.asar 沒有 undici 是測試預期不符：代理下載的修正在 pi 的分支，還沒合進來。
  - 發現、還沒修：Android 的檔案挑選器開超過約 50 秒再選檔，附件上傳失敗後無聲消失；本機 `assembleRelease` 不略過 lint 會失敗，因為 prebuild 把 iOS 的 CFBundleDisplayName、CFBundleName 寫進 Android 的中文資源（eas.json 都略過 lint）；繁中畫面還有英文：主機狀態「Online」、「工作區不可用」畫面的內文、「just now」、桌面版的「計畫」頁。
  - 要實機或正式簽章才驗得到的：iOS 真的 APNs／FCM token 登記、推播送達、第二次啟動重新登記、TestFlight 的 production APNs；iOS 正式版冷啟動（Debug 點通知冷啟動，啟動畫面之後約 3.5 秒全白）；Android 正式簽章版（EAS `production`，`e3c853df5` 改過 gradle 指令）在實機上的推播與點擊，這輪的 release 建置用 debug 簽章；兩個平台用相機掃配對 QR Code；桌面版 Developer ID 簽章與公證後的通知授權、橫幅、點擊（另外兩種測試通知結果和「需要你的注意」）與自動更新。不綁實機、還沒做的：CI 手動勾 Playwright 完整跑一次；真的重開機後的舊 PID（這輪是模擬的）。
  - 「接下來」的 T1 S3 Android 重驗就是上面 Android 的 S2、S3、側欄切換、S1、S5，已從清單拿掉。

- F11 SDK repair／retry：在 `b103338e7` 新基準重建 server 後，transport、runtime、managed repair、同 session retry、query、rewind、runtime-exit、error mapper、copy 九個定向檔合計 88/88，SDK 守門 5/5。測試使用隔離 HOME／CLAUDE_CONFIG_DIR／PASEO_HOME 與本機 synthetic SDK，沒有執行真 Claude 或外部下載；既有與新 generation 的相對依賴失敗快取、一次修復上限、pointer／symlink 邊界、失敗後下一則訊息和不重送舊提示均有定向案例。完整 typecheck 由提交 hook 另驗；GUI、公司代理與實際 asar 留待整合驗收。

- T1 S3 修正（2026-09-27，整合分支 `woowtech/integration-0926`，第 16 節 T1 S3）：
  - 紅：新測試的路由先照上游的讀法（合併的 params），7 個裡 3 紅、原因跟裝置一樣：S3 的工作區收到通知的 agent 之後又收到 S2 的 agent（pin 在後，等於聚焦它）；換到別的工作區收到 S2 的 agent，回到 S2 的工作區又收到一次；從 Open Project 點的 terminal 換工作區時跟過去。S2 和見證綠，見證的主機路由 params 跟 `logs/ultra-device-s3b.txt` 的 navstate 一樣。守門對上游的 `index.tsx` 紅在「must not read useGlobalSearchParams」。
  - 綠：`index.tsx` 改讀自己的 params、路由讀法跟著改之後，新測試 7/7、守門 1/1。
  - 突變（都照備份還原，`shasum` 相同）：只把 `index.tsx` 改回上游，守門紅、新測試 7/7（它不讀 `index.tsx`）；`index.tsx` 和測試的路由讀法一起改回合併的 params，守門紅、新測試 3 紅（同紅燈）；reader 丟掉所有意圖，新測試 4 紅（reader、S1、S2、terminal）。
  - 逐檔跑：新測試 7/7；既有的 11 個檔 239/239（`workspace-route-navigation`、`host-runtime-bootstrap`、`workspace-deck-retention`、`host-routes`、`notification-routing`、`notification-routing.woowtech-push`、導覽 store 的 `navigation`、`navigate-to-agent/resolve`、T1 的 `missing-workspace-directory-demand`、`directory-sync`、`host-runtime`）；`node --test woowtech/*.test.mjs` 122/122；App 的 typecheck、format（含 `format:check`）、lint 通過。沒跑 build、全套測試、裝置或模擬器，也沒有 fetch 上游。紀錄在 `/Users/elmolin/.local/share/woowtech-smart/logs/t1-s3-open-intent.md`。

- T1 審查修正第 3 輪（2026-09-27，整合分支 `woowtech/integration-0926`，第 14、16、20 節）：
  - 非 race 路徑：審查的突變「`releaseSubscriptions()` 不清已滿足記號」（上游的行）讓原本的 T1 25/25 照綠。新增三個案例：owner 在自己的 refresh 結束後才釋放、同一個連線再開第二個缺工作區路由（標籤關、開各一），以及已刪除或封存的工作區離開再回來。HEAD 綠；這個突變只紅這三個（工作區請求停在 1 次），其餘 27 綠。
  - 上游缺口的見證：假主機加上延後 agent 清單；agents、workspaces 的回覆改成只有帶 subscribe 的請求才開訂閱，跟真的 daemon 一樣（原本 plain fetch 也配訂閱 ID，「沒有 demand 就不訂閱」的修法會被算成剩 2 條，孤兒見證抓不到）。兩個見證都斷言現況，沒用 `it.fails`，因為它遇到任何失敗都算通過。套上 #5079 那一行（`connectionChanged` 裡的 `connectWorkspaceLabels()`）只紅標籤見證；讓 `fetchAgents`、`fetchWorkspaceSnapshot` 沒有 demand 時不訂閱，只紅孤兒見證（剩 0 條）。拿掉 fork 修法（main 的 `index.ts`）時 30 個裡 9 紅：原本 8 個加標籤見證。
  - 合併上游：merge-base `836f1a9c2`，`index.ts` 跟 upstream/main `d7b7016cc`（含 #5394）用 `git merge-file` 合併 0 衝突，fork 的 5 個 `woowtech smart:` 註解都在。用審查建好的 `d7b7016cc` 合併樹（跟 HEAD 不同、沒有衝突的 App 檔 254 個，T1 載入其中 47 個）跑新的 T1：29/30，只有標籤見證紅，符合設計。
  - `git-metadata.test.mjs`：用守門自己的 `policyOverrides()` 探測，兩種解構預設值、改名的解構、參數預設值都沒被標出。先加進應標出的清單（紅），再補解構和參數預設值的規則；另加兩個不應標出的寫法（沒有預設值的解構和參數）。5 個突變（拿掉規則、不看預設值、只看 name、只看 propertyName、不含參數）都紅在第 4 項，identity 綠，production 掃描仍是 []。
  - 不改的：archive／detach 只刪 `cancelLabel` 那一行時，上游的 `archive-subagent.test.ts` 4 紅、`detach-subagent.test.ts` 2 紅，理由寫進第 14 節。
  - 逐檔跑 T1 30/30（連跑 3 次，shuffle seed 11、4242 各一次）、`node --test woowtech/*.test.mjs` 121/121，format（含 `format:check`）、lint 通過。沒跑 build、commit hook 以外的 typecheck、全套測試、裝置或模擬器，也沒有 fetch 上游。紀錄在 `/Users/elmolin/.local/share/woowtech-smart/logs/ultra-fix-round-3.md`。

- T1 審查修正第 2 輪（2026-09-27，整合分支 `woowtech/integration-0926`，第 16 節 T1、第 20 節）：
  - 合併上游的模擬範圍：用 `git merge-tree` 把 HEAD 分別和 upstream-main（`d6861f81e`）、upstream/main（當時是 `bbf8cce3f`；2026-09-27 11:43 fetch 後前進到 `d7b7016cc`，見第 3 輪）合併，`packages/app/src` 底下跟 HEAD 不同、沒有衝突的檔（192／202 個）在 scratch 用 vitest 的 resolve 蓋上去，T1 實際載入其中 38 個。原本的 agent tab 案例在兩棵合併樹都是 23/24，卡在等訂閱歸零（上游 #5040）。改用 `timeline.dispose()` 後，HEAD 和兩棵合併樹都 24/24；三棵拿掉 fork 修法的樹（HEAD 和兩棵合併樹）都是同樣 7 紅，這個案例紅在 race 斷言。「遞增搬到 `setDemand`」突變在 HEAD 和合併樹各紅這一個案例。
  - 失敗後有 owner 加入就重試：新案例「hook 持有時 refresh 失敗，開側欄會重試」先紅（工作區請求停在 1 次），`setDemand` 加上 else 分支後 25/25。拿掉分支、改成釋放時才 refresh 兩個突變都紅這個案例；不看連線狀態的寫法 25/25（在線時等價）。兩棵合併樹 25/25；拿掉 fork 修法的 HEAD 和兩棵合併樹都是 8 紅（原本 7 個加這個）。用 `git merge-file` 合出的 `index.ts` 跑上游版 directory-sync 23/23、host runtime 72/72；HEAD 的 directory-sync 18/18、host runtime 72/72、側欄清單 3/3、`use-projects` 2/2。審查的 fuzz（真實 HostRuntimeStore 上的隨機交錯）1000 個 seed，以及加上失敗注入和專案清單的 1000 個 seed 都綠，單一序列最多 6 次工作區請求（改前 5 次，上限 22 次）。守門第 4 項：拿掉分支、改成只讀 cache、條件不看 `demanded` 三個突變都紅；寫成獨立的 if、不看連線狀態兩種等價寫法照綠；「釋放時才 refresh」守門抓不到，由 vitest 抓。
  - 接線：畫面傳給 hook 的 descriptor-presence 從 `workspaceDescriptor !== null` 改成 `Boolean(workspaceDescriptor)`。改之前，把 `selectWorkspace` 缺工作區時的回傳改成 `undefined` 的突變讓 `selectors.test.ts` 19/19、T1 25/25 都綠，hook 卻永遠不會 acquire；看真值之後就不再依賴 `null`。守門先改期待值（紅），再改畫面（綠）；改回 `!== null`、改成 `!== undefined`、`!!`（等價但字面不同）、固定 `false` 四個突變都紅在第 1 項。hook 自己的 `useEffect` 前加 early return，第 1 輪的守門 3/3 綠；第 2 項補上後，early return、包進 if 區塊、`&&`、try、callback 五個突變都紅，effect 之後的 return 照綠。這個守門的突變連同第 4 項共 20 個，全部符合預期。
  - `git-metadata.test.mjs`：用守門自己的 `policyOverrides()` 探測，`??=`、`||=`、`&&=`、別的物件的 `x.name ?? <fork policy>`、`defineProperty`、`Reflect.set`、computed key、class field、getter 12 種寫法原本都不會被標出。先把其中 9 種，連同本來就會標出、用來守去重的字串鍵，加進應標出的清單（紅），再補規則：複合賦值一律標出、例外只限 `=` 且來源是 `options.<同名>`、字串寫出的 policy 名稱也算（`x["name"]` 的讀取不算）、getter 和有值的 class field 也算，另加 4 個不應標出的寫法（interface 成員、沒有值的 class field、呼叫、用中括號讀）。production 掃描仍是 []，探測的 17 種寫法全部符合預期。守門自身的 9 個突變（只看 `=`、例外不限運算子、例外不限 `options`、拿掉 getter、拿掉 class field、沒有值的 field 也標、拿掉字串規則、中括號讀取也標、拿掉去重）都紅在第 4 項，identity 綠。
  - 上游既有的兩個缺口（第 16 節 T1 新增的兩點）用審查的 race 測試在現行 HEAD 重跑確認：descriptor 先到時，開側欄後標籤請求 0 次、狀態 none，pull-to-refresh 後才 online，agent 清單先到的順序正常；同一個 tick 內 acquire 再 release 三輪，每輪都剩 agents、workspaces 訂閱各一條、events 0，下一個 demand 會換掉，全部釋放後歸 0。只記在 README，不改程式。
  - 逐檔跑 T1 25/25（連跑 3 次，另用兩個 shuffle seed）、directory-sync 18/18、host runtime 72/72、側欄清單 3/3、`use-projects` 2/2，`node --test woowtech/*.test.mjs` 121/121，format（含 `format:check`）、lint 通過。全 glob 有一次在 `coexistence.test.mjs` 出現 node test runner 的「Unable to deserialize cloned data」，單跑 7/7，重跑全 glob 121/121。沒跑 build、commit hook 以外的 typecheck、全套測試、裝置或模擬器。紀錄在 `/Users/elmolin/.local/share/woowtech-smart/logs/ultra-fix-round-2.md`。

- T1 審查修正第 1 輪（2026-09-27，整合分支 `woowtech/integration-0926`，第 16、17、18、20 節）：
  - 合併上游後的同步點：把 HEAD 和 upstream-main 合併出的 `directory-sync/index.ts`、`agent-replica.ts`、`workspace-labels/index.ts` 在 scratch 用 vitest 的 resolve 蓋上去，原測試 19/22，3 個紅都在「標籤請求數到 1」之後（#5079 讓連線時先要一次標籤）。同步點改成 `heldLabelRequests()` 後，現行 HEAD 和這個三檔合併版都 24/24；兩邊拿掉 fork 修法都是同樣 7 紅。這只模擬了三個檔，沒有包含上游 #5040；整個 App 的合併結果是 23/24，更正見第 2 輪。
  - 新增兩個案例：從缺工作區 A 切到 B、A 的釋放讓 refresh 失敗；agent tab 是最後離開的 demand。「只在成功時再 refresh」和「遞增搬到 `setDemand`」兩個突變原本 22/22，現在各紅對應的一個。審查的 13 個 directory-sync 突變全部被抓，identity 對照 24/24。
  - 守門：`workspace-directory-demand.test.mjs` 加 directory-sync 修法的原始碼守門，21 個變體都符合預期：14 個應紅的都紅在新項目、訊息對得上；合併上游版、`++`、條件寫成一行等 5 個應綠；「多一個檢查前的清除」和「只在成功時再 refresh」刻意交給 vitest。`git-metadata.test.mjs` 補簡寫屬性和成員賦值；照字面加成員賦值會把 production `workspace-auto-name.ts` 的建構子接線當成違規，所以只放行 `x.name = options.name ?? <fork policy>`，6 個突變都紅。這一輪的例外其實只比對成員名稱（任何物件的同名成員都放行），也沒檢查 `??=` 這類複合賦值，第 2 輪修正。
  - 逐檔跑 T1 24/24（連跑 3 次）、directory-sync 18/18、`node --test woowtech/*.test.mjs` 120/120，format、lint 通過。`index.ts` 只改註解，沒重跑 host runtime 和側欄。沒跑 build、commit hook 以外的 typecheck、全套測試、裝置或模擬器。紀錄在 `/Users/elmolin/.local/share/woowtech-smart/logs/ultra-fix-round-1.md`。

- T1 race 修正（2026-09-27，整合分支 `woowtech/integration-0926`，第 16 節 T1）：`missing-workspace-directory-demand.test.ts` 新增 8 個案例。先紅的五個：唯一 demand 在 refresh 等標籤時離開後，側欄、第二則通知路由和上游的側欄重開都停在 1 次請求、拿不到新工作區；tab 的 route demand 加入那次 refresh 後剩 0 條訂閱、沒有再 refresh；pull-to-refresh 失敗後 route demand 不 refresh。改 `directory-sync/index.ts` 後 22/22。首次失敗不自己重試、已刪除工作區每個連線一次、訂閱逾時（fake timers 推 60 秒，client 斷線）重連一次，這三個到場就綠，用突變確認會失敗；假主機超過 10 次工作區請求就不回，refresh 迴圈會變成斷言失敗而不是卡住（原本 60 秒被強殺）。offline 案例改成直接斷言請求數：require-online 突變原本 5 秒 timeout，改後 1.1 秒「expected +0 to be 1」。接線守門：舊版放過 if 區塊和 early return，新版對拔掉、if 區塊、單行 if、&&、?:、early return 六種都紅。revert 整個修法或其中任一段、cleanup 不釋放、effect 不回 cleanup、有 descriptor 仍持有、取得後立刻釋放、失敗也記滿足、兩種迴圈，全部 exit 1，每次用 sha256 確認改回原檔。逐檔跑 directory-sync（18、10、5、7）、host runtime 72、timeline replica 14、sidebar（3、3、40）、route（7、10、8）、notification routing（10、4）和 `node --test woowtech/*.test.mjs` 119/119 都綠，format、lint 通過。沒跑 build、commit hook 以外的 typecheck、全套測試、裝置或模擬器；Android 修後驗收仍待排。紀錄與原始 log 在 `/Users/elmolin/.local/share/woowtech-smart/logs/ultra-t1fix.md`。

- C-022 修正與盤點 checkpoint（2026-09-26）：Session 的 ON prompt 測試與通知回饋舊期待先紅後綠；PR 空 body 先以精確期待驗紅，再由真實 CheckoutSession／本機 bare remote／typed forge port 驗綠，手填與部分手填不變。專案設定停用文案與台灣用詞同步守門。已逐檔、單 worker 驗過 15 個 server 檔（509 passed、4 個既有 skip）及 3 個 App 檔（39 passed）；7 個突變均被攔截並還原。較廣的 import／process 可達候選不代表實際走 gate；隔離 loopback／臨時 daemon 與外部 forge／真 provider／Playwright 分開列未執行，不宣稱候選全部綠。清單、原始 log 與限制見 `/Users/elmolin/.local/share/woowtech-smart/coord/reports/C22-test-inventory.md`、`C22-implementation.md`。未跑 build/typecheck、整 workspace suite、外部 API、裝置或程序管理；測試沒有新增 auth skip。

- C-017 review a–g（2026-09-26）：移除 sibling src 型別引用、去除通知描述重複首句、只提高 host-label 首例上限、搬移 F5 OFF/positive-control 到 fork 測試、補 production caller AST 守門、用最新翻譯 ref 維持通知 callback 身分、補子 Agent Cancel 與通用 Confirm 預設。a/b/c/d/f/g 先有預期紅燈；e 注入異地 alias caller 驗紅後刪除，另驗 namespace／間接引用等案例。20 個定向突變均 exit 1 且已還原；還原後 App 定向 51/51、server 3/3、相關 node 守門 14/14，format/lint 通過。上游命名測試相對 `836f1a9` 只多一行 ON 注入。c 的紅燈是 timeout 契約守門，不以 sleep 模擬負載；f 的訂閱穩定性由 source guard 檢查，語言內容另有行為測試。未跑 build/typecheck、完整套件、GUI、裝置或外部服務；h 的 probe wrapper 搬移未做，不影響 a–g。完整命令與原始證據在 `/Users/elmolin/.local/share/woowtech-smart/coord/reports/C17-review-implementation.md`。

- F8-min 停用 commit／PR AI 產生（2026-09-26）：server 先紅，確認預設路徑仍讀 diff、列舉 provider；接 gate 後 fork 行為 11/11、上游 ON 行為 6/6。App copy 先紅後綠 8/8；相關 node 守門 6/6。分別移除 commit gate、移除 PR gate、policy 改 ON、factory 繞過預設 policy，行為測試與守門均 exit 1；production 注入 ON 的突變由接點守門抓到。還原後同組測試全綠。`npm run format:files`、定向 `npm run lint` 與 `git diff --check` 通過；依 C-017 資源限制未跑 build/typecheck、全套測試、裝置／模擬器、真實 provider 或外部 forge。原始紀錄與限制見 `/Users/elmolin/.local/share/woowtech-smart/coord/reports/F8-min-implementation.md`；本切片不含 C-017 第 2 項或 T1。

- F5-min 停用工作區自動命名（2026-09-26）：先紅確認 directory/worktree 仍排程，接入預設 OFF policy 後真實 service 測試 3/3；OFF 的 scheduler、generator、snapshot、instructions、structured generation、設定讀取與命名寫入全部零呼叫，另用明確 enabled 的測試 policy 驗證觀測 ports 能收到呼叫。上游 session 定向 7/7、MCP 定向 5/5，保留原斷言與手動 title 行為；fork 守門 3/3。拿掉 gate、policy 預設開啟、constructor 繞過預設 policy 三個突變都讓 service 與守門 exit 1，還原後 3/3、3/3。實作階段未跑完整套件、build、真實 provider 或網路測試；提交另由既有 hook 執行完整 typecheck。

- F7a 共用取消鈕（2026-09-26）：先紅確認繁中呼叫真正 renderer helper 仍送 Cancel，再改用既有 `common.actions.cancel`；沒有新增翻譯 key。定向 Vitest 4/4、繁中守門新增項 1/1。英文硬編碼、忽略 caller override、空字串 override 被當缺值、固定繁中不隨語言切換四個突變皆 exit 1；英文硬編碼也讓接點守門失敗，還原後 4/4、1/1。format/lint 通過；未跑 build/typecheck、Electron UI 或原生裝置驗收。

- F6 主機補名（2026-09-26）：先紅確認正常 server_info 到達後 label 仍是 serverId；補名後 fork 整合測試 11/11、配對守門新增項 1/1。移除 store 接點、rename 保護、身分檢查、連線世代檢查、hydration gate／補查、持久化、持續監聽、主機世代及卸載接點共 10 個突變均 exit 1；還原後 11/11、1/1。App 測試使用既有 unit 設定，未跑完整配對／host-runtime suite、build 或實機；提交時另由既有 hook 執行完整 typecheck。沒有新 probe 或外部網路。

- F3 追加修正 C-014（2026-09-26，F4 之後）：先紅確認逾時會 close、三態字串被舊布林邏輯當 success，以及缺少三態文案，再修正。生命週期／測試回饋／共用 copy 定向 Vitest 25/25，桌面接點守門 3/3。timeout close、release、late click、late show 清引用、錯誤 settlement、三個 UI 結果、舊布林推定成功、IPC 布林契約、probe 接點、畫面接點、timeout 文案、語言 fallback 共 14 個突變皆 exit 1；還原後 25/25、3/3。未跑 typecheck/build 或 Electron UI，實際 macOS 通知仍待另驗。

- F4 桌面 Agent 通知標題（2026-09-26）：先驗缺少文案 key 與原 sender 仍傳英文的紅燈，再接 renderer reason 翻譯。helper／共用 fork copy 定向 Vitest 11/11、桌面通知守門 3/3；移除接點、移除語言依賴、移除 error 抑制、改 body、讓簡中套繁中五個突變皆 exit 1；還原後 11/11、3/3。format、lint 通過；未驗實際系統橫幅，未改手機推播、protocol 或 daemon。

- F3 桌面通知回饋（2026-09-26）：permission 的 supported→granted、request 的 browser→granted、sender 的 show()→true、unknown 禁止測試四個行為先紅後綠。定向 Vitest 三檔 24/24；fork 接點守門 2/2。送出接點、permission、unknown 按鈕、失敗文案與 show 後清掉 click listener 共五個突變均 exit 1，逐項還原；還原後守門 2/2、生命週期 7/7。審查再補 optional native bridge 的 unknown 邊界、文案確切值／英文 fallback／placeholder 與既有翻譯政策，兩檔 20/20；再做五個突變均 exit 1，還原後 20/20。沒有啟動 Electron、沒有檢驗簽章產物或實際通知橫幅；typecheck 由提交者執行。

- T5（C-007，2026-09-26）：新增專案／主機選擇器文案、繁中 Host 術語完成定向紅→綠驗證；術語、placeholder、主要新增專案文字與主機搜尋選項的突變都被測試擋下並已還原。`node --test woowtech/zh-tw.test.mjs` 檢查產生器同步與技術字保留；定向 Vitest 覆蓋 `add-project-flow/model.test.ts`、`components/hosts/host-picker.test.tsx`、`i18n/woowtech-copy.test.ts`、`i18n/zh-tw.test.ts`。實作階段只跑限定格式／lint，提交另由既有 pre-commit 執行完整 typecheck；未建置、執行完整測試套件或 UI／裝置驗收。iOS、Android 與桌面 Browse 的實際畫面和語言切換仍待獨立驗收。

- 里程碑 0，兩個平台的模擬器實測都通過：iOS 在 2026-09-23，Android 在 2026-09-24。
  App 連上 dev daemon 後，Claude 和 Pi 都在沙盒專案裡成功執行了 Shell 和 Read，熱重載也正常，兩個平台看得到同一批專案。
- 拿掉本地語音：語音相關 37 個測試、設定相關 82 個測試全部通過。用乾淨設定啟動 daemon，沒有下載模型，也沒有啟動語音 worker。
- Claude SDK：載入器 4/4、`claudeQuery` 4/4、相關的 agent 和 rewind 測試 22 個全部通過。
  把 SDK 從 node_modules 移走後實際跑了一輪 Claude 對話：SDK 自動下載、通過驗證，回覆也正確。
- 更新來源：daemon 自我更新相關測試 17 個、App 更新相關測試 49 個全部通過，`update-sources.test.mjs` 2/2。
  防回歸檢查另外用三種寫法驗證過會失敗：平台專屬的 publish 指向原版、`publish: github` 單行簡寫、清單寫法。
- 共存：daemon 預設資料夾與 port、深層連結、daemon 接受的桌面版來源（smoke 測試實際啟動 daemon 驗證）、診斷報告遮罩都有行為測試；
  打包相關測試實際執行 `bin/paseo`，確認能透過 `woowtech smart Helper.app` 啟動 CLI。桌面版 378、App 154、server 85、protocol 37、CLI 12 個測試全部通過。
- 說明與求助連結（2026-09-24）：新測試都先紅後綠。
  9 種突變全部被抓到：帶回 Discord、paseo.sh 說明、贊助連結、上游的更新紀錄，開啟器放行任何協定或拿掉 mailto，翻譯缺語言或沒套用。
  網頁版用繁體中文實測：說明選單的「LINE 官方帳號」開 LINE、「寄信給客服」開 mailto；關於頁的 LINE 按鈕和更新紀錄的外部連結也都正確。
- 品牌綠（2026-09-25）：`brand-colors.test.mjs` 分兩輪，都先紅後綠。第一輪紅燈指到 `index.html:80` 的焦點框，第二輪指到 `theme.ts:777` 的代表色。
  2 種突變都被抓到：焦點框改回 `rgba(32, 116, 74, 0.8)`、深色連結色改回上游的 #7ccba0。`theme.test.ts` 12/12 通過。還沒在瀏覽器裡實際看過焦點框。
- Relay 預設關閉（2026-09-25）：`config-relay.test.ts` 改寫和新增的 3 個測試先紅後綠，紅燈都是 `expected true to be false`，全檔 24/24；`relay.test.mjs` 先紅後綠，2/2。
  2 種突變都被抓到：改回上游「沒寫就開」的規則、忽略 `config.json` 的 `enabled: true`。config 11、persisted-config 44、daemon-config-store 34、relay-runtime 2、daemon-session 11 個測試全部通過。
  還沒實際啟動 daemon 確認它不再連到 relay.paseo.sh。後來有了自己的 relay，改成預設開啟，見下面的「自己的 relay」。
- 更新下載快取（2026-09-25）：`coexistence.test.mjs` 先紅後綠，紅燈是 electron-builder 算出 `'@getpaseodesktop-updater'`，跟官方 Paseo 的 `app-update.yml` 相同。
  突變被抓到：拿掉 `extraMetadata`、改在 `publish` 設 `updaterCacheDirName`，electron-builder 照樣算出上游的名稱。`auto-updater` 12、`updater` 5、`desktop-packaging` 11 個測試通過，`update-sources.test.mjs` 2/2。
  沒有實際打包，是用 electron-builder 自己的函式確認 mac、Windows、Linux 的 `app-update.yml` 都會寫 `io.woowtech.smart.desktop-updater`。

- CLI 改名第一部分（2026-09-25，分支 `woowtech/cli-rename`）：指令名、CLI 輸出、桌面版安裝 CLI、登入 shell 環境、行程名。新測試都先紅後綠。
  - 紅燈原因：桌面版把官方 Paseo 的 `paseo` 連結當成已安裝、裝成 `paseo`、rc 註解寫 Paseo；CLI 程式名是 paseo，說明有 138 行上游名字，錯誤沒有改寫；Hub 精靈 6 個案例；直接印出的提示 20 行、CLI 自己寫的產品名 19 行；daemon 訊息 2 個測試和 3 行；登入 shell 的 `~/.paseo` 會滲入，還會蓋掉 App 自己啟動時帶的值；行程名是 `Paseo Supervisor`。
  - 14 種突變都被抓到：安裝狀態改回只看檔案在不在、目標檔名改回 paseo、hooks 不跟 `PASEO_CLI`、OpenCode 外掛改名、改寫規則放寬成任何小寫字、拿掉 `renderError` 的改寫、Hub 停止訊息不改寫、拿掉 `applyCliBrand`、拿掉說明改寫、pair 提示改回、onboard 歡迎詞改回、daemon 訊息改回（兩處）、只丟 `PASEO_HOME`、Daemon 行程名改回。
  - 跑過的測試：protocol 5、CLI 14 檔 86 個、desktop 8 檔 48 個、server 5 檔 41 個；守門測試 cli-name 6、coexistence 5、names 5、help-links 1、update-sources 2、brand-colors 1、relay 2。
  - 沒跑的：CLI 的 e2e（`tests/17-onboard.test.ts` 只改了預期值）和桌面版打包 smoke。沒有實際打包，也沒有在真的 HOME 裡安裝 CLI。
- CLI 改名第二部分，agent 技能（2026-09-25，分支 `woowtech/cli-rename`）：新測試都先紅後綠。
  - 紅燈原因：
    - 只改名、還沒改內容的產出有 78 行指向官方 Paseo（help 25、plugin 26、主技能 19、其他 8）。
    - daemon 的技能清單是上游的 `paseo*`，`woowtech-smart` 沒有裝；開發路徑指向 repo 的 `skills/`；`build:lib` 複製 `../../skills`。
    - 官方舊名被算成已安裝、出現在刪除確認、被解除安裝刪掉，我們自己的舊名反而留著。
    - 儲存時暫存在 `.paseo-skills-transaction-*`；官方中斷的交易讓我們的技能操作失敗（「Cannot safely recover interrupted skills transaction」）。
  - 9 種突變都被抓到：拿掉 6767 的改寫、手改產出、上游改了手寫段落、開發路徑改回、`build:lib` 改回、舊名不經 `brandSkillName`、交易前綴改回、隔離區前綴改回、拿掉 `Paseo Hub` 例外。
  - 跑過的測試：守門 skills 6、cli-name 6、coexistence 5、names 5、help-links 1、update-sources 2、brand-colors 1、relay 2、icons 5；server orchestration-skills 6 檔 99 個（1 個上游原本就 skip）；desktop-packaging 11。
  - 實際跑了 `build:lib` 的複製步驟：worktree 的 `dist/server/skills` 跟 `woowtech/skills` 完全相同。
  - 沒跑的：zh-tw 守門（worktree 沒有裝 `woowtech/tools` 的 OpenCC）；沒有打包桌面版，也沒有在真的 HOME 裝技能。
- CLI 改名第三部分，App 文字和守門（2026-09-25，分支 `woowtech/cli-rename`）：
  - 紅燈原因：10 種語言的「完整狀態」說明都顯示 `paseo daemon status`；設定的命令列那一列找不到 `woowtech-smart`。
  - 突變都被抓到：翻譯不套 `withCliCommand`、指令名只在安裝後顯示。
  - 新的守門檢查先用突變確認會失敗，9 種都被抓到：`createCli()` 不套 `applyCliBrand`、`renderError` 不改寫、`i18next.ts` 不套 `rebrandResources`、安裝目標改回 `paseo`、安裝狀態改回只看檔案在不在、登入 shell 的 `PASEO_HOME` 照單全收、舊名不經 `brandSkillName`、交易前綴改回、desktop 多一句 `Run paseo daemon start`。
  - Hermes 支援 `withCliCommand` 用的 lookbehind：用 RN 0.81.5 內附的 `hermes` 實跑過，字面值和 `new RegExp` 都正確，手機 App 載入翻譯時不會出錯。
  - 跑過的測試：守門全部 40 個（含 zh-tw）；這個分支改過的單元測試 protocol 1 檔 5 個、App 2 檔 11 個、CLI 4 檔 21 個、desktop 3 檔 18 個、server 6 檔 85 個（1 個上游原本就 skip）；完整 typecheck。
  - 守門的桌面版安裝在暫存 HOME 跑，跑完確認真的 `~/.local/bin`、shell 設定檔和三個技能資料夾都沒有多出東西。
  - 沒跑的：CLI 的 e2e 和桌面版打包 smoke（同第一部分）；沒有在瀏覽器或桌面版裡實際看設定頁。
- CLI 改名審查（2026-09-25，分支 `woowtech/cli-rename`）：
  - 發現上游 CLI e2e 還預期 `paseo daemon restart`：`tests/32-daemon-set-password.test.ts` 和 `03-daemon.test.ts`，已改。32 先紅後綠（實跑 3/3），`set-password.ts` 改回上游時再次失敗；03 沒跑。
  - 另外兩項突變確認新測試會失敗：`login-shell-env.ts` 改回上游，`login-shell-env.daemon-target.test.ts` 2/2 失敗；`operations.ts` 改回上游（舊名不經 `brandSkillName`），server 的技能 `coexistence.test.ts` 3/7 失敗。
  - 跑過的測試：守門 10 檔 40 個；分支改過的單元測試 16 檔逐一跑；相關的上游測試（CLI 說明、錯誤輸出、Hub、daemon 指令、i18n、技能、hooks、登入 shell、桌面版 daemon 管理）逐檔跑；完整 typecheck。全部通過。
  - 真實 HOME 檢查過：`~/.local/bin`、shell 設定檔、`~/.agents` 和 `~/.claude` 的技能資料夾都沒有多出東西。
- 驗收發現修正（2026-09-25，分支 `woowtech/fixes`，已合進 main）：新測試都先紅後綠，每一項的突變都被抓到。
  - 紅燈原因：iOS 短名稱是 `$(PRODUCT_NAME)`；更新紀錄 404 得到 `error` 而不是 `empty`；設定頁在繁中仍顯示英文；繁中句子裡的英文名詞 255 個、整句英文 141 個；啟動 agent 的環境漏出 16 個工作階段變數，Pi、OMP 和用 node 執行的 Claude 收到 `CLAUDECODE` 和 `CLAUDE_CODE_MESSAGING_TOKEN`；`build-android.sh` 的 7 個新測試有 6 個紅。
  - 繁中重新產生後改了 404 個值（詞彙 263、整句 141），逐條看過。
  - 獨立審查把正式碼換回 main 版，做了 7 個還原檢查，新測試都失敗、原因正確。審查另外修了 3 項，都先紅後綠：詞彙規則不動檔名和網域、「已連線」、短名稱守門不受舊的 `ios/` 影響。
  - 在暫存副本 prebuild iOS 兩個版本：Info.plist 的 `CFBundleName` 是「woowtech smart」，zh-Hans／zh-Hant 是「渥屋智能」，`PRODUCT_NAME` 不變。
  - 跑過的測試：App 9 檔 70 個；server 相關 9 檔 214 個（1 個 win32 限定的略過）；`build-android.test.mjs` 7 個。合進 main 時完整 typecheck 通過，守門 11 檔 46 個全過。
  - 沒做的：還沒在模擬器或實機上看過這些畫面；還沒從 Claude Code 裡實際啟動 daemon、檢查 agent 拿到的環境。
- 自己的 relay（2026-09-25，分支 `woowtech/services`，第 11 節）：新測試都先紅後綠，每一項都做了突變。
  - Worker 設定：`relay-worker.test.mjs` 先紅（`wrangler.woowtech.toml` 不存在）。突變都被抓到：加上 `PASEO_RELAY_UPSTREAM`、改回上游的帳號和網域、relay 的 e2e 換回上游的設定。
  - relay 的 e2e 在只准連 loopback 的 `sandbox-exec` 裡跑：用上游的 `wrangler.toml` 時，Worker 要轉到 Fly、被擋，60 秒內 WebSocket 起不來；改用 `wrangler.woowtech.toml` 後 3/3 通過，wrangler 列出的綁定只有 `env.RELAY`，log 有 `[Relay DO] v2:server(control) connected`。
  - daemon 預設：config-relay 5 個、persisted-config 1 個、pairing-offer 1 個測試先紅，紅燈是 `expected false to be true` 和 `relay.paseo.sh:443` 不等於 `relay.woowtech.io:443`；3 檔 70/70。突變都被抓到：沒寫 `enabled` 時改回關、新 home 寫回 `false`、改回上游「啟動時沒寫才開」的規則。
  - `daemon-config-store.test.ts` 有兩個上游測試靠新 home 預設關才成立，改成自己寫好狀態後 34/34。config 等 5 檔 59 個相關測試通過。
  - CLI：`pair.relay.test.ts` 對舊的 server dist 紅，`build:server` 後和 `pair.test.ts`、`next-command.test.ts` 共 5/5。用建好的 CLI 在暫存 home、sandbox 裡重跑 e2e 03 的 `daemon pair` 和 `daemon pair --json`：結束碼 0，配對連結指向 `relay.woowtech.io:443`、TLS。
  - 桌面版「停用中繼」：先紅（找不到按鈕）後綠 2/2；突變：拿掉接線、送出 `enabled: true`，都被抓到。i18n 3 檔 20/20。
  - 守門：`relay.test.mjs` 4/4，出貨原始碼的掃描先紅在 `host-picker.tsx:41` 的註解；`skills.test.mjs` 先紅（技能過時、help 沒提 relay.woowtech.io），重新產生後 7/7；`cli-name.test.mjs` 拿掉 relay 的例外後先紅在 `pair.ts:145`。全部守門 53 個通過 52 個，沒過的 zh-TW 守門是 worktree 沒裝 OpenCC。
  - 本機整合（腳本不進 repo）：sandbox 裡、暫存 HOME 和 PASEO_HOME，用 `wrangler dev --local --config wrangler.woowtech.toml` 跑 relay，用建好的 CLI `daemon run` 起 daemon，relay 開關用預設，只用 `PASEO_RELAY_ENDPOINT` 指到本機的 relay。新 home 的 `config.json` 是 `{"enabled":true}`，daemon.log 有 `relay_control_connected`，`daemon pair --json` 結束碼 0，`woowtech-smart --host <配對連結> ls -a --json` 經 relay 和 E2EE 連上 daemon；relay 看到 server(control)、client、server(data) 三條連線。跑了兩次，結果相同。
  - 沒做的：沒有部署，relay.woowtech.io 還沒有 DNS；沒有對真的 relay.woowtech.io 測試；CLI e2e 03 和 17 只改了預期值，沒跑（會連到 relay）；沒有模擬器或實機測試。
- 推播不帶內容（2026-09-25，分支 `woowtech/services`，第 16 節）：新測試都先紅後綠，每一項都做了突變。
  - 紅燈原因，依切片順序：交給 Expo 的推播是「Agent finished」加上回覆內容；權限要求也拿到完成的句子（前一片只做了完成）；terminal 的推播句子不對，還帶著 `cwd`；舊式工作區 ID（資料夾路徑）和自訂的 server ID 照送；語言判斷還不存在；terminal 的推播沒有 `reason`。
  - 到場就綠的（實作先寫了）：中文四種原因、不認得的原因、daemon 照 `LC_ALL` 選語言、本機訊息保留預覽。都用突變確認會失敗。
  - 突變都被抓到：`send()` 直接送原本的推播（12 個測試失敗）、權限當成「需要注意」、`cwd` 放行、工作區 ID 不驗格式、不讀 macOS 系統語言、把 `C` 當成語言、daemon 固定用英文、terminal 推播拿掉 `reason`、新版 App 的 attention 訊息改成通用句子、整個 daemon 不帶預覽。
    本機訊息那一項第一次用舊版 App 的連線測，改 `agent_attention_required` 的突變沒被抓到（舊版 App 走 `agent_stream`），所以改用新版 App 的連線。
  - 守門 `push-content.test.mjs` 3/3。三種突變都讓它失敗：`send()` 直接送原本的推播（中英文兩項，錯誤訊息裡看得到 agent 名稱、回覆、資料夾和工作區名稱）、`push/index.ts` 多一個直接呼叫 `sendPush` 的方法、`data` 原樣送出。
  - 實測語言判斷（這台 Mac 的系統語言是繁中）：shell 的 `LANG=C.UTF-8` 和完全沒有語系變數時都是「渥屋智能」和繁中，讀 `defaults` 約 10 毫秒；`LANG=en_US.UTF-8` 是英文。
  - 跑過的測試：server 4 檔 45 個（`woowtech-push-content` 24、`push/index` 2、`websocket-server.notifications` 7、`websocket-server.terminal-notifications` 12）；守門 `push-content.test.mjs` 3 個。
  - 沒做的：沒有真的送到 Expo，也沒有在手機上看通知和點通知導頁（這次不做實體手機測試）。
- 收尾四項（2026-09-25，分支 `woowtech/services`，第 12、15、17 節）：行為改動都先紅後綠，每一項都做了突變。
  - `onboard` 的框標題：`onboard.home-note.test.ts` 先紅，標題是「woowtech smart home」；改成「Daemon data folder」後 1/1。突變成「woowtech smart home folder」（之前審查建議的寫法）也紅。
  - 終端機環境：`terminal-parent-session-env.test.ts` 先紅，20 個工作階段變數全部進到終端機；綠 1/1，`terminal-cli-env`、Claude hooks 共 13 個也過。突變：終端機的清單拿掉上游四個，紅在 `CLAUDECODE` 等 4 個。守門 `agent-env.test.mjs` 3/3，把 `terminal.ts` 改回上游時紅。
  - daemon 的訊息：守門先紅，列出 20 行；上游測試改了預期值後先紅 7 個（pid-lock 5、wire-compat 1、git-metadata-generator 1）。改完 21/21，`session.test.ts` 的 PR fallback 1/1，守門 7/7。突變：PR 內文改回 Paseo，單元測試和守門都紅。相關的 10 個檔 229 個測試通過（4 個上游原本就略過）。
  - `lifecycle.e2e.test.ts`（第 12 節）：重建 server 和 CLI 的 dist 後跑一次，15 個通過、1 個 Windows 專用的略過，共 216 秒。上一輪驗收失敗的「managed two-home restart」這次通過。在只准連 loopback 的 `sandbox-exec` 裡跑，PATH 只有 node@22 和系統資料夾，沒有 claude、codex、opencode、pi、gemini、hermes，daemon 的可用性探測找不到東西可執行。每個 daemon 都在 `config.json` 關掉 relay（`daemon start` 會拿掉 `PASEO_RELAY_ENABLED` 這類設定用的環境變數），不會連任何 relay。跑完沒有殘留的 daemon 行程和暫存 home。
  - server 的測試、守門和 e2e 都用 `env -i` 的乾淨環境跑，這個 Claude Code 工作階段的變數不會進到測試，失敗時也不會被印出來。
- GitHub Actions（2026-09-25，分支 `woowtech/services`，第 18 節）：守門 `woowtech/workflows.test.mjs` 6 項，都做了突變。
  - 先紅後綠：兩個 Windows job 沒有變數的條件；`ci.yml` 有 push 觸發、沒有排程；`dorny/paths-filter` 沒有排除排程；RPM smoke 移除的是 `paseo`，electron-builder 算出的 deb 名稱是 `io.woowtech.smart.desktop`。
  - 到場就綠：workflow 清單（突變：多一個 `preview-deploy.yml`，紅）；不部署不發佈（突變：加一步讀 `secrets.CLOUDFLARE_API_TOKEN`、typecheck job 要 `contents: write`，都紅）。
  - 其他突變：拿掉桌面版 Windows job 的條件、加回 push 觸發、paths-filter 的條件改成排除手動、dpkg 改回 `paseo`，都紅。
  - 上游的 `scripts/ci-workflow.test.mjs` 8/8 沒改，CI 第一個 job 跑的三個 node 測試 27/27。全部守門 64 個通過 63 個，沒過的 zh-TW 守門是 worktree 沒裝 OpenCC。
  - 沒做的：Actions 還沒打開，沒有在 GitHub 上跑過，分鐘數是估計的。排程事件會讓 paths-filter 失敗，是照它讀事件內容的方式推斷的，沒有實際看過。Linux 的 dpkg、rpm 步驟在這台 Mac 上跑不了。
- `woowtech/services` 獨立審查（2026-09-25）：逐項對照 owner 的決定和程式，沒有發現行為上的問題。
  - 還原檢查：把正式碼換回 main 版，新測試都失敗、原因正確，換回後工作區乾淨。
    - `push/index.ts`：`woowtech-push-content` 11 個、`websocket-server.notifications` 1 個、守門 `push-content` 2 個失敗，送出的是「Agent finished」和 agent 的回覆。
    - `terminal.ts`：`terminal-parent-session-env` 失敗，20 個工作階段變數進到終端機。
    - `config.ts`、`persisted-config.ts`、`pairing-offer.ts`：`config-relay` 5 個、`persisted-config` 1 個、`pairing-offer.relay` 1 個、守門 `relay` 3 個失敗（`false` 不等於 `true`，`relay.paseo.sh:443` 不等於 `relay.woowtech.io:443`）。
    - `pair-device-section.tsx`：「停用中繼」的 2 個測試找不到按鈕。
  - 跑過的測試，都用 `env -i` 的乾淨環境、一次一個檔：server 13 檔 324 個、CLI 4 檔 6 個、App 4 檔 22 個；relay 的 e2e 在只准連 loopback 的 sandbox 裡 3/3，綁定只有 `env.RELAY`；CI 第一個 job 的三個 node 測試 27/27；完整 typecheck 通過。
  - 守門 64 個通過 63 個。沒過的 zh-TW 守門是 worktree 沒裝 OpenCC；產生器只讀 `zh-CN.ts` 和 `en.ts`，這個分支都沒動。
  - 沒跑的：`lifecycle.e2e.test.ts`，收尾任務在最後一次改它、重建 dist 之後跑過（15 通過、1 略過），`resolvePaseoHome({})` 的資料夾名稱確認是 `.woowtech-smart`；CLI e2e 03 和 17，會啟動真的 daemon 並連 relay。
  - 順手改的：`03-daemon.test.ts` 開頭的說明還寫著沒同意就不產生配對連結；第 11 節補上關掉 Workers Logs 時守門要一起改。
- 推播走 WoowTech 的推播中繼，protocol 和 daemon（2026-09-25，分支 `woowtech/push`，第 16 節）：新測試都先紅後綠；一到場就綠的都用突變確認會失敗。
  - 紅燈原因，依切片順序：`encodePushToken` 收下 `zh-CN`；`validateRelayNotifyBody` 不存在；server_info 的 `woowtechPush` 被 zod 剝掉；`woowtech-relay.ts` 不存在；Expo token 沒撤銷；同一支手機送兩次；410 沒撤銷；503 沒重試；連線被切、連不到時 `fetch failed` 直接丟出；中繼不回應時卡到測試逾時（30 秒）；400、403、413、429、502 沒有 log；debug 沒有手機的雜湊；沒注入 `deliver` 時推播打到 `https://exp.host/--/api/v2/push/send`；daemon 的 server_info 沒有 `woowtechPush`。
  - 沒注入 `deliver` 的那個紅燈會真的打 Expo，所以用只准連 loopback 的 `fetch` 當安全網跑（`NODE_OPTIONS=--import`，先用 `.invalid` 網址確認它在 vitest 的 fork 裡有效）。紅燈時被擋下的就是 `exp.host`，沒有任何請求離開本機。
  - 上一個工作階段留下的 P1 草稿（18 個測試）用 7 種突變確認：切最後一個冒號、上限改回 4096、UUID 不分大小寫、agent 和 terminal 都留、只認 `zh-TW`、`reason` 原樣送、不要求冒號，都被抓到。
  - 其他突變都被抓到：fixture 那幾組（agent 和 terminal 都留、送出 `title`、`error` 原樣送、ID 順序改變、App 端上限改回 4096）；送出器帶上 `title` 和 `cwd`；拿掉 store 撤銷失敗的保護；守門那邊把 `push/index.ts` 換回 main 版（預設送 Expo），守門 4/4 失敗。
  - 跑過的測試：protocol 3 檔 186 個（`woowtech-push` 151、`messages` 25、`ws-outbound` 10）；重建 server 的 dist 之後，server 7 檔 93 個（`woowtech-relay` 19、`woowtech-push-content` 24、`push/index` 2、`token-store` 3、`websocket-server.notifications` 8、`websocket-server.terminal-notifications` 12、`websocket-server.relay-reconnect` 25）；守門 65 個全過（`push-content` 4，zh-TW 守門也過）；每個 commit 的完整 typecheck。
  - 兩個 package 的測試檔不在 typecheck 範圍，新測試檔另外用 `tsc` 檢查過，沒有錯誤。
  - 沒做的：沒有連真的 push.woowtech.io（還沒部署）；沒有實機；App 端還沒做。
- 推播，App 端（2026-09-25，分支 `woowtech/push`，第 16 節）：
  - iOS 建置探路（分支 `woowtech/push-ios-spike`，cherry-pick 進來）：設計首選的 SPM 加 dynamic frameworks 在 `pod install` 就失敗（ExpoModulesCore 是 static library）；CocoaPods、static、`forceStaticLinking` 在模擬器建置成功（xcodebuild 19 分鐘，137 個 pod），App 能啟動，log 裡沒有 Google、Firebase、APNs 或 Expo 的主機。paste-input 的 bridging header 要 static，是建置前看產生的專案時發現的。
  - 新測試都先紅後綠：本分支 App 新增 8 檔 46 個測試，連同相關的舊測試 36 檔 178 個通過。突變都被抓到：拿掉 `woowtechPush` 閘門、先撤銷再註冊、權限被拒時撤銷、語言訂閱、token 更新訂閱；autolinking 拿掉 `ios = null`、拿掉展開套件設定、拿掉外掛的 plist 判斷；點擊資料改讀巢狀的 `body`。
  - autolinking CLI：有 plist 時 iOS 18 個模組（含 RNFB 兩個和「[RNFB] Core Configuration」），變數指向不存在的檔時 16 個；Android 三種情況都是 16 個，跟 main 一樣。`expo config --type prebuild` 兩個變體的 plist、外掛和 build properties 都正確。
  - Metro 追蹤（從 `fcm-token.ios.ts` 出發）：包裝前 iOS 會拉進 Firebase JS SDK 6 個檔（約 147 KB 原始碼），包裝後 0 個。
  - 沒做的：實機（FCM token、推播顯示、點擊導頁、權限提示的時機）、真正的 iOS bundle 和 IPA 大小。
- 推播的守門（2026-09-25，分支 `woowtech/push`，第 16 節）：`woowtech/push.test.mjs` 6 項，在乾淨環境（`env -i`、Node 22）和只准連 loopback 的 `sandbox-exec` 裡跑。每一項都用突變確認會失敗，每次只改一個地方，改完用 sha256 確認還原：
  - `push/index.ts` 換回 main 版（上游的 Expo 送出器）：請求打到 `https://exp.host/--/api/v2/push/send`，被守門的 `fetch` 在本機接住，沒有請求離開本機。
  - 送出器的本文多帶 `data`：紅在四個欄位；再讓 `send()` 不經 `toRemotePushPayload`：紅在 `cwd`；再帶上標題和內文：紅在標題。只拿掉 `toRemotePushPayload` 時照樣綠，送出器本身只送四個欄位。
  - `websocket-server.ts` 拿掉 `woowtechPush: true`、`messages.ts` 拿掉 schema 的欄位：都紅。
  - `index.native.ts` 換回 main 版、`host-runtime.ts` 多一行引用上游的 `subscriptions.ts`、`woowtech-subscriptions.ts` 多一行 `getExpoPushTokenAsync`：都紅。
  - `react-native.config.js` 清空，或讓它丟錯（autolinking 會當成沒有設定）：紅在 Android；拿掉 `ios = null`：紅在沒有 plist 的 iOS；`platforms` 只寫 `android: null`：紅在 build phase。
  - fixture 移走：紅；FCM token 的上限改回 4096：紅在 513 字元的案例。
  - knip：`npm run knip` 在 Expo 外掛當掉（main 也一樣），所以分 workspace 跑。改 `knip.json` 之前，server 報 `push-service.ts` 的 `PushService` 沒人用，App 報 `subscriptions.ts` 是沒用的檔；改了之後兩個都不報，其他結果不變。
- 配對連結直接叫起 App（2026-09-25，分支 `woowtech/pairing-scheme`，第 19 節）：行為改動都先紅後綠，到場就綠的都用突變確認會失敗。
  - 紅燈原因，依切片順序：新 home 和沒給 `app.baseUrl` 的連結開頭是 `https://app.paseo.sh/`；寫著上游預設（兩種寫法）的 home 和重新載入後照用上游網址；CLI 的 `daemon pair` 對舊的 server dist 也是 `https://app.paseo.sh/`；「貼上配對連結」的範例是 `https://app.paseo.sh/#offer=...`；新 home 的 CORS 白名單有 app.paseo.sh，daemon 對它回 CORS 標頭；守門的出貨原始碼掃描紅在 `onboard.ts:123` 和 `connection-offer.ts:49` 的註解。
  - 到場就綠的：消費端（`OfferLinkListener` 用的匯入、掃描器、「貼上配對連結」、protocol 的解析、CLI 的遮罩）本來就只找 `#offer=`；自己設的 `app.baseUrl` 和 `PASEO_APP_BASE_URL` 照用；dev 的 CORS 設定。突變都被抓到：只收 https 連結（protocol、貼上、掃描）、用 URL 類別讀 fragment（host-runtime、貼上、掃描）、CLI 不遮 fragment、遷移改成整個上游網域、一律用預設、忽略 `PASEO_APP_BASE_URL`、拿掉桌面版的固定來源、固定清單加回上游網頁版。
  - 守門 `pairing.test.mjs` 5 項，11 種突變都被抓到（列在第 19 節），每次只改一個地方，改完用 `cmp` 確認還原。
  - 跑過的測試，都用 `env -i` 的乾淨環境、一次一個檔、`npm run build:server` 之後：server 18 檔 193 個（含 `bootstrap.smoke` 22、`websocket-server.origin` 4）、CLI 10 檔 24 個、App 6 檔 91 個（`host-runtime.test.ts` 72）、protocol 3 檔 13 個；守門 `node --test woowtech/*.test.mjs` 69/69；完整 typecheck。
  - 在這台 Mac 上確認過：`expo config --type introspect` 的正式版和 Debug 版，iOS 的 `CFBundleURLSchemes` 和 Android `MainActivity` 的 VIEW + BROWSABLE intent filter 都有 `woowtech-smart`；expo-router 把 `woowtech-smart:///#offer=…` 對到空路徑（index）。
  - 沒做的：沒有模擬器或實機測試（相機掃描、`simctl openurl`、`adb shell am start`），沒有實際啟動 6770 的 daemon，CLI e2e 沒跑。已存在的 home 的 CORS 白名單沒有遷移。
- 合併配對連結分支，推播分支的完整驗證（2026-09-25，分支 `woowtech/push`）：
  - 合併 `woowtech/pairing-scheme`（`0724aa586`）：只有這份 README 的驗證紀錄衝突，兩邊加的條目都留。
  - `npm run build:server` 重建 protocol、client、server、CLI 的 dist 之後：守門 `node --test woowtech/*.test.mjs` 16 檔 76/76；這個分支改過的 22 個 vitest 檔逐檔跑，357 個全過（App 12 檔 124、CLI 2 檔 3、protocol 3 檔 179、server 5 檔 51）；第 16 節「合併上游之後」的三條 vitest 指令照寫的跑也全過；完整 typecheck 通過。守門和測試都在乾淨環境（`env -i`、Node 22）和只准連 loopback 的 `sandbox-exec` 裡跑。
  - `npm run lint` 有 3 個錯、`npm run format:check` 有 2 個檔不過，都在這個分支沒動的檔：`woowtech/png.mjs`、`woowtech/tools/generate-icons.mjs` 和上游的 `packages/server/src/server/agent/providers/test-utils/echo-client-info-acp-agent.mjs`。這些檔、`.oxlintrc.json`、`.oxfmtrc.json` 和兩個工具的版本都跟 main 相同，main 上一樣不過。這個分支改過的 58 個檔 lint 和排版都乾淨。
  - 契約 fixture 跟中繼 repo 的仍相同（中繼 `smart-mode` 已到 `dff78a1`，fixture 從 `3363c60` 之後沒改）。
- 三份獨立審查（隱私與 daemon、App 原生、配對與合併）的修正（2026-09-25，分支 `woowtech/push`）：行為改動都先紅後綠，守門和上游接點的新檢查都用突變確認會失敗，改完用備份還原。
  - 紅燈原因：中繼回 307、308 時另一個位址收到 `POST /collect`（含 FCM token），302 收到 GET；App 換語言又換回、兩次撤銷沒送到時，中繼收到 `en`；Android 取 token 也發事件，10 輪註冊 10 次（拿掉比對的突變在「事件先到」時 worker 記憶體耗盡）；iOS 已註冊過時 `getToken` 失敗、兩個訂閱同時要 token 時一個拿到 null、沒有重試、warn 沒有錯誤代碼；沒有 `woowtechPush` 的 daemon 收不到舊 Expo token 的撤銷；`turnOffExpoPushRegistration` 不存在、`index.native.ts` 載入時不呼叫；冷啟動先讀配對連結再 `boot()`，記憶體只剩舊主機、存檔只剩新主機。
  - 守門新增 6 項（`push-content` 2、`push` 3、`pairing` 1），配對掃描多讀 3 個套件；突變都被抓到：拿掉 `send()` 的 `toRemotePushPayload`、拿掉 terminal 推播的 `reason`、schema 或 handler 只收 Expo token、拿掉 `withWoowtechPush`、`useFrameworks` 改 dynamic、`forceStaticLinking` 少 `react-native-paste-input`、plist 改回讀 `variant.googleServiceInfoPlist`、拿掉 Metro 包裝、`OfferLinkListener` 加平台條件或改用 URL 類別或不交給 `handlePairingLink`、plugin／highlight／expo-two-way-audio 的原始碼出現 app.paseo.sh。
  - `npm run build:server` 之後：守門 `node --test woowtech/*.test.mjs` 82/82；第 16 節「合併上游之後」的三條 vitest 指令 protocol 2 檔 177、server 6 檔 72、App 8 檔 59；第 19 節的配對指令 protocol 3、server 12、CLI 3、App 4 檔 84；完整 typecheck 通過；這個分支改過的檔 lint 和排版都乾淨。
  - 沒改的：已存在的 home 的 CORS 白名單（owner 待決定，見「接下來」）。要實機確認的：iOS 第二次啟動拿得到 token（滑掉重開）、冷啟動掃 QR Code 後兩台主機都在。

- CI 第一次執行後的修正（2026-09-25，分支 `woowtech/ci-green`，第 18 節）：新測試和守門都先紅後綠，行為改動都做了突變。
  - format、lint：整個 repo 的 `npm run format:check` 和 `npm run lint` 都乾淨。`readPng` 改寫前後比對 1,029 個輸入，結果完全相同：repo 的 64 張 PNG 用路徑和 buffer 各讀一次、.icns 和 .ico 裡的 15 張，以及合成圖（每種 filter 值、兩種色彩型態、分段的 IDAT、截斷的資料、列數不夠、不支援的格式）。repo 的圖用到 filter 0～4 全部。兩個突變（Paeth 的比較、RGB 的 alpha）分別差 182 和 462 個，比對抓得到。
  - Linux 的桌面版測試：這台 Mac 上把 `process.platform` 設成 linux，12 個失敗照樣重現，ENOENT 的訊息跟 CI 一樣；修完 14 個有 13 個過。剩下的要讀 `/proc/self/status`，把 launcher 裡那個路徑換成假檔手動跑，結果跟測試預期相同。突變：launcher 找 `Paseo`（9 個紅）、Linux 的 CLI 放到 `Resources/`（2 個紅）。Mac 原生：CLI 安裝 5/5，launcher 9 個略過。
  - `desktopName`：`coexistence.test.mjs` 先紅（`'Paseo.desktop'`）後綠 6/6。用 electron-builder 自己的 file transformer 產生打包後的 package.json：改前是 `Paseo.desktop`，改後是 `woowtech smart.desktop`。`desktop-packaging` 11/11。
  - Metro 暖機：`e2e-metro-readiness.test.ts` 先紅（`metroWarmupTimeoutMs is not a function`）後綠 3/3。突變：打包的請求不理設定，紅。
  - app 的 hook 上限：命令列的 `--hookTimeout=1` 沒有作用，hook 仍在 10000ms 逾時；改成變數後設 1 就在 1ms 逾時。這台 Mac 很忙的時候（load average 40～80、swap 用了 5.2/6.1 GB），`input-draft.live.test.tsx` 的 beforeAll 要 35～40 秒，上限放寬後 7/7 通過。
  - `workflows.test.mjs` 新的 4 項先紅後綠，10/10；CI 第一個 job 跑的三個 node 測試 27/27。
  - 跑過的：守門 68 個全過（`node --test woowtech/*.test.mjs`，含 zh-TW）；改過或受影響的 vitest 檔逐一跑；`npm run lint`、`npm run format:check`、`npm run typecheck` 全 repo 通過。
  - 沒跑的：Linux 上的一切和 GitHub 上的執行，當時未驗項目後續狀態見第 18 節「第三次執行已確認」與「仍待確認」。
- `woowtech/ci-green` 獨立驗證（2026-09-25）：
  - 重跑：整個 repo 的 `npm run lint`、`npm run format:check`、`npm run typecheck` 通過，守門 68 個全過。main 的副本 lint 3 個錯、format 2 個檔，跟 run 1 相同。
  - `readPng`：main 版和分支版比對 664 個輸入（repo 的 64 張 PNG、400 張合成圖、200 個壞檔），結果和錯誤訊息都相同；`encodeOpaquePng` 200/200 相同。排版那個 commit 前後的語法樹相同。
  - Linux 桌面版：electron-builder 自己的 `LinuxPackager` 算出執行檔 `woowtech smart`、安裝在 `/opt/woowtech smart`、`desktopName` 是 `woowtech smart.desktop`，跟 after-pack、launcher、`bin/paseo`、CLI 安裝和打包 smoke 用的一致。`process.platform` 設成 linux：main 的兩個測試檔 12 個失敗，分支 14 個過 13 個，剩下的要讀 `/proc/self/status`。
  - `ci.yml`：展開 anchor 後跟 main 只差這 10 處時間設定，觸發和 Windows 的條件沒變。每個變數都有程式在讀，Playwright 和桌面版 renderer E2E 經過 `globalSetup`，lifecycle E2E 在第一次點 Settings；browser E2E 不讀，記在第 18 節。
  - 發現並修正：`vitest.config.ts` 沒設變數時給 10 秒，browser project 的 hook 上限從 vitest 預設的 30 秒變成 10 秒。守門改成請 vitest 解析設定，先紅（browser 10000）後綠；設了變數時兩個 project 都是 120000。
  - 守門突變：`ci.yml` 的設定刪掉或改弱 9 種、`vitest.config.ts` 改回 10 秒或刪掉那行、`electron-builder.yml` 拿掉 `desktopName`，都紅。程式不讀變數、只剩註解提到的 2 種原本抓不到；守門改成只看程式碼後抓得到，`run-all.ts` 讀別的名稱也紅。每次都用 sha256 確認改回原檔。
  - 沒做的：當時未驗項目的後續狀態見第 18 節「第三次執行已確認」與「仍待確認」；run 1 各 job 的時間和原因當時沒有到 GitHub 上核對。
- CI 第二次執行前的三項（2026-09-25，分支 `woowtech/ci-green`，第 18 節）：守門都先紅後綠，都做了突變，每次都用 sha256 確認改回原檔。
  - browser E2E：守門要求 `browser-tabs.e2e.mjs` 的程式碼讀變數，先紅（`ignores the setting`）後綠。突變：改讀別的名稱但註解照寫、改成固定 30 秒、整段改回上游，都紅。
  - lefthook：守門先紅（format、lint 都是 false）後綠。`lefthook run pre-commit --job lint|format --file woowtech/png.mjs` 改之前兩個都「no files for inspection」，改之後都有檢查、都過；換成 main 版的 `png.mjs`，兩個都失敗（complexity 24、巢狀三元；排版不符）。突變：兩個 glob 各拿掉 `mjs`，都紅。
  - Ubuntu 版本：守門先紅，列出 15 個用 `ubuntu-latest` 的 job，改完變綠。展開 anchor 後跟改之前只差這 15 個 `runs-on`，觸發和 Windows 的條件沒變。突變：`changes` 和桌面版改回 `ubuntu-latest`、寫成陣列 `[ubuntu-latest]`、改成 matrix 的 `os` 清單和 `include`，都紅，每次都指到正確的 job。
  - 跑過的：守門 70 個全過（`node --test woowtech/*.test.mjs`）；CI 第一個 job 的三個 node 測試 27/27，上游的 `ci-workflow.test.mjs` 不用改；全 repo 的 `npm run lint`、`npm run format:check` 通過；每個 commit 的 pre-commit 都跑了完整 typecheck。
  - 沒跑的：browser E2E 本身（要起 daemon、Metro 和 Electron）和 GitHub 上的執行。
- CI 第二次執行後的四項（2026-09-26，分支 `woowtech/ci-green`，第 18 節）：守門都先紅後綠，都做了突變，每次都用 sha256 確認改回原檔。
  - Playwright 改成手動：守門先紅（沒有 `run_playwright` 輸入；加了輸入後，有閘門的 job 是空的），改完變綠。9 種突變都紅：預設勾選、型別改成 string、分片 3 改回上游的 `if`、分片 2 在最外層加 `|| github.event_name == 'schedule'`、`!inputs.run_playwright`、改讀字串的 `github.event.inputs.run_playwright`、app-tests 也加閘門、relay-tests 排程時略過、輸入改名。展開 anchor 後跟改之前只差輸入和 4 個 `if`。
  - Metro 的 heap：守門先紅（4 個分片都沒有上限）後綠。突變：拿掉、改成 2048、拼錯旗標、搬到裝瀏覽器那一步、`global-setup.ts` 起 Metro 時只給 PATH，都紅。
  - app 的 test 上限：守門請 vitest 解析 app 的 test script 加上 CI 在 `--` 後面的參數，先紅（unit 5000、browser 15000）後綠。突變：拿掉旗標、放到 `--` 前面、改成 `--hookTimeout`、改成 30 秒、暫時從 vitest 的 cliOverrides 拿掉 `testTimeout`，都紅。這台 Mac 上用 CI 的指令加一個檔案篩選：`--testTimeout=1` 讓 `unistyles-module-scope.test.ts` 在 1ms 逾時，`60000` 通過；旗標放在 `--` 前面時 vitest 收不到。
  - browser E2E 的截圖：守門先紅（`callTool`，隱藏視窗那個直接呼叫）後綠。突變：改回直接呼叫、改走不重試的 `callBrowserTool`、非作用中分頁那個改成直接呼叫、重試函式改名，都紅。重試函式的內容被改壞（例如不重試）守門抓不到；另外把新舊兩版的函式切出來、用假的 MCP client 比對：`callBrowserToolUntilReady` 在 6 種回應序列下結果和呼叫次數都相同，新的呼叫點遇到 retryable 會重試、其他錯誤照樣失敗、一直 retryable 到期會失敗。
  - 跑過的：守門 74 個全過（`node --test woowtech/*.test.mjs`）；CI 第一個 job 的三個 node 測試 27/27，上游的 `ci-workflow.test.mjs` 不用改；全 repo 的 `npm run lint`、`npm run format:check` 通過；每個 commit 的 pre-commit 都跑了完整 typecheck。
  - 沒跑的：Playwright、桌面版 browser E2E 本身和 GitHub 上的執行。

- 2026-09-26 說明與求助連結改成官網（分支 `woowtech/website-links`）：原本導向 LINE 官方帳號的三處（說明選單、關於頁與專案首頁的按鈕、help 技能）都改開 https://aiot.woowtech.io 首頁，十種語言的標籤改成「官方網站」一類的譯文，`BRAND_LINKS` 拿掉 LINE 的連結。
  - 守門 `help-links.test.mjs` 先紅（技能檔還有 LINE、兩處按鈕沒開 `BRAND_LINKS.website`、標籤還寫 LINE）後綠；`brand.test.ts` 先紅（仍是 LINE official account）後綠 10/10；`skills.test.mjs` 更新期望後綠；`generate-skills.mjs --check` 一致。
  - 瀏覽器 e2e `sidebar-help.spec.ts` 的預期已改成官網，還沒實跑（Playwright 改成手動觸發）。
- 2026-09-26 關掉 relay.woowtech.io 的 Workers Logs（分支 `woowtech/relay-logs-off`）：守門 `relay-worker.test.mjs` 新增「沒有 Workers Logs」先紅後綠，比對 observability 跟上游一致的那一項拿掉；relay 程式碼從 9/25 部署後沒有變動，只重新部署設定。

## 接下來

- 網頁版 smart.woowtech.io（第 19、27 節；web-spec.md 第 6 節），照這個順序：
  1. 已完成：Lane A、B、D、C 已依序合併進 `woowtech/web-1026`（2026-10-27，驗證紀錄有整合的結果）；第一次真的 dry-run 寫好 `woowtech/web/export-baseline.json`，逐項看過後提交成 `a494c7688`（第 27 節「基準檔」），`woowtech/web-1026` 已推上 origin（不是 main）。web-spec.md 7.3 用 `wrangler pages dev` 的本機 E2E 沒有單獨跑，上傳到 pages.dev 之後直接對它跑 smoke（步驟 3）。
  2. 【owner】在 `wrangler-pages` 登入一次、建 Pages 專案、加部署通知（第 27 節）。登入和專案 2026-10-27 已完成；通知信 owner 說設好了，還沒確認 2026-10-28 那次部署有收到。
  3. 已完成：2026-10-28 13:41 上傳到 `woowtech-smart-web.pages.dev`（deployment `526ccee4`，`a494c76`）。先在 `~/projects/woowtech-smart-web-deploy` 這個 linked worktree 跑 dry-run；第一次上傳停在代碼 7，owner 看過五個護欄檔和基準檔說好，才用 `WOOW_ACK_GUARD_DIFF=<雜湊>` 跑第二次（第 27 節）。`verify-live.mjs` 對部署自己的網址通過；smoke 的 S1–S10 打 `woowtech-smart-web.pages.dev` 全過（S5 要在測試 daemon 的 `PASEO_CORS_ORIGINS` 加上 pages.dev 的來源，S6 加 `--report-mock`：CORS 和回報 Worker 都不放行那個來源），細節在驗證紀錄。步驟 4 開了 pages.dev 的 Bulk Redirect 之後它會回 301，之後的 smoke 打 `smart.woowtech.io`。
  4. 已完成：2026-10-29 11:34 掛上 `smart.woowtech.io`（owner 明確說可以），11:37 Active，11:39 建標記檔 `domain-attached`（第 27 節），11:52 啟用 pages.dev 的 Bulk Redirect（`~/.local/share/woowtech-smart/plans/web-server-20261026/pages-dev-redirect.md`），Workers Routes 和 audit log 看過；細節在驗證紀錄第一條。不要把網域拿掉：daemon 的 `config.json` 信任這個網址。
  5. 正式站的部署後檢查（第 27 節）：線上內容（`verify-live.mjs`、標頭、入口 JS、`challenge-platform` 0 次）和 smoke S1–S10（含不設 `PASEO_CORS_ORIGINS`、只靠預設白名單的一輪）已在 2026-10-29 通過。回報 Worker 的 V1–V5、V8 已在 2026-10-30 通過（步驟 6）；實機驗收還沒做，沒做完不能做第 8 步。
  6. 已完成：2026-10-30 回報 Worker 重新部署（版本 `3632b58e`，放行網頁版），V1–V5、V8 全過，細節在驗證紀錄第一條（`woowtech/ai-content-report-cloudrun/README.md` 的「只更新 Worker」）。
  7. 已完成：2026-10-30 隱私權政策加入網頁版（P1–P8，含 P3），中英文兩個語言都寫入，細節在驗證紀錄第一條。2026-11-05（owner：「要去優化」，用 woowtech Odoo MCP 改，改之前的值和還原方式在 `~/.local/share/woowtech-smart/plans/web-server-20261026/privacy-optimize-20261105/`）：文章 391 的小標題和 SEO 描述改成「手機 App、桌面 App 和網頁版」（繁中、英文兩個語言都寫）；舊頁 `/woowtech-smart/privacy`、`/woowtech-smart/privacy-en`（`website.page` 62、63，2026-10-01 建，早於 10 月 8 日的文章，商店填的是文章網址）下架，並加四條 301（`website.rewrite` 155–158：兩個網址各含 `/en/` 前綴的一條）轉到文章。Odoo 的頁面比轉址優先，所以一定要先下架頁面轉址才會生效。中文和英文瀏覽器、四個舊網址都驗過會轉到文章（最後 200）。支援頁 `/woowtech-smart/support(-en)`（64、65）沒動。
  8. 【owner】發佈帶新預設的 daemon、CLI 和桌面版（D2、D3；版本號、版本說明、簽章和公證，O8）。在這之前發佈的話，相機掃新的 QR Code 會打開一個還不存在的網站。版本說明要寫：Hub 連線預設關閉、已接上 Hub 的人升級後要自己打開（第 28 節有中英文的句子）；關掉網頁直連的 `'[]'` 之後要再 `daemon restart`（第 19 節）。2026-10-30：版本 0.9.0 已合進 main，網頁版已用同一個 commit 重新部署（驗證紀錄第一條）；桌面版等 Developer ID 憑證。
- 網頁版的待決事項：O1（CSP，已選對等版）、O2（按了才連）、O3（金鑰改變擋下）、O6（預覽不加 Access；pages.dev 轉址 2026-10-29 已啟用）、B8（確認畫面文字，2026-10-27 owner 同意）、O10 的 D5（桌面版的回報標 desktop，保留）、O12（登入一次就一直有效）已決定。還沒決定：O7、O8、O9（要不要在版本說明附上既有 home 開直連的指令）、O10 的 C6（選做：expo-camera 的網頁 stub，這一輪沒做）、O11（要不要在 GitHub 上跑一次完整 CI）。O4 只有在 `verify-live.mjs` 看到 `challenge-platform` 時才要決定，2026-10-29 沒有出現。
  - C6 沒做的原因：照規格把 resolver 加進 `plugins/woowtech-metro-resolver.js`，`woowtech/push.test.mjs` 用來換掉那個模組的替身只有 `withNativeRnFirebaseModules`，那一項會壞。要做的話，連那個守門一起改，或把 resolver 放在另一個檔。沒做的影響：網頁版進到 `/pair-scan` 時，expo-camera 會建立 worker 去 jsdelivr 載 jsQR，被 CSP 擋下（console 有一筆違規，畫面本來就顯示不支援）；基準檔要列那個網址。
  - Hub 開關要不要連 owner 連線也擋（在 `paseoHome` 內拒絕檔案寫入；做法和代價在第 28 節）：owner 另外決定，這一輪沒做。
  - 回報 Worker 的 wrangler 登入每次用完都登出，Pages 的登入不登出（O12）：這個分開的做法要 owner 確認（第 10、27 節）。
  - wrangler 的間接相依套件版本會浮動、npx 會跑安裝腳本：要不要改成 commit 一份 lockfile、用 `npm ci --ignore-scripts` 安裝（第 27 節「已知限制」）。
  - 正式站只該從 `origin/main` 和整合分支部署、用 `git ls-remote` 確認分支頂端：這條選做的規則沒做（`deploy-web.sh` 只要求 HEAD 在某個 `origin/*` 分支上，而且線上那版是它的祖先）。
  - 儀表板按過 Rollback 之後，`pages deployment list` 最新一筆不是上線的那版：之後的部署要 `WOOW_ALLOW_DOWNGRADE=1`，由 owner 在場（第 27 節）。
  - help 技能（`woowtech/skills/woowtech-smart-help/SKILL.md`）的用戶端清單還沒加網頁版：技能檔是 `generate-skills.mjs` 產生的，要改 `woowtech/tools/skill-rewrites.mjs` 再重新產生（第 13 節）。
- 網頁版延到下一輪的（O13）：CLI `woowtech-smart daemon pair` 顯示金鑰指紋（指紋的算法要先搬到 protocol）；`daemon pair --rotate-key`（這一輪用第 19 節的手動步驟）；設定頁「從這個瀏覽器移除所有主機」；新主機的標籤撞名時加註；主機清單上的「連到這台電腦」；把 HTML 預覽搬到另一個 origin，讓中間版 CSP 也能跑預覽的 script；有期限或只能用一次的配對邀請（要改 protocol）；依權限狀態決定要不要自動探測、WebSocket 支援 `targetAddressSpace`。網頁版的介面打磨：theme-color 分深淺色、manifest 的說明和 maskable icon、純網頁版歡迎頁的官網和 Mac 下載連結、`document.title` 翻譯、`+not-found`、robots 政策、LNA 和 Safari 直連失敗的提示、支援頁補網頁版說明。
- 每次發版都要從同一個 commit 重新部署網頁版（第 27 節）。
- 發佈：公開的 `WOOWTECH/woowtech-smart-releases` 已在 2026-10-16 發佈 v0.8.1（arm64 和 x64 的 DMG）。每個版本都要有 Developer ID 簽章與公證：沒有簽章，macOS 的自動更新無法運作。
  發佈 repo 要放 `CHANGELOG.md`，App 的更新紀錄才讀得到。
- 桌面版打包進去的 `package.json` 仍是上游的 `author`、`homepage`、`repository`，由 `scripts/sync-workspace-versions.mjs` 從根目錄的 `package.json` 同步。macOS 版的版權和「關於」視窗已改用 WOOW TECH（第 6 節）；Windows 執行檔的公司名稱和發行者、安裝程式的說明／關於／更新連結、Linux 套件的 Homepage，打包時由 `electron-builder.yml` 的 `extraMetadata` 蓋成品牌的值（`author`、`description`、`homepage`，第 31 節）。`repository` 只有在沒設 `publish` 時 electron-builder 才拿來猜發佈位置，這裡有明確設定，不會讀它。
- 桌面版的「關於」視窗和麥克風權限提示（第 6 節）要在打包、簽章後的 App 上看：選單「關於 woowtech smart」顯示 `© 2026 WOOW TECH CO., LTD.` 和 `https://aiot.woowtech.io/`，Finder「取得資訊」的版權也是這一行；系統語言設成繁中、簡中、英文各一次，第一次按聽寫時的提示是對應的句子（重問一次：`tccutil reset Microphone io.woowtech.smart.desktop`）。提示的標題是系統的句子加上 App 名稱 woowtech smart，中文說明裡寫的是「渥屋智能」，看過再決定要不要一致。
- 品牌識別：CLI（第 12、13 節）和 daemon 自己的訊息（第 17 節）都改完了。刻意保留上游名稱的列在第 17 節；企業版裝回本地語音時，語音模式給 agent 的指示（`voice-config.ts`）要一起改。
- CLI 改名合回 main 之後：
  - 重建 server 的 dist，跑 CLI 的 e2e（`tests/17-onboard.test.ts`、`03-daemon.test.ts`）和桌面版打包後的 smoke。`src/commands/daemon/lifecycle.e2e.test.ts` 已在 `woowtech/services` 跑過（驗證紀錄）。
  - 在桌面版實際按「安裝 CLI」和安裝技能（用測試帳號或暫存 HOME），確認 `~/.local/bin` 和三個技能資料夾只多出 `woowtech-smart*`，設定的命令列那一列顯示 `woowtech-smart`。
- iOS 權限提示（第 6 節）已改成品牌名加繁中、簡中；要在模擬器或實機上各看一次三個提示的實際文字（英文、繁中、簡中）。
- 附件檔名含 `#`、`?`、`%`（第 21 節）：RC 的原始報告在舊 Mac 上，修正是從程式找到的原因。要在桌面版附加 `shot#1.png`、`what?.png`、`100%.png` 各一次，確認預覽和送出都正常，也在手機上附加一次。
- 盤點設定頁以外上游寫死的英文，照第 14 節的做法一頁一頁處理。
- 用詞待決定：
  - 已處理：原本「28 處主機／87 處 Host」的混用已統一為「主機」（C-007）；由產生器來源修正並重生繁中，Agent 保留英文。
  - PR 狀態 open 的「開啟」讀起來像動作，建議改「開啟中」（目前沒用到這個 key）。
  - 腳本網址的「好記網址」和「直接位址」建議統一用「網址」。
- 更新紀錄：HTTP 200、內容卻不是 changelog 時（例如會攔截 TLS 的公司 proxy 回的封鎖頁），現在顯示「還沒有釋出說明」，沒有重試按鈕。要不要跟 404 分開處理，還沒決定。
- 第 15 節「還沒處理的」兩項（`GIT_EDITOR`、其他 agent 宿主的變數）要不要處理，還沒決定。終端機的環境已處理。
- 在模擬器上確認：英文系統的主畫面標籤、「新功能」的空狀態、繁中的設定頁和側欄。
- relay.woowtech.io 已在 2026-09-25 部署（第 11 節；2026-09-26 只重新部署設定），這個分支沒有改 `packages/relay`。2026-10-29 `/health` 回 `{"status":"ok"}`，2026-10-28 的 smoke 經它配對上線。
- 配對連結打開網頁版（第 19 節）的實機驗收（owner，要有人在裝置前；**2026-11-02 桌面版 Chrome、Safari 和 Android（Chrome、商店 App 0.8.1）的部分已驗，見驗證紀錄第一條**，剩 iOS、手機 App 0.9.0 的原生確認畫面、macOS 點連結和下面 Lane B 的項目）：Chrome 桌面（151 以上）第一次打開網頁版不跳權限提示，按「連到這台電腦」才跳，允許後本機 daemon 出現，拒絕的話只剩 relay、再按會顯示找不到 daemon；確認畫面出現後 1 秒內按 Connect 沒反應，切到別的分頁再回來又要等 1 秒；Firefox 158 只有 daemon 在跑時才跳提示；Safari 26 的 console 有混合內容被擋，relay 照樣能用；iOS Safari、Android Chrome 用相機掃桌面版「配對裝置」的新 QR Code 會進網頁版、跳出確認（不會同時跳權限提示），指紋跟桌面版顯示的相同，按 Connect 後經 relay 配對成功；App 內的掃描器掃新的 QR Code 能配對；舊的 `woowtech-smart:///#offer=` QR Code 仍會叫起 App、跳出確認、配對成功；在 macOS 上點 https 配對連結會開瀏覽器；iOS 和 Android 原生的確認畫面疊在「貼上配對連結」上面時能正常顯示和關閉。另外 Lane B 只在單元和 jsdom 層驗過、要在真的瀏覽器和裝置上手動看一次的：(a) 向主機自己的 daemon 要金鑰：桌面版 daemon 開著，用「連到這台電腦」加進來，再貼上那個 daemon 自己的配對連結（應該問）、貼上金鑰不同的連結（應該被擋成金鑰改變）、把 daemon 關掉再貼（應該被擋成「無法核對這個連結的金鑰」）；(b) 瀏覽器的鍵盤焦點規則：jsdom 把 `:focus-visible` 當成 `:focus`，「滑鼠取得焦點不算」是用注入的答案測的，沒有在 Chrome、Firefox、Safari 上看過；(c) VoiceOver、NVDA 在瀏覽器裡啟動 Connect：螢幕閱讀器若不經鍵盤移動焦點，`:focus-visible` 可能是 false，啟動就不算（這是往安全的方向失敗，Tab 加 Enter 仍可用）；(d) 在取消鈕上按 Enter：唯一試過這個動作的 jsdom 測試逾時、原因沒查出來，已拿掉，只剩點取消鈕的測試；(e) Android 10–11 的點擊劫持是已知限制（第 19 節）。
- 之前內部測試版建立的 home 寫著 `daemon.relay.enabled: false`，要不要遷移成開，還沒決定。
- 推播（第 16 節）：protocol、daemon、App 和守門都做完了（分支 `woowtech/push`，2026-09-26 已合進 main），接下來：
  - 中繼的 smart 模式和 push.woowtech.io 已在 2026-09-25 部署（第 16 節）。部署後的檢查：`POST {}` 回 400 `invalid_request`（field `token`）、假的 FCM token 回 410、直接打 run.app 回 403、GET 回 405、其他路徑回 404。
  - 通知用字寫在中繼的 `smart-messages.js`，owner 在 2026-09-26 確認維持現在的句子。
  - Android 通知通道（第 16 節 Android 的「通知通道」）：App 這邊在分支 `woowtech/android-channels-1005`。中繼這邊做在本機 clone `~/.local/share/woowtech-smart/wt/relay-channels-1005` 的分支 `smart-channels-1005`（`9b7a344`，從 `smart-mode` 的 `dff78a1` 開出：`smart-payload.js` 依原因指定通道、測試、中繼 README），還沒推上 GitHub，也還沒部署。照這個順序：
    1. App 合進 main，新版裝到測試手機，連上 daemon、允許通知後，系統設定裡有兩個通道。
    2. 中繼的分支推上 `WOOWTECH/woowtech-push-relay`、合進 `smart-mode`，在 Cloud Shell 用乾淨的 clone 先跑 `deploy/woowtech-smart-deploy.sh --dry-run`，再跑 `deploy/woowtech-smart-deploy.sh`（中繼 README 的「WoowTech: the woowtech smart profile」）。部署後照上面的檢查跑一次，第 16 節的部署紀錄改成新的 commit 和 revision。
    3. 照第 16 節的「還要實機驗」在 POCO 上驗。
  - 兩個平台都用實機驗收（設計 6.6）：
    - 通知只顯示中繼的句子，點下去開到那個 agent 或 terminal，App 在背景和被滑掉各試一次；換語言後只收到一則新語言的通知；解除安裝後中繼回 410、daemon 刪掉那筆；桌面版的系統通知仍有回覆預覽。
    - iPhone 上 `registerDeviceForRemoteMessages` 會回來（RNFB 和 `expo-notifications` 都接了 AppDelegate）；TestFlight 版（production APNs）和 Xcode 裝的開發版（sandbox）都拿得到 token。
    - 把 App 滑掉再重開：第二次啟動時 daemon 的 log 又出現「Registered push token」，裝置 log 沒有「No FCM token on this device」。48 小時後仍收得到推播。
    - 通知權限只在連上 woowtech smart 的 daemon 時才問。
    - 從相同 bundle ID、呼叫過 `getExpoPushTokenAsync` 的舊測試版升級：驗證 iOS 原生寫入 disabled 成功、下次啟動與 APNs token 事件維持停用；另驗證首次 import 已讀到 enabled、仍等待 token 或已開始上傳的競速。原生字串 adapter 不取消這些工作，尚不能宣稱升級首次啟動零 Expo 請求。移除 App 也不能當成清除 Keychain 登記的可靠方式。
    - 打一次真正的 iOS bundle，確認裡面沒有 `@firebase/app`，並量 IPA 大小的差距。
    - RC-I-21c（第 16 節）：iPad 和 POCO 各自先在 main 重現，再換修正版。App 被滑掉後點通知，同一個工作區、跨工作區、點之前讓主機連不上各 3 次，B 聚焦後不再跳回 A；開到 B 後切到 A，在 Debug 版 Reload，不會被拉回 B；開到 B 後讓 B 再完成一次，點新的通知仍開 B（iOS 同一個 agent 的 identifier 相同）；App 被滑掉時在桌面版封存工作區 W，再點 W 裡 agent 的舊通知，要顯示 Restore。
  - 待決定：
    - 手動分兩步跑 prebuild 和 `pod install` 時，要不要讓 `react-native.config.js` 也看 prebuild 產生的 `ios/` 裡有沒有 plist，而不只看環境變數。
    - F-Droid 版的 `expo-notifications` stub 要不要補上 `setAutoServerRegistrationEnabledAsync`、`getDevicePushTokenAsync`、`addPushTokenListener`。程式已經能處理沒有它們的情況（記 warn 或拿不到 token）。
    - Firebase 在 2026 年 10 月以後不再發到 CocoaPods，要停在最後一版，還是規劃回到 SPM。
    - EAS 的上游專案值要保留還是拿掉（第 1 節）。
- Playwright：2026-09-30 在整合分支勾選跑過一次完整執行（CI #10，見「驗證紀錄」的整合輪驗收），5 個失敗、3 個 flaky 都不是那一輪的改動造成。先修 main 既有的 `sidebar-help.spec.ts:80`、`viewed-agent-timelines.spec.ts:384`，再決定 `agent-consecutive-turns.spec.ts:816`、`agent-message-rewind.spec.ts:119`、`agent-message-submission.spec.ts:1298` 怎麼處理（修法建議在 `coord/reports/ci-0930-triage.md`），之後再勾一次 Playwright，要整次綠。第一階段的 CI #13（run 36697759152，見「驗證紀錄」的第一階段驗收）是 7 個失敗、4 個 flaky，也都不是那一輪造成；其中 `agent-stream-ui.spec.ts:188`（第 18 節的 run 2 就失敗過）和 `creation-old-daemon.spec.ts:95` 的 0.7.2（這次重試也失敗）要一起處理。
- Claude 執行檔的備援位置（第 3 節）要實機驗收：從 Dock 開桌面版、登入 shell 的 PATH 沒有 `~/.local/bin` 時，設定頁的 Claude 顯示可用，診斷的 Resolved path 是 `~/.local/bin/claude`，Agent 能建立。
- 廠商的文字徽章（第 22 節）要在實機上看：桌面版、iOS、Android 的淺色和深色主題，設定頁的供應商列表和新增 ACP 供應商的目錄、側欄的 Agent 列、模型選單、匯入工作階段、排程、終端機設定檔這些 12～24 px 的地方都讀得出縮寫（C、Cx、Gh、Oc、Pi、Om、Mm 等），桌面版「在…中開啟」選單的 VS Code、Cursor 等是徽章、Finder 是資料夾；外觀設定的主題選單顯示「陶土」／Terracotta，原本選了這個主題的裝置更新後仍是同一個主題。
- 網頁版和桌面版的啟動畫面（第 8 節）要在實機上看：淺色和深色主題都是 WOOW 標誌在閃，不是蝴蝶。
- 帳號用量關掉（第 23 節）要在實機看：桌面版、iOS、Android 的設定主機清單都沒有「用量」，其他列照舊；舊的 `/settings/hosts/<id>/usage` 連結開到「連線」；context 圓環的 tooltip 只有上下文、tokens 和費用，沒有「Loading plan usage…」或方案卡；用舊版 App 連新的 daemon，tooltip 不出現紅字，用量頁只顯示「No usage data」。
- 商標與第三方授權頁（第 24 節）要在實機看：iOS、Android、桌面版的淺色和深色主題，繁中和英文各一次（Android 模擬器和未簽章的桌面版已在驗證紀錄的第一階段驗收看過，iOS 模擬器等 owner 回到 Mac 前重開機再看）。設定列表（手機）或側欄（桌面版）有這一列、點進去標題對、返回鍵回設定；五段都在，長的聲明和 MIT 條文完整換行、不被截斷，文字選得起來；側欄的英文列名放得下。GitHub、Codeberg 的標誌在 PR 分頁、「在…中開啟」選單和主按鈕、hover card 的檢查列、輸入框的附加選單各種狀態下都是純黑（淺色主題）或純白（深色主題），PR 動作（建立、合併 PR）是通用的 PR 圖示，GitLab 的遠端顯示 Gl 徽章；.go、.swift、.vue、.astro、.lua 等檔案在檔案總管是通用圖示。
- 上架前（第 24 節）：商店截圖和宣傳圖不含第三方標誌；決定開放原始碼授權頁怎麼做。
- 商標（TIPO）與 D-U-N-S。
