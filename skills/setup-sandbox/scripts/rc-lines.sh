# 셸 설정 파일을 설치 앞뒤로 견줘 이번에 더해진 줄만 냄. nvm, uv, pipx, rustup 의 설치는 이 파일들을 스스로 고친다. bash 3.2 와 zsh 에서 `.` 로 읽어 씀.
# 앞의 내용은 변수에만 둠(토큰이 든 줄이 임시 폴더에 남지 않게). 있던 줄은 내지 않음.
# 정본은 setup-python/scripts 다. 다른 스킬의 사본은 scripts/sync-adapter.js 가 맞춘다.

# awk 는 macOS 의 것(20200816)도 받는 꼴만 씀: print, printf 의 인자에 든 비교와 삼항은 괄호로 묶음(scripts/class-guards.test.mjs 가 봄).

# 파일마다 "F<경로>" 한 줄과, 앞에 | 를 붙인 내용. 하나라도 읽지 못하면 1
rc_all() {
  local f z="${ZDOTDIR:-$HOME}" c="${XDG_CONFIG_HOME:-$HOME/.config}/fish"
  set -- "$HOME/.profile" "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.bashrc" "$HOME/.zshenv" "$HOME/.zprofile" "$HOME/.zshrc" "$c/config.fish" "$c/conf.d/uv.env.fish" "$c/conf.d/rustup.fish"
  [ "$z" = "$HOME" ] || set -- "$@" "$z/.zshenv" "$z/.zprofile" "$z/.zshrc"
  for f in "$@"; do
    if [ -f "$f" ] && [ -r "$f" ]; then printf 'F%s\n' "$f"; LC_ALL=C awk '{ print "|" $0 }' < "$f" || return 1; fi
  done
}
rc_save() { RC_SAVED=""; RC_BEFORE=$(rc_all) && RC_SAVED=1; }
# rc_save 뒤에 바뀐 파일마다 한 줄. 재지 못했으면 바뀐 것이 없다고 읽히지 않게 그렇다고 냄
rc_added() {
  local now out
  if [ "${RC_SAVED:-}" = 1 ] && now=$(rc_all) && out=$(rc_diff "$now"); then
    [ -z "$out" ] || printf '%s\n' "$out"
  else printf '%s\n' "답에 그대로 옮길 줄: 셸 설정 파일: 설치가 더한 줄이 있는지 재지 못함(오류는 이 명령 출력의 앞줄). 바뀐 것이 없다는 뜻이 아님. ~/.profile, ~/.bashrc, ~/.zshrc 등을 직접 봐야 함"; fi
}
# 있던 줄이 고쳐졌으면 거기 든 비밀이 나오지 않게 수만 적음
rc_diff() {
  printf '%s\n@now\n%s\n' "$RC_BEFORE" "$1" | LC_ALL=C awk '
    /^@now$/ { now = 1; next }
    /^F/ { f = substr($0, 2); if (now) order[++n] = f; else had[f] = 1; next }
    !now { was[f, $0]++; left[f]++; next }
    was[f, $0] > 0 { was[f, $0]--; left[f]--; next }
    { count[f]++; line = substr($0, 2); sub(/^[ \t]+/, "", line) }
    line ~ /^### BANKER_[A-Z]+_BEGIN ###/ { split(line, w, " "); at = w[2]; sub(/BEGIN/, "END", at); add(w[2] " 줄부터 " at " 줄까지"); block[f] = 1; next }
    block[f] { if (line ~ /_END ###/) block[f] = 0; next }
    line ~ /^#/ || line == "" { next }
    { add("`" line "`") }
    function add(s) { item[f] = item[f] (item[f] == "" ? "" : ", ") s }
    END {
      for (i = 1; i <= n; i++) {
        f = order[i]
        if (!count[f] && left[f] <= 0) continue
        printf "답에 그대로 옮길 줄: %s: %s", f, ((f in had) ? "" : "이번에 새로 생긴 파일. ")
        if (left[f] > 0) printf "이번에 있던 줄 %d개가 고쳐지거나 없어지고 %d개가 더해짐(비밀이 들 수 있어 내용은 적지 않음)\n", left[f], count[f]
        else printf "이번에 더해진 줄: %s. 되돌리려면 이 파일에서 이것을 모두 지움\n", (item[f] == "" ? "주석이나 빈 줄뿐" : item[f])
      }
    }'
}
# rc_like <정규식>: 설정 파일에서 맞는 줄을 "파일(`줄`, `줄`), 파일(`줄`)" 로 냄. banker 블록 안의 줄은 블록의 첫 줄과 끝 줄로 적음
rc_like() {
  local all
  all=$(rc_all) || return 1
  printf '%s\n' "$all" | RC_LIKE="$1" LC_ALL=C awk '
    /^F/ { f = substr($0, 2); at = ""; next }
    { line = substr($0, 2); sub(/^[ \t]+/, "", line) }
    line ~ /^### BANKER_[A-Z]+_BEGIN ###/ { split(line, w, " "); at = w[2]; hit = 0; next }
    line ~ /^### BANKER_[A-Z]+_END ###/ { split(line, w, " "); if (hit) add(at " 줄부터 " w[2] " 줄까지"); at = ""; next }
    line ~ ENVIRON["RC_LIKE"] { hit = 1; if (at == "") add("`" line "`") }
    function add(s) { if (seen[f, s]++) return; if (!(f in item)) order[++n] = f; item[f] = item[f] (item[f] == "" ? "" : ", ") s }
    END { for (i = 1; i <= n; i++) printf "%s%s(%s)", (i > 1 ? ", " : ""), order[i], item[order[i]] }'
}
# rc_note <무엇을 하는> <정규식> <누가 더했을 수 있는지>: 그런 줄이 든 파일을 알아 둘 것에 적음. say 는 new-shell.sh 의 것
rc_note() {
  local found
  if ! found=$(rc_like "$2"); then say note "$1 셸 설정 파일의 줄: 재지 못함. 없다는 뜻이 아님. ~/.profile, ~/.bashrc, ~/.zshrc 등을 직접 봐야 함"
  elif [ -n "$found" ]; then say note "$1 셸 설정 파일의 줄: $found. $3 더했을 수 있음. 되돌리려면 이것을 모두 지움"; fi
}
