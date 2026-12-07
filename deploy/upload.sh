#!/usr/bin/env bash
# =============================================================================
# Conlor的电脑装机行情 —— 一键部署脚本（部署到 /pc/ 子路径）
#
# 用法：
#   ./deploy/upload.sh <服务器IP> [用户名] [SSH密钥路径]
#
# 示例：
#   ./deploy/upload.sh 8.138.223.58                       # 国内云：root + ssh-agent 中的密钥
#   ./deploy/upload.sh 8.138.223.58 root ~/.ssh/id_rsa
#
# 流程：路径护栏 -> 本地构建 -> 打包 tar.gz -> scp 上传 -> 远端原子切换 -> 自检 /pc/ 是否可达
#
# 与天气站的关系（重要）：
#   本脚本**只**动 /var/www/pc-parts，不碰 /var/www/city-weather-dashboard；
#   也**不**改 /etc/nginx —— nginx 的 /pc/ 片段需要按 deploy/nginx.conf 手动合并一次
#   （自动覆盖天气站的 server 块是事故级操作，脚本不做）。
#
# 安全设计：
#   1. 远端目录只允许 /var/www/<name>，本地与远端各校验一次（不依赖单点判断）；
#   2. 部署是原子的：先解压到 <dir>.new，成功后再 mv 就位，上一版保留为 <dir>.bak；
#      任一步失败都不会把线上站点清空，可随时回滚；
#   3. 全程不使用 find -delete / rm -rf 通配这类破坏性写法，删除目标都是带护栏的具体路径。
# =============================================================================
set -euo pipefail

REMOTE_HOST="${1:-}"
REMOTE_USER="${2:-root}"
SSH_KEY="${3:-}"

APP_NAME="pc-parts-dashboard"
REMOTE_DIR="/var/www/pc-parts"
ARCHIVE="${APP_NAME}.tar.gz"
REMOTE_TMP="/tmp/${ARCHIVE}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

log()  { printf '\033[36m[%s]\033[0m %s\n' "$(date '+%H:%M:%S')" "$1"; }
ok()   { printf '\033[32m[ OK ]\033[0m %s\n' "$1"; }
warn() { printf '\033[33m[WARN]\033[0m %s\n' "$1"; }
die()  { printf '\033[31m[FAIL]\033[0m %s\n' "$1" >&2; exit 1; }

