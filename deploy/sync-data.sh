#!/usr/bin/env bash
# =============================================================================
# Conlor的电脑装机行情 —— 数据同步安装器（把 GitHub 上的行情快照同步到服务器）
#
# 为什么需要这个脚本：
#   .github/workflows/fetch-prices.yml 只负责把 prices.json / history.json commit 回仓库，
#   .github/workflows/fetch-components.yml 只负责把 components.json commit 回仓库，
#   服务器上的 /var/www/pc-parts/data/ 不会自己更新 —— 不补这一步，线上永远显示示例数据。
#
# 为什么用「服务器 cron + 拉取」而不是「Actions 里 SSH 部署」：
#   Actions 方案要在仓库 Secrets 里存一把能登录生产机的 SSH 私钥，
#   pull 方案（本脚本）机器上没有任何 GitHub 凭据，权限面更小；
#   代价是仓库必须是 public（匿名读 GitHub API / raw 都可以）。
#
# 用法：
#   bash deploy/sync-data.sh <服务器IP> <owner/repo> [branch] [用户名] [SSH密钥路径]
#
# 示例：
#   bash deploy/sync-data.sh 8.138.223.58 myname/pc-parts-dashboard
#   bash deploy/sync-data.sh 8.138.223.58 myname/pc-parts-dashboard main root ~/.ssh/id_rsa
#   SSH_KEY=~/.ssh/id_rsa BRANCH=main bash deploy/sync-data.sh 8.138.223.58 myname/pc-parts-dashboard
#   bash deploy/sync-data.sh 1.2.3.4 owner/repo main --print-remote   # 只打印将安装的脚本自检用
#
# 环境变量（都可选，优先级低于位置参数）：
#   SSH_KEY      私钥路径；不传则用 ssh-agent 里已加载的密钥
#   REMOTE_USER  登录用户名，默认 root
#   BRANCH       分支，默认 main
#
# 它会做四件事：
#   1. 把远端同步脚本装到 /usr/local/bin/pc-parts-sync-data.sh（755 root:root）
#   2. 装 /etc/cron.d/pc-parts-sync：`17 */6 * * *`（错开整点，避开 Actions 执行窗口）
#   3. 立刻手动跑一次，并打印「拉到多少字节 / JSON 是否合法」
#   4. 只写 /var/www/pc-parts/data/ 与上述两个文件 —— 不碰天气站、不改 nginx、不重启服务
# =============================================================================
set -euo pipefail

APP_NAME="pc-parts-sync-data"
REMOTE_DIR="/var/www/pc-parts"
REMOTE_DATA_DIR="${REMOTE_DIR}/data"
REMOTE_BIN="/usr/local/bin/${APP_NAME}.sh"
REMOTE_CRON="/etc/cron.d/pc-parts-sync"
REMOTE_LOG="/var/log/pc-parts-sync.log"
REMOTE_TMP="/tmp/${APP_NAME}.sh"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
LOCAL_TMP="${PROJECT_DIR}/.${APP_NAME}.sh.tmp"

log()  { printf '\033[36m[%s]\033[0m %s\n' "$(date '+%H:%M:%S')" "$1"; }
ok()   { printf '\033[32m[ OK ]\033[0m %s\n' "$1"; }
warn() { printf '\033[33m[WARN]\033[0m %s\n' "$1"; }
die()  { printf '\033[31m[FAIL]\033[0m %s\n' "$1" >&2; exit 1; }

# ---- 0. 参数解析 -----------------------------------------------------------
PRINT_REMOTE=0
POSITIONAL=()
for arg in "$@"; do
  case "${arg}" in
    --print-remote) PRINT_REMOTE=1 ;;
    -h|--help)
      sed -n '3,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) POSITIONAL+=("${arg}") ;;
  esac
done

REMOTE_HOST="${POSITIONAL[0]:-}"
REPO="${POSITIONAL[1]:-}"
BRANCH="${POSITIONAL[2]:-${BRANCH:-main}}"
REMOTE_USER="${POSITIONAL[3]:-${REMOTE_USER:-root}}"
SSH_KEY="${POSITIONAL[4]:-${SSH_KEY:-}}"

# --print-remote 只做本地自检，允许占位值
if (( PRINT_REMOTE )); then
  REMOTE_HOST="${REMOTE_HOST:-0.0.0.0}"
  REPO="${REPO:-owner/repo}"
