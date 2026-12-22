// Local additions and network tools. These do not depend on the daily upstream fetch.
export const ai = [
  "+.openai.com", "+.chatgpt.com", "+.oaistatic.com", "+.oaiusercontent.com",
  "+.openai.azure.com", "+.ai.com", "+.openaiapi-site.azureedge.net", "+.anthropic.com",
  "+.claude.ai", "+.servd-anthropic-website.b-cdn.net", "+.claude.com", "+.claudeusercontent.com",
  "+.gemini.google.com", "+.aistudio.google.com", "+.ai.google.dev", "+.bard.google.com",
  "+.generativelanguage.googleapis.com", "+.aiplatform.googleapis.com", "+.proactivebackend-pa.googleapis.com", "+.alkalimakersuite-pa.clients6.google.com",
  "+.perplexity.ai", "+.grok.com",
  "+.x.ai", "+.githubcopilot.com", "+.copilot.microsoft.com", "+.copilot-proxy.githubusercontent.com",
  "+.openrouter.ai", "+.poe.com", "+.mistral.ai", "+.cohere.com",
  "+.cohere.ai", "+.groq.com", "+.groqcloud.com", "+.together.ai",
  "+.together.xyz", "+.fireworks.ai", "+.replicate.com", "+.replicate.delivery",
  "+.stability.ai", "+.midjourney.com", "+.cursor.com", "+.cursor.sh",
  "+.codeium.com", "+.windsurf.com", "+.qwen.ai",
  "+.tavily.com", "+.exa.ai", "+.chatgptusercontent.com", "+.openai-cdn.com",
  "+.waa-pa.clients6.google.com", "+.ai.google.com", "+.hf.co", "+.hf.space",
  "+.huggingface.co", "+.huggingfaceusercontent.com", "+.copilot-telemetry.githubusercontent.com",
  "+.copilot-telemetry-service.githubusercontent.com", "+.notebooklm.google.com"
];

// Mainland AI that goes out directly. The daily upstream lists and cached client copies
// still contain DeepSeek, so these need rules ahead of the AI rule sets.
export const mainlandAI = ["deepseek.com", "deepseek.ai", "deepseeksvc.com", "dashscope.aliyuncs.com"];

// Clash Verge Rev rotates through these exact hosts for the home IP card.
export const ipChecks = [
  "api.ip.sb", "ipapi.co", "api.ipapi.is", "ipwho.is", "ip.api.skk.moe", "get.geojs.io"
];

// Match the socket owner. Shared runtimes, terminals and browsers are not AI identities.
export const aiProcesses = [
  String.raw`PROCESS-NAME-REGEX,(?i)^(codex|codex-cli|codex-app-server|codex-code-mode-host|chatgpt|claude|claude[ -]code|cursor|cursor-agent|cursoragent|gemini|gemini-cli|gemini-node)(\.exe)?$`,
  String.raw`PROCESS-NAME-REGEX,(?i)^(codex|claude|cursor|gemini|chatgpt) helper( \([^)]+\))?(\.exe)?$`,
  String.raw`PROCESS-NAME-REGEX,(?i)^codex \(aperitif( renderer)?\)$`,
  String.raw`PROCESS-PATH-REGEX,(?i)^.*/(codex|claude|cursor|gemini)\.app/Contents/(MacOS|Frameworks|Resources)/.+$`,
  String.raw`PROCESS-PATH-REGEX,^.+/\.local/share/claude/versions/[0-9][0-9.]*$`,
  String.raw`PROCESS-PATH-REGEX,^.+/\.local/share/cursor-agent/versions/[^/]+/(node|cursor-agent|agent)$`,
];

export const categories = [
  "anthropic", "openai", "google-gemini", "cursor",
  "windsurf", "perplexity", "xai", "deepseek", "category-ai-!cn"
];

export const infra = [
  "frpc", "frpc.exe", "frps", "frps.exe",
  "hysteria", "hysteria.exe", "leaf", "leaf.exe",
  "naive", "naive.exe", "privoxy", "privoxy.exe",
  "proxifier", "proxifier.exe", "shadowsocks", "shadowsocks.exe",
  "shadowsocksr", "shadowsocksr.exe", "sing-box", "sing-box.exe",
  "speeder", "speeder.exe", "speederv2", "speederv2.exe",
  "ss-local", "ss-local.exe", "sslocal", "sslocal.exe",
  "tailscale", "tailscale.exe", "tailscaled", "tailscaled.exe",
  "Tailscale", "Tailscale.exe", "io.tailscale.ipn.macsys.network-extension", "io.tailscale.ipn.macos.network-extension",
  "tinyvpn", "tinyvpn.exe", "trojan", "trojan.exe",
  "trojan-go", "trojan-go.exe", "tuic", "tuic.exe",
  "tuic-client", "tuic-client.exe", "udp2raw", "udp2raw.exe",
  "udp2raw_mp", "udp2raw_mp.exe", "v2ray", "v2ray.exe",
  "xray", "xray.exe", "zerotier-one", "zerotier-one.exe",
  "zerotier-one_x64.exe", "Surge", "Surge 2", "Surge 3",
  "Surge 4", "Surge%202", "Surge%203", "Surge%204"
];