# ---- 0. 路径护栏（任何删除/移动之前必须过）---------------------------------
# 背景：REMOTE_DIR 一旦退化成 "/var/www/"，rm -rf 就会清掉服务器上所有站点。
# 这里做白名单校验，不匹配立即 exit 1 并打印实际值。
assert_safe_remote_dir() {
  local dir="${1:-}"

  if [[ -z "${APP_NAME}" || -z "${dir}" ]]; then
    die "拒绝执行：APP_NAME 或 REMOTE_DIR 为空（APP_NAME=\"${APP_NAME}\"、REMOTE_DIR=\"${dir}\"），未做任何远端操作"
  fi

  # 必须形如 /var/www/<至少 1 个字符>
  case "${dir}" in
    /var/www/?*) : ;;
    *)
      die "拒绝执行：REMOTE_DIR 不在 /var/www/ 下（实际值：\"${dir}\"），未做任何远端操作"
      ;;
  esac

  # 禁止通配符 / 上级引用 / 空白 / 引号，防止意外的模式展开
  if [[ "${dir}" == *..* || "${dir}" == *'*'* || "${dir}" == *' '* || "${dir}" == *"'"* ]]; then
    die "拒绝执行：REMOTE_DIR 含非法字符（实际值：\"${dir}\"）"
  fi

  # 长度下限：/var/www/ 本身 9 字符，再加至少 2 字符才算具体站点
  if (( ${#dir} <= 10 )); then
    die "拒绝执行：REMOTE_DIR 过短（实际值：\"${dir}\"）"
  fi

  # 本站固定部署在 pc-parts，防止有人改了 APP_NAME 却忘了改 REMOTE_DIR
  if [[ "${dir}" != "/var/www/pc-parts" ]]; then
    die "拒绝执行：本站的部署目录必须是 /var/www/pc-parts（实际值：\"${dir}\"）"
  fi
}

# ---- 1. 参数校验 -----------------------------------------------------------
if [[ -z "${REMOTE_HOST}" ]]; then
  cat >&2 <<USAGE
用法：$0 <服务器IP> [用户名] [SSH密钥路径]

  <服务器IP>      云服务器公网 IP（必填）
  [用户名]        默认 root
  [SSH密钥路径]   默认使用 ssh-agent 中已加载的密钥；也可传私钥路径

示例：
  $0 8.138.223.58
  $0 8.138.223.58 root ~/.ssh/id_rsa

注意：本站部署在 http://<IP>/pc/ ，与天气站共用 80 端口。
      nginx 的 /pc/ 片段需按 deploy/nginx.conf 手动合并一次（脚本不会自动改 nginx）。
USAGE
  exit 1
fi

# 第一道护栏：任何构建/上传/远端操作之前先校验
assert_safe_remote_dir "${REMOTE_DIR}"
ok "路径护栏通过：${REMOTE_DIR}"

command -v npm >/dev/null 2>&1 || die "未找到 npm，请先安装 Node.js 18+"
command -v tar >/dev/null 2>&1 || die "未找到 tar 命令"
command -v ssh >/dev/null 2>&1 || die "未找到 ssh 命令"
command -v scp >/dev/null 2>&1 || die "未找到 scp 命令"

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
SCP_OPTS=(-o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
if [[ -n "${SSH_KEY}" ]]; then
  [[ -f "${SSH_KEY}" ]] || die "SSH 密钥文件不存在：${SSH_KEY}"
  SSH_OPTS+=(-i "${SSH_KEY}")
  SCP_OPTS+=(-i "${SSH_KEY}")
fi

TARGET="${REMOTE_USER}@${REMOTE_HOST}"

remote_exec() {
  ssh "${SSH_OPTS[@]}" "${TARGET}" "$1"
}

remote_script() {
  local args="$1"
  ssh "${SSH_OPTS[@]}" "${TARGET}" "bash -s -- ${args}"
}

log "目标服务器：${TARGET}"
log "远端目录：${REMOTE_DIR}（访问路径 /pc/）"

# ---- 2. 连通性检查 ---------------------------------------------------------
log "检查 SSH 连通性…"
remote_exec "echo connected" >/dev/null || die "无法通过 SSH 连接 ${TARGET}，请确认 IP / 用户名 / 密钥正确，且安全组已放行 22 端口"
ok "SSH 连接正常"

log "检查远端权限…"
if [[ "${REMOTE_USER}" == "root" ]]; then
  remote_exec "id -u" | grep -qx '0' || die "远端用户 ${REMOTE_USER} 不是 root（id -u 非 0），请检查用户名参数"
  ok "root 权限正常"
else
  remote_exec "sudo -n true 2>/dev/null" || die "远端用户 ${REMOTE_USER} 无免密 sudo 权限，无法写入 ${REMOTE_DIR}"
  ok "sudo 权限正常"
fi

# ---- 3. 本地构建 -----------------------------------------------------------
cd "${PROJECT_DIR}"
log "开始本地构建：npm run build"
if [[ ! -d node_modules ]]; then
  log "检测到未安装依赖，先执行 npm install…"
  npm install
fi
npm run build
[[ -d dist ]] || die "构建失败：未生成 dist 目录"
[[ -f dist/index.html ]] || die "构建产物异常：dist/index.html 不存在"
# 子路径部署的硬门禁：产物里的资源必须带 /pc/ 前缀，否则线上会全是 404。
# 这里必须「不命中就中止」而不是只 warn：带错前缀的包发上线后，
# 首页能打开但所有 JS/CSS 都 404 —— 用户看到的是白屏，排查成本远高于现在退出。
# 匹配模式只取 '/pc/assets/'（不带引号）：HTML 属性可能用双引号、单引号甚至无引号，
# 写死 '"/pc/assets/' 会在后两种写法下漏判，反而把坏包放过去。
grep -q '/pc/assets/' dist/index.html || die "dist/index.html 里没有 /pc/ 前缀（找不到 /pc/assets/），
       多半是 vite.config.js 的 base 被改错（应为 base: '/pc/'）。
       继续部署会把坏包发上线（首页能开、所有静态资源 404），已中止，远端未做任何改动。"

# 部署前的第二道门禁：dist/data 里至少要有一个价格快照文件。
# 判断是「任一存在」而不是「必须有 prices.json」，因为两种合法状态都会只有 sample：
#   1) 还没接 VRAMGLASS_KEY（只用示例数据展示）
#   2) 已接 key 但 data/history.json 仍是 0 点，sync-data.mjs 不会产出 public/data/history.json
# 两个都不在的话，线上页面只剩一条硬错误条，白白发一版空壳，不如现在就停。
if [[ ! -f dist/data/prices.json && ! -f dist/data/sample-prices.json ]]; then
  die "dist/data/ 下既没有 prices.json 也没有 sample-prices.json，
       站点将没有任何价格数据（页面只能显示一条「价格数据加载失败」的硬错误条）。
       请先跑一次 GitHub Actions 抓取，或确认 public/data/sample-prices.json 还在。已中止，远端未做任何改动。"
fi
ok "本地构建完成"

# ---- 4. 打包 ---------------------------------------------------------------
log "打包 dist → ${ARCHIVE}"
rm -f "${PROJECT_DIR}/${ARCHIVE}"
tar -czf "${PROJECT_DIR}/${ARCHIVE}" -C "${PROJECT_DIR}/dist" .
ok "打包完成（$(du -h "${PROJECT_DIR}/${ARCHIVE}" | cut -f1)）"

# ---- 5. 上传 ---------------------------------------------------------------
log "上传 ${ARCHIVE} 到 ${REMOTE_TMP}"
scp "${SCP_OPTS[@]}" "${PROJECT_DIR}/${ARCHIVE}" "${TARGET}:${REMOTE_TMP}"
ok "上传完成"

# ---- 6. 远端原子切换（不清空、可回滚）--------------------------------------
# 第二道护栏：紧贴破坏性操作之前再校验一次
assert_safe_remote_dir "${REMOTE_DIR}"

log "远端原子部署到 ${REMOTE_DIR}"
if remote_script "'${REMOTE_DIR}' '${REMOTE_TMP}'" <<'REMOTE_DEPLOY'
set -eu
REMOTE_DIR="$1"
REMOTE_TMP="$2"
NEW_DIR="${REMOTE_DIR}.new"
BAK_DIR="${REMOTE_DIR}.bak"

# 远端独立护栏：不信任本地判断，远端再校验一次（与本地逐条等价）
case "$REMOTE_DIR" in
  /var/www/?*) : ;;
  *) echo "[FAIL] 远端拒绝执行：REMOTE_DIR 不在 /var/www/ 下（$REMOTE_DIR）" >&2; exit 1 ;;
esac
case "$REMOTE_DIR" in
  *..*|*'*'*|*' '*|*"'"*)
    echo "[FAIL] 远端拒绝执行：REMOTE_DIR 含非法字符（$REMOTE_DIR）" >&2
    exit 1
    ;;
