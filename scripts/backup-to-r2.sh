#!/usr/bin/env bash
# FM World 全量 SQLite 不停服热备 -> zstd 压缩 -> 上传 Cloudflare R2 -> 滚动保留最新 N 份
# 配置读取自 /etc/fm-world/r2-backup.env（权限 600）
set -euo pipefail

ENV_FILE="${FM_R2_ENV_FILE:-/etc/fm-world/r2-backup.env}"
DATA_DIR="${FM_DATA_DIR:-/root/workspace/fm_world/data}"
LOCK_FILE="/run/fm-world-r2-backup.lock"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "[r2-backup] 缺少配置文件: $ENV_FILE" >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

: "${R2_ACCOUNT_ID:?请在 $ENV_FILE 中配置 R2_ACCOUNT_ID}"
: "${R2_ACCESS_KEY_ID:?请在 $ENV_FILE 中配置 R2_ACCESS_KEY_ID}"
: "${R2_SECRET_ACCESS_KEY:?请在 $ENV_FILE 中配置 R2_SECRET_ACCESS_KEY}"
: "${R2_BUCKET:?请在 $ENV_FILE 中配置 R2_BUCKET}"

R2_PREFIX="${R2_PREFIX:-fm-world}"
KEEP_COUNT="${KEEP_COUNT:-3}"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[r2-backup] 已有备份任务正在运行，跳过本次。" >&2
  exit 0
fi

export RCLONE_CONFIG_R2_TYPE="s3"
export RCLONE_CONFIG_R2_PROVIDER="Cloudflare"
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_R2_ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET="true"

TS="$(date -u +%Y%m%d-%H%M%S)"
TMP_DIR="$(mktemp -d /tmp/fm-world-r2-backup.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "[r2-backup] $(date '+%F %T') 开始热备 -> r2:${R2_BUCKET}/${R2_PREFIX}/${TS}"

backup_db() {
  local src="$1"
  local name="$2"
  if [[ ! -f "$src" ]]; then
    echo "[r2-backup] 跳过不存在的数据库: $src"
    return 0
  fi
  local snap="$TMP_DIR/${name}"
  local out="$TMP_DIR/${name}.zst"
  nice -n 19 ionice -c 3 sqlite3 "$src" ".timeout 15000" ".backup '${snap}'"
  nice -n 19 ionice -c 3 zstd -T1 -3 --rm -q "$snap" -o "$out"
  echo "[r2-backup] 热备并压缩完成: ${name}.zst ($(du -h "$out" | cut -f1))"
}

backup_db "${DATA_DIR}/accounts.sqlite" "accounts.sqlite"
backup_db "${DATA_DIR}/match-jobs/jobs.sqlite" "jobs.sqlite"

REMOTE_BASE="r2:${R2_BUCKET}/${R2_PREFIX}"
REMOTE_DEST="${REMOTE_BASE}/${TS}"

nice -n 19 ionice -c 3 rclone copy "$TMP_DIR" "$REMOTE_DEST" \
  --include "*.zst" \
  --no-update-modtime \
  --transfers 2 \
  --s3-chunk-size 32M \
  --retries 3 \
  --low-level-retries 5

echo "[r2-backup] 上传完成，远端清单："
rclone ls "$REMOTE_DEST"

# 按目录名倒序保留最新 KEEP_COUNT 份，清理更早的历史快照
mapfile -t DIRS < <(rclone lsf --dirs-only "$REMOTE_BASE" | sed 's:/$::' | grep -E '^[0-9]{8}-[0-9]{6}$' | sort -r)
if (( ${#DIRS[@]} > KEEP_COUNT )); then
  for old in "${DIRS[@]:KEEP_COUNT}"; do
    echo "[r2-backup] 滚动清理旧备份: ${REMOTE_BASE}/${old}"
    rclone purge "${REMOTE_BASE}/${old}"
  done
fi

echo "[r2-backup] $(date '+%F %T') 全部完成（当前保留 ${#DIRS[@]} -> 最多 ${KEEP_COUNT} 份）"
