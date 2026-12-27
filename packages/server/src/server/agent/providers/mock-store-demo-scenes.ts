// Store screenshot scenes for the mock provider (test branch only, never shipped).
// The native store-screenshot flow seeds agents whose first prompt is one of these exact
// strings; the mock provider then replays the matching scripted turn instead of its load-test
// stream, so the chat shows a realistic, brand-neutral conversation in the device language.
// Kept free of runtime imports so the Maestro seeding script can load it through tsx.
import type {
  AgentPermissionRequest,
  AgentTimelineItem,
  ToolCallDetail,
} from "../agent-sdk-types.js";

export type StoreDemoLanguage = "zh" | "en";
export type StoreDemoSceneId = "chat" | "permission" | "plan";

export interface StoreDemoSceneText {
  /** The user's first message; also the key the mock provider matches on. */
  prompt: string;
  /** Agent tab title. */
  title: string;
  /** A regex the Maestro flow waits for before taking the screenshot. */
  marker: string;
}

const TEMPERATURE_DIFF = [
  "diff --git a/src/widgets/TemperatureCard.tsx b/src/widgets/TemperatureCard.tsx",
  "--- a/src/widgets/TemperatureCard.tsx",
  "+++ b/src/widgets/TemperatureCard.tsx",
  "@@ -1,12 +1,12 @@",
  ' import { formatFahrenheit } from "../units";',
  '+import { formatCelsius } from "../units";',
  " ",
  " export function TemperatureCard({ room, reading }: Props) {",
  "-  const value = formatFahrenheit(reading.fahrenheit);",
  "+  const value = formatCelsius(reading.celsius, { digits: 1 });",
  "   return (",
  "     <Card title={room.name}>",
  '-      <Metric value={value} unit="°F" />',
  '+      <Metric value={value} unit="°C" />',
  "     </Card>",
  "   );",
  " }",
].join("\n");

const SENSOR_DIFF = [
  "diff --git a/config/sensors.json b/config/sensors.json",
  "--- a/config/sensors.json",
  "+++ b/config/sensors.json",
  "@@ -8,6 +8,13 @@",
  '     "kitchen-temp": { "type": "temperature", "room": "kitchen" },',
  '     "bedroom-temp": { "type": "temperature", "room": "bedroom" },',
  '+    "living-room-climate": {',
  '+      "type": "climate",',
  '+      "room": "living-room",',
  '+      "metrics": ["temperature", "humidity"],',
  '+      "interval": 60',
  "+    },",
  '     "front-door": { "type": "contact", "room": "hallway" }',
  "   }",
  " }",
].join("\n");

const TEST_OUTPUT = [
  " ✓ src/units.test.ts (4 tests) 6ms",
  " ✓ src/widgets/TemperatureCard.test.tsx (8 tests) 41ms",
  "",
  " Test Files  2 passed (2)",
  "      Tests  12 passed (12)",
  "   Duration  1.32s",
].join("\n");

const COPY = {
  zh: {
    chat: {
      prompt: "把儀表板的溫度改成攝氏顯示，改完跑一下測試",
      title: "溫度改成攝氏",
      marker: ".*要不要順便.*",
      intro: "好，我先找出溫度是在哪裡格式化的。",
      done: [
        "改好了：",
        "",
        "- 溫度卡片改用攝氏，保留一位小數（例如 23.5 °C）",
        "- 新增 `formatCelsius()`，並補上 4 個測試",
        "- `npm test` 全部通過（12 項）",
        "",
        "要不要順便把濕度也改成百分比顯示？",
      ].join("\n"),
    },
    permission: {
      prompt: "在感測器設定加上客廳的溫濕度感測器",
      title: "新增客廳感測器",
      marker: ".*config/sensors.json.*",
      intro:
        "要加入客廳的溫濕度感測器，需要修改 `config/sensors.json`，每 60 秒回報一次溫度和濕度。",
    },
    plan: {
      prompt: "幫我規劃新手上路文件，先給我看計畫再動手",
      title: "新手上路文件",
      marker: ".*getting-started.*",
      intro: "我看過 `docs/` 了，這是我建議的做法，確認後我再開始寫：",
      plan: [
        "## 新手上路文件",
        "",
        "1. 盤點 `docs/` 現有的安裝說明，列出重複和過期的段落",
        "2. 新增 `docs/getting-started.md`：安裝、配對、建立第一個專案",
        "3. 每個步驟附上畫面說明和常見問題",
        "4. README 改成連到新文件",
        "5. 跑一次連結檢查，確認沒有失效的連結",
      ].join("\n"),
    },
  },
  en: {
    chat: {
      prompt: "Switch the dashboard temperatures to Celsius, then run the tests",
      title: "Celsius temperatures",
      marker: ".*Want me to.*",
      intro: "Sure. First I'll find where the temperature gets formatted.",
      done: [
        "Done:",
        "",
        "- The temperature card now shows Celsius with one decimal (e.g. 23.5 °C)",
        "- Added `formatCelsius()` with 4 new tests",
        "- `npm test` passes (12 tests)",
        "",
        "Want me to show humidity as a percentage too?",
      ].join("\n"),
    },
    permission: {
      prompt: "Add the living room climate sensor to the sensor config",
      title: "Living room sensor",
      marker: ".*config/sensors.json.*",
      intro:
        "To add the living room climate sensor I need to edit `config/sensors.json`. It will report temperature and humidity every 60 seconds.",
    },
    plan: {
      prompt: "Plan a getting started guide. Show me the plan before you start",
      title: "Getting started guide",
      marker: ".*getting-started.*",
      intro: "I read through `docs/`. Here is what I suggest; I'll start once you approve:",
      plan: [
        "## Getting started guide",
        "",
        "1. Review the setup notes in `docs/` and list duplicated or outdated sections",
        "2. Add `docs/getting-started.md`: install, pair, create your first project",
        "3. Explain each step with screenshots and common questions",
        "4. Point the README at the new guide",
        "5. Run a link check so no links are broken",
      ].join("\n"),
    },
  },
} as const;

