#!/bin/bash
set -euo pipefail
umask 077
base="$(cd "$(dirname "$0")" && pwd -P)"
if [[ ! -f "$base/dsh-crypto-assistant-3.3.4.tgz" && -d "$base/../dist" ]]; then
  base="$(cd "$base/../dist" && pwd -P)"
fi
package="$base/dsh-crypto-assistant-3.3.4.tgz"
runtime="/Applications/DeepSeek Harness.app/Contents/Resources/runtime"
cli="$runtime/cli/bin/dsh"
node="$runtime/primary-runtime/dependencies/node/bin/node"
profile="${DSH_HOME:-$HOME/.dsh}/profiles/desktop"
if [[ ! -f "$package" || ! -x "$cli" || ! -x "$node" || ! -f "$profile/package.json" ]]; then
  echo "请将本脚本和 3.3.4 安装包放在同一目录（或保留在 scripts/ 下配合 dist/），并确认已安装并打开过 DeepSeek Harness。"
  exit 1
fi
if /usr/bin/pgrep -x 'DeepSeek Harness' >/dev/null 2>&1; then
  echo "DeepSeek Harness 仍在运行。请先检查持仓和进行中的任务，在合适的时间完全退出后再运行此安装脚本。"
  exit 1
fi
if [[ -f "$base/SHA256SUMS-3.3.4" ]]; then
  (cd "$base" && /usr/bin/grep '  dsh-crypto-assistant-3.3.4.tgz$' SHA256SUMS-3.3.4 | /usr/bin/shasum -a 256 -c -)
fi
backup="$(mktemp -d "$base/backup-3.3.4-XXXXXX")"
for file in package.json pnpm-lock.yaml pnpm-workspace.yaml; do
  if [[ -f "$profile/$file" ]]; then cp -p "$profile/$file" "$backup/"; fi
done
if [[ -d "$profile/node_modules/dsh-crypto-assistant" ]]; then
  /usr/bin/tar -chzf "$backup/previous.tgz" -C "$profile/node_modules" dsh-crypto-assistant
fi
echo "已备份插件和包管理配置到 $backup"
if [[ -d "$profile/node_modules/dsh-crypto-assistant" ]]; then
  "$cli" plugin --profile desktop remove dsh-crypto-assistant
fi
"$cli" plugin --profile desktop add "$package" --offline --ignore-scripts
"$node" -e 'const root=process.argv[1]; const fs=require("node:fs"); if(require(root+"/package.json").version!=="3.3.4"||!fs.existsSync(root+"/lib/research-worker.js")) process.exit(1)' "$profile/node_modules/dsh-crypto-assistant"
echo "币圈助手 3.3.4 安装完成。请保留原安装包，重新打开 DeepSeek Harness 后进入「币圈助手 → 设置」。"
