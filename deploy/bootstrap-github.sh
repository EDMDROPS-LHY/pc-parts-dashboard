#!/usr/bin/env bash
# =============================================================================
# 用 GitHub API 建 public 仓库 → 推送 main → 打印剩下的两步
#
# 用法：
#   GITHUB_TOKEN=ghp_xxx bash deploy/bootstrap-github.sh [仓库名]
#
# 为什么要脚本而不是手动点：
#   1. 幂等 —— 仓库已存在（422）就直接跳过创建，继续推送，不会中途炸；
#   2. token 不进 .git/config —— 推送时把 token 放在一次性 URL 里，
#      origin 始终是干净的 https://github.com/<owner>/<repo>.git；
#   3. 建完就把「配 Secrets / 跑一次 workflow / 装同步 cron」三行命令打出来，不靠记忆。
#
# 需要的 token 权限：
#   - classic：勾 `repo`（建仓库 + 推送都够）
#   - fine-grained：Administration 读写（建仓库）+ Contents 读写（推送）
# =============================================================================
set -euo pipefail

TOKEN="${GITHUB_TOKEN:-}"
REPO_NAME="${1:-pc-parts-dashboard}"
API="https://api.github.com"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

log() { printf '\033[36m[%s]\033[0m %s\n' "$(date '+%H:%M:%S')" "$1"; }
ok()  { printf '\033[32m[ OK ]\033[0m %s\n' "$1"; }
die() { printf '\033[31m[FAIL]\033[0m %s\n' "$1" >&2; exit 1; }

[ -n "$TOKEN" ] || die "缺少 GITHUB_TOKEN。用法：GITHUB_TOKEN=ghp_xxx bash deploy/bootstrap-github.sh"
command -v curl >/dev/null || die "需要 curl"
command -v git  >/dev/null || die "需要 git"

cd "$PROJECT_DIR"
[ -d .git ] || die "当前目录不是 git 仓库：$PROJECT_DIR"

json_get() {
  # 用 node 而不是 python：项目本来就依赖 node，少一个环境依赖
  node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);const path=process.argv[1].split('.');let v=j;for(const k of path)v=v?.[k];console.log(v??'');}catch{console.log('')}})" "$1"
}

log "校验 token 并读取账号…"
ME_JSON="$(curl -sS -H "Authorization: Bearer ${TOKEN}" -H "Accept: application/vnd.github+json" "${API}/user")"
OWNER="$(printf '%s' "$ME_JSON" | json_get login)"
[ -n "$OWNER" ] || die "token 无效或已过期（/user 没返回 login）。响应：$(printf '%s' "$ME_JSON" | head -c 200)"
ok "账号：${OWNER}"

log "创建 public 仓库 ${OWNER}/${REPO_NAME}（已存在则跳过）…"
# 请求体必须走文件：直接把含中文的 JSON 塞进 curl -d，在 Windows/Git Bash 下会被
# locale 转码毁掉，GitHub 只会回 400 "Problems parsing JSON"（实测踩过）。
# 用 node 写 UTF-8 文件，保证字节和内容都是对的。
# 用项目内相对路径而不是 mktemp：Windows 下 mktemp 返回 C:\ 绝对路径，
# 后续 rm 会被安全删除钩子拦掉（embedded drive prefix）。.git/ 天然被忽略。
PAYLOAD_FILE=".git/.bootstrap-payload.json"
REPO_NAME="$REPO_NAME" node -e '
  const fs = require("fs");
  fs.writeFileSync(process.argv[1], JSON.stringify({
    name: process.env.REPO_NAME,
    private: false,
    has_issues: false,
    has_wiki: false,
    description: "Conlor的电脑装机行情：显卡/内存三市场行情（闲鱼/eBay/日亚）+ 全品类配件美国零售价",
  }), "utf8");
' "$PAYLOAD_FILE"