export function storeDemoSceneText(
  language: StoreDemoLanguage,
  scene: StoreDemoSceneId,
): StoreDemoSceneText {
  const { prompt, title, marker } = COPY[language][scene];
  return { prompt, title, marker };
}

export interface StoreDemoScript {
  /** Timeline items emitted in order once the turn starts. */
  items: AgentTimelineItem[];
  /** A pending request left open at the end of the turn, if any. */
  permission?: Omit<AgentPermissionRequest, "id" | "provider">;
  /** Final text when the turn completes; absent while a permission stays pending. */
  finalText?: string;
}

function toolCall(
  callId: string,
  name: string,
  detail: ToolCallDetail,
  status: "running" | "completed" = "completed",
): AgentTimelineItem {
  return { type: "tool_call", callId, name, status, error: null, detail };
}

/** Returns the scripted turn for a store demo prompt, or null for any other prompt. */
export function matchStoreDemoScript(promptText: string, turnId: string): StoreDemoScript | null {
  const text = promptText.trim();
  for (const language of ["zh", "en"] as const) {
    const copy = COPY[language];
    const message = (suffix: string, body: string): AgentTimelineItem => ({
      type: "assistant_message",
      text: body,
      messageId: `${turnId}-${suffix}`,
    });
    if (text === copy.chat.prompt) {
      return {
        items: [
          message("intro", copy.chat.intro),
          toolCall(`${turnId}:read`, "read", {
            type: "read",
            filePath: "src/widgets/TemperatureCard.tsx",
            content: TEMPERATURE_DIFF,
          }),
          toolCall(`${turnId}:grep`, "grep", {
            type: "search",
            query: "formatFahrenheit",
            toolName: "grep",
            mode: "files_with_matches",
            filePaths: ["src/widgets/TemperatureCard.tsx", "src/units.ts"],
            numFiles: 2,
            numMatches: 3,
          }),
          toolCall(`${turnId}:edit-units`, "edit", {
            type: "edit",
            filePath: "src/units.ts",
            unifiedDiff: [
              "diff --git a/src/units.ts b/src/units.ts",
              "--- a/src/units.ts",
              "+++ b/src/units.ts",
              "@@ -1,2 +1,5 @@",
              " export const formatFahrenheit = (f: number) => f.toFixed(0);",
              "+",
              "+export const formatCelsius = (c: number, { digits = 1 } = {}) =>",
              "+  c.toFixed(digits);",
            ].join("\n"),
          }),
          toolCall(`${turnId}:edit-card`, "edit", {
            type: "edit",
            filePath: "src/widgets/TemperatureCard.tsx",
            unifiedDiff: TEMPERATURE_DIFF,
          }),
          toolCall(`${turnId}:bash`, "bash", {
            type: "shell",
            command: "npm test",
            output: TEST_OUTPUT,
            exitCode: 0,
          }),
          message("done", copy.chat.done),
        ],
        finalText: copy.chat.done,
      };
    }
    if (text === copy.permission.prompt) {
      return {
        items: [
          message("intro", copy.permission.intro),
          toolCall(`${turnId}:read`, "read", {
            type: "read",
            filePath: "config/sensors.json",
          }),
        ],
        permission: {
          name: "Edit",
          kind: "tool",
          title: "Edit config/sensors.json",
          detail: {
            type: "edit",
            filePath: "config/sensors.json",
            unifiedDiff: SENSOR_DIFF,
          },
        },
      };
    }
    if (text === copy.plan.prompt) {
      return {
        items: [
          message("intro", copy.plan.intro),
          toolCall(
            `${turnId}:plan`,
            "plan_approval",
            { type: "plan", text: copy.plan.plan },
            "running",
          ),
        ],
        permission: {
          name: "MockPlanApproval",
          kind: "plan",
          title: "Plan",
          description: "Review the proposed plan before implementation starts.",
          input: { plan: copy.plan.plan },
          actions: [
            {
              id: "dismiss",
              label: "Dismiss",
              behavior: "deny",
              variant: "danger",
              intent: "dismiss",
            },
            {
              id: "implement",
              label: "Implement",
              behavior: "allow",
              variant: "primary",
              intent: "implement",
            },
          ],
          metadata: { source: "mock_store_demo_plan" },
        },
      };
    }
  }
  return null;
}
