#!/bin/bash
# Usage: bash scripts/swim/sample.sh [--check | /private/path/to/subscription.properties]
set -euo pipefail
umask 077
unset NODE_OPTIONS NODE_PATH JAVA_TOOL_OPTIONS JDK_JAVA_OPTIONS _JAVA_OPTIONS CLASSPATH
ulimit -c 0
base="$(cd "$(dirname "$0")" && pwd -P)"
settings="${1:---check}"
if [[ $# -gt 1 || ( "$settings" != --check && ! -f "$settings" ) ]]; then
    echo 'Expected --check or the path to a local subscription settings file.' >&2
    exit 1
fi
if [[ "$settings" != --check && ( ! -t 0 || ! -t 1 ) ]]; then
    echo 'Start the sample in an interactive Terminal window.' >&2
    exit 1
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/board-swim.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
fail() { printf '%s\n' "$1" >&2; exit 1; }

digest_matches() {
    local digest
    digest="$(shasum -a 256 "$1")" || return 1
    [[ "${digest%% *}" == "$2" ]]
}

fetch() {
    # Optional private cache holds only public archives. Check the exact copy to be extracted.
    local cache="${SWIM_DOWNLOAD_CACHE:-}"
    if [[ -n "$cache" && -f "$cache/$3" ]] && cp "$cache/$3" "$work/$1" &&
        digest_matches "$work/$1" "$3"; then
        echo "Verified cached $1"
        return
    fi
    echo "Downloading and verifying $1"
    curl -q -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 300 \
        --retry 2 -o "$work/$1" "$2" || fail "Download failed for $1."
    digest_matches "$work/$1" "$3" || fail "Unexpected checksum for $1. Review the new release before running."
    if [[ -n "$cache" ]] && mkdir -p "$cache"; then
        local tmp
        if tmp="$(mktemp "$cache/archive.XXXXXXXX")"; then
            cp "$work/$1" "$tmp" && mv -f "$tmp" "$cache/$3" || rm -f "$tmp"
        fi
    fi
}

# Prefer local runtimes. On Apple Silicon, missing runtimes are temporary downloads only.
mac=false
if [[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]]; then mac=true; fi
java_bin="$(command -v java || true)"
if [[ "$mac" == true ]]; then
    home="$(/usr/libexec/java_home -v 21 -F 2>/dev/null || true)"
    if [[ -n "$home" && -x "$home/bin/javac" ]]; then
        java_bin="$home/bin/java"
    else
        fetch temurin.tar.gz \
            'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_aarch64_mac_hotspot_21.0.13.1_2.tar.gz' \
            48067f2b7c958ed104a9d8a5749be7d25220b0a356b4d2d1bcfaab3e16ad0b14
        tar -xzf "$work/temurin.tar.gz" -C "$work"
        java_bin="$work/jdk-21.0.13.1+2/Contents/Home/bin/java"
    fi
fi
[[ -x "$java_bin" ]] || fail 'Install a Java 21 JDK for this platform.'
node_bin="$(command -v node || true)"
if [[ ! -x "$node_bin" || "$("$node_bin" --version 2>/dev/null || true)" != v24.* ]]; then
    [[ "$mac" == true ]] || fail 'Install Node 24 for this platform.'
    fetch node.tar.gz 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-darwin-arm64.tar.gz' \
        a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
    tar -xzf "$work/node.tar.gz" -C "$work" node-v24.24.0-darwin-arm64/bin/node
    node_bin="$work/node-v24.24.0-darwin-arm64/bin/node"
fi

# Use the JMS implementation from the reviewed kit, never its sample logging program.
fetch jumpstart.tar.gz 'https://files.swim.faa.gov/jumpstart/jumpstart-latest.tar.gz' \
    99972ac6bd81e3e30ae3e3bdf37e33888ab58eafbcdc998c9d4a1c083e1516d5
tar -xzf "$work/jumpstart.tar.gz" -C "$work" lib/jumpstart-jar-with-dependencies.jar
cp "$base/quiet.properties" "$work/quiet.properties"
run_receiver() {
    "$java_bin" -Xmx384m -Djava.util.logging.config.file=/dev/null -Dlog4j2.configurationFile="$work/quiet.properties" \
        -cp "$work/lib/jumpstart-jar-with-dependencies.jar" \
        "$base/Receiver.java" "$node_bin" "$base/meter.mjs" "$1"
}
run_receiver --check
if [[ "$settings" != --check ]]; then run_receiver "$settings"; fi
