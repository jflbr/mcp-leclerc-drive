// A minimal MCP Apps host for tests: embeds dist/ui/app.html in an iframe, speaks
// the real AppBridge protocol, forwards the view's tool calls to the page's
// `window.__callTool` (Playwright binds it to fixtures) and records openLink.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

declare global {
  interface Window {
    __callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
    __opened: string[];
    __deliver(result: unknown): Promise<void>;
    __ready: Promise<void>;
    __theme(t: "light" | "dark"): Promise<void>;
  }
}

window.__opened = [];
const iframe = document.getElementById("app") as HTMLIFrameElement;

window.__ready = (async () => {
  const html = await (await fetch("/app.html")).text();
  const bridge = new AppBridge(
    null,
    { name: "TestHost", version: "1.0.0" },
    { openLinks: {}, serverTools: {}, logging: {} },
    {
      hostContext: {
        theme: "light",
        displayMode: "inline",
        availableDisplayModes: ["inline"],
        containerDimensions: { maxHeight: 900, width: 640 },
        platform: "web",
      },
    },
  );
  bridge.oncalltool = async (params) => (await window.__callTool(params.name, (params.arguments ?? {}) as Record<string, unknown>)) as never;
  bridge.onopenlink = async ({ url }) => {
    window.__opened.push(url);
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    if (height) iframe.style.height = `${height}px`;
  };
  const initialized = new Promise<void>((resolve) => (bridge.oninitialized = () => resolve()));
  iframe.srcdoc = html;
  await new Promise((r) => (iframe.onload = r));
  await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
  await initialized;
  window.__deliver = (result) => bridge.sendToolResult(result as never);
  window.__theme = (theme) => bridge.sendHostContextChange({ theme });
})();
