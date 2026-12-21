#!/usr/bin/env bash
# 安全发布脚本：
# 1. 发布前强制检查是否有玩家在线（/api/health 在线人数 + :8787 活跃连接），有玩家在线直接拒绝重启。
# 2. 检查是否处于开球/计算比赛窗口，避免打断比赛结算。
# 3. 以不可变发布目录 + 停服备份 + SQLite 校验 + 失败自动回滚流程切换上线。
#
# 用法：
#   bash scripts/deploy-release.sh --check-only   # 仅检查当前是否允许重启
#   bash scripts/deploy-release.sh                # 确认无人在线且不在比赛窗口后发布 HEAD
#   bash scripts/deploy-release.sh --allow-online # 运维已明确授权、并已提前通知玩家时，允许有人在线重启（仍拒绝比赛窗口）
#   bash scripts/deploy-release.sh --allow-online --countdown 30 [--reason "版本更新维护"] # 全服推送重启倒计时横幅并等待后再停服
#   bash scripts/deploy-release.sh --allow-unpushed # 运维已明确授权先上线尚未推送至 origin/main 的本地提交
#   bash scripts/deploy-release.sh --allow-match-window # 运维紧急应急（如比赛任务死锁需切版解卡）时跳过比赛窗口拦截
set -Eeuo pipefail
umask 077

repo=/root/workspace/fm_world
service=fm-world.service
drop=/etc/systemd/system/fm-world.service.d/90-production-release.conf
local_url=http://127.0.0.1:8787
public_url=https://fm.gworld.work
check_only=0
allow_online=0
allow_unpushed=0
allow_match_window=0
countdown=0
restart_reason="服务器即将更新重启"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --check-only) check_only=1 ;;
    --allow-online) allow_online=1 ;;
    --allow-unpushed) allow_unpushed=1 ;;
    --allow-match-window) allow_match_window=1 ;;
    --countdown)
      shift
      [[ $# -gt 0 ]] || { echo "--countdown 需要秒数参数"; exit 64; }
      countdown="$1"
      ;;
    --countdown=*)
      countdown="${1#*=}"
      ;;
    --reason)
      shift
      [[ $# -gt 0 ]] || { echo "--reason 需要文本参数"; exit 64; }
      restart_reason="$1"
      ;;
    --reason=*)
      restart_reason="${1#*=}"
      ;;
    *) echo "未知参数: $1"; exit 64 ;;
  esac
  shift
done
if ! [[ $countdown =~ ^[0-9]+$ ]] || (( countdown > 600 )); then
  echo "无效的 --countdown 秒数（需为 0–600 的整数）: $countdown"
  exit 64
fi

# 在线检查：默认有人在线直接拒绝；仅在显式传入 --allow-online（运维已授权并已通知玩家）时放行，比赛窗口检查不受影响。
require_no_online_players() {
  local rc=0
  check_online_players || rc=$?
  if [[ $rc -eq 2 && $allow_online -eq 1 ]]; then
    echo "已显式授权（--allow-online）：忽略在线玩家，继续发布。"
    return 0
  fi
  return $rc
}

check_online_players() {
  local health_json
  health_json=$(curl -fsS --max-time 6 "$local_url/api/health")
  python3 - "$health_json" <<'PY'
import json, subprocess, sys

health = json.loads(sys.argv[1])
online_players = health.get("onlinePlayers")
online_conns = health.get("onlineConnections")
recent_browser = health.get("recentBrowserPlayers")

# 同时兜底检查本机 :8787 的已建立连接数（兼容旧版未输出 onlinePlayers 字段的服务端）
ss_out = subprocess.run(
    ["ss", "-Htn", "state", "established", "(", "sport", "=", ":8787", ")"],
    capture_output=True, text=True, check=False,
).stdout
tcp_conns = len([line for line in ss_out.splitlines() if line.strip()])

if online_players is not None:
    print(f"在线检查：SSE 在线玩家={online_players}，SSE 连接={online_conns}，近2分钟活跃浏览器玩家={recent_browser}，TCP活跃连接={tcp_conns}")
    if (online_players or 0) > 0 or (online_conns or 0) > 0 or (recent_browser or 0) > 0:
        print("拒绝重启：当前仍有玩家在线，禁止重启游戏服务！")
        sys.exit(2)
else:
    print(f"在线检查（兼容模式）：TCP活跃连接={tcp_conns}")
    if tcp_conns > 0:
        print("拒绝重启：检测到 :8787 仍有活跃玩家连接，禁止重启游戏服务！")
        sys.exit(2)
PY
}

