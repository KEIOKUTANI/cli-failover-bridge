# cli-failover-bridge（日本語ドキュメント）

自宅の Mac mini や Linux 開発機上で動作する**公式コーディング CLI（`claude` / `codex` / `opencode`）**を **Tailscale 閉域網越し**に束ね、**3段自動フェイルオーバー**と**統一トークン計測**を行う依存ゼロ（Node.js 標準ライブラリのみ）のローカルブリッジです。

> **利用目的と規約遵守について**: 本ツールは**個人開発者が自分自身のマシンを外出先等からリモート操作するための単一ユーザー用オーケストレーター**です。サブスクリプションの OAuth トークン抜き出しや、外部公開用の互換 API プロキシ化は一切行わず、各社公式 CLI のヘッドレス JSON モード（`claude -p` / `codex exec` / `opencode run`）をローカル実行します。

## 特徴

1. **「ACL全開＋SSH鍵丸渡し」のリスクを排除**: `127.0.0.1` 限定バインド＋Bearer認証＋`ALLOWED_ROOT` ディレクトリ制限＋子プロセスへの認証環境変数ストリップにより、クラウド側AIエージェントに自宅LANや `~/.config` の秘密鍵を丸ごと渡さずに作業だけを委任できます。
2. **3段自動フェイルオーバー（5分クールダウン付き）**:
   - **第1優先**: `claude`（`sonnet`）
   - **第2優先**: `codex`（`gpt-6-luna`）
   - **最終退避**: `opencode`（`openrouter/deepseek/deepseek-v4.1-flash-1017`）
3. **無料シェル実行（`POST /exec`）との分離**: 構文チェックやテスト実行は LLM トークン消費ゼロで同期実行し、推論が必要な場面だけ `POST /run` を使えます。
4. **統一トークン＆モデル可視化**: どの CLI で実行・フォールバックされたかを統一 `usage` JSON と `stdout` 末尾の `[CLI]` 1行フッターで自動返却します。

セットアップ手順・API仕様は `README.md` および同梱の `launchd/com.example.cli-failover-bridge.plist` を参照してください。