esac
if [ "${#REMOTE_DIR}" -le 10 ]; then
  echo "[FAIL] 远端拒绝执行：REMOTE_DIR 过短（$REMOTE_DIR）" >&2
  exit 1
fi
if [ "$REMOTE_DIR" != "/var/www/pc-parts" ]; then
  echo "[FAIL] 远端拒绝执行：部署目录必须是 /var/www/pc-parts（$REMOTE_DIR）" >&2
  exit 1
fi

# 1) 解压到全新的临时目录（此阶段不删除任何线上文件）
#    注意：NEW_DIR 是「本脚本自己管理的」临时目录，删除它是安全且必要的；
#    这里不做任何通配符展开（$NEW_DIR 已由上面的护栏保证是 /var/www/pc-parts.new）
sudo rm -rf "$NEW_DIR"
sudo mkdir -p "$NEW_DIR"
sudo tar -xzf "$REMOTE_TMP" -C "$NEW_DIR"
# 发版只更新应用；现有真实快照由服务器的同步任务管理，避免用本地旧数据覆盖线上行情。
for snapshot in prices.json components.json history.json; do
  if [ -s "$REMOTE_DIR/data/$snapshot" ]; then
    sudo cp -p "$REMOTE_DIR/data/$snapshot" "$NEW_DIR/data/$snapshot"
  fi
done
sudo chown -R www-data:www-data "$NEW_DIR"
sudo chmod -R a+rX "$NEW_DIR"

# 2) 原子切换：线上目录整目录挪到 .bak，再把新版 mv 就位（同一文件系统，mv 原子）
if [ -d "$REMOTE_DIR" ]; then
  sudo rm -rf "$BAK_DIR"
  sudo mv "$REMOTE_DIR" "$BAK_DIR"
fi
sudo mv "$NEW_DIR" "$REMOTE_DIR"

rm -f "$REMOTE_TMP"
echo "[ OK ] 远端已切换：$REMOTE_DIR（上一版备份：$BAK_DIR）"
REMOTE_DEPLOY
then
  ok "远端文件已原子切换（旧版保留在 ${REMOTE_DIR}.bak）"
else
  die "远端部署失败：线上目录未被改动（新版仅停留在 ${REMOTE_DIR}.new），可安全重试"
fi

# ---- 7. 自检：/pc/ 是否可达（不改 nginx，只报告）---------------------------
# DATA_CHECK_FAILED=1 时只标红提示，不改退出码：文件已经上传并切换完成，
# 把它当「部署失败」会让人误以为要重传，实际上是 nginx 少了一段配置。
DATA_CHECK_FAILED=0
REMOTE_BASE="http://127.0.0.1"

