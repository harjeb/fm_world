#!/usr/bin/env bash
# 新 VPS 一键迁移部署与恢复脚本（从打包文件解压后的目录中执行：bash restore.sh）：
# 1. 自动补齐 Debian/Ubuntu 系统依赖、时区（Asia/Shanghai）与 Node v26.13.0（fnm）。
# 2. 克隆/更新代码至 /root/workspace/fm_world，低内存安全编译前端与服务端。
# 3. 校验并还原 accounts.sqlite*、match-jobs/、.env、fm.gworld.work 的 Let's Encrypt 证书与 Nginx 配置。
# 4. 配置 systemd 服务（兼容现有 deploy-release.sh 结构），启动后校验 /api/health 与本地 HTTPS。
set -Eeuo pipefail
umask 077

BUNDLE_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_DIR="/root/workspace/fm_world"
REMOTE_GIT_URL="https://github.com/harjeb/fm_world.git"
TARGET_NODE_VER="26.13.0"
SKIP_INSTALL=0
SKIP_START=0

usage() {
  cat <<'EOF'
用法:
  bash restore.sh [选项]

选项:
  --repo-dir DIR   目标代码与数据根目录（默认 /root/workspace/fm_world）
  --skip-install   跳过 apt/Node 依赖安装
  --skip-start     只恢复文件与配置、编译完成，暂不启动 fm-world.service
  -h, --help       显示此帮助
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo-dir)
      shift
      [[ $# -gt 0 ]] || { echo "--repo-dir 需要目录参数"; exit 64; }
      REPO_DIR="$1"
      ;;
    --skip-install) SKIP_INSTALL=1 ;;
    --skip-start) SKIP_START=1 ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "未知参数: $1"
      usage
      exit 64
      ;;
  esac
  shift
done

if [[ $EUID -ne 0 ]]; then
  echo "请使用 root 执行此脚本"
  exit 1
fi

test -f "$BUNDLE_DIR/data/accounts.sqlite" || { echo "未在当前包目录找到 data/accounts.sqlite"; exit 1; }
test -f "$BUNDLE_DIR/app/.env" || { echo "未在当前包目录找到 app/.env"; exit 1; }
test -f "$BUNDLE_DIR/etc/nginx/sites-available/gworld.work.conf" || { echo "未找到 gworld.work.conf"; exit 1; }
test -d "$BUNDLE_DIR/etc/letsencrypt/live/fm.gworld.work" || { echo "未找到 fm.gworld.work 证书目录"; exit 1; }

if [[ $SKIP_INSTALL -eq 0 ]]; then
  echo "== [1/6] 安装基础系统软件包并校准时区"
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y git curl rsync ca-certificates xz-utils unzip python3 sqlite3 iproute2 util-linux nginx certbot python3-certbot-nginx
  else
    echo "警告：未检测到 apt-get，跳过系统包安装，请自行确认 git/curl/python3/sqlite3/ss/nginx/certbot 已就绪。"
  fi
  timedatectl set-timezone Asia/Shanghai 2>/dev/null || ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime
fi

find_valid_node() {
  local cand
  for cand in \
    "/root/.local/share/fnm/node-versions/v${TARGET_NODE_VER}/installation/bin/node" \
    "$(command -v node 2>/dev/null || true)"; do
    if [[ -x $cand ]]; then
      if "$cand" -e "const [maj, min] = process.versions.node.split('.').map(Number); process.exit((maj > 22 || (maj === 22 && min >= 13)) ? 0 : 1)" 2>/dev/null; then
        echo "$cand"
        return 0
      fi
    fi
  done
  return 1
}

NODE_BIN=$(find_valid_node || true)
if [[ -z $NODE_BIN ]]; then
  [[ $SKIP_INSTALL -eq 0 ]] || { echo "未找到 >=22.13.0 的 Node.js"; exit 1; }
  echo "== 安装 fnm 与 Node v${TARGET_NODE_VER}"
  export FNM_DIR="/root/.local/share/fnm"
  if [[ ! -x "$FNM_DIR/fnm" ]]; then
    curl -fsSL https://fnm.vercel.app/install | bash -s -- --install-dir "$FNM_DIR" --skip-shell
  fi
  "$FNM_DIR/fnm" install "$TARGET_NODE_VER"
  "$FNM_DIR/fnm" default "$TARGET_NODE_VER"
  NODE_BIN="$FNM_DIR/node-versions/v${TARGET_NODE_VER}/installation/bin/node"
fi

NODE_DIR=$(dirname "$NODE_BIN")
export PATH="$NODE_DIR:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
echo "使用 Node: $("$NODE_BIN" -v) ($NODE_BIN)"

