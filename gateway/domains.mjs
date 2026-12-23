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
  "+.copilot-telemetry-service.githubusercontent.com", "+.notebooklm.google.com",
  // AI client telemetry: Sentry envelopes, Datadog logs/API and Amplitude MCP stats.
  "+.ingest.us.sentry.io", "+.ingest.sentry.io", "+.api.datadoghq.com",
  "+.http-intake.logs.us5.datadoghq.com", "+.browser-intake-datadoghq.com", "+.mcp.amplitude.com"
];

// Mainland AI that goes out directly. The daily upstream lists and cached client copies
// still contain DeepSeek, so these need rules ahead of the AI rule sets.
export const mainlandAI = ["deepseek.com", "deepseek.ai", "deepseeksvc.com", "dashscope.aliyuncs.com"];

// notarytool uploads to Apple's notarization service through the Japan VPS. Its process rule is
// added before direct and AI rules in travel.mjs so it also applies inside AI coding agents.
export const notaryTool = "PROCESS-NAME,notarytool";

// Apple notarization lookup and direct endpoints for the remaining processes (including stapler).
// https://developer.apple.com/documentation/security/customizing-the-notarization-workflow
export const notarization = [
  "PROCESS-NAME,stapler",
  "DOMAIN-SUFFIX,appstoreconnect.apple.com", "DOMAIN,api.apple-cloudkit.com",
  "DOMAIN,notary-submissions-prod.s3-accelerate.amazonaws.com", "DOMAIN,notary-submissions-prod.s3.us-west-2.amazonaws.com"
];

// App downloads, music and video share itunes.apple.com with purchases but would drain the ISP plan.
export const appleMedia = String.raw`DOMAIN-REGEX,^(iosapps|osxapps|aod(-ssl)?|audio(-ssl)?|streamingaudio|mvod|video-ssl|hls[a-z-]*|np-edge|play-edge)\.itunes\.apple\.com$`;

// US payments and the Apple storefront (sign-in, purchases, subscriptions, gift cards).
// Merchant sites are not listed; their checkout frames and card verification are.
export const usPayment = [
  ...["apple.com", "www.apple.com", "redeem.apple.com", "reportaproblem.apple.com",
    "account.apple.com", "appleid.apple.com", "idmsa.apple.com", "gsa.apple.com",
    "music.apple.com", "tv.apple.com", "one.apple.com",
    "pay.google.com", "payments.google.com", "wallet.google.com",
    "amazon.com", "www.amazon.com", "pay.amazon.com", "payments.amazon.com",
    "purchase.mp.microsoft.com", "paymentinstruments.mp.microsoft.com", "pmservices.cp.microsoft.com",
    "checkout.shopify.com", "pay.shopify.com"].map(d=>"DOMAIN,"+d),
  ...["store.apple.com", "apps.apple.com", "itunes.apple.com",
    "paypal.com", "paypalobjects.com", "paypal.me", "paypal-gifts.com", "venmo.com",
    "braintreegateway.com", "braintree-api.com", "braintreepayments.com",
    "stripe.com", "stripe.network", "stripecdn.com", "link.com", "shop.app", "shopifycs.com",
    "squareup.com", "squarecdn.com", "square.link", "cash.app", "afterpay.com", "affirm.com",
    "authorize.net", "cybersource.com", "cardinalcommerce.com", "adyen.com", "checkout.com", "plaid.com",
    "paddle.com", "lemonsqueezy.com", "fastspring.com", "recurly.com", "chargebee.com", "2checkout.com",
    "visa.com", "mastercard.com", "americanexpress.com", "aexp-static.com", "discover.com"].map(d=>"DOMAIN-SUFFIX,"+d)
];

// Clash Verge Rev rotates through these exact hosts for the home IP card.
export const ipChecks = [
  "api.ip.sb", "ipapi.co", "api.ipapi.is", "ipwho.is", "ip.api.skk.moe", "get.geojs.io"
];

// Match the socket owner. Shared runtimes, terminals and browsers are not AI identities.
export const aiProcesses = [
  String.raw`PROCESS-NAME-REGEX,(?i)^(codex|codex-cli|codex-app-server|codex-code-mode-host|chatgpt|claude|claude[ -]code|cursor|cursor-agent|cursoragent|gemini|gemini-cli|gemini-node|language_server|antigravity)(\.exe)?$`,
  String.raw`PROCESS-NAME-REGEX,(?i)^(codex|claude|cursor|gemini|chatgpt|antigravity) helper( \([^)]+\))?(\.exe)?$`,
  String.raw`PROCESS-NAME-REGEX,(?i)^codex \(aperitif( renderer)?\)$`,
  String.raw`PROCESS-PATH-REGEX,(?i)^.*/(codex|claude|cursor|gemini|antigravity)\.app/Contents/(MacOS|Frameworks|Resources|Helpers)/.+$`,
  String.raw`PROCESS-PATH-REGEX,^.*/node_modules/@anthropic-ai/claude-code/.+$`,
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