safe_window() {
  python3 - "$repo/data/match-jobs" <<'PY'
import json, pathlib, sqlite3, sys, time
root = pathlib.Path(sys.argv[1])
file = root / 'jobs.sqlite'
if file.exists():
    db = sqlite3.connect(file.as_uri() + '?mode=ro', uri=True, timeout=2)
    if db.execute('pragma user_version').fetchone()[0] != 1:
        sys.exit('比赛队列数据库迁移未完成，拒绝重启')
    jobs = (json.loads(row[0]) for row in db.execute('SELECT entry FROM queue_entries'))
else:  # 首次从旧版本发布，检查旧队列；损坏或不可读必须中止。
    with (root / 'index.json').open() as stream:
        jobs = json.load(stream)
now = time.time() * 1000
for job in jobs:
    status = job["status"]
    kickoff = job["kickoffAt"]
    if job.get('pendingRecompute') or status in ("running", "queued") or kickoff - 120000 <= now <= kickoff + 600000 or (status == "ready" and kickoff <= now):
        sys.exit(1)
PY
}

require_no_online_players
if ! safe_window; then
  if [[ $allow_match_window -eq 1 ]]; then
    echo "已显式授权（--allow-match-window）：忽略比赛窗口拦截，执行应急发布。"
  else
    echo "拒绝重启：当前处于比赛锁定/计算/直播窗口内！"
    exit 3
  fi
fi
echo "在线与比赛窗口检查通过：当前无人在线且非比赛窗口。"

if [[ $check_only -eq 1 ]]; then
  exit 0
fi

rev=$(git -C "$repo" rev-parse HEAD)
short=${rev:0:7}
if [[ $allow_unpushed -eq 1 ]]; then
  echo "已显式授权（--allow-unpushed）：允许发布尚未推送至 origin/main 的本地提交 $short。"
else
  [[ $(git -C "$repo" rev-parse origin/main) == "$rev" ]] || { echo "请先将 HEAD 推送至 origin/main"; exit 1; }
fi
[[ -z $(git -C "$repo" status --porcelain) ]] || { echo "工作区有未提交改动，终止发布"; exit 1; }
test -s "$repo/dist/index.html" || { echo "缺少构建产物 dist/index.html，请先运行 npm run build:safe"; exit 1; }
test -s "$repo/dist-server/index.mjs" || { echo "缺少服务端构建产物 dist-server/index.mjs，请先运行 npm run build:safe"; exit 1; }
test -s "$repo/dist-server/match-worker.mjs" || { echo "缺少服务端构建产物 dist-server/match-worker.mjs，请先运行 npm run build:safe"; exit 1; }
test -s "$repo/dist-server/training-worker.mjs" || { echo "缺少服务端构建产物 dist-server/training-worker.mjs，请先运行 npm run build:safe"; exit 1; }

ts=$(date -u +%Y%m%d-%H%M%S)
release="/opt/fm-world/releases/${ts}-${short}"
backup="/var/backups/fm-world/${ts}-${short}"

exec 9>/opt/fm-world/.deploy.lock
flock -n 9 || { echo "另一部署已占用发布锁"; exit 1; }

echo "== 准备发布目录 $release"
mkdir -p "$release"
git -C "$repo" archive "$rev" | tar -x -C "$release"
# node_modules 不再每次发布整份复制：按 package-lock.json 哈希在 /opt/fm-world/deps/<hash>/node_modules 下只保留一份共享副本，
# 目录末尾保持为 "node_modules"，确保 Node ESM 解析外置运行依赖（如 fflate）时向上查找到正确目录；dist / dist-server 仍随发布目录单独保留。
lock_hash=$(sha256sum "$repo/package-lock.json" | cut -c1-16)
shared_deps_dir="/opt/fm-world/deps/$lock_hash"
shared_modules="$shared_deps_dir/node_modules"
if [[ ! -d $shared_modules ]]; then
  echo "== 依赖有变化，创建共享 node_modules ($lock_hash)"
  mkdir -p "$shared_deps_dir"
  rm -rf "$shared_modules.tmp"
  cp -a --reflink=auto "$repo/node_modules" "$shared_modules.tmp"
  mv "$shared_modules.tmp" "$shared_modules"