echo "== [2/6] 准备仓库目录 $REPO_DIR"
mkdir -p "$(dirname "$REPO_DIR")"
if [[ ! -d "$REPO_DIR/.git" ]]; then
  if [[ -f "$BUNDLE_DIR/repo/fm_world.bundle" ]]; then
    git clone "$BUNDLE_DIR/repo/fm_world.bundle" "$REPO_DIR"
    git -C "$REPO_DIR" remote set-url origin "$REMOTE_GIT_URL"
  else
    git clone "$REMOTE_GIT_URL" "$REPO_DIR"
  fi
fi

MANIFEST_BRANCH="main"
MANIFEST_COMMIT=""
MANIFEST_ACCOUNTS=0
if [[ -f "$BUNDLE_DIR/manifest.json" ]]; then
  read -r MANIFEST_BRANCH MANIFEST_COMMIT MANIFEST_ACCOUNTS < <(python3 - "$BUNDLE_DIR/manifest.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
print(m.get("branch", "main"), m.get("commit", ""), m.get("accountsCount", 0))
PY
)
fi

if [[ -n $MANIFEST_COMMIT ]]; then
  git -C "$REPO_DIR" checkout "$MANIFEST_BRANCH" 2>/dev/null || git -C "$REPO_DIR" checkout -b "$MANIFEST_BRANCH"
  if [[ $(git -C "$REPO_DIR" rev-parse HEAD) != "$MANIFEST_COMMIT" ]]; then
    git -C "$REPO_DIR" fetch origin "$MANIFEST_BRANCH" || true
    git -C "$REPO_DIR" reset --hard "$MANIFEST_COMMIT"
  fi
fi

echo "== [3/6] 还原 .env 并低占用构建前后端产物"
install -m 600 "$BUNDLE_DIR/app/.env" "$REPO_DIR/.env"
python3 - "$REPO_DIR/.env" "$REPO_DIR" <<'PY'
import pathlib, sys
env_path = pathlib.Path(sys.argv[1])
repo_dir = sys.argv[2].rstrip('/')
lines = env_path.read_text().splitlines()
out = []
seen_data = seen_static = False
for line in lines:
    if line.startswith('FM_DATA_DIR='):
        out.append(f'FM_DATA_DIR={repo_dir}/data')
        seen_data = True
    elif line.startswith('FM_STATIC_DIR='):
        out.append(f'FM_STATIC_DIR={repo_dir}/dist')
        seen_static = True
    else:
        out.append(line)
if not seen_data:
    out.append(f'FM_DATA_DIR={repo_dir}/data')
if not seen_static:
    out.append(f'FM_STATIC_DIR={repo_dir}/dist')
env_path.write_text('\n'.join(out) + '\n')
PY
chmod 600 "$REPO_DIR/.env"

(
  cd "$REPO_DIR"
  npm ci --no-audit --no-fund
  GOMEMLIMIT=512MiB bash scripts/build-safe.sh
)

echo "== [4/6] 校验并还原生产存档 $REPO_DIR/data"
if systemctl is-active --quiet fm-world.service; then
  systemctl stop fm-world.service
fi
if [[ -f "$REPO_DIR/data/accounts.sqlite" ]]; then
  BAK="/var/backups/fm-world/pre-restore-$(date -u +%Y%m%d-%H%M%S)"
  mkdir -m 700 -p "$BAK"
  cp -a "$REPO_DIR/data/." "$BAK/"
  echo "已先备份原有 data 到 $BAK"
fi
mkdir -m 700 -p "$REPO_DIR/data"
rm -rf "$REPO_DIR/data/accounts.sqlite" "$REPO_DIR/data/accounts.sqlite-wal" "$REPO_DIR/data/accounts.sqlite-shm" "$REPO_DIR/data/match-jobs"
cp -a "$BUNDLE_DIR/data/." "$REPO_DIR/data/"

python3 - "$REPO_DIR/data" <<'PY'
import pathlib, sqlite3, sys
data_dir = pathlib.Path(sys.argv[1])
with sqlite3.connect((data_dir / 'accounts.sqlite').as_uri() + '?mode=ro', uri=True) as db:
    assert db.execute('pragma quick_check').fetchall() == [('ok',)], '还原后 accounts.sqlite quick_check 失败'
jobs_db = data_dir / 'match-jobs' / 'jobs.sqlite'
if jobs_db.exists():
    with sqlite3.connect(jobs_db.as_uri() + '?mode=ro', uri=True) as jdb:
        assert jdb.execute('pragma quick_check').fetchall() == [('ok',)], '还原后 jobs.sqlite quick_check 失败'
PY

echo "== [5/6] 还原 Let's Encrypt 证书与 Nginx 配置"
mkdir -p /var/www/html /etc/letsencrypt /etc/nginx/ssl /etc/nginx/sites-available /etc/nginx/sites-enabled
mkdir -m 700 -p /opt/fm-world/releases /opt/fm-world/deps /var/backups/fm-world

