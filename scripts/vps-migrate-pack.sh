#!/usr/bin/env bash
# 旧 VPS 迁移打包脚本（在旧服执行）：
# 1. 校验服务已停服（或传入 --stop 自动安全停服），确保 SQLite WAL 状态完整一致。
# 2. 将线上核心存档、.env、fm.gworld.work 的 Let's Encrypt 证书、Nginx 配置与恢复脚本打包为单个 .tar.gz。
# 3. 不在脚本中保存任何远程密码或密钥；可选通过 --upload user@host:/dir/ 上传。
set -Eeuo pipefail
umask 077

REPO_DIR="${FM_REPO_DIR:-/root/workspace/fm_world}"
OUT_BASE="/var/backups/fm-world/migrate"
SERVICE="fm-world.service"
DO_STOP=0
FORCE_WINDOW=0
SKIP_MATCH_JOBS=0
WITH_OLD_DOMAIN=0
SKIP_REPO_BUNDLE=0
UPLOAD_TARGET=""

usage() {
  cat <<'EOF'
用法:
  bash scripts/vps-migrate-pack.sh [选项]

选项:
  --stop               若 fm-world.service 仍在运行，检查非比赛窗口后自动停服（不含 --force 时拒绝比赛窗口停服）
  --force              配合 --stop 使用，跳过比赛窗口检查强行停服（谨慎使用）
  --out-dir DIR        打包输出目录（默认 /var/backups/fm-world/migrate）
  --skip-match-jobs    不打包 data/match-jobs（可缩小约 2GB，但旧场次回放与队列将不保留）
  --with-old-domain    一并打包 fm-world.conf 与 /etc/nginx/ssl/fzhj.{crt,key}（若旧域名也迁过去）
  --skip-repo-bundle   不额外打 git bundle（新服将纯走网络 git clone）
  --upload TARGET      打包后直接 scp 上传到目标服务器（如 root@1.2.3.4:/root/）
  -h, --help           显示此帮助
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --stop) DO_STOP=1 ;;
    --force) FORCE_WINDOW=1 ;;
    --out-dir)
      shift
      [[ $# -gt 0 ]] || { echo "--out-dir 需要目录参数"; exit 64; }
      OUT_BASE="$1"
      ;;
    --skip-match-jobs) SKIP_MATCH_JOBS=1 ;;
    --with-old-domain) WITH_OLD_DOMAIN=1 ;;
    --skip-repo-bundle) SKIP_REPO_BUNDLE=1 ;;
    --upload)
      shift
      [[ $# -gt 0 ]] || { echo "--upload 需要目标地址（如 root@1.2.3.4:/root/）"; exit 64; }
      UPLOAD_TARGET="$1"
      ;;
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

for cmd in tar gzip sha256sum sqlite3 python3 git; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "缺少必要命令: $cmd"; exit 1; }
done

test -d "$REPO_DIR/data" || { echo "找不到数据目录: $REPO_DIR/data"; exit 1; }
test -f "$REPO_DIR/data/accounts.sqlite" || { echo "找不到核心数据库: $REPO_DIR/data/accounts.sqlite"; exit 1; }
test -f "$REPO_DIR/.env" || { echo "找不到环境文件: $REPO_DIR/.env"; exit 1; }
test -f "/etc/nginx/sites-available/gworld.work.conf" || { echo "找不到 Nginx 配置: /etc/nginx/sites-available/gworld.work.conf"; exit 1; }
test -d "/etc/letsencrypt/live/fm.gworld.work" || { echo "找不到 Let's Encrypt 证书目录: /etc/letsencrypt/live/fm.gworld.work"; exit 1; }
test -x "$REPO_DIR/scripts/vps-migrate-restore.sh" || test -f "$REPO_DIR/scripts/vps-migrate-restore.sh" || { echo "找不到恢复脚本: $REPO_DIR/scripts/vps-migrate-restore.sh"; exit 1; }

check_match_window() {
  local jobs_dir="$REPO_DIR/data/match-jobs"
  [[ -d $jobs_dir ]] || return 0
  python3 - "$jobs_dir" <<'PY'
import json, pathlib, sqlite3, sys, time
root = pathlib.Path(sys.argv[1])
file = root / 'jobs.sqlite'
if file.exists():
    db = sqlite3.connect(file.as_uri() + '?mode=ro', uri=True, timeout=2)
    jobs = (json.loads(row[0]) for row in db.execute('SELECT entry FROM queue_entries'))
elif (root / 'index.json').exists():
    with (root / 'index.json').open() as stream:
        jobs = json.load(stream)
else:
    sys.exit(0)
now = time.time() * 1000
for job in jobs:
    status = job.get('status')
    kickoff = job.get('kickoffAt', 0)
    if job.get('pendingRecompute') or status in ('running', 'queued') or kickoff - 120000 <= now <= kickoff + 600000 or (status == 'ready' and kickoff <= now):
        sys.exit(1)
PY
}

if systemctl is-active --quiet "$SERVICE"; then
  if [[ $DO_STOP -ne 1 ]]; then
    echo "错误：$SERVICE 当前仍在运行！为保证 SQLite 一致性，请先停止服务（systemctl stop $SERVICE），或追加 --stop 参数。"
    exit 2
  fi
  if [[ $FORCE_WINDOW -ne 1 ]] && ! check_match_window; then
    echo "拒绝停服：当前处于比赛锁定/计算/直播窗口内！请稍后再停服，或确认无误后加 --force。"
    exit 3
  fi
  echo "== 正在停止 $SERVICE..."
  systemctl stop "$SERVICE"
  ! systemctl is-active --quiet "$SERVICE" || { echo "停止 $SERVICE 失败"; exit 1; }
fi

TS=$(date -u +%Y%m%d-%H%M%S)
STAGE="$OUT_BASE/stage-$TS"
BUNDLE="$STAGE/bundle"
ARCHIVE="$OUT_BASE/fm-world-migrate-${TS}.tar.gz"
SHA_FILE="${ARCHIVE}.sha256"

cleanup() {
  rm -rf -- "$STAGE"
}
trap cleanup EXIT

mkdir -p "$OUT_BASE" "$BUNDLE/data" "$BUNDLE/app" "$BUNDLE/etc/nginx/sites-available" "$BUNDLE/etc/letsencrypt" "$BUNDLE/repo"

echo "== 校验并复制数据库与比赛队列到暂存区"
cp -a --reflink=auto "$REPO_DIR/data/accounts.sqlite" "$BUNDLE/data/"
for ext in -wal -shm; do
  if [[ -f "$REPO_DIR/data/accounts.sqlite$ext" ]]; then
    cp -a --reflink=auto "$REPO_DIR/data/accounts.sqlite$ext" "$BUNDLE/data/"
  fi
done

if [[ $SKIP_MATCH_JOBS -eq 0 && -d "$REPO_DIR/data/match-jobs" ]]; then
  cp -a --reflink=auto "$REPO_DIR/data/match-jobs" "$BUNDLE/data/"
fi

echo "== 在暂存区副本执行 SQLite 完整性校验"
ACCOUNTS_COUNT=$(python3 - "$BUNDLE/data" <<'PY'
import pathlib, sqlite3, sys
data_dir = pathlib.Path(sys.argv[1])
main_db = data_dir / 'accounts.sqlite'
with sqlite3.connect(main_db.as_uri() + '?mode=ro', uri=True) as db:
    assert db.execute('pragma quick_check').fetchall() == [('ok',)], 'accounts.sqlite quick_check 失败'
    cnt = db.execute("SELECT count(*) FROM accounts").fetchone()[0]
    has_wp = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_parts'").fetchone()
    assert has_wp is not None, 'accounts.sqlite 缺少 world_parts 表'
    wp_cnt = db.execute("SELECT count(*) FROM world_parts").fetchone()[0]
    assert wp_cnt > 0, 'accounts.sqlite world_parts 为空'
jobs_db = data_dir / 'match-jobs' / 'jobs.sqlite'
if jobs_db.exists():
    with sqlite3.connect(jobs_db.as_uri() + '?mode=ro', uri=True) as jdb:
        assert jdb.execute('pragma quick_check').fetchall() == [('ok',)], 'jobs.sqlite quick_check 失败'
print(cnt)
PY
)
echo "SQLite 校验通过，账号总数：$ACCOUNTS_COUNT"

echo "== 复制 .env、Nginx 与 Let's Encrypt（仅限 fm.gworld.work，隔离其他域名）"
install -m 600 "$REPO_DIR/.env" "$BUNDLE/app/.env"
cp -a "$REPO_DIR/scripts/vps-migrate-restore.sh" "$BUNDLE/restore.sh"
chmod 700 "$BUNDLE/restore.sh"

cp -a "/etc/nginx/sites-available/gworld.work.conf" "$BUNDLE/etc/nginx/sites-available/"
if [[ $WITH_OLD_DOMAIN -eq 1 ]]; then
  if [[ -f "/etc/nginx/sites-available/fm-world.conf" ]]; then
    cp -a "/etc/nginx/sites-available/fm-world.conf" "$BUNDLE/etc/nginx/sites-available/"
  fi
  if [[ -f "/etc/nginx/ssl/fzhj.crt" && -f "/etc/nginx/ssl/fzhj.key" ]]; then
    mkdir -p "$BUNDLE/etc/nginx/ssl"
    cp -a "/etc/nginx/ssl/fzhj.crt" "/etc/nginx/ssl/fzhj.key" "$BUNDLE/etc/nginx/ssl/"
  fi
fi

# 只复制 fm.gworld.work 所需证书与 ACME 账号信息，绝不混入同机其他站点私钥
for item in cli.ini options-ssl-nginx.conf ssl-dhparams.pem .updated-options-ssl-nginx-conf-digest.txt .updated-ssl-dhparams-pem-digest.txt; do
  if [[ -e "/etc/letsencrypt/$item" ]]; then
    cp -a "/etc/letsencrypt/$item" "$BUNDLE/etc/letsencrypt/"
  fi
done
for subdir in accounts renewal-hooks; do
  if [[ -d "/etc/letsencrypt/$subdir" ]]; then
    cp -a "/etc/letsencrypt/$subdir" "$BUNDLE/etc/letsencrypt/"
  fi
done
mkdir -p "$BUNDLE/etc/letsencrypt/archive" "$BUNDLE/etc/letsencrypt/live" "$BUNDLE/etc/letsencrypt/renewal"
cp -a "/etc/letsencrypt/archive/fm.gworld.work" "$BUNDLE/etc/letsencrypt/archive/"
cp -a "/etc/letsencrypt/live/fm.gworld.work" "$BUNDLE/etc/letsencrypt/live/"
if [[ -f "/etc/letsencrypt/renewal/fm.gworld.work.conf" ]]; then
  cp -a "/etc/letsencrypt/renewal/fm.gworld.work.conf" "$BUNDLE/etc/letsencrypt/renewal/"
fi

GIT_COMMIT=$(git -C "$REPO_DIR" rev-parse HEAD)
GIT_BRANCH=$(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD)
if [[ $SKIP_REPO_BUNDLE -eq 0 ]]; then
  echo "== 生成离线 Git Bundle（$GIT_BRANCH @ ${GIT_COMMIT:0:7}）"
  if [[ $GIT_BRANCH == "HEAD" ]]; then
    git -C "$REPO_DIR" bundle create "$BUNDLE/repo/fm_world.bundle" HEAD
  else
    git -C "$REPO_DIR" bundle create "$BUNDLE/repo/fm_world.bundle" HEAD "$GIT_BRANCH"
  fi
fi

python3 - "$BUNDLE/manifest.json" "$TS" "$GIT_COMMIT" "$GIT_BRANCH" "$ACCOUNTS_COUNT" "$SKIP_MATCH_JOBS" "$WITH_OLD_DOMAIN" "$(node -v)" <<'PY'
import json, pathlib, sys
out, ts, commit, branch, accounts, skip_jobs, with_old, node_v = sys.argv[1:]
data = {
    "createdAtUtc": ts,
    "commit": commit,
    "branch": branch,
    "accountsCount": int(accounts),
    "includeMatchJobs": skip_jobs == "0",
    "includeOldDomain": with_old == "1",
    "sourceNodeVersion": node_v,
}
pathlib.Path(out).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
PY

echo "== 正在低占用压缩打包为 $ARCHIVE"
if command -v ionice >/dev/null 2>&1; then
  GZIP=-3 nice -n 19 ionice -c3 tar -czf "${ARCHIVE}.tmp" -C "$BUNDLE" .
else
  GZIP=-3 nice -n 19 tar -czf "${ARCHIVE}.tmp" -C "$BUNDLE" .
fi
mv -f "${ARCHIVE}.tmp" "$ARCHIVE"
(cd "$OUT_BASE" && sha256sum "$(basename "$ARCHIVE")" > "$(basename "$SHA_FILE")")
ls -lh "$ARCHIVE" "$SHA_FILE"

if [[ -n $UPLOAD_TARGET ]]; then
  echo "== 正在上传至 $UPLOAD_TARGET"
  if [[ -n ${SSHPASS:-} ]] && command -v sshpass >/dev/null 2>&1; then
    sshpass -e scp -o StrictHostKeyChecking=accept-new "$ARCHIVE" "$SHA_FILE" "$UPLOAD_TARGET"
  else
    scp -o StrictHostKeyChecking=accept-new "$ARCHIVE" "$SHA_FILE" "$UPLOAD_TARGET"
  fi
  echo "== 上传完成！请在新服务器目标目录解压并执行：bash restore.sh"
fi