fi
ln -s "$shared_modules" "$release/node_modules"
cp -a --reflink=auto "$repo/dist" "$release/dist"
cp -a --reflink=auto "$repo/dist-server" "$release/dist-server"
printf "FM_STATIC_DIR=%s/dist\n" "$release" > "$release/service.env"
chmod 600 "$release/service.env"
printf "%s\n" "$rev" > "$release/.verified-commit"
chmod 600 "$release/.verified-commit"

# 停服前用纯 node（不加载 tsx）预检预编译服务端与外置资产，失败则中止且不触碰线上服务
service_pid=$(systemctl show -p MainPID --value "$service" 2>/dev/null || true)
node_bin=""
if [[ -n ${service_pid:-} && $service_pid != 0 && -x "/proc/$service_pid/exe" ]]; then
  node_bin=$(readlink -f "/proc/$service_pid/exe" || true)
fi
[[ -x $node_bin ]] || node_bin=$(command -v node || true)
[[ -x $node_bin ]] || node_bin=/root/.local/share/fnm/node-versions/v26.13.0/installation/bin/node
(
  cd "$release"
  test -s src/game/data/pve-snapshots.generated.json
  for f in dist-server/index.mjs dist-server/app.mjs dist-server/match-worker.mjs dist-server/training-worker.mjs dist-server/account-writer.mjs; do
    "$node_bin" --check "$f"
  done
  "$node_bin" -e "const m = await import('./dist-server/app.mjs'); if (typeof m.createAppServer !== 'function') throw new Error('missing createAppServer')"
) || {
  echo "发布预检失败：预编译服务端校验异常，取消停服"
  rm -rf -- "$release"
  exit 1
}

# 真正停服前再次复核是否有人刚刚上线或进入比赛窗口
require_no_online_players
if ! safe_window && [[ $allow_match_window -ne 1 ]]; then
  echo "出现新的比赛任务，取消重启"
  exit 3
fi

# 若启用 --countdown，先向本机在线服务广播全服倒计时横幅，等待倒计时结束后再停服；
# 若当前线上旧版尚不支持该接口（返回非 200），直接中止而不停服，避免静默跳过倒计时。
if (( countdown > 0 )); then
  payload=$(python3 - "$countdown" "$restart_reason" <<'PY'
import json, sys
print(json.dumps({"seconds": int(sys.argv[1]), "reason": sys.argv[2]}, ensure_ascii=False))
PY
)
  notice_resp=""
  notice_code=$(curl -sS --max-time 6 -o /tmp/fm-world-restart-notice.$$ -w '%{http_code}' \
    -X POST -H 'Content-Type: application/json' --data "$payload" \
    "$local_url/api/internal/restart-notice" || true)
  notice_resp=$(cat /tmp/fm-world-restart-notice.$$ 2>/dev/null || true)
  rm -f /tmp/fm-world-restart-notice.$$
  if [[ $notice_code != "200" ]]; then
    echo "发送全服重启倒计时失败（HTTP ${notice_code:-err}）：${notice_resp}"
    echo "当前线上服务端可能尚不支持 /api/internal/restart-notice，已中止停服。"
    rm -rf -- "$release"
    exit 4
  fi
  echo "== 已向全服推送 ${countdown} 秒重启倒计时横幅：$notice_resp"
  clear_countdown_on_abort() {
    local rc=$?
    trap - EXIT INT TERM
    curl -sS --max-time 4 -X POST -H 'Content-Type: application/json' \
      --data '{"clear":true}' "$local_url/api/internal/restart-notice" >/dev/null 2>&1 || true
    rm -rf -- "$release"
    exit "$rc"
  }
  trap clear_countdown_on_abort EXIT INT TERM
  sleep "$countdown"
  if ! safe_window && [[ $allow_match_window -ne 1 ]]; then
    echo "倒计时期间进入比赛窗口，取消重启并清除倒计时横幅"
    exit 3
  fi
  trap - EXIT INT TERM