fi

if [[ -z "${REMOTE_HOST}" || -z "${REPO}" ]]; then
  cat >&2 <<USAGE
用法：$0 <服务器IP> <owner/repo> [branch] [用户名] [SSH密钥路径]

  <服务器IP>      云服务器公网 IP（必填）
  <owner/repo>    GitHub 仓库，例如 myname/pc-parts-dashboard（必填，仓库需为 public）
  [branch]        默认 main
  [用户名]        默认 root
  [SSH密钥路径]   默认用 ssh-agent 中的密钥；也可用环境变量 SSH_KEY

示例：
  $0 8.138.223.58 myname/pc-parts-dashboard
  $0 8.138.223.58 myname/pc-parts-dashboard main root ~/.ssh/id_rsa
  $0 1.2.3.4 owner/repo main --print-remote

注意：本脚本只安装「服务器 cron 拉取数据」这一层；
     站点文件本身仍由 deploy/upload.sh 部署，nginx 的 /pc/ 片段需按 deploy/nginx.conf 手动合并。
USAGE
  exit 1
fi

# ---- 1. 入参校验（全部要拼进远端脚本/命令，必须严格白名单）----------------
# 为什么逐项校验：这些值会被拼进 ssh 的远端命令与生成的脚本里，
# 一个 `$(...)` 或引号就能变成远端任意命令执行。宁可严格，也不做「大致判断」。
assert_safe_host() {
  local host="$1"
  [[ -n "${host}" ]] || die "服务器 IP 为空"
  if [[ ! "${host}" =~ ^[A-Za-z0-9.:-]+$ ]]; then
    die "服务器地址含非法字符（只允许字母/数字/点/冒号/连字符）：\"${host}\""
  fi
}