cp -a "$BUNDLE_DIR/etc/letsencrypt/." /etc/letsencrypt/
chmod 700 /etc/letsencrypt/accounts /etc/letsencrypt/archive /etc/letsencrypt/live 2>/dev/null || true
chmod 600 /etc/letsencrypt/archive/fm.gworld.work/privkey*.pem 2>/dev/null || true
test -r /etc/letsencrypt/live/fm.gworld.work/fullchain.pem
test -r /etc/letsencrypt/live/fm.gworld.work/privkey.pem

cp -a "$BUNDLE_DIR/etc/nginx/sites-available/gworld.work.conf" /etc/nginx/sites-available/gworld.work.conf
ln -sfn /etc/nginx/sites-available/gworld.work.conf /etc/nginx/sites-enabled/gworld.work.conf

if [[ -f "$BUNDLE_DIR/etc/nginx/sites-available/fm-world.conf" && -f "$BUNDLE_DIR/etc/nginx/ssl/fzhj.crt" ]]; then
  cp -a "$BUNDLE_DIR/etc/nginx/ssl/fzhj.crt" "$BUNDLE_DIR/etc/nginx/ssl/fzhj.key" /etc/nginx/ssl/
  chmod 600 /etc/nginx/ssl/fzhj.key
  cp -a "$BUNDLE_DIR/etc/nginx/sites-available/fm-world.conf" /etc/nginx/sites-available/fm-world.conf
  ln -sfn /etc/nginx/sites-available/fm-world.conf /etc/nginx/sites-enabled/fm-world.conf
fi

if [[ -L /etc/nginx/sites-enabled/default || -f /etc/nginx/sites-enabled/default ]]; then
  rm -f /etc/nginx/sites-enabled/default
fi

nginx -t
systemctl enable --now nginx
systemctl reload nginx
systemctl enable --now certbot.timer 2>/dev/null || true

echo "== [6/6] 配置 systemd 服务"
MEM_MB=$(awk '/MemTotal:/ {print int($2/1024)}' /proc/meminfo)
NODE_MEM_FLAG=""
if [[ ${MEM_MB:-0} -gt 0 && ${MEM_MB:-0} -le 2600 ]]; then
  NODE_MEM_FLAG="--max-old-space-size=768"
fi

cat >/etc/systemd/system/fm-world.service <<EOF
[Unit]
Description=FM World game server (Node)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${REPO_DIR}
EnvironmentFile=${REPO_DIR}/.env
Environment=PATH=${NODE_DIR}:/usr/local/bin:/usr/bin:/bin
ExecStart=${NODE_BIN} --import tsx server/index.ts
Restart=always
RestartSec=3
LimitNOFILE=65535
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

mkdir -p /etc/systemd/system/fm-world.service.d
cat >/etc/systemd/system/fm-world.service.d/90-production-release.conf <<EOF
[Service]
WorkingDirectory=${REPO_DIR}
EnvironmentFile=${REPO_DIR}/.env
ExecStart=
ExecStart=${NODE_BIN}${NODE_MEM_FLAG:+ $NODE_MEM_FLAG} ${REPO_DIR}/dist-server/index.mjs
EOF

systemctl daemon-reload
systemctl enable fm-world.service

if [[ $SKIP_START -eq 1 ]]; then
  echo "== 已完成恢复与配置（按 --skip-start 暂未启动 fm-world.service）"
  exit 0
fi

echo "== 启动 fm-world.service 并验证健康检查"
systemctl restart fm-world.service

HEALTH_JSON=""
for ((i=0; i<35; i++)); do
  if HEALTH_JSON=$(curl -fsS --max-time 3 http://127.0.0.1:8787/api/health 2>/dev/null); then
    break
  fi
  sleep 2
done
[[ -n $HEALTH_JSON ]] || { echo "启动超时：http://127.0.0.1:8787/api/health 未响应，请查看 journalctl -u fm-world -n 100"; exit 1; }

python3 - "$HEALTH_JSON" "$MANIFEST_ACCOUNTS" <<'PY'
import json, sys
health = json.loads(sys.argv[1])
expected = int(sys.argv[2])
assert health.get("ok") is True, f"健康接口返回异常: {health}"
actual = health.get("accounts", 0)
assert actual >= expected, f"账号数量少于迁移包记录: actual={actual}, expected>={expected}"
print(f"后端就绪！ok=True, accounts={actual} (期望 >={expected}), version={health.get('version')}")
PY

curl -fsS --max-time 5 --resolve fm.gworld.work:443:127.0.0.1 https://fm.gworld.work/api/health >/dev/null
echo "本地 HTTPS 反代校验通过（https://fm.gworld.work -> 127.0.0.1:8787）！"
echo "现在可以去 Cloudflare 将 fm.gworld.work / gworld.work 的 A 记录修改为当前新服务器 IP。"