fi

systemctl is-active --quiet "$service"
pid=$(systemctl show -p MainPID --value "$service")
tr '\0' '\n' < "/proc/$pid/environ" | grep -Fx "FM_DATA_DIR=$repo/data" > /dev/null
exec_start="$node_bin"
if [[ -r "/proc/$pid/cmdline" ]]; then
  while IFS= read -r -d '' arg; do
    case "$arg" in
      --max-old-space-size=*) exec_start+=" $arg" ;;
    esac
  done < "/proc/$pid/cmdline"
fi
exec_start+=" $release/dist-server/index.mjs"
mkdir -m 700 -p "$backup"
cp -p "$drop" "$backup/previous-release.conf"
printf "[Service]\nWorkingDirectory=%s\nEnvironmentFile=%s/service.env\nExecStart=\nExecStart=%s\n" "$release" "$release" "$exec_start" > "$backup/new-release.conf"
curl -fsS --retry 2 --max-time 12 "$local_url/api/health" -o "$backup/health-before.json"

rollback() {
  local rc=$?
  trap - EXIT
  set +e
  echo "发布中止（退出码 $rc），恢复旧程序，不回滚玩家存档"
  systemctl stop "$service"
  if install -m 644 "$backup/previous-release.conf" "$drop.new" && mv -f "$drop.new" "$drop" && systemctl daemon-reload && systemctl start "$service"; then
    for ((i=0; i<30; i++)); do
      if curl -fsS --max-time 3 "$local_url/api/health" -o "$backup/health-rollback.json" 2>/dev/null; then
        echo "旧版本已恢复，源站健康接口可用"
        exit "$rc"
      fi
      sleep 2
    done
  fi
  echo "未能确认旧版本恢复，请立即检查 fm-world.service"
  exit "$rc"
}
trap rollback EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

echo "== 停服并备份存档到 $backup/data"
systemctl stop "$service"
! systemctl is-active --quiet "$service"
mkdir "$backup/data"
cp -a --reflink=auto "$repo/data/." "$backup/data/"
python3 - "$backup/data" <<'PY'
import json, pathlib, sqlite3, sys
path = pathlib.Path(sys.argv[1])
with sqlite3.connect((path / "accounts.sqlite").as_uri() + "?mode=ro", uri=True) as db:
    assert db.execute("pragma quick_check").fetchall() == [("ok",)], "SQLite quick_check failed"
    has_world_parts_table = db.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_parts'"
    ).fetchone() is not None
    world_parts_count = db.execute("SELECT count(*) FROM world_parts").fetchone()[0] if has_world_parts_table else 0
    if world_parts_count > 0:
        world_row = db.execute("SELECT data FROM world_parts WHERE name = 'world'").fetchone()
        assert world_row is not None, "SQLite world_parts missing world row"
        assert json.loads(world_row[0]).get("divisions"), "SQLite world_parts missing world divisions"
        assert db.execute("SELECT 1 FROM world_parts WHERE name = 'meta'").fetchone() is not None, "SQLite world_parts missing meta row"
        assert db.execute("SELECT count(*) FROM world_parts WHERE name LIKE 'team:%'").fetchone()[0] > 0, "SQLite world_parts missing team rows"
world_json = path / "world.json"
queue_db = path / 'match-jobs' / 'jobs.sqlite'
if queue_db.exists():
    with sqlite3.connect(queue_db.as_uri() + '?mode=ro', uri=True) as jobs:
        assert jobs.execute('pragma quick_check').fetchall() == [('ok',)], '比赛队列 SQLite quick_check failed'
        assert jobs.execute('pragma user_version').fetchone() == (1,), '比赛队列未完成迁移'
if world_parts_count == 0:
    with world_json.open() as file:
        assert json.load(file)["world"]["divisions"], "missing world.json divisions"
print(f"存档备份校验通过（world_parts={world_parts_count}，world.json={'ok' if world_json.exists() else 'absent'}）")
PY

echo "== 切换版本并启动 $service ($rev)"
install -m 644 "$backup/new-release.conf" "$drop.new"
mv -f "$drop.new" "$drop"
systemctl daemon-reload
systemctl start "$service"
for ((i=0; i<40; i++)); do
  if curl -fsS --max-time 3 "$local_url/api/health" -o "$backup/health.json" 2>/dev/null; then break; fi
  sleep 2
