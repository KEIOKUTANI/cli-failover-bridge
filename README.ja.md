# cli-failover-bridge（日本語ドキュメント）

**Gemini・Meta Muse・ChatGPT（GPTs）・iPhoneショートカット・GitHub Actions など「HTTPを叩けるあらゆるクラウドAI／端末」から、Tailscale や Cloudflare Tunnel 越しに自宅 Mac mini / Linux の公式コーディングCLIを安全に貫通・3段自動フェイルオーバーさせる依存ゼロのブリッジサーバーです。**

```mermaid
flowchart LR
    subgraph Clients["1. 出し元（どこからでも指示）"]
        C1["仮想マシン/HTTP持ちクラウドAI<br/>(Gemini / Meta Muse / GPTs)"]
        C2["スマホ・自動化ツール<br/>(iPhoneショートカット / n8n / Slack)"]
        C3["CI・別マシン<br/>(GitHub Actions / ノートPC)"]
    end

    subgraph Tunnel["2. 中継（ポート開放不要のトンネル）"]
        T1["Tailscale Serve<br/>(Tailnet閉域: Muse / スマホ / CI)"]
        T2["Tailscale Funnel / Cloudflare Tunnel<br/>(HTTPS+Bearer認証: Gemini VM / GPTs)"]
    end

    subgraph Local["3. 出し先（自宅Mac mini / Linux: 127.0.0.1:8787）"]
        E["POST /exec<br/>無料シェル同期実行 (0 tokens / $0.00)"]
        R["POST /run (3段自動フェイルオーバー)"]
        R --> L1["Tier 1: claude (sonnet)"]
        L1 -->|上限 / エラー| L2["Tier 2: codex (gpt-6-luna)"]
        L2 -->|上限 / エラー| L3["Tier 3: opencode (OpenRouter DeepSeek)"]
    end

    C1 --> T1
    C1 --> T2
    C2 --> T1
    C2 --> T2
    C3 --> T1
    T1 --> E
    T1 --> R
    T2 --> E
    T2 --> R
```

## 「出し元 → 中継 → 出し先」の全パターン対応表

| レイヤー | 対応パターン | 使い分けの目安 |
| :--- | :--- | :--- |
| **1. 出し元（司令塔）** | **Gemini**（仮想マシン実行）、**Meta Muse**（Tailscale内蔵）、**ChatGPT / GPTs**（Actions）、**iPhoneショートカット**、**GitHub Actions**、**n8n / Slack Bot** | HTTP `POST` を投げられるクラウドAI・端末なら何でもOK。 |
| **2. 中継（トンネル）** | **Tailscale Serve**（Tailnet閉域網内のみ） | **Meta Muse** や自分のスマホ・PC・GitHub Actions など、Tailnet に参加できる出し元向け（最も堅牢）。 |
| **2. 中継（トンネル）** | **Tailscale Funnel** または **Cloudflare Tunnel** | **Gemini の仮想マシン** や **Custom GPTs** など、Tailnet 外のクラウド環境から自宅へ貫通させるときに使用。必ず48文字以上の `BRIDGE_TOKEN` を設定。 |
| **3. 出し先（自宅機）** | **`POST /exec`**（0トークン確認）＋ **`POST /run`**（`claude` → `codex` → `opencode`） | ビルド・テスト・git確認は `/exec` で完全無料化。実装は3段フェイルオーバーで止めず・課金も跳ねさせない。 |

## なぜ「SSH鍵丸渡し（ACLオフ）」ではなくブリッジを挟むのか

本番プロジェクトや各種APIキーが入った自宅メイン機に、クラウドAIへ SSH 鍵をそのまま渡すと誤操作やプロンプトインジェクション時の被害範囲が大きすぎます。本ブリッジは以下を標準装備しています。

- `127.0.0.1` 限定バインド（ルーターのポート開放不要）
- `ALLOWED_ROOT` による作業ディレクトリ制限＋環境変数の自動ストリップ
- 3つのCLIのバラバラなJSON出力を統一 `usage` に正規化し、`stdout` 末尾に `[CLI] runner=... model=... tokens=...` の1行フッターを自動付与

> **利用目的と規約遵守**: 個人開発者が自身のマシンをリモート操作する単一ユーザー用途向けです。OAuthトークンの抜き出しや外部公開用の互換APIプロキシ化は行わず、各社公式CLIのヘッドレスJSONモードをローカル実行します。

詳しい起動コマンド・API例は [README.md](./README.md) と `launchd/com.example.cli-failover-bridge.plist` を参照してください。