HTTP_CODE="$(
  curl -sS -o /tmp/gh-repo.json -w '%{http_code}' \
    -X POST \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    -H "Content-Type: application/json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    --data-binary "@${PAYLOAD_FILE}" \
    "${API}/user/repos"
)"
rm -f "$PAYLOAD_FILE" 2>/dev/null || true
case "$HTTP_CODE" in
  201) ok "仓库已创建：https://github.com/${OWNER}/${REPO_NAME}" ;;
  422)
    ok "仓库已存在，跳过创建（继续推送）"
    ;;
  401|403)
    die "token 权限不足（HTTP ${HTTP_CODE}）：classic token 需勾 repo；fine-grained 需 Administration 读写"
    ;;
  *)
    die "创建仓库失败（HTTP ${HTTP_CODE}）：$(head -c 300 /tmp/gh-repo.json)"
    ;;
esac

log "配置 origin（不含 token）…"
git remote remove origin >/dev/null 2>&1 || true
git remote add origin "https://github.com/${OWNER}/${REPO_NAME}.git"
ok "origin = $(git remote get-url origin)"

log "推送当前分支到 main…"

# 预检 workflow 权限：仓库里有 .github/workflows/*.yml 时，GitHub 明确禁止
# 没有 `workflow` scope 的 PAT 推送这类文件（防提权）。不预检的话只会看到
# 一句 "refusing to allow a Personal Access Token to create or update workflow"，
# 很难意识到是 token 少勾了一个 box。
if git ls-files '.github/workflows/*.yml' '.github/workflows/*.yaml' | grep -q .; then
  SCOPES="$(
    curl -sS -D - -o /dev/null -H "Authorization: Bearer ${TOKEN}" "${API}/user" 2>/dev/null \
      | tr -d '\r' | awk -F': ' 'tolower($1)=="x-oauth-scopes"{print $2}'
  )"
  # fine-grained token 不返回这个头，此时留空跳过预检，交给 push 自己判断
  if [ -n "$SCOPES" ] && ! printf '%s' "$SCOPES" | tr -d ' ' | tr ',' '\n' | grep -qx 'workflow'; then
    die "token 缺少 workflow 权限，无法推送 .github/workflows/
    当前 scopes：${SCOPES}
    修复（不用换 token，值不变）：https://github.com/settings/tokens → 点开该 token
      → 勾上 workflow → Update token → 重跑本脚本"
  fi
fi

# token 只出现在这一条命令里，不写进 .git/config
git push "https://x-access-token:${TOKEN}@github.com/${OWNER}/${REPO_NAME}.git" "HEAD:main" --force-with-lease=main: 2>&1 \
  | sed "s/x-access-token:${TOKEN}@/x-access-token:***@/g" \
  || die "推送失败（若是分支保护或已存在冲突，先在页面确认仓库是空的）"

log "设置默认分支为 main…"
curl -sS -o /dev/null -X PATCH \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Accept: application/vnd.github+json" \
  -d '{"default_branch":"main"}' \
  "${API}/repos/${OWNER}/${REPO_NAME}" || true

ok "推送完成：https://github.com/${OWNER}/${REPO_NAME}"

cat <<EOF

==================== 接下来三步（都要在浏览器点几下） ====================

① 配两个 Secrets（仓库页 → Settings → Secrets and variables → Actions → New repository secret）
   VRAMGLASS_KEY = 你的 VRAMGlass key（显卡 / 内存，免费 50 次/天）
   APISH_KEY     = 你的 api.sh key（全品类配件，免费 1000 credits/月）

② 手动跑一次，确认能写回数据
   https://github.com/${OWNER}/${REPO_NAME}/actions → fetch-prices → Run workflow
   （history_limit 填 10 会额外补 10 个型号的历史，多花 10 次额度；不填就只抓当天）

③ 让服务器每 6 小时从 GitHub 拉数据（在本机执行）
   bash deploy/sync-data.sh 8.138.223.58 ${OWNER}/${REPO_NAME}

=========================================================================
EOF
