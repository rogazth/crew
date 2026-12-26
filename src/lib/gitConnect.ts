/** Where GitHub takes the code. What the tool prints is never opened: only this is. */
export const GITHUB_DEVICE = "https://github.com/login/device";
/** The page of GitHub's own tool, for a machine Crew can't put it on. */
export const GITHUB_TOOL = "https://cli.github.com";

/** GitHub lets a code go after 15 minutes. */
export const CODE_MS = 16 * 60_000;

/**
 * Signs in to GitHub. With nothing to read from, `gh` asks nothing: it doesn't offer to change how git signs in for everything else (Crew's own
 * copies ask `gh` by themselves), nor waits for an Enter, nor opens a browser where it runs, which may be another machine. It prints its code
 * and waits. One that fails at once stays a second more: what a program printed goes with it, and why is in there.
 */
export const SIGN_IN = ["/bin/sh", "-c", "gh auth login --hostname github.com --git-protocol https --web </dev/null || { code=$?; sleep 1; exit $code; }"];

/** How the installer ends, but for 0. */
const UNABLE = 64;
const UNREACHED = 65;

/**
 * Puts `gh` on a machine without a password: with Homebrew where it is, or else GitHub's own build, into the person's folder of programs, once
 * its checksum is the one published with it. What is half done is taken away.
 */
export const INSTALL = [
  "/bin/sh",
  "-c",
  String.raw`
if command -v brew >/dev/null 2>&1; then exec brew install gh </dev/null; fi
case "$(uname -s)" in Linux) os=linux end=tar.gz ;; Darwin) os=macOS end=zip ;; *) exit ${UNABLE} ;; esac
case "$(uname -m)" in x86_64|amd64) cpu=amd64 ;; arm64|aarch64) cpu=arm64 ;; *) exit ${UNABLE} ;; esac
command -v curl >/dev/null 2>&1 || exit ${UNABLE}
if command -v sha256sum >/dev/null 2>&1; then sum=sha256sum; elif command -v shasum >/dev/null 2>&1; then sum="shasum -a 256"; else exit ${UNABLE}; fi
umask 022
dir=$(mktemp -d) || exit 1
new="$HOME/.local/bin/.gh-$$"
trap 'rm -rf "$dir" "$new"' EXIT
trap 'exit 130' HUP INT TERM
get() { curl --proto '=https' --proto-redir '=https' -fsSL --connect-timeout 20 "$@" </dev/null; }
from=https://github.com/cli/cli/releases
latest=$(get -I -o /dev/null -w '%{url_effective}' "$from/latest") || exit ${UNREACHED}
version=${"$"}{latest##*/v}
case "$version" in ''|*[!0-9.]*) exit ${UNREACHED} ;; esac
name="gh_${"$"}{version}_${"$"}{os}_${"$"}{cpu}"
get -o "$dir/sums" "$from/download/v$version/gh_${"$"}{version}_checksums.txt" || exit ${UNREACHED}
get -o "$dir/$name.$end" "$from/download/v$version/$name.$end" || exit ${UNREACHED}
want=$(awk -v file="$name.$end" '$2 == file { print $1 }' "$dir/sums")
have=$($sum "$dir/$name.$end" | cut -d ' ' -f 1)
[ -n "$want" ] && [ "$want" = "$have" ] || exit 1
cd "$dir" || exit 1
if [ "$end" = zip ]; then unzip -q "$name.zip" || exit 1; else tar -xzf "$name.tar.gz" || exit 1; fi
mkdir -p "$HOME/.local/bin" && cp "$name/bin/gh" "$new" && chmod 755 "$new" && "$new" --version >/dev/null 2>&1 && mv -f "$new" "$HOME/.local/bin/gh" || exit 1
`,
];

/** Why it was not connected. `stopped`: the program is gone, as when its machine restarts. */
export type Why = "expired" | "refused" | "offline" | "slow" | "stopped" | "missing" | "download" | "unable" | "other";

/** What a terminal does instead of showing: colours, moves, titles. One cut short at the end is on its way. */
// eslint-disable-next-line no-control-regex
const ACTS = /\x1b(?:\[[0-?]*[ -/]*(?:[@-~]|$)|\][^\x07\x1b]*(?:\x07|\x1b\\|\x1b?$)|[ -/]*(?:[0-Z\\^-~]|$))|[\x00-\x09\x0b-\x1f\x7f]/g;

/** What a program printed, as it is read. */
export const plainOf = (printed: string): string => printed.replace(ACTS, "");

/** The code to give GitHub, in all `gh` has printed so far. A narrow terminal may have cut the line anywhere. */
export function codeIn(printed: string): string | null {
  const line = plainOf(printed).replaceAll("\n", "");
  return /code\s*[:(]?\s*([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(line)?.[1] ?? null;
}

/** Why `gh` gave up, from the code it ended with and all it printed. */
export function whyEnded(exit: number | null, printed: string): Why {
  if (exit === null) return "stopped";
  if (exit === 127) return "missing";
  const text = plainOf(printed).replace(/\s*\n\s*/g, " ");
  if (/access_denied|\bdenied\b|cancell?ed/i.test(text)) return "refused";
  if (/expired_token|\bexpired\b|authentication timed out/i.test(text)) return "expired";
  if (/error connecting|dial tcp|no such host|proxyconnect|connection (?:refused|reset)|unreachable|timed? ?out|deadline exceeded|\bEOF\b/i.test(text)) return "offline";
  return "other";
}

/** Why the tool was not installed. */
export const whyNotInstalled = (exit: number | null): Why => (exit === null ? "stopped" : exit === UNABLE ? "unable" : exit === UNREACHED ? "offline" : "download");