# 远端文件是否存在（ssh 的退出码就是远端 test 的退出码）
remote_file_exists() {
  remote_exec "test -f '$1'" >/dev/null 2>&1
}

# 取远端某个 JSON 的前若干字节并去掉所有空白，用于判断「到底是不是 JSON」
# 用 head -c 16 而不是 head -c 1：文件开头可能带 BOM/换行/缩进，
# 只取 1 个字节会把合法的 JSON 误判成 HTML。
# 第二个 tr 去掉 UTF-8 BOM（EF BB BF）—— BOM 不算 [:space:]，不清掉会误报。
read_json_head() {
  remote_exec "curl -s --max-time 5 '${REMOTE_BASE}/pc/data/$1' | head -c 16 | tr -d '[:space:]' | tr -d '\357\273\277'" 2>/dev/null || true
}

log "自检 /pc/ 是否可访问…"
if remote_exec "command -v curl >/dev/null 2>&1"; then
  PC_CODE="$(remote_exec "curl -s -o /dev/null -w '%{http_code}' ${REMOTE_BASE}/pc/ || true")"
  ROOT_CODE="$(remote_exec "curl -s -o /dev/null -w '%{http_code}' ${REMOTE_BASE}/ || true")"

  if [[ "${PC_CODE}" == "200" ]]; then
    ok "/pc/ 返回 200"
  else
    warn "/pc/ 返回 ${PC_CODE} —— 很可能是 nginx 还没加 /pc/ 片段"
    echo "       请按 deploy/nginx.conf 顶部的「操作步骤」把 ## BEGIN pc-parts ## 段合并进现有 server 块，"
    echo "       然后 sudo nginx -t && sudo systemctl reload nginx"
  fi

  # 内容断言：/pc/data/*.json 必须真的是 JSON。
  # 如果 nginx 漏了 location ^~ /pc/data/ 段，请求会被 location ^~ /pc/ 的
  # SPA 回退接住，返回 200 + index.html —— 状态码自检看不出来，只能看内容。
  for DATA_FILE in prices.json sample-prices.json; do
    if remote_file_exists "${REMOTE_DIR}/data/${DATA_FILE}"; then
      HEAD_TEXT="$(read_json_head "${DATA_FILE}")"
      if [[ "${HEAD_TEXT:0:1}" == '{' ]]; then
        ok "/pc/data/${DATA_FILE} 返回 JSON"
      else
        DATA_CHECK_FAILED=1
        warn "/pc/data/${DATA_FILE} 的首字符不是 {（实际开头：\"${HEAD_TEXT:0:16}\"）"
        echo "       /pc/data/ 可能被 SPA 回退成了 HTML：检查 nginx 是否漏了 location ^~ /pc/data/ 段"
      fi
    else
      warn "远端没有 ${DATA_FILE}（本次未部署该文件，跳过内容校验）"
    fi
  done

  if [[ "${ROOT_CODE}" == "200" ]]; then
    ok "天气站 / 仍返回 200（未受影响）"
  else
    warn "天气站 / 返回 ${ROOT_CODE} —— 请立即检查 nginx 配置是否被误改，并 reload 回滚"
  fi
else
  warn "远端没有 curl，跳过自检；请手动访问 http://${REMOTE_HOST}/pc/ 确认"
fi

# ---- 8. 本地清理 -----------------------------------------------------------
rm -f "${PROJECT_DIR}/${ARCHIVE}"

ok "部署完成：http://${REMOTE_HOST}/pc/"

# 数据路径异常单独输出：上传与原子切换都成功了，别让人以为要重新部署
if (( DATA_CHECK_FAILED )); then
  printf '\033[31m[DATA]\033[0m %s\n' "注意：文件上传与原子切换已成功（上面的「部署完成」是真的），但 /pc/data/ 的内容校验未通过 —— 价格 JSON 拿到的不是 JSON。"
  echo "       现象：页面能打开，数据区只会显示硬错误条或示例数据兜底。"
  echo "       修复：检查 nginx 是否漏了 location ^~ /pc/data/ 段（见 deploy/nginx.conf），"
  echo "             然后 sudo nginx -t && sudo systemctl reload nginx —— 不需要重新部署。"
  echo "       自检命令：curl -s http://127.0.0.1/pc/data/sample-prices.json | head -c 60"
fi
# 回滚命令始终打印：它是逃生通道，不该因为某条自检失败就藏起来
echo "回滚命令（如需）：ssh ${TARGET} \"sudo rm -rf '${REMOTE_DIR}' && sudo mv '${REMOTE_DIR}.bak' '${REMOTE_DIR}'\""
echo "提示：如果打不开，先确认云厂商安全组/防火墙已放行 80 端口，再确认 nginx 是否 reload 过。"