done
python3 - "$backup/health-before.json" "$backup/health.json" <<'PY'
import json, sys
before, after = (json.load(open(name)) for name in sys.argv[1:])
assert after["ok"] and after["accounts"] >= before["accounts"], "health check failed"
print("源站健康，账号数:", after["accounts"])
PY

curl -fsS --max-time 8 "$local_url/" -o "$backup/index-local.html"
cmp "$backup/index-local.html" "$release/dist/index.html"
asset=$(grep -oE '/assets/index-[^"[:space:]]+\.js' "$release/dist/index.html")
curl -fsS --max-time 8 "$local_url$asset" -o "$backup/index-local.js"
cmp "$backup/index-local.js" "$release/dist$asset"
rm -f "$backup/index-local.js"

[[ $(systemctl show -p WorkingDirectory --value "$service") == "$release" ]]
newpid=$(systemctl show -p MainPID --value "$service")
[[ $newpid != 0 && $newpid != "$pid" ]]
[[ $(readlink -f "/proc/$newpid/cwd") == "$release" ]]
systemctl is-active --quiet "$service"
trap - EXIT INT TERM

printf 'release=%s backup=%s pid=%s\n' "$release" "$backup" "$newpid"
curl -fsS --retry 2 --max-time 8 "$public_url/" -o "$backup/index-public.html"
cmp "$backup/index-public.html" "$release/dist/index.html"
curl -fsS --retry 2 --max-time 8 "$public_url/api/health" -o "$backup/health-public.json"
python3 - "$backup/health-public.json" <<'PY'
import json, sys
health = json.load(open(sys.argv[1]))
assert health["ok"]
print("公网首页和健康检查通过")
PY

# 发布成功后不保留旧发布版本：只留当前运行的这一份，旧发布目录和不再使用的共享 node_modules 全部清理。
prune_old_releases() {
  set +e
  local dir current_modules current_deps_dir
  # 安全保护：当前发布目录必须有效且正是正在运行的版本，否则一律不清理，避免误删线上运行中的目录。
  if [[ -z ${release:-} || ! -s "$release/dist/index.html" || $(systemctl show -p WorkingDirectory --value "$service") != "$release" ]]; then
    echo "跳过清理：当前发布目录校验未通过"
    return 0
  fi
  shopt -s nullglob
  for dir in /opt/fm-world/releases/[0-9]*-*; do
    [[ $dir == "$release" ]] && continue
    ionice -c3 nice -n 19 rm -rf -- "$dir"
  done
  current_modules=$(readlink -f "$release/node_modules")
  current_deps_dir=$(dirname "$current_modules")
  for dir in /opt/fm-world/deps/*; do
    [[ $(readlink -f "$dir") == "$current_deps_dir" ]] && continue
    ionice -c3 nice -n 19 rm -rf -- "$dir"
  done
  # 清理历史遗留的 /opt/fm-world/node_modules 缓存目录（仅当当前版本未指向它时）
  if [[ -d /opt/fm-world/node_modules && $current_modules != /opt/fm-world/node_modules/* ]]; then
    ionice -c3 nice -n 19 rm -rf -- /opt/fm-world/node_modules
  fi
  echo "已清理旧发布版本，仅保留当前: $release"
}
prune_old_releases

# 发布成功后自动滚动清理旧备份：只保留最新的 3 份停服备份，避免备份无限堆积占满磁盘。
prune_old_backups() {
  set +e
  local keep=3 count=0 dir
  if [[ -z ${backup:-} || ! -s "$backup/data/accounts.sqlite" ]]; then
    echo "跳过备份清理：当前备份目录校验未通过"
    return 0
  fi
  while IFS= read -r dir; do
    [[ -n $dir ]] || continue
    if [[ $dir == "$backup" ]] || (( count < keep )); then
      count=$((count + 1))
      continue
    fi
    ionice -c3 nice -n 19 rm -rf -- "$dir"
  done < <(find /var/backups/fm-world -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-*' | sort -r)
  echo "已滚动清理旧备份，仅保留最新 ${keep} 份（含当前: $backup）"
}
prune_old_backups
