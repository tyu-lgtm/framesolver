# TecSA を AI から使う（API v1）

TecSA（テスト版、tectonica Structural Analysis）は、画面のほかに **HTTP の API** で操作できます。
ChatGPT・Copilot・Codex などの AI に「モデルを作って解析して」と頼むと、AI がこの API を呼んで操作します。

## 1. 使える AI と使えない AI

| AI | 使えるか | 理由 |
|---|---|---|
| GitHub Copilot（VS Code のエージェントモード） | ✓ | このPCでコマンド・HTTP を実行できる |
| OpenAI Codex（CLI・VS Code 拡張） | ✓ | 同上 |
| ChatGPT デスクトップアプリ・ブラウザ版 | — | ChatGPT はインターネット側で動くので、このPCの中（127.0.0.1）には届かない |
| Claude Code・OpenBot など、このPCで動く AI | ✓ | 同上 |

ChatGPT（ブラウザ）に使わせるには、このPCを外へ公開する仕組み（トンネル）が必要です。安全のため、今は用意していません。

## 2. 接続先

- TecSA を起動すると、計算サーバーが **このPCの中だけ** で動きます（外からは届きません）。
- 番号（ポート）: 固定版 `8772`、最新版 `8771`（使用中なら別の番号）。
- いまの接続先は `%APPDATA%\framesolver\api.json` に書いてあります（`"url"`）。
- 画面の Apps → **API 設定** に、接続先と「AI に渡す説明」が出ます（コピーして AI に貼る）。

## 3. AI に渡す説明（コピーして使う）

```
framesolver（立体骨組の解析ソフト）を HTTP API で操作してください。接続先: http://127.0.0.1:8772
まず GET http://127.0.0.1:8772/api/v1 を読んで使い方を確認し、GET /api/v1/commands でコマンドと例を見てください。
単位は N, mm, rad。モデルは POST /api/v1/commands {"commands":[{"op":..., "args":...}]} で作り、
POST /api/v1/analyze で解析、GET /api/v1/results?lc=荷重ケース名 で結果を読みます。
```

OpenAPI（API の説明書の標準形式）: `GET /api/openapi.json`

## 4. 主な入口

| 入口 | 内容 |
|---|---|
| `GET /api/v1` | 使い方（AI はまずここを読む） |
| `GET /api/v1/commands` | 全コマンドの説明・引数・例 |
| `POST /api/v1/new` `{name}` | 新規モデル（材料 1: SN400B 付き） |
| `POST /api/v1/open` `{path}` | .fsj または Gen NX の .mgt を開く |
| `POST /api/v1/commands` `{commands:[{op,args}…]}` | コマンドをまとめて実行（失敗したらそこで止まり、理由と番号を返す） |
| `POST /api/v1/command` `{op,args}` | コマンドを 1 つ実行 |
| `POST /api/v1/analyze` | 解析（全荷重ケース・組合せ） |
| `GET /api/v1/results?lc=DL` | 変位・反力・梁の断面力（I・1/4・2/4・3/4・J、Gen NX の結果表と同じ並び） |
| `GET /api/v1/model` / `PUT /api/v1/model` | モデル全体の JSON（.fsj と同じ） |
| `GET /api/v1/summary` | 概要（節点数・要素数・荷重ケース） |
| `POST /api/v1/save` `{path, overwrite}` | 保存 |
| `POST /api/v1/undo` / `redo` | 元に戻す・やり直し |
| `POST /api/v1/modal` `{num}` | 固有値解析 |

## 5. 例（PowerShell）

```powershell
$u = "http://127.0.0.1:8772"
Invoke-RestMethod "$u/api/v1/new" -Method Post -ContentType "application/json" -Body '{"name":"門形"}'
$cmds = @{ commands = @(
  @{ op = "section_set"; args = @{ name = "H-400x200"; shape = "H"; dims = @(400,200,8,13) } },
  @{ op = "node_add";    args = @{ coords = @(@(0,0,0), @(6000,0,0), @(0,0,4000), @(6000,0,4000)) } },
  @{ op = "elem_add";    args = @{ pairs = @(@(1,3), @(2,4), @(3,4)); mat = 1; sec = 1 } },
  @{ op = "support_set"; args = @{ ids = @(1,2); flags = "111111" } },
  @{ op = "beam_load";   args = @{ lc = "DL"; ids = @(3); type = "UNIFORM"; w = -20; dir = "global_z" } }
) } | ConvertTo-Json -Depth 8
Invoke-RestMethod "$u/api/v1/commands" -Method Post -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($cmds))
Invoke-RestMethod "$u/api/v1/analyze" -Method Post
(Invoke-RestMethod "$u/api/v1/results?lc=DL").beam_forces."3"
```

## 6. 注意

- テスト版です。結果は必ず人が確認してください。Gen NX と一致を確かめた範囲は `docs/GenNX差分.md`。
- 画面を開いたまま AI が操作すると、画面は自動で最新のモデルになります。
- モデルを変えると解析結果は消えます（もう一度 analyze）。
- 認証はありません（このPCの中だけで動くため）。他の人のPCからは使えません。