assert_safe_repo() {
  local repo="$1"
  if [[ ! "${repo}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    die "仓库格式必须是 owner/repo（只允许字母/数字/点/下划线/连字符）：\"${repo}\""
  fi
}

assert_safe_branch() {
  local branch="$1"
  if [[ ! "${branch}" =~ ^[A-Za-z0-9._/-]+$ ]]; then
    die "分支名含非法字符（只允许字母/数字/点/下划线/斜杠/连字符）：\"${branch}\""
  fi
  if [[ "${branch}" == *..* ]]; then
    die "分支名不允许包含 ..：\"${branch}\""
  fi
}

# 路径护栏：与 upload.sh 同一套规则，重复声明是为了两个脚本互不依赖
assert_safe_remote_dir() {
  local dir="${1:-}"
  if [[ -z "${dir}" ]]; then
    die "拒绝执行：目标目录为空"
  fi
  case "${dir}" in
    /var/www/?*) : ;;
    *) die "拒绝执行：目录不在 /var/www/ 下（实际值：\"${dir}\"）" ;;
  esac
  if [[ "${dir}" == *..* || "${dir}" == *'*'* || "${dir}" == *' '* || "${dir}" == *"'"* ]]; then
    die "拒绝执行：目录含非法字符（实际值：\"${dir}\"）"
  fi
  if (( ${#dir} <= 10 )); then
    die "拒绝执行：目录过短（实际值：\"${dir}\"）"
  fi
  if [[ "${dir}" != "/var/www/pc-parts" && "${dir}" != "/var/www/pc-parts/data" ]]; then
    die "拒绝执行：本站数据目录必须是 /var/www/pc-parts[/data]（实际值：\"${dir}\"）"
  fi
}

assert_safe_host "${REMOTE_HOST}"
assert_safe_repo "${REPO}"
assert_safe_branch "${BRANCH}"
assert_safe_remote_dir "${REMOTE_DIR}"
assert_safe_remote_dir "${REMOTE_DATA_DIR}"
# --print-remote 的 stdout 必须是「干净的可执行脚本」，
# 所以这条确认信息在打印模式下不输出，否则会被一起重定向进 .sh 里
if (( ! PRINT_REMOTE )); then
  ok "入参校验通过：repo=${REPO}@${BRANCH}，数据目录=${REMOTE_DATA_DIR}"
fi

RAW_BASE="https://raw.githubusercontent.com/${REPO}/${BRANCH}"
# 主源：Contents API（国内可达；匿名 60 次/小时，本脚本一天只用 12 次）
API_BASE="https://api.github.com/repos/${REPO}/contents"
# 末位兜底：jsDelivr（可能缓存 12 小时，仅在前两个都不可达时使用）
JSDELIVR_BASE="https://cdn.jsdelivr.net/gh/${REPO}@${BRANCH}"

# ---- 2. 生成要在服务器上运行的同步脚本 -------------------------------------
# 用带 @@占位符的引号 heredoc + sed 替换：比在未加引号的 heredoc 里拼变量安全得多
# （后者一旦变量里出现 $ 或反引号，就会被远端 shell 二次求值）。
render_remote_script() {
  sed -e "s|@@API_BASE@@|${API_BASE}|g" \
      -e "s|@@RAW_BASE@@|${RAW_BASE}|g" \
      -e "s|@@JSDELIVR_BASE@@|${JSDELIVR_BASE}|g" \
      -e "s|@@BRANCH@@|${BRANCH}|g" \
      -e "s|@@DATA_DIR@@|${REMOTE_DATA_DIR}|g" \
      -e "s|@@LOG_FILE@@|${REMOTE_LOG}|g" <<'REMOTE_SCRIPT'
#!/usr/bin/env bash
# =============================================================================
# Conlor的电脑装机行情 —— 行情快照同步脚本（由 deploy/sync-data.sh 安装，请勿手改）
#
# 由 /etc/cron.d/pc-parts-sync 每 6 小时调用一次：
#   经 Contents API（主源，国内可达）拉 prices.json / components.json / history.json，
#   校验是合法 JSON 后原子替换 /var/www/pc-parts/data/ 下的同名文件。
#
# 设计要点：
#   · 先写 .tmp 再 mv —— 同一目录内的 mv 是原子的，
#     下载/校验任意一步失败都不会把线上正在用的文件弄坏；
#   · 校验失败就删临时文件并以非 0 退出，绝不覆盖现有文件；
#   · history.json / components.json 允许 404（历史还没累积、或还没配 APISH_KEY 时属正常），不算失败；
#   · 日志只保留最近 500 行，避免长期运行把磁盘写满。
#
# 退出码：0 成功（history 缺失也算成功）；1 价格快照更新失败；2 数据目录不存在
# =============================================================================
# 这里刻意不用 set -e：失败要先把原因写进日志再退出，
# set -e 会在写日志之前就把脚本掐掉，cron 场景下等于没有任何线索。
set -uo pipefail

API_BASE='@@API_BASE@@'
RAW_BASE='@@RAW_BASE@@'
JSDELIVR_BASE='@@JSDELIVR_BASE@@'
BRANCH_NAME='@@BRANCH@@'
DATA_DIR='@@DATA_DIR@@'
LOG_FILE='@@LOG_FILE@@'
LOG_MAX_LINES=500
TARGET_OWNER='www-data:www-data'
CURL_TIMEOUT=30

# 注意：这里刻意不 mkdir -p "$DATA_DIR"。
# 数据目录是「站点已部署」的标志，缺了它说明 upload.sh 还没跑过；
# 提前建好会把这个信号抹掉，让人以为是同步坏了，其实就是没部署。

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >> "$LOG_FILE" 2>/dev/null || true
}

# 日志截断：超过上限就只留最后 500 行
trim_log() {
  [ -f "$LOG_FILE" ] || return 0
  local lines
  lines=$(wc -l < "$LOG_FILE" 2>/dev/null || echo 0)
  lines=${lines//[!0-9]/}
  [ -n "$lines" ] || lines=0
  if [ "$lines" -gt "$LOG_MAX_LINES" ]; then
    tail -n "$LOG_MAX_LINES" "$LOG_FILE" > "${LOG_FILE}.tmp" 2>/dev/null && mv "${LOG_FILE}.tmp" "$LOG_FILE"
  fi
}

# 判断一个文件是不是合法 JSON。
# 优先用 python3 真正解析（能挡住「首尾都是括号但中间是垃圾」这种）；
# 机器上没有 python3 时退化为首尾字符检查 —— 弱一些，但总比不校验强。
# 注意：绝不能依赖 node，服务器上不保证有 Node 运行时。
is_valid_json() {
  local file="$1"
  [ -s "$file" ] || return 1

  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys
json.load(open(sys.argv[1], encoding="utf-8"))' "$file" >/dev/null 2>&1
    return $?
  fi

  local first last
  first=$(head -c 256 "$file" | tr -d '[:space:]' | tr -d '\357\273\277' | cut -c1)
  last=$(tail -c 256 "$file" | tr -d '[:space:]' | tail -c 1)
  [ "$first" = '{' ] && [ "$last" = '}' ]
}

# 仓库里各文件的真实位置。
# prices.json / components.json 由 Actions 直接写到 public/data/（前端优先读那里，也进版本库）；
# 但 history.json 不一样：唯一真源在**仓库根目录** data/history.json，
# public/data/history.json 只是 scripts/sync-data.mjs 构建时复制出来的产物，且被 .gitignore 忽略。
# 早期这里统一拼 /public/data/，导致 history 每轮都 404、走到「允许 404 就跳过」的分支 ——
# 日志只有一行 SKIP，线上趋势图看起来一直正常，实际永远停在最后一次手工部署的那一刻。
raw_path() {
  case "$1" in
    history.json) echo 'data/history.json' ;;
    *) echo "public/data/$1" ;;
  esac
}

# 从多个源依次尝试下载到 $2，成功（HTTP 200）返回 0。
#
# 为什么需要多源：国内阿里云到 raw.githubusercontent.com 是 TLS 重置
# （实测 curl: (35) Connection reset by peer），而同一台机器访问 api.github.com
# 稳定 200 / 0.3s。所以主源改用 Contents API（匿名 60 次/小时，我们一天只用 12 次），
# raw 与 jsDelivr 只作兜底。单源方案在这台机器上必然长期失败，
# 而 404/000 又会被「允许 404 就跳过」吞掉 —— 正是最危险的那种静默。
#
# 结果写进全局：LAST_CODE（最后一次 HTTP 码）、LAST_SOURCE（成功时用的源）
fetch_file() {
  local name="$1"
  local tmp="$2"
  local rel i code
  rel="$(raw_path "$name")"

  local urls=(
    "${API_BASE}/${rel}?ref=${BRANCH_NAME}"
    "${RAW_BASE}/${rel}"
    "${JSDELIVR_BASE}/${rel}"
  )
  local accepts=(
    'application/vnd.github.raw'
    ''
    ''
  )
  local labels=('contents-api' 'raw' 'jsdelivr')

  LAST_CODE='000'
  LAST_SOURCE=''
  for i in 0 1 2; do
    rm -f "$tmp" 2>/dev/null || true
    if [ -n "${accepts[$i]}" ]; then
      code=$(curl -sS --max-time "$CURL_TIMEOUT" -H "Accept: ${accepts[$i]}" \
        -o "$tmp" -w '%{http_code}' "${urls[$i]}" 2>>"$LOG_FILE") || code='000'
    else
      code=$(curl -sS --max-time "$CURL_TIMEOUT" \
        -o "$tmp" -w '%{http_code}' "${urls[$i]}" 2>>"$LOG_FILE") || code='000'
    fi
    LAST_CODE="$code"
    log "  fetch ${name} via ${labels[$i]}: HTTP ${code}"
    if [ "$code" = '200' ]; then
      LAST_SOURCE="${labels[$i]}"
      return 0
    fi
  done
  rm -f "$tmp" 2>/dev/null || true
  return 1
}

# 同步单个文件。
# 参数 1：文件名（prices.json / components.json / history.json）
# 参数 2：是否允许 404（1 = 允许，用于 history 与 components —— 它们可能「尚未生成」）
# stdout 输出简短结果（成功为字节数），供安装器手动跑一次时展示。
sync_file() {
  local name="$1"
  local allow_404="$2"
  local tmp="${DATA_DIR}/.${name}.tmp"
  local code bytes

  if ! fetch_file "$name" "$tmp"; then
    code="$LAST_CODE"
    if [ "$code" = "404" ] && [ "$allow_404" = "1" ]; then
      log "SKIP ${name}: 上游 404（可能尚未生成），保留现有文件"
      echo "SKIP(404)"
      return 0
    fi
    log "FAIL ${name}: 三个源均未取到（最后 HTTP ${code}），现有文件未改动"
    echo "HTTP ${code}"
    return 1
  fi

  if [ "$LAST_SOURCE" != 'contents-api' ]; then
    log "WARN ${name}: 主源 contents-api 不可用，本次走了 ${LAST_SOURCE}（可能有 CDN 缓存延迟）"
  fi
  code='200'

  if ! is_valid_json "$tmp"; then
    rm -f "$tmp" 2>/dev/null || true
    log "FAIL ${name}: 下载内容不是合法 JSON，已丢弃临时文件，现有文件未改动"
    echo "INVALID_JSON"
    return 1
  fi

  bytes=$(wc -c < "$tmp" 2>/dev/null | tr -d ' ')
  bytes=${bytes:-0}

  if ! mv -f "$tmp" "${DATA_DIR}/${name}" 2>>"$LOG_FILE"; then
    rm -f "$tmp" 2>/dev/null || true
    log "FAIL ${name}: 原子替换失败（${DATA_DIR}/${name}），现有文件可能未更新"
    echo "MOVE_FAILED"
    return 1
  fi

  chown "$TARGET_OWNER" "${DATA_DIR}/${name}" 2>/dev/null || true
  chmod 644 "${DATA_DIR}/${name}" 2>/dev/null || true

  log "OK ${name}: ${bytes} 字节，HTTP 200，JSON 合法"
  echo "${bytes}"
  return 0
}

main() {
  log "=== 开始同步：${RAW_BASE} ==="

  if [ ! -d "$DATA_DIR" ]; then
    log "FAIL 数据目录不存在：${DATA_DIR}（请先运行 deploy/upload.sh 完成首次部署）"
    echo "DATA_DIR_MISSING"
    return 2
  fi

  local prices_result components_result rc
  rc=0
  prices_result=$(sync_file prices.json 0) || rc=1
  # components.json 允许 404：还没配置 APISH_KEY 时 Actions 不会产出它，
  # 这时前端会回退示例数据，属正常状态，不该让同步脚本报错
  components_result=$(sync_file components.json 1) || true
  # history 允许 404；其它失败也只是降级（趋势图会空），不改变整体退出码
  sync_file history.json 1 >/dev/null 2>&1 || true

  if [ "$rc" -eq 0 ]; then
    log "=== 同步完成 ==="
  else
    log "=== 同步结束：价格快照未更新（见上方 FAIL） ==="
  fi

  trim_log

  echo "prices.json: ${prices_result}"
  echo "components.json: ${components_result}"
  return "$rc"
}

main
exit $?
REMOTE_SCRIPT
}

if (( PRINT_REMOTE )); then
  # 提示写到 stderr，stdout 只留脚本本体（可以安全地重定向成 .sh 再 bash -n）
  printf '\033[36m[print-remote]\033[0m 以下是将要安装到 %s 的脚本（未连服务器）：\n\n' "${REMOTE_BIN}" >&2
  render_remote_script
  exit 0
fi

# ---- 3. SSH 选项与远端命令封装 ---------------------------------------------
command -v ssh >/dev/null 2>&1 || die "未找到 ssh 命令"
command -v scp >/dev/null 2>&1 || die "未找到 scp 命令"

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
SCP_OPTS=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
if [[ -n "${SSH_KEY}" ]]; then
  # 支持 ~/.ssh/id_rsa 这种写法（bash 不会自动展开 ~ 在变量里）
  SSH_KEY="${SSH_KEY/#\~/${HOME}}"
  [[ -f "${SSH_KEY}" ]] || die "SSH 密钥文件不存在：${SSH_KEY}"
  SSH_OPTS+=(-i "${SSH_KEY}")
  SCP_OPTS+=(-i "${SSH_KEY}")
fi

TARGET="${REMOTE_USER}@${REMOTE_HOST}"

remote_exec() {
  ssh "${SSH_OPTS[@]}" "${TARGET}" "$1"
}

remote_script() {
  ssh "${SSH_OPTS[@]}" "${TARGET}" "bash -s -- $1"
}

log "目标服务器：${TARGET}"
log "数据来源：${RAW_BASE}/public/data/"
log "远端目录：${REMOTE_DATA_DIR}"

# ---- 4. 连通性与前置条件 ---------------------------------------------------
log "检查 SSH 连通性…"
remote_exec "echo connected" >/dev/null || die "无法通过 SSH 连接 ${TARGET}，请确认 IP / 用户名 / 密钥正确，且安全组已放行 22 端口"
ok "SSH 连接正常"

log "检查远端权限…"
if [[ "${REMOTE_USER}" == "root" ]]; then
  remote_exec "id -u" | grep -qx '0' || die "远端用户 ${REMOTE_USER} 不是 root（id -u 非 0），请检查用户名参数"
  ok "root 权限正常"
else
  remote_exec "sudo -n true 2>/dev/null" || die "远端用户 ${REMOTE_USER} 无免密 sudo 权限，无法安装 cron 与写入 ${REMOTE_DATA_DIR}"
  ok "sudo 权限正常"
fi

# 站点必须先部署过：数据目录不存在时同步脚本无处可写
remote_exec "test -d '${REMOTE_DATA_DIR}'" >/dev/null 2>&1 \
  || die "远端 ${REMOTE_DATA_DIR} 不存在：请先运行 ./deploy/upload.sh 完成首次部署，再来装数据同步"
ok "数据目录存在：${REMOTE_DATA_DIR}"

# 远端 curl 是同步脚本的唯一依赖，缺了它装了也白装
remote_exec "command -v curl >/dev/null 2>&1" || die "远端缺少 curl，无法安装数据同步（apt install curl）"
ok "远端 curl 可用"

# ---- 5. 安装同步脚本 -------------------------------------------------------
log "生成并上传同步脚本 → ${REMOTE_BIN}"
render_remote_script > "${LOCAL_TMP}"
chmod 755 "${LOCAL_TMP}" 2>/dev/null || true
# 本地先自检：语法不过就别往服务器上装
bash -n "${LOCAL_TMP}" || { rm -f "${LOCAL_TMP}"; die "生成的同步脚本语法有误，已中止（远端未做任何改动）"; }

scp "${SCP_OPTS[@]}" "${LOCAL_TMP}" "${TARGET}:${REMOTE_TMP}"
# install 而不是 mv：顺带设置 owner/mode，且是「覆盖写」不是「追加」，天然幂等
if remote_script "'${REMOTE_TMP}' '${REMOTE_BIN}'" <<'REMOTE_INSTALL_BIN'
set -eu
SRC="$1"
DEST="$2"
case "$SRC" in /tmp/*) : ;; *) echo "[FAIL] 源文件必须在 /tmp 下（$SRC）" >&2; exit 1 ;; esac
case "$DEST" in /usr/local/bin/*) : ;; *) echo "[FAIL] 目标必须在 /usr/local/bin 下（$DEST）" >&2; exit 1 ;; esac
sudo install -o root -g root -m 755 "$SRC" "$DEST"
sudo rm -f "$SRC"
echo "[ OK ] 已安装 $DEST"
REMOTE_INSTALL_BIN
then
  ok "同步脚本已安装到 ${REMOTE_BIN}"
else
  rm -f "${LOCAL_TMP}"
  die "安装同步脚本失败，远端未做其他改动"
fi
rm -f "${LOCAL_TMP}"

# ---- 6. 安装 cron（幂等：整文件覆盖，不追加）-------------------------------
# 为什么用整文件覆盖而不是 `echo >> /etc/cron.d/xxx`：
# 重跑脚本会一条条追加，几次之后同一份同步任务被并发跑 N 遍，互相抢着写同一个 .tmp。
# 覆盖写的最坏情况只是「内容一致、什么也没变」，天然幂等。
CRON_LINE="17 */6 * * * root ${REMOTE_BIN} >/dev/null 2>&1"
CRON_BODY="# Conlor的电脑装机行情 —— 每 6 小时从 GitHub 拉取行情快照（Contents API 优先）
# 由 deploy/sync-data.sh 安装；重装会整文件替换，不会重复追加
# 时间选 :17 是为了错开 GitHub Actions 的整点执行，避免两边同时写文件
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
${CRON_LINE}"

log "安装 cron → ${REMOTE_CRON}（每 6 小时 :17 执行一次）"
printf '%s\n' "${CRON_BODY}" > "${LOCAL_TMP}.cron"
scp "${SCP_OPTS[@]}" "${LOCAL_TMP}.cron" "${TARGET}:/tmp/pc-parts-sync.cron"

if remote_script "'${REMOTE_CRON}'" <<'REMOTE_INSTALL_CRON'
set -eu
DEST="$1"
case "$DEST" in /etc/cron.d/*) : ;; *) echo "[FAIL] cron 目标必须在 /etc/cron.d 下（$DEST）" >&2; exit 1 ;; esac
SRC="/tmp/pc-parts-sync.cron"
[ -f "$SRC" ] || { echo "[FAIL] 未找到 $SRC" >&2; exit 1; }

if [ -f "$DEST" ] && sudo cmp -s "$SRC" "$DEST"; then
  sudo rm -f "$SRC"
  echo "[ SKIP ] cron 已存在且内容一致，未做改动"
  exit 0
fi

# cron.d 里的文件必须 root:root 0644，且文件名不能带点（否则 cron 直接忽略）
sudo install -o root -g root -m 644 "$SRC" "$DEST"
sudo rm -f "$SRC"
echo "[ OK ] cron 已写入 $DEST"
REMOTE_INSTALL_CRON
then
  ok "cron 已就绪（${REMOTE_CRON}）"
else
  warn "cron 安装失败，但同步脚本已装好；可手动添加：echo '${CRON_LINE}' | sudo tee ${REMOTE_CRON}"
fi
rm -f "${LOCAL_TMP}.cron"

# ---- 7. 立即跑一次，把结果打印出来 -----------------------------------------
# 不做这一步，用户没法判断「装完了到底通不通」——
# 等 6 小时后去看一个空目录是最没效率的排查方式。
log "立即执行一次同步（首次拉取）…"
if RUN_OUTPUT="$(remote_exec "sudo '${REMOTE_BIN}' 2>&1; echo \"EXIT:\$?\"" 2>&1)"; then
  printf '%s\n' "${RUN_OUTPUT}" | sed 's/^/       /'
else
  printf '%s\n' "${RUN_OUTPUT}" | sed 's/^/       /'
  warn "首次执行返回非 0，请看上面的输出与远端日志 ${REMOTE_LOG}"
fi

# 远端落地校验：读文件真实大小，确认不是「脚本说成功但文件没变」
log "校验远端落地结果…"
LANDED="$(remote_exec "for f in prices.json components.json history.json; do if [ -f '${REMOTE_DATA_DIR}/'\$f ]; then printf '%s=%s bytes\\n' \"\$f\" \"\$(wc -c < '${REMOTE_DATA_DIR}/'\$f | tr -d ' ')\"; else printf '%s=missing\\n' \"\$f\"; fi; done" 2>/dev/null || true)"
printf '%s\n' "${LANDED}" | sed 's/^/       /'

if printf '%s' "${LANDED}" | grep -q 'prices.json=missing'; then
  warn "远端没有 prices.json —— 可能是仓库还没有跑过 Actions 抓取，或仓库不是 public（匿名读会 404/403）。"
  echo "       自检：curl -I ${RAW_BASE}/public/data/prices.json"
else
  ok "prices.json 已落地"
fi

if printf '%s' "${LANDED}" | grep -q 'components.json=missing'; then
  # 这是**允许**的状态：没配 secrets.APISH_KEY 时 Actions 不会产出该文件，前端自动回退示例数据
  warn "远端没有 components.json（全品类配件板块将显示示例数据）—— 如需真实数据，请先在仓库 Secrets 配置 APISH_KEY 并手动跑一次 fetch-components。"
else
  ok "components.json 已落地"
fi

# ---- 8. 收尾提示 -----------------------------------------------------------
echo ""
ok "数据同步安装完成"
echo "  同步脚本：${REMOTE_BIN}"
echo "  定时任务：${REMOTE_CRON}（每 6 小时 :17）"
echo "  日志：    ${REMOTE_LOG}（自动保留最近 500 行）"
echo ""
echo "常用命令："
echo "  手动同步一次：ssh ${TARGET} \"sudo ${REMOTE_BIN}\""
echo "  查看日志：    ssh ${TARGET} \"sudo tail -n 50 ${REMOTE_LOG}\""
echo "  查看 cron：   ssh ${TARGET} \"cat ${REMOTE_CRON}\""
echo "  卸载：        ssh ${TARGET} \"sudo rm -f ${REMOTE_CRON} ${REMOTE_BIN}\""
echo ""
echo "前提提醒：本方案要求 GitHub 仓库为 public（匿名读 Contents API / raw）。"
echo "          主源是 api.github.com 的 Contents API（匿名 60 次/小时，本脚本一天约 12 次）；
          raw.githubusercontent.com 在国内阿里云实测被 TLS 重置，仅作兜底。
          若仓库必须私有，请改用「GitHub Actions + SSH 部署」方案（需在仓库 Secrets 配 SSH 私钥）。"
